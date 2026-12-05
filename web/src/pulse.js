// One clock for every blinking status dot: sidebar, tabs, status bar, mobile and the Map.
// Working blinks on a 1.2 s cycle, needs input on a faster 0.8 s cycle. The clock flips two classes on <body>
// (CSS dims the dots in the "off" half) and tells subscribers (the Map) when a phase changes. It ticks only
// while the page is visible, and not at all with reduced motion.

const WORK_HALF = 600;
const NEEDS_HALF = 400;
const TICK = 100;

const subs = new Set();
let timer = 0;
let phase = { work: false, needs: false }; // true = the dim half
const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function tick() {
  const t = performance.now();
  const next = { work: Math.floor(t / WORK_HALF) % 2 === 1, needs: Math.floor(t / NEEDS_HALF) % 2 === 1 };
  if (next.work === phase.work && next.needs === phase.needs) return;
  phase = next;
  const b = document.body;
  if (b) {
    b.classList.toggle('blink-work', phase.work);
    b.classList.toggle('blink-needs', phase.needs);
  }
  subs.forEach((fn) => fn(phase));
}

function stop() {
  if (timer) clearInterval(timer);
  timer = 0;
  phase = { work: false, needs: false };
  document.body?.classList.remove('blink-work', 'blink-needs');
  subs.forEach((fn) => fn(phase));
}

function start() {
  if (timer || reduced || document.visibilityState === 'hidden') return;
  timer = setInterval(tick, TICK);
  tick();
}

export function startPulse() {
  if (typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? stop() : start()));
  start();
}

// fn({ work, needs }) on every phase change; returns an unsubscribe function.
export function onPulse(fn) {
  subs.add(fn);
  fn(phase);
  return () => subs.delete(fn);
}
