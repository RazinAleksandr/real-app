// The social promo (40 s, 1920×1080, no voice) as one timeline: record.mjs --cut promo calls window.stage.frame(t)
// for t = 0, 1/30, … and sends the input it returns. The Mac window and the phone run the website's live copy of the
// web UI (site/static/live: the app on its sample world, with Board, AJournal and Proactive), so what changes on the
// screen is the app reacting. The stage draws the rest: the desktop, the phone's body, its lock screen and push, the
// taps, the cursor, the keycaps, the rings and the captions.
import TEXT from './text.js';
import { DURATION, B, END, CAPS } from './timeline.js';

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

// ------------------------------------------------------------------ static text
L.endTitle.forEach((s, i) => ($(`#endT${i}`).textContent = s));
$('#endS0').textContent = L.endSub;
$('#endOss').textContent = L.endOss;

// ------------------------------------------------------------------ the app (the website's live copy, sample world)
const Q = 'fixtures=1&demo=simple&theme=dark&features=proactive,journalActions,sessionSearch';
// Two copies of the Mac app take turns: the next scene is opened in the hidden one while the other is on screen,
// then the two cross-fade, so the viewer never sees a view still loading
const mains = [$('#mainFrame'), $('#mainFrame2')];
let cur = 0; // the copy on screen
const palEl = $('#paletteFrame');
const phEl = $('#phoneFrame');
for (const el of mains) el.src = `/live/stage.html?${Q}&os=mac&spaces=acme,side`;
palEl.src = `/live/index.html?${Q}&os=mac&palette=1`;
phEl.src = `/live/index.html?${Q}&stage=phone`;
const mw = () => mains[cur].contentWindow;
const md = () => mains[cur].contentDocument;
const bw = (i) => mains[i].contentWindow; // a copy by number, on screen or not
// [start, copy]: from start the copy fades in over the other one
const XF_DUR = 0.35;
const XFADES = [
  [0, 0],
  [B.board[0], 1],
  [B.journal[0] + 0.05, 0],
  [B.pro[0] + 0.05, 1],
];
const pw = () => palEl.contentWindow;
const pd = () => palEl.contentDocument;
const phw = () => phEl.contentWindow;
const phd = () => phEl.contentDocument;

// .share-*: sharing a chat is not released yet, so it stays out of public videos
const MAIN_CSS = `
  .share-turn, .share-chat, .share-backdrop { display: none !important; }
  .sb-fixtures, .map-hints, .map-hints-btn, .fixtures-tag { display: none !important; }
  .titlebar { padding-left: 84px !important; }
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
const STICKY = 'It ends after 30 minutes. I can make it 30 days';
const NOTE = ['How long a login lasts', '30 minutes was only the default. With 30 days, people stay signed in on their phones.'];
const ANSWER = 'Yes, follow the system';
const TASK = 'add rate limiting to the API';
const ROUTED = 'rate-limits';

// Messages the palette posts to "native" (stubbed by record.mjs)
const bridgeLog = [];
let openRequest = null;
window.stageBridge = (from, msg) => {
  bridgeLog.push({ from, msg });
  if (msg && msg.type === 'openAgent') openRequest = msg;
};

// ------------------------------------------------------------------ geometry (desktop coordinates, 1280×800)
const REAL = { x: 24, y: 38 };
const SW = 1280;
const SH = 800;
const rectIn = (el) => {
  const r = el.getBoundingClientRect();
  return { x: REAL.x + r.left, y: REAL.y + r.top, w: r.width, h: r.height, cx: REAL.x + r.left + r.width / 2, cy: REAL.y + r.top + r.height / 2 };
};
const visible = (doc, sel, re) => doc && [...doc.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0 && (!re || re.test(e.textContent)));
const rectOf = (doc, sel, re) => {
  const el = visible(doc, sel, re);
  return el ? rectIn(el) : null;
};
function chip(name) {
  const m = mw().__orbitMap;
  const p = m.point(m.idOf(name));
  const z = m.zoom();
  return { cx: REAL.x + p.x, cy: REAL.y + p.y, w: 168 * z, h: 22.4 * z, z };
}
// a box in desktop coordinates → a camera that shows it whole, as large as the screen allows
const fit = (x0, y0, x1, y1, max = 1.6) => ({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: clamp(Math.min(SW / (x1 - x0), SH / (y1 - y0)), 1, max) });
// a camera whose view starts at x L, right under the menu bar at y T, and ends at x R: placed on the edges of the
// app's own panes, so no word or control is cut at the left or the top
const MB = 25; // the menu bar's height over the screen
const crop = (L, T, R) => {
  const s = SW / (R - L);
  return { cx: L + SW / 2 / s, cy: T + (SH / 2 - MB) / s, s };
};
const WIN_R = REAL.x + 1232 - 1; // the Real window's right edge
// the editor (tabs, chat, board) and what is right of it, without the chat list on the left
const editorCrop = () => crop((rectOf(md(), '.editor') || { x: REAL.x + 338 }).x, REAL.y + 1, WIN_R);

const ANCHORS = {
  // the two Spaces on the Map
  mapFocus: () => {
    const cs = ['write-tests', 'rate-limits', 'dark-mode', 'fix-login-bug', 'onboarding-flow', 'push-notifications', 'pricing-page'].map(chip);
    const z = cs[0].z;
    return fit(
      Math.min(...cs.map((c) => c.cx - c.w / 2)) - 40 * z,
      Math.min(...cs.map((c) => c.cy)) - 120 * z,
      Math.max(...cs.map((c) => c.cx + c.w / 2)) + 40 * z,
      Math.max(...cs.map((c) => c.cy)) + 50 * z,
      1.45,
    );
  },
  needs: () => chip('dark-mode'),
  palFocus: () => {
    // the Notes window from its left edge: the to-do the task comes from, and the palette under it
    return crop(REAL.x, REAL.y + 1, REAL.x + 1000);
  },
  // the chat the task went to: its terminal, where the words wait
  chatFocus: () => {
    return editorCrop();
  },
  // the drawing on the board and the room on its right, where the agent's sticky lands
  boardFocus: () => {
    // below the board's tool bar, so neither it nor the tabs are cut
    const g = visible(md(), '.board-ink > g');
    const r = g ? rectIn(g) : { x: 700, y: 250, w: 260, h: 380 };
    const tools = rectOf(md(), '.board-tools') || { y: REAL.y + 111, h: 36 };
    const ed = rectOf(md(), '.editor') || { x: REAL.x + 338, w: 894 };
    const zoom = rectOf(md(), '.board-zoom') || { y: REAL.y + 680 };
    const T = tools.y + tools.h + 12;
    const x0 = r.x - 90;
    const x1 = r.x + r.w + 330;
    // large enough that the zoom buttons at the bottom stay out of the view
    const s = Math.max(clamp(Math.min(SW / (x1 - x0), (SH - MB) / (r.y + r.h + 30 - T)), 1, 1.45), (SH - MB) / (zoom.y - 8 - T));
    const L = clamp((x0 + x1) / 2 - SW / 2 / s, ed.x, WIN_R - SW / s);
    return { cx: L + SW / 2 / s, cy: T + (SH / 2 - MB) / s, s };
  },
  journalFocus: () => {
    return editorCrop();
  },
  // the card over its chat: from its header to its buttons, and the chat on its left
  proFocus: () => {
    return editorCrop();
  },
  yesBtn: () => {
    const r = rectOf(md(), 'button', /^\s*Yes, send\s*$/) || { cx: 900, cy: 330 };
    return { x: r.cx - 10, y: r.cy + 2 };
  },
  yesFrom: () => {
    const r = rectOf(md(), 'button', /^\s*Yes, send\s*$/) || { cx: 900, cy: 330 };
    return { x: r.cx - 260, y: r.cy + 170 };
  },
};
const cache = {};
const anchor = (name) => (name in cache ? cache[name] : (cache[name] = ANCHORS[name]()));
const A = (name) => () => anchor(name);

// ------------------------------------------------------------------ camera inside the Mac screen
const HOME = { cx: SW / 2, cy: SH / 2, s: 1 };
const CAMERA = [
  [0, A('mapFocus')],
  [12.4, A('mapFocus')],
  [12.85, HOME],
  [13.45, HOME],
  [14.05, A('palFocus')],
  [17.3, A('palFocus')],
  [18.0, A('chatFocus')],
  [18.55, A('chatFocus')],
  [19.0, HOME],
  [19.4, HOME],
  [20.2, A('boardFocus')],
  [24.15, A('boardFocus')],
  [24.55, HOME],
  [24.95, HOME],
  [25.7, A('journalFocus')],
  [29.25, A('journalFocus')],
  [29.65, HOME],
  [30.05, HOME],
  [30.9, A('proFocus')],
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
  return { cx: lerp(a.cx, b.cx, p), cy: lerp(a.cy, b.cy, p), s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), p)) };
}
function applyCamera(c) {
  const s = c.s;
  const cx = clamp(c.cx, SW / 2 / s, SW - SW / 2 / s);
  const cy = clamp(c.cy, SH / 2 / s, SH - SH / 2 / s);
  $('#camera').style.transform = `translate(${SW / 2 - cx * s}px, ${SH / 2 - cy * s}px) scale(${s})`;
}

// ------------------------------------------------------------------ the layout: the Mac beside the phone, then the Mac alone
const DUO = { x: 64, y: 188, s: 1.04 };
const SOLO = { x: 256, y: 176, s: 1.1 };
const PH = { x: 1484, y: 206, s: 0.9 }; // the phone (418×872) at the right of the Mac
const SOLO_AT = [B.pal[0] + 0.05, B.pal[0] + 0.9];

// ------------------------------------------------------------------ the phone beat (video seconds)
const PB = { push: 5.0, unlock: 6.4, answer: 8.2, mac: 8.5 };
const frameCenter = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
function inPhone(sel, re) {
  const el = visible(phd(), sel, re);
  if (!el) return null;
  const f = phEl.getBoundingClientRect();
  const k = f.width / 390;
  const r = el.getBoundingClientRect();
  return { x: f.left + (r.left + Math.min(70, r.width / 2)) * k, y: f.top + (r.top + r.height / 2) * k };
}
const TAPS = [
  { t: PB.unlock, at: () => frameCenter($('#phPush')) },
  { t: PB.answer, at: () => inPhone('.c-question button') },
];
let tapAt = null;

// ------------------------------------------------------------------ rings on the Mac's Map
const RINGS = [
  { a: 1.3, b: 8.45, at: 'needs', color: '226, 183, 27' },
  { a: 8.6, b: 12.3, at: 'needs', color: '55, 148, 255' },
];

// ------------------------------------------------------------------ cursor (desktop coordinates): Yes, send
const CURSOR = { from: 31.0, to: 31.95, click: 32.35, hide: 32.9 };

// ------------------------------------------------------------------ keys and input
const KEYS = [
  { t: 13.05, press: 13.25, hide: 13.62, keys: [['⌥', 'mid'], ['Space', 'wide']] },
  { t: 16.75, press: 16.97, hide: 17.5, keys: [['return ↵', 'wide']] },
];
let keysShown = null;
const TYPE = { t: 13.5, dur: 1.2, text: TASK };
const INPUT = [
  { t: 13.38, act: { type: 'focus', frame: 'palette', selector: '.pal-input' } },
  { t: 16.97, act: { type: 'press', key: 'Enter' } },
];
let typed = 0;

// ------------------------------------------------------------------ what happens in the app, once each, in order
const EVENTS = [
  [PB.unlock + 0.05, () => {}],
  [PB.answer + 0.02, () => visible(phd(), '.c-question button')?.click()],
  [PB.mac, () => {
    bw(0).realStage.task('dark-mode', ANSWER);
    bw(1).realStage.task('dark-mode', ANSWER);
    pw().__orbitFixtureType?.('dark-mode', ANSWER); // the palette's copy of the world knows it too
  }],
  [13.3, () => pw().orbitApp.openPalette()],
  [16.6, () => {
    const id = mw().__realDemo.agentId(ROUTED);
    mw().orbitApp.openAgent(id, { draft: openRequest?.draft || TASK });
  }],
  // the hidden copy gets each next scene ready ahead of its cross-fade
  [17.0, () => bw(1).realStage.whole('board')],
  [18.9, () => bw(1).realStage.assemble()], // drops the toast of the chat that finished meanwhile
  [20.6, () => bw(1).realStage.stick(STICKY, 'Session cookie')],
  [20.9, () => bw(0).realStage.whole('board')],
  [21.6, () => bw(0).realStage.stick(STICKY, 'Session cookie')],
  [22.4, () => bw(0).realStage.whole('journal')],
  [25.9, () => bw(0).realStage.write(NOTE[0], NOTE[1], 'fix-login-bug')],
  [27.0, () => bw(1).realStage.whole('proactive')],
  [CURSOR.click + 0.02, () => visible(md(), 'button', /^\s*Yes, send\s*$/)?.click()],
];
let eventsDone = 0;

// ------------------------------------------------------------------ frame
const style = (sel, css) => Object.assign(typeof sel === 'string' ? $(sel).style : sel.style, css);
let lastT = -1;

function frame(t) {
  const actions = [];
  // which copy of the Mac app is on screen: the newest cross-fade decides, and it is drawn over the other
  {
    const [start, top] = XFADES.filter(([a]) => a <= t).pop();
    cur = top;
    const k = start === 0 ? 1 : inOut(prog(t, start, start + XF_DUR));
    mains.forEach((el, i) => {
      const on = i === top;
      el.style.zIndex = on ? 2 : 1;
      el.style.opacity = on ? k : k < 1 ? 1 : 0;
      el.style.pointerEvents = on ? 'auto' : 'none';
    });
  }
  while (eventsDone < EVENTS.length && EVENTS[eventsDone][0] <= t) {
    EVENTS[eventsDone][1]();
    eventsDone++;
  }

  // the Mac and the phone: side by side, then the Mac alone and larger; all of it goes for the end card
  const solo = inOut(prog(t, ...SOLO_AT));
  const gone = inOut(prog(t, END - 0.1, END + 0.45));
  {
    const x = lerp(DUO.x, SOLO.x, solo);
    const y = lerp(DUO.y, SOLO.y, solo);
    const s = lerp(DUO.s, SOLO.s, solo) * lerp(1, 0.96, gone);
    const pin = outQuint(prog(t, 0, 0.6));
    style('#screen', { transform: `translate(${x}px, ${y + 30 * (1 - pin)}px) scale(${s})`, opacity: pin * (1 - gone) });
    const ps = PH.s;
    style('#phone', {
      transform: `translate(${PH.x + 620 * solo}px, ${PH.y + 30 * (1 - pin)}px) rotate(${6 * solo}deg) scale(${ps})`,
      opacity: pin * (1 - solo),
      visibility: solo < 0.999 ? 'visible' : 'hidden',
    });
  }

  // the phone: its lock screen, a push, a tap opens the chat that needs input, a tap answers it
  {
    const open = inOut(prog(t, PB.unlock + 0.08, PB.unlock + 0.45));
    style('#phLock', { opacity: 1 - open, transform: `scale(${lerp(1, 1.06, open)})`, visibility: open < 0.999 ? 'visible' : 'hidden' });
    const pin = prog(t, PB.push, PB.push + 0.5);
    const press = Math.sin(Math.PI * prog(t, PB.unlock - 0.05, PB.unlock + 0.2));
    style('#phPush', { opacity: out(prog(t, PB.push, PB.push + 0.3)), transform: `translateY(${lerp(-150, 0, outQuint(pin))}px) scale(${1 - 0.03 * press})` });
    const tap = TAPS.find((k) => t >= k.t - 0.45 && t <= k.t + 0.5);
    if (tap) {
      if (!tapAt || tapAt.k !== tap) tapAt = { k: tap, at: tap.at() };
      const pt = tapAt.at || { x: -100, y: -100 };
      const o = out(prog(t, tap.t - 0.45, tap.t - 0.2)) * (1 - prog(t, tap.t + 0.2, tap.t + 0.5));
      const sc = t < tap.t ? lerp(1.4, 1, outQuint(prog(t, tap.t - 0.45, tap.t - 0.05))) : lerp(0.82, 1.25, out(prog(t, tap.t, tap.t + 0.5)));
      style('#tap', { opacity: o, transform: `translate(${pt.x}px, ${pt.y}px) scale(${sc})` });
    } else {
      tapAt = null;
      style('#tap', { opacity: 0 });
    }
  }

  // captions: two slots, so one fades out while the next comes in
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
    el.querySelector('.cap-sub').style.opacity = out(prog(t, a + 0.3, a + 0.75));
  });

  // a ring on the Map: the chat that waits (amber), then the same chat at work (blue)
  {
    const r = RINGS.find((x) => t >= x.a && t <= x.b);
    const el = $('#ringHl');
    if (r) {
      const c = anchor(r.at);
      const pin = outQuint(prog(t, r.a, r.a + 0.35));
      const pout = inOut(prog(t, r.b - 0.25, r.b));
      const pad = 6 + 5 * (1 - pin);
      style(el, {
        opacity: pin * (1 - pout),
        left: `${c.cx - c.w / 2 - pad}px`,
        top: `${c.cy - c.h / 2 - pad}px`,
        width: `${c.w + 2 * pad}px`,
        height: `${c.h + 2 * pad}px`,
        borderColor: `rgb(${r.color})`,
        boxShadow: `0 0 0 5px rgba(${r.color}, 0.16), 0 0 26px rgba(${r.color}, 0.38)`,
      });
    } else el.style.opacity = 0;
  }

  // ⌥Space: the panel over the Mac, closed at once on Enter
  {
    const pin = prog(t, 13.3, 13.56);
    const o = t >= 16.99 ? 0 : out(pin);
    style('#palettePanel', { opacity: o, transform: `scale(${lerp(0.97, 1, outQuint(pin))})`, visibility: o > 0.001 ? 'visible' : 'hidden' });
    $('#mbApp').textContent = t >= 12.95 && t < 17.45 ? 'Notes' : 'Real';
    const nin = prog(t, 12.8, 13.1);
    const nout = prog(t, 17.4, 17.7);
    const no = out(nin) * (1 - inOut(nout));
    style('#notesWin', { opacity: no, transform: `scale(${lerp(0.96, 1, outQuint(nin)) - 0.03 * inOut(nout)})`, visibility: no > 0.001 ? 'visible' : 'hidden' });
  }

  // keycaps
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
    } else style('#keys', { opacity: 0 });
  }

  // the cursor to Yes, send
  {
    const on = t >= CURSOR.from - 0.3 && t <= CURSOR.hide;
    if (on) {
      const a = anchor('yesFrom');
      const b = anchor('yesBtn');
      const p = inOut(prog(t, CURSOR.from, CURSOR.to));
      const arc = Math.sin(Math.PI * p) * 0.06;
      const x = lerp(a.x, b.x, p) - (b.y - a.y) * arc;
      const y = lerp(a.y, b.y, p) + (b.x - a.x) * arc;
      const o = Math.min(prog(t, CURSOR.from - 0.3, CURSOR.from), 1 - prog(t, CURSOR.hide - 0.3, CURSOR.hide));
      const press = Math.sin(Math.PI * prog(t, CURSOR.click - 0.05, CURSOR.click + 0.11));
      style('#cursor', { opacity: o, transform: `translate(${x}px, ${y}px)` });
      $('#cursor svg').style.transform = `scale(${1 - 0.16 * press})`;
      const rings = document.querySelectorAll('#cursor .ring');
      const live = t >= CURSOR.click && t <= CURSOR.click + 0.42;
      style(rings[0], { opacity: live ? 0.5 * (1 - prog(t, CURSOR.click, CURSOR.click + 0.42)) : 0, transform: `scale(${live ? lerp(0.3, 1.3, out(prog(t, CURSOR.click, CURSOR.click + 0.42))) : 0})` });
      style(rings[1], { opacity: 0 });
    } else style('#cursor', { opacity: 0 });
  }

  // the end card
  {
    const on = t >= END;
    style('#endCard', { opacity: out(prog(t, END, END + 0.5)), visibility: on ? 'visible' : 'hidden' });
    const show = (el, a, dy = 18) => {
      const pp = prog(t, a, a + 0.55);
      style(el, { opacity: out(pp), transform: `translateY(${lerp(dy, 0, outQuint(pp))}px)` });
    };
    show($('.ec-brand'), END + 0.2, 14);
    show($('#endT0'), END + 0.4);
    show($('#endT1'), END + 0.6);
    show($('.ec-sub'), END + 1.2, 12);
    show($('.ec-foot'), END + 1.8, 10);
    show($('.ec-links'), END + 2.2, 10);
  }

  applyCamera(cameraAt(t));

  // the real mouse stays in a corner of the frame: no stray hover in the app
  actions.push({ type: 'move', x: 1916, y: 1076 });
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

// CSS animations of the app (toasts, spinners) follow the timeline, not the wall clock
const tracked = new WeakMap();
function syncAnimations(t) {
  for (const doc of [mains[0].contentDocument, mains[1].contentDocument, pd(), phd()]) {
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
let mapOpened = false;
let phoneOpened = 0;
function isReady() {
  const p = pw();
  const ph = phw();
  if (mains.some((el) => !el.contentWindow?.realStage?.ready) || !p?.orbitApp || !ph?.orbitApp || !ph.__realDemo) return false;
  p.__liveQuiet = false; // the live copy keeps focus to itself until the page says the visitor is inside
  for (const el of mains) {
    el.contentWindow.__liveQuiet = false;
    injectCss(el.contentDocument, MAIN_CSS);
  }
  if (!mapOpened) {
    for (const el of mains) {
      el.contentWindow.realStage.quiet(false);
      el.contentWindow.realStage.whole('map');
    }
    mapOpened = true;
    return false;
  }
  for (const el of mains) {
    const w = el.contentWindow;
    if (!w.__orbitMap || w.__orbitMap.busy() || !el.contentDocument.querySelector('.map-canvas canvas')) return false;
  }
  if (!pd().querySelector('.palette.panel .pal-input:not([disabled])')) return false;
  const d = phd();
  if (!d.querySelector('.app.mobile')) return false;
  injectCss(d, PHONE_CSS);
  if (phoneOpened === 0) {
    ph.orbitApp.openAgent(ph.__realDemo.agentId('dark-mode'));
    phoneOpened = 1;
    return false;
  }
  if (phoneOpened === 1) {
    const chat = visible(d, '.m-seg-btn', /Chat/);
    if (!chat) return false;
    chat.click();
    phoneOpened = 2;
    return false;
  }
  if (!visible(d, '.c-question button')) return false;
  $('.ph-screen').style.background = getComputedStyle(d.body).backgroundColor;
  $('#phSbar').style.background = 'transparent';
  return true;
}

window.stage = { frame, appTime, syncAnimations, isReady, bridgeLog, lang: LANG, duration: DURATION, fps: 30 };
