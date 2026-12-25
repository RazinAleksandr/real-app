// A little New Year: light snow behind the first screen, small warm lights on the agent's thread as it is drawn, and a
// line at the foot. It shows from 20 December 2026 through 7 January 2027 by the visitor's own date and takes itself
// away after that. The link pictures (tools/home-media.mjs) are taken with the clock at 5 December, so they never have it.
// It only reads the page: the thread's paths come from world.js and phone.js, which know nothing about it.
// To take it away: "newYear": false in site.config.json, or delete newyear.* and their line in build.mjs.
(() => {
  'use strict';
  const FROM = new Date(2026, 11, 20);
  const TO = new Date(2027, 0, 8);
  const over = () => Date.now() < +FROM || Date.now() >= +TO;
  const d = document;
  const h = d.documentElement;
  const world = d.querySelector('#world');
  if (!world || over() || new URLSearchParams(location.search).has('poster')) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const make = (tag, cls) => {
    const el = d.createElement(tag);
    el.className = cls;
    if (tag !== 'p') el.setAttribute('aria-hidden', 'true');
    return el;
  };

  // ---------------------------------------------------------------- the line at the foot
  const wish = make('p', 'ny-wish');
  wish.append(make('i', ''), h.lang === 'ru' ? 'С Новым годом!' : 'Happy New Year!');
  d.querySelector('.foot-in').append(wish);

  // ---------------------------------------------------------------- the snow
  // Behind the words and the windows: the first child of .world. A flake goes out before it reaches small text or a
  // button, and is only a hint behind the headline: a bright one between two words would read as a full stop.
  const snow = make('canvas', 'ny-snow');
  const g = snow.getContext('2d');
  world.prepend(snow);
  let W = 0;
  let H = 0;
  let k = 1;
  let clear = []; // [left, top, right, bottom, how much of a flake stays there]
  let room = 22; // px over which a flake goes out before what must stay clear
  let flakes = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  function place() {
    const w = world.getBoundingClientRect();
    const top = w.top + scrollY;
    const width = h.clientWidth;
    const phone = world.querySelector('#pw').getBoundingClientRect(); // a phone's window fills the rest of its screen
    const height = Math.round(phone.width && phone.left < 1 ? phone.top + scrollY : Math.min(top + w.height, Math.max(innerHeight, 480)));
    room = width < 900 ? 10 : 22;
    clear = [...world.querySelectorAll('h1 > span, .say > :not(h1), .p-pro figcaption')].map((el) => [el.getBoundingClientRect(), el.parentNode.id === 'h1' ? 0.25 : 0]).filter(([r]) => r.width)
      .map(([r, keep]) => [r.left, r.top + scrollY, r.right, r.bottom + scrollY, keep]);
    if (width === W && Math.abs(height - H) < 60) return; // a phone's address bar comes and goes
    W = width;
    H = height;
    k = Math.min(devicePixelRatio || 1, W < 900 ? 1.5 : 1); // soft dots need no more
    snow.width = W * k;
    snow.height = H * k;
    Object.assign(snow.style, { left: `${-w.left}px`, top: `${-top}px`, width: `${W}px`, height: `${H}px` });
    const n = Math.round(Math.min(80, Math.max(28, (W * H) / 16000)));
    flakes = Array.from({ length: n }, () => {
      const near = Math.random() ** 2; // most are far: small, slow and dim
      return { x: rnd(0, W), y: rnd(50, H), r: 1 + near * 1.5, v: 11 + near * 17, a: 0.4 + near * 0.45, s: rnd(5, 14), p: rnd(0, 7), w: rnd(0.25, 0.6) };
    });
  }
  function paint(dt, t) {
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#e4ecf7';
    for (const f of flakes) {
      f.y += f.v * dt;
      if (f.y > H + 4) {
        f.y = 50;
        f.x = rnd(0, W);
      }
      const x = f.x + Math.sin(t * f.w + f.p) * f.s;
      let a = Math.min(1, (H - f.y) / 90, (f.y - 52) / 30); // out at the lower edge, in from under the bar
      for (const [l, u, r, b, keep] of clear) a = Math.min(a, keep + Math.max(0, Math.hypot(Math.max(l - x, 0, x - r), Math.max(u - f.y, 0, f.y - b)) - 4) / room);
      if (a <= 0) continue;
      g.globalAlpha = f.a * a;
      g.beginPath();
      g.arc(x, f.y, f.r, 0, 7);
      g.fill();
    }
  }
  // One clock for all that moves, about 20 pictures a second: enough for something this slow, and between them the page
  // and its processor rest. (A CSS animation of the lights would ask for a picture at every refresh of the screen.)
  let timer = 0;
  let raf = 0;
  let last = 0;
  let beat = 0;
  function tick(now) {
    timer = setTimeout(() => (raf = requestAnimationFrame(tick)), 40);
    if (h.matches('.is-whole, .text-only')) return;
    paint(Math.min(0.1, (now - last) / 1000), now / 1000);
    last = now;
    if (beat++ % 3 === 0) for (const { el, i } of lights) if (i % 3 === 1) el.style.setProperty('--glow', (0.5 + 0.5 * Math.cos(now / 800 + i * 1.7)).toFixed(2));
  }
  const rest = () => (clearTimeout(timer), cancelAnimationFrame(raf));

  // ---------------------------------------------------------------- the lights
  // One every STEP px of the thread, on from the moment the agent has drawn it that far.
  const STEP = 58;
  const box = make('div', 'ny-lights');
  let drawn = '';
  let lights = [];
  function hang() {
    const svg = [...d.querySelectorAll('svg.thread')].find((s) => s.getClientRects().length);
    if (!svg) return;
    if (svg.nextSibling !== box) svg.after(box);
    const paths = [...svg.querySelectorAll('path:not([class])')];
    const key = paths.map((p) => p.getAttribute('d')).join();
    if (key !== drawn) {
      drawn = key;
      let from = STEP; // to the next light, across the joints of the thread's parts
      let n = 0;
      const was = lights;
      lights = [];
      // not on the marks the phone's thread has already
      const o = svg.getBoundingClientRect();
      const marks = [...d.querySelectorAll('.pw-rail i')].map((m) => m.getBoundingClientRect()).filter((m) => m.width).map((m) => [m.left + m.width / 2 - o.left, m.top + m.height / 2 - o.top]);
      const end = paths.at(-1);
      for (const p of paths) {
        const len = p.getAttribute('d') ? p.getTotalLength() : 0;
        for (; from < len; from += STEP) {
          const at = p.getPointAtLength(from);
          if ((p === end && len - from < 20) || marks.some(([x, y]) => Math.hypot(x - at.x, y - at.y) < 16)) continue;
          const el = (was[n] || {}).el || make('i', '');
          el.style.left = `${at.x}px`;
          el.style.top = `${at.y}px`;
          el.classList.toggle('tw', n % 3 === 1);
          if (!el.parentNode) box.append(el);
          lights.push({ el, p, at: from, i: n });
          n++;
        }
        from -= len;
      }
      for (const l of was.slice(n)) l.el.remove();
    }
    // how much of a path is drawn is its dash: "<px> <gap>", or none for all of it
    const len = new Map(paths.map((p) => [p, p.style.visibility === 'hidden' ? 0 : p.style.strokeDasharray === 'none' ? Infinity : parseFloat(p.style.strokeDasharray) || 0]));
    for (const l of lights) l.el.classList.toggle('on', l.at <= len.get(l.p));
  }
  const threads = new MutationObserver(hang);
  const watch = () => {
    for (const s of d.querySelectorAll('svg.thread')) threads.observe(s, { subtree: true, attributes: true, attributeFilter: ['d', 'style'] });
    hang();
  };

  // ---------------------------------------------------------------- when it runs
  let seen = false;
  function sync() {
    if (over()) return remove();
    snow.classList.toggle('on', !reduce.matches);
    rest();
    if (seen && !d.hidden && !reduce.matches) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  const eyes = new IntersectionObserver((e) => {
    seen = e[e.length - 1].isIntersecting;
    sync();
  });
  const size = new ResizeObserver(() => {
    place();
    watch(); // the phone's thread is made late, and a turned phone changes one for the other
  });
  function remove() {
    rest();
    for (const o of [eyes, size, threads]) o.disconnect();
    d.removeEventListener('visibilitychange', sync);
    reduce.removeEventListener('change', sync);
    for (const el of [snow, box, wish]) el.remove();
  }
  const start = () => {
    place();
    watch();
    size.observe(world);
    eyes.observe(snow);
    d.addEventListener('visibilitychange', sync);
    reduce.addEventListener('change', sync);
    setTimeout(sync, TO - Date.now() + 1000); // a page left open over the last midnight
  };
  if (d.readyState === 'complete') start();
  else addEventListener('load', start, { once: true });
})();
