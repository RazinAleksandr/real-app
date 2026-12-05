// The Real video guide (30 s) as one timeline. record.mjs calls window.stage.frame(t) for t = 0, 1/30, … 29.967 s;
// frame(t) sets every stage property for that moment, plays the "native side" of the story (desktops, windows,
// the ⌥Space panel) and returns the input record.mjs must send (mouse, keys) so the real web UI inside the
// iframes reacts by itself. The web UI runs in fixtures mode with ?demo=simple: a small made-up world.
import TEXT from './captions.js';

const LANG = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ru';
const L = TEXT[LANG];
const $ = (s) => document.querySelector(s);
const DURATION = 30;

// ------------------------------------------------------------------ easing
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const prog = (t, a, b) => clamp((t - a) / (b - a));
const lerp = (a, b, p) => a + (b - a) * p;
const inOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const inOutQuart = (p) => (p < 0.5 ? 8 * p ** 4 : 1 - Math.pow(-2 * p + 2, 4) / 2);
const out = (p) => 1 - Math.pow(1 - p, 3);
const outQuint = (p) => 1 - Math.pow(1 - p, 5);

// ------------------------------------------------------------------ the beats (seconds)
// 0 title · 3 Map · 8 open a chat · 13 ⌥Space · 19.8 enter a Space · 25 end card
const CAPS = [
  [3.2, 7.95],
  [8.05, 12.9],
  [13.0, 19.7],
  [19.8, 24.7],
];

// ------------------------------------------------------------------ static text
$('#tagline').textContent = L.tagline;
L.endLines.forEach((s, i) => ($(`#end${i}`).textContent = s));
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
  [19.8, A('term')],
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
  { a: 4.4, b: 6.05, at: 'ringWork', color: '55, 148, 255' },
  { a: 6.2, b: 8.7, at: 'ringNeeds', color: '226, 183, 27' },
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

// ------------------------------------------------------------------ frame
const style = (sel, css) => Object.assign(typeof sel === 'string' ? $(sel).style : sel.style, css);
let lastT = -1;

function frame(t) {
  const actions = [];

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
      transform: `translateY(${lerp(46, 0, pin) - 26 * pout}px) scale(${lerp(0.965, 1, pin) - 0.03 * pout})`,
      visibility: o > 0.001 ? 'visible' : 'hidden',
    });
  }

  // captions: a main line and an optional subline; two slots so one can fade out while the next fades in
  CAPS.forEach(([a, b], i) => {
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

  // end card, held still for the last 3.5 s
  {
    const on = t >= 25.1;
    style('#endCard', { opacity: on ? 1 : 0, visibility: on ? 'visible' : 'hidden' });
    const show = (el, a, dy = 18) => {
      const p = prog(t, a, a + 0.55);
      style(el, { opacity: out(p), transform: `translateY(${lerp(dy, 0, outQuint(p))}px)` });
    };
    show($('.ec-brand'), 25.15, 14);
    document.querySelectorAll('.ec-line').forEach((el, i) => show(el, 25.55 + i * 0.22));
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
    actions.push(r ? { type: 'move', x: r.left, y: r.top } : { type: 'move', x: sr.right - 6, y: sr.bottom - 6 });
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
  for (const doc of [md(), pd()]) {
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
const WARP = [[15.45, 15.85, 2]];
function appTime(t) {
  let extra = 0;
  for (const [a, b, k] of WARP) extra += (Math.min(t, b) - Math.min(t, a)) * (k - 1);
  return t + extra;
}

function isReady() {
  const m = mw();
  const p = pd();
  if (!m || !p || !m.__orbitMap || m.__orbitMap.busy()) return false;
  if (!md().querySelector('.map-canvas canvas') || !md().querySelector('.sw-enter')) return false;
  if (!p.querySelector('.palette.panel .pal-input:not([disabled])')) return false;
  if (!m.__realDemo || !m.orbitApp || !pw().orbitApp) return false;
  injectCss(md(), MAIN_CSS);
  return true;
}

window.stage = { frame, appTime, syncAnimations, isReady, bridgeLog, lang: LANG, duration: DURATION, fps: 30 };
