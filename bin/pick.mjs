// `distinct pick`: a local page where the owner chooses a visual direction by
// looking, and a plain waiting command that hands each ask to the agent.
//
//   open   start (or find) the page and open it in the browser
//   wait   block until the owner asks for something, print it as JSON, exit
//   show   change the page live: options, finds, a line of text
//   stop   close the page's server
//   export make one self-contained page for a phone or a client
//   import read back the message that page produced
//
// Host-side only: no brand policy, no native binary, no network beyond
// 127.0.0.1. Everything lives in ~/.distinct-pick/, one folder per project and
// brand, and nothing is written to `.distinct/`. Standard Node modules only.

import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'picker');
const PAGE_FILES = { '/page.js': 'text/javascript; charset=utf-8', '/page.css': 'text/css; charset=utf-8', '/art.js': 'text/javascript; charset=utf-8', '/syne.woff2': 'font/woff2', '/manrope.woff2': 'font/woff2' };
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
const MAX_JSON = 256 * 1024;
const MAX_PICTURE = 10 * 1024 * 1024;
const MAX_PICTURES = 60;
const TICKET_MS = 10 * 60 * 1000;
const env = (name, fallback) => Number(process.env[name]) || fallback;
const CLOSED_MS = env('DISTINCT_PICK_CLOSED_MS', 10_000); // a reload or a sleepy tab gets this long to come back
const IDLE_MS = 4 * 60 * 60 * 1000;
const FILE_NAME = /^[a-f0-9]{16}\.(png|jpg|webp|svg)$/;
const IDEAS = ['break', 'merge', 'flip', 'gather'];
// What each show key answers, so a waiting frame on the page ends with the right reply.
const ANSWERS = { reacted: 'options', draw: 'options', find_more: 'finds', collected: 'read' };
const HINTS = {
  reacted: 'Draw 3 options for this brand using the liked ideas, then `pick show` them.',
  draw: 'Draw what the owner asked for and `pick show` it as an option.',
  find_more: 'Search for 2 to 4 openly licensed pictures built on the same idea and `pick show` them as finds.',
  collected: 'Open and look at every picture in so_far.pictures (and the board link, if any), then `pick show` one or two plain sentences as "read".',
  finished: 'The owner is done. Import the files as references/picker.md says and carry on in the chat.',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);

function imageKind(b) {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// ---- Session folder --------------------------------------------------------

// Kept in the home folder, never in the project: a project can come from someone
// else, and `git pull` can change any file in it. What is saved here holds the
// keys and speaks for the owner, so only this computer's user may write it.
const HOME = resolve(process.env.DISTINCT_PICK_HOME || join(homedir(), '.distinct-pick'));

function session(workspace, brand) {
  const dir = join(HOME, `${brand}-${hash(realpathSync.native(workspace))}`);
  const file = (n) => join(dir, n);
  const read = (n, d) => { try { return JSON.parse(readFileSync(file(n), 'utf-8')); } catch { return d; } };
  const write = (n, v) => { const t = file(`${n}.${process.pid}.tmp`); writeFileSync(t, JSON.stringify(v, null, 1), { mode: 0o600 }); renameSync(t, file(n)); };
  const make = () => {
    try { for (const d of ['pictures', 'art']) mkdirSync(file(d), { recursive: true, mode: 0o700 }); } catch (e) { throw new Error(`could not write to ${HOME} (${e.code}); set DISTINCT_PICK_HOME to a private folder outside the project`); }
  };
  const view = () => ({ brand: brand.replace(/[-_.]+/g, ' ').replace(/^./, (c) => c.toUpperCase()), agent: 'Claude', line: '', say: '', read: '', options: [], finds: [], pending: [], finished: 0, ...read('view.json', {}) });
  return { workspace, brand, dir, file, read, write, make, view };
}

function call(s, method, path, body, signal) {
  const at = s.read('server.json', null);
  if (!at) return Promise.reject(new Error('no server'));
  return fetch(`http://127.0.0.1:${at.port}/agent/${path}`, {
    method, signal, headers: { 'x-pick-key': at.key, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
}

async function alive(s) {
  try { return (await call(s, 'GET', 'ping')).status === 200; } catch { return false; }
}

async function ensureServer(s) {
  if (await alive(s)) return true;
  s.make();
  spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve', s.workspace, s.brand], { detached: true, stdio: 'ignore' }).unref();
  for (let i = 0; i < 100; i++) { await sleep(80); if (await alive(s)) return true; }
  return false;
}

// ---- Commands --------------------------------------------------------------

// Spelled out in full, because an agent's shell may start in another folder.
// Single quotes, so nothing in a folder's name is run. Windows has no quoting
// that cmd.exe, PowerShell and Git Bash all read the same way, so there a name
// that any of them would act on inside double quotes is refused.
export function quote(v, platform = process.platform) {
  if (platform !== 'win32') return `'${v.replace(/'/g, "'\\''")}'`;
  const odd = /[$`%!"\u201c-\u201e\p{Cc}]/u.exec(v);
  if (odd) throw new Error(`the folder ${JSON.stringify(v)} has ${JSON.stringify(odd[0])} in its name, which a Windows shell could run as a command; rename or move it, then try again`);
  return `"${v.replace(/\\/g, '/')}"`; // Git Bash reads a backslash as an escape; Node takes either slash
}
const command = (s, verb) => `node ${quote(resolve(PAGE_DIR, '..', 'bin', 'distinct.mjs'))} pick ${verb} --workspace ${quote(s.workspace)} --brand ${s.brand}`;

const out = (v) => { console.log(JSON.stringify(v, null, 1)); return 0; };
const fail = (error, code = 3) => { console.error(`distinct pick: ${error}`); return code; };

function browserCommand(url) {
  if (process.env.SSH_CONNECTION || process.env.CLAUDE_CODE_REMOTE || process.env.CODESPACES) return null;
  if (process.platform === 'darwin') return ['open', [url]];
  if (process.platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? ['xdg-open', [url]] : null;
}

// Turn the agent's file into what the page needs: art is copied into the
// session folder here, so the server never reads a path it was sent.
function prepareShow(s, raw, base) {
  let v;
  try { v = JSON.parse(raw); } catch (e) { throw new Error(`the file is not valid JSON (${e.message})`); }
  if (!isObject(v)) throw new Error('the file must hold one JSON object');
  const known = ['brand', 'line', 'say', 'read', 'options', 'finds', 'remove'];
  const odd = Object.keys(v).filter((k) => !known.includes(k));
  if (odd.length) throw new Error(`unknown key ${odd.join(', ')}; use ${known.join(', ')}`);
  const show = {};
  for (const k of ['brand', 'line', 'say', 'read']) if (k in v) show[k] = text(v[k], 600);
  if (v.remove !== undefined) show.remove = [].concat(v.remove).map(String);
  for (const list of ['options', 'finds']) {
    if (v[list] === undefined) continue;
    if (!Array.isArray(v[list])) throw new Error(`${list} must be a list`);
    show[list] = v[list].map((o, i) => {
      const where = `${list}[${i}]`;
      if (!isObject(o) || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(o.id || '')) throw new Error(`${where} needs an "id" of lowercase letters, digits and hyphens`);
      const item = { id: o.id };
      for (const k of ['title', 'object', 'why', 'alt', 'by', 'date', 'source', 'licence']) if (k in o) item[k] = text(o[k]);
      if (!item.title) throw new Error(`${where} needs a "title"`);
      if (!IDEAS.includes(o.idea)) throw new Error(`${where} needs an "idea": ${IDEAS.join(', ')}`);
      item.idea = o.idea;
      if (o.soon) return { ...item, soon: true };
      if (list === 'finds') {
        if (!/^https:\/\//.test(o.url || '') || !item.licence) throw new Error(`${where} needs the "url" it came from (https) and its "licence"`);
        item.url = o.url;
      }
      let bytes, kind;
      if (o.svg) { bytes = Buffer.from(o.svg); kind = 'svg'; } else if (o.image) {
        const p = resolve(base, o.image);
        if (!existsSync(p) || !statSync(p).isFile()) throw new Error(`${where}: no picture at ${o.image}`);
        bytes = readFileSync(p);
        kind = imageKind(bytes) || (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(bytes.toString('utf-8', 0, 400)) ? 'svg' : null);
      } else throw new Error(`${where} needs "svg" or "image", or "soon": true while you draw it`);
      if (!kind) throw new Error(`${where}: the picture must be PNG, JPEG, WebP or SVG`);
      if (bytes.length > MAX_PICTURE) throw new Error(`${where}: the picture is over 10 MB`);
      if (kind === 'svg' && !/<svg[^>]*\sviewBox=/.test(bytes.toString())) throw new Error(`${where}: the SVG needs a viewBox`);
      if (kind === 'svg' && !/<svg[^>]*\sxmlns=/.test(bytes.toString())) bytes = Buffer.from(bytes.toString().replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));
      item.art = `${hash(bytes)}.${kind}`;
      writeFileSync(s.file(`art/${item.art}`), bytes, { mode: 0o600 });
      return item;
    });
  }
  return show;
}

// The same page as one file, for when the owner isn't at this computer. It has
// no live link: the owner copies or sends one message at the end.
function exportPage(s, to) {
  const page = (n) => readFileSync(join(PAGE_DIR, n), 'utf-8');
  const data = (path, type) => `data:${type};base64,${readFileSync(path).toString('base64')}`;
  const view = { ...s.view(), say: '', pending: [], finished: 0 };
  view.options = view.options.filter((o) => FILE_NAME.test(o.art)); // only pictures from the art folder, never another path
  view.finds = view.finds.filter((f) => FILE_NAME.test(f.art));
  const files = Object.fromEntries([...view.options, ...view.finds].map((o) => [o.art, data(s.file(`art/${o.art}`), IMAGE[o.art.split('.')[1]])]));
  const inline = JSON.stringify({ id: `distinct-pick-${s.brand}`, view, files }).replace(/</g, '\\u003c');
  const css = page('page.css').replace(/url\(\/([a-z]+\.woff2)\)/g, (_, f) => `url(${data(join(PAGE_DIR, f), 'font/woff2')})`);
  const js = page('art.js').replace('export const ART', 'const ART') + page('page.js').replace("import { ART } from './art.js';\n", '');
  const html = page('page.html')
    .replace('<link rel="stylesheet" href="/page.css">', () => `<style>\n${css}</style>`)
    .replace('<script type="module" src="/page.js"></script>', () => `<script type="application/json" id="alone">${inline}</script>\n<script type="module">\n${js}</script>`)
    .replace('<title>Distinct</title>', () => `<title>${view.brand.replace(/[<&]/g, '')}: visual direction</title>`);
  writeFileSync(to, html);
  return { status: 'exported', file: to, bytes: Buffer.byteLength(html), next: 'Share it as references/picker.md says. When the owner sends their message back, save it and run `pick import`.' };
}

function importMessage(s, message) {
  const found = /```json\s*([\s\S]*?)```/.exec(message)?.[1] || message;
  let state;
  try { state = JSON.parse(found); } catch { throw new Error('no picks found in that file; save the whole message, including the last block'); }
  if (!isObject(state) || !isObject(state.react)) throw new Error('that is not a message from the picker');
  s.write('state.json', state);
  return { status: 'imported', files: writeRecords(s, state), so_far: soFar(s, state, s.view()), next: 'A picture with no file is attached to the owner\'s message. Save those, then follow "When the owner is done" in references/picker.md.' };
}

function writeRecords(s, state) {
  const { board, brief } = records(s, state, s.view());
  s.write('inspiration-board.json', board);
  s.write('visual-brief.json', brief);
  return { inspiration_board: s.file('inspiration-board.json'), visual_brief: s.file('visual-brief.json') };
}

async function wait(s, after, seconds) {
  const end = seconds ? Date.now() + seconds * 1000 : Infinity;
  const again = (n) => `${command(s, 'wait')}${n ? ` --after ${n}` : ''}${seconds ? ` --for ${seconds}` : ''}`;
  const id = randomBytes(4).toString('hex');
  let misses = 0;
  while (Date.now() < end) {
    let v;
    try {
      v = await call(s, 'GET', `next?after=${after}&id=${id}&ms=${Math.max(1, Math.min(25_000, end - Date.now()))}`);
      misses = 0;
    } catch { // the page's server went away: bring it back, the saved picks are still there
      if (s.read('server.json', {}).stopped) return out({ status: 'stopped' });
      if (++misses > 3 || !(await ensureServer(s))) return fail('the page stopped and could not be restarted; run `pick open` again', 2);
      continue;
    }
    if (v.status !== 200) return fail(v.error || 'the page refused this command', 2);
    if (v.what === 'asks') return out({ status: 'asked', asks: v.asks, so_far: v.so_far, next: `Answer with: ${command(s, 'show')} --file <show.json>  Then wait again: ${again(v.asks.at(-1).n)}` });
    if (v.what === 'closed') return out({ status: 'closed', so_far: v.so_far, next: 'The owner closed the page. Everything is saved. Do not wait again; ask in the chat whether to reopen it.' });
    if (v.what === 'never_opened') return out({ status: 'never_opened', next: 'No browser reached the page. Give the owner the address that `pick open --no-browser` prints, or use the fallback in references/picker.md.' });
    if (v.what === 'replaced') return out({ status: 'replaced', next: 'A newer wait is running. Leave it to that one.' });
  }
  return out({ status: 'waiting', next: `Nothing yet; the owner is still looking. Say nothing and run: ${again(after)}` });
}

const HELP = `distinct pick — choose a visual direction by looking

  distinct pick open --brand <id> [--workspace <project>] [--no-browser] [--agent <name>]
  distinct pick wait --brand <id> [--after <n>] [--for <seconds>]
  distinct pick show --brand <id> --file <show.json>
  distinct pick stop --brand <id>
  distinct pick export --brand <id> --file <page.html>
  distinct pick import --brand <id> --file <message.txt>

How an agent runs it: references/picker.md`;

export async function pick(args) {
  try { return await run(args); } catch (e) { return fail(e.message, 2); }
}

async function run(args) {
  const verb = args[0];
  if (!verb || args.includes('--help') || args.includes('-h')) { console.log(HELP); return 0; }
  const opt = (name) => { const i = args.indexOf(`--${name}`); return i > 0 ? args[i + 1] : undefined; };
  if (!['open', 'wait', 'show', 'stop', 'export', 'import'].includes(verb)) return fail(`unknown command "${verb}"\n\n${HELP}`);
  const brand = opt('brand');
  if (!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(brand || '')) return fail('--brand <id> is required');
  const workspace = resolve(opt('workspace') || process.cwd());
  if (!existsSync(workspace)) return fail(`no folder at ${workspace}`);
  const s = session(workspace, brand);

  if (verb === 'stop') {
    if (await alive(s)) await call(s, 'POST', 'stop', {});
    return out({ status: 'stopped', saved_in: s.dir });
  }
  if (verb === 'export' || verb === 'import') {
    if (!opt('file')) return fail('--file is required');
    s.make();
    try { return out(verb === 'export' ? exportPage(s, resolve(opt('file'))) : importMessage(s, readFileSync(opt('file'), 'utf-8'))); } catch (e) { return fail(e.message); }
  }
  command(s, 'wait'); // refuses an unsafe folder name before anything starts
  if (!(await ensureServer(s))) return fail('could not start the page', 2);
  if (verb === 'open') {
    const { ticket, pages } = await call(s, 'POST', 'ticket', { agent: text(opt('agent'), 30) });
    const url = `http://127.0.0.1:${s.read('server.json').port}/open?t=${ticket}`;
    const launch = args.includes('--no-browser') || pages ? null : browserCommand(url);
    if (launch) spawn(launch[0], launch[1], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return out({
      status: pages ? 'already_open' : launch ? 'opened' : 'not_opened', url, url_note: 'Works once, within 10 minutes, on this computer only.',
      next: launch || pages ? command(s, 'wait') : 'No browser was opened. Give the owner the address if they are at this computer; otherwise use the fallback in references/picker.md.',
    });
  }
  if (verb === 'wait') return wait(s, Number(opt('after')) || 0, Number(opt('for')) || 0);
  const file = opt('file');
  if (!file) return fail('--file <show.json> is required (use - for standard input)');
  try {
    const show = prepareShow(s, readFileSync(file === '-' ? 0 : file, 'utf-8'), file === '-' ? process.cwd() : dirname(resolve(file)));
    const r = await call(s, 'POST', 'show', show);
    return r.status === 200 ? out({ status: 'shown', page_open: r.pages > 0 }) : fail(r.error);
  } catch (e) { return fail(e.message); }
}

// ---- What the agent gets ---------------------------------------------------

const refsOf = (state) => (Array.isArray(state.refs) ? state.refs.filter(isObject) : []);
const own = (state) => refsOf(state).filter((r) => r.from !== 'claude');

function soFar(s, state, view) {
  const react = isObject(state.react) ? state.react : {};
  const finds = isObject(state.finds) ? state.finds : {};
  return {
    liked: IDEAS.filter((i) => react[i] === 1), turned_down: IDEAS.filter((i) => react[i] === -1),
    picked: isObject(state.pick) ? state.pick : null,
    pictures: own(state).map((r, i) => ({
      ref_id: `p${i + 1}`, name: text(r.name, 80), file: FILE_NAME.test(r.file) ? s.file(`pictures/${r.file}`) : null, stance: r.dislike ? 'dislike' : 'like',
      idea: r.idea || null, says: text(r.says) || null,
    })),
    finds: view.finds.filter((f) => finds[f.id]).map((f) => ({ id: f.id, decision: finds[f.id] === 1 ? 'kept' : 'skipped', url: f.url })),
    board_link: text(state.link) || null,
  };
}

// Import-ready records. References stay `unreachable` until the agent has
// imported and looked at each file; nothing here is an owner decision.
export function records(s, state, view, now = new Date().toISOString()) {
  const got = soFar(s, state, view);
  const p = got.picked;
  const envelope = (id, privacy, data) => ({
    schema_version: '1.0.0', kind: 'source', id, brand_id: s.brand, created_at: now, created_by: { kind: 'agent', id: 'distinct-pick' },
    privacy, dependencies: [], limitations: ['Collected in the visual picker. A pick is a preference, not an owner decision.'], data,
  });
  const board = envelope('inspiration-board', 'confidential', {
    type: 'inspiration_board', origin: 'user_supplied',
    references: own(state).map((r, i) => ({
      ref_id: `p${i + 1}`, url: null, label: text(r.name, 80) || `Picture ${i + 1}`, stance: r.dislike ? 'dislike' : 'like', status: 'unreachable',
      evidence_ids: [], observations: [], user_reaction: text(r.says) || null, kind: 'other',
      unreachable_reason: 'Not looked at yet. Import the file, look at it, then set status to fetched.',
      visual_idea: r.idea ? { idea: r.idea, where: Number.isFinite(r.x) && Number.isFinite(r.y) ? `${Math.round(r.x)}% across, ${Math.round(r.y)}% down` : null, tagged_by: 'user' } : null,
    })),
    agent_finds: view.finds.map((f) => ({ label: f.title, maker: f.by || null, date: f.date || null, url: f.url, licence: f.licence, found_for: f.idea, decision: got.finds.find((g) => g.id === f.id)?.decision || 'no_answer' })),
    board_link: got.board_link,
  });
  const brief = envelope('visual-brief', 'internal', {
    type: 'visual_brief', status: 'draft', inputs: { inspiration_refs: board.data.references.filter((r) => r.stance === 'like').map((r) => r.ref_id) },
    territory_map: p ? [{ territory: text(p.title), idea: p.idea, subject: text(p.object) || null, chosen_by: 'user_pick' }] : [],
    ideas_liked: got.liked, ideas_turned_down: got.turned_down, sign_off: null,
  });
  return { board, brief };
}

// ---- The page's server -----------------------------------------------------

async function serve(workspace, brand) {
  const s = session(workspace, brand);
  s.make();
  const lock = s.file('server.lock'); // two opens at once must not start two servers
  const turn = s.file('server.turn'); // held for the moment it takes to clear a dead server's lock, so nobody clears a new one
  const holder = () => { try { return readFileSync(lock, 'utf-8'); } catch { return null; } };
  const mine = () => holder() === String(process.pid);
  const running = (pid) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  for (let tries = 0; ; tries++) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); break; } catch { /* someone holds it */ }
    if (tries > 400) process.exit(1);
    const was = holder();
    // A holder that exists but never answers is a dead server's number, reused.
    if (was !== null && running(was)) for (let i = 0; i < 20; i++) { if (await alive(s)) process.exit(0); await sleep(100); }
    try { mkdirSync(turn, { mode: 0o700 }); } catch {
      try { if (Math.abs(Date.now() - statSync(turn).mtimeMs) > 2000) rmSync(turn, { recursive: true, force: true }); } catch { /* already gone */ }
      await sleep(20);
      continue;
    }
    try { if (was !== null && holder() === was) rmSync(lock, { force: true }); } finally { rmSync(turn, { recursive: true, force: true }); }
  }
  const before = s.read('server.json', {});
  const kept = (k) => (/^[a-f0-9]{64}$/.test(k) ? k : randomBytes(32).toString('hex'));
  const key = kept(before.key); // the agent's
  const pageKey = kept(before.page_key); // the browser's: it can't act as the agent
  let port = 0;
  const state = () => { const v = s.read('state.json', {}); return isObject(v) ? v : {}; };
  const view = s.view();
  let events = [];
  try { events = readFileSync(s.file('events.jsonl'), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* none yet */ }
  let handled = s.read('handled.json', 0);
  let delivered = handled;
  const pages = new Set();
  const tickets = new Map();
  let waiter = null; // { id, res, timer }
  let agent = { is: 'starting', since: Date.now() };
  let closed = false;
  let closedTimer = null;
  let awayTimer = null;
  let everOpened = false;
  let openedAt = Date.now();
  let lastUse = Date.now();

  const headers = {
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
  const json = (res, code, v) => { if (!res.headersSent) { res.writeHead(code, { ...headers, 'content-type': 'application/json' }); res.end(JSON.stringify(v)); } };
  const tell = (event, data) => pages.forEach((p) => p.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  const presence = (is) => { if (agent.is !== is) { agent = { is, since: Date.now() }; tell('agent', agent); } };
  const saveView = () => { s.write('view.json', view); tell('view', view); };
  const same = (a, b) => { const x = Buffer.from(String(a || '')); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  const open = () => events.filter((e) => e.n > handled);

  const answer = (v) => {
    if (!waiter) return;
    const w = waiter;
    waiter = null;
    clearTimeout(w.timer);
    json(w.res, 200, { ...v, ...(v.what === 'asks' || v.what === 'closed' ? { so_far: soFar(s, state(), view) } : {}) });
  };
  const leaveSoon = () => { clearTimeout(awayTimer); awayTimer = setTimeout(() => { if (!waiter && agent.is === 'listening') presence('away'); }, 3000); };
  const flush = () => {
    if (!waiter) return;
    const asks = open().map(({ id, ...a }) => ({ ...a, hint: HINTS[a.type] }));
    if (asks.length) {
      delivered = asks.at(-1).n;
      answer({ what: 'asks', asks });
      presence('working');
      tell('seen', delivered);
    } else if (closed) { closed = false; answer({ what: 'closed' }); presence('away'); }
  };
  const body = (req, max) => new Promise((ok, no) => {
    const chunks = [];
    let size = 0;
    req.on('data', (d) => { size += d.length; if (size > max) { no(Object.assign(new Error('too big'), { code: 413 })); req.resume(); } else chunks.push(d); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', no);
  });
  const readJson = async (req) => { const v = JSON.parse(await body(req, MAX_JSON)); if (!isObject(v)) throw new Error('expected an object'); return v; };
  const sendFile = (res, path, type) => { let b; try { b = readFileSync(path); } catch { return json(res, 404, { error: 'not found' }); } res.writeHead(200, { ...headers, 'content-type': type }); return res.end(b); };
  const media = (res, folder, name) => { const m = FILE_NAME.exec(name); return m ? sendFile(res, s.file(`${folder}/${name}`), IMAGE[m[1]]) : json(res, 404, { error: 'not found' }); };
  const locked = (res) => { res.writeHead(403, { ...headers, 'content-type': 'text/html; charset=utf-8' }); res.end('<!doctype html><meta charset="utf-8"><title>Distinct</title><h1>This page opens from Distinct</h1><p>Ask your agent to open the picker again. Your picks are saved.</p>'); };

  // The command side. A header key only: no web page can send it, not even ours.
  async function agentSide(req, res, url) {
    if (!same(req.headers['x-pick-key'], key) || req.headers.origin) return json(res, 403, { error: 'wrong key' });
    const verb = url.pathname.slice('/agent/'.length);
    if (verb === 'ping') return json(res, 200, {});
    if (verb === 'ticket') { const { agent: name } = await readJson(req); if (name && name !== view.agent) { view.agent = name; saveView(); } const t = randomBytes(24).toString('hex'); tickets.set(t, Date.now() + TICKET_MS); closed = false; openedAt = Date.now(); return json(res, 200, { ticket: t, pages: pages.size }); }
    if (verb === 'stop') {
      s.write('server.json', { port, key, page_key: pageKey, stopped: true });
      tell('agent', { is: 'stopped', since: Date.now() });
      answer({ what: 'nothing' });
      json(res, 200, {});
      return setTimeout(quit, 100);
    }
    if (verb === 'next') {
      const after = Math.min(Number(url.searchParams.get('after')) || 0, events.at(-1)?.n || 0);
      if (after > handled) { handled = after; delivered = Math.max(delivered, after); s.write('handled.json', handled); }
      const id = url.searchParams.get('id');
      if (waiter && waiter.id !== id) answer({ what: 'replaced' });
      const mine = { id, res, timer: setTimeout(() => {
        if (waiter === mine) answer({ what: !everOpened && Date.now() - openedAt > env('DISTINCT_PICK_NEVER_MS', 60_000) ? 'never_opened' : 'nothing' });
      }, Math.min(25_000, Number(url.searchParams.get('ms')) || 25_000)) };
      waiter = mine;
      if (!open().length) presence('listening');
      res.on('close', () => { if (waiter === mine) { waiter = null; clearTimeout(mine.timer); } leaveSoon(); });
      return flush();
    }
    if (verb === 'show') {
      const v = await readJson(req);
      for (const k of ['brand', 'line', 'say', 'read']) if (k in v) view[k] = v[k];
      for (const list of ['options', 'finds']) {
        for (const item of v[list] || []) { const i = view[list].findIndex((o) => o.id === item.id); if (i < 0) view[list].push(item); else view[list][i] = item; }
        view[list] = view[list].filter((o) => !(v.remove || []).includes(o.id));
      }
      const answered = ['options', 'finds', 'read'].filter((k) => k in v);
      view.pending = view.pending.filter((p) => p.n > delivered || !answered.includes(p.for));
      if (!('say' in v) && answered.length) view.say = '';
      saveView();
      return json(res, 200, { pages: pages.size });
    }
    return json(res, 404, { error: 'not found' });
  }

  async function pageSide(req, res, url) {
    const cookie = new RegExp(`(?:^|; )distinct_pick_${port}=([a-f0-9]{64})`).exec(req.headers.cookie || '');
    const signedIn = same(cookie?.[1], pageKey);
    if (req.method === 'GET' && url.pathname === '/open') {
      const t = url.searchParams.get('t');
      const good = tickets.get(t) > Date.now();
      tickets.delete(t); // works once; the browser that used it has its cookie
      if (!good && !signedIn) return locked(res);
      res.writeHead(303, { ...headers, location: '/', 'set-cookie': `distinct_pick_${port}=${pageKey}; HttpOnly; SameSite=Strict; Path=/` });
      return res.end();
    }
    if (!signedIn) return locked(res);
    if (req.method === 'GET') {
      if (url.pathname === '/') return sendFile(res, join(PAGE_DIR, 'page.html'), 'text/html; charset=utf-8');
      if (PAGE_FILES[url.pathname]) return sendFile(res, join(PAGE_DIR, url.pathname), PAGE_FILES[url.pathname]);
      if (url.pathname.startsWith('/art/')) return media(res, 'art', url.pathname.slice(5));
      if (url.pathname.startsWith('/pictures/')) return media(res, 'pictures', url.pathname.slice(10));
      if (url.pathname === '/live') {
        res.writeHead(200, { ...headers, 'content-type': 'text/event-stream' });
        pages.add(res);
        everOpened = true;
        closed = false;
        clearTimeout(closedTimer);
        res.write(`retry: 1000\nevent: start\ndata: ${JSON.stringify({ state: state(), view, agent, delivered, handled })}\n\n`);
        const beat = setInterval(() => res.write(': still here\n\n'), 20_000);
        return res.on('close', () => {
          clearInterval(beat);
          pages.delete(res);
          if (!pages.size) { clearTimeout(closedTimer); closedTimer = setTimeout(() => { closed = !view.finished; flush(); }, CLOSED_MS); }
        });
      }
      return json(res, 404, { error: 'not found' });
    }
    if (req.method !== 'POST' || ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) return json(res, 403, { error: 'wrong origin' });
    if (url.pathname === '/state') {
      const v = await readJson(req);
      if (!isObject(v.state)) return json(res, 400, { error: 'expected a state' });
      s.write('state.json', v.state);
      tell('state', v);
      return json(res, 200, {});
    }
    if (url.pathname === '/picture') {
      const b = await body(req, MAX_PICTURE);
      const kind = imageKind(b);
      if (!kind) return json(res, 415, { error: 'not a picture' });
      if (refsOf(state()).length >= MAX_PICTURES) return json(res, 409, { error: 'too many' });
      const name = `${hash(b)}.${kind}`;
      writeFileSync(s.file(`pictures/${name}`), b, { mode: 0o600 });
      return json(res, 200, { file: name });
    }
    if (url.pathname === '/ask') {
      const v = await readJson(req);
      if (!Object.hasOwn(HINTS, v.type)) return json(res, 400, { error: 'unknown ask' });
      if (isObject(v.state)) s.write('state.json', v.state); // the ask and what it is about arrive together
      const again = v.id && events.find((e) => e.id === v.id);
      if (again) return json(res, 200, { n: again.n });
      const ask = { n: (events.at(-1)?.n || 0) + 1, at: new Date().toISOString(), type: v.type, id: text(v.id, 40) || undefined };
      if (v.words) ask.words = text(v.words, 300);
      if (isObject(v.near)) ask.near = { id: text(v.near.id, 60), title: text(v.near.title, 120) };
      if (Array.isArray(v.like)) ask.like = v.like.slice(0, 20).map((x) => text(x, 60));
      view.finished = v.type === 'finished' ? ask.n : 0;
      if (v.type === 'finished') {
        ask.files = writeRecords(s, state());
      }
      if (ANSWERS[v.type]) view.pending.push({ n: ask.n, for: ANSWERS[v.type], type: v.type, words: ask.words || '' });
      events.push(ask);
      appendFileSync(s.file('events.jsonl'), `${JSON.stringify(ask)}\n`, { mode: 0o600 });
      saveView();
      json(res, 200, { n: ask.n });
      return flush();
    }
    return json(res, 404, { error: 'not found' });
  }

  const server = http.createServer((req, res) => {
    lastUse = Date.now();
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return json(res, 403, { error: 'wrong host' });
    let url;
    try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return json(res, 400, { error: 'bad address' }); } // `//` is not a URL, and must not stop the server
    return (url.pathname.startsWith('/agent/') ? agentSide : pageSide)(req, res, url).catch((e) => json(res, e.code === 413 ? 413 : 400, { error: e.message }));
  });
  const saveAddress = () => s.write('server.json', { port, key, page_key: pageKey, pid: process.pid });
  const quit = () => { if (mine()) rmSync(lock, { force: true }); process.exit(0); };
  process.on('SIGTERM', quit);
  server.on('error', () => server.listen(0, '127.0.0.1')); // the old port is taken: any free one will do
  server.on('listening', () => { if (!mine()) quit(); port = server.address().port; saveAddress(); });
  server.listen(before.port || 0, '127.0.0.1');
  setInterval(() => {
    if (!mine() || !existsSync(s.dir) || !existsSync(workspace) || (!pages.size && !waiter && Date.now() - lastUse > IDLE_MS)) quit();
    const at = s.read('server.json', {});
    if (at.pid !== process.pid && !at.stopped) saveAddress(); // a slow start that lost its place wrote over it
  }, env('DISTINCT_PICK_CHECK_MS', 60_000));
}

if (process.argv[2] === '--serve' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) serve(process.argv[3], process.argv[4]);
