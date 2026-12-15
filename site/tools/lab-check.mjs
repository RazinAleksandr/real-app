// Real Lab's checks: the built page in a browser, as a visitor uses it. It loads nothing from outside its own address.
//   node site/build.mjs && node site/tools/serve.mjs   (or any static server over site/dist), then
//   node site/tools/lab-check.mjs http://127.0.0.1:8080/ [chromium|webkit] [--only first,rail,board,proactive,ask,duo,page,windows,widths]
// Needs web/node_modules (Playwright). Prints one line per check; exits 1 when one fails.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pw = createRequire(path.join(repo, 'web', 'package.json'))('playwright');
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
  await p.goto(`${base}${lang}lab/${hash}`);
  return p;
}
const until = (p, fn, arg, ms = 12000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const toTop = (p, sel, dy = 0) => p.evaluate(([s, y]) => scrollTo({ top: document.querySelector(s).getBoundingClientRect().top + scrollY + y, behavior: 'instant' }), [sel, dy]);
const stageOf = (p, sel) => p.$(`${sel} iframe`).then((f) => f && f.contentFrame());
const part = async (name, fn) => {
  if (only && !only.includes(name)) return;
  console.log(`# ${name}`);
  try {
    await fn();
  } catch (e) {
    t(`${name} ran to its end`, false, e.message.split('\n')[0]);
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
    const s = await F().evaluate(() => ({ spin: document.querySelectorAll('.pieces .spinner').length, notes: document.querySelectorAll('.pieces .jn-note-row').length, ink: document.querySelectorAll('.pieces .board-ink > g > *').length, chats: realStage.settled() }));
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
    for (const u of s.hrefs.filter((x) => x.startsWith(base) || x.startsWith('https://real-agents.dev/'))) {
      const r = await p.request.get(u.replace('https://real-agents.dev/', base));
      if (!r.ok()) miss.push(u);
    }
    t(`${lang || 'en/'}: every link of the site opens`, !miss.length, miss);
    await p.locator('[data-demo]').first().click();
    t(`${lang || 'en/'}: the video opens`, await p.evaluate(() => document.querySelector('#demo').open));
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
  await q.goto(`${base}lab/`);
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

await part('widths', async () => {
  for (const lang of ['', 'ru/']) {
    for (const w of [320, 360, 390, 430, 640, 768, 820, 900, 1024, 1180, 1280, 1440, 1728, 1920]) {
      const p = await open({ viewport: { width: w, height: w < 900 ? 800 : 900 } }, { lang });
      await p.waitForTimeout(350);
      const s = await p.evaluate(() => ({
        over: document.documentElement.scrollWidth - innerWidth,
        h1: Math.round(document.querySelector('h1').scrollWidth - document.querySelector('h1').clientWidth),
        lines: Math.round(document.querySelector('h1').getBoundingClientRect().height / parseFloat(getComputedStyle(document.querySelector('h1')).lineHeight)),
      }));
      t(`${lang || 'en/'}${w}: nothing sideways, the headline in two lines`, s.over <= 0 && s.h1 <= 0 && s.lines === 2, s);
      await p.context().close();
    }
  }
  const p = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, ...(engine === 'chromium' ? { isMobile: true } : {}) });
  await p.waitForTimeout(800);
  await p.locator('[data-route="3"]').tap();
  t('phone: another task', await until(p, () => /next-post/.test(document.querySelector('#route-cap').textContent)));
  await p.locator('[data-level="medium"]').tap();
  t('phone: a level changes the picture', await until(p, () => /day-pro-m-medium/.test(document.querySelector('#pro-live img').src)));
  t('phone: no live window loads by itself', await p.evaluate(() => !document.querySelector('iframe')));
  await p.locator('.try:visible').first().tap();
  await p.waitForSelector('dialog iframe', { timeout: 10000 });
  const f = await (await p.$('dialog iframe')).contentFrame();
  t('phone: a tap opens the live phone page', await until(f, () => /Should dark mode follow/.test(document.body.innerText)));
  await p.context().close();
});

t('no errors and nothing loaded from outside', !errors.length, [...new Set(errors)].slice(0, 6).join(' | '));
console.log(`${engine}: ${ok} ok, ${bad} failed`);
await b.close();
process.exit(bad ? 1 : 0);
