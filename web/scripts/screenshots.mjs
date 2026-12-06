// Builds nothing: serves web/dist with `vite preview`, drives it with Playwright in fixtures mode,
// writes screenshots to web/screenshots/ and stops the server. Usage: npm run build && npm run shots
import { preview } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'screenshots');
mkdirSync(outDir, { recursive: true });

const PORT = 47811;
const server = await preview({ root, preview: { host: '127.0.0.1', port: PORT, strictPort: true, open: false }, logLevel: 'warn' });
const base = `http://127.0.0.1:${PORT}/?fixtures=1`;
const problems = [];
const browser = await chromium.launch();

async function newPage(opts) {
  // reduced motion: status dots stay steady (no blinking mid-shot)
  const ctx = await browser.newContext({ reducedMotion: 'reduce', ...opts });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(outDir, name) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const mapIdle = (page) => page.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy(), null, { timeout: 5000 });
const mapPoint = (page, name) => page.evaluate((k) => window.__orbitMap.point(window.__orbitMap.idOf(k) || k), name);
// working and needs-input dots blink; shoot in the bright half of both rhythms
const bright = (page) => page.waitForFunction(() => !document.body.classList.contains('blink-work') && !document.body.classList.contains('blink-needs'), null, { timeout: 3000, polling: 20 });
// Orbit.app: stub the native bridge; messages are just collected
const appBridge = () => {
  window.__posted = [];
  window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
};

try {
  for (const scheme of ['dark', 'light']) {
    const { ctx, page } = await newPage({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
    await page.goto(base);
    await page.waitForSelector('.map-canvas canvas');
    await mapIdle(page);
    await wait(900);
    await bright(page);
    await shot(page, `map-${scheme}.png`);

    if (scheme === 'dark') {
      // legend, counts strip and status bar: open / working / needs input / not running
      await bright(page);
      await page.screenshot({ path: path.join(outDir, 'status-legend-dark.png'), clip: { x: 0, y: 900 - 132, width: 1440, height: 132 } });

      // zoom into Atlas: the newest chats as chips (house = runs in the Space root), older ones as dots
      await page.click('.ml-region:has-text("Atlas")');
      await mapIdle(page);
      await wait(300);
      // hover an older chat: dots show their name on hover
      const older = await page.evaluate(() => window.__orbitMap.block('P:northwind/atlas').dots[2]);
      const q = await mapPoint(page, older);
      await page.mouse.move(q.x, q.y);
      await page.waitForSelector('.map-tip');
      await wait(200);
      await bright(page);
      await shot(page, 'map-zoomed-project.png');
      const p = await mapPoint(page, 'atlas-evals');
      await page.mouse.move(p.x, p.y);
      await page.waitForSelector('.map-tip:has-text("atlas-evals")');
      await page.mouse.click(p.x, p.y);
      await page.waitForSelector('.map-card');
      await page.mouse.move(5, 300);
      await wait(300);
      await shot(page, 'map-card-dark.png');
      await page.keyboard.press('Escape');

      // sidebar: projects list every chat; the house mark = runs in the Space root
      await page.click('.row-agent:has-text("atlas-evals")');
      await page.waitForSelector('.xterm-rows');
      await wait(700);
      await shot(page, 'sidebar-projects-dark.png');
      await shot(page, 'desktop-dark.png');

      // Move to project quick pick
      await page.click('.row-agent:has-text("slack-digest")', { button: 'right' });
      await page.click('.cm-item:has-text("Move to Project")');
      await page.waitForSelector('.quick-pick');
      await wait(150);
      await shot(page, 'move-to-project-dark.png');
      await page.keyboard.press('Escape');

      // Claude account per Space: Northwind has its own account, signed out (amber chip)
      const head = { x: 0, y: 30, width: 420, height: 130 };
      await page.mouse.move(700, 600);
      await page.screenshot({ path: path.join(outDir, 'account-chip-signed-out-dark.png'), clip: head });
      await page.click('.space-menu-btn');
      await page.click('.cm-item:has-text("Claude Account")');
      await page.waitForSelector('.acct-dialog');
      await page.hover('.acct-new');
      await wait(150);
      await shot(page, 'account-dialog-dark.png');
      await page.keyboard.press('Escape');
      // sign in: choose → browser + code → done; the chip refreshes
      await page.click('.space-meta .acct-chip');
      await page.waitForSelector('.sign-in');
      await page.fill('.si-email', 'me@northwind.example');
      await wait(100);
      await shot(page, 'sign-in-dark.png');
      await page.click('.si-start');
      await page.waitForSelector('.si-code input', { timeout: 5000 });
      await page.fill('.si-code input', 'Xk2-fixture-code');
      await wait(100);
      await shot(page, 'sign-in-waiting-dark.png');
      await page.click('.si-code button[type="submit"]');
      await page.waitForSelector('.si-done', { timeout: 5000 });
      await shot(page, 'sign-in-done-dark.png');
      await page.waitForSelector('.sign-in', { state: 'detached', timeout: 5000 });
      await page.screenshot({ path: path.join(outDir, 'account-chip-dark.png'), clip: head });

      // new chat form with the Run in control
      await page.hover('.row-project:has-text("Atlas")');
      await page.click('.row-project:has-text("Atlas") .row-action');
      await page.fill('.new-form input', 'reminders-tool-followup');
      await page.fill('.new-form textarea', 'Add confirmation copy for the alerts tool');
      await page.hover('.run-in button:has-text("northwind/atlas/")');
      await wait(150);
      await shot(page, 'new-chat-runin-dark.png');
      await page.keyboard.press('Escape');

      // palette with route suggestions
      await page.keyboard.press('Meta+k');
      await page.waitForSelector('.pal-input');
      await page.keyboard.type('fix the flaky sort test on the ledger CI', { delay: 5 });
      await page.waitForSelector('.pal-item.route.top', { timeout: 5000 });
      await page.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
      await wait(200);
      await shot(page, 'palette-route-dark.png');
      // Enter = jump: opens ledger-flaky-tests and types the text without submitting
      await page.keyboard.press('Enter');
      await page.waitForSelector('.tab.active:has-text("ledger-flaky-tests")', { timeout: 4000 });
      await wait(1200);
      await shot(page, 'palette-jump-dark.png');

      // split: open a second chat to the side
      await page.click('.row-agent:has-text("ledger-perf")', { modifiers: ['Alt'] });
      await wait(800);
      await shot(page, 'desktop-split-dark.png');

      // live elsewhere panel
      await page.click('.row-agent:has-text("ledger-filters")');
      await wait(300);
      await shot(page, 'panel-live-elsewhere-dark.png');

      // trust dialog: create a chat inside the untrusted "blog" folder (Personal)
      await page.click('.ab-space[title^="Personal"]');
      await wait(200);
      await page.hover('.row-project:has-text("blog")');
      await page.click('.row-project:has-text("blog") .row-action');
      await page.fill('.new-form input', 'blog-outline');
      await page.click('.run-in button:has-text("projects/blog/")');
      await page.press('.new-form input', 'Enter');
      await page.waitForSelector('.modal', { timeout: 3000 });
      await shot(page, 'trust-dialog-dark.png');
      await page.click('.modal .btn.primary');
      await page.waitForSelector('.tab.active:has-text("blog-outline")', { timeout: 4000 });
      await wait(600);
      await shot(page, 'after-trust-dark.png');

      // remote panel
      await page.click('.ab-item[title^="Remote"]');
      await page.click('.switch');
      await wait(400);
      await shot(page, 'remote-dark.png');

      // dormant panel
      await page.click('.ab-space[title^="Research"]');
      await page.click('.row-agent:has-text("proposal-budget")');
      await wait(300);
      await shot(page, 'panel-dormant-dark.png');
    } else {
      await page.click('.row-agent:has-text("atlas-evals")');
      await page.waitForSelector('.xterm-rows');
      await wait(700);
      await shot(page, 'desktop-light.png');
      await page.keyboard.press('Meta+k');
      await page.keyboard.type('add pagination to the logs search tool', { delay: 5 });
      await page.waitForSelector('.pal-item.route.top', { timeout: 5000 });
      await page.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
      await shot(page, 'palette-route-light.png');
      await page.keyboard.press('Escape');
      // Claude account: amber chip, the account dialog, and the browser sign-in waiting for a code
      await page.mouse.move(700, 600);
      await page.screenshot({ path: path.join(outDir, 'account-chip-signed-out-light.png'), clip: { x: 0, y: 30, width: 420, height: 130 } });
      await page.click('.space-menu-btn');
      await page.click('.cm-item:has-text("Claude Account")');
      await page.waitForSelector('.acct-dialog');
      await wait(150);
      await shot(page, 'account-dialog-light.png');
      await page.keyboard.press('Escape');
      await page.click('.space-meta .acct-chip');
      await page.click('.si-start');
      await page.waitForSelector('.si-code input', { timeout: 5000 });
      await wait(100);
      await shot(page, 'sign-in-waiting-light.png');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.sign-in', { state: 'detached' });
    }
    await ctx.close();
  }

  // Orbit.app: entering a Space (the native side reports progress through orbitApp.spaceEvent)
  {
    const { ctx, page } = await newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(appBridge);
    await page.goto(base);
    await page.waitForSelector('.map-canvas canvas');
    await mapIdle(page);
    await page.click('.ab-space[data-space="personal"]');
    await page.click('.sw-enter');
    await page.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'personal', phase: 'entering', message: 'Opening Chrome and VS Code on a new desktop' }));
    await page.mouse.move(700, 600);
    await wait(900);
    await bright(page);
    await shot(page, 'space-enter-dark.png');
    await ctx.close();
  }

  // Orbit.app palette panel (⌥Space): /?palette=1 in a 680×440 transparent panel
  for (const scheme of ['dark', 'light']) {
    const { ctx, page } = await newPage({ viewport: { width: 680, height: 440 }, colorScheme: scheme, deviceScaleFactor: 2 });
    await ctx.addInitScript(appBridge);
    await page.goto(`${base}&palette=1`);
    await page.waitForSelector('.palette.panel .pal-input:not([disabled])');
    if (scheme === 'dark') {
      await page.keyboard.type('fix the flaky sort test on the ledger CI', { delay: 5 });
      await page.waitForSelector('.pal-item.route.top', { timeout: 5000 });
      await page.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
    }
    await wait(250);
    await page.screenshot({ path: path.join(outDir, `palette-panel-${scheme}.png`), omitBackground: true });
    await ctx.close();
  }

  // mobile
  const { ctx, page } = await newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  });
  await page.goto(base);
  await page.waitForSelector('.m-screen');
  await shot(page, 'mobile-home.png');
  await page.click('.m-row:has(.m-space-badge):has-text("Northwind")');
  await wait(200);
  await shot(page, 'mobile-space.png');
  await page.click('.m-row:has-text("atlas-evals")');
  await page.waitForSelector('.c-chat .c-user');
  await wait(400);
  await shot(page, 'mobile-agent.png');
  // the composer: a pending bubble until the transcript has the message
  await page.fill('.c-text', 'yes, deploy it');
  await page.click('.c-send');
  await wait(400);
  await shot(page, 'mobile-agent-after-send.png');
  await page.click('.m-seg-btn:has-text("Terminal")');
  await page.waitForSelector('.xterm-rows');
  await wait(700);
  await shot(page, 'mobile-agent-terminal.png');
  // map: tap a region to zoom, tap a chat for the sheet
  await page.click('.m-back');
  await page.click('.m-mode:has-text("Map")');
  await page.waitForSelector('.map-view.mobile .map-canvas canvas');
  await mapIdle(page);
  await wait(300);
  await shot(page, 'mobile-map.png');
  const r = await page.evaluate(() => window.__orbitMap.rect('P:northwind/atlas'));
  await page.touchscreen.tap(r.x2 - 4, r.y2 - 4);
  await mapIdle(page);
  const c = await mapPoint(page, 'atlas-evals');
  await page.touchscreen.tap(c.x, c.y);
  await page.waitForSelector('.map-card.sheet');
  await wait(300);
  await shot(page, 'mobile-map-card.png');
  await ctx.close();
} catch (e) {
  problems.push(`[script] ${e.stack || e.message}`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}

console.log(problems.length ? `Problems:\n${problems.join('\n')}` : 'No console errors.');
console.log(`Screenshots in ${outDir}`);
process.exit(problems.some((p) => p.startsWith('[script]') || p.startsWith('[pageerror]')) ? 1 : 0);
