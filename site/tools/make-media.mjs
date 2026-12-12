// Regenerates the pictures and clips of the website from the real UI in fixtures mode (fake data only):
//   node site/tools/make-media.mjs                       → everything
//   node site/tools/make-media.mjs --only phone,icons    → some parts: clips, shots, ajournal, phone, icons, readme, iphone
//   node site/tools/make-media.mjs --only iphone --shots <dir>   → the iPhone app's screens for /iphone/, from the plain
//     screens of ios/AppStore/screenshots.mjs (<its out>/raw, default ~/.config/real/appstore/screenshots/raw)
//   node site/tools/make-media.mjs --web ../real-deploy/web   → screenshots from another checkout's web build
//   node site/tools/make-media.mjs --record              → re-render the captionless guide first
// Needs a built web (cd web && npm run build), its node_modules (Playwright, Vite), ffmpeg and python3 with Pillow.
// Writes site/static/media/*, site/static/readme/demo-*.webp and site/static/{og.png,social-preview.png,apple-touch-icon.png,favicon.ico,
// icon.svg}. Commit the results:
// the Pages build only copies them.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const argOf = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const web = path.resolve(argOf('web') || path.join(repo, 'web'));
const ONLY = argOf('only') ? new Set(argOf('only').split(',')) : null;
const part = (p) => !ONLY || ONLY.has(p);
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
// Pillow: PNG → WebP at the given widths (name-<w>.webp), or one file (name.webp, optionally resized to `one`).
function webp(src, dest, widths = [], quality = 82, one = 0) {
  run('python3', ['-c', `
import sys
from PIL import Image
src, dest, q, one = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
ws = [int(x) for x in sys.argv[5:]]
im = Image.open(src).convert('RGB')
if not ws:
    if one: im = im.resize((one, round(im.height * one / im.width)), Image.LANCZOS)
    im.save(dest + '.webp', 'WEBP', quality=q, method=6)
for w in ws:
    h = round(im.height * w / im.width)
    im.resize((w, h), Image.LANCZOS).save(f'{dest}-{w}.webp', 'WEBP', quality=q, method=6)
`, src, dest, String(quality), String(one), ...widths.map(String)]);
}

await mkdir(media, { recursive: true });
await mkdir(tmp, { recursive: true });
if (['clips', 'shots', 'phone', 'ajournal', 'icons', 'readme'].some(part) && !existsSync(path.join(web, 'dist', 'index.html'))) throw new Error(`${web}/dist is missing: npm run build there`);

// ------------------------------------------------------------------ clips from the captionless video guide
if (part('clips')) {
  const clean = path.join(repo, 'demo', 'out', 'real-guide-en-clean.mp4');
  if (process.argv.includes('--record') || !existsSync(clean)) {
    log('rendering the captionless guide (about a minute)');
    run('node', [path.join(repo, 'demo', 'record.mjs'), '--lang', 'en', '--clean']);
  }
  // The stage's mock Mac screen sits at 160,172 and is 1600×1000 in the 1920×1200 frame (demo/stage.css #screen).
  const CROP = 'crop=1600:1000:160:172,scale=1280:800:flags=lanczos';
  // name, from, to, poster at: the guide's story seconds (demo/timeline.js), turned into seconds of the video
  const { CLIPS, video } = await import(path.join(repo, 'demo', 'timeline.js'));
  for (const [name, a, b, p] of CLIPS.map(([n, sa, sb, sp]) => [n, video(sa), video(sb), video(sp) - video(sa)])) {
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
  // posters of the video guide (the demo dialog plays web/public/demo/real-guide-<lang>.mp4): its title card
  for (const lang of ['en', 'ru']) {
    const png = path.join(tmp, `guide-${lang}.png`);
    run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.8', '-i', path.join(repo, 'web', 'public', 'demo', `real-guide-${lang}.mp4`), '-vf', 'scale=1280:800:flags=lanczos', '-frames:v', '1', png]);
    webp(png, path.join(media, `guide-${lang}`), [], 80);
  }
  log('guide posters');
}

// ------------------------------------------------------------------ screenshots of the real UI (fixtures, demo world)
if (part('shots') || part('phone') || part('ajournal')) {
  const server = await preview({ root: web, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' });
  const port = server.httpServer.address().port;
  const APP = `http://127.0.0.1:${port}/?fixtures=1&demo=simple`;
  const browser = await chromium.launch();
  // Website shots hide the demo-data markers and the Map's key hints card.
  const HIDE = '.sb-fixtures, .map-hints, .tag-warn { display: none !important; }';
  const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
  async function context(opts) {
    const c = await browser.newContext({ colorScheme: 'dark', locale: 'en-US', ...opts });
    await c.clock.install({ time: new Date('2026-12-05T09:41:00') }); // the same 9:41 as the lock screen on the page
    await c.addInitScript(() => localStorage.setItem('orbit.groups@home', JSON.stringify([{ tabs: ['map'], active: 'map' }])));
    return c;
  }
  // texts that only exist because of the demo data
  const scrub = (page) =>
    page.evaluate(() => {
      for (const el of document.querySelectorAll('body *')) {
        if (el.childElementCount) continue;
        if (el.textContent.includes(' · fixtures')) el.textContent = el.textContent.replace(' · fixtures', '');
        if (el.textContent.startsWith('Fixtures mode')) el.style.display = 'none';
      }
    });
  try {
    if (part('shots')) {
      // the whole window with the Map: the hero image; the halos' positions; the account dialog
      const hero = {};
      const c = await context(DESK);
      const page = await c.newPage();
      await page.goto(APP);
      await page.addStyleTag({ content: HIDE });
      await page.waitForSelector('.map-view');
      await wait(2500);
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
      await page.click('.space-menu-btn');
      await page.click('.context-menu >> text=Claude Account…');
      const dlg = await page.waitForSelector('.modal');
      await wait(400);
      const box = await dlg.boundingBox();
      await page.screenshot({ path: path.join(tmp, 'account.png'), clip: { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 } });
      await c.close();
      webp(path.join(tmp, 'hero.png'), path.join(media, 'hero'), [720, 1440, 2880], 84);
      webp(path.join(tmp, 'account.png'), path.join(media, 'account'), [], 86);
      await writeFile(path.join(media, 'hero.json'), JSON.stringify(hero, null, 1) + '\n');
      log('screenshots: hero, account');
    }
    if (part('ajournal')) {
      // AJournal on the Mac: All Entries (notes with a photo and a voice memo) beside the chats, in the fixture world that has
      // notes (Northwind, Research, Personal; the demo world has none)
      const c = await context(DESK);
      const page = await c.newPage();
      await page.goto(APP.replace('&demo=simple', ''));
      await page.addStyleTag({ content: `${HIDE} .acct-chip.signed-out { display: none !important; }` });
      await wait(1500);
      await page.click('.ab-journal');
      await page.click('.jn-row[data-journal="all"]');
      await wait(1500);
      await scrub(page);
      // the right part of the window, 16:10: the Map's edge and the AJournal panel, large enough to read
      await page.screenshot({ path: path.join(tmp, 'ajournal.png'), clip: { x: 544, y: 0, width: 896, height: 560 } });
      await c.close();
      webp(path.join(tmp, 'ajournal.png'), path.join(media, 'ajournal'), [896, 1792], 84);
      log('screenshots: ajournal');
    }
    if (part('phone')) {
      // Mac: the Remote panel with Use from anywhere switched on, down to the QR code the iPhone scans
      {
        const c = await context(DESK);
        const page = await c.newPage();
        await page.goto(APP);
        await page.addStyleTag({ content: `${HIDE} .local-access, .relay-devices { display: none !important; }` });
        await wait(1500);
        await page.click('.ab-item[title^="Remote"]');
        await page.click('.relay-section .switch');
        await page.waitForSelector('.relay-section .relay-qr');
        await scrub(page);
        await page.evaluate(() => {
          for (const el of document.querySelectorAll('.relay-code-line .muted')) el.textContent = el.textContent.replace('Fixtures: a placeholder · ', '');
        });
        await wait(600);
        const view = await page.locator('.remote-view').boundingBox();
        const end = await page.locator('.relay-code').boundingBox();
        await page.screenshot({ path: path.join(tmp, 'mac-remote.png'), clip: { x: view.x, y: view.y, width: view.width, height: end.y + end.height + 18 - view.y } });
        await c.close();
      }
      // phone: the chat that needs input, the same chat right after tapping the first answer, then its terminal
      {
        const c = await context(PHONE);
        const page = await c.newPage();
        await page.goto(APP);
        await page.addStyleTag({ content: `${HIDE} .m-notify { display: none !important; }` });
        await wait(1500);
        await scrub(page);
        await page.click('.m-row:has(.m-space-badge):has-text("Acme")');
        await page.click('.m-row:has-text("dark-mode")');
        await page.waitForSelector('.c-question');
        await wait(900);
        await page.screenshot({ path: path.join(tmp, 'phone-chat.png') });
        const termTab = page.locator('.m-seg-btn', { hasText: 'Terminal' });
        await page.locator('.c-question button').first().click();
        await page.waitForSelector('.c-question.answered');
        await wait(1200);
        await page.screenshot({ path: path.join(tmp, 'phone-answered.png') });
        // the same session as the real Claude Code terminal, with the key row (Esc, arrows, Tab…)
        await termTab.click();
        await page.waitForSelector('.m-term .xterm-rows');
        await page.waitForFunction(() => /Working/.test(document.querySelector('.m-term .xterm-rows')?.textContent || ''));
        await wait(900);
        await page.screenshot({ path: path.join(tmp, 'phone-terminal.png') });
        await c.close();
      }
      webp(path.join(tmp, 'mac-remote.png'), path.join(media, 'mac-remote'), [], 86);
      for (const n of ['phone-chat', 'phone-answered', 'phone-terminal']) webp(path.join(tmp, `${n}.png`), path.join(media, n), [], 84, 780);
      log('phone: chat, answered, terminal (the web app, for the READMEs), mac-remote');
    }
  } finally {
    await browser.close();
    await new Promise((r) => server.httpServer.close(r));
  }
}

// ------------------------------------------------------------------ icons and the share card
if (part('icons')) {
  const appIcon = path.join(repo, 'app', 'Resources', 'AppIcon.png');
  run('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA')
im.resize((180, 180), Image.LANCZOS).save(sys.argv[2] + '/apple-touch-icon.png', optimize=True)
im.resize((512, 512), Image.LANCZOS).save(sys.argv[2] + '/media/app-icon-512.png', optimize=True)
im.save(sys.argv[2] + '/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
`, appIcon, out]);
  await copyFile(path.join(repo, 'web', 'public', 'icon.svg'), path.join(out, 'icon.svg'));
  const b = await chromium.launch();
  // The same card twice: og.png (1200×630, for links to the website) and social-preview.png (1280×640, uploaded by
  // hand in the repository's Settings → Social preview, for links to the repository), the card centred in the second.
  for (const [w, h, file] of [[1200, 630, 'og.png'], [1280, 640, 'social-preview.png']]) {
  const page = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  // inline the pictures: Chromium does not load file:// URLs into a setContent page
  const img = (f) => `data:image/${path.extname(f).slice(1)};base64,${readFileSync(f).toString('base64')}`;
  await page.setContent(`<!doctype html><html><head><style>
    html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:#0a0b0e;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display",sans-serif;color:#f2f4f7}
    .glow{position:absolute;inset:0;background:radial-gradient(60% 80% at 85% 60%,rgba(59,155,255,.30),transparent 60%),radial-gradient(50% 60% at 10% 0%,rgba(255,255,255,.06),transparent 70%)}
    .c{position:absolute;left:${(w - 1200) / 2}px;top:${(h - 630) / 2}px;width:1200px;height:630px}
    .t{position:absolute;left:72px;top:96px;width:520px}
    .brand{display:flex;align-items:center;gap:18px;font-size:44px;font-weight:700;letter-spacing:-.02em}
    .brand img{width:76px;height:76px}
    h1{margin:44px 0 0;font-size:62px;line-height:1.04;font-weight:700;letter-spacing:-.035em}
    h1 span{color:#8fc5ff}
    p{margin:26px 0 0;font-size:24px;color:#a3abb6}
    .shot{position:absolute;left:640px;top:110px;width:820px;border-radius:14px;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 30px 80px rgba(0,0,0,.6)}
    .phone{position:absolute;left:1010px;top:300px;width:150px;border-radius:24px;padding:6px;background:#1d2026;box-shadow:0 0 0 1px rgba(255,255,255,.16),0 30px 60px rgba(0,0,0,.7)}
    .phone img{display:block;width:100%;border-radius:19px}
  </style></head><body><div class="glow"></div><div class="c">
    <img class="shot" src="${img(path.join(media, 'hero-2880.webp'))}">
    <div class="phone"><img src="${img(path.join(media, 'phone-chat.webp'))}"></div>
    <div class="t"><div class="brand"><img src="${img(appIcon)}">Real</div>
    <h1>Stop reading code. <span>Talk to your agents.</span></h1><p>All your coding agents. One place.</p></div>
  </div></body></html>`);
  await wait(500);
  await page.screenshot({ path: path.join(out, file) });
  await page.close();
  }
  await b.close();
  log('icons + og.png + social-preview.png');
}
// ------------------------------------------------------------------ the README's demo card (links to the video guide)
if (part('readme')) {
  const { default: TEXT } = await import(path.join(repo, 'demo', 'captions.js'));
  const icon = `data:image/png;base64,${readFileSync(path.join(repo, 'demo', 'assets', 'app-icon.png')).toString('base64')}`;
  const play = '<svg width="20" height="22" viewBox="0 0 14 16"><path d="M2 1.3v13.4a.8.8 0 0 0 1.2.7l11-6.7a.8.8 0 0 0 0-1.4l-11-6.7A.8.8 0 0 0 2 1.3Z" fill="#fff"/></svg>';
  // the end card's words; the Chinese README links to the English video, so only its button is Chinese
  const CARDS = [
    ['en', TEXT.en, 'Watch the 40-second demo'],
    ['ru', TEXT.ru, 'Смотреть демо (40 секунд)'],
    ['zh-CN', TEXT.en, '观看 40 秒演示'],
  ];
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1280, height: 600 }, deviceScaleFactor: 1 });
  for (const [name, t, button] of CARDS) {
    await page.setContent(`<!doctype html><html><head><style>
      html,body{margin:0;width:1280px;height:600px;overflow:hidden;background:#0b0c0f;color:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","PingFang SC",sans-serif;-webkit-font-smoothing:antialiased}
      body{display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(60% 70% at 50% 108%,rgba(59,155,255,.2),transparent 70%),#0b0c0f}
      .brand{display:flex;align-items:center;gap:10px;font-size:40px;font-weight:700;letter-spacing:-.03em}
      .brand img{width:66px;height:66px;margin:-6px -2px -6px -8px}
      h1{margin:26px 0 0;font-size:62px;line-height:1.05;font-weight:700;letter-spacing:-.035em;text-align:center}
      h1 span{background:linear-gradient(180deg,#fff 10%,#8fc5ff 95%);-webkit-background-clip:text;background-clip:text;color:transparent}
      p{margin:20px 0 0;font-size:24px;color:#9aa3ae;letter-spacing:-.01em}
      p b{color:#f4f5f7;font-weight:600}
      .btn{margin-top:38px;display:flex;align-items:center;gap:16px;padding:12px 30px 12px 12px;border-radius:999px;background:#f2f4f7;color:#0b0c0f;font-size:23px;font-weight:600;box-shadow:0 0 0 8px rgba(255,255,255,.05),0 20px 50px rgba(0,0,0,.5)}
      .btn i{width:52px;height:52px;border-radius:50%;background:#0b0c0f;display:grid;place-items:center;padding-left:3px;box-sizing:border-box}
    </style></head><body>
      <div class="brand"><img src="${icon}">Real</div>
      <h1>${t.endTitle[0]}<br><span>${t.endTitle[1]}</span></h1>
      <p>${t.endSub[0]} <b>${t.endSub[1]}</b></p>
      <div class="btn"><i>${play}</i>${button}</div>
    </body></html>`);
    await wait(300);
    const png = path.join(tmp, `readme-${name}.png`);
    await page.screenshot({ path: png });
    webp(png, path.join(out, 'readme', `demo-${name}`), [], 86);
  }
  await b.close();
  log('readme: demo-en, demo-ru, demo-zh-CN');
}

// ------------------------------------------------------------------ the native iPhone app (the /iphone/ page, Remote)
// Its screens come from the iOS simulator with the fixture world (ios/AppStore/screenshots.mjs), status bar included.
if (part('iphone')) {
  const shots = path.resolve(argOf('shots') || path.join(os.homedir(), '.config/real/appstore/screenshots/raw'));
  const NAMES = ['pair', 'home', 'space', 'chat', 'terminal', 'map', 'journal', 'notes'];
  NAMES.forEach((name, i) => {
    const src = path.join(shots, `${String(i + 1).padStart(2, '0')}-${name}.png`);
    if (!existsSync(src)) throw new Error(`${src} is missing: run node ios/AppStore/screenshots.mjs first`);
    webp(src, path.join(media, `iphone-${name}`), [390, 780], 84);
  });
  log(`iphone: ${NAMES.join(', ')} at 390 and 780 px`);
}

await rm(tmp, { recursive: true, force: true });
log('done');
