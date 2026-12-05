// Real website: reveal on scroll, clips play only while visible, the demo dialog, the nav background.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // nav gets a background once the page scrolls
  const nav = document.getElementById('nav');
  const onScroll = () => nav.classList.toggle('scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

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

  // the phone loop starts when its section comes into view (and pauses when it leaves)
  const remote = document.getElementById('remote');
  if (remote && !reduced) {
    new IntersectionObserver(([e]) => remote.classList.toggle('play', e.isIntersecting), { threshold: 0.25 }).observe(remote);
  }

  // the 30-second demo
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
})();
