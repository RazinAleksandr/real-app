// Real Lab's posters: pictures of the embedded app (/lab/app/, the real web UI on its sample data) in exactly the state
// the page shows live, so the poster and the live window match. Sample data only.
//   node site/build.mjs && node site/tools/lab-posters.mjs && node site/build.mjs
// (build first: the script opens the built /lab/?poster=1, where src/lab/lab.js stages one copy at its virtual size;
// build again after: it copies the posters and puts their ring geometry, posters.json, into the page).
//   --only world,hero,route,narrow,duo,tile,keys,usage   → some of them;  --q 84   → WebP quality (default 82)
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
const PANEL = { width: 390, height: 300 };
const DUO = { width: 1104, height: 672 }; // the Mac beside the phone: its sidebar and dark-mode's tab
const JOBS = [
  { kind: 'hero-mac', group: 'hero', view: DESK, widths: [1280, 2560] },
  { kind: 'hero-win', group: 'hero', view: DESK, widths: [1280, 2560], win: true },
  // the task field by itself, one per task, for phones
  { kind: 'route-1', group: 'route', view: PANEL, widths: [390, 780, 1170], scale: 3 },
  { kind: 'route-2', group: 'route', view: PANEL, widths: [390, 780, 1170], scale: 3 },
  { kind: 'route-3', group: 'route', view: PANEL, widths: [390, 780, 1170], scale: 3 },
  { kind: 'narrow-home', group: 'narrow', view: PHONE, widths: [390, 780, 1170], scale: 3, ring: 'narrow' },
  { kind: 'narrow-answered', group: 'narrow', view: PHONE, widths: [390, 780, 1170], scale: 3 },
  { kind: 'narrow-done', group: 'narrow', view: PHONE, widths: [390, 780, 1170], scale: 3 },
  { kind: 'duo-mac', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-working1', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-working2', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-done1', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-done2', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'tile-phone', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'tile-phone-answered', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'tile-phone-done', group: 'tile', view: TEL, widths: [320, 640] },
  { kind: 'keys-find', group: 'keys', view: DESK, widths: [1280], crop: { x: 176, y: 0, width: 928, height: 580 } },
  { kind: 'keys-voice', group: 'keys', view: DESK, widths: [928, 1856], crop: { x: 338, y: 32, width: 942, height: 589 } },
  // the limits of every account in the sample world
  { kind: 'usage', group: 'usage', view: DESK, widths: [490, 980], crop: { x: 62, y: 150, width: 490, height: 612 } },
  // ⇧⌘J for real: words selected in dark-mode's terminal, and the note they become
  { kind: 'keys-note', group: 'keys', view: DESK, widths: [928, 1856], crop: { x: 338, y: 32, width: 942, height: 589 }, note: { line: 'Added a toggle next to the profile menu', title: 'Where the toggle is', text: 'Tell the docs writer before the release.' } },
];

// What the agent of the first screen leaves, in the page's words (src/lab/world.js STICKY, NOTE, TASK)
const worldJs = await readFile(path.join(repo, 'site', 'src', 'lab', 'world.js'), 'utf8');
const said = (name) => {
  const m = new RegExp(`const ${name} = (.+);`).exec(worldJs);
  if (!m) throw new Error(`world.js has no ${name}`);
  return new Function(`return ${m[1]}`)();
};
// and what is said on the board of the day (src/lab/day.js)
const dayJs = await readFile(path.join(repo, 'site', 'src', 'lab', 'day.js'), 'utf8');
const DAY = { ask: /s\.S\.ask\('([^']+)'\)/.exec(dayJs)[1], reply: /s\.S\.reply\('([^']+)', '([^']+)'\)/.exec(dayJs).slice(1) };
const WORLD = [said('STICKY'), ...said('NOTE'), said('TASK')];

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
  // The four windows of the first screen (src/lab/world.js), one by one from the live pieces (app/stage.html): as they
  // are before the agent comes, and with what it left; for a desktop and for a phone.
  if (!ONLY || ONLY.includes('world')) {
    const SETS = {
      desk: { map: [662, 297], board: [648, 337, { l: 110, r: 18, t: 72, b: 26 }], journal: [328, 337], proactive: [394, 220] },
      phone: { map: [350, 280], board: [350, 300, { l: 20, r: 20, t: 22, b: 22 }], journal: [350, 340], proactive: [350, 264] },
    };
    for (const [set, pieces] of Object.entries(SETS)) {
      for (const [piece, [width, height, pad]] of Object.entries(pieces)) {
        const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: set === 'desk' ? 2 : 3, colorScheme: 'dark', locale: 'en-US', reducedMotion: 'reduce' });
        await ctx.clock.install({ time: new Date('2026-12-05T16:41:00') });
        const page = await ctx.newPage();
        await page.goto(`${origin}/lab/app/stage.html?fixtures=1&demo=simple&theme=dark&os=mac&features=proactive,journalActions,sessionSearch&spaces=${set === 'phone' ? 'acme' : 'acme,side'}`);
        await page.waitForFunction(() => window.realStage && window.realStage.ready);
        await page.evaluate((task) => window.realStage.task('fix-login-bug', task), WORLD[3]);
        await page.evaluate(([n, w, h, p]) => window.realStage.place({ [n]: { x: 0, y: 0, w, h, pad: p } }), [piece, width, height, pad]);
        await page.waitForTimeout(1600);
        const shot = async (name, widths) => {
          const png = path.join(tmp, `w-${piece}.png`);
          await page.screenshot({ path: png, clip: { x: 0, y: 0, width, height }, omitBackground: true });
          for (const w of widths) webp(png, path.join(out, name(w)), w, Math.round((height * w) / width));
        };
        if (set === 'desk') await shot(() => `w-${piece}-before.webp`, [width * 2]);
        await page.evaluate(async ([sticky, title, text]) => {
          const S = window.realStage;
          S.stick(sticky, 'Session cookie');
          await S.write(title, text, 'fix-login-bug');
        }, WORLD);
        await page.waitForTimeout(900);
        if (set === 'desk') await shot(() => `w-${piece}-after.webp`, [width * 2]);
        else await shot((w) => `w-${piece}-phone-${w}.webp`, [350, 700, 1050]);
        await ctx.close();
        log(`w-${piece} (${set})`);
      }
    }
  }
  // The two live stages of the day (app/stage.html?scene=…, src/lab/day.js), and the agent's note beside its chat
  if (!ONLY || ONLY.includes('day')) {
    const open = async (view, scale, query) => {
      const ctx = await browser.newContext({ viewport: view, deviceScaleFactor: scale, colorScheme: 'dark', locale: 'en-US', reducedMotion: 'reduce' });
      await ctx.clock.install({ time: new Date('2026-12-05T10:05:00') });
      const page = await ctx.newPage();
      await page.goto(`${origin}/lab/app/stage.html?fixtures=1&demo=simple&theme=dark&os=mac&features=proactive,journalActions,sessionSearch&spaces=acme,side${query}`);
      await page.waitForFunction(() => window.realStage && window.realStage.ready);
      await page.waitForTimeout(1500);
      await page.addStyleTag({ content: '.dot{opacity:1!important}' });
      return { ctx, page };
    };
    const shot = async (page, name, clip, widths) => {
      const png = path.join(tmp, `${name}.png`);
      await page.screenshot({ path: png, clip });
      for (const w of widths) webp(png, path.join(out, `${name}-${w}.webp`), w, Math.round((clip.height * w) / clip.width));
      log(name);
    };
    {
      const { ctx, page } = await open({ width: 1080, height: 640 }, 2, '&scene=board&proactive=off');
      await page.evaluate(() => window.realStage.add());
      await page.waitForTimeout(1500);
      await page.evaluate(([t]) => window.realStage.ask(t), [DAY.ask]);
      await page.waitForTimeout(1500);
      await page.evaluate(([, t, to]) => window.realStage.reply(t, to), [DAY.ask, ...DAY.reply]);
      await page.waitForTimeout(1200);
      await shot(page, 'day-board', { x: 0, y: 0, width: 1080, height: 640 }, [1080, 2160]);
      await page.addStyleTag({ content: '.board-zoom,.board-tools{display:none!important}' });
      const ink = await page.evaluate(() => {
        const r = document.querySelector('.board-ink > g').getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
      const k = (ink.w + 36) / 350;
      await shot(page, 'day-board-phone', { x: ink.x - 18, y: ink.y - 18, width: 350 * k, height: ink.h + 36 }, [700]);
      await ctx.close();
    }
    for (const [name, view, widths] of [['day-pro', { width: 440, height: 590 }, [880]], ['day-pro-m', { width: 350, height: 560 }, [700]]]) {
      const { ctx, page } = await open(view, 2, '&scene=proactive&proactive=off');
      for (const lv of ['off', 'light', 'medium', 'high']) {
        await page.evaluate((x) => window.realStage.level(x), lv);
        await page.waitForTimeout(1600);
        await shot(page, `${name}-${lv}`, { x: 0, y: 0, ...view }, widths);
      }
      await ctx.close();
    }
    {
      const { ctx, page } = await open(DESK, 2, '');
      await page.evaluate(async ([, title, text]) => window.realStage.write(title, text, 'fix-login-bug'), WORLD);
      await page.evaluate(() => window.realStage.place({}));
      await page.evaluate(() => window.realStage.whole('journal'));
      await page.waitForTimeout(700);
      await page.evaluate(() => window.realStage.openChat('fix-login-bug'));
      await page.waitForTimeout(900);
      await page.getByText(WORLD[1]).first().click();
      await page.waitForTimeout(900);
      await shot(page, 'keys-agent', { x: 338, y: 32, width: 942, height: 589 }, [928, 1856]);
      await ctx.close();
    }
  }
  await writeFile(path.join(out, 'posters.json'), `${JSON.stringify(geometry, null, 1)}\n`);
} finally {
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
log(`wrote ${path.relative(process.cwd(), out)}/ (then: node site/build.mjs)`);
