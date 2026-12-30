// The home page's checks: the built page in a browser, as a visitor uses it. It loads nothing from outside its own address.
//   node site/build.mjs && node site/tools/serve.mjs   (or any static server over site/dist), then
//   node site/tools/home-check.mjs http://127.0.0.1:47830/real-app/ [chromium|webkit] [--only first,rail,dot,board,proactive,ask,duo,page,head,old,windows,phone,widths,newyear,from]
// Playwright comes from web/node_modules, or from the folder in PLAYWRIGHT_FROM (its package.json's folder), so a clean
// clone can be checked without npm install. Prints one line per check; exits 1 when one fails.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pw = createRequire(path.join(process.env.PLAYWRIGHT_FROM || path.join(repo, 'web'), 'package.json'))('playwright');
const cfg = JSON.parse(await readFile(path.join(repo, 'site', 'site.config.json'), 'utf8'));
const site = cfg.siteUrl.replace(/\/?$/, '/');
const base = (process.argv[2] || 'http://127.0.0.1:8080/').replace(/\/?$/, '/');
const engine = process.argv.includes('webkit') ? 'webkit' : 'chromium';
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const TAB = engine === 'webkit' ? 'Alt+Tab' : 'Tab';

const b = await pw[engine].launch();
let ok = 0;
let bad = 0;
const t = (name, pass, seen = '') => {
  if (pass) ok++;
  else bad++;
  console.log(pass ? `ok    ${name}` : `FAIL  ${name}  ${typeof seen === 'string' ? seen : JSON.stringify(seen)}`);
};
const errors = [];
async function open(o = {}, { lang = '', hash = '', init } = {}) {
  const c = await b.newContext({ viewport: { width: 1440, height: 900 }, ...o });
  if (init) await c.addInitScript(init);
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  p.on('request', (r) => !r.url().startsWith(base) && !/^(data|blob|about):/.test(r.url()) && errors.push(`outside: ${r.url()}`));
  await p.goto(`${base}${lang}${hash}`);
  return p;
}
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, ...(engine === 'chromium' ? { isMobile: true } : {}) };
const until = (p, fn, arg, ms = 12000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const toTop = (p, sel, dy = 0) => p.evaluate(([s, y]) => scrollTo({ top: document.querySelector(s).getBoundingClientRect().top + scrollY + y, behavior: 'instant' }), [sel, dy]);
const stageOf = (p, sel) => p.$(`${sel} iframe`).then((f) => f && f.contentFrame());
const part = async (name, fn) => {
  if (only && !only.includes(name)) return;
  console.log(`# ${name}`);
  try {
    await fn();
  } catch (e) {
    t(`${name} ran to its end`, false, e.message.split('\n').slice(0, 4).join(' '));
  }
};

await part('first', async () => {
  const p = await open();
  await p.waitForFunction(() => document.documentElement.classList.contains('thread-done'), null, { timeout: 30000 });
  const app = p.frameLocator('.real-app');
  const F = () => p.frame({ url: /stage\.html\?(?!.*scene)/ });
  for (const [x, y, what] of [[1000, 200, 'the Map'], [1200, 700, 'AJournal']]) {
    await p.mouse.move(x, y);
    await p.mouse.wheel(0, 300);
    t(`the wheel over ${what} scrolls the page`, await until(p, () => scrollY > 120, null, 2000));
    await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await p.waitForTimeout(250);
  }
  const cut = await F().evaluate(() => {
    const w = document.querySelector('.piece[data-piece=map]').getBoundingClientRect();
    return [...document.querySelectorAll('.piece[data-piece=map] .ml')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.right > w.right || r.bottom > w.bottom || r.left < w.left;
    }).map((e) => e.textContent);
  });
  t('no name on the Map is cut', !cut.length, cut);
  await app.locator('.moment-yes').click();
  t('Yes: the message shows in the card’s place', await until(F(), () => /Go on with the login tests/.test(document.querySelector('.stage-chat')?.innerText)));
  t('and the agent answers', await until(F(), () => /Login is covered too/.test(document.querySelector('.stage-chat')?.innerText)));
  t('no permissions line and no survey', !/bypass|How useful/.test(await app.locator('.stage-chat').innerText()));
  for (const n of ['map', 'board', 'journal']) {
    await p.locator(`.p-${n} .open-p`).click();
    t(`Open ${n}: the whole app`, await until(F(), () => !!document.querySelector('.whole-app .titlebar')));
    await p.waitForTimeout(700);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(60);
    const s = await F().evaluate(() => ({ spin: document.querySelectorAll('.pieces .spinner').length, notes: document.querySelectorAll('.pieces .jn-entry').length, ink: document.querySelectorAll('.pieces .board-ink > g > *').length, chats: realStage.settled() }));
    t(`Esc closes ${n}, the windows are still full`, !s.spin && s.notes >= 2 && s.ink > 4 && s.chats, s);
    await p.waitForTimeout(300);
    t(`and the focus is back on its Open`, await p.evaluate((k) => document.activeElement === document.querySelector(`.p-${k} .open-p`), n));
  }
  await p.context().close();
});

await part('rail', async () => {
  const p = await open();
  await p.waitForFunction(() => document.documentElement.classList.contains('thread-done'), null, { timeout: 30000 });
  t('on the first screen the thread has its own end', await p.evaluate(() => !document.querySelector('#rail').classList.contains('on')));
  const before = await p.evaluate(() => { const r = document.querySelector('.runner').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  // at the moment the scroll agent takes the dot over, it stands where the thread's dot stood
  let jump = null;
  for (let y = 0; y < 900 && jump === null; y += 20) {
    const a = await p.evaluate(async (to) => {
      const was = document.querySelector('.runner').getBoundingClientRect();
      scrollTo({ top: to, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const on = document.querySelector('#rail').classList.contains('on');
      const r = document.querySelector('.rail-dot').getBoundingClientRect();
      return { on, dy: Math.abs(r.y + r.height / 2 - (was.y + was.height / 2)), x: r.x + r.width / 2 };
    }, y);
    if (a.on) jump = a;
  }
  t('the scroll agent takes the dot over where it is', jump && jump.dy < 60 && Math.abs(jump.x - before.x) < 1.5, { jump, before });
  const sees = () => p.evaluate(() => ({ t: document.querySelector('.rail-time').textContent, s: document.querySelector('.rail-say').textContent, y: scrollY }));
  await toTop(p, '#board', -200);
  await p.waitForTimeout(500);
  let s = await sees();
  t('its clock shows the chapter’s time', s.t >= '10:00' && s.t < '11:30', s);
  await toTop(p, '#night', -200);
  await p.waitForTimeout(500);
  t('at night it is grey and quiet', await p.evaluate(() => document.querySelector('#rail').classList.contains('asleep')) && /quiet hours/.test((await sees()).s));
  const box = await p.locator('.rail-hit').boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height + 40, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(500);
  t('dragging it scrolls to the end, and it says done', await p.evaluate(() => scrollY + innerHeight > document.documentElement.scrollHeight - 4) && (await sees()).s === 'done', await sees());
  const n = await p.locator('.rail-ticks i').count();
  t('a mark per chapter', n >= 9, n);
  await p.locator('.rail-ticks i').nth(1).click({ force: true });
  await p.waitForTimeout(1600);
  t('a mark leads to its chapter', await p.evaluate(() => { const r = document.querySelector('#board .when').getBoundingClientRect(); return r.top > 60 && r.top < 520; }));
  await p.locator('.up').click();
  t('the button at its end leads to the top', await until(p, () => scrollY < 2, null, 4000));
  await p.waitForTimeout(400);
  t('and the thread has its end again', await p.evaluate(() => !document.querySelector('#rail').classList.contains('on')));
  await p.context().close();
});

await part('board', async () => {
  const p = await open();
  await p.waitForTimeout(1200);
  await toTop(p, '#board-live', -120);
  t('the board and its chat come alive', await until(p, () => document.querySelector('#board-live .live').classList.contains('live-on'), null, 25000));
  t('it plays its three steps once', await until(p, () => document.querySelector('[data-step="3"]').classList.contains('on'), null, 12000));
  const f = await stageOf(p, '#board-live');
  t('the chat got the board', await until(f, () => /Board "Launch page": the picture is attached/.test(document.querySelector('.xterm-rows')?.textContent.replace(/\s+/g, ' ') || document.body.innerText)));
  t('the agent’s sticky is on the board', await until(f, () => /Thescreenshotistaken/.test([...document.querySelectorAll('.board-ink')].map((e) => e.textContent).join('').replace(/\s+/g, '')), null, 12000));
  await p.locator('[data-step="1"]').click();
  await p.waitForTimeout(600);
  t('the first step starts over', await until(p, () => document.querySelector('[data-step="1"]').classList.contains('on'), null, 12000));
  await p.context().close();
  const q = await open({ reducedMotion: 'reduce' });
  await q.waitForTimeout(800);
  await toTop(q, '#board-live', -120);
  await until(q, () => document.querySelector('#board-live .live').classList.contains('live-on'), null, 25000);
  await q.waitForTimeout(2500);
  t('reduced motion: it waits for a click', await q.evaluate(() => document.querySelector('[data-step="1"]').classList.contains('on')));
  await q.context().close();
});

await part('proactive', async () => {
  const p = await open();
  await p.waitForTimeout(1200);
  await toTop(p, '#proactive', 20);
  t('the panel comes alive', await until(p, () => document.querySelector('#pro-live .live').classList.contains('live-on'), null, 25000));
  t('it starts Off', await p.evaluate(() => document.querySelector('[data-level="off"]').getAttribute('aria-checked') === 'true'));
  const f = await stageOf(p, '#pro-live');
  t('then the slider goes to Light and a card comes', await until(f, () => /Write the login tests/.test(document.body.innerText), null, 10000) && await p.evaluate(() => document.querySelector('[data-level="light"]').getAttribute('aria-checked') === 'true'));
  await p.locator('[data-level="high"]').click();
  t('High in the list moves the slider', await until(f, () => /up to 8 a day/i.test(document.body.innerText)));
  t('and brings more cards', await until(f, () => document.querySelectorAll('.moment').length >= 2));
  await f.locator('.pv-stop, .pv-level, [role=slider] ~ button, .pv-slider button').first().click().catch(() => {});
  await p.locator('[data-level="high"]').focus();
  await p.keyboard.press('ArrowUp');
  t('arrow keys walk the levels', await p.evaluate(() => document.activeElement.dataset.level === 'medium' && document.activeElement.getAttribute('aria-checked') === 'true'));
  await p.context().close();
});

await part('ask', async () => {
  const p = await open();
  await p.waitForTimeout(800);
  await toTop(p, '#ask', 200);
  await p.mouse.move(300, 300);
  await p.mouse.move(340, 340);
  const cap = (re, ms) => until(p, (s) => new RegExp(s).test(document.querySelector('#hero-cap').textContent), re, ms);
  t('the window opens with a pick', await until(p, () => document.querySelector('#hero-win').classList.contains('live-on'), null, 25000) && await cap('Real picked fix-login-bug'));
  await p.click('[data-task="Show yearly prices first"]');
  t('another task, another chat', await cap('picked pricing-page'), await p.textContent('#hero-cap'));
  await p.click('[data-send]');
  t('Send it: the chat works', await cap('pricing-page has it'), await p.textContent('#hero-cap'));
  t('and finishes', await cap('pricing-page is done', 15000), await p.textContent('#hero-cap'));
  await toTop(p, '#ajournal');
  for (const k of ['agent', 'note', 'voice']) {
    await p.click(`#kt-${k}`);
    t(`AJournal: ${k}`, await until(p, (x) => !document.querySelector(`#kp-${x}`).hidden && [...document.querySelectorAll('.k-panel')].filter((e) => !e.hidden).length === 1, k, 3000));
  }
  await p.context().close();
});

await part('duo', async () => {
  const p = await open();
  await p.waitForTimeout(800);
  await toTop(p, '#sync');
  t('the Mac comes alive', await until(p, () => document.querySelector('#duo-mac').classList.contains('live-on'), null, 25000));
  await p.waitForTimeout(900);
  await p.locator('#duo-ios .ios-a').first().click();
  t('an answer on the iPhone', await until(p, () => /on the iPhone|on your phone|answered/i.test(document.querySelector('#sync-t').textContent)), await p.textContent('#sync-t'));
  const f = await stageOf(p, '#duo-mac');
  t('is in the Mac’s session', await until(f, () => /Yes, follow the system/.test(document.querySelector('.xterm-rows').textContent)));
  t('and in the terminal', /Yes, follow the system/.test(await p.textContent('#term')));
  await p.waitForTimeout(1500);
  const times = await f.evaluate(() => [...document.querySelectorAll('.xterm-rows > div')].filter((r) => /^> Yes, follow the system/.test(r.textContent)).length);
  t('once, not once per copy of the app', times === 1, `${times} times`);
  await p.context().close();
});

await part('page', async () => {
  for (const [lang, en] of [['', true], ['ru/', false]]) {
    const p = await open({}, { lang });
    await p.waitForTimeout(600);
    const s = await p.evaluate(() => ({
      lang: document.documentElement.lang,
      h1: document.querySelector('h1').innerText,
      left: /\[\[|\|\||\{\{|\}\}/.test(document.body.innerHTML),
      faq: document.querySelectorAll('.faq-r details').length,
      ids: [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')).filter((x) => x.length > 1 && !document.querySelector(x)),
      hrefs: [...new Set([...document.querySelectorAll('a[href]')].map((a) => a.href.split('#')[0]))],
      src: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.getClientRects().length).map((i) => i.src),
    }));
    t(`${lang || 'en/'}: language and headline`, s.lang === (en ? 'en' : 'ru') && (en ? /Talk to your agents/ : /Говорите с агентами/).test(s.h1), s);
    t(`${lang || 'en/'}: no template marks left`, !s.left);
    t(`${lang || 'en/'}: questions and every #link`, s.faq >= 10 && !s.ids.length, s.ids);
    t(`${lang || 'en/'}: no broken picture`, !s.src.length, s.src);
    const miss = [];
    for (const u of s.hrefs.filter((x) => x.startsWith(base) || x.startsWith(site))) {
      const r = await p.request.get(u.replace(site, base));
      if (!r.ok()) miss.push(u);
    }
    t(`${lang || 'en/'}: every link of the site opens`, !miss.length, miss);
    const v = await p.evaluate(() => { const x = document.querySelector('#demo video'); return { file: x.dataset.src, before: !!(x.currentSrc || x.poster), label: [...document.querySelectorAll('[data-demo]')].map((b) => `${b.getAttribute('aria-label') || ''} ${b.textContent}`.trim()).join(' ') }; });
    const secs = /clip\.mp4/.test(v.file) ? cfg.clipSeconds : cfg.guideSeconds;
    t(`${lang || 'en/'}: the video button says how long ${v.file.split('/').pop()} is`, v.label.includes(`0:${secs}`) && v.label.includes(en ? `${secs}-second video` : `Видео, ${secs} секунд`), v);
    t(`${lang || 'en/'}: nothing of the video loads before a click`, !v.before, v);
    await p.locator('[data-demo]:visible').first().click();
    t(`${lang || 'en/'}: the video opens`, await p.evaluate(() => document.querySelector('#demo').open));
    const len = await until(p, () => document.querySelector('#demo video').duration > 0, null, 8000) ? await p.evaluate(() => { const x = document.querySelector('#demo video'); return { s: x.duration, muted: x.muted, w: x.videoWidth / x.videoHeight, box: x.clientWidth / x.clientHeight }; }) : null;
    t(`${lang || 'en/'}: it is that long, has its sound on and fits its frame`, len && Math.abs(len.s - secs) < 2.5 && !len.muted && Math.abs(len.w - len.box) < 0.02, len);
    await p.keyboard.press('Escape');
    t(`${lang || 'en/'}: Esc closes it`, await until(p, () => !document.querySelector('#demo').open && document.querySelector('#demo video').paused, null, 3000));
    await p.locator('.faq-r summary').nth(1).click();
    t(`${lang || 'en/'}: a question opens`, await p.evaluate(() => document.querySelectorAll('.faq-r details')[1].open));
    await p.context().close();
  }
  const p = await open();
  await p.waitForTimeout(1500);
  for (const [href] of [['#board'], ['#ajournal'], ['#proactive'], ['#faq']]) {
    await p.locator(`.nav a[href="${href}"]`).click();
    await p.waitForTimeout(1300);
    const y = await p.evaluate((x) => [...document.querySelectorAll(`${x} .when, ${x} h2`)].map((e) => Math.round(e.getBoundingClientRect().top)).filter((v) => v > 0)[0], href);
    t(`the menu leads to ${href}`, y > 50 && y < 420, y);
  }
  await p.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); document.activeElement?.blur(); });
  const seen = [];
  for (let i = 0; i < 110; i++) {
    await p.keyboard.press(TAB);
    const s = await p.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); return { x: (a.getAttribute('aria-label') || a.textContent).trim().slice(0, 34), shown: r.width > 0 && r.bottom > 0 && r.top < innerHeight, tag: a.tagName }; });
    seen.push(s);
    if (/Text-only/.test(s.x)) break;
  }
  t('Tab goes from the bar to the last link', /Text-only/.test(seen.at(-1).x), seen.map((s) => s.x).join(' / '));
  t('and every stop is on screen', seen.every((s) => s.shown || s.tag === 'BODY' || s.tag === 'IFRAME'), seen.filter((s) => !s.shown));
  await p.context().close();
  const c = await b.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
  const q = await c.newPage();
  await q.goto(base);
  const words = await q.evaluate(() => document.body.innerText).catch(() => '');
  t('without JavaScript the words and the pictures are there', (await q.locator('h1').innerText()).includes('Talk to your agents') && await q.locator('.p-map img:visible').count() > 0 && !(await q.locator('#rail').isVisible()), words.slice(0, 80));
  await c.close();
  const x = await open({}, { hash: '#text-only' });
  await x.waitForTimeout(700);
  t('text only: no frames, no windows', await x.evaluate(() => !document.querySelector('iframe') && ![...document.querySelectorAll('.frame, .drive, .live')].some((e) => e.getClientRects().length)));
  await x.context().close();
});

await part('windows', async () => {
  const p = await open({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' }, {
    init: () => {
      Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'Win32' });
      Object.defineProperty(Navigator.prototype, 'userAgentData', { configurable: true, get: () => ({ platform: 'Windows' }) });
    },
  });
  await p.waitForFunction(() => document.documentElement.classList.contains('thread-done'), null, { timeout: 30000 });
  t('Windows comes first', /Windows/.test(await p.locator('.first .btn-primary:visible').innerText()), await p.locator('.first .btn-primary:visible').innerText());
  t('its keys are shown', await p.locator('#ask .sh-p .k-win').isVisible() && !(await p.locator('#ask .sh-p .k-mac').isVisible()));
  await p.locator('.p-map .open-p').click();
  await p.waitForTimeout(1200);
  const f = p.frame({ url: /stage\.html\?(?!.*scene)/ });
  t('the app has no Enter and no VS Code there', await f.evaluate(() => ![...document.querySelectorAll('.whole-app button')].some((x) => x.getClientRects().length && /^(Enter|Close)$/.test(x.textContent.trim()))));
  await p.context().close();
});

await part('dot', async () => {
  // the label beside the blue dot never stands on words or on a picture, at any width, all the way down
  for (const [lang, w, h] of [['', 320, 640], ['', 390, 844], ['', 768, 1024], ['', 900, 900], ['', 1024, 800], ['', 1240, 800], ['', 1440, 900], ['ru/', 1440, 900], ['', 1720, 1000], ['', 1920, 1080]]) {
    const p = await open({ viewport: { width: w, height: h }, reducedMotion: 'reduce' }, { lang });
    await p.waitForTimeout(700);
    const s = await p.evaluate(async () => {
      const wait = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const hits = [];
      let seen = 0;
      for (let y = 0; y < document.documentElement.scrollHeight - innerHeight; y += Math.round(innerHeight / 7)) {
        scrollTo({ top: y, behavior: 'instant' });
        await wait();
        await wait();
        const tag = document.querySelector('.rail-tag');
        const t = tag.getBoundingClientRect();
        const shown = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity === 0) return false; } return true; };
        if (!t.width || !shown(tag)) continue;
        seen++;
        const over = (r) => r.width > 1 && r.height > 1 && r.right > t.left + 1 && r.left < t.right - 1 && r.bottom > t.top + 1 && r.top < t.bottom - 1;
        const walk = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.data.trim() || n.parentElement.closest('#rail, .sr')) continue; // .sr: words for screen readers, not seen
          const g = document.createRange();
          g.selectNodeContents(n);
          if (over(g.getBoundingClientRect()) && [...g.getClientRects()].some(over) && shown(n.parentElement)) hits.push(`${y}: ${n.data.trim().slice(0, 30)}`);
        }
        for (const el of document.querySelectorAll('main img, main iframe')) if (over(el.getBoundingClientRect()) && shown(el)) hits.push(`${y}: ${el.tagName} ${(el.currentSrc || el.src || '').split('/').pop()}`);
      }
      return { seen, hits: [...new Set(hits)].slice(0, 5) };
    });
    t(`${lang || 'en/'}${w}: the label at the dot covers nothing`, s.seen > 3 && !s.hits.length, s);
    await p.context().close();
  }
});

await part('head', async () => {
  for (const lang of ['', 'ru/']) {
    const p = await open({}, { lang });
    const s = await p.evaluate(() => ({
      robots: document.querySelector('meta[name=robots]')?.content || '',
      canonical: document.querySelector('link[rel=canonical]')?.href,
      alternates: [...document.querySelectorAll('link[rel=alternate][hreflang]')].map((l) => `${l.hreflang} ${l.href}`),
      og: document.querySelector('meta[property="og:image"]')?.content,
      description: document.querySelector('meta[name=description]').content,
      ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((x) => JSON.parse(x.textContent)),
      faq: [...document.querySelectorAll('.faq-r summary')].map((x) => x.textContent.trim()),
      ga: [...document.scripts].some((x) => /googletagmanager/.test(x.src)),
    }));
    const n = lang || 'en/';
    t(`${n}: open to search, with its own address`, !/noindex/.test(s.robots) && s.canonical === site + lang, s);
    t(`${n}: the other languages are named`, ['en', 'ru', 'zh-Hans', 'x-default'].every((l) => s.alternates.some((a) => a.startsWith(`${l} `))), s.alternates);
    const flat = s.ld.flatMap((x) => x['@graph'] || [x]);
    const app = flat.find((x) => /Application/.test(x['@type']));
    const faq = flat.find((x) => x['@type'] === 'FAQPage');
    t(`${n}: the app and the questions for search engines`, app?.softwareVersion && faq?.mainEntity.length === s.faq.length && faq.mainEntity.every((q) => s.faq.includes(q.name)), { app: app?.softwareVersion, faq: faq?.mainEntity.length, page: s.faq.length });
    const img = await p.request.get(s.og.replace(site, base));
    t(`${n}: its picture for links`, img.ok() && /image\/png/.test(img.headers()['content-type'] || ''), s.og);
    t(`${n}: no analytics before Allow`, !s.ga);
    if (cfg.gaMeasurementId) {
      t(`${n}: it asks`, await until(p, () => !document.querySelector('#consent').hidden, null, 5000));
      await p.locator('#consent [data-consent=no]').click();
      t(`${n}: No closes it and loads nothing`, await until(p, () => document.querySelector('#consent').hidden && ![...document.scripts].some((x) => /googletagmanager/.test(x.src)), null, 3000));
    }
    // What the release does not have yet is marked wherever it is shown, and only while the config says so
    const marks = await p.evaluate(() => ({ board: !!document.querySelector('#board .nx'), proactive: !!document.querySelector('#proactive .nx'), night: !!document.querySelector('#night .nx'), first: document.querySelectorAll('#world .nx').length, all: document.querySelectorAll('.nx').length }));
    t(`${n}: ${cfg.nextVersion ? 'Board and Proactive say they are in the next version' : 'no mark of the next version is left'}`, cfg.nextVersion ? marks.board && marks.proactive && marks.night && marks.first >= 2 : !marks.all, marks);
    if (cfg.nextVersion) t(`${n}: the description promises neither`, !/board|nudge|proactive|доск|напомн/i.test(s.description), s.description);
    await p.context().close();
  }
  const p = await open();
  const map = await (await p.request.get(`${base}sitemap.xml`)).text();
  t('the sitemap has the home pages and no old address', map.includes(`<loc>${site}</loc>`) && map.includes(`<loc>${site}ru/</loc>`) && map.includes(`<loc>${site}zh/</loc>`) && !map.includes('/lab/'));
  const llms = await (await p.request.get(`${base}llms.txt`)).text();
  t('llms.txt says what is in the next version', /## In the next version/.test(llms) === !!cfg.nextVersion && /Board/.test(llms));
  await p.context().close();
});

await part('old', async () => {
  for (const [from, to] of [['lab/', ''], ['ru/lab/', 'ru/'], ['lab/#faq', '#faq']]) {
    const p = await open();
    await p.goto(base + from);
    t(`/${from} leads to /${to}`, await until(p, (u) => location.href === u, base + to, 5000), p.url());
    await p.context().close();
  }
  // the old page's #links: each opens a part of this one, on a computer and on a phone
  for (const [name, o] of [['computer', {}], ['phone', PHONE]]) {
    for (const id of ['spaces', 'ajournal', 'map', 'faq', 'session', 'remote', 'palette', 'model', 'features', 'why', 'download']) {
      const p = await open(o, { hash: `#${id}` });
      await p.waitForTimeout(900);
      const s = await p.evaluate((x) => {
        const el = document.getElementById(x);
        return { there: !!el, y: Math.round(scrollY), seen: [...document.querySelectorAll('main h1, main h2')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.top > 40 && r.top < innerHeight * 0.75; }).map((e) => e.textContent.trim().slice(0, 40)) };
      }, id);
      t(`${name}: #${id} still leads somewhere`, s.there && s.seen.length > 0 && (id === 'map' || s.y > 200), s);
      await p.context().close();
    }
  }
});

// ?from= of a post's link goes to the download buttons and through the site's pages, and leaves nothing in the browser
await part('from', async () => {
  const dl = (p) => p.evaluate(() => [...document.querySelectorAll('a[href^="https://dl."]')].map((a) => a.href));
  const p = await open({}, { lang: '?from=Reddit&utm_source=x' });
  const links = await dl(p);
  t('every download link says from=reddit and where it is', links.length > 0 && links.every((x) => /\/(mac|windows)\?src=(hero|end)&from=reddit$/.test(x)), links);
  await p.route('https://dl.real-agents.dev/**', (r) => r.fulfill({ status: 204 }));
  const [asked] = await Promise.all([p.waitForRequest(/dl\.real-agents\.dev/), p.locator('.first a[data-dl]:visible').first().click()]);
  t('the click asks for that address', /src=hero&from=reddit$/.test(asked.url()), asked.url());
  errors.splice(0, errors.length, ...errors.filter((e) => !e.startsWith('outside: https://dl.')));
  t('#links of the page stay as they are', await p.evaluate(() => [...document.querySelectorAll('.nav a[href*="#"]')].every((a) => a.getAttribute('href').startsWith('#'))));
  await p.locator('.langs a').first().click();
  await p.waitForURL(/\/ru\/\?from=reddit$/);
  t('the other language keeps it', (await dl(p)).every((x) => x.endsWith('&from=reddit')));
  await p.goto(`${base}blog/many-coding-agents/?from=habr`);
  const home = await p.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href).find((x) => /#download$/.test(x)) || document.querySelector('.bar a[href]').href);
  await p.goto(home);
  t('from an article to the home page too', /[?]from=habr/.test(p.url()) && (await dl(p)).every((x) => x.endsWith('&from=habr')), p.url());
  const kept = await p.evaluate(() => ({ cookie: document.cookie, stored: JSON.stringify([{ ...localStorage }, { ...sessionStorage }]) }));
  t('no cookie and nothing about it in the storage', !kept.cookie && !/reddit|habr/.test(kept.stored), kept);
  await p.goto(`${base}lab/?from=hn`);
  t('an old address passes it on', await until(p, (u) => location.href === u, `${base}?from=hn`, 5000), p.url());
  await p.goto(`${base}?from=%22%3E%3Cb%3E`);
  t('a word that is not a word is dropped', (await dl(p)).every((x) => !x.includes('from=')));
  await p.goto(base);
  t('without ?from the links are as before', (await dl(p)).every((x) => /\?src=(hero|end)$/.test(x)));
  await p.context().close();
  const m = await open(PHONE, { lang: '?from=v2ex', init: () => { navigator.share = async (x) => { window.shared = x.url; }; } });
  await m.locator('[data-share]:visible').first().click();
  t('a phone sends the computer a link with it', (await m.evaluate(() => window.shared)) === `${site}?from=v2ex`, await m.evaluate(() => window.shared));
  await m.context().close();
});

await part('phone', async () => {
  for (const lang of ['', 'ru/']) {
    const n = lang || 'en/';
    for (const [w, h] of [[360, 640], [375, 667], [390, 844], [390, 664], [430, 932]]) {
      const p = await open({ ...PHONE, viewport: { width: w, height: h } }, { lang });
      await p.waitForTimeout(900);
      const s = await p.evaluate(() => {
        const b = (q) => document.querySelector(q).getBoundingClientRect();
        return { end: Math.round(b('#pw').bottom), win: Math.round(b('.pw-view').height), btn: Math.round(b('[data-share]').bottom), h: innerHeight, screens: +(document.documentElement.scrollHeight / innerHeight).toFixed(1), over: document.documentElement.scrollWidth - innerWidth };
      });
      t(`${n}${w}x${h}: headline, button and window fit the first screen`, s.end <= s.h + 1 && s.btn < s.h && s.win >= 150 && s.over <= 0, s);
      if (h === 844) t(`${n}: the page is ten screens at most`, s.screens <= 10, s.screens);
      await p.context().close();
    }
    const p = await open(PHONE, { lang });
    await p.waitForTimeout(500);
    t(`${n}: the window walks from the Map to Proactive and back`, await until(p, () => document.querySelector('#pp-map').classList.contains('end') && document.querySelector('#pt-map').getAttribute('aria-selected') === 'true', null, 25000));
    await p.locator('#pt-journal').tap();
    t(`${n}: a tab shows its view`, await until(p, () => document.querySelector('#pt-journal').getAttribute('aria-selected') === 'true' && document.querySelector('#pw-view').scrollLeft > 100, null, 4000));
    await p.locator('#menu summary').tap();
    const items = await p.locator('#menu .menu-in a:visible').count();
    t(`${n}: one tap opens the menu`, items >= 8, items);
    await p.locator('#menu .menu-in a[href$="#faq"]').tap();
    t(`${n}: and it leads to the questions`, await until(p, () => { const r = document.querySelector('#faq h2').getBoundingClientRect(); return !document.querySelector('#menu').open && r.top > 40 && r.top < innerHeight * 0.6; }, null, 5000));
    const sc = await p.evaluate(() => { document.querySelector('#answer').scrollIntoView({ behavior: 'instant' }); return scrollY; });
    t(`${n}: the answer is right after the first screen`, sc < 1000, sc);
    const yes = p.locator('#ans-ios .ios-a').first();
    await yes.tap();
    t(`${n}: a tap answers the agent, and it goes to work`, await until(p, () => document.querySelector('.p-sync [data-state=working]'), null, 4000));
    t(`${n}: then it is done on the Mac and in the terminal`, await until(p, () => document.querySelectorAll('.p-sync [data-state=done]').length >= 2, null, 9000));
    if (cfg.gaMeasurementId) {
      const strip = () => p.evaluate(() => { const c = document.querySelector('#consent'); return !c.hidden && getComputedStyle(c).visibility === 'visible' && c.getBoundingClientRect().top < innerHeight - 10; });
      t(`${n}: the question about analytics is not over the answers`, !(await strip()));
      await toTop(p, '#ask');
      t(`${n}: it comes after them`, await until(p, () => document.querySelector('#consent').classList.contains('in'), null, 3000) && (await p.waitForTimeout(500), await strip()));
      await toTop(p, '#answer', 60);
      await p.waitForTimeout(700);
      t(`${n}: and steps aside when they are back`, !(await strip()));
      await toTop(p, '#ask');
      await p.waitForTimeout(700);
      await p.locator('#consent [data-consent=no]').tap();
    }
    const sides = await p.evaluate(async () => {
      const at = [];
      for (const id of ['answer', 'board', 'ajournal', 'proactive', 'faq']) {
        document.getElementById(id).scrollIntoView({ behavior: 'instant' });
        await new Promise((r) => setTimeout(r, 900));
        const [a, b] = ['.rail-dot', '.rail-tag'].map((s) => document.querySelector(s).getBoundingClientRect());
        at.push([id, b.top > a.top && b.bottom <= innerHeight]);
      }
      return at;
    });
    t(`${n}: the time is under the dot in every scene`, sides.every((x) => x[1]), sides);
    await p.locator('[data-route="3"]:visible').first().tap();
    t(`${n}: another task, another chat`, await until(p, () => /next-post/.test(document.querySelector('#route-cap').textContent), null, 4000), await p.textContent('#route-cap'));
    await p.locator('#p-levels [data-lv=medium]').tap();
    t(`${n}: a level changes the picture`, await until(p, () => /p-level-medium/.test(document.querySelector('#p-level').currentSrc), null, 4000));
    const small = await p.evaluate(() => [...document.querySelectorAll('a[href], button, summary')].filter((e) => e.getClientRects().length && !e.closest('p, dd, .copy, .foot-me, .skip, .menu:not([open]) .menu-in')).map((e) => ({ t: (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 24), r: (() => { const r = e.getBoundingClientRect(); const a = getComputedStyle(e, '::after'); const grow = a.content !== 'none' && a.position === 'absolute' ? Math.max(0, -parseFloat(a.top) || 0) + Math.max(0, -parseFloat(a.bottom) || 0) : 0; return [Math.round(r.width), Math.round(r.height + grow)]; })() })).filter((x) => x.r[1] < 44 || x.r[0] < 40));
    t(`${n}: everything to tap is 44 px high`, !small.length, small);
    t(`${n}: no live window loads by itself`, await p.evaluate(() => !document.querySelector('iframe')));
    await p.context().close();
  }
  // Send to your computer: the system's sheet where there is one, else the link is copied
  const p = await open(PHONE, { init: () => { window.__shared = []; Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: (x) => (window.__shared.push(x), Promise.resolve()) }); } });
  await p.waitForTimeout(500);
  await p.locator('[data-share]:visible').first().tap();
  t('Send to your computer opens Share with the link', await until(p, (u) => window.__shared[0]?.url?.startsWith(u), site, 3000), await p.evaluate(() => window.__shared));
  await p.context().close();
  const q = await open(PHONE, { init: () => { Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: undefined }); window.__copied = []; Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => ({ writeText: (x) => (window.__copied.push(x), Promise.resolve()) }) }); } });
  await q.waitForTimeout(500);
  await q.locator('[data-share]:visible').first().tap();
  t('and copies it without Share', await until(q, (u) => window.__copied[0]?.startsWith(u) && /copied/i.test(document.querySelector('[data-share]').textContent), site, 3000), await q.evaluate(() => window.__copied));
  await q.context().close();
  // on its side, and with large text
  const s = await open({ ...PHONE, viewport: { width: 844, height: 390 } });
  await s.waitForTimeout(900);
  const land = await s.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, win: Math.round(document.querySelector('#pw').getBoundingClientRect().bottom), h: innerHeight }));
  t('on its side: two columns on one screen', land.over <= 0 && land.win <= land.h + 1, land);
  await s.context().close();
  for (const lang of ['', 'ru/']) {
    const x = await open({ ...PHONE, viewport: { width: 375, height: 667 } }, { lang });
    await x.addStyleTag({ content: 'html { font-size: 24px !important; }' });
    await x.waitForTimeout(700);
    const big = await x.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, cut: [...document.querySelectorAll('main h1, main h2, main p, main .btn')].filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible').map((e) => e.textContent.trim().slice(0, 30)) }));
    t(`${lang || 'en/'}: large text stays inside`, big.over <= 0 && !big.cut.length, big);
    await x.context().close();
  }
});

await part('widths', async () => {
  for (const lang of ['', 'ru/']) {
    for (const w of [320, 360, 375, 390, 430, 640, 768, 820, 900, 1024, 1180, 1280, 1440, 1728, 1920]) {
      const p = await open({ viewport: { width: w, height: w < 900 ? 800 : 900 } }, { lang });
      await p.waitForTimeout(350);
      const s = await p.evaluate(() => ({
        over: document.documentElement.scrollWidth - innerWidth,
        h1: Math.round(document.querySelector('h1').scrollWidth - document.querySelector('h1').clientWidth),
        lines: Math.round(document.querySelector('h1').getBoundingClientRect().height / parseFloat(getComputedStyle(document.querySelector('h1')).lineHeight)),
      }));
      t(`${lang || 'en/'}${w}: nothing sideways, the headline in two lines`, s.over <= 0 && s.h1 <= 0 && s.lines === 2, s);
      if (w >= 768) {
        const pro = await p.evaluate(() => {
          const text = document.querySelector('.p-pro figcaption span:not(.nx)');
          const cut = innerWidth < 900 ? [...document.querySelectorAll('.pane .slot')].filter((el) => { const i = el.querySelector('img'); return Math.abs(el.clientWidth / el.clientHeight - i.getAttribute('width') / i.getAttribute('height')) > 0.03; }).map((el) => el.parentElement.dataset.piece) : [];
          return { rows: Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight)), cut };
        });
        t(`${lang || 'en/'}${w}: Proactive's words have room, no picture is cut`, pro.rows <= 3 && !pro.cut.length, pro);
      }
      await p.context().close();
    }
  }
});

// src/home/newyear.js: a few days a year, by the visitor's date (the clock is set here, so this works all year)
if (cfg.newYear) await part('newyear', async () => {
  const at = async (date, o = {}, more = {}) => {
    const p = await open({ viewport: { width: 1440, height: 900 }, ...o }, { lang: more.lang, init: `{ const T = +new Date(${date}); const now = Date.now(); const D = Date; window.__skip = 0; Date = class extends D { constructor(...a) { a.length ? super(...a) : super(T + D.now() - now + window.__skip); } static now() { return T + D.now() - now + window.__skip; } }; new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__cls = (window.__cls || 0) + (e.hadRecentInput ? 0 : e.value)))).observe({ type: 'layout-shift', buffered: true }); }` });
    await p.waitForTimeout(more.wait ?? 700);
    return p;
  };
  const sees = (p) => p.evaluate(() => ({ snow: document.querySelectorAll('.ny-snow').length, box: document.querySelectorAll('.ny-lights').length, wish: document.querySelector('.ny-wish')?.textContent || '' }));
  const picture = (p) => p.evaluate(() => document.querySelector('.ny-snow').toDataURL());
  const moves = async (p) => { const a = await picture(p); await p.waitForTimeout(400); return a !== await picture(p); };
  for (const [name, date, on] of [['5 December, the clock of the link pictures', '2026, 11, 5, 9, 41', false], ['26 December', '2026, 11, 26, 12', true], ['7 January, the last minute', '2027, 0, 7, 23, 58', true], ['8 January', '2027, 0, 8, 0, 0, 1', false]]) {
    for (const [lang, words] of [['', 'Happy New Year!'], ['ru/', 'С Новым годом!']]) {
      const p = await at(date, {}, { lang });
      const s = await sees(p);
      t(`${lang || 'en/'}${name}: ${on ? 'it is there' : 'nothing of it'}`, on ? s.snow === 1 && s.box === 1 && s.wish === words : !s.snow && !s.box && !s.wish, s);
      await p.context().close();
    }
  }
  const p = await at('2027, 0, 7, 12');
  await p.waitForFunction(() => document.documentElement.classList.contains('thread-done'), null, { timeout: 30000 });
  await p.waitForTimeout(800);
  const look = await p.evaluate(() => {
    const words = (e) => { const l = document.createRange(); l.selectNodeContents(e); return l; }; // a line of text ends where its words end
    const r = (e) => (e.matches('p') ? words(e) : e).getBoundingClientRect();
    const c = document.querySelector('.ny-snow');
    const k = c.width / r(c).width;
    const g = c.getContext('2d');
    const lit = [...document.querySelectorAll('.say .btn, .say .lede-w, .say .watch, .say .meta')].filter((e) => r(e).width).filter((e) => g.getImageData((r(e).left - r(c).left) * k, (r(e).top - r(c).top) * k, r(e).width * k, r(e).height * k).data.some((v, i) => i % 4 === 3 && v)).length;
    const hidden = [c, document.querySelector('.ny-lights')].every((e) => e.getAttribute('aria-hidden') === 'true' && getComputedStyle(e).pointerEvents === 'none');
    return { lit, hidden, lights: document.querySelectorAll('.ny-lights i').length, on: document.querySelectorAll('.ny-lights i.on').length, cls: window.__cls || 0 };
  });
  t('no flake on a button or on small text', look.lit === 0, look);
  t('every light is on when the thread is drawn', look.lights > 15 && look.on === look.lights, look);
  t('hidden from screen readers and from the mouse', look.hidden, look);
  t('nothing on the page moves for it', look.cls < 0.001, look);
  t('the snow falls', await moves(p));
  await p.evaluate(() => scrollTo({ top: 3000, behavior: 'instant' }));
  await p.waitForTimeout(300);
  t('it stops when the first screen is out of view', !(await moves(p)));
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await p.waitForTimeout(300);
  t('and goes on when it is back', await moves(p));
  const hide = (v) => p.evaluate((x) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => x }); document.dispatchEvent(new Event('visibilitychange')); }, v);
  await hide(true);
  t('it stops in a hidden tab', !(await moves(p)));
  await p.evaluate(() => (window.__skip = 864e5));
  await hide(false);
  const late = await sees(p);
  t('a page left open takes it away on 8 January', !late.snow && !late.box && !late.wish, late);
  await p.context().close();
  const q = await at('2026, 11, 26, 12', { reducedMotion: 'reduce' }, { wait: 6000 });
  const calm = await q.evaluate(() => ({ snow: getComputedStyle(document.querySelector('.ny-snow')).opacity, on: document.querySelectorAll('.ny-lights i.on').length, runs: document.getAnimations().filter((a) => a.effect.target.closest?.('.ny-lights, .ny-snow, .ny-wish')).length }));
  t('less motion: no snow, and the lights are still', calm.snow === '0' && calm.on > 15 && !calm.runs && !(await moves(q)), calm);
  await q.context().close();
  const f = await at('2026, 11, 26, 12', PHONE, { wait: 14000 });
  const small = await f.evaluate(() => ({ on: document.querySelectorAll('.ny-lights i.on').length, over: document.documentElement.scrollWidth - innerWidth, cls: window.__cls || 0, snow: getComputedStyle(document.querySelector('.ny-snow')).display }));
  t('a phone: the lights are on its thread, no snow, nothing sideways, nothing moves', small.on > 5 && small.over <= 0 && small.cls < 0.001 && small.snow === 'none' && !(await moves(f)), small);
  await f.context().close();
});

t('no errors and nothing loaded from outside', !errors.length, [...new Set(errors)].slice(0, 6).join(' | '));
console.log(`${engine}: ${ok} ok, ${bad} failed`);
await b.close();
process.exit(bad ? 1 : 0);
