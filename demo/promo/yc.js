// The YC cut (record.mjs --cut yc): 20 s, English, no voice, in a wide frame (?format=16x9, 1920×1080) or a tall one
// (9x16, 1080×1920, for feeds whose own buttons cover the top tenth and the bottom sixth). It opens and closes on
// the end card, so a feed can loop it. Four beats, and each shows the Mac and the phone at once:
//   1. Work remotely from your phone: the Map of five Spaces, alive; a push on the phone, answered, turns its chat blue.
//   2. Sketch on the board with your agents: "Explain it on the board" from the phone; the agent's sticky notes land
//      on the Mac's board one by one, joined to what they explain (orbit sticky --to), its steps show on the phone.
//      Save as Note.
//   3. Agents write to your journal: AJournal's home on the Mac and the phone, where the board's note lands in
//      Acme › website.
//   4. Proactive adapts to how you work: the phone's Proactive list, Yes, send; the Mac's chat goes to work.
// The Real window and the phone run the web UI built by yc-live.mjs on its sample world (yc-world.mjs). Four copies
// of each take turns, so the next scene is ready before it fades in; what happens in one world is done in the
// others too. Each Mac copy has its own camera, close enough that the app's text reads.
import TEXT from './text.js';
import { DURATION } from './yc-timeline.js';

const $ = (s) => document.querySelector(s);
const FMT = new URLSearchParams(location.search).get('format') === '9x16' ? '9x16' : '16x9';
const TALL = FMT === '9x16';
document.body.classList.add(`f${FMT}`);
const L = TEXT.en;

// ------------------------------------------------------------------ easing
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const prog = (t, a, b) => clamp((t - a) / (b - a));
const lerp = (a, b, p) => a + (b - a) * p;
const inOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const soft = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2); // a gentler in-out for long camera moves
const out = (p) => 1 - Math.pow(1 - p, 3);
const outQuint = (p) => 1 - Math.pow(1 - p, 5);
const style = (sel, css) => Object.assign(typeof sel === 'string' ? $(sel).style : sel.style, css);

// ------------------------------------------------------------------ the frame
// win: the Real window (the app's own size VW×VH, drawn at s); phone: the phone's corner and size (418×872 at s).
// The tall frame: the window on top, the phone under its right corner, the caption beside the phone.
const LAYOUT = {
  '16x9': { W: 1920, H: 1080, VW: 1120, VH: 672, win: { x: 58, y: 200, s: 1.17 }, phone: { x: 1428, y: 150, s: 1.02 }, capW: 1800 },
  '9x16': { W: 1080, H: 1920, VW: 1000, VH: 700, win: { x: 40, y: 236, s: 1 }, phone: { x: 594, y: 850, s: 0.88 }, capW: 500 },
}[FMT];
const { VW, VH } = LAYOUT;
const WIN = LAYOUT.win;
style('#realWin', { width: `${VW}px`, height: `${VH}px`, transform: `translate(${WIN.x}px, ${WIN.y}px) scale(${WIN.s})` });
// over the Proactive copy: the window's plain colour with a hole for the card, so the card stands alone until the
// camera has brought it back to its chat, and the chat then fades in around it
// over the map's close view: the map's own background everywhere but the Spaces it is about, so no Space beside them
// is cut at the window's edge
const mapVeil = document.createElement('div');
$('#realWin').appendChild(mapVeil);
style(mapVeil, { position: 'absolute', left: 0, top: 0, width: `${VW}px`, height: `${VH}px`, zIndex: 2, pointerEvents: 'none', opacity: 0 });
const veil = document.createElement('div');
veil.id = 'cardVeil';
$('#realWin').appendChild(veil);
style(veil, { position: 'absolute', left: 0, top: 0, width: `${VW}px`, height: `${VH}px`, zIndex: 2, background: 'rgb(17, 18, 22)', pointerEvents: 'none', opacity: 0 });
const shadow = document.createElement('div');
shadow.id = 'winShadow';
$('#frame').insertBefore(shadow, $('#realWin'));
style(shadow, { width: `${VW}px`, height: `${VH}px`, transform: `translate(${WIN.x}px, ${WIN.y}px) scale(${WIN.s})` });
// Where a part of the app may go in the window (its own px).
const FULL = { x: 0, y: 0, w: VW, h: VH };
const PHONE_IN_WIN = { x: (LAYOUT.phone.x - WIN.x) / WIN.s, y: (LAYOUT.phone.y - WIN.y) / WIN.s };
// (the tall frame's phone covers only the window's lower right corner: the top is all but its last 50 px)
const FIT = TALL ? { full: FULL, top: { x: 0, y: 0, w: VW, h: PHONE_IN_WIN.y - 6 }, right: FULL } : { full: FULL, top: FULL, right: FULL };

// ------------------------------------------------------------------ static text
L.endTitle.forEach((s, i) => ($(`#endT${i}`).textContent = s));
$('#endSub').textContent = 'Mac · Windows · iPhone';
$('#endOss').textContent = L.endOss;

// ------------------------------------------------------------------ the timeline (video seconds)
const T = {
  open: [0.7, 1.1], // the end card gives way to the first beat
  pull: [1.2, 2.5], // the Map: from Acme out to all five Spaces
  flips: [[1.5, 'revenue-chart', 'idle'], [1.8, 'flaky-ci', 'working'], [2.1, 'store-screenshots', 'working'], [2.4, 'csv-export', 'working']],
  push: 1.3, // the push lands on the phone's lock screen
  unlock: 2.7, // a tap on it opens the chat that waits
  closer: [3.0, 3.7], // the Map comes close to the website project
  answer: 4.2, // a tap answers the question
  mac: 4.4, // the Mac's chat goes to work: blue
  b2: 5.6, // the board, and the chat it is explained from
  type: [6.0, 6.8], // "Explain it on the board", typed on the phone
  send: 7.0,
  sticks: [7.6, 8.4, 9.2], // the agent's three sticky notes
  reply: 9.8,
  cursor: { from: 10.0, to: 10.45, click: 10.75, hide: 11.05 }, // Save as Note
  b3: 11.1, // AJournal
  note: 11.8, // the note lands in Acme › website, on both
  b4: 13.9, // Proactive
  orb: 14.5, // the phone's Proactive button
  yes: 16.3, // Yes, send
  close: 19.0, // the end card comes back
};
const CAPS = [
  [T.open[0] + 0.3, T.b2 - 0.05],
  [T.b2 + 0.1, T.b3 - 0.05],
  [T.b3 + 0.1, T.b4 - 0.05],
  [T.b4 + 0.1, T.close - 0.05],
];
const ASK = 'Explain it on the board';
const JOURNAL_W = Math.round(VW / 1.45); // AJournal's text at 1.45× reads in both frames
const ANSWER = 'Yes, follow the system';
const STICKIES = [
  ['Max-Age is 30 minutes, set in auth/session.ts', 'Session cookie'],
  ['A refresh never renews the cookie', 'Auth API'],
  ['Rows last 30 days, so 30 days is safe', 'Sessions table'],
];
const STEPS = STICKIES.map(([text, to]) => `orbit sticky "Logged out" "${text}" --to "${to}"`);
const DRAFT = 'Go on with the login tests: signing in, a wrong password and an expired session. Run the whole suite.';
const WORK = [
  '\u001b[32m\u23fa\u001b[0m \u001b[1mRead\u001b[0m(test/api/auth.test.ts)',
  '  \u001b[90m\u23bf  88 lines\u001b[0m',
  '\u001b[38;2;215;119;87m\u273b\u001b[0m Writing the login tests\u2026 \u001b[90m(esc to interrupt)\u001b[0m',
];
const REPLY = 'Done: three notes on the board, each next to the part it explains.';

// ------------------------------------------------------------------ the app
const Q = 'fixtures=1&demo=simple&theme=dark&features=proactive,journalActions,sessionSearch';
// Mac: 0 the Map, 1 the board, 2 the board with AJournal, 3 the chat Proactive's card is for.
// Phone: 0 the chat that waits (under the lock screen), 1 the chat the board is explained from, 2 AJournal, 3 Spaces.
const mains = [0, 1, 2, 3].map((i) => $(`#mac${i}`));
const phones = [0, 1, 2, 3].map((i) => $(`#ph${i}`));
mains.forEach((el, i) => (el.src = `/live/index.html?${Q}&os=mac${i === 0 ? '&dpr=4' : ''}`));
phones.forEach((el) => (el.src = `/live/index.html?${Q}&stage=phone`));
const bw = (i) => mains[i].contentWindow;
const bd = (i) => mains[i].contentDocument;
const pw = (i) => phones[i].contentWindow;
const pd = (i) => phones[i].contentDocument;
const worlds = () => [...mains.map((e) => e.contentWindow), ...phones.map((e) => e.contentWindow)];
window.stageBridge = () => {};

// .share-*: sharing a chat is not released yet, so it stays out of public videos; the rest: developer markers, the
// Map's key card, the rating after Yes. The window's buttons: Real.app leaves them room in its bar (data-lights).
const MAC_CSS = `
  .share-turn, .share-chat, .share-backdrop, .sb-fixtures, .map-hints, .map-hints-btn, .fixtures-tag, .chat-rate { display: none !important; }
  :root { --lights: 76px; }
  .promo-lights { position: fixed; left: 14px; top: 10px; z-index: 99999; display: flex; gap: 8px; pointer-events: none; }
  .promo-lights i { width: 12px; height: 12px; border-radius: 50%; background: #ff5f57; box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.25); }
  .promo-lights i:nth-child(2) { background: #febc2e; }
  .promo-lights i:nth-child(3) { background: #28c840; }
`;
const PHONE_CSS = '.toasts, .chat-rate, .share-turn, .share-chat, .share-backdrop, .m-notify, .sb-fixtures, .fixtures-tag, .tag-warn { display: none !important; }';
function injectCss(doc, css, id = 'promo-css') {
  if (!doc?.head || doc.getElementById(id)) return;
  const st = doc.createElement('style');
  st.id = id;
  st.textContent = css;
  doc.head.appendChild(st);
}
function macChrome(doc) {
  injectCss(doc, MAC_CSS);
  doc.documentElement.dataset.lights = '';
  if (!doc.querySelector('.promo-lights')) {
    const el = doc.createElement('div');
    el.className = 'promo-lights';
    el.innerHTML = '<i></i><i></i><i></i>';
    doc.body.appendChild(el);
  }
}

// ------------------------------------------------------------------ geometry
const visible = (doc, sel, re) => doc && [...doc.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0 && (!re || re.test(e.textContent)));
const rectOf = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
const union = (...bs) => {
  const x = Math.min(...bs.map((b) => b.x));
  const y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};
const pad = (b, p, q = p) => ({ x: b.x - p, y: b.y - q, w: b.w + 2 * p, h: b.h + 2 * q });
// a box of the app (its own px) → the camera that shows it whole, as large as the place for it allows, centred there
function crop(b, place = FULL, max = 3) {
  const s = Math.min(place.w / b.w, place.h / b.h, max);
  return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, s, fx: place.x + place.w / 2, fy: place.y + place.h / 2 };
}
const WHOLE = { cx: VW / 2, cy: VH / 2, s: 1, fx: VW / 2, fy: VH / 2 };
// the transform of a copy for a camera, kept inside the app's own edges (free: may look past them, the window is plain)
function placed(z) {
  const s = z.s;
  let tx = z.fx - z.cx * s;
  let ty = z.fy - z.cy * s;
  if (!z.free && s >= 1) {
    tx = clamp(tx, VW - VW * s, 0);
    ty = clamp(ty, VH - VH * s, 0);
  }
  return { s, tx, ty };
}
const mix = (a, b, p) => ({
  cx: lerp(a.cx, b.cx, p), cy: lerp(a.cy, b.cy, p), fx: lerp(a.fx, b.fx, p), fy: lerp(a.fy, b.fy, p),
  s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), p)), free: a.free && b.free,
});

// measured once, when first needed
const cache = {};
const once = (name, f) => () => (name in cache ? cache[name] : (cache[name] = f()));
// a chat on the Map (copy i), in the app's px
function chip(i, name) {
  const m = bw(i).__orbitMap;
  const r = m.rect(m.idOf(name));
  return r && { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 };
}
// the close view of the map: these Spaces, each with its head (name, counts, Enter) above its box
const FOCUS = TALL ? ['S:acme'] : ['S:acme', 'S:side', 'S:oss'];
const focusHoles = () => FOCUS.map((id) => region(0, id)).filter(Boolean).map((r) => ({ x: r.x - 12, y: r.y - 44, w: r.w + 24, h: r.h + 56 }));
const region = (i, id) => {
  const r = bw(i).__orbitMap.rect(id);
  return r && { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 };
};

// The board: its view (translate, scale) in copy i, and its elements in the board's own units
function boardView(i) {
  const g = visible(bd(i), '.board-ink > g');
  const m = g && /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
  if (!m) return null;
  const [x, y, z] = m.slice(1).map(Number);
  const r = g.ownerSVGElement.getBoundingClientRect();
  return { x: r.left + x, y: r.top + y, z, canvas: g.closest('.board-canvas') };
}
const toApp = (v, b) => ({ x: v.x + b.x * v.z, y: v.y + b.y * v.z, w: b.w * v.z, h: b.h * v.z });
function boardElements(i) {
  const b = bw(i).__orbitFixtureBoards('GET', '/api/boards/mfloginfx');
  const els = (b.scene || b.board?.scene).elements.filter((e) => !e.isDeleted);
  const label = (e) => els.find((t) => t.type === 'text' && t.containerId === e.id)?.text.replace(/\n/g, ' ') || '';
  const box = (e) => ({ x: Math.min(e.x, e.x + (e.width || 0)), y: Math.min(e.y, e.y + (e.height || 0)), w: Math.abs(e.width || 0), h: Math.abs(e.height || 0) });
  return {
    all: union(...els.map(box)),
    shape: (words) => box(els.find((e) => e.type !== 'text' && e.type !== 'arrow' && label(e).includes(words))),
    title: box(els.find((e) => e.type === 'text' && !e.containerId && /logged out/.test(e.text))),
    stickies: els.filter((e) => e.customData?.by === 'agent').map(box),
  };
}
// The board's view: everything (with the agent's notes to come) as large as its pane allows, as stage.jsx frameBoard
function frameBoard(i, b, p) {
  const v = boardView(i);
  if (!v || !v.canvas.clientWidth) return false;
  const el = v.canvas;
  const to = Math.min(1.4, (el.clientWidth - p.l - p.r) / b.w, (el.clientHeight - p.t - p.b) / b.h);
  const r = el.getBoundingClientRect();
  const wheel = (o) => el.dispatchEvent(new WheelEvent('wheel', { bubbles: false, cancelable: true, clientX: r.left, clientY: r.top, ...o }));
  wheel({ ctrlKey: true, deltaY: -Math.log(to / v.z) / 0.01 });
  const w = boardView(i);
  const left = p.l + (el.clientWidth - p.l - p.r - b.w * to) / 2;
  const top = p.t + (el.clientHeight - p.t - p.b - b.h * to) / 2;
  wheel({ deltaX: w.x - r.left - (left - b.x * to), deltaY: w.y - r.top - (top - b.y * to) });
  return true;
}

const Z = {
  // the Map: Acme close, then the whole window, then the website project with the chat that waits
  // the Spaces the close view is about, whole; the map's veil hides the ones beside them
  acme: once('acme', () => crop(pad(union(...focusHoles()), 16), FIT.top, 2.6)),
  wide: () => WHOLE,
  web: () => Z.acme(),
  // the board: the drawing; each of the agent's notes with the end of its arrow; all of it with Save as Note
  column: once('column', () => {
    const v = boardView(1);
    const e = cache.model;
    return crop(pad(toApp(v, union(e.title, e.shape('Browser'), e.shape('Sessions table'))), 34), FIT.right, 2.2);
  }),
  // in 9:16 the last note is as wide as the whole board: the board's own view, head and all, rather than one that cuts
  // the head at the edge
  stick: (k) => (TALL && k === STICKIES.length - 1 ? Z.board() : once(`stick${k}`, () => {
    const v = boardView(1);
    const s = cache.model.stickies[k];
    const t = cache.model.shape(STICKIES[k][1]);
    const e = cache.model;
    // the whole column with it, so no box is cut at the window's edge: the camera pans along the notes
    return crop(pad(toApp(v, union(e.title, e.shape('Browser'), e.shape('Sessions table'), s, t)), 30), FIT.top, 2.2);
  })()),
  board: once('board', () => {
    const v = boardView(1);
    const head = rectOf(visible(bd(1), '.board-head')); // whole: its title cut at the edge would read as a fragment
    return crop(union(pad(toApp(v, cache.model.all), 18), head), FIT.top, 1.6);
  }),
  // AJournal: its panel, made as wide as the window shows at this camera, so nothing of the board is beside it
  journal: () => {
    const r = rectOf(visible(bd(2), '.journal-panel'));
    cache.panel = r;
    return crop({ x: r.x, y: r.y, w: r.w, h: (r.w * FIT.top.h) / FIT.top.w }, FIT.top, 3);
  },
  // Proactive's card in its chat, then the chat at work
  // the card alone (the copy is cut to it, see frame()), then the chat it was sent to
  cardBox: once('cardBox', () => pad(rectOf(visible(bd(3), '.moment')), 22, 8)),
  card: once('card', () => crop(Z.cardBox(), FIT.top, 2.4)),
  // the chat at work: its tab (blue now), the message and the agent's first steps
  // copy 2, after AJournal: the chat Proactive's card was for, at work (measured once its terminal is laid out)
  chat: () => {
    if (cache.chat) return cache.chat;
    const sc = now > T.yes - 0.6 && visible(bd(2), '.xterm-screen');
    const tab = sc && visible(bd(2), '.tab', /write-tests/);
    if (!tab) return WHOLE;
    const r = rectOf(sc);
    const y = rectOf(tab).y;
    return (cache.chat = crop({ x: r.x - 14, y, w: TALL ? 640 : 700, h: 450 - y }, FIT.top, 2));
  },
};
const val = (v) => (typeof v === 'function' ? v() : v);
// [time, camera] per Mac copy; a copy glides between them
const CAM = [
  [[0, Z.acme], [T.pull[0], Z.acme], [T.pull[1], Z.wide], [T.closer[0], Z.wide], [T.closer[1], Z.web]],
  // the camera gets to where each note lands before it lands, so no note appears cut at the edge
  [[0, Z.column], [T.sticks[0] - 0.6, Z.column], [T.sticks[0], () => Z.stick(0)], [T.sticks[1] - 0.6, () => Z.stick(0)], [T.sticks[1], () => Z.stick(1)],
    [T.sticks[2] - 0.6, () => Z.stick(1)], [T.sticks[2], () => Z.stick(2)], [T.reply - 0.35, () => Z.stick(2)], [T.reply + 0.35, Z.board]],
  [[0, Z.journal], [T.b4 + 0.55, Z.journal], [T.b4 + 0.56, Z.chat]],
  [[0, Z.card]],
];
function camAt(list, t) {
  let i = 0;
  while (i < list.length - 1 && list[i + 1][0] <= t) i++;
  const [t0, v0] = list[i];
  if (i === list.length - 1 || t <= t0) return val(v0);
  const [t1, v1] = list[i + 1];
  return mix(val(v0), val(v1), soft(prog(t, t0, t1)));
}
const placedNow = [0, 1, 2, 3].map(() => placed(WHOLE));
// a point of Mac copy i (its own px) → the frame
function toFrame(i, x, y) {
  const p = placedNow[i];
  return { x: WIN.x + (p.tx + x * p.s) * WIN.s, y: WIN.y + (p.ty + y * p.s) * WIN.s, k: p.s * WIN.s };
}
// a point of phone copy i's page → the frame
function inPhone(i, el, dx = 0.5) {
  if (!el) return null;
  const f = phones[i].getBoundingClientRect();
  const k = f.width / phones[i].offsetWidth;
  const r = el.getBoundingClientRect();
  return { x: f.left + (r.left + Math.min(90, r.width * dx)) * k, y: f.top + (r.top + r.height / 2) * k };
}
const frameCenter = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

// ------------------------------------------------------------------ what happens, once each, in order
const everywhere = (f) => worlds().forEach((w) => f(w));
const typeInto = (el, text) => {
  const set = Object.getOwnPropertyDescriptor(el.ownerDocument.defaultView.HTMLTextAreaElement.prototype, 'value').set;
  set.call(el, text);
  el.dispatchEvent(new (el.ownerDocument.defaultView.Event)('input', { bubbles: true }));
};
const steps = [];
const EVENTS = [
  ...T.flips.map(([at, name, st]) => [at, () => everywhere((w) => w.__realDemo.status(name, st))]),
  [T.answer + 0.02, () => visible(pd(0), '.c-question button')?.click()],
  [T.mac, () => {
    bw(0).__orbitFixtureType('dark-mode', ANSWER);
    [1, 2, 3].forEach((i) => bw(i).__realDemo.status('dark-mode', 'working'));
    [1, 2, 3].forEach((i) => pw(i).__realDemo.status('dark-mode', 'working'));
  }],
  [T.send, () => visible(pd(1), '.c-send')?.click()],
  ...T.sticks.flatMap((at, k) => [
    [at - 0.35, () => steps.push(pw(1).__realDemo.say('fix-login-bug', { role: 'tool', tool: { name: 'Bash', title: STEPS[k], status: null } }))],
    [at, () => {
      bw(1).__realDemo.stick('Logged out', ...STICKIES[k]);
      pw(1).__realDemo.done('fix-login-bug', steps[k]);
    }],
  ]),
  [T.reply, () => {
    pw(1).__realDemo.say('fix-login-bug', { role: 'assistant', text: REPLY });
    everywhere((w) => w.__realDemo.status('fix-login-bug', 'idle', REPLY));
  }],
  [T.cursor.click, () => visible(bd(1), '.board-act', /Save as Note/)?.click()],
  // copy 2's AJournal takes the width before it is seen; its board saves the same note while AJournal is in view
  [T.cursor.click, () => injectCss(bd(2), `.journal-panel { width: ${JOURNAL_W}px !important; max-width: none !important; }`, 'promo-journal')],
  [T.note, () => visible(bd(2), '.board-act', /Save as Note/)?.click()],
  // copy 2, hidden after AJournal, becomes the chat the card is for: already answered with Yes, so it is the chat at
  // work when it fades in over the card (no toast, no input hint)
  [T.b4 + 0.55, () => {
    bw(2).__promo.S.toggleJournal(false);
    bw(2).orbitApp.openAgent(bw(2).__realDemo.agentId('write-tests'));
    injectCss(bd(2), '.toasts { display: none !important; }', 'promo-chat');
  }],
  [T.b4 + 0.95, () => visible(bd(2), '.moment-yes', /Yes, send/)?.click()],
  [T.b4 + 1.25, () => bw(2).__realDemo.typeIn('write-tests', null, [])],
  [T.orb, () => visible(pd(3), '.m-orb')?.click()],
  [T.yes, () => visible(pd(3), '.moment-yes', /Yes, send/)?.click()],
  // the phone goes to the chat it sent to, in its Chat view, as the Mac goes to its terminal
  [T.yes + 0.45, () => {
    pw(3).__promo.S.toggleProactivePanel(false);
    visible(pd(3), '.m-seg-btn', /Chat/)?.click();
    pw(3).__realDemo.say('write-tests', { role: 'user', text: DRAFT });
  }],
  [T.yes + 1.2, () => (cache.readStep = pw(3).__realDemo.say('write-tests', { role: 'tool', tool: { name: 'Read', title: 'test/api/auth.test.ts', status: null } }))],
  [T.yes + 1.7, () => pw(3).__realDemo.done('write-tests', cache.readStep)],
  // the Mac: Yes on its card (copy 3), which gives way to the chat at work (copy 2)
  [T.yes + 0.1, () => visible(bd(3), '.moment-yes', /Yes, send/)?.click()],
  [T.yes + 0.35, () => bw(2).__realDemo.typeIn('write-tests', DRAFT, [])],
  [T.yes + 0.85, () => bw(2).__realDemo.typeIn('write-tests', null, WORK.slice(0, 2))],
  [T.yes + 1.35, () => bw(2).__realDemo.typeIn('write-tests', null, WORK.slice(2))],
];
EVENTS.sort((a, b) => a[0] - b[0]); // in time order, however they are listed above
let eventsDone = 0;
// The board's picture goes to the phone's AJournal as soon as the Mac has saved it (copy 2's note)
function notePicture() {
  if (cache.phoneNote) return;
  const n = (bw(2).__promo.S.getState().notes || []).find((x) => x.title === 'Logged out');
  const pic = n?.attachments?.find((a) => a.kind === 'image');
  if (!pic) return;
  const url = bw(2).__promo.api.noteFileUrl ? bw(2).__promo.api.noteFileUrl(n.id, pic.name) : pic.url;
  pw(2).__realDemo.note(n.title, n.text, ['acme', 'website'], [{ name: pic.name, url: pic.url || url, size: pic.size, mime: pic.mime }]);
  cache.phoneNote = true;
}

// [start, copy]: from start the copy fades in over the one before
const XF = [[0, 0], [T.b2, 1], [T.b3, 2], [T.b4, 3]];
const MAC_XF = [...XF, [T.yes + 0.05, 2]]; // the Mac's card gives way to its chat
const XF_DUR = 0.5;
function fades(list, t) {
  const n = list.filter(([a]) => a <= t).length - 1;
  const [start, top] = list[n];
  const below = n > 0 ? list[n - 1][1] : -1;
  const k = start === 0 ? 1 : inOut(prog(t, start, start + XF_DUR));
  return { top, below, k };
}

// ------------------------------------------------------------------ the frame at time t
let now = 0;
function frame(t) {
  now = t;
  while (eventsDone < EVENTS.length && EVENTS[eventsDone][0] <= t) {
    EVENTS[eventsDone][1]();
    eventsDone++;
  }
  if (t >= T.note) notePicture();
  // the place the note lands in lights up softly, on each as the note arrives there
  if (t >= T.note && t <= T.note + 2.5) {
    cache.lit ||= [null, null];
    [bd(2), pd(2)].forEach((doc, k) => {
      const row = visible(doc, '.jh-place[data-at="space/acme/website"]');
      if (!row) return;
      if (cache.lit[k] == null && /Logged out/.test(row.textContent)) cache.lit[k] = t;
      const p = cache.lit[k] == null ? 0 : prog(t, cache.lit[k], cache.lit[k] + 1.1);
      const a = p <= 0 || p >= 1 ? 0 : 0.22 * Math.sin(Math.PI * Math.min(1, p * 1.6)) ** 0.6 * (1 - p);
      row.style.boxShadow = a > 0.002 ? `inset 0 0 0 999px rgba(55, 148, 255, ${a.toFixed(3)})` : '';
    });
  }
  // typing on the phone
  if (t >= T.type[0] && t <= T.type[1] + 0.05) {
    const n = Math.round(ASK.length * prog(t, T.type[0], T.type[1]));
    const ta = visible(pd(1), 'textarea');
    if (ta && ta.value !== ASK.slice(0, n)) typeInto(ta, ASK.slice(0, n));
  }

  // everything gives way to the end card at both ends
  const shown = inOut(prog(t, T.open[0], T.open[1])) * (1 - inOut(prog(t, T.close - 0.05, T.close + 0.3)));
  const rise = 22 * (1 - shown);
  style('#realWin', { opacity: shown, transform: `translate(${WIN.x}px, ${WIN.y + rise}px) scale(${WIN.s})` });
  style(shadow, { opacity: shown, transform: `translate(${WIN.x}px, ${WIN.y + rise}px) scale(${WIN.s})` });

  // the Mac's copies: each at its own camera, the newer one fading in over the other
  {
    const { top, below, k } = fades(MAC_XF, t);
    mains.forEach((el, i) => {
      const p = (placedNow[i] = placed(camAt(CAM[i], t)));
      const on = i === top;
      // only the part inside the window, in the copy's own px (top, right, bottom, left)
      let c = [-p.ty / p.s, VW - (VW - p.tx) / p.s, VH - (VH - p.ty) / p.s, -p.tx / p.s];
      if (i === 2 && cache.panel && t < T.b4 + 0.55) c[3] = Math.max(c[3], cache.panel.x); // AJournal alone: no board beside it
      c = c.map((v) => `${Math.max(0, v).toFixed(2)}px`);
      style(el, {
        clipPath: `inset(${c.join(' ')})`,
        transform: `translate(${p.tx}px, ${p.ty}px) scale(${p.s})`,
        zIndex: on ? 3 : 1, // the card's veil goes between
        opacity: on ? k : i === below && k < 1 ? 1 : 0,
        visibility: on || (i === below && k < 1) ? 'visible' : 'hidden',
      });
    });
  }

  {
    // the map's veil, as strong as the camera is close: none in the wide view, full in the close one
    const { top, below, k } = fades(MAC_XF, t);
    const on = top === 0 ? k : below === 0 && k < 1 ? 1 : 0;
    const holes = on > 0 && focusHoles();
    const sw = placed(Z.wide()).s, sc = placed(Z.acme()).s, p = placedNow[0];
    const o = on * soft(clamp((p.s - sw) / (sc - sw) / 0.35)); // gone only near the wide view, where nothing is cut
    const bar = bd(0).querySelector('.map-top'); // the map's own bar: no corner of it above a Space in the close view
    if (bar) bar.style.opacity = 1 - o;
    if (o > 0.001 && holes.length) {
      if (!cache.mapBg) cache.mapBg = getComputedStyle(visible(bd(0), '.map-view') || bd(0).body).backgroundColor;
      const cut = holes.map((r) => {
        const [x1, y1, x2, y2] = [p.tx + r.x * p.s, p.ty + r.y * p.s, p.tx + (r.x + r.w) * p.s, p.ty + (r.y + r.h) * p.s].map((v) => v.toFixed(1));
        return ` M${x1} ${y1}H${x2}V${y2}H${x1}Z`;
      });
      style(mapVeil, { zIndex: top === 0 ? 4 : 2, background: cache.mapBg, opacity: o, clipPath: `path(evenodd, 'M0 0H${VW}V${VH}H0Z${cut.join('')}')` });
    } else style(mapVeil, { opacity: 0 });
  }

  {
    const { top, below, k } = fades(MAC_XF, t);
    const o = top === 3 ? k : below === 3 && k < 1 ? 1 : 0;
    const card = o > 0 && visible(bd(3), '.moment');
    if (card) cache.cardRect = rectOf(card); // gone after Yes: its last place
    const r = cache.cardRect;
    if (o > 0 && r) {
      const p = placedNow[3];
      const [x1, y1, x2, y2] = [p.tx + r.x * p.s, p.ty + r.y * p.s, p.tx + (r.x + r.w) * p.s, p.ty + (r.y + r.h) * p.s].map((v) => v.toFixed(1));
      // over the card's copy while it is the top one; under the chat's copy that fades in over it
      style(veil, { zIndex: top === 3 ? 4 : 2, opacity: o, clipPath: `path(evenodd, 'M0 0H${VW}V${VH}H0Z M${x1} ${y1}H${x2}V${y2}H${x1}Z')` });
    } else style(veil, { opacity: 0 });
  }

  // the phone's copies, the same way; the lock screen over the first
  {
    const { top, below, k } = fades(XF, t);
    phones.forEach((el, i) => {
      const on = i === top;
      style(el, { zIndex: on ? 2 : 1, opacity: on ? k : i === below && k < 1 ? 1 : 0, visibility: on || (i === below && k < 1) ? 'visible' : 'hidden' });
    });
    const P = LAYOUT.phone;
    style('#phone', { opacity: shown, transform: `translate(${P.x}px, ${P.y + rise}px) scale(${P.s})` });
    const open = inOut(prog(t, T.unlock + 0.08, T.unlock + 0.45));
    style('#phLock', { opacity: 1 - open, transform: `scale(${lerp(1, 1.06, open)})`, visibility: open < 0.999 ? 'visible' : 'hidden' });
    const pp = prog(t, T.push, T.push + 0.5);
    const press = Math.sin(Math.PI * prog(t, T.unlock - 0.05, T.unlock + 0.2));
    style('#phPush', { opacity: out(prog(t, T.push, T.push + 0.3)), transform: `translateY(${lerp(-150, 0, outQuint(pp))}px) scale(${1 - 0.03 * press})` });
    // chats stay at their newest message
    for (const i of [0, 1]) {
      if (t > T.b3 && i === 1) continue;
      for (const e of cache.scrollers?.[i] || []) e.scrollTop = e.scrollHeight;
    }
    if (t > T.yes + 0.5) {
      cache.scroll3 ||= [...pd(3).querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY));
      for (const e of cache.scroll3) e.scrollTop = e.scrollHeight;
    }
  }
  // the phone's Proactive list scrolls to the card that is answered
  if (t >= T.orb + 0.3 && t <= T.orb + 0.8) {
    const yes = visible(pd(3), '.moment-yes', /Yes, send/);
    let sc = yes?.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (sc) {
      if (!cache.listScroll) {
        const card = yes.closest('.moment') || yes;
        const want = sc.scrollTop + card.getBoundingClientRect().bottom - sc.getBoundingClientRect().bottom + 14;
        cache.listScroll = { from: sc.scrollTop, to: clamp(want, 0, sc.scrollHeight - sc.clientHeight) };
      }
      const { from, to } = cache.listScroll;
      sc.scrollTop = lerp(from, to, soft(prog(t, T.orb + 0.3, T.orb + 0.7)));
    }
  }
  taps(t);

  // the chat on the Map: amber while it waits, blue with one pulse when the answer from the phone arrives
  {
    const a = T.closer[1] - 0.2;
    const b = T.b2 + 0.1;
    if (t >= a - 0.3 && t <= b) {
      const c = chip(0, 'dark-mode');
      const p0 = toFrame(0, c.x, c.y);
      const p1 = toFrame(0, c.x + c.w, c.y + c.h);
      const blue = prog(t, T.mac + 0.05, T.mac + 0.3);
      const rgb = [lerp(226, 55, blue), lerp(183, 148, blue), lerp(27, 255, blue)].map(Math.round).join(', ');
      const o = out(prog(t, a - 0.3, a + 0.1)) * (1 - inOut(prog(t, b - 0.35, b)));
      const pd0 = 5;
      const pulse = prog(t, T.mac + 0.1, T.mac + 1.0);
      const wave = pulse > 0 && pulse < 1 ? `, 0 0 0 ${(4 + 22 * out(pulse)).toFixed(1)}px rgba(${rgb}, ${(0.38 * (1 - pulse)).toFixed(3)})` : '';
      style('#ringHl', {
        left: `${p0.x - pd0}px`, top: `${p0.y - pd0}px`, width: `${p1.x - p0.x + 2 * pd0}px`, height: `${p1.y - p0.y + 2 * pd0}px`,
        opacity: o, borderColor: `rgb(${rgb})`, boxShadow: `0 0 22px rgba(${rgb}, 0.38)${wave}`,
      });
    } else style('#ringHl', { opacity: 0 });
  }

  cursor(t);
  captions(t);
  endCard(t);
  return [{ type: 'move', x: LAYOUT.W - 4, y: LAYOUT.H - 4 }]; // the real mouse stays in a corner: no stray hover
}

// taps on the phone: a soft circle that lands and fades
const TAPS = [
  { t: T.unlock, at: () => frameCenter($('#phPush')) },
  { t: T.answer, at: () => inPhone(0, visible(pd(0), '.c-question button')) },
  { t: T.send, at: () => inPhone(1, visible(pd(1), '.c-send')) },
  { t: T.orb, at: () => inPhone(3, visible(pd(3), '.m-orb')) },
  { t: T.yes, at: () => inPhone(3, visible(pd(3), '.moment-yes', /Yes, send/)) },
];
let tapAt = null;
function taps(t) {
  const tap = TAPS.find((k) => t >= k.t - 0.45 && t <= k.t + 0.5);
  if (!tap) {
    tapAt = null;
    return style('#tap', { opacity: 0 });
  }
  // it follows its button until the tap, then stays where the finger was
  if (!tapAt || tapAt.k !== tap || t <= tap.t) tapAt = { k: tap, at: tap.at() || tapAt?.at };
  const pt = tapAt.at || { x: -100, y: -100 };
  const o = out(prog(t, tap.t - 0.45, tap.t - 0.2)) * (1 - prog(t, tap.t + 0.1, tap.t + 0.4));
  const sc = t < tap.t ? lerp(1.4, 1, outQuint(prog(t, tap.t - 0.45, tap.t - 0.05))) : lerp(0.82, 1.25, out(prog(t, tap.t, tap.t + 0.5)));
  style('#tap', { opacity: o, transform: `translate(${pt.x}px, ${pt.y}px) scale(${1.4 * sc * LAYOUT.phone.s})` });
}

// the Mac's pointer to Save as Note
function cursor(t) {
  const C = T.cursor;
  const btn = t >= C.from - 0.3 && t <= C.hide ? visible(bd(1), '.board-act', /Save as Note/) : null;
  if (!btn && !(t > C.click && t <= C.hide && cache.save)) return style('#cursor', { opacity: 0 });
  if (btn) cache.save = rectOf(btn);
  const yb = cache.save;
  const b = toFrame(1, yb.x + yb.w * 0.4, yb.y + yb.h * 0.62);
  const a = { x: b.x - 240, y: b.y + 260 };
  const p = inOut(prog(t, C.from, C.to));
  const arc = Math.sin(Math.PI * p) * 0.06;
  const x = lerp(a.x, b.x, p) - (b.y - a.y) * arc;
  const y = lerp(a.y, b.y, p) + (b.x - a.x) * arc;
  const o = Math.min(prog(t, C.from - 0.3, C.from), 1 - prog(t, C.hide - 0.3, C.hide));
  const press = Math.sin(Math.PI * prog(t, C.click - 0.05, C.click + 0.11));
  style('#cursor', { opacity: o, transform: `translate(${x}px, ${y}px) scale(${TALL ? 1.6 : 1.8})` });
  $('#cursor svg').style.transform = `scale(${1 - 0.16 * press})`;
  const rings = document.querySelectorAll('#cursor .ring');
  const live = t >= C.click && t <= C.click + 0.42;
  style(rings[0], { opacity: live ? 0.5 * (1 - prog(t, C.click, C.click + 0.42)) : 0, transform: `scale(${live ? lerp(0.3, 1.3, out(prog(t, C.click, C.click + 0.42))) : 0})` });
  style(rings[1], { opacity: 0 });
}

// captions: two slots, so one fades out while the next comes in
function captions(t) {
  CAPS.forEach(([a, b], i) => {
    const el = i % 2 ? $('#capB') : $('#capA');
    if (t < a - 0.01 || t > b + 0.01) {
      if (el.dataset.i === String(i)) el.style.opacity = 0;
      return;
    }
    if (el.dataset.i !== String(i)) {
      el.dataset.i = String(i);
      const main = el.querySelector('.cap-main');
      main.textContent = L.short[i];
      // the wide frame: one line always (a smaller size, never a second line)
      main.style.fontSize = '';
      if (!TALL) {
        const range = document.createRange();
        range.selectNodeContents(main);
        const wide = range.getBoundingClientRect().width;
        if (wide > LAYOUT.capW) main.style.fontSize = `${Math.floor((66 * LAYOUT.capW) / wide)}px`;
      }
    }
    const pin = out(prog(t, a, a + 0.35));
    const pout = inOut(prog(t, b - 0.25, b));
    el.style.opacity = pin * (1 - pout);
    el.style.transform = `translateY(${lerp(14, 0, pin) - 8 * pout}px)`;
  });
}

// the end card: the first frame and the last one are the same, so the loop has no seam
function endCard(t) {
  const o = 1 - inOut(prog(t, T.open[0] - 0.05, T.open[1] - 0.1)) + inOut(prog(t, T.close, T.close + 0.45));
  style('#endCard', { opacity: clamp(o), visibility: o > 0.001 ? 'visible' : 'hidden' });
  const show = (el, a, dy = 18) => {
    const pp = t < T.open[1] ? 1 : prog(t, a, a + 0.4);
    style(el, { opacity: out(pp), transform: `translateY(${lerp(dy, 0, outQuint(pp))}px)` });
  };
  const c = T.close;
  show($('.ec-brand'), c + 0.05, 14);
  show($('#endT0'), c + 0.12);
  show($('#endT1'), c + 0.2);
  show($('.ec-sub'), c + 0.3, 12);
  show($('.ec-foot'), c + 0.36, 10);
  show($('.ec-links'), c + 0.42, 10);
}

// CSS animations of the app (toasts, spinners, the Proactive sheet) follow the timeline, not the wall clock
const tracked = new WeakMap();
function syncAnimations(t) {
  for (const doc of [...mains, ...phones].map((el) => el.contentDocument)) {
    if (!doc) continue;
    for (const a of doc.getAnimations()) {
      if (!tracked.has(a)) {
        tracked.set(a, t - (a.currentTime || 0) / 1000);
        a.pause();
      }
      a.currentTime = Math.max(0, (t - tracked.get(a)) * 1000);
    }
  }
}
const appTime = (t) => t;

// ------------------------------------------------------------------ ready: every copy started and in place
let step = 0;
function isReady() {
  if (worlds().some((w) => !w?.__promo || !w.__realDemo || !w.orbitApp)) return false;
  mains.forEach((el, i) => {
    el.contentWindow.__liveQuiet = false; // the copy keeps focus to itself until the page says the visitor is inside
    macChrome(el.contentDocument);
    // the board's copies show the board alone (the agent writes on it, nobody draws): a close camera would cut the bars
    if (i === 1 || i === 2) injectCss(el.contentDocument, '.activity-bar, .statusbar, .board-tools, .board-zoom { display: none !important; }', 'promo-board');
    if (i === 3) injectCss(el.contentDocument, '.activity-bar { display: none !important; }', 'promo-chat');
  });
  for (const el of phones) injectCss(el.contentDocument, PHONE_CSS);
  if (phones.some((el) => !el.contentDocument.querySelector('.app.mobile'))) return false;
  const S = (i) => bw(i).__promo.S;
  if (step === 0) {
    S(0).setState({ sidebarVisible: false });
    S(1).setState({ sidebarVisible: false });
    S(2).setState({ sidebarVisible: false });
    S(1).openBoard('mfloginfx', 'acme');
    S(2).openBoard('mfloginfx', 'acme');
    S(2).toggleJournal(true);
    S(3).setState({ sidebarVisible: false });
    bw(3).orbitApp.openAgent(bw(3).__realDemo.agentId('write-tests'));
    pw(0).orbitApp.openAgent(pw(0).__realDemo.agentId('dark-mode'));
    pw(1).__ycQuiet.add('fix-login-bug');
    pw(1).orbitApp.openAgent(pw(1).__realDemo.agentId('fix-login-bug'));
    visible(pd(2), '.m-tab', /AJournal/)?.click();
    step = 1;
    return false;
  }
  if (step === 1) {
    // copy 2 has the agent's notes already: it is seen only after they land
    if (!boardView(2) || !boardView(1)) return false;
    STICKIES.forEach(([text, to]) => bw(2).__realDemo.stick('Logged out', text, to));
    step = 2;
    return false;
  }
  if (step === 2) {
    cache.model = boardElements(2);
    const all = cache.model.all;
    // in 9:16 the notes end above the phone, which covers the window's lower right
    const above = (i, b) => {
      const c = boardView(i)?.canvas?.getBoundingClientRect();
      return TALL && c ? Math.max(b, c.bottom - (FIT.top.h - 14)) : b;
    };
    frameBoard(1, pad(all, 10), { l: 40, r: 40, t: TALL ? 44 : 74, b: above(1, 40) });
    frameBoard(2, pad(all, 10), { l: 30, r: 30, t: TALL ? 44 : 74, b: above(2, 40) });
    for (const i of [0, 1]) {
      const seg = visible(pd(i), '.m-seg-btn', /Chat/);
      if (!seg) return false;
      seg.click();
    }
    step = 3;
    return false;
  }
  const m = bw(0).__orbitMap;
  if (!m || m.busy() || !m.rect('S:acme')) return false;
  if (step === 3) {
    // the Map may have fitted itself while the sidebar was still open: fit it to the window it has now
    visible(bd(0), '.map-fit')?.click();
    step = 4;
    return false;
  }
  if (!visible(pd(0), '.c-question button') || !visible(pd(1), 'textarea')) return false;
  if (!visible(pd(2), '.jh-place[data-at="space/acme/website"]') || !visible(pd(3), '.m-orb')) return false;
  if (!visible(bd(2), '.journal-panel') || !visible(bd(3), '.moment-yes', /Yes, send/)) return false;
  cache.scrollers = [0, 1].map((i) => [...pd(i).querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)));
  const bg = getComputedStyle(pd(0).body).backgroundColor;
  $('.ph-screen').style.background = bg;
  style('#phSbar', { background: 'transparent' });
  return true;
}

window.stage = { frame, appTime, syncAnimations, isReady, bridgeLog: [], lang: 'en', duration: DURATION, fps: 30 };
