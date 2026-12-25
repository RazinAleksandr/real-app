// The home page's pictures: the embedded app (static/live/, the real web UI on its sample data) in exactly the state the
// page shows live, so the picture and the live window match, and the larger crops a phone has instead. Sample data only.
//   node site/build.mjs && node site/tools/home-media.mjs && node site/build.mjs
// (build first: the script opens the built page at /?poster=1, where src/home/home.js stages one copy at its virtual
// size, and /live/stage.html; build again after, to copy the pictures).
//   --only hero,route,duo,keys,usage,world,day,phone,iphone,og   → some of them;  --q 84   → WebP quality (default 82)
//   --iphone <folder>   → the screens of Real for iPhone, PNG from a Simulator (see iphone() below), to convert
// Needs Playwright (web/node_modules, or the checkout in PLAYWRIGHT_FROM) and cwebp (brew install webp).
// Writes site/static/media/home/*.webp and site/static/og*.png. Commit the results: the Pages build only copies them.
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
const out = path.join(repo, 'site', 'static', 'media', 'home');
const tmp = path.join(repo, 'site', '.media-tmp', 'home');
const argOf = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const ONLY = argOf('only') ? argOf('only').split(',') : null;
const Q = Number(argOf('q') || 82);
const log = (...a) => console.log('[home-media]', ...a);

if (!existsSync(path.join(dist, 'live', 'index.html'))) throw new Error('site/dist is missing: node site/build.mjs first');
const req = createRequire(path.join(process.env.PLAYWRIGHT_FROM ? path.resolve(process.env.PLAYWRIGHT_FROM) : path.join(repo, 'web'), 'package.json'));
const { chromium } = req('playwright');
await mkdir(out, { recursive: true });
await mkdir(tmp, { recursive: true });

// What to make: the kind (home.js stages it), the screen, the crop (in CSS px) and the widths of the WebP files.
const DESK = { width: 1280, height: 800 };
const PANEL = { width: 350, height: 250 }; // without its last row: the keys that send, which a phone has not
const FIELD = { x: 0, y: 0, width: 350, height: 188 };
const DUO = { width: 1104, height: 672 }; // the Mac beside the phone: its sidebar and dark-mode's tab
const P = [900]; // a phone's picture: 350 to 370 px wide at 2.5 pixels each
const JOBS = [
  { kind: 'hero-mac', group: 'hero', view: DESK, widths: [1280, 2560] },
  { kind: 'hero-win', group: 'hero', view: DESK, widths: [1280, 2560], win: true },
  // the task field by itself, one per task, for phones
  { kind: 'p-route-1', group: 'route', view: PANEL, crop: FIELD, widths: P, scale: 3 },
  { kind: 'p-route-2', group: 'route', view: PANEL, crop: FIELD, widths: P, scale: 3 },
  { kind: 'p-route-3', group: 'route', view: PANEL, crop: FIELD, widths: P, scale: 3 },
  { kind: 'duo-mac', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-working1', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-working2', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-done1', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'duo-mac-done2', group: 'duo', view: DUO, widths: [828, 1656] },
  { kind: 'keys-find', group: 'keys', view: DESK, widths: [1280], crop: { x: 176, y: 0, width: 928, height: 580 } },
  { kind: 'keys-voice', group: 'keys', view: DESK, widths: [928, 1856], crop: { x: 338, y: 32, width: 942, height: 589 } },
  // the limits of every account in the sample world
  { kind: 'usage', group: 'usage', view: DESK, widths: [490, 980], crop: { x: 62, y: 150, width: 490, height: 612 } },
  // ⇧⌘J for real: words selected in dark-mode's terminal, and the note they become
  { kind: 'keys-note', group: 'keys', view: DESK, widths: [928, 1856], crop: { x: 338, y: 32, width: 942, height: 589 }, note: { line: 'Added a toggle next to the profile menu', title: 'Where the toggle is', text: 'Tell the docs writer before the release.' } },
];

// What the agent of the first screen leaves, in the page's words (src/home/world.js STICKY, NOTE, TASK)
const worldJs = await readFile(path.join(repo, 'site', 'src', 'home', 'world.js'), 'utf8');
const said = (name) => {
  const m = new RegExp(`const ${name} = (.+);`).exec(worldJs);
  if (!m) throw new Error(`world.js has no ${name}`);
  return new Function(`return ${m[1]}`)();
};
// and what is said on the board of the day (src/home/day.js)
const dayJs = await readFile(path.join(repo, 'site', 'src', 'home', 'day.js'), 'utf8');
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

function webp(src, dest, width, height, args = []) {
  const r = spawnSync('cwebp', ['-quiet', '-mt', '-m', '6', '-q', String(Q), ...args, '-resize', String(width), String(height), src, '-o', dest], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.error) throw new Error(`cwebp: ${r.error.message} (brew install webp)`);
  if (r.status !== 0) throw new Error(`cwebp failed on ${path.basename(dest)}`);
}

// Real for iPhone: its own screens, taken in a Simulator from a debug build started with `-RealFixtures YES` on the
// sample world of this page (ios/README.md "Screenshots"). Two phones: 17 Pro for the pictures beside a Mac, 13 mini for
// a phone's own, larger ones. The files are named by what they show: home-<dark-mode>-<login>, chat-<state><answer>.
const IPHONE = argOf('iphone');
async function iphone() {
  const states = ['needs', 'working', 'done'];
  for (const dm of states) for (const login of ['idle', 'working', 'done']) await conv('17pro', `home-${dm}-${login}`, `ios-home-${dm}-${login}`, [340, 680]);
  for (const [from, to] of [['needs1', 'needs'], ['working1', 'working1'], ['working2', 'working2'], ['done1', 'done1'], ['done2', 'done2']]) {
    await conv('17pro', `chat-${from}`, `ios-${to}`, [340, 680]);
    await conv('13mini', `chat-${from}`, `p-ios-${to}`, P);
  }
  await conv('13mini', 'memo', 'p-ios-memo', P, { y: 116, h: 450 }); // from the title to the ideas
}
async function conv(phone, from, to, widths, crop) {
  const png = path.join(path.resolve(IPHONE), phone, `${from}.png`);
  const size = (await readFile(png)).subarray(16, 24);
  const [pw, ph] = [size.readUInt32BE(0), size.readUInt32BE(4)];
  const px = (pt) => Math.round((pt * pw) / 375); // the crop is in the 13 mini's points
  const cut = crop ? ['-crop', '0', String(px(crop.y)), String(pw), String(px(crop.h))] : [];
  for (const w of widths) webp(png, path.join(out, `${to}-${w}.webp`), w, Math.round(((crop ? px(crop.h) : ph) * w) / pw), cut);
  log(to);
}
if (IPHONE && (!ONLY || ONLY.includes('iphone'))) await iphone();

const browser = await chromium.launch();
// live/stage.html on the sample world, at a time of the page's day
async function stage(view, scale, query, time) {
  const ctx = await browser.newContext({ viewport: view, deviceScaleFactor: scale, colorScheme: 'dark', locale: 'en-US', reducedMotion: 'reduce' });
  await ctx.clock.install({ time: new Date(`2026-12-05T${time}:00`) });
  const page = await ctx.newPage();
  await page.goto(`${origin}/live/stage.html?fixtures=1&demo=simple&theme=dark&os=mac&features=proactive,journalActions,sessionSearch${query}`);
  await page.waitForFunction(() => window.realStage && window.realStage.ready);
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: '.dot{opacity:1!important}' });
  return { ctx, page };
}
// No widths: one file as large as the shot, without a width in its name
async function picture(page, name, clip, widths) {
  const png = path.join(tmp, `${name}.png`);
  await page.screenshot({ path: png, clip, omitBackground: true });
  const size = (await readFile(png)).subarray(16, 24);
  const at = (w) => [w, Math.round((size.readUInt32BE(4) * w) / size.readUInt32BE(0))];
  if (!widths.length) webp(png, path.join(out, `${name}.webp`), ...at(size.readUInt32BE(0)));
  for (const w of widths) webp(png, path.join(out, `${name}-${w}.webp`), ...at(w));
  log(name);
}
// The agent's note on a board, moved nearer with the mouse, as a person would: a phone's picture is narrow.
async function closer(page, ink, by) {
  const at = await page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.right - 30, y: r.top, h: r.height };
  }, ink);
  const y = await page.evaluate(([x, top]) => {
    for (let y = top + 4; y < top + 400; y += 4) {
      const el = document.elementFromPoint(x, y);
      if (el && el.closest('g[data-id], rect, text')) return y + 22;
    }
    return top + 60;
  }, [at.x, at.y]);
  await page.mouse.move(at.x, y);
  await page.mouse.down();
  await page.mouse.move(at.x - by, y, { steps: 10 });
  await page.mouse.up();
  await page.mouse.click(at.x, at.y + at.h + 24); // beside everything: nothing stays selected
  await page.mouse.move(2, 2);
  await page.waitForTimeout(600);
}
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
    await page.goto(`${origin}/?poster=1`);
    await page.waitForFunction(() => typeof window.__poster === 'function');
    await page.evaluate((k) => window.__poster(k), job.kind);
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
    log(job.kind, sizes.join(', '));
  }
  // The four windows of the first screen (src/home/world.js), one by one from the live pieces (live/stage.html): as they
  // are before the agent comes, and with what it left. A phone has one Space on the Map, and the boards' notes closer.
  const pieces = async (group, set, spaces, scale, done) => {
    if (ONLY && !ONLY.includes(group)) return;
    for (const [piece, [width, height, pad]] of Object.entries(set)) {
      const { ctx, page } = await stage({ width: 1000, height: 700 }, scale, `&spaces=${spaces}`, '16:41');
      await page.evaluate(([n, w, h, p]) => window.realStage.place({ [n]: { x: 0, y: 0, w, h, pad: p } }), [piece, width, height, pad]);
      await page.waitForTimeout(1200);
      if (group === 'phone') await page.addStyleTag({ content: '.board-zoom,.board-tools{display:none!important}' });
      const shot = (name, clip = { x: 0, y: 0, width, height }) => picture(page, name, clip, done.widths(width));
      if (piece !== 'map') await page.evaluate((task) => window.realStage.task('fix-login-bug', task), WORLD[3]);
      else if (group === 'world') await page.evaluate((task) => window.realStage.task('fix-login-bug', task), WORLD[3]);
      await page.waitForTimeout(700);
      if (!(group === 'phone' && piece === 'proactive')) await shot(done.name(piece, 'before'));
      await page.evaluate(async ([sticky, title, text, task]) => {
        const S = window.realStage;
        S.task('fix-login-bug', task);
        S.stick(sticky, 'Session cookie');
        await S.write(title, text, 'fix-login-bug');
      }, WORLD);
      await page.waitForTimeout(900);
      if (group === 'phone' && piece === 'board') {
        // all of it in view to move the note, then as large as it was
        const view = (w) => page.evaluate(([x, h, p]) => window.realStage.place({ board: { x: 0, y: 0, w: x, h, pad: p } }), [w, height, { ...pad, r: 10 }]);
        await view(width - 1);
        await page.waitForTimeout(700);
        await closer(page, '.piece .board-ink > g', 60);
        await view(width);
        await page.waitForTimeout(700);
      }
      if (group === 'phone' && piece === 'proactive') {
        const h = await page.evaluate(() => document.querySelector('.stage-moment').firstElementChild.getBoundingClientRect().height);
        await shot(done.name(piece, 'after'), { x: 0, y: 0, width, height: Math.ceil(h) });
      } else await shot(done.name(piece, 'after'));
      if (group === 'phone' && piece === 'map') {
        // the walk ends here: the chat has finished
        await page.evaluate(() => window.realStage.finish('fix-login-bug'));
        await page.waitForTimeout(900);
        await shot(done.name(piece, 'done'));
      }
      await ctx.close();
    }
  };
  await pieces('world', { map: [662, 297], board: [648, 337, { l: 110, r: 18, t: 72, b: 26 }], journal: [328, 337], proactive: [394, 220] }, 'acme,side', 2, { name: (p, s) => `w-${p}-${s}`, widths: () => [] });
  await pieces('phone', { map: [370, 420], board: [370, 420, { l: 10, r: -68, t: 12, b: 12 }], journal: [370, 420], proactive: [346, 400] }, 'acme', 3, { name: (p, s) => `p-${p}-${s}`, widths: () => P });
  // The two live stages of the day (live/stage.html?scene=…, src/home/day.js), and the agent's note beside its chat
  if (!ONLY || ONLY.includes('day')) {
    const open = (view, scale, query) => stage(view, scale, `&spaces=acme,side${query}`, '10:05');
    const shot = picture;
    {
      const { ctx, page } = await open({ width: 1080, height: 640 }, 2, '&scene=board&proactive=off');
      await page.evaluate(() => window.realStage.add());
      await page.waitForTimeout(1500);
      await page.evaluate(([t]) => window.realStage.ask(t), [DAY.ask]);
      await page.waitForTimeout(1500);
      await page.evaluate(([, t, to]) => window.realStage.reply(t, to), [DAY.ask, ...DAY.reply]);
      await page.waitForTimeout(1200);
      await shot(page, 'day-board', { x: 0, y: 0, width: 1080, height: 640 }, [1080, 2160]);
      await ctx.close();
    }
    for (const [name, view, widths] of [['day-pro', { width: 440, height: 590 }, [880]]]) {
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
  // A phone's own crops: the launch page's board, the limits of two accounts, the Proactive panel's slider
  if (!ONLY || ONLY.includes('phone')) {
    {
      const { ctx, page } = await stage({ width: 1080, height: 640 }, 3, '&spaces=acme,side&scene=board&proactive=off', '10:05');
      await page.evaluate(([, t, to]) => window.realStage.reply(t, to), [DAY.ask, ...DAY.reply]);
      await page.waitForTimeout(1200);
      await closer(page, '.board-ink > g', 125);
      await page.addStyleTag({ content: '.board-zoom,.board-tools{display:none!important}' });
      const ink = await page.evaluate(() => {
        const r = document.querySelector('.board-ink > g').getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
      const w = ink.w + 24;
      await picture(page, 'p-draw', { x: ink.x - 12, y: ink.y - 14, width: w, height: Math.min(ink.h + 26, w * 0.86) }, P);
      await ctx.close();
    }
    {
      const { ctx, page } = await stage({ width: 790, height: 900 }, 3, '&spaces=acme,side', '11:30');
      await page.evaluate(() => {
        window.realStage.place({});
        window.realStage.whole('map');
      });
      await page.waitForTimeout(500);
      await page.keyboard.press('Meta+KeyB'); // no sidebar
      await page.locator('.ab-usage').click();
      await page.waitForTimeout(1200);
      // two accounts, their names and limits: the left side of the first two cards
      const [top, left, right, bottom] = await page.evaluate(() => {
        const m = [...document.querySelectorAll('.us-meter')].map((el) => el.getBoundingClientRect());
        return [m[0].top, m[0].left, m[0].right, m[4].bottom];
      });
      await picture(page, 'p-usage', { x: left - 17, y: top - 53, width: right - left + 32, height: bottom - top + 69 }, P);
      await ctx.close();
    }
    {
      const { ctx, page } = await stage({ width: 350, height: 560 }, 3, '&spaces=acme,side&scene=proactive&proactive=off', '09:00');
      for (const lv of ['off', 'light', 'medium', 'high']) {
        await page.evaluate((x) => window.realStage.level(x), lv);
        await page.waitForTimeout(1600);
        await picture(page, `p-level-${lv}`, { x: 0, y: 0, width: 350, height: 190 }, P);
      }
      await ctx.close();
    }
  }
  // The picture of a link to the page, per language: the first screen as the agent leaves it, 1200×630
  if (!ONLY || ONLY.includes('og')) {
    for (const [at, name] of [['/', 'og'], ['/ru/', 'og-ru']]) {
      const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, colorScheme: 'dark', locale: 'en-US', reducedMotion: 'reduce' });
      await ctx.clock.install({ time: new Date('2026-12-05T09:41:00') });
      await ctx.addInitScript(() => localStorage.setItem('real-analytics', 'no'));
      const page = await ctx.newPage();
      await page.goto(origin + at);
      // the Map window less tall than on the page: the board and AJournal are in the picture too
      await page.addStyleTag({ content: '.bar-in > :not(.brand), .cta-w, .meta, .open-p, .up { visibility: hidden !important; } .world { --h1h: 345px !important; } .bar { background: none !important; border: 0 !important; }' });
      await page.waitForFunction(() => document.documentElement.matches('.thread-done.real-on'));
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(repo, 'site', 'static', `${name}.png`) });
      log(name);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
log(`wrote ${path.relative(process.cwd(), out)}/ (then: node site/build.mjs)`);
