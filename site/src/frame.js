// The frame of every page (src/bar.html, src/foot.html): the bar's line, the menu, the owner's uncounted download links,
// the platform a reader came from (?from=), and Google Analytics with consent.
// build.mjs adds this file to js/home.js and js/site.js.
(() => {
  const d = document;
  const bar = d.getElementById('bar');
  const onScroll = () => bar.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // the menu closes on a choice, a tap beside it and Esc
  const menu = d.getElementById('menu');
  const shut = () => (menu.open = false);
  menu.addEventListener('click', (e) => e.target.closest('a') && shut());
  d.addEventListener('pointerdown', (e) => menu.open && !menu.contains(e.target) && shut());
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !menu.open) return;
    shut();
    menu.querySelector('summary').focus();
  });

  // The owner's browser (?me, build.mjs): the download links say me=1, so the download counter skips them too.
  const DL = /^https:\/\/dl\.[^/]+\/(mac|windows|Real\.dmg|Real-Setup\.exe)\b/i;
  if (window.realMe) d.querySelectorAll('a[href^="https://dl."]').forEach((a) => DL.test(a.href) && (a.href += (a.href.includes('?') ? '&' : '?') + 'me=1'));

  // The platform a post's reader came from (?from=, build.mjs) goes with them to the download links and the site's other
  // pages, in the address only.
  if (window.realFrom) for (const a of d.querySelectorAll('a[href]:not([href^="#"])')) {
    const page = a.origin === location.origin && /(\/|\.html)$/.test(a.pathname);
    if (!page && !DL.test(a.href)) continue;
    const u = new URL(a.href);
    u.searchParams.set('from', window.realFrom);
    a.href = u.href;
  }

  // Google Analytics, only when the build put it in (site.config.json gaMeasurementId). Nothing loads before Allow;
  // No thanks also removes the _ga cookies of an earlier Allow. The footer link reopens the choice.
  const consent = d.getElementById('consent');
  if (!consent || !window.gtag) return;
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
      for (const c of d.cookie.split(';')) {
        const name = c.split('=')[0].trim();
        if (name.startsWith('_ga')) for (const at of ['', `; domain=.${domain}`]) d.cookie = `${name}=; Max-Age=0; path=/${at}`;
      }
    }
    close();
  });
  d.querySelectorAll('[data-consent-open]').forEach((b) => b.addEventListener('click', open));
  if (!choice) {
    // on a phone the strip would stand over the first screen, and over the answers to the agent right after it: there it
    // waits until the visitor has read past them, and steps aside when they come back
    if (!matchMedia('(max-width: 767.98px), (max-height: 500px) and (pointer: coarse)').matches) setTimeout(open, 1500);
    else {
      const ask = d.getElementById('answer');
      const later = () => {
        if (scrollY < innerHeight * 0.8 || (ask && ask.getBoundingClientRect().bottom > innerHeight * 0.3)) return;
        removeEventListener('scroll', later);
        open();
        if (ask) new IntersectionObserver(([x]) => consent.classList.toggle('aside', x.isIntersecting), { rootMargin: '-30% 0px 0px' }).observe(ask);
      };
      addEventListener('scroll', later, { passive: true });
    }
  }

  // the clicks that matter: download (with its file, Real.dmg or Real-Setup.exe), demo (opened, watched to the end),
  // source code, the iPhone app
  const repo = d.querySelector('.gh').href.replace(/\/$/, '');
  const where = (el) => (el.closest('.first') ? 'hero' : el.closest('#download') ? 'end' : el.closest('.bar') ? 'nav' : el.closest('.foot') ? 'footer' : 'page');
  d.addEventListener('click', (e) => {
    const el = e.target.closest('a[href], [data-demo]');
    if (!el) return;
    if (el.matches('[data-demo]')) gtag('event', 'demo_open', { location: where(el) });
    else if (el.href.includes('/releases/latest/download/') || DL.test(el.href)) gtag('event', 'download_click', { location: where(el), file: /windows|\.exe/i.test(new URL(el.href).pathname) ? 'Real-Setup.exe' : 'Real.dmg' });
    else if (el.href.replace(/\/$/, '') === repo) gtag('event', 'source_click', { location: where(el) });
    else if (/apps\.apple\.com|testflight\.apple\.com/.test(el.href)) gtag('event', 'iphone_store_click', { location: where(el) });
  });
  d.querySelector('#demo video')?.addEventListener('ended', () => gtag('event', 'demo_complete'));
})();
