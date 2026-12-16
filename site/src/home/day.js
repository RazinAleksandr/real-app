// The day down the page. The dot that left the headline and drew the thread through the first screen goes on along the
// right edge as the scroll agent: it says what time of the page's day it is and what goes on there, a mouse can drag
// it, its marks lead to the chapters, and its end leads back to the top. Also the two live stages of the day
// (live/stage.html?scene=…): a board with its chat, driven by the three steps beside it, and the Proactive panel, whose
// slider and the page's list of levels follow each other. And the demo video.
(() => {
  'use strict';
  const d = document;
  const h = d.documentElement;
  const $ = (s, el = d) => el.querySelector(s);
  const $$ = (s, el = d) => [...el.querySelectorAll(s)];
  const L = (en, ru) => (h.lang === 'ru' ? ru : en);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const LIVE = h.classList.contains('live-here');
  const isWin = h.classList.contains('os-win');
  const ROOT = new URL('..', d.currentScript.src).href;
  const MEDIA = `${ROOT}media/home/`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (new URLSearchParams(location.search).has('poster')) return;

  // ---------------------------------------------------------------- the scroll agent
  const rail = $('#rail');
  const head = $('.rail-head', rail);
  const dot = $('.rail-dot', rail);
  const line = $('.rail-line', rail);
  const track = $('.rail-track', rail);
  const spin = $('.rail-spin', rail);
  const timeEl = $('.rail-time', rail);
  const sayEl = $('.rail-say', rail);
  // the chapters, in the order of the page; a phone has some of its own (.ph) and skips others (.wd)
  const all = $$('[data-say]').map((el) => {
    const m = /^(\d+):(\d+)$/.exec(el.dataset.at || '');
    return { el, say: el.dataset.say, at: m ? +m[1] * 60 + +m[2] : null, top: 0 };
  });
  let marks = all;
  const BAR = 56; // the page's own bar
  const ends = () => [BAR + 22, innerHeight - 76];
  let max = 1;
  let y = null;
  let vel = 0;
  let lastY = scrollY;
  let busyUntil = 0;
  let raf = 0;
  const clock = (t) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  function measure() {
    max = Math.max(1, h.scrollHeight - innerHeight);
    marks = all.filter((m) => m.el.getClientRects().length);
    for (const m of marks) m.top = m.el.getBoundingClientRect().top + scrollY;
    const [a, b] = ends();
    const box = $('.rail-ticks', rail);
    box.replaceChildren(...marks.slice(1).map((m) => {
      const i = d.createElement('i');
      i.style.top = `${a + Math.min(1, goal(m) / max) * (b - a)}px`;
      m.tick = i;
      i.dataset.t = m.at === null ? m.say : `${clock(m.at)} · ${m.el.querySelector('h2')?.textContent.trim() || m.say}`;
      return i;
    }));
    wake();
  }
  const goal = (m) => Math.max(0, m.top + (parseFloat(getComputedStyle(m.el).paddingTop) || 0) - BAR - 40);
  // The day's time where the visitor reads: it runs between two chapters as the page scrolls.
  function now() {
    const at = scrollY + innerHeight * 0.45;
    let i = 0;
    while (i + 1 < marks.length && marks[i + 1].top <= at) i++;
    const m = marks[i];
    const next = marks[i + 1];
    let t = m.at;
    if (t !== null && next && next.at !== null) t += (next.at - t) * Math.min(1, Math.max(0, (at - m.top) / (next.top - m.top)) ** 3);
    return { m, t: i ? t : t === null ? null : Math.min(t, marks[1].at) };
  }
  function tick(ts) {
    const p = Math.min(1, Math.max(0, scrollY / max));
    const [a, b] = ends();
    const dy = scrollY - lastY;
    lastY = scrollY;
    vel += (dy - vel) * 0.25;
    if (Math.abs(dy) > 0.5 || drag) busyUntil = ts + 1100;
    // Until the thread's end has scrolled up to the agent's place on the rail, it is still the thread's own dot.
    const th = window.__world && window.__world.end ? window.__world.end() : null;
    const own = a + p * (b - a);
    const from = th ? th.y - scrollY : -1;
    const taken = th ? from <= own : scrollY > innerHeight * 0.5;
    const lead = drag || reduce.matches ? 0 : Math.max(-40, Math.min(40, vel * 3));
    const to = Math.max(a, Math.min(b, own + (taken ? lead : 0)));
    if (y === null || drag || reduce.matches || !rail.classList.contains('on')) y = to;
    else y += (to - y) * 0.24;
    const k = Math.min(1, Math.abs(lead) / 40);
    head.style.transform = `translateY(${y.toFixed(1)}px)`;
    dot.style.transform = k > 0.02 ? `scale(${(1 - 0.18 * k).toFixed(3)}, ${(1 + 0.4 * k).toFixed(3)})` : '';
    const top = th ? Math.max(BAR, th.top - scrollY) : BAR;
    line.style.top = `${top}px`;
    line.style.height = `${Math.max(0, y - top)}px`;
    track.style.top = `${y}px`;
    track.style.height = `${Math.max(0, b - y)}px`;
    const busy = ts < busyUntil;
    const { m, t } = now();
    const done = p > 0.985;
    for (const x of marks) if (x.tick) x.tick.classList.toggle('past', parseFloat(x.tick.style.top) < y - 8);
    rail.classList.toggle('on', taken);
    h.classList.toggle('rail-on', taken);
    side(y > (a + b) / 2);
    rail.classList.toggle('busy', busy);
    rail.classList.toggle('done', done);
    rail.classList.toggle('asleep', t !== null && t % 1440 >= 1320 || (t !== null && t % 1440 < 536));
    spin.textContent = done ? '✓' : '';
    timeEl.textContent = t === null ? '' : clock(t);
    timeEl.hidden = t === null;
    sayEl.textContent = done ? L('done', 'готово') : t !== null && (t % 1440 >= 1320 || t % 1440 < 536) ? L('quiet hours', 'тихие часы') : m.say;
    raf = busy || Math.abs(to - y) > 0.3 ? requestAnimationFrame(tick) : 0;
  }
  // The words stand on the side of the dot where there is room for them: they go out, change sides and come back. In a
  // narrow margin there is only the time, and it has room under the dot all the way down.
  const timeOnly = matchMedia('(max-width: 899.98px), (max-height: 500px) and (pointer: coarse)');
  let low = false;
  function side(to) {
    to = to && !timeOnly.matches;
    if (to === low) return;
    low = to;
    rail.classList.add('turn');
    rail.classList.toggle('low', to);
    setTimeout(() => rail.classList.remove('turn'), 120);
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
  let drag = false;
  // A press anywhere on the rail takes the agent there; a click on a mark, without a drag, goes to its chapter.
  rail.addEventListener('pointerdown', (ev) => {
    if (ev.button) return;
    ev.preventDefault();
    const mark = marks.find((m) => m.tick && m.tick === ev.target);
    const go = (e) => {
      if (!drag) {
        if (mark && Math.abs(e.clientY - ev.clientY) < 4) return;
        drag = true;
        h.classList.add('rail-drag');
      }
      const [a, b] = ends();
      scrollTo({ top: Math.min(1, Math.max(0, (e.clientY - a) / (b - a))) * max, behavior: 'instant' });
      wake();
    };
    const up = (e) => {
      if (mark && !drag && e.type === 'pointerup') scrollTo({ top: goal(mark), behavior: reduce.matches ? 'auto' : 'smooth' });
      drag = false;
      h.classList.remove('rail-drag');
      removeEventListener('pointermove', go);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
    addEventListener('pointermove', go);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    go(ev);
  });
  addEventListener('scroll', wake, { passive: true });
  addEventListener('resize', measure);
  new ResizeObserver(measure).observe(d.body);
  measure();

  // ---------------------------------------------------------------- a live stage over its picture
  function stage(root, scene, { query = '', ready }) {
    const box = $('.live', root);
    const vw = +box.dataset.vw;
    const vh = +box.dataset.vh;
    box.style.setProperty('--vw', vw);
    box.style.setProperty('--vh', vh);
    new ResizeObserver(() => box.style.setProperty('--k', String(box.clientWidth / vw))).observe(box);
    const s = { S: null, f: null, loading: null };
    async function load() {
      const f = d.createElement('iframe');
      f.className = 'app-frame';
      f.title = root.dataset.title || $('img', box).alt;
      f.setAttribute('allow', "microphone 'none'; camera 'none'");
      f.src = `${ROOT}live/stage.html?fixtures=1&demo=simple&theme=dark&features=proactive,journalActions,sessionSearch&spaces=acme,side&scene=${scene}&proactive=off${query}${isWin ? '&host=windows' : '&os=mac'}`;
      box.append(f);
      for (let i = 0; i < 400 && !(f.contentWindow && f.contentWindow.realStage && f.contentWindow.realStage.ready); i++) await sleep(50);
      const S = f.contentWindow && f.contentWindow.realStage;
      if (!S || !S.ready) return f.remove(), null;
      // the wheel scrolls the page until the visitor clicks inside, and again once the mouse has left
      S.on((type, data) => {
        if (type === 'down') {
          S.quiet(false);
          f.contentWindow.__liveQuiet = false;
          s.touched = true;
        }
        if (s.on) s.on(type, data);
      });
      f.addEventListener('mouseleave', () => S.quiet(true));
      d.addEventListener('pointerdown', () => (f.contentWindow ? (f.contentWindow.__liveQuiet = true) : 0));
      await ready(S);
      Object.assign(s, { S, f });
      box.classList.add('live-on');
      return S;
    }
    s.load = () => (s.loading ||= load().then((S) => (S || (s.loading = null), S)));
    s.reload = async () => {
      const old = s.f;
      Object.assign(s, { S: null, f: null, loading: null, touched: false });
      await s.load();
      if (old) old.remove();
    };
    return s;
  }
  const near = (el, margin, fn) => {
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (io.disconnect(), fn()), { rootMargin: margin });
    io.observe(el);
  };
  const loaded = (fn) => (d.readyState === 'complete' ? setTimeout(fn, 300) : addEventListener('load', () => setTimeout(fn, 300), { once: true }));

  // ---------------------------------------------------------------- the board and its chat
  {
    const root = $('#board-live');
    const steps = $$('[data-step]');
    const s = stage(root, 'board', { ready: () => sleep(1400) });
    let at = 1; // the board is drawn
    let job = Promise.resolve();
    const show = (i) => steps.forEach((b) => {
      b.classList.toggle('on', +b.dataset.step === i);
      b.classList.toggle('was', +b.dataset.step < i);
    });
    async function to(i) {
      const S = await s.load();
      if (!S) return;
      if (i < at || (i === 3 && at === 3) || (i === 1 && s.touched)) {
        await s.reload();
        at = 1;
        show(1);
        await sleep(400);
      }
      while (at < i) {
        at++;
        show(at);
        if (at === 2) {
          s.S.add();
          await sleep(2600);
        } else {
          s.S.ask('Build it the way the board says');
          await sleep(3200);
          s.S.reply('The screenshot is taken. The sentence is yours', 'One sentence');
          await sleep(900);
        }
      }
    }
    const run = (i) => (job = job.then(() => to(i)).catch(() => {}));
    if (LIVE) {
      h.classList.add('board-live');
      show(1);
      for (const b of steps) b.addEventListener('click', () => ((s.asked = true), run(+b.dataset.step)));
      loaded(() => near(root, '500px 0px', () => s.load().then((S) => {
        if (!S) return;
        s.f.tabIndex = -1; // the three steps are its keys; a click goes inside
        if (reduce.matches) return;
        // it plays once by itself when most of it is on screen, unless the visitor was faster
        const io = new IntersectionObserver((e) => {
          if (!e.some((x) => x.intersectionRatio > 0.6)) return;
          io.disconnect();
          setTimeout(() => !s.touched && !s.asked && run(3), 1200);
        }, { threshold: [0.6, 0.8] });
        io.observe(root);
      })));
    } else show(3);
  }

  // ---------------------------------------------------------------- Proactive: the slider and the levels
  {
    const root = $('#pro-live');
    const box = $('.live', root);
    const img = $('img', box);
    const rows = $$('[data-level]');
    const s = stage(root, 'proactive', { ready: () => sleep(350) });
    const show = (lv) => rows.forEach((b) => {
      const on = b.dataset.level === lv;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    s.on = (type, data) => type === 'level' && show(data);
    async function pick(lv) {
      show(lv);
      if (s.S) return s.S.level(lv);
      if (LIVE) return (await s.load())?.level(lv);
      img.src = `${MEDIA}day-pro-${lv}-880.webp`; // where the panel is a picture, each level has its own
    }
    for (const b of rows) b.addEventListener('click', () => ((s.asked = true), pick(b.dataset.level)));
    $('.levels').addEventListener('keydown', (ev) => {
      const i = rows.indexOf(d.activeElement);
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: rows.length - 1 }[ev.key];
      if (i < 0 || to === undefined) return;
      ev.preventDefault();
      const b = rows[(to + rows.length) % rows.length];
      b.focus();
      s.asked = true;
      pick(b.dataset.level);
    });
    if (LIVE) {
      loaded(() => near(root, '500px 0px', () => s.load().then((S) => {
        if (!S) return;
        // it starts Off, as in the app; once it is in view the slider goes to Light, unless the visitor was faster
        const io = new IntersectionObserver((e) => {
          if (!e.some((x) => x.intersectionRatio > 0.6)) return;
          io.disconnect();
          setTimeout(() => !s.touched && !s.asked && pick('light'), reduce.matches ? 0 : 1600);
        }, { threshold: [0.6, 0.8] });
        io.observe(root);
      })));
    }
    else {
      // a tablet: the first look is at Light, with a card in it; a tap on the picture brings the panel itself
      near(root, '300px 0px', () => pick('light'));
      box.addEventListener('click', async () => {
        const lv = rows.find((b) => b.getAttribute('aria-checked') === 'true')?.dataset.level || 'off';
        if (s.loading) return;
        box.classList.add('wait');
        const S = await s.load();
        box.classList.remove('wait');
        if (S && lv !== 'off') S.level(lv);
      });
    }
  }

  // ---------------------------------------------------------------- the video
  {
    const dlg = $('#demo');
    const v = $('video', dlg);
    for (const b of $$('[data-demo]')) {
      b.addEventListener('click', () => {
        if (!v.getAttribute('src')) Object.assign(v, { poster: v.dataset.poster, src: v.dataset.src }); // nothing of it loads before
        dlg.showModal();
        const p = v.play();
        if (p) p.catch(() => {});
      });
    }
    dlg.addEventListener('close', () => v.pause());
    dlg.addEventListener('click', (ev) => ev.target === dlg && dlg.close());
  }
})();
