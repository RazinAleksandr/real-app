// The Microsoft Store listing's pictures, from the sample world only (?fixtures=1&demo=simple as Real for Windows):
//
//   cd web && npm run build && cd .. && node windows/store/screenshots.mjs --out <folder outside the repository>
//
// 1-chat … 6-light: PNG, 3840 × 2160 (the Store takes 1366 × 768 to 3840 × 2160); logo-300: the app tile icon. Run it on
// Windows, where the page has Windows' fonts and keys: the `windows` workflow does when it is started by hand, and keeps
// them as the Real-store-pictures artifact. Captions are in windows/store/listing.
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = process.argv.indexOf('--out');
if (at < 0 || !process.argv[at + 1]) throw new Error('say where the pictures go: --out <folder>');
const out = path.resolve(process.argv[at + 1]);
if (!path.relative(root, out).startsWith('..') && !path.isAbsolute(path.relative(root, out))) throw new Error('--out must be outside the repository');
await mkdir(out, { recursive: true });

const web = createRequire(path.join(root, 'web', 'package.json'));
const { chromium } = web('playwright');
const { preview } = await import(pathToFileURL(web.resolve('vite')).href);
const server = await preview({ root: path.join(root, 'web'), preview: { host: '127.0.0.1', port: 47814, strictPort: true }, logLevel: 'warn' });
const browser = await chromium.launch();

async function open(theme) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3, colorScheme: theme, reducedMotion: 'reduce', locale: 'en-US' });
  await ctx.addInitScript((t) => {
    localStorage.setItem('orbit.theme', JSON.stringify(t));
    localStorage.setItem('orbit.settings', JSON.stringify({ showGuide: false }));
    localStorage.setItem('orbit.gettingStartedFixtures', JSON.stringify({ view: 'closed', done: [], collapsed: false }));
    // the marks of the sample world, which Real with its own server does not have
    addEventListener('DOMContentLoaded', () => {
      document.head.append(Object.assign(document.createElement('style'), { textContent: '.sb-fixtures, .map-view .tag-warn { display: none !important; }' }));
    });
  }, theme);
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:47814/?fixtures=1&demo=simple&host=windows');
  await page.waitForSelector('.row-agent:has-text("dark-mode")');
  return page;
}
const chat = async (page, name) => {
  await page.click(`.row-agent:has-text("${name}")`);
  await page.waitForFunction(() => [...document.querySelectorAll('.xterm-rows')].some((r) => r.textContent.trim().length > 40));
};
const shot = async (page, name) => {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(900); // fonts, the map, a tooltip going away
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(`${name}.png`);
};

try {
  const page = await open('dark');
  await chat(page, 'dark-mode');
  await shot(page, '1-chat');
  await page.keyboard.press('ControlOrMeta+g');
  await page.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
  await shot(page, '2-map');
  await page.click('.brand');
  await page.waitForSelector('.home-card');
  await shot(page, '3-home');

  const two = await open('dark');
  await chat(two, 'write-tests');
  await chat(two, 'dark-mode');
  await two.keyboard.press('ControlOrMeta+Backslash'); // the chat on screen goes to the right
  await two.waitForFunction(() => document.querySelectorAll('.xterm-rows').length >= 2);
  await shot(two, '4-side-by-side');
  await two.keyboard.press('ControlOrMeta+k');
  await two.keyboard.type('login');
  await shot(two, '5-palette');

  const light = await open('light');
  await chat(light, 'dark-mode');
  await shot(light, '6-light');

  const icon = await browser.newPage({ viewport: { width: 300, height: 300 } });
  const png = (await readFile(path.join(root, 'site', 'static', 'media', 'app-icon-512.png'))).toString('base64');
  await icon.setContent(`<body style="margin:0"><img style="display:block;width:300px;height:300px" src="data:image/png;base64,${png}">`);
  await icon.waitForFunction(() => document.images[0].complete);
  await icon.screenshot({ path: path.join(out, 'logo-300.png'), omitBackground: true });
  console.log('logo-300.png');
} finally {
  await browser.close();
  await server.close();
}
