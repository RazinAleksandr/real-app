// A little New Year: light snow behind the first screen of a wide page, small warm lights on the agent's thread as it is drawn, and a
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
  // Behind the words and the windows: the first child of .world. Soft round flakes of three sizes, the large ones blurred
  // and slow. A flake goes out before it reaches small text or a button, and is only a hint behind the headline: a bright
  // one between two words would read as a full stop. A narrow page is all words and one window, so it has no snow.
  const WIDE = matchMedia('(min-width: 900px) and (min-height: 500.02px), (min-width: 900px) and (pointer: fine)');
  const KINDS = [ // of 20: how many, radius, how much of it is solid, brightness, px a second, sway in px
    { n: 11, r: 3, solid: 0.5, a: 0.85, v: 26, s: 10 },
    { n: 7, r: 5.2, solid: 0.4, a: 0.7, v: 19, s: 15 },
    { n: 2, r: 11, solid: 0.2, a: 0.42, v: 12, s: 22 },
  ];
  const snow = make('canvas', 'ny-snow');
  const g = snow.getContext('2d');
  world.prepend(snow);
  let W = 0;
  let H = 0;
  let clear = []; // [left, top, right, bottom, how much of a flake stays there]
  let hides = []; // the windows: a flake behind one is not drawn
  let flakes = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (const kind of KINDS) { // each is drawn once, then stamped
    const c = (kind.img = d.createElement('canvas'));
    c.width = c.height = 48;
    const x = c.getContext('2d');
    const soft = x.createRadialGradient(24, 24, 24 * kind.solid, 24, 24, 24);
    soft.addColorStop(0, '#e8eff9');
    soft.addColorStop(0.5, 'rgba(232, 239, 249, 0.5)');
    soft.addColorStop(1, 'rgba(232, 239, 249, 0)');
    x.fillStyle = soft;
    x.fillRect(0, 0, 48, 48);
  }
  function place() {
    if (!WIDE.matches) return;
    const w = world.getBoundingClientRect();
    const top = w.top + scrollY;
    const width = h.clientWidth;
    const height = Math.round(Math.min(top + w.height, innerHeight));
    const box = (el, words) => {
      const line = d.createRange();
      line.selectNodeContents(el);
      const q = (words ? line : el).getBoundingClientRect();
      return [q.left, q.top + scrollY, q.right, q.bottom + scrollY];
    };
    clear = [...world.querySelectorAll('h1 > span, .say > p, .say button, .say .btn, .p-pro figcaption')].filter((el) => el.getClientRects().length).map((el) => [...box(el, !el.matches('button, .btn')), el.parentNode.id === 'h1' ? 0.15 : 0]);
    hides = [...world.querySelectorAll('.pane')].map((el) => box(el));
    if (width === W && height === H) return;
    W = snow.width = width; // one dot a pixel: soft flakes need no more
    H = snow.height = height;
    Object.assign(snow.style, { left: `${-w.left}px`, top: `${-top}px`, width: `${W}px`, height: `${H}px` });
    flakes = Array.from({ length: Math.round(Math.min(420, (W * H) / 4300)) }, (_, i) => {
      const kind = KINDS[i % 20 < 11 ? 0 : i % 20 < 18 ? 1 : 2];
      const f = rnd(0.8, 1.2);
      return { kind, x: rnd(0, W), y: rnd(50, H), r: kind.r * f, v: kind.v * f, a: kind.a * rnd(0.75, 1.1), p: rnd(0, 7), w: rnd(0.3, 0.7) };
    });
  }
  function paint(dt, t) {
    g.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.v * dt;
      if (f.y > H + 10) {
        f.y = 46;
        f.x = rnd(0, W);
      }
      const { r } = f;
      const x = f.x + Math.sin(t * f.w + f.p) * f.kind.s;
      if (hides.some(([l, u, e, b]) => x > l + r && x < e - r && f.y > u + r && f.y < b - r)) continue;
      let a = Math.min(1, (H - f.y) / 70, (f.y - 52) / 30); // out at the lower edge, in from under the bar
      for (const [l, u, e, b, keep] of clear) a = Math.min(a, keep + Math.max(0, Math.hypot(Math.max(l - x, 0, x - e), Math.max(u - f.y, 0, f.y - b)) - r - 2) / 14);
      if (a <= 0.02) continue;
      g.globalAlpha = Math.min(1, f.a * a);
      g.drawImage(f.kind.img, x - r, f.y - r, 2 * r, 2 * r);
    }
  }
  // One clock for all that moves: about 17 pictures a second with the snow, 3 with the lights alone. Between them the page
  // and its processor rest. (A CSS animation would ask for a picture at every refresh of the screen.)
  let timer = 0;
  let raf = 0;
  let last = 0;
  let beat = 0;
  function tick(now) {
    const snows = WIDE.matches && scrollY < H;
    timer = setTimeout(() => (raf = requestAnimationFrame(tick)), snows ? 50 : 300);
    if (h.matches('.is-whole, .text-only')) return;
    if (snows) paint(Math.min(0.1, (now - last) / 1000), now / 1000);
    last = now;
    if (!snows || beat++ % 3 === 0) for (const { el, i } of lights) if (i % 3 === 1) el.style.setProperty('--glow', (0.5 + 0.5 * Math.cos(now / 800 + i * 1.7)).toFixed(2));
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
    for (const el of world.querySelectorAll('.pane')) size.observe(el); // Proactive's card grows with its words
    eyes.observe(world);
    d.addEventListener('visibilitychange', sync);
    reduce.addEventListener('change', sync);
    setTimeout(sync, TO - Date.now() + 1000); // a page left open over the last midnight
  };
  if (d.readyState === 'complete') start();
  else addEventListener('load', start, { once: true });
})();
