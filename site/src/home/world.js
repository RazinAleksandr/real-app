// The first screen. One live Real (live/stage.html) in one iframe over the four windows of the page, cut out
// along them, and the thread: an agent's dot that leaves the headline, makes its chat work on the Map, sticks a note
// on the board, writes one in AJournal and goes on as the scroll agent. The places are measured from the live app, so
// the thread follows a chat or a note when the visitor moves it. Without the live app the windows are pictures.
(() => {
  'use strict';
  const d = document;
  const h = d.documentElement;
  const $ = (s, el = d) => el.querySelector(s);
  const $$ = (s, el = d) => [...el.querySelectorAll(s)];
  const world = $('#world');
  if (!world || new URLSearchParams(location.search).has('poster')) return;
  const L = (en, ru) => (h.lang === 'ru' ? ru : en);
  const ROOT = new URL('..', d.currentScript.src).href;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const LIVE = h.classList.contains('live-here');
  const isWin = h.classList.contains('os-win');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const AGENT = 'fix-login-bug';
  const TASK = 'Put what you found on the board and in the journal';
  const STICKY = 'It ends after 30 minutes. I can make it 30 days';
  const NOTE = ['How long a login lasts', '30 minutes was only the default. With 30 days, people stay signed in on their phones.'];
  const panes = Object.fromEntries($$('.pane', world).map((el) => [el.dataset.piece, el]));
  const slots = Object.fromEntries(Object.entries(panes).map(([k, el]) => [k, $('.slot', el)]));
  let f = null; // the iframe
  let S = null; // its realStage
  let k = 1; // its scale
  let menus = [];
  let whole = null;

  // ---------------------------------------------------------------- the iframe over the windows
  const pageBox = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
  };
  let origin = { x: 0, y: 0 };
  const toPage = (r) => r && { x: origin.x + r.x * k, y: origin.y + r.y * k, w: r.w * k, h: r.h * k };
  const round = (r, [a, b, c, e]) =>
    `M${r.x + a} ${r.y}H${r.x + r.w - b}${b ? `a${b} ${b} 0 0 1 ${b} ${b}` : ''}V${r.y + r.h - c}${c ? `a${c} ${c} 0 0 1 ${-c} ${c}` : ''}H${r.x + e}${e ? `a${e} ${e} 0 0 1 ${-e} ${-e}` : ''}V${r.y + a}${a ? `a${a} ${a} 0 0 1 ${a} ${-a}` : ''}Z`;
  function layout() {
    if (!f || whole || !LIVE) return;
    const w = pageBox(world);
    k = Math.max(1, Math.min(1.3, w.w / 1312));
    origin = { x: w.x, y: w.y };
    Object.assign(f.style, { left: `${w.x}px`, top: `${w.y}px`, width: `${w.w / k}px`, height: `${(w.h + 120) / k}px`, transform: k === 1 ? 'none' : `scale(${k})`, right: '', bottom: '' });
    const at = {};
    for (const [name, el] of Object.entries(slots)) {
      const r = pageBox(el);
      at[name] = { x: (r.x - w.x) / k, y: (r.y - w.y) / k, w: r.w / k, h: r.h / k };
    }
    // the card lies over the board's lower left corner: what is on the board keeps clear of it
    const low = at.proactive.y - at.board.y > at.board.h * 0.7;
    const over = low ? 0 : Math.max(0, at.proactive.x + at.proactive.w - at.board.x);
    at.board.pad = { l: over ? over + 18 : 30, r: over ? 18 : 30, t: 72, end: low, b: low ? at.board.y + at.board.h - at.proactive.y + 24 : 26 };
    cut(at);
    if (S) S.place(at);
  }
  let cutAt = null;
  function cut(at = cutAt) {
    cutAt = at;
    if (!f || !at || whole) return;
    const r = (b, c) => round(b, c);
    f.style.clipPath = `path('${[r(at.map, [0, 0, 12, 12]), r(at.board, [0, 0, 12, 12]), r(at.journal, [0, 0, 12, 12]), r(at.proactive, [10, 10, 10, 10]), ...menus.map((m) => r({ x: m.x - 24, y: m.y - 8, w: m.w + 48, h: m.h + 40 }, [0, 0, 0, 0]))].join('')}')`;
  }

  async function start() {
    f = d.createElement('iframe');
    f.className = 'real-app';
    f.title = L('Real with sample data: the Map, a board, AJournal and Proactive', 'Real на вымышленных данных: Map, доска, AJournal и Proactive');
    f.setAttribute('allow', "microphone 'none'; camera 'none'");
    f.setAttribute('allowtransparency', 'true');
    f.src = `${ROOT}live/stage.html?fixtures=1&demo=simple&theme=dark&features=proactive,journalActions,sessionSearch&spaces=acme,side${isWin ? '&host=windows' : '&os=mac'}`;
    d.body.append(f);
    layout();
    for (let i = 0; i < 300 && !(f.contentWindow && f.contentWindow.realStage && f.contentWindow.realStage.ready); i++) await sleep(50);
    S = f.contentWindow && f.contentWindow.realStage;
    if (!S || !S.ready) return f.remove(), (f = S = null), false;
    S.on((type, data) => {
      if (type === 'over') for (const [n, el] of Object.entries(panes)) el.classList.toggle('over', n === data);
      if (type === 'height' && data.h > 80) {
        world.style.setProperty('--ph', `${Math.round(data.h * k)}px`);
        layout();
      }
      if (type === 'menus') {
        menus = data;
        cut();
      }
      if (type === 'down') {
        S.quiet(false);
        f.contentWindow.__liveQuiet = false;
      }
      if (type === 'leave') open(null);
    });
    // a window is the visitor's while the mouse is over it after a click; outside, the wheel is the page's again
    f.addEventListener('mouseleave', () => S.quiet(true));
    d.addEventListener('pointerdown', () => (f.contentWindow.__liveQuiet = true));
    layout();
    if (!LIVE) return true;
    S.task(AGENT, TASK); // its agent is at work before the thread gets there
    for (let i = 0; i < 100 && !(S.settled() && S.sticky() && S.note()); i++) await sleep(50);
    await sleep(250);
    h.classList.add('real-on');
    return true;
  }

  // ---------------------------------------------------------------- the whole app
  function open(piece) {
    if (whole) return;
    if (!LIVE) return solo(piece);
    if (!S) return;
    const m = innerWidth < 900 ? 12 : Math.max(24, Math.min(innerWidth * 0.04, 72));
    const top = Math.max(16, innerHeight * 0.035);
    const bg = d.createElement('div');
    bg.className = 'whole-bg';
    const bar = d.createElement('div');
    bar.className = 'whole-bar';
    bar.innerHTML = `<b>Real</b><span>${L('the same four windows, put together. Sample data.', 'те же четыре окна, собранные вместе. Данные вымышленные.')}</span><button class="btn btn-sm" type="button">${L('Close', 'Закрыть')}</button>`;
    Object.assign(bar.style, { left: `${m}px`, right: `${m}px`, top: `${top}px` });
    d.body.append(bg, bar);
    const back = piece ? $('.open-p', panes[piece]) || d.activeElement : d.activeElement; // Safari does not focus a clicked button
    const rest = [...d.body.children].filter((el) => ![f, bg, bar].includes(el) && el.tagName !== 'SCRIPT');
    rest.forEach((el) => (el.inert = true));
    h.classList.add('is-whole');
    h.style.overflow = 'hidden';
    Object.assign(f.style, { left: `${m}px`, top: `${top + 40}px`, width: `${innerWidth - 2 * m}px`, height: `${innerHeight - 2 * top - 40}px`, transform: 'none', clipPath: 'none' });
    if (piece) S.whole(piece);
    else S.assemble();
    S.quiet(false);
    f.contentWindow.__liveQuiet = false;
    requestAnimationFrame(() => bg.classList.add('on'));
    const close = () => {
      whole = null;
      removeEventListener('keydown', esc);
      f.contentWindow.removeEventListener('keydown', idleBoard, true);
      f.contentWindow.removeEventListener('keydown', escIn);
      bg.remove();
      bar.remove();
      rest.forEach((el) => (el.inert = false));
      h.classList.remove('is-whole');
      h.style.overflow = '';
      S.whole(null);
      S.quiet(true);
      f.contentWindow.__liveQuiet = true;
      layout();
      f.blur();
      window.focus();
      if (back && back.focus) back.focus({ preventScroll: true });
    };
    const esc = (e) => e.key === 'Escape' && close();
    // Esc belongs to what is open in the app first
    const escIn = (e) => e.key === 'Escape' && (!e.defaultPrevented || idle) && !S.busy() && close();
    // a board has the keyboard while it is open and takes every Esc: one it has no use for closes too
    let idle = false;
    const idleBoard = (e) => {
      const app = e.target.closest?.('.board-keys') && f.contentDocument.querySelector('.whole-app');
      idle = !!app && !app.querySelector('.board-sel, .board-sel-each') && !!app.querySelector('.board-tool.on[aria-label="Select"]');
    };
    addEventListener('keydown', esc);
    f.contentWindow.addEventListener('keydown', idleBoard, true);
    f.contentWindow.addEventListener('keydown', escIn);
    bg.addEventListener('click', close);
    $('.btn', bar).addEventListener('click', close);
    $('.btn', bar).focus({ preventScroll: true });
    whole = { close };
  }
  for (const [name, el] of Object.entries(panes)) {
    for (const b of $$('.open-p', el)) b.addEventListener('click', () => open(name));
    slots[name].addEventListener('click', () => open(name)); // a picture, before the live app is there
  }

  // ---------------------------------------------------------------- the thread
  const NS = 'http://www.w3.org/2000/svg';
  const svg = d.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'thread');
  svg.setAttribute('aria-hidden', 'true');
  const legs = [0, 1, 2, 3].map(() => {
    const g = [d.createElementNS(NS, 'path'), d.createElementNS(NS, 'path')];
    g[0].setAttribute('class', 'halo');
    svg.append(...g);
    return { p: g, d: '', len: 0, shown: 0 };
  });
  const runner = d.createElement('div');
  runner.className = 'runner';
  runner.innerHTML = '<i></i>';
  const tag = d.createElement('div');
  tag.className = 'tagline';
  tag.innerHTML = '<i class="turn"></i><span></span>';
  d.body.append(svg, tag, runner);

  // A line through points with round corners.
  function line(pts, R = 18) {
    let s = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x, y] = pts[i];
      const n = pts[i + 1];
      if (!n) {
        s += `L${x} ${y}`;
        break;
      }
      const [px, py] = pts[i - 1];
      const a = Math.hypot(x - px, y - py);
      const b = Math.hypot(n[0] - x, n[1] - y);
      const r = Math.min(R, a / 2, b / 2);
      if (r < 0.5) {
        s += `L${x} ${y}`;
        continue;
      }
      s += `L${x - ((x - px) / a) * r} ${y - ((y - py) / a) * r}Q${x} ${y} ${x + ((n[0] - x) / b) * r} ${y + ((n[1] - y) / b) * r}`;
    }
    return s;
  }
  // Inside its window: a chat that was moved out of sight leaves the thread at the window's edge.
  const inside = (r, b) => {
    if (!r) return null;
    const x = Math.max(b.x + 4, Math.min(r.x, b.x + b.w - 12));
    const y = Math.max(b.y + 4, Math.min(r.y, b.y + b.h - 12));
    return { x, y, w: Math.max(4, Math.min(r.x + r.w, b.x + b.w - 4) - x), h: Math.max(4, Math.min(r.y + r.h, b.y + b.h - 4) - y) };
  };
  let spots = null;
  let tail = null; // the thread's last run, down the page's edge: the scroll agent takes it from there (day.js)
  let bend = { a: 0, b: 0, x: 0 }; // the thread's run between the two rows
  function measure() {
    if (!S || whole) return spots;
    const map = pageBox(panes.map), board = pageBox(panes.board), journal = pageBox(panes.journal);
    const chat = inside(toPage(S.chat(AGENT)), pageBox(slots.map));
    const sticky = inside(toPage(S.sticky()), pageBox(slots.board));
    // a note that is open fills the window: the thread goes around it
    const note = S.note() ? inside(toPage(S.note()), pageBox(slots.journal)) : pageBox(slots.journal);
    if (!chat || !sticky || !note) return spots;
    const dot = pageBox($('.dot0', world));
    const tools = toPage(S.el('.board-tools'));
    return (spots = { map, board, journal, chat, sticky, note, tools, from: { x: dot.x + dot.w / 2, y: dot.y + dot.h / 2 }, world: pageBox(world) });
  }
  const railX = () => h.clientWidth - (innerWidth < 1240 ? 21 : 33); // .rail in day.css
  function route(s) {
    const { map, board, journal, chat, sticky, note, from } = s;
    const pad = 2;
    const c = { l: chat.x - pad, r: chat.x + chat.w + 5, t: chat.y - pad, b: chat.y + chat.h + pad };
    const st = { l: sticky.x - pad, r: sticky.x + sticky.w + pad, t: sticky.y - pad, b: sticky.y + sticky.h + pad };
    const n = { l: note.x - 2, r: note.x + note.w + 2, t: note.y - 2, b: note.y + note.h + 2 };
    const g1 = map.x - 22; // the gutter between the words and the Map
    const g2 = map.y + map.h + (board.y - map.y - map.h) / 2; // between the rows
    const cy = (c.t + c.b) / 2;
    const tools = s.tools ? s.tools.x + s.tools.w + 16 : 0; // clear of the board's tools
    // straight down from the chat where that is over the sticky, else over to it between the rows
    const sx = c.r > Math.max(st.l + 16, tools) && c.r < st.r - 16 ? c.r : Math.min(st.r - 16, Math.max((st.l + st.r) / 2, tools));
    // one level line from the sticky to the note, where both have one
    const top = Math.max(st.t + 12, n.t + 12);
    const low = Math.min(st.b - 12, n.b - 12);
    const level = top <= low ? Math.min(low, Math.max(top, (st.t + st.b) / 2)) : null;
    const sy = level ?? (st.t + st.b) / 2;
    const ny = level ?? n.t + Math.min(22, (n.b - n.t) / 2);
    const g3 = (board.x + board.w + journal.x) / 2; // between the board and AJournal
    const end = Math.max(n.b + 60, Math.min(s.world.y + s.world.h, innerHeight - 64)); // the agent rests on the first screen
    tail = { top: n.b + 10, y: end };
    bend = { a: Math.min(c.r, sx), b: Math.max(c.r, sx), x: sx };
    return [
      line([[from.x, from.y], [g1, from.y], [g1, cy], [c.l, cy]]),
      // over the chat and down past the others, to the row below and the note's place on the board
      `${line([[c.l, cy], [c.l, c.t], [c.r, c.t], ...(sx === c.r ? [] : [[c.r, g2], [sx, g2]]), [sx, st.t]], 7)}`,
      // around the sticky and over to AJournal
      `${line([[sx, st.t], [st.r, st.t], [st.r, sy], ...(level === null ? [[g3, sy], [g3, ny]] : []), [n.l, ny]], 8)}`,
      // under the note and out to the page's edge, where the scroll agent takes over
      `${line([[n.l, ny], [n.l, n.b], [n.r, n.b], [railX(), n.b], [railX(), end]], 10)}`,
    ];
  }
  function draw() {
    const s = measure();
    if (!s) return;
    route(s).forEach((p, i) => {
      const leg = legs[i];
      if (leg.d !== p) {
        leg.d = p;
        for (const el of leg.p) el.setAttribute('d', p);
        leg.len = leg.p[1].getTotalLength();
      }
      for (const el of leg.p) {
        el.style.visibility = leg.shown > 0 ? '' : 'hidden';
        el.style.strokeDasharray = leg.shown >= 1 ? 'none' : `${leg.len * leg.shown} ${leg.len + 10}`;
      }
    });
    if (spotAt) placeAt(spotAt.leg, spotAt.t);
    if (tagAt) placeTag(tagAt);
  }
  let spotAt = null;
  function placeAt(i, t) {
    spotAt = { leg: i, t };
    const pt = legs[i].p[1].getPointAtLength(legs[i].len * t);
    runner.style.transform = `translate(${pt.x}px, ${pt.y}px)`;
  }
  // The words of the agent sit on the thread, in the gap between the rows: never over a window.
  let tagAt = null;
  function placeTag() {
    const s = spots;
    if (!s) return;
    const y = s.map.y + s.map.h + (s.board.y - s.map.y - s.map.h) / 2 - 13;
    // on the thread between the chat and the note, else beside where it goes down
    const w = tag.offsetWidth;
    const x = bend.b - bend.a > w + 48 ? (bend.a + bend.b - w) / 2 : bend.b + 14;
    tag.style.transform = `translate(${x}px, ${y}px)`;
  }
  const sayTag = (text, done) => {
    tagAt = true;
    $('span', tag).textContent = text;
    $('i', tag).textContent = done ? '✓' : '';
    tag.classList.toggle('done', !!done);
    tag.classList.add('on');
    placeTag();
  };
  let running = false;
  async function leg(i, ms) {
    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
    const t0 = performance.now();
    for (;;) {
      const now = await frame();
      const t = Math.min(1, Math.max(0, (now - t0) / ms));
      legs[i].shown = Math.max(0.0001, ease(t));
      draw();
      placeAt(i, ease(t));
      if (t >= 1) return;
    }
  }
  async function write() {
    await S.write(NOTE[0], NOTE[1], AGENT);
    for (let i = 0; i < 40 && !S.note(NOTE[0]); i++) await sleep(25);
  }
  async function run() {
    if (running) return;
    running = true;
    runner.classList.add('on');
    await leg(0, 900);
    sayTag(`${AGENT} · ${L('working', 'работает')}`);
    await sleep(500);
    await leg(1, 1300);
    S.stick(STICKY, 'Session cookie');
    sayTag(`${AGENT} · ${L('on your board', 'на вашей доске')}`);
    await sleep(900);
    await leg(2, 900);
    await write();
    sayTag(`${AGENT} · ${L('in your journal', 'в вашем журнале')}`);
    await sleep(900);
    await leg(3, 900);
    S.finish(AGENT);
    sayTag(`${AGENT} · ${L('done', 'готово')}`, true);
    h.classList.add('thread-done');
    dispatchEvent(new CustomEvent('real-thread-done'));
  }
  // Everything at once, for those who asked for less motion: the thread and what the agent left are simply there.
  async function still() {
    S.stick(STICKY, 'Session cookie');
    await write();
    S.finish(AGENT);
    await frame();
    for (const l of legs) l.shown = 1;
    draw();
    sayTag(`${AGENT} · ${L('done', 'готово')}`, true);
    placeAt(3, 1);
    h.classList.add('thread-done');
  }

  // ---------------------------------------------------------------- a tablet: pictures, and the thread between them
  // The thread leaves the dot, winds between the windows along the page's margins and is drawn as far as the visitor
  // has scrolled. A tap on a window opens it live, on the whole screen.
  const STACK = matchMedia('(min-width: 768px) and (max-width: 899px) and (min-height: 501px)'); // a phone: phone.js
  function stackRoute() {
    const w = pageBox(world);
    const dot = pageBox($('.dot0', world));
    const L = w.x - 11;
    const R = w.x + w.w + 11;
    const pts = [[dot.x + dot.w / 2, dot.y + dot.h / 2], [R, dot.y + dot.h / 2]];
    let x = R;
    const list = ['map', 'board', 'journal', 'proactive'].map((n) => pageBox(panes[n]));
    list.forEach((r, i) => {
      const y = r.y - 28;
      if (i) {
        pts.push([x, y]);
        x = x === R ? L : R;
        pts.push([x, y]);
      }
    });
    pts.push([x, w.y + w.h - 40], [R, w.y + w.h - 40], [R, w.y + w.h]);
    tail = { top: w.y + w.h - 30, y: w.y + w.h };
    return line(pts, 12);
  }
  function stackDraw() {
    if (!STACK.matches) return;
    const l = legs[0];
    const p = stackRoute();
    if (l.d !== p) {
      l.d = p;
      for (const el of l.p) el.setAttribute('d', p);
      l.len = l.p[1].getTotalLength();
    }
    // y never goes back along the path: find how far it is at the line the visitor reads
    const y = scrollY + innerHeight * 0.66;
    let a = 0;
    let b = l.len;
    if (reduce.matches) a = l.len;
    else for (let i = 0; i < 14; i++) {
      const m = (a + b) / 2;
      if (l.p[1].getPointAtLength(m).y <= y) a = m;
      else b = m;
    }
    for (const el of l.p) el.style.strokeDasharray = `${a} ${l.len + 10}`;
    for (const o of legs.slice(1)) for (const el of o.p) el.style.visibility = 'hidden';
    const pt = l.p[1].getPointAtLength(a);
    runner.style.transform = `translate(${pt.x}px, ${pt.y}px)`;
    runner.classList.add('on');
  }
  let soloP = null;
  async function solo(piece) {
    const bar = d.createElement('div');
    bar.className = 'whole-bar';
    bar.innerHTML = `<b>${$('figcaption b', panes[piece]).textContent}</b><span>${L('live, sample data', 'вживую, данные вымышленные')}</span><button class="btn btn-sm" type="button">${L('Close', 'Закрыть')}</button>`;
    Object.assign(bar.style, { left: 0, right: 0, top: 0 });
    d.body.append(bar);
    const back = d.activeElement;
    h.classList.add('is-solo');
    h.style.overflow = 'hidden';
    if (!f) soloP = start();
    const rest = [...d.body.children].filter((el) => ![f, bar].includes(el) && el.tagName !== 'SCRIPT');
    rest.forEach((el) => (el.inert = true));
    const size = () => {
      const w = innerWidth;
      const t = innerHeight - 52;
      Object.assign(f.style, { left: 0, top: '52px', width: `${w}px`, height: `${t}px`, transform: 'none', clipPath: 'none' });
      if (S) S.place({ [piece]: { x: 0, y: 0, w, h: t, chat: true, pad: { l: 20, r: 20, t: 70, b: t * 0.35 } } });
    };
    size();
    whole = { close };
    addEventListener('resize', size);
    $('.btn', bar).addEventListener('click', close);
    $('.btn', bar).focus({ preventScroll: true });
    function close() {
      whole = null;
      removeEventListener('resize', size);
      bar.remove();
      rest.forEach((el) => (el.inert = false));
      h.classList.remove('is-solo');
      h.style.overflow = '';
      f.style.width = f.style.height = 0;
      if (back && back.focus) back.focus({ preventScroll: true });
    }
    await soloP;
    if (!S || !whole) return;
    S.quiet(false);
    f.contentWindow.__liveQuiet = false;
    S.stick(STICKY, 'Session cookie');
    if (!S.wrote) S.wrote = S.write(NOTE[0], NOTE[1], AGENT);
    size();
  }

  addEventListener('resize', () => (layout(), draw()));
  new ResizeObserver(() => (layout(), draw())).observe(world);
  if (STACK.matches || !LIVE) {
    const on = () => STACK.matches && stackDraw();
    addEventListener('scroll', on, { passive: true });
    addEventListener('resize', on);
    addEventListener('load', on);
    on();
  }
  if (LIVE) {
    const go = async () => {
      while (h.classList.contains('text-only')) await sleep(400);
      if (!(await start())) return;
      draw();
      if (reduce.matches) await still();
      else {
        await sleep(700);
        while (d.hidden || scrollY > innerHeight * 0.5) await sleep(300);
        await run();
      }
      setInterval(() => !whole && scrollY < innerHeight * 1.5 && draw(), 150);
    };
    if (d.readyState === 'complete') setTimeout(go, 60);
    else addEventListener('load', () => setTimeout(go, 60), { once: true });
  }
  // Where the thread ends, once it is drawn to its end.
  const end = () => (tail && (STACK.matches || legs[3].shown >= 1) ? tail : null);
  window.__world = { open, draw, end, get S() { return S; } };
})();
