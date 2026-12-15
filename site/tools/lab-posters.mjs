// Real Lab's posters: pictures of the embedded app (/lab/app/, the real web UI on its sample data) in exactly the state
// the page shows live, so the poster and the live window match. Sample data only.
//   node site/build.mjs && node site/tools/lab-posters.mjs && node site/build.mjs
// (build first: the script opens the built /lab/?poster=1, where src/lab/lab.js stages one copy at its virtual size;
// build again after: it copies the posters and puts their ring geometry, posters.json, into the page).
//   --only hero,narrow,duo,tile,keys   → some of them;  --q 84   → WebP quality (default 82)
// Needs web/node_modules (Playwright, linked from a checkout that has it) and cwebp (brew install webp).
// Writes site/static/media/lab/*.webp and posters.json. Commit the results: the Pages build only copies them.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const dist = path.join(repo, 'site', 'dist');
const out = path.join(repo, 'site', 'static', 'media', 'lab');
const tmp = path.join(repo, 'site', '.media-tmp', 'lab');
const argOf = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const ONLY = argOf('only') ? argOf('only').split(',') : null;
const Q = Number(argOf('q') || 82);
const log = (...a) => console.log('[lab-posters]', ...a);

if (!existsSync(path.join(dist, 'lab', 'app', 'index.html'))) throw new Error('site/dist/lab/app/ is missing: node site/build.mjs first (it needs web/node_modules)');
const req = createRequire(path.join(repo, 'web', 'package.json'));
const { chromium } = req('playwright');
await mkdir(out, { recursive: true });
await mkdir(tmp, { recursive: true });

// What to make: the kind (lab.js stages it), the screen, the crop (in CSS px) and the widths of the WebP files.
const DESK = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const TEL = { width: 390, height: 740 }; // the phone in front of the window: the page under the browser's address
const DUO = { width: 1104, height: 672 }; // the Mac beside the phone: its sidebar and dark-mode's tab
const JOBS = [
  { kind: 'hero-mac', group: 'hero', view: DESK, widths: [1280, 2560], ring: 'mac' },
  { kind: 'hero-mac-answered', group: 'hero', view: DESK, widths: [1280, 2560] },
  { kind: 'hero-mac-done', group: 'hero', view: DESK, widths: [1280, 2560] },
  { kind: 'hero-win', group: 'hero', view: DESK, widths: [1280, 2560], win: true, ring: 'win' },
  { kind: 'hero-win-answered', group: 'hero', view: DESK, widths: [1280, 2560], win: true },
  { kind: 'hero-win-done', group: 'hero', view: DESK, widths: [1280, 2560], win: true },
  { kind: 'narrow-home', group: 'narrow', view: PHONE, widths: [390, 780, 1170], scale: 3, ring: 'narrow' },
  { kind: 'narrow-answered', group: 'narrow', view: PHONE, widths: [390, 780, 1170], scale: 3 },
  { kind: 'narrow-done', group: 'narrow', view: PHONE, widths: [390, 780, 1170], scale: 3 },
  { kind: 'duo-mac', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-working1', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-working2', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-done1', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-done2', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'tile-phone', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'tile-phone-answered1', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'tile-phone-answered2', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'tile-phone-done1', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'tile-phone-done2', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'keys-find', group: 'keys', view: DESK, widths: [1280], crop: { x: 176, y: 0, width: 928, height: 580 } },
  // ⇧⌘J for real: words selected in dark-mode's terminal, and the note they become
  { kind: 'keys-note', group: 'keys', view: DESK, widths: [928, 1856], crop: { x: 338, y: 32, width: 942, height: 589 }, note: { line: 'Added a toggle next to the profile menu', title: 'Where the toggle is', text: 'Tell the docs writer before the release.' } },
];

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json', '.ico': 'image/x-icon', '.png': 'image/png', '.mp4': 'video/mp4' };
const server = createServer(async (request, response) => {
  try {
    let p = path.join(dist, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (!p.startsWith(dist)) throw new Error('outside');
    if ((await stat(p)).isDirectory()) p = path.join(p, 'index.html');
    response.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    response.end(await readFile(p));
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const origin = `http://127.0.0.1:${server.address().port}`;

function webp(src, dest, width, height) {
  const r = spawnSync('cwebp', ['-quiet', '-mt', '-m', '6', '-q', String(Q), '-resize', String(width), String(height), src, '-o', dest], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.error) throw new Error(`cwebp: ${r.error.message} (brew install webp)`);
  if (r.status !== 0) throw new Error(`cwebp failed on ${path.basename(dest)}`);
}

const geometry = existsSync(path.join(out, 'posters.json')) ? JSON.parse(await readFile(path.join(out, 'posters.json'), 'utf8')) : {};
const browser = await chromium.launch();
try {
  for (const job of JOBS.filter((j) => !ONLY || ONLY.includes(j.group))) {
    const scale = job.scale || 2;
    const ctx = await browser.newContext({ viewport: job.view, deviceScaleFactor: scale, colorScheme: 'dark', locale: 'en-US', reducedMotion: 'reduce' });
    // 9:41 on the same day as the site's other screenshots; the app's own clock runs on from there
    await ctx.clock.install({ time: new Date('2026-12-05T09:41:00') });
    if (job.win) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' }));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${origin}/lab/?poster=1`);
    await page.waitForFunction(() => typeof window.__labPoster === 'function');
    const r = await page.evaluate((k) => window.__labPoster(k), job.kind);
    if (r.tap) {
      await page.mouse.click(r.tap.x, r.tap.y);
      await page.waitForTimeout(job.kind.includes('done') ? 3200 : 900);
      if (job.kind.includes('done')) {
        await page.evaluate(() => document.querySelector('iframe').contentWindow.__orbitFixtureFinish('dark-mode'));
        await page.waitForTimeout(2200);
      }
      await page.evaluate(() => {
        for (const el of document.querySelector('iframe').contentDocument.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(300);
    }
    if (job.note) {
      const at = await page.evaluate((line) => {
        const doc = document.querySelector('iframe').contentDocument;
        const row = [...doc.querySelectorAll('.xterm-rows > div')].find((el) => el.textContent.includes(line));
        const r = row.getBoundingClientRect();
        const cell = doc.querySelector('.xterm-screen').getBoundingClientRect().width / Math.max(...[...doc.querySelectorAll('.xterm-rows > div')].map((el) => el.textContent.length));
        const from = row.textContent.indexOf(line);
        return { y: r.top + r.height / 2, x: r.left, cell, from, to: from + line.length };
      }, job.note.line);
      await page.mouse.dblclick(at.x + (at.from + 1) * at.cell, at.y);
      await page.mouse.move(at.x + (at.from + 0.1) * at.cell, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + (at.to + 0.2) * at.cell, at.y, { steps: 12 });
      await page.mouse.up();
      await page.keyboard.press('Meta+Shift+KeyJ');
      await page.waitForTimeout(900);
      const app = page.frameLocator('iframe');
      await app.getByPlaceholder('Title').click();
      await page.keyboard.type(job.note.title);
      await app.getByPlaceholder(/Why keep this/).click();
      await page.keyboard.type(job.note.text);
      await page.waitForTimeout(700);
    }
    if (errors.length) throw new Error(`${job.kind}: ${errors[0]}`);
    const crop = job.crop || { x: 0, y: 0, ...job.view };
    const png = path.join(tmp, `${job.kind}.png`);
    await page.screenshot({ path: png, clip: crop });
    await ctx.close();
    const sizes = [];
    for (const w of job.widths) {
      const file = path.join(out, `${job.kind}-${w}.webp`);
      webp(png, file, w, Math.round((crop.height * w) / crop.width));
      sizes.push(`${w}: ${((await stat(file)).size / 1024).toFixed(0)} KB`);
    }
    if (job.ring && r.ring) geometry[job.ring] = { ring: r.ring };
    log(job.kind, sizes.join(', '), r.ring ? `ring ${JSON.stringify(r.ring)}` : '');
  }
  await writeFile(path.join(out, 'posters.json'), `${JSON.stringify(geometry, null, 1)}\n`);
} finally {
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
log(`wrote ${path.relative(process.cwd(), out)}/ (then: node site/build.mjs)`);
