// The 12 s loop for social feeds (1920×1080, no voice): record.mjs --cut short calls window.stage.frame(t) for
// t = 0, 1/30, … It opens and closes on the same end card, so a feed can loop it, and has three beats, each one idea
// with one line of caption: an answer from the phone that the Mac picks up, the agent's sticky on the Board, and
// Proactive's card sent with Yes. The Mac window and the phone run the website's live copy of the web UI
// (site/static/live) on its sample world; two copies of the Mac app take turns, so the next scene is ready before
// it fades in, and each copy has its own zoom, close enough that the app's text reads on a phone.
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
  push: 1.9, // the push lands on the phone's lock screen
  unlock: 3.0, // a tap on it opens the chat that needs input
  answer: 4.3, // a tap answers its question
  mac: 4.55, // the Mac's copy of the chat goes to work
  board: 6.3, // the Mac alone, on the Board
  stick: 7.1, // the agent's sticky
  pro: 8.4, // Proactive's card
  close: 10.85, // the end card comes back
};
const CAPS = [
  [T.open[0] + 0.3, T.board - 0.05],
  [T.board + 0.1, T.pro - 0.05],
  [T.pro + 0.1, T.close - 0.05],
];
const CURSOR = { from: 8.85, to: 9.3, click: 9.6, hide: 10.0 };

// ------------------------------------------------------------------ the app (the website's live copy, sample world)
const Q = 'fixtures=1&demo=simple&theme=dark&features=proactive,journalActions,sessionSearch';
const mains = [$('#mainFrame'), $('#mainFrame2')]; // 0: the Map, then Proactive; 1: the Board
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
`;
const PHONE_CSS = `.share-turn, .share-chat, .share-backdrop, .m-notify, .sb-fixtures, .fixtures-tag, .tag-warn { display: none !important; }`;
function injectCss(doc, css) {
  if (!doc || !doc.head || doc.getElementById('promo-css')) return;
  const st = doc.createElement('style');
  st.id = 'promo-css';
  st.textContent = css;
  doc.head.appendChild(st);
}

// What the agent says in this world, as on the website's first screen (site/src/home/world.js)
const ANSWER = 'Yes, follow the system';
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
function placed(z) {
  const s = z.s;
  const tx = clamp(WIN.w / 2 - z.cx * s, WIN.w - WIN.w * s, 0);
  const ty = clamp(WIN.h / 2 - z.cy * s, WIN.h - WIN.h * s, 0);
  return { s, tx, ty };
}
const mix = (a, b, p) => ({ cx: lerp(a.cx, b.cx, p), cy: lerp(a.cy, b.cy, p), s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), p)) });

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
  // Proactive's card
  card: once('card', () => {
    let el = visible(bd(0), '.moment-head');
    while (el && el.getBoundingClientRect().height < 150) el = el.parentElement;
    const r = el ? box(el) : { x: 790, y: 92, w: 410, h: 330 };
    cache.cardBox = r;
    return crop(r, 22);
  }),
};
// after Yes: the line that says what was sent (the outermost small box that starts with "Sent:")
const sentBox = () => {
  const el = [...bd(0).querySelectorAll('div')].find((e) => /^\s*Sent:/.test(e.textContent) && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 60);
  return el ? box(el) : null;
};
// the zoom on that line, once it is there (until then, the card's)
// (kept once the line has settled: it slides in)
const sentZoom = () => {
  if (cache.sentZ) return cache.sentZ;
  const r = sentBox();
  if (!r) return val(Z.card);
  const z = crop(r, 34);
  if (lastT >= CURSOR.click + 0.45) cache.sentZ = z;
  return z;
};
// [time, zoom] per copy
const CAM = [
  [[0, Z.web], [T.board + 0.5, Z.web], [T.pro, Z.card], [CURSOR.click + 0.1, Z.card], [CURSOR.click + 0.5, () => sentZoom()]],
  [[0, Z.board]],
];
const val = (v) => (typeof v === 'function' ? v() : v);
function camAt(list, t) {
  let i = 0;
  while (i < list.length - 1 && list[i + 1][0] <= t) i++;
  const [t0, v0] = list[i];
  if (i === list.length - 1 || t <= t0) return val(v0);
  const [t1, v1] = list[i + 1];
  // Proactive takes over copy 0 while it is hidden: jump there, do not glide from the Map
  if (v1 === Z.card && v0 === Z.web) return t < t1 - 0.6 ? val(v0) : val(v1);
  return mix(val(v0), val(v1), inOut(prog(t, t0, t1)));
}

// ------------------------------------------------------------------ the layout in the frame
const DUO = { x: 40, y: 262, s: 0.88 }; // the Mac on the left, the phone on the right
const SOLO = { x: 243, y: 168, s: 1.12 }; // the Mac alone
const PS = 1.6; // the phone's scale: its text as large as the Mac's
const PH_X = 1920 - 1140 - 418 * PS - 40; // in #phWrap
let screenAt = DUO;
// a point of copy i (the app's own pixels) → the frame
function toFrame(i, x, y) {
  const p = placedNow[i];
  const dx = WIN.x + p.tx + x * p.s;
  const dy = WIN.y + p.ty + y * p.s;
  return { x: screenAt.x + dx * screenAt.s, y: screenAt.y + dy * screenAt.s, k: p.s * screenAt.s };
}
const placedNow = [placed({ cx: 616, cy: 370, s: 1 }), placed({ cx: 616, cy: 370, s: 1 })];

// the phone: the lock screen at first, then the chat around its question
const phoneTop = once('phoneTop', () => {
  const q = visible(phd(), '.c-question');
  const y = q ? q.getBoundingClientRect().top : 420;
  return 250 - 132 - (14 + 46 + y - 40) * PS; // the message above the question in view, under the caption
});
const PH_LOCK_TOP = 30;
function inPhone(sel, re) {
  const el = visible(phd(), sel, re);
  if (!el) return null;
  const f = phEl.getBoundingClientRect();
  const k = f.width / 390;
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
  [T.board + 0.4, () => bw(0).realStage.whole('proactive')], // copy 0 is hidden from here: ready before it is shown
  [CURSOR.click + 0.02, () => visible(bd(0), 'button', /^\s*Yes, send\s*$/)?.click()],
];
let eventsDone = 0;
// [start, copy]: from start the copy fades in over the other one
const XF = [
  [0, 0],
  [T.board + 0.05, 1],
  [T.pro, 0],
];
const XF_DUR = 0.4;

let lastT = 0;
function frame(t) {
  lastT = t;
  const actions = [];
  while (eventsDone < EVENTS.length && EVENTS[eventsDone][0] <= t) {
    EVENTS[eventsDone][1]();
    eventsDone++;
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
    const [start, top] = XF.filter(([a]) => a <= t).pop();
    const k = start === 0 ? 1 : inOut(prog(t, start, start + XF_DUR));
    mains.forEach((el, i) => {
      const p = (placedNow[i] = placed(camAt(CAM[i], t)));
      const on = i === top;
      style(el, {
        transform: `translate(${p.tx}px, ${p.ty}px) scale(${p.s})`,
        zIndex: on ? 2 : 1,
        opacity: on ? k : k < 1 ? 1 : 0,
        pointerEvents: on ? 'auto' : 'none',
      });
    });
  }

  // the phone: a push on the lock screen, a tap opens the chat, the view moves down to its question, a tap answers
  {
    const go = inOut(prog(t, T.board, T.board + 0.5));
    const pin = inOut(prog(t, T.open[0], T.open[1]));
    const pan = inOut(prog(t, T.unlock + 0.1, T.unlock + 0.7));
    const top = lerp(PH_LOCK_TOP, t > T.unlock ? phoneTop() : PH_LOCK_TOP, pan);
    style('#phone', {
      transform: `translate(${PH_X + 760 * go}px, ${top + 30 * (1 - pin)}px) scale(${PS})`,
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
      const pad = 8;
      const r = { left: `${p0.x - pad}px`, top: `${p0.y - pad}px`, width: `${p1.x - p0.x + 2 * pad}px`, height: `${p1.y - p0.y + 2 * pad}px` };
      style('#ringHl', { ...r, opacity: o, borderColor: `rgb(${rgb})`, boxShadow: `0 0 0 6px rgba(${rgb}, 0.16), 0 0 30px rgba(${rgb}, 0.42)` });
      const pulse = prog(t, T.mac + 0.1, T.mac + 0.9);
      const grow = 1 + 0.35 * out(pulse);
      style('#ringPulse', {
        ...r,
        opacity: pulse > 0 && pulse < 1 ? 0.75 * (1 - pulse) : 0,
        borderColor: 'rgb(55, 148, 255)',
        transform: `scale(${grow})`,
        boxShadow: '0 0 34px rgba(55, 148, 255, 0.5)',
      });
    } else {
      style('#ringHl', { opacity: 0 });
      style('#ringPulse', { opacity: 0 });
    }
  }

  // Proactive: the card stays bright while the chat around it steps back; once sent, the line that says so
  {
    const card = cache.cardBox;
    if (t > CURSOR.click + 0.05 && !cache.sentFinal) {
      cache.sent = sentBox();
      cache.sentFinal = t >= CURSOR.click + 0.45 && !!cache.sent;
    }
    const sent = cache.sent;
    const k = sent ? inOut(prog(t, CURSOR.click + 0.1, CURSOR.click + 0.45)) : 0;
    const r = card && (sent ? { x: lerp(card.x, sent.x, k), y: lerp(card.y, sent.y, k), w: lerp(card.w, sent.w, k), h: lerp(card.h, sent.h, k) } : card);
    const o = card ? out(prog(t, T.pro + 0.2, T.pro + 0.6)) * (sent || t < CURSOR.click ? 1 : 0) : 0;
    if (r && o > 0) {
      const p = placedNow[0];
      style('#spot', { boxShadow: `0 0 0 2400px rgba(8, 9, 12, ${lerp(0.74, 0.9, k)})`, opacity: o, left: `${p.tx + (r.x - 6) * p.s}px`, top: `${p.ty + (r.y - 6) * p.s}px`, width: `${(r.w + 12) * p.s}px`, height: `${(r.h + 12) * p.s}px`, borderRadius: `${12 * p.s}px` });
    } else style('#spot', { opacity: 0 });
  }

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
      el.querySelector('.cap-main').textContent = L.short[i];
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
  for (const doc of [bd(0), bd(1), phd()]) {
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
    step = 1;
    return false;
  }
  const m = bw(0).__orbitMap;
  if (!m || m.busy() || !bd(0).querySelector('.map-canvas canvas')) return false;
  if (!visible(bd(1), '.board-ink > g')) return false;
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
