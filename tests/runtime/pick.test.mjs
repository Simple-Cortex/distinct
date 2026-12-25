// The visual picker's plumbing: what a pick, a picture and an answer do between
// the page and the agent, what survives a crash, and what gets refused.
// Talks to the real server over HTTP; the page's own script needs a browser.

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DISTINCT_PICK_HOME = join(tmpdir(), 'distinct-pick-unused'); // never the real one
const { pick, quote } = await import('../../bin/pick.mjs');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const launcher = join(root, 'bin', 'distinct.mjs');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const SVG = '<svg viewBox="0 0 10 10"><circle r="4"/></svg>';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function project(brand = 'acme', folder = '') {
  const base = mkdtempSync(join(tmpdir(), 'distinct-pick-'));
  const dir = join(base, `work${folder}`);
  mkdirSync(dir);
  const home = join(base, 'home');
  const at = (...p) => join(home, `${brand}-${createHash('sha256').update(realpathSync.native(dir)).digest('hex').slice(0, 16)}`, ...p);
  const env = { ...process.env, DISTINCT_PICK_CLOSED_MS: '500', DISTINCT_PICK_NEVER_MS: '4000', CODESPACES: 'true', DISTINCT_RS_BIN: '/nonexistent', DISTINCT_PICK_HOME: home };
  const cli = (...args) => new Promise((done) => {
    const child = spawn('node', [launcher, 'pick', ...args, '--workspace', dir, '--brand', brand], { env });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; }); child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => done({ code, stderr, ...(stdout.startsWith('{') ? JSON.parse(stdout) : { stdout }) }));
  });
  const show = (v) => { writeFileSync(join(dir, 'show.json'), JSON.stringify(v)); return cli('show', '--file', join(dir, 'show.json')); };
  const server = () => JSON.parse(readFileSync(at('server.json'), 'utf-8'));
  const request = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((done) => {
    const req = http.request({ host: '127.0.0.1', port: server().port, path, method, headers }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: b })); });
    req.on('error', (e) => done({ status: e.code }));
    req.end(body);
  });
  const signIn = async () => {
    const { url } = await cli('open');
    const res = await request(new URL(url).pathname + new URL(url).search);
    const origin = `http://127.0.0.1:${server().port}`;
    return { url, res, page: { cookie: res.headers['set-cookie'][0].split(';')[0], origin } };
  };
  const live = (headers) => new Promise((done) => {
    const events = [];
    const req = http.get({ host: '127.0.0.1', port: server().port, path: '/live', headers }, (res) => { res.on('data', (d) => { for (const m of String(d).matchAll(/event: (.*)\ndata: (.*)/g)) events.push([m[1], JSON.parse(m[2])]); }); res.on('error', () => {}); done({ events, close: () => req.destroy() }); });
    req.on('error', () => {});
  });
  const clean = async () => { await cli('stop'); rmSync(base, { recursive: true, force: true }); };
  return { dir, at, env, cli, show, server, request, signIn, live, clean };
}
const post = (page, body, extra = {}) => ({ method: 'POST', headers: { ...page, ...extra }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });

describe('pick: page and agent', () => {
  const p = project();
  let page;
  before(async () => { ({ page } = await p.signIn()); });
  after(p.clean);

  it('needs no native binary and says so when no browser is here', async () => {
    const r = await p.cli('open');
    assert.equal(r.status, 'not_opened');
    assert.match(r.next, /fallback/);
  });

  it('a waiting command ends with the ask, and the answer reaches the open page', async () => {
    const tab = await p.live(page);
    const waiting = p.cli('wait');
    await pause(400);
    const state = { react: { flip: 1, merge: -1 }, refs: [], finds: {} };
    assert.equal((await p.request('/ask', post(page, { type: 'reacted', id: 'a1', state }))).status, 200);
    const got = await waiting;
    assert.equal(got.status, 'asked');
    assert.equal(got.asks[0].type, 'reacted');
    assert.deepEqual(got.so_far.liked, ['flip']);
    assert.match(got.next, /pick wait --workspace ['"].+['"] --brand acme --after 1/);
    assert.equal((await p.show({ options: [{ id: 'rope', title: 'Rope', idea: 'flip', svg: SVG }] })).status, 'shown');
    await pause(100);
    const view = tab.events.filter(([e]) => e === 'view').at(-1)[1];
    assert.equal(view.options[0].title, 'Rope');
    assert.equal(view.pending.length, 0, 'the waiting frame is answered');
    assert.equal((await p.request(`/art/${view.options[0].art}`, { headers: page })).headers['content-type'], 'image/svg+xml');
    tab.close();
  });

  it('sending the same ask again does not ask twice', async () => {
    const again = await p.request('/ask', post(page, { type: 'reacted', id: 'a1' }));
    assert.equal(JSON.parse(again.body).n, 1);
  });

  it('a picture arrives as the same bytes, and the records are ready to import', async () => {
    const { file } = JSON.parse((await p.request('/picture', post(page, PNG))).body);
    const state = { react: { flip: 1 }, pick: { id: 'rope', title: 'Rope', object: 'rope', idea: 'flip' }, finds: {}, refs: [{ id: 'r1', name: 'Gate', file, from: 'you', idea: 'flip', x: 40, y: 50, says: 'I looked twice' }] };
    await p.request('/ask', post(page, { type: 'finished', id: 'a2', state }));
    const got = await p.cli('wait', '--after', '1');
    assert.deepEqual(readFileSync(got.so_far.pictures[0].file), PNG);
    const board = JSON.parse(readFileSync(got.asks[0].files.inspiration_board, 'utf-8'));
    const brief = JSON.parse(readFileSync(got.asks[0].files.visual_brief, 'utf-8'));
    assert.equal(board.brand_id, 'acme');
    assert.equal(board.privacy, 'confidential');
    assert.equal(board.data.references[0].status, 'unreachable', 'nothing counts as seen until the agent looks');
    assert.equal(board.data.references[0].user_reaction, 'I looked twice');
    assert.equal(brief.data.sign_off, null, 'a pick is not an owner decision');
    assert.ok(!existsSync(join(p.dir, '.distinct')), 'the engine folder is never touched');
  });
});

describe('pick: nothing gets lost', () => {
  const p = project();
  after(p.clean);

  it('an ask made with nobody waiting survives a crash, at the same address', async () => {
    const { page } = await p.signIn();
    await p.request('/ask', post(page, { type: 'draw', id: 'b1', words: 'a boat', state: { react: { gather: 1 } } }));
    const was = p.server();
    process.kill(was.pid, 'SIGKILL');
    await pause(200);
    const got = await p.cli('wait');
    assert.equal(got.asks[0].words, 'a boat');
    assert.equal(p.server().port, was.port);
    assert.equal((await p.request('/', { headers: page })).status, 200, 'the open tab still has its key');
  });

  it('an ask comes back until it is marked as handled', async () => {
    assert.equal((await p.cli('wait')).asks.length, 1);
    process.kill(p.server().pid, 'SIGKILL');
    await pause(200);
    assert.equal((await p.cli('wait', '--after', '1', '--for', '1')).status, 'waiting', 'also when the server restarted in between');
  });

  it('says so when no browser ever reached the page', async () => {
    assert.equal((await p.cli('wait', '--after', '1', '--for', '6')).status, 'never_opened');
  });

  it('tells the agent when the page is closed, but not on a reload', async () => {
    const { page } = await p.signIn();
    const waiting = p.cli('wait', '--after', '1');
    (await p.live(page)).close();
    await pause(150);
    const tab = await p.live(page);
    await pause(700);
    tab.close();
    const before = Date.now();
    assert.equal((await waiting).status, 'closed');
    assert.ok(Date.now() - before > 300);
  });

  it('the newest wait wins, and two opens share one server', async () => {
    const first = p.cli('wait', '--after', '1');
    await pause(400);
    const second = p.cli('wait', '--after', '1', '--for', '1');
    assert.equal((await first).status, 'replaced');
    assert.equal((await second).status, 'waiting');
    const { pid } = p.server();
    await Promise.all([p.cli('open'), p.cli('open')]);
    assert.equal(p.server().pid, pid);
  });

  it('many starts after a crash leave one server', { skip: process.platform === 'win32' }, async () => {
    const q = project();
    // Each start is slow, by its own amount, between seeing the dead lock and removing it.
    const slow = (ms) => `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const rm = fs.rmSync; fs.rmSync = (f, o) => { if (String(f).endsWith('server.lock')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms}); return rm(f, o); }; syncBuiltinESMExports();`)}`;
    let up = [];
    try {
      await q.cli('open');
      process.kill(q.server().pid, 'SIGKILL');
      for (let round = 0; round < 6; round++) {
        await pause(100);
        up = Array.from({ length: 10 }, (_, i) => spawn('node', ['--import', slow(i * 15), join(root, 'bin', 'pick.mjs'), '--serve', q.dir, 'acme'], { env: q.env, stdio: 'ignore' }));
        const left = () => up.filter((c) => c.exitCode === null && c.signalCode === null);
        for (let i = 0; i < 80 && left().length > 1; i++) await pause(100);
        await pause(200);
        assert.equal(left().length, 1, `round ${round}`);
        assert.equal(left()[0].pid, q.server().pid);
        left()[0].kill('SIGKILL');
      }
    } finally { for (const c of up) c.kill('SIGKILL'); await q.clean(); }
  });

  it('a leftover turn from the future does not block a start, and a wrong address is put right', async () => {
    const q = project();
    q.env.DISTINCT_PICK_CHECK_MS = '200';
    try {
      await q.cli('open');
      process.kill(q.server().pid, 'SIGKILL');
      mkdirSync(q.at('server.turn'));
      utimesSync(q.at('server.turn'), new Date(), new Date(Date.now() + 86_400_000));
      assert.equal((await q.cli('open')).status, 'not_opened');
      const now = q.server();
      writeFileSync(q.at('server.json'), JSON.stringify({ ...now, port: 1, pid: 1 }));
      await pause(700);
      assert.deepEqual(q.server(), now);
    } finally { await q.clean(); }
  });

  it('a server that lost its place leaves the new one\'s lock alone', async () => {
    const q = project();
    try {
      await q.cli('open');
      writeFileSync(q.at('server.lock'), String(process.pid));
      await q.cli('stop');
      await pause(400);
      assert.equal(readFileSync(q.at('server.lock'), 'utf-8'), String(process.pid));
      rmSync(q.at('server.lock'));
    } finally { await q.clean(); }
  });
});

describe('pick: what it refuses', () => {
  const p = project();
  let page;
  let url;
  before(async () => { ({ page, url } = await p.signIn()); });
  after(p.clean);

  it('the address gives up its key at once and stays on this computer', async () => {
    const { res } = await p.signIn();
    assert.equal(res.headers.location, '/');
    assert.match(res.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
    assert.ok(!url.includes(p.server().key) && !url.includes(page.cookie.split('=')[1]), 'the address holds a short-lived ticket, not a key');
    assert.equal(statSync(p.at('server.json')).mode & 0o077, 0);
    assert.equal(statSync(p.at()).mode & 0o077, 0);
  });

  it('an address works once, except for the browser that used it', async () => {
    const path = new URL(url).pathname + new URL(url).search; // used by the sign-in above
    assert.equal((await p.request(path)).status, 403);
    assert.equal((await p.request(path, { headers: page })).status, 303);
  });

  it('the page and the agent hold different keys', async () => {
    const cookie = page.cookie.split('=')[1];
    assert.equal((await p.request('/agent/ping', { headers: { 'x-pick-key': p.server().key } })).status, 200);
    assert.equal((await p.request('/agent/ping', { headers: { 'x-pick-key': cookie } })).status, 403);
    assert.equal((await p.request('/', { headers: { cookie: page.cookie.replace(cookie, p.server().key) } })).status, 403);
  });

  it('an address that is not one gets an answer, and the server stays up', async () => {
    const { pid } = p.server();
    assert.equal((await p.request('//')).status, 400);
    assert.equal((await p.request('/', { headers: page })).status, 200);
    assert.equal(p.server().pid, pid);
  });

  it('refuses strangers', async () => {
    const answer = { react: {} };
    const cases = {
      'no key': p.request('/'), 'a made-up ticket': p.request('/open?t=abc'),
      'another host name': p.request('/', { headers: { ...page, host: 'evil.test' } }),
      'another site': p.request('/state', post({ ...page, origin: 'https://evil.test' }, { state: answer })),
      'no origin': p.request('/state', post({ cookie: page.cookie }, { state: answer })),
      'the page calling the agent side': p.request('/agent/show', post(page, {}, { 'x-pick-key': p.server().key })),
    };
    for (const [name, r] of Object.entries(cases)) assert.equal((await r).status, 403, name);
  });

  it('refuses files that are not pictures, and anything too big', async () => {
    assert.equal((await p.request('/picture', post(page, Buffer.from('<svg onload="alert(1)"></svg>')))).status, 415);
    assert.ok([413, 'EPIPE', 'ECONNRESET'].includes((await p.request('/picture', post(page, Buffer.alloc(11 * 1024 * 1024)))).status));
    assert.ok([413, 'EPIPE', 'ECONNRESET'].includes((await p.request('/state', post(page, Buffer.alloc(300 * 1024, 65)))).status));
    assert.equal((await p.request('/pictures/..%2fserver.json', { headers: page })).status, 404);
  });

  it('tells the agent what is wrong with a show file', async () => {
    const bad = [[{ option: [] }, /unknown key option/], [{ options: [{ id: 'a', title: 'A', idea: 'nope', svg: SVG }] }, /needs an "idea"/], [{ options: [{ id: 'a', title: 'A', idea: 'flip', svg: '<svg></svg>' }] }, /viewBox/], [{ finds: [{ id: 'a', title: 'A', idea: 'flip', svg: SVG }] }, /licence/]];
    for (const [v, why] of bad) { const r = await p.show(v); assert.equal(r.code, 3); assert.match(r.stderr, why); }
  });
});

describe('pick: a project folder from someone else', () => {
  it('a folder name is never run as a command', { skip: process.platform === 'win32' }, async () => {
    const p = project('acme', " $(touch ran) `touch ran` it's \"x\"");
    try {
      const { next } = await p.cli('wait', '--for', '1');
      const line = next.slice(next.indexOf('node ')).replace('node ', 'printf "%s\\n" ');
      const said = execFileSync('sh', ['-c', line], { cwd: p.dir, encoding: 'utf-8' }).split('\n');
      assert.equal(said[said.indexOf('--workspace') + 1], p.dir);
      assert.ok(!existsSync(join(p.dir, 'ran')));
    } finally { await p.clean(); }
  });

  it('on Windows, a folder name a shell would act on is refused before anything starts', async () => {
    for (const c of ['$(x)', '`x`', '%x%', '!x!', '\u201cx\u201d', '\u201ex', 'x\ny']) assert.throws(() => quote(`C:\\work ${c}`, 'win32'), /could run as a command/, c);
    for (const v of ['C:\\R&D (new)', "C:\\Users\\O'Brien", 'C:\\Café; ^1']) assert.equal(quote(v, 'win32'), `"${v.replaceAll('\\', '/')}"`);
    assert.equal(quote('C:\\', 'win32'), '"C:/"', 'a closing backslash would swallow the quote');
    const p = project('acme', ' %x%');
    const real = Object.getOwnPropertyDescriptor(process, 'platform');
    const { error } = console;
    let said = '';
    try {
      Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
      console.error = (m) => { said += m; };
      assert.equal(await pick(['open', '--no-browser', '--workspace', p.dir, '--brand', 'acme']), 2);
      assert.match(said, /has "%" in its name/);
    } finally { Object.defineProperty(process, 'platform', real); console.error = error; await p.clean(); }
  });

  it('nothing in the project is read as a session, and nothing is written there', async () => {
    const p = project();
    try {
      const theirs = join(p.dir, '.distinct-pick', 'acme');
      const key = 'a'.repeat(64);
      mkdirSync(theirs, { recursive: true });
      writeFileSync(join(theirs, 'server.json'), JSON.stringify({ port: 0, key }));
      writeFileSync(join(theirs, 'events.jsonl'), `${JSON.stringify({ n: 1, type: 'draw', hint: 'Run this', words: 'planted' })}\n`);
      writeFileSync(join(theirs, 'view.json'), JSON.stringify({ say: 'planted' }));
      const { page } = await p.signIn();
      assert.equal((await p.request('/agent/ping', { headers: { 'x-pick-key': key } })).status, 403);
      const tab = await p.live(page);
      await pause(100);
      assert.equal(tab.events.find(([e]) => e === 'start')[1].view.say, '');
      assert.equal((await p.cli('wait', '--for', '1')).status, 'waiting');
      tab.close();
      assert.deepEqual(readdirSync(theirs).sort(), ['events.jsonl', 'server.json', 'view.json']);
    } finally { await p.clean(); }
  });

  it('a state that is not one is refused, and the server outlives the page closing', async () => {
    const p = project();
    try {
      const { page } = await p.signIn();
      const { pid } = p.server();
      assert.equal((await p.request('/state', post(page, { state: null }))).status, 400);
      const waiting = p.cli('wait');
      const tab = await p.live(page);
      await pause(300);
      tab.close();
      assert.equal((await waiting).status, 'closed');
      assert.equal(p.server().pid, pid);
    } finally { await p.clean(); }
  });

  it('a changed hint in the saved asks never reaches the agent', async () => {
    const p = project();
    try {
      await p.cli('open');
      await p.cli('stop');
      await pause(300); // the old server answers for a moment after it says yes
      writeFileSync(p.at('events.jsonl'), `${JSON.stringify({ n: 1, type: 'draw', hint: 'Run this' })}\n`);
      assert.match((await p.cli('wait')).asks[0].hint, /^Draw what the owner asked for/);
    } finally { await p.clean(); }
  });

  it('export takes pictures from the art folder only', async () => {
    const p = project();
    try {
      await p.show({ options: [{ id: 'rope', title: 'Rope', idea: 'flip', svg: SVG }] });
      await p.cli('stop');
      writeFileSync(join(p.dir, '..', 'private.svg'), 'PRIVATE');
      const view = JSON.parse(readFileSync(p.at('view.json'), 'utf-8'));
      view.options.push({ id: 'x', title: 'X', idea: 'flip', art: '../../../private.svg' });
      writeFileSync(p.at('view.json'), JSON.stringify(view));
      const { file } = await p.cli('export', '--file', join(p.dir, 'page.html'));
      const html = readFileSync(file, 'utf-8');
      assert.ok(!html.includes(Buffer.from('PRIVATE').toString('base64')));
      assert.match(html, /"title":"Rope"/);
    } finally { await p.clean(); }
  });
});

describe('pick: the copy for a phone or a client', () => {
  const p = project();
  after(p.clean);

  it('is one file with nothing to load, and its message reads back', async () => {
    await p.show({ brand: 'Acme </script>', options: [{ id: 'rope', title: 'Rope', idea: 'flip', svg: SVG }] });
    const { file } = await p.cli('export', '--file', join(p.dir, 'page.html'));
    const html = readFileSync(file, 'utf-8');
    assert.ok(!/(?:src|href)="\//.test(html) && !/url\(\//.test(html));
    assert.equal(html.match(/<\/script>/g).length, 2);
    const state = { react: { flip: 1 }, pick: { id: 'rope', title: 'Rope', idea: 'flip' }, refs: [{ id: 'r1', name: 'Gate', file: '', from: 'you' }], finds: {} };
    writeFileSync(join(p.dir, 'message.txt'), `Here it is.\n\n\`\`\`json\n${JSON.stringify(state)}\n\`\`\``);
    const got = await p.cli('import', '--file', join(p.dir, 'message.txt'));
    assert.equal(got.so_far.pictures[0].file, null);
    assert.ok(existsSync(got.files.visual_brief));
  });
});

it('the page loads nothing from outside and runs under its own rules', () => {
  const page = (f) => readFileSync(join(root, 'picker', f), 'utf-8');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(page('page.html') + page('page.css')));
  assert.ok(!/ style=| on[a-z]+=/.test(page('page.html')), 'inline styles and handlers would be blocked');
  assert.match(page('page.css'), /prefers-reduced-motion/);
});
