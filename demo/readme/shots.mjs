// The windows in the READMEs' pictures: pieces of Real's web UI on sample data, dark and light, into demo/assets/readme/shots/.
//   node demo/readme/shots.mjs <url of a built web UI>       then: node demo/readme/make.mjs
// The UI is the released version's; its small sample world (?demo=simple) must have the note "On the way home". 0.9.1 had
// no notes there, so for it they were copied from web/src/fixtures.js of the next version. The iPhone's screen is the
// website's (site/static/media/home/ios-needs-680.webp). Needs web/node_modules (Playwright) and cwebp.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(repo, 'demo', 'assets', 'readme', 'shots');
const { chromium } = createRequire(path.join(repo, 'web', 'package.json'))('playwright');
const url = process.argv[2] || 'http://127.0.0.1:47830/';
const STILL = '*,*::before,*::after{animation-duration:.001s!important;animation-iteration-count:1!important;transition:none!important;caret-color:transparent!important}';

const b = await chromium.launch();
for (const theme of ['dark', 'light']) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2.5 });
  await c.addInitScript((t) => localStorage.setItem('orbit.theme', JSON.stringify(t)), theme);
  const p = await c.newPage();
  await p.clock.install({ time: new Date(2026, 11, 15, 18, 54) });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name, x, y, width, height) => {
    const png = path.join(out, `${name}-${theme}.png`);
    await p.screenshot({ path: png, clip: { x, y, width, height } });
    execFileSync('cwebp', ['-quiet', '-q', '90', '-m', '6', png, '-o', png.replace('.png', '.webp')]);
    await rm(png);
  };
  const enter = async () => { await p.locator('button:has-text("Enter")').first().click(); await wait(2500); };
  await p.goto(`${url}?fixtures=1&demo=simple`);
  await wait(1500);
  await p.addStyleTag({ content: STILL });
  await p.keyboard.press('Meta+g');
  await wait(900);
  await shot('map', 398, 136, 812, 346);
  await p.keyboard.press('Meta+k');
  await wait(400);
  await p.keyboard.type('people get logged out');
  await wait(1800);
  const pal = await p.locator('.palette').boundingBox();
  await shot('task', pal.x, pal.y, pal.width, pal.height);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  await p.getByText('dark-mode').first().dblclick();
  await wait(2000);
  await shot('chat', 338, 32, 620, 400);
  await p.keyboard.press('Meta+j');
  await wait(1200);
  await p.getByText('On the way home').first().click();
  await wait(1200);
  const note = await p.locator('.journal-panel').boundingBox();
  await shot('note', note.x, note.y, note.width, 420);
  await enter();
  await shot('acme', 48, 32, 290, 330);
  await p.locator('[title^="Side project"], [aria-label^="Side project"]').first().click();
  await wait(900);
  await enter();
  await shot('side', 48, 32, 290, 330);
  await c.close();
}
await b.close();
