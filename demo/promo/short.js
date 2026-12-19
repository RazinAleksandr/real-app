// The short loop for social feeds (1920×1080, no voice): record.mjs --cut short calls window.stage.frame(t) for
// t = 0, 1/30, … It opens and closes on the same end card, so a feed can loop it, and has four beats, each one idea
// with one line of caption: an answer from the phone that the Mac picks up, the agent's sticky on the Board, its note
// in AJournal next to it, and Proactive's card sent with Yes. The Mac window and the phone run the website's live
// copy of the web UI (site/static/live) on its sample world; four copies of the Mac app take turns, so the next
// scene is ready before it fades in, and each copy has its own zoom, close enough that the app's text reads on a
// phone.
import TEXT from './text.js';
import { DURATION } from './short-timeline.js';

const LANG = new URLSearchParams(location.search).get('lang') === 'ru' ? 'ru' : 'en';
const L = TEXT[LANG];
const $ = (s) => document.querySelector(s);
document.documentElement.lang = LANG;

// ------------------------------------------------------------------ easing
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const prog = (t, a, b) => clamp((t - a) / (b - a));
const lerp = (a, b, p) => a + (b - a) * p;
const inOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const out = (p) => 1 - Math.pow(1 - p, 3);
const outQuint = (p) => 1 - Math.pow(1 - p, 5);
const style = (sel, css) => Object.assign(typeof sel === 'string' ? $(sel).style : sel.style, css);

// ------------------------------------------------------------------ static text
L.endTitle.forEach((s, i) => ($(`#endT${i}`).textContent = s));
$('#endS0').textContent = L.endSub;
$('#endOss').textContent = L.endOss;

// ------------------------------------------------------------------ the timeline (video seconds)
const T = {
  open: [1.2, 1.6], // the end card gives way to the first beat
  push: 1.8, // the push lands on the phone's lock screen
  unlock: 2.7, // a tap on it opens the chat that needs input
  answer: 3.8, // a tap answers its question
  mac: 4.05, // the Mac's copy of the chat goes to work
  board: 5.4, // the Mac alone, on the Board
  stick: 6.15, // the agent's sticky
  journal: 7.3, // the camera moves to AJournal, next to the Board
  write: 8.0, // the agent's note lands on top of it
  pro: 9.3, // Proactive's card
  close: 11.9, // the end card comes back
};
const CAPS = [
  [T.open[0] + 0.3, T.board - 0.05],
  [T.board + 0.1, T.journal - 0.05],
  [T.journal + 0.1, T.pro - 0.05],
  [T.pro + 0.1, T.close - 0.05],
];
const CAP_MAX = 1760; // the widest a caption may be, in frame pixels
const CURSOR = { from: 9.75, to: 10.2, click: 10.45, hide: 10.85 };

// ------------------------------------------------------------------ the app (the website's live copy, sample world)
const Q = 'fixtures=1&demo=simple&theme=dark&features=proactive,journalActions,sessionSearch';
// 0: the Map, then Proactive's card; 1: the Board; 2: the chat that the card sent; 3: AJournal beside the Board
const mains = [$('#mainFrame'), $('#mainFrame2'), $('#mainFrame3'), $('#mainFrame4')];
const phEl = $('#phoneFrame');
for (const el of mains) el.src = `/live/stage.html?${Q}&os=mac&spaces=acme,side`;
phEl.src = `/live/index.html?${Q}&stage=phone`;
const bw = (i) => mains[i].contentWindow;
const bd = (i) => mains[i].contentDocument;
const phw = () => phEl.contentWindow;
const phd = () => phEl.contentDocument;
window.stageBridge = () => {};

// .share-*: sharing a chat is not released yet, so it stays out of public videos
const MAIN_CSS = `
  .share-turn, .share-chat, .share-backdrop { display: none !important; }
  .sb-fixtures, .map-hints, .map-hints-btn, .fixtures-tag { display: none !important; }
  .chat-rate { display: none !important; }
`;
const PHONE_CSS = `.chat-rate, .share-turn, .share-chat, .share-backdrop, .m-notify, .sb-fixtures, .fixtures-tag, .tag-warn { display: none !important; }`;
function injectCss(doc, css) {
  if (!doc || !doc.head || doc.getElementById('promo-css')) return;
  const st = doc.createElement('style');
  st.id = 'promo-css';
  st.textContent = css;
  doc.head.appendChild(st);
}

// What the agent says in this world, as on the website's first screen (site/src/home/world.js)
const ANSWER = 'Yes, follow the system';
const NOTE = ['How long a login lasts', '30 minutes was only the default. With 30 days, people stay signed in on their phones.'];
const STICKY = 'It ends after 30 minutes. I can make it 30 days';

// ------------------------------------------------------------------ geometry
// The Real window is 1232×740 at (24, 38) on the 1280×800 Mac screen; #screen is moved and scaled in the frame.
const WIN = { x: 24, y: 38, w: 1232, h: 740 };
const visible = (doc, sel, re) => doc && [...doc.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0 && (!re || re.test(e.textContent)));
const box = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
// a box of the app (its own pixels) → the zoom that shows it whole and as large as the window allows
function crop(b, pad = 0) {
  const x = b.x - pad;
  const y = b.y - pad;
  const w = b.w + 2 * pad;
  const h = b.h + 2 * pad;
  const s = Math.min(WIN.w / w, WIN.h / h);
  return { cx: x + w / 2, cy: y + h / 2, s };
}
// the transform of a copy for a zoom, kept inside the app's own edges
// (free: may look past the app's edge, where the window is plain)
function placed(z) {
  const s = z.s;
  const tx = z.free ? WIN.w / 2 - z.cx * s : clamp(WIN.w / 2 - z.cx * s, WIN.w - WIN.w * s, 0);
  const ty = z.free ? WIN.h / 2 - z.cy * s : clamp(WIN.h / 2 - z.cy * s, WIN.h - WIN.h * s, 0);
  return { s, tx, ty };
}
const mix = (a, b, p) => ({ cx: lerp(a.cx, b.cx, p), cy: lerp(a.cy, b.cy, p), s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), p)), free: a.free && b.free });

// what each copy shows, measured once when first needed
const cache = {};
const once = (name, f) => () => (name in cache ? cache[name] : (cache[name] = f()));
const chip = (i, name) => {
  const m = bw(i).__orbitMap;
  const p = m.point(m.idOf(name));
  const z = m.zoom();
  return { x: p.x - 84 * z, y: p.y - 11.2 * z, w: 168 * z, h: 22.4 * z, z };
};
const Z = {
  // the website project on the Map: dark-mode on the left, fix-login-bug on its right, the api row above
  web: once('web', () => {
    const a = chip(0, 'dark-mode');
    const b = chip(0, 'fix-login-bug');
    const up = chip(0, 'write-tests');
    const x0 = a.x - 34 * a.z;
    const x1 = b.x + b.w + 34 * a.z;
    const y0 = up.y - 20 * a.z;
    const y1 = a.y + a.h + 26 * a.z;
    return crop({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }),
  // the drawing on the Board and the place right of it where the agent's sticky lands
  board: once('board', () => {
    const g = visible(bd(1), '.board-ink > g');
    const r = g ? box(g) : { x: 660, y: 230, w: 260, h: 370 };
    const st = bw(1).realStage.sticky?.() || { x: r.x + r.w + 120, y: r.y + 60, w: 200, h: 120 };
    const x0 = Math.min(r.x, st.x);
    const y0 = Math.min(r.y, st.y);
    const x1 = Math.max(r.x + r.w, st.x + st.w);
    const y1 = Math.max(r.y + r.h, st.y + st.h);
    return crop({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, 26);
  }),
  chat: () => chatZ(),
  // AJournal, a little wider: it fades in from the Board and comes closer
  jwide: once('jwide', () => {
    const z = Z.journal();
    const s = z.s * 0.9;
    return { cx: z.cx, cy: JOURNAL.y - 24 + WIN.h / 2 / s, s, free: true };
  }),
  // AJournal alone, in the middle of the window: its head and the notes on top of its list
  journal: once('journal', () => {
    const s = WIN.h / 425;
    return { cx: JOURNAL.x + JOURNAL.w / 2, cy: JOURNAL.y - 24 + WIN.h / 2 / s, s, free: true };
  }),
  // Proactive's card
  card: once('card', () => {
    let el = visible(bd(0), '.moment-head');
    while (el && el.getBoundingClientRect().height < 150) el = el.parentElement;
    cache.cardEl = el;
    const r = el ? box(el) : { x: 790, y: 92, w: 410, h: 330 };
    cache.cardBox = r;
    return crop(r, 22);
  }),
};
// after Yes: the chat itself, from its tab (blue: at work) to the prompt, with the message sent and "Working…"
// (copy 2, which sends it while hidden and fades in over copy 0's card)
const chatZ = once('chat', () => {
  const sc = visible(bd(2), '.xterm-screen');
  const ed = visible(bd(2), '.editor');
  const r = sc ? box(sc) : { x: 352, y: 73, w: 861, h: 629 };
  const top = ed ? box(ed).y : 32;
  const x = r.x - 10;
  const w = r.w + 14;
  const s = WIN.w / w;
  return { cx: x + w / 2, cy: top + WIN.h / 2 / s, s };
});
// AJournal beside the Board: the app's right 360 px under its title bar
const JOURNAL = { x: WIN.w - 360, y: 32, w: 360 };
const PLAIN = 'rgb(17, 18, 22)'; // the window around a part shown alone (short.css: #realWin)
// Show only one part of copy i, the rest of its page plain: AJournal's panel, Proactive's card. Hidden, not covered:
// Chromium paints a few pixels of a scaled frame past the window's edge, and a cover would leave what is under it there.
const ONLY_CSS = `
  html, body { background: ${PLAIN} !important; }
  body.promo-only * { visibility: hidden !important; }
  body.promo-only [data-promo-keep], body.promo-only [data-promo-keep] * { visibility: visible !important; }
  body.promo-only [data-promo-keep] [data-promo-drop], body.promo-only [data-promo-keep] [data-promo-drop] * { visibility: hidden !important; }
`;
function only(i, el, on) {
  const d = bd(i);
  if (!d.getElementById('promo-only-css')) {
    const st = d.createElement('style');
    st.id = 'promo-only-css';
    st.textContent = ONLY_CSS;
    d.head.appendChild(st);
  }
  if (el && !el.hasAttribute('data-promo-keep')) el.setAttribute('data-promo-keep', '');
  d.body.classList.toggle('promo-only', !!(on && el));
}
// AJournal: the notes after "On the way home" stay out, so the list ends cleanly under the agent's note
function journalOnly() {
  const panel = visible(bd(3), '.journal-panel');
  const rows = panel ? [...panel.querySelectorAll('*')].filter((e) => e.textContent.trim().startsWith('On the way home') && e.getBoundingClientRect().height > 40 && e.getBoundingClientRect().height < 200) : [];
  const row = rows.find((e) => !rows.includes(e.parentElement));
  for (let n = row?.nextElementSibling; n; n = n.nextElementSibling) n.setAttribute('data-promo-drop', '');
  only(3, panel, true);
}
// [time, zoom] per copy
const CAM = [
  [[0, Z.web], [T.board + 0.5, Z.web], [T.pro, Z.card]],
  [[0, Z.board]],
  [[0, Z.chat]],
  [[0, Z.jwide], [T.journal, Z.jwide], [T.journal + 1.0, Z.journal]],
];
const val = (v) => (typeof v === 'function' ? v() : v);
function camAt(list, t) {
  let i = 0;
  while (i < list.length - 1 && list[i + 1][0] <= t) i++;
  const [t0, v0] = list[i];
  if (i === list.length - 1 || t <= t0) return val(v0);
  const [t1, v1] = list[i + 1];
  // a copy that is hidden changes its scene: jump there, do not glide
  if (v1 === Z.card && v0 === Z.web) return t < t1 - 0.6 ? val(v0) : val(v1);
  return mix(val(v0), val(v1), inOut(prog(t, t0, t1)));
}

// ------------------------------------------------------------------ the layout in the frame
const DUO = { x: 30, y: 212, s: 1.04 }; // the Mac on the left, the phone on the right
const SOLO = { x: 243, y: 168, s: 1.12 }; // the Mac alone
const PS = 1.03; // the phone whole, under the caption; its page is drawn larger (short.css) so its text reads
const PH_X = 1920 - 418 * PS - 64;
const PH_Y = 158;
let screenAt = DUO;
// a point of copy i (the app's own pixels) → the frame
function toFrame(i, x, y) {
  const p = placedNow[i];
  const dx = WIN.x + p.tx + x * p.s;
  const dy = WIN.y + p.ty + y * p.s;
  return { x: screenAt.x + dx * screenAt.s, y: screenAt.y + dy * screenAt.s, k: p.s * screenAt.s };
}
const placedNow = [0, 1, 2, 3].map(() => placed({ cx: 616, cy: 370, s: 1 }));

function inPhone(sel, re) {
  const el = visible(phd(), sel, re);
  if (!el) return null;
  const f = phEl.getBoundingClientRect();
  const k = f.width / phEl.offsetWidth;
  const r = el.getBoundingClientRect();
  return { x: f.left + (r.left + Math.min(90, r.width / 2)) * k, y: f.top + (r.top + r.height / 2) * k };
}
const frameCenter = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const TAPS = [
  { t: T.unlock, at: () => frameCenter($('#phPush')) },
  { t: T.answer, at: () => inPhone('.c-question button') },
];
let tapAt = null;

// ------------------------------------------------------------------ what happens in the app, once each, in order
const EVENTS = [
  [T.answer + 0.02, () => visible(phd(), '.c-question button')?.click()],
  [T.mac, () => bw(0).realStage.task('dark-mode', ANSWER)],
  [T.stick, () => bw(1).realStage.stick(STICKY, 'Session cookie')],
  [T.write, () => bw(3).realStage.write(NOTE[0], NOTE[1], 'fix-login-bug')],
  [T.board + 0.5, () => bw(0).realStage.whole('proactive')], // copy 0 is hidden from here: ready before it is shown
];
// copy 2 says Yes shortly before the click in copy 0, so by then its chat is already at work
const SEND = { from: T.pro, done: false };
let eventsDone = 0;
// [start, copy]: from start the copy fades in over the other one
const XF = [
  [0, 0],
  [T.board + 0.05, 1],
  [T.journal, 3],
  [T.pro, 0],
  [CURSOR.click + 0.1, 2], // the card gives way to its result
];
const XF_LAST = 0.35;
const XF_DUR = 0.45;

function frame(t) {
  const actions = [];
  while (eventsDone < EVENTS.length && EVENTS[eventsDone][0] <= t) {
    EVENTS[eventsDone][1]();
    eventsDone++;
  }
  if (!SEND.done && t >= SEND.from) {
    const yes = visible(bd(2), 'button', /^\s*Yes, send\s*$/);
    if (yes) {
      yes.click();
      SEND.done = true;
    }
  }

  // the Mac beside the phone, then alone and larger; all of it gives way to the end card at both ends
  const solo = inOut(prog(t, T.board, T.board + 0.55));
  const shown = inOut(prog(t, T.open[0], T.open[1])) * (1 - inOut(prog(t, T.close - 0.05, T.close + 0.3)));
  screenAt = { x: lerp(DUO.x, SOLO.x, solo), y: lerp(DUO.y, SOLO.y, solo), s: lerp(DUO.s, SOLO.s, solo) };
  style('#screen', {
    transform: `translate(${screenAt.x}px, ${screenAt.y + 24 * (1 - shown)}px) scale(${screenAt.s})`,
    opacity: shown,
  });

  // the two copies of the Mac app: each at its own zoom, the newer one fading in over the other
  {
    const n = XF.filter(([a]) => a <= t).length - 1;
    const [start, top] = XF[n];
    const below = n > 0 ? XF[n - 1][1] : -1;
    const k = start === 0 ? 1 : inOut(prog(t, start, start + (n === XF.length - 1 ? XF_LAST : XF_DUR)));
    mains.forEach((el, i) => {
      const p = (placedNow[i] = placed(camAt(CAM[i], t)));
      const on = i === top;
      // the part inside the window, in the copy's own pixels: Chromium otherwise paints a few stale pixels of a
      // scaled frame past the window's edge
      const c = [-p.ty / p.s, WIN.w - (WIN.w - p.tx) / p.s, WIN.h - (WIN.h - p.ty) / p.s, -p.tx / p.s].map((v) => `${Math.max(0, v).toFixed(2)}px`);
      style(el, {
        clipPath: `inset(${c.join(' ')})`,
        transform: `translate(${p.tx}px, ${p.ty}px) scale(${p.s})`,
        zIndex: on ? 2 : 1,
        // (the Board fades to the plain window under AJournal, which shows its panel alone)
        opacity: on ? k : i === below && k < 1 ? (i === 1 && top === 3 ? 1 - out(prog(t, start, start + XF_DUR * 0.7)) : 1) : 0,
        pointerEvents: on ? 'auto' : 'none',
      });
    });
  }

  // the phone: a push on the lock screen, a tap opens the chat, a tap answers its question
  if (t > T.open[0] - 0.5 && t < T.board) {
    if (!cache.scrollers) cache.scrollers = [...phd().querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY));
    for (const e of cache.scrollers) e.scrollTop = e.scrollHeight;
  }
  {
    const go = inOut(prog(t, T.board, T.board + 0.5));
    const pin = inOut(prog(t, T.open[0], T.open[1]));
    style('#phone', {
      transform: `translate(${PH_X + 640 * go}px, ${PH_Y + 30 * (1 - pin)}px) scale(${PS})`,
      opacity: pin * (1 - go),
    });
    style('#phWrap', { visibility: go < 0.999 && pin > 0.001 ? 'visible' : 'hidden' });
    const open = inOut(prog(t, T.unlock + 0.08, T.unlock + 0.45));
    style('#phLock', { opacity: 1 - open, transform: `scale(${lerp(1, 1.06, open)})`, visibility: open < 0.999 ? 'visible' : 'hidden' });
    const pp = prog(t, T.push, T.push + 0.5);
    const press = Math.sin(Math.PI * prog(t, T.unlock - 0.05, T.unlock + 0.2));
    style('#phPush', { opacity: out(prog(t, T.push, T.push + 0.3)), transform: `translateY(${lerp(-150, 0, outQuint(pp))}px) scale(${1 - 0.03 * press})` });
    const tap = TAPS.find((k) => t >= k.t - 0.45 && t <= k.t + 0.5);
    if (tap) {
      if (!tapAt || tapAt.k !== tap) tapAt = { k: tap, at: tap.at() };
      const pt = tapAt.at || { x: -100, y: -100 };
      const o = out(prog(t, tap.t - 0.45, tap.t - 0.2)) * (1 - prog(t, tap.t + 0.2, tap.t + 0.5));
      const sc = t < tap.t ? lerp(1.4, 1, outQuint(prog(t, tap.t - 0.45, tap.t - 0.05))) : lerp(0.82, 1.25, out(prog(t, tap.t, tap.t + 0.5)));
      style('#tap', { opacity: o, transform: `translate(${pt.x}px, ${pt.y}px) scale(${1.5 * sc})` });
    } else {
      tapAt = null;
      style('#tap', { opacity: 0 });
    }
  }

  // AJournal: the agent's note comes in softly on top, the notes under it make room
  if (t >= T.write && t <= T.write + 0.7) {
    if (!cache.note) {
      const rows = [...bd(3).querySelectorAll('.journal-panel *')].filter((e) => e.textContent.trim().startsWith(NOTE[0]) && e.getBoundingClientRect().height > 40 && e.getBoundingClientRect().height < 200);
      const row = rows.find((e) => !rows.includes(e.parentElement));
      if (row) cache.note = { row, after: [...row.parentElement.children].slice([...row.parentElement.children].indexOf(row) + 1), h: row.getBoundingClientRect().height };
    }
    const n = cache.note;
    if (n) {
      const room = out(prog(t, T.write + 0.03, T.write + 0.4));
      const p = prog(t, T.write + 0.15, T.write + 0.6);
      style(n.row, { opacity: out(p), transform: `translateY(${-10 * (1 - out(p))}px)` });
      for (const e of n.after) style(e, { transform: `translateY(${-n.h * (1 - room)}px)` });
    }
  }

  // the chat on the Mac's Map: amber while it waits, blue with one pulse when the answer from the phone arrives
  {
    const a = T.open[1];
    const b = T.board + 0.2;
    if (t >= a - 0.3 && t <= b) {
      const c = chip(0, 'dark-mode');
      const p0 = toFrame(0, c.x, c.y);
      const p1 = toFrame(0, c.x + c.w, c.y + c.h);
      const blue = prog(t, T.mac + 0.05, T.mac + 0.3);
      const rgb = [lerp(226, 55, blue), lerp(183, 148, blue), lerp(27, 255, blue)].map(Math.round).join(', ');
      const o = out(prog(t, a - 0.3, a + 0.1)) * (1 - inOut(prog(t, b - 0.35, b)));
      const pad = 5;
      const pulse = prog(t, T.mac + 0.1, T.mac + 1.0);
      const wave = pulse > 0 && pulse < 1 ? `, 0 0 0 ${(4 + 22 * out(pulse)).toFixed(1)}px rgba(${rgb}, ${(0.38 * (1 - pulse)).toFixed(3)})` : '';
      style('#ringHl', {
        left: `${p0.x - pad}px`,
        top: `${p0.y - pad}px`,
        width: `${p1.x - p0.x + 2 * pad}px`,
        height: `${p1.y - p0.y + 2 * pad}px`,
        opacity: o,
        borderColor: `rgb(${rgb})`,
        boxShadow: `0 0 22px rgba(${rgb}, 0.38)${wave}`,
      });
    } else style('#ringHl', { opacity: 0 });
  }

  // AJournal and Proactive's card: only the panel, then only the card, the window around them plain (each copy in its
  // own page, so the fades between them stay clean). The card dissolves into the bright chat it sent.
  if (t >= T.journal - 0.1) journalOnly();
  only(0, cache.cardEl, t >= T.pro - 0.1);

  // the cursor to Yes, send
  {
    const btn = t >= CURSOR.from - 0.3 && t <= CURSOR.hide ? visible(bd(0), 'button', /^\s*Yes, send\s*$/) : null;
    if (btn || (t > CURSOR.click && t <= CURSOR.hide)) {
      if (btn) cache.yes = box(btn);
      const yb = cache.yes;
      const b = toFrame(0, yb.x + yb.w * 0.42, yb.y + yb.h * 0.62);
      const a = { x: b.x - 260, y: b.y + 230 };
      const p = inOut(prog(t, CURSOR.from, CURSOR.to));
      const arc = Math.sin(Math.PI * p) * 0.06;
      const x = lerp(a.x, b.x, p) - (b.y - a.y) * arc;
      const y = lerp(a.y, b.y, p) + (b.x - a.x) * arc;
      const o = Math.min(prog(t, CURSOR.from - 0.3, CURSOR.from), 1 - prog(t, CURSOR.hide - 0.3, CURSOR.hide));
      const press = Math.sin(Math.PI * prog(t, CURSOR.click - 0.05, CURSOR.click + 0.11));
      style('#cursor', { opacity: o, transform: `translate(${x}px, ${y}px) scale(1.8)` });
      $('#cursor svg').style.transform = `scale(${1 - 0.16 * press})`;
      const rings = document.querySelectorAll('#cursor .ring');
      const live = t >= CURSOR.click && t <= CURSOR.click + 0.42;
      style(rings[0], { opacity: live ? 0.5 * (1 - prog(t, CURSOR.click, CURSOR.click + 0.42)) : 0, transform: `scale(${live ? lerp(0.3, 1.3, out(prog(t, CURSOR.click, CURSOR.click + 0.42))) : 0})` });
      style(rings[1], { opacity: 0 });
    } else style('#cursor', { opacity: 0 });
  }

  // captions: one line each, two slots, so one fades out while the next comes in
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
      // one line always: a caption too wide for the frame gets a smaller size, never a second line
      main.style.fontSize = '';
      const range = document.createRange();
      range.selectNodeContents(main);
      const wide = range.getBoundingClientRect().width;
      if (wide > CAP_MAX) main.style.fontSize = `${Math.floor((70 * CAP_MAX) / wide)}px`;
    }
    const pin = out(prog(t, a, a + 0.35));
    const pout = inOut(prog(t, b - 0.25, b));
    el.style.opacity = pin * (1 - pout);
    el.style.transform = `translateY(${lerp(14, 0, pin) - 8 * pout}px)`;
  });

  // the end card: the first frame and the last one are the same, so the loop has no seam
  {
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

  // the real mouse stays in a corner of the frame: no stray hover in the app
  actions.push({ type: 'move', x: 1916, y: 1076 });
  return actions;
}

// CSS animations of the app (toasts, spinners) follow the timeline, not the wall clock
const tracked = new WeakMap();
function syncAnimations(t) {
  for (const doc of [...mains.map((el) => el.contentDocument), phd()]) {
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

// ------------------------------------------------------------------ ready: every copy of the app started and in place
let step = 0;
let phoneStep = 0;
function isReady() {
  const ph = phw();
  if (mains.some((el) => !el.contentWindow?.realStage?.ready) || !ph?.orbitApp || !ph.__realDemo) return false;
  for (const el of mains) {
    el.contentWindow.__liveQuiet = false; // the live copy keeps focus to itself until the page says the visitor is inside
    injectCss(el.contentDocument, MAIN_CSS);
  }
  if (step === 0) {
    for (const el of mains) el.contentWindow.realStage.quiet(false);
    bw(0).realStage.whole('map');
    bw(1).realStage.whole('board');
    bw(3).realStage.whole('board');
    bw(3).realStage.whole('journal');
    bw(2).realStage.whole('proactive');
    step = 1;
    return false;
  }
  const m = bw(0).__orbitMap;
  if (!m || m.busy() || !bd(0).querySelector('.map-canvas canvas')) return false;
  if (!visible(bd(1), '.board-ink > g') || !visible(bd(3), '.journal-panel')) return false;
  if (!visible(bd(2), 'button', /^\s*Yes, send\s*$/)) return false;
  const d = phd();
  if (!d.querySelector('.app.mobile')) return false;
  injectCss(d, PHONE_CSS);
  if (phoneStep === 0) {
    ph.orbitApp.openAgent(ph.__realDemo.agentId('dark-mode'));
    phoneStep = 1;
    return false;
  }
  if (phoneStep === 1) {
    const chat = visible(d, '.m-seg-btn', /Chat/);
    if (!chat) return false;
    chat.click();
    phoneStep = 2;
    return false;
  }
  if (!visible(d, '.c-question button')) return false;
  $('.ph-screen').style.background = getComputedStyle(d.body).backgroundColor;
  $('#phSbar').style.background = 'transparent';
  return true;
}

window.stage = { frame, appTime, syncAnimations, isReady, bridgeLog: [], lang: LANG, duration: DURATION, fps: 30 };
