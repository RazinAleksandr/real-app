// Real website: reveal on scroll, clips play only while visible, the demo dialog, the nav background,
// the arrow back to the top and the agent that pulls you down the page.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // nav gets a background once the page scrolls; the arrow back to the top shows after the first screen
  const nav = document.getElementById('nav');
  const toTop = document.querySelector('.to-top');
  const onScroll = () => {
    nav.classList.toggle('scrolled', scrollY > 8);
    toTop.classList.toggle('show', scrollY > innerHeight * 0.8);
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  toTop.addEventListener('click', (e) => {
    e.preventDefault();
    scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    document.querySelector('.brand').focus({ preventScroll: true });
  });

  // the agent at the right edge: a rope from the top, the agent runs ahead of the scroll as if it pulled you down,
  // blue and talking while you move, an idle ring when you stop (CSS hides it with reduced motion)
  const pull = document.querySelector('.pull');
  if (pull && !reduced) {
    const head = pull.querySelector('.pull-head');
    const dot = pull.querySelector('.pull-dot');
    const rope = pull.querySelector('.pull-rope');
    const spin = pull.querySelector('.pull-spin');
    const txt = pull.querySelector('.pull-txt');
    const marks = [...document.querySelectorAll('[data-pull]')];
    const FRAMES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
    let y = 0, lead = 0, vel = 0, lastY = scrollY, dir = 1, busyUntil = 0, n = 0, raf = 0, label = '';
    const section = () => {
      let name = '';
      for (const s of marks) if (s.getBoundingClientRect().top < innerHeight * 0.45) name = s.dataset.pull;
      return name;
    };
    const tick = (now) => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const p = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
      const h = pull.clientHeight;
      const dy = scrollY - lastY;
      lastY = scrollY;
      vel += (dy - vel) * 0.25;
      if (Math.abs(dy) > 0.5) {
        busyUntil = now + 900;
        dir = dy > 0 ? 1 : -1;
      }
      // the agent leads in the direction you scroll, up to 56 px, and the rope follows it on a spring
      lead += (Math.max(-56, Math.min(56, vel * 4)) - lead) * 0.15;
      const target = Math.max(0, Math.min(h, p * h + lead));
      y += (target - y) * 0.22;
      const k = Math.min(1, Math.abs(lead) / 56);
      head.style.transform = `translateY(${y.toFixed(1)}px)`;
      dot.style.transform = k > 0.02 ? `scale(${(1 - 0.18 * k).toFixed(3)}, ${(1 + 0.4 * k).toFixed(3)})` : '';
      rope.style.transform = `scaleY(${h ? (y / h).toFixed(4) : 0})`;
      const busy = now < busyUntil;
      const done = p > 0.995;
      pull.classList.toggle('on', scrollY > 40);
      pull.classList.toggle('busy', busy);
      pull.classList.toggle('done', done);
      if (busy && n++ % 5 === 0) {
        spin.textContent = done ? '✓' : FRAMES[(n / 5 | 0) % FRAMES.length];
        const next = done ? pull.dataset.done : `${dir > 0 ? pull.dataset.down : pull.dataset.up} · ${section()}`;
        if (next !== label) txt.textContent = label = next;
      }
      const settled = !busy && Math.abs(target - y) < 0.3 && Math.abs(lead) < 0.3;
      raf = settled ? 0 : requestAnimationFrame(tick);
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
    addEventListener('scroll', wake, { passive: true });
    addEventListener('resize', wake);
    wake();
  }

  // reveal
  const reveal = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add('in');
        reveal.unobserve(e.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
  );
  document.querySelectorAll('.reveal').forEach((el) => reveal.observe(el));

  // feature clips: load when near, play while visible, pause when not (saves battery)
  const clips = document.querySelectorAll('.screen video[data-src]');
  if (reduced) {
    clips.forEach((v) => {
      v.controls = true;
      v.preload = 'none';
      v.src = v.dataset.src;
    });
  } else {
    const play = new IntersectionObserver(
      (entries) => {
        for (const { target: v, isIntersecting } of entries) {
          if (isIntersecting) {
            if (!v.src) v.src = v.dataset.src;
            v.play().catch(() => {});
          } else if (!v.paused) v.pause();
        }
      },
      { threshold: 0.35 },
    );
    clips.forEach((v) => play.observe(v));
  }

  // the loops (Spaces columns, phone) run while their section is on screen
  if (!reduced) {
    const loops = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('play', e.isIntersecting)), { threshold: 0.25 });
    document.querySelectorAll('#remote, #model').forEach((el) => loops.observe(el));
  }

  // downloads of Real.dmg, summed over the GitHub releases (real numbers, as the API gives them): on load, every five
  // minutes while the tab is open and when it comes back. One request per five minutes per browser (the API allows 60
  // an hour without a token). The build already put the number in the page; a rise counts up and blinks the dot.
  const dls = [...document.querySelectorAll('[data-dl]')];
  if (dls.length && window.fetch) {
    const { api, min, forms } = dls[0].dataset;
    const words = JSON.parse(forms);
    const lang = document.documentElement.lang;
    const nf = new Intl.NumberFormat(lang);
    const plural = new Intl.PluralRules(lang);
    const KEY = 'real-downloads';
    const TTL = 5 * 60e3;
    let cur = dls[0].dataset.n === '' ? null : Number(dls[0].dataset.n);
    const paint = (v) => dls.forEach((el) => {
      el.querySelector('.dl-n').textContent = nf.format(v);
      el.querySelector('.dl-w').textContent = words[plural.select(v)] || words.other;
    });
    const update = (n) => {
      if (n == null || n < Number(min) || n === cur) return;
      const from = cur ?? 0;
      dls.forEach((el) => {
        el.hidden = false;
        el.classList.remove('bump');
        void el.offsetWidth; // restart the blink
        el.classList.add('bump');
      });
      cur = n;
      if (reduced || n < from) return paint(n);
      const t0 = performance.now();
      const dur = Math.min(1600, 500 + (n - from) * 30);
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur);
        paint(Math.round(from + (n - from) * (1 - (1 - k) ** 3)));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const load = async () => {
      try {
        const c = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (c && Date.now() - c.t < TTL) return c.n;
      } catch {}
      try {
        const r = await fetch(api, { headers: { Accept: 'application/vnd.github+json' } });
        if (!r.ok) return null;
        const n = (await r.json()).reduce((s, rel) => s + rel.assets.filter((a) => /\.dmg$/i.test(a.name)).reduce((t, a) => t + a.download_count, 0), 0);
        try { localStorage.setItem(KEY, JSON.stringify({ n, t: Date.now() })); } catch {}
        return n;
      } catch {
        return null;
      }
    };
    const tick = () => { if (!document.hidden) load().then(update); };
    tick();
    setInterval(tick, TTL);
    document.addEventListener('visibilitychange', tick);
  }

  // the video guide (40 s, voice-over)
  const dlg = document.getElementById('demo');
  const video = dlg.querySelector('video');
  document.querySelectorAll('[data-demo]').forEach((b) =>
    b.addEventListener('click', () => {
      if (!video.src) video.src = video.dataset.src;
      dlg.showModal();
      video.currentTime = 0;
      video.play().catch(() => {});
    }),
  );
  dlg.addEventListener('close', () => video.pause());
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close());

  // Google Analytics, only when the build put it in (site.config.json gaMeasurementId). Nothing loads before Allow;
  // No thanks also removes the _ga cookies of an earlier Allow. The footer link reopens the choice.
  const consent = document.getElementById('consent');
  if (consent && window.gtag) {
    const KEY = 'real-analytics';
    let choice = null;
    try { choice = localStorage.getItem(KEY); } catch {}
    const open = () => {
      consent.hidden = false;
      requestAnimationFrame(() => consent.classList.add('in'));
    };
    const close = () => {
      consent.classList.remove('in');
      setTimeout(() => (consent.hidden = true), 250);
    };
    consent.addEventListener('click', (e) => {
      const b = e.target.closest('[data-consent]');
      if (!b) return;
      const yes = b.dataset.consent === 'yes';
      try { localStorage.setItem(KEY, yes ? 'yes' : 'no'); } catch {}
      if (yes) window.realGA();
      else {
        gtag('consent', 'update', { analytics_storage: 'denied' });
        const domain = location.hostname.split('.').slice(-2).join('.');
        for (const c of document.cookie.split(';')) {
          const name = c.split('=')[0].trim();
          if (name.startsWith('_ga')) for (const d of ['', `; domain=.${domain}`]) document.cookie = `${name}=; Max-Age=0; path=/${d}`;
        }
      }
      close();
    });
    document.querySelectorAll('[data-consent-open]').forEach((b) => b.addEventListener('click', open));
    if (!choice) setTimeout(open, 1500);

    // the clicks that matter: download, demo (opened, watched to the end), source code
    const repo = document.querySelector('.gh-link')?.href.replace(/\/$/, '');
    const where = (el) => (el.closest('.hero') ? 'hero' : el.closest('.end') ? 'end' : el.closest('.nav') ? 'nav' : el.closest('.foot') ? 'footer' : 'page');
    document.addEventListener('click', (e) => {
      const el = e.target.closest('a[href], [data-demo]');
      if (!el) return;
      if (el.matches('[data-demo]')) gtag('event', 'demo_open', { location: where(el) });
      else if (el.href.includes('/releases/latest/download/')) gtag('event', 'download_click', { location: where(el) });
      else if (el.matches('[data-dl]')) gtag('event', 'downloads_counter_click');
      else if (repo && el.href.replace(/\/$/, '') === repo) gtag('event', 'source_click', { location: where(el) });
    });
    video.addEventListener('ended', () => gtag('event', 'demo_complete'));
  }
})();
