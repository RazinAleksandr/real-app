#!/usr/bin/env node
// Renders the video guide for Real (40 s, voice-over) from demo/stage.html, frame by frame, with fake data only.
//
//   node demo/record.mjs --lang ru            → demo/out/real-guide-ru.mp4, poster PNG and the 960 px GIF
//   node demo/record.mjs --lang en            → demo/out/real-guide-en.mp4 and poster PNG
//   node demo/record.mjs --lang all --build   → npm run build in web/, then both languages one after the other
//   node demo/record.mjs --stills 2.9,5.9     → only PNG stills at those seconds (demo/out/stills/)
//   node demo/record.mjs --lang all --voice-only → only lay the voice-over (demo/voice.mjs) on the last render again
//   node demo/record.mjs --cut promo --lang all  → the 40 s social promo instead (demo/promo/: 1920×1080, no voice),
//                                                   demo/out/real-promo-<lang>.mp4 and its poster; not copied to web/
//   node demo/record.mjs --cut short --lang all  → the 13 s loop for feeds: demo/out/real-promo-short-<lang>.mp4
//   node demo/record.mjs --cut yc --format all   → the 15 s loop in English, 1920×1080 and 1080×1920:
//                                                   demo/out/real-promo-yc-<16x9|9x16>.mp4 (run demo/promo/yc-live.mjs first)
//
// Each rendered MP4 and its poster are also copied to web/public/demo/, where the app's "Watch the video" player
// loads them; run `npm run build` in web/ afterwards to ship them.
//
// How it works: a small static server serves web/dist (no proxy: nothing can reach the live server) and demo/.
// Playwright opens the stage at 1920×1200, device scale 2. The web UI runs in iframes with ?fixtures=1&demo=simple.
// Time is virtual: Playwright's fake clock drives every timer of the UI, and the stage sets every animated
// property from t. Each frame: advance the clock 1/30 s → stage.frame(t) → send the mouse/keys it asks for →
// capture (JPEG q95, 3840×2400) → pipe to ffmpeg, which downscales with lanczos to 1920×1200 and encodes H.264.
// Then the voice-over clips (demo/assets/voice, made by demo/voice.mjs) are laid on at the cues in timeline.js.
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, rm, copyFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const web = path.join(root, 'web');
const dist = path.join(web, 'dist');
const outDir = path.join(here, 'out');
const publicDemo = path.join(web, 'public', 'demo'); // served by the app's demo player
const { chromium } = createRequire(path.join(web, 'package.json'))('playwright');

// ------------------------------------------------------------------ arguments
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
// --cut promo / short: the social promos (demo/promo/, 40 s and 12 s), which run the website's live copy of the app
// (site/static/live)
const CUT = {
  promo: ['timeline.js', 'promo.html', 'real-promo'],
  short: ['short-timeline.js', 'short.html', 'real-promo-short'],
  yc: ['yc-timeline.js', 'yc.html', 'real-promo-yc'],
}[opt('cut', '')];
// --cut yc: one story in two frames (--format 16x9, 9x16 or all), on its own build of the web UI (demo/promo/yc-live.mjs)
const YC = opt('cut', '') === 'yc';
const FORMATS = YC ? (String(opt('format', 'all')) === 'all' ? ['16x9', '9x16'] : [String(opt('format'))]) : [null];
const SIZES = { '16x9': [1920, 1080], '9x16': [1080, 1920] };
if (FORMATS.some((f) => f && !SIZES[f])) throw new Error('--format is 16x9, 9x16 or all');
const PROMO = !!CUT;
const { DURATION, FPS, VOICE } = await import(PROMO ? `./promo/${CUT[0]}` : './timeline.js');
const NAME = PROMO ? CUT[2] : 'real-guide';
const STAGE = PROMO ? `promo/${CUT[1]}` : 'stage.html';
const live = YC ? path.join(outDir, 'yc-live') : path.join(root, 'site', 'static', 'live');
if (YC && !existsSync(path.join(live, 'index.html'))) throw new Error('demo/out/yc-live is missing: run node demo/promo/yc-live.mjs');
const LANGS = (() => {
  const l = String(opt('lang', PROMO ? 'en' : 'ru'));
  return l === 'all' ? ['ru', 'en'] : [l === 'en' ? 'en' : 'ru'];
})();
const STILLS = opt('stills', null) ? String(opt('stills')).split(',').map(Number).filter((x) => x >= 0 && x < DURATION) : null;
const SCALE = Number(opt('scale', 2)) || 2;
const POSTER_T = Number(opt('poster', DURATION - 1));
const CLEAN = !!opt('clean', false); // no captions: footage for the website (site/), not for the app's player
const FRAMES = Math.round(DURATION * FPS);
let W = 1920;
let H = PROMO ? 1080 : 1200;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[record]`, ...a);
function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} failed (${r.status})`);
}

// ------------------------------------------------------------------ checks
if (opt('build', false)) {
  log('npm run build in web/');
  run('npm', ['run', 'build'], { cwd: web });
}
if (!PROMO && !existsSync(path.join(dist, 'index.html'))) throw new Error('web/dist is missing: run `npm run build` in web/ (or pass --build)');
if (!PROMO) {
  const html = await readFile(path.join(dist, 'index.html'), 'utf8');
  const icon = await readFile(path.join(dist, 'icon.svg'), 'utf8').catch(() => '');
  const brandOk = /<title>[^<]*\bReal\b/.test(html);
  const iconOk = /3B9BFF/i.test(icon);
  if (!brandOk || !iconOk) log(`WARNING: web/dist does not look rebranded (title Real: ${brandOk}, R icon: ${iconOk}). Rebuild web/ first.`);
}

// ------------------------------------------------------------------ static server (web/dist + demo/)
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};
async function startServer() {
  const server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    let base = dist;
    if (p.startsWith('/demo/')) {
      base = here;
      p = p.slice('/demo'.length);
    } else if (p.startsWith('/live/')) {
      base = live;
      p = p.slice('/live'.length);
    }
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(base, path.normalize(p));
    if (!file.startsWith(base + path.sep)) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
    } catch {
      res.writeHead(404).end('not found'); // /api/* included: the UI only ever runs in fixtures mode here
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server;
}

// ------------------------------------------------------------------ one render
async function render(browser, base, lang, format) {
  if (format) [W, H] = SIZES[format];
  const tag = format || `${lang}${CLEAN ? '-clean' : ''}`; // the file names' end
  const context = await browser.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: SCALE,
    colorScheme: 'dark',
    locale: 'en-US',
    timezoneId: 'UTC',
  });
  // Real.app's native bridge, stubbed in the web UI frames: messages go to the stage (the "native side").
  await context.addInitScript(() => {
    if (window === window.top || !/[?&]fixtures=1/.test(location.search)) return;
    if (/[?&]stage=phone/.test(location.search)) return; // the phone is a browser: no native bridge there
    const name = /[?&]palette=1/.test(location.search) ? 'palette' : 'main';
    const handler = {
      postMessage: (m) => {
        try {
          window.parent.stageBridge?.(name, JSON.parse(JSON.stringify(m)));
        } catch {
          /* ignore */
        }
      },
    };
    window.webkit = { messageHandlers: { orbit: handler, real: handler } };
  });
  const clockStart = new Date('2026-12-05T09:41:00+02:00');
  await context.clock.install({ time: clockStart });

  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('data')) problems.push(`external request: ${r.url()}`);
  });

  await page.goto(`${base}/demo/${STAGE}?lang=${lang}${CLEAN ? '&clean=1' : ''}${format ? `&format=${format}` : ''}`);
  const t0 = Date.now();
  while (!(await page.evaluate(() => !!window.stage && window.stage.isReady()))) {
    if (Date.now() - t0 > 30000) throw new Error('the stage did not get ready in 30 s');
    await wait(100);
  }
  await wait(1200); // the Map settles (its first layout animates)
  const now = await page.evaluate(() => Date.now());
  await context.clock.pauseAt(now + 500);
  await page.evaluate(() => document.fonts.ready);

  const frameOf = (name) =>
    page.frames().find((f) => /[?&]demo=simple/.test(f.url()) && !/[?&]stage=phone/.test(f.url()) && (name === 'palette') === /[?&]palette=1/.test(f.url()));
  const cdp = await context.newCDPSession(page);
  const shot = async (format = 'jpeg') => {
    const { data } = await cdp.send('Page.captureScreenshot', format === 'png' ? { format: 'png' } : { format: 'jpeg', quality: 95, optimizeForSpeed: true });
    return Buffer.from(data, 'base64');
  };

  const stillFrames = STILLS ? new Set(STILLS.map((s) => Math.min(FRAMES - 1, Math.round(s * FPS)))) : null;
  const lastFrame = stillFrames ? Math.max(...stillFrames) : FRAMES - 1;
  const posterFrame = Math.min(FRAMES - 1, Math.round(POSTER_T * FPS));
  const mp4 = path.join(outDir, `${NAME}-${tag}.mp4`);
  const tmp = path.join(outDir, `.tmp-${tag}`);
  await mkdir(tmp, { recursive: true });
  if (stillFrames) await mkdir(path.join(outDir, 'stills'), { recursive: true });

  let ff = null;
  if (!stillFrames) {
    ff = spawn('ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      // JPEG frames are full-range BT.601: convert to limited-range BT.709, the norm for H.264 players
      '-vf', `scale=${W}:${H}:flags=lanczos+accurate_rnd+full_chroma_int:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-threads', '4', '-r', String(FPS), '-movflags', '+faststart', '-an', mp4,
    ], { stdio: ['pipe', 'inherit', 'inherit'] });
  }

  let mouse = null;
  let appMs = 0;
  const started = Date.now();
  for (let f = 0; f <= lastFrame; f++) {
    const t = f / FPS;
    const target = Math.round((await page.evaluate((tt) => window.stage.appTime(tt), t)) * 1000);
    if (target > appMs) await context.clock.runFor(target - appMs);
    appMs = target;

    const actions = await page.evaluate((tt) => window.stage.frame(tt), t);
    for (const a of actions) {
      if (a.type === 'move') {
        if (!mouse || Math.abs(mouse.x - a.x) > 0.05 || Math.abs(mouse.y - a.y) > 0.05) {
          await page.mouse.move(a.x, a.y);
          mouse = { x: a.x, y: a.y };
        }
      } else if (a.type === 'click') {
        await page.mouse.down();
        await page.mouse.up();
      } else if (a.type === 'dblclick') {
        await page.mouse.dblclick(mouse.x, mouse.y);
      } else if (a.type === 'text') {
        await page.keyboard.type(a.text);
      } else if (a.type === 'press') {
        await page.keyboard.press(a.key);
      } else if (a.type === 'focus') {
        await frameOf(a.frame).focus(a.selector, { timeout: 2000 });
      }
    }
    await page.evaluate((tt) => window.stage.syncAnimations(tt), t);

    if (stillFrames) {
      if (stillFrames.has(f)) {
        const name = path.join(outDir, 'stills', `${tag}-${t.toFixed(2)}`);
        await writeFile(`${name}.jpg`, await shot());
        run('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${name}.jpg`, '-vf', `scale=${W}:${H}:flags=lanczos`, `${name}.png`]);
        await rm(`${name}.jpg`);
        log(`still ${name}.png`);
      }
      continue;
    }
    if (f === posterFrame) await writeFile(path.join(tmp, 'poster.png'), await shot('png'));
    if (!ff.stdin.write(await shot())) await once(ff.stdin, 'drain');
    if (f % 30 === 29) log(`${tag}: ${f + 1}/${FRAMES} frames, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }

  const bridge = await page.evaluate(() => window.stage.bridgeLog.map((x) => `${x.from}:${x.msg.type}`));
  await context.close();
  if (ff) {
    ff.stdin.end();
    const [code] = await once(ff, 'close');
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
    if (!CLEAN && !PROMO && !opt('no-voice', false)) await addVoice(mp4, lang);
    const poster = path.join(outDir, `${NAME}-${tag}-poster.png`);
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(tmp, 'poster.png'), '-vf', `scale=${W}:${H}:flags=lanczos`, poster]);
    log(`wrote ${mp4}`);
    log(`wrote ${poster}`);
    if (!CLEAN && !PROMO) {
      await mkdir(publicDemo, { recursive: true });
      for (const f of [mp4, poster]) await copyFile(f, path.join(publicDemo, path.basename(f)));
      log(`copied to ${publicDemo}`);
    }
  }
  await rm(tmp, { recursive: true, force: true });
  log(`bridge messages: ${bridge.join(', ') || 'none'}`);
  const uniq = [...new Set(problems)];
  if (uniq.length) log(`console problems:\n  ${uniq.join('\n  ')}`);
  return mp4;
}

// ------------------------------------------------------------------ voice-over
// One clip per line of captions.js voice, each started at its cue (timeline.js VOICE), mixed, loudness-normalised
// to -16 LUFS and muxed as AAC; the video stream is copied as is.
async function addVoice(mp4, lang) {
  const dir = path.join(here, 'assets', 'voice');
  const metaFile = path.join(dir, 'voice.json');
  const meta = existsSync(metaFile) ? JSON.parse(await readFile(metaFile, 'utf8'))[lang] : null;
  const clips = VOICE.map((_, i) => path.join(dir, `${lang}-${i}.m4a`));
  if (!meta || clips.some((c) => !existsSync(c))) {
    log(`WARNING: no ${lang} voice-over clips (run node demo/voice.mjs): the video stays silent`);
    return;
  }
  VOICE.forEach((at, i) => {
    const end = at + meta.lengths[i];
    const next = VOICE[i + 1] ?? DURATION;
    if (end > next - 0.05) log(`WARNING: ${lang} voice line ${i} ends at ${end.toFixed(2)} s, past the next cue at ${next} s`);
  });
  const delays = clips.map((_, i) => `[${i + 1}:a]adelay=${Math.round(VOICE[i] * 1000)}:all=1[v${i}]`).join(';');
  const mix = `${clips.map((_, i) => `[v${i}]`).join('')}amix=inputs=${clips.length}:normalize=0,apad,atrim=0:${DURATION},loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]`;
  const tmp = mp4.replace(/\.mp4$/, '.voice.mp4');
  run('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', mp4, ...clips.flatMap((c) => ['-i', c]),
    '-filter_complex', `${delays};${mix}`, '-map', '0:v', '-map', '[a]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-movflags', '+faststart', tmp,
  ]);
  await rename(tmp, mp4);
  log(`voice-over: ${meta.engine} ${meta.model}`);
}

function gif(mp4) {
  const out = path.join(outDir, `${NAME}-ru.gif`);
  run('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', mp4, '-vf',
    // 10 fps, one global 64-colour palette, no dither: about 4.7 MB; dither noise breaks GIF frame reuse.
    'fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    '-loop', '0', out,
  ]);
  log(`wrote ${out}`);
}

// ------------------------------------------------------------------ main
await mkdir(outDir, { recursive: true });
if (opt('voice-only', false)) {
  // new words or a new voice, same pictures: lay the clips on the last render again, no frames
  for (const lang of LANGS) {
    const mp4 = path.join(outDir, `${NAME}-${lang}.mp4`);
    if (!existsSync(mp4)) throw new Error(`${mp4} is missing: render it first`);
    await addVoice(mp4, lang);
    await mkdir(publicDemo, { recursive: true });
    await copyFile(mp4, path.join(publicDemo, path.basename(mp4)));
    log(`copied ${path.basename(mp4)} to ${publicDemo}`);
  }
  process.exit(0);
}
const server = await startServer();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--font-render-hinting=none', '--hide-scrollbars'] });
try {
  for (const lang of YC ? ['en'] : LANGS) {
    for (const format of FORMATS) {
      const mp4 = await render(browser, base, lang, format); // one browser context at a time, one encode at a time
      if (!STILLS && !CLEAN && !PROMO && lang === 'ru' && !opt('no-gif', false)) gif(mp4);
    }
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
