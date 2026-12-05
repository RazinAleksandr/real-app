// Regenerates every picture and clip of the website from the real UI in fixtures mode (fake data only):
//   node site/tools/make-media.mjs            → uses demo/out/real-guide-30s-en-clean.mp4 if it exists
//   node site/tools/make-media.mjs --record   → renders that video first (node demo/record.mjs --lang en --clean)
// Needs web/dist (cd web && npm run build), web/node_modules (Playwright), ffmpeg and python3 with Pillow.
// Writes site/static/media/* and site/static/{og.png,apple-touch-icon.png,favicon.ico,icon.svg}. Commit the results:
// the Pages build only copies them.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const web = path.join(repo, 'web');
const out = path.join(repo, 'site', 'static');
const media = path.join(out, 'media');
const tmp = path.join(repo, 'site', '.media-tmp');
const req = createRequire(path.join(web, 'package.json'));
const { chromium } = req('playwright');
const { preview } = await import(req.resolve('vite'));
const log = (...a) => console.log('[media]', ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 6).join(' ')}… failed (${r.status})`);
}
// Pillow: PNG → WebP at the given widths (name-<w>.webp), or one file when widths is empty.
function webp(src, dest, widths = [], quality = 82) {
  run('python3', ['-c', `
import sys
from PIL import Image
src, dest, q = sys.argv[1], sys.argv[2], int(sys.argv[3])
ws = [int(x) for x in sys.argv[4:]]
im = Image.open(src).convert('RGB')
if not ws:
    im.save(dest + '.webp', 'WEBP', quality=q, method=6)
for w in ws:
    h = round(im.height * w / im.width)
    im.resize((w, h), Image.LANCZOS).save(f'{dest}-{w}.webp', 'WEBP', quality=q, method=6)
`, src, dest, String(quality), ...widths.map(String)]);
}

await mkdir(media, { recursive: true });
await mkdir(tmp, { recursive: true });
if (!existsSync(path.join(web, 'dist', 'index.html'))) throw new Error('web/dist is missing: cd web && npm run build');

// ------------------------------------------------------------------ clips from the captionless video guide
const clean = path.join(repo, 'demo', 'out', 'real-guide-30s-en-clean.mp4');
if (process.argv.includes('--record') || !existsSync(clean)) {
  log('rendering the captionless guide (about a minute)');
  run('node', [path.join(repo, 'demo', 'record.mjs'), '--lang', 'en', '--clean']);
}
// The stage's mock Mac screen sits at 160,172 and is 1600×1000 in the 1920×1200 frame (demo/stage.css #screen).
const CROP = 'crop=1600:1000:160:172,scale=1280:800:flags=lanczos';
const CLIPS = [
  // name, from, to (s), poster at (s, inside the clip)
  ['map', 3.45, 7.9, 3.2],
  ['session', 8.0, 12.9, 4.2],
  ['palette', 13.0, 19.6, 3.5],
  ['space', 19.8, 24.7, 3.4],
];
for (const [name, a, b, p] of CLIPS) {
  const d = (b - a).toFixed(2);
  run('ffmpeg', [
    '-y', '-loglevel', 'error', '-ss', String(a), '-t', d, '-i', clean,
    '-vf', `${CROP},fade=t=in:st=0:d=0.25,fade=t=out:st=${(b - a - 0.3).toFixed(2)}:d=0.3`,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart', '-an', path.join(media, `${name}.mp4`),
  ]);
  const png = path.join(tmp, `${name}.png`);
  run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(a + p), '-i', clean, '-vf', CROP, '-frames:v', '1', png]);
  webp(png, path.join(media, name), [], 80);
  log(`clip ${name}.mp4 + poster`);
}

// posters of the 30-second guide (the demo dialog plays web/public/demo/real-guide-30s-<lang>.mp4): its title card
for (const lang of ['en', 'ru']) {
  const png = path.join(tmp, `guide-${lang}.png`);
  run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.8', '-i', path.join(web, 'public', 'demo', `real-guide-30s-${lang}.mp4`), '-vf', 'scale=1280:800:flags=lanczos', '-frames:v', '1', png]);
  webp(png, path.join(media, `guide-${lang}`), [], 80);
}
log('guide posters');

// ------------------------------------------------------------------ screenshots of the real UI (fixtures, demo world)
const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
const port = server.httpServer.address().port;
const URL = `http://127.0.0.1:${port}/?fixtures=1&demo=simple`;
const browser = await chromium.launch();
// Website shots hide the demo-data markers and the Map's key hints card.
const HIDE = '.sb-fixtures, .map-hints, .tag-warn { display: none !important; }';
async function context(opts) {
  const c = await browser.newContext({ colorScheme: 'dark', locale: 'en-US', ...opts });
  await c.addInitScript(() => localStorage.setItem('orbit.groups@home', JSON.stringify([{ tabs: ['map'], active: 'map' }])));
  return c;
}
const hero = {};
try {
  // the whole window with the Map: hero image (2880×1800) and, cropped, the OG card
  {
    const c = await context({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await c.newPage();
    await page.goto(URL);
    await page.addStyleTag({ content: HIDE });
    await page.waitForSelector('.map-view');
    await wait(2500);
    // where the status dots of the working and the needs-input chats are, so the page can pulse over them
    await page.waitForFunction(() => window.__orbitMap && window.__orbitMap.idOf('dark-mode'));
    hero.dots = await page.evaluate(() => {
      const m = window.__orbitMap;
      const res = {};
      for (const [k, name] of [['working', 'onboarding-flow'], ['needs', 'dark-mode']]) {
        const id = m.idOf(name);
        const p = m.point(`d:${id}`) || m.point(id);
        if (p) res[k] = { x: +((100 * p.x) / 1440).toFixed(2), y: +((100 * p.y) / 900).toFixed(2) };
      }
      return res;
    });
    await page.screenshot({ path: path.join(tmp, 'hero.png') });
    // account dialog
    await page.click('.space-menu-btn');
    await page.click('.context-menu >> text=Claude Account…');
    const dlg = await page.waitForSelector('.modal');
    await wait(400);
    const box = await dlg.boundingBox();
    await page.screenshot({ path: path.join(tmp, 'account.png'), clip: { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 } });
    await page.keyboard.press('Escape');
    await c.close();
  }
  // phone
  {
    const c = await context({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const page = await c.newPage();
    await page.goto(URL);
    await page.addStyleTag({ content: HIDE });
    await wait(2500);
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('body *'))
        if (el.childElementCount === 0 && el.textContent.includes(' · fixtures')) el.textContent = el.textContent.replace(' · fixtures', '');
    });
    await page.screenshot({ path: path.join(tmp, 'phone.png') });
    await c.close();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
webp(path.join(tmp, 'hero.png'), path.join(media, 'hero'), [720, 1440, 2880], 84);
webp(path.join(tmp, 'account.png'), path.join(media, 'account'), [], 86);
webp(path.join(tmp, 'phone.png'), path.join(media, 'phone'), [], 84);
await writeFile(path.join(media, 'hero.json'), JSON.stringify(hero, null, 1) + '\n');
log('screenshots: hero, account, phone');

// ------------------------------------------------------------------ icons and the share card
const appIcon = path.join(repo, 'app', 'Resources', 'AppIcon.png');
run('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA')
im.resize((180, 180), Image.LANCZOS).save(sys.argv[2] + '/apple-touch-icon.png', optimize=True)
im.resize((512, 512), Image.LANCZOS).save(sys.argv[2] + '/media/app-icon-512.png', optimize=True)
im.save(sys.argv[2] + '/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
`, appIcon, out]);
await copyFile(path.join(web, 'public', 'icon.svg'), path.join(out, 'icon.svg'));
{
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const img = (f) => `file://${f}`;
  await page.setContent(`<!doctype html><html><head><style>
    html,body{margin:0;width:1200px;height:630px;overflow:hidden;background:#0a0b0e;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display",sans-serif;color:#f2f4f7}
    .glow{position:absolute;inset:0;background:radial-gradient(60% 80% at 85% 60%,rgba(59,155,255,.30),transparent 60%),radial-gradient(50% 60% at 10% 0%,rgba(255,255,255,.06),transparent 70%)}
    .t{position:absolute;left:72px;top:96px;width:520px}
    .brand{display:flex;align-items:center;gap:18px;font-size:44px;font-weight:700;letter-spacing:-.02em}
    .brand img{width:76px;height:76px}
    h1{margin:44px 0 0;font-size:62px;line-height:1.04;font-weight:700;letter-spacing:-.035em}
    h1 span{color:#8fc5ff}
    p{margin:26px 0 0;font-size:24px;color:#a3abb6}
    .shot{position:absolute;left:640px;top:110px;width:820px;border-radius:14px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 30px 80px rgba(0,0,0,.6)}
  </style></head><body><div class="glow"></div>
    <img class="shot" src="${img(path.join(tmp, 'hero.png'))}">
    <div class="t"><div class="brand"><img src="${img(appIcon)}">Real</div>
    <h1>All your Claude Code agents. <span>One place.</span></h1><p>Native macOS app · runs on your Mac</p></div>
  </body></html>`);
  await wait(500);
  await page.screenshot({ path: path.join(out, 'og.png') });
  await b.close();
}
log('icons + og.png');
await rm(tmp, { recursive: true, force: true });
log('done');
