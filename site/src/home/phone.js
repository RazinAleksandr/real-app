// What only a phone has (phone.css). The first window: four views a finger swipes, and once, as the page opens, the
// agent's thread walks through them: from the headline's dot into the page's margin, down along the window, a stop for
// each view. A touch on the window ends the walk; the thread is then whole and goes on as the scroll agent (day.js).
// Also: "Send to your computer", the route's and Proactive's pictures, the folded facts, and the menu's links, whose
// sections have other places here.
(() => {
  const d = document;
  const h = d.documentElement;
  const $ = (s, el = d) => el.querySelector(s);
  const $$ = (s, el = d) => [...el.querySelectorAll(s)];
  const L = (en, ru) => (h.lang === 'ru' ? ru : en);
  const PHONE = matchMedia('(max-width: 767.98px), (max-height: 500px) and (pointer: coarse)');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const MEDIA = `${new URL('..', d.currentScript.src).href}media/home/`;
  if (new URLSearchParams(location.search).has('poster')) return;

  // ---------------------------------------------------------------- send this page to the computer that runs Real
  const link = ($('link[rel="canonical"]') || location).href + (window.realFrom ? `?from=${window.realFrom}` : '');
  for (const b of $$('[data-share]')) {
    const was = b.textContent;
    let t = 0;
    b.addEventListener('click', async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Real', url: link });
          return;
        } catch (e) {
          if (e.name === 'AbortError') return; // closed by the visitor
        }
      }
      let ok = true;
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        ok = false;
      }
      b.textContent = ok ? L('Link copied', 'Ссылка скопирована') : link.replace(/^https?:\/\/|\/$/g, '');
      clearTimeout(t);
      t = setTimeout(() => (b.textContent = was), ok ? 2000 : 8000);
    });
  }

  // ---------------------------------------------------------------- the first window
  const world = $('.world');
  const win = $('#pw');
  const view = $('#pw-view');
  const tabs = $$('[role="tab"]', win);
  const slides = $$('.pw-s', view);
  const stops = $$('.pw-rail i', win);
  const agent = $('.pw-agent', win);
  const SAYS = [L('working', 'работает'), L('answers on the board', 'отвечает на доске'), L('writes it down', 'записывает'), L('done', 'готово')];
  const NS = 'http://www.w3.org/2000/svg';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let at = -1; // the view that shows
  let walking = false;
  let shown = 0; // how far down the thread is drawn, px in .world
  let line = null;

  function select(i) {
    if (i === at) return;
    at = i;
    tabs.forEach((t, n) => {
      t.setAttribute('aria-selected', String(n === i));
      t.tabIndex = n === i ? 0 : -1;
    });
    if (!walking) paintStops();
  }
  const go = (i) => view.scrollTo({ left: i * view.clientWidth, behavior: reduce.matches ? 'auto' : 'smooth' });
  const paintStops = () => stops.forEach((s, n) => s.classList.toggle('on', walking ? n <= at : n === at));
  const says = (i) => {
    $('span', agent).textContent = SAYS[i];
    $('i', agent).textContent = i === 3 ? '✓' : '';
    agent.classList.toggle('done', i === 3);
  };

  // The thread: from the dot to the margin in one bend, then straight down to the window's lower edge.
  function build() {
    const w = world.getBoundingClientRect();
    const dot = $('.dot0').getBoundingClientRect();
    const p = win.getBoundingClientRect();
    const x0 = dot.left + dot.width / 2 - w.left;
    const y0 = dot.top + dot.height / 2 - w.top;
    const top = p.top - w.top;
    const x = p.right - w.left - 10;
    const bend = Math.min(40, Math.max(18, x - x0));
    const beside = p.left - w.left > x0 - 8; // a phone on its side: the thread goes behind the window, and comes down in it
    const path = beside ? `M${x} ${top + 8}` : `M${x0} ${y0}H${Math.max(x0, x - bend)}Q${x} ${y0} ${x} ${y0 + bend}`;
    const y1 = beside ? top + 8 : y0 + bend;
    const end = p.bottom - w.top - 12;
    const tabsH = tabs[0].offsetHeight;
    const step = (end - top - tabsH) / 4;
    stops.forEach((s, i) => (s.style.top = `${tabsH + step * (i + 0.5)}px`));
    if (!line) {
      const svg = d.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'thread pt');
      svg.setAttribute('aria-hidden', 'true');
      const ps = ['todo', 'pre', 'halo', ''].map((c) => {
        const el = d.createElementNS(NS, 'path');
        if (c) el.setAttribute('class', c);
        svg.append(el);
        return el;
      });
      const bead = d.createElement('span');
      bead.className = 'runner pr';
      bead.setAttribute('aria-hidden', 'true');
      bead.innerHTML = '<i></i>';
      world.append(svg, bead);
      line = { svg, ps, bead };
    }
    line.svg.setAttribute('width', w.width);
    line.svg.setAttribute('height', w.height);
    Object.assign(line, { y0, y1, end, stop: (i) => top + tabsH + step * (i + 0.5) });
    line.ps[0].setAttribute('d', `M${x} ${y1}V${h.scrollHeight - w.top - scrollY}`); // the way ahead, down the page
    line.ps[1].setAttribute('d', beside ? `M${x0} ${y0}H${p.left - w.left}` : '');
    for (const el of line.ps.slice(2)) el.setAttribute('d', `${path}V${end}`);
    line.total = line.ps[3].getTotalLength();
    line.curve = line.total - (end - y1);
    draw(walking ? shown : 1e9);
  }
  // Draws the thread for `len` px of its length; the bead is at its end.
  function draw(len) {
    shown = Math.max(0, Math.min(len, line.total));
    for (const el of line.ps.slice(2)) el.style.strokeDasharray = `${shown} ${line.total + 10}`;
    const pt = line.ps[3].getPointAtLength(shown);
    line.bead.style.transform = `translate(${pt.x}px, ${pt.y}px)`;
  }
  const lengthAt = (y) => line.curve + y - line.y1;
  let run = 0;
  function drawTo(len, ms) {
    const from = shown;
    const id = ++run;
    return new Promise((done) => {
      let t0 = 0;
      const f = (t) => {
        if (id !== run) return done();
        t0 = t0 || t;
        const k = Math.min(1, (t - t0) / ms);
        draw(from + (len - from) * (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2));
        if (k < 1) requestAnimationFrame(f);
        else done();
      };
      requestAnimationFrame(f);
    });
  }
  function finish() {
    walking = false;
    run++;
    slides.forEach((s) => s.classList.add('on'));
    slides[0].classList.add('end');
    says(3);
    paintStops();
    if (line) draw(1e9);
  }
  async function walk() {
    walking = true;
    build();
    draw(0);
    says(0);
    await wait(600);
    for (let i = 0; i < 4; i++) {
      if (!walking) return;
      if (i) go(i);
      says(i);
      await drawTo(lengthAt(line.stop(i)), i ? 700 : 1100);
      if (!walking) return;
      select(i);
      paintStops();
      slides[i].classList.add('on');
      await wait(i === 0 ? 1500 : 2300);
      while (d.hidden && walking) await wait(300);
    }
    if (!walking) return;
    await drawTo(1e9, 500);
    go(0);
    finish();
  }
  function start() {
    select(0);
    view.addEventListener('scroll', () => select(Math.max(0, Math.min(3, Math.round(view.scrollLeft / view.clientWidth)))), { passive: true });
    for (const type of ['pointerdown', 'touchstart', 'keydown']) win.addEventListener(type, () => walking && finish(), { passive: true });
    addEventListener('scroll', () => walking && scrollY > innerHeight * 0.3 && finish(), { passive: true });
    tabs.forEach((t, i) => t.addEventListener('click', () => go(i)));
    $('.pw-tabs', win).addEventListener('keydown', (e) => {
      const i = tabs.indexOf(d.activeElement);
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: 3 }[e.key];
      if (i < 0 || to === undefined) return;
      e.preventDefault();
      tabs[(to + 4) % 4].focus();
      go((to + 4) % 4);
    });
    const deep = location.hash.length > 1 || scrollY > 40;
    if (reduce.matches || deep) {
      build();
      finish();
    } else walk();
    let width = innerWidth;
    new ResizeObserver(() => {
      if (!win.getClientRects().length) return;
      build();
      if (innerWidth !== width) view.scrollLeft = at * view.clientWidth; // turned on its side: the same view
      width = innerWidth;
    }).observe(world);
  }

  // The scroll agent takes the thread where this window leaves it (day.js asks world.js for its end).
  const end = window.__world && window.__world.end;
  if (window.__world) window.__world.end = () => {
    if (!PHONE.matches) return end();
    if (!line || walking) return null;
    const top = world.getBoundingClientRect().top + scrollY;
    return { top: top + line.y1, y: top + line.end };
  };

  // ---------------------------------------------------------------- pictures that change: the route, Proactive's level
  const img = $('#route-img');
  const CAPS = {
    1: L('<b>Real picked fix-login-bug</b>, in Acme: it fixed the login before.', '<b>Real выбрал fix-login-bug</b> в Acme: этот чат уже чинил вход.'),
    2: L('<b>Real picked pricing-page</b>, in Side project: it made that page.', '<b>Real выбрал pricing-page</b> в Side project: эту страницу делал он.'),
    3: L('<b>Real picked next-post</b>, in Personal: it writes the blog.', '<b>Real выбрал next-post</b> в Personal: он пишет блог.'),
  };
  const CHATS = { 1: ['fix-login-bug', 'Acme / website'], 2: ['pricing-page', 'Side project / landing'], 3: ['next-post', 'Personal / blog'] };
  const routes = $$('#route-m [data-route]');
  for (const b of routes) {
    b.addEventListener('click', () => {
      const n = b.dataset.route;
      routes.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      img.src = `${MEDIA}p-route-${n}-900.webp`;
      img.alt = L(`Real’s task field with “${b.textContent}” typed in: it goes to the ${CHATS[n][0]} chat in ${CHATS[n][1]}.`, `Поле задачи Real со словами «${b.textContent}»: задача уходит чату ${CHATS[n][0]} в ${CHATS[n][1]}.`);
      $('#route-cap').innerHTML = CAPS[n];
    });
  }
  const level = $('#p-level');
  const WHAT = {
    off: L('set to Off: Real doesn’t look at this Space', 'на уровне Off: Real не смотрит в это пространство'),
    light: L('set to Light: only what is stuck, up to 2 a day, never a notification', 'на уровне Light: только то, что застряло, до 2 в день, без уведомлений'),
    medium: L('set to Medium: also the next step after finished work, up to 4 a day', 'на уровне Medium: ещё и следующий шаг после готовой работы, до 4 в день'),
    high: L('set to High: also ideas and a look every morning, up to 8 a day', 'на уровне High: ещё идеи и осмотр каждое утро, до 8 в день'),
  };
  const levels = $$('#p-levels [data-lv]');
  const setLevel = (b) => {
    levels.forEach((x) => {
      x.setAttribute('aria-checked', String(x === b));
      x.tabIndex = x === b ? 0 : -1;
    });
    level.src = `${MEDIA}p-level-${b.dataset.lv}-900.webp`;
    level.alt = L(`Proactive’s slider for the Space Acme, ${WHAT[b.dataset.lv]}.`, `Ползунок Proactive для пространства Acme ${WHAT[b.dataset.lv]}.`);
  };
  levels.forEach((b, i) => {
    b.addEventListener('click', () => setLevel(b));
    b.addEventListener('keydown', (e) => {
      const to = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!to) return;
      e.preventDefault();
      const n = levels[(i + to + 4) % 4];
      n.focus();
      setLevel(n);
    });
  });

  // ---------------------------------------------------------------- facts, questions, and where the menu's links lead
  const more = $('#sheet-more');
  more.addEventListener('click', () => more.setAttribute('aria-expanded', String(more.getAttribute('aria-expanded') !== 'true')));
  const PLACE = { map: ['pw', 0], everywhere: ['answer'], session: ['answer'], remote: ['answer'] };
  function follow(hash, smooth) {
    const to = PLACE[hash.slice(1)];
    if (!PHONE.matches || !to) return false;
    const el = $(`#${to[0]}`);
    if (to[0] === 'pw') scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
    else el.scrollIntoView({ behavior: smooth && !reduce.matches ? 'smooth' : 'auto' });
    if (to[1] !== undefined) go(to[1]);
    return true;
  }
  d.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href*="#"]');
    if (!a || a.origin !== location.origin || a.pathname !== location.pathname || !follow(a.hash, true)) return;
    e.preventDefault();
    history.pushState(null, '', a.hash);
  });
  const open = () => {
    for (const x of $$('.faq-r details[open]')) x.open = false;
    start();
    follow(location.hash, false);
  };
  if (PHONE.matches) open();
  else PHONE.addEventListener('change', open, { once: true }); // a wide window made narrow
})();
