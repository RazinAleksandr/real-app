// Screenshots of the Map prototypes on the four made-up worlds (fixtures-map.js). One browser, one server, both closed
// at the end. Usage: npm run build && node scripts/map-shots.mjs <out folder> [now|focus|routes|team ...]
import { preview } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [out, ...only] = process.argv.slice(2);
const variants = only.length ? only : ['now', 'focus', 'routes', 'team'];
const sets = (process.env.SETS || 'few,team,fleet,many').split(',');
const PORT = 47931;
const server = await preview({ root, preview: { host: '127.0.0.1', port: PORT, strictPort: true, open: false }, logLevel: 'warn' });
const browser = await chromium.launch();
const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (const v of variants) {
    mkdirSync(path.join(out, v), { recursive: true });
    for (const scheme of ['dark', 'light']) for (const [size, viewport] of [['wide', { width: 1440, height: 900 }], ['narrow', { width: 620, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
      if (size === 'phone' && scheme === 'light') continue;
      const ctx = await browser.newContext({ viewport, colorScheme: scheme, reducedMotion: 'reduce', deviceScaleFactor: 2, ...(size === 'phone' ? { isMobile: true, hasTouch: true } : {}) });
      await ctx.addInitScript(() => localStorage.setItem('orbit.mapHintsHidden', 'true'));
      const page = await ctx.newPage();
      page.on('console', (m) => m.type() === 'error' && problems.push(`${v}: ${m.text()}`));
      page.on('pageerror', (e) => problems.push(`${v}: ${e.message}`));
      for (const set of sets) {
        if (size === 'phone' && set !== 'fleet') continue;
        await page.goto(`http://127.0.0.1:${PORT}/?fixtures=1&mapset=${set}&map=${v}`);
        const map = page.locator('.map-canvas canvas').first();
        if (size === 'phone') await page.locator('.m-tab[data-tab="map"]').click();
        else if (!(await map.isVisible().catch(() => false))) { await wait(700); await page.keyboard.press('Meta+g'); }
        await page.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
        await wait(1700); // the graph's messages come a moment after the chats
        const name = `${set}-${size}-${scheme}`;
        await page.screenshot({ path: path.join(out, v, `${name}.png`) });
        if (size !== 'wide' || set === 'few') continue;
        const p = await page.evaluate(() => window.__orbitMap.point(window.__orbitMap.idOf('release-lead')));
        await page.mouse.move(p.x + 20, p.y);
        await wait(500);
        await page.screenshot({ path: path.join(out, v, `${name}-hover.png`) });
        await page.mouse.move(2, 2);
        if (scheme === 'dark') {
          await page.mouse.click(p.x + 20, p.y);
          await wait(900);
          await page.screenshot({ path: path.join(out, v, `${name}-picked.png`) });
        }
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(problems.length ? problems.join('\n') : 'no console errors');
process.exit(0);
