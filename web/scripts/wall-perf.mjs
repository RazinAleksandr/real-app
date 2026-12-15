// The Wall's cost with many live terminals, in the fixture world (no server): npm run build && node scripts/wall-perf.mjs
// Every fixture terminal prints like a busy agent (a spinner redrawn 10 times a second, 4 new lines a second) or floods
// (30 redraws and 30 new lines a second, a test run's log), and for each case the CPU time of the whole browser (every
// process it started) is read over 10 seconds, with its memory.
// WebKit is the engine of Real.app; Chromium is there to compare. Headless, so the numbers are relative, not absolute.
// WALL_PERF_ENGINES=webkit,chromium · WALL_PERF_SECONDS=10 · WALL_PERF_PORT=47815
import { preview } from 'vite';
import { chromium, webkit } from 'playwright';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.WALL_PERF_PORT) || 47815;
const SECONDS = Number(process.env.WALL_PERF_SECONDS) || 10;
const ENGINES = (process.env.WALL_PERF_ENGINES || 'webkit,chromium').split(',');
const BUSY = { fps: 10, lines: 4 };
const FLOOD = { fps: 30, lines: 30 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await preview({ root, preview: { host: '127.0.0.1', port: PORT, strictPort: true }, logLevel: 'warn' });

// CPU seconds and memory of the browser: its process, everything it started, and (WebKit) the helper processes macOS
// starts for it, which are not its children: the engine's own ones that were not running before it (ps: TIME is
// [[dd-]hh:]mm:ss.cc, RSS in KB).
const ps = () =>
  execFileSync('ps', ['-A', '-o', 'pid=,ppid=,time=,rss=,command='])
    .toString()
    .trim()
    .split('\n')
    .map((l) => {
      const [p, pp, time, kb, ...cmd] = l.trim().split(/\s+/);
      return [p, pp, time, kb, cmd.join(' ')];
    });
const helpers = (name) => new Set(ps().filter((r) => r[4].includes(`ms-playwright/${name}`)).map((r) => r[0]));
function tree(pid, before) {
  const rows = ps();
  const kids = new Map();
  for (const [p, pp] of rows) kids.set(pp, [...(kids.get(pp) || []), p]);
  const mine = new Set([String(pid)]);
  for (const p of mine) for (const k of kids.get(p) || []) mine.add(k);
  for (const [p, pp, , , cmd] of rows) if (pp === '1' && cmd.includes('ms-playwright/webkit') && !before.has(p)) mine.add(p);
  let cpu = 0;
  let rss = 0;
  for (const [p, , time, kb] of rows) {
    if (!mine.has(p)) continue;
    const parts = time.split(/[-:]/).map(Number);
    cpu += parts.reduce((a, x) => a * 60 + x, 0);
    rss += Number(kb) * 1024;
  }
  return { cpu, rss };
}

const results = [];
for (const name of ENGINES) {
  const engine = name === 'webkit' ? webkit : chromium;
  const before = helpers(name);
  const bs = await engine.launchServer();
  const browser = await engine.connect(bs.wsEndpoint());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  const pid = bs.process().pid;
  await page.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
  await page.waitForSelector('.activity-bar');
  await page.click('.ab-wall');
  await page.click('.wall-preset:has-text("Running in")');
  await page.waitForFunction(() => document.querySelectorAll('.wall-tile .xterm-rows').length >= 12, null, { timeout: 15000 });
  await page.evaluate(() => {
    // frames drawn: the page's own count, read for each case
    window.__frames = 0;
    const tick = () => {
      window.__frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  const measure = async (label, stream = BUSY) => {
    await page.evaluate((s) => window.__orbitFixtureStream(s), stream);
    await wait(2000);
    const a = tree(pid, before);
    const f0 = await page.evaluate(() => window.__frames);
    const t0 = Date.now();
    await wait(SECONDS * 1000);
    const b = tree(pid, before);
    const f1 = await page.evaluate(() => window.__frames);
    const secs = (Date.now() - t0) / 1000;
    const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize || null);
    const terms = await page.evaluate(() => document.querySelectorAll('.wall-tile .xterm-rows').length);
    if (terms === 0) console.log(await page.evaluate(() => [...document.querySelectorAll('.tab')].map((t) => t.className + ':' + t.innerText.trim()).join(' | ')));
    const r = { engine: name, label: `${label}${stream === FLOOD ? ', flooding' : stream ? ', busy' : ''}`, terms, cpu: Math.round(((b.cpu - a.cpu) / secs) * 100), fps: Math.round((f1 - f0) / secs), rssMB: Math.round(b.rss / 2 ** 20), heapMB: heap ? Math.round(heap / 2 ** 20) : null };
    results.push(r);
    console.log(JSON.stringify(r));
    await page.evaluate(() => window.__orbitFixtureStream(null));
  };
  const keep = async (n) => {
    while ((await page.locator('.wall-tile').count()) > n) {
      const last = page.locator('.wall-tile').last();
      await last.locator('.wall-name').hover();
      await last.locator('.wall-head button[title^="Remove from Wall"]').click();
    }
    await wait(500);
  };
  const closeToasts = () => page.evaluate(() => document.querySelectorAll('.toast .toast-close').forEach((b) => b.click()));

  await measure('12 tiles, idle (nothing printed)', null);
  await measure('12 tiles');
  await measure('12 tiles', FLOOD);
  await closeToasts();
  await page.locator('.wall-tile').first().locator('.wall-name').hover();
  await page.locator('.wall-tile').first().locator('.wall-zoom').click();
  await measure('12 tiles, one zoomed (11 hidden)', FLOOD);
  await page.click('.wall-unzoom');
  await page.click('.ab-map'); // the Map's tab over the Wall's: the tiles stay connected, hidden
  await page.waitForSelector('.tab.active:has-text("Map")');
  await measure('12 tiles, the Wall behind the Map tab', FLOOD);
  await page.click('.ab-wall');
  for (const n of [8, 4, 1]) {
    await keep(n);
    await measure(`${n} tile${n === 1 ? '' : 's'}`);
    await measure(`${n} tile${n === 1 ? '' : 's'}`, FLOOD);
  }
  await browser.close();
  await bs.close();
}
await new Promise((r) => server.httpServer.close(r));
console.log('\n| engine | case | terminals | CPU % (of one core) | frames/s | memory (all processes) | JS heap |');
console.log('|---|---|---|---|---|---|---|');
for (const r of results) console.log(`| ${r.engine} | ${r.label} | ${r.terms} | ${r.cpu} | ${r.fps} | ${r.rssMB} MB | ${r.heapMB ?? '–'}${r.heapMB ? ' MB' : ''} |`);
