// The picker page. The owner's choices live in S and are saved to the project
// on every change; what the agent shows lives in V and arrives over /live.
// Each step is built once and then kept in sync, so a tap never redraws
// pictures, moves focus or loses a scroll position.
import { ART } from './art.js';

const IDEAS = {
  break: { name: "One thing's different", tells: 'You learn the pattern, then spot the one that breaks it.', says: 'Someone made a decision here.', fails: 'the pattern is too weak to notice, or the odd one out has no reason.', look: 'Rows, sets and grids where one member is off: its colour, angle, size or material.', where: 'Shop shelves, book covers, tiled walls, a line of parked boats.', skip: 'Pictures that are only messy. With no rule, there is nothing to break.' },
  merge: { name: 'Two things at once', tells: 'You see one thing, then a second one sharing the same shape.', says: "We're two things, held as one.", fails: "one of the two can't be read alone, or it's a pun with no reason behind it.", look: 'One outline doing two jobs. You should be able to name both things.', where: 'Old posters, matchbox labels, festival logos, shadows that look like something else.', skip: 'Two things placed next to each other. They have to share a shape.' },
  flip: { name: 'Look at the gap', tells: 'The empty space turns out to be a picture of its own.', says: "There's more here than you first see.", fails: "nobody finds the second picture until they're told.", look: 'Gaps, holes and backgrounds with a shape you can name.', where: 'Paper cuts, stencils, gates and railings, the sky between buildings.', skip: 'Plain white space. It has to become something.' },
  gather: { name: 'Many make one', tells: 'Separate bits add up to a single shape.', says: 'This only exists because lots of us turned up.', fails: 'the bits are plain dots or lines that could belong to anybody.', look: 'A whole made of parts that keep their own character.', where: 'Quilts, market stalls, crowds from above, mosaics, a well-used toolbox.', skip: 'Patterns that only repeat. Together the bits must become something new.' },
};
const OTHER = { oppose: 'Two sides set against each other', show: 'It simply shows the thing', 'stand-in': 'A part stands for the whole', trace: 'You can see how it was made', complete: 'You fill in the missing piece', move: "It feels like it's moving", none: "It's just nicely made" };
const THINGS = { key: 'a key', ladder: 'a ladder', chair: 'a chair' };
const STEPS = ['React', 'Picture', 'Collect', 'Test', 'Direction'];
const ideaName = (i) => IDEAS[i]?.name || OTHER[i] || '';

const $ = (id) => document.getElementById(id);
// Set only in the copy made by `distinct pick export`: no project behind the
// page, so nothing is asked live and the owner sends one message at the end.
const alone = $('alone') ? JSON.parse($('alone').textContent) : null;
const me = Math.random().toString(36).slice(2);
const fresh = () => ({ step: 0, thing: 'key', react: {}, pick: null, refs: [], finds: {}, link: '', tab: 'own', at: null, n: 0, asked: {}, sent: '' });
let S = fresh();
let V = { brand: '', options: [], finds: [], pending: [] };
let agent = { is: 'starting', since: Date.now() };
let delivered = 0;
let lost = 0; // when the link to the project dropped
let ready = false;

// ---- Small tools -----------------------------------------------------------

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined));
  return e;
}
const set = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const attr = (e, k, v) => { if (v === null || v === false) e.removeAttribute(k); else if (e.getAttribute(k) !== String(v)) e.setAttribute(k, v); };
// Match children to items by key: make what's new, drop what's gone, leave the rest alone.
function list(parent, items, key, make, update) {
  const have = new Map([...parent.children].map((c) => [c.dataset.key, c]));
  items.forEach((item, i) => {
    const k = String(key(item));
    let e = have.get(k);
    if (e) have.delete(k); else { e = make(item); e.dataset.key = k; }
    if (parent.children[i] !== e) parent.insertBefore(e, parent.children[i] || null);
    update?.(e, item);
  });
  have.forEach((e) => e.remove());
}
const btn = (label, onclick, props) => h('button', { type: 'button', className: 'btn', onclick, ...props }, label);
function art(thing, idea) { // our own drawings, not anything we were sent
  const e = h('span', { className: 'mat' });
  e.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true">${ART[thing][idea]}</svg>`;
  return e;
}
const announce = (t) => { set($('announce'), ''); setTimeout(() => set($('announce'), t), 60); };
const liked = () => Object.keys(IDEAS).filter((i) => S.react[i] === 1);
const own = () => S.refs.filter((r) => r.from !== 'claude');
const tested = (r) => Boolean(r.idea);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const artOf = (name) => (alone ? alone.files[name] : `/art/${name}`);
const pictureOf = (r) => (r.from === 'claude' ? artOf(r.file) : alone ? r.file : `/pictures/${r.file}`);
const drawn = () => V.options.filter((o) => o.art);
const starters = () => (liked().length ? liked() : Object.keys(IDEAS)).flatMap((i) => Object.keys(THINGS).map((t) => ({ id: `start-${t}-${i}`, title: `${THINGS[t][2].toUpperCase()}${THINGS[t].slice(3)}`, object: t, idea: i, starter: t })));
const pickArt = () => { const p = S.pick; if (!p) return null; if (p.starter) return art(p.starter, p.idea); const o = V.options.find((x) => x.id === p.id); return h('span', { className: 'mat' }, h('img', { src: artOf(o?.art || p.art), alt: '' })); };

// ---- Saving and asking -----------------------------------------------------

let nudged = '';
let timer = null;
const post = (url, body, type = 'application/json') => fetch(url, { method: 'POST', headers: { 'content-type': type }, body }).catch(() => { throw Object.assign(new Error('offline'), { offline: true }); }).then(async (r) => { const v = await r.json(); if (!r.ok) throw Object.assign(new Error(v.error), { code: r.status }); return v; });
const packed = () => JSON.stringify({ state: S, by: me });
const keep = () => { try { localStorage.setItem(alone.id, JSON.stringify(S)); } catch { nudged = 'This browser is out of room, so the last change may not survive a reload.'; } };
const save = () => { if (alone) return keep(); clearTimeout(timer); timer = setTimeout(() => { timer = null; post('/state', packed()).catch(() => { timer = setTimeout(save, 1500); }); }, 150); };
addEventListener('pagehide', () => { if (timer) navigator.sendBeacon('/state', packed()); });
const change = (fn) => { nudged = ''; fn(S); save(); sync(); };

let asking = false; // a double click must not ask twice
const unsure = {}; // asks we never got an answer for keep their id, so sending again is safe
async function ask(type, extra = {}) {
  if (alone) { if (extra.words) S.wants = [...(S.wants || []), extra.words].slice(-12); keep(); return true; }
  if (asking) return false;
  asking = true;
  clearTimeout(timer); timer = null;
  const id = unsure[type] ||= `${me}-${Date.now()}`;
  try {
    for (let tries = 0; ; tries++) {
      try { await post('/ask', JSON.stringify({ type, id, state: S, ...extra })); delete unsure[type]; return true; } catch (e) {
        if (e.code) { delete unsure[type]; nudge("Your project didn't accept that. Nothing was sent; try again."); return false; }
        if (tries === 3) { nudge("Can't tell if that arrived. Your picks are still here; press it again and it won't be sent twice."); return false; }
        await new Promise((ok) => setTimeout(ok, 700));
      }
    }
  } finally { asking = false; }
}
function nudge(t) { nudged = t; sync(); announce(t); setTimeout(() => { if (nudged === t) { nudged = ''; sync(); } }, 8000); }

// ---- Step 1: React ---------------------------------------------------------

function buildReact() {
  const cards = Object.keys(IDEAS).map((idea) => {
    const v = (n) => () => change((s) => { s.react[idea] = s.react[idea] === n ? 0 : n; });
    const yes = btn('More like this', v(1));
    const no = btn('Not this', v(-1));
    const told = h('div', { className: 'told small' });
    const pic = h('div');
    return { idea, yes, no, told, pic, thing: '', e: h('article', { className: 'idea' }, pic, h('div', { className: 'pair' }, yes, no), told) };
  });
  const things = Object.keys(THINGS).map((t) => ({ t, b: btn(THINGS[t], () => change((s) => { s.thing = t; })) }));
  const title = h('h1', { tabIndex: -1 });
  const e = h('section', { className: 'step' },
    h('div', { className: 'head' }, title, h('p', { className: 'lead' }, "React first, read after. The colours and the drawing style match on purpose, so you're choosing the idea and not the look.")),
    h('div', { className: 'four' }, cards.map((c) => c.e)),
    h('div', { className: 'row', role: 'group', 'aria-label': 'Show the ideas on' }, h('span', null, 'Show the same ideas on'), things.map((x) => x.b)));
  return { e, sync() {
    set(title, `Same ${S.thing}, four ideas`);
    for (const c of cards) {
      const v = S.react[c.idea] || 0;
      if (c.thing !== S.thing) { c.pic.replaceChildren(art(S.thing, c.idea)); c.thing = S.thing; }
      attr(c.e, 'data-v', v);
      attr(c.yes, 'aria-pressed', v === 1); attr(c.no, 'aria-pressed', v === -1);
      const what = `${THINGS[S.thing]}: ${IDEAS[c.idea].name}`;
      attr(c.yes, 'aria-label', `More like this, ${what}`); attr(c.no, 'aria-label', `Not this, ${what}`);
      if (v && !c.told.firstChild) c.told.append(h('h3', null, IDEAS[c.idea].name), h('p', { className: 'soft' }, IDEAS[c.idea].tells));
      if (!v) c.told.replaceChildren();
    }
    things.forEach((x) => attr(x.b, 'aria-pressed', x.t === S.thing));
  }, stand: () => (liked().length ? `You like ${plural(liked().length, 'idea')}.` : 'Like at least one to carry on.'),
  next: () => (alone || V.options.length || S.asked.reacted ? 'Choose a picture' : `Draw these for ${V.brand}`),
  async go() {
    if (!liked().length) return nudge('Tap "More like this" on at least one first.');
    const key = liked().join();
    if (S.asked.reacted !== key) { const was = S.asked.reacted; S.asked.reacted = key; if (!(await ask('reacted'))) { S.asked.reacted = was; return; } }
    step(1);
  } };
}

// ---- Step 2: Picture -------------------------------------------------------

const waitingWords = (p, busy) => (p.n > delivered ? (agent.is === 'away' || agent.is === 'stopped' ? `Saved for ${V.agent}` : `Sending to ${V.agent}`) : busy);
const waitedLong = () => Date.now() - agent.since > 45_000;
const live = () => !lost && (agent.is === 'working' || agent.is === 'listening');

function option(o) {
  const pic = o.starter ? art(o.starter, o.idea) : h('span', { className: 'mat' }, h('img', { src: artOf(o.art), alt: '' }));
  const why = h('small', { hidden: true }, o.why || `It tends to say: "${IDEAS[o.idea].says}"`);
  const b = h('button', { type: 'button', className: `option${o.starter ? '' : ' new'}`, onclick: () => change((s) => { s.pick = s.pick?.id === o.id ? null : { id: o.id, title: o.starter ? `${o.title}: ${IDEAS[o.idea].name.toLowerCase()}` : o.title, object: o.object || o.title, idea: o.idea, art: o.art || null, starter: o.starter || null }; }) },
    pic, h('span', null, h('h3', null, o.title, h('span', { className: 'got' }, ' (your pick)')), h('small', null, ideaName(o.idea)), why));
  b.why = why;
  if (o.alt) b.querySelector('img')?.setAttribute('alt', o.alt);
  return b;
}
const syncOption = (e, o) => { const on = S.pick?.id === o.id; attr(e, 'aria-pressed', on); e.why.hidden = !on; };
const frame = () => h('div', { className: 'frame' }, h('span', { className: 'mat' }, h('span')));

function buildPicture() {
  const title = h('h1', { tabIndex: -1 });
  const lead = h('p', { className: 'lead' });
  const mine = h('div', { className: 'options' });
  const others = h('div', { className: 'options' });
  const more = h('details', null, h('summary', null, 'The same ideas on a key, a ladder and a chair'), others);
  const words = h('input', { type: 'text', id: 'words', maxLength: 200, autocomplete: 'off', placeholder: 'A rope splice, or: that one, but friendlier' });
  const form = h('form', { onsubmit: async (ev) => {
    ev.preventDefault();
    const t = words.value.trim();
    if (!t) return words.focus();
    if (await ask('draw', { words: t, near: S.pick })) { words.value = ''; if (alone) nudge(`Noted: ${t}. It goes with your message at the end.`); else announce(`Asked ${V.agent} to draw: ${t}`); }
  } }, words, h('button', { className: 'btn', type: 'submit' }, 'Draw it'));
  const e = h('section', { className: 'step' }, h('div', { className: 'head' }, title, lead), mine, h('div', { className: 'ask' }, h('label', { htmlFor: 'words' }, 'Want something else? Name an object, or say what to change.'), form), more);
  let autoOpen = null;
  return { e, sync() {
    const frames = V.pending.filter((p) => p.for === 'options').flatMap((p) => (p.type === 'reacted' ? [0, 1, 2] : [0]).map((i) => ({ id: `wait-${p.n}-${i}`, wait: p, i })));
    const soon = V.options.filter((o) => o.soon);
    const items = [...drawn(), ...soon, ...frames];
    list(mine, items, (o) => o.id + (o.art || ''), (o) => (o.art ? option(o) : frame()), (el, o) => {
      if (o.art) return syncOption(el, o);
      attr(el, 'data-live', live());
      set(el.querySelector('span span'), o.soon ? `Drawing: ${o.title}` : o.wait.words ? `${waitingWords(o.wait, 'Drawing')}: ${o.wait.words}` : waitingWords(o.wait, waitedLong() ? 'Still drawing' : 'Drawing'));
    });
    mine.hidden = !items.length;
    set(title, drawn().length ? `Which one is ${V.brand}?` : `Drawing for ${V.brand}`);
    if (!items.length) set(title, 'Choose a picture');
    set(lead, drawn().length ? "Pick the one you'd put on the sign. You can ask for more below." : items.length ? 'Your pictures land here as they are ready. Meanwhile, see the ideas you liked on three plain objects.' : 'These are the ideas you liked, on three plain objects. Ask below for something closer to home.');
    const wantOpen = !drawn().length;
    if (autoOpen !== wantOpen) { more.open = wantOpen; autoOpen = wantOpen; }
    set(form.lastChild, alone ? 'Add to my message' : 'Draw it');
    list(others, starters(), (o) => o.id, option, syncOption);
  }, stand: () => (S.pick ? `Your pick: ${S.pick.title}.` : 'Nothing picked yet.'), skip: () => (!S.pick && V.pending.some((p) => p.for === 'options') ? 'Collect while it draws' : ''), onskip: () => step(2), next: () => 'Go and collect',
  go() { if (!S.pick) return nudge('Pick one picture first. You can change it later.'); step(2); } };
}

// ---- Step 3: Collect -------------------------------------------------------

const canvasBlob = (c, type = 'image/jpeg') => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('empty'))), type, 0.9));
const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('not a picture')); i.src = src; });
function crop(img, x, y, w, ht, max) {
  const k = Math.min(1, max / Math.max(w, ht));
  const c = h('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(ht * k)) });
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, x, y, w, ht, 0, 0, c.width, c.height);
  return canvasBlob(c);
}
const FINE = ['image/png', 'image/jpeg', 'image/webp'];
async function dataUrl(b) {
  const u = URL.createObjectURL(b);
  try {
    const i = await loadImage(u);
    const small = await crop(i, 0, 0, i.naturalWidth, i.naturalHeight, 900);
    return { file: await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(small); }) };
  } finally { URL.revokeObjectURL(u); }
}
async function hang(blob, name, from) { // the original goes in untouched when the project can take it
  let b = blob;
  if (!FINE.includes(b.type) || b.size > 10 * 1024 * 1024) {
    const u = URL.createObjectURL(blob);
    try { const i = await loadImage(u); b = await crop(i, 0, 0, i.naturalWidth, i.naturalHeight, 2600); } finally { URL.revokeObjectURL(u); }
  }
  const { file } = alone ? await dataUrl(b) : await post('/picture', b, b.type);
  if (S.refs.some((r) => r.file === file)) return 'twice';
  change((s) => s.refs.push({ id: `r${++s.n}`, name: name.slice(0, 60), file, from }));
  return 'ok';
}
const LINK = /^https:\/\/(?:www\.)?(?:miro\.com\/app\/board\/|figma\.com\/(?:board|file|design)\/)\S+$/i;

function buildCollect() {
  const title = h('h1', { tabIndex: -1 }, 'Find three that do this');
  const lead = h('p', { className: 'lead' });
  const dl = Object.fromEntries(['look', 'where', 'skip'].map((k) => [k, h('dd', { className: 'soft' })]));
  const notes = h('dl', { className: 'notes' }, [['Look for', 'look'], ['Good places', 'where'], ["Doesn't count", 'skip']].map(([t, k]) => h('div', null, h('dt', null, t), dl[k])), h('div', null, h('dt', null, 'And one you dislike'), h('dd', { className: 'soft' }, 'It shows where the edge is.')));

  // your pictures
  const ownMsg = h('p', { className: 'small soft', role: 'status' }, `Screenshots are fine. They stay in ${alone ? 'this browser' : 'your project folder'}.`);
  let board = null;
  const addFiles = async (files) => {
    const all = [...files].slice(0, 12);
    if (!all.length) return;
    let ok = 0; let twice = 0; const bad = [];
    for (const [i, f] of all.entries()) {
      set(ownMsg, all.length > 1 ? `Adding ${i + 1} of ${all.length}` : 'Adding it');
      try { if ((await hang(f, (f.name || '').replace(/\.[^.]+$/, '') || 'Pasted picture', 'you')) === 'twice') twice++; else ok++; } catch (err) { bad.push(/pdf$/i.test(f.name) ? `${f.name} is a PDF. Export it as PNG first.` : err.code === 409 ? 'That is plenty; remove one to add another.' : err.offline ? "One didn't save because the page lost its connection. Drop it again in a moment." : `${f.name || 'One file'} can't be opened as a picture. A screenshot of it will work.`); }
    }
    set(ownMsg, [ok ? `Added ${plural(ok, 'picture')}.` : '', twice ? 'You already have that one.' : '', ...new Set(bad), files.length > 12 ? 'I took the first 12. Add the rest in another go.' : ''].filter(Boolean).join(' '));
  };
  const fileInput = (multiple, then) => h('input', { type: 'file', accept: 'image/*', multiple, onchange: (ev) => { then(ev.target.files); ev.target.value = ''; } });
  const ownInput = fileInput(true, addFiles);
  ownInput.setAttribute('aria-label', 'Choose pictures');
  const ownPanel = h('div', { className: 'panel' }, h('div', { className: 'drop' }, h('h2', null, 'Drop pictures here'), h('p', { className: 'soft' }, 'Or paste one, or'), h('span', { className: 'pickfile' }, h('span', { className: 'btn main', 'aria-hidden': 'true' }, 'Choose pictures'), ownInput)), ownMsg);

  // a board
  const boardMsg = h('p', { className: 'small soft', role: 'status' });
  const img = h('img', { alt: 'Your board', draggable: false });
  const box = h('i', { hidden: true });
  const cut = h('div', null, img, box);
  const bench = h('div', { className: 'panel', hidden: true }, h('p', null, 'Drag a box around one picture, or tap two opposite corners. Repeat for each one you want.'), h('div', { className: 'board', tabIndex: 0, role: 'group', 'aria-label': 'Your board. Drag to cut out a picture.' }, cut), h('div', { className: 'row' }, btn('Add the whole board as one picture', () => take(0, 0, 1, 1)), btn('Done with this board', () => { board = null; URL.revokeObjectURL(img.src); bench.hidden = true; boardStart.hidden = false; set(boardMsg, ''); })));
  const openBoard = async (files) => {
    const f = files[0];
    if (!f) return;
    const u = URL.createObjectURL(f);
    try { board = await loadImage(u); img.src = u; bench.hidden = false; boardStart.hidden = true; set(boardMsg, ''); } catch { URL.revokeObjectURL(u); set(boardMsg, "That file can't be opened as a picture. Export the board as PNG or JPG."); }
  };
  const boardInput = fileInput(false, openBoard);
  boardInput.setAttribute('aria-label', 'Choose a board export');
  const link = h('input', { type: 'text', id: 'link', inputMode: 'url', maxLength: 400, autocomplete: 'off', placeholder: 'https://miro.com/app/board/…', oninput: () => { S.link = link.value.trim(); save(); syncLink(); } });
  const linkMsg = h('p', { className: 'small soft', role: 'status' });
  const syncLink = () => set(linkMsg, !S.link ? `${V.agent} can open the board itself if it has a Miro or Figma connection.` : LINK.test(S.link) ? `${V.agent} gets this link when you carry on.` : "That isn't a Miro or FigJam board link. For anything else, use a screenshot.");
  const boardStart = h('div', { className: 'drop' }, h('h2', null, 'Drop a board export here'), h('p', { className: 'soft' }, 'Export it from Miro or FigJam as PNG or JPG, then cut out what you want.'), h('span', { className: 'pickfile' }, h('span', { className: 'btn main', 'aria-hidden': 'true' }, 'Choose a board export'), boardInput));
  const boardPanel = h('div', { className: 'panel' }, boardStart, bench, boardMsg, h('label', { htmlFor: 'link' }, "Or paste the board's link", link), linkMsg);
  let from = null; let corner = null;
  const at = (ev) => { const q = cut.getBoundingClientRect(); const c = (v) => Math.max(0, Math.min(1, v)); return [c((ev.clientX - q.left) / q.width), c((ev.clientY - q.top) / q.height)]; };
  const show = (a, b) => { box.hidden = false; Object.assign(box.style, { left: `${Math.min(a[0], b[0]) * 100}%`, top: `${Math.min(a[1], b[1]) * 100}%`, width: `${Math.abs(a[0] - b[0]) * 100}%`, height: `${Math.abs(a[1] - b[1]) * 100}%` }); };
  async function take(x, y, X, Y) {
    corner = null; box.hidden = true;
    const W = board.naturalWidth; const H = board.naturalHeight; const w = Math.abs(X - x) * W; const ht = Math.abs(Y - y) * H;
    if (w < 24 || ht < 24) return set(boardMsg, 'That box was too small. Try again.');
    try { const b = await crop(board, ...[Math.min(x, X) * W, Math.min(y, Y) * H, w, ht].map(Math.round), 2000); const r = await hang(b, `From the board, ${S.refs.filter((q) => q.from === 'board').length + 1}`, 'board'); set(boardMsg, r === 'twice' ? 'You already have that one.' : 'Added. Cut out another, or carry on.'); } catch (err) { set(boardMsg, err.offline ? "That one didn't save because the page lost its connection. Cut it again in a moment." : "That one didn't save. Try again."); }
  }
  cut.addEventListener('pointerdown', (ev) => { if (ev.button === 0) from = { p: at(ev), x: ev.clientX, y: ev.clientY }; });
  addEventListener('pointermove', (ev) => { if (from) show(from.p, at(ev)); });
  addEventListener('pointercancel', () => { from = null; box.hidden = true; });
  addEventListener('pointerup', (ev) => {
    if (!from) return;
    const d = from; const p = at(ev); from = null;
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 10) return take(...d.p, ...p);
    if (corner) return take(...corner, ...p);
    corner = p; show([p[0] - 0.004, p[1] - 0.004], [p[0] + 0.004, p[1] + 0.004]); set(boardMsg, 'Now tap the opposite corner.');
  });

  // the agent's finds
  const findBtn = btn('', async () => { await ask('find_more', { like: V.finds.filter((f) => S.finds[f.id] === 1).map((f) => f.id) }); });
  const findLead = h('p');
  const grid = h('div', { className: 'finds' });
  const decide = (f, n) => () => change((s) => {
    s.finds[f.id] = s.finds[f.id] === n ? 0 : n;
    s.refs = s.refs.filter((r) => r.id !== `f-${f.id}`);
    if (s.finds[f.id] === 1) s.refs.push({ id: `f-${f.id}`, name: f.title, file: f.art, from: 'claude' });
  });
  const find = (f) => {
    const keep = btn('Keep', decide(f, 1), { 'aria-label': `Keep ${f.title}` }); const skip = btn('Skip', decide(f, -1), { 'aria-label': `Skip ${f.title}` });
    const why = h('p', { className: 'small', hidden: true }, f.why || '');
    const e = h('article', { className: 'find' }, h('span', { className: 'hang' }, h('img', { src: artOf(f.art), alt: f.alt || '' })), h('h3', null, f.title), h('div', { className: 'pair' }, keep, skip), why, h('p', { className: 'small soft' }, [f.by, f.date].filter(Boolean).join(', '), f.by || f.date ? '. ' : '', h('a', { href: f.url, target: '_blank', rel: 'noopener noreferrer' }, f.source || new URL(f.url).hostname), `, ${f.licence}.`));
    Object.assign(e, { keep, skip, why });
    return e;
  };
  const findPanel = h('div', { className: 'panel' }, findLead, grid, h('div', null, findBtn));

  const PANELS = [['own', 'Your pictures', ownPanel], ['board', 'A board', boardPanel], ['finds', '', findPanel]];
  const tabs = PANELS.map(([k, t, p], i) => {
    const b = h('button', { type: 'button', role: 'tab', id: `tab-${k}`, onclick: () => change((s) => { s.tab = k; }), onkeydown: (ev) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (!d) return; ev.preventDefault(); let j = (i + d + 3) % 3; if (tabs[j].hidden) j = (j + d + 3) % 3; change((s) => { s.tab = PANELS[j][0]; }); tabs[j].focus(); } }, t);
    attr(p, 'role', 'tabpanel'); attr(p, 'aria-labelledby', b.id);
    return b;
  });
  const wall = h('ul', { className: 'hung' });
  let gone = null; // the last removed picture, until something else changes
  const undoBtn = btn('Undo', () => { const g = gone; gone = null; change((s) => { s.refs.splice(g.at, 0, g.r); if (g.r.from === 'claude') s.finds[g.r.id.slice(2)] = 1; }); announce(`${g.r.name} is back`); });
  const undoText = h('span');
  const undo = h('div', { className: 'row', hidden: true }, undoText, undoBtn);
  const wallBox = h('section', { className: 'panel' }, h('h2', null, 'Collected so far'), undo, wall);
  const e = h('section', { className: 'step' }, h('div', { className: 'split' }, h('div', { className: 'notes' }, title, lead, notes), h('div', { className: 'work' }, h('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Where pictures come from' }, tabs), ownPanel, boardPanel, findPanel, wallBox)));

  const isHere = () => S.step === 2;
  const over = (on) => e.classList.toggle('over', on);
  addEventListener('dragover', (ev) => { if (isHere()) { ev.preventDefault(); over(true); } });
  addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) over(false); });
  addEventListener('drop', (ev) => {
    ev.preventDefault(); over(false);
    if (!isHere()) return;
    const f = ev.dataTransfer?.files;
    if (S.tab === 'board' && !board && f?.length) return openBoard(f);
    if (S.tab !== 'own') change((s) => { s.tab = 'own'; });
    if (!f?.length) return set(ownMsg, 'That site only handed over a link. Save the picture or take a screenshot, then drop that here.');
    addFiles(f);
  });
  addEventListener('paste', (ev) => { const f = [...(ev.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/')); if (isHere() && f.length) { ev.preventDefault(); if (S.tab !== 'own') change((s) => { s.tab = 'own'; }); addFiles(f); } });

  return { e, sync() {
    const I = IDEAS[S.pick?.idea] || IDEAS[liked()[0]] || IDEAS.flip;
    set(lead, `You ${S.pick ? 'picked' : 'like'} "${I.name}". Look for pictures that work the same way, in any style and about anything.`);
    for (const k of ['look', 'where', 'skip']) set(dl[k], I[k]);
    tabs[2].hidden = Boolean(alone) && !V.finds.length;
    findBtn.hidden = Boolean(alone);
    PANELS.forEach(([k, , p], i) => { const on = S.tab === k; p.hidden = !on; attr(tabs[i], 'aria-selected', on); tabs[i].tabIndex = on ? 0 : -1; attr(tabs[i], 'aria-controls', p.id || (p.id = `panel-${k}`)); });
    set(tabs[2], `Ask ${V.agent}`);
    if (document.activeElement !== link && link.value !== S.link) link.value = S.link;
    syncLink();
    const wait = V.pending.filter((p) => p.for === 'finds');
    const finds = V.finds.filter((f) => f.art);
    list(grid, [...finds, ...wait.flatMap((p) => [0, 1].map((i) => ({ id: `wait-${p.n}-${i}`, wait: p })))], (f) => f.id + (f.art || ''), (f) => (f.art ? find(f) : frame()), (el, f) => {
      if (!f.art) { attr(el, 'data-live', live()); return set(el.querySelector('span span'), waitingWords(f.wait, 'Looking')); }
      const v = S.finds[f.id] || 0;
      attr(el, 'data-v', v); attr(el.keep, 'aria-pressed', v === 1); attr(el.skip, 'aria-pressed', v === -1); set(el.keep, v === 1 ? 'Kept' : 'Keep'); set(el.skip, v === -1 ? 'Skipped' : 'Skip'); el.why.hidden = !v || !f.why;
    });
    set(findLead, finds.length ? 'Same idea, other subjects and styles. Keep the ones that do it for you.' : `${V.agent} can search museum collections and free picture libraries for the same idea.`);
    set(findBtn, finds.length ? 'Find more like the ones I kept' : 'Find some for me'); findBtn.disabled = wait.length > 0;
    if (gone && S.refs.some((x) => x.id === gone.r.id)) gone = null;
    undo.hidden = !gone; if (gone) set(undoText, `Removed ${gone.r.name}.`);
    wallBox.hidden = !S.refs.length && !gone;
    list(wall, S.refs, (r) => r.id, (r) => h('li', null, h('img', { src: pictureOf(r), alt: r.name }), h('span', null, r.name), h('button', { type: 'button', className: 'link', 'aria-label': `Remove ${r.name}`, onclick: () => { gone = { r, at: S.refs.findIndex((x) => x.id === r.id) }; change((s) => { s.refs = s.refs.filter((x) => x.id !== r.id); if (r.from === 'claude') s.finds[r.id.slice(2)] = 0; }); undoBtn.focus(); } }, 'Remove')));
  }, stand: () => (S.refs.length < 3 ? `${S.refs.length} of 3 collected.` : `${S.refs.length} collected. That's enough to test.`), next: () => (S.refs.length ? 'Test what makes them work' : 'Skip for now'),
  async go() {
    if (!S.refs.length) return finish();
    const key = [own().map((r) => r.file).join(), LINK.test(S.link) ? S.link : ''].join('|');
    if (key !== '|' && S.asked.collected !== key) { S.asked.collected = key; ask('collected'); }
    S.at = (S.refs.find((r) => !tested(r)) || S.refs[0]).id;
    step(3);
  } };
}

// ---- Step 4: Test ----------------------------------------------------------

function buildTest() {
  const title = h('h1', { tabIndex: -1 }, 'Cover the clever bit');
  const img = h('img', { alt: '' });
  const disc = h('b', { hidden: true });
  const here = () => S.refs.find((r) => r.id === S.at) || S.refs[0];
  const shot = h('button', { type: 'button', className: 'shot', onclick: (ev) => {
    const q = shot.getBoundingClientRect();
    const key = ev.detail === 0; // pressed from the keyboard: start in the middle, then use the arrows
    put(key ? 50 : (ev.clientX - q.left) / q.width * 100, key ? 50 : (ev.clientY - q.top) / q.height * 100);
  }, onkeydown: (ev) => { const v = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[ev.key]; const r = here(); if (!v || !r) return; ev.preventDefault(); put((r.x ?? 50) + v[0], (r.y ?? 50) + v[1]); } }, img, disc);
  const put = (x, y) => { const c = (n) => Math.round(Math.max(3, Math.min(97, n)) * 10) / 10; change(() => { const r = here(); Object.assign(r, { x: c(x), y: c(y) }, r.holds ? { holds: null, idea: '' } : {}); }); disc.classList.remove('lands'); void disc.offsetWidth; disc.classList.add('lands'); };
  const strip = h('div', { className: 'strip', role: 'group', 'aria-label': 'Your pictures' });
  const name = h('h2');
  const tap = h('p', null, 'Tap the spot that makes this picture work. With a keyboard, use the arrow keys.');
  const falls = btn('No, it falls apart', () => change(() => { Object.assign(here(), { holds: false, idea: '' }); }));
  const holds = btn('Yes, it still works', () => change(() => { Object.assign(here(), { holds: true, idea: '' }); }));
  const q1 = h('div', null, h('p', null, 'With that covered, does it still make its point?'), h('div', { className: 'row', role: 'group', 'aria-label': 'Does it still make its point?' }, falls, holds));
  const nice = btn(OTHER.none, () => change(() => { here().idea = 'none'; }));
  const again = h('div', null, h('p', null, 'Then the idea is somewhere else. Tap another spot, or:'), h('div', null, nice));
  const pickIdea = h('select', { id: 'idea', onchange: () => change(() => { here().idea = pickIdea.value; }) }, h('option', { value: '' }, 'Choose one'), Object.keys(IDEAS).map((i) => h('option', { value: i }, IDEAS[i].name)), Object.keys(OTHER).map((i) => h('option', { value: i }, OTHER[i])));
  const says = h('input', { type: 'text', id: 'says', maxLength: 140, autocomplete: 'off', oninput: () => { here().says = says.value; save(); } });
  const dislike = btn('This is one I dislike', () => change(() => { const r = here(); r.dislike = !r.dislike; }));
  const q2 = h('div', null, h('label', { htmlFor: 'idea' }, 'What was that spot doing?', pickIdea));
  const q3 = h('div', null, h('label', { htmlFor: 'says' }, 'What does it say to you? (optional)', says), h('div', null, dislike));
  const e = h('section', { className: 'step' }, h('div', { className: 'split test' }, h('div', { className: 'notes' }, title, h('p', { className: 'lead' }, "If the picture falls apart with it covered, you've found the idea.")), h('div', { className: 'stagepic' }, shot, strip), h('div', { className: 'quiz' }, name, tap, q1, again, q2, q3)));
  let shown = '';
  return { e, sync() {
    const r = here();
    if (!r) return;
    if (shown !== r.id) { shown = r.id; img.src = pictureOf(r); img.alt = r.name; says.value = r.says || ''; attr(shot, 'aria-label', `${r.name}. Tap the spot that makes it work, or use the arrow keys to move the cover.`); }
    set(name, S.refs.length > 1 ? `Picture ${S.refs.indexOf(r) + 1} of ${S.refs.length}` : 'Your picture');
    const placed = Number.isFinite(r.x);
    disc.hidden = !placed;
    if (placed) Object.assign(disc.style, { left: `${r.x}%`, top: `${r.y}%` });
    tap.hidden = placed;
    q1.hidden = !placed;
    attr(falls, 'aria-pressed', r.holds === false); attr(holds, 'aria-pressed', r.holds === true);
    again.hidden = r.holds !== true; attr(nice, 'aria-pressed', r.idea === 'none');
    q2.hidden = r.holds !== false;
    if (pickIdea.value !== (r.idea || '')) pickIdea.value = r.idea || '';
    q3.hidden = !r.idea;
    attr(dislike, 'aria-pressed', Boolean(r.dislike));
    list(strip, S.refs, (x) => x.id, (x) => h('button', { type: 'button', onclick: () => change((s) => { s.at = x.id; }) }, h('img', { src: pictureOf(x), alt: '' })), (el, x) => { attr(el, 'aria-current', x.id === r.id ? 'true' : null); attr(el, 'data-done', tested(x)); attr(el, 'aria-label', `${x.name}${tested(x) ? ', tested' : ''}`); });
    strip.hidden = S.refs.length < 2;
  }, stand: () => `${S.refs.filter(tested).length} of ${S.refs.length} tested.`,
  next: () => (S.refs.some((r) => !tested(r) && r !== here()) ? 'Next picture' : S.pick ? 'See my direction' : 'Pick a picture'),
  skip: () => (S.refs.some((r) => !tested(r) && r !== here()) ? 'Skip the rest' : ''),
  onskip: finish,
  go() {
    const i = S.refs.indexOf(here());
    const to = [...S.refs.slice(i + 1), ...S.refs.slice(0, i)].find((r) => !tested(r));
    if (!to) return finish();
    change((s) => { s.at = to.id; }); shot.focus({ preventScroll: true }); scrollTo({ top: 0 });
  } };
}

// ---- Step 5: Direction -----------------------------------------------------

const signature = () => JSON.stringify([S.pick, S.react, S.refs, S.finds, S.link]);

function message() {
  const lines = [`Here is my visual direction for ${V.brand}.`, '', `Picture: ${S.pick.title}`, `Idea: ${ideaName(S.pick.idea)}`];
  const no = Object.keys(IDEAS).filter((i) => S.react[i] === -1).map(ideaName);
  if (no.length) lines.push(`Turned down: ${no.join(', ')}`);
  if (own().length) lines.push(`My pictures, attached: ${own().map((r, i) => `p${i + 1} ${r.name}${r.idea ? `, ${ideaName(r.idea).toLowerCase()}` : ''}${r.dislike ? ' (dislike)' : ''}`).join('; ')}`);
  if (S.wants?.length) lines.push(`Please also draw: ${S.wants.join('; ')}`);
  if (LINK.test(S.link)) lines.push(`Board: ${S.link}`);
  lines.push('', 'This is a preference, not an approval.', '', '```json', JSON.stringify({ ...S, sent: '', refs: S.refs.map((r) => ({ ...r, file: r.from === 'claude' ? r.file : '' })) }), '```');
  return lines.join('\n');
}

function buildDirection() {
  const title = h('h1', { tabIndex: -1 });
  const pic = h('div');
  const about = h('p');
  const done = h('div', { className: 'done', role: 'status', hidden: true });
  const agree = h('h2'); const agreeText = h('p'); const tally = h('div', { className: 'tally' });
  const swap = btn('', () => { change((s) => { const top = leaning(); const o = drawn().find((x) => x.idea === top); s.pick = o ? { id: o.id, title: o.title, object: o.object || o.title, idea: o.idea, art: o.art } : { id: `start-key-${top}`, title: `Key: ${IDEAS[top].name.toLowerCase()}`, object: 'key', idea: top, starter: 'key' }; }); });
  const readHead = h('h2'); const read = h('p');
  const fails = h('p'); const against = h('p', { className: 'soft' });
  const words = h('textarea', { readOnly: true, rows: 9, 'aria-label': 'Your message' });
  const note = h('p', { className: 'small', role: 'status' });
  const copy = btn('Copy my direction', () => navigator.clipboard.writeText(words.value).then(() => set(note, 'Copied. Paste it into the chat, and attach your pictures.'), () => { words.select(); set(note, 'Copying was blocked here. The message is selected, so copy it by hand.'); }));
  let room = null;
  const send = btn('Send to Claude', () => {
    set(note, '');
    room.sendToClaudeSession({ choice: words.value }, { deliver: 'userActivation' in MessageEvent.prototype ? 'send' : 'stage' }).then(() => set(note, 'Check the channel.'), () => set(note, 'This may not have reached Claude.'));
  }, { hidden: true });
  if (alone) self.claude?.use?.('room').then(async (x) => { room = x; send.hidden = (await x?.canSendToClaudeSession?.().catch(() => 'off')) !== 'available'; }).catch(() => {});
  const hand = h('div', { className: 'done', hidden: true }, h('h2', null, 'Send this to the chat'), h('p', null, "Paste it where the work on your brand is happening. Your own pictures don't travel with it, so attach them in the same message."), words, h('div', { className: 'row' }, copy, send), note);
  const e = h('section', { className: 'step' }, done, hand, h('div', { className: 'hero' }, pic, h('div', null, title, about)), h('div', { className: 'cols' }, h('section', null, agree, agreeText, tally, h('div', null, swap)), h('section', null, readHead, read, h('h2', null, 'What to watch'), fails, against)));
  const good = () => own().filter((r) => tested(r) && !r.dislike && r.idea !== 'none');
  const leaning = () => { const n = {}; good().forEach((r) => { n[r.idea] = (n[r.idea] || 0) + 1; }); const top = Object.keys(n).filter((i) => IDEAS[i] && i !== S.pick?.idea).sort((a, b) => n[b] - n[a])[0]; return top && n[top] > (n[S.pick?.idea] || 0) && n[top] > good().length / 2 ? top : null; };
  let shown = '';
  return { e, sync() {
    const p = S.pick;
    if (!p) return;
    const I = IDEAS[p.idea];
    if (shown !== p.id + p.art) { shown = p.id + p.art; pic.replaceChildren(pickArt()); }
    set(title, p.title); set(about, `${I.tells} It tends to say: "${I.says}"`);
    const g = good(); const same = g.filter((r) => r.idea === p.idea).length; const lean = leaning();
    set(agree, !g.length ? 'Nothing of yours to compare yet' : same === g.length ? 'Your pictures agree with you' : `${same} of your ${plural(g.length, 'picture')} ${same === 1 ? 'works' : 'work'} this way`);
    set(agreeText, !g.length ? "That's fine for a first look, but the direction rests on one choice until you collect and test a few." : lean ? `You picked "${I.name}", but what you brought back leans towards "${ideaName(lean)}". What you collect is often the better clue.` : same ? 'What you picked and what you collected point the same way.' : "What you collected doesn't back up your pick yet. Find a few more, or look again.");
    swap.hidden = !lean; if (lean) set(swap, `Switch to "${ideaName(lean)}"`);
    list(tally, S.refs.filter(tested), (r) => r.id, (r) => h('img', { src: pictureOf(r), alt: `${r.name}: ${ideaName(r.idea)}` }));
    const reading = V.pending.some((q) => q.for === 'read');
    readHead.hidden = read.hidden = !reading && !V.read;
    set(readHead, `What ${V.agent} sees`); set(read, reading ? (live() ? `${V.agent} is looking at your pictures.` : `${V.agent} will look at your pictures when it's back.`) : V.read || ''); read.classList.toggle('soft', reading);
    set(fails, `It fails if ${I.fails}`);
    const no = Object.keys(IDEAS).filter((i) => S.react[i] === -1).map(ideaName);
    set(against, `${no.length ? `You turned down: ${no.join(', ')}. ` : ''}Type, colour and finish come after the idea.`);
    if (alone) { hand.hidden = S.sent !== signature(); if (!hand.hidden && words.value !== message()) words.value = message(); }
    const sent = V.finished && S.sent === signature();
    const arrived = sent && V.finished <= delivered;
    if (sent && done.dataset.arrived !== String(arrived)) { done.dataset.arrived = arrived; done.replaceChildren(h('h2', null, arrived ? `${V.agent} has your direction` : 'Your direction is saved'), h('p', null, arrived ? 'The work carries on in the chat. You can close this page, or keep changing things and send it again.' : `${V.agent} isn't listening right now. Go to the chat and say "carry on", and it picks this up.`)); }
    done.hidden = !sent;
  }, stand: () => ((V.finished || alone) && S.sent === signature() ? (alone ? 'Your message is ready above.' : 'Sent.') : S.sent ? "You've changed something since you sent it." : 'This is a preference. Final sign-off stays a separate step.'),
  next: () => ((V.finished || alone) && S.sent === signature() ? '' : S.sent ? 'Send the new version' : 'This is my direction'),
  async go() { const was = S.sent; S.sent = signature(); if (await ask('finished')) scrollTo({ top: 0, behavior: 'smooth' }); else S.sent = was; sync(); } };
}

// ---- Putting it together ---------------------------------------------------

const steps = [buildReact(), buildPicture(), buildCollect(), buildTest(), buildDirection()];
$('main').replaceChildren(...steps.map((s) => s.e));
const NEEDS = [() => true, () => liked().length > 0, () => liked().length > 0, () => S.refs.length > 0, () => Boolean(S.pick)];
function finish() { if (S.pick) return step(4); step(1); nudge('One thing left: pick a picture.'); }
$('steps').append(...STEPS.map((t, i) => h('li', null, h('button', { type: 'button', onclick: () => step(i) }, t))));
$('next').addEventListener('click', () => steps[S.step].go());
$('skip').addEventListener('click', () => steps[S.step].onskip?.());

function step(i, fromHistory) {
  if (!NEEDS[i]()) return;
  change((s) => { s.step = i; });
  if (!fromHistory) history.pushState({ step: i }, '', `#${STEPS[i].toLowerCase()}`);
  const e = steps[i].e;
  e.classList.remove('enter'); void e.offsetWidth; e.classList.add('enter');
  scrollTo(0, 0);
  e.querySelector('h1').focus({ preventScroll: true });
}
addEventListener('popstate', (ev) => { if (ready && Number.isInteger(ev.state?.step)) step(ev.state.step, true); });

function agentWords() {
  const is = agent.is === 'starting' && Date.now() - agent.since > 30_000 ? 'away' : agent.is;
  if (alone) return 'Nothing is sent until you send it';
  const busy = Date.now() - agent.since > 180_000;
  if (lost) return Date.now() - lost < 20_000 ? 'Lost the connection. Your picks are safe; trying again.' : `Still no connection. Ask ${V.agent} in the chat to open the picker again.`;
  return { starting: `Waiting for ${V.agent}`, listening: `${V.agent} is ready`, working: busy ? `${V.agent} has been quiet for a while. Your picks are saved; check the chat.` : V.say || `${V.agent} is on it`, away: `${V.agent} isn't listening. Your picks are saved; say "carry on" in the chat.`, stopped: `${V.agent} closed this session. Your picks are saved.` }[is];
}

let wallKey = '';
function sync() {
  if (!ready) return;
  if (!NEEDS[S.step]()) S.step = NEEDS[S.step - 1]?.() ? S.step - 1 : 0;
  set($('brand'), V.brand); set($('line'), V.line || '');
  document.title = `${STEPS[S.step]}, ${V.brand}`;
  [...$('steps').children].forEach((li, i) => { const b = li.firstChild; attr(b, 'aria-current', i === S.step ? 'step' : null); b.disabled = !NEEDS[i](); });
  steps.forEach((s, i) => { s.e.hidden = i !== S.step; });
  const s = steps[S.step];
  s.sync();
  const stand = $('stand');
  set(stand, nudged || s.stand()); attr(stand, 'data-nudge', nudged ? '' : null);
  const next = s.next(); $('next').hidden = !next; set($('next'), next);
  const skip = s.skip?.() || ''; $('skip').hidden = !skip; set($('skip'), skip);
  attr($('agent'), 'data-is', lost ? 'lost' : agent.is); set($('agent-text'), agentWords());
  const hung = [S.pick && { k: S.pick.id + S.pick.art, make: pickArt }, ...S.refs.slice(-6).map((r) => ({ k: r.id, make: () => h('img', { src: pictureOf(r), alt: '' }) }))].filter(Boolean);
  const key = hung.map((x) => x.k).join();
  if (key !== wallKey) { wallKey = key; list($('wall'), hung, (x) => x.k, (x) => x.make()); }
}
setInterval(sync, 15_000);

// ---- Live link to the project ----------------------------------------------

function begin(d) {
  if (!ready || !timer) S = { ...fresh(), ...d.state }; // our own unsaved change wins over what was stored
  V = d.view; agent = d.agent; delivered = d.delivered; lost = 0;
  if (!ready) { ready = true; history.replaceState({ step: S.step }, '', `#${STEPS[S.step].toLowerCase()}`); steps[0].e.classList.add('enter'); }
  sync();
}
if (alone) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(alone.id)) || {}; } catch { /* first visit */ }
  begin({ state: saved, view: alone.view, agent: { is: 'alone', since: Date.now() }, delivered: 0 });
}

const feed = alone ? new EventTarget() : new EventSource('/live');
feed.addEventListener('start', (ev) => begin(JSON.parse(ev.data)));
feed.addEventListener('view', (ev) => {
  const was = { o: drawn().length, f: V.finds.length, r: V.read };
  V = JSON.parse(ev.data);
  sync();
  const o = drawn().length - was.o;
  if (o > 0 && S.step !== 1) nudge(`${plural(o, 'new picture')} from ${V.agent}, under Picture.`);
  const f = V.finds.length - was.f;
  if (o > 0 && S.step === 1) announce(`${plural(o, 'new picture')} from ${V.agent}`); else if (f > 0) announce(`${V.agent} found ${plural(f, 'picture')}`); else if (V.read && V.read !== was.r) announce(`${V.agent} looked at your pictures`);
});
feed.addEventListener('agent', (ev) => { agent = JSON.parse(ev.data); sync(); });
feed.addEventListener('seen', (ev) => { delivered = JSON.parse(ev.data); sync(); });
feed.addEventListener('state', (ev) => { const d = JSON.parse(ev.data); if (d.by !== me && !timer) { S = { ...fresh(), ...d.state, step: S.step }; sync(); } });
feed.onerror = () => { lost ||= Date.now(); sync(); };
