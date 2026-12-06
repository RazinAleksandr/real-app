// The Real video guide (40 s) as one timeline. record.mjs calls window.stage.frame(t) for t = 0, 1/30, … of video
// time; frame(t) sets every stage property for that moment, plays the "native side" of the story (desktops, windows,
// the ⌥Space panel, the phone) and returns the input record.mjs must send (mouse, keys) so the real web UI inside
// the iframes reacts by itself. The web UI runs in fixtures mode with ?demo=simple: a small made-up world.
// The Mac story keeps its own clock (story time, see timeline.js); the phone beat and the end card use video time.
import TEXT from './captions.js';
import { DURATION, PHONE, END, CAPS, story, video } from './timeline.js';

const LANG = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ru';
const L = TEXT[LANG];
const $ = (s) => document.querySelector(s);

// ------------------------------------------------------------------ easing
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const prog = (t, a, b) => clamp((t - a) / (b - a));
const lerp = (a, b, p) => a + (b - a) * p;
const inOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const inOutQuart = (p) => (p < 0.5 ? 8 * p ** 4 : 1 - Math.pow(-2 * p + 2, 4) / 2);
const out = (p) => 1 - Math.pow(1 - p, 3);
const outQuint = (p) => 1 - Math.pow(1 - p, 5);

// ------------------------------------------------------------------ the beats (story seconds)
// 0 title · 3 Map · 8 open a chat · 13 ⌥Space · (the phone, video time) · 19.8 enter a Space · 25 end card

// ------------------------------------------------------------------ static text
$('#tagline').textContent = L.tagline;
L.endTitle.forEach((s, i) => ($(`#endT${i}`).textContent = s));
L.endSub.forEach((s, i) => ($(`#endS${i}`).textContent = s));
$('#endAgents').textContent = L.endAgents;
$('#endOss').textContent = L.endOss;
document.documentElement.lang = LANG;
if (new URLSearchParams(location.search).get('clean') === '1') document.documentElement.classList.add('clean'); // no captions

// ------------------------------------------------------------------ the web UI (fixtures, simple demo world)
const APP = '/?fixtures=1&demo=simple';
// The video starts on the Map (the app's default with no saved tabs is the main screen with the guide).
localStorage.setItem('orbit.groups@home', JSON.stringify([{ tabs: ['map'], active: 'map' }]));
const mainEl = $('#mainFrame');
const palEl = $('#paletteFrame');
mainEl.src = APP;
palEl.src = `${APP}&palette=1`;
const mw = () => mainEl.contentWindow;
const md = () => mainEl.contentDocument;
const pw = () => palEl.contentWindow;
const pd = () => palEl.contentDocument;
// The phone runs the same build at 390 px wide, which is the web UI's phone layout. stage=phone keeps record.mjs
// from stubbing the native bridge there: a phone has none.
const phEl = $('#phoneFrame');
const phw = () => phEl.contentWindow;
const phd = () => phEl.contentDocument;

// Hide what only fixtures mode shows and the dismissible key hints; leave room for the traffic lights.
const MAIN_CSS = `
  .sb-fixtures, .map-hints, .map-hints-btn, .fixtures-tag { display: none !important; }
  .titlebar { padding-left: 84px !important; }
`;
function injectCss(doc, css) {
  if (!doc || !doc.head || doc.getElementById('demo-css')) return;
  const st = doc.createElement('style');
  st.id = 'demo-css';
  st.textContent = css;
  doc.head.appendChild(st);
}

// The phone page: no fixtures banner, no "turn on notifications" card (the push on the lock screen stands for it).
const PHONE_CSS = `
  .m-notify, .sb-fixtures, .fixtures-tag, .tag-warn { display: none !important; }
`;
// Fixtures mode marks a few labels (" · fixtures", "Fixtures mode…"): leave them out of the picture.
function scrubFixtures(doc) {
  for (const el of doc.body.querySelectorAll('*')) {
    if (el.childElementCount) continue;
    const s = el.textContent;
    if (s.includes(' · fixtures')) el.textContent = s.replace(' · fixtures', '');
    else if (s.startsWith('Fixtures mode')) el.style.display = 'none';
  }
}

// Messages the web UI posts to "native" (window.webkit.messageHandlers.orbit, stubbed by record.mjs).
const bridgeLog = [];
let openRequest = null;
window.stageBridge = (from, msg) => {
  bridgeLog.push({ from, msg });
  if (msg && msg.type === 'openAgent') openRequest = msg;
};

// The Real window on the 1280×800 desktop: iframe coordinates → desktop coordinates.
const REAL = { x: 24, y: 38, w: 1232, h: 740 };
const SW = 1280;
const SH = 800;
const rectIn = (el) => {
  const r = el.getBoundingClientRect();
  return { x: REAL.x + r.left, y: REAL.y + r.top, w: r.width, h: r.height, cx: REAL.x + r.left + r.width / 2, cy: REAL.y + r.top + r.height / 2 };
};
const rectOf = (doc, sel) => {
  const el = doc && [...doc.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0);
  return el ? rectIn(el) : null;
};

// A chat chip on the Map, in desktop coordinates (the chip is ~168×22 map units around its point).
function chip(name) {
  const m = mw().__orbitMap;
  const p = m.point(m.idOf(name));
  const z = m.zoom();
  return { cx: REAL.x + p.x, cy: REAL.y + p.y, w: 168 * z, h: 22.4 * z, z };
}

// Anchors are measured the first time the timeline needs them (the UI has the right state by then).
const ANCHORS = {
  // all three Spaces, the toolbar above them left out
  mapFocus: () => {
    const names = ['write-tests', 'dark-mode', 'onboarding-flow', 'push-notifications', 'pricing-page', 'weekly-plan', 'next-post'];
    const cs = names.map(chip);
    const z = cs[0].z;
    const x0 = Math.min(...cs.map((c) => c.cx - c.w / 2)) - 32 * z;
    const x1 = Math.max(...cs.map((c) => c.cx + c.w / 2)) + 32 * z;
    const y0 = Math.min(...cs.map((c) => c.cy)) - 140 * z; // the Space headers above the first chips
    const y1 = Math.max(...cs.map((c) => c.cy)) + 36 * z;
    // from the Map's left edge (no sidebar in view) to the right; tall enough for all three Spaces
    const left = (rectOf(md(), '.map-canvas') || { x: 362 }).x;
    const s = clamp(Math.min((SH - 24) / (y1 - y0 + 50), 1.6), SW / (SW - left), 1.6);
    return { cx: Math.max((x0 + x1) / 2, left + SW / 2 / s), cy: (y0 + y1) / 2 - 8 / s, s };
  },
  ringWork: () => chip('onboarding-flow'),
  ringNeeds: () => chip('dark-mode'),
  darkFrom: () => {
    const c = chip('dark-mode');
    return { x: c.cx + 200, y: c.cy + 26 };
  },
  darkChip: () => {
    const c = chip('dark-mode');
    return { x: c.cx - 26, y: c.cy - 2 };
  },
  // the open chat's terminal: its left part, where the text is, banner at the top
  term: () => {
    const r = rectOf(md(), '.xterm-screen') || { x: 376, y: 120 };
    const x0 = r.x - 12; // just inside the main area: no sidebar in view
    const x1 = r.x + 810;
    const s = clamp(SW / (x1 - x0), 1, 1.6);
    return { cx: (x0 + x1) / 2, cy: r.y + 204, s };
  },
  // the to-do in Notes and the ⌥Space panel beside it
  palFocus: () => {
    const n = $('#notesWin');
    const p = $('#palettePanel');
    const x0 = n.offsetLeft - 6;
    const x1 = p.offsetLeft + p.offsetWidth + 26;
    const y0 = n.offsetTop + 8;
    const y1 = p.offsetTop + p.offsetHeight + 22;
    const s = clamp(Math.min(SW / (x1 - x0), SH / (y1 - y0)), 1, 1.5);
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 - 10 / s, s };
  },
  // the ⌥Space panel alone, once its answer is in
  palTop: () => {
    const p = $('#palettePanel');
    const s = clamp(SW / (p.offsetWidth + 80), 1, 1.6);
    return { cx: p.offsetLeft + p.offsetWidth / 2, cy: p.offsetTop + SH / 2 / s - 30, s };
  },
  // the sidebar's Space header: its Claude account and the Enter button
  sideFocus: () => {
    const r = rectOf(md(), '.sw-enter') || { x: 92, y: 152, w: 146, h: 26 };
    const s = 1.75;
    return { cx: REAL.x - 8 + SW / 2 / s, cy: r.y + r.h / 2 + 90, s };
  },
  sideFrom: () => {
    const r = rectOf(md(), '.sw-enter') || { x: 92, y: 152, w: 146, h: 26 };
    return { x: r.x + 430, y: r.y + 150 };
  },
  enterBtn: () => {
    const r = rectOf(md(), '.sw-enter') || { x: 92, y: 152, w: 146, h: 26 };
    return { x: r.x + r.w / 2 + 6, y: r.y + r.h / 2 + 2 };
  },
};
const cache = {};
function anchor(name) {
  if (!(name in cache)) cache[name] = ANCHORS[name]();
  return cache[name];
}
const A = (name) => () => anchor(name);

// ------------------------------------------------------------------ camera (desktop coordinates)
const HOME = { cx: SW / 2, cy: SH / 2, s: 1 };
const D2_PUSH = { cx: 800, cy: 470, s: 1.07 }; // a slow push toward the editor's Claude terminal
const CAMERA = [
  [0, A('mapFocus')],
  [9.3, A('mapFocus')],
  [10.2, A('term')],
  [12.85, A('term')],
  [13.7, A('palFocus')],
  [15.8, A('palFocus')],
  [16.6, A('palTop')],
  [17.3, A('palTop')],
  [18.2, A('term')],
  [19.0, A('term')],
  [19.8, HOME], // the phone beat holds here: the whole Real window, small beside the phone
  [20.7, A('sideFocus')],
  [21.3, A('sideFocus')],
  [22.1, HOME],
  [22.6, HOME],
  [24.9, D2_PUSH],
];
const val = (v) => (typeof v === 'function' ? v() : v);
function cameraAt(t) {
  let i = 0;
  while (i < CAMERA.length - 1 && CAMERA[i + 1][0] <= t) i++;
  const [t0, v0] = CAMERA[i];
  if (i === CAMERA.length - 1 || t <= t0) return val(v0);
  const [t1, v1] = CAMERA[i + 1];
  const a = val(v0);
  const b = val(v1);
  const p = inOut(prog(t, t0, t1));
  const s = Math.exp(lerp(Math.log(a.s), Math.log(b.s), p)); // zoom in log space so the motion feels even
  return { cx: lerp(a.cx, b.cx, p), cy: lerp(a.cy, b.cy, p), s };
}
function applyCamera(c) {
  const s = c.s;
  const cx = clamp(c.cx, SW / 2 / s, SW - SW / 2 / s);
  const cy = clamp(c.cy, SH / 2 / s, SH - SH / 2 / s);
  $('#camera').style.transform = `translate(${SW / 2 - cx * s}px, ${SH / 2 - cy * s}px) scale(${s})`;
}

// ------------------------------------------------------------------ highlight rings (Map beat)
const RINGS = [
  { a: 5.2, b: 6.7, at: 'ringWork', color: '55, 148, 255' },
  { a: 6.85, b: 8.7, at: 'ringNeeds', color: '226, 183, 27' },
];

// ------------------------------------------------------------------ cursor (desktop coordinates)
const CURSOR = [
  [8.0, A('darkFrom')],
  [8.1, A('darkFrom')],
  [8.85, A('darkChip')],
  [19.9, A('darkChip')],
  [19.95, A('sideFrom')],
  [20.05, A('sideFrom')],
  [20.9, A('enterBtn')],
];
const CURSOR_SHOWN = [
  [8.0, 9.75],
  [19.95, 21.65],
];
const CLICKS = [
  { t: 9.15, n: 2 },
  { t: 21.1, n: 1 },
];
function cursorAt(t) {
  let i = 0;
  while (i < CURSOR.length - 1 && CURSOR[i + 1][0] <= t) i++;
  const a = CURSOR[i][1]();
  if (i === CURSOR.length - 1 || t <= CURSOR[i][0]) return a;
  const [t0] = CURSOR[i];
  const [t1, fb] = CURSOR[i + 1];
  const b = fb();
  const p = inOut(prog(t, t0, t1));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const arc = Math.sin(Math.PI * p) * 0.06; // a slight arc, like a hand moving a mouse
  return { x: lerp(a.x, b.x, p) - dy * arc, y: lerp(a.y, b.y, p) + dx * arc };
}
function cursorOpacity(t) {
  for (const [a, b] of CURSOR_SHOWN) {
    if (t >= a - 0.01 && t <= b) return Math.min(prog(t, a, a + 0.25), 1 - prog(t, b - 0.25, b));
  }
  return 0;
}
const pressTimes = CLICKS.flatMap((c) => (c.n === 2 ? [c.t, c.t + 0.14] : [c.t]));

// ------------------------------------------------------------------ keystrokes shown on screen
const KEYS = [
  { t: 13.7, press: 13.85, hide: 14.45, keys: [['⌥', 'mid'], ['Space', 'wide']] },
  { t: 17.05, press: 17.25, hide: 17.75, keys: [['return ↵', 'wide']] },
];
let keysShown = null;

// ------------------------------------------------------------------ input for record.mjs
const TYPE = { t: 14.3, dur: 1.15, text: 'add tests for login' };
const INPUT = [
  { t: 13.92, act: { type: 'focus', frame: 'palette', selector: '.pal-input' } },
  { t: 17.25, act: { type: 'press', key: 'Enter' } },
];
let typed = 0;

// ------------------------------------------------------------------ native side of the story
const EVENTS = [
  // ⌥Space: the panel shows and resets
  [13.88, () => pw().orbitApp.openPalette()],
  // the palette posted openAgent: Real comes to the front with that chat and the text typed in
  [17.3, () => {
    const req = openRequest || { agentId: mw().__realDemo.agentId('write-tests'), draft: TYPE.text };
    mw().orbitApp.openAgent(req.agentId, { draft: req.draft });
  }],
  // Real.app answered enterSpace: a new desktop, then the Space's browser and editor come back there
  [22.45, () => {
    mw().__realDemo.setWindows('acme', { chromeWindows: 1, vscodeOpen: true });
    mw().orbitApp.spaceEvent({ spaceId: 'acme', phase: 'entered', message: 'Browser: 3 tabs · Editor: 1 Claude terminal' });
  }],
];
let eventsDone = 0;

// ------------------------------------------------------------------ the phone beat (video time: s after PHONE.from)
// The Mac steps back, the phone comes in on its lock screen, a push lands, a tap opens the chat that needs input,
// a tap answers it, a tap opens the same session's terminal, and the phone leaves.
const PH = { in: [0, 0.85], push: 1.0, unlock: 2.62, answer: 4.3, term: 5.9, out: [7.3, 8.0] };
const phoneEl = (sel, re) => {
  const d = phd();
  return d && [...d.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0 && (!re || re.test(e.textContent)));
};
// a point of the phone page, in frame coordinates (the iframe is scaled with the phone)
function inPhone(sel, re, dx) {
  const el = phoneEl(sel, re);
  if (!el) return null;
  const f = phEl.getBoundingClientRect();
  const k = f.width / 390;
  const r = el.getBoundingClientRect();
  return { x: f.left + (r.left + (dx ?? r.width / 2)) * k, y: f.top + (r.top + r.height / 2) * k };
}
const frameCenter = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const TAPS = [
  { p: PH.unlock, at: () => frameCenter($('#phPush')) },
  { p: PH.answer, at: () => inPhone('.c-question button', null, 70) },
  { p: PH.term, at: () => inPhone('.m-seg-btn', /Terminal/) },
];
const PHONE_EVENTS = [
  [PH.answer + 0.02, () => phoneEl('.c-question button')?.click()],
  [PH.term + 0.02, () => phoneEl('.m-seg-btn', /Terminal/)?.click()],
];
let phoneDone = 0;
let tapAt = null;

// ------------------------------------------------------------------ frame
const style = (sel, css) => Object.assign(typeof sel === 'string' ? $(sel).style : sel.style, css);
let lastT = -1;

function frame(tv) {
  const t = story(tv); // the Mac story's clock; tv is video time
  const actions = [];
  const p = tv - PHONE.from; // the phone beat's clock
  const q = inOutQuart(prog(p, ...PH.in)) * (1 - inOutQuart(prog(p, ...PH.out))); // 1 while the phone is in front

  // title card
  {
    const pin = prog(t, 0.15, 1.0);
    const pout = prog(t, 2.45, 2.95);
    const o = out(pin) * (1 - inOut(pout));
    style('#titleCard', { opacity: o, transform: `translateY(${-24 * inOut(pout)}px)`, visibility: o > 0.001 ? 'visible' : 'hidden' });
    style('.tc-icon', { opacity: out(prog(t, 0.15, 0.8)), transform: `scale(${lerp(0.9, 1, outQuint(prog(t, 0.15, 1.1)))})` });
    style('.tc-name', { opacity: out(prog(t, 0.35, 0.95)), transform: `translateY(${lerp(16, 0, outQuint(prog(t, 0.35, 1.2)))}px)` });
    style('.tc-tag', { opacity: out(prog(t, 0.6, 1.2)), transform: `translateY(${lerp(14, 0, outQuint(prog(t, 0.6, 1.4)))}px)` });
  }

  // screen in / out
  {
    const pin = outQuint(prog(t, 2.6, 3.4));
    const pout = inOut(prog(t, 24.75, 25.25));
    const o = pin * (1 - pout);
    style('#screen', {
      opacity: o,
      transform: `translate(${-185 * q}px, ${lerp(46, 0, pin) - 26 * pout + 18 * q}px) scale(${(lerp(0.965, 1, pin) - 0.03 * pout) * lerp(1, 0.64, q)})`,
      visibility: o > 0.001 ? 'visible' : 'hidden',
    });
    style('#screenDim', { opacity: 0.42 * q });
  }

  // the phone: in from the right, lock screen and push, then the real phone page; taps stand for the finger
  {
    style('#phone', {
      visibility: q > 0.001 ? 'visible' : 'hidden',
      opacity: q > 0.001 ? 1 : 0,
      transform: `translateX(${(1 - q) * 760}px) rotate(${(1 - q) * 8}deg) scale(0.98)`,
    });
    if (q > 0.001) {
      const open = inOut(prog(p, PH.unlock + 0.08, PH.unlock + 0.45));
      style('#phLock', { opacity: 1 - open, transform: `scale(${lerp(1, 1.06, open)})`, visibility: open < 0.999 ? 'visible' : 'hidden' });
      const pin = prog(p, PH.push, PH.push + 0.5);
      const press = Math.sin(Math.PI * prog(p, PH.unlock - 0.05, PH.unlock + 0.2));
      style('#phPush', { opacity: out(prog(p, PH.push, PH.push + 0.3)), transform: `translateY(${lerp(-150, 0, outQuint(pin))}px) scale(${1 - 0.03 * press})` });
      if (p > PH.unlock) scrubFixtures(phd());
    }
    const tap = TAPS.find((k) => p >= k.p - 0.45 && p <= k.p + 0.5);
    if (tap) {
      if (!tapAt || tapAt.k !== tap) tapAt = { k: tap, at: tap.at() };
      const pt = tapAt.at || { x: -100, y: -100 };
      const o = out(prog(p, tap.p - 0.45, tap.p - 0.2)) * (1 - prog(p, tap.p + 0.2, tap.p + 0.5));
      const sc = p < tap.p ? lerp(1.4, 1, outQuint(prog(p, tap.p - 0.45, tap.p - 0.05))) : lerp(0.82, 1.25, out(prog(p, tap.p, tap.p + 0.5)));
      style('#tap', { opacity: o, transform: `translate(${pt.x}px, ${pt.y}px) scale(${sc})` });
    } else {
      tapAt = null;
      style('#tap', { opacity: 0 });
    }
    while (phoneDone < PHONE_EVENTS.length && PHONE_EVENTS[phoneDone][0] <= p) {
      PHONE_EVENTS[phoneDone][1]();
      phoneDone++;
    }
  }

  // captions: a main line and an optional subline; two slots so one can fade out while the next fades in
  CAPS.forEach(([a, b], i) => {
    const t = tv; // captions run on video time (timeline.js)
    const el = i % 2 ? $('#capB') : $('#capA');
    if (t < a - 0.01 || t > b + 0.01) {
      if (el.dataset.i === String(i)) el.style.opacity = 0;
      return;
    }
    if (el.dataset.i !== String(i)) {
      el.dataset.i = String(i);
      el.querySelector('.cap-main').textContent = L.captions[i][0];
      el.querySelector('.cap-sub').textContent = L.captions[i][1] || '';
    }
    const pin = out(prog(t, a, a + 0.4));
    const pout = inOut(prog(t, b - 0.25, b));
    el.style.opacity = pin * (1 - pout);
    el.style.transform = `translateY(${lerp(14, 0, pin) - 8 * pout}px)`;
    const sub = el.querySelector('.cap-sub');
    sub.style.opacity = out(prog(t, a + 0.35, a + 0.8));
  });

  // Map: ring the working chat, then the one that needs you
  {
    let shown = null;
    for (const r of RINGS) if (t >= r.a && t <= r.b) shown = r;
    const el = $('#ringHl');
    if (shown) {
      const c = anchor(shown.at);
      const pin = outQuint(prog(t, shown.a, shown.a + 0.35));
      const pout = inOut(prog(t, shown.b - 0.25, shown.b));
      const pad = 7 + 5 * (1 - pin);
      style(el, {
        opacity: pin * (1 - pout),
        left: `${c.cx - c.w / 2 - pad}px`,
        top: `${c.cy - c.h / 2 - pad}px`,
        width: `${c.w + 2 * pad}px`,
        height: `${c.h + 2 * pad}px`,
        borderColor: `rgb(${shown.color})`,
        boxShadow: `0 0 0 5px rgba(${shown.color}, 0.16), 0 0 26px rgba(${shown.color}, 0.38)`,
      });
    } else {
      el.style.opacity = 0;
    }
  }

  // desktops: Real's own desktop, then the Space's new one (macOS slides between them)
  {
    const go = inOutQuart(prog(t, 21.7, 22.4));
    $('#desktops').style.transform = `translateX(${-(SW + 60) * go}px)`;
    $('#mbApp').textContent = t >= 22.1 ? 'Code' : t >= 13.25 && t < 17.45 ? 'Notes' : 'Real';
    $('#mbSpace').textContent = t >= 22.2 ? 'Acme' : '';
  }

  // Notes, in front of Real for the ⌥Space beat
  {
    const pin = prog(t, 13.05, 13.5);
    const pout = prog(t, 17.3, 17.6);
    const o = out(pin) * (1 - inOut(pout));
    style('#notesWin', { opacity: o, transform: `scale(${lerp(0.96, 1, outQuint(pin)) - 0.03 * inOut(pout)})`, visibility: o > 0.001 ? 'visible' : 'hidden' });
  }

  // the Space's windows come back where they were saved
  {
    const ghost = (sel, a) => style(sel, { opacity: 0.9 * out(prog(t, a, a + 0.18)) * (1 - prog(t, a + 0.26, a + 0.5)) });
    const win = (sel, a) => {
      const p = prog(t, a, a + 0.45);
      style(sel, { opacity: out(p), transform: `scale(${lerp(0.955, 1, outQuint(p))})`, visibility: p > 0 ? 'visible' : 'hidden' });
    };
    for (const [g, w] of [['#ghostBrowser', '#browserWin'], ['#ghostCode', '#codeWin']]) {
      const el = $(w);
      style(g, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` });
    }
    ghost('#ghostBrowser', 22.2);
    ghost('#ghostCode', 22.3);
    win('#browserWin', 22.4);
    win('#codeWin', 22.55);
  }

  // ⌥Space palette panel
  {
    // it closes at once on Enter, like the native panel (the page clears itself right after posting)
    const pin = prog(t, 13.88, 14.14);
    const o = t >= 17.25 ? 0 : out(pin);
    style('#palettePanel', { opacity: o, transform: `scale(${lerp(0.97, 1, outQuint(pin))})`, visibility: o > 0.001 ? 'visible' : 'hidden' });
  }

  // keystrokes
  {
    const k = KEYS.find((x) => t >= x.t - 0.01 && t <= x.hide + 0.12) || null;
    if (k !== keysShown) {
      keysShown = k;
      $('#keys').innerHTML = k ? k.keys.map(([s, cls]) => `<div class="key ${cls}">${s}</div>`).join('') : '';
    }
    if (k) {
      const o = out(prog(t, k.t, k.t + 0.12)) * (1 - prog(t, k.hide, k.hide + 0.12));
      const press = Math.sin(Math.PI * prog(t, k.press, k.press + 0.16));
      style('#keys', { opacity: o, transform: `translateY(${lerp(10, 0, out(prog(t, k.t, k.t + 0.16))) + 3 * press}px) scale(${1 - 0.03 * press})` });
    } else {
      style('#keys', { opacity: 0 });
    }
  }

  // end card (video time): the website's header, then the two lines the voice says, then who it works with
  {
    const on = tv >= END + 0.05;
    style('#endCard', { opacity: on ? 1 : 0, visibility: on ? 'visible' : 'hidden' });
    const show = (el, a, dy = 18) => {
      const pp = prog(tv, a, a + 0.55);
      style(el, { opacity: out(pp), transform: `translateY(${lerp(dy, 0, outQuint(pp))}px)` });
    };
    show($('.ec-brand'), END + 0.1, 14);
    show($('#endT0'), END + 0.3);
    show($('#endT1'), END + 0.48);
    show($('#endS0'), END + 0.6, 12);
    show($('#endS1'), END + 2.25, 12);
    show($('.ec-foot'), END + 3.3, 10);
  }

  // native side effects, once each, in order
  while (eventsDone < EVENTS.length && EVENTS[eventsDone][0] <= t) {
    EVENTS[eventsDone][1]();
    eventsDone++;
  }

  // camera, then the cursor inside it
  applyCamera(cameraAt(t));
  {
    const c = cursorAt(t);
    const press = Math.max(0, ...pressTimes.map((tc) => Math.sin(Math.PI * prog(t, tc - 0.05, tc + 0.11))));
    style('#cursor', { opacity: cursorOpacity(t), transform: `translate(${c.x}px, ${c.y}px)` });
    $('#cursor svg').style.transform = `scale(${1 - 0.16 * press})`;
    document.querySelectorAll('#cursor .ring').forEach((el, i) => {
      const tc = CLICKS.find((k) => t >= k.t && t <= k.t + 0.6 && (i === 0 || k.n === 2));
      const t0 = tc ? tc.t + (i ? 0.14 : 0) : 0;
      const live = tc && t >= t0 && t <= t0 + 0.42;
      style(el, { opacity: live ? 0.5 * (1 - prog(t, t0, t0 + 0.42)) : 0, transform: `scale(${live ? lerp(0.3, 1.3, out(prog(t, t0, t0 + 0.42))) : 0})` });
    });
    // while the cursor is hidden, the real mouse waits in the wallpaper corner (no stray hover in the UI)
    const r = cursorOpacity(t) > 0 ? $('#cursor').getBoundingClientRect() : null;
    const sr = $('#screen').getBoundingClientRect();
    const park = q > 0.001 ? { x: 1916, y: 1196 } : { x: sr.right - 6, y: sr.bottom - 6 };
    actions.push(r ? { type: 'move', x: r.left, y: r.top } : { type: 'move', ...park });
    for (const k of CLICKS) if (lastT < k.t && t >= k.t) actions.push({ type: k.n === 2 ? 'dblclick' : 'click' });
  }

  // keyboard input for the web UI
  for (const { t: ta, act } of INPUT) if (lastT < ta && t >= ta) actions.push(act);
  {
    const due = Math.round(TYPE.text.length * prog(t, TYPE.t, TYPE.t + TYPE.dur));
    if (due > typed) {
      actions.push({ type: 'text', text: TYPE.text.slice(typed, due) });
      typed = due;
    }
  }

  lastT = t;
  return actions;
}

// Drive CSS animations of the web UI (toasts, spinners) from the timeline instead of the wall clock,
// so frames that take longer to capture still show each animation at the right moment.
const tracked = new WeakMap();
function syncAnimations(t) {
  for (const doc of [md(), pd(), phd()]) {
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

// App time (s) for stage time t. Right after the typing ends the web UI runs at double speed, so the
// router's debounce and answer do not leave the viewer waiting.
const WARP = [[15.45, 15.85, 2]].map(([a, b, k]) => [video(a), video(b), k]); // story → video seconds
function appTime(t) {
  let extra = 0;
  for (const [a, b, k] of WARP) extra += (Math.min(t, b) - Math.min(t, a)) * (k - 1);
  return t + extra;
}

let phoneOpened = false;
function phoneReady() {
  if (!phEl.getAttribute('src')) phEl.src = `${APP}&stage=phone`;
  const w = phw();
  const d = phd();
  if (!w || !w.orbitApp || !w.__realDemo || !d || !d.querySelector('.app.mobile')) return false;
  injectCss(d, PHONE_CSS);
  if (!phoneOpened) {
    w.orbitApp.openAgent(w.__realDemo.agentId('dark-mode'));
    phoneOpened = true;
  }
  if (!d.querySelector('.c-question button')) return false;
  scrubFixtures(d);
  $('.ph-screen').style.background = getComputedStyle(d.body).backgroundColor; // under the status bar
  $('#phSbar').style.background = 'transparent';
  return true;
}

function isReady() {
  const m = mw();
  const p = pd();
  if (!m || !p || !m.__orbitMap || m.__orbitMap.busy()) return false;
  if (!md().querySelector('.map-canvas canvas') || !md().querySelector('.sw-enter')) return false;
  if (!p.querySelector('.palette.panel .pal-input:not([disabled])')) return false;
  if (!m.__realDemo || !m.orbitApp || !pw().orbitApp) return false;
  injectCss(md(), MAIN_CSS);
  return phoneReady();
}

window.stage = { frame, appTime, syncAnimations, isReady, bridgeLog, lang: LANG, duration: DURATION, fps: 30 };
