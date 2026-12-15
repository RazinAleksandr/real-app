// Real website, the pages besides the home page: what comes into view fades in, and the arrow leads back to the top.
// The bar, the menu and the analytics are in src/frame.js, which build.mjs adds to this file.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // the arrow back to the top shows after the first screen
  const toTop = document.querySelector('.to-top');
  const onScroll = () => toTop.classList.toggle('show', scrollY > innerHeight * 0.8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  toTop.addEventListener('click', (e) => {
    e.preventDefault();
    scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    document.querySelector('.brand').focus({ preventScroll: true });
  });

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
})();
