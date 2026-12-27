// A short video of the messages on the Map prototypes, and what the page does at rest. Usage, after a build:
//   node scripts/map-motion.mjs <out folder> video <focus|team>   |   node scripts/map-motion.mjs - idle
import { preview } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { copyFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out, what, variant] = process.argv.slice(2);
const PORT = 47932;
const server = await preview({ root, preview: { host: '127.0.0.1', port: PORT, strictPort: true, open: false }, logLevel: 'warn' });
const browser = await chromium.launch();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const url = (v, set) => `http://127.0.0.1:${PORT}/?fixtures=1&mapset=${set}&map=${v}`;
const viewport = { width: 1440, height: 900 };
async function open(ctx, v, set) {
  await ctx.addInitScript(() => localStorage.setItem('orbit.mapHintsHidden', 'true'));
  const page = await ctx.newPage();
  await page.goto(url(v, set));
  await wait(900);
  if (!(await page.locator('.map-canvas canvas').first().isVisible().catch(() => false))) await page.keyboard.press('Meta+g');
  await page.waitForFunction(() => window.__orbitMap, null, { timeout: 8000 });
  await wait(2200);
  return page;
}
try {
  if (what === 'video') {
    const ctx = await browser.newContext({ viewport, colorScheme: 'dark', recordVideo: { dir: path.join(out, 'raw'), size: viewport } });
    const page = await open(ctx, variant, 'fleet');
    if (variant === 'focus') {
      const at = (n) => page.evaluate((k) => window.__orbitMap.point(window.__orbitMap.idOf(k)), n);
      const lead = await at('release-lead');
      await page.mouse.move(lead.x + 20, lead.y, { steps: 20 });
      await wait(2200);
      const one = await at('launch-post');
      await page.mouse.move(one.x, one.y, { steps: 25 });
      await wait(1800);
      await page.mouse.move(900, 860, { steps: 15 });
      await wait(700);
    }
    await page.evaluate(() => window.__orbitMapPlay());
    await wait(1700);
    await page.screenshot({ path: path.join(out, `pulse-${variant}-frame.png`) });
    await wait(9500);
    const video = page.video();
    await ctx.close();
    copyFileSync(await video.path(), path.join(out, `raw-${variant}.webm`));
  } else {
    for (const v of ['now', 'focus', 'routes', 'team']) {
      const ctx = await browser.newContext({ viewport });
      const page = await open(ctx, v, 'many');
      if (v !== 'now') {
        await page.evaluate(() => window.__orbitMapPlay());
        await wait(12500);
      }
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Performance.enable');
      const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value;
      const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.map-view')).length);
      const a = await busy();
      await wait(4000);
      const b = await busy();
      console.log(`${v}: main thread ${(((b - a) / 4) * 100).toFixed(1)} % at rest, ${moving} running animations on the Map, pulses left: ${await page.locator('.tl-pulse').count()}`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
