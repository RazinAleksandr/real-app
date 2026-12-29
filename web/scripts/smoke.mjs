// Functional smoke test in fixtures mode (no server needed): npm run build && npm run smoke
// SMOKE_GROUP=webkit|chromium, SMOKE_SHARD=k/N and SMOKE_ONLY=<words> run some of the checks (smoke-plan.mjs).
import { preview } from 'vite';
import { chromium, webkit, devices } from 'playwright';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { journalInsights, notePlaces, spaceRows } from '../src/lib.js';
import { chatMenu, closeEngines, command, keepsKeyboard, picksOverNote, press, typesAfterTabKeys } from './windows.mjs';
import { smokePlan } from './smoke-plan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plan = smokePlan(path.join(root, 'scripts/smoke.mjs'));
// Only some checks run here (SMOKE_SHARD, SMOKE_ONLY): run a copy of this file without the others' code.
if (plan.source && !process.env.SMOKE_PART_COPY) {
  const copy = path.join(root, `scripts/.smoke-part-${process.pid}.mjs`);
  writeFileSync(copy, plan.source);
  process.on('exit', () => unlinkSync(copy));
  process.env.SMOKE_PART_COPY = '1';
  await import(copy); // it ends the process
}
const PORT = Number(process.env.SMOKE_PORT) || 47811; // SMOKE_PORT: when another checkout runs its smoke at the same time
const server = await preview({ root, preview: { host: '127.0.0.1', port: PORT, strictPort: true }, logLevel: 'warn' });
// Off a Mac (CI runs the Chromium checks on Linux) Chromium is told it is on one, as in Real.app: its pages see a Mac
// (navigator.platform, before their scripts run, gives the ⌘ shortcuts and the Mac's labels) and Playwright sends the
// Mac's editing keys (⌘A selects all, ⌘Z undoes), which it picks by the browser's user agent.
if (process.platform !== 'darwin') {
  const launch = chromium.launch.bind(chromium);
  const probe = await launch();
  const agent = await (await probe.newPage()).evaluate(() => navigator.userAgent);
  await probe.close();
  const mac = agent.replace(/\([^)]*\)/, '(Macintosh; Intel Mac OS X 10_15_7)');
  chromium.launch = (options = {}) => launch({ ...options, args: [...(options.args || []), `--user-agent=${mac}`] });
  const Browser = Object.getPrototypeOf(probe);
  const newContext = Browser.newContext;
  Browser.newContext = async function (options) {
    const ctx = await newContext.call(this, options);
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }));
    return ctx;
  };
}
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const results = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    results.push(`PASS ${name}`);
    if (process.env.SMOKE_VERBOSE) console.log(`PASS ${name}`);
  } catch (e) {
    results.push(`FAIL ${name}: ${e.message.split('\n')[0]}`);
    if (process.env.SMOKE_VERBOSE) console.log(results[results.length - 1]);
    if (process.env.SMOKE_SHOTS) await page.screenshot({ path: path.join(process.env.SMOKE_SHOTS, `fail-${results.length}.png`) });
  }
  plan.took(Date.now() - started);
}
// The phone page (and the mobile layout's list on a computer), as a person walks it from Home: a chat's Space, then its
// project's screen
// (the Space itself lists only the chats that wait or work). Fixture worlds only (__orbitFixtureWhere).
async function phoneProject(m, space, name) {
  await m.click(`.m-space-row:has-text("${space}")`);
  const where = await m.evaluate((n) => globalThis.__orbitFixtureWhere(n), name);
  if (!where) throw new Error(`no chat ${name} in the fixtures`);
  const head = `.m-project-head[data-project="${where.projectId ?? ''}"]`;
  if (!(await m.locator(head).count())) await m.click('.m-fold[data-section="older"] .m-fold-btn');
  await m.click(`${head} .m-project-row`);
  await m.waitForSelector('.m-project .m-card');
  const row = m.locator(`.m-project .m-row:has(.m-row-name:text-is("${name}"))`);
  if (!(await row.count())) await m.click('.m-project .m-more:has-text("older")');
  return row;
}
// …and the chat itself, in the Chat view unless `view` is 'terminal' (a chat opens in the Terminal view at first)
async function phoneChat(m, space, name, view = 'chat') {
  await (await phoneProject(m, space, name)).click();
  await m.waitForSelector(`.m-top .m-title-text:text-is("${name}"), .s-bar .s-name:text-is("${name}")`);
  const seg = (await m.locator('.s-bar').count()) ? '.s-seg-btn' : '.m-seg-btn';
  if (view === 'chat' && (await m.locator(`${seg}.on:has-text("Terminal")`).count())) await m.click(`${seg}:has-text("Chat")`);
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='; // a 1×1 PNG

try {
  await page.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
  await page.waitForSelector('.activity-bar');
  const platform = await page.evaluate(() => navigator.platform);
  if (platform !== 'MacIntel') throw new Error(`the page says it runs on ${platform}; the checks expect a Mac`);

  // the iPhone app's cases for AJournal's home (ios/RealKit realkit-check, JournalHome): the same answers here
  // AJournal's pane on the computer: its home, or a journal of the row there (All, This Chat, a Space).
  const journalHome = async (pg) => {
    while (await pg.locator('.jh-bar [aria-label="Back"]').count()) await pg.click('.jh-bar [aria-label="Back"]');
    await pg.waitForSelector('.journal-panel .jh-bar.large');
  };
  const journalPage = async (pg, name) => {
    await journalHome(pg);
    await pg.click(`.jh-journal[aria-label="${name}"]`);
    await pg.waitForSelector('.journal-panel .jh-bar:not(.large)');
  };
  await check('AJournal\'s home: a Space\'s projects in the Spaces tab\'s order, others by name, General last, a new note moves none; weeks in a row, this year\'s notes and days as in RealKit JournalHome', async () => {
    const titles = { atlas: 'atlas', billing: 'billing', docs: 'docs', old: 'archive' };
    const order = ['docs', 'atlas', 'billing']; // the Spaces tab's: the newest chat first
    const notes = [null, 'billing', 'old', 'docs'].map((projectId) => ({ projectId }));
    const places = notePlaces(notes, order, (id) => titles[id]);
    expect(JSON.stringify(places) === JSON.stringify(['docs', 'billing', 'old', null]), `places: ${JSON.stringify(places)}`);
    const after = notePlaces([{ projectId: 'billing' }, ...notes], order, (id) => titles[id]);
    expect(JSON.stringify(after) === JSON.stringify(places), `a new note moved a project: ${JSON.stringify(after)}`);
    const noon = (day) => new Date(`${day}T12:00:00`).getTime();
    const seen = ['2025-12-30', '2026-01-02', '2026-01-05', '2026-01-05', '2026-01-14'].map(noon);
    const at = (day, list = seen) => JSON.stringify(journalInsights(list, noon(day)));
    expect(at('2026-01-16') === '{"weeks":3,"year":4,"days":3}', `across the new year: ${at('2026-01-16')}`);
    expect(at('2026-01-20') === '{"weeks":3,"year":4,"days":3}', `a new week without a note yet: ${at('2026-01-20')}`);
    expect(at('2026-01-27') === '{"weeks":0,"year":4,"days":3}', `the week after: ${at('2026-01-27')}`);
    expect(at('2026-01-16', []) === '{"weeks":0,"year":0,"days":0}', 'without notes');
  });

  // the iPhone app's cases for a Space's rows (ios/RealKit realkit-check, ChatOrder.spaceRows): the same answers here
  await check('a Space on the phone: Active (14 days), Older, General and Recent as in RealKit spaceRows', async () => {
    const day = 86400e3;
    const t = 1_800_000_000_000;
    const chat = (id, projectId, lastActive) => ({ id, projectId, lastActive });
    const lively = [chat('w1', 'web', t - day), chat('o1', 'old', t - 20 * day), chat('g2', null, t - 30 * day), chat('m1', 'mid', t - 13 * day)];
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const rows = spaceRows(['web', 'mid', 'old', 'empty', null], lively, t);
    expect(same(rows, { shown: ['web', 'mid'], older: ['old', 'empty'], general: true, quiet: false }), `quiet and empty to Older: ${JSON.stringify(rows)}`);
    const made = spaceRows(['web', 'fresh'], lively, t, new Set(['fresh']));
    expect(same(made.shown, ['web', 'fresh']) && !made.older.length, `a project made on the screen stays: ${JSON.stringify(made)}`);
    const sleepy = [1, 2, 3, 4, 5].map((n) => chat(`s${n}`, `p${n}`, t - (20 + n) * day));
    const still = spaceRows(['p5', 'p1', 'p3', 'p2', 'p4', 'none'], sleepy, t);
    expect(same(still, { shown: ['p1', 'p3', 'p2'], older: ['p5', 'p4', 'none'], general: false, quiet: true }), `nothing moved: the newest three as Recent: ${JSON.stringify(still)}`);
    const bare = spaceRows(['a', 'b'], [], t);
    expect(same(bare, { shown: [], older: ['a', 'b'], general: false, quiet: false }), `no chats: all Older, no Recent: ${JSON.stringify(bare)}`);
  });

  for (const scheme of ['dark', 'light']) {
    await check(`Codex unknown activity (${scheme}): opening history does not resume or announce Finished`, async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
      const p = await ctx.newPage();
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await p.waitForFunction(() => !!window.__orbitFixtureUnknown && !!window.orbitApp);
        await p.evaluate(() => window.orbitApp.openAgent(window.__orbitFixtureUnknown('atlas-evals')));
        await p.getByText('atlas-evals: activity unknown', { exact: false }).waitFor();
        expect(await p.locator('.agent-panel .btn.primary').innerText() === 'Resume', 'explicit resume is offered');
        expect(!(await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).some(r => r.path.endsWith('/resume') || r.path.endsWith('/take-over')))), 'opening unknown history started a session');
        expect(!(await p.locator('.toast:has-text("finished")').count()), 'unknown history announced completion');
      } finally { await ctx.close(); }
    });
  }

  await check('Codex update on Resume: cancel, failed update, then retry the same chat once', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForFunction(() => !!window.__orbitFixtureUnknown && !!window.orbitApp);
      const id = await p.evaluate(() => {
        window.__orbitFixtureOldCodex = 'fail';
        const id = window.__orbitFixtureUnknown('atlas-evals');
        window.orbitApp.openAgent(id);
        return id;
      });
      const calls = () => p.evaluate(() => window.__orbitFixtureRequests.filter(r => /\/(resume|update)$/.test(r.path)).map(r => r.path));
      const resume = `/api/agents/${id}/resume`, update = '/api/codex/update';
      const open = async () => {
        await p.click('.agent-panel .btn.primary:has-text("Resume")');
        await p.getByRole('alertdialog', { name: 'Update Codex?' }).waitFor();
        const text = await p.locator('#dlg-body').innerText();
        expect(text.includes('0.134.0') && text.includes('0.172.0'), text);
      };
      await open();
      await p.click('.modal .btn:has-text("Cancel")');
      expect((await calls()).join() === resume && !(await p.locator('.toast:has-text("Resume failed")').count()), 'Cancel updated or retried');
      await open();
      await p.click('.modal .btn.primary');
      await p.locator('.toast:has-text("Codex could not update itself")').waitFor();
      expect((await calls()).join() === [resume, resume, update].join(), 'retried after a failed update');
      await p.evaluate(() => { window.__orbitFixtureOldCodex = true; });
      await open();
      await p.click('.modal .btn.primary');
      await p.locator('.toast:has-text("Updating Codex")').waitFor();
      await p.locator('.xterm-rows').first().waitFor();
      expect((await calls()).join() === [resume, resume, update, resume, update, resume].join(), JSON.stringify(await calls()));
    } finally { await p.close(); }
  });

  await check('Codex update on New Chat: keep the first message and wait for verification before retrying', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.evaluate(() => { window.__orbitFixtureOldCodex = 'pending'; });
      await p.keyboard.press('Meta+n');
      await p.click('.nf-agent [data-agent="codex"]');
      await p.click('.new-form .nf-prompt');
      await p.keyboard.type('Review the latest test');
      await p.click('.new-form .btn.primary');
      await p.click('.modal .btn.primary:has-text("Update and Continue")');
      await p.waitForSelector('.new-form', { state: 'detached' });
      const calls = await p.evaluate(() => window.__orbitFixtureRequests.filter(r => ['/api/agents', '/api/codex/update'].includes(r.path)));
      const [first, start, wait, retry] = calls;
      expect(calls.length === 4 && first.body.prompt === 'Review the latest test' && start.body.updateId === 'fixture'
        && wait.body.updateId === start.body.updateId && JSON.stringify(retry) === JSON.stringify(first), JSON.stringify(calls));
    } finally { await p.close(); }
  });

  await check('A Codex terminal switch follows the fork once and keeps its source on the Map', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.activity-bar');
      await p.keyboard.press('Meta+g');
      await p.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
      const ids = await p.evaluate(() => ['voice-latency', 'streaming-vocoder'].map(name => window.__orbitMap.idOf(name)));
      await p.evaluate(([from, to]) => { window.orbitApp.openAgent(to); window.orbitApp.openAgent(from); }, ids);
      await p.waitForSelector('.tab.active:has-text("voice-latency")');
      await p.evaluate(([from, to]) => window.__orbitFixtureSwitch(from, to), ids);
      await p.waitForSelector('.tab.active:has-text("streaming-vocoder")');
      expect(await p.locator('.tab:has-text("streaming-vocoder")').count() === 1, 'duplicate target tab');
      expect(!await p.locator('.tab:has-text("voice-latency")').count(), 'old terminal tab');
      await p.keyboard.press('Meta+g');
      await p.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
      const pt = await p.evaluate(id => window.__orbitMap.point(id), ids[1]);
      await p.mouse.click(pt.x, pt.y);
      await p.waitForSelector(`.tl-branch[data-from="${ids[0]}"][data-to="${ids[1]}"]`, { state: 'attached' });
      await p.click('.map-card button:has-text("voice-latency")');
      await p.waitForSelector('.tab.active:has-text("voice-latency")');
    } finally { await p.close(); }
  });

  // map helpers (window.__orbitMap is a fixtures-only test hook)
  const mapIdle = () => page.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy(), null, { timeout: 4000 });
  const mapPoint = async (idOrName) => {
    await mapIdle();
    return page.evaluate((k) => {
      const m = window.__orbitMap;
      return m.point(m.idOf(k) || k);
    }, idOrName);
  };
  const crumbs = () => page.locator('.map-crumbs').innerText();

  // Text that a mouse drag selects in a Codex terminal (it reports the mouse, so Real reads the cells itself).
  const dragSelect = async (p, rowText, quote) => {
    const row = p.locator('.xterm-rows > div').filter({ hasText: rowText }).first();
    await row.waitFor();
    const pos = await row.evaluate((el, text) => {
      const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
        const i = n.textContent.indexOf(text);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + text.length);
        const rect = range.getBoundingClientRect();
        return { left: rect.left + 1, right: rect.right - 1, y: rect.y + rect.height / 2 };
      }
    }, quote);
    await p.locator('.xterm.enable-mouse-events').waitFor();
    await p.mouse.move(pos.left, pos.y);
    await p.mouse.down();
    await p.mouse.move(pos.right, pos.y, { steps: 10 });
    await p.mouse.up();
    return pos;
  };

  await check('Remember This in a terminal: ⇧⌘J with words selected opens a new note in AJournal, in the chat\'s project, with them quoted; Discard keeps nothing; words typed and ⌘↵ save it once with its quote', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await p.click('.row-agent:has-text("ledger-csv-import")');
      const quote = 'CSV import';
      await p.locator('.xterm-rows > div').filter({ hasText: 'Make the CSV import' }).first().waitFor();
      const mac = await p.evaluate(() => /Mac/.test(navigator.platform));
      const saveKey = mac ? 'Meta+Shift+KeyJ' : 'Control+Shift+KeyJ';
      const entries = () => p.evaluate(() => (window.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/notes'));
      await p.keyboard.press(saveKey);
      expect((await entries()).length === 0 && !(await p.locator('.jn-sheet').count()), 'the shortcut without a selection made a note');
      const pos = await dragSelect(p, 'Make the CSV import', quote);
      // Right-click on the words: Copy and Remember This…, with their keys; Remember This… keeps them.
      await p.mouse.click((pos.left + pos.right) / 2, pos.y, { button: 'right' });
      const termMenu = await p.locator('.context-menu .cm-item').evaluateAll((l) => l.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
      expect(termMenu.join('|') === 'Copy ⌘C|Remember This… ⇧⌘J', `terminal menu: ${termMenu}`);
      const menuBg = await p.locator('.context-menu').evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(!/\/\s*0?\.\d|rgba\(/.test(menuBg), `the terminal's words show through the menu: ${menuBg}`);
      await p.click('.context-menu .cm-item:has-text("Remember This…")');
      await p.waitForSelector('.journal-panel .jn-sheet[aria-label="New note"] .jn-quote-text');
      expect((await p.locator('.jn-sheet .jn-quote-text').textContent()) === quote, 'the quote is not the selection');
      const where = await p.locator('.jn-sheet .jn-place-btn').getAttribute('aria-label');
      expect(where === 'Place: Northwind, ledger', `the note is not in the chat's project: ${where}`);
      expect((await p.locator('.jn-sheet .jn-quote-from').innerText()).includes('ledger-csv-import'), 'the quote does not say its chat');
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.click('.context-menu .cm-item:has-text("Discard Note")');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      expect((await entries()).length === 0, 'Discard saved a note');
      await p.locator('.xterm-helper-textarea').focus();
      await p.keyboard.press(saveKey);
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await p.keyboard.type('Check both delimiters.');
      await p.keyboard.press(mac ? 'Meta+Enter' : 'Control+Enter');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      const saved = await entries();
      expect(saved.length === 1, `saved ${saved.length} notes`);
      const body = saved[0].body;
      expect(body.source?.quote === quote && body.source.agentId && body.text === 'Check both delimiters.' && body.spaceId === 'northwind' && body.projectId === 'ledger', JSON.stringify(body));
      // This Chat: the notes the chat can use, the new one first, its quote on the card.
      await journalPage(p, 'This Chat');
      const kept = p.locator('.journal-panel .jn-entry:has-text("Check both delimiters.")');
      expect((await kept.locator('.jh-note-quote').innerText()) === quote, 'the card does not show the quote');
      // A note that is only a quote: Copy Text and Place Automatically read the quote.
      await p.locator('.xterm-helper-textarea').focus();
      await p.keyboard.press(saveKey);
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await p.keyboard.press(mac ? 'Meta+Enter' : 'Control+Enter');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      const onlyQuote = p.locator('.journal-panel .jn-entry:has(.jh-note-quote):not(:has-text("Check both delimiters."))').first();
      await onlyQuote.click({ button: 'right' });
      await p.waitForSelector('.context-menu .cm-item:has-text("Copy Text")');
      expect(!(await p.locator('.context-menu .cm-item:has-text("Copy Text")').isDisabled()) && !(await p.locator('.context-menu .cm-item:has-text("Place Automatically")').isDisabled()), 'a quote alone cannot be copied or placed');
      await p.keyboard.press('Escape');
      // The chat's notes from one place (Northwind's General note deleted): the cards do not repeat the place.
      expect((await p.locator('.journal-panel .jn-entry .jh-where').count()) > 0, 'two places, and the cards do not say which');
      await p.locator('.journal-panel .jn-entry:has-text("Quarterly planning")').click({ button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Delete…")');
      await p.click('.modal .btn.primary:has-text("Delete")');
      await p.waitForSelector('.journal-panel .jn-entry:has-text("Quarterly planning")', { state: 'detached' });
      expect(!(await p.locator('.journal-panel .jn-entry .jh-where').count()), 'the notes of one project name their place');
    } finally { await p.close(); }
  });
  await check('main screen at launch (no saved tabs): Home, the guide open beside it', async () => {
    await page.waitForSelector('.home .welcome-guide h2:has-text("How Real works")');
    expect((await page.locator('.home .watermark-row').count()) === 4, 'the four start keys are missing');
    expect((await page.locator('.welcome-guide .guide-steps li').count()) === 5, 'the guide should have five steps');
    await page.waitForSelector('.welcome-guide .guide-demo');
    expect((await page.locator('.tab').count()) === 0, 'no tab should be open at launch');
  });

  await check('"?" opens the guide; RU/EN switches both; Esc closes', async () => {
    await page.click('.titlebar .help-btn');
    await page.waitForSelector('.guide-modal h2:has-text("How Real works")');
    await page.click('.guide-modal .guide-lang button:has-text("RU")');
    await page.waitForSelector('.guide-modal h2:has-text("Как устроен Real")');
    await page.waitForSelector('.welcome-guide .guide-demo:has-text("Смотреть видео")');
    await page.click('.guide-modal .guide-lang button:has-text("EN")');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.guide-modal', { state: 'detached' });
  });

  await check('Watch the video: the player loads the 40 s video for the language; Esc returns to the guide', async () => {
    await page.click('.titlebar .help-btn');
    await page.click('.guide-modal .guide-demo');
    await page.waitForSelector('.demo-player video');
    expect(!(await page.locator('.guide-modal').count()), 'the guide should hide behind the player');
    const v = await page.evaluate(async () => {
      const el = document.querySelector('.demo-player video');
      const r = await fetch(el.currentSrc || el.src, { headers: { Range: 'bytes=0-15' } });
      const poster = await fetch(el.poster);
      return { src: el.getAttribute('src'), status: r.status, type: r.headers.get('content-type'), poster: poster.status };
    });
    expect(/demo\/real-guide-en\.mp4$/.test(v.src), `video src ${v.src}`);
    expect([200, 206].includes(v.status) && /video\/mp4/.test(v.type || ''), `video: ${v.status} ${v.type}`);
    expect(v.poster === 200, `poster: ${v.poster}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.demo-player', { state: 'detached' });
    await page.waitForSelector('.guide-modal');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.guide-modal', { state: 'detached' });
  });

  await check('Home: what needs you as cards, one card per Space in its colour; a card opens its chat or its Space', async () => {
    await page.waitForSelector('.home .hc-inbox');
    const badge = Number(await page.locator('.ab-item[title^="Inbox"] .ab-badge').innerText());
    expect((await page.locator('.home .home-count').innerText()) === String(badge), 'the Needs you count differs from the Inbox badge');
    expect((await page.locator('.home .hc-inbox').count()) === Math.min(badge, 6), 'not one card per chat in the Inbox (up to six)');
    const preview = page.locator('.hc-inbox:has-text("atlas-evals") .hc-text');
    expect(await preview.locator('code:text-is("0.81")').count() === 1, 'Home renders the last reply');
    expect((await preview.innerText()).includes('old system prompt') && await preview.locator('a').count() === 0, 'the link label stays part of the card button');
    const marks = await page.locator('.ab-space').evaluateAll((els) => els.map((e) => [e.dataset.space, e.style.getPropertyValue('--space')]));
    const cards = await page.locator('.home .hs-card').evaluateAll((els) => els.map((e) => [e.dataset.space, e.style.getPropertyValue('--space')]));
    expect(JSON.stringify(cards) === JSON.stringify(marks), `Space cards ${JSON.stringify(cards)}, left bar ${JSON.stringify(marks)}`);
    const sel = await page.locator('.ab-space.selected').getAttribute('data-space');
    await page.waitForSelector(`.home .hs-card.selected[data-space="${sel}"]`);
    const other = marks.find(([id]) => id !== sel)[0];
    await page.click(`.home .hs-card[data-space="${other}"] .hs-head`);
    await page.waitForSelector(`.ab-space.selected[data-space="${other}"]`);
    await page.waitForSelector(`.home .hs-card.selected[data-space="${other}"]`);
    await page.click(`.home .hs-card[data-space="${sel}"] .hs-head`);
    await page.waitForSelector(`.ab-space.selected[data-space="${sel}"]`);
    for (const card of [`.home .hc-inbox[data-space="${sel}"]`, `.home .hs-card[data-space="${sel}"] .hs-latest`]) {
      const name = (await page.locator(card).first().locator('.hc-name, .hs-latest-name').innerText()).trim();
      await page.locator(card).first().click();
      await page.waitForSelector(`.tab.active:has-text("${name}")`);
      await page.keyboard.press('Meta+w');
      await page.waitForSelector('.home .hs-card');
    }
    expect((await page.locator('.tab').count()) === 0, 'a tab stayed open');
  });

  await check('the Map button on the main screen opens the Map tab', async () => {
    await page.click('.home .watermark-row:has-text("Map")');
    await page.waitForSelector('.tab.active:has-text("Map")');
    await page.waitForSelector('.home', { state: 'detached' });
  });

  await check('the Real mark in the title bar opens Home (start keys and the guide) as one tab', async () => {
    await page.click('.titlebar .brand');
    await page.waitForSelector('.tab.active:has-text("Home")');
    await page.waitForSelector('.home .welcome-guide h2:has-text("How Real works")');
    expect((await page.locator('.home .watermark-row').count()) === 4, 'the four start keys are missing');
    await page.click('.tab:has-text("Map")');
    await page.click('.titlebar .brand');
    await page.waitForSelector('.tab.active:has-text("Home")');
    expect((await page.locator('.tab:has-text("Home")').count()) === 1, 'Home opened twice');
    await page.keyboard.press('Meta+w');
    await page.waitForSelector('.tab:has-text("Home")', { state: 'detached' });
    await page.waitForSelector('.tab.active:has-text("Map")');
  });

  await check('the Map is the first tab and draws every Space', async () => {
    await page.waitForSelector('.tab.active:has-text("Map")');
    await page.waitForSelector('.map-canvas canvas');
    await mapIdle();
    const n = await page.evaluate(() => window.__orbitMap.count());
    expect(n > 50, `only ${n} chats on the map`);
    for (const t of ['Northwind', 'Research', 'Personal']) await page.waitForSelector(`.ml-space:has-text("${t}")`);
    await page.waitForSelector('.ml-root:has-text("northwind/")');
  });

  await check('Map points from a chat to its branch while the pointer is on it, and names the source', async () => {
    const id = (name) => page.evaluate((n) => window.__orbitMap.idOf(n), name);
    expect(!(await page.locator('.tl-branch').count()), 'a branch line with no chat pointed at');
    const lost = await mapPoint('orbit-map-design');
    await page.mouse.move(lost.x, lost.y);
    await page.waitForSelector('.map-tip:has-text("orbit-map-design")', { timeout: 2500 });
    await page.waitForTimeout(300);
    expect(!(await page.locator('.tl-branch').count()), 'link to a deleted source');
    const pt = await mapPoint('streaming-vocoder');
    await page.mouse.move(pt.x, pt.y);
    await page.waitForSelector('.map-tip:has-text("Branched from voice-latency")', { timeout: 2500 });
    const line = page.locator(`.tl-branch[data-from="${await id('voice-latency')}"][data-to="${await id('streaming-vocoder')}"]`);
    await line.waitFor({ state: 'attached', timeout: 2500 });
    expect((await line.getAttribute('marker-end')) === 'url(#tl-arrow)', 'the line has no arrow at the branch');
    await page.mouse.click(pt.x, pt.y);
    await page.waitForSelector('.map-card:has-text("Branched from") button:has-text("voice-latency")', { timeout: 2500 });
    await page.keyboard.press('Escape');
    await page.mouse.move(10, 10);
    await page.waitForSelector('.map-card', { state: 'detached' });
    await mapIdle(); // let the selection and hover animations finish before testing the blink clock
  });

  await check('project rows count need-input, working and open chats like their chat rows, also when folded', async () => {
    // every fully shown project: the numbers on its row = the dots of the chat rows under it
    const projects = await page.evaluate(() => {
      const out = [];
      let cur = null;
      for (const el of document.querySelectorAll('.row')) {
        if (el.classList.contains('row-project')) {
          cur = { name: el.querySelector('.row-label').textContent, row: el, needs: 0, working: 0, open: 0, full: true };
          out.push(cur);
        } else if (el.classList.contains('row-section')) cur = null;
        else if (cur && el.classList.contains('row-more') && !/older/.test(el.textContent)) cur.full = false; // older ones are asleep: no count
        else if (cur && el.classList.contains('row-agent')) {
          if (el.querySelector('.dot-needs_input')) cur.needs++;
          if (el.querySelector('.dot-working')) cur.working++;
          if (el.querySelector('.dot-open, .dot-elsewhere')) cur.open++;
        }
      }
      const num = (row, sel) => Number(row.querySelector(sel)?.textContent || 0);
      return out.filter((p) => p.full && p.row.getAttribute('aria-expanded') === 'true').map((p) => ({
        name: p.name, rows: [p.needs, p.working, p.open],
        shown: [num(p.row, '.count.warn'), num(p.row, '.pc-working'), num(p.row, '.pc-open')],
      }));
    });
    expect(projects.length >= 3, `only ${projects.length} projects checked`);
    for (const p of projects) expect(p.rows.join() === p.shown.join(), `${p.name}: chat rows ${p.rows} but the row shows ${p.shown}`);
    expect(projects.some((p) => p.shown[1] > 0) && projects.some((p) => p.shown[2] > 0), 'no working or open counts in the fixtures');
    const row = page.locator('.row-project:has-text("ledger")');
    const before = (await row.innerText()).replace(/\s+/g, ' ');
    await row.click(); // fold
    await page.waitForSelector('.row-project[aria-expanded="false"]:has-text("ledger")');
    expect((await row.innerText()).replace(/\s+/g, ' ') === before, 'folding changed the counts');
    expect(/working · \d+ open · \d+ chats$/.test(await row.getAttribute('title')), `tooltip: ${await row.getAttribute('title')}`);
    await row.click(); // unfold again
    await page.waitForSelector('.row-project[aria-expanded="true"]:has-text("ledger")');
  });

  await check('status: open, working, needs input and not running look different; one clock blinks', async () => {
    await page.waitForSelector('.row-agent:has-text("atlas-ui-polish") .dot-open');
    await page.waitForSelector('.row-agent:has-text("atlas-main") .dot-working');
    await page.waitForSelector('.row-agent:has-text("atlas-evals") .dot-needs_input');
    await page.waitForSelector('.row-agent:has-text("ledger-filters") .dot-elsewhere');
    await page.waitForSelector('.row-agent:has-text("standup-summary") .dot-off');
    const sb = (await page.locator('.sb-counts').innerText()).replace(/\s+/g, ' ').trim();
    expect(/^\d+ open · \d+ working · \d+ need input$/.test(sb), `status bar: "${sb}"`);
    const lg = (await page.locator('.map-legend').innerText()).toLowerCase();
    for (const w of ['open', 'working', 'needs input', 'not running']) expect(lg.includes(w), `legend lacks "${w}"`);
    // the shared clock flips the body classes and the Map's working dot; busy() ignores the endless blinking
    const ids = await page.evaluate(() => ['atlas-main', 'atlas-ui-polish'].map((n) => window.__orbitMap.idOf(n)));
    const seen = new Set();
    const body = new Set();
    for (let i = 0; i < 16; i++) {
      const [blink, cls, busy, openBlinks] = await page.evaluate(([w, o]) => {
        const m = window.__orbitMap;
        return [m.blinkOn(w), document.body.classList.contains('blink-work'), m.busy(), m.blinkOn(o)];
      }, ids);
      seen.add(blink);
      body.add(cls);
      expect(!busy, 'busy() is true while only the status dots blink');
      expect(!openBlinks, 'an open chat blinks');
      await wait(110);
    }
    expect(seen.size === 2 && body.size === 2, `no blinking: map ${[...seen]}, body ${[...body]}`);
  });

  await check('the blink clock rests while no chat works or waits: an idle window does no work', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const p = await ctx.newPage();
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);
      await p.waitForSelector('.tour-card');
      const flips = await p.evaluate(() => new Promise((resolve) => {
        let n = 0;
        const mo = new MutationObserver(() => n++);
        mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        setTimeout(() => { mo.disconnect(); resolve(n); }, 1500);
      }));
      expect(flips === 0, `the body's blink classes changed ${flips} times with nothing working`);
    } finally {
      await ctx.close();
    }
  });

  await check('Map: the newest chats are labelled chips in reading order, older ones are dots', async () => {
    await mapIdle();
    const b = await page.evaluate(() => window.__orbitMap.block('P:northwind/atlas'));
    expect(b.chips.length === 6, `Atlas chips: ${b.chips.join(', ')}`);
    expect(b.dots.length > 10, `Atlas dots: ${b.dots.length}`);
    expect(b.times.every((t, i) => !i || b.times[i - 1] >= t), 'Atlas is not newest first');
    const g = await page.evaluate(() => window.__orbitMap.block('G:northwind'));
    expect(g.chips.length > 0 && g.chips.length <= 4, `General chips: ${g.chips.join(', ')}`);
    expect(g.times.every((t, i) => !i || g.times[i - 1] >= t), 'General is not newest first');
    const t = await page.evaluate(() => window.__orbitMap.chipText(window.__orbitMap.idOf('atlas-main')));
    expect(t && t.name === 'atlas-main' && /^(now|\d+[mhdw])$/.test(t.age), `chip text: ${JSON.stringify(t)}`);
    expect(!t.quiet, 'chip labels hidden at the overview zoom');
  });

  await check('Space header shows the window state and when it was saved', async () => {
    const txt = (await page.locator('.space-windows .sw-state').innerText()).replace(/\s+/g, ' ').trim();
    expect(/^3 desktops · 7 windows · saved (just now|\d+s ago|\d+[mh] ago)$/.test(txt), `state: ${txt}`);
    expect(await page.locator('.sw-enter.primary:has-text("Enter")').isEnabled(), 'Enter is not a primary button');
    expect((await page.locator('.mini-btn').count()) === 0, 'old Open/Close/Save mini buttons still shown');
  });

  // ---------------------------------------------------------------- Claude accounts (one per Space)
  // Fixtures: the default ~/.claude (Fabrikam) serves Research and Personal; Northwind has its own, signed out.
  // These run early: they sign Northwind in, so the later checks can create and resume chats there.
  const reqs = () => page.evaluate(() => globalThis.__orbitFixtureRequests || []);
  const lastReq = async (method, re) => (await reqs()).filter((r) => r.method === method && re.test(r.path)).pop() || null;
  const chip = '.space-meta .acct-chip[data-agent="claude"]';
  const chipText = async () => (await page.locator(chip).innerText()).replace(/\s+/g, ' ').trim();
  const showSpace = async (id, title) => {
    if (!(await page.locator(`.space-view .pane-title:has-text("${title}")`).count())) await page.click(`.ab-space[data-space="${id}"]`);
    await page.waitForSelector(`.space-view .pane-title:has-text("${title}")`);
  };
  const accountDialog = async () => {
    await page.click('.space-menu-btn');
    await page.click('.cm-item:has-text("Accounts…")');
    await page.waitForSelector('.acct-dialog');
  };

  await check('account: the Space header chip shows the account; signed out shows Sign in', async () => {
    await showSpace('research', 'Research');
    let t = await chipText();
    expect(t === 'Claude · user@fabrikam.example · Fabrikam', `chip: ${t}`);
    const tip = await page.locator(chip).getAttribute('title');
    expect(tip.includes('default account, ~/.claude'), `tooltip: ${tip}`);
    await showSpace('northwind', 'Northwind');
    await page.waitForSelector(`${chip}.signed-out`);
    t = await chipText();
    expect(t === 'Claude · Not signed in · Sign in', `signed-out chip: ${t}`);
    expect((await page.locator(chip).getAttribute('title')).includes('~/.claude-accounts/northwind'), 'tooltip lacks the account dir');
  });

  await check('account: the New chat form runs one chat on another account than its Space\'s', async () => {
    await page.evaluate(() => {
      window.__opened = [];
      window.open = (u) => (window.__opened.push(u), null);
    });
    await page.hover('.row-section:has-text("General")');
    await page.click('.row-section:has-text("General") .row-action');
    await page.waitForSelector('.new-form .nf-account-pick');
    const options = await page.locator('.new-form .nf-account-pick option').allInnerTexts();
    expect(options.length === 4 && options[0] === 'northwind · This Space · not signed in' && options[1] === 'Fabrikam'
      && options[2] === 'Fabrikam Labs' && options[3] === 'Contoso', `options: ${JSON.stringify(options)}`);
    await page.selectOption('.new-form .nf-account-pick', 'default');
    expect((await page.locator('.new-form .nf-account').count()) === 0, 'signed-out line stays for a signed-in pick');
    await page.locator('.new-form input').first().focus();
    await page.keyboard.type('acct-other-chat');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.tab.active:has-text("acct-other-chat")', { timeout: 4000 });
    expect((await page.locator('.sign-in').count()) === 0, 'asked to sign in to the Space\'s account');
    const req = await lastReq('POST', /^\/api\/agents$/);
    expect(req?.body.account === 'default', `create body: ${JSON.stringify(req?.body)}`);
  });

  await check('account: a new chat in a signed-out Space offers sign-in (code), then creates the chat; the chip refreshes', async () => {
    await page.evaluate(() => {
      window.__opened = [];
      window.open = (u) => (window.__opened.push(u), null);
    });
    await page.hover('.row-section:has-text("General")');
    await page.click('.row-section:has-text("General") .row-action');
    await page.waitForSelector('.new-form .nf-account.signed-out');
    const line = (await page.locator('.new-form .nf-account').innerText()).replace(/\s+/g, ' ').trim();
    expect(line === 'not signed in · Sign in', `account line: ${line}`);
    const picked = await page.locator('.new-form .nf-account-pick').inputValue();
    expect(picked === 'northwind', `account list starts on the Space's account: ${picked}`);
    await page.fill('.new-form input', 'acct-first-chat');
    await page.keyboard.press('Enter');
    const draft = page.locator('.first-message textarea');
    await draft.waitFor();
    expect(await draft.evaluate(el => el === document.activeElement), 'the signed-out account can draft in the chat');
    await page.keyboard.type('Review the test report');
    await page.keyboard.press('Enter');
    // Sending the first message asks for the account’s sign-in and then retries.
    await page.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Northwind")');
    await page.fill('.si-email', 'me@northwind.example');
    await page.click('.si-start');
    await page.waitForSelector('.si-wait:has-text("Finish signing in in your browser")', { timeout: 3000 });
    await page.click('.si-open');
    const opened = await page.evaluate(() => window.__opened);
    expect(opened.length === 1 && /^https:\/\//.test(opened[0]), `window.open: ${opened}`);
    await page.waitForSelector('.si-code input', { timeout: 4000 });
    await page.fill('.si-code input', 'fixture-code-123');
    await page.click('.si-code button[type="submit"]');
    await page.waitForSelector('.si-done:has-text("me@northwind.example")', { timeout: 4000 });
    await page.waitForSelector('.sign-in', { state: 'detached', timeout: 4000 });
    await page.waitForSelector(`${chip}:not(.signed-out)`);
    const t = await chipText();
    expect(t === 'Claude · me@northwind.example · Northwind', `chip after sign-in: ${t}`);
    // the create was retried after the sign-in
    await page.waitForSelector('.tab.active:has-text("acct-first-chat")', { timeout: 4000 });
    const login = await lastReq('POST', /^\/api\/accounts\/northwind\/login$/);
    expect(login && login.body.email === 'me@northwind.example' && !login.body.sso, `login body: ${JSON.stringify(login?.body)}`);
    const code = await lastReq('POST', /^\/api\/logins\/[^/]+\/code$/);
    expect(code && code.body.code === 'fixture-code-123', `code body: ${JSON.stringify(code?.body)}`);
    const creates = (await reqs()).filter((r) => r.method === 'POST' && r.path === '/api/agents' && r.body?.name === 'acct-first-chat');
    expect(creates.length === 2, `create attempts: ${creates.length}`);
    await page.keyboard.press('Meta+w'); // later checks count tabs
    await page.waitForSelector('.tab:has-text("acct-first-chat")', { state: 'detached' });
  });

  await check('account: the dialog switches the Space account (PUT body) and back to the default', async () => {
    await showSpace('research', 'Research');
    await accountDialog();
    const def = page.locator('.acct-opt[data-acct="default"]');
    const dt = await def.innerText();
    expect(dt.includes('Fabrikam') && dt.includes('used by: Research, Personal') && dt.includes('~/.claude'), `default option: ${dt}`);
    expect((await def.locator('.tag:has-text("default")').count()) === 1, 'default not marked');
    expect((await page.locator('.acct-note').innerText()).includes('Chats already running in the background keep the account they started with'), 'explainer');
    expect(await page.locator('.acct-apply').isDisabled(), 'Apply enabled without a change');
    await page.click('.acct-opt[data-acct="northwind"]');
    await page.click('.acct-apply');
    await page.waitForSelector('.acct-dialog', { state: 'detached' });
    let put = await lastReq('PUT', /^\/api\/spaces\/research\/account$/);
    expect(put && JSON.stringify(put.body) === '{"account":"northwind","agent":"claude"}', `PUT body: ${JSON.stringify(put?.body)}`);
    expect((await page.locator('.sign-in').count()) === 0, 'sign-in opened for a signed-in account');
    await page.waitForFunction((sel) => document.querySelector(sel)?.innerText.includes('me@northwind.example'), chip);
    await page.waitForSelector('.toast:has-text("Research now uses Northwind")');
    await accountDialog();
    await page.click('.acct-opt[data-acct="default"]');
    await page.click('.acct-apply');
    await page.waitForSelector('.acct-dialog', { state: 'detached' });
    put = await lastReq('PUT', /^\/api\/spaces\/research\/account$/);
    expect(put && JSON.stringify(put.body) === '{"account":"default","agent":"claude"}', `PUT body: ${JSON.stringify(put?.body)}`);
    await page.waitForFunction((sel) => document.querySelector(sel)?.innerText.includes('user@fabrikam.example'), chip);
  });

  await check('account: a Space with its own signed-in account signs it in again to another login (no "+ Separate")', async () => {
    await showSpace('northwind', 'Northwind');
    const signInAgain = async (email, code) => {
      await accountDialog();
      expect((await page.locator('.acct-new').count()) === 0, '"+ Separate account" offered for a Space that has its own');
      const btn = page.locator('.acct-apply');
      expect((await btn.innerText()).trim() === 'Sign In Again…' && !(await btn.isDisabled()), `button: ${await btn.innerText()}`);
      await btn.click();
      await page.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Northwind")');
      await page.fill('.si-email', email);
      await page.click('.si-start');
      await page.waitForSelector('.si-code input', { timeout: 4000 });
      await page.fill('.si-code input', code);
      await page.click('.si-code button[type="submit"]');
      await page.waitForSelector(`.si-done:has-text("${email}")`, { timeout: 4000 });
      await page.waitForSelector('.sign-in', { state: 'detached', timeout: 4000 });
      await page.waitForFunction(([sel, e]) => document.querySelector(sel)?.innerText.includes(e), [chip, email]);
      const login = await lastReq('POST', /^\/api\/accounts\/northwind\/login$/);
      expect(login && login.body.email === email, `login body: ${JSON.stringify(login?.body)}`);
    };
    await signInAgain('other@lab.example', 'fixture-code-456');
    await signInAgain('me@northwind.example', 'fixture-code-789'); // and back, for the checks below
    // the shared default keeps "+ Separate account" and nothing to apply
    await showSpace('research', 'Research');
    await accountDialog();
    expect((await page.locator('.acct-new').count()) === 1 && (await page.locator('.acct-apply').isDisabled()), 'default account dialog changed');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.acct-dialog', { state: 'detached' });
  });

  await check('account: a login changed outside Real (/login in a chat) shows a toast once, with Sign In Again and Keep; also in a narrow window', async () => {
    const change = (p, to) => p.evaluate((t) => globalThis.__orbitFixtureLoginChange?.('northwind', t), to);
    const other = { email: 'me@other.example', orgId: 'org-other', orgName: 'Other Org' };
    const toastSel = '.toast:has-text("Northwind: Claude account is now Other Org (was Northwind)")';
    const first = await change(page, other);
    expect(first, 'no fixture hook');
    await page.waitForSelector(toastSel, { timeout: 4000 });
    // The server tells of the new state too: the Space header follows, and the question stays one.
    await showSpace('northwind', 'Northwind');
    await page.waitForFunction(([sel, e]) => document.querySelector(sel)?.innerText.includes(e), [chip, other.email]);
    await wait(300);
    expect((await page.locator(toastSel).count()) === 1, 'the change was asked twice');
    expect((await page.locator(`${toastSel} .toast-text`).innerText()).includes('/login in a chat'), 'toast text');
    await page.locator(`${toastSel} button:has-text("Sign in to Northwind again")`).click();
    await page.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Northwind")');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.sign-in', { state: 'detached' });
    await accountDialog(); // loads the accounts again, with the change still open
    await wait(300);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.acct-dialog', { state: 'detached' });
    await wait(300);
    expect((await page.locator(toastSel).count()) === 0, 'the same change was shown twice');
    // the old login back, kept with Keep (the checks below use it)
    const back = await change(page, first.from);
    const backSel = '.toast:has-text("Northwind: Claude account is now Northwind (was Other Org)")';
    await page.waitForSelector(backSel, { timeout: 4000 });
    await page.locator(`${backSel} button:has-text("Keep")`).click();
    await page.waitForFunction(() => globalThis.__orbitFixtureRequests.some((r) => /\/keep$/.test(r.path)));
    const kept = await lastReq('POST', /^\/api\/accounts\/login-changes\/[^/]+\/keep$/);
    expect(kept?.path.includes(encodeURIComponent(back.id)), `keep: ${JSON.stringify(kept)}`);
    expect((await page.locator(backSel).count()) === 0, 'toast stayed after Keep');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-row');
      await change(m, other);
      // On the phone toasts drop from the top, clear of the tab bar and the message field, and under the bar's buttons.
      const box = await m.locator('.toast:has-text("Northwind: Claude account is now Other Org")').boundingBox({ timeout: 4000 });
      const bar = await m.locator('.m-top').first().boundingBox();
      expect(box && box.y < 140 && (!bar || box.y >= bar.y + bar.height - 1), `the phone toast at ${box?.y}, the bar to ${bar && bar.y + bar.height}`);
      await m.locator('.toast:has-text("Northwind: Claude account is now Other Org") button:has-text("Sign in to")').click({ timeout: 4000 });
      await m.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Northwind")');
    } finally {
      await ctx.close();
    }
  });

  await check('account: "+ Separate account for this Space" sends new and goes straight to sign-in', async () => {
    await showSpace('personal', 'Personal');
    await accountDialog();
    await page.click('.acct-new');
    expect((await page.locator('.acct-apply').innerText()).trim() === 'Apply and sign in', 'Apply does not say it signs in');
    await page.click('.acct-apply');
    await page.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Personal")');
    const put = await lastReq('PUT', /^\/api\/spaces\/personal\/account$/);
    expect(put && JSON.stringify(put.body) === '{"account":"new","agent":"claude"}', `PUT body: ${JSON.stringify(put?.body)}`);
    const sub = await page.locator('.si-sub').innerText();
    expect(sub.includes('~/.claude-accounts/personal'), `sign-in subtitle: ${sub}`);
    const before = (await reqs()).length;
    await page.click('.sign-in .btn:has-text("Cancel")');
    await page.waitForSelector('.sign-in', { state: 'detached' });
    expect(!(await reqs()).slice(before).some((r) => r.method === 'DELETE'), 'DELETE sent without a login');
    await page.waitForSelector(`${chip}.signed-out`);
    await accountDialog();
    const n = await page.locator('.acct-opt:not(.acct-new)').count();
    expect(n === 5, `accounts listed: ${n}`); // with the two no Space uses
    expect((await page.locator('.acct-opt[data-acct="contoso"]').innerText()).includes('not used by any Space'), 'an account no Space uses is missing');
    expect((await page.locator('.acct-opt[data-acct="personal"]').innerText()).includes('Not signed in'), 'new account not signed out');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.acct-dialog', { state: 'detached' });
  });

  await check('account: Cancel while the browser sign-in waits sends DELETE (SSO body)', async () => {
    await page.click(chip);
    await page.waitForSelector('.sign-in');
    await page.click('.sign-in .acct-opt:has-text("SSO")');
    await page.click('.si-start');
    await page.waitForSelector('.si-wait');
    await page.click('.si-cancel');
    await page.waitForSelector('.sign-in', { state: 'detached' });
    const login = await lastReq('POST', /^\/api\/accounts\/personal\/login$/);
    expect(login && JSON.stringify(login.body) === '{"sso":true}', `login body: ${JSON.stringify(login?.body)}`);
    await page.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.method === 'DELETE' && /^\/api\/logins\/[^/]+$/.test(r.path)));
  });

  await check('account: a wrong code fails with the CLI output; Try again starts a new login; Esc cancels it', async () => {
    await page.click(chip);
    await page.click('.si-start');
    await page.waitForSelector('.si-code input', { timeout: 4000 });
    await page.fill('.si-code input', 'wrong-code');
    await page.click('.si-code button[type="submit"]');
    await page.waitForSelector('.si-result.failed', { timeout: 4000 });
    const out = await page.locator('.sign-in .si-output').innerText();
    expect(out.includes('Invalid code'), `output: ${out}`);
    const logins = async () => (await reqs()).filter((r) => r.method === 'POST' && r.path === '/api/accounts/personal/login').length;
    const n = await logins();
    const deletes = async () => (await reqs()).filter((r) => r.method === 'DELETE').length;
    const d0 = await deletes();
    await page.click('.sign-in .btn:has-text("Try again")');
    await page.waitForSelector('.si-wait');
    expect((await logins()) === n + 1, 'Try again did not start a new login');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.sign-in', { state: 'detached' });
    await page.waitForFunction((d) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'DELETE').length === d + 1, d0);
  });

  await check('a /branch copy is an ordinary row in its project, in its own place by time, not nested; its tooltip says whose branch', async () => {
    await showSpace('research', 'Research');
    const rows = await page.$$eval('.row-agent', (els) => els.map((e) => ({ name: e.querySelector('.row-label').textContent.trim(), pad: parseInt(e.style.paddingLeft, 10), title: e.title })));
    const parent = rows.findIndex((r) => r.name === 'voice-latency');
    const b = rows.findIndex((r) => r.name === 'streaming-vocoder');
    expect(parent >= 0 && b >= 0, rows.map((r) => r.name).join(', '));
    // newer than voice-latency (2 min vs 7): above it, as any chat would be
    expect(b < parent, `order: ${rows.map((r) => r.name).join(', ')}`);
    expect(rows[b].pad === rows[parent].pad, `indent ${rows[parent].pad} vs ${rows[b].pad}`);
    expect(rows[b].title.includes('Branched from voice-latency'), `tooltip: ${rows[b].title}`);
  });

  await check('a chat whose job runs its /branch copy: Resume asks first (Cancel starts nothing), then resumes it as itself', async () => {
    await showSpace('research', 'Research');
    const resumes = () => page.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path.endsWith('/resume')).map((r) => !!r.body?.free));
    const r0 = (await resumes()).length;
    await page.fill('.filter-box input', 'voice-dataset-clean'); // it is older than 2 days: behind "Show older"
    await page.click('.row-agent:has-text("voice-dataset-clean")');
    await page.fill('.filter-box input', '');
    await page.waitForSelector('.agent-panel:has-text("voice-dataset-clean is not running")');
    await page.click('.agent-panel .btn.primary');
    await page.waitForSelector('.modal:has-text("Resume voice-dataset-clean?")');
    const body = await page.locator('.modal').innerText();
    expect(body.includes('vad-threshold-sweep') && body.includes('/branch'), `confirm: ${body}`);
    await page.click('.modal .btn:has-text("Cancel")');
    await page.waitForSelector('.modal', { state: 'detached' });
    expect(JSON.stringify((await resumes()).slice(r0)) === '[false]', `after Cancel: ${JSON.stringify((await resumes()).slice(r0))}`);
    await page.click('.agent-panel .btn.primary');
    await page.click('.modal .btn.primary:has-text("Resume")');
    await page.waitForSelector('.xterm-rows', { timeout: 4000 });
    expect(JSON.stringify((await resumes()).slice(r0)) === '[false,false,true]', `resume calls (free?): ${JSON.stringify((await resumes()).slice(r0))}`);
    expect((await page.evaluate(() => globalThis.__orbitFixtureFreed)).length === 1, 'not freed');
  });

  await check('account: chats on another account say so (sidebar, Map); the Map header names the account', async () => {
    await showSpace('northwind', 'Northwind');
    const tipOf = (name) => page.locator(`.row-agent:has-text("${name}")`).first().getAttribute('title');
    let tip = await tipOf('atlas-main');
    expect(tip.includes('Runs on account Fabrikam'), `atlas-main tooltip: ${tip}`);
    tip = await tipOf('acct-first-chat'); // created after the switch: on the Space's account
    expect(!tip.includes('Runs on account'), `acct-first-chat tooltip: ${tip}`);
    tip = await tipOf('standup-summary'); // plain history (account null)
    expect(!tip.includes('Runs on account'), `standup-summary tooltip: ${tip}`);
    await page.keyboard.press('Meta+g');
    await page.waitForSelector('.tab.active:has-text("Map")');
    const head = await page.locator('.ml-space[data-rid="S:northwind"]').getAttribute('title');
    expect(head.includes('Claude: me@northwind.example · Northwind'), `Map header tooltip: ${head}`);
    const rhead = await page.locator('.ml-space[data-rid="S:personal"]').getAttribute('title');
    expect(rhead.includes('Claude: not signed in'), `Personal header tooltip: ${rhead}`);
    await page.click('.ml-region:has-text("Atlas")');
    await mapIdle();
    const p = await mapPoint('atlas-main');
    await page.mouse.move(p.x, p.y);
    await page.waitForSelector('.map-tip:has-text("Runs on account Fabrikam")');
    await page.mouse.move(5, 300);
    await page.click('.map-crumbs .crumb:has-text("All")');
    await mapIdle();
  });

  await check('open agent attaches a terminal', async () => {
    await page.click('.row-agent:has-text("atlas-main")');
    await page.waitForSelector('.xterm-rows');
    await page.waitForFunction(() => document.querySelector('.xterm-rows').textContent.includes('Welcome to Claude Code'));
  });

  await check('a link in the terminal (OSC 8) opens on click, without the "could be dangerous" question', async () => {
    await page.evaluate(() => {
      window.__opened = [];
      window.__open = window.__open || window.open;
      window.open = (url) => (window.__opened.push(url), null);
      window.__asked = 0;
      window.confirm = () => (window.__asked++, false);
    });
    const link = page.locator('.xterm-rows span:has-text("Docs")').last();
    const box = await link.boundingBox();
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await wait(150);
    await page.mouse.click(box.x + 4, box.y + box.height / 2);
    await wait(150);
    const r = await page.evaluate(() => ({ opened: window.__opened, asked: window.__asked }));
    await page.evaluate(() => (window.open = window.__open));
    expect(r.asked === 0, 'asked "could be dangerous"');
    expect(r.opened.length === 1 && r.opened[0] === 'https://docs.example/', `window.open: ${JSON.stringify(r.opened)}`);
  });

  await check('one link click is handled once when a terminal chat also handles mouse clicks', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await p.addInitScript(() => {
      window.__orbitFixtureMouseTracking = true;
      window.__opened = [];
      window.open = url => (window.__opened.push(url), null);
    });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.row-agent:has-text("atlas-main")');
      const link = p.locator('.xterm-rows span:has-text("Docs")').last();
      const box = await link.boundingBox();
      const x = box.x + 4, y = box.y + box.height / 2;
      await p.mouse.move(x, y);
      await p.waitForSelector('.xterm-cursor-pointer');
      await p.mouse.click(x, y);
      await p.waitForFunction(() => window.__opened.length);
      const reports = await p.evaluate(() => window.__orbitFakeMouse || []);
      expect(!reports.length, `the terminal program received the link click too: ${JSON.stringify(reports)}`);
      expect(await p.evaluate(() => window.__opened.join() === 'https://docs.example/'), 'one browser open');
      await p.mouse.click(x, y + 25);
      await p.waitForFunction(() => window.__orbitFakeMouse?.length === 2);
    } finally {
      await p.close();
    }
  });

  await check('Rename a chat from its menu and keep the open terminal', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const row = p.locator('.row-agent:has-text("atlas-main")').first();
      await row.click();
      const terminal = await p.locator('.term-host').first().elementHandle();
      const rename = async () => {
        await row.click({ button: 'right' });
        await p.getByText('Rename…', { exact: true }).click({ timeout: 2000 });
      };
      await rename();
      const input = p.getByRole('textbox', { name: 'Chat name' });
      expect(await input.inputValue() === 'atlas-main', 'the current name is selected');
      await p.keyboard.type('Discard this name');
      await p.keyboard.press('Escape');
      await rename();
      await p.keyboard.press('Backspace');
      expect(!await p.getByRole('button', { name: 'Rename', exact: true }).isEnabled(), 'empty names cannot be saved');
      await p.keyboard.type('atlas-evals');
      await p.keyboard.press('Enter');
      await p.getByRole('alert').filter({ hasText: 'already' }).waitFor();
      await input.focus();
      await input.press('ControlOrMeta+a');
      await p.keyboard.type('Evaluation notes');
      await p.keyboard.press('Enter');
      await p.locator('.tab.active:has-text("Evaluation notes")').waitFor();
      await p.locator('.row-agent:has-text("Evaluation notes")').first().waitFor();
      expect(await terminal.evaluate(el => el.isConnected), 'the same terminal remains mounted');
    } finally {
      await p.close();
    }
  });

  await check('Branch… from a chat\'s menu: a small dialog with an optional name; empty → the agent\'s name; the branch opens, the first chat stays', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const row = p.locator('.row-agent:has-text("atlas-main")').first();
      await row.waitFor();
      const before = await p.locator('.row-agent:has-text("atlas-main")').count();
      const branch = async () => {
        await row.click({ button: 'right' });
        await p.getByText('Branch…', { exact: true }).click({ timeout: 2000 });
        await p.getByRole('heading', { name: 'Branch Chat' }).waitFor();
      };
      await branch();
      const input = p.getByRole('textbox', { name: 'Chat name' });
      expect((await input.inputValue()) === '' && (await input.getAttribute('placeholder')) === 'Name (optional)', 'the name starts empty, marked optional');
      expect(await p.getByRole('button', { name: 'Branch', exact: true }).isEnabled(), 'Branch works without a name');
      await p.keyboard.press('Enter');
      await p.getByRole('heading', { name: 'Branch Chat' }).waitFor({ state: 'detached' });
      const req = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /\/branch$/.test(r.path)));
      expect(req.length === 1 && !('name' in (req[0].body || {})), `branch request: ${JSON.stringify(req)}`);
      await p.waitForFunction((n) => document.querySelectorAll('.row-agent').length && [...document.querySelectorAll('.row-agent')].filter((r) => r.textContent.includes('atlas-main')).length === n + 1, before);
      await p.locator('.tab.active:has-text("atlas-main")').waitFor();
      // With a name: that name.
      await branch();
      await p.keyboard.type('atlas-try-b');
      await p.keyboard.press('Enter');
      await p.locator('.tab.active:has-text("atlas-try-b")').waitFor();
      await p.locator('.row-agent:has-text("atlas-try-b")').first().waitFor();
      // A name in use is refused in the dialog.
      await branch();
      await p.keyboard.type('atlas-evals');
      await p.keyboard.press('Enter');
      await p.getByRole('alert').filter({ hasText: 'already' }).waitFor();
      await p.keyboard.press('Escape');
    } finally {
      await p.close();
    }
  });

  await check('New chat without a name: no name is sent and the agent names it (Claude Code from the first message)', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.ab-space[data-space="research"]'); // signed in to Claude (Northwind's account is not)
      await p.click('.row-agent:has-text("voice-wakeword")');
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form');
      await p.click('.new-form textarea');
      await p.keyboard.type('Fix the flaky login test');
      await p.keyboard.press('Meta+Enter');
      await p.waitForSelector('.new-form', { state: 'detached' });
      const req = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/agents').pop());
      expect(req && !('name' in req.body), `create body: ${JSON.stringify(req?.body)}`);
      await p.locator('.row-agent:has-text("fix-the-flaky-login")').first().waitFor();
      await p.locator('.tab.active:has-text("fix-the-flaky-login")').waitFor();
    } finally {
      await p.close();
    }
  });

  await check('Sample world: Open in VS Code on a chat says it is open there, with no error', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=simple`);
      await p.locator('.row-agent:has-text("write-tests")').first().click({ button: 'right' });
      await p.click('.cm-item:has-text("Open in VS Code")');
      await p.locator('.toast', { hasText: /write-tests is open in VS Code|failed/ }).first().waitFor();
      const toasts = (await p.locator('.toast').allInnerTexts()).join(' | ');
      expect(/write-tests is open in VS Code/.test(toasts) && !/failed|No fixture/.test(toasts), `toasts: ${toasts}`);
    } finally { await p.close(); }
  });

  await check('Sample world: a new chat without a first message starts with an empty terminal', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      for (const world of ['&demo=simple', '']) {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${world}`);
        await p.click(`.ab-space[data-space="${world ? 'side' : 'research'}"]`);
        await p.locator('.row-agent').first().click();
        await p.keyboard.press('Meta+n');
        await p.waitForSelector('.new-form textarea');
        await p.click('.new-form textarea');
        await p.keyboard.press('Meta+Enter');
        await p.waitForSelector('.new-form', { state: 'detached' });
        const made = await p.evaluate(() => globalThis.__orbitFixtureRequests.filter((r) => r.method === 'POST' && r.path === '/api/agents').pop());
        expect(made && !made.body.prompt, `create body: ${JSON.stringify(made?.body)}`);
        await p.waitForFunction(() => /Welcome to Claude Code[\s\S]*bypass permissions/.test(document.querySelector('.group .xterm-rows')?.textContent || ''));
        const text = await p.locator('.group .xterm-rows').first().innerText();
        expect(!/\bnull\b/.test(text), `the terminal${world || ' (fixtures)'} shows: ${text.split('\n').find((l) => /null/.test(l))}`);
      }
    } finally { await p.close(); }
  });

  await check('Sample world: replies in the terminal (Claude Code, Codex) and in the Chat view have no "(fixtures)" in them', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      // the Chat view first: its chat finishes 9 s after the message, while the terminals are checked
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-row:has(.m-space-badge):has-text("Research")');
      await m.click('.m-row:has-text("voice-wakeword")');
      await m.click('.m-seg-btn:has-text("Chat")');
      await m.waitForSelector('.c-chat .c-user');
      await m.evaluate(() => window.__orbitFixtureType('voice-wakeword', 'And the docs?'));
      await m.locator('.c-list', { hasText: 'Got it. In a live session Claude would now work on this.' }).waitFor();

      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      for (const [space, name, agent] of [['northwind', 'atlas-main', 'Claude Code'], ['personal', 'brewfile-cleanup', 'Codex']]) {
        if (space !== 'northwind') await p.click(`.ab-space[data-space="${space}"]`); // open at the start; a click would fold it
        await p.locator(`.row-agent:has-text("${name}")`).first().click();
        await p.waitForSelector(`.tab.active:has-text("${name}")`);
        const screen = () => p.locator('.group .xterm-rows').first().innerText().then((t) => t.replace(/\s+/g, ' '));
        const shows = async (text) => {
          for (let i = 0; i < 60 && !(await screen()).includes(text); i++) await wait(100);
          expect((await screen()).includes(text), `${name}'s terminal has no "${text}": ${(await screen()).slice(-300)}`);
        };
        await shows(agent === 'Codex' ? 'Ask Codex to do anything' : 'bypass permissions on'); // connected: it takes keys
        await p.click('.group .xterm-screen');
        await p.keyboard.type('hello');
        await p.keyboard.press('Enter');
        await shows(`Got it. In a live session ${agent} would`);
        expect(!(await screen()).includes('(fixtures)'), `${name}'s terminal: ${(await screen()).match(/.{0,20}\(fixtures\).{0,40}/)?.[0]}`);
      }
      await m.locator('.c-list', { hasText: 'Done. In a live session' }).waitFor({ timeout: 12000 });
      expect(!/\(fixtures\)/.test(await m.locator('.c-list').innerText()), 'the Chat view has "(fixtures)"');
    } finally {
      await p.close();
      await ctx.close();
    }
  });

  await check('Branch… on the phone and in a narrow window: the chat\'s menu has it', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Northwind', 'atlas-evals');
      await m.click('button[aria-label="Actions"]', { timeout: 4000 });
      await m.getByText('Branch…', { exact: true }).click({ timeout: 2000 });
      await m.getByRole('heading', { name: 'Branch Chat' }).waitFor();
      await m.getByRole('button', { name: 'Branch', exact: true }).click();
      await m.getByRole('heading', { name: 'Branch Chat' }).waitFor({ state: 'detached' });
      const req = await m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /\/branch$/.test(r.path)));
      expect(req.length === 1, `branch requests: ${req.length}`);
    } finally {
      await ctx.close();
    }
  });

  await check('A branch: ⑂ before its name in the lists (the tooltip names its first chat); in its Chat view a line where it branched, naming that chat (a click opens it), or "another chat" when that one is gone; a branch of a branch names its own parent', async () => {
    // the wide sidebar: the mark, and none on other chats
    const w = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await w.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await w.click('.ab-space[data-space="research"]');
      const mark = w.locator('.row-agent:has-text("streaming-vocoder") .branch-mark');
      expect((await mark.count()) === 1, 'no ⑂ on the branch row');
      expect((await mark.locator('title').textContent()) === 'Branched from voice-latency', `mark tooltip: ${await mark.locator('title').textContent()}`);
      expect((await w.locator('.row-agent:has-text("streaming-vocoder")').getAttribute('title')).includes('Branched from voice-latency'), 'row tooltip');
      expect((await w.locator('.row-agent:has-text("voice-wakeword") .branch-mark').count()) === 0, 'a mark on a chat that is no branch');
    } finally {
      await w.close();
    }
    // the narrow window: the rows and the Chat view
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    m.on('pageerror', (e) => errors.push(e.message));
    const openChat = async (space, name) => {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, space, name);
      await m.waitForSelector('.c-chat .c-user');
    };
    // where the line stands: [messages before, messages after]
    const around = () => m.locator('.c-list').evaluate((el) => {
      const kids = [...el.children];
      const i = kids.findIndex((k) => k.classList.contains('c-branch'));
      const msg = (k) => k.matches('.c-user, .c-assistant, .c-step, .c-steps, .c-question');
      return i < 0 ? null : [kids.slice(0, i).filter(msg).length, kids.slice(i + 1).filter(msg).length];
    });
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneProject(m, 'Research', 'streaming-vocoder');
      expect((await m.locator('.m-row:has-text("streaming-vocoder") .branch-mark').count()) === 1, 'no ⑂ in the narrow list');
      expect((await m.locator('.m-row:has-text("voice-wakeword") .branch-mark').count()) === 0, 'a ⑂ on a chat that is no branch');

      await openChat('Research', 'streaming-vocoder');
      await m.waitForSelector('.c-branch');
      const at = await around();
      expect(at && at[0] > 0 && at[1] > 0, `the line is not between the first chat's messages and its own: ${JSON.stringify(at)}`);
      expect((await m.locator('.c-branch').innerText()).trim() === 'Branched from voice-latency', `line: ${await m.locator('.c-branch').innerText()}`);
      await m.click('.c-branch button');
      await m.waitForFunction(() => document.querySelector('.m-title-main')?.textContent.includes('voice-latency'));
      expect((await m.locator('.c-branch').count()) === 0, 'the first chat shows a branch line');

      // its first chat is gone: "another chat", nothing to click
      await openChat('Personal', 'orbit-map-design');
      await m.waitForSelector('.c-branch');
      expect((await m.locator('.c-branch').innerText()).trim() === 'Branched from another chat' && (await m.locator('.c-branch button').count()) === 0, `gone: ${await m.locator('.c-branch').innerHTML()}`);
      await m.click('button[aria-label="Back"]');
      expect((await m.locator('.m-row:has-text("orbit-map-design") .branch-mark title').textContent()) === 'Branched from another chat', 'gone: row tooltip');

      // Branch… twice: a new branch has only the copied messages, so its line is at the end; a branch of it names it
      const branch = async (from, name) => {
        if (from) await openChat('Northwind', from); // else the chat open now (a reload would reset the fixtures)
        await m.click('button[aria-label="Actions"]');
        await m.getByText('Branch…', { exact: true }).click();
        await m.keyboard.type(name);
        await m.keyboard.press('Enter');
        await m.waitForFunction((n) => document.querySelector('.m-title-main')?.textContent.includes(n), name);
        await m.click('.m-seg-btn:has-text("Chat")').catch(() => {});
        await m.waitForSelector('.c-branch');
      };
      await branch('atlas-evals', 'evals-try-b');
      const end = await around();
      expect(end && end[0] > 0 && end[1] === 0, `a new branch's line: ${JSON.stringify(end)}`);
      expect((await m.locator('.c-branch').innerText()).trim() === 'Branched from atlas-evals', 'new branch line');
      await branch(null, 'evals-try-c');
      expect((await m.locator('.c-branch').innerText()).trim() === 'Branched from evals-try-b', `branch of a branch: ${await m.locator('.c-branch').innerText()}`);
      expect((await m.locator('.c-branch').count()) === 1, 'more than one branch line');
      await m.click('button[aria-label="Back"]');
      for (const n of ['evals-try-b', 'evals-try-c']) expect((await m.locator(`.m-row:has-text("${n}")`).first().locator('.branch-mark').count()) === 1, `${n}: one ⑂`);
    } finally {
      await ctx.close();
    }
  });

  await check('Cmd+K works while xterm has focus', async () => {
    await page.click('.term-container');
    const inXterm = await page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea'));
    expect(inXterm, 'xterm textarea not focused');
    await page.keyboard.press('Meta+k');
    await page.waitForSelector('.palette');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.palette', { state: 'detached' });
    await wait(100);
    const back = await page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea'));
    expect(back, 'focus did not return to the terminal');
  });

  await check('the server goes down and comes back: the chats on screen attach again by themselves and keep what was typed; one detached before stays so; a tab behind attaches when it is shown', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      for (const chat of ['atlas-evals', 'aiops-mcp-tools', 'atlas-main']) {
        await p.click(`.row-agent:has-text("${chat}")`);
        await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea') && document.querySelector('.term-container .xterm-rows')?.innerText.trim().length > 20 && !document.querySelector('.term-status'));
      }
      const opens = () => p.evaluate(() => (globalThis.__orbitFakeOpens || []).splice(0).map((o) => o.agent).join());
      await opens();
      await p.evaluate(() => globalThis.__orbitServer(false));
      await p.waitForSelector('.term-overlay:has-text("connects again by itself")');
      await p.keyboard.type('while it was down');
      await p.waitForTimeout(2500); // no tries while the server is away
      expect((await opens()) === '', 'it tried without a server');
      await p.evaluate(() => { globalThis.__orbitFakeKills = []; globalThis.__orbitServer(true); });
      await p.waitForSelector('.term-overlay', { state: 'detached' });
      await p.waitForTimeout(500);
      await p.keyboard.type(', and after');
      await p.keyboard.press('Control+KeyU');
      await p.waitForTimeout(60);
      const got = await p.evaluate(() => globalThis.__orbitFakeKills.map((k) => `${k.agent}:${k.text}`).join());
      expect(got === 'atlas-main:while it was down, and after', `typed: ${got || 'nothing'}`);
      const first = await opens();
      expect(first === 'atlas-main', `attached: ${first || 'none'}`);
      await p.click('.tab:has-text("aiops-mcp-tools")');
      await p.waitForFunction(() => !document.querySelector('.term-overlay, .term-status'));
      expect((await opens()) === 'aiops-mcp-tools', 'the tab behind did not attach when shown');
      // the attach ended by itself (code 1000): for the user to attach again, also when the server restarts
      await p.evaluate(() => globalThis.__orbitDetach('aiops-mcp-tools'));
      await p.waitForSelector('.term-overlay:has-text("The agent itself keeps running")');
      await p.evaluate(() => { globalThis.__orbitServer(false); globalThis.__orbitServer(true); });
      await p.waitForTimeout(2500);
      expect((await opens()) === '' && (await p.locator('.term-overlay').count()) === 1, 'a detached chat was attached again');
    } finally {
      await p.close();
    }
  });

  await check('text without key presses (dictation, the emoji panel) reaches the terminal after a shortcut took the keyboard away and a click brought it back; the shortcut keeps the keyboard', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.row-agent:has-text("atlas-main")');
      const inTerminal = () => p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea') && !document.querySelector('.term-status'));
      const dictate = (text) => p.evaluate((data) => document.activeElement.dispatchEvent(new InputEvent('input', { data, inputType: 'insertText', bubbles: true, composed: true })), text);
      await inTerminal();
      await p.waitForFunction(() => document.querySelector('.term-container .xterm-rows')?.innerText.trim().length > 20);
      await dictate('one ');
      // ⌘K: the palette takes the keyboard while the keys are still down, so the terminal never sees them go up
      await p.keyboard.down('Meta');
      await p.keyboard.down('k');
      await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
      await p.keyboard.up('k');
      await p.keyboard.up('Meta');
      expect(await p.evaluate(() => document.activeElement.matches('.pal-input')), 'the terminal took the keyboard back');
      // back with the mouse: a key let go in the terminal would have hidden the bug
      await p.mouse.click(8, 700);
      await p.waitForSelector('.pal-input', { state: 'detached' });
      await p.click('.term-container');
      await inTerminal();
      await dictate('two');
      await p.evaluate(() => (globalThis.__orbitFakeKills = []));
      await p.keyboard.press('Control+KeyU');
      await p.waitForFunction(() => globalThis.__orbitFakeKills.length);
      const got = await p.evaluate(() => globalThis.__orbitFakeKills.map((k) => k.text).join());
      expect(got === 'one two', `the terminal got: ${got || 'nothing'}`);
    } finally {
      await p.close();
    }
  });

  await check('Cmd+Backspace in the terminal deletes the typed line (Ctrl+U) and keeps the tab open', async () => {
    await page.click('.term-container');
    await page.keyboard.type('draft to delete');
    await page.waitForFunction(() => document.querySelector('.xterm-rows').textContent.includes('draft to delete'));
    const tabs = await page.locator('.tab').count();
    await page.keyboard.press('Meta+Backspace');
    await page.waitForFunction(() => (globalThis.__orbitFakeKills || []).some((k) => k.text === 'draft to delete'), null, { timeout: 3000 });
    await page.waitForFunction(() => !document.querySelector('.xterm-rows').textContent.includes('draft to delete'));
    expect((await page.locator('.tab').count()) === tabs, 'a tab closed');
    await page.waitForSelector('.tab.active:has-text("atlas-main")');
  });

  await check('layout change sends a resize frame', async () => {
    const before = await page.evaluate(() => (globalThis.__orbitFakeResizes || []).length);
    await page.keyboard.press('Meta+b'); // hide sidebar -> wider terminal
    await wait(400);
    const after = await page.evaluate(() => globalThis.__orbitFakeResizes || []);
    expect(after.length > before, 'no resize frame after toggling the sidebar');
    await page.keyboard.press('Meta+b');
    await wait(300);
  });

  await check('a terminal shown again takes its screen size back (refit frame)', async () => {
    await page.keyboard.press('Meta+1'); // away from the terminal tab
    await wait(200);
    const before = await page.evaluate(() => (globalThis.__orbitFakeResizes || []).length);
    await page.keyboard.press('Meta+2'); // back to it: the session may have been resized by another client
    await page.waitForFunction((n) => (globalThis.__orbitFakeResizes || []).slice(n).some((r) => r.refit), before, { timeout: 3000 });
  });

  await check('Cmd+1 switches tabs, Cmd+W closes the active tab', async () => {
    await page.keyboard.press('Meta+1');
    await page.waitForSelector('.tab.active:has-text("Map")');
    await page.keyboard.press('Meta+2');
    await page.waitForSelector('.tab.active:has-text("atlas-main")');
    await page.click('.row-agent:has-text("atlas-ui-polish")');
    await page.waitForSelector('.tab.active:has-text("atlas-ui-polish")');
    await page.keyboard.press('Meta+w');
    await page.waitForSelector('.tab:has-text("atlas-ui-polish")', { state: 'detached' });
  });

  await check('Cmd+\\ moves the tab to a second group', async () => {
    await page.keyboard.press('Meta+2');
    await page.keyboard.press('Meta+Backslash');
    await page.waitForFunction(() => document.querySelectorAll('.group').length === 2);
    await page.waitForSelector('.group:nth-of-type(2) .tab.active:has-text("atlas-main")');
    // terminal survived the move without reconnecting
    await page.waitForFunction(() => document.querySelector('.group:nth-of-type(2) .xterm-rows')?.textContent.includes('Welcome'));
    await page.keyboard.press('Meta+Backslash');
    await page.waitForFunction(() => document.querySelectorAll('.group').length === 1);
  });

  await check('palette Cmd+Enter sends in the background', async () => {
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('profile the ledger table render again');
    await page.waitForSelector('.pal-item.route.top');
    await page.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
    await page.keyboard.press('Meta+Enter');
    await page.waitForSelector('.toast:has-text("Sent to")');
  });

  await check('route "new" suggestion creates an agent and jumps', async () => {
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('write a haiku about databases');
    await page.waitForSelector('.pal-item.route.top:has-text("New chat")');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.tab.active:has-text("haiku")', { timeout: 4000 });
    await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('write a haiku about databases'), null, { timeout: 6000 });
  });

  await check('picking an alternative opens it (and posts feedback)', async () => {
    // fixtures do not hit the network; assert through the UI that the alternative opens that agent
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('fix the flaky sort test on ledger');
    await page.waitForSelector('.pal-item.route.top');
    await page.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
    const altName = await page.locator('.pal-item.route:not(.top) .pal-label').first().textContent();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector(`.tab.active:has-text("${altName}")`);
  });

  await check('palette questions (EN/RU): who needs me, what was done today, the last chat about X; never routed', async () => {
    const ask = async (text) => {
      await page.keyboard.press('Meta+k');
      await page.keyboard.type(text);
      await page.waitForSelector('.pal-answer');
      await page.waitForTimeout(500); // past the routing debounce: nothing may start routing
      expect((await page.locator('.pal-item.route, .pal-section-title:has-text("Send to")').count()) === 0, `"${text}" was routed`);
      const title = (await page.locator('.pal-answer .pal-section-title').innerText()).replace(/\s+/g, ' ').trim();
      const names = await page.locator('.pal-answer .pal-label').allTextContents();
      return { title, names };
    };
    const needs = await ask('who needs me?');
    expect(/^Needs you · \d+ chats? · \d+ failed$/.test(needs.title), `needs title: ${needs.title}`);
    expect(needs.names.includes('atlas-evals') && needs.names.includes('ledger-flaky-tests'), `needs: ${needs.names}`);
    expect(await page.locator('.pal-answer .pal-item').first().locator('.dot-needs_input').count(), 'a failed chat came before a waiting one');
    await page.keyboard.press('Escape');
    const ru = await ask('Кому я нужен');
    expect(ru.names.join() === needs.names.join(), `RU: ${ru.names} vs ${needs.names}`);
    await page.keyboard.press('Escape');
    const today = await ask('what was done today?');
    const since = new Date().setHours(0, 0, 0, 0);
    expect(/^Today · \d+ chats?/.test(today.title), `today title: ${today.title}`);
    expect(today.names.length >= 1 && (await page.locator('.pal-answer .pal-reason').count()) >= 1, `today: ${today.names.length} chats ${since}`);
    await page.keyboard.press('Escape');
    const about = await ask('open the last chat about first-token latency');
    expect(about.names[0] === 'atlas-latency-trace', `about: ${about.names}`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.tab.active:has-text("atlas-latency-trace")');
    const none = await ask('последний чат про квантовую гравитацию');
    expect(none.names.length === 0 && (await page.locator('.pal-answer .pal-empty:has-text("No chat mentions")').count()) === 1, `none: ${none.names}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('what needs to change in the ledger api');
    await page.waitForSelector('.pal-section-title:has-text("Send to")');
    expect((await page.locator('.pal-answer').count()) === 0, 'a request was taken for a question');
    await page.keyboard.press('Escape');
  });

  await check('history lookup opens the chat from an earlier reply without drafting the search', async () => {
    const p = await browser.newPage();
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=simple&features=sessionSearch`);
      await p.waitForSelector('.activity-bar');
      await p.keyboard.press('Meta+k');
      await p.keyboard.type('session where I fixed the empty cart');
      const match = p.locator('.pal-answer .pal-item').first();
      await match.waitFor();
      expect((await match.locator('.pal-label').innerText()) === 'write-tests', 'missed the earlier API test');
      expect(/empty cart/i.test(await match.locator('.pal-reason').innerText()), 'missing matching passage');
      expect(!(await p.locator('.pal-item.route').count()), 'search was routed as a message');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.tab.active:has-text("write-tests")');
      expect(!/session where I fixed/i.test(await p.locator('.xterm-rows').innerText()), 'drafted the search query');
    } finally { await p.close(); }
  });

  await check('proactive (on hold): with the flag off, no orb and no Proactive items in the Space and project menus', async () => {
    expect((await page.locator('.orb-btn').count()) === 0, 'an orb without the feature');
    await page.click('.space-menu-btn');
    await page.waitForSelector('.cm-item:has-text("New Chat")');
    expect((await page.locator('.cm-item:has-text("Proactive")').count()) === 0, 'the Space menu offers Proactive');
    await page.keyboard.press('Escape');
    await page.click('.row-project:has-text("ledger")', { button: 'right' });
    await page.waitForSelector('.cm-item:has-text("Copy Path")');
    expect((await page.locator('.cm-item:has-text("Proactive")').count()) === 0, 'the project menu offers Proactive');
    await page.keyboard.press('Escape');
  });

  await check('palette search (features=sessionSearch): typed words find chats by name and conversation, with the matched passage in bold; Enter opens, Cmd+Enter opens to the side', async () => {
    const p = await browser.newPage();
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=simple&features=sessionSearch`);
      await p.waitForSelector('.activity-bar');
      await p.keyboard.press('Meta+k');
      await p.keyboard.type('empty cart');
      await p.waitForFunction(() => document.querySelector('.pal-section-title')?.textContent.startsWith('Chats') && !document.querySelector('.pal-section-title .spinner'));
      const first = p.locator('.pal-item').first();
      expect((await first.locator('.pal-label').innerText()) === 'write-tests', `first: ${await first.locator('.pal-label').innerText()}`);
      const marks = (await first.locator('.pal-snippet mark.match').allTextContents()).map((t) => t.toLowerCase());
      expect(marks.includes('empty') && marks.includes('cart'), `marked: ${marks}`);
      expect(!(await p.locator('.pal-item.route').count()), 'two words were routed');
      // a name: the matched part in bold, found while it is typed (a hyphenated name too); Enter opens it
      await p.keyboard.press('Meta+a');
      await p.keyboard.type('dark-mo');
      await p.waitForFunction(() => document.querySelector('.pal-item .pal-label mark.match'));
      expect((await p.locator('.pal-item').first().locator('.pal-label').innerText()) === 'dark-mode', 'name prefix');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.tab.active:has-text("dark-mode")');
      // Cmd+Enter: beside the chat that is open
      await p.keyboard.press('Meta+k');
      await p.keyboard.type('write-te');
      await p.waitForFunction(() => document.querySelector('.pal-item .pal-label mark.match'));
      expect((await p.locator('.pal-item').first().locator('.pal-label').innerText()) === 'write-tests', 'name prefix');
      await p.keyboard.press('Meta+Enter');
      await p.waitForFunction(() => document.querySelectorAll('.group').length === 2);
      await p.waitForSelector('.group:nth-of-type(2) .tab.active:has-text("write-tests")');
    } finally { await p.close(); }
  });

  await check('palette (features=sessionSearch): chats that come a moment later never take the place of the selected row: a command, one picked with the keys; what only resembles the words gives way to the best answer', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=sessionSearch`);
      await p.waitForSelector('.row-agent');
      const rows = () => p.locator('.pal-item .pal-label').allInnerTexts();
      const selected = () => p.locator('.pal-item.sel .pal-label').innerText();
      const open = async () => {
        await p.keyboard.press('Meta+k');
        await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
      };
      const settled = () => p.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
      const type = async (text) => {
        await p.keyboard.press('Meta+a');
        await p.keyboard.insertText(text);
      };
      // a command whose name has the words, first at once: a chat where they were said comes above it
      await open();
      await type('settings');
      await p.waitForSelector('.pal-item.sel:has-text("Open Settings")');
      await settled();
      expect((await rows()).indexOf('Open Settings') > 0, `no chat came above the command: ${await rows()}`);
      expect((await selected()) === 'Open Settings', `selected after the search: ${await selected()}`);
      // the same when the chats of the letters before are still there
      await type('theme');
      await settled();
      await p.keyboard.type(' l');
      expect((await selected()) === 'Theme: Light (Solarized)', `selected as you type on: ${await selected()} of ${await rows()}`);
      await settled();
      expect((await selected()) === 'Theme: Light (Solarized)', `selected after it: ${await selected()} of ${await rows()}`);
      // picked with the keys, before the chats come
      await type('theme');
      await p.keyboard.press('ArrowDown');
      const before = await rows();
      const chosen = await selected();
      await settled();
      expect((await rows()).length > before.length && (await selected()) === chosen && chosen !== before[0], `picked ${chosen} of ${before}, then ${await selected()} of ${await rows()}`);
      // what only resembles it: the best answer is selected
      await type('root');
      const loose = await selected();
      await settled();
      expect((await selected()) === (await rows())[0] && (await selected()) !== loose, `root: ${await selected()} of ${await rows()} (was ${loose})`);
      await type('Switch to');
      await settled();
      expect((await rows()).length > 1 && (await selected()) === 'Switch to Mobile Layout', `Switch to: ${await selected()} of ${await rows()}`);
      // Enter runs it
      await type('settings');
      await settled();
      await p.keyboard.press('Enter');
      await p.waitForSelector('.tab.active:has-text("Settings")');
    } finally { await p.close(); }
  });

  await check('palette (features=sessionSearch): the whole name of a command is that command, in any case and with spaces around it: first, selected, run by Enter, nothing routed; a word more and it is a request again', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=sessionSearch`);
      await p.click('.row-agent:has-text("atlas-main")');
      await p.click('.row-agent:has-text("ledger-perf")');
      await p.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
      const routed = () => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.path === '/api/route').map((r) => r.body.text));
      const top = () => p.evaluate(() => ({ row: document.querySelector('.pal-item').innerText.split('\n')[0], selected: document.querySelector('.pal-item').classList.contains('sel'), send: document.querySelectorAll('.pal-item.route, .pal-item.route-pending').length }));
      await p.keyboard.press('Meta+k');
      await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
      for (const name of ['Switch to Mobile Layout', 'Spaces: New Space', 'projects: new project in northwind…', '  close ALL tabs ']) {
        await p.keyboard.press('Meta+a');
        await p.keyboard.insertText(name);
        for (const wait of [0, 900]) { // at once, and after the search and the router would have answered
          await p.waitForTimeout(wait);
          const t = await top();
          expect(t.row.replace('…', '').toLowerCase() === name.trim().replace('…', '').toLowerCase() && t.selected && !t.send, `"${name}" after ${wait} ms: ${JSON.stringify(t)}`);
        }
      }
      expect(!(await routed()).length, `routed: ${await routed()}`);
      await p.keyboard.press('Enter');
      await p.waitForFunction(() => !document.querySelector('.tab'));
      // more than the name is a request, as before
      await p.keyboard.press('Meta+k');
      await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
      await p.keyboard.insertText('close all tabs now');
      await p.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.path === '/api/route' && r.body.text === 'close all tabs now'));
      expect(await p.evaluate(() => document.querySelector('.pal-section-title').textContent.startsWith('Send to')), 'a request does not start with Send to');
    } finally { await p.close(); }
  });

  // The proactive layer (on hold: features=proactive): one orb, its panel with the level slider, the moment card in its
  // chat (Yes / Later / No).
  const proactivePage = async (q = '', opts = { viewport: { width: 1440, height: 900 } }) => {
    const p = await browser.newPage(opts);
    p.setDefaultTimeout(5000);
    await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=proactive${q}`);
    await p.waitForSelector(opts.isMobile ? '.app' : '.activity-bar');
    return p;
  };
  const fixtureReq = (p, method, path) => p.evaluate(([m, pa]) => (window.__orbitFixtureRequests || []).filter((r) => r.method === m && r.path === pa), [method, path]);

  await check('proactive: one orb in the title bar with the count; its panel has the Spaces, the level slider and the moments', async () => {
    const p = await proactivePage();
    try {
      await p.waitForSelector('.titlebar-right .orb-btn.has .orb-count');
      expect((await p.locator('.titlebar-right .orb-btn').count()) === 1, 'not one orb');
      expect((await p.locator('.orb-count').innerText()) === '4', `count: ${await p.locator('.orb-count').innerText()}`);
      await p.click('.orb-btn');
      await p.waitForSelector('.pv-panel .pv-slider');
      const chips = await p.locator('.pv-space').allInnerTexts();
      expect(chips.length === 3 && /Northwind\s*High/.test(chips[0]) && /Research\s*Light/.test(chips[1]) && /Personal\s*Off/.test(chips[2]), `Spaces: ${chips.join(' | ')}`);
      expect((await p.locator('.pv-slider').getAttribute('aria-valuetext')) === 'High', 'Northwind is not at High');
      expect(/ideas/.test(await p.locator('.pv-level-text').innerText()), 'High does not say it brings ideas');
      expect((await p.locator('.pv-section:has-text("Now") .moment').count()) === 4, 'not 4 moments under Now');
      expect((await p.locator('.pv-section:has-text("Later") .moment-row').count()) === 1, 'the snoozed moment is not under Later');
      expect((await p.locator('.pv-section:has-text("Earlier") .moment-row .rating').count()) === 1, 'the answered moment has no rating');
      // the narrowest window has the whole panel
      await p.setViewportSize({ width: 360, height: 900 });
      await p.waitForSelector('.app.narrow');
      const panel = await p.locator('.pv-panel').boundingBox();
      expect(panel.x >= 0 && panel.x + panel.width <= 360, `cut at 360 px: ${JSON.stringify(panel)}`);
      await p.setViewportSize({ width: 1440, height: 900 });
      // the keyboard moves the level: ← from High is Medium, for the Space shown
      await p.focus('.pv-slider');
      await p.keyboard.press('ArrowLeft');
      await p.waitForFunction(() => document.querySelector('.pv-slider')?.getAttribute('aria-valuetext') === 'Medium');
      const put = (await fixtureReq(p, 'PUT', '/api/proactive/level')).pop()?.body;
      expect(put && put.spaceId === 'northwind' && put.level === 'medium' && !put.projectId, `PUT ${JSON.stringify(put)}`);
      expect(/next step/i.test(await p.locator('.pv-level-text').innerText()), 'Medium does not say what it does');
      // turned down, the Space's idea leaves (Medium has no ideas): 3 under Now and on the orb
      await p.waitForFunction(() => document.querySelector('.orb-count')?.textContent === '3');
      expect((await p.locator('.pv-section:has-text("Now") .moment').count()) === 3 && !(await p.locator('.pv-panel .moment.kind-idea').count()), 'the idea stayed at Medium');
      // another Space's chip shows its own level; a click on Off's stop turns it off
      await p.click('.pv-space:has-text("Research")');
      expect((await p.locator('.pv-slider').getAttribute('aria-valuetext')) === 'Light', 'Research is not at Light');
      await p.click('.pv-stop[aria-label="Off"]');
      await p.waitForSelector('.pv-space:has-text("Research") .pv-space-level:not(.on)');
      // quiet hours: a menu of ranges
      await p.click('.pv-quiet');
      await p.click('.cm-item:has-text("No Quiet Hours")');
      await p.waitForSelector('.pv-quiet:has-text("No quiet hours")');
      expect((await fixtureReq(p, 'PUT', '/api/proactive/quiet')).pop()?.body?.quiet === null, 'quiet hours not cleared');
      // a Space that is off shows its own empty state, not the other Spaces' moments
      await p.click('.pv-space:has-text("Personal")');
      await p.waitForSelector('.pv-empty:has-text("nothing is sent without your Yes")');
      expect(!(await p.locator('.pv-panel .moment').count()), 'another Space’s moments under Personal');
      // Home turns Northwind off: its moments leave the panel and the orb; End puts it back at High
      await p.click('.pv-space:has-text("Northwind")');
      await p.focus('.pv-slider');
      await p.keyboard.press('Home');
      await p.waitForSelector('.pv-empty:has-text("nothing is sent without your Yes")');
      await p.waitForSelector('.titlebar-right .orb-btn:not(.has)');
      expect(!(await p.locator('.orb-count').count()), 'the orb still counts the moments of a Space that is off');
      await p.keyboard.press('End');
      await p.waitForFunction(() => document.querySelector('.pv-slider')?.getAttribute('aria-valuetext') === 'High');
      // a toast while the panel is open stands to its left, over neither the panel nor its list
      await p.click('.pv-head .icon-btn[title^="Look now"]');
      await p.waitForSelector('.toast:has-text("Nothing new")', { timeout: 6000 });
      const [toastRight, panelLeft] = await p.evaluate(() => [document.querySelector('.toast').getBoundingClientRect().right, document.querySelector('.pv-panel').getBoundingClientRect().left]);
      expect(toastRight <= panelLeft, `the toast (right ${toastRight}) covers the panel (left ${panelLeft})`);
      await p.focus('.pv-slider');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.pv-panel', { state: 'detached' });
      expect(await p.evaluate(() => document.activeElement?.classList.contains('orb-btn')), 'Esc does not give the focus back to the orb');
    } finally { await p.close(); }
  });

  await check('proactive: the moment shows in its chat; Yes sends its message, then a line asks how useful it was', async () => {
    const p = await proactivePage();
    try {
      await p.click('.row-agent:has-text("ledger-flaky-tests")');
      await p.waitForSelector('.agent-view .chat-moment .moment-chat:has-text("Left unfinished")');
      expect((await p.locator('.row-agent:has-text("ledger-flaky-tests") .moment-mark').count()) === 1, 'no mark on the chat row');
      await p.waitForFunction(() => (window.__orbitFixtureRequests || []).some((r) => r.path === '/api/proactive/moments/mo-unfinished-ledger-flaky-tests/seen'));
      // the card hides to a pill and comes back
      await p.click('.chat-moment .moment-hide');
      await p.click('.chat-moment-pill');
      expect(!(await p.evaluate(() => (window.__orbitFixtureRequests || []).some((r) => /\/(send|input)$/.test(r.path)))), 'something was sent before Yes');
      await p.click('.chat-moment .moment-yes:has-text("Yes, send")');
      await p.waitForSelector('.toast:has-text("Sent to ledger-flaky-tests")');
      await p.waitForSelector('.chat-moment', { state: 'detached' });
      expect((await fixtureReq(p, 'POST', '/api/proactive/moments/mo-unfinished-ledger-flaky-tests/yes')).length === 1, 'no Yes request');
      await p.waitForSelector('.chat-rate .rating-n');
      await p.click('.chat-rate .rating-n:has-text("4")');
      await p.waitForSelector('.chat-rate', { state: 'detached' });
      const fb = (await fixtureReq(p, 'POST', '/api/proactive/moments/mo-unfinished-ledger-flaky-tests/feedback')).pop()?.body;
      expect(fb?.rating === 4, `feedback ${JSON.stringify(fb)}`);
      expect((await p.locator('.orb-count').innerText()) === '3', 'the orb did not count down');
    } finally { await p.close(); }
  });

  await check('proactive: Yes sends even while the chat works; the chat wears a violet ring (row, tab, pane) until it is looked at after its turn', async () => {
    const p = await proactivePage();
    try {
      const name = 'atlas-context-window';
      const row = `.row-agent:has-text("${name}")`;
      await p.evaluate((n) => window.__orbitFixtureWork(n), name);
      await p.click(row);
      await p.waitForSelector('.agent-view .chat-moment .moment-chat:has-text("Next step")');
      expect(await p.locator('.chat-moment .moment-yes').isEnabled(), 'Yes is off while the chat works');
      await p.click('.chat-moment .moment-yes:has-text("Yes, send")');
      await p.waitForSelector(`${row}.proactive`);
      expect((await p.locator('.tab.active.proactive').count()) === 1 && (await p.locator('.agent-view.proactive').count()) === 1, 'no ring on the tab or the pane');
      const ring = await p.locator(`${row}.proactive`).evaluate((el) => getComputedStyle(el, '::after').boxShadow);
      expect(/rgb\((162, 116, 255|125, 79, 224)\)/.test(ring), `the ring is not the orb's violet (dark or light): ${ring}`);
      // looked at while it works, then elsewhere when it finishes: the ring stays until the chat is opened again
      await p.click('.row-agent:has-text("ledger-flaky-tests")');
      await p.evaluate((n) => window.__orbitFixtureFinish(n), name);
      await p.waitForTimeout(400);
      expect((await p.locator(`${row}.proactive`).count()) === 1, 'the ring went before the chat was looked at');
      await p.click(row);
      await p.waitForSelector(`${row}.proactive`, { state: 'detached' });
      expect(!(await p.locator('.tab.proactive, .agent-view.proactive').count()), 'the ring stayed on the tab or pane');
    } finally { await p.close(); }
  });

  await check('proactive: in a low window the card stays clear of the chat\'s input at the bottom, and scrolls', async () => {
    const p = await proactivePage();
    try {
      await p.click('.row-agent:has-text("ledger-flaky-tests")');
      await p.waitForSelector('.agent-view .chat-moment .moment-chat');
      await p.setViewportSize({ width: 1000, height: 360 });
      await p.waitForTimeout(300);
      const [card, view] = await p.evaluate(() => [document.querySelector('.chat-moment').getBoundingClientRect().bottom, document.querySelector('.agent-view').getBoundingClientRect().bottom]);
      expect(card <= view - 140, `card bottom ${card}, chat bottom ${view}`);
      expect(await p.evaluate(() => { const c = document.querySelector('.moment-chat'); return c.scrollHeight > c.clientHeight && getComputedStyle(c).overflowY === 'auto'; }), 'the card is cut instead of scrolling');
    } finally { await p.close(); }
  });

  await check('proactive: a moment whose draft ends on a blank (…) only types it; Later and No take their reasons', async () => {
    const p = await proactivePage();
    try {
      await p.click('.row-agent:has-text("atlas-ui-polish")');
      await p.waitForSelector('.chat-moment:has-text("Waiting on you")');
      expect((await p.locator('.chat-moment .moment-yes').innerText()).trim() === 'Yes, type it', 'an owed moment offers to send');
      expect((await p.locator('.chat-moment .moment-edit').count()) === 0, 'Edit first on a draft');
      // Later → In 1 Hour
      await p.click('.chat-moment .moment-later');
      await p.click('.cm-item:has-text("In 1 Hour")');
      await p.waitForSelector('.toast:has-text("Later")');
      const later = (await fixtureReq(p, 'POST', '/api/proactive/moments/mo-owed-atlas-ui-polish/later')).pop()?.body;
      expect(later && Math.abs(later.until - Date.now() - 3600e3) < 60e3, `later ${JSON.stringify(later)}`);
      // No → No More "Idea" Here, from the orb; the panel says what is muted and takes it back
      await p.click('.orb-btn');
      const idea = p.locator('.pv-panel .moment.kind-idea');
      await idea.locator('.moment-no').click();
      await p.click('.cm-item:has-text("No More")');
      await p.waitForSelector('.pv-muted .pv-chip:has-text("Idea")');
      expect((await fixtureReq(p, 'POST', '/api/proactive/moments/mo-idea-atlas/no')).pop()?.body?.reason === 'mute', 'not muted');
      await p.click('.pv-muted .pv-chip');
      await p.waitForSelector('.pv-muted', { state: 'detached' });
      expect((await fixtureReq(p, 'POST', '/api/proactive/unmute')).pop()?.body?.kind === 'idea', 'not unmuted');
    } finally { await p.close(); }
  });

  await check('proactive: Yes on an idea opens the New chat form with its first message, and nothing starts by itself', async () => {
    const p = await proactivePage();
    try {
      await p.click('.orb-btn');
      await p.locator('.pv-panel .moment.kind-idea .moment-yes').click();
      await p.waitForSelector('.new-form .nf-prompt');
      const prompt = await p.locator('.new-form .nf-prompt').inputValue();
      expect(prompt.startsWith('Measure the cold start of atlas'), `prompt: ${prompt}`);
      expect(!(await fixtureReq(p, 'POST', '/api/agents')).length, 'a chat was created before the user confirmed');
      expect(!(await p.locator('.pv-panel').count()), 'the panel stays open over the form');
      // Cancel: no chat, and the idea still waits
      await p.click('.new-form .btn:has-text("Cancel")');
      await p.waitForSelector('.new-form', { state: 'detached' });
      expect((await p.locator('.orb-count').innerText()) === '4', 'the idea was taken without a chat');
      // Create: the idea is taken, with the new chat as where its rating is asked
      await p.click('.orb-btn');
      await p.locator('.pv-panel .moment.kind-idea .moment-yes').click();
      await p.click('.nf-agent [data-agent="codex"]'); // Northwind's Codex is signed in, its Claude is not
      await p.click('.new-form .btn.primary');
      await p.waitForFunction(() => document.querySelector('.orb-count')?.textContent === '3');
      const taken = (await fixtureReq(p, 'POST', '/api/proactive/moments/mo-idea-atlas/yes')).pop()?.body;
      const made = (await fixtureReq(p, 'POST', '/api/agents')).length;
      expect(made === 1 && typeof taken?.started === 'string', `Yes after Create: ${JSON.stringify(taken)}, chats made ${made}`);
      // a notification's link (the app's openSuggestion) opens the moment's chat
      await p.evaluate(() => window.orbitApp.openSuggestion('mo-next_step-atlas-context-window'));
      await p.waitForSelector('.tab.active:has-text("atlas-context-window")');
      await p.waitForSelector('.chat-moment:has-text("Next step")');
      // a project follows its Space or has its own level
      await p.click('.row-project:has-text("atlas")', { button: 'right' });
      await p.click('.cm-item:has-text("Proactive: High (Space)")');
      await p.waitForSelector('.quick-pick .pal-item:has-text("Like the Space (High)")');
      await p.click('.quick-pick .pal-item:has-text("Light")');
      const put = (await fixtureReq(p, 'PUT', '/api/proactive/level')).pop()?.body;
      expect(put && put.spaceId === 'northwind' && put.projectId && put.level === 'light', `PUT ${JSON.stringify(put)}`);
    } finally { await p.close(); }
  });

  await check('proactive: no orb when the server has no proactive layer; a grey orb when every Space is off; without a Space the panel says to make one', async () => {
    const p = await proactivePage('&proactive=none');
    try {
      await p.waitForSelector('.titlebar-right .help-btn');
      await p.waitForTimeout(300);
      expect((await p.locator('.orb-btn').count()) === 0, 'an orb without the feature');
    } finally { await p.close(); }
    const q = await proactivePage('&proactive=off');
    try {
      await q.waitForSelector('.orb-btn .orb-off');
      await q.click('.orb-btn');
      await q.waitForSelector('.pv-empty:has-text("nothing is sent without your Yes")');
    } finally { await q.close(); }
    const r = await proactivePage('&demo=new&proactive=off');
    try {
      await r.click('.orb-btn');
      await r.waitForSelector('.pv-empty:has-text("Make a Space first")');
      expect((await r.locator('.pv-slider').count()) === 0 && !/Off in this Space/.test(await r.locator('.pv-panel').innerText()), 'without a Space the panel speaks of one');
    } finally { await r.close(); }
  });

  await check('proactive on the phone: the orb on the home screen opens a sheet; the card sits above the chat', async () => {
    const p = await proactivePage('', { ...devices['iPhone 15 Pro'] });
    try {
      await p.waitForSelector('.m-orb.has .orb-count');
      await p.click('.m-orb');
      await p.waitForSelector('.pv-panel.pv-sheet .pv-slider');
      await p.click('.pv-backdrop', { position: { x: 20, y: 20 } });
      await p.waitForSelector('.pv-sheet', { state: 'detached' });
    } finally { await p.close(); }
    const q = await proactivePage('&suggestion=mo-unfinished-ledger-flaky-tests', { ...devices['iPhone 15 Pro'] });
    try {
      await q.waitForSelector('.chat-moment.mobile .moment-mobile:has-text("Finish the CI-only sort test fix")');
      await q.click('.chat-moment.mobile .moment-yes');
      await q.waitForSelector('.chat-moment.mobile', { state: 'detached' });
      expect((await fixtureReq(q, 'POST', '/api/proactive/moments/mo-unfinished-ledger-flaky-tests/yes')).length === 1, 'no Yes from the phone');
      // back in the list, the chat Proactive sent to wears the violet ring
      await q.click('.m-top .m-back');
      await q.waitForSelector('.m-row.proactive:has-text("ledger-flaky-tests")');
    } finally { await q.close(); }
  });

  await check('palette closed without a choice: the keyboard goes back to where it was (Filter chats, a note, the chat), and what is typed next lands there', async () => {
    const p = await browser.newPage();
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.activity-bar');
      const filter = '.sidebar input[placeholder="Filter chats"]';
      const note = '.jn-sheet .jn-text';
      const opened = () => p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
      const closed = () => p.waitForSelector('.pal-input', { state: 'detached' });
      const at = () => p.evaluate(() => document.activeElement?.className || document.activeElement?.tagName);
      const ways = {
        Esc: () => p.keyboard.press('Escape'),
        '⌘K again': () => p.keyboard.press('Meta+k'),
        'a click outside': () => p.mouse.click(5, 400),
        'a command': async () => {
          await p.keyboard.type('>reload chats');
          await p.waitForSelector('.pal-item.sel:has-text("Reload Chats")');
          await p.keyboard.press('Enter');
        },
      };
      // each way out, from the middle of a word: the next letter goes between the ones around the caret
      const typeThrough = async (field, where) => {
        for (const [way, leave] of Object.entries(ways)) {
          await p.click(field);
          await p.keyboard.press('Meta+a');
          await p.keyboard.type('atls');
          await p.keyboard.press('ArrowLeft');
          await p.keyboard.press('Meta+k');
          await opened();
          await leave();
          await p.keyboard.type('a');
          await closed();
          expect((await p.locator(field).inputValue()) === 'atlas', `${where}, ${way}: "${await p.locator(field).inputValue()}", the keyboard is in ${await at()}`);
        }
      };
      await typeThrough(filter, 'Filter chats, no chat open');
      await p.keyboard.press('Meta+a');
      await p.keyboard.press('Backspace');
      // with a chat open: its terminal does not take the keyboard from the field
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      await typeThrough(filter, 'Filter chats, a chat open');
      await p.keyboard.press('Meta+a');
      await p.keyboard.press('Backspace');
      await p.keyboard.press('Meta+KeyJ');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForSelector(note);
      await typeThrough(note, 'a note');
      // the title bar's button opens it without taking the keyboard
      await p.click(filter);
      await p.click('.command-center');
      await opened();
      await p.keyboard.press('Escape');
      await closed();
      expect(await p.locator(filter).evaluate((el) => el === document.activeElement), `opened from the title bar: the keyboard is in ${await at()}`);
      // from the chat, back to the chat; a field that is gone by then leaves it to the chat
      await p.locator('.xterm-helper-textarea').focus();
      await p.keyboard.press('Meta+k');
      await opened();
      await p.keyboard.press('Escape');
      await closed();
      expect((await at()).includes('xterm-helper-textarea'), `from the chat: the keyboard is in ${await at()}`);
      await p.click(filter);
      await p.keyboard.press('Meta+k');
      await opened();
      await p.keyboard.type('>toggle sidebar');
      await p.waitForSelector('.pal-item.sel:has-text("Toggle Sidebar")');
      await p.keyboard.press('Enter');
      await p.waitForSelector(filter, { state: 'detached' });
      await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
    } finally { await p.close(); }
  });

  await check('New Space, Space Settings, New Project, Open a Space Beside and New Chat, closed without a choice: the keyboard goes back to the field it was in', async () => {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.activity-bar');
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      await p.keyboard.press('Meta+KeyJ');
      await p.click('.journal-panel button[aria-label="New Note"]');
      const fields = { 'a note': '.jn-sheet .jn-text', 'Filter chats': '.sidebar input[placeholder="Filter chats"]' };
      const command = (words, label) => async () => {
        await p.keyboard.press('Meta+k');
        await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
        await p.keyboard.type(`>${words}`);
        await p.waitForSelector(`.pal-item.sel:has-text("${label}")`);
        await p.keyboard.press('Enter');
      };
      const outside = () => p.mouse.click(5, 400);
      const windows = [
        ['New Space…', command('new space', 'New Space…'), '.ns-dialog', outside],
        ['Space Settings…', command('northwind settings', 'Northwind Settings'), '.ns-dialog', outside],
        ['New Project…', command('new project', 'New Project in Northwind…'), '.new-project'],
        ['Open a Space Beside…', command('space beside', 'Open a Space Beside…'), '.quick-pick', outside],
        ['New Chat', command('new chat', 'New Chat in Current Project'), '.new-form'],
        ['New Chat by ⌘N', () => p.keyboard.press('Meta+n'), '.new-form', () => p.click('.new-form-actions .btn:has-text("Cancel")')],
      ];
      const bad = [];
      for (const [where, field] of Object.entries(fields)) {
        for (const [what, open, box, other] of windows) {
          for (const [way, leave] of [['Esc', () => p.keyboard.press('Escape')], ...(other ? [['the other way out', other]] : [])]) {
            await p.click(field);
            await p.keyboard.press('Meta+a');
            await p.keyboard.press('Backspace');
            await p.keyboard.type('atls');
            await p.keyboard.press('ArrowLeft');
            await open();
            await p.waitForFunction((b) => document.activeElement?.closest(b), box).catch(() => { throw new Error(`${where}, ${what}: the window did not take the keyboard`); });
            await leave();
            await p.waitForSelector(box, { state: 'detached' });
            await p.keyboard.type('a');
            const got = await p.locator(field).inputValue();
            if (got !== 'atlas') bad.push(`${where}, ${what}, ${way}: "${got}"`);
          }
        }
      }
      expect(!bad.length, bad.join('; '));
      // New Project left for another field: that field keeps the keyboard
      await p.click(fields['Filter chats']);
      await p.keyboard.press('Meta+a');
      await p.keyboard.press('Backspace');
      await p.click(fields['a note']);
      await windows[2][1]();
      await p.waitForFunction(() => document.activeElement?.closest('.new-project'));
      await p.click(fields['Filter chats']);
      await p.waitForSelector('.new-project', { state: 'detached' });
      expect(await p.locator(fields['Filter chats']).evaluate((el) => el === document.activeElement), 'leaving New Project for Filter chats moved the keyboard elsewhere');
    } finally { await p.close(); }
  });

  await check('New Project and New Chat with a filter that matches nothing: the field shows and takes the keyboard, the filter stays', async () => {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const filter = p.locator('.sidebar input[placeholder="Filter chats"]');
      for (const [open, box] of [[command('new project', 'New Project in Northwind…'), '.new-project'], [(x) => x.keyboard.press('Meta+n'), '.new-form']]) {
        await filter.fill('zzzz');
        await p.waitForSelector('.row-agent', { state: 'detached' });
        await open(p);
        await p.waitForFunction((b) => document.activeElement?.closest(b), box).catch(() => { throw new Error(`${box} did not take the keyboard`); });
        await p.keyboard.press('Escape');
        await p.waitForSelector(box, { state: 'detached' });
        expect((await filter.inputValue()) === 'zzzz' && !(await p.locator('.row-agent').count()), `${box} changed the filter: "${await filter.inputValue()}"`);
      }
    } finally { await p.close(); }
  });

  await check('no orchestrators: no mode switch, no section, nothing in the menus or ⌘K', async () => {
    expect((await page.locator('.space-meta .seg').count()) === 0, 'mode switch still shown');
    const order = await page.locator('.row-section .row-label').allTextContents();
    expect(order.filter((x) => x !== 'Windows').join(',').startsWith('Projects,General'), `sections: ${order.join(',')}`);
    await page.click('.space-menu-btn');
    await page.waitForSelector('.cm-item:has-text("New Chat")');
    expect((await page.locator('.cm-item:has-text("Orchestrator")').count()) === 0, 'the Space menu offers an orchestrator');
    await page.keyboard.press('Escape');
    await page.click('.row-agent:has-text("atlas-evals")', { button: 'right' });
    await page.waitForSelector('.cm-item:has-text("Archive")');
    expect((await page.locator('.cm-item:has-text("Orchestrator")').count()) === 0, 'the chat menu offers Make Orchestrator');
    await page.keyboard.press('Escape');
    // a question about the whole Space goes to a chat; ⌘K never offers an orchestrator
    await page.click('.ab-space[title^="Research"]');
    expect((await page.locator('.row-section:has-text("Orchestrators")').count()) === 0, 'an Orchestrators section is shown');
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('what is blocking the voice latency work');
    await page.waitForSelector('.pal-item.route.top');
    expect(!/orchestrator/i.test(await page.locator('.palette').innerText()), 'the palette mentions an orchestrator');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('>new');
    await page.waitForSelector('.pal-item:has-text("New Chat in Current Project")');
    expect((await page.locator('.pal-item:has-text("Orchestrator")').count()) === 0, 'a palette command creates an orchestrator');
    await page.keyboard.press('Escape');
    await page.click('.ab-space[title^="Northwind"]');
  });

  await check('context menu Pin toggles the pin', async () => {
    await page.click('.row-agent:has-text("atlas-evals")', { button: 'right' });
    await page.click('.cm-item:has-text("Pin")');
    await page.waitForSelector('.row-agent:has-text("atlas-evals") .pin');
    await page.click('.row-agent:has-text("atlas-evals")', { button: 'right' });
    await page.click('.cm-item:has-text("Unpin")');
    await page.waitForSelector('.row-agent:has-text("atlas-evals") .pin', { state: 'detached' });
  });

  await check('Archive stops the chat; a working one asks first (Cancel keeps it, Stop and Archive archives it)', async () => {
    const calls = () => page.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && r.body && 'archived' in r.body).length);
    const before = await calls();
    await page.click('.row-agent:has-text("evals-swebench")', { button: 'right' });
    await page.click('.cm-item:has-text("Archive")');
    // working, or waiting for an answer: the fixture world's simulation may have moved it on by now
    await page.waitForSelector('.modal:has-text("Archiving stops it")');
    await page.click('.modal .btn:has-text("Cancel")');
    await page.waitForSelector('.modal', { state: 'detached' });
    expect((await calls()) === before, 'Cancel still archived the chat');
    await page.click('.row-agent:has-text("evals-swebench")', { button: 'right' });
    await page.click('.cm-item:has-text("Archive")');
    await page.click('.modal .btn.primary:has-text("Stop and Archive")');
    await page.waitForSelector('.row-agent:has-text("evals-swebench")', { state: 'detached' }); // into the folded Archived
    const sent = await page.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && r.body?.archived).map((r) => r.path));
    expect(sent.some((x) => x.startsWith('/api/agents/')), `no PATCH archived: ${sent}`);
    // an idle chat archives without a question
    await page.click('.row-agent:has-text("aiops-docs")', { button: 'right' });
    await page.click('.cm-item:has-text("Archive")');
    await wait(300);
    expect((await page.locator('.modal').count()) === 0, 'an idle chat asked before archiving');
    expect((await calls()) === before + 2, `PATCH archived calls: ${(await calls()) - before}, want 2`);
  });

  await check('Archive dismisses a missing chat and live updates keep only existing older chats', async () => {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const p = await ctx.newPage();
      await p.addInitScript(() => {
        localStorage.setItem('orbit.settings', JSON.stringify({ showAll: true }));
        localStorage.setItem('orbit.collapsed', JSON.stringify({ 'sec:home:archived': false }));
      });
      const chats = ['archive-me', 'removed-elsewhere', 'still-here', 'older-chat'].map((name) => ({
        id: name, name, spaceId: 'home', status: 'dormant', archived: false,
        lastActive: Date.now() - (name === 'older-chat' ? 30 : 1) * 86400000,
      }));
      const recent = () => chats.filter((a) => a.id !== 'older-chat');
      let events;
      await ctx.routeWebSocket(/\/ws\/events/, (ws) => {
        events = ws;
        ws.send(JSON.stringify({ type: 'agents', agents: recent() }));
      });
      await ctx.route('**/api/**', (route) => {
        const u = new URL(route.request().url());
        const json = (body, status = 200) => route.fulfill({ status, json: body });
        if (u.pathname === '/api/health') return json({ ok: true });
        if (u.pathname === '/api/spaces') return json([{ id: 'home', title: 'Home', projects: [] }]);
        if (u.pathname === '/api/agents') return json(u.searchParams.has('all') ? chats : recent());
        if (route.request().method() === 'PATCH' && u.pathname === '/api/agents/archive-me') {
          return json({ error: 'not_found', message: 'unknown agent archive-me' }, 404);
        }
        if (route.request().method() === 'PATCH' && u.pathname === '/api/agents/still-here') {
          return json({ error: 'stop_failed', message: 'Could not stop the chat' }, 500);
        }
        if (u.pathname === '/api/accounts') return json({ accounts: [] });
        if (u.pathname === '/api/notes') return json([]);
        return json({});
      });
      await p.goto(`http://127.0.0.1:${PORT}/`);
      const row = (name) => p.locator('.row-agent').filter({ hasText: name });
      await p.locator('.row-more:has-text("Show 1 older")').click(); // chats asleep over 2 days wait behind it
      await row('older-chat').waitFor();
      await row('archive-me').click({ button: 'right' });
      chats.splice(0, 1);
      await Promise.all([
        p.waitForResponse((r) => r.url().endsWith('/api/agents/archive-me') && r.status() === 404),
        p.locator('.cm-item:has-text("Archive")').click(),
      ]);
      await row('archive-me').waitFor({ state: 'detached', timeout: 3000 });
      // Another registry change delivers only the recent chats on the socket.
      chats.splice(0, 1);
      chats[0].name = 'updated-chat';
      events.send(JSON.stringify({ type: 'agents', agents: recent() }));
      await row('updated-chat').waitFor();
      expect(!(await p.locator('.toast:has-text("Update failed")').count()), 'Archive reported an error for an already missing chat');
      expect(!(await row('archive-me').count()), 'the archived stale row returned');
      expect(!(await row('removed-elsewhere').count()), 'a removed chat survived a registry update');
      expect(await row('older-chat').isVisible(), 'an existing older chat disappeared');
      await row('updated-chat').click({ button: 'right' });
      await p.locator('.cm-item:has-text("Archive")').click();
      await p.locator('.toast:has-text("Could not stop the chat")').waitFor();
      expect(await row('updated-chat').isVisible(), 'a genuine archive failure hid the chat');
      expect(!(await p.locator('.row-section:has-text("Archived")').count()), 'a failed archive left the chat in Archived');
    } finally {
      await ctx.close();
    }
  });

  await check('a stopped Codex chat: Copy resume command gives codex resume, not claude', async () => {
    await page.click('.ab-space[title^="Personal"]');
    await page.click('.row-agent:has-text("brewfile-cleanup")', { button: 'right' });
    await page.click('.cm-item:has-text("Stop")');
    await page.click('.row-agent:has-text("brewfile-cleanup")');
    await page.waitForSelector('.agent-panel:has-text("is not running")');
    await page.click('.agent-panel .btn:has-text("Copy resume command")');
    const t = await page.locator('.toast:has-text("Resume command copied")').last().innerText();
    expect(/codex resume \S+/.test(t) && !t.includes('claude --resume'), `copied: ${t}`);
    await page.click('.ab-space[title^="Northwind"]');
  });

  // Tidy Up on its own page and world (fixtures-tidy.js)
  const tidyPage = async (run, { query = 'tidy=1', proactive = 'quiet', ...options } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ...options });
    try {
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=proactive&proactive=${proactive}&${query}`);
      await p.waitForSelector(options.viewport ? '.m-row, .m-card' : '.row-agent'); // a small window has the phone's layout
      const sent = (path) => p.evaluate((x) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.path.startsWith(x)).map((r) => ({ method: r.method, body: r.body })), path);
      await run(p, sent);
      expect(!errors.length, `page errors: ${errors}`);
    } finally {
      await ctx.close();
    }
  };
  const untilSome = async (fn) => { for (let i = 0; i < 40; i++) { const v = await fn(); if (v) return v; await page.waitForTimeout(150); } return null; };
  const runCommand = async (p, words) => {
    await p.keyboard.press('Meta+k');
    await p.waitForSelector('.pal-input');
    await p.keyboard.type(`>${words}`);
    await p.waitForSelector(`.pal-item:has-text("${words}")`);
    await p.keyboard.press('Enter');
  };

  await check('Tidy Up: the card in the orb’s panel says how many and why; Archive takes them all, one Undo brings them back', () => tidyPage(async (p, sent) => {
    await p.click('.orb-btn');
    const card = await p.locator('.td-card').innerText();
    const n = Number(/^(\d+) chats can go to the archive/.exec(card)?.[1]);
    expect(n > 10 && /2 without their folder/.test(card) && /3 with one message/.test(card) && /quiet for 14 days/.test(card), card);
    await p.click('.td-card .btn:has-text("Archive")');
    await p.waitForSelector(`.td-done:has-text("Archived ${n} chats")`);
    const ids = (await sent('/api/tidy/archive'))[0].body.ids;
    expect(ids.length === n, `asked for ${ids.length}`);
    await p.click('.td-done .link:has-text("Undo")');
    await p.waitForSelector('.td-done', { state: 'detached' });
    expect(!(await p.locator('.td-card').count()), 'chats brought back were suggested again');
    expect(await p.locator('.row-agent:has-text("offsite-agenda")').count() || await p.locator('.row-more').count(), 'the chats did not come back');
  }));

  await check('Tidy Up: Review keeps the unticked ones; Not Now asks nothing for a month; ⌘K “Tidy Up Chats…” always works', () => tidyPage(async (p, sent) => {
    await p.click('.orb-btn');
    await p.click('.td-card .btn:has-text("Not Now")');
    await p.waitForSelector('.td-card', { state: 'detached' });
    await p.click('.orb-btn');
    await runCommand(p, 'Tidy Up Chats');
    await p.waitForSelector('.td-review');
    const n = await p.locator('.td-review .td-row').count();
    expect(n > 10, `${n} rows in Review`);
    await p.click('.td-review .td-row:has-text("offsite-agenda")');
    await p.waitForSelector('.td-foot:has-text("1 will stay")');
    await p.click(`.td-review .btn.primary:has-text("Archive ${n - 1}")`);
    await p.waitForSelector(`.toast:has-text("Archived ${n - 1} chats")`);
    const { body } = (await sent('/api/tidy/archive'))[0];
    expect(body.ids.length === n - 1 && body.keep.length === 1, JSON.stringify([body.ids.length, body.keep]));
    await p.click('.toast:has-text("Archived") button:has-text("Undo")');
    await p.waitForSelector('.toast:has-text("Archived")', { state: 'detached' });
    expect((await sent('/api/tidy/undo')).length === 1, 'no Undo sent');
  }));

  const review = async (p) => {
    await runCommand(p, 'Tidy Up Chats');
    await p.waitForSelector('.td-review .td-group');
    return {
      // [level, name, count, ticked: true, false or 'some', folded]
      groups: () => p.$$eval('.td-review .td-group', (l) => l.map((g) => {
        const i = g.querySelector('input');
        return [g.classList.contains('td-l2') ? 2 : 1, g.querySelector('.td-group-name').innerText.trim(), Number(g.querySelector('.count').textContent), i.indeterminate ? 'some' : i.checked, g.querySelector('.td-group-name').getAttribute('aria-expanded') === 'false'];
      })),
      group: (name) => p.locator('.td-review .td-group').filter({ has: p.locator(`.td-group-name > span:text-is("${name}")`) }).first(),
      at: () => p.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent),
    };
  };

  await check('Tidy Up: Review is by Space and project as in the sidebar; one tick keeps a whole project, "some" shows above it', () => tidyPage(async (p, sent) => {
    const r = await review(p);
    const was = await r.groups();
    expect(was.filter((g) => g[0] === 1).map((g) => g[1]).join() === 'Northwind,Research,Personal', JSON.stringify(was));
    expect(was.slice(1, 4).map((g) => g[1]).join() === 'Atlas,ledger,General', `projects: ${JSON.stringify(was)}`);
    expect(was[0][2] === was[1][2] + was[2][2] + was[3][2], 'a Space counts its projects');
    const ages = await p.$$eval('.td-review .td-row', (l) => l.slice(0, 5).map((x) => x.innerText.replace(/\s+/g, ' ')));
    expect(/Quiet for a while/.test(ages[0]) && /atlas-onboarding-copy/.test(ages[0]), `not the oldest first, or no reason: ${ages}`);
    await r.group('ledger').locator('input').click();
    let now = await r.groups();
    expect(now[0][3] === 'some' && now[1][3] === true && now[2][3] === false && now[4][3] === true, JSON.stringify(now));
    await p.click('.td-review .td-row:has-text("ledger-rounding")'); // one of them goes after all
    now = await r.groups();
    expect(now[2][3] === 'some', JSON.stringify(now));
    await r.group('ledger').locator('input').click(); // a part → all → none
    expect((await r.groups())[2][3] === true, 'a tick on "some" does not take all');
    await r.group('ledger').locator('input').click();
    await r.group('ledger').locator('.td-group-name').click(); // folded, they still count
    expect(!(await p.locator('.td-review .td-row:has-text("ledger-rounding")').count()) && (await r.groups())[2][4], 'not folded');
    await r.group('Personal').locator('input').click();
    const total = was.filter((g) => g[0] === 1).reduce((n, g) => n + g[2], 0);
    const stay = was[2][2] + was.find((g) => g[1] === 'Personal')[2];
    await p.waitForSelector(`.td-foot:has-text("${stay} will stay")`);
    await p.click(`.td-review .btn.primary:has-text("Archive ${total - stay}")`);
    const { body } = await untilSome(async () => (await sent('/api/tidy/archive'))[0]);
    expect(body.keep.length === stay && body.ids.length === total - stay && !body.ids.some((id) => body.keep.includes(id)), JSON.stringify([body.ids.length, body.keep.length]));
  }));

  await check('Tidy Up: Review by the keyboard: one stop for Tab, arrows go through the lines and fold, Space ticks; the names a screen reader says', () => tidyPage(async (p) => {
    const r = await review(p);
    await p.waitForFunction(() => /^Archive/.test(document.activeElement?.textContent));
    await p.keyboard.press('Shift+Tab');
    await p.keyboard.press('Shift+Tab');
    expect((await r.at()) === 'Northwind, 15 chats', `Tab came to ${await r.at()}`);
    await p.keyboard.press('ArrowDown');
    expect((await r.at()) === 'Atlas, 10 chats', await r.at());
    await p.keyboard.press('ArrowDown');
    expect(/^atlas-onboarding-copy, Quiet for a while, 3w ago$/.test(await r.at()), await r.at());
    await p.keyboard.press('ArrowLeft'); // to its project
    expect((await r.at()) === 'Atlas, 10 chats', await r.at());
    await p.keyboard.press('ArrowLeft'); // folds it
    await p.keyboard.press('ArrowDown');
    expect((await r.at()) === 'ledger, 3 chats', await r.at());
    await p.keyboard.press('Space');
    const now = await r.groups();
    expect(now[1][4] === true && now[2][3] === false && now[0][3] === 'some', JSON.stringify(now));
    await p.keyboard.press('Tab');
    expect((await r.at()) === 'Cancel', `Tab goes on to ${await r.at()}`);
    await p.keyboard.press('Shift+Tab');
    expect((await r.at()) === 'ledger, 3 chats', `Tab came back to ${await r.at()}`);
    await p.keyboard.press('End');
    const hidden = await p.evaluate(() => { const l = document.querySelector('.td-list').getBoundingClientRect(); const x = document.activeElement.getBoundingClientRect(); return x.top < l.top + 56 || x.bottom > l.bottom; });
    expect(!hidden, 'the last line is not in sight');
    await p.keyboard.press('Home');
    expect((await r.at()) === 'Northwind, 15 chats', await r.at());
    await p.keyboard.press('Escape');
    await p.waitForSelector('.td-review', { state: 'detached' });
  }));

  await check('Tidy Up: Review of 339 chats starts folded by project; one Space has no level of its own; a narrow window fits', async () => {
    await tidyPage(async (p, sent) => {
      const r = await review(p);
      expect(!(await p.locator('.td-review .td-row').count()) && (await r.groups()).every((g) => g[4] === (g[0] === 2)), JSON.stringify(await r.groups()));
      const ms = await p.evaluate(async () => {
        const t = performance.now();
        for (const b of document.querySelectorAll('.td-l2 .td-group-name')) b.click();
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        return performance.now() - t;
      });
      expect((await p.locator('.td-review .td-row').count()) === 339 && ms < 1500, `${await p.locator('.td-review .td-row').count()} rows in ${ms} ms`);
      await r.group('Northwind').locator('input').click();
      const { 2: n } = (await r.groups())[0];
      await p.click(`.td-review .btn.primary:has-text("Archive ${339 - n}")`);
      const { body } = await untilSome(async () => (await sent('/api/tidy/archive'))[0]);
      expect(body.keep.length === n && body.ids.length === 339 - n, JSON.stringify([body.ids.length, body.keep.length]));
    }, { query: 'tidy=many' });
    await tidyPage(async (p) => {
      const g = await (await review(p)).groups();
      expect(g.map((x) => x[1]).join() === 'Atlas,ledger,General' && g.every((x) => x[0] === 1), JSON.stringify(g));
    }, { query: 'tidy=one' });
    await tidyPage(async (p) => {
      await review(p);
      const wide = await p.evaluate(() => { const l = document.querySelector('.td-list'); const n = document.querySelector('.td-row .td-name'); return { over: l.scrollWidth - l.clientWidth, page: document.documentElement.scrollWidth - innerWidth, name: n.clientWidth }; });
      expect(wide.over <= 0 && wide.page <= 0 && wide.name >= 80, JSON.stringify(wide));
    }, { viewport: { width: 390, height: 844 } });
  });

  await check('Tidy Up: the rows on screen fly to the orb in less than a second', () => tidyPage(async (p) => {
    // the old chats are behind "Show N older": on screen first
    for (let n = 0; n < 12 && await p.locator('.sidebar .row-more:has-text("older")').count(); n++) await p.locator('.sidebar .row-more:has-text("older")').first().click();
    await p.locator('.row-agent:has-text("offsite-agenda")').first().scrollIntoViewIfNeeded();
    await p.click('.orb-btn');
    const ms = await p.evaluate(async () => {
      [...document.querySelectorAll('.td-card .btn')].find((b) => b.textContent.startsWith('Archive')).click();
      for (let i = 0; i < 300 && !document.querySelector('.tidy-pill'); i++) await new Promise((r) => setTimeout(r, 10)); // the server's answer
      const t = performance.now();
      const pills = document.querySelectorAll('.tidy-pill').length;
      while (document.querySelector('.tidy-fly')) await new Promise((r) => setTimeout(r, 10));
      return { ms: performance.now() - t, pills };
    });
    expect(ms.pills > 0 && ms.pills <= 14 && ms.ms < 1500, JSON.stringify(ms)); // by design 0.9 s; a busy machine is slower
  }, { reducedMotion: 'no-preference' }));

  await check('Tidy Up: this window tells what it holds: its tabs, unsent text, the chat on screen', () => tidyPage(async (p, sent) => {
    await p.click('.row-agent:has-text("atlas-main")');
    const id = await p.locator('.row-agent:has-text("atlas-main")').getAttribute('data-agent');
    await p.evaluate(() => localStorage.setItem('orbit.chatDraft.some-chat', 'half a thought'));
    const said = await untilSome(async () => (await sent('/api/tidy/held')).map((r) => r.body).find((b) => b.ids.includes(id) && b.viewing.includes(id) && b.ids.includes('some-chat')));
    expect(said && said.client && said.window, 'no report with the tab and the draft');
  }));

  await check('Archive: when and why, find, Unarchive several; a chat found in ⌘K says Archived', () => tidyPage(async (p, sent) => {
    await runCommand(p, 'Open Archive');
    await p.waitForSelector('.td-arch');
    const row = (name) => p.locator(`.td-arch:has-text("${name}")`);
    expect(/Quiet for a while/.test(await row('contexts-icons').innerText()) && /By you/.test(await row('interview-questions').innerText()), 'why');
    expect(/Claude Code deletes its own chats after 30 days without use/.test(await p.locator('.us-lead').innerText()), 'the line about Claude');
    await row('atlas-0-9-notes').locator('input').check();
    await row('tool-names-poll').locator('input').check();
    await p.click('.td-picked .btn:has-text("Unarchive")');
    await row('tool-names-poll').waitFor({ state: 'detached' });
    expect((await sent('/api/archive/restore'))[0].body.ids.length === 2, 'Unarchive of two');
    await p.locator('.td-find input').click();
    await p.keyboard.type('proposal');
    await p.waitForFunction(() => document.querySelectorAll('.td-arch').length === 1);
    await p.keyboard.press('Meta+k');
    await p.waitForSelector('.pal-input');
    await p.keyboard.type('ledger-v1-import');
    await p.waitForSelector('.pal-item:has-text("ledger-v1-import") .tag:has-text("Archived")');
  }));

  await check('Archive: Delete Older Than 30 Days… counts what goes, sub-agents too, names a failure, and is not there with nothing to delete', () => tidyPage(async (p, sent) => {
    await runCommand(p, 'Open Archive');
    await p.click('.btn:has-text("Delete Older Than 30 Days…")');
    const q = await p.locator('.modal').innerText();
    expect(/Delete 4 chats\?/.test(q) && /2 sub-agent chats under them will go too/.test(q) && /cannot be undone/.test(q), q);
    await p.waitForFunction(() => document.activeElement?.textContent === 'Cancel', null, { timeout: 3000 }); // Enter must not delete
    await p.click('.modal .btn:has-text("Delete 4")');
    const t = await p.locator('.toast:has-text("Deleted 3")').innerText();
    expect(/1 chat stayed/.test(t) && /proposal-2025-draft: It is open in another terminal/.test(t), t);
    expect((await sent('/api/archive/delete'))[0].body.ids.length === 4, 'asked for 4');
    // a chat of an agent without a command has no Delete; one that cannot go now says why
    await p.click('.td-arch:has-text("atlas-0-9-notes")', { button: 'right' });
    await p.waitForSelector('.cm-item:has-text("Unarchive")');
    expect(!(await p.locator('.cm-item:has-text("Delete")').count()), 'Delete on a Claude chat');
    await p.keyboard.press('Escape');
    await p.click('.td-arch:has-text("hello")', { button: 'right' });
    await p.waitForSelector('.cm-item:has-text("Delete…")[disabled]');
    await p.keyboard.press('Escape');
  }, { query: 'tidy=fail' }));

  await check('Archive with nothing old: no Delete Older button; Settings → Chats has the period and the switch', () => tidyPage(async (p, sent) => {
    await runCommand(p, 'Open Archive');
    await p.waitForSelector('.td-arch:has-text("blog-draft")');
    expect(!(await p.locator('.btn:has-text("Delete Older")').count()), 'a button with nothing to delete');
    await p.keyboard.press('Meta+,');
    await p.click('.sp-seg[aria-label="Tidy up chats not used for"] >> text=30 days');
    await p.click('.sp-switch[aria-label="Archive old chats by itself"]');
    const put = await untilSome(async () => { const r = (await sent('/api/tidy')).filter((x) => x.method === 'PUT' && ('days' in x.body || 'auto' in x.body)); return r.length === 2 && r; });
    expect(put && put[0].body.days === 30 && put[1].body.auto === true, JSON.stringify(put));
  }, { query: 'x=1' }));

  await check('Archive: what Real archived by itself is said there, with Undo, only while there is no orb', async () => {
    await tidyPage(async (p, sent) => {
      expect(!(await p.locator('.orb-btn').count()), 'an orb with Proactive off');
      await runCommand(p, 'Open Archive');
      await p.waitForSelector('.td-by-itself:has-text("Archived 6 chats")');
      const n = await p.locator('.td-arch').count();
      await p.click('.td-by-itself .link:has-text("Undo")');
      await p.waitForSelector('.td-by-itself', { state: 'detached' });
      await p.waitForFunction((was) => document.querySelectorAll('.td-arch').length === was - 6, n);
      expect((await sent('/api/tidy/undo'))[0].body.id === 'by-itself', 'not the batch');
    }, { query: 'tidy=auto', proactive: 'none' });
    await tidyPage(async (p) => {
      await runCommand(p, 'Open Archive');
      await p.waitForSelector('.td-arch');
      expect(!(await p.locator('.td-by-itself').count()), 'said twice');
      await p.click('.orb-btn');
      await p.waitForSelector('.td-done:has-text("Archived 6 chats")');
    }, { query: 'tidy=auto' });
  });

  await check('a pinned chat Claude Code is about to delete says so; the phone has no Tidy Up card and keeps its Archived list', async () => {
    await tidyPage(async (p) => {
      await p.click('.row-agent:has-text("release-checklist")');
      await p.waitForSelector('.td-expiry:has-text("A new message keeps it")');
    });
    await tidyPage(async (p) => {
      expect(!(await p.locator('.td-card').count()), 'a card on the phone');
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  });

  await check('dormant agent: Resume then attach', async () => {
    await page.click('.row-agent:has-text("evals-report")');
    await page.waitForSelector('.agent-panel:has-text("is not running")');
    await page.click('.agent-panel .btn.primary');
    await page.waitForSelector('.xterm-rows', { timeout: 4000 });
  });

  await check('a chat open in another terminal (tmux…) stays there when you open it; Move here asks, then moves it', async () => {
    await page.click('.row-agent:has-text("ledger-filters")', { button: 'right' });
    await page.waitForSelector('.cm-item:has-text("Move Here (close it there)")');
    await page.keyboard.press('Escape');
    await page.click('.row-agent:has-text("ledger-filters")');
    await page.waitForSelector('.agent-panel:has-text("ledger-filters is running in another terminal")');
    await wait(600);
    expect((await page.locator('.modal').count()) === 0, 'opening it asked to move it');
    expect(!(await page.evaluate(() => globalThis.__orbitFixtureTakeOvers?.length)), 'opening it moved it here');
    await page.click('.agent-panel .btn:has-text("Move here")');
    await page.waitForSelector('.modal:has-text("Move ledger-filters here?")');
    await page.click('.modal .btn:has-text("Cancel")');
    expect(!(await page.evaluate(() => globalThis.__orbitFixtureTakeOvers?.length)), 'Cancel moved it');
    await page.click('.agent-panel .btn:has-text("Move here")');
    await page.click('.modal .btn.primary:has-text("Move here")');
    await page.waitForSelector('.xterm-rows', { timeout: 4000 });
    await page.waitForSelector('.toast:has-text("ledger-filters moved here")');
    await page.waitForSelector('.row-agent:has-text("ledger-filters") .dot-elsewhere', { state: 'detached' });
    const calls = await page.evaluate(() => globalThis.__orbitFixtureTakeOvers);
    expect(calls?.length === 1, `take-over calls: ${JSON.stringify(calls)}`);
  });

  await check('Cmd+N opens the new-agent form in the current project', async () => {
    await page.click('.row-agent:has-text("ledger-perf")');
    await page.keyboard.press('Meta+n');
    await page.waitForSelector('.new-form');
    const proj = await page.locator('.new-form select.nf-project').inputValue();
    expect(proj === 'ledger', `project preselected = ${proj}`);
    const runIn = await page.locator('.run-in button[aria-checked="true"] code').innerText();
    expect(runIn === 'ledger/', `default run in = ${runIn} (ledger is a clone: its copy)`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.new-form', { state: 'detached' });
  });

  await check('new chat form ("+"): typed keys stay in the form, not in Filter chats; Space and Enter open nothing', async () => {
    const tabs = await page.locator('.tab').count();
    await page.hover('.row-project:has-text("Atlas")');
    await page.click('.row-project:has-text("Atlas") .row-action');
    await page.waitForSelector('.new-form');
    await page.keyboard.type('fix login bug');
    await page.click('.new-form textarea');
    await page.keyboard.type('add tests for login');
    await page.keyboard.press('ArrowLeft'); // moves the caret, not the tree cursor
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.keyboard.type('then run them');
    const name = await page.locator('.new-form input').inputValue();
    const prompt = await page.locator('.new-form textarea').inputValue();
    const filter = await page.locator('.filter-box input').inputValue();
    expect(name === 'fix login bug', `name = ${JSON.stringify(name)}`);
    expect(prompt === 'add tests for login\nthen run them', `prompt = ${JSON.stringify(prompt)}`);
    expect(filter === '', `filter = ${JSON.stringify(filter)}`);
    expect((await page.locator('.tab').count()) === tabs, 'a tab opened while typing');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.new-form', { state: 'detached' });
  });

  await check('Save (secondary) shows a result toast', async () => {
    await page.click('.sw-save');
    await page.waitForSelector('.toast:has-text("Save windows")');
  });

  await check('browser: Enter brings open windows forward and opens the rest; Close closes (windows API)', async () => {
    const calls = () => page.evaluate(() => globalThis.__orbitFixtureCalls || []);
    // Enter = POST .../windows/open, open or not (ctx opens only what is missing), with a spinner on the header meanwhile
    await page.click('.sw-enter');
    await page.waitForSelector('.space-view .pane-title .pane-title-busy');
    await page.waitForSelector('.toast:has-text("Entering Northwind")');
    await page.waitForSelector('.toast:has-text("Entered Northwind")', { timeout: 4000 });
    await page.waitForSelector('.space-view .pane-title .pane-title-busy', { state: 'detached' });
    expect((await calls()).includes('POST /api/spaces/northwind/windows/open'), `calls: ${(await calls()).join(', ')}`);
    // Personal is closed: Close is disabled, Enter = POST .../windows/open
    await page.click('.ab-space[data-space="personal"]');
    await page.waitForSelector('.space-windows .sw-state:has-text("Closed")');
    expect(await page.locator('.sw-close').isDisabled(), 'Close enabled for a closed Space');
    await page.click('.sw-enter');
    await page.waitForSelector('.space-windows .sw-state:has-text("Open")', { timeout: 4000 });
    expect((await calls()).includes('POST /api/spaces/personal/windows/open'), `calls: ${(await calls()).join(', ')}`);
    await page.click('.sw-close');
    await page.waitForSelector('.space-windows .sw-state:has-text("Closed")', { timeout: 4000 });
    expect((await calls()).includes('POST /api/spaces/personal/windows/close'), `calls: ${(await calls()).join(', ')}`);
    await page.click('.ab-space[data-space="northwind"]');
    await page.waitForSelector('.space-view .pane-title:has-text("Northwind")');
  });

  await check('Windows section: the saved windows by desktop, the desktop shown now', async () => {
    const sec = page.locator('.row-section:has-text("Windows")');
    expect(await sec.count() === 1, 'no Windows section');
    const desks = await page.locator('.row-desk .row-label').allTextContents();
    expect(desks.join(',') === 'Desktop 1,Desktop 2,Desktop 3', `desktops: ${desks}`);
    expect(await page.locator('.row-desk:has-text("Desktop 2") .desk-here').count() === 1, 'Desktop 2 is not marked here');
    expect(await page.locator('.row-win').count() === 7, 'not 7 window rows');
    expect((await page.locator('.row-win:has-text("agent-evals") .win-detail').innerText()) === 'Cursor · 3 files', 'Cursor row detail');
    // the Windows section comes before Projects
    const labels = await page.locator('.row-section .row-label').allTextContents();
    expect(labels.indexOf('Windows') === 0 && labels.indexOf('Projects') === 1, `sections: ${labels}`);
    // a desktop folds; the browser has no Show Window (the menu items are off)
    await page.click('.row-desk:has-text("Desktop 1")');
    await page.waitForFunction(() => document.querySelectorAll('.row-win').length === 5);
    await page.click('.row-desk:has-text("Desktop 1")');
    await page.click('.row-win:has-text("ledger")', { button: 'right' });
    expect(await page.locator('.cm-item:has-text("Show Window")').isDisabled(), 'Show Window enabled in a browser');
    await page.keyboard.press('Escape');
    // Research is closed: its saved windows show, the state line says so
    await page.click('.ab-space[data-space="research"]');
    await page.waitForSelector('.space-windows .sw-state:has-text("Closed · 2 windows")');
    expect(await page.locator('.row-desk').count() === 0 && await page.locator('.row-win.dim').count() === 2, 'Research windows');
    await page.click('.ab-space[data-space="northwind"]');
    await page.waitForSelector('.space-view .pane-title:has-text("Northwind")');
  });

  await check('Windows of a closed Space: add, move, remove, tabs and desktops, each with Undo', async () => {
    await page.click('.ab-space[data-space="research"]');
    await page.waitForSelector('.space-windows .sw-state:has-text("Closed · 2 windows")');
    const rows = () => page.locator('.row-desk .row-label, .row-win .row-label, .row-tab .row-label').allTextContents().then((x) => x.join(','));
    const until = async (want) => {
      await page.waitForFunction((w) => [...document.querySelectorAll('.row-desk .row-label, .row-win .row-label, .row-tab .row-label')].map((e) => e.textContent).join(',') === w, want, { timeout: 4000 })
        .catch(async () => expect(false, `rows: ${await rows()}, not ${want}`));
    };
    const undo = async (title) => {
      await page.click(`.toast:has-text("${title}") .btn:has-text("Undo")`);
      await page.waitForSelector(`.toast:has-text("${title}")`, { state: 'detached' });
    };
    const menu = async (row, item) => {
      await page.click(row, { button: 'right' });
      await page.click(`.cm-item:has-text("${item}")`);
    };
    const plus = async (item) => {
      await page.hover('.row-section:has-text("Windows")');
      await page.click('.row-section:has-text("Windows") .row-action');
      await page.click(`.cm-item:has-text("${item}")`);
    };
    const start = 'Chrome,voice-agents';
    await until(start);
    await menu('.row-win:has-text("voice-agents")', 'Remove from Space');
    await until('Chrome');
    await undo('Removed voice-agents');
    await until(start);
    await plus('Web Page…');
    await page.keyboard.type('docs.example/start');
    await page.keyboard.press('Enter');
    await until(`${start},Chrome`);
    await undo('Added docs.example');
    await until(start);
    for (const [item, path, name] of [['Folder in VS Code…', '~/work/fabrikam/wiki', 'wiki'], ['Folder in Cursor…', '~/work/fabrikam/proposals', 'proposals'], ['Folder in Finder…', '~/work/fabrikam/notes', 'notes']]) {
      await plus(item);
      await page.keyboard.type(path);
      await page.keyboard.press('Enter');
      await until(`${start},${name}`);
      await undo(`Added ${name}`);
      await until(start);
    }
    await page.click('.row-win:has-text("Chrome")');
    await until('Chrome,Voice agent papers,Latency notes,Lab dashboard,voice-agents');
    await menu('.row-tab:has-text("Latency notes")', 'Remove Tab');
    await until('Chrome,Voice agent papers,Lab dashboard,voice-agents');
    await undo('Removed the tab');
    await menu('.row-win:has-text("Chrome")', 'Add Tab…');
    await page.keyboard.type('new.example');
    await page.keyboard.press('Enter');
    await until('Chrome,Voice agent papers,Latency notes,Lab dashboard,new.example,voice-agents');
    await undo('Added the tab');
    await page.click('.row-win:has-text("Chrome")');
    await until(start);
    await plus('Desktop');
    await until(`Desktop 1,${start},Desktop 2`);
    await menu('.row-win:has-text("voice-agents")', 'Move to Desktop 2');
    await until('Desktop 1,Chrome,Desktop 2,voice-agents');
    await undo('Moved voice-agents');
    await until(`Desktop 1,${start},Desktop 2`);
    await undo('Added Desktop 2');
    await until(start);
    // A wrong address says so and keeps the field.
    await plus('Web Page…');
    await page.keyboard.type('not a page');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.toast:has-text("Type a web address")');
    await page.keyboard.press('Escape');
    // A Space that was never saved has the "+" too; one open on its own desktops does not.
    await page.click('.ab-space[data-space="personal"]');
    await page.waitForSelector('.row-empty:has-text("No saved windows")');
    await plus('Web Page…');
    await page.keyboard.type('first.example');
    await page.keyboard.press('Enter');
    await until('Chrome');
    await undo('Added first.example');
    await page.click('.ab-space[data-space="northwind"]');
    await page.waitForSelector('.space-view .pane-title:has-text("Northwind")');
    expect((await page.locator('.row-section:has-text("Windows") .row-action').count()) === 0, '"+" on a Space that is open on its desktops');
  });

  await check('Close leaves a window with unsaved files open: the need-you dialog, Save All and Close', async () => {
    const calls = () => page.evaluate(() => globalThis.__orbitFixtureCalls || []);
    await page.click('.sw-close');
    await page.waitForSelector('.need-dialog .need-row:has-text("VS Code · atlas")', { timeout: 5000 });
    expect((await page.locator('.need-files').innerText()).startsWith('3 unsaved files: router.ts'), 'files');
    await page.click('.need-dialog .btn:has-text("Done")');
    await page.waitForSelector('.need-dialog', { state: 'detached' });
    await page.waitForSelector('.space-windows .sw-need:has-text("1 window needs you")');
    await page.click('.sw-need');
    await page.click('.need-dialog .btn:has-text("Save All and Close")');
    await page.waitForSelector('.need-dialog', { state: 'detached', timeout: 4000 });
    expect((await calls()).includes('POST /api/spaces/northwind/windows/window/close'), `calls: ${(await calls()).join(', ')}`);
    await page.waitForSelector('.space-windows .sw-state:has-text("Closed · 3 desktops · 7 windows")');
    await page.click('.sw-enter');
    await page.waitForSelector('.space-windows .sw-state:has-text("3 desktops · 7 windows")', { timeout: 4000 });
    await page.waitForSelector('.toast:has-text("Entered Northwind")', { timeout: 4000 });
  });

  await check('notify event raises a toast and fills the inbox', async () => {
    // fixtures send() finishes after ~9 s with a "done" notify; no toast for the agent you are looking at
    await page.keyboard.press('Meta+1');
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('profile the ledger table render again');
    await page.waitForSelector('.pal-item.route.top');
    await page.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
    await page.keyboard.press('Meta+Enter');
    await page.waitForSelector('.toast:has-text("finished")', { timeout: 15000 });
    await page.keyboard.press('Meta+i');
    await page.waitForSelector('.inbox-item .tag-done');
  });

  await check('tree keyboard navigation opens an agent', async () => {
    await page.click('.ab-space[title^="Research"]');
    await page.click('.row-section:has-text("General")');
    await page.click('.row-section:has-text("General")'); // collapse + expand, leaves focus in the tree
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.tab.active:has-text("research-planning")');
    await page.click('.ab-space[title^="Northwind"]');
  });

  await check('root-run chats in a project carry the house mark, folder chats do not', async () => {
    await page.waitForSelector('.row-agent.root-run:has-text("atlas-evals") .root-mark');
    expect((await page.locator('.row-agent:has-text("atlas-streaming") .root-mark').count()) === 0, 'folder chat has a root mark');
    const tip = await page.locator('.row-agent.root-run:has-text("atlas-evals") .root-mark').getAttribute('title');
    expect(tip.includes('northwind/') && tip.includes('automatically'), `tooltip: ${tip}`);
  });

  await check('Move to project: General chat → Atlas, then back to Automatic', async () => {
    await page.click('.row-agent:has-text("slack-digest")', { button: 'right' });
    await page.click('.cm-item:has-text("Move to Project")');
    await page.waitForSelector('.quick-pick');
    await page.keyboard.type('atlas');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.quick-pick', { state: 'detached' });
    await page.waitForSelector('.row-agent.root-run:has-text("slack-digest")'); // now inside Atlas, runs in the root
    await page.waitForSelector('.toast:has-text("slack-digest → Atlas")');
    await page.click('.row-agent:has-text("slack-digest")', { button: 'right' });
    await page.click('.cm-item:has-text("Move to Project")');
    await page.click('.qp-item:has-text("Automatic")');
    await page.waitForSelector('.row-agent:not(.root-run):has-text("slack-digest")'); // nothing inferred: back in General
    // a chat that runs inside the project folder cannot move
    await page.click('.row-agent:has-text("atlas-streaming")', { button: 'right' });
    expect(await page.locator('.cm-item:has-text("Move to Project")').isDisabled(), 'Move enabled for a folder chat');
    await page.keyboard.press('Escape');
  });

  await check('new chat: Run in sends runIn and is remembered per Space', async () => {
    await page.hover('.row-project:has-text("AIOps")');
    await page.click('.row-project:has-text("AIOps") .row-action');
    await page.waitForSelector('.new-form');
    const labels = await page.locator('.run-in button code').allInnerTexts();
    expect(labels[0] === 'northwind/' && labels[1] === 'northwind/aiops/', `labels: ${labels}`);
    await page.selectOption('.new-form select.nf-project', '');
    expect(await page.locator('.run-in button').nth(1).isDisabled(), 'project folder enabled for General');
    await page.selectOption('.new-form select.nf-project', 'aiops');
    await page.click('.run-in button:has-text("northwind/aiops/")');
    await page.fill('.new-form input', 'runin-folder');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.tab.active:has-text("runin-folder")');
    await page.waitForSelector('.row-agent:not(.root-run):has-text("runin-folder")');
    // remembered: the next form in Northwind defaults to the project folder
    await page.hover('.row-project:has-text("AIOps")');
    await page.click('.row-project:has-text("AIOps") .row-action');
    const def = await page.locator('.run-in button[aria-checked="true"] code').innerText();
    expect(def === 'northwind/aiops/', `remembered run in = ${def}`);
    await page.click('.run-in button:has-text("northwind/")');
    await page.fill('.new-form input', 'runin-root');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.tab.active:has-text("runin-root")');
    await page.waitForSelector('.row-agent.root-run:has-text("runin-root")'); // belongs to AIOps, runs in the root
  });

  await check('Map: click a project region zooms in with a breadcrumb, Esc steps out', async () => {
    await page.keyboard.press('Meta+g');
    await page.waitForSelector('.tab.active:has-text("Map")');
    await page.click('.map-crumbs .crumb:has-text("All")');
    await mapIdle();
    const z0 = await page.evaluate(() => window.__orbitMap.zoom());
    // click inside the Atlas region, away from its dots
    const r = await page.evaluate(() => window.__orbitMap.rect('P:northwind/atlas'));
    await page.mouse.click(r.x2 - 5, r.y2 - 5);
    await mapIdle();
    const z1 = await page.evaluate(() => window.__orbitMap.zoom());
    expect(z1 > z0 * 1.3, `zoom ${z0} -> ${z1}`);
    let c = await crumbs();
    expect(c.includes('Northwind') && c.includes('Atlas'), `crumbs: ${c}`);
    await page.keyboard.press('Escape');
    await mapIdle();
    c = await crumbs();
    expect(c.includes('Northwind') && !c.includes('Atlas'), `after Esc: ${c}`);
    await page.keyboard.press('Escape');
    await mapIdle();
    c = await crumbs();
    expect(!c.includes('Northwind'), `after 2nd Esc: ${c}`);
    // wheel zoom
    const p = await mapPoint('P:northwind/atlas');
    await page.mouse.move(p.x, p.y);
    await page.mouse.wheel(0, -300);
    await mapIdle();
    const z2 = await page.evaluate(() => window.__orbitMap.zoom());
    expect(z2 > z0 * 1.2, `wheel zoom ${z0} -> ${z2}`);
  });

  await check('Map: hover shows a tooltip, click opens the card, Open opens the tab', async () => {
    await page.click('.map-crumbs .crumb:has-text("All")');
    await mapIdle();
    await page.click('.ml-region:has-text("Atlas")');
    await mapIdle();
    const p = await mapPoint('atlas-evals');
    await page.mouse.move(p.x, p.y);
    await page.waitForSelector('.map-tip:has-text("atlas-evals")');
    const tip = await page.locator('.map-tip').innerText();
    expect(await page.locator('.tip-v strong:text-is("eval suite")').count() === 1, 'tooltip formats the prompt');
    expect(tip.includes('northwind/') && tip.includes('Atlas (automatic)'), `tooltip: ${tip}`);
    // a right-click: the chat's menu, and the tooltip steps aside while it is open
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.waitForSelector('.context-menu .cm-item:has-text("Show Details")');
    expect(!(await page.locator('.map-tip').count()), 'the tooltip covers the chat\'s menu');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.context-menu', { state: 'detached' });
    await page.mouse.click(p.x, p.y);
    await page.waitForSelector('.map-card:has-text("atlas-evals")');
    expect(await page.locator('.map-card .mc-block strong:text-is("eval suite")').count() === 1, 'last prompt renders bold');
    expect(await page.locator('.map-card .mc-block code:text-is("0.81")').count() === 1, 'last reply renders inline code');
    expect(await page.locator('.mc-block a:text-is("system prompt")').getAttribute('href') === 'https://docs.example/prompt', 'the detail link keeps its destination');
    await page.fill('.mc-send input', 'rerun with the old prompt');
    await page.click('.mc-send button[type="submit"]');
    await page.waitForSelector('.toast:has-text("Sent to atlas-evals")');
    await page.click('.map-card .btn:has-text("Open")');
    await page.waitForSelector('.tab.active:has-text("atlas-evals")');
    // The turn would end by itself 9 s after the message, in the middle of a later check, and make atlas-evals the newest
    // chat of its block there. End it here.
    await page.evaluate(() => window.__orbitFixtureFinish('atlas-evals'));
  });

  await check('Map: a lead chat has its count; its team\'s lines show only on hover or pick, and a report runs along its line once', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.activity-bar');
      await p.keyboard.press('Meta+g');
      const idle = () => p.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
      await idle();
      const at = (name) => p.evaluate((n) => window.__orbitMap.point(window.__orbitMap.idOf(n)), name);
      const lines = p.locator('.tl-team .tl-line');
      await p.waitForSelector('.tl-lead text:text-is("2")', { state: 'attached' });
      expect(!(await lines.count()), 'lines at rest');
      const lead = await at('research-planning');
      await p.mouse.move(lead.x, lead.y);
      await p.waitForSelector('.map-tip:has-text("Leads 2 chats")');
      await p.waitForFunction(() => document.querySelectorAll('.tl-team .tl-line').length === 2);
      // the times of the messages come with the graph a moment later: one waits for you, one reported
      await p.waitForFunction(() => /1\sneeds\syou · 1\sreported/.test(document.querySelector('.map-tip')?.innerText));
      expect((await p.locator('.tl-mark.reported').count()) === 1, 'the helper that reported has no mark');
      // the tooltip covers neither the team nor the names of the Spaces
      const covers = await p.evaluate(() => {
        const t = document.querySelector('.map-tip').getBoundingClientRect();
        const chats = ['research-planning', 'voice-latency', 'dash-gpu-usage'].map((n) => window.__orbitMap.rect(window.__orbitMap.idOf(n)));
        const names = [...document.querySelectorAll('.ml-space')].map((e) => e.getBoundingClientRect()).map((r) => ({ x1: r.left, y1: r.top, x2: r.right, y2: r.bottom }));
        return [...chats, ...names].filter((r) => r.x1 < t.right && r.x2 > t.left && r.y1 < t.bottom && r.y2 > t.top).length;
      });
      expect(covers === 0, `the tooltip covers ${covers} of them`);
      await p.mouse.move(700, 890);
      await p.waitForFunction(() => !document.querySelector('.tl-team'));
      // picked: the card lists the team, and a row goes to that chat
      await p.mouse.click(lead.x, lead.y);
      await p.waitForSelector('.map-card .mc-mate:has-text("dash-gpu-usage"):has-text("Reported back")');
      expect((await lines.count()) === 2, 'no lines for the picked chat');
      await p.click('.map-card .mc-mate:has-text("voice-latency")');
      await p.waitForSelector('.map-card .mc-given:has-text("research-planning"):has-text("no report yet")');
      await p.waitForSelector('.tl-own', { state: 'attached' });
      await p.keyboard.press('Escape');
      await p.mouse.move(700, 890);
      await p.waitForFunction(() => !document.querySelector('.tl-team'));
      // a report: one spark along the line, then nothing moves
      await p.evaluate(() => window.__orbitFixtureTalk('voice-latency', 'research-planning', 'Under 400 ms now.'));
      await p.waitForSelector('.tl-pulse', { state: 'attached' });
      await p.waitForFunction(() => !document.querySelector('.tl-pulse'));
      await idle();
      const now = await at('voice-latency');
      await p.mouse.click(now.x, now.y);
      await p.waitForSelector('.map-card .mc-given:has-text("reported")');
    } finally { await p.close(); }
  });

  await check('Map: Team lists a lead\'s work by what needs you first; arrows, Enter and Esc work; the phone has it too', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(5000);
    const m = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    m.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.activity-bar');
      await p.keyboard.press('Meta+g');
      await p.click('.map-mode button:text-is("Team")');
      await p.waitForSelector('.tv-lead:has-text("research-planning"):has-text("2 chats")');
      await p.waitForSelector('.tv-row.reported'); // the messages' times have come
      const heads = await p.locator('.tv-head').allInnerTexts();
      expect(heads.map((h) => h.replace(/\s*\d+$/, '')).join() === 'Needs you,Recent', `groups: ${heads}`);
      expect((await p.locator('.tv-row .tv-name').allInnerTexts()).join() === 'voice-latency,dash-gpu-usage', 'the order of the rows');
      expect(!(await p.locator('.map-legend, .map-tools, .map-crumbs').count()), 'the Map\'s own tools show over Team');
      expect((await p.locator('.tv-row.reported .tv-tick').count()) === 1 && (await p.locator('.tv-row.needs .tv-bar.needs').count()) === 1, 'the time lines');
      // a click shows the chat's card, Esc closes it, then goes back to the Map
      await p.click('.tv-row:has-text("dash-gpu-usage")');
      await p.waitForSelector('.map-card:has-text("dash-gpu-usage") .mc-given:has-text("research-planning")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.map-card', { state: 'detached' });
      // a report moves its row while the view is open
      await p.evaluate(() => window.__orbitFixtureTalk('research-planning', 'dash-gpu-usage', 'Add a weekly view.'));
      await p.waitForSelector('.tv-row.working:has-text("dash-gpu-usage")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.team-view', { state: 'detached' });
      await p.waitForSelector('.map-legend');
      // keyboard: down to the first row, Enter opens it
      await p.click('.map-mode button:text-is("Team")');
      await p.locator('.tv-lead').focus();
      await p.keyboard.press('ArrowDown');
      expect((await p.evaluate(() => document.activeElement.querySelector('.tv-name')?.textContent)) === 'voice-latency', 'ArrowDown does not reach the first row');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.tab.active:has-text("voice-latency")');

      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.locator('.m-tab[data-tab="map"]').tap();
      await m.tap('.map-mode button:text-is("Team")');
      await m.tap('.tv-row:has-text("voice-latency")');
      await m.waitForSelector('.map-card.sheet:has-text("voice-latency")');
      const free = await m.evaluate(() => document.querySelector('.map-card.sheet').getBoundingClientRect().bottom <= document.querySelector('.m-tabbar').getBoundingClientRect().top);
      expect(free, 'the tab bar covers the card');
    } finally { await p.close(); await m.close(); }
  });

  await check('Map: Team of 44 chats: the wheel scrolls it and the card (WebKit, Chromium), a pinch zooms nothing; who works is on top, old ones wait behind one row, rows keep their places', async () => {
    for (const engine of [chromium, webkit]) {
      const which = engine === chromium ? 'Chromium' : 'WebKit';
      const b = engine === chromium ? browser : await webkit.launch();
      const p = await b.newPage({ viewport: { width: 1280, height: 620 } });
      p.setDefaultTimeout(6000);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&bigteam=1`);
        await p.waitForSelector('.activity-bar');
        await p.keyboard.press('Meta+g');
        await p.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
        await p.waitForTimeout(700);
        const zoom = () => p.evaluate(() => window.__orbitMap.zoom());
        const z0 = await zoom();
        const at = async (sel) => { const r = await p.locator(sel).first().boundingBox(); await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); };
        const top = (sel) => p.locator(sel).evaluate((e) => e.scrollTop);

        await p.click('.map-mode button:text-is("Team")');
        // the team at work opens, though the other one is larger and stands after it
        await p.waitForSelector('.tv-lead:has-text("research-planning"):has-text("44 chats")');
        const chips = await p.locator('.tv-teams .chip').allInnerTexts();
        expect(/^research-planning/.test(chips[0]) && /^jira-triage\s*48/.test(chips[1]), `${which}: lead chats ${chips}`);
        const heads = async () => (await p.locator('.tv-head').allInnerTexts()).map((h) => h.replace(/\s+/g, ' ')).join();
        expect((await heads()) === 'Needs you 2,Failed 1,Working 3,Recent 7', `${which}: groups ${await heads()}`);
        expect((await p.locator('.tv-row').last().innerText()).trim() === 'Show 31 older', `${which}: the last row`);
        const names = () => p.locator('.tv-row .tv-name').allInnerTexts();
        const before = await names();
        expect(before.slice(0, 6).join() === 'voice-latency,pricing-question,nightly-import,speech-cache,usage-charts,search-titles', `${which}: the order ${before}`);

        // the wheel, as a mouse sends it
        await at('.tv-row.working');
        await p.mouse.wheel(0, 240);
        await p.waitForFunction(() => document.querySelector('.team-view').scrollTop > 100, null, { timeout: 2000 }).catch(() => { throw new Error(`${which}: the wheel does not scroll Team`); });
        const covered = await p.evaluate(() => { const t = document.querySelector('.team-view'); const r = document.querySelector('.map-mode').getBoundingClientRect(); return t.getBoundingClientRect().top + t.clientTop < r.bottom; });
        expect(!covered, `${which}: rows scroll under the Map | Team switch`);
        await p.click('.tv-more');
        await p.waitForSelector('.tv-more:has-text("Show fewer")');
        expect((await names()).length === 44, `${which}: ${(await names()).length} rows with the old ones`);
        await p.click('.tv-row:has-text("schema-sprint-1")');
        await p.waitForSelector('.map-card');
        await p.evaluate(() => { document.querySelector('.map-card').style.maxHeight = '160px'; });
        const list = await top('.team-view');
        await at('.map-card');
        await p.mouse.wheel(0, 90);
        await p.waitForFunction(() => document.querySelector('.map-card').scrollTop > 40, null, { timeout: 2000 }).catch(() => { throw new Error(`${which}: the wheel does not scroll the card`); });
        expect((await top('.team-view')) === list, `${which}: the list moves under the card`);
        // a pinch: the page must not zoom (a browser does it for a wheel with ctrl, Safari for a gesture)
        const taken = await p.evaluate(() => ['.tv-lead', '.map-card', '.map-mode'].flatMap((s) => [
          new WheelEvent('wheel', { deltaY: -40, ctrlKey: true, bubbles: true, cancelable: true }), new Event('gesturestart', { bubbles: true, cancelable: true }),
        ].map((e) => !document.querySelector(s).dispatchEvent(e))));
        expect(taken.every(Boolean), `${which}: a pinch is left to the page: ${taken}`);
        expect((await zoom()) === z0, `${which}: the map zooms under Team`);
        await p.keyboard.press('Escape');
        await p.click('.tv-more');
        await p.waitForSelector('.tv-more:has-text("Show 31 older")');

        // a chat that writes in its own group stays where it is; one that goes to work moves there
        await p.evaluate(() => window.__orbitFixtureTalk('page-links', 'research-planning', 'One more thing.'));
        await p.waitForSelector('.tv-row:has-text("page-links"):has-text("just now")');
        expect((await names()).join() === before.join(), `${which}: rows moved: ${await names()}`);
        await p.click('.tv-teams .chip:has-text("jira-triage")');
        await p.waitForSelector('.tv-lead:has-text("jira-triage")');
        expect((await p.locator('.tv-row .tv-name').count()) === 48, `${which}: a team with old chats only shows them`);
        await p.evaluate(() => window.__orbitFixtureTalk('research-planning', 'page-links', 'Check the time zones.'));
        await p.waitForTimeout(600);
        expect(await p.locator('.tv-lead:has-text("jira-triage")').count(), `${which}: the picked team was changed`);
        await p.click('.tv-teams .chip:has-text("research-planning")');
        await p.waitForSelector('.tv-row.working:has-text("page-links")');

        // on the map itself the wheel still zooms it
        await p.keyboard.press('Escape');
        await p.waitForSelector('.team-view', { state: 'detached' });
        await at('.map-canvas');
        await p.mouse.wheel(0, -200);
        await p.waitForTimeout(200);
        expect((await zoom()) > z0, `${which}: the wheel no longer zooms the map`);
      } finally { await p.close(); if (b !== browser) await b.close(); }
    }
    // fingers on the phone page
    const ctx = await browser.newContext({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    m.setDefaultTimeout(6000);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1&bigteam=1`);
      await m.locator('.m-tab[data-tab="map"]').tap();
      await m.tap('.map-mode button:text-is("Team")');
      await m.waitForSelector('.tv-row.working');
      const cdp = await ctx.newCDPSession(m);
      await cdp.send('Input.synthesizeScrollGesture', { x: 180, y: 420, yDistance: -300, gestureSourceType: 'touch', speed: 1200 });
      expect((await m.locator('.team-view').evaluate((e) => e.scrollTop)) > 200, 'a finger does not scroll Team');
      await cdp.send('Input.synthesizePinchGesture', { x: 180, y: 420, scaleFactor: 2, gestureSourceType: 'touch' });
      expect((await m.evaluate(() => window.visualViewport.scale)) === 1, 'two fingers zoom the page');
    } finally { await ctx.close(); }
  });

  await check('Map: double-click opens a chat; search highlights matches', async () => {
    await page.keyboard.press('Meta+g');
    await mapIdle();
    const p = await mapPoint('atlas-ui-polish');
    await page.mouse.dblclick(p.x, p.y);
    await page.waitForSelector('.tab.active:has-text("atlas-ui-polish")');
    await page.keyboard.press('Meta+g');
    await page.fill('.map-search', 'tool');
    await page.waitForSelector('.map-search-count');
    const n = Number(await page.locator('.map-search-count').innerText());
    expect(n >= 3, `matches: ${n}`);
    await page.fill('.map-search', '');
  });

  await check('Map: a chat that becomes active moves to the first chip, animated', async () => {
    await page.keyboard.press('Meta+g');
    await page.click('.map-crumbs .crumb:has-text("All")');
    await mapIdle();
    await page.click('.ml-region:has-text("Atlas")');
    await mapIdle();
    const rid = 'P:northwind/atlas';
    const before = await page.evaluate((r) => window.__orbitMap.block(r), rid);
    const name = before.dots[before.dots.length - 1]; // the oldest chat in the block
    const id = await page.evaluate((n) => window.__orbitMap.idOf(n), name);
    const p = await mapPoint(id);
    await page.mouse.click(p.x, p.y);
    await page.waitForSelector(`.map-card:has-text("${name}")`);
    await page.fill('.mc-send input', 'pick this up again');
    await page.click('.mc-send button[type="submit"]');
    const at = await page.waitForFunction(
      ([i, r]) => {
        const m = window.__orbitMap;
        return m.kindOf(i) === 'chip' && { busy: m.busy(), placed: m.block(r).placed };
      },
      [id, rid],
      { timeout: 4000 },
    );
    const moment = await at.jsonValue();
    expect(moment.busy && !moment.placed, `no move animation: ${JSON.stringify(moment)}`);
    await mapIdle();
    const after = await page.evaluate((r) => window.__orbitMap.block(r), rid);
    expect(after.chips[0] === name, `first chip: ${after.chips[0]}, expected ${name}`);
    expect(after.chips.length === 6 && after.placed, `chips ${after.chips.length}, placed ${after.placed}`);
    await page.keyboard.press('Escape'); // close the card
  });

  await check('Map: drag a root chat onto another project reassigns it', async () => {
    await page.click('.map-crumbs .crumb:has-text("All")');
    await page.click('.ml-space:has-text("Northwind")');
    await mapIdle();
    const id = await page.evaluate(() => window.__orbitMap.idOf('chat-panel-scroll'));
    const from = await mapPoint(id);
    const to = await mapPoint('P:northwind/ledger');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction((i) => window.__orbitMap.regionOf(i) === 'P:northwind/ledger', id, { timeout: 3000 });
    await page.waitForSelector('.toast:has-text("chat-panel-scroll → ledger")');
  });

  // ---------------------------------------------------------------- Settings tab
  const termStyle = () => page.evaluate(() => {
    const el = document.querySelector('.group .xterm-rows');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { size: cs.fontSize, family: cs.fontFamily, lineHeight: cs.lineHeight };
  });
  const savedSettings = () => page.evaluate(() => JSON.parse(localStorage.getItem('orbit.settings') || '{}'));
  // The first font of the list that is installed (Menlo on a Mac); the list shows the others disabled.
  const listedFont = async () => {
    const font = await page.$eval('[data-setting="termFont"] select', (s) => [...s.options].find((o) => o.value && !o.disabled)?.value);
    expect(font, 'no font of the list is installed');
    return font;
  };

  await check('Usage tab: limits per account (words past 80%), cost or tokens, signed out offers sign-in; Refresh asks again', async () => {
    await page.click('.ab-usage');
    await page.waitForSelector('.tab.active:has-text("Usage")');
    await page.waitForSelector('.us-card');
    const cards = await page.locator('.us-card').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
    expect(cards.length >= 5, `cards: ${cards.length}`); // the account checks above may have added one
    const codexCard = cards.find((c) => / Codex /.test(c)) || '';
    const outCard = cards.find((c) => /^northwind /i.test(c)) || '';
    expect(/Fabrikam.*Claude Code.*max/.test(cards[0]) && /5-hour window 62% used/.test(cards[0]) && /84% used · near the limit/.test(cards[0])
      && /Opus this week/.test(cards[0]) && /\$41\.37/.test(cards[0]) && /\$287/.test(cards[0]), `default: ${cards[0]}`);
    expect(/Signed out\. Sign in to see its limits/.test(outCard), `signed out: ${outCard}`);
    expect(cards.some((c) => /Antigravity.*Gemini Models.*27% used/.test(c) && !c.includes('tokens')), 'Google quota without invented token totals');
    expect(/Codex.*plus/.test(codexCard) && /1\.9M/.test(codexCard) && /As of the last Codex turn, 25m ago/.test(codexCard), `codex: ${codexCard}`);
    expect(!/\b60 min\b/.test(cards.join(' ')), 'a reset time says 60 min');
    // one account signed in from two config folders (Personal and Research): one card, each folder's part under it
    const parts = await page.locator('.us-card').first().locator('.us-part').allInnerTexts();
    expect(parts.length === 2 && /~\/\.claude\s*· Personal\s*\$30\.12\s*\$201/.test(parts[0]) && /~\/\.claude-accounts\/research\s*· Research\s*\$11\.25\s*\$85\.10/.test(parts[1])
      && /Signed in from 2 config folders/.test(cards[0]), `parts: ${parts.join(' | ')}`);
    expect((await page.locator('.us-meter.high .us-fill').count()) === 1, 'the near-limit bar is not marked');
    await page.click('.us-top .btn:has-text("Refresh")');
    await page.waitForFunction(() => (globalThis.__orbitFixtureUsage || []).includes('refresh'));
    await page.click('.us-card:has-text("northwind") .link:has-text("Sign in")');
    await page.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Northwind")', { timeout: 3000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.sign-in', { state: 'detached' });
    await page.keyboard.press('Meta+k');
    await page.keyboard.type('>usage');
    await page.waitForSelector('.pal-item:has-text("Open Usage")');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+w');
    await page.waitForSelector('.tab:has-text("Usage")', { state: 'detached' });
  });

  await check('Usage: a card per Claude account, also ones no Space uses; one login in two teams is two cards; Add Account… signs in a new one without a Space', async () => {
    await page.click('.ab-usage');
    await page.waitForSelector('.us-card');
    const claudeCards = async () => (await page.locator('.us-card').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')))).filter((c) => / Claude Code /.test(c));
    let cards = await claudeCards();
    const labs = cards.find((c) => /^Fabrikam Labs /.test(c)) || '';
    const contoso = cards.find((c) => /^Contoso /.test(c)) || '';
    expect(cards.filter((c) => /5-hour window/.test(c)).length === 3, `Claude cards with limits: ${cards.join(' | ')}`);
    expect(/^Fabrikam Claude Code/.test(cards[0]) && /team/.test(labs) && /5-hour window 12% used/.test(labs) && /\$19\.75/.test(labs) && /No Space uses it/.test(labs),
      `same login, second team: ${labs}`);
    expect(/5-hour window 3% used/.test(contoso) && /No Space uses it/.test(contoso), `contoso: ${contoso}`);
    const before = cards.length;
    await page.click('.us-add');
    await page.waitForSelector('.sign-in h3:has-text("Add a Claude account")');
    expect((await page.locator('.sign-in .si-sub').innerText()).includes('Your other accounts stay signed in'), 'subtitle');
    expect((await page.locator('.sign-in .si-orgs').innerText()).includes('choose the organization on the sign-in page'), 'organization hint');
    await page.click('.si-email');
    await page.keyboard.type('user@fabrikam.example');
    await page.click('.si-start');
    await page.waitForSelector('.si-code input', { timeout: 4000 });
    const login = await lastReq('POST', /^\/api\/accounts\/new\/login$/);
    expect(login && login.body.agent === 'claude' && login.body.email === 'user@fabrikam.example', `login body: ${JSON.stringify(login?.body)}`);
    expect((await page.locator('.sign-in .si-sub').innerText()).includes('~/.claude-accounts/account-1'), 'the new folder is not shown');
    await page.click('.si-code input');
    await page.keyboard.type('fixture-code-new');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.si-done:has-text("user@fabrikam.example")', { timeout: 4000 });
    await page.waitForSelector('.sign-in', { state: 'detached', timeout: 4000 });
    await page.waitForFunction((n) => [...document.querySelectorAll('.us-card')].filter((e) => / Claude Code /.test(e.innerText.replace(/\s+/g, ' '))).length === n + 1, before);
    cards = await claudeCards();
    expect(cards.some((c) => /^Fabrikam Ops Claude Code/.test(c)), `new card: ${cards.join(' | ')}`);
    // Cancelled: nothing is added
    await page.click('.us-add');
    await page.click('.si-start');
    await page.waitForSelector('.si-wait');
    const loads = await page.evaluate(() => (globalThis.__orbitFixtureUsage || []).length);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.sign-in', { state: 'detached' });
    await page.waitForFunction((n) => (globalThis.__orbitFixtureUsage || []).length > n, loads);
    // the folder goes when the sign-in is cancelled; the cards follow
    await page.waitForFunction(() => ![...document.querySelectorAll('.us-card .us-name')].some((e) => e.textContent === 'account-2'), null, { timeout: 4000 }).catch(() => {});
    cards = await claudeCards();
    expect(cards.length === before + 1 && !cards.some((c) => /account-2/.test(c)), `after a cancelled Add Account: ${cards.join(' | ')}`);
    await page.keyboard.press('Meta+w');
    await page.waitForSelector('.tab:has-text("Usage")', { state: 'detached' });
  });

  await check('Settings: Cmd+, opens it as a tab; the gear shows it is open', async () => {
    while ((await page.locator('.group').count()) > 1 || (await page.locator('.tab').count()) > 0) {
      await page.keyboard.press('Meta+w');
      await wait(60);
    }
    await page.click('.row-agent:has-text("atlas-main")');
    await page.waitForSelector('.group .xterm-rows');
    await page.keyboard.press('Meta+Comma');
    await page.waitForSelector('.tab.active:has-text("Settings")');
    await page.waitForSelector('.settings-page .sp-section h2:has-text("Terminal")');
    await page.waitForSelector('.ab-settings.active-tab');
    for (const t of ['General', 'Appearance', 'Terminal', 'Chats', 'Notifications', 'Keyboard Shortcuts', 'About']) {
      await page.waitForSelector(`.sp-nav button:has-text("${t}")`);
    }
    // the gear (Settings) and the sun (Appearance) are different icons
    const gear = await page.locator('.ab-settings svg').innerHTML();
    const sun = await page.locator('.sp-nav button:has-text("Appearance") svg').innerHTML();
    expect(gear !== sun && gear.includes('<path') && !gear.includes('M8 1.5v'), 'the Settings gear looks like the Appearance sun');
    await page.keyboard.press('Meta+Backslash'); // Settings to the right, the chat stays on the left
    await page.waitForSelector('.group.split .xterm-rows');
    await page.waitForSelector('.group.split .settings-page');
  });

  await check('Settings: font size, font and line height apply to the open chat at once', async () => {
    const before = await termStyle();
    expect(before?.size === '13px', `font size before: ${before?.size}`);
    await page.click('[data-setting="fontSize"] button[aria-label="Increase Font size"]');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.group .xterm-rows')).fontSize === '14px', null, { timeout: 3000 });
    const font = await listedFont();
    await page.selectOption('[data-setting="termFont"] select', font);
    await page.waitForFunction((f) => getComputedStyle(document.querySelector('.group .xterm-rows')).fontFamily.replace(/"/g, '').startsWith(`${f},`), font, { timeout: 3000 });
    await page.fill('[data-setting="termLineHeight"] input', '1.4');
    await page.keyboard.press('Enter');
    await page.waitForFunction((f) => getComputedStyle(document.querySelector('.sp-preview')).fontFamily.replace(/"/g, '').startsWith(f), font);
    const saved = await savedSettings();
    expect(saved.fontSize === 14 && saved.termFont === font && saved.termLineHeight === 1.4, `saved: ${JSON.stringify(saved)}`);
    expect((await page.locator('.sp-row.modified').count()) === 3, 'three rows should be marked as changed');
  });

  await check('Settings: a changed row resets alone; search filters; Restore defaults asks twice', async () => {
    await page.click('[data-setting="fontSize"] .sp-reset');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.group .xterm-rows')).fontSize === '13px', null, { timeout: 3000 });
    expect(!(await page.locator('[data-setting="fontSize"].modified').count()), 'font size still marked');
    await page.fill('.sp-search input', 'cursor');
    await page.waitForFunction(() => document.querySelectorAll('.sp-row').length === 2);
    const ids = await page.evaluate(() => [...document.querySelectorAll('.sp-row')].map((r) => r.dataset.setting).join());
    expect(ids === 'termCursor,termCursorBlink', `search "cursor": ${ids}`);
    await page.fill('.sp-search input', 'zzz-nothing');
    await page.waitForSelector('.sp-empty');
    await page.click('.sp-clear');
    await page.click('.sp-nav-foot button:has-text("Restore defaults")');
    await page.waitForSelector('.sp-nav-foot button:has-text("Click again")');
    expect((await savedSettings()).termFont === (await listedFont()), 'one click must not reset');
    await page.click('.sp-nav-foot button:has-text("Click again")');
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('orbit.settings')).termFont);
    expect(!(await page.locator('.sp-row.modified').count()), 'rows still marked after restore');
    const after = await termStyle();
    expect(!after.family.replace(/"/g, '').startsWith(`${await listedFont()},`), `font after restore: ${after.family}`);
  });

  await check('Settings: browser shows browser zoom and the notifications toggle; the guide can be hidden', async () => {
    await page.waitForSelector('[data-setting="zoom"]:has-text("Browser zoom")');
    await page.waitForSelector('[data-setting="desktopNotify"] .sp-switch');
    await page.click('[data-setting="showGuide"] .sp-switch');
    expect((await savedSettings()).showGuide === false, 'showGuide not saved');
    await page.click('[data-setting="showGuide"] .sp-switch');
    expect((await savedSettings()).showGuide === true, 'showGuide not restored');
    await page.keyboard.press('Meta+w'); // close Settings
    await page.waitForSelector('.settings-page', { state: 'detached' });
  });

  await check('Real.app updates: a new version offers Update and What\'s New (its release notes); a downloaded one Restart to update; Settings → About shows it, or that the Store updates it', async () => {
    // Stand in for Real.app's bridge (Updater.swift sends updateState, the page posts {type:'update', action})
    await page.evaluate(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
    });
    const posted = () => page.evaluate(() => window.__posted.filter((m) => m.type === 'update').map((m) => m.action));
    const state = (st) => page.evaluate((x) => window.orbitApp.updateState({ current: '0.3.0', canInstall: true, announce: false, ...x }), st);
    // The release's text (CHANGELOG.md): its New / Improved / Fixed lists, then the install steps of the release page.
    const notes = ['### New', '- **Home.** What needs you, and the Spaces as cards.', '- **Journal** looks like the iPhone app.', '',
      '### Fixed', '- A finished chat no longer shows as working (`busy` with', '  a shell left behind).', '', '---', '## Install',
      '- Open Real.dmg and drag Real to Applications.'].join('\n');
    const offer = { phase: 'available', version: '9.9.0', notesUrl: 'https://github.example/r/v9.9.0', notes };
    await state(offer);
    await page.waitForSelector('.toast:has-text("Real 9.9.0 is available"):has-text("2 new, 1 fixed.")');
    await state(offer); // the next background check: no second toast
    expect((await page.locator('.toast:has-text("is available")').count()) === 1, 'the toast came twice');
    // What's New: the lists only, bold leads; its Update downloads.
    await page.click(`.toast:has-text("9.9.0") .btn:has-text("What's new")`);
    await page.waitForSelector(`.whats-new h3:has-text("What's new in Real 9.9.0")`);
    const heads = await page.locator('.whats-new .wn-section h4').allTextContents();
    expect(heads.join() === 'New,Fixed', `sections: ${heads}`);
    const items = await page.locator('.whats-new li').allTextContents();
    expect(items.length === 3 && items[2] === 'A finished chat no longer shows as working (busy with a shell left behind).', `items: ${items.join(' | ')}`);
    expect((await page.locator('.whats-new li strong').allTextContents()).join() === 'Home.,Journal', 'the bold leads');
    expect(!(await page.locator('.whats-new').innerText()).includes('Real.dmg'), 'the install steps are shown');
    await page.click('.whats-new .btn.primary:has-text("Update")');
    await page.waitForSelector('.whats-new', { state: 'detached' });
    expect((await posted()).join() === 'download', `posted: ${await posted()}`);
    await state({ phase: 'downloading', version: '9.9.0', notes });
    await page.waitForSelector('.toast:has-text("Downloading Real 9.9.0")');
    await state({ phase: 'ready', version: '9.9.0', notes });
    await page.waitForSelector('.toast:has-text("Real 9.9.0 is ready")');
    expect((await page.locator('.toast:has-text("Downloading")').count()) === 0, 'the download toast stayed');
    await page.keyboard.press('Meta+,');
    await page.waitForSelector('.settings-page');
    await page.click('.sp-nav button:has-text("About")');
    await page.waitForSelector('.sp-update:has-text("Real 9.9.0 is ready")');
    await page.click(`.sp-update .btn:has-text("What's new")`);
    await page.waitForSelector('.whats-new .btn.primary:has-text("Restart to update")');
    await page.keyboard.press('Escape'); // closes What's New only: Settings stays, nothing is posted
    await page.waitForSelector('.whats-new', { state: 'detached' });
    await page.waitForSelector('.settings-page');
    await page.click('.sp-update .btn:has-text("Restart to update")');
    expect((await posted()).join() === 'download,install', `posted: ${await posted()}`);
    await state({ phase: 'failed', message: 'Could not check for updates: offline', announce: true });
    await page.waitForSelector('.toast:has-text("offline")');
    await page.waitForSelector('.sp-update:has-text("offline") .btn:has-text("Check now")');
    await page.click('.sp-update .btn:has-text("Check now")');
    expect((await posted()).join() === 'download,install,check', `posted: ${await posted()}`);
    // The version from the Microsoft Store: the Store updates it, so there is nothing to check here.
    await state({ phase: 'idle', canInstall: false, store: true });
    await page.waitForSelector('.sp-update:has-text("The Microsoft Store updates Real")');
    expect((await page.locator('.sp-update .btn').allTextContents()).join() === 'Open Microsoft Store', 'the Store version offers its own update');
    await page.click('.sp-update .btn');
    expect((await posted()).join() === 'download,install,check,store', `posted: ${await posted()}`);
    await page.evaluate(() => {
      delete window.webkit;
      document.querySelectorAll('.toast .toast-close, .toast [aria-label="Dismiss"]').forEach((b) => b.click());
    });
    await page.keyboard.press('Meta+w');
    await page.waitForSelector('.settings-page', { state: 'detached' });
  });

  await check('mobile: Map, tap a region to zoom, tap a chat for the sheet; the time window is one menu, as on the iPhone (All time, Today, 7 days, 30 days)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    m.on('pageerror', (e) => errors.push(e.message));
    m.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
    await m.click('.m-tab[data-tab="map"]');
    await m.waitForSelector('.map-view.mobile .map-canvas canvas');
    await m.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy());
    const r = await m.evaluate(() => window.__orbitMap.rect('P:northwind/atlas'));
    await m.touchscreen.tap(r.x2 - 4, r.y2 - 4);
    await m.waitForFunction(() => document.querySelector('.map-crumbs').innerText.includes('Atlas'));
    await m.waitForFunction(() => !window.__orbitMap.busy());
    const p = await m.evaluate(() => window.__orbitMap.point(window.__orbitMap.idOf('atlas-main')));
    await m.touchscreen.tap(p.x, p.y);
    await m.waitForSelector('.map-card.sheet:has-text("atlas-main")');
    expect((await m.locator('.map-view.mobile .chips').count()) === 0, 'the narrow Map shows the time chips');
    // zoomed in, with no filter on, the button is its icon: the crumbs get the room
    const range = await m.getAttribute('.map-range-menu', 'aria-label');
    expect(range === 'Time window: All time' && !(await m.innerText('.map-range-menu')).trim(), `time window: ${range}`);
    await m.click('.map-range-menu');
    const items = (await m.locator('.context-menu .cm-item').allTextContents()).map((t) => t.replace('✓', '').trim());
    expect(items.join() === 'Today,7 days,30 days,All time', `menu: ${items}`);
    await m.click('.context-menu .cm-item:has-text("7 days")');
    await m.waitForFunction(() => document.querySelector('.map-range-menu')?.innerText.trim() === '7 days');
    await ctx.close();
  });
  await check('Remote panel: Use from anywhere (relay) shows the one-time QR, paired phones, Remove; the local network stays folded', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errors.push(e.message));
    try {
      await pg.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await pg.click('.ab-item[title^="Remote"]');
      await pg.waitForSelector('.relay-section .switch-row:has-text("Use from anywhere")');
      expect(!(await pg.locator('.relay-qr').count()), 'a QR shows while the relay is off');
      await pg.waitForSelector('.relay-device:has-text("iPhone") :text("seen 3h ago")');
      await pg.waitForSelector('.local-access:not([open]) summary:has-text("Local network and Tailscale"):has-text("Off")');
      expect(!(await pg.locator('.local-access .switch').isVisible()), 'the local network settings show while folded');
      await pg.waitForSelector('.remote-view .push-row:has-text("Notifications on 1 phone")');
      await pg.click('.relay-section .switch');
      await pg.waitForSelector('.relay-section .relay-qr svg');
      expect(!(await pg.locator('.relay-status').count()), 'a status line shows while the relay is online');
      const left = await pg.locator('.relay-code-line .muted').innerText();
      expect(/One-time code · (9|10):\d\d/.test(left), `countdown: ${left}`);
      await pg.waitForSelector('.relay-device:has-text("iPhone"):has-text("connected")');
      await pg.click('.relay-device button:has-text("Remove")');
      await pg.waitForSelector('.toast:has-text("iPhone removed")');
      await pg.waitForFunction(() => !document.querySelector('.relay-device'));
      const calls = await pg.evaluate(() => globalThis.__orbitFixtureCalls.filter((c) => c.includes('/api/relay')));
      expect(calls.join() === 'POST /api/relay,DELETE /api/relay/devices/dev1', `calls: ${calls.join()}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Remote access icon: its tooltip and its dot say on when the local network or Use from anywhere is on, like the status bar', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errors.push(e.message));
    try {
      await pg.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const icon = pg.locator('.ab-bottom .ab-item').first();
      const says = async (word, when) => {
        await pg.waitForSelector(`.statusbar .sb-item:has-text("Remote ${word}")`);
        const title = await icon.getAttribute('title');
        expect(title === `Remote access: ${word}`, `${when}: ${title}`);
        expect((await icon.locator('.ab-on').count()) === (word === 'on' ? 1 : 0), `${when}: the dot does not say ${word}`);
      };
      await says('off', 'both off');
      await icon.click();
      await pg.click('.relay-section .switch');
      await pg.waitForSelector('.relay-section .relay-qr svg');
      await says('on', 'only Use from anywhere on');
      await pg.click('.local-access summary');
      await pg.click('.local-access .switch');
      await pg.waitForSelector('.toast:has-text("Remote access on")');
      await says('on', 'both on');
      await pg.click('.relay-section .switch');
      await pg.waitForSelector('.relay-section .relay-qr', { state: 'detached' });
      await says('on', 'only the local network on');
      await pg.click('.local-access .switch');
      await pg.waitForSelector('.toast:has-text("Remote access off")');
      await says('off', 'both off again');
    } finally {
      await ctx.close();
    }
  });

  // ---------------------------------------------------------------- remote phone: pairing code, push, service worker
  // A live server is mocked with page routes (every /api and /ws request), so nothing reaches 127.0.0.1:47800.
  {
    const TOKEN = 'tok-paired-123';
    let mode = 'disabled'; // the server's answer to an unpaired device: remote_disabled, then token_required
    const seen = []; // [path, token header] of every API request
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    await ctx.routeWebSocket(/\/ws\//, () => {});
    await ctx.route('**/api/**', (r) => {
      const req = r.request();
      const u = new URL(req.url());
      const tok = req.headers()['x-orbit-token'] || null;
      seen.push([u.pathname, tok]);
      const json = (status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (u.pathname === '/api/health') return json(200, { ok: true, version: 'test', authed: tok === TOKEN });
      if (u.pathname === '/api/pair') {
        const { code } = req.postDataJSON() || {};
        if (code === '246810') return json(200, { token: TOKEN });
        return code === '999999' ? json(410, { error: 'code_expired' }) : json(401, { error: 'bad_code' });
      }
      if (tok !== TOKEN) return mode === 'disabled' ? json(403, { error: 'remote_disabled' }) : json(401, { error: 'token_required' });
      if (u.pathname === '/api/spaces') return json(200, [{ id: 'home', title: 'Home', root: '/tmp/home', projects: [] }]);
      if (u.pathname === '/api/agents') {
        return json(200, [{ id: 'a-paired', name: 'paired-agent', spaceId: 'home', projectId: null, status: 'idle', attachable: true, lastActive: Date.now() }]);
      }
      if (u.pathname === '/api/accounts') return json(200, { accounts: [] });
      if (u.pathname === '/api/remote') {
        return json(200, {
          enabled: true,
          token: TOKEN,
          urls: [`https://mac.tail0.ts.net/#token=${TOKEN}`, `http://100.64.1.2:47800/#token=${TOKEN}`, `http://192.168.1.5:47800/#token=${TOKEN}`],
          qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
          pair: { code: '246810', expiresAt: Date.now() + 9 * 60000 },
          tailscale: { installed: false, running: false, dnsName: null, httpsUrl: null },
        });
      }
      if (u.pathname === '/api/push') return json(200, { publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', subscriptions: 2 });
      if (u.pathname === '/api/push/test') return json(200, { sent: 2, failed: 0 });
      return json(404, { error: 'not_found' });
    });
    const pg = await ctx.newPage();
    // the expected 401/403/410 answers show up as "Failed to load resource" console errors
    pg.on('pageerror', (e) => errors.push(e.message));
    pg.on('console', (msg) => msg.type() === 'error' && !/Failed to load resource/.test(msg.text()) && errors.push(msg.text()));
    try {
      await check('pairing: an unpaired device gets the pairing screen; remote off, wrong and expired codes say so', async () => {
        await pg.goto(`http://127.0.0.1:${PORT}/`);
        await pg.waitForSelector('.pair-screen .pair-error:has-text("Remote access is off on the Mac")');
        mode = 'token';
        await pg.reload();
        await pg.waitForSelector('.pair-screen h1:has-text("Pair with your Mac")');
        expect(!(await pg.locator('.pair-error').count()), 'an error shows before any code was typed');
        expect((await pg.locator('.activity-bar, .m-screen').count()) === 0, 'the app shows behind the pairing screen');
        const attrs = await pg.locator('.pair-input').evaluate((el) => [el.inputMode, el.autocomplete, el === document.activeElement].join(','));
        expect(attrs === 'numeric,one-time-code,true', `input: ${attrs}`);
        await pg.waitForSelector('.pair-hint:has-text("Remote panel shows the code")');
        await pg.locator('.pair-input').pressSequentially('111111');
        await pg.waitForSelector('.pair-error:has-text("Wrong code")');
        expect((await pg.locator('.pair-input').inputValue()) === '', 'the wrong code was not cleared');
        await pg.locator('.pair-input').pressSequentially('99a9999'); // letters are dropped; 6 digits submit
        await pg.waitForSelector('.pair-error:has-text("expired")');
      });

      await check('pairing: a good code stores the token like #token= and loads the app; requests carry it', async () => {
        await pg.locator('.pair-input').pressSequentially('246810');
        await pg.waitForSelector('.activity-bar');
        expect((await pg.evaluate(() => localStorage.getItem('orbit.token'))) === TOKEN, 'token not in localStorage');
        const last = seen.filter(([p]) => p === '/api/spaces').pop();
        expect(last && last[1] === TOKEN, `spaces request token: ${last && last[1]}`);
        await pg.reload(); // a paired device goes straight to the app
        await pg.waitForSelector('.activity-bar');
        expect(!(await pg.locator('.pair-screen').count()), 'the pairing screen came back after a reload');
      });

      await check('service worker: registered against a live server; a tapped notification (open-agent) opens the agent', async () => {
        const sw = await pg.evaluate(async () => {
          const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 5000))]);
          return reg ? { scope: reg.scope, script: reg.active?.scriptURL } : null;
        });
        expect(sw && sw.scope === `http://127.0.0.1:${PORT}/` && sw.script === `http://127.0.0.1:${PORT}/sw.js`, `registration: ${JSON.stringify(sw)}`);
        await pg.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-agent', agentId: 'a-paired' } })));
        await pg.waitForSelector('.tab.active:has-text("paired-agent")');
      });

      await check('Remote panel (mocked /api/remote, no relay): the local network section is open: QR + code with countdown, https first, one hint, push test', async () => {
        await pg.click('.ab-item[title^="Remote"]');
        await pg.waitForSelector('.local-access[open] summary:has-text("On")');
        await pg.waitForSelector('.local-pair .local-qr svg');
        const code = (await pg.locator('.local-pair .pair-digits').innerText()).replace(/\s+/g, '');
        expect(code === '246810', `code: ${code}`);
        const left = await pg.locator('.pair-code .muted').last().innerText();
        expect(/Changes in [89]:\d\d/.test(left), `countdown: ${left}`);
        const urls = await pg.locator('.local-access .url-row .url').allInnerTexts();
        expect(urls.length === 3 && urls[0].startsWith('https://mac.tail0.ts.net') && urls.every((u) => !u.includes(TOKEN)), `addresses: ${urls.join(' | ')}`);
        await pg.waitForSelector('.local-hint:has-text("Use the https address")');
        expect(!(await pg.locator('.remote-view').innerText()).includes(TOKEN), 'the token is shown');
        await pg.waitForSelector('.push-row:has-text("Notifications on 2 phones")');
        await pg.click('.push-row button:has-text("Send a test")');
        await pg.waitForSelector('.toast:has-text("Test notification: 2 sent")');
      });
    } finally {
      await ctx.close();
    }
  }

  await check('mobile notifications row: plain http says HTTPS is needed; iPhone Safari says Add to Home Screen', async () => {
    const shown = async (ctxOpts, init) => {
      const ctx = await browser.newContext({ colorScheme: 'dark', ...ctxOpts });
      if (init) await ctx.addInitScript(init);
      const m = await ctx.newPage();
      m.on('pageerror', (e) => errors.push(e.message));
      m.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
      try {
        await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await m.waitForSelector('.m-notify');
        return {
          state: await m.locator('.m-notify').getAttribute('data-state'),
          text: (await m.locator('.m-notify').innerText()).replace(/\s+/g, ' '),
          buttons: await m.locator('.m-notify button').count(),
          sw: await m.evaluate(async () => (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0),
        };
      } finally {
        await ctx.close();
      }
    };
    // 127.0.0.1 is a secure context, so plain LAN http is simulated
    const http = await shown({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, () => Object.defineProperty(window, 'isSecureContext', { value: false }));
    expect(http.state === 'unsupported' && http.text.includes('Needs HTTPS: open the Tailscale https address') && !http.buttons, `http: ${JSON.stringify(http)}`);
    const ios = await shown({ ...devices['iPhone 13'] });
    expect(ios.state === 'install' && ios.text.includes('Share → Add to Home Screen, then open Real from the icon') && !ios.buttons, `iPhone: ${JSON.stringify(ios)}`);
    expect(ios.sw === 0, 'a service worker was registered in fixtures mode');
  });

  // The phone's New chat form (MobileNewChat.jsx): its lists open from the title and the buttons over the keyboard.
  const pickPlace = async (m, projectId) => {
    await m.click('.m-new-chat .m-nc-place');
    await m.click(`.m-nc-row[data-project="${projectId}"]`);
    await m.waitForSelector(`.m-nc-place[data-project="${projectId}"]`);
  };
  const pickAgent = async (m, kind) => {
    await m.click('.m-new-chat .m-nc-btn[data-agent]');
    await m.locator(`.m-nc-row[data-agent="${kind}"]`).first().click();
    await m.waitForSelector(`.m-nc-btn[data-agent="${kind}"]`);
  };

  // Android's Back (back.js): Chrome sends it to the page's CloseWatcher, and the page presses its own Back, Close or
  // Cancel. Two Backs in a row must both stay in the page (Chrome skips history entries a page adds on its own).
  await check('Android Back: Go to Chat closes, chat → project → Space → Home, a typed new chat stays, a note is kept, a tab goes to Spaces, Home leaves', async () => {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], colorScheme: 'dark' });
    const m = await ctx.newPage();
    m.on('pageerror', (e) => errors.push(e.message));
    m.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    const back = async () => {
      await wait(150);
      expect(await m.evaluate(() => window.__realSystemBack()), 'Back would leave Real here');
      await wait(150);
    };
    const title = () => m.locator('.m-screen .m-title-text').first().textContent();
    const at = async (want, after) => expect((await title()) === want, `after ${after}: ${await title()}`);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Northwind', 'atlas-evals');
      await m.click('.m-title-btn');
      await m.waitForSelector('.m-switcher[aria-label="Go to Chat"]');
      await back();
      expect((await m.locator('.m-switcher').count()) === 0, 'Go to Chat stayed open');
      await at('atlas-evals', 'Back from Go to Chat');
      await back();
      const project = await title();
      expect(project !== 'atlas-evals' && project !== 'Northwind', `after Back from the chat: ${project}`);
      // a menu: Back closes it, the screen stays
      await m.evaluate(() => document.querySelector('.m-project-head, .m-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 300 })));
      await m.waitForSelector('.context-menu');
      await back();
      expect((await m.locator('.context-menu').count()) === 0, 'the menu stayed open');
      await at(project, 'Back from the menu');
      await back();
      await at('Northwind', 'Back from the project');
      // New chat: empty, Back closes it; with a message typed Back keeps it, Cancel closes it
      const compose = m.locator('.m-screen button[aria-label="New Chat"]').first();
      await compose.click();
      await m.waitForSelector('.m-new-chat textarea');
      await back();
      expect((await m.locator('.m-new-chat').count()) === 0, 'an empty new chat stayed open');
      await compose.click();
      await m.locator('.m-new-chat textarea').first().click();
      await m.keyboard.type('Draft that must not be lost');
      await back();
      expect((await m.locator('.m-new-chat textarea').first().inputValue()) === 'Draft that must not be lost', 'Back threw the new chat away');
      await m.click('.m-new-chat .m-switcher-cancel');
      await back();
      await at('Real', 'Back from Northwind');
      // AJournal: Back closes a new note and keeps it, then goes to Spaces
      await m.click('.m-tab[data-tab="journal"]');
      await m.locator('.m-journal button[aria-label="New Note"]').first().click();
      await m.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await m.keyboard.type('Kept by Back');
      await back();
      await m.waitForSelector('.jn-sheet', { state: 'detached' });
      expect(await m.evaluate(() => (globalThis.__orbitFixtureRequests || []).some((r) => /^\/api\/notes/.test(r.path) && r.body?.text === 'Kept by Back')), 'the note was not kept');
      await back();
      await at('Real', 'Back from AJournal');
      // Home: nothing to go back to, so Back leaves Real
      await wait(150);
      expect(!(await m.evaluate(() => window.__realSystemBack())), 'Home still takes Back');
    } finally {
      await ctx.close();
    }
  });

  // ---------------------------------------------------------------- phone chat (Chat.jsx)
  // Fixtures (?demo=simple) first, then a live server mocked with routes (every /api and /ws request), so nothing
  // reaches 127.0.0.1:47800 and no real session is touched.
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark' });
    const m = await ctx.newPage();
    m.on('pageerror', (e) => errors.push(e.message));
    m.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    const openChat = async (space, name) => {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=simple`);
      await phoneChat(m, space, name);
      await m.waitForSelector('.c-chat .c-user');
    };
    const sends = () => m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /\/send$/.test(r.path)));
    try {
      await check('phone chat: it opens in the Terminal view, as on the iPhone; the Chat view, once picked, is kept for the next chat and shows user, markdown, collapsed steps and the question card', async () => {
        await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=simple`);
        await phoneChat(m, 'Acme', 'dark-mode', 'terminal');
        const segs = await m.locator('.m-seg-btn').evaluateAll((l) => l.map((b) => `${b.textContent}${b.classList.contains('on') ? '*' : ''}`).join(','));
        expect(segs === 'Terminal*,Chat', `a chat opens in: ${segs}`);
        await m.waitForSelector('.m-term .xterm-rows');
        await m.click('.m-seg-btn:has-text("Chat")');
        await m.reload();
        await phoneChat(m, 'Acme', 'dark-mode', 'terminal'); // opened again after a reload: in the Chat view now
        await m.waitForSelector('.m-seg-btn.on:has-text("Chat")');
        expect((await m.locator('.c-user .c-bubble').first().innerText()) === 'Add a dark mode toggle to the header', 'user bubble');
        expect((await m.locator('.m-term, .xterm-rows').count()) === 0, 'the terminal is shown after Chat was picked');
        const sub = await m.locator('.m-title-sub').innerText();
        expect(sub === 'Needs input · website · background', `header: ${sub}`);
        // opened at the bottom: the question card is in view
        const box = await m.locator('.c-question').boundingBox();
        const list = await m.locator('.c-list').boundingBox();
        expect(box.y + box.height <= list.y + list.height + 1, 'not scrolled to the bottom');
        expect((await m.locator('.c-assistant .c-md li').count()) === 3, 'markdown list');
        expect((await m.locator('.c-assistant .c-md code:has-text("localStorage")').count()) === 1, 'inline code');
        expect((await m.locator('.c-steps-sum').innerText()).includes('3 steps'), 'steps not collapsed');
        expect((await m.locator('.c-step').count()) === 0, 'step rows shown while collapsed');
        await m.click('.c-steps-sum');
        expect((await m.locator('.c-steps-list .c-step').count()) === 3, 'expanded steps');
        expect((await m.locator('.c-steps-list .c-step-ok').count()) === 3, 'step status');
        await m.click('.c-steps-list .c-step-row:has-text("Grep")');
        await m.waitForSelector('.c-step-out:has-text("24 matches")');
        expect((await m.locator('.c-q-text').innerText()) === 'Should dark mode follow the system setting?', 'question text');
        const opts = await m.locator('.c-q-opt .c-q-label').allInnerTexts();
        expect(opts.length === 2 && opts[0].startsWith('Yes, follow the system') && opts[1].startsWith('No, start in light mode'), `options: ${opts}`);
        await m.waitForSelector('.c-banner:has-text("Needs your input")');
        expect(!(await m.locator('.m-seg-btn:has-text("Terminal")').isDisabled()), 'Terminal disabled for a background chat');
      });

      await check('phone chat: tapping option 2 sends ↓ Enter (submit:false); the card is answered', async () => {
        await m.click('.c-q-opt:has-text("No, start in light mode")');
        await m.waitForSelector('.c-q-opt.chosen:has-text("No, start in light mode")');
        const last = (await sends()).pop();
        expect(last && last.body.text === '\x1b[B\r' && last.body.submit === false, `send body: ${JSON.stringify(last?.body)}`);
        // the fixture server records the answer as a user message: the card becomes answered
        await m.waitForSelector('.c-question.answered', { timeout: 4000 });
        await m.waitForSelector('.c-user .c-bubble:has-text("No, start in light mode")');
        expect(await m.locator('.c-q-opt').first().isDisabled(), 'answered card still enabled');
        await m.waitForSelector('.c-typing', { timeout: 4000 }); // the store says working
        // and what it does now, next to the dots (the job's detail line), polled faster while it works
        await m.waitForSelector('.c-working .c-live', { timeout: 4000 });
        const live = await m.locator('.c-live').innerText();
        expect(/^(Running|Reading|Searching for|Editing|Writing|Finding|Thinking)\b/.test(live), `live line: ${live}`);
      });

      await check('phone chat: the key row hides behind ⌨︎ and sends raw keys (submit:false)', async () => {
        expect((await m.locator('.c-keys').count()) === 0, 'key row open by default');
        await m.click('.c-kbd');
        const labels = await m.locator('.c-keys .m-key').allInnerTexts();
        expect(labels.join(' ') === 'Esc ↑ ↓ Enter Tab ⇧Tab ^C', `keys: ${labels}`);
        await m.click('.c-keys .m-key:has-text("Esc")');
        await m.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /\/send$/.test(r.path)).pop()?.body.text === '\x1b');
        const last = (await sends()).pop();
        expect(last.body.submit === false, `Esc body: ${JSON.stringify(last.body)}`);
        await m.click('.c-kbd');
        expect((await m.locator('.c-keys').count()) === 0, 'key row did not close');
      });

      await check('phone chat: write-tests renders a code block that scrolls sideways, inside the screen', async () => {
        await openChat('Acme', 'write-tests');
        await m.waitForSelector('.c-md pre code:has-text("empty_cart")');
        expect((await m.locator('.c-md pre').count()) === 2, 'code blocks');
        const w = await m.evaluate(() => {
          const pre = document.querySelector('.c-md pre');
          const list = document.querySelector('.c-list');
          return { pre: pre.scrollWidth > pre.clientWidth, list: list.scrollWidth <= list.clientWidth, page: document.documentElement.scrollWidth <= innerWidth };
        });
        expect(w.pre && w.list && w.page, `widths: ${JSON.stringify(w)}`);
        expect((await m.locator('.c-steps-sum').innerText()).includes('1 failed'), 'failed step count');
        expect((await m.locator('.m-title-sub').innerText()).endsWith('· background'), 'where it runs');
      });

      await check('phone chat: Send shows a pending bubble, posts submit:true; the reply arrives by polling', async () => {
        const text = 'Now the login tests, please';
        await m.fill('.c-text', text);
        await m.click('.c-send');
        await m.waitForSelector(`.c-user.pending:has-text("${text}")`);
        expect((await m.locator('.c-text').inputValue()) === '', 'composer not cleared');
        const last = (await sends()).pop();
        expect(last && last.body.text === text && last.body.submit === true, `send body: ${JSON.stringify(last?.body)}`);
        // the transcript has it: the pending bubble goes, the real one stays; then the fixture reply and its step
        await m.waitForSelector(`.c-user:not(.pending):has-text("${text}")`, { timeout: 4000 });
        expect((await m.locator('.c-user.pending').count()) === 0, 'pending bubble left behind');
        await m.waitForSelector('.c-assistant:has-text("On it.")', { timeout: 5000 });
        await m.waitForSelector('.c-step:has-text("src/App.tsx") .c-step-ok', { timeout: 5000 }); // result filled in place
        expect((await m.locator('.c-step:has-text("src/App.tsx")').count()) === 1, 'the updated step was appended twice');
      });

      await check('phone chat: Terminal shows the xterm for a background chat; Chat comes back', async () => {
        await m.click('.m-seg-btn:has-text("Terminal")');
        await m.waitForSelector('.m-term .xterm-rows');
        expect((await m.locator('.c-chat').count()) === 0, 'chat still shown');
        await m.click('.m-seg-btn:has-text("Chat")');
        await m.waitForSelector('.c-chat .c-user');
      });
    } finally {
      await ctx.close();
    }
  }
  {
    // a live server with three chats: background (attach), read-only (sendVia null) and a VS Code one whose send fails
    const now = Date.now();
    const msg = (id, role, text, extra) => ({ id, role, ts: now - 60000, ...(text != null ? { text } : {}), ...extra });
    const tool = (id, status, output) => msg(id, 'tool', null, { tool: { name: 'Bash', title: 'npm test', status, ...(output ? { output } : {}) } });
    const chats = {
      'a-live': { sendVia: 'attach', reason: null, list: [msg('m100', 'user', 'Run the tests'), msg('m200', 'assistant', 'Running them now.'), tool('m300', null)], older: [msg('m10', 'user', 'An older question'), msg('m20', 'assistant', 'An older **answer**.')] },
      'a-ro': { sendVia: null, reason: 'It runs in Terminal.app, which Real can’t reach.', list: [msg('m1', 'user', 'Hello'), msg('m2', 'assistant', 'Hi.')], older: [] },
      'a-vs': { sendVia: 'vscode', reason: null, list: [msg('m1', 'user', 'Hello'), msg('m2', 'assistant', 'Hi.')], older: [] },
    };
    const queue = { 'a-live': [], 'a-ro': [], 'a-vs': [] }; // answers for the next `after` polls
    const seen = []; // messages and send requests: [path + query, body]
    const ctx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'light' });
    // these checks are about the Chat view: this phone picked it before (a chat opens in the Terminal view at first)
    await ctx.addInitScript(() => localStorage.setItem('orbit.chatMode', '"chat"'));
    await ctx.routeWebSocket(/\/ws\//, () => {});
    await ctx.route('**/api/**', (r) => {
      const req = r.request();
      const u = new URL(req.url());
      const json = (status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      const p = u.pathname;
      if (p === '/api/health') return json(200, { ok: true, version: 'test', authed: true });
      if (p === '/api/spaces') return json(200, [{ id: 'home', title: 'Home', root: '/tmp/home', projects: [{ id: 'web', title: 'web', path: '/tmp/home/web' }] }]);
      if (p === '/api/agents') {
        const a = (id, name, status, attachable) => ({ id, name, spaceId: 'home', projectId: 'web', status, attachable, lastActive: now });
        return json(200, [a('a-live', 'chat-live', 'idle', true), a('a-ro', 'chat-readonly', 'live_elsewhere', false), a('a-vs', 'chat-vscode', 'live_elsewhere', false)]);
      }
      if (p === '/api/accounts') return json(200, { accounts: [] });
      if (p === '/api/remote') return json(200, { enabled: false, token: '', urls: [], qrSvg: '', pair: null, tailscale: null });
      const mm = p.match(/^\/api\/agents\/([^/]+)\/(messages|send)$/);
      const c = mm && chats[mm[1]];
      if (c && mm[2] === 'messages') {
        seen.push([p + u.search, null]);
        const base = { agentId: mm[1], agentKind: 'claude', sendVia: c.sendVia, reason: c.reason };
        if (u.searchParams.has('before')) return json(200, { ...base, messages: c.older, cursor: null, hasMore: false });
        if (u.searchParams.has('after')) return json(200, { ...base, messages: [], cursor: u.searchParams.get('after'), hasMore: false, ...queue[mm[1]].shift() });
        return json(200, { ...base, messages: c.list, cursor: 'c1', hasMore: c.older.length > 0 });
      }
      if (c && mm[2] === 'send' && req.method() === 'POST') {
        seen.push([p, req.postDataJSON()]);
        if (mm[1] === 'a-vs') return json(409, { error: 'live_elsewhere', message: 'The Contexts extension did not answer.' });
        return json(200, { ok: true, via: c.sendVia });
      }
      return json(404, { error: 'not_found' });
    });
    const m = await ctx.newPage();
    m.on('pageerror', (e) => errors.push(e.message));
    m.on('console', (msg) => msg.type() === 'error' && !/Failed to load resource/.test(msg.text()) && errors.push(msg.text()));
    const polls = (id) => seen.filter(([q]) => q.startsWith(`/api/agents/${id}/messages`)).map(([q]) => q);
    try {
      await check('phone chat (mocked server): `after` polling appends and replaces an updated tool step in place', async () => {
        await m.goto(`http://127.0.0.1:${PORT}/?agent=a-live`);
        await m.waitForSelector('.c-step:has-text("npm test")');
        expect((await m.locator('.c-step .c-step-ok').count()) === 0, 'step done before its result');
        expect(polls('a-live')[0] === '/api/agents/a-live/messages?limit=150', `first request: ${polls('a-live')[0]}`);
        queue['a-live'].push({ messages: [tool('m300', 'ok', '12 passing'), msg('m400', 'assistant', 'All **12** pass.')], cursor: 'c2' });
        await m.waitForSelector('.c-assistant:has-text("All 12 pass.")', { timeout: 5000 });
        expect((await m.locator('.c-step').count()) === 1, `steps: ${await m.locator('.c-step').count()}`);
        expect((await m.locator('.c-step .c-step-ok').count()) === 1, 'the step was not updated');
        const order = await m.locator('.c-list > .c-user, .c-list > .c-assistant, .c-list > .c-step').evaluateAll((els) => els.map((e) => e.className.split(' ')[0]));
        expect(order.join(',') === 'c-user,c-assistant,c-step,c-assistant', `order: ${order}`);
        expect(polls('a-live').some((q) => q.endsWith('?after=c1')), `polls: ${polls('a-live')}`);
        expect((await m.locator('.m-title-sub').innerText()) === 'Open · web · background', 'header');
      });

      await check('phone chat (mocked server): Load earlier asks before=<first id>, prepends; the live cursor stays', async () => {
        await m.click('.c-earlier');
        await m.waitForFunction(() => document.querySelector('.c-user')?.innerText === 'An older question');
        expect(polls('a-live').includes('/api/agents/a-live/messages?before=m100&limit=100'), `polls: ${polls('a-live')}`);
        await m.waitForSelector('.c-earlier', { state: 'detached' });
        const n = polls('a-live').length;
        await wait(1700); // one more poll
        const after = polls('a-live').slice(n);
        expect(after.length && after.every((q) => q.endsWith('?after=c2')), `polls after the older page: ${after}`);
      });

      await check('phone chat (mocked server): Send posts {text, submit:true}; the pending bubble gives way to the transcript', async () => {
        await m.fill('.c-text', 'And the linter');
        await m.click('.c-send');
        await m.waitForSelector('.c-user.pending:has-text("And the linter")');
        await m.waitForFunction(() => !document.querySelector('.c-sending'));
        const sent = seen.filter(([q]) => q === '/api/agents/a-live/send').pop();
        expect(sent && JSON.stringify(sent[1]) === '{"text":"And the linter","submit":true}', `body: ${JSON.stringify(sent?.[1])}`);
        queue['a-live'].push({ messages: [msg('m500', 'user', 'And the linter')], cursor: 'c3' });
        await m.waitForSelector('.c-user:not(.pending):has-text("And the linter")', { timeout: 5000 });
        expect((await m.locator('.c-user.pending').count()) === 0, 'pending bubble left');
      });

      await check('phone chat (mocked server): reset:true replaces the whole list', async () => {
        queue['a-live'].push({ reset: true, messages: [msg('m900', 'user', 'Compacted'), msg('m901', 'assistant', 'Summary of the chat so far.')], cursor: 'c9' });
        await m.waitForSelector('.c-assistant:has-text("Summary of the chat so far.")', { timeout: 5000 });
        expect((await m.locator('.c-list > .c-user, .c-list > .c-assistant, .c-list > .c-step').count()) === 2, 'old messages kept after reset');
      });

      await check('phone chat (mocked server): read-only disables the composer with the reason; no Terminal', async () => {
        await m.goto(`http://127.0.0.1:${PORT}/?agent=a-ro`);
        await m.waitForSelector('.c-readonly:has-text("Terminal.app")');
        expect(await m.locator('.c-text').isDisabled(), 'textarea enabled');
        expect(await m.locator('.c-send').isDisabled(), 'Send enabled');
        expect(await m.locator('.c-kbd').isDisabled(), 'keys enabled');
        expect((await m.locator('.m-title-sub').innerText()).endsWith('· read-only'), 'header');
        expect(await m.locator('.m-seg-btn:has-text("Terminal")').isDisabled(), 'Terminal enabled for a chat that is not attachable');
      });

      await check('phone chat (mocked server): a send the server cannot deliver says so under the composer', async () => {
        await m.goto(`http://127.0.0.1:${PORT}/?agent=a-vs`);
        await m.waitForSelector('.c-assistant:has-text("Hi.")');
        expect((await m.locator('.m-title-sub').innerText()).endsWith('· open in VS Code'), 'header');
        await m.fill('.c-text', 'Are you there?');
        await m.click('.c-send');
        await m.waitForSelector('.c-error:has-text("This chat is open in a terminal Real can’t reach. Open it on the Mac.")');
        expect((await m.locator('.c-user.pending').count()) === 0, 'pending bubble left after the error');
        expect((await m.locator('.c-text').inputValue()) === 'Are you there?', 'the text was lost');
        await m.click('.c-error button');
        await m.waitForSelector('.c-error', { state: 'detached' });
      });
    } finally {
      await ctx.close();
    }
  }

  await check('PWA: sw.js, icons and the manifest are in dist and served from the site root', async () => {
    for (const f of ['sw.js', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest']) expect(existsSync(path.join(root, 'dist', f)), `dist/${f} missing`);
    const man = JSON.parse(readFileSync(path.join(root, 'dist', 'manifest.webmanifest'), 'utf8'));
    expect(man.id === './' && man.scope === './' && man.icons.some((i) => i.sizes === '512x512'), `manifest: ${JSON.stringify(man)}`);
    const res = await page.evaluate(async () => {
      const r = await fetch('./sw.js');
      return { status: r.status, type: r.headers.get('content-type'), text: await r.text() };
    });
    expect(res.status === 200 && /javascript/.test(res.type) && res.text.includes("addEventListener('push'"), `sw.js: ${res.status} ${res.type}`);
    expect(!res.text.includes("addEventListener('fetch'"), 'sw.js has a fetch handler');
    const head = await page.evaluate(() => [...document.querySelectorAll('link[rel="apple-touch-icon"], meta[name^="apple-mobile-web-app"]')].length);
    expect(head === 4, `apple-touch-icon / apple-mobile-web-app tags: ${head}`);
  });

  // ---------------------------------------------------------------- Orbit.app bridge (stubbed)
  const appBridge = () => {
    window.__posted = [];
    window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
  };
  const watch = (pg) => {
    pg.on('pageerror', (e) => errors.push(e.message));
    pg.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
  };
  const posted = (pg) => pg.evaluate(() => window.__posted.filter((m) => !['ready', 'layout', 'theme', 'feedback'].includes(m.type))); // what it says at the start
  const lastPosted = async (pg, n) => (await posted(pg)).slice(-n);

  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(appBridge);
    const a = await ctx.newPage();
    watch(a);
    try {
      await a.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);

      await check('app: opens on the main screen with the guide (no browser-only key note)', async () => {
        await a.waitForSelector('.home .welcome-guide .guide-demo');
        expect(!(await a.locator('.welcome-guide .guide-note').count()), 'the browser key note shows in the app');
        await a.click('.home .watermark-row:has-text("Map")');
      });
      await a.waitForSelector('.map-canvas canvas');
      await a.waitForFunction(() => window.__orbitMap && !window.__orbitMap.busy(), null, { timeout: 4000 });

      await check('app: registers window.orbitApp and posts ready after boot', async () => {
        await a.waitForFunction(() => window.__posted.some((m) => m.type === 'ready'));
        const api = await a.evaluate(() => Object.keys(window.orbitApp || {}).sort().join(','));
        expect(api === 'appIcon,dropFiles,folderPicked,openAgent,openFeedback,openMap,openNote,openPalette,openSettings,openShareLink,openSuggestion,paletteShortcut,problemReportUrl,saveAll,selectSpace,spaceEvent,spaceWindowAdded,switchLayout,updateState,zoomChanged', `orbitApp: ${api}`);
      });

      await check('app: Spaces switch in place (no Space windows)', async () => {
        await a.click('.ab-space[data-space="research"]');
        await a.waitForSelector('.space-view .pane-title:has-text("Research")');
        expect((await a.locator('.crumb-window, .ab-home, .home-view').count()) === 0, 'Space-window controls still shown');
        const p = await posted(a);
        expect(p.length === 0, `bridge messages: ${JSON.stringify(p)}`);
        await a.click('.ab-space[data-space="northwind"]');
        await a.waitForSelector('.space-view .pane-title:has-text("Northwind")');
      });

      await check('app: Enter posts enterSpace; spaceEvent drives the spinner and the toast', async () => {
        await a.click('.sw-enter');
        const [m] = await lastPosted(a, 1);
        expect(m && m.type === 'enterSpace' && m.spaceId === 'northwind', `posted: ${JSON.stringify(m)}`);
        await a.waitForSelector('.space-view .pane-title-busy');
        await a.waitForSelector('.ml-space[data-rid="S:northwind"] .ml-win.busy');
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'northwind', phase: 'entering', message: 'Creating a desktop' }));
        await a.waitForSelector('.toast:has-text("Entering Northwind") .spinner');
        await a.waitForSelector('.space-windows .sw-state:has-text("Creating a desktop")');
        expect(await a.locator('.sw-enter').isDisabled(), 'Enter enabled while entering');
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'northwind', phase: 'entered', message: 'Chrome 3 · VS Code' }));
        await a.waitForSelector('.toast:has-text("Entered Northwind")');
        await a.waitForSelector('.space-view .pane-title-busy', { state: 'detached' });
        expect((await a.locator('.toast:has-text("Entering Northwind")').count()) === 0, 'the progress toast was not replaced');
        const calls = await a.evaluate(() => (globalThis.__orbitFixtureCalls || []).filter((c) => c.includes('/windows/')));
        expect(calls.length === 0, `the app called the windows API itself: ${calls}`);
      });

      await check('app: Enter without Accessibility: the message stays, its button opens the settings; the own-desktops button moves', async () => {
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'northwind', phase: 'entered', message: 'Opened VS Code atlas.', action: 'accessibility' }));
        await a.click('.toast:has-text("Entered Northwind") .btn:has-text("Open Accessibility Settings")');
        let [m] = await lastPosted(a, 1);
        expect(m && m.type === 'grantAccessibility', `posted: ${JSON.stringify(m)}`);
        await a.waitForTimeout(7500); // longer than an ordinary message
        expect((await a.locator('.toast:has-text("Opened VS Code atlas.")').count()) === 1, 'the message went away by itself');
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'northwind', phase: 'entered', message: 'They share a desktop.', action: 'ownDesktops' }));
        await a.click('.toast:has-text("They share a desktop.") .btn:has-text("Move to Its Own Desktops")');
        [m] = await lastPosted(a, 1);
        expect(m && m.type === 'moveSpaceToDesktops' && m.spaceId === 'northwind', `posted: ${JSON.stringify(m)}`);
      });

      await check('app: a window row shows the window; Remove from Space and the Undo of an added window post to the app', async () => {
        await a.click('.row-win:has-text("ledger")');
        let [m] = await lastPosted(a, 1);
        expect(m && m.type === 'showSpaceWindow' && m.spaceId === 'northwind' && m.desktop === 3 && m.wid === 4106, `posted: ${JSON.stringify(m)}`);
        await a.click('.row-desk:has-text("Desktop 1")', { button: 'right' });
        await a.click('.cm-item:has-text("Go to Desktop 1")');
        [m] = await lastPosted(a, 1);
        expect(m && m.type === 'showSpaceWindow' && m.desktop === 1 && !m.wid, `posted: ${JSON.stringify(m)}`);
        await a.click('.row-win:has-text("agent-evals")', { button: 'right' });
        await a.click('.cm-item:has-text("Remove from Space")');
        [m] = await lastPosted(a, 1);
        expect(m && m.type === 'removeSpaceWindow' && m.wid === 4107, `posted: ${JSON.stringify(m)}`);
        await a.waitForSelector('.toast:has-text("agent-evals is no longer in Northwind")');
        await a.evaluate(() => window.orbitApp.spaceWindowAdded({ spaceId: 'northwind', wid: 4200, title: 'notes', app: 'com.apple.finder' }));
        await a.click('.toast:has-text("notes is now in Northwind") .btn:has-text("Undo")');
        [m] = await lastPosted(a, 1);
        expect(m && m.type === 'removeSpaceWindow' && m.spaceId === 'northwind' && m.wid === 4200, `posted: ${JSON.stringify(m)}`);
      });

      await check('app: Close posts closeSpace', async () => {
        await a.click('.sw-close');
        const [m] = await lastPosted(a, 1);
        expect(m && m.type === 'closeSpace' && m.spaceId === 'northwind', `posted: ${JSON.stringify(m)}`);
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'northwind', phase: 'closed', message: '' }));
        await a.waitForSelector('.toast:has-text("Closed Northwind")');
      });

      await check('app: the Map label shows window state; Enter, and Close in its menu, post to the app', async () => {
        await a.waitForSelector('.ml-space[data-rid="S:northwind"] .ml-win.open');
        await a.waitForSelector('.ml-space[data-rid="S:personal"] .ml-win.closed');
        expect((await a.locator('.ml-space[data-rid="S:personal"] .ml-close').count()) === 0, 'Close shown for a closed Space');
        await a.click('.ml-space[data-rid="S:personal"] .ml-enter');
        let [m] = await lastPosted(a, 1);
        expect(m && m.type === 'enterSpace' && m.spaceId === 'personal', `posted: ${JSON.stringify(m)}`);
        expect(!(await a.locator('.map-crumbs').innerText()).includes('Personal'), 'Enter also zoomed the Map');
        // progress the app reports for a Space entered from the menu bar shows on the Map too
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'research', phase: 'entering', message: 'Creating a desktop' }));
        await a.waitForSelector('.ml-space[data-rid="S:research"] .ml-win.busy .spinner');
        expect(await a.locator('.ml-space[data-rid="S:research"] .ml-enter').isDisabled(), 'Map Enter enabled while entering');
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'research', phase: 'failed', message: 'Accessibility is off' }));
        await a.waitForSelector('.ml-space[data-rid="S:research"] .ml-win.failed');
        await a.waitForSelector('.toast:has-text("Could not enter Research")');
        await a.click('.ml-space[data-rid="S:northwind"] .ml-title', { button: 'right' });
        await a.click('.cm-item:has-text("Close Space")');
        [m] = await lastPosted(a, 1);
        expect(m && m.type === 'closeSpace' && m.spaceId === 'northwind', `posted: ${JSON.stringify(m)}`);
        await a.evaluate(() => window.orbitApp.spaceEvent({ spaceId: 'northwind', phase: 'closed' }));
      });

      await check('app: orbitApp.openAgent with a draft opens the tab and types the draft (no Enter)', async () => {
        const id = await a.evaluate(() => window.__orbitMap.idOf('atlas-evals'));
        await a.evaluate((i) => window.orbitApp.openAgent(i, { draft: 'check the eval diff first' }), id);
        await a.waitForSelector('.tab.active:has-text("atlas-evals")');
        await a.waitForFunction(() => document.querySelector('.group .xterm-rows')?.textContent.includes('check the eval diff first'), null, { timeout: 6000 });
        await wait(500);
        const t = await a.evaluate(() => document.querySelector('.group .xterm-rows').textContent);
        expect(!t.includes('Got it. In a live session'), 'the draft was submitted');
      });

      await check('app: orbitApp.selectSpace, openMap and openPalette', async () => {
        await a.evaluate(() => window.orbitApp.selectSpace('research'));
        await a.waitForSelector('.space-view .pane-title:has-text("Research")');
        await a.evaluate(() => window.orbitApp.openMap('personal'));
        await a.waitForSelector('.tab.active:has-text("Map")');
        await a.waitForFunction(() => document.querySelector('.map-crumbs')?.innerText.includes('Personal'), null, { timeout: 4000 });
        await a.evaluate(() => window.orbitApp.openPalette());
        await a.waitForSelector('.palette:not(.panel) .pal-input');
        await a.keyboard.press('Escape');
        await a.waitForSelector('.palette', { state: 'detached' });
      });

      await check('app: orbitApp.openSettings; zoom buttons post zoom; zoomChanged shows the level and the HUD', async () => {
        await a.evaluate(() => window.orbitApp.zoomChanged(1, { announce: false }));
        await a.evaluate(() => window.orbitApp.openSettings());
        await a.waitForSelector('.tab.active:has-text("Settings")');
        await a.waitForSelector('[data-setting="zoom"] .sp-zoom-value:has-text("100%")');
        expect(!(await a.locator('.zoom-hud').count()), 'HUD shown without announce');
        await a.click('[data-setting="zoom"] button[aria-label="Zoom in"]');
        await a.click('[data-setting="zoom"] button[aria-label="Zoom out"]');
        const zooms = (await posted(a)).filter((m) => m.type === 'zoom').map((m) => m.action).join();
        expect(zooms === 'in,out', `posted zoom: ${zooms}`);
        await a.evaluate(() => window.orbitApp.zoomChanged(1.1, { announce: true }));
        await a.waitForSelector('[data-setting="zoom"] .sp-zoom-value:has-text("110%")');
        await a.waitForSelector('.zoom-hud:has-text("110%")');
        await a.waitForSelector('[data-setting="zoom"].modified');
        await a.waitForSelector('.zoom-hud', { state: 'detached', timeout: 3000 });
        await a.click('[data-setting="zoom"] .sp-reset');
        expect((await lastPosted(a, 1))[0]?.action === 'reset', 'reset did not post zoom reset');
        await a.waitForSelector('[data-setting="notify"] a[href^="x-apple.systempreferences:"]');
        expect(!(await a.locator('[data-setting="desktopNotify"]').count()), 'the browser notification toggle shows in the app');
      });

      await check('app: Settings → the palette shortcut over any app: a click records the next keys (page.keyboard), Esc cancels, Turn Off, Reset, the app\'s answer and its refusals', async () => {
        const row = '[data-setting="key:Palette from any app"]';
        const key = `${row} .sp-shortcut-key`;
        const shortcutPosts = async () => (await posted(a)).filter((m) => m.type === 'paletteShortcut');
        await a.waitForSelector(`${row} .sp-shortcut-key kbd:has-text("Space")`); // ⌥Space until the app answers
        expect(!(await a.locator(`${row}.modified`).count()), 'the default shows as changed');
        await a.click(key);
        await a.waitForSelector(`${key}.recording:has-text("Type a shortcut…")`);
        expect(await a.evaluate(() => document.activeElement?.classList.contains('sp-shortcut-key')), 'the recording button has no focus');
        await a.keyboard.press('Escape');
        await a.waitForSelector(`${key}:not(.recording) kbd:has-text("Space")`);
        expect(!(await shortcutPosts()).length, 'Esc posted a change');
        expect(await a.locator('.tab.active:has-text("Settings")').count(), 'Esc closed Settings');

        await a.click(key);
        await a.keyboard.down('Shift'); // a modifier alone waits for the key
        await a.keyboard.up('Shift');
        await a.waitForSelector(`${key}.recording`);
        await a.keyboard.press('Alt+Meta+KeyP');
        let [m] = await shortcutPosts();
        expect(JSON.stringify(m) === '{"type":"paletteShortcut","action":"set","code":"KeyP","meta":true,"alt":true,"ctrl":false,"shift":false}', `posted: ${JSON.stringify(m)}`);
        await a.evaluate(() => window.orbitApp.paletteShortcut({ name: '⌥⌘P', state: 'registered' }));
        await a.waitForSelector(`${row}.modified .sp-shortcut-key:not(.recording)`);
        const keys = await a.locator(`${key} kbd`).allInnerTexts();
        expect(keys.join(' ') === '⌥ ⌘ P', `keys: ${keys}`);
        expect((await a.getAttribute(`${row} .sp-reset`, 'title')) === 'Reset to ⌥Space', 'the reset button does not name ⌥Space');

        // ⌘K while recording is the shortcut asked for, not the in-window palette; the app's refusal shows under the row
        await a.click(key);
        await a.keyboard.press('Meta+KeyK');
        expect(!(await a.locator('.palette').count()), '⌘K opened the palette while recording');
        [m] = (await shortcutPosts()).slice(-1);
        expect(m.code === 'KeyK' && m.meta && !m.alt, `posted: ${JSON.stringify(m)}`);
        await a.evaluate(() => window.orbitApp.paletteShortcut({ name: '⌥⌘P', state: 'registered', message: 'Every app uses ⌘K. Pick another.' }));
        await a.waitForSelector(`${row} .sp-warn:has-text("Every app uses ⌘K. Pick another.")`);
        // ⌥Space by keyboard: recorded once, Space does not click the button into recording again
        await a.click(key);
        await a.waitForSelector(`${row} .sp-warn`, { state: 'detached' }); // the refusal goes while recording
        await a.keyboard.press('Alt+Space');
        [m] = (await shortcutPosts()).slice(-1);
        expect(m.code === 'Space' && m.alt && !m.meta, `posted: ${JSON.stringify(m)}`);
        await wait(100);
        expect(!(await a.locator(`${key}.recording`).count()), 'Space started recording again');
        await a.evaluate(() => window.orbitApp.paletteShortcut({ name: '⌥⌘P', state: 'registered', message: 'Another app uses ⌥Space. Pick another.' }));
        await a.waitForSelector(`${row} .sp-warn:has-text("Another app uses ⌥Space. Pick another.")`);

        await a.click(`${row} button:has-text("Turn Off")`);
        [m] = (await shortcutPosts()).slice(-1);
        expect(m.action === 'off', `posted: ${JSON.stringify(m)}`);
        await a.evaluate(() => window.orbitApp.paletteShortcut({ state: 'off' }));
        await a.waitForSelector(`${row}.modified .sp-shortcut-key.off:has-text("Off")`);
        expect(!(await a.locator(`${row} button:has-text("Turn Off")`).count()), 'Turn Off shows while off');
        await a.click(`${row} .sp-reset`);
        [m] = (await shortcutPosts()).slice(-1);
        expect(m.action === 'reset', `posted: ${JSON.stringify(m)}`);
        await a.evaluate(() => window.orbitApp.paletteShortcut({ name: '⌥Space', state: 'taken', message: 'Another app uses ⌥Space. Pick another.' }));
        await a.waitForSelector(`${row}:not(.modified) .sp-warn:has-text("Another app uses ⌥Space")`);
        await a.evaluate(() => window.orbitApp.paletteShortcut({ name: '⌥Space', state: 'registered' }));
        await a.waitForSelector(`${row} .sp-warn`, { state: 'detached' });
      });

      await check('app: View → Mobile Layout (orbitApp.switchLayout) goes there and back; the page tells the menu its layout, and that a narrow window has no other', async () => {
        const last = async () => a.evaluate(() => JSON.stringify(window.__posted.filter((m) => m.type === 'layout').pop()));
        expect((await last()) === '{"type":"layout","mobile":false,"narrow":false}', `at first: ${await last()}`);
        await a.evaluate(() => window.orbitApp.switchLayout());
        await a.waitForSelector('.app.simple:not(.narrow)');
        expect((await last()) === '{"type":"layout","mobile":true,"narrow":false}', `after the menu: ${await last()}`);
        expect((await a.locator('.layout-switch').getAttribute('aria-checked')) === 'true', 'the switch in the title bar does not follow the menu');
        await a.evaluate(() => window.orbitApp.switchLayout());
        await a.waitForSelector('.sidebar');
        const was = a.viewportSize();
        await a.setViewportSize({ width: 600, height: was.height });
        await a.waitForSelector('.app.simple.narrow');
        expect((await last()) === '{"type":"layout","mobile":true,"narrow":true}', `narrow: ${await last()}`);
        await a.setViewportSize(was);
        await a.waitForSelector('.sidebar');
      });
    } finally {
      await ctx.close();
    }
  }

  // ---------------------------------------------------------------- palette panel page (/?palette=1)
  {
    const ctx = await browser.newContext({ viewport: { width: 680, height: 440 }, colorScheme: 'dark' });
    await ctx.addInitScript(appBridge);
    const p = await ctx.newPage();
    watch(p);
    const input = () => p.evaluate(() => ({ value: document.querySelector('.pal-input').value, focused: document.activeElement?.classList.contains('pal-input') }));
    const routed = async (text) => {
      await p.fill('.pal-input', '');
      await p.keyboard.type(text);
      await p.waitForSelector('.pal-item.route.top');
      await p.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?palette=1&fixtures=1`);
      await p.waitForSelector('.palette.panel .pal-input:not([disabled])');

      await check('palette page: only the card, transparent page, input focused, ready posted', async () => {
        for (const sel of ['.activity-bar', '.sidebar', '.tabs', '.statusbar', '.titlebar']) expect((await p.locator(sel).count()) === 0, `${sel} shown`);
        const bg = await p.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]);
        expect(bg.every((c) => c === 'rgba(0, 0, 0, 0)'), `page background: ${bg}`);
        const box = await p.locator('.palette.panel').boundingBox();
        expect(box.width === 680 && box.height === 440, `card ${box.width}x${box.height}`);
        await p.waitForFunction(() => document.activeElement?.classList.contains('pal-input'));
        await p.waitForFunction(() => window.__posted.some((m) => m.type === 'ready' && m.page === 'palette'));
        await p.waitForSelector('.pal-section-title:has-text("Spaces")');
      });

      await check('palette page: Esc posts closePalette', async () => {
        await p.keyboard.type('abc');
        await p.keyboard.press('Escape');
        const [m] = await lastPosted(p, 1);
        expect(m && m.type === 'closePalette', `posted: ${JSON.stringify(m)}`);
        await p.waitForFunction(() => document.querySelector('.pal-input').value === '');
      });

      await check('palette page: Enter on a suggestion posts openAgent with the draft, then closePalette', async () => {
        const text = 'fix the flaky sort test on ledger';
        await routed(text);
        await p.keyboard.press('Enter');
        const [o, c] = await lastPosted(p, 2);
        expect(o && o.type === 'openAgent' && typeof o.agentId === 'string' && o.agentId && o.draft === text, `posted: ${JSON.stringify(o)}`);
        expect(c && c.type === 'closePalette', `then: ${JSON.stringify(c)}`);
      });

      await check('palette page: "new chat" in a signed-out Space says so inline (no dialog, no openAgent)', async () => {
        // fixtures: Northwind (the selected Space) has its own account, signed out → POST /api/agents answers 401
        const text = 'write a haiku about databases';
        const before = (await posted(p)).length;
        await p.fill('.pal-input', '');
        await p.keyboard.type(text);
        await p.waitForSelector('.pal-item.route.top:has-text("New chat")');
        await p.keyboard.press('Enter');
        await p.waitForSelector('.pal-status-error:has-text("not signed in")', { timeout: 4000 });
        expect((await posted(p)).length === before, `posted: ${JSON.stringify((await posted(p)).slice(before))}`);
        expect((await p.locator('.sign-in').count()) === 0, 'sign-in dialog on the palette page');
        // a signed-in Space creates the chat (the panel uses the main window's selected Space)
        await p.evaluate(() => localStorage.setItem('orbit.selectedSpace', '"research"'));
        await p.reload();
        await p.waitForSelector('.palette.panel .pal-input:not([disabled])');
      });

      await check('palette page: Enter on "new chat" creates it through the API, then posts openAgent', async () => {
        const text = 'write a haiku about databases';
        await p.fill('.pal-input', '');
        await p.keyboard.type(text);
        await p.waitForSelector('.pal-item.route.top:has-text("New chat")');
        await p.keyboard.press('Enter');
        await p.waitForFunction(() => window.__posted.filter((m) => m.type === 'openAgent').length === 1, null, { timeout: 4000 });
        const [o, c] = await lastPosted(p, 2);
        expect(o.type === 'openAgent' && o.agentId && o.draft === text, `posted: ${JSON.stringify(o)}`);
        expect(c && c.type === 'closePalette', `then: ${JSON.stringify(c)}`);
        const calls = await p.evaluate(() => globalThis.__orbitFixtureCalls || []);
        expect(calls.includes('POST /api/agents'), `calls: ${calls}`);
      });

      await check('palette page: Cmd+Enter sends through the API, shows "Sent to X ✓", then closes', async () => {
        await routed('profile the ledger table render again');
        const before = (await posted(p)).length;
        await p.keyboard.press('Meta+Enter');
        await p.waitForSelector('.pal-status-ok:has-text("Sent to")');
        expect((await p.locator('.pal-status-ok').innerText()).includes('✓'), 'no check mark');
        await p.waitForFunction((n) => window.__posted.filter((m) => m.type !== 'ready').length > n, before, { timeout: 3000 });
        const after = (await posted(p)).slice(before);
        expect(after.length === 1 && after[0].type === 'closePalette', `posted: ${JSON.stringify(after)}`);
        const calls = await p.evaluate(() => globalThis.__orbitFixtureCalls || []);
        expect(calls.some((x) => /^POST \/api\/agents\/[^/]+\/send$/.test(x)), `calls: ${calls}`);
      });

      await check('palette page: a Space suggestion posts enterSpace', async () => {
        await p.fill('.pal-input', 'Personal');
        await p.click('.pal-item:has-text("Personal"):has-text("Space")');
        const [e, c] = await lastPosted(p, 2);
        expect(e && e.type === 'enterSpace' && e.spaceId === 'personal', `posted: ${JSON.stringify(e)}`);
        expect(c && c.type === 'closePalette', `then: ${JSON.stringify(c)}`);
      });

      await check('palette page: shown again = cleared and focused (orbitApp.openPalette, focus)', async () => {
        await p.fill('.pal-input', 'half-typed request');
        await p.evaluate(() => window.orbitApp.openPalette());
        await p.waitForFunction(() => document.querySelector('.pal-input').value === '');
        expect((await input()).focused, 'input not focused after openPalette');
        await p.fill('.pal-input', 'another half-typed request');
        await p.evaluate(() => window.dispatchEvent(new Event('blur')));
        await wait(450);
        await p.evaluate(() => window.dispatchEvent(new Event('focus')));
        await p.waitForFunction(() => document.querySelector('.pal-input').value === '');
        expect((await input()).focused, 'input not focused after focus');
      });
    } finally {
      await ctx.close();
    }
  }

  const sharing = async (who, opts = {}) => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'], ...opts });
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(`sharing: ${e.message}`));
    await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${who ? `&people=${who}` : ''}`);
    return { p, done: () => c.close(), asked: () => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /share|people/.test(r.path) && !/keys$/.test(r.path)).map((r) => `${r.method} ${r.path.replace(/[0-9a-f-]{36}/, 'ID')} ${JSON.stringify(r.body)}`)) };
  };
  const shareOf = async (p) => {
    await p.click('.row-agent:has-text("atlas-ui-polish")', { button: 'right' });
    await p.click('.cm-item:has-text("Share…")');
    await p.waitForSelector('.modal.sh [data-people]');
  };
  await check('sharing: off on the server, there is nothing of it: no Share…, no Open Invitation…, no Sharing…', async () => {
    const { p, done } = await sharing(null);
    await p.click('.row-agent:has-text("atlas-ui-polish")', { button: 'right' });
    const chat = await p.locator('.context-menu').innerText();
    await p.keyboard.press('Escape');
    await p.click('.space-menu-btn');
    const space = await p.locator('.context-menu').innerText();
    expect(/Branch…/.test(chat) && !/Share…/.test(chat) && !/Invitation|Sharing/.test(space), `${chat} ${space}`);
    await done();
  });
  await check('sharing: with people on there is one Share in a chat: not the copy through Git too; a copy someone sent still opens from Home', async () => {
    const words = async (who) => {
      const { p, done } = await sharing(who);
      await p.waitForSelector('.home-grid, .home-section');
      const home = await p.locator('text=Open shared chat…').count();
      await p.click('.row-agent:has-text("atlas-ui-polish")', { button: 'right' });
      const menu = (await p.locator('.context-menu').innerText()).split('\n').filter((x) => /share/i.test(x));
      await done();
      return `${home} ${menu.join(',')}`;
    };
    expect((await words('maya')) === '1 Share…' && (await words(null)) === '1 Share from Here…', `${await words('maya')} | ${await words(null)}`);
  });
  await check('sharing: the first time asks for a name, then copies an invitation for this chat; the name is not asked again', async () => {
    const { p, done, asked } = await sharing('first');
    await shareOf(p);
    expect(/messages you undo with \/rewind/.test(await p.locator('.sh-hint').innerText()), 'nothing about /rewind');
    await p.click('.btn:has-text("Copy Invitation")');
    await p.waitForSelector('.sh-row:has-text("Your name") [role="alert"]:has-text("Write it first")');
    expect(await p.evaluate(() => document.activeElement?.getAttribute('aria-invalid')) === 'true', 'the keyboard is not in the name');
    expect(!(await asked()).length, 'something was made without a name');
    await p.keyboard.type('Maya');
    await p.click('.sh-row:has-text("Only what comes from now on")');
    await p.click('.btn:has-text("Copy Invitation")');
    await p.waitForSelector('.sh-row:has-text("Not used yet")');
    const got = await asked();
    expect(got[0] === 'POST /api/people/invite {"name":"Maya"}' && /^POST \/api\/agents\/ID\/share \{"range":"now","hide":\[\],"person":"invite-0/.test(got[1]), got.join(' | '));
    expect(/#join=v1\./.test(await p.evaluate(() => navigator.clipboard.readText())), 'the link is not in the clipboard');
    await p.click('.modal.sh [aria-label="Close"], .modal.sh [title="Close"]');
    expect(/Invitation/.test(await p.locator('.share-chip').innerText().catch(() => '')) || await p.locator('.share-mark').count(), 'no mark that it is shared');
    await shareOf(p);
    expect(!(await p.locator('.sh-row:has-text("Your name")').count()), 'the name is asked again');
    await done();
  });
  await check('sharing: a person sees it and is taken out; what looks like a key is listed, more can be hidden; Stop Sharing with two', async () => {
    const { p, done, asked } = await sharing('maya');
    await shareOf(p);
    await p.click('.sh-keys .link');
    expect(/ATLAS_TOKEN=••••/.test(await p.locator('.sh-found').innerText()), 'the keys are not listed');
    await p.fill('.sh-found .input', 'bluebird');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.sh-keys:has-text("3 values")');
    await p.click('.sh-row:has-text("Ben") .btn');
    await p.waitForSelector('.sh-row:has-text("Ben"):has-text("Watching now")');
    expect(!(await p.locator('.btn:has-text("Stop Sharing")').count()), 'Stop Sharing with one person repeats Remove');
    await p.click('.sh-row:has-text("Chloe") .btn');
    await p.waitForSelector('.btn:has-text("Stop Sharing")');
    expect((await asked()).some((r) => /"hide":\["bluebird"\],"person":"person-ben-1"/.test(r)), (await asked()).join(' | '));
    await p.click('.sh-row:has-text("Ben") .btn');
    await p.waitForSelector('.sh-row:has-text("Ben") .btn:text-is("Share")');
    await p.click('.sh-row:has-text("Chloe") .btn');
    await p.waitForSelector('.sh-label:has-text("They see")'); // nobody left: as before sharing
    expect(!(await p.locator('.share-mark').count()), 'the mark stays');
    await done();
  });
  await check('sharing: a Space closed to it says so and shares nothing', async () => {
    const { p, done } = await sharing('maya');
    await p.click('.space-menu-btn');
    await p.click('.cm-item:has-text("Sharing…")');
    await p.click('.quick-pick >> text=Not allowed');
    await p.waitForFunction(() => (globalThis.__orbitFixtureCalls || []).some((c) => c.startsWith('PUT /api/share-policy/')));
    await p.click('.row-agent:has-text("atlas-ui-polish")', { button: 'right' });
    await p.click('.cm-item:has-text("Share…")');
    await p.waitForSelector('.sh-note:has-text("Sharing is off in this Space")');
    expect(!(await p.locator('.modal.sh .btn').count()), 'there is a button');
    await done();
  });
  await check('sharing: a guest opens an invitation, the chat opens live: whose it is, no field to write in, new messages come, offline says whose computer', async () => {
    const { p, done } = await sharing('invited');
    await p.click('.space-menu-btn');
    await p.click('.cm-item:has-text("Open Invitation…")');
    await p.fill('.modal.sh .input', 'https://real-relay.example/#join=v1.abc');
    await p.waitForSelector('text=This is not a whole invitation link yet.');
    await p.fill('.modal.sh .input', `https://real-relay.example/#join=v1.${'D'.repeat(22)}.${'K'.repeat(43)}.${'S'.repeat(22)}`);
    await p.waitForSelector('h3:has-text("Maya shares a chat with you")');
    await p.keyboard.type('Ben');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.tab.active:has-text("atlas-ui-polish")');
    await p.waitForSelector('.sc-owner:has-text("Maya")');
    await p.waitForTimeout(500);
    expect(!(await p.locator('.toast').count()), 'the chat is open and also told in a toast');
    expect(/Maya’s chat · Working/.test(await p.locator('.sc-head').innerText()), 'the header');
    expect(!(await p.locator('.sc textarea, .sc input, .sc .c-composer').count()), 'a guest can write');
    await p.waitForSelector('.row-shared.active');
    await p.evaluate(() => __orbitShare.say({ role: 'agent', text: 'A new message comes by itself' }));
    await p.waitForSelector('.sc .c-assistant:has-text("A new message comes by itself")');
    await p.evaluate(() => __orbitShare.set({ state: 'owner_offline' }));
    await p.waitForSelector('.sc-foot:has-text("Maya’s computer is offline since")');
    await p.evaluate(() => __orbitShare.set({ state: 'you_offline' }));
    await p.waitForSelector('.sc-foot:has-text("Your computer is offline since")');
    await p.evaluate(() => __orbitShare.set({ state: 'live' }));
    await p.waitForSelector('.sc-foot', { state: 'detached' });
    await done();
  });
  await check('sharing: a second chat is told once and opens from the toast; Mute, Move to Space…, Leave Chat; one that ended says so', async () => {
    const { p, done, asked } = await sharing('guest');
    await p.waitForSelector('.row-shared');
    expect(!(await p.locator('.toast').count()), 'a toast for a chat that was there');
    await p.evaluate(() => __orbitShare.add('atlas-context-window', 'open'));
    await p.click('.toast:has-text("Maya shares a chat with you") .toast-body');
    await p.waitForSelector('.tab.active:has-text("atlas-context-window")');
    await p.click('.row-shared:has-text("atlas-context-window")', { button: 'right' });
    await p.click('.cm-item:has-text("Move to Space…")');
    await p.click('.quick-pick >> text=Research');
    await p.waitForSelector('.row-shared:has-text("atlas-context-window")', { state: 'detached' });
    await p.click('.row-shared:has-text("atlas-ui-polish")');
    await p.waitForSelector('.sc-owner');
    await p.click('.row-shared', { button: 'right' });
    await p.click('.cm-item:has-text("Leave Chat")');
    await p.waitForSelector('.row-shared', { state: 'detached' });
    expect((await asked()).some((r) => /leave/.test(r)) && !(await p.locator('.tab:has-text("atlas-ui-polish")').count()), 'its tab stays');
    await p.click('.tab:has-text("atlas-context-window")');
    await p.waitForSelector('.sc-owner');
    await p.evaluate(() => __orbitShare.end('atlas-context-window'));
    await p.waitForSelector('text=This chat is no longer shared with you.');
    await done();
  });
  await check('sharing on the phone at 360 px: the list, the chat, its menu, the Share sheet; nothing is wider than the screen', async () => {
    const small = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
    const wide = (p) => p.evaluate(() => [...document.querySelectorAll('.sc *, .modal.sh, .modal.sh *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.c-step-title, .c-step-row')).map((e) => e.className));
    const g = await sharing('guest', small);
    await g.p.click('[data-group="shared"] .m-row');
    await g.p.waitForSelector('.m-shared .sc-owner');
    expect(!(await g.p.locator('.m-shared textarea').count()), 'a guest can write');
    expect(!(await wide(g.p)).length, `${await wide(g.p)}`);
    await g.p.click('.m-shared [aria-label="Actions"]');
    expect(/Leave Chat/.test(await g.p.locator('.context-menu').innerText()), 'no menu');
    await g.p.keyboard.press('Escape');
    await g.p.click('.m-shared [data-back]');
    await g.p.waitForSelector('.m-home');
    await g.done();
    const o = await sharing('maya', small);
    await o.p.click('.m-row:has-text("atlas-ui-polish")');
    await o.p.click('.m-chat-more');
    await o.p.click('.cm-item:has-text("Share…")');
    await o.p.waitForSelector('.modal.sh [data-people]');
    expect(!(await wide(o.p)).length, `${await wide(o.p)}`);
    await o.p.click('.sh-row:has-text("Ben") .btn');
    await o.p.waitForSelector('.sh-row:has-text("Watching now")');
    await o.p.click('.sh-done');
    await o.p.waitForSelector('.modal.sh', { state: 'detached' });
    await o.done();
  });

  await check('Computers: another computer\'s Space is labelled, Settings adds, renames and removes computers, its chats get no VS Code', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&machines=1`);
      const lab = p.locator('.ab-space[data-space="lab~Hm7kQ2xa"]');
      await lab.waitFor();
      // the machine's name comes with GET /api/machines, a moment after the Spaces
      await p.waitForFunction(() => /Lab · Homelab/.test(document.querySelector('.ab-space[data-space="lab~Hm7kQ2xa"]')?.title || ''), null, { timeout: 4000 }).catch(() => {});
      expect(/Lab · Homelab/.test(await lab.getAttribute('title')), `activity bar title: ${await lab.getAttribute('title')}`);
      await lab.click();
      await p.waitForSelector('.pane-title-machine:text-is("Homelab")');
      // its chats: no Open in VS Code; a chat of this Mac has it
      await p.click('.row-agent:has-text("nightly-import")', { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Branch…")');
      expect((await p.locator('.cm-item:has-text("Open in VS Code")').count()) === 0, 'a chat of another machine offers VS Code');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+,');
      await p.waitForSelector('.sp-section[data-id="machines"] [data-setting^="machine:"]:has-text("Homelab")');
      expect(/Online/.test(await p.locator('[data-setting^="machine:"]').first().innerText()), 'Homelab is not shown online');
      // Add Computer… → Paste a link: a text that is no link → the error in the dialog; a pair link → the computer
      await p.click('.mc-add');
      await p.click('.cs-dialog .cs-paste');
      await p.waitForSelector('#cs-link:focus');
      await p.keyboard.type('hello');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.cs-dialog .ns-error:has-text("Paste the whole link")');
      await p.fill('#cs-link', '');
      await p.keyboard.type('https://relay.example/#pair=v1.abc');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.cs-dialog', { state: 'detached' });
      await p.waitForSelector('[data-setting^="machine:"]:has-text("Build box")');
      expect(/Offline, last seen 5m ago/.test(await p.locator('[data-setting^="machine:"]:has-text("Build box")').innerText()), 'Build box status');
      // Rename… in place
      await p.click('[data-setting^="machine:"]:has-text("Homelab") button:has-text("Rename…")');
      await p.keyboard.press('Meta+a');
      await p.keyboard.type('Lab box');
      await p.keyboard.press('Enter');
      await p.waitForSelector('[data-setting^="machine:"]:has-text("Lab box")');
      await p.waitForSelector('.pane-title-machine:text-is("Lab box")');
      // Remove: a second click confirms; its Space leaves
      const remove = p.locator('[data-setting^="machine:"]:has-text("Lab box") button:has-text("Remove")');
      await remove.click();
      await p.click('[data-setting^="machine:"]:has-text("Lab box") button:has-text("Click again to remove")');
      await p.waitForSelector('[data-setting^="machine:"]:has-text("Lab box")', { state: 'detached' });
      await p.waitForSelector('.ab-space[data-space="lab~Hm7kQ2xa"]', { state: 'detached' });
    } finally {
      await ctx.close();
    }
  });

  await check('Home: a Space card\'s latest chat stays one line (a long Cyrillic name, a many-line prompt, a narrow window)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 800 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const row = p.locator('.hs-card .hs-latest').first();
      await row.waitFor();
      const one = await row.evaluate((el) => el.getBoundingClientRect().height);
      // what a prompt with line breaks renders to (messagePreview keeps them as <br>)
      await row.evaluate((el) => {
        el.querySelector('.hs-latest-name').textContent = 'Настрой develop и main ветки в одном репозитории';
        el.querySelector('.hs-latest-text').innerHTML = '<span>не понял<br>\nу меня пусть какой<br>\n/home/dev/work/real-app/ а что внутри?</span>';
      });
      const h = await row.evaluate((el) => el.getBoundingClientRect().height);
      const cut = await row.evaluate((el) => { const t = el.querySelector('.hs-latest-text'); return t.scrollWidth > t.clientWidth; });
      expect(Math.abs(h - one) < 2 && cut, `row ${one}px → ${h}px, cut with …: ${cut}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Add Computer: + offers New Space, Add Computer and Connect Phone; hosts of ~/.ssh/config; no Real there → the docs; a computer with no Spaces opens New Space with Where set to it; Choose… browses its folders and Create makes the Space there', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&machines=1`);
      await p.waitForSelector('.ab-space[data-space="lab~Hm7kQ2xa"] .ab-machine.online');
      await p.click('.ab-add');
      await p.waitForSelector('.cm-item:has-text("Add Computer…")');
      const items = (await p.locator('.cm-item').allInnerTexts()).map((t) => t.trim()).join(' | ');
      expect(items === 'New Space… | Add Computer… | Connect Phone…', `+ menu: ${items}`);
      await p.click('.cm-item:has-text("Add Computer…")');
      await p.waitForSelector('.cs-dialog h3:text-is("Add Computer")');
      await p.waitForSelector('.cs-host[data-host="build-box"]');
      const hosts = await p.locator('.cs-host').evaluateAll((els) => els.map((e) => `${e.dataset.host}:${e.disabled ? 'off' : 'on'}:${e.querySelector('.ns-sugg-meta').textContent}`));
      expect(hosts.join(' ; ') === 'homelab:off:Connected ; build-box:on:dev@build.example ; gpu:on:gpu.example ; nas:on:admin@nas.example', `hosts: ${hosts.join(' ; ')}`);
      await p.click('.cs-host[data-host="gpu"]');
      await p.waitForSelector('.cs-dialog .ns-error:has-text("gpu has no Real yet.")');
      expect((await p.locator('.cs-dialog .ns-error button:has-text("How to set up Real on a server")').count()) === 1, 'no docs link for a host without Real');
      // a typed user@host the key does not open: the error says keys only
      await p.click('#cs-host');
      await p.keyboard.type('dev@other.example');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.cs-dialog .ns-error:has-text("never a password")');
      await p.click('.cs-host[data-host="build-box"]');
      await p.waitForSelector('.cs-host[data-host="build-box"]:has-text("Connecting…")');
      await p.waitForSelector('.cs-dialog', { state: 'detached' });
      // build-box has no Spaces: New Space opens on it, no "make one there" toast
      await p.waitForSelector('.ns-dialog .ns-where button.on[data-machine="Cn5rT2vy"]:has-text("build-box")');
      await p.waitForSelector('.ns-dialog label[for="ns-root"]:text-is("Folder on build-box")');
      expect(!(await p.locator('.toast:has-text("make one in Real there")').count()), 'the old toast still shows');
      // Choose… on another computer: its folders (its home), not this Mac's
      await p.click('.ns-choose');
      await p.waitForSelector('.fb .fb-dir:has-text("projects")');
      expect((await p.locator('.fb-path-text').innerText()) === '~' && !(await p.locator('.fb .fb-dir:has-text("work")').count()), `browser at ${await p.locator('.fb-path-text').innerText()}`);
      await p.click('.fb .fb-dir:has-text("projects")');
      await p.click('.fb .fb-dir:has-text("api")');
      await p.waitForSelector('.fb-path-text:text-is("~/projects/api")');
      await p.click('.fb-use');
      expect((await p.inputValue('#ns-root')) === '~/projects/api' && (await p.inputValue('#ns-title-input')) === 'Api', `fields: ${await p.inputValue('#ns-root')} / ${await p.inputValue('#ns-title-input')}`);
      await p.click('.ns-create');
      await p.waitForSelector('.ns-dialog', { state: 'detached' });
      const made = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/spaces').pop());
      expect(made?.body?.machine === 'Cn5rT2vy' && made.body.root === '~/projects/api', `POST /api/spaces: ${JSON.stringify(made?.body)}`);
      await p.waitForSelector('.space-view .pane-title:has-text("Api") .pane-title-machine:text-is("build-box")');
      await p.waitForSelector('.ab-space.selected[data-space="api~Cn5rT2vy"] .ab-machine.online');
      // the host list now says Connected; Settings → Computers opens the same dialog
      await p.keyboard.press('Meta+,');
      await p.waitForSelector('.sp-section[data-id="machines"] :text-is("Computers")');
      await p.click('.sp-section[data-id="machines"] .mc-add');
      await p.waitForSelector('.cs-host[data-host="build-box"]:has-text("Connected")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.cs-dialog', { state: 'detached' });
    } finally {
      await ctx.close();
    }
  });

  await check('Home: a long chat or reminder name in a Needs you card ends in "…" inside the card, also under Safari 18\'s own button style (WebKit, Chromium)', async () => {
    for (const engine of [chromium, webkit]) {
      const b = engine === chromium ? browser : await webkit.launch();
      const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, colorScheme: 'dark' });
      // Safari 18 (macOS 15's WKWebView, Real.app there) gives <button> align-items: flex-start of its own; Playwright's
      // WebKit and Chromium do not. A zero-specificity rule plays that user-agent style.
      await ctx.addInitScript(() => {
        const s = document.createElement('style');
        s.textContent = ':where(button) { align-items: flex-start; }';
        addEventListener('DOMContentLoaded', () => document.head.append(s));
      });
      const p = await ctx.newPage();
      watch(p);
      try {
        // a due reminder shows in Needs you where reminders are on (journalActions, on hold in some builds)
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
        await p.waitForSelector('.home .hc-inbox.hc-reminder');
        const cards = await p.locator('.home .hc-inbox').evaluateAll((els) => {
          const long = 'Сократи этот текст, чтобы чтение было не больше десяти минут, и не теряй важной информации (Branch)';
          for (const el of [els[0], els.find((e) => e.classList.contains('hc-reminder'))]) el.querySelector('.hc-name').textContent = long;
          return els.map((el) => {
            const right = el.getBoundingClientRect().right;
            const name = el.querySelector('.hc-name');
            const time = el.querySelector('.hc-time');
            return {
              long: name.textContent.length > 60,
              over: Math.round(Math.max(name.getBoundingClientRect().right, time.getBoundingClientRect().right) - right),
              cut: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis',
            };
          });
        });
        const bad = cards.filter((c) => c.over > 0 || (c.long && !c.cut));
        expect(cards.filter((c) => c.long).length === 2 && !bad.length, `${engine.name()}: ${JSON.stringify(bad)}`);
      } finally {
        await ctx.close();
        if (b !== browser) await b.close();
      }
    }
  });


  await check('New Space → Where: This Mac first, each computer, an offline one greyed and not pickable; Choose… and the suggestions follow it; Create sends the computer; Add Computer… comes back to New Space', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&machines=1`);
      await p.waitForSelector('.ab-space[data-space="lab~Hm7kQ2xa"] .ab-machine.online');
      // an offline computer: a pairing link adds "Build box", offline
      await p.keyboard.press('Meta+,');
      await p.click('.sp-section[data-id="machines"] .mc-add');
      await p.click('.cs-dialog .cs-paste');
      await p.keyboard.type('https://relay.example/#pair=v1.abc');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.cs-dialog', { state: 'detached' });
      await p.waitForSelector('[data-setting^="machine:"]:has-text("Build box")');
      await p.click('.ab-add');
      await p.click('.cm-item:has-text("New Space…")');
      await p.waitForSelector('.ns-dialog .ns-where');
      const opts = await p.locator('.ns-where button[data-machine]').evaluateAll((els) => els.map((e) => `${[e.querySelector('.ns-where-name').textContent, e.querySelector('.ns-sugg-meta')?.textContent].filter(Boolean).join(' · ')}|${e.disabled ? 'off' : 'on'}|${e.getAttribute('aria-checked')}`));
      expect(opts.join(' ; ') === 'This Mac|on|true ; Homelab|on|false ; Build box · offline|off|false', `Where: ${opts.join(' ; ')}`);
      expect(/Offline, last seen/.test(await p.locator('.ns-where button[data-machine="Bx4nE8wq"]').getAttribute('title')), 'the offline one says its state');
      await p.locator('.ns-where button[data-machine="Bx4nE8wq"]').click({ force: true });
      expect((await p.locator('.ns-where button.on').getAttribute('data-machine')) === '', 'an offline computer was picked');
      // this Mac: Choose… in a browser lists this Mac's home
      await p.click('.ns-choose');
      await p.waitForSelector('.fb .fb-dir:has-text("work")');
      await p.click('.fb .btn:has-text("Cancel")');
      // Homelab: the folder label, Choose… lists Homelab's folders
      await p.click('.ns-where button[data-machine="Hm7kQ2xa"]');
      await p.waitForSelector('.ns-dialog label[for="ns-root"]:text-is("Folder on Homelab")');
      expect(!(await p.locator('.ns-dialog .ns-hint:text-is("From your chats")').count()), 'this Mac\'s suggestions show for Homelab');
      await p.click('.ns-choose');
      await p.waitForSelector('.fb .fb-dir:has-text("lab")');
      await p.click('.fb .fb-dir:has-text("data")');
      await p.waitForSelector('.fb-path-text:text-is("~/data")');
      await p.click('.fb-use');
      await p.click('.ns-create');
      await p.waitForSelector('.ns-dialog', { state: 'detached' });
      const made = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/spaces').pop());
      expect(made?.body?.machine === 'Hm7kQ2xa' && made.body.root === '~/data', `POST /api/spaces: ${JSON.stringify(made?.body)}`);
      await p.waitForSelector('.ab-space.selected[data-space="data~Hm7kQ2xa"]');
      // Where → Add Computer…: the dialog, and Esc comes back to New Space
      await p.click('.ab-add');
      await p.click('.cm-item:has-text("New Space…")');
      await p.click('#ns-title-input');
      await p.keyboard.type('Later');
      await p.click('.ns-where-add');
      await p.waitForSelector('.cs-dialog');
      expect(!(await p.locator('.ns-dialog:not(.cs-dialog)').count()), 'New Space stays open under Add Computer');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.ns-dialog:not(.cs-dialog) .ns-where');
      expect((await p.inputValue('#ns-title-input')) === 'Later', 'the name was lost');
      await p.keyboard.press('Escape');
    } finally {
      await ctx.close();
    }
  });

  await check('New Space → Where lists the hosts of ~/.ssh/config not added yet; picking one with the keyboard connects it in the dialog ("Connecting to build-box…"), then it is picked and Choose… lists its folders; a host that fails says why under its row and stays pickable; Add Computer… stays last', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&machines=1`);
      await p.waitForSelector('.ab-space[data-space="lab~Hm7kQ2xa"] .ab-machine.online');
      await p.click('.ab-add');
      await p.click('.cm-item:has-text("New Space…")');
      await p.waitForSelector('.ns-where button[data-host="build-box"]');
      // homelab is in the config but added already (Homelab): listed once, as the computer
      const rows = await p.locator('.ns-where > button, .ns-where > div > button').evaluateAll((els) => els.map((e) => e.dataset.host ?? (e.dataset.machine !== undefined ? `m:${e.querySelector('.ns-where-name').textContent}` : e.textContent)));
      expect(rows.join(' ; ') === 'm:This Mac ; m:Homelab ; build-box ; gpu ; nas ; Add Computer…', `Where: ${rows.join(' ; ')}`);
      expect((await p.locator('.ns-where button[data-host="build-box"] .ns-sugg-meta').innerText()) === 'dev@build.example', 'the host\'s user@host');
      // the keyboard: from This Mac, ↓ walks the rows, Enter picks
      await p.focus('.ns-where button[data-machine=""]');
      for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowDown');
      expect((await p.evaluate(() => document.activeElement?.dataset.host)) === 'nas', `focus on ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`);
      await p.keyboard.press('Enter');
      await p.waitForSelector('.ns-where-err:has-text("nas did not accept your SSH key")');
      expect(!(await p.locator('.ns-where button[data-host="nas"]').isDisabled()), 'a host that failed cannot be picked again');
      expect((await p.locator('.ns-where button.on').getAttribute('data-machine')) === '', 'a failed host changed Where');
      // gpu has no Real: the docs link under its row
      await p.keyboard.press('ArrowUp');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.ns-where-err:has-text("gpu has no Real yet.") button:has-text("How to set up Real on a server")');
      await p.keyboard.press('ArrowUp');
      expect((await p.evaluate(() => document.activeElement?.dataset.host)) === 'build-box', 'focus did not reach build-box');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.ns-where button[data-host="build-box"]:has-text("Connecting to build-box…")');
      expect(await p.locator('.ns-where button[data-host="gpu"]').isDisabled(), 'the other rows are pickable while one connects');
      await p.waitForSelector('.ns-where button.on[data-machine="Cn5rT2vy"]:has-text("build-box")');
      await p.waitForSelector('.ns-dialog label[for="ns-root"]:text-is("Folder on build-box")');
      expect(!(await p.locator('.ns-where button[data-host="build-box"]').count()), 'build-box is still listed as a host');
      expect((await p.evaluate(() => document.activeElement?.id)) === 'ns-root', 'the folder field did not get the keyboard');
      await p.click('.ns-choose');
      await p.waitForSelector('.fb .fb-dir:has-text("projects")');
      await p.click('.fb .fb-dir:has-text("projects")');
      await p.click('.fb .fb-dir:has-text("api")');
      await p.waitForSelector('.fb-path-text:text-is("~/projects/api")');
      await p.click('.fb-use');
      await p.click('.ns-create');
      await p.waitForSelector('.ns-dialog', { state: 'detached' });
      const made = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/spaces').pop());
      expect(made?.body?.machine === 'Cn5rT2vy' && made.body.root === '~/projects/api', `POST /api/spaces: ${JSON.stringify(made?.body)}`);
      await p.waitForSelector('.ab-space.selected[data-space="api~Cn5rT2vy"]');
    } finally {
      await ctx.close();
    }
  });

  await check('Add Computer and Connect Phone, opened over a chat (Connect Phone also by iphone and android): what is typed goes to the dialog, not to the chat; Esc or a click outside closes it and gives the keyboard back', async () => {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&machines=1`);
      await p.click('.row-agent:has-text("atlas-evals")');
      const inChat = () => p.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      const at = () => p.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`);
      await inChat();
      // The way back goes through the palette, which keeps the place since "Palette: Esc gives the keyboard back" (#146);
      // a branch without it only has to keep the keys out of the chat.
      await p.click('.sidebar input[placeholder="Filter chats"]');
      await p.keyboard.press('Meta+k');
      await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.pal-input', { state: 'detached' });
      await wait(80);
      const goesBack = await p.evaluate(() => !!document.activeElement?.closest('.sidebar'));
      // what reaches the chat's terminal
      await p.evaluate(() => {
        window.__typedInChat = '';
        document.querySelector('.xterm-helper-textarea').addEventListener('keydown', (e) => (window.__typedInChat += `${e.key} `), true);
      });
      for (const [words, label, box] of [['add computer', 'Add Computer…', '.cs-dialog'], ['connect phone', 'Connect Phone…', '.ph-dialog'], ['connect iphone', 'Connect Phone…', '.ph-dialog'], ['android', 'Connect Phone…', '.ph-dialog']]) {
        for (const [way, leave] of [['Esc', () => p.keyboard.press('Escape')], ['a click outside', () => p.mouse.click(5, 400)]]) {
          await p.locator('.xterm-helper-textarea').focus();
          await p.keyboard.press('Meta+k');
          await p.waitForFunction(() => document.activeElement?.matches('.pal-input'));
          await p.keyboard.type(`>${words}`);
          await p.waitForSelector(`.pal-item.sel:has-text("${label}")`);
          await p.evaluate(() => (window.__typedInChat = ''));
          await p.keyboard.press('Enter');
          await p.waitForSelector(box);
          await wait(80); // the palette gives the chat its keyboard back a moment after it closes
          await p.keyboard.type('gpu');
          expect(await p.evaluate((b) => !!document.activeElement?.closest(b), box), `${label}: the keyboard is in ${await at()}`);
          if (box === '.cs-dialog') expect((await p.locator('#cs-host').inputValue()) === 'gpu', `typed into the host field: "${await p.locator('#cs-host').inputValue()}"`);
          await leave();
          await p.waitForSelector(box, { state: 'detached' });
          const typed = await p.evaluate(() => window.__typedInChat);
          expect(typed === '', `${label}, ${way}: the chat got "${typed}"`);
          if (goesBack) await inChat().catch(async () => { throw new Error(`${label}, ${way}: the keyboard did not go back to the chat: ${await at()}`); });
        }
      }
    } finally { await p.close(); }
  });

  for (const [name, box] of [['Add Computer', '.cs-dialog'], ['Connect Phone', '.ph-dialog']]) {
    await check(`${name} from "+": the window takes the keyboard, Tab and Shift+Tab stay in it, Esc gives it back (WebKit, Chromium)`, () =>
      keepsKeyboard(`http://127.0.0.1:${PORT}/?fixtures=1&machines=1`, async (p) => {
        await p.click('.ab-add');
        await p.click(`.cm-item:has-text("${name}…")`);
      }, box));
  }
  await check('phone with a keyboard: ⌘K over a note being written opens Go to Chat where it shows; Esc goes back to the note, its words are there', async () => {
    const ctx = await browser.newContext({ viewport: { width: 700, height: 820 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.m-row-name');
      await p.locator('.m-journal-btn, [data-tab="journal"]').first().click();
      await p.locator('.m-journal :is(button[aria-label="New Note"], .jn-fab)').first().click();
      await p.waitForSelector('.jn-sheet');
      await p.keyboard.type('Ask about the cache');
      await p.keyboard.press('Meta+k');
      await p.waitForFunction(() => document.activeElement?.closest('.m-switcher'), null, { timeout: 2000 });
      expect(await p.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.m-switcher')), 'Go to Chat is under the note');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.m-switcher', { state: 'detached' });
      const words = await p.locator('.jn-sheet').evaluate((el) => [el.innerText, ...[...el.querySelectorAll('input, textarea')].map((x) => x.value)].join(' '));
      expect(words.includes('Ask about the cache'), `the note says ${words.slice(0, 80)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Connect Phone…: from + and Settings → Computers; it turns the relay on by itself and shows the QR and the paired phones; on a server page too', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.ab-add');
      await p.click('.ab-add');
      await p.click('.cm-item:has-text("Connect Phone…")');
      await p.waitForSelector('.ph-dialog h3:text-is("Connect Phone")');
      await p.waitForSelector('.ph-dialog .relay-qr svg');
      await p.waitForSelector('.ph-dialog .relay-section .switch.on');
      await p.waitForSelector('.ph-dialog .relay-device:has-text("iPhone")');
      expect(/Scan QR Code/.test(await p.locator('.ph-dialog').innerText()), 'the dialog does not say what to tap');
      const calls = await p.evaluate(() => globalThis.__orbitFixtureRequests.filter((r) => r.path === '/api/relay').map((r) => `${r.method} ${JSON.stringify(r.body)}`));
      expect(calls.join() === 'POST {"enabled":true}', `relay calls: ${calls.join()}`);
      await p.keyboard.press('Escape');
      await p.waitForSelector('.ph-dialog', { state: 'detached' });
      // Settings → Computers → Connect Phone…: the relay is on already, nothing more is asked
      await p.keyboard.press('Meta+,');
      await p.click('.sp-section[data-id="machines"] .mc-phone');
      await p.waitForSelector('.ph-dialog .relay-qr svg');
      await p.click('.ph-dialog .btn:has-text("Done")');
      await p.waitForSelector('.ph-dialog', { state: 'detached' });
      const after = await p.evaluate(() => globalThis.__orbitFixtureRequests.filter((r) => r.path === '/api/relay').length);
      expect(after === 1, `relay POSTs: ${after}`);
      // Real on a server: its own page has Connect Phone… in Settings, and Where says This computer
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&host=server`);
      await p.waitForSelector('.ab-add');
      await p.keyboard.press('Meta+,');
      await p.click('.sp-section[data-id="machines"] .mc-phone');
      await p.waitForSelector('.ph-dialog .relay-qr svg');
      await p.keyboard.press('Escape');
      await p.click('.ab-add');
      await p.click('.cm-item:has-text("New Space…")');
      await p.waitForSelector('.ns-where button.on .ns-where-name:text-is("This computer")');
    } finally {
      await ctx.close();
    }
  });

  await check('A project in Git: Run in lists its copies (the main one first, picked), then its folder and the Space root; a plain clone has no folder row; the last copy is remembered per project; Codex outside the copies is told; New Space warns about a repository or a folder of copies; the texts say one folder per product', async () => {
    // Tall enough that General is in view under the Space header's seven agents: in a scrolled list the first click on
    // its + moves the list instead.
    const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    watch(p);
    const rows = () => p.locator('.new-form .run-in .ri-opt').evaluateAll((els) => els.map((e) => `${e.querySelector('code').textContent}|${e.getAttribute('aria-checked')}`));
    const openForm = async () => {
      await p.hover('.row-section:has-text("General")');
      await p.click('.row-section:has-text("General") .row-action');
      await p.waitForSelector('.new-form');
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.ab-space[data-space="northwind"]');
      if (!(await p.locator('.space-view .pane-title:has-text("Northwind")').count())) await p.click('.ab-space[data-space="northwind"]');
      await p.waitForSelector('.space-view .pane-title:has-text("Northwind")');
      const newProject = await p.locator('.row-section:has-text("Projects") .row-action[title^="New project"]').getAttribute('title');
      expect(/one per product or repository/.test(newProject), `New project row: ${newProject}`);
      await openForm();
      await p.selectOption('.new-form .nf-project', 'atlas');
      let got = (await rows()).join(' ; ');
      expect(got === 'atlas-main/|true ; atlas-passkeys/|false ; atlas-streaming/|false ; northwind/atlas/|false ; northwind/|false', `Atlas: ${got}`);
      const hints = (await p.locator('.new-form .run-in .ri-hint').allInnerTexts()).join(',');
      expect(hints === 'main,feat/passkeys,fix/stream-flush,project folder,Space root', `hints: ${hints}`);
      await p.selectOption('.new-form .nf-project', 'ledger');
      got = (await rows()).join(' ; ');
      expect(got === 'ledger/|true ; northwind/|false', `ledger (a plain clone): ${got}`);
      await p.selectOption('.new-form .nf-project', 'aiops');
      got = (await rows()).join(' ; ');
      expect(/^northwind\/\|(true|false) ; northwind\/aiops\/\|(true|false)$/.test(got), `aiops (no Git), as before: ${got}`);
      // Codex outside the copies: the form says it won't read AGENTS.md; Claude there gets the main copy (no note)
      await p.selectOption('.new-form .nf-project', 'atlas');
      await p.click('.new-form .ri-opt:has-text("Space root")');
      expect((await p.locator('.new-form .nf-note').count()) === 0, 'a note for Claude outside the copies');
      await p.click('.new-form .nf-agent [data-agent="codex"]');
      const note = await p.locator('.new-form .nf-note').innerText().catch(() => '');
      expect(/Codex won't read the repository's AGENTS\.md here/.test(note), `Codex note: ${note}`);
      // a copy picked and created: runIn checkout with its path; the next New chat in Atlas picks it again
      await p.click('.new-form .ri-opt:has-text("atlas-passkeys/")');
      expect((await p.locator('.new-form .nf-note').count()) === 0, 'the Codex note stays inside a copy');
      await p.evaluate(() => { globalThis.__orbitFixtureRequests = []; });
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.new-form', { state: 'detached' });
      const sent = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/agents').map((r) => r.body));
      expect(sent.length === 1 && sent[0].runIn === 'checkout' && sent[0].checkout === '/Users/dev/work/northwind/atlas/atlas-passkeys', `sent: ${JSON.stringify(sent)}`);
      await openForm();
      await p.selectOption('.new-form .nf-project', 'atlas');
      got = (await rows()).join(' ; ');
      expect(got.startsWith('atlas-main/|false ; atlas-passkeys/|true'), `remembered copy: ${got}`);
      await p.keyboard.press('Escape');
      // New Space: the hint, and the folder check
      await p.click('.ab-add');
      await p.click('.cm-item:has-text("New Space…")'); // + offers New Space…, Add Computer… and Connect Phone…
      await p.waitForSelector('.ns-dialog');
      expect(!/worktree|repositor/i.test(await p.locator('.ns-dialog p.muted').innerText()), 'the intro talks about Git');
      expect((await p.locator('.ns-dialog .ns-hint:has-text("The folder that holds your projects.")').count()) === 1, 'no folder hint');
      const folderNote = async (path) => {
        await p.click('#ns-root');
        await p.keyboard.press('Meta+a');
        await p.keyboard.type(path);
        await p.waitForTimeout(450);
        return (await p.locator('.ns-dialog .ns-note').count()) ? [await p.locator('.ns-dialog .ns-note').innerText(), await p.locator('.ns-dialog .ns-note.warn').count()] : null;
      };
      let n = await folderNote('~/work/northwind/atlas/atlas-main');
      expect(n && /is a Git repository: its folders \(src, docs\) would become projects\. Pick the folder that holds it\./.test(n[0]) && n[1] === 1, `a repository: ${n}`);
      n = await folderNote('~/work/northwind/atlas');
      expect(n && /are copies of one repository\. Pick the folder above it/.test(n[0]) && n[1] === 1, `a folder of copies: ${n}`);
      n = await folderNote('~/work/clients');
      expect(n && n[0] === 'site and site-redesign are copies of one repository: they show as one project.' && n[1] === 0, `copies among projects: ${n}`);
      n = await folderNote('~/work/elsewhere');
      expect(n === null, `a plain new folder: ${n}`);
      await p.keyboard.press('Escape');
      // the guide's Map card
      const guide = await p.evaluate(() => document.body.innerText);
      expect(!guide.includes('Spaces → projects → chats'), 'the old Map card text');
    } finally {
      await p.close();
    }
    // the narrow window: the same Run in for Atlas
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-space-row:has-text("Northwind")');
      // the pencil of an empty project (in Older), then Atlas in its list of places
      await m.click('.m-fold[data-section="older"] .m-fold-btn');
      await m.click('.m-project-row:has(.m-group-title:text-is("design-system"))');
      await m.click('.m-project .m-compose');
      await pickPlace(m, 'atlas');
      const folder = () => m.locator('.m-nc-btn[data-folder]').innerText().then((t) => t.replace(/\n+/g, ' '));
      const openFolders = async () => {
        await m.click('.m-nc-btn[data-folder]');
        return m.locator('.m-nc-row').evaluateAll((els) => els.map((e) => `${e.querySelector('.m-nc-title').textContent}|${e.getAttribute('aria-checked')}`).join(' ; '));
      };
      expect((await folder()) === 'Main copy atlas-main', `narrow Atlas starts in: ${await folder()}`);
      const got = await openFolders();
      expect(got === 'Main copy|true ; Project folder|false ; Space folder|false ; atlas-passkeys|false ; atlas-streaming|false', `narrow Atlas: ${got}`);
      // a worktree is for one chat: the next starts in the main copy, as does one after a copy the wide form remembered
      const start = async () => {
        await pickAgent(m, 'codex'); // Northwind's Codex is signed in
        await m.click('.m-nc-start');
        await m.waitForSelector('.m-new-chat', { state: 'detached' });
        const sent = await m.evaluate(() => globalThis.__orbitFixtureRequests.filter((r) => r.method === 'POST' && r.path === '/api/agents').pop().body);
        await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await m.click('.m-space-row:has-text("Northwind")');
        await m.click('.m-project-head[data-project="atlas"] .m-project-add');
        await m.waitForSelector('.m-nc-btn[data-folder]');
        return sent;
      };
      await m.click('.m-nc-row:has-text("atlas-streaming")');
      expect((await folder()) === 'atlas-streaming fix/stream-flush', `picked: ${await folder()}`);
      let sent = await start();
      expect(sent.runIn === 'checkout' && /atlas-streaming$/.test(sent.checkout), JSON.stringify(sent));
      expect((await folder()) === 'Main copy atlas-main', `after a worktree: ${await folder()}`);
      await openFolders();
      await m.click('.m-nc-row[data-folder="root"]');
      sent = await start();
      expect(sent.runIn === 'root' && (await folder()).startsWith('Space folder'), `the Space folder is not remembered: ${await folder()}`);
    } finally {
      await ctx.close();
    }
  });

  await check('palette page in a browser: Enter opens the main page with the agent and the draft', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?palette=1&fixtures=1`);
      await p.waitForSelector('.palette.panel .pal-input:not([disabled])');
      const text = 'fix the flaky sort test on ledger';
      await p.keyboard.type(text);
      await p.waitForSelector('.pal-item.route.top');
      await p.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
      const name = (await p.locator('.pal-item.route.top .pal-label').innerText()).trim();
      await p.keyboard.press('Enter');
      await p.waitForSelector('.activity-bar', { timeout: 6000 });
      await p.waitForSelector(`.tab.active:has-text("${name}")`);
      await p.waitForFunction((t) => document.querySelector('.group .xterm-rows')?.textContent.includes(t), text, { timeout: 6000 });
      const url = new URL(p.url());
      expect(!url.searchParams.has('agent') && !url.searchParams.has('draft') && url.searchParams.get('fixtures') === '1', `url: ${p.url()}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Open to the Side puts an already-open chat in the opposite pane', async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const row = p.locator('.row-agent:has-text("atlas-main")').first();
      await row.click();
      const groups = p.locator('.editor .group');
      const openSide = async () => {
        await row.click({ button: 'right' });
        await p.getByText('Open to the Side', { exact: true }).click();
      };
      await openSide();
      await groups.nth(1).locator('.tab.active:has-text("atlas-main")').waitFor({ timeout: 2500 });
      expect(await groups.nth(0).locator('.tab.active:has-text("Map")').count(), 'left pane stays open');
      expect(await p.locator('.tab:has-text("atlas-main")').count() === 1, 'one tab for the chat');
      await groups.nth(0).locator('.tab.active').click();
      await openSide();
      expect(await groups.nth(1).evaluate(el => el.classList.contains('active')), 'focus the chat already on the other side');
      await openSide();
      await groups.nth(0).locator('.tab.active:has-text("atlas-main")').waitFor();
      expect(await groups.nth(1).locator('.tab.active:has-text("Map")').count(), 'both panes remain usable');
    } finally {
      await p.close();
    }
  });

  await check('a restart keeps the layout: tabs, split and its focused side, sidebar view, "Show N more", folded rows', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.click('.row-agent:has-text("atlas-main")');
      await p.waitForSelector('.tab.active:has-text("atlas-main")');
      await p.keyboard.press('Meta+g');
      await p.waitForSelector('.tab.active:has-text("Map")');
      await p.keyboard.press('Meta+Backslash'); // the Map to the right; the focus follows it
      await p.waitForSelector('.group.split .tab.active:has-text("Map")');
      await p.click('.row-more:has-text("Show")');
      await p.waitForSelector('.row-more:has-text("Show fewer")');
      await p.click('.row-project:has-text("ledger")');
      await p.waitForSelector('.row-project[aria-expanded="false"]:has-text("ledger")');
      await p.click('.ab-item[title^="Inbox"]');
      await p.waitForSelector('.ab-item[title^="Inbox"].active');
      const layout = () => p.evaluate(() => [...document.querySelectorAll('.group')].map((g) =>
        [...g.querySelectorAll('.tab')].map((t) => (t.classList.contains('active') ? '*' : '') + t.innerText.trim().split('\n')[0]).join(',')).join(' | '));
      const before = await layout();
      await p.reload();
      await p.waitForSelector('.ab-item[title^="Inbox"].active');
      expect((await layout()) === before, `tabs: ${before} → ${await layout()}`);
      await p.keyboard.press('Meta+w'); // the focused side is still the Map's
      await p.waitForSelector('.tab:has-text("Map")', { state: 'detached' });
      await p.waitForSelector('.tab.active:has-text("atlas-main")');
      await p.click('.ab-space.selected, .ab-space.active');
      await p.waitForSelector('.row-more:has-text("Show fewer")');
      await p.waitForSelector('.row-project[aria-expanded="false"]:has-text("ledger")');
    } finally {
      await ctx.close();
    }
  });

  await check('tabs close like in an IDE: to the right, all in a group, all (⌥⌘W, the … menu, the palette)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const tabs = () => p.evaluate(() => [...document.querySelectorAll('.group')].map((g) =>
      [...g.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(',')).join(' | '));
    const open = async (name) => {
      await p.click(`.row-agent:has-text("${name}")`);
      await p.waitForSelector(`.tab.active:has-text("${name}")`);
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await open('atlas-main');
      await open('query-helper');
      await p.keyboard.press('Meta+g');
      await p.waitForSelector('.tab.active:has-text("Map")');
      await p.click('.tab:has-text("atlas-main")', { button: 'right' });
      await p.click('.cm-item:has-text("Close to the Right")');
      expect((await tabs()) === 'atlas-main', `after Close to the Right: ${await tabs()}`);

      await open('query-helper');
      await p.keyboard.press('Meta+Backslash'); // query-helper to the right
      await p.waitForSelector('.group.split .tab.active:has-text("query-helper")');
      await p.click('.tab:has-text("atlas-main")', { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Close All (Both Groups)")');
      await p.click('.cm-item:has-text("Close All in This Group")');
      expect((await tabs()) === 'query-helper', `after Close All in This Group: ${await tabs()}`);

      await open('atlas-main');
      await p.keyboard.press('Meta+Backslash');
      await p.waitForSelector('.group.split');
      await p.keyboard.press('Meta+Alt+KeyW');
      await p.waitForSelector('.home');
      expect((await p.locator('.tab').count()) === 0, `⌥⌘W left tabs: ${await tabs()}`);

      await open('atlas-main');
      await open('query-helper');
      await p.click('.tabs-more');
      await p.click('.cm-item:has-text("Close All")');
      await p.waitForSelector('.home');

      await open('atlas-main');
      await p.keyboard.press('Meta+k');
      await p.keyboard.type('>close all tabs'); // commands start with >, as in VS Code
      await p.waitForSelector('.pal-item.sel:has-text("Close All Tabs")');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.home');
    } finally {
      await ctx.close();
    }
  });

  await check('a screen per Space: own tabs, a chat of another Space switches screens, kept on restart, old layout split', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const tabs = () => p.evaluate(() => [...document.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(','));
    const onScreen = async (id, title, want) => {
      await p.waitForSelector(`.ab-space.selected[data-space="${id}"]`);
      await p.waitForSelector(`.space-chip:has-text("${title}")`);
      await p.waitForFunction((w) => [...document.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(',') === w, want, { timeout: 5000 })
        .catch(async () => expect(false, `${title} screen: "${await tabs()}", want "${want}"`));
    };
    const space = (id) => p.click(`.ab-space[data-space="${id}"]`);
    const open = async (name) => {
      await p.click(`.row-agent:has-text("${name}")`);
      await p.waitForSelector(`.tab.active:has-text("${name}")`);
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await onScreen('northwind', 'Northwind', '');
      await open('atlas-main');
      await space('research');
      await onScreen('research', 'Research', ''); // a new screen: the main page, not Northwind's tabs
      await p.waitForSelector('.home');
      await p.waitForSelector('.ab-space[data-space="northwind"] .ab-screen'); // Northwind has tabs on its screen
      await open('voice-wakeword');
      await space('northwind');
      await onScreen('northwind', 'Northwind', 'atlas-main');
      const accent = await p.evaluate(() => getComputedStyle(document.querySelector('.editor')).getPropertyValue('--space').trim());
      expect(!!accent, 'the screen has no Space colour');

      // A chat of another Space (here from the Inbox) opens on its Space's screen.
      await p.click('.ab-item[title^="Inbox"]');
      await p.click('.inbox-item:has-text("voice-latency")');
      await onScreen('research', 'Research', 'voice-wakeword,voice-latency');

      await p.reload();
      await onScreen('research', 'Research', 'voice-wakeword,voice-latency');
      await space('northwind');
      await onScreen('northwind', 'Northwind', 'atlas-main');

      // A layout saved before screens (one tab list for every Space) is split: each chat goes to its Space.
      await p.evaluate(() => {
        const screens = JSON.parse(localStorage.getItem('orbit.screens@home'));
        const mixed = [...screens.northwind.groups[0].tabs, ...screens.research.groups[0].tabs];
        localStorage.removeItem('orbit.screens@home');
        localStorage.setItem('orbit.groups@home', JSON.stringify([{ tabs: mixed, active: mixed[0] }]));
        localStorage.setItem('orbit.selectedSpace', JSON.stringify('northwind'));
      });
      await p.reload();
      await onScreen('northwind', 'Northwind', 'atlas-main');
      await space('research');
      await onScreen('research', 'Research', 'voice-wakeword,voice-latency');
    } finally {
      await ctx.close();
    }
  });

  await check('two Spaces side by side: ⌥-click, chats open on their side, ⌘\\ keeps them, a third replaces, restart, close', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const sides = () => p.evaluate(() => [...document.querySelectorAll('.editor .group')].map((g) =>
      `${g.querySelector('.space-chip-name')?.textContent || ''}:${[...g.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(',')}`).join(' | '));
    const want = (w, what) => p.waitForFunction((w) => [...document.querySelectorAll('.editor .group')].map((g) =>
      `${g.querySelector('.space-chip-name')?.textContent || ''}:${[...g.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(',')}`).join(' | ') === w, w, { timeout: 5000 })
      .catch(async () => expect(false, `${what}: "${await sides()}", want "${w}"`));
    const open = async (name) => {
      await p.click(`.row-agent:has-text("${name}")`);
      await p.waitForSelector(`.tab.active:has-text("${name}")`);
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await open('atlas-main');
      await p.click('.ab-space[data-space="research"]', { modifiers: ['Alt'] });
      await want('Northwind:atlas-main | Research:', 'after ⌥-click on Research');
      await p.waitForSelector('.editor.pair');
      await p.waitForSelector('.ab-space.selected[data-space="research"]'); // the new side has the focus and the sidebar
      await p.waitForSelector('.ab-space.paired[data-space="northwind"]');
      await open('voice-wakeword');
      await want('Northwind:atlas-main | Research:voice-wakeword', 'a Research chat from the sidebar');
      await p.click('.tab:has-text("atlas-main")');
      await p.waitForSelector('.ab-space.selected[data-space="northwind"]'); // the sidebar follows the focused side

      await p.click('.ab-item[title^="Inbox"]');
      await p.click('.inbox-item:has-text("voice-latency")'); // a chat of the other side's Space opens on that side
      await want('Northwind:atlas-main | Research:voice-wakeword,voice-latency', 'a Research chat from the Inbox');
      await p.keyboard.press('Meta+Backslash'); // no moving a chat to the other Space's side
      await p.waitForTimeout(150);
      await want('Northwind:atlas-main | Research:voice-wakeword,voice-latency', 'after ⌘\\');

      await p.click('.ab-space[data-space="personal"]'); // a third Space takes the focused (Research) side
      await want('Northwind:atlas-main | Personal:', 'after clicking Personal');
      await p.reload();
      await want('Northwind:atlas-main | Personal:', 'after a restart');

      await p.click('.group:has(.space-chip-name:has-text("Personal")) .space-chip-close');
      await p.waitForSelector('.editor:not(.pair)');
      await want('Northwind:atlas-main', 'after closing Personal\'s side');
      await p.click('.ab-space[data-space="research"]');
      await want('Research:voice-wakeword,voice-latency', 'Research kept its tabs');
    } finally {
      await ctx.close();
    }
  });

  await check('a Space folds into its name: side by side the other fills the window, swap, restart, its chat unfolds it; alone only the chat on view stays', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const sides = () => p.evaluate(() => [...document.querySelectorAll('.editor .group')].map((g) =>
      `${g.querySelector('.space-chip-name')?.textContent || ''}:${[...g.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(',')}`).join(' | '));
    const want = (w, what) => p.waitForFunction((w) => [...document.querySelectorAll('.editor .group')].map((g) =>
      `${g.querySelector('.space-chip-name')?.textContent || ''}:${[...g.querySelectorAll('.tab .tab-label')].map((t) => t.textContent).join(',')}`).join(' | ') === w, w, { timeout: 5000 })
      .catch(async () => expect(false, `${what}: "${await sides()}", want "${w}"`));
    const open = async (name) => {
      await p.click(`.row-agent:has-text("${name}")`);
      await p.waitForSelector(`.tab.active:has-text("${name}")`);
    };
    const chip = (id) => p.click(`.space-chip[data-space="${id}"] .space-chip-main`);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      const name = p.locator('.space-chip[data-space="northwind"] .space-chip-name');
      const foldButton = p.locator('.space-chip[data-space="northwind"]').getByRole('button');
      await open('atlas-main');
      expect(await foldButton.count() === 0, 'one visible tab: the Space name is a label');
      await name.click();
      expect(await p.locator('.space-chip.folded').count() === 0, 'clicking the label stored a fold');
      await p.keyboard.press('Meta+w');
      await want('Northwind:', 'no open tabs');
      expect(await foldButton.count() === 0, 'empty Space: the name is a label');
      await open('atlas-main');
      await open('atlas-evals'); // needs input in the fixtures
      await p.click('.ab-space[data-space="research"]', { modifiers: ['Alt'] });
      await open('voice-wakeword');
      await want('Northwind:atlas-main,atlas-evals | Research:voice-wakeword', 'side by side');

      // Northwind folds: Research fills the window, Northwind waits as its name (2 tabs, one needs input) before it.
      await chip('northwind');
      await want('Research:voice-wakeword', 'after folding Northwind');
      const fold = p.locator('.space-fold.start[data-space="northwind"]');
      const foldText = `${await fold.locator('.space-fold-name').textContent()} ${await fold.locator('.space-chip-count').textContent()}`;
      expect(foldText === 'Northwind 2', `folded chip: ${foldText}`);
      expect((await fold.locator('.space-chip-count.warn').count()) === 1, 'the count does not show the chat that needs input');
      const [g, ed] = await Promise.all([p.locator('.editor .group').boundingBox(), p.locator('.editor').boundingBox()]);
      expect(g.width > ed.width - 4, `Research fills ${g.width} of ${ed.width}`);
      await p.waitForSelector('.ab-space.selected[data-space="research"]');
      expect((await p.locator('.sash-split').count()) === 0, 'split sash shown with one side folded');
      await p.reload();
      await want('Research:voice-wakeword', 'folded after a restart');
      await p.waitForSelector('.space-fold[data-space="northwind"]');

      // Folding the open one swaps: one of the two is always open. Research waits at the end of Northwind's tabs.
      await chip('research');
      await want('Northwind:atlas-main,atlas-evals', 'after folding Research');
      await p.waitForSelector('.space-fold.end[data-space="research"]');
      await p.waitForSelector('.ab-space.selected[data-space="northwind"]');

      // A click on the folded name: back to two halves, the focus on it.
      await p.click('.space-fold[data-space="research"] .space-fold-main');
      await want('Northwind:atlas-main,atlas-evals | Research:voice-wakeword', 'after unfolding Research');
      await p.waitForSelector('.ab-space.selected[data-space="research"]');
      await p.waitForSelector('.sash-split');

      // A chat of the folded Space opened (from the Inbox) unfolds it, on its side.
      await chip('research');
      await want('Northwind:atlas-main,atlas-evals', 'Research folded again');
      await p.click('.ab-item[title^="Inbox"]');
      await p.click('.inbox-item:has-text("voice-latency")');
      await want('Northwind:atlas-main,atlas-evals | Research:voice-wakeword,voice-latency', 'a chat of the folded Space');

      // Alone on screen: the chats fold into the name, the one on view keeps its tab.
      await p.click('.space-chip[data-space="research"] .space-chip-close');
      await p.waitForSelector('.editor:not(.pair)');
      await want('Northwind:atlas-main,atlas-evals', 'Northwind alone');
      await chip('northwind');
      await want('Northwind:atlas-evals', 'alone and folded');
      expect((await p.locator('.space-chip .space-chip-count').innerText()) === '2', 'count of the folded chats');
      expect((await p.locator('.space-chip-main').getAttribute('aria-expanded')) === 'false', 'aria-expanded');
      await chip('northwind');
      await want('Northwind:atlas-main,atlas-evals', 'unfolded');
    } finally {
      await ctx.close();
    }
  });

  await check('drag a Space from the activity bar onto a half: it opens there beside, replaces that side, swaps; none onto itself', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const sides = () => p.evaluate(() => [...document.querySelectorAll('.editor .group')].map((g) => g.querySelector('.space-chip-name')?.textContent || '').join(' | '));
    const want = (w, what) => p.waitForFunction((w) => [...document.querySelectorAll('.editor .group')].map((g) => g.querySelector('.space-chip-name')?.textContent || '').join(' | ') === w, w, { timeout: 5000 })
      .catch(async () => expect(false, `${what}: "${await sides()}", want "${w}"`));
    // HTML drag and drop with the mouse: the drop zones exist only while a Space is dragged.
    const drag = async (id, x, during) => {
      const src = await p.locator(`.ab-space[data-space="${id}"]`).boundingBox();
      const ed = await p.locator('.editor').boundingBox();
      await p.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
      await p.mouse.down();
      await p.mouse.move(ed.x + ed.width * x, ed.y + 300, { steps: 8 });
      await p.mouse.move(ed.x + ed.width * x + 5, ed.y + 310, { steps: 3 });
      if (during) await during();
      await p.mouse.up();
      await p.waitForSelector('.space-drop', { state: 'detached', timeout: 3000 });
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.click('.row-agent:has-text("atlas-main")');
      await p.waitForSelector('.tab.active:has-text("atlas-main")');
      await drag('research', 0.25, async () => {
        const label = (await p.locator('.space-drop-half.over .space-drop-label').innerText()).replace(/\s+/g, ' ').trim();
        expect(label === 'Research on the left · Northwind beside', `drop label: ${label}`);
        expect((await p.locator('.space-drop-half').count()) === 2, 'two drop zones');
      });
      await want('Research | Northwind', 'Research dropped on the left');
      await p.waitForSelector('.ab-space.selected[data-space="research"]');
      await drag('personal', 0.75);
      await want('Research | Personal', 'Personal dropped on the right side');
      await drag('research', 0.75);
      await want('Personal | Research', 'Research dropped on the other side: they swap');
      await drag('personal', 0.25, async () => {
        expect((await p.locator('.space-drop-half.off[data-side="0"]').count()) === 1, 'a zone on the side it is already on');
      });
      await want('Personal | Research', 'dropped onto itself');
      await p.waitForSelector('.tab:has-text("atlas-main")', { state: 'detached' }); // Northwind's tabs stay on its screen
      await p.click('.ab-space[data-space="northwind"]');
      await p.waitForSelector('.tab:has-text("atlas-main")');
    } finally {
      await ctx.close();
    }
  });

  await check('narrow window: Finder files and ⌘V images are cards above the Chat view\'s message (sent as paths before the words), and go into the Terminal view from anywhere on its screen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.m-row-name:has-text("atlas-evals")');
      await p.click('.s-seg-btn:has-text("Chat")');
      await p.waitForSelector('.c-chat .c-text');
      const drop = (sel, paths) => p.evaluate(({ sel, paths }) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        window.orbitApp.dropFiles(paths, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
      }, { sel, paths });
      // Chat view: dropped on the messages, each file is a card above the message (what is typed stays as it is)
      const cards = () => p.locator('.att-tray .att-chip').evaluateAll((l) => l.map((x) => `${x.dataset.attach}:${x.title}`));
      await p.click('.c-chat .c-text');
      await p.keyboard.type('look at');
      await drop('.c-chat', ['/Users/dev/shot.png', '/Users/dev/My shot.png']);
      await p.waitForFunction(() => document.querySelectorAll('.att-tray .att-chip').length === 2, null, { timeout: 3000 }).catch(() => {});
      let v = await p.locator('.c-chat .c-text').inputValue();
      expect(v === 'look at' && (await cards()).join('|') === 'image:shot.png|image:My shot.png', `composer after drop: ${JSON.stringify(v)} ${await cards()}`);
      expect((await p.locator('.toast:has-text("Drop files on a chat")').count()) === 0, 'toast "Drop files on a chat"');
      // Dropped on a "… finished" toast over the message (the corner the screenshot thumbnail is dragged from)
      await p.evaluate(() => globalThis.__orbitFixtureFinish('atlas-main'));
      await p.waitForSelector('.toast:has-text("atlas-main finished")');
      await drop('.toast', ['/Users/dev/toast.png']);
      await p.waitForFunction(() => document.querySelectorAll('.att-tray .att-chip').length === 3, null, { timeout: 3000 }).catch(() => {});
      expect((await cards()).at(-1) === 'image:toast.png', `composer after a drop on a toast: ${await cards()}`);
      expect((await p.locator('.toast:has-text("Drop files on a chat")').count()) === 0, 'toast "Drop files on a chat" after a drop on a toast');
      // ⌘V of an image in the composer: saved on the Mac, a card with its picture
      await p.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }));
        document.querySelector('.c-chat .c-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await p.waitForSelector('.att-tray .att-chip.photo img[src^="blob:"]', { timeout: 3000 }).catch(() => {});
      expect(/^image:pasted-\S+\.png$/.test((await cards()).at(-1)) && (await p.locator('.att-chip.photo').count()) === 1, `composer after ⌘V: ${await cards()}`);
      // Sent: the paths first (each a shell word), then the words; the cards go
      await p.click('.c-chat .c-send');
      await p.waitForSelector('.att-tray', { state: 'detached' });
      const sent = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.path.endsWith('/send')).map((r) => r.body.text));
      expect(sent.length === 1 && /^\/Users\/dev\/shot\.png '\/Users\/dev\/My shot\.png' \/Users\/dev\/toast\.png \/Users\/dev\/\.config\/orbit\/uploads\/\S+\/pasted-\S+\.png look at$/.test(sent[0]), `sent: ${JSON.stringify(sent)}`);
      await p.waitForSelector('.c-user .att-pill:has-text("My shot.png")');
      // Terminal view: dropped on the chat's bar (not the terminal itself), still into this chat's terminal
      await p.click('.s-seg-btn:has-text("Terminal")');
      await p.waitForFunction(() => document.querySelector('.editor .xterm-rows')?.textContent.includes('cwd: ')); // the banner's last line: its first may be above the rows shown
      await drop('.s-bar', ['/Users/dev/term.png']);
      await p.waitForFunction(() => (globalThis.__orbitFakePastes || []).some((x) => x.text === '/Users/dev/term.png'), null, { timeout: 3000 })
        .catch(async () => expect(false, `terminal pastes: ${JSON.stringify(await p.evaluate(() => globalThis.__orbitFakePastes))}`));
      expect((await p.locator('.toast:has-text("Drop files on a chat")').count()) === 0, 'toast "Drop files on a chat" in Terminal view');
    } finally {
      await ctx.close();
    }
  });

  await check('Chat view: what is typed and not sent stays when you leave the chat and come back', async () => {
    const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.m-row-name:has-text("atlas-evals")');
      await p.click('.s-seg-btn:has-text("Chat")');
      await p.click('.c-chat .c-text');
      await p.keyboard.type('half a thought');
      await p.click('.s-list-btn');
      await p.click('.m-row-name:has-text("atlas-evals")');
      await p.waitForSelector('.c-chat .c-text');
      const v = await p.locator('.c-chat .c-text').inputValue();
      expect(v === 'half a thought', `draft after coming back: ${JSON.stringify(v)}`);
      await p.reload(); // the chat is still the one open
      await p.waitForSelector('.c-chat .c-text');
      const r = await p.locator('.c-chat .c-text').inputValue();
      expect(r === 'half a thought', `draft after a reload: ${JSON.stringify(r)}`);
      // sent: the draft goes
      await p.click('.c-chat .c-send');
      await p.waitForFunction(() => document.querySelector('.c-chat .c-text').value === '');
      await p.click('.s-list-btn');
      await p.click('.m-row-name:has-text("atlas-evals")');
      expect((await p.locator('.c-chat .c-text').inputValue()) === '', 'a sent message came back as a draft');
    } finally {
      await ctx.close();
    }
  });

  await check('narrow window: opening a chat leaves it in its other terminal; Move Here in its menu asks before moving it', async () => {
    const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      // a chat open in another terminal has no terminal to show here until it moves: its page says so
      await phoneChat(p, 'Personal', 'orbit-server', 'terminal');
      await p.waitForSelector('.agent-panel:has-text("is running in another terminal")');
      await wait(600);
      expect((await p.locator('.modal').count()) === 0, 'opening it asked to move it');
      expect(!(await p.evaluate(() => globalThis.__orbitFixtureTakeOvers?.length)), 'opening it moved it here');
      await p.click('button[aria-label="Actions"]');
      await p.click('.cm-item:has-text("Move Here (close it there)")');
      await p.waitForSelector('.modal:has-text("Move orbit-server here?")');
      await p.click('.modal .btn:has-text("Cancel")');
      expect(!(await p.evaluate(() => globalThis.__orbitFixtureTakeOvers?.length)), 'Cancel moved it');
      await p.click('button[aria-label="Actions"]');
      await p.click('.cm-item:has-text("Move Here (close it there)")');
      await p.click('.modal .btn.primary:has-text("Move here")');
      await p.waitForSelector('.toast:has-text("orbit-server moved here")', { timeout: 4000 });
      await p.waitForSelector('.editor .xterm-rows', { timeout: 4000 });
      const calls = await p.evaluate(() => globalThis.__orbitFixtureTakeOvers);
      expect(calls?.length === 1, `take-over calls: ${JSON.stringify(calls)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('images into a chat: ⌘V of an image, a file dropped in the page, Finder files from Real.app — each as a pasted path', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const pastes = () => p.evaluate(() => (globalThis.__orbitFakePastes || []).map((x) => x.text));
    const waitPastes = (n, what) => p.waitForFunction((n) => (globalThis.__orbitFakePastes || []).length >= n, n, { timeout: 5000 })
      .catch(async () => expect(false, `${what}: pastes ${JSON.stringify(await pastes())}`));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.click('.row-agent:has-text("atlas-main")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Welcome to Claude Code'));
      const UP = '/Users/dev/.config/orbit/uploads/2026-12-07-fixture/';

      // ⌘V with only an image on the clipboard (a screenshot): saved on the Mac, its path pasted.
      await p.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }));
        document.querySelector('.term-host .xterm-helper-textarea')
          .dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await waitPastes(1, '⌘V of an image');
      const [shot] = await pastes();
      expect(shot.startsWith(UP + 'pasted-') && shot.endsWith('.png'), `pasted image → ${shot}`);
      const ups = await p.evaluate(() => (globalThis.__orbitFixtureCalls || []).filter((c) => c === 'POST /api/uploads').length);
      expect(ups === 1, `uploads: ${ups}`);

      // ⌘V of text stays xterm's ordinary paste.
      await p.evaluate(() => {
        const dt = new DataTransfer();
        dt.setData('text/plain', 'just text');
        document.querySelector('.term-host .xterm-helper-textarea')
          .dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await waitPastes(2, '⌘V of text');
      expect((await pastes())[1] === 'just text', `text paste → ${(await pastes())[1]}`);

      // Two files dropped on the terminal in a browser: one paste each, names kept (quoted when they need it).
      await p.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([1])], 'My shot.png', { type: 'image/png' }));
        dt.items.add(new File([new Uint8Array([2])], 'notes.txt', { type: 'text/plain' }));
        const host = document.querySelector('.term-host');
        host.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
        host.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      });
      await waitPastes(4, 'a drop in the page');
      const dropped = (await pastes()).slice(2);
      expect(dropped[0] === `'${UP}My shot.png'` && dropped[1] === `${UP}notes.txt`, `dropped → ${JSON.stringify(dropped)}`);

      // Real.app: Finder files by their own paths, to the chat under the drop point.
      const box = await p.locator('.term-host').boundingBox();
      await p.evaluate(({ x, y }) => window.orbitApp.dropFiles(['/Users/dev/Desktop/a.png', "/Users/dev/Desktop/it's here.png"], { x, y }),
        { x: box.x + 60, y: box.y + 60 });
      await waitPastes(6, 'Finder files from Real.app');
      const finder = (await pastes()).slice(4);
      expect(finder[0] === '/Users/dev/Desktop/a.png' && finder[1] === "'/Users/dev/Desktop/it'\\''s here.png'", `finder → ${JSON.stringify(finder)}`);
      // Dropped beside the terminal (the tab strip): still the focused chat.
      const tabs = await p.locator('.tabs').first().boundingBox();
      await p.evaluate(({ x, y }) => window.orbitApp.dropFiles(['/Users/dev/b.png'], { x, y }), { x: tabs.x + tabs.width - 120, y: tabs.y + 10 });
      await waitPastes(7, 'a drop beside the terminal');
      expect((await pastes())[6] === '/Users/dev/b.png', `beside → ${(await pastes())[6]}`);
      // The screenshot thumbnail is dragged from the corner where "… finished" toasts sit: a drop on a toast over
      // the terminal still goes into it.
      await p.evaluate(() => globalThis.__orbitFixtureFinish('atlas-evals'));
      const toastBox = await p.locator('.toast:has-text("atlas-evals finished")').boundingBox();
      await p.evaluate(({ x, y }) => window.orbitApp.dropFiles(['/Users/dev/.config/orbit/uploads/2026-12-10-ab12cd34/Screenshot 2026-12-10 at 2.15.43 PM.png'], { x, y }),
        { x: toastBox.x + 40, y: toastBox.y + toastBox.height / 2 });
      await waitPastes(8, 'a drop on a toast');
      expect((await pastes())[7] === "'/Users/dev/.config/orbit/uploads/2026-12-10-ab12cd34/Screenshot 2026-12-10 at 2.15.43 PM.png'",
        `on a toast → ${(await pastes())[7]}`);
      // ⌘V after Copy on a file (Finder, the screenshot thumbnail): the file with its name as text beside it is
      // attached, not the name typed.
      await p.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'Screenshot 2026-12-10 at 2.15.43 PM.png', { type: 'image/png' }));
        dt.setData('text/plain', 'Screenshot 2026-12-10 at 2.15.43 PM.png');
        document.querySelector('.term-host .xterm-helper-textarea')
          .dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await waitPastes(9, '⌘V of a copied file');
      expect((await pastes())[8] === `'${UP}Screenshot 2026-12-10 at 2.15.43 PM.png'`, `copied file → ${(await pastes())[8]}`);
    } finally {
      await ctx.close();
    }
  });

  await check('New Chat opens an empty Claude chat without a name or first message', async () => {
    const p = await browser.newPage({viewport: {width: 1440, height: 900}});
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.ab-space[data-space="research"]');
      await p.keyboard.press('Meta+n');
      const create = p.locator('.new-form .btn.primary');
      await create.waitFor();
      expect(await create.isEnabled(), 'Create requires typing in the empty form');
      await create.click();
      // no name and no message yet: Real shows <folder>-<id8> until Claude names it
      await p.waitForFunction(() => /^fabrikam-[0-9a-f]{8}/.test(document.querySelector('.tab.active')?.textContent.trim() || ''));
      const requests = await p.evaluate(() => globalThis.__orbitFixtureRequests.filter(r => r.method === 'POST' && r.path === '/api/agents'));
      expect(requests.length === 1 && !requests[0].body.prompt && !('name' in requests[0].body), 'an empty chat must not send a prompt or a made-up name');
      await p.waitForSelector('.xterm-helper-textarea');
    } finally { await p.close(); }
  });

  await check('Antigravity opens an empty terminal and remembers the agent in this Space', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      const google = p.locator('.space-meta .acct-chip[data-agent="antigravity"]');
      expect((await google.innerText()).includes('dev@personal.example') && (await google.getAttribute('title')).includes('Google'), 'Google account in the Space header');
      await google.click();
      await p.waitForSelector('.acct-agents [data-agent="antigravity"][aria-selected="true"]');
      const dialog = p.locator('.acct-dialog');
      expect((await dialog.innerText()).includes('All Spaces') && (await dialog.innerText()).includes('dev@personal.example') && !await dialog.locator('.acct-new').count(), 'one shared Google account');
      await dialog.locator('[data-agent="codex"]').click();
      await dialog.locator('.acct-new').waitFor();
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+n');
      await p.click('.nf-agent [data-agent="antigravity"]');
      await p.waitForSelector('.nf-account:has-text("Google · dev@personal.example")');
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.row-agent .chat-agent.antigravity');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Google Antigravity'));
      const creates = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter(r => r.path === '/api/agents' && r.method === 'POST'));
      expect(creates.length === 1 && creates[0].body.agentKind === 'antigravity' && !creates[0].body.prompt, 'one empty Google terminal');
      await p.click('.row-agent:has(.chat-agent.antigravity)', { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Copy Resume Command")');
      expect(!await p.locator('.cm-item:has-text("Open in VS Code"), .cm-item:has-text("Branch…")').count(), 'no unsupported actions');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.nf-agent [data-agent="antigravity"][aria-checked="true"]');
    } finally { await ctx.close(); }
  });

  await check('Antigravity signs in with Google and refreshes the header without changing Claude', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.addInitScript(() => { globalThis.__orbitFixtureGoogleSignedOut = true; });
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const chip = '.space-meta .acct-chip[data-agent="antigravity"]';
      await p.click(chip + '.signed-out');
      await p.waitForSelector('.sign-in:has-text("agy login")');
      expect(!await p.locator('.sign-in input').count(), 'Google uses browser login');
      await p.click('.sign-in .si-start');
      await p.waitForSelector('.sign-in', { state: 'detached', timeout: 8000 });
      await p.waitForSelector(chip + ':has-text("dev@personal.example")');
      await p.waitForSelector('.space-meta .acct-chip[data-agent="claude"].signed-out');
      const logins = await p.evaluate(() => globalThis.__orbitFixtureRequests.filter(r => r.method === 'POST' && r.path.endsWith('/login')));
      expect(logins.length === 1 && logins[0].path === '/api/accounts/antigravity/login', 'Google login stays on the shared account');
    } finally { await ctx.close(); }
  });

  await check('Qwen Code: one setup for every Space, a chat from the new chat form, no Branch', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      const chip = p.locator('.space-meta .acct-chip[data-agent="qwen"]');
      expect((await chip.innerText()).includes('qwen3-coder-plus') && !(await chip.getAttribute('class')).includes('signed-out'), `Qwen chip: ${await chip.innerText()}`);
      await chip.click();
      await p.waitForSelector('.acct-agents [data-agent="qwen"][aria-selected="true"]');
      const dialog = p.locator('.acct-dialog');
      const text = await dialog.innerText();
      expect(text.includes('All Spaces') && text.includes('/auth') && !await dialog.locator('.acct-new').count(), 'one shared Qwen setup, changed with /auth');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+n');
      await p.click('.nf-agent [data-agent="qwen"]');
      await p.click('.new-form .nf-prompt');
      await p.keyboard.type('Check the build');
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.row-agent .chat-agent.qwen');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Qwen Code'));
      const creates = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter(r => r.path === '/api/agents' && r.method === 'POST'));
      expect(creates.length === 1 && creates[0].body.agentKind === 'qwen' && creates[0].body.prompt === 'Check the build', 'one Qwen chat with its prompt');
      await p.click('.row-agent:has(.chat-agent.qwen)', { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Copy Resume Command")');
      expect(!await p.locator('.cm-item:has-text("Open in VS Code"), .cm-item:has-text("Branch…")').count(), 'no unsupported actions');
      await p.keyboard.press('Escape');
    } finally { await ctx.close(); }
  });

  await check('Kimi Code: not set up says /login, no sign-in to start, a chat from the new chat form', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      const chip = p.locator('.space-meta .acct-chip[data-agent="kimi"]');
      expect((await chip.innerText()).includes('/login') && !(await chip.getAttribute('class')).includes('signed-out'), `Kimi chip: ${await chip.innerText()}`);
      await chip.click();
      await p.waitForSelector('.acct-agents [data-agent="kimi"][aria-selected="true"]');
      const dialog = p.locator('.acct-dialog');
      expect((await dialog.innerText()).includes('/login') && !await dialog.locator('.acct-new').count(), 'Kimi setup is made in its chat');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+n');
      await p.click('.nf-agent [data-agent="kimi"]');
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.row-agent .chat-agent.kimi');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Kimi Code'));
      const creates = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter(r => r.path === '/api/agents' && r.method === 'POST'));
      expect(creates.length === 1 && creates[0].body.agentKind === 'kimi', 'one Kimi chat');
      await p.click('.row-agent:has(.chat-agent.kimi)', { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Copy Resume Command")');
      expect(!await p.locator('.cm-item:has-text("Branch…")').count(), 'no Branch for Kimi Code');
      await p.keyboard.press('Escape');
    } finally { await ctx.close(); }
  });

  await check('OpenCode: one setup for every Space, a chat from the new chat form, Copy Resume Command, no Branch', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      const chip = p.locator('.space-meta .acct-chip[data-agent="opencode"]');
      expect((await chip.innerText()).includes('opencode/big-pickle') && !(await chip.getAttribute('class')).includes('signed-out'), `OpenCode chip: ${await chip.innerText()}`);
      await chip.click();
      await p.waitForSelector('.acct-agents [data-agent="opencode"][aria-selected="true"]');
      const dialog = p.locator('.acct-dialog');
      expect((await dialog.innerText()).includes('/connect') && !await dialog.locator('.acct-new').count(), 'OpenCode setup is made in its chat');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+n');
      await p.click('.nf-agent [data-agent="opencode"]');
      await p.click('.new-form .nf-prompt');
      await p.keyboard.type('Check the build');
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.row-agent .chat-agent.opencode');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('OpenCode'));
      const creates = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter(r => r.path === '/api/agents' && r.method === 'POST'));
      expect(creates.length === 1 && creates[0].body.agentKind === 'opencode' && creates[0].body.prompt === 'Check the build', 'one OpenCode chat with its prompt');
      await p.click('.row-agent:has(.chat-agent.opencode)', { button: 'right' });
      await p.click('.cm-item:has-text("Copy Resume Command")');
      await p.waitForSelector('.toast:has-text("opencode -s ")');
      await p.click('.row-agent:has(.chat-agent.opencode)', { button: 'right' });
      expect(!await p.locator('.cm-item:has-text("Branch…")').count(), 'no Branch for OpenCode');
      await p.keyboard.press('Escape');
    } finally { await ctx.close(); }
  });

  await check('Claude on another provider: Add Account with an address and a key, a Space picks it, Usage shows no Anthropic limits', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.ab-usage');
      await p.click('.us-add');
      await p.waitForSelector('.sign-in h3:has-text("Add a Claude account")');
      await p.click('.si-methods .acct-opt:has-text("Another provider")');
      expect(await p.locator('.si-methods .acct-opt.on .ao-label').evaluate((e) => e.clientWidth > 0 && e.scrollWidth <= e.clientWidth), 'the method name is not cut off by its hint');
      expect((await p.locator('.si-email').count()) === 0 && (await p.locator('.si-start').innerText()).trim() === 'Add', 'the provider form');
      await p.click('.si-provider-baseUrl');
      await p.keyboard.type('api.deepseek.example');
      await p.click('.si-provider-token');
      await p.keyboard.type('sk-fixture');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.sign-in .acct-error:has-text("address")');
      await p.fill('.si-provider-baseUrl', '');
      await p.click('.si-provider-baseUrl');
      await p.keyboard.type('https://api.deepseek.example/anthropic');
      await p.click('.si-provider-model');
      await p.keyboard.type('deepseek-chat');
      await p.click('.si-start');
      await p.waitForSelector('.sign-in', { state: 'detached' });
      // The toast says what was added and where to choose it.
      const added = p.locator('.toast:has-text("Added")');
      await added.waitFor();
      expect((await added.locator('.toast-title').innerText()).trim() === 'Added deepseek-chat · api.deepseek.example' && /Accounts/.test(await added.innerText()), await added.innerText());
      const sent = await p.evaluate(() => globalThis.__orbitFixtureRequests.filter((r) => r.path === '/api/accounts/provider').map((r) => r.body));
      expect(sent.length === 2 && sent[1].baseUrl === 'https://api.deepseek.example/anthropic' && sent[1].token === 'sk-fixture' && sent[1].model === 'deepseek-chat', JSON.stringify(sent));
      const card = p.locator('.us-card:has-text("deepseek-chat · api.deepseek.example")');
      await card.waitFor();
      expect((await card.innerText()).includes('limits and prices are the provider’s') && !(await card.innerText()).includes('5-hour window'), await card.innerText());
      // A Space picks it in Accounts…
      await p.click('.ab-space[data-space="research"]');
      await p.click('.space-meta .acct-chip[data-agent="claude"]');
      await p.click('.acct-dialog .acct-opt[data-acct="deepseek"]');
      expect((await p.locator('.acct-dialog .acct-opt[data-acct="deepseek"]').innerText()).includes('Another provider'), 'the provider account in the list');
      await p.click('.acct-dialog .acct-apply');
      await p.waitForSelector('.space-meta .acct-chip[data-agent="claude"]:has-text("deepseek-chat")');
    } finally { await ctx.close(); }
  });

  await check('Orbit: one setup for every Space, a chat from the new chat form, Copy Resume Command, no Branch', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      const chip = p.locator('.space-meta .acct-chip[data-agent="orbit"]');
      expect((await chip.innerText()).includes('gpt-6.2-sol') && !(await chip.getAttribute('class')).includes('signed-out'), `Orbit chip: ${await chip.innerText()}`);
      await chip.click();
      await p.waitForSelector('.acct-agents [data-agent="orbit"][aria-selected="true"]');
      const dialog = p.locator('.acct-dialog');
      expect((await dialog.innerText()).includes('codex login') && !await dialog.locator('.acct-new').count(), 'Orbit runs on the sign-in of Codex');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+n');
      await p.click('.nf-agent [data-agent="orbit"]');
      await p.click('.new-form .nf-prompt');
      await p.keyboard.type('Check the build');
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.row-agent .chat-agent.orbit');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Orbit'));
      const creates = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter(r => r.path === '/api/agents' && r.method === 'POST'));
      expect(creates.length === 1 && creates[0].body.agentKind === 'orbit' && creates[0].body.prompt === 'Check the build', 'one Orbit chat with its prompt');
      await p.click('.row-agent:has(.chat-agent.orbit)', { button: 'right' });
      await p.click('.cm-item:has-text("Copy Resume Command")');
      await p.waitForSelector('.toast:has-text("orbit-agent --resume ")');
      await p.click('.row-agent:has(.chat-agent.orbit)', { button: 'right' });
      expect(!await p.locator('.cm-item:has-text("Branch…")').count(), 'no Branch for Orbit');
      await p.keyboard.press('Escape');
    } finally { await ctx.close(); }
  });

  await check('Codex: a second account per Space, sign-in, a Codex chat from the new chat form', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      // Northwind's header: Claude (signed out) and Codex (signed in) chips
      await p.waitForSelector('.space-meta .acct-chip[data-agent="claude"].signed-out');
      const codexChip = p.locator('.space-meta .acct-chip[data-agent="codex"]');
      expect((await codexChip.innerText()).includes('dev@personal.example'), `codex chip: ${await codexChip.innerText()}`);

      // A separate Codex account for Northwind, then its sign-in (codex login: no email, no code)
      await codexChip.click();
      await p.waitForSelector('.acct-dialog h3:has-text("Accounts for Northwind")');
      await p.waitForSelector('.acct-agents [data-agent="codex"][aria-selected="true"]');
      await p.click('.acct-dialog .acct-new');
      await p.click('.acct-apply:has-text("Apply and sign in")');
      await p.waitForSelector('.sign-in h3:has-text("Sign in to Codex for Northwind")');
      expect((await p.locator('.sign-in .si-email').count()) === 0, 'the Codex sign-in should not ask for an email');
      await p.click('.si-start');
      await p.waitForSelector('.si-url .si-open', { timeout: 4000 });
      await p.waitForSelector('.si-done', { timeout: 6000 });
      await p.waitForSelector('.sign-in', { state: 'detached', timeout: 4000 });
      await p.waitForFunction(() => document.querySelector('.space-meta .acct-chip[data-agent="codex"]')?.title.includes('~/.codex-accounts/northwind'));
      await p.waitForSelector('.space-meta .acct-chip[data-agent="claude"].signed-out'); // the Claude account did not change

      // A new empty Codex chat opens the regular terminal immediately.
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form .nf-agent');
      await p.click('.nf-agent [data-agent="codex"]');
      await p.click('.new-form input.input');
      await p.keyboard.type('codex-smoke');
      expect(await p.locator('.new-form .btn.primary').isEnabled(), 'an empty Codex chat can open');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.tab.active:has-text("codex-smoke")');
      expect(!(await p.locator('.group .first-message').count()), 'Create opened a draft form instead of the Codex terminal');
      await p.waitForSelector('.row-agent:has-text("codex-smoke") .chat-agent.codex');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('OpenAI Codex'));
      await p.waitForFunction(() => document.activeElement?.classList.contains('xterm-helper-textarea'));
      const creates = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter(r => r.path === '/api/agents' && r.method === 'POST'));
      expect(creates.length === 1 && creates[0].body.agentKind === 'codex' && !creates[0].body.persistEmpty && !creates[0].body.prompt, 'Create starts one Codex terminal with no prompt (a stable native ID)');
      // Its first message gives it the real id: the same tab stays, now on that id (agent_renamed)
      const realId = await p.evaluate(() => globalThis.__orbitFixtureType('codex-smoke', 'hello'));
      expect(realId && !realId.startsWith('codex-new-'), `the first message gave a real id: ${realId}`);
      await p.waitForFunction((id) => document.querySelector(`.tab.active[data-key="agent:${id}"], .tab.active`)?.textContent.includes('codex-smoke'), realId);
      expect((await p.locator('.tab:has-text("codex-smoke")').count()) === 1, 'one codex-smoke tab after the rename');

      // Its menu: no VS Code, a codex resume command
      await p.click('.row-agent:has-text("codex-smoke")', { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Copy Resume Command")');
      expect((await p.locator('.cm-item:has-text("Open in VS Code")').count()) === 0, 'Codex chats do not open in VS Code');
      await p.keyboard.press('Escape');

      // The form remembers Codex for this Space
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.nf-agent [data-agent="codex"][aria-checked="true"]');
      await p.locator('.new-form .btn.primary').click();
      await p.locator('.tab.active:has-text("codex")').waitFor(); // Codex's name until its first message
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('OpenAI Codex') && document.activeElement?.classList.contains('xterm-helper-textarea'));
      expect(!(await p.locator('.first-message').count()), 'an unnamed chat also opens directly in Codex');
      expect(!(await p.locator('.xterm-rows').innerText()).includes('rg --files'), 'the empty terminal contains an earlier command');
    } finally {
      await ctx.close();
    }
  });

  await check('no Claude Code CLI: New Chat picks Codex, also in an open form, and says how to install Claude Code; nothing offers a sign-in; with no agent, Create waits; the install shows without a reload', async () => {
    const COMMAND = 'curl -fsSL https://claude.ai/install.sh | bash';
    const installed = (p, kind, on) => p.evaluate(([k, v]) => globalThis.__orbitFixtureInstalled(k, v), [kind, on]);
    const agent = (p, kind) => p.locator(`.new-form .nf-agent [data-agent="${kind}"]`);
    const posts = (p) => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/agents').map((r) => r.body));
    const world = async (viewport, query = '') => {
      const ctx = await browser.newContext({ viewport, colorScheme: 'dark' });
      const p = await ctx.newPage();
      watch(p);
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${query}`);
      return { ctx, p };
    };

    let { ctx, p } = await world({ width: 1440, height: 900 });
    try {
      const claudeChip = '.space-meta .acct-chip[data-agent="claude"]';
      await p.waitForSelector(claudeChip);
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form [data-agent="claude"][aria-checked="true"]');
      expect((await p.locator('.install-cli').count()) === 0, 'an installed Claude Code is said to be missing');
      await installed(p, 'claude', false);
      await p.waitForSelector('.new-form [data-agent="codex"][aria-checked="true"]');
      expect(await agent(p, 'claude').isDisabled(), 'Claude Code can be picked');
      expect((await agent(p, 'claude').getAttribute('title')).includes(COMMAND), 'its tooltip does not say how to install it');
      const note = (await p.locator('.new-form .install-cli').innerText()).replace(/\s+/g, ' ').trim();
      expect(note === `Claude Code is not installed. Run this in a terminal: ${COMMAND}`, `note: ${note}`);
      // The Space header, as without Codex: no chip. Accounts…: Codex's page.
      expect((await p.locator(claudeChip).count()) === 0 && (await p.locator('.space-meta .acct-chip[data-agent="codex"]').count()) === 1, 'the Space header offers Claude');
      await p.click('.new-form .btn.primary');
      await p.waitForSelector('.new-form', { state: 'detached' });
      const made = await posts(p);
      expect(made.length === 1 && made[0].agentKind === 'codex', `POST /api/agents ${JSON.stringify(made)}`);
      await p.click('.space-menu-btn');
      await p.click('.cm-item:has-text("Accounts…")');
      await p.waitForSelector('.acct-dialog .acct-list[aria-label="Codex account"]');
      await p.keyboard.press('Escape');
      // Usage: no Sign in for it.
      await p.click('.ab-usage');
      await p.waitForSelector('.us-card:has-text("Claude Code is not installed: its limits show once it is.")');
      expect((await p.locator('.us-card .link:has-text("Sign in")').count()) === 0, 'Usage offers to sign in');

      // Only Antigravity: it is picked. No agent: nothing to create with, and Enter does nothing either.
      await installed(p, 'codex', false);
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form [data-agent="antigravity"][aria-checked="true"]');
      await p.click('.new-form .btn:has-text("Cancel")');
      for (const kind of ['antigravity', 'qwen', 'kimi', 'opencode', 'orbit']) await installed(p, kind, false);
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form [data-agent="antigravity"]:disabled');
      expect(await agent(p, 'claude').isDisabled() && await agent(p, 'codex').isDisabled(), 'an agent that is not installed can be picked');
      expect(await p.locator('.new-form .btn.primary').isDisabled(), 'Create is on with no agent');
      await p.click('.new-form input.input');
      await p.keyboard.press('Enter');
      await wait(200);
      expect((await posts(p)).length === 1 && (await p.locator('.new-form').count()) === 1, 'Enter created a chat with no agent');
      await p.click('.new-form .btn:has-text("Cancel")');
      await p.click('.space-menu-btn');
      await p.click('.cm-item:has-text("Accounts…")');
      await p.waitForSelector('.acct-dialog .install-cli');
      expect((await p.locator('.acct-dialog .acct-apply').innerText()) === 'Apply' && await p.locator('.acct-dialog .acct-apply').isDisabled(), 'Accounts offers to sign in');
      await p.keyboard.press('Escape');
      await p.click('.us-add');
      await p.waitForSelector('.sign-in .install-cli');
      expect((await p.locator('.sign-in .si-start').count()) === 0, 'Add Account can start with no Claude Code');
      await p.keyboard.press('Escape');

      // Installed while the form is open: it can be picked, and is (Codex was not this Space's choice).
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form .install-cli');
      await installed(p, 'codex', true);
      await p.waitForSelector('.new-form [data-agent="codex"][aria-checked="true"]');
      await installed(p, 'claude', true);
      await p.waitForSelector('.new-form [data-agent="claude"][aria-checked="true"]');
      expect((await p.locator('.install-cli').count()) === 0 && await p.locator('.new-form .btn.primary').isEnabled(), 'the form did not follow the install');
      await p.waitForSelector(claudeChip);
    } finally {
      await ctx.close();
    }

    // The mobile layout, in a narrow window and switched on in a wide one: the same form, as a sheet.
    for (const width of [390, 1280]) {
      ({ ctx, p } = await world({ width, height: 760 }));
      try {
        if (width > 768) await p.click('.titlebar .layout-switch');
        await p.waitForSelector('.app.simple .m-space-row:has-text("Northwind")');
        await installed(p, 'claude', false);
        await p.click('.m-space-row:has-text("Northwind")');
        await p.click('.m-space .m-compose');
        await p.waitForSelector('.m-nc-btn[data-agent="codex"]');
        await p.click('.m-nc-btn[data-agent]');
        expect(await p.locator('.m-nc-row[data-agent="claude"]').first().isDisabled(), `${width} px: Claude Code can be picked`);
        await p.click('.m-nc-back');
        expect((await p.locator('.m-new-chat .install-cli').innerText()).includes(COMMAND), `${width} px: the form does not say how to install it`);
        const wide = await p.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('.m-create-body')].map((e) => e.scrollWidth - e.clientWidth)));
        expect(wide <= 0, `${width} px: the command makes the sheet ${wide}px too wide`);
        for (const kind of ['codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit']) await installed(p, kind, false);
        await p.waitForSelector('.m-new-chat .btn.primary:disabled');
        await installed(p, 'claude', true);
        await p.waitForSelector('.m-nc-btn[data-agent="claude"]');
        await p.waitForSelector('.m-nc-start:enabled');
        expect((await p.locator('.install-cli').count()) === 0 && await p.locator('.m-new-chat .btn.primary').isEnabled(), `${width} px: the form did not follow the install`);
      } finally {
        await ctx.close();
      }
    }

    // A first start with no agent: the tour goes on to the form, not to a sign-in that cannot work.
    ({ ctx, p } = await world({ width: 1440, height: 900 }, '&demo=new'));
    try {
      await p.waitForSelector('.tour-card:has-text("Pick the folder you work in")');
      for (const kind of ['claude', 'codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit']) await installed(p, kind, false);
      await p.click('.start-actions .ns-sugg:has-text("~/work/acme")');
      await p.click('.ns-create');
      await p.waitForSelector('.tour-card:has-text("Start a chat in a project")');
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.tour-card:has-text("Set up an agent")');
      await p.waitForSelector('.new-form .install-cli');
      expect((await p.locator('.tour-card button:has-text("Sign In…")').count()) === 0, 'the tour offers to sign in');
    } finally {
      await ctx.close();
    }
  });

  await check('texts name the computer they are about: the install command is for the one the Space is on, also from Real for Windows; a share and New Space say PC, server or Mac', async () => {
    const at = async (query, fn) => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      const p = await ctx.newPage();
      watch(p);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${query}`);
        await p.waitForSelector('.row-agent');
        await fn(p);
      } finally {
        await ctx.close();
      }
    };
    const note = async (p) => (await p.locator('.new-form .install-cli').innerText()).replace(/\s+/g, ' ').trim();
    await at('&machines=1&host=windows', async (p) => {
      await p.evaluate(() => globalThis.__orbitFixtureInstalled('claude', false));
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form .install-cli');
      const here = await note(p);
      expect(here === 'Claude Code is not installed. Run this in PowerShell: irm https://claude.ai/install.ps1 | iex', `here: ${here}`);
      await p.keyboard.press('Escape');
      await p.click('.ab-space[data-space="lab~Hm7kQ2xa"]');
      await p.waitForSelector('.pane-title-machine:text-is("Homelab")');
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form .install-cli');
      const there = await note(p);
      expect(there === 'Claude Code is not installed on Homelab. Run this there, in a terminal: curl -fsSL https://claude.ai/install.sh | bash', `on Homelab: ${there}`);
      const tip = await p.locator('.new-form [data-agent="claude"]').getAttribute('title');
      expect(tip.includes('install.sh'), `its tooltip: ${tip}`);
      expect((await p.locator('.new-form .nf-account-pick').count()) === 0, "this computer's accounts are offered for a chat on Homelab");
    });
    for (const [query, name, where] of [['', 'Mac', 'This Mac'], ['&host=windows', 'PC', 'This PC'], ['&host=server', 'server', 'This computer']]) {
      await at(`&machines=1${query}`, async (p) => {
        await p.click('.ab-add');
        await p.click('.cm-item:has-text("New Space…")');
        await p.waitForSelector('.ns-dialog .ns-where');
        const here = await p.locator('.ns-where button').first().innerText();
        expect(here === where, `New Space: ${here}`);
        await p.keyboard.press('Escape');
        await p.waitForSelector('.ns-dialog', { state: 'detached' });
        await p.locator('.row-agent').first().click({ button: 'right' });
        await p.getByText('Share from Here…', { exact: true }).click();
        await p.getByRole('button', { name: 'Review share' }).click();
        const field = await p.locator('.share-field:has(#git-destination) p').innerText();
        expect(field.endsWith(`Real remembers it on this ${name}.`), `share: ${field}`);
      });
    }
  });

  await check('Claude Code\'s warning about Full Access was never accepted, on a server that cannot show it: New Chat says what to run and keeps what was typed, on the desktop, in the mobile layout and in a narrow window; a resume says it in a notice that stays; accepted, Create works', async () => {
    const COMMAND = 'claude --dangerously-skip-permissions';
    const accepted = (p, yes) => p.evaluate((v) => globalThis.__orbitFixtureAccepted(v, false), yes);
    for (const [viewport, layout] of [[{ width: 1440, height: 900 }], [{ width: 1280, height: 760 }, 'mobile'], [{ width: 390, height: 760 }]]) {
      const narrow = viewport.width < 500 || !!layout; // the form is a sheet, over the list of chats
      const ctx = await browser.newContext({ viewport, colorScheme: 'dark' });
      const p = await ctx.newPage();
      watch(p);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        if (layout) await p.click('.titlebar .layout-switch');
        await p.waitForSelector(narrow ? '.app.simple .m-space-row:has-text("Personal")' : '.space-meta .acct-chip[data-agent="claude"]');
        await accepted(p, false);
        // Research and Personal: signed in to Claude (Northwind's account is not)
        if (narrow) {
          await p.click('.m-space-row:has-text("Personal")');
          await p.click('.m-space .m-compose');
        } else {
          await p.click('.ab-space[data-space="research"]');
          await p.waitForSelector('.space-view .pane-title:has-text("Research")');
          await p.keyboard.press('Meta+n');
        }
        const form = narrow ? '.m-new-chat' : '.new-form';
        await p.waitForSelector(narrow ? '.m-nc-btn[data-agent="claude"]' : `${form} [data-agent="claude"][aria-checked="true"]`);
        if (narrow) {
          await pickPlace(p, '');
          await p.click('.m-nc-more');
        } else await p.selectOption(`${form} .nf-project`, ''); // General: no question about trusting a project's folder
        await p.click(`${form} .nf-prompt`);
        await p.keyboard.type('Write the first test');
        await p.selectOption(`${form} .nf-permissions`, 'full');
        expect((await p.locator('.install-cli').count()) === 0, 'it is said before Claude Code refused');
        await p.click(`${form} .btn.primary`);
        await p.waitForSelector(`${form} .install-cli[role="alert"]`);
        const note = (await p.locator(`${form} .install-cli`).innerText()).replace(/\s+/g, ' ').trim();
        expect(note.includes('run this in a terminal') && note.endsWith(COMMAND), `note: ${note}`);
        expect((await p.locator('.toast-error').count()) === 0, 'an error toast as well');
        expect((await p.locator(`${form} .nf-prompt`).inputValue()) === 'Write the first test', 'the prompt is gone');
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide <= 0, `the command makes the page ${wide}px wider than the window`);
        // all of it can be read: the form grew, and its end came into view
        const seen = await p.locator(`${form} .install-cli button, ${form} .btn.primary`).evaluateAll((l) => l.map((el) => {
          const b = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 3));
        }));
        expect(seen.length === 2 && seen.every(Boolean), `the command, Create in view: ${seen}`);
        if (process.env.SMOKE_SHOTS) await p.screenshot({ path: path.join(process.env.SMOKE_SHOTS, `accept-${viewport.width}.png`) });
        // another agent: not its warning
        const agent = (kind) => (narrow ? pickAgent(p, kind) : p.click(`${form} [data-agent="${kind}"]`));
        await agent('codex');
        expect((await p.locator(`${form} .install-cli`).count()) === 0, "Codex shows Claude Code's warning");
        await agent('claude');
        await accepted(p, true);
        await p.click(`${form} .btn.primary`);
        await p.waitForSelector(form, { state: 'detached' });
        if (narrow) continue;
        await accepted(p, false);
        await p.click('.row-agent:has-text("wiki-cleanup")', { button: 'right' });
        await p.click('.cm-item:has-text("Resume")');
        await p.waitForSelector('.toast-error:has-text("Resume failed")');
        const toast = await p.locator('.toast-error').innerText();
        expect(toast.includes(COMMAND) && toast.includes('Copy Command'), `notice: ${toast}`);
        await wait(8500);
        expect((await p.locator('.toast-error').count()) === 1, 'the notice went by itself');
      } finally {
        await ctx.close();
      }
    }
  });

  await check('a new chat from ⌘K or ⌥Space starts the agent New Chat would: the installed one, and the one this Space used last', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const installed = (p, kind, on) => p.evaluate(([k, v]) => globalThis.__orbitFixtureInstalled(k, v), [kind, on]);
    const made = (p) => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/agents').map((r) => r.body));
    // → the body of the POST that this request, sent with `key`, made
    const send = async (p, text, key) => {
      const n = (await made(p)).length;
      if (!(await p.locator('.pal-input').count())) await p.keyboard.press('Meta+k');
      await p.fill('.pal-input', text);
      await p.waitForSelector('.pal-item.route.top.sel:has-text("New chat")');
      await p.waitForFunction(() => !document.querySelector('.pal-section-title .spinner'));
      await p.keyboard.press(key);
      await p.waitForFunction((k) => globalThis.__orbitFixtureRequests.filter((r) => r.method === 'POST' && r.path === '/api/agents').length > k, n);
      return (await made(p)).pop();
    };
    try {
      const p = await ctx.newPage();
      watch(p);
      await p.addInitScript(() => localStorage.setItem('orbit.selectedSpace', '"research"'));
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      let body = await send(p, 'haiku databases poem', 'Meta+Enter');
      expect(!body.agentKind, `with both installed: ${JSON.stringify(body)}`);
      await installed(p, 'claude', false);
      body = await send(p, 'limerick compilers verse', 'Meta+Enter');
      expect(body.agentKind === 'codex' && body.prompt === 'limerick compilers verse', `only Codex, sent: ${JSON.stringify(body)}`);
      await p.waitForSelector('.toast:has-text("Created")');
      body = await send(p, 'sonnet parsers stanza', 'Enter');
      expect(body.agentKind === 'codex' && !body.prompt, `only Codex, opened: ${JSON.stringify(body)}`);
      await p.waitForSelector('.tab.active:has-text("sonnet")');
      // Both installed, Codex picked here last time: New Chat starts with it, and so does a request.
      await installed(p, 'claude', true);
      await p.evaluate(() => localStorage.setItem('orbit.agentKind', '{"research":"codex"}'));
      body = await send(p, 'ballad linkers chorus', 'Meta+Enter');
      expect(body.agentKind === 'codex', `Codex used last: ${JSON.stringify(body)}`);
      await p.evaluate(() => localStorage.removeItem('orbit.agentKind'));

      // The ⌥Space palette is a page of its own; it loads the Spaces again each time it shows.
      const q = await ctx.newPage();
      watch(q);
      await q.addInitScript(() => localStorage.setItem('orbit.selectedSpace', '"research"'));
      await q.goto(`http://127.0.0.1:${PORT}/?palette=1&fixtures=1`);
      await q.waitForSelector('.palette.panel .pal-input:not([disabled])');
      await installed(q, 'claude', false);
      await q.evaluate(() => window.dispatchEvent(new Event('blur')));
      await wait(400);
      await q.evaluate(() => window.dispatchEvent(new Event('focus')));
      await wait(400);
      body = await send(q, 'limerick compilers verse', 'Meta+Enter');
      expect(body.agentKind === 'codex', `⌥Space: ${JSON.stringify(body)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('a server slow to answer at the start is waited for: the sample chats never show in place of the user\'s own', async () => {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    let probes = 0;
    try {
      await ctx.routeWebSocket(/\/ws\/events/, (ws) => ws.send(JSON.stringify({ type: 'agents', agents: [] })));
      await ctx.route('**/api/**', (route) => {
        const u = new URL(route.request().url());
        const json = (body) => route.fulfill({ json: body });
        // the first question gets no answer (the page gives up on it), the second fails, the third is answered
        if (u.pathname === '/api/health') return ++probes === 1 ? undefined : probes === 2 ? route.abort() : json({ ok: true });
        if (u.pathname === '/api/spaces') return json([{ id: 'home', title: 'Home', root: '/Users/dev/home', projects: [] }]);
        if (u.pathname === '/api/accounts') return json({ accounts: [], loginChanges: [] });
        return json(u.pathname === '/api/agents' || u.pathname === '/api/notes' ? [] : {});
      });
      const p = await ctx.newPage();
      await p.goto(`http://127.0.0.1:${PORT}/`);
      await p.waitForSelector('.splash:has-text("Connecting to Real…")');
      await p.waitForSelector('.statusbar');
      const text = await p.locator('body').innerText();
      expect(!/Northwind|Fixtures/.test(text) && /Home/i.test(text) && probes === 3, `after ${probes} questions: ${text.slice(0, 300)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('a sign-in state found while the page loads, before its events connect, shows without a reload', async () => {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
    const account = (agent, st) => ({ id: agent === 'claude' ? 'default' : agent, agent, configDir: null, isDefault: true, label: 'Default', loggedIn: null, email: null, orgName: null, problem: null, spaces: ['home'], ...st });
    let asked = 0;
    try {
      // The server sent its "spaces" event before this socket opened, so none comes.
      await ctx.routeWebSocket(/\/ws\/events/, (ws) => ws.send(JSON.stringify({ type: 'agents', agents: [] })));
      await ctx.route('**/api/**', (route) => {
        const u = new URL(route.request().url());
        const json = (body) => route.fulfill({ json: body });
        if (u.pathname === '/api/health') return json({ ok: true });
        if (u.pathname === '/api/agents' || u.pathname === '/api/notes') return json([]);
        const checked = u.pathname === '/api/spaces' ? asked++ > 0 : true;
        const claude = account('claude', checked ? { loggedIn: true, email: 'dev@personal.example', orgName: 'Northwind', label: 'Northwind' } : {});
        const [codex, antigravity] = ['codex', 'antigravity'].map((k) => account(k, checked ? { loggedIn: false, problem: 'not_installed' } : {}));
        if (u.pathname === '/api/spaces') return json([{ id: 'home', title: 'Home', root: '/Users/dev/home', projects: [], account: claude, accounts: { claude, codex, antigravity } }]);
        if (u.pathname === '/api/accounts') return json({ accounts: [claude, codex], loginChanges: [] });
        return json({});
      });
      const p = await ctx.newPage();
      watch(p);
      await p.goto(`http://127.0.0.1:${PORT}/`);
      await p.waitForSelector('.space-meta .acct-chip[data-agent="claude"]:has-text("dev@personal.example")');
      for (const k of ['codex', 'antigravity']) await p.waitForSelector(`.space-meta .acct-chip[data-agent="${k}"]`, { state: 'detached' });
      expect((await p.locator('.acct-chip.unchecked').count()) === 0, 'an account still counts as not checked');
    } finally {
      await ctx.close();
    }
  });

  await check('Permissions of a new chat: the default from Settings, another for one chat, only for agents that have them; Full Access shows Claude Code\'s warning in Real, and the chat starts once, as typed, after the user accepts it', async () => {
    for (const viewport of [{ width: 1280, height: 820 }, { width: 390, height: 760 }]) {
      const narrow = viewport.width < 500;
      const ctx = await browser.newContext({ viewport, colorScheme: narrow ? 'light' : 'dark' });
      const p = await ctx.newPage();
      watch(p);
      const shot = (name) => process.env.SMOKE_SHOTS && p.screenshot({ path: path.join(process.env.SMOKE_SHOTS, `permissions-${name}-${viewport.width}.png`) });
      const created = () => p.evaluate(() => globalThis.__orbitFixtureCreated);
      const form = narrow ? '.m-new-chat' : '.new-form';
      const open = async () => {
        if (narrow) await p.click('.m-space .m-compose');
        else await p.keyboard.press('Meta+n');
        if (narrow) {
          await pickPlace(p, '');
          await p.click('.m-nc-more');
          await p.waitForSelector(`${form} .nf-permissions`);
        } else {
          await p.waitForSelector(`${form} .nf-permissions`);
          await p.selectOption(`${form} .nf-project`, '');
        }
      };
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        if (narrow) await p.click('.m-space-row:has-text("Personal")');
        else {
          await p.click('.ab-space[data-space="research"]');
          await p.waitForSelector('.space-view .pane-title:has-text("Research")');
        }
        await p.evaluate(() => globalThis.__orbitFixtureAccepted(false));
        await open();
        const select = p.locator(`${form} .nf-permissions`);
        expect((await select.inputValue()) === 'auto', `the default: ${await select.inputValue()}`);
        const options = await select.locator('option').allInnerTexts();
        expect(options.join('|') === 'Ask · edits and commands|Auto · asks when risky|Full Access · never asks', options.join('|'));
        if (!narrow) {
          await p.click(`${form} [data-agent="opencode"]`);
          expect((await select.count()) === 0, 'OpenCode shows a choice it does not have');
          await p.click(`${form} [data-agent="claude"]`);
        }
        await p.click(`${form} .nf-prompt`);
        await p.keyboard.type('Write the first test');
        await select.selectOption('full');
        await shot('form');
        await p.click(`${form} .btn.primary`);
        await p.waitForSelector('.modal.accept .xterm-rows:has-text("Bypass Permissions mode")');
        expect((await created()) == null || (await p.locator(form).count()) === 1, 'the form closed before the chat started');
        await shot('accept');
        // No, exit: nothing starts, the form stays as typed
        await p.keyboard.press('Enter');
        await p.waitForSelector('.modal', { state: 'detached' });
        expect((await p.locator(`${form} .nf-prompt`).inputValue()) === 'Write the first test', 'the prompt is gone');
        expect((await p.locator('.toast-error').count()) === 0, 'an error for the user\'s own No');
        // Yes, I accept
        await p.click(`${form} .btn.primary`);
        await p.waitForSelector('.modal.accept .xterm-rows:has-text("Yes, I accept")');
        if (narrow) for (const key of ['Down', 'Enter']) await p.click(`.modal.accept .btn[aria-label="${key}"]`);
        else {
          await p.keyboard.press('ArrowDown');
          await p.keyboard.press('Enter');
        }
        await p.waitForSelector(form, { state: 'detached' });
        const c = await created();
        expect(c.permissions === 'full' && c.prompt === 'Write the first test', JSON.stringify(c));
        expect((await p.locator('.modal').count()) === 0, 'the window stays');
        if (narrow) continue;
        // Settings: the default, which an open form follows
        await p.keyboard.press('Meta+Comma');
        const row = p.locator('.sp-seg[aria-label="Permissions of new chats"]');
        await row.waitFor();
        expect((await row.locator('.on').innerText()) === 'Auto', await row.innerText());
        await row.scrollIntoViewIfNeeded();
        await shot('settings');
        await open();
        await row.locator('button:has-text("Ask")').click();
        await p.waitForFunction((f) => document.querySelector(`${f} .nf-permissions`).value === 'ask', form);
        await p.click(`${form} .btn.primary`);
        await p.waitForSelector(form, { state: 'detached' });
        expect((await created()).permissions === 'ask', JSON.stringify(await created()));
      } finally {
        await ctx.close();
      }
    }
  });

  await check('Trust folder and retry: when the agent still does not trust the folder, it says what to do once and keeps the form', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on('pageerror', (e) => errors.push(e.message));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.evaluate(() => (globalThis.__orbitTrustFails = true));
      await p.click('.ab-space[data-space="personal"]');
      await p.waitForSelector('.space-view .pane-title:has-text("Personal")');
      await p.keyboard.press('Meta+n');
      await p.waitForSelector('.new-form [data-agent="claude"][aria-checked="true"]');
      await p.selectOption('.new-form .nf-project', 'blog');
      await p.click('.new-form .nf-prompt');
      await p.keyboard.type('Write the first post');
      await p.click('.new-form .btn.primary');
      await p.click('.modal .btn.primary:has-text("Trust folder and retry")');
      await p.waitForSelector('.toast-error:has-text("a question of its own first")');
      expect((await p.locator('.modal').count()) === 0, 'it asks the same question again');
      expect((await p.locator('.new-form .nf-prompt').inputValue()) === 'Write the first post', 'the prompt is gone');
      await p.evaluate(() => (globalThis.__orbitTrustFails = false));
      await p.click('.new-form .btn.primary');
      await p.click('.modal .btn.primary:has-text("Trust folder and retry")');
      await p.waitForSelector('.new-form', { state: 'detached' });
    } finally {
      await p.close();
    }
  });

  await check('App Icon: only in an app that has the choice; a click and the arrows change it, Try It of its window opens it; each picture is there', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => {
        window.__posted.push(m);
        if (m.type === 'appIcon') setTimeout(() => window.orbitApp.appIcon(m.id)); // as the app answers
      } } } };
    });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+,');
      await p.waitForSelector('[data-setting="theme"]');
      expect(!(await p.locator('[data-setting="appIcon"]').count()), 'offered by an app without the choice');
      await p.evaluate(() => window.orbitApp.appIcon('classic'));
      const icons = p.locator('[data-setting="appIcon"] [role="radio"]');
      await icons.first().waitFor();
      expect((await icons.count()) === 10, `${await icons.count()} icons`);
      const on = () => p.locator('[data-setting="appIcon"] [aria-checked="true"]').innerText();
      await icons.nth(3).click();
      await p.waitForFunction(() => document.querySelector('[data-setting="appIcon"] [aria-checked="true"]').innerText === 'Blocks');
      await p.keyboard.press('ArrowRight');
      await p.waitForFunction(() => document.querySelector('[data-setting="appIcon"] [aria-checked="true"]').innerText === 'Sunrise');
      expect(await p.evaluate(() => document.activeElement?.getAttribute('aria-checked') === 'true'), 'the keyboard stayed behind');
      const sent = await p.evaluate(() => window.__posted.filter((m) => m.type === 'appIcon').map((m) => m.id).join());
      expect(sent === 'blocks,sunrise', `sent: ${sent}`);
      await p.evaluate(() => window.orbitApp.appIcon('nope'));
      expect((await on()) === 'Sunrise', 'an unknown icon was taken');
      await p.evaluate(async () => {
        const imgs = [...document.querySelectorAll('.sp-icons img')];
        imgs.forEach((i) => { i.loading = 'eager'; });
        await Promise.all(imgs.map((i) => i.decode()));
      });
      await p.keyboard.press('Meta+1');
      await p.evaluate(() => window.__orbitOpenIntro({ id: 'app-icon', title: 'T', text: 'S', image: 'app-icon.png', button: 'Try It', action: 'app-icon' }));
      await p.waitForFunction(() => document.querySelector('.intro-art img')?.naturalWidth > 0);
      await p.click('.modal.intro .btn.primary');
      await p.waitForFunction(() => document.activeElement?.closest('[data-setting="appIcon"]') && document.activeElement.innerText === 'Sunrise');
    } finally {
      await ctx.close();
    }
  });

  await check('new feature: the newest one once, in a quiet moment; not to someone new, not over Needs you or the palette; Esc and Not Now close it; an older one never follows', async () => {
    const entry = (id, version, more) => ({ id, version, title: `Title ${id}`, text: 'One sentence.', image: `${id}.png`, button: 'Try It', action: id, clients: ['web'], ...more });
    const list = [entry('old', '0.9.0'), entry('new', '0.10.0'), entry('phone', '0.11.0', { clients: ['iphone'] }), entry('server', '0.12.0', { needs: 'notThere' })];
    const start = async (ctx, opts) => {
      const p = await ctx.newPage();
      watch(p);
      await p.addInitScript((o) => { globalThis.__orbitIntros = o; }, { list, start: 300, quiet: 300, known: true, ...opts });
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home, .settings-page'); // the tab that was open comes back
      return p;
    };
    const seen = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('orbit.introsSeen.fixtures') || '[]'));
    const box = '.modal.intro';
    const world = () => browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
    const [one, two, three] = await Promise.all([world(), world(), world()]);
    try {
      await Promise.all([
        (async () => {
          let p = await start(one);
          await wait(1200);
          expect((await p.locator(box).count()) === 0, 'opened over Needs you');
          await p.keyboard.press('Meta+,');
          await p.waitForSelector(box);
          expect((await p.locator(`${box} h3`).innerText()) === 'Title new', 'not the newest this client and server have');
          expect(await p.evaluate(() => document.activeElement?.textContent === 'Try It'), 'Try It has no keyboard');
          await p.keyboard.press('Escape');
          await p.waitForSelector(box, { state: 'detached' });
          expect((await seen(p)).join() === 'new', `seen: ${await seen(p)}`);
          await p.close();
          p = await start(one);
          await p.keyboard.press('Meta+,');
          await wait(1200);
          expect((await p.locator(box).count()) === 0, 'shown again, or an older one after it');
        })(),
        (async () => {
          const p = await start(two, { known: false });
          await p.keyboard.press('Meta+,');
          await wait(1200);
          expect((await p.locator(box).count()) === 0, 'shown to someone new');
          expect((await seen(p)).length === list.length, 'what exists does not count as seen');
        })(),
        (async () => {
          const p = await start(three, { start: 1500 });
          await p.keyboard.press('Meta+,');
          await p.keyboard.press('Meta+k');
          await p.waitForSelector('.pal-input');
          await wait(2200);
          expect((await p.locator(box).count()) === 0, 'opened over the palette');
          await p.keyboard.press('Escape');
          await p.waitForSelector(box);
          await p.click(`${box} .btn:has-text("Not Now")`);
          await p.waitForSelector(box, { state: 'detached' });
        })(),
      ]);
    } finally {
      await Promise.all([one, two, three].map((c) => c.close()));
    }
  });

  await check('star ask: 5 replies and an hour in, when a chat finishes and you are not typing; Later: 2 days and 15 more; at most 5 times; old counters move over; gh, the browser, never, already starred', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const KEY = 'orbit.starAsk.fixtures';
    const HOUR = 3600 * 1000;
    const DAY = 24 * HOUR;
    await ctx.addInitScript(() => {
      window.__opened = [];
      window.open = (url) => (window.__opened.push(url), null);
    });
    const seed = (v) => p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY, v]);
    const saved = () => p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), KEY);
    const finish = () => p.evaluate(() => globalThis.__orbitFixtureFinish('atlas-main'));
    const card = '.toasts .star-ask';
    const due = { v: 2, turns: 40, firstAt: Date.now() - 2 * DAY, next: 0, until: 0, asks: 0, done: false };
    const quiet = async () => {
      await finish();
      await wait(2200);
      expect((await p.locator(card).count()) === 0, `asked: ${JSON.stringify(await saved())}`);
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');

      // A fresh install: the first finished reply only starts the count.
      await finish();
      await wait(2200);
      expect((await p.locator(card).count()) === 0, 'asked on the first reply');
      const first = await saved();
      expect(first.turns === 1 && first.firstAt > Date.now() - 60000, `fresh count: ${JSON.stringify(first)}`);

      // Five replies within the first hour: not yet.
      await seed({ v: 2, turns: 4, firstAt: Date.now() - 50 * 60000, next: 5, until: 0, asks: 0 });
      await quiet();

      // Four replies over an hour: the 5th asks — but not while you type.
      await seed({ v: 2, turns: 4, firstAt: Date.now() - 61 * 60000, next: 5, until: 0, asks: 0 });
      await finish();
      for (let i = 0; i < 6; i++) {
        await p.keyboard.press('Shift');
        await wait(400);
      }
      expect((await p.locator(card).count()) === 0, 'the card showed up while typing');
      await p.waitForSelector(`${card}:has-text("Enjoying Real?")`, { timeout: 5000 });
      await p.waitForSelector(`${card} .star-ask-star:has-text("Star on GitHub")`);
      expect(!(await p.evaluate(() => document.activeElement?.closest('.star-ask'))), 'the card took the focus');

      // Later: two days and 15 more replies, the same every time (no doubling).
      await p.click(`${card} .star-ask-later`);
      await p.waitForSelector(card, { state: 'detached' });
      let v = await saved();
      const days = (v.until - Date.now()) / DAY;
      expect(v.asks === 1 && v.next === 20 && days > 1.9 && days < 2.01 && !v.done && !('step' in v), `after Later: ${JSON.stringify(v)}`);
      await quiet(); // right after Later
      await seed({ ...v, turns: 15, until: Date.now() - 1000 }); // two days on, but only 11 more replies
      await quiet();
      await seed({ ...(await saved()), turns: 19 }); // and the 15th
      await finish();
      await p.waitForSelector(card, { timeout: 5000 });
      await p.click(`${card} .toast-close`); // × is Later too
      await p.waitForSelector(card, { state: 'detached' });
      v = await saved();
      expect(v.asks === 2 && v.next === 35 && (v.until - Date.now()) / DAY > 1.9, `after the second Later: ${JSON.stringify(v)}`);

      // At most five asks: the fifth is the last, like Don't ask again.
      await seed({ ...due, asks: 4 });
      await finish();
      await p.waitForSelector(card, { timeout: 5000 });
      await p.click(`${card} .star-ask-later`);
      await p.waitForSelector(card, { state: 'detached' });
      await seed({ ...(await saved()), next: 0, until: 0 });
      await quiet();
      expect((await saved()).asks === 5, `asks: ${JSON.stringify(await saved())}`);

      // Counters from before (step doubled from 20, Later waited 3 days) move to the new rhythm.
      await seed({ turns: 4, firstAt: Date.now() - 2 * HOUR, step: 20, next: 20, until: 0, done: false }); // never pressed Later
      await finish();
      await p.waitForSelector(card, { timeout: 5000 });
      await p.click(`${card} .star-ask-later`);
      await p.waitForSelector(card, { state: 'detached' });
      v = await saved();
      expect(v.v === 2 && v.asks === 1 && v.next === 20 && !('step' in v), `old, never Later: ${JSON.stringify(v)}`);
      // Later pressed at 20 replies, 2.5 days ago: due again from 15 more replies, two days after it.
      await seed({ turns: 33, firstAt: Date.now() - 9 * DAY, step: 40, next: 60, until: Date.now() + 0.5 * DAY, done: false });
      await finish();
      v = await saved();
      expect(v.v === 2 && v.turns === 34 && v.next === 35 && v.asks === 1 && v.until < Date.now() - 0.49 * DAY && !('step' in v), `old Later: ${JSON.stringify(v)}`);
      await wait(2200);
      expect((await p.locator(card).count()) === 0, 'asked before 15 more replies');
      await finish();
      await p.waitForSelector(card, { timeout: 5000 });
      await p.click(`${card} .star-ask-later`);
      await p.waitForSelector(card, { state: 'detached' });
      expect((await saved()).asks === 2, `old Later, asks: ${JSON.stringify(await saved())}`);
      // done and never stay final.
      await seed({ turns: 90, firstAt: Date.now() - 9 * DAY, step: 40, next: 0, until: 0, done: true, never: true });
      await quiet();
      v = await saved();
      expect(v.done === true && v.never === true, `old never: ${JSON.stringify(v)}`);

      // gh stars it: a thank-you, then the card goes and never comes back.
      await seed(due);
      await finish();
      await p.waitForSelector(`${card} .star-ask-star:has-text("Star on GitHub")`, { timeout: 5000 });
      await p.click(`${card} .star-ask-star`);
      await p.waitForSelector(`${card}:has-text("Thank you!")`);
      expect((await p.evaluate(() => globalThis.__orbitFixtureCalls)).includes('POST /api/star'), 'no POST /api/star');
      await p.waitForSelector(card, { state: 'detached', timeout: 4000 });
      expect((await saved()).done === true, 'starred but not done');

      // gh cannot star (missing, signed out): the button opens the repository instead.
      await seed(due);
      await p.evaluate(() => { globalThis.__orbitFixtureStar = { starred: null, ok: false }; });
      await finish();
      await p.waitForSelector(`${card} .star-ask-star:has-text("Open GitHub")`, { timeout: 5000 });
      await p.click(`${card} .star-ask-star`);
      await p.waitForSelector(card, { state: 'detached' });
      const opened = await p.evaluate(() => window.__opened);
      expect(opened.length === 1 && opened[0] === 'https://github.com/RazinAleksandr/real-app', `opened: ${JSON.stringify(opened)}`);
      expect((await saved()).done === true, 'opened GitHub but not done');

      // gh can see it but the star fails: the same button turns into Open GitHub.
      await seed(due);
      await p.evaluate(() => { globalThis.__orbitFixtureStar = { starred: false, ok: false }; });
      await finish();
      await p.waitForSelector(`${card} .star-ask-star:has-text("Star on GitHub")`, { timeout: 5000 });
      await p.click(`${card} .star-ask-star`);
      await p.waitForSelector(`${card} .star-ask-star:has-text("Open GitHub")`);
      await p.click(`${card} .toast-close`);
      await p.waitForSelector(card, { state: 'detached' });

      // Don't ask again.
      await seed(due);
      await p.evaluate(() => { globalThis.__orbitFixtureStar = { starred: false, ok: true }; });
      await finish();
      await p.waitForSelector(card, { timeout: 5000 });
      await p.click(`${card} .star-ask-never`);
      await p.waitForSelector(card, { state: 'detached' });
      v = await saved();
      expect(v.done === true && v.never === true, `after Don't ask again: ${JSON.stringify(v)}`);
      await finish();
      await wait(2200);
      expect((await p.locator(card).count()) === 0, 'asked after Don’t ask again');

      // Already starred (gh says so): never asks.
      await seed(due);
      await p.evaluate(() => { globalThis.__orbitFixtureStar = { starred: true }; });
      await finish();
      await p.waitForFunction((k) => JSON.parse(localStorage.getItem(k) || '{}').done === true, KEY, { timeout: 5000 });
      expect((await p.locator(card).count()) === 0, 'asked although already starred');

      // Settings → About: Star on GitHub, at any time.
      await p.evaluate(() => { globalThis.__orbitFixtureStar = { ok: true }; });
      await p.keyboard.press('Meta+Comma');
      await p.click('.sp-nav button:has-text("About")');
      await p.click('.sp-star');
      await p.waitForSelector('.toast:has-text("Real is starred on GitHub")');
    } finally {
      await ctx.close();
    }
  });

  await check('Report a Problem, in a Real that cannot send feedback: Settings, ⌘K and Help open the bug form with versions and no names; offline and without GitHub too', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    await ctx.addInitScript(() => {
      window.__opened = [];
      window.open = (url) => (window.__opened.push(url), null);
      const dirty = 'Northwind /Users/dev/work dev@northwind.example';
      window.__orbitFixtureAbout = {
        version: '0.12.0', user: dirty, home: '/Users/dev', spaces: ['Northwind'], system: { os: 'macos', version: '15.6', arch: 'arm64', host: dirty },
        agents: [{ agent: 'claude', version: '2.1.300', path: dirty }, { agent: 'codex', version: dirty }, { agent: dirty, version: '1.0.0' }],
      };
    });
    const last = async (n) => {
      await p.waitForFunction((n) => window.__opened.length === n, n, { timeout: 5000 });
      return p.evaluate(() => window.__opened.at(-1));
    };
    const FULL = 'https://github.com/RazinAleksandr/real-app/issues/new?template=bug_report.yml&version=0.12.0%2C%20browser&system=macOS%2015.6%2C%20arm64&agents=Claude%20Code%202.1.300%2C%20Codex';
    const SUPPORT = 'https://real-agents.dev/support/';
    const same = (got, want) => expect(got === want, `opened ${got}`);
    const palette = async (words, label) => {
      await p.keyboard.press('Meta+k');
      await p.waitForSelector('.palette input');
      await p.keyboard.type(words);
      await p.waitForSelector(`.palette .pal-item:has-text("${label}")`);
      await wait(200);
      await p.keyboard.press('Enter');
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&feedback=0`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+k');
      await p.keyboard.type('>feedback');
      await wait(200);
      expect((await p.locator('.pal-item:has-text("Send Feedback")').count()) === 0, 'Send Feedback is offered without an address');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.palette', { state: 'detached' });
      await palette('>report a problem', 'Report a Problem…');
      same(await last(1), FULL);
      await palette('>report by email', 'Report by Email…');
      same(await last(2), SUPPORT);
      await p.keyboard.press('Meta+Comma');
      await p.click('.sp-nav button:has-text("About")');
      await wait(200);
      await p.click('.sp-about-btns .btn:has-text("Report a Problem…")');
      same(await last(3), FULL);
      await p.click('.sp-about-btns .btn:has-text("Report by Email…")');
      same(await last(4), SUPPORT);
      await p.click('.titlebar .help-btn');
      await wait(200);
      await p.click('.guide-modal-foot .btn:has-text("Report a Problem…")');
      same(await last(5), FULL);
      await p.click('.guide-modal-foot .btn:has-text("Report by Email…")');
      same(await last(6), SUPPORT);
      // The server does not answer: the form opens all the same, with what the page knows.
      await ctx.addInitScript(() => { window.__orbitFixtureAbout = null; });
      await p.reload();
      await p.waitForSelector('.sp-about-btns');
      await palette('>report a problem', 'Report a Problem…');
      same(await last(1), 'https://github.com/RazinAleksandr/real-app/issues/new?template=bug_report.yml&version=browser&system=macOS');
    } finally {
      await ctx.close();
    }
  });

  await check('Send Feedback: from ⌘K, Settings, Help and the app; sends what the window shows and nothing else, keeps the text when it cannot', async () => {
    for (const engine of [chromium, webkit]) {
      const b = engine === chromium ? browser : await webkit.launch();
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      const p = await ctx.newPage();
      watch(p);
      await ctx.addInitScript(() => {
        window.__opened = [];
        window.open = (url) => (window.__opened.push(url), null);
        window.__orbitFixtureAbout = { version: '0.13.0', user: 'dev', spaces: ['Northwind'], system: { os: 'macos', version: '15.6', arch: 'arm64' }, agents: [{ agent: 'claude', version: '2.1.300' }] };
      });
      const box = '.modal.feedback';
      const answer = (how) => p.evaluate((how) => { globalThis.__orbitFixtureFeedback = how; }, how);
      const sent = () => p.evaluate(() => globalThis.__orbitFixtureSent || []);
      const words = () => p.inputValue(`${box} textarea`);
      const gone = () => p.waitForSelector(box, { state: 'detached' });
      const ABOUT = 'Real 0.13.0, macOS 15.6, arm64';
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await p.waitForSelector('.home');
        // ⌘K finds it by the old names too, and the old items are not next to it.
        await p.keyboard.press('Meta+k');
        await p.waitForSelector('.palette input');
        await p.keyboard.type('>report a problem');
        await p.waitForSelector('.palette .pal-item:has-text("Send Feedback…")');
        expect((await p.locator('.pal-item:has-text("Report a Problem…"), .pal-item:has-text("Report by Email…")').count()) === 0, 'the old items stayed in ⌘K');
        await wait(200);
        await p.keyboard.press('Enter');
        await p.waitForSelector(box);
        await p.waitForSelector(`${box} .feedback-about:has-text("Also sent: ${ABOUT}. Nothing else.")`);
        expect(await p.locator(`${box} .btn.primary`).isDisabled(), 'Send without a word');

        // Offline: the text stays, Esc and a new load keep it, and Try again is the same message.
        await answer('offline');
        await p.keyboard.type('The Map is great.');
        await p.keyboard.press('Tab');
        await p.keyboard.type('dev@northwind');
        await p.keyboard.press('Meta+Enter');
        await p.waitForSelector(`${box} .ns-error`);
        expect(!(await sent()).length, 'a wrong email was sent');
        await p.keyboard.type('.example');
        await p.keyboard.press('Meta+Enter');
        await p.waitForSelector(`${box} .ns-error:has-text("Not sent: no connection. Your text is saved here.")`);
        await p.click(`${box} .ns-error .link`);
        expect((await p.evaluate(() => window.__opened.at(-1))) === 'https://real-agents.dev/support/', 'the way to write an email');
        const first = await p.evaluate(() => JSON.parse(localStorage.getItem('orbit.feedbackDraft')).id);
        await p.keyboard.press('Escape');
        await gone();
        await p.reload();
        await p.waitForSelector('.home');
        await p.keyboard.press('Meta+Comma');
        await p.click('.sp-nav button:has-text("About")');
        expect((await p.locator('.sp-about-btns .btn:has-text("Report")').count()) === 0, 'the old buttons stayed in Settings');
        await p.click('.sp-about-btns .btn:has-text("Send Feedback…")');
        await p.waitForSelector(box);
        expect((await words()) === 'The Map is great.' && (await p.inputValue('#fb-email')) === 'dev@northwind.example', 'the text was lost');
        await answer('refused');
        await p.click(`${box} .btn.primary`);
        await p.waitForSelector(`${box} .ns-error:has-text("Your text is saved here.")`);
        await answer(null);
        await p.click(`${box} .btn.primary`);
        await gone();
        await p.waitForSelector('.toast:has-text("Thank you. A person will read it.")');
        const got = await sent();
        expect(got.length === 1 && JSON.stringify(got[0]) === JSON.stringify({ id: first, text: 'The Map is great.', email: 'dev@northwind.example', about: ABOUT }), `sent: ${JSON.stringify(got)}, first id ${first}`);
        expect((await p.evaluate(() => localStorage.getItem('orbit.feedbackDraft'))) === null, 'the sent text stayed on this computer');

        // Help; a text too long stays; the public way is a link inside.
        await p.click('.titlebar .help-btn');
        expect((await p.locator('.guide-modal-foot .btn:has-text("Report")').count()) === 0, 'the old buttons stayed in Help');
        await p.click('.guide-modal-foot .btn:has-text("Send Feedback…")');
        await p.waitForSelector(box);
        expect((await words()) === '', 'the sent text came back');
        await p.fill(`${box} textarea`, 'x'.repeat(5001));
        await p.waitForSelector(`${box} .ns-hint:has-text("1 characters too long")`);
        await p.click(`${box} .btn.primary`);
        await p.waitForSelector(`${box} .ns-error`);
        expect((await sent()).length === 1, 'a text too long was sent');
        await p.click(`${box} .feedback-public`);
        const form = await p.evaluate(() => window.__opened.at(-1));
        expect(form.startsWith('https://github.com/RazinAleksandr/real-app/issues/new?template=bug_report.yml&version=0.13.0') && !form.includes('xxx'), `the public form: ${form.slice(0, 200)}`);
        await p.click(`${box} .btn:has-text("Cancel")`);
        await gone();

        // The Mac's Help menu asks the page.
        expect(await p.evaluate(() => window.orbitApp.openFeedback()), 'orbitApp.openFeedback() said no');
        await p.waitForSelector(box);
      } finally {
        await ctx.close();
        if (b !== browser) await b.close();
      }
    }
  });

  await check('Send Feedback on the phone; the app hears whether the page can send it', async () => {
    for (const on of [true, false]) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'light' });
      const p = await ctx.newPage();
      watch(p);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${on ? '' : '&feedback=0'}`);
        await p.waitForSelector('.m-device', { state: 'attached' });
        const row = p.locator('.m-about-row:has-text("Send Feedback…")');
        expect((await row.count()) === (on ? 1 : 0), `Send Feedback rows: ${await row.count()}, the page can send: ${on}`);
        if (on) {
          await row.click();
          await p.waitForSelector('.modal.feedback');
          const size = await p.locator('.modal.feedback').boundingBox();
          expect(size.x >= 0 && size.x + size.width <= 390, `wider than the phone: ${JSON.stringify(size)}`);
          expect((await p.evaluate(() => getComputedStyle(document.querySelector('.feedback-text')).fontSize)) === '16px', 'the phone zooms into the text field');
        }
      } finally {
        await ctx.close();
      }
      const mac = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const m = await mac.newPage();
      watch(m);
      await mac.addInitScript(() => {
        window.__posted = [];
        window.webkit = { messageHandlers: { orbit: { postMessage: (x) => window.__posted.push(x) } } };
      });
      try {
        await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1${on ? '' : '&feedback=0'}`);
        await m.waitForFunction(() => window.__posted.some((x) => x.type === 'ready'));
        const said = await m.evaluate(() => window.__posted.filter((x) => x.type === 'feedback'));
        expect(said.length === 1 && said[0].on === on, `posted: ${JSON.stringify(said)}`);
        expect((await m.evaluate(() => window.orbitApp.openFeedback())) === on, 'orbitApp.openFeedback()');
      } finally {
        await mac.close();
      }
    }
  });

  await check("What's New ends with Send Feedback, reached with the keyboard, and no longer asks for a star", async () => {
    for (const on of [true, false]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      const p = await ctx.newPage();
      watch(p);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${on ? '' : '&feedback=0'}`);
        await p.waitForSelector('.home');
        await p.evaluate(() => {
          window.webkit = { messageHandlers: { orbit: { postMessage: () => {} } } };
          window.orbitApp.updateState({ current: '0.3.0', canInstall: true, announce: false, phase: 'available', version: '9.9.0', notes: '### New\n- **Home.** What needs you.' });
        });
        await p.keyboard.press('Meta+Comma');
        await p.click('.sp-nav button:has-text("About")');
        await p.click('.sp-update .btn:has-text("What\'s new")');
        await p.waitForSelector('.whats-new h3');
        await wait(300);
        expect(!/star/i.test(await p.locator('.whats-new').innerText()) && !(await p.evaluate(() => globalThis.__orbitFixtureStarGets)), 'What\'s New asks about a star');
        expect((await p.locator('.wn-feedback').count()) === (on ? 1 : 0), 'the feedback row');
        if (!on) continue;
        const there = () => p.evaluate(() => !!document.activeElement?.closest('.wn-feedback'));
        for (let i = 0; i < 8 && !(await there()); i++) await p.keyboard.press('Shift+Tab');
        expect(await there(), 'Tab does not reach Send Feedback');
        await p.keyboard.press('Enter');
        await p.waitForSelector('.modal.feedback');
        expect((await p.locator('.whats-new').count()) === 0, 'What\'s New stayed behind the window');
      } finally {
        await ctx.close();
      }
    }
  });

  await check('Move to Space: a chat goes to another Space from its menu or by dragging it onto the Space; it can go back', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const patches = () => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && r.body && 'spaceId' in r.body).map((r) => r.body.spaceId));
    const row = (name) => `.space-view .row-agent:has-text("${name}")`;
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.click(row('atlas-streaming'));
      await p.waitForSelector('.tab.active:has-text("atlas-streaming")');

      // The menu: every other Space; the chat lands there, its tab goes with it.
      await p.click(row('atlas-streaming'), { button: 'right' });
      await p.click('.cm-item:has-text("Move to Space…")');
      await p.waitForSelector('.quick-pick .qp-title:has-text("Move atlas-streaming to a Space")');
      const offered = await p.locator('.quick-pick .qp-item .pal-label').allTextContents();
      expect(offered.join(',') === 'Research,Personal', `offered: ${offered}`);
      await p.click('.qp-item:has-text("Research")');
      await p.waitForSelector('.toast:has-text("atlas-streaming → Research")');
      await p.waitForSelector(row('atlas-streaming'), { state: 'detached' });
      expect((await p.locator('.tab:has-text("atlas-streaming")').count()) === 0, 'the tab stayed on Northwind’s screen');
      await p.click('.ab-space[data-space="research"]');
      await p.waitForSelector(row('atlas-streaming'));
      await p.waitForSelector('.tab:has-text("atlas-streaming")');
      const tip = await p.locator(row('atlas-streaming')).getAttribute('title');
      expect(tip.includes('Runs in ~/work/northwind/atlas/'), `tooltip: ${tip}`);

      // Back to the Space of its folder.
      await p.click(row('atlas-streaming'), { button: 'right' });
      await p.click('.cm-item:has-text("Move to Space…")');
      await p.click('.qp-item:has-text("Back to Northwind")');
      await p.waitForSelector(row('atlas-streaming'), { state: 'detached' });
      await p.click('.ab-space[data-space="northwind"]');
      // It shows up in General first (the move is shown before the server answers), then the answer puts it back in
      // its project. Drag only then: a row that moves under the mouse is not picked up (slow CI runners).
      await p.waitForSelector(`${row('atlas-streaming')}[title*=" · Atlas"]`);

      // Drag the row onto a Space in the left bar.
      await p.dragAndDrop(row('atlas-streaming'), '.ab-space[data-space="personal"]');
      await p.waitForSelector(row('atlas-streaming'), { state: 'detached', timeout: 4000 });
      await p.click('.ab-space[data-space="personal"]');
      await p.waitForSelector(row('atlas-streaming'));
      const sent = await patches();
      expect(sent.join(',') === 'research,auto,personal', `PATCH spaceId: ${sent}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Sidebar: drag a chat onto a project (its header, folded or not, or one of its chats) or onto General: Move to Project; a chat run inside a project folder is not moved and nothing lights up', async () => {
    // Tall enough for the Space header's seven agents and every project: a drag that scrolls the list is not delivered.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      const row = (name) => `.row-agent:has-text("${name}")`;
      const project = (name) => `.row-project:has(.row-label:text-is("${name}"))`;
      const general = '.row-section:has(.row-label:text-is("General"))';
      const patches = () => p.evaluate(() => (globalThis.__orbitFixtureRequests || [])
        .filter((r) => r.method === 'PATCH' && 'projectId' in (r.body || {})).map((r) => `${r.path.split('/').pop().slice(0, 8)}:${r.body.projectId}`));
      await p.waitForSelector(row('query-helper'));
      // Fold Windows, so the projects fit on screen: a drag that scrolls the list on its way is not delivered.
      await p.click('.row-section:has(.row-label:text-is("Windows"))');
      await p.waitForSelector('.row-desk', { state: 'detached' });
      // The move shows at once, then the server's answer may place the row again: drag only once it stays put
      // (a row that moves under the mouse is not picked up).
      const settled = async (sel) => {
        let last = '';
        for (let i = 0; i < 40; i++) {
          const box = JSON.stringify(await p.locator(sel).first().boundingBox());
          if (box === last) return;
          last = box;
          await p.waitForTimeout(150);
        }
      };
      const moved = async (name, title) => {
        await p.waitForSelector(`${row(name)}[title*=" · ${title}"]`);
        await settled(row(name));
      };

      // Onto a project header
      await p.dragAndDrop(row('query-helper'), project('ledger'));
      await moved('query-helper', 'ledger');
      // Onto a chat of another project
      await p.dragAndDrop(row('query-helper'), row('aiops-docs'));
      await moved('query-helper', 'AIOps');
      // Onto a folded project
      expect((await p.locator(`${project('design-system')}[aria-expanded="false"]`).count()) === 1, 'design-system starts folded');
      await p.dragAndDrop(row('query-helper'), project('design-system'));
      await p.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && r.body?.projectId === 'design-system').length === 1);
      await moved('query-helper', 'design-system'); // a folded project without chats opens once it has one
      // Onto General
      await p.dragAndDrop(row('query-helper'), general);
      await p.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && 'projectId' in (r.body || {}) && r.body.projectId === null).length === 1);
      await p.waitForSelector(`${general} ~ ${row('query-helper')}`);
      const sent = (await patches()).map((x) => x.split(':')[1]);
      expect(sent.join(',') === 'ledger,aiops,design-system,null', `PATCH projectId: ${sent}`);

      // The drop target lights up with the left bar's drop style; a project-folder chat (atlas-streaming) has none.
      const over = async (from, to) => {
        const dt = await p.evaluateHandle(() => new DataTransfer());
        await p.locator(from).first().dispatchEvent('dragstart', { dataTransfer: dt });
        await p.locator(to).first().dispatchEvent('dragenter', { dataTransfer: dt });
        await p.locator(to).first().dispatchEvent('dragover', { dataTransfer: dt });
        const lit = await p.locator(`${to}.chat-drop`).count();
        await p.locator(to).first().dispatchEvent('dragleave', { dataTransfer: dt });
        await p.locator(from).first().dispatchEvent('dragend', { dataTransfer: dt });
        return lit;
      };
      expect((await over(row('ledger-flaky-tests'), project('AIOps'))) === 1, 'a root-run chat lights its target');
      expect((await over(row('atlas-streaming'), project('ledger'))) === 0, 'a project-folder chat lit a project');
      expect((await over(row('atlas-streaming'), general)) === 0, 'a project-folder chat lit General');
      expect((await over(row('ledger-flaky-tests'), project('ledger'))) === 0, 'its own project lit up');
      await p.dragAndDrop(row('atlas-streaming'), project('ledger'));
      await p.waitForTimeout(300);
      expect((await patches()).length === 4, `a project-folder chat was moved: ${await patches()}`);
    } finally {
      await ctx.close();
    }
  });

  await check('AJournal (Mac): ⌘J opens the pane on its home, in the same order whichever chat is in focus, sized as the panes around it; This Chat: the notes of its project and its Space\'s General, for the chat in focus; a Space folds; search finds every note; a new note: the place menu (keys; Esc closes only the menu), words, a picture and a file, Esc keeps it; Add to <the chat in focus> (the menu, the card\'s button, a drag into the terminal, the open note\'s button) attaches its file (not sent); a selection attaches alone; move; delete; ⌘J closes it; it stays open after a reload', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const reqs = (method, re) => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)), { method, re });
    const entry = (text) => `.journal-panel .jn-entry:has-text("${text}")`;
    const menu = '.jn-sheet .jn-menu';
    const lines = () => p.locator(`${menu} [data-place]`).evaluateAll((l) => l.map((x) => `${x.dataset.place}${x.classList.contains('on') ? '*' : ''}`));
    const rows = () => p.locator('.journal-panel .jn-entry .jh-note-title').allTextContents();
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await p.waitForSelector('.home');
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Welcome to Claude Code'));

      // ⌘J: the home. The reminder that came first, then every Space in the activity bar's order with its projects,
      // General last, Unsorted at the end; never the chat in focus first.
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel .jh-shelf');
      await p.waitForSelector('.journal-panel .jh-due .jn-entry:has-text("Vocoder needs 24 GB")');
      const layout = () => p.locator('.journal-panel .jn-scroll').evaluate((el) => [...el.querySelectorAll('.jh-shelf-name, .jh-place-name')].map((x) => (x.matches('.jh-shelf-name') ? `[${x.textContent}]` : x.textContent)).join(' '));
      const order = await layout();
      expect(order === '[Northwind] Atlas General [Research] voice-agents General [Personal] home-lab General Unsorted', `the home: ${order}`);
      const strip = () => p.locator('.journal-panel .jh-journal-name').allInnerTexts();
      expect((await strip()).join('|') === 'All|This Chat|Northwind|Research|Personal|Unsorted', `the row of journals: ${await strip()}`);
      // Sized as the rest of the window: the head's buttons as other panes', a project's name as a chat's in the sidebar.
      const size = await p.evaluate(() => {
        const of = (sel) => document.querySelector(sel);
        const btn = of('.journal-panel .jh-bar-new').getBoundingClientRect();
        return { name: parseFloat(getComputedStyle(of('.journal-panel .jh-place-name')).fontSize), row: parseFloat(getComputedStyle(of('.row-agent')).fontSize), btn: btn.width, floating: !!of('.journal-panel .jh-new') };
      });
      expect(size.name <= size.row && size.btn <= 28 && !size.floating, `the pane is larger than the window around it: ${JSON.stringify(size)}`);

      // This Chat: the notes it can use (Atlas and Northwind's General), not the reminder of Research; it follows the
      // chat in focus, and the home does not move with it.
      await p.click('.jh-journal[aria-label="This Chat"]');
      await p.waitForSelector('.jh-bar-title:text-is("Atlas")');
      const atlas = await rows();
      expect(atlas.includes('Eval drop: rerun first') && atlas.includes('Design review sketch') && atlas.some((t) => t.startsWith('Quarterly planning')) && !atlas.some((t) => t.includes('Vocoder')), `Atlas: ${atlas}`);
      expect((await p.locator(`${entry('Eval drop')} .jn-remind-tag:not(.due)`).count()) === 1, 'the coming reminder on its card');
      expect((await p.locator(`${entry('Design review sketch')} .jh-photos img`).count()) === 1, 'the picture on its card');
      const openChat = async (name) => {
        await p.keyboard.press('Meta+k');
        await p.keyboard.type(name);
        await p.waitForSelector(`.pal-item:has-text("${name}")`);
        await p.keyboard.press('Enter');
      };
      await openChat('voice-latency');
      await p.waitForSelector('.jh-bar-title:text-is("voice-agents")');
      await journalHome(p);
      expect((await layout()) === order, `the home moved with the chat in focus: ${await layout()}`);
      await openChat('atlas-evals');
      expect((await layout()) === order, `the home moved with the chat in focus: ${await layout()}`);

      // A Space folds (its head and count stay, the others stay open), kept on this device.
      const northwind = p.locator('.journal-panel .jh-shelf[aria-label="Northwind"]');
      const count = await northwind.locator('.jh-shelf-head .jh-sub').innerText();
      await northwind.locator('.jh-fold').click();
      await northwind.locator('.jh-place').first().waitFor({ state: 'detached' });
      expect((await northwind.locator('.jh-shelf-head .jh-sub').innerText()) === count && (await p.locator('.journal-panel .jh-fold[aria-expanded="false"]').count()) === 1, 'folding Northwind lost its count or folded another Space');
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel', { state: 'detached' });
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel .jh-shelf[aria-label="Northwind"] .jh-fold[aria-expanded="false"]');
      expect((await p.evaluate(() => JSON.stringify(localStorage))).includes('notes:s:northwind'), 'the fold is not kept on this device');
      await northwind.locator('.jh-fold').click();

      // Search: every note, by its words, its quote or what a recording said.
      await p.click('.journal-panel .m-find input');
      await p.keyboard.type('streaming vocoder');
      await p.waitForFunction(() => !document.querySelector('.journal-panel .jh-shelf') && document.querySelectorAll('.journal-panel .jn-entry').length >= 2);
      expect((await rows()).includes('Call with the lab'), 'the search does not find the call');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.journal-panel .jh-shelf');

      // New Note: the place menu opens on where the list is (All Notes: Auto); Esc closes the menu, not the note; ↓
      // opens it again, → a Space's projects, a click outside closes it.
      await p.click('.jh-place[data-at="space/northwind/atlas"]');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      expect((await p.locator('.jn-sheet .jn-place-btn').getAttribute('aria-label')) === 'Place: Northwind, Atlas', 'a new note is in the page\'s project');
      // The note: Back, the date, Remind Me, More and Done on top, Attach, the mic and the place at the foot.
      for (const sel of ['.jn-ed-head.in-pane [aria-label="Back"]', '.jn-ed-head.in-pane .jn-m-date', '.jn-ed-head.in-pane [aria-label="Remind Me"]', '.jn-ed-head.in-pane .jn-m-done', '.jn-m-foot.in-pane [aria-label="Attach"]', '.jn-m-foot.in-pane [aria-label="Record Voice"]', '.jn-m-foot.in-pane .jn-place-btn']) {
        expect((await p.locator(`.jn-sheet ${sel}`).count()) === 1, `the note has no ${sel}`);
      }
      await p.click('.jn-sheet .jn-place-btn');
      await p.waitForSelector(`${menu} [data-place="project:atlas"].on`);
      await p.keyboard.press('Escape');
      expect((await p.locator('.jn-sheet').count()) === 1 && (await p.evaluate(() => document.activeElement?.matches('.jn-place-btn'))), 'Esc: the menu closes, the note stays');
      await p.keyboard.press('ArrowDown');
      await p.waitForSelector(menu);
      await p.click(`${menu} .jn-menu-back`);
      await p.waitForSelector(`${menu} [data-place="auto"]`);
      expect((await lines()).includes('space:northwind*'), `Spaces: ${await lines()}`);
      await p.keyboard.press('ArrowRight');
      await p.waitForSelector(`${menu} .jn-menu-title:has-text("Northwind")`);
      await p.click(`${menu} [data-place="project:ledger"]`);
      await p.waitForSelector(menu, { state: 'detached' });
      expect((await p.locator('.jn-sheet .jn-place-btn').getAttribute('aria-label')) === 'Place: Northwind, ledger', 'picked ledger');
      await p.click('.jn-sheet .jn-title-input');
      await p.keyboard.type('Reconciliation');
      await p.click('.jn-sheet .jn-text');
      await p.keyboard.type('Ask the ledger chat about the rounding rule');
      // Attach: one menu for a picture, a file or a recording; pictures and files stand over the title as tiles.
      await p.click('.jn-sheet button[aria-label="Attach"]');
      const attach = await p.locator('.context-menu .cm-item').allTextContents();
      expect(attach.join('|').startsWith('Picture…|File…|Voice Recording'), `Attach: ${attach}`);
      await p.keyboard.press('Escape');
      await p.setInputFiles('.jn-sheet input[type=file]', [
        { name: 'shot.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 1]) },
        { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') },
      ]);
      await p.waitForSelector('.jn-sheet .jn-tiles .jn-att-img img');
      await p.waitForSelector('.jn-sheet .jn-tiles .jn-file:has-text("plan.pdf")');
      expect((await p.locator('.jn-sheet .jn-atts .jn-file.suggested').count()) === 0, 'suggestions on a new note');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      const [created] = await reqs('POST', '^/api/notes$');
      expect(created?.body.title === 'Reconciliation' && created.body.spaceId === 'northwind' && created.body.projectId === 'ledger', `created: ${JSON.stringify(created?.body)}`);
      const files = (await reqs('POST', '^/api/notes/[^/]+/files')).map((r) => r.path.replace(/^.*\/files/, ''));
      expect(files.length === 2, `uploads: ${files}`);

      // Add to <the chat in focus>: the note's menu, the card's button, a drag into the terminal, the open note's
      // button. Its file goes into the chat's input, as a picture would; nothing is sent; the note says where it went.
      await journalPage(p, 'All');
      await p.click(entry('Eval drop'), { button: 'right' });
      const items = await p.locator('.context-menu .cm-item').allTextContents();
      expect(items[0] === 'Open' && items[1] === 'Add to atlas-evals' && items[2] === 'Add to Another Chat…' && !items.some((t) => t.includes('Work on This')) && items.some((t) => t.startsWith('Change Reminder')) && items.at(-1).startsWith('Delete'), `menu: ${items}`);
      expect((await p.locator('.context-menu .cm-item.danger').innerText()).startsWith('Delete'), 'Delete is not marked as such');
      await p.keyboard.press('Escape');
      const pasted = () => p.evaluate(() => (globalThis.__orbitFakePastes || []).filter((x) => /note\.md $/.test(x.text)).length);
      const handoffs = async () => (await reqs('POST', '/work$')).map((r) => r.body.agentId);
      await p.hover(entry('Design review sketch'));
      await p.click(`${entry('Design review sketch')} .jn-row-add`);
      await p.waitForFunction(() => (globalThis.__orbitFakePastes || []).some((x) => /note\.md $/.test(x.text)));
      expect((await handoffs()).length === 1, `handoffs: ${await handoffs()}`);
      await p.locator(entry('Atlas launch retro')).dragTo(p.locator('.xterm-screen').first());
      await p.waitForFunction((n) => (globalThis.__orbitFakePastes || []).filter((x) => /note\.md $/.test(x.text)).length > n, 1);
      expect((await handoffs()).length === 2, `a dropped note: ${await handoffs()}`);
      await p.click(entry('Eval drop'));
      await p.waitForSelector('.jn-sheet .jn-title-input');
      expect((await p.locator('.jn-sheet .jn-work').innerText()).includes('Added to atlas-evals'), 'where the note went');
      expect((await p.locator('.jn-sheet .jn-add-main').innerText()).trim() === 'Add to atlas-evals', 'the open note\'s main action');
      const before = await pasted();
      await p.click('.jn-sheet .jn-add-main');
      await p.waitForFunction((n) => (globalThis.__orbitFakePastes || []).filter((x) => /note\.md $/.test(x.text)).length > n, before);
      const all3 = await handoffs();
      expect(all3.length === 3 && new Set(all3).size === 1, `handoffs: ${all3}`);
      // Its toast stays clear of the note's Add to bar (beside the pane, not over it).
      await p.waitForSelector('.toast:has-text("attached to atlas-evals")');
      const clear = await p.evaluate(() => {
        const a = document.querySelector('.toast').getBoundingClientRect(), b = document.querySelector('.jn-sheet .jn-add-bar').getBoundingClientRect();
        return a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
      });
      expect(clear, 'the toast covers Add to atlas-evals');
      // Again, while it is still in the message: not attached twice; the toast says it is there.
      const once = await pasted();
      await p.click('.jn-sheet .jn-add-main');
      await p.waitForSelector('.toast:has-text("Already in the message to atlas-evals")');
      expect((await pasted()) === once, 'the note was attached twice');
      await p.waitForSelector('.jn-sheet .jn-title-input');
      expect((await p.locator('.jn-sheet .jn-remind-chip').count()) === 1, 'its reminder as a chip');
      // A selection in the note attaches on its own (an excerpt).
      await p.locator('.jn-sheet .jn-text').evaluate((el) => el.setSelectionRange(0, 14));
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.click('.context-menu .cm-item:has-text("Add Selection to atlas-evals")');
      await p.waitForFunction(() => (globalThis.__orbitFakePastes || []).some((x) => /excerpts\/[0-9a-f]+\.md $/.test(x.text)));
      const part = await p.evaluate(() => (globalThis.__orbitFakePastes || []).map((x) => x.text).find((t) => t.includes('/excerpts/')));
      expect(/^@~\/\.config\/orbit\/journal\/[\w-]+\/excerpts\/[0-9a-f]+\.md $/.test(part), `excerpt pasted: ${part}`);
      const sends = await p.evaluate(() => (globalThis.__orbitFixtureCalls || []).filter((c) => c.endsWith('/send')).length);
      expect(sends === 0, `sent ${sends} times`);

      // Move: the place menu → Research › proposals; Back saves it (it leaves Atlas).
      await p.click('.jn-sheet .jn-place-btn');
      await p.click(`${menu} .jn-menu-back`);
      await p.click(`${menu} [data-place="space:research"]`);
      await p.click(`${menu} [data-place="project:proposals"]`);
      await p.click('.jn-sheet .jn-back');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      const moved = (await reqs('PATCH', '^/api/notes/')).pop();
      expect(moved?.body.spaceId === 'research' && moved.body.projectId === 'proposals', `moved: ${JSON.stringify(moved?.body)}`);

      // Delete (the note's menu).
      await p.click(entry('Reconciliation'), { button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Delete…")');
      await p.click('.modal .btn.primary:has-text("Delete")');
      await p.waitForSelector(entry('Reconciliation'), { state: 'detached' });
      expect((await reqs('DELETE', '^/api/notes/[^/]+$')).length === 1, 'DELETE sent');

      // ⌘J closes it; the activity bar opens it; it comes back open after a reload.
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel', { state: 'detached' });
      await p.click('.ab-journal');
      await p.waitForSelector('.journal-panel .jh-bar-title:text-is("All Notes")'); // where it was closed
      await p.reload();
      await p.waitForSelector('.journal-panel');
      expect(!(await p.evaluate(() => document.activeElement?.matches('.jn-text'))), 'a reload takes the focus');
    } finally {
      await ctx.close();
    }
  });
  await check('Pin = top of its own project (no Pinned section); asleep chats older than 2 days behind "Show N older" (sidebar)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.row-project:has-text("atlas")');
      expect((await p.locator('.row-section:has-text("Pinned")').count()) === 0, 'a Pinned section is shown');
      const atlasChats = () => p.evaluate(() => {
        const rows = [...document.querySelectorAll('.tree [role="treeitem"]')];
        const i = rows.findIndex((r) => r.matches('.row-project') && /^atlas\b/i.test(r.innerText.trim()));
        const out = [];
        for (const r of rows.slice(i + 1)) {
          if (!r.matches('.row-agent, .row-more')) break;
          out.push(r.innerText.split('\n')[0].trim());
        }
        return out;
      });
      await p.click('.row-agent:has(.row-label:text-is("atlas-streaming"))', { button: 'right' });
      await p.click('.cm-item:has-text("Pin")');
      await p.waitForFunction(() => document.querySelectorAll('.row-agent:has(.pin)').length >= 2);
      const list = await atlasChats();
      expect(list[0] === 'atlas-main' && list[1] === 'atlas-streaming', `pins first, in pin order: ${list.slice(0, 4)}`);
      expect(list.includes('chat-panel-scroll') && !list.includes('atlas-a11y'), `older ones hidden: ${list}`);
      expect(/^Show \d+ older$/.test(list[list.length - 1]), `last row: ${list[list.length - 1]}`);
      for (let i = 0; i < 10 && (await p.locator('.row-more:has-text("older")').count()); i++) await p.locator('.row-more:has-text("older")').first().click();
      await p.waitForSelector('.row-agent:has-text("atlas-a11y")');
    } finally {
      await ctx.close();
    }
  });

  await check('styles: every rule in styles.css is closed (a lost "}" nests the rules after it); phone Home chips and "Show N more" are styled', async () => {
    const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
    let depth = 0, line = 1, bad = 0;
    for (const ch of css) {
      if (ch === '\n') line++;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth < 0) bad = bad || line;
    }
    expect(depth === 0 && !bad, `styles.css braces: depth ${depth} at the end${bad ? `, an extra "}" near line ${bad}` : ''}`);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-chips .m-chip');
      const st = await m.evaluate(() => {
        const cs = (sel) => { const e = document.querySelector(sel); return e && getComputedStyle(e); };
        return { chips: cs('.m-chips')?.display, height: cs('.m-chip')?.height, radius: cs('.m-chip')?.borderTopLeftRadius };
      });
      expect(st.chips === 'flex' && st.height === '36px' && st.radius === '18px', `chips unstyled: ${JSON.stringify(st)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('phone Space, as on the iPhone: Now (who waits, longest first, then who works), Active (a chat in 14 days, by the ↑↓ order: Recent activity, Name, Chats; kept), Older folded (folds kept), General; a project row has its newest chat, amber/blue counts and its size, and opens its chats (a pin on top); rows hold still while touched', async () => {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    const active = '.m-fold[data-section="active"]';
    const heads = () => m.locator(`${active} .m-project-row .m-group-title`).allTextContents();
    const sortBy = async (label) => {
      await m.click(`${active} .m-project-sort`);
      await m.click(`.context-menu .cm-item:has-text("${label}")`);
    };
    const northwind = async () => {
      await m.click('.m-space-row:has-text("Northwind")');
      await m.waitForSelector(`${active} .m-project-row:has-text("Atlas")`);
    };
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await northwind();
      const sections = await m.locator('.m-scroll [data-section]').evaluateAll((l) => l.map((x) => x.dataset.section));
      expect(sections.join() === 'now,active,older,general', `sections: ${sections}`);
      // Now: the chats that wait (the longest waiting first), then the ones that work; each names its project
      const dots = await m.locator('.m-fold[data-section="now"] .m-row > .dot').evaluateAll((l) => l.map((d) => (d.className.includes('needs') ? 'n' : d.className.includes('working') ? 'w' : '?')).join(''));
      expect(/^n+w+$/.test(dots), `Now: ${dots}`);
      expect((await m.locator('.m-fold[data-section="now"] .m-row-name').first().innerText()) === 'aiops-mcp-tools', 'Now does not start with the longest waiting');
      // Active by recent activity (the phone's default); the quiet and empty ones wait folded in Older
      expect((await heads()).join() === 'ledger,Atlas,agent-evals,AIOps', `active: ${await heads()}`);
      expect((await m.locator(`${active} .m-fold-count`).innerText()) === '4', 'Active has no count');
      expect((await m.locator('.m-fold[data-section="older"] .m-fold-btn[aria-expanded="false"]').count()) === 1, 'Older is not folded');
      expect((await m.locator('.m-fold[data-section="older"] .m-project-row').count()) === 0, 'a folded Older shows its projects');
      const atlas = m.locator(`${active} .m-project-head:has(.m-group-title:text-is("Atlas"))`);
      expect(/^atlas-main · /.test(await atlas.locator('.m-project-sub').innerText()), 'Atlas has no newest chat under its name');
      const badges = await atlas.evaluate((r) => [...r.querySelectorAll('.m-project-badge, .m-project-count')].map((b) => `${b.className.replace('m-project-', '')}:${b.textContent}`).join(' '));
      expect(badges === 'badge needs:1 badge working:2 count:29', `Atlas counts: ${badges}`);
      const h = await atlas.evaluate((r) => r.getBoundingClientRect().height);
      expect(h >= 56 && h <= 72, `a project row is ${h}px tall`);
      // the ↑↓ menu orders Active and is kept on this device
      await sortBy('Name');
      expect((await heads()).join() === 'agent-evals,AIOps,Atlas,ledger', `name: ${await heads()}`);
      await m.reload();
      await northwind();
      expect((await heads()).join() === 'agent-evals,AIOps,Atlas,ledger', `name after reload: ${await heads()}`);
      await m.click(`${active} .m-project-sort`);
      const marks = await m.locator('.context-menu .cm-item').evaluateAll((l) => l.map((x) => x.textContent));
      expect(marks.join('|') === 'Recent activity|✓Name|Chats', `menu: ${marks}`);
      await m.click('.context-menu .cm-item:has-text("Chats")');
      expect((await heads()).join() === 'Atlas,ledger,agent-evals,AIOps', `chats: ${await heads()}`);
      await sortBy('Recent activity');
      // a touched list keeps its order: AIOps gets the newest chat under the finger, moves up once let go (+2 s)
      await m.dispatchEvent('.m-scroll', 'pointerdown');
      await m.evaluate(() => window.__orbitFixtureFinish('aiops-docs'));
      await m.waitForSelector(`${active} .m-project-head:has(.m-group-title:text-is("AIOps")) .m-project-sub:has-text("aiops-docs")`);
      expect((await heads())[0] === 'ledger', `moved under the finger: ${await heads()}`);
      await m.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
      await m.waitForFunction((sel) => document.querySelector(sel)?.textContent === 'AIOps', `${active} .m-project-row .m-group-title`, { timeout: 4000 });
      // Older opens (an empty project is dimmed, with no count), Now folds; both stay so after a reload
      await m.click('.m-fold[data-section="older"] .m-fold-btn');
      await m.waitForSelector('.m-fold[data-section="older"] .m-project-head[data-empty] .m-group-title:text-is("design-system")');
      expect((await m.locator('.m-project-head:has(.m-group-title:text-is("design-system")) :is(.m-project-count, .m-project-sub)').count()) === 0, 'an empty project shows a count or a chat');
      await m.click('.m-fold[data-section="now"] .m-fold-btn');
      await m.reload();
      await northwind();
      expect((await m.locator('.m-fold[data-section="older"] .m-fold-btn[aria-expanded="true"]').count()) === 1, 'Older folded again after a reload');
      expect((await m.locator('.m-fold[data-section="now"] .m-row').count()) === 0, 'Now opened again after a reload');
      await m.click('.m-fold[data-section="now"] .m-fold-btn');
      // a project's row opens its chats: the pinned chat on top, old asleep ones behind "Show N older"
      await m.click(`${active} .m-project-row:has(.m-group-title:text-is("Atlas"))`);
      await m.waitForSelector('.m-project .m-large-title:text-is("Atlas")');
      const news = await m.locator('.m-project button').evaluateAll((l) => l.filter((x) => /new chat/i.test(x.getAttribute('aria-label') || x.textContent)).map((x) => x.className));
      expect(news.length === 1 && /m-compose/.test(news[0]), `buttons for a new chat in Atlas: ${news}`);
      const first = m.locator('.m-project .m-card .m-row').first();
      expect((await first.locator('.m-row-name').innerText()) === 'atlas-main' && (await first.locator('.m-pin').count()) === 1, 'the pinned chat is not on top');
      expect((await m.locator('.m-section:text-is("Pinned")').count()) === 0, 'a Pinned section is shown');
      await m.waitForSelector('.m-project .m-more:has-text("older")');
      expect((await m.locator('.m-row:has-text("atlas-a11y")').count()) === 0, 'an old asleep chat is shown');
      // Back returns to the Space
      await m.click('.m-top .m-back');
      await m.waitForSelector(`${active} .m-project-row:has-text("Atlas")`);
      // Find a project: by name, across Active, Older and General; no match says so
      await m.click('.m-find input');
      await m.keyboard.type('des');
      const found = await m.locator('.m-hits .m-group-title').allTextContents();
      expect(found.join() === 'design-system', `find "des": ${found}`);
      await m.keyboard.press('Escape');
      expect((await m.locator('.m-find input').inputValue()) === '', 'Esc does not clear Find a project');
      await m.keyboard.type('zzz');
      await m.waitForSelector('.m-no-match:has-text("No projects match")');
    } finally {
      await ctx.close();
    }
  });

  await check('sidebar: the ↑↓ by PROJECTS orders projects (Name by default, Recent activity, Chats; kept apart from the phone\'s); under the mouse they hold their places', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const names = () => p.locator('.row-project .row-label').evaluateAll((l) => l.map((x) => x.textContent.trim()));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.row-project:has-text("Atlas")');
      expect((await names()).join(',') === 'agent-evals,AIOps,Atlas,ledger,design-system', `name: ${await names()}`);
      await p.hover('.row-section:has-text("Projects")');
      await p.click('.row-section:has-text("Projects") .project-sort');
      await p.click('.context-menu .cm-item:has-text("Recent activity")');
      expect((await names()).join(',') === 'ledger,Atlas,agent-evals,AIOps,design-system', `recent: ${await names()}`);
      // the mouse over the list: a project that gets the newest chat stays put until the mouse leaves (+1 s)
      await p.hover('.row-project:has-text("ledger")');
      await p.evaluate(() => window.__orbitFixtureFinish('aiops-docs'));
      await wait(600);
      expect((await names())[0] === 'ledger', `moved under the mouse: ${await names()}`);
      await p.mouse.move(900, 400);
      await p.waitForFunction(() => document.querySelector('.row-project .row-label')?.textContent.trim() === 'AIOps', null, { timeout: 4000 });
      await p.reload();
      await p.waitForSelector('.row-project:has-text("Atlas")');
      // the fixtures start again: by recent activity, ledger first
      expect((await names()).join(',') === 'ledger,Atlas,agent-evals,AIOps,design-system', `the choice is not kept: ${await names()}`);
      await p.click('.row-section:has-text("Projects") .project-sort', { force: true });
      await p.click('.context-menu .cm-item:has-text("Chats")');
      expect((await names()).join(',') === 'Atlas,ledger,agent-evals,AIOps,design-system', `chats: ${await names()}`);
    } finally {
      await ctx.close();
    }
  });

  await check('phone Home: every live chat by status (Needs you longest waiting first, Working, Open, Recent ≤ 5), Space chips filter and stay', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    try {
      // reminders are on hold (journalActions): on here, so a due note shows in Needs you
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await m.waitForSelector('.m-group[data-group="needs"]');
      const order = await m.locator('.m-group').evaluateAll((gs) => gs.map((g) => g.dataset.group));
      expect(order.join(',') === 'needs,working,open,asleep', `groups: ${order}`);
      // a note whose reminder came waits there too, before the chats (once the notes and the features have arrived)
      await m.waitForSelector('.m-group[data-group="needs"] .m-row.m-reminder');
      const needs = await m.locator('.m-group[data-group="needs"] .m-row-name').allTextContents();
      const reminders = await m.locator('.m-group[data-group="needs"] .m-row.m-reminder').count();
      expect(reminders >= 1 && needs[reminders] === 'aiops-mcp-tools' && needs.length === 4 + reminders, `needs you: ${needs}`);
      expect((await m.locator('.m-group[data-group="asleep"] .m-row').count()) === 5, 'Recent is not 5 chats');
      const open = await m.locator('.m-group[data-group="open"] .m-row').count();
      expect(open === 8 && (await m.locator('.m-group[data-group="open"] .m-more:has-text("more")').count()) === 1, `open: ${open} rows`);
      expect(/Northwind › Atlas/.test(await m.locator('.m-row:has-text("atlas-evals") .m-row-where').innerText()), 'no Space › project line');
      await m.click('.m-chip:has-text("Research")');
      await m.waitForSelector('.m-chip.on:has-text("Research")');
      const where = await m.locator('.m-group .m-row-where').allTextContents();
      // one Space's chip: a row names only the project (no "Research ›")
      expect(where.length && where.every((w) => ['lab-dashboard', 'proposals', 'voice-agents', 'wiki', 'General'].includes(w)), `filtered: ${where}`);
      expect((await m.locator('.m-group .m-row').count()) === (await m.locator('.m-group .m-row-where').count()), 'a row without its project');
      expect((await m.locator('.m-chip:has-text("Research") .m-chip-badge').innerText()) === '2', 'the chip badge is not the waiting count');
      await m.reload();
      await m.waitForSelector('.m-chip.on:has-text("Research")');
      await m.click('.m-chip:has-text("All")');
    } finally {
      await ctx.close();
    }
  });

  await check('Real.app narrow window (the mobile layout): no This device → Notifications; the Space chips wrap, none off screen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, colorScheme: 'dark' });
    await ctx.addInitScript(appBridge);
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-group[data-group="needs"]');
      expect((await m.locator('.m-section:text-is("This device"), .m-notify').count()) === 0, 'Real.app shows push notifications for this device');
      const right = await m.locator('.m-chip').evaluateAll((cs) => Math.max(...cs.map((c) => c.getBoundingClientRect().right)));
      expect(right <= 390, `a chip ends at ${right}px, off the 390px window`);
    } finally {
      await ctx.close();
    }
  });

  await check('phone: "+" by Spaces → New Space (folder follows the name, refusal shown) opens the Space and nothing else; "+" in Active → a name field, the project stays in Active, nothing opens; empty projects in Older, A–Z', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    const folder = () => m.locator('.m-ns-folder').inputValue();
    const posts = (path) => m.evaluate((pth) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === pth).map((r) => r.body), path);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-group[data-group="needs"]');
      // "+" sits in the Spaces header; no "+ New Space" row
      expect((await m.locator('.m-section:has-text("Spaces") .m-new-space').count()) === 1, 'no + in the Spaces header');
      expect((await m.locator('.m-scroll > .m-add').count()) === 0, 'a + New Space row is still there');
      await m.click('.m-new-space');
      await m.waitForSelector('.m-create[aria-label="New Space"]');
      await m.keyboard.type('Contoso Labs');
      expect((await folder()) === '~/work/contoso-labs', `folder: ${await folder()}`);
      await m.click('.m-ns-folder', { clickCount: 3 });
      await m.keyboard.type('~/work/northwind');
      await m.click('.m-create-go');
      await m.waitForSelector('.m-create-error');
      const err = await m.locator('.m-create-error').textContent();
      expect(/already the Space Northwind/.test(err) && /Open Northwind/.test(err), `error: ${err}`);
      await m.locator('.m-ns-folder').fill('');
      expect((await folder()) === '~/work/contoso-labs', `cleared folder: ${await folder()}`);
      await m.keyboard.press('Enter');
      await m.waitForSelector('.m-create', { state: 'detached' });
      await m.waitForSelector('.m-top:has-text("Contoso Labs")');
      const sent = (await posts('/api/spaces')).pop();
      expect(sent?.title === 'Contoso Labs' && sent?.root === '~/work/contoso-labs', `POST /api/spaces ${JSON.stringify(sent)}`);
      await m.waitForTimeout(300);
      expect((await m.locator('.m-new-chat, .m-switcher').count()) === 0, 'something opened over the new Space');

      // Research: "+" in Active's header; the field is at the top of Active; a taken name is refused under it
      await m.click('.m-top .m-back');
      await m.click('.m-space-row:has-text("Research")');
      await m.click('.m-fold[data-section="active"] .m-new-project');
      const top = await m.locator('.m-np').evaluate((el) => el.parentElement.firstElementChild === el && !!el.closest('.m-fold[data-section="active"]'));
      expect(top, 'the New project field is not at the top of Active');
      await m.keyboard.type('wiki');
      await m.keyboard.press('Enter');
      await m.waitForSelector('.m-np .m-create-error');
      expect(/wiki already exists/.test(await m.locator('.m-np .m-create-error').textContent()), 'no refusal for a taken project');
      await m.locator('.m-np-name').fill('');
      await m.keyboard.type('field-notes');
      await m.keyboard.press('Enter');
      await m.waitForSelector('.m-np', { state: 'detached' });
      await m.waitForTimeout(300);
      expect((await m.locator('.m-new-chat').count()) === 0, 'New chat opened after New project');
      // it stays in Active (empty, after the ones with chats) while this screen is open; its row opens it
      const heads = await m.locator('.m-fold[data-section="active"] .m-project-head').evaluateAll((l) => l.map((x) => `${x.querySelector('.m-group-title').textContent}${x.hasAttribute('data-empty') ? '-' : ''}`));
      expect(heads[heads.length - 1] === 'field-notes-' && heads.slice(0, -1).every((h) => !h.endsWith('-')), `active: ${heads}`);
      await m.click('.m-project-row:has(.m-group-title:text-is("field-notes"))');
      await m.waitForSelector('.m-project .m-large-title:text-is("field-notes")');
      expect((await m.locator('.m-project .m-empty:has-text("No chats in field-notes yet")').count()) === 1, 'no empty note in the new project');
      await m.click('.m-project .m-compose');
      await m.waitForSelector('.m-new-chat');
      expect((await m.locator('.m-nc-place').getAttribute('data-project')) === 'field-notes', 'New chat is not in the project');
      await m.keyboard.press('Escape');
      await m.waitForSelector('.m-new-chat', { state: 'detached' });

      // Personal: the empty projects are in Older, after the quiet ones, A–Z; a tap opens one
      await m.click('.m-top .m-back');
      await m.click('.m-top .m-back');
      await m.click('.m-space-row:has-text("Personal")');
      await m.click('.m-fold[data-section="older"] .m-fold-btn');
      const older = await m.locator('.m-fold[data-section="older"] .m-project-head').evaluateAll((l) => l.map((x) => ({ t: x.querySelector('.m-group-title').textContent, empty: x.hasAttribute('data-empty') })));
      const names = older.filter((g) => g.empty).map((g) => g.t);
      const az = [...names].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }));
      expect(names.length >= 1 && names.join() === az.join() && older.slice(older.length - names.length).every((g) => g.empty), `older: ${JSON.stringify(older)}`);
      expect((await m.locator('.m-empty-more').count()) === 0, 'Show N empty projects is still there');
      await m.click('.m-project-row:has(.m-group-title:text-is("blog"))');
      await m.waitForSelector('.m-project .m-empty:has-text("Start one with the pencil above")');
    } finally {
      await ctx.close();
    }
  });

  await check('narrow window: New chat in a project from its screen, its "+" and its long-press menu, in General and in an empty project; a Space without chats starts one from the pencil', async () => {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    const head = (t) => `.m-project-head:has(.m-group-title:text-is("${t}"))`;
    // the New chat screen is open for this project ('' = General); then it is closed again
    const formFor = async (pid, how) => {
      await m.waitForSelector('.m-nc-place', { timeout: 3000 }).catch(() => {});
      const got = (await m.locator('.m-nc-place').count()) ? await m.locator('.m-nc-place').getAttribute('data-project') : null;
      expect(got === pid, `${how}: the New chat form is ${got === null ? 'not open' : `in "${got}"`}, not in "${pid}"`);
      await m.click('.m-new-chat .m-switcher-cancel');
      await m.waitForSelector('.m-new-chat', { state: 'detached' });
    };
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-space-row:has-text("Northwind")');
      await m.waitForSelector(`${head('Atlas')} .m-project-row`);
      // "+" on the project's row, as in the wide sidebar; it opens nothing else
      await m.locator(`${head('ledger')} .m-project-add`).click({ timeout: 2000 }).catch(() => {});
      await formFor('ledger', '"+" on ledger');
      expect((await m.locator('.m-space').count()) === 1, '"+" left the Space');
      // a long press on the row: New Chat in <project>; the row does not open
      const row = m.locator(`${head('AIOps')} .m-project-row`);
      await row.scrollIntoViewIfNeeded();
      const box = await row.boundingBox();
      await m.mouse.move(box.x + 60, box.y + box.height / 2);
      await m.mouse.down();
      await m.waitForTimeout(700);
      await m.mouse.up();
      await m.locator('.context-menu .cm-item:has-text("New Chat in AIOps")').click({ timeout: 2000 }).catch(() => {});
      await formFor('aiops', 'long press on AIOps');
      expect((await m.locator('.m-space').count()) === 1, 'the long press opened the project');
      // a right click (the Mac's narrow window) gives the same menu
      await m.locator(`${head('ledger')} .m-project-row`).click({ button: 'right' });
      await m.locator('.context-menu .cm-item:has-text("New Chat in ledger")').click({ timeout: 2000 }).catch(() => {});
      await formFor('ledger', 'right click on ledger');
      // a project's screen has the pencil, and so does an empty one's
      await m.click(`${head('Atlas')} .m-project-row`);
      await m.locator('.m-project .m-compose').click({ timeout: 2000 }).catch(() => {});
      await formFor('atlas', 'the pencil on Atlas');
      await m.click('.m-top .m-back');
      await m.click('.m-fold[data-section="older"] .m-fold-btn');
      await m.locator(`${head('design-system')} .m-project-add`).click({ timeout: 2000 }).catch(() => {});
      await formFor('design-system', '"+" on the empty design-system');
      await m.click(`${head('design-system')} .m-project-row`);
      await m.locator('.m-project .m-compose').click({ timeout: 2000 }).catch(() => {});
      await formFor('design-system', 'the pencil on the empty design-system');
      await m.click('.m-top .m-back');
      // General: its "+", and the pencil on its screen
      await m.locator(`[data-section="general"] .m-project-add`).click({ timeout: 2000 }).catch(() => {});
      await formFor('', '"+" on General');
      await m.click('[data-section="general"] .m-project-row');
      await m.locator('.m-project .m-compose').click({ timeout: 2000 }).catch(() => {});
      await formFor('', 'the pencil in General');
      await m.click('.m-top .m-back');

      // a new Space has no chats: the pencil in its bar starts one (in General)
      await m.click('.m-top .m-back');
      await m.click('.m-new-space');
      await m.keyboard.type('Tailspin');
      await m.keyboard.press('Enter');
      await m.waitForSelector('.m-space .m-large-title:text-is("Tailspin")');
      expect((await m.locator('.m-space .m-empty:has-text("No chats here yet")').count()) === 1, 'an empty Space does not say how to start');
      await m.locator('.m-space .m-compose').click({ timeout: 2000 }).catch(() => {});
      await formFor('', 'the pencil in an empty Space');
    } finally {
      await ctx.close();
    }
  });

  await check('phone New chat: the message first and focused, Start over the keyboard; the place by search, with the words kept across Spaces; another account for one chat; name and permissions behind "…"; Esc leaves a list, then the form', async () => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const m = await ctx.newPage();
    watch(m);
    const title = () => m.locator('.m-nc-place').innerText().then((t) => t.replace(/\n+/g, ' '));
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-space-row:has-text("Northwind")');
      await m.click('.m-project-head[data-project="atlas"] .m-project-add');
      await m.waitForFunction(() => document.activeElement?.matches('.m-new-chat .nf-prompt'));
      await m.keyboard.type('Measure the cold start');
      expect((await m.locator('.m-new-chat .nf-name, .m-new-chat .nf-permissions').count()) === 0, 'the name or the permissions show before "…"');
      // iOS lays its keyboard over the page: only visualViewport tells
      const room = await m.evaluate(async () => {
        const view = window.visualViewport;
        Object.defineProperty(view, 'height', { configurable: true, value: 400 });
        Object.defineProperty(view, 'offsetTop', { configurable: true, value: 60 });
        view.dispatchEvent(new Event('resize'));
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const r = { start: box('.m-nc-start').bottom, top: box('.m-new-chat').top, words: box('.m-new-chat .nf-prompt').height };
        delete view.height;
        delete view.offsetTop;
        view.dispatchEvent(new Event('resize'));
        return { ...r, after: box('.m-new-chat').bottom };
      });
      expect(room.start <= 460 && room.top >= 60 && room.words > 60 && room.after === 740, `over the keyboard: ${JSON.stringify(room)}`);
      const cut = await m.locator('.m-nc-btn .m-nc-title').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
      expect(!cut.length, `cut at 360 px: ${cut}`);
      // another project of another Space, found by its name; the words come along
      await m.click('.m-nc-place');
      await m.click('.m-new-chat .m-find input');
      await m.keyboard.type('blo');
      await m.click('.m-nc-row[data-project="blog"]');
      await m.waitForSelector('.m-nc-place[data-project="blog"]');
      expect((await title()) === 'blog Personal', await title());
      expect((await m.locator('.nf-prompt').inputValue()) === 'Measure the cold start', 'the words are gone');
      expect((await m.locator('.m-nc-btn[data-folder]').getAttribute('data-folder')) !== '', 'no folder');
      // back in Northwind, on another account of Claude Code: for this chat only
      await m.click('.m-nc-place');
      await m.click('.m-chip[data-space="northwind"]');
      await m.click('.m-nc-row[data-project="atlas"]');
      await m.waitForSelector('.m-new-chat .nf-account.signed-out');
      await m.click('.m-nc-btn[data-agent]');
      await m.click('.m-nc-row[data-agent="claude"]:has-text("Contoso")');
      await m.waitForSelector('.m-nc-btn[data-agent="claude"]:has-text("Contoso")');
      expect((await m.locator('.m-new-chat .nf-account.signed-out').count()) === 0, 'still says signed out');
      await m.click('.m-nc-more');
      await m.fill('.nf-name', 'cold-start');
      await m.selectOption('.nf-permissions', 'ask');
      await m.click('.m-nc-more');
      expect(/Asks before edits/.test(await m.locator('.m-nc-permissions').innerText()), 'another permission than the default is not said');
      // Esc: out of a list, the form stays
      await m.click('.m-nc-btn[data-folder]');
      await m.keyboard.press('Escape');
      await m.waitForSelector('.nf-prompt');
      await m.click('.m-nc-start');
      await m.waitForSelector('.m-new-chat', { state: 'detached' });
      const sent = await m.evaluate(() => globalThis.__orbitFixtureRequests.filter((r) => r.method === 'POST' && r.path === '/api/agents').pop().body);
      expect(sent.projectId === 'atlas' && sent.prompt === 'Measure the cold start' && sent.name === 'cold-start' && sent.permissions === 'ask' && !!sent.account && /atlas-main$/.test(sent.checkout), JSON.stringify(sent));
    } finally {
      await ctx.close();
    }
  });

  await check('New chat: one account per login, however many folders are signed in to it (the Space\'s first, a working one before an expired one; another provider and a folder without an e-mail stay apart), in the sidebar and on the phone, where the Space\'s organization reads whole', async () => {
    for (const width of [1440, 360]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 } });
      const p = await ctx.newPage();
      watch(p);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        const phone = width < 768;
        await p.waitForSelector(phone ? '.m-space-row:has-text("Research")' : '.ab-space[data-space="research"]');
        // Research runs on `default`, user@fabrikam.example of Fabrikam
        await p.evaluate(() => globalThis.__orbitFixtureFolders([
          { id: 'fab-2', like: 'default', email: 'User@Fabrikam.example' },
          { id: 'org-old', like: 'default', orgId: 'org-9', orgName: 'TV - Team of the Long Name', loggedIn: false, problem: 'expired' },
          { id: 'org-new', like: 'default', orgId: 'org-9', orgName: 'TV - Team of the Long Name' },
          { id: 'glm', like: 'default', provider: { host: 'api.example', model: 'glm-5' } },
          { id: 'empty-1', like: 'northwind' },
        ]));
        const want = 'default,northwind,fabrikam-labs,contoso,org-new,glm,empty-1';
        if (phone) {
          await p.click('.m-space-row:has-text("Research")');
          await p.click('.m-space .m-compose');
          await p.click('.m-nc-btn[data-agent]');
          const rows = p.locator('.m-nc-row[data-agent="claude"]');
          await p.waitForSelector('.m-nc-row[data-account="glm"]');
          const got = (await rows.evaluateAll((l) => l.map((e) => e.dataset.account))).join();
          expect(got === want, `rows on the phone: ${got}`);
          const own = await rows.first().innerText();
          expect(/Fabrikam/.test(own) && /This Space/.test(own), `the Space's row: ${own}`);
          const cut = await rows.locator('.m-nc-title, .m-nc-sub').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
          expect(!cut.length, `cut: ${cut}`);
        } else {
          await p.click('.ab-space[data-space="research"]');
          await p.waitForSelector('.space-view .pane-title:has-text("Research")');
          await p.keyboard.press('Meta+n');
          await p.waitForSelector('.nf-account-pick option[value="glm"]', { state: 'attached' });
          const got = (await p.locator('.nf-account-pick option').evaluateAll((l) => l.map((e) => e.value))).join();
          expect(got === want, `options in the sidebar: ${got}`);
          expect((await p.locator('.nf-account-pick').inputValue()) === 'default', 'the Space\'s account is not picked');
          // the folder picked turns into another folder of a login that has a row: that row stands for it
          await p.selectOption('.nf-account-pick', 'org-new');
          await p.evaluate(() => globalThis.__orbitFixtureLoginChange('org-new', { email: 'user@fabrikam.example', orgId: 'f0a1b2c3-0001', orgName: 'Fabrikam' }));
          await p.waitForFunction(() => document.querySelector('.nf-account-pick').value === 'default');
        }
      } finally {
        await ctx.close();
      }
    }
  });

  await check('narrow window: New chat with no first prompt in a Space whose Claude is signed out asks for the sign-in over the sheet, then opens the chat (no draft tab the narrow window cannot show)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    const creates = () => m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/agents').length);
    let at = 'open the page'; // the step a failure names, with a picture of the page when SMOKE_SHOTS is set
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.evaluate(() => {
        window.__opened = [];
        window.open = (u) => (window.__opened.push(u), null);
      });
      at = 'open New chat in ledger';
      await m.click('.m-space-row:has-text("Northwind")');
      await m.click('.m-project-row:has(.m-group-title:text-is("ledger"))');
      await m.click('.m-project .m-compose');
      await m.waitForSelector('.m-new-chat .nf-account.signed-out');
      at = 'Start: the sign-in over the sheet';
      await m.click('.m-new-chat .btn.primary');
      await m.waitForSelector('.sign-in h3:has-text("Sign in to Claude for Northwind")', { timeout: 3000 });
      const onTop = await m.locator('.sign-in .si-email').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      expect(onTop, 'the sign-in is under the New chat sheet');
      expect((await creates()) === 1, `POST /api/agents before the sign-in: ${await creates()}`);
      at = 'start the sign-in';
      await m.fill('.si-email', 'me@northwind.example');
      await m.click('.si-start');
      await m.waitForSelector('.si-wait', { timeout: 3000 });
      at = 'Open sign-in page';
      await m.click('.si-open');
      at = 'the code field (.si-code input)';
      await m.waitForSelector('.si-code input', { timeout: 4000 });
      at = 'send the code';
      await m.fill('.si-code input', 'fixture-code-123');
      await m.click('.si-code button[type="submit"]');
      at = 'the sign-in closes';
      await m.waitForSelector('.sign-in', { state: 'detached', timeout: 6000 });
      // the create was retried after the sign-in, and the new chat is open
      at = 'the new chat opens (.m-agent)';
      await m.waitForSelector('.m-agent', { timeout: 4000 });
      expect((await creates()) === 2, `POST /api/agents after the sign-in: ${await creates()}`);
      expect((await m.locator('.m-new-chat').count()) === 0, 'the New chat sheet is still open');
      expect((await m.locator('.m-agent .m-top').innerText()).includes('ledger'), 'the chat is not in ledger');
    } catch (e) {
      if (process.env.SMOKE_SHOTS) await m.screenshot({ path: path.join(process.env.SMOKE_SHOTS, 'narrow-sign-in.png') }).catch(() => {});
      const seen = await m.evaluate(() => document.querySelector('.sign-in')?.innerText.replace(/\s+/g, ' ').slice(0, 200) || 'no sign-in').catch(() => '?');
      throw new Error(`${at}: ${e.message.split('\n')[0]} (sign-in: ${seen}; POST /api/agents: ${await creates().catch(() => '?')})`);
    } finally {
      await ctx.close();
    }
  });

  await check('narrow window: a Codex chat with no first message opens at once; its first message moves the open chat to the real id', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, colorScheme: 'dark' });
    await ctx.addInitScript(appBridge);
    const m = await ctx.newPage();
    watch(m);
    const reqs = () => m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST'));
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-group[data-group="needs"]');
      await m.click('.m-row:has(.m-space-badge):has-text("Northwind")');
      await m.click('.m-fold[data-section="older"] .m-fold-btn');
      await m.click('.m-project-head[data-empty] .m-project-row');
      await m.click('.m-project .m-compose');
      await pickAgent(m, 'codex');
      await m.click('.m-nc-more');
      await m.click('.m-new-chat .nf-name');
      await m.keyboard.type('codex-quiet');
      expect(!(await m.locator('.m-new-chat .btn.primary').isDisabled()), 'Create waits for a first prompt');
      await m.keyboard.press('Enter');
      await m.waitForSelector('.s-bar .s-name:text-is("codex-quiet")');
      const made = (await reqs()).filter((r) => r.path === '/api/agents').pop()?.body;
      expect(made?.agentKind === 'codex' && !made.prompt, `POST /api/agents ${JSON.stringify(made)}`);
      // first message from the Chat view: the chat takes its real id and stays open
      await m.click('.s-seg-btn:has-text("Chat")');
      await m.waitForSelector('.c-text');
      await m.click('.c-text');
      await m.keyboard.type('hello there');
      await m.click('.c-send');
      await m.waitForTimeout(600);
      await m.waitForSelector('.c-text');
      await m.click('.c-text');
      await m.keyboard.type('and more');
      await m.click('.c-send');
      await m.waitForTimeout(400);
      const sends = (await reqs()).filter((r) => r.path.endsWith('/send')).map((r) => r.path.split('/')[3]);
      expect(sends.length === 2 && sends[0] === sends[1] && /^[0-9a-f-]{36}$/.test(sends[0]), `sends: ${sends}`);
      expect((await m.locator('.s-bar .s-name:text-is("codex-quiet")').count()) === 1, 'the chat screen closed when the id changed');
    } finally {
      await ctx.close();
    }
  });

  await check('phone Home: rows hold their place while touched (+2 s); the dot changes in place, then the row moves', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-group[data-group="working"] .m-row:has-text("orbit-web")');
      // the chat's row in the lists (its Space's card names it too)
      const group = () => m.locator('.m-group .m-row:has-text("orbit-web")').evaluate((r) => r.closest('.m-group').dataset.group);
      await m.dispatchEvent('.m-scroll', 'pointerdown');
      await m.evaluate(() => window.__orbitFixtureFinish('orbit-web'));
      await m.waitForSelector('.m-group .m-row:has-text("orbit-web") .dot-open');
      expect((await group()) === 'working', 'the row moved under the finger');
      await m.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
      await wait(1000);
      expect((await group()) === 'working', 'the row moved before 2 s');
      await m.waitForFunction(() => document.querySelector('.m-group[data-group="open"] .m-row-name')?.textContent === 'orbit-web', null, { timeout: 3000 });
    } finally {
      await ctx.close();
    }
  });

  await check('phone Go to Chat: the title opens it (Back to, the project’s chats, Needs you, Recent); a pick opens on top, Back returns through the chats; Next opens the longest waiting', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-space-row:has-text("Northwind")');
      await m.click('.m-fold[data-section="active"] .m-project-row:has(.m-group-title:text-is("Atlas"))');
      await m.click('.m-project .m-row:has-text("atlas-streaming")');
      await m.waitForSelector('.m-top:has-text("atlas-streaming")');
      await m.click('.m-top .m-back');
      await m.click('.m-project .m-row:has-text("atlas-main")');
      await m.waitForSelector('.m-top:has-text("atlas-main")');
      await m.click('.m-top .m-title');
      await m.waitForSelector('.m-switcher .m-back-to:has-text("Back to atlas-streaming")');
      const near = await m.locator('.m-sw-near .m-row-name').allTextContents();
      expect(near.length && !near.includes('atlas-main') && near.includes('query-helper') && !near.includes('atlas-a11y'), `the project's chats: ${near}`);
      expect((await m.locator('.m-sw-needs .m-row-name').first().innerText()) === 'aiops-mcp-tools', 'Needs you does not start with the longest waiting');
      expect((await m.locator('.m-sw-recent .m-row-name').allTextContents()).includes('atlas-streaming'), 'Recent lacks the chat opened before');
      await m.click('.m-sw-near .m-row:has-text("query-helper")');
      await m.waitForSelector('.m-top:has-text("query-helper")');
      expect((await m.locator('.m-switcher').count()) === 0, 'the sheet stays open');
      await m.click('.m-top .m-back');
      await m.waitForSelector('.m-top:has-text("atlas-main")');
      // the last Back returns to the project the chat was opened from
      await m.click('.m-top .m-back');
      await m.waitForSelector('.m-project .m-large-title:text-is("Atlas")');
      await m.click('.m-project .m-row:has-text("atlas-main")');
      await m.click('.m-next');
      await m.waitForSelector('.m-top:has-text("aiops-mcp-tools")');
      await m.click('.m-top .m-back');
      await m.waitForSelector('.m-top:has-text("atlas-main")');
      // touch and hold Back: the list, with the way back on top
      await m.dispatchEvent('.m-top .m-back', 'pointerdown');
      await m.waitForSelector('.m-switcher');
      await m.dispatchEvent('.m-top .m-back', 'pointerup');
      await m.click('.m-switcher-cancel');
      await m.waitForSelector('.m-switcher', { state: 'detached' });
      expect((await m.locator('.m-top:has-text("atlas-main")').count()) === 1, 'holding Back left the chat');
    } finally {
      await ctx.close();
    }
  });

  await check('phone tab bar and Search tab: Spaces (its badge: the chats that need you), AJournal, Map, Search; Spaces keeps its place while another tab is open, its tab goes Home; Search has the lists of Go to Chat, finds chats and opens one, Back returns to Search; no tab bar in a chat', async () => {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-tabbar');
      const tabs = await m.locator('.m-tabbar [role="tab"]').evaluateAll((l) => l.map((t) => t.getAttribute('aria-label')).join());
      expect(tabs === 'Spaces,AJournal,Map,Search', `tabs: ${tabs}`);
      const badge = Number(await m.locator('.m-tab[data-tab="spaces"] .m-tab-badge').innerText());
      const chips = await m.locator('.m-chip .m-chip-badge').allTextContents();
      expect(badge > 0 && badge === chips.reduce((n, x) => n + Number(x), 0), `badge ${badge}, chips ${chips}`);
      // a Space, then the Map tab, then Spaces again: back in the Space; its tab once more: Home
      await m.click('.m-space-row:has-text("Northwind")');
      await m.waitForSelector('.m-space .m-large-title:text-is("Northwind")');
      await m.click('.m-tab[data-tab="map"]');
      await m.waitForSelector('.m-tab[data-tab="map"][aria-selected="true"]');
      await m.click('.m-tab[data-tab="spaces"]');
      await m.waitForSelector('.m-space .m-large-title:text-is("Northwind")');
      await m.click('.m-tab[data-tab="spaces"]');
      await m.waitForSelector('.m-home .m-large-title:text-is("Real")');
      // Search: Needs you before typing (no chat open: no Back to, no project's chats)
      await m.click('.m-tab-search');
      await m.waitForSelector('.m-search-screen .m-large-title:text-is("Search")');
      expect((await m.locator('.m-tab-search[aria-selected="true"]').count()) === 1, 'Search is not the selected tab');
      expect((await m.locator('.m-search-screen .m-sw-needs .m-row-name').first().innerText()) === 'aiops-mcp-tools', 'Needs you does not start with the longest waiting');
      expect((await m.locator('.m-search-screen :is(.m-back-to, .m-sw-near)').count()) === 0, 'Search shows the way back or a project\'s chats');
      await m.click('.m-search-screen .m-find input');
      await m.keyboard.type('northwind ledger');
      await m.waitForSelector('.m-search-screen .m-sw-found .m-row');
      const where = await m.locator('.m-search-screen .m-row-where').allTextContents();
      expect(where.length >= 3 && where.slice(0, 3).every((w) => w === 'Northwind › ledger'), `results: ${where}`);
      const first = await m.locator('.m-search-screen .m-row-name').first().innerText();
      await m.locator('.m-search-screen .m-sw-found .m-row').first().click();
      await m.waitForSelector(`.m-top .m-title-text:text-is("${first}")`);
      expect((await m.locator('.m-tabbar').count()) === 0, 'the tab bar shows in a chat');
      await m.click('.m-top .m-back');
      await m.waitForSelector('.m-search-screen');
      expect((await m.locator('.m-tab-search[aria-selected="true"]').count()) === 1, 'Back from the chat left Search');
    } finally {
      await ctx.close();
    }
  });

  await check('narrow window: Search keeps its query, results and place when Back returns from a chat opened from it; picking the Search tab puts the cursor in its field, Back does not', async () => {
    const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
    const m = await ctx.newPage();
    watch(m);
    const field = '.m-search-screen .m-find input';
    const focused = () => m.evaluate((sel) => !!document.activeElement?.matches(sel), field);
    const rows = () => m.locator('.m-search-screen .m-sw-found .m-row-name').allTextContents();
    const top = () => m.locator('.m-search-screen .m-scroll').evaluate((el) => el.scrollTop);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-tab-search');
      await m.waitForSelector(field);
      await m.waitForFunction((sel) => document.activeElement?.matches(sel), field, { timeout: 2000 }).catch(() => {});
      expect(await focused(), 'the Search tab did not put the cursor in its field');
      await m.keyboard.type('northwind');
      await m.waitForSelector('.m-search-screen .m-sw-found .m-row');
      await m.waitForTimeout(500); // the chat search's answer joins the names
      const before = await rows();
      expect(before.length > 12, `results: ${before.length}`);
      const row = m.locator('.m-search-screen .m-sw-found .m-row').nth(12);
      await row.scrollIntoViewIfNeeded();
      const at = await top();
      expect(at > 100, `the list did not scroll: ${at}`);
      const name = await row.locator('.m-row-name').innerText();
      await row.click();
      await m.waitForSelector(`.m-top .m-title-text:text-is("${name}")`);
      await m.click('.m-top .m-back');
      await m.waitForSelector(field);
      expect((await m.inputValue(field)) === 'northwind', `the query after Back: "${await m.inputValue(field)}"`);
      await m.waitForTimeout(500);
      const after = await rows();
      expect(after.join('|') === before.join('|'), `the results after Back: ${after.length}, were ${before.length}`);
      expect(Math.abs((await top()) - at) < 2, `the list is at ${await top()} after Back, was at ${at}`);
      expect(!(await focused()), 'Back put the cursor in the field');
      // another tab, then Search again: the same query, and the cursor in the field
      await m.click('.m-tab[data-tab="spaces"]');
      await m.waitForSelector('.m-home');
      await m.click('.m-tab-search');
      await m.waitForFunction((sel) => document.activeElement?.matches(sel), field, { timeout: 2000 }).catch(() => {});
      expect(await focused(), 'the Search tab did not put the cursor in its field the second time');
      expect((await m.inputValue(field)) === 'northwind', `the query after another tab: "${await m.inputValue(field)}"`);
    } finally {
      await ctx.close();
    }
  });

  // ---------------------------------------------------------------- the mobile layout on a computer (Simple.jsx)
  // width: the window; layout: what this device chose ('mobile' unless given); touch: a tablet without a mouse
  const simpleWin = async (fn, { width = 1440, height = 900, layout = 'mobile', touch = false, scheme = 'dark', app = false, audio = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    if (app) await ctx.addInitScript(appBridge);
    if (layout) await ctx.addInitScript((l) => localStorage.getItem('orbit.settings') || localStorage.setItem('orbit.settings', JSON.stringify({ layout: l })), layout);
    if (audio) {
      // a tone in the microphone's place, so the recorder has something to record
      await ctx.addInitScript(() => {
        const tone = async () => {
          const a = new AudioContext();
          await a.resume();
          const out = a.createMediaStreamDestination();
          const o = a.createOscillator();
          o.connect(out);
          o.start();
          return out.stream;
        };
        Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { configurable: true, value: tone });
      });
    }
    const m = await ctx.newPage();
    m.setDefaultTimeout(8000);
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector(layout || width < 768 ? '.app.simple' : '.sidebar');
      await fn(m);
    } finally {
      await ctx.close();
    }
  };
  const barName = (m) => m.locator('.s-bar .s-name').first().innerText();
  const focused = (m) => m.evaluate(() => document.activeElement?.className || '');
  // a chat by ⌘K, from whatever is on screen
  const goTo = async (m, name) => {
    await m.keyboard.press('Meta+k');
    await m.waitForFunction(() => document.activeElement?.matches('.palette .pal-input'));
    await m.keyboard.type(name);
    await m.waitForSelector(`.palette .pal-item:has-text("${name}")`);
    await m.waitForTimeout(250);
    await m.keyboard.press('Enter');
    await m.waitForSelector(`.s-bar .s-name:text-is("${name}"), .tab.active:has-text("${name}")`);
  };
  // the chat's terminal is connected and has the keyboard
  const typing = async (m) => {
    await m.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
    await m.waitForFunction(() => /bypass permissions/.test(document.querySelector('.editor .xterm-rows')?.textContent.replace(/\u00a0/g, ' ') || ''));
  };
  const boxOf = (m, sel) => m.evaluate((q) => {
    const r = document.querySelector(q)?.getBoundingClientRect();
    return r ? { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) } : null;
  }, sel);

  await check('mobile layout: the switch next to Real, Settings and one ⌘K command turn it on and off, nothing moves; it is kept after a reload; a narrow window has it on, locked, and says why', async () => {
    await simpleWin(async (m) => {
      const sw = '.titlebar .layout-switch';
      const state = () => m.evaluate((q) => {
        const e = document.querySelector(q);
        return `${e.getAttribute('role')} ${e.getAttribute('aria-label')} ${e.getAttribute('aria-checked')}${e.getAttribute('aria-disabled') ? ' locked' : ''}`;
      }, sw);
      const commands = async (words) => {
        await m.keyboard.press('Meta+k');
        await m.waitForFunction(() => document.activeElement?.matches('.palette .pal-input'));
        await m.keyboard.type(words);
        await m.waitForTimeout(300);
        return (await m.locator('.palette .pal-item').allInnerTexts()).filter((t) => /Switch to (Desktop|Mobile) Layout/.test(t)).map((t) => t.match(/Switch to \w+ Layout/)[0]);
      };
      expect((await state()) === 'switch Mobile layout false', `a wide window starts with ${await state()}`);
      expect(/simpler/.test(await m.getAttribute(sw, 'title')), `the hint: ${await m.getAttribute(sw, 'title')}`);
      const at = JSON.stringify([await boxOf(m, sw), await boxOf(m, '.command-center')]);
      await m.click(sw);
      await m.waitForSelector('.app.simple .s-list');
      expect((await state()) === 'switch Mobile layout true', `after a click: ${await state()}`);
      expect(JSON.stringify([await boxOf(m, sw), await boxOf(m, '.command-center')]) === at, 'the title bar moved');
      expect(!(await m.locator('.sidebar, .tabs, .statusbar').count()), 'the desktop is still around');
      // the pictures beside it: a click on one chooses that layout, on the one in use it does nothing
      await m.click(`${sw} .ls-phone`);
      expect((await state()) === 'switch Mobile layout true', 'a click on the phone left the mobile layout');
      await m.click(`${sw} .ls-desktop`);
      await m.waitForSelector('.sidebar');
      await m.click(`${sw} .ls-desktop`);
      expect((await state()) === 'switch Mobile layout false', 'a click on the computer left the desktop layout');
      await m.click(`${sw} .ls-phone`);
      await m.waitForSelector('.app.simple .s-list');
      await m.reload();
      await m.waitForSelector('.app.simple .s-list');
      // Settings has the same choice, and the switch follows it
      await m.keyboard.press('Meta+,');
      await m.click('[data-setting="layout"] button:text-is("Automatic")');
      await m.waitForSelector('.sidebar');
      expect((await state()) === 'switch Mobile layout false', `after Settings: ${await state()}`);
      // the keyboard: one command in ⌘K, Space on the switch
      const there = await commands('>mobile layout');
      expect(there.join() === 'Switch to Mobile Layout', `⌘K on the desktop: ${there}`);
      await m.keyboard.press('Enter');
      await m.waitForSelector('.app.simple');
      const back = await commands('>desktop layout');
      expect(back.join() === 'Switch to Desktop Layout', `⌘K in the mobile layout: ${back}`);
      await m.keyboard.press('Enter');
      await m.waitForSelector('.sidebar');
      await m.focus(sw);
      await m.keyboard.press('Space');
      await m.waitForSelector('.app.simple');
      await m.keyboard.press('Space');
      await m.waitForSelector('.sidebar');
      // a narrow window: on, locked, and the choice waits for a wider one
      await m.setViewportSize({ width: 600, height: 834 });
      await m.waitForSelector('.app.simple.narrow');
      expect((await state()) === 'switch Mobile layout true locked' && /too narrow/.test(await m.getAttribute(sw, 'title')), `narrow: ${await state()}, ${await m.getAttribute(sw, 'title')}`);
      await m.click(sw, { force: true });
      expect((await commands('>layout')).length === 0, '⌘K offers another layout in a narrow window');
      await m.keyboard.press('Escape');
      await m.keyboard.press('Escape');
      await m.setViewportSize({ width: 1440, height: 834 });
      await m.waitForSelector('.sidebar');
      expect(!(await m.locator('text=Switch to Desktop Layout').count()), 'an old row of the switch is left');
    }, { layout: null });
  });

  await check('mobile layout: the list and the open chat side by side from 880 to 1920 px, the open chat marked and in view; text keeps a readable width, the terminal takes it all; with less room ⌘B brings the list over the chat', async () => {
    await simpleWin(async (m) => {
      await goTo(m, 'aiops-mcp-tools');
      for (const [width, height] of [[880, 700], [1024, 768], [1194, 834], [1440, 900], [1920, 1080]]) {
        await m.setViewportSize({ width, height });
        for (const view of ['Terminal', 'Chat']) {
          await m.click(`.s-seg-btn:text-is("${view}")`);
          await m.waitForSelector(view === 'Chat' ? '.s-chat .c-assistant' : '.editor .xterm-screen');
          await m.waitForTimeout(250);
          const [list, chat, text, term] = [await boxOf(m, '.s-list'), await boxOf(m, '.editor'), await boxOf(m, '.c-assistant'), await boxOf(m, '.editor .xterm')];
          const row = await boxOf(m, '.s-list .m-row.open');
          const where = `${width} ${view}: ${JSON.stringify({ list, chat, text, term, row })}`;
          expect(list.w >= 280 && Math.abs(list.r - chat.l) <= 1 && chat.r === width && (await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `not side by side, ${where}`);
          expect((await m.locator('.s-list .m-row.open .m-row-name').allInnerTexts()).join() === 'aiops-mcp-tools' && row.b <= height, `marked in the list, ${where}`);
          if (view === 'Chat') expect(text.w <= 762, `the text is as wide as the monitor, ${where}`);
          else expect(term.w > chat.w - 60 && chat.b - term.b < 40, `the terminal leaves room unused, ${where}`);
        }
      }
      for (const width of [768, 820]) {
        await m.setViewportSize({ width, height: 900 });
        await m.waitForSelector('.s-list', { state: 'detached' });
        expect((await boxOf(m, '.editor')).w === width - 64, `the chat at ${width}: ${JSON.stringify(await boxOf(m, '.editor'))}`);
        await m.keyboard.press('Meta+b');
        await m.waitForSelector('.s-list.over');
        await m.click('.s-list-dim', { position: { x: width - 100, y: 400 } });
        await m.waitForSelector('.s-list', { state: 'detached' });
        expect((await barName(m)) === 'aiops-mcp-tools', 'the press beside the list reached the page under it');
      }
    });
  });

  await check('mobile layout: the terminal is a terminal: no rows of keys, no message under it, the keyboard goes straight in, at 1440 and 420 px; a tablet without a mouse has the keys; the Chat view answers in the Terminal', async () => {
    for (const width of [1440, 420]) {
      await simpleWin(async (m) => {
        if (width < 768) await m.click('.s-list .m-row:has-text("aiops-mcp-tools")');
        else await goTo(m, 'aiops-mcp-tools');
        await typing(m);
        expect(!(await m.locator('.m-keys, .m-composer, .m-text').count()), `${width}: the phone's keys are under the terminal`);
        await m.keyboard.type('typed here');
        await m.waitForFunction(() => /typed here/.test(document.querySelector('.editor .xterm-rows')?.textContent.replace(/ /g, ' ') || ''));
        const [term, pane] = [await boxOf(m, '.editor .xterm'), await boxOf(m, '.editor')];
        expect(pane.b - term.b < 40 && (width > 768 || pane.b === 900), `${width}: the terminal ends at ${term.b}, the window at ${pane.b}`);
        await m.click('.s-seg-btn:text-is("Chat")');
        await m.waitForSelector('.s-chat .c-text');
        await m.waitForSelector('.c-banner:has-text("Needs your input")');
        expect(!(await m.locator('.c-kbd').count()) && !/with the keys/.test(await m.locator('.c-banner').innerText()), `${width}: the Chat view offers the keys`);
        await m.click('.c-banner-btn:has-text("Terminal")');
        await m.waitForSelector('.s-seg-btn.on:text-is("Terminal")');
        await m.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      }, { width });
    }
    await simpleWin(async (m) => {
      await m.waitForSelector('.s-bar');
      await m.waitForSelector('.editor .m-keys');
      expect((await m.locator('.editor .m-text').count()) === 1, 'a tablet has no message line');
    }, { width: 1180, height: 820, touch: true });
  });

  await check('mobile layout: the terminal, what is typed in it and in the message, and where the chat is scrolled survive the switch in the middle of typing and the window getting narrow', async () => {
    await simpleWin(async (m) => {
      const size = async (width, height = 560) => {
        await m.setViewportSize({ width, height });
        await m.waitForTimeout(700);
      };
      const toggle = async (sel) => {
        await m.click('.layout-switch');
        await m.waitForSelector(sel);
      };
      await goTo(m, 'aiops-mcp-tools');
      await typing(m);
      await m.evaluate(() => (window.__typing = document.activeElement));
      const same = () => m.evaluate(() => document.activeElement === window.__typing && window.__typing.isConnected);
      const said = () => m.evaluate(() => document.querySelector('.editor .xterm-rows').textContent.replace(/ /g, ' '));
      await m.keyboard.type('one ');
      await toggle('.sidebar');
      expect(await same(), `the desktop took the keyboard: ${await focused(m)}`);
      await m.keyboard.type('two ');
      await toggle('.app.simple');
      expect(await same(), `the mobile layout took the keyboard: ${await focused(m)}`);
      await m.keyboard.type('three ');
      for (const width of [820, 420, 1194]) {
        await size(width);
        expect((await same()) && (await barName(m)) === 'aiops-mcp-tools', `at ${width}: ${await barName(m)}, the keyboard in ${await focused(m)}`);
      }
      await m.keyboard.type('four');
      await m.waitForTimeout(200);
      expect(/one two three four/.test(await said()), `typed over the switches: ${(await said()).slice(-200)}`);
      // the Chat view, long enough to scroll
      await goTo(m, 'dash-gpu-usage');
      await m.click('.s-seg-btn:text-is("Chat")');
      for (let i = 1; i <= 6; i++) {
        await m.fill('.c-text', `Message ${i}: ${'a few more words that wrap somewhere else in a window of another width '.repeat(1 + (i % 3))}`);
        await m.keyboard.press('Meta+Enter');
        await m.waitForSelector(`.c-user:has-text("Message ${i}:")`);
      }
      await m.fill('.c-text', 'not sent yet');
      await m.waitForTimeout(2500); // the demo's answers
      const first = () => m.evaluate(() => {
        const list = document.querySelector('.c-list');
        const top = list.getBoundingClientRect().top;
        return [...list.querySelectorAll('[data-m]')].find((x) => x.getBoundingClientRect().bottom > top + 1).textContent.slice(0, 12);
      });
      await m.locator('.c-list').evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
      await m.waitForTimeout(200);
      const at = await first();
      const kept = async (where) => expect((await first()) === at && (await m.inputValue('.c-text')) === 'not sent yet', `${where}: the chat starts with "${await first()}" (was "${at}"), the message: "${await m.inputValue('.c-text')}"`);
      for (const width of [744, 1440, 1194]) {
        await size(width);
        await kept(`at ${width}`);
      }
      await toggle('.tab.active:has-text("dash-gpu-usage")');
      await toggle('.s-chat .c-assistant');
      await m.waitForTimeout(500);
      await kept('after the desktop layout');
    }, { height: 560 });
  });

  await check('mobile layout: the note you write in keeps the keyboard when the layout changes (the switch, ⌘K, the window\'s width), over a running chat and one that is not; with the keyboard nowhere the chat takes it', async () => {
    await simpleWin(async (m) => {
      const note = '.jn-sheet .jn-text';
      const chat = (name) => m.click(`.s-seg-btn:text-is("${name}")`);
      const bySwitch = () => m.click('.layout-switch');
      const byPalette = async () => {
        await m.keyboard.press('Meta+k');
        await m.waitForFunction(() => document.activeElement?.matches('.palette .pal-input'));
        await m.keyboard.type('Switch to');
        await m.click('.palette .pal-item:has-text("Switch to"):has-text("Layout")'); // chats whose words match may stand above it
      };
      const width = (w) => () => m.setViewportSize({ width: w, height: 900 });
      let said = '';
      // a letter at once, the rest when everything has settled
      const goesOn = async (what, change, sel) => {
        await change();
        await m.waitForSelector(sel);
        const word = ` ${what}`;
        await m.keyboard.type(word.slice(0, 2));
        await m.waitForTimeout(400);
        await m.keyboard.type(word.slice(2));
        said += word;
        expect((await m.inputValue(note)) === said, `${what}: the note has "${await m.inputValue(note)}", the keyboard is in ${await focused(m)}`);
      };
      await goTo(m, 'aiops-mcp-tools');
      await chat('Chat'); // the desktop has its terminal, which comes on screen anew
      await m.waitForSelector('.c-text');
      await m.click('.ab-journal');
      await m.click('.journal-panel button[aria-label="New Note"]');
      await m.click(note);
      await goesOn('desktop', bySwitch, '.sidebar');
      await goesOn('mobile', bySwitch, '.app.simple');
      await goesOn('palette', byPalette, '.sidebar');
      await goesOn('back', byPalette, '.app.simple');
      await chat('Terminal');
      await m.click(note);
      await m.keyboard.press('Meta+ArrowDown');
      await m.keyboard.press('End');
      // AJournal covers a narrow window; a wider one has the chat beside it again
      await goesOn('narrow', width(420), '.app.narrow');
      await goesOn('wide', width(1440), '.app.simple:not(.narrow)');
      await bySwitch();
      await m.waitForSelector('.sidebar');
      await goesOn('narrower', width(420), '.app.narrow');
      await goesOn('wider', width(1440), '.sidebar');
      const typed = await m.evaluate(() => document.querySelector('.editor .xterm-rows').textContent.replace(/\u00a0/g, ' '));
      expect(!/desktop|mobile|palette|wider/.test(typed), `the chat got it: ${typed.slice(-160)}`);
      // a chat that is not running: its Resume would take the next Enter
      await bySwitch();
      await m.waitForSelector('.app.simple');
      await goTo(m, 'news-summary-tool');
      await chat('Chat');
      await m.click(note);
      await m.keyboard.press('End');
      await goesOn('dormant', bySwitch, '.agent-panel .btn.primary');
      // the keyboard nowhere: the terminal takes it, as when a chat opens
      await goTo(m, 'aiops-mcp-tools');
      await bySwitch();
      await m.waitForSelector('.app.simple .c-text');
      await m.evaluate(() => document.activeElement.blur());
      await bySwitch();
      await m.waitForSelector('.sidebar');
      await m.waitForTimeout(300);
      expect(await m.evaluate(() => !!document.activeElement.closest('.xterm')), `the keyboard is in ${await focused(m)}`);
      // the Wall under AJournal, its search being typed
      const search = '.journal-panel input';
      await m.click('.ab-wall');
      await m.locator('.editor button:has-text("Everything That Needs Me")').click();
      await m.waitForSelector('.wall-tile .xterm-rows');
      await m.click('.journal-panel .jn-sheet button[aria-label="Back"]');
      await width(420)();
      await m.waitForSelector('.app.narrow.journal-open');
      await m.locator(search).first().focus();
      await m.keyboard.type('ca');
      await width(1440)();
      await m.waitForSelector('.sidebar');
      await m.waitForTimeout(400);
      await m.keyboard.type('che');
      expect((await m.locator(search).first().inputValue()) === 'cache', `the search has "${await m.locator(search).first().inputValue()}", the keyboard is in ${await focused(m)}`);
    });
  });

  await check('mobile layout: a recording in a note goes on through the switch and a narrow window, and is saved once', async () => {
    await simpleWin(async (m) => {
      const time = () => m.locator('.jn-recorder').innerText().then((t) => t.replace(/\s+/g, ' '));
      const files = () => m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && /^\/api\/notes\/[^/]+\/files/.test(r.path)).length);
      await m.click('.ab-journal');
      await m.click('.journal-panel button[aria-label="New Note"]');
      await m.click('.jn-sheet .jn-text');
      await m.keyboard.type('Said on the way');
      await m.click('.jn-sheet button[aria-label="Record Voice"]');
      await m.waitForSelector('.jn-recorder .jn-rec-dot');
      await m.waitForTimeout(1100);
      const seen = [await time()];
      const step = async (fn, sel) => {
        await fn();
        await m.waitForSelector(sel);
        await m.waitForTimeout(1100);
        seen.push(await time());
      };
      await step(() => m.click('.layout-switch'), '.sidebar');
      await step(() => m.setViewportSize({ width: 420, height: 860 }), '.app.narrow.journal-open');
      await step(() => m.setViewportSize({ width: 1440, height: 900 }), '.sidebar');
      expect(new Set(seen).size === 4 && (await files()) === 0, `the recorder stood still or stopped: ${seen.join(' | ')}, saved ${await files()}`);
      await m.click('.jn-recorder button:has-text("Done")');
      await m.waitForSelector('.jn-recorder', { state: 'detached' });
      await m.waitForTimeout(500);
      expect((await files()) === 1, `takes saved: ${await files()}`);
    }, { audio: true });
  });

  await check('mobile layout: Hide List (its button, ⌘B) gives the chat the window and is kept; a drag sets the list\'s width; the desktop has its sidebar', async () => {
    await simpleWin(async (m) => {
      await m.waitForSelector('.s-bar');
      await m.click('.s-list-btn[aria-label="Hide List"]');
      await m.waitForSelector('.s-list', { state: 'detached' });
      expect((await boxOf(m, '.editor')).w === 1440 - 64, 'the chat did not take the window');
      await m.locator('.editor .xterm-screen').click();
      await m.keyboard.press('Meta+b');
      await m.waitForSelector('.s-list');
      await m.keyboard.press('Meta+b');
      await m.waitForSelector('.s-list', { state: 'detached' });
      await m.reload();
      await m.waitForSelector('.s-bar');
      expect(!(await m.locator('.s-list').count()), 'the list is back after a reload');
      await m.click('.s-list-btn[aria-label="Show List"]');
      const before = await boxOf(m, '.s-list');
      await m.mouse.move(before.r - 1, 400);
      await m.mouse.down();
      await m.mouse.move(before.r + 59, 400, { steps: 4 });
      await m.mouse.up();
      const after = await boxOf(m, '.s-list');
      expect(Math.abs(after.w - before.w - 60) < 4, `the list went from ${before.w} to ${after.w}`);
    });
  });

  await check('mobile layout: AJournal is the pane on the right in both layouts, beside the chat and the Map, opened and closed by its button and ⌘J; it covers a narrow window, × closes it, and nothing is in the list\'s place', async () => {
    await simpleWin(async (m) => {
      await goTo(m, 'voice-latency');
      await m.click('.s-journal-btn');
      await m.waitForSelector('.journal-panel');
      await m.waitForTimeout(400); // it slides in
      const [pane, chat, list] = [await boxOf(m, '.journal-panel'), await boxOf(m, '.editor'), await boxOf(m, '.s-list')];
      expect(pane.r === 1440 && pane.l >= chat.r - 1 && list.r <= chat.l + 1, `not on the right: ${JSON.stringify({ pane, chat, list })}`);
      // the chat's button: the notes that chat can use, not the home; again closes it
      await m.waitForSelector('.journal-panel .jh-bar:not(.large)');
      expect((await m.locator('.s-journal-btn').getAttribute('aria-pressed')) === 'true', 'the button does not say the notes are open');
      await m.click('.s-journal-btn');
      await m.waitForSelector('.journal-panel', { state: 'detached' });
      await m.click('.s-journal-btn');
      await m.waitForSelector('.journal-panel');
      await m.waitForTimeout(400);
      await m.click('.layout-switch');
      await m.waitForSelector('.sidebar');
      expect(JSON.stringify(await boxOf(m, '.journal-panel')).includes('"r":1440'), 'the desktop has no AJournal in its place');
      await m.click('.layout-switch');
      await m.waitForSelector('.s-list');
      await m.click('.ab-map');
      await m.waitForSelector('.map-view');
      expect((await boxOf(m, '.map-view')).r <= (await boxOf(m, '.journal-panel')).l + 1, 'the Map is under AJournal');
      await m.setViewportSize({ width: 420, height: 860 });
      await m.waitForSelector('.app.narrow.journal-open');
      await m.waitForTimeout(250);
      expect((await boxOf(m, '.journal-panel')).w === 420, `AJournal in a narrow window is ${(await boxOf(m, '.journal-panel')).w} px wide`);
      await m.locator('.journal-panel button[aria-label="Close"]').first().click();
      await m.waitForSelector('.journal-panel', { state: 'detached' });
      await m.waitForSelector('.map-view');
      await m.setViewportSize({ width: 1440, height: 900 });
      await m.keyboard.press('Meta+KeyJ');
      await m.waitForSelector('.journal-panel');
      await m.keyboard.press('Meta+KeyJ');
      await m.waitForSelector('.journal-panel', { state: 'detached' });
    });
  });

  await check('mobile layout: the last chat is open at the start, with the keyboard in it; after the last one is closed there is New Chat and Find a chat; Real opens Home; a narrow window starts with the list', async () => {
    await simpleWin(async (m) => {
      await m.waitForSelector('.s-bar .s-name');
      await m.waitForFunction(() => document.activeElement?.matches('.xterm-helper-textarea'));
      await goTo(m, 'ledger-perf');
      await m.keyboard.press('Meta+w');
      for (let i = 0; i < 5 && (await m.locator('.s-bar').count()); i++) {
        await m.keyboard.press('Meta+w');
        await m.waitForTimeout(150);
      }
      const empty = (await m.locator('.s-empty').innerText()).replace(/\s+/g, ' ');
      const [mid, pane] = [await boxOf(m, '.s-empty p'), await boxOf(m, '.editor')];
      expect(mid.t > pane.t + pane.h / 4 && mid.b < pane.b - pane.h / 4, `not in the middle: ${JSON.stringify([mid, pane])}`);
      expect(/^No chat is open New Chat/.test(empty) && /Find a chat/.test(empty) && !/Needs you/i.test(empty), `nothing open: ${empty}`);
      await m.click('.brand');
      await m.waitForSelector('.editor .home');
      await m.keyboard.press('Meta+w');
      await m.waitForSelector('.s-empty');
      await m.reload();
      await m.waitForSelector('.s-bar .s-name');
    });
    await simpleWin(async (m) => {
      await m.waitForSelector('.s-list .m-home');
      await m.waitForTimeout(400);
      expect(!(await m.locator('.s-bar').count()), 'a narrow window opened a chat by itself');
    }, { width: 420 });
  });

  await check('mobile layout: the open chat is always in the list, which goes where it is; a Space has its whole menu, Windows and Archived; the Space chips take two rows at most', async () => {
    await simpleWin(async (m) => {
      await m.click('.m-chip:has-text("Research")');
      await goTo(m, 'ledger-perf');
      await m.waitForSelector('.s-list .m-row.open .m-row-name:text-is("ledger-perf")');
      expect((await m.locator('.m-chip.on').innerText()).startsWith('Northwind'), `the chip on: ${await m.locator('.m-chip.on').innerText()}`);
      const rows = await m.locator('.s-list .m-chip:not(.off)').evaluateAll((l) => new Set(l.map((x) => x.offsetTop)).size);
      expect(rows <= 2, `the chips take ${rows} rows`);
      for (const width of [320, 388, 420, 560, 700]) {
        // two rows to the pixel at any width, and the chip that is on is one of them
        await m.setViewportSize({ width, height: 900 });
        await m.waitForTimeout(150);
        if (!(await m.locator('.s-list').count())) await m.click('.s-list-btn');
        await m.waitForTimeout(150);
        const n = await m.locator('.s-list .m-chip:not(.off)').evaluateAll((l) => new Set(l.map((x) => x.offsetTop)).size);
        expect(n <= 2 && (await m.locator('.s-list .m-chip.on:not(.off)').count()) === 1, `the chips at ${width} px take ${n} rows`);
      }
      // chats that start above it push it down, a lower window cuts it off: it stays in view, until the list is scrolled
      await m.setViewportSize({ width: 1440, height: 460 });
      const where = () => m.evaluate(() => {
        const [r, l] = [document.querySelector('.s-list .m-row.open').getBoundingClientRect(), document.querySelector('.s-list').getBoundingClientRect()];
        return { seen: r.top >= l.top && r.bottom <= l.bottom + 1, top: document.querySelector('.s-list .m-scroll').scrollTop, r: [r.top, r.bottom], l: [l.top, l.bottom] };
      });
      await m.waitForTimeout(200);
      let at = await where();
      expect(at.seen, `a lower window hides the open chat: ${JSON.stringify(at)}`);
      const idle = ['atlas-streaming', 'doc-search-tool', 'atlas-ui-polish', 'query-helper'];
      for (const name of idle.slice(0, 3)) await m.evaluate((n) => window.__orbitFixtureType(n, 'go'), name);
      await m.waitForTimeout(2600); // the rows hold their place for 2 s, then move
      at = await where();
      expect(at.seen, `chats that started pushed the open one out: ${JSON.stringify(at)}`);
      await m.locator('.s-list .m-scroll').evaluate((x) => (x.scrollTop = x.scrollHeight));
      await m.waitForTimeout(200);
      const away = await where();
      await m.evaluate((n) => window.__orbitFixtureType(n, 'go'), idle[3]);
      await m.waitForTimeout(2600);
      expect(!away.seen && Math.abs((await where()).top - away.top) < 80 && !(await where()).seen, `the list came back though it was scrolled away: ${JSON.stringify([away, await where()])}`);
      await m.setViewportSize({ width: 1440, height: 900 });
      await m.locator('.s-list .m-space-row:has-text("Northwind")').first().click();
      await m.waitForSelector('.s-list [data-section="now"] .m-row.open .m-row-name:text-is("ledger-perf")');
      await m.click('.m-space-more');
      const menu = (await m.locator('.cm-item').allInnerTexts()).join('|');
      for (const item of ['New Chat', 'New Project', 'Space Settings', 'Remove Space']) expect(menu.includes(item), `${item} is not in the Space's menu: ${menu}`);
      await m.keyboard.press('Escape');
      for (const section of ['windows', 'archived']) {
        const head = m.locator(`.s-list [data-section="${section}"] .m-fold-btn`);
        expect((await head.getAttribute('aria-expanded')) === 'false', `${section} starts open`);
        await head.click();
      }
      await m.waitForSelector('.s-list [data-section="archived"] .m-row');
      await m.waitForSelector('.s-list [data-section="windows"] .space-windows');
    });
  });

  await check('mobile layout: a chat dragged onto a project of its Space moves there, onto a Space\'s chip moves to the Space; nothing else opens', async () => {
    await simpleWin(async (m) => {
      const patches = () => m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH').map((r) => JSON.stringify(r.body)));
      const settle = () => m.waitForTimeout(2600); // the rows hold their place for 2 s
      await goTo(m, 'query-helper');
      await m.locator('.s-list .m-space-row:has-text("Northwind")').first().click();
      const target = m.locator('.s-list .m-project-head[data-project="ledger"]').first();
      await target.scrollIntoViewIfNeeded();
      await settle();
      await m.locator('.s-list [data-section="now"] .m-row:has-text("query-helper")').hover();
      await m.mouse.down();
      await m.mouse.move(250, 420, { steps: 4 });
      await target.hover();
      await target.hover();
      expect((await m.locator('.m-project-head.chat-drop').count()) === 1, 'the project does not light up');
      await m.mouse.up();
      await m.waitForTimeout(400);
      expect((await patches()).includes('{"projectId":"ledger"}'), `onto a project: ${await patches()}`);
      expect((await barName(m)) === 'query-helper' && !(await m.locator('.cm-item').count()), 'the drag opened something');
      await m.click('.s-list .m-back');
      await settle();
      const row = m.locator('.s-list .m-home .m-row:has-text("aiops-mcp-tools")').first();
      await row.dragTo(m.locator('.s-list .m-chip:has-text("Personal")').first());
      await m.waitForTimeout(400);
      expect((await patches()).some((x) => x.includes('"spaceId":"personal"')), `onto a chip: ${await patches()}`);
    });
  });

  await check('mobile layout: everything of the desktop is here: each button of the bar and each shortcut opens it, at 1440 and 420 px', async () => {
    // [the button, its name under More in a narrow window, the shortcut, what it opens]
    const places = [
      ['.ab-map', null, 'Meta+g', '.editor .map-view'],
      ['.ab-board', null, null, '.editor .board-view, .editor .board-canvas, .editor .boards'],
      ['.ab-wall', null, 'Meta+e', '.editor .wall'],
      ['.ab-item[title^="Inbox"]', null, 'Meta+i', '.s-list .inbox-view'],
      ['.ab-journal', null, 'Meta+KeyJ', '.journal-panel'],
      ['.ab-usage', 'Usage', null, '.usage-page'],
      ['.ab-settings', 'Settings', 'Meta+,', '.settings-page'],
      ['.ab-item[title^="Remote access"]', 'Remote', null, '.s-list .remote-view'],
    ];
    for (const width of [1440, 420]) {
      await simpleWin(async (m) => {
        if (width > 768) await m.waitForSelector('.s-bar');
        for (const [button, more, keys, what] of places) {
          const opens = async (how) => {
            await m.locator(what).first().waitFor({ timeout: 5000 }).catch(() => expect(false, `${width}: ${how} does not open ${what}`));
            if (what === '.journal-panel') await m.keyboard.press('Meta+KeyJ'); // it stays open beside the rest, and covers a narrow window
            else if (keys) await m.click('.ab-chats');
            await m.waitForTimeout(150);
          };
          if (more && width < 768) {
            await m.click('.ab-more');
            await m.click(`.cm-item:has-text("${more}")`);
          } else await m.click(button);
          await opens(button);
          if (!keys) continue;
          await m.keyboard.press(keys);
          await opens(keys);
        }
        expect((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${width}: the page moves sideways`);
        await m.click('.ab-map');
        const [tools, map] = [await boxOf(m, '.map-tools'), await boxOf(m, '.map-view')];
        expect(tools.l >= map.l && tools.r <= map.r && (await m.locator('.map-tools').evaluate((x) => x.scrollWidth <= x.clientWidth + 1)), `${width}: the Map's tools are cut: ${JSON.stringify([tools, map])}`);
      }, { width });
    }
  });

  await check('mobile layout: the New chat form keeps what is typed in it when the layout changes, and has one Cancel there; a long Space › project in a row ends in "…"', async () => {
    await simpleWin(async (m) => {
      const form = () => m.evaluate(() => [document.querySelector('.new-form input.input')?.value, document.querySelector('.new-form .nf-prompt')?.value].join(' / '));
      await m.keyboard.press('Meta+n');
      await m.waitForSelector('.sidebar .new-form');
      await m.fill('.new-form input.input', 'field notes');
      await m.fill('.new-form .nf-prompt', 'Sum up the visits');
      await m.setViewportSize({ width: 600, height: 834 });
      await m.waitForSelector('.m-new-chat .new-form');
      expect((await form()) === 'field notes / Sum up the visits', `in the mobile layout: ${await form()}`);
      expect((await m.locator('.m-new-chat button:text-is("Cancel")').count()) === 1, `Cancel is there ${await m.locator('.m-new-chat button:text-is("Cancel")').count()} times`);
      await m.setViewportSize({ width: 1194, height: 834 });
      await m.waitForSelector('.sidebar .new-form');
      expect((await form()) === 'field notes / Sum up the visits', `back on the desktop: ${await form()}`);
      await m.keyboard.press('Escape');
      await m.setViewportSize({ width: 400, height: 834 });
      await m.waitForSelector('.m-home .m-row-where');
      const cut = await m.locator('.m-home .m-row-where').first().evaluate((el) => {
        el.append(' and a name far too long for a row of this width, whatever the font'.repeat(2));
        const s = getComputedStyle(el);
        return { over: el.scrollWidth > el.clientWidth, dots: s.textOverflow === 'ellipsis' && s.display === 'block' && s.overflowX === 'hidden' };
      });
      expect(cut.over && cut.dots, `a long path in a row: ${JSON.stringify(cut)}`);
    }, { layout: null });
  });

  await check('mobile layout: ⌘K over a note being written leaves it open, Esc gives the keyboard back to its words; a chat picked there shows, and the note it covers keeps them', async () => {
    for (const width of [1440, 420]) {
      await simpleWin(async (m) => {
        const onTop = () => m.evaluate(() => !!document.elementFromPoint(innerWidth / 2, 120)?.closest('.palette'));
        const openPalette = async () => {
          await m.keyboard.press('Meta+k');
          await m.waitForFunction(() => document.activeElement?.matches('.palette .pal-input'));
        };
        const escape = async () => {
          await m.keyboard.press('Escape');
          await m.waitForSelector('.palette', { state: 'detached' });
        };
        const words = () => m.evaluate(() => [...document.querySelectorAll('.journal-panel textarea, .journal-panel input')].map((x) => x.value).join(' ') + document.querySelector('.journal-panel').innerText);
        await m.click('.ab-journal');
        await m.click('.journal-panel button[aria-label="New Note"]');
        await m.click('.jn-sheet .jn-text');
        await m.keyboard.type('Ask about the cache');
        await openPalette();
        expect(await onTop(), `${width}: the palette is under the note`);
        await escape();
        await m.keyboard.type(' first');
        expect((await words()).includes('Ask about the cache first'), `${width}: after Esc the note says ${(await words()).slice(0, 80)}`);
        await goTo(m, 'aiops-mcp-tools');
        if (width < 768) {
          await m.waitForSelector('.journal-panel', { state: 'detached' });
          await m.click('.s-journal-btn');
        }
        await m.waitForSelector('.journal-panel');
        await m.waitForTimeout(400);
        expect((await words()).includes('Ask about the cache first'), `${width}: after another chat the note is gone: ${(await words()).slice(0, 80)}`);
      }, { width });
    }
  });

  await check('mobile layout: the Wall and a board have the window when two columns do not fit beside the list, ⌘B brings it over them and a chat brings it back; in a narrow window a Wall tile has 12 lines and messages stand right above the bar; a chat dragged onto Wall joins it', async () => {
    const fill = async (m) => {
      await m.click('.ab-wall');
      await m.locator('.editor button:has-text("Everything That Needs Me")').click();
      await m.waitForSelector('.wall-tile .xterm-rows');
      await m.waitForTimeout(600);
    };
    await simpleWin(async (m) => {
      await m.waitForSelector('.s-list:not(.over)');
      await fill(m);
      const cols = await m.locator('.wall-grid').evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length);
      expect(cols >= 2 && !(await m.locator('.s-list').count()), `1024 px: ${cols} columns, the list ${(await m.locator('.s-list').count()) ? 'stays' : 'is away'}`);
      await m.keyboard.press('Meta+b');
      await m.waitForSelector('.s-list.over');
      await m.keyboard.press('Meta+b');
      await m.waitForSelector('.s-list', { state: 'detached' });
      await m.click('.ab-board');
      await m.waitForTimeout(300);
      expect(!(await m.locator('.s-list').count()), 'the list stands beside a board at 1024 px');
      await goTo(m, 'ledger-perf');
      await m.waitForSelector('.s-list:not(.over)');
    }, { width: 1024, height: 768 });
    await simpleWin(async (m) => {
      await fill(m);
      const lines = await m.locator('.wall-tile .xterm-rows').first().evaluate((r) => r.children.length);
      expect(lines >= 12, `a tile at 420 px has ${lines} lines`);
      const [toast, bar] = [await boxOf(m, '.toast'), await boxOf(m, '.activity-bar')];
      expect(toast && toast.b <= bar.t && bar.t - toast.b < 24, `the message: ${JSON.stringify([toast, bar])}`);
      expect((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'the page moves sideways');
    }, { width: 420, height: 860 });
    await simpleWin(async (m) => {
      await m.waitForSelector('.s-list .m-home .m-row');
      await m.waitForTimeout(2600); // the rows hold their place for 2 s
      await m.locator('.s-list .m-home .m-row').first().dragTo(m.locator('.ab-wall'));
      await m.click('.ab-wall');
      await m.waitForSelector('.wall-tile');
      expect((await m.locator('.wall-tile').count()) === 1, `tiles: ${await m.locator('.wall-tile').count()}`);
    });
  });

  await check('phone Home: a Space with a name longer than the screen does not make the page move sideways; its chip ends in "…", its count stays', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-chip:has-text("Northwind") .m-chip-badge');
      const at = await m.locator('.m-chip:has-text("Northwind")').evaluate((chip) => {
        const walk = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
        walk.nextNode().data = 'Northwind field research, consulting and everything else';
        const page = chip.closest('.m-scroll');
        const box = chip.getBoundingClientRect();
        return { over: page.scrollWidth - page.clientWidth, chip: Math.round(box.right), count: Math.round(chip.querySelector('.m-chip-badge').getBoundingClientRect().right) };
      });
      expect(at.over <= 0 && at.chip <= 390 - 12 && at.count < at.chip, `at 390 px: ${JSON.stringify(at)}`);
    } finally {
      await ctx.close();
    }
  });

  // ---------------------------------------------------------------- Go to Chat
  await check('phone with a keyboard: ⌘K opens Go to Chat; typing searches Space, project and chat names together; Enter opens the first', async () => {
    const ctx = await browser.newContext({ viewport: { width: 600, height: 820 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.m-screen');
      await m.keyboard.press('Meta+k');
      await m.waitForFunction(() => document.activeElement?.matches('.m-switcher .m-search input'));
      await m.keyboard.type('northwind ledger');
      await m.waitForSelector('.m-switcher .m-row');
      const where = await m.locator('.m-switcher .m-row-where').allTextContents();
      expect(where.length >= 3 && where.slice(0, 3).every((w) => w === 'Northwind › ledger'), `results: ${where}`);
      const first = await m.locator('.m-switcher .m-row-name').first().innerText();
      await m.keyboard.press('Enter');
      await m.waitForSelector(`.m-top:has-text("${first}")`);
      await m.keyboard.press('Meta+k');
      await m.waitForFunction(() => document.activeElement?.matches('.m-switcher .m-search input'));
      await m.keyboard.type('zzzz-no-such-chat');
      await m.waitForSelector('.m-switcher .pane-empty:has-text("No chat matches")');
      await m.keyboard.press('Escape');
      await m.waitForSelector('.m-switcher', { state: 'detached' });
    } finally {
      await ctx.close();
    }
  });

  await check('phone with a keyboard: Go to Chat closed without a choice gives the keyboard back to the message being written', async () => {
    const ctx = await browser.newContext({ viewport: { width: 700, height: 820 }, isMobile: true, hasTouch: true });
    const m = await ctx.newPage();
    m.setDefaultTimeout(5000);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.click('.m-row-name:has-text("atlas-evals")');
      await m.waitForSelector('.m-top .m-back');
      const chatView = m.locator('.m-seg-btn:has-text("Chat")'); // where a chat opens in Terminal
      if (await chatView.count()) await chatView.click();
      const box = '.c-chat .c-text';
      for (const [way, leave] of [['Esc', () => m.keyboard.press('Escape')], ['⌘K again', () => m.keyboard.press('Meta+k')], ['Cancel', () => m.click('.m-switcher-cancel')]]) {
        await m.click(box);
        await m.keyboard.press('Meta+a');
        await m.keyboard.type('atls');
        await m.keyboard.press('ArrowLeft');
        await m.keyboard.press('Meta+k');
        await m.waitForFunction(() => document.activeElement?.matches('.m-switcher .m-search input'));
        await m.keyboard.type('ledger');
        await leave();
        await m.waitForSelector('.m-switcher', { state: 'detached' });
        await m.keyboard.type('a');
        expect((await m.locator(box).inputValue()) === 'atlas', `${way}: "${await m.locator(box).inputValue()}"`);
      }
    } finally {
      await ctx.close();
    }
  });

  await check('chat composer (narrow window and phone): one line and no scroll bar when empty, grows to 6 lines, then scrolls', async () => {
    for (const opts of [{ viewport: { width: 600, height: 820 } }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]) {
      const ctx = await browser.newContext({ ...opts, colorScheme: 'dark' });
      const m = await ctx.newPage();
      watch(m);
      try {
        await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await phoneChat(m, 'Northwind', 'atlas-main');
        await m.waitForSelector('.c-text');
        const box = () => m.locator('.c-text').evaluate((el) => ({ h: el.offsetHeight, over: el.scrollHeight - el.clientHeight, y: getComputedStyle(el).overflowY }));
        const empty = await box();
        expect(empty.over <= 0 && empty.y === 'hidden' && empty.h <= 40, `empty field: ${JSON.stringify(empty)}`);
        await m.click('.c-text');
        await m.keyboard.type('one\ntwo\nthree');
        const three = await box();
        expect(three.over <= 0 && three.y === 'hidden' && three.h > empty.h, `3 lines: ${JSON.stringify(three)}`);
        await m.keyboard.type('\nfour\nfive\nsix');
        const six = await box();
        expect(six.over <= 0 && six.y === 'hidden', `6 lines: ${JSON.stringify(six)}`);
        await m.keyboard.type('\nseven\neight');
        const eight = await box();
        expect(eight.over > 0 && eight.y === 'auto' && eight.h === six.h, `8 lines: ${JSON.stringify(eight)}`);
        await m.keyboard.press('Meta+a');
        await m.keyboard.press('Backspace');
      } finally {
        await ctx.close();
      }
    }
  });

  await check('phone chat: "/" lists the chat’s commands and skills (Skills, Commands, Built-in), typing narrows, ↓ Enter or a tap puts it in the message', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Northwind', 'atlas-main');
      await m.click('.c-text');
      await m.keyboard.type('/');
      await m.waitForSelector('.c-slash');
      const titles = await m.locator('.c-slash-title').allTextContents();
      expect(titles.join(',') === 'Skills,Commands,Built-in', `sections: ${titles}`);
      await m.keyboard.type('re');
      await m.waitForFunction(() => document.querySelector('.c-slash-name')?.textContent === '/release-notes');
      expect((await m.locator('.c-slash-title').count()) === 0, 'typed, it still shows sections');
      await m.keyboard.press('ArrowDown');
      await m.keyboard.press('Enter');
      expect((await m.inputValue('.c-text')) === '/pr-review:review ', `picked: ${await m.inputValue('.c-text')}`);
      await m.waitForSelector('.c-slash', { state: 'detached' });
      await m.keyboard.press('Meta+a');
      await m.keyboard.press('Backspace');
      await m.keyboard.type('/comp');
      await m.click('.c-slash-row:has-text("/compact")');
      expect((await m.inputValue('.c-text')) === '/compact ', `tapped: ${await m.inputValue('.c-text')}`);
    } finally {
      await ctx.close();
    }
  });

  await check('phone AJournal as on the iPhone: the reminder that came first in Home and in the AJournal tab (no Back there); a Space opens from its card and New Note goes there; a note has Remind Me, More and Done on top, Attach, the mic and the place at the foot (its menu opens upward); Done saves an edit; a chat\'s AJournal button opens its project\'s notes and Back returns to it; Notes in a chat attaches one to the message as a card (not sent), sent as its file and shown as a chip', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const m = await ctx.newPage();
    watch(m);
    const entry = (text) => `.m-journal .jn-entry:has-text("${text}")`;
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await m.waitForSelector('.m-screen');
      // Home: the reminder that came is first in Needs you.
      await m.waitForSelector('.m-group[data-group="needs"] .m-card > .m-row.m-reminder:first-child:has-text("Vocoder needs 24 GB")');
      // The AJournal tab: the reminder that came over the Spaces, no Back.
      await m.click('.m-tab[data-tab="journal"]');
      await m.waitForSelector('.m-journal .jh-due .jh-due-row:has-text("Vocoder needs 24 GB")');
      expect((await m.innerText('.m-journal .m-large-title')) === 'AJournal', 'the large title');
      expect((await m.locator('.m-journal .m-top .m-back').count()) === 0, 'Back on the AJournal tab');

      // Research: its projects, then its notes on cards, each with its project; New Note is in Research (Real picks the project).
      await m.click('.m-journal .jh-shelf-open:has-text("Research")');
      await m.waitForSelector('.m-journal .m-large-title:text-is("Research")');
      expect(/^\d+ notes$/.test(await m.innerText('.m-journal .m-large-sub')), 'the count');
      const places = await m.locator('.m-journal .jh-note .jh-where').allTextContents();
      expect(places.length >= 3 && places.every((t) => ['voice-agents', 'General'].includes(t)), `places: ${places}`);
      await m.click('.m-journal [aria-label="New Note"]');
      await m.waitForSelector('.jn-sheet .jn-m-foot .jn-place-btn[aria-label="Place: Research, Auto"]');
      await m.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await m.keyboard.type('Calibrate the plant-monitor soil sensor');
      // the iPhone's note: the date, Remind Me, More and Done on top; Attach, the mic and the place at the foot
      for (const sel of ['.jn-ed-head .jn-m-date', '.jn-ed-head [aria-label="Remind Me"]', '.jn-ed-head [aria-label="More"]', '.jn-ed-head .jn-m-done', '.jn-m-foot [aria-label="Attach"]', '.jn-m-foot [aria-label="Record Voice"]']) {
        expect(await m.locator(`.jn-sheet ${sel}`).isVisible(), `${sel} is not shown`);
      }
      await m.tap('.jn-sheet .jn-m-foot .jn-place-btn');
      await m.waitForSelector('.jn-sheet .jn-menu');
      const [menu, btn] = await Promise.all([m.locator('.jn-sheet .jn-menu').boundingBox(), m.locator('.jn-sheet .jn-m-foot .jn-place-btn').boundingBox()]);
      expect(menu.y >= 0 && menu.y + menu.height <= btn.y, `the place menu: ${JSON.stringify(menu)} over ${JSON.stringify(btn)}`);
      await m.tap('.jn-sheet .jn-menu [data-place="within"]');
      await m.waitForSelector('.jn-sheet .jn-menu', { state: 'detached' });
      await m.click('.jn-sheet .jn-m-done');
      await m.waitForSelector('.jn-sheet', { state: 'detached' });
      await m.waitForSelector(entry('Calibrate the plant-monitor'));

      // Tap: the note full screen; an edit is saved with Done.
      await m.click(entry('Calibrate the plant-monitor'));
      await m.waitForSelector('.jn-sheet[aria-label="Note"]');
      // Its menus (Remind Me, More) open over the full-screen note, where a tap reaches them.
      const onTop = () => m.evaluate(() => {
        const r = document.querySelector('.context-menu').getBoundingClientRect();
        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.context-menu');
      });
      for (const b of ['Remind Me', 'More']) {
        await m.click(`.jn-sheet button[aria-label="${b}"]`);
        await m.waitForSelector('.context-menu');
        expect(await onTop(), `the ${b} menu is under the note`);
        await m.keyboard.press('Escape');
        await m.waitForSelector('.context-menu', { state: 'detached' });
      }
      await m.locator('.jn-sheet .jn-text').press('End');
      await m.keyboard.type(' today');
      await m.click('.jn-sheet .jn-back');
      await m.waitForSelector(entry('soil sensor today'));

      // A chat's AJournal button: its project's notes; Back returns to the chat.
      await m.click('.m-tab[data-tab="spaces"]');
      await phoneChat(m, 'Northwind', 'atlas-evals');
      await m.click('.m-journal-btn');
      await m.waitForFunction(() => document.querySelector('.m-journal .m-large-title')?.innerText === 'Atlas');
      await m.click('.m-journal .m-top .m-back');
      await m.waitForSelector('.m-top .m-title-text:text-is("atlas-evals")');

      // A chat's Notes: its project's notes and its Space's General, a tap puts one in the message; nothing is sent.
      await m.waitForSelector('.c-notes .c-notes-count');
      await m.click('.c-notes');
      await m.waitForSelector('.jn-picker .jn-group-head:has-text("Atlas")');
      await m.click('.jn-picker .jn-entry:has-text("Rerun the evals")');
      await m.waitForSelector('.jn-picker', { state: 'detached' });
      await m.waitForSelector('.att-tray .att-chip[data-attach="note"]:has-text("Eval drop: rerun first")');
      expect((await m.locator('.c-text').inputValue()) === '', 'the note went into the text');
      const sends = await m.evaluate(() => (globalThis.__orbitFixtureCalls || []).filter((c) => c.endsWith('/send')).length);
      expect(sends === 0, `sent ${sends} times`);
      await m.click('.att-chip[data-attach="note"] .att-x');
      await m.waitForSelector('.att-tray', { state: 'detached' });
      await m.click('.c-notes');
      await m.click('.jn-picker .jn-entry:has-text("Rerun the evals")');
      await m.waitForSelector('.att-chip[data-attach="note"]');
      await m.click('.c-text');
      await m.keyboard.type('Rerun them now');
      await m.click('.c-send');
      await m.waitForSelector('.c-user .att-pill:has-text("Eval drop: rerun first")');
      const sent = await m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.path.endsWith('/send')).map((r) => r.body.text));
      expect(sent.length === 1 && /^@~\/\.config\/orbit\/journal\/[\w-]+\/note\.md Rerun them now$/.test(sent[0]), `sent: ${JSON.stringify(sent)}`);
      await m.click('.c-notes');
      await m.click('.jn-picker .jn-entry:has-text("Rerun the evals")');
      await m.waitForSelector('.att-chip[data-attach="note"]');
      await m.click('.c-send');
      await m.waitForSelector('.att-tray', { state: 'detached' });
      const alone = await m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.path.endsWith('/send')).map((r) => r.body.text).at(-1));
      expect(/^@~\/\.config\/orbit\/journal\/[\w-]+\/note\.md $/.test(alone), `sent alone: ${JSON.stringify(alone)}`);
    } finally {
      await ctx.close();
    }
  });
  await check('AJournal\'s home on the phone\'s page, upright and on its side, as on the iPhone: the Spaces in their order with their projects, General last, Unsorted the last card; a Space without notes is dimmed in the row and has no card; a folded Space stays folded; the circle marks a reminder done; + clears the last row; Back keeps the place in the list; search looks in all notes, on a page in its own; Enter, the arrows, Esc and Go to Chat work from the keyboard', async () => {
    for (const width of [390, 700]) {
      const ctx = await browser.newContext({ viewport: { width, height: 720 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
      const m = await ctx.newPage();
      watch(m);
      const texts = (sel) => m.locator(sel).evaluateAll((els) => els.map((x) => x.innerText));
      const title = (t) => m.waitForFunction((x) => document.querySelector('.jh .m-large-title')?.innerText === x, t);
      const focused = () => m.evaluate(() => document.activeElement.dataset.at || document.activeElement.dataset.note || document.activeElement.className);
      const scrollTo = (y) => m.locator('.jh .jn-scroll').evaluate((el, to) => (el.scrollTop = to), y);
      const at = `${width} px`;
      try {
        await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
        await m.click('.m-tab[data-tab="journal"]');
        await m.waitForSelector('.jh-shelf');
        expect((await texts('.jh-shelf-name')).join() === 'Northwind,Research,Personal', `${at}, the Spaces: ${await texts('.jh-shelf-name')}`);
        expect((await texts('.jh-journal-name')).join() === 'All,Northwind,Research,Personal,Unsorted', `${at}, the row: ${await texts('.jh-journal-name')}`);
        const places = await texts('.jh-place-name');
        expect(places.join() === 'Atlas,General,voice-agents,General,home-lab,General,Unsorted', `${at}, the projects: ${places}`);
        expect(/^\d+ weeks? (in a row )?· \d+ notes this year on \d+ days$/.test((await m.innerText('.jh-insights')).replace(/\s+/g, ' ').trim()), `${at}, the insights: ${await m.innerText('.jh-insights')}`);

        // + floats over the list, and its end clears it.
        await scrollTo(99999);
        const [last, plus] = [await m.locator('.jh-place').last().boundingBox(), await m.locator('.jh-new').boundingBox()];
        expect(last.y + last.height <= plus.y, `${at}: + covers the last row: ${JSON.stringify([last, plus])}`);

        // A project and back: the list is where it was.
        const top = await m.locator('.jh .jn-scroll').evaluate((el) => el.scrollTop);
        await m.click('.jh-place:has-text("home-lab")');
        await title('home-lab');
        expect((await m.innerText('.jh .m-large-sub')) === 'Personal · 1 note', `${at}, the project's line: ${await m.innerText('.jh .m-large-sub')}`);
        expect(!(await m.locator('.jh-note .jh-where').count()), `${at}: a project's notes repeat the project`);
        await m.click('.jh .m-back');
        await title('AJournal');
        const back = await m.locator('.jh .jn-scroll').evaluate((el) => el.scrollTop);
        expect(Math.abs(back - top) <= 1, `${at}: Back scrolled the list from ${top} to ${back}`);

        // A Space's last note deleted: its card goes, its mark in the row stays, dimmed.
        for (const [place, note] of [['space/personal/home-lab', 'second SSD'], ['space/personal/', 'Desk setup']]) {
          await m.click(`.jh-place[data-at="${place}"]`);
          await m.click(`.jh-note:has-text("${note}") .jh-dots`);
          await m.click('.context-menu .cm-item:has-text("Delete…")');
          await m.click('.modal .btn.primary:has-text("Delete")');
          await m.waitForSelector('.jh .m-empty-title:has-text("No notes in")');
          await m.click('.jh .m-back');
          await title('AJournal');
        }
        expect((await texts('.jh-shelf-name')).join() === 'Northwind,Research', `${at}: an empty Space has a card`);
        expect((await texts('.jh-journal.empty .jh-journal-name')).join() === 'Personal', `${at}: the empty Space is not dimmed in the row`);
        await m.click('.jh-journal[aria-label="Personal, no notes"]');
        await title('Personal');
        await m.click('.jh .m-back');

        // Folding, kept after a reload; the fixture's notes come back with it.
        await m.click('[aria-label="Hide projects of Northwind"]');
        await m.waitForSelector('.jh-place:has-text("Atlas")', { state: 'detached' });
        await m.reload();
        await m.click('.m-tab[data-tab="journal"]');
        await m.waitForSelector('[aria-label="Show projects of Northwind"]');
        expect(!(await m.locator('.jh-place:has-text("Atlas")').count()), `${at}: the fold is gone after a reload`);
        await m.click('[aria-label="Show projects of Northwind"]');

        // Search: on the home in every note, on a page in its own; Esc clears it.
        await m.click('.jh .m-find input');
        await m.keyboard.type('whiteboard');
        await m.waitForFunction(() => document.querySelectorAll('.jh-note').length === 1 && !document.querySelector('.jh-shelf'));
        expect(!(await m.locator('.jh-new').count()), `${at}: + stands over the results`);
        await m.keyboard.press('Escape');
        await m.waitForSelector('.jh-shelf');

        // The keyboard: Enter opens, the first row has the focus; the arrows step; Esc goes back to the row it came from.
        await m.locator('.jh-shelf-open:has-text("Research")').focus();
        await m.keyboard.press('Enter');
        await title('Research');
        expect((await focused()) === 'space/research/voice-agents', `${at}: Enter left the focus on ${await focused()}`);
        await m.keyboard.press('ArrowDown');
        expect((await focused()) === 'space/research/', `${at}: ↓ went to ${await focused()}`);
        await m.keyboard.press('ArrowUp');
        await m.keyboard.press('Enter');
        await title('voice-agents');
        const first = await m.locator('.jh-note').first().getAttribute('data-note');
        expect((await focused()) === first, `${at}: the first note has no focus: ${await focused()}`);
        await m.click('.jh .m-find input');
        await m.keyboard.type('whiteboard');
        await m.waitForSelector('.jh .m-empty-title:text-is("No notes match")');
        await m.keyboard.press('Escape');
        await m.locator('.jh-note').first().focus();
        await m.keyboard.press('Escape');
        await title('Research');
        expect((await focused()) === 'space/research/voice-agents', `${at}: Esc went back to ${await focused()}`);
        await m.keyboard.press('Escape');
        await title('AJournal');
        await m.keyboard.press('Meta+k');
        await m.waitForSelector('.m-switcher');
        await m.keyboard.press('Escape');
        await m.waitForSelector('.m-switcher', { state: 'detached' });
        await title('AJournal');

        // A reminder that came: its circle marks it done; the note stays in its project.
        await m.click('.jh-due-row:has-text("Vocoder needs 24 GB") .jh-done');
        await m.waitForSelector('.jh-due', { state: 'detached' });
        await m.click('.jh-place:has-text("voice-agents")');
        await m.waitForSelector('.jh-note:has-text("Vocoder needs 24 GB")');

        // The open tab again: the home.
        await m.click('.m-tab[data-tab="journal"]');
        await title('AJournal');
      } finally {
        await ctx.close();
      }
    }
  });
  await check('Real.app: the window has one bar: an empty place in it moves the window, its buttons do not; nothing overlaps in a narrow window', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
    });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=proactive`);
      await p.waitForSelector('.titlebar .orb-btn');
      const drags = () => p.evaluate(() => window.__posted.splice(0).filter((m) => m.type === 'windowDrag').length);
      // what WindowBar.swift sets: 75 points of the window, in the page's pixels
      const lights = (zoom) => p.evaluate((px) => {
        document.documentElement.setAttribute('data-lights', '');
        document.documentElement.style.setProperty('--lights', `${px}px`);
      }, 75 / zoom);
      for (const [points, zoom] of [[1200, 1], [1200, 0.5], [360, 1], [360, 0.5], [360, 1.5], [360, 2]]) {
        await lights(zoom);
        await p.setViewportSize({ width: Math.round(points / zoom), height: 700 });
        await p.waitForFunction((narrow) => !!document.querySelector('.app.narrow') === narrow, points / zoom < 768);
        const seen = await p.evaluate(() => ['.brand-mark', '.brand-name', '.layout-switch', '.command-center', '.orb-btn', '.help-btn']
          .map((s) => [s, document.querySelector(`.titlebar ${s}`).getBoundingClientRect()]).filter(([, r]) => r.width)
          .map(([s, r]) => ({ s, left: r.left, right: r.right })));
        let edge = 75 / zoom;
        for (const { s, left, right } of seen) {
          expect(left >= edge - 0.5, `${points} pt at ${zoom * 100} %: ${s} starts at ${left}, what is before it ends at ${edge}`);
          edge = right;
        }
        expect(edge <= points / zoom, `${points} pt at ${zoom * 100} %: the bar ends at ${edge}`);
        expect(seen.length >= 3 && seen.some(({ s }) => s === '.command-center'), `${points} pt at ${zoom * 100} %: ${seen.map(({ s }) => s)}`);
      }
      await lights(1);
      await p.setViewportSize({ width: 1200, height: 800 });
      await p.waitForSelector('.app:not(.narrow) .brand-name');
      await p.evaluate(() => document.documentElement.removeAttribute('data-lights')); // full screen
      expect((await p.locator('.brand-mark').boundingBox()).x === 10, 'full screen keeps the room for the buttons');
      await lights(1);

      await drags();
      await p.mouse.click(260, 16);
      expect(await drags() === 1, 'an empty place in the bar does not move the window');
      await p.mouse.click(260, 60);
      expect(await drags() === 0, 'a press below the bar moves the window');
      await p.click('.command-center');
      await p.waitForSelector('.palette');
      expect(await drags() === 0, 'the search moves the window');
      await p.keyboard.press('Escape');
      await p.click('.help-btn');
      await p.waitForSelector('.modal-backdrop');
      expect(await drags() === 0, '"?" moves the window');
      await p.mouse.click(260, 16);
      expect(await drags() === 1 && await p.locator('.modal-backdrop').count() === 1, 'over a dialog the bar does not move the window, or closes the dialog');
      await p.mouse.click(260, 60);
      await p.waitForSelector('.modal-backdrop', { state: 'detached' });
    } finally {
      await ctx.close();
    }
  });
  await check('File links: a path in the terminal that is a file is a link: click = Quick Look, ⌘-click = open, right-click = Quick Look / Open / Open in VS Code / Copy Path (Real.app)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
    });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.row-agent:has-text("atlas-evals")');
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Read(src/index.ts)'));
      // The middle of "src/index.ts" on screen: a Range over its characters in xterm's DOM rows.
      const at = await p.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector('.xterm-rows'), NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.nodeValue.indexOf('src/index.ts');
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i + 2);
          r.setEnd(n, i + 6);
          const b = r.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }
        return null;
      });
      expect(at, 'src/index.ts on screen');
      await p.mouse.move(at.x, at.y);
      await p.waitForSelector('.xterm-screen.xterm-cursor-pointer, .xterm .xterm-cursor-pointer', { timeout: 4000 });
      const asked = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /\/paths$/.test(r.path)).flatMap((r) => r.body.paths));
      expect(asked.includes('src/index.ts') && !asked.some((t) => t.includes('://')), `asked: ${asked}`);
      await p.mouse.click(at.x, at.y);
      await p.keyboard.down('Meta');
      await p.mouse.click(at.x, at.y);
      await p.keyboard.up('Meta');
      const sent = await p.evaluate(() => window.__posted.filter((m) => /File$/.test(m.type)));
      expect(sent.length === 2 && sent[0].type === 'previewFile' && sent[1].type === 'openFile' && /\/src\/index\.ts$/.test(sent[0].path) && sent[0].path.startsWith('/'), `posted: ${JSON.stringify(sent)}`);
      await p.mouse.click(at.x, at.y, { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Quick Look")');
      const items = (await p.locator('.cm-item').allTextContents()).map((t) => t.replace(/(Click|⌘-click)$/, '').trim());
      expect(items.join('|') === 'Quick Look|Open|Open in VS Code|Copy Path', `menu: ${items}`);
      await p.click('.cm-item:has-text("Open in VS Code")');
      await p.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.path === '/api/files/vscode'));
      const code = await p.evaluate(() => globalThis.__orbitFixtureRequests.find((r) => r.path === '/api/files/vscode').body);
      expect(/\/src\/index\.ts$/.test(code.path), `vscode: ${JSON.stringify(code)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Try the Demo (Real for Windows): from the first screen to the sample chats and back; it asks nothing of the computer and keeps its layout apart', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.chrome = { ...(window.chrome || {}), webview: { postMessage: (m) => window.__posted.push(JSON.parse(JSON.stringify(m))) } };
    });
    const p = await ctx.newPage();
    watch(p);
    await p.route('**/api/health', (r) => r.fulfill({ contentType: 'application/json', body: '{}' })); // no server: the page waits for one
    // what the user's own Real remembers: everything but the demo's keys
    const own = () => p.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => !k.startsWith('orbit.demo.')).sort()));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new&host=windows`);
      await p.waitForSelector('.watermark-row:has-text("Try the Demo")');
      await p.keyboard.press('Escape'); // the tour
      await p.waitForSelector('.gs');
      const first = await p.locator('body').innerText(); // the guide and the checklist: only what Windows has
      expect(!/⌥|Enter a Space|VS Code/.test(first) && (first.match(/(⌘|Ctrl\+)K (in Real|anywhere in Real)/g) || []).length === 2, `the first screen on Windows: ${first}`);
      await p.evaluate(() => localStorage.setItem('orbit.noteDraft', JSON.stringify({ text: 'a note not saved yet', at: 1 })));
      const before = await own();
      await p.click('.watermark-row:has-text("Try the Demo")');
      await p.waitForSelector('.row-agent:has-text("dark-mode")');
      expect(/demo=app/.test(p.url()) && /host=windows/.test(p.url()), `the demo is at ${p.url()}`);
      await p.waitForFunction(() => window.__posted.some((m) => m.type === 'ready'));
      await p.click('.row-agent:has-text("dark-mode")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('dark mode'));
      await p.keyboard.press('Meta+j');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForSelector('.jn-sheet');
      await p.keyboard.type('A note in the demo');
      await p.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => k.startsWith('orbit.demo.noteDraft/') && v.includes('A note in the demo')));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('orbit.demo.noteDraft')));
      await p.keyboard.press('Meta+j');
      await p.waitForSelector('.journal-panel', { state: 'detached' });
      expect(await own() === before, 'the demo changed what the user\'s Real remembers');
      expect(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('orbit.demo.'))), 'the demo remembers nothing');
      const types = await p.evaluate(() => [...new Set(window.__posted.map((m) => m.type))].sort().join());
      expect(types === 'ready,theme', `the demo asked the app for: ${types}`);
      // A notification of a real chat, clicked while the demo is open: back to Real, at that chat.
      await p.evaluate(() => window.orbitApp.openAgent('0f0f0f0f-real-chat'));
      await p.waitForURL((u) => !u.search.includes('demo') && !u.search.includes('fixtures'));
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=app&host=windows&version=0.12.0`);
      // The way out, above every view: the desktop layout, the mobile one, and the window at its narrowest (640 px)
      const bar = async (where) => {
        const inView = await p.locator('.demo-bar button').evaluate((el) => {
          const b = el.getBoundingClientRect();
          return b.width > 0 && el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
        });
        expect(inView && (await p.locator('.demo-bar').innerText()).includes('Sample chats, not yours'), `${where}: no way out in sight`);
      };
      await p.waitForSelector('.row-agent:has-text("dark-mode")');
      await bar('wide');
      await p.keyboard.press('Meta+,');
      await p.waitForSelector('.settings-page');
      await bar('Settings');
      // Report a Problem from the demo: Real's own version, from the address, and nothing asked of the server
      await p.evaluate(() => { window.open = (url) => { window.__opened = url; return null; }; });
      await wait(200);
      await p.click('.sp-about-btns .btn:has-text("Report a Problem…")');
      const report = await p.evaluate(() => window.__opened);
      expect(report.endsWith('?template=bug_report.yml&version=0.12.0%2C%20the%20demo&system=Windows'), `the demo's report: ${report}`);
      await p.click('.titlebar .layout-switch');
      await p.waitForSelector('.app.simple .s-list .m-row:has-text("dark-mode")');
      await bar('the mobile layout');
      await p.setViewportSize({ width: 640, height: 700 });
      await p.waitForSelector('.app.narrow');
      await bar('narrow');
      await p.click('.ab-chats');
      await p.locator('.m-row:has-text("dark-mode")').first().click();
      await p.waitForSelector('.s-bar:has-text("dark-mode")');
      await bar('a chat in a narrow window');
      await p.click('.s-bar .s-list-btn');
      await p.click('.m-compose');
      await p.waitForSelector('.m-new-chat .new-form');
      await bar('New Chat in a narrow window');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.m-new-chat', { state: 'detached' });
      expect(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'the bar pushes the page out of the window');
      await p.click('.demo-bar button');
      await p.waitForURL((u) => u.search === '');
      // and the way in, from a narrow first screen
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new&host=windows`);
      await p.click('.start-btns button:has-text("Try the Demo")');
      await p.waitForURL((u) => u.search.includes('demo=app'));
      await p.waitForSelector('.demo-bar');
    } finally {
      await ctx.close();
    }
  });

  await check('Real for Windows: the page talks to Real.exe through WebView2 (ready, theme), click opens a file in its app, Ctrl-click a preview\'s file, File Explorer for folders, no Space windows, VS Code or Quick Look; updates say "checks it"; Windows words and keys in the guide, Settings and the Space card', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
      window.chrome = { ...(window.chrome || {}), webview: { postMessage: (m) => window.__posted.push(JSON.parse(JSON.stringify(m))) } };
    });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&host=windows`);
      await p.waitForSelector('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => window.__posted.some((m) => m.type === 'ready'));
      const first = await p.evaluate(() => window.__posted.map((m) => m.type));
      expect(first.indexOf('theme') >= 0 && first.indexOf('theme') < first.indexOf('ready'), `posted: ${first}`);
      expect(await p.evaluate(() => window.__posted.find((m) => m.type === 'theme').dark === true), 'the theme is not dark');
      expect((await p.locator('.space-windows, .sw-enter').count()) === 0, 'Space windows (a Mac feature) are offered');
      // The chat menu: no Open in VS Code.
      await p.locator('.row-agent:has(.row-label:text-is("atlas-main"))').first().click({ button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Branch…")');
      expect((await p.locator('.cm-item:has-text("Open in VS Code")').count()) === 0, 'Open in VS Code is offered');
      await p.keyboard.press('Escape');
      // A file link: click opens it in its app (no Quick Look on Windows); the menu says so.
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Read(src/index.ts)'));
      const at = await p.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector('.xterm-rows'), NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.nodeValue.indexOf('src/index.ts');
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i + 2);
          r.setEnd(n, i + 6);
          const b = r.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }
        return null;
      });
      expect(at, 'src/index.ts on screen');
      await p.mouse.move(at.x, at.y);
      await p.waitForSelector('.xterm-screen.xterm-cursor-pointer, .xterm .xterm-cursor-pointer', { timeout: 4000 });
      await p.mouse.click(at.x, at.y);
      const sent = await p.evaluate(() => window.__posted.filter((m) => /File$/.test(m.type)));
      expect(sent.length === 1 && sent[0].type === 'openFile' && /src\/index\.ts$/.test(sent[0].path), `posted: ${JSON.stringify(sent)}`);
      await p.mouse.click(at.x, at.y, { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Copy Path")');
      const items = (await p.locator('.cm-item').allTextContents()).map((t) => t.replace(/(Click|Ctrl\+click)$/, '').trim());
      expect(items.join('|') === 'Open|Copy Path', `menu: ${items}`);
      await p.keyboard.press('Escape');
      // Updates: Real for Windows checks the installer (its SHA-256 and version), not a code signature.
      await p.evaluate(() => window.orbitApp.updateState({ phase: 'available', current: '0.3.0', version: '9.9.0', canInstall: true, announce: true }));
      await p.waitForSelector('.toast:has-text("Real 9.9.0 is available"):has-text("Real downloads it, checks it, then asks to restart.")');
      // Its texts name Windows keys, and nothing only a Mac has (⌥Space over other apps, the Option key).
      await p.click('.titlebar .help-btn');
      await p.waitForSelector('.guide-modal .guide');
      for (const lang of ['EN', 'RU']) {
        await p.click(`.guide-modal .guide-lang button:text-is("${lang}")`);
        const t = await p.locator('.guide-modal .guide').innerText();
        expect(/Ctrl\+K (anywhere in|в любом месте) Real/.test(t) && !/[⌥⌘]/.test(t), `guide: ${t}`);
      }
      await p.click('.guide-modal .guide-lang button:text-is("EN")');
      await p.keyboard.press('Escape');
      const space = p.locator('.ab-space[data-space="research"]');
      expect(/\nAlt\+click: show beside/.test(await space.getAttribute('title')), `Space card: ${await space.getAttribute('title')}`);
      await space.click({ button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Open Beside"):has-text("Alt+click")');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Control+,');
      await p.waitForSelector('.settings-page .sp-section[data-id="about"]');
      const settings = await p.locator('.settings-page .sp-body').innerText();
      const ofAMac = /.*(macOS|Mac\b|SF Mono|[⌘⌥⇧]|Option key|System Settings).*/.exec(settings)?.[0];
      expect(!ofAMac, `Settings: ${ofAMac}`);
      expect(/as your system is set/.test(settings) && /Ctrl\+Plus, Ctrl\+Minus and Ctrl\+0/.test(settings) && /Windows notifications/.test(settings), 'Settings lacks the Windows words');
      // The theme follows the page: light → the app is told.
      await p.emulateMedia({ colorScheme: 'light' });
      await p.waitForFunction(() => window.__posted.some((m) => m.type === 'theme' && m.dark === false));
    } finally {
      await ctx.close();
    }
  });

  await check('title bar: the mark and "Real" in a browser and in Real.app; a home icon in Real for Windows, whose own title bar has both; the click opens Home', async () => {
    const bridges = {
      browser: () => {},
      mac: () => { window.webkit = { messageHandlers: { orbit: { postMessage: () => {} } } }; },
      windows: () => { window.chrome = { ...(window.chrome || {}), webview: { postMessage: () => {} } }; },
    };
    for (const [host, bridge] of Object.entries(bridges)) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
      await ctx.addInitScript(bridge);
      const p = await ctx.newPage();
      watch(p);
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1${host === 'windows' ? '&host=windows' : ''}`);
        const brand = p.locator('.titlebar .brand');
        await brand.waitFor();
        const [text, marks, icons] = [(await brand.innerText()).trim(), await brand.locator('img').count(), await brand.locator('svg.icon').count()];
        expect(host === 'windows' ? text === '' && !marks && icons === 1 : text === 'Real' && marks === 1 && !icons, `${host}: "${text}", ${marks} marks, ${icons} icons`);
        expect((await brand.getAttribute('title')) === 'Home: the start keys and the guide', `${host}: the tooltip changed`);
        expect((await p.getByRole('button', { name: host === 'windows' ? 'Home' : 'Real', exact: true }).and(brand).count()) === 1, `${host}: no accessible name`);
        await brand.click();
        await p.waitForSelector('.tab.active:has-text("Home")');
      } finally {
        await ctx.close();
      }
    }
  });

  await check('Windows paths: ~ for the home folder, folder names, New Space suggestions and default folders; pasted paths in double quotes', async () => {
    const L = await import('../src/lib.js');
    expect(L.shortPath('C:\\Users\\dev\\work\\acme') === '~\\work\\acme' && L.shortPath('/Users/dev/x') === '~/x', 'shortPath');
    expect(L.isWindowsPath('C:\\x') && L.isWindowsPath('\\\\server\\share') && !L.isWindowsPath('/Users/dev'), 'isWindowsPath');
    expect(L.folderTitle('C:\\Users\\dev\\work\\side-project') === 'Side project', 'folderTitle');
    const other = (cwd) => ({ spaceId: 'other', cwd });
    const got = L.suggestSpaceFolders([
      other('C:\\Users\\dev\\work\\acme\\api'), other('C:\\Users\\dev\\work\\acme\\web'), other('C:\\Users\\dev\\notes'),
      other('C:\\Users\\dev'), other('C:\\Users\\dev\\AppData\\Local\\Temp\\x'), other('D:\\'), other('C:\\Windows\\System32'),
    ], [{ root: 'C:\\Users\\dev\\notes\\' }]);
    expect(JSON.stringify(got) === JSON.stringify([{ path: 'C:\\Users\\dev\\work\\acme', title: 'Acme', chats: 2, projects: 2 }]), `suggestions: ${JSON.stringify(got)}`);
    expect(L.defaultSpaceFolder([{ root: 'C:\\Users\\dev\\work\\acme' }, { root: 'C:\\Users\\dev\\work\\beta' }], 'My App') === '~\\work\\my-app', 'defaultSpaceFolder (Windows)');
    expect(L.defaultSpaceFolder([], 'My App') === '~/work/my-app' && L.defaultSpaceFolder([{ root: '/Users/dev/code/a' }], 'X') === '~/code/x', 'defaultSpaceFolder (Mac)');
    // quotePath lives in attachments.js, which imports the store: its function is read and checked here in node.
    const src = readFileSync(path.join(root, 'src/attachments.js'), 'utf8');
    const body = src.slice(src.indexOf('export const quotePath'), src.indexOf("// A note's file"));
    const quotePath = new Function(`${body.replace('export const quotePath', 'const quotePath')}; return quotePath;`)();
    expect(quotePath('C:\\Users\\dev\\.config\\orbit\\uploads\\a.png') === 'C:\\Users\\dev\\.config\\orbit\\uploads\\a.png', 'bare Windows path');
    expect(quotePath('C:\\Users\\Jo Smith\\a.png') === '"C:\\Users\\Jo Smith\\a.png"', 'Windows path with a space');
    expect(quotePath('/Users/dev/a b.png') === `'/Users/dev/a b.png'` && quotePath('/Users/dev/a.png') === '/Users/dev/a.png', 'Mac paths unchanged');
  });

  await check('Markdown viewer: a .md link opens rendered (Preview), ⇧⌘V shows the raw text with line numbers and is remembered, links inside work, Esc closes', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
    });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.row-agent:has-text("atlas-evals")');
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Read(README.md)'));
      const at = await p.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector('.xterm-rows'), NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.nodeValue.indexOf('README.md');
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i + 1);
          r.setEnd(n, i + 4);
          const b = r.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }
        return null;
      });
      expect(at, 'README.md on screen');
      await p.mouse.move(at.x, at.y);
      await p.waitForSelector('.xterm-cursor-pointer', { timeout: 4000 });
      await p.mouse.click(at.x, at.y, { button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Preview")');
      const items = (await p.locator('.cm-item').allTextContents()).map((t) => t.replace(/(Click|⌘-click)$/, '').trim());
      expect(items.join('|') === 'Preview|Quick Look|Open|Open in VS Code|Copy Path', `menu: ${items}`);
      expect((await p.locator('.fv').count()) === 0, 'the right-click opened the file as well');
      await p.keyboard.press('Escape');
      await p.mouse.move(at.x, at.y + 200);
      await p.mouse.move(at.x, at.y);
      await p.waitForSelector('.xterm-cursor-pointer', { timeout: 4000 });
      await p.mouse.click(at.x, at.y);
      await p.waitForSelector('.fv-md h1:text-is("Eval suite")');
      expect(!(await p.evaluate(() => window.__posted.some((m) => m.type === 'previewFile'))), 'no Quick Look for Markdown');
      expect((await p.locator('.fv-md table td').count()) === 6 && (await p.locator('.fv-md li.task input:checked').count()) === 1, 'table and task list rendered');
      await p.keyboard.press('Meta+Shift+V');
      await p.waitForSelector('.fv-raw');
      expect((await p.locator('.fv-line').count()) === 25 && (await p.locator('.fv-line').first().textContent()) === '1# Eval suite', 'raw text, numbered');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.fv', { state: 'detached' });
      // Raw is remembered; Preview again, then a relative .md link opens that file in the viewer.
      await p.mouse.move(at.x, at.y + 200);
      await p.mouse.move(at.x, at.y);
      await p.waitForSelector('.xterm-cursor-pointer', { timeout: 4000 });
      await p.mouse.click(at.x, at.y);
      await p.waitForSelector('.fv-raw');
      await p.click('.fv-mode button:has-text("Preview")');
      await p.click('.fv-md a:text-is("setup")');
      await p.waitForSelector('.fv-name:text-is("setup.md")');
      expect(/\/docs\/setup\.md$/.test(await p.locator('.fv-title').getAttribute('title')), 'relative link resolved');
      await p.click('.fv button:has-text("Open in VS Code")');
      await p.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.path === '/api/files/vscode' && /setup\.md$/.test(r.body.path)));
      await p.click('.fv button:text-is("Open")');
      expect(await p.evaluate(() => window.__posted.some((m) => m.type === 'openFile' && /setup\.md$/.test(m.path))), 'Open hands it to the Mac');
    } finally {
      await ctx.close();
    }
  });

  await check('HTML report links show the page inside Real and preview errors can be closed', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(p, 'Northwind', 'atlas-evals');
      const report = p.getByRole('link', { name: 'View report', exact: true });
      await report.click();
      const frame = p.frameLocator('.fv iframe');
      const title = frame.getByRole('heading', { name: 'Evaluation report' });
      await title.waitFor({ timeout: 3000 });
      expect(await title.evaluate(el => getComputedStyle(el).color) === 'rgb(0, 128, 128)', 'the page keeps its style');
      await title.click();
      await p.keyboard.press('Escape');
      await p.locator('.fv').waitFor({ state: 'detached' });
      await report.click();
      await p.getByRole('button', { name: 'Close', exact: true }).click();
      for (const close of ['button', 'Escape']) {
        await p.getByRole('link', { name: 'Earlier report' }).click();
        await p.getByRole('alert').filter({ hasText: 'No such file' }).waitFor();
        if (close === 'button') await p.locator('.fv-close').click();
        else await p.keyboard.press('Escape');
        await p.locator('.fv').waitFor({ state: 'detached' });
        expect(await report.isVisible(), 'the same chat is visible after dismissing the error');
      }
      expect(ctx.pages().length === 1, 'the preview stays in the chat window');
    } finally {
      await ctx.close();
    }
  });

  await check('File links in the Chat view (phone, no Real.app): an existing file is a link, a missing one is not; a tap opens it read-only from the server', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    await ctx.addInitScript(() => {
      window.__opened = [];
      window.open = (url) => (window.__opened.push(url), null);
    });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Northwind', 'atlas-evals');
      await m.waitForSelector('.c-md a.file-link:text-is("src/index.ts")', { timeout: 5000 });
      expect((await m.locator('.c-md a.file-link').allTextContents()).join('|') === 'src/index.ts|README.md|View report|Earlier report', 'only the files that exist (and Markdown links to them)');
      expect((await m.locator('.c-md code a.file-link').count()) === 1, 'inside the inline code');
      await m.tap('.c-md a.file-link:text-is("src/index.ts")');
      const opened = await m.evaluate(() => window.__opened);
      expect(opened.length === 1 && /^\/api\/files\?path=%2F.*src%2Findex\.ts$/.test(opened[0]), `opened: ${opened}`);
      // Markdown opens in Real's own viewer instead, rendered.
      await m.tap('.c-md a.file-link:text-is("README.md")');
      await m.waitForSelector('.fv-md h1:text-is("Eval suite")');
      expect((await m.evaluate(() => window.__opened.length)) === 1, 'no new tab for Markdown');
      expect(!(await m.locator('.fv button:has-text("Open in VS Code")').count()), 'no VS Code on the phone');
      await m.tap('.fv-close');
      await m.waitForSelector('.fv', { state: 'detached' });
    } finally {
      await ctx.close();
    }
  });
  // An agent's reply that names a folder from the Space root (the chat runs in its project folder, lab-dashboard) and
  // bare file names inside it (fixtures EXAMPLES_REPLY): the folder and the names become links; "_B" does not.
  const EX = 'voice-agents/baselines/echo/results/examples';
  const EX_NAMES = ['exp003_s00_tavern.mp4', 'exp003_s07_park.mp4', 'exp005_forge_A.mp4'];
  const stubApp = (ctx) => ctx.addInitScript(() => {
    window.__posted = [];
    window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
  });
  await check('File links, Chat view in Real.app: a folder from the Space root and bare file names named next to it are links; a click opens the folder in Finder, a file in Quick Look', async () => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, colorScheme: 'dark' });
    await stubApp(ctx);
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Research', 'dash-gpu-usage');
      await m.waitForSelector(`.c-md a.file-link:text-is("${EX}/")`, { timeout: 5000 });
      await m.waitForSelector('.c-md a.file-link:text-is("exp005_forge_A.mp4")', { timeout: 5000 });
      const links = await m.locator('.c-md:has-text("6 examples") a.file-link').allTextContents();
      expect(links.join('|') === [`${EX}/`, ...EX_NAMES].join('|'), `links: ${links.join('|')}`);
      const asked = await m.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => /\/paths$/.test(r.path)).flatMap((r) => r.body.bases || []));
      expect(asked.includes(`${EX}/`), `bases: ${asked}`);
      await m.click(`.c-md a.file-link:text-is("${EX}/")`);
      await m.click('.c-md a.file-link:text-is("exp003_s07_park.mp4")');
      const sent = await m.evaluate(() => window.__posted.filter((x) => /^(openFolder|previewFile|openFile)$/.test(x.type)));
      expect(sent.length === 2 && sent[0].type === 'openFolder' && sent[0].path === `/Users/dev/work/fabrikam/${EX}` && sent[1].type === 'previewFile' && sent[1].path === `/Users/dev/work/fabrikam/${EX}/exp003_s07_park.mp4`, `posted: ${JSON.stringify(sent)}`);
      await m.click(`.c-md a.file-link:text-is("${EX}/")`, { button: 'right' });
      await m.waitForSelector('.cm-item:has-text("Open in Finder")');
      const items = (await m.locator('.cm-item').allTextContents()).map((t) => t.replace(/Click$/, '').trim());
      expect(items.join('|') === 'Open in Finder|Copy Path', `menu: ${items}`);
    } finally {
      await ctx.close();
    }
  });
  await check('File links, Chat view on the phone (no Real.app): the bare file names are links and open read-only; the folder is not a link', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    await ctx.addInitScript(() => {
      window.__opened = [];
      window.open = (url) => (window.__opened.push(url), null);
    });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Research', 'dash-gpu-usage');
      await m.waitForSelector('.c-md a.file-link:text-is("exp003_s00_tavern.mp4")', { timeout: 5000 });
      const links = await m.locator('.c-md:has-text("6 examples") a.file-link').allTextContents();
      expect(links.join('|') === EX_NAMES.join('|'), `links: ${links.join('|')}`);
      await m.tap('.c-md a.file-link:text-is("exp005_forge_A.mp4")');
      const opened = await m.evaluate(() => window.__opened);
      expect(opened.length === 1 && opened[0] === `/api/files?path=${encodeURIComponent(`/Users/dev/work/fabrikam/${EX}/exp005_forge_A.mp4`)}`, `opened: ${opened}`);
    } finally {
      await ctx.close();
    }
  });
  await check('File links in the terminal (Real.app): the folder from the Space root and a bare file name in the same block of lines are links', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await stubApp(ctx);
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.ab-space[data-space="research"]');
      await p.waitForSelector('.row-agent:has-text("dash-gpu-usage")');
      await p.click('.row-agent:has-text("dash-gpu-usage")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('exp003_s00_tavern.mp4'));
      // The middle of a text on screen: a Range over its characters in xterm's DOM rows.
      const at = (needle) => p.evaluate((needle) => {
        const walker = document.createTreeWalker(document.querySelector('.xterm-rows'), NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.nodeValue.indexOf(needle);
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i + 2);
          r.setEnd(n, i + 6);
          const b = r.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }
        return null;
      }, needle);
      const pointer = '.xterm-screen.xterm-cursor-pointer, .xterm .xterm-cursor-pointer';
      for (const [needle, want] of [['voice-agents/baselines', { type: 'openFolder', path: `/Users/dev/work/fabrikam/${EX}` }], ['exp003_s00_tavern.mp4', { type: 'previewFile', path: `/Users/dev/work/fabrikam/${EX}/exp003_s00_tavern.mp4` }]]) {
        const xy = await at(needle);
        expect(xy, `${needle} on screen`);
        await p.mouse.move(xy.x, xy.y);
        await p.waitForSelector(pointer, { timeout: 4000 });
        await p.mouse.click(xy.x, xy.y);
        const last = await p.evaluate(() => window.__posted.filter((x) => /^(openFolder|previewFile|openFile)$/.test(x.type)).at(-1));
        expect(last?.type === want.type && last.path === want.path, `${needle}: ${JSON.stringify(last)}`);
        await p.mouse.move(5, 5);
        await p.waitForSelector(pointer, { state: 'detached', timeout: 4000 });
      }
    } finally {
      await ctx.close();
    }
  });
  // A path with spaces and Cyrillic in inline code, and Markdown links to file:// (fixtures REPORT_REPLY, chat
  // laptop-cleanup): the whole code span is a link; the file:// links open as file links, never a browser window.
  const REPORT_NAME = 'Проактивный мозг Real — фреймворки.md';
  const REPORT_TEXT = `~/work/projects/reports/${REPORT_NAME}`;
  await check('File links, Chat view in Real.app: a path with spaces and Cyrillic in inline code and Markdown links to file:// are file links (a .md opens in the viewer, a folder in Finder)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, colorScheme: 'dark' });
    await stubApp(ctx);
    await ctx.addInitScript(() => {
      window.__opened = [];
      window.open = (url) => (window.__opened.push(url), null);
    });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Personal', 'laptop-cleanup');
      await m.waitForSelector('.c-md a.file-link:text-is("the frameworks report")', { timeout: 5000 });
      const links = await m.locator('.c-md:has-text("The report is in") a.file-link').allTextContents();
      expect(links.join('|') === [REPORT_TEXT, 'the frameworks report', 'reports'].join('|'), `links: ${links.join('|')}`);
      expect((await m.locator(`.c-md code a.file-link:text-is("${REPORT_TEXT}")`).count()) === 1, 'the whole code span is one link');
      expect((await m.locator('.c-md a.file-link[target]').count()) === 0, 'no file link opens a new window');
      await m.click('.c-md a.file-link:text-is("the frameworks report")');
      await m.waitForSelector(`.fv .fv-name:text-is("${REPORT_NAME}")`);
      await m.keyboard.press('Escape');
      await m.waitForSelector('.fv', { state: 'detached' });
      await m.click(`.c-md a.file-link:text-is("${REPORT_TEXT}")`);
      await m.waitForSelector(`.fv .fv-name:text-is("${REPORT_NAME}")`);
      await m.keyboard.press('Escape');
      await m.waitForSelector('.fv', { state: 'detached' });
      await m.click('.c-md a.file-link:text-is("reports")');
      const sent = await m.evaluate(() => window.__posted.filter((x) => /^(openFolder|previewFile|openFile)$/.test(x.type)));
      expect(sent.length === 1 && sent[0].type === 'openFolder' && sent[0].path === '/Users/dev/work/projects/reports', `posted: ${JSON.stringify(sent)}`);
      expect((await m.evaluate(() => window.__opened)).length === 0 && m.url().includes('fixtures=1'), 'no browser window, no navigation');
    } finally {
      await ctx.close();
    }
  });
  await check('File links, Chat view on the phone: the code span with spaces and the file:// link are links; a file:// folder opens nothing', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    await ctx.addInitScript(() => {
      window.__opened = [];
      window.open = (url) => (window.__opened.push(url), null);
    });
    const m = await ctx.newPage();
    watch(m);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await phoneChat(m, 'Personal', 'laptop-cleanup');
      await m.waitForSelector('.c-md a.file-link:text-is("the frameworks report")', { timeout: 5000 });
      const links = await m.locator('.c-md:has-text("The report is in") a.file-link').allTextContents();
      expect(links.join('|') === [REPORT_TEXT, 'the frameworks report'].join('|'), `links: ${links.join('|')}`);
      await m.tap('.c-md a:text-is("reports")');
      expect((await m.evaluate(() => window.__opened)).length === 0 && m.url().includes('fixtures=1'), 'the folder opens nothing');
      await m.tap('.c-md a.file-link:text-is("the frameworks report")');
      await m.waitForSelector(`.fv .fv-name:text-is("${REPORT_NAME}")`);
    } finally {
      await ctx.close();
    }
  });
  await check('File links in the terminal (Real.app): a quoted path with spaces and Cyrillic is one link', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await stubApp(ctx);
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.ab-space[data-space="personal"]');
      await p.waitForSelector('.row-agent:has-text("laptop-cleanup")');
      await p.click('.row-agent:has-text("laptop-cleanup")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Real — фреймворки.md'));
      // A point inside "мозг", in the middle of the path: only the whole quoted path can make it a link.
      const xy = await p.evaluate(() => {
        const walker = document.createTreeWalker(document.querySelector('.xterm-rows'), NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.nodeValue.indexOf('мозг');
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i + 1);
          r.setEnd(n, i + 3);
          const b = r.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }
        return null;
      });
      expect(xy, 'the path on screen');
      await p.mouse.move(xy.x, xy.y);
      await p.waitForSelector('.xterm-screen.xterm-cursor-pointer, .xterm .xterm-cursor-pointer', { timeout: 4000 });
      await p.mouse.click(xy.x, xy.y);
      await p.waitForSelector(`.fv .fv-name:text-is("${REPORT_NAME}")`);
    } finally {
      await ctx.close();
    }
  });
  for (const scheme of ['dark', 'light']) {
    await check(`Space names (${scheme}): rename keeps its chats; Cancel does nothing; create and rename reject duplicates`, async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
      const p = await ctx.newPage();
      watch(p);
      const name = async (text) => {
        await p.click('#ns-title-input');
        await p.keyboard.press('Meta+a');
        await p.keyboard.insertText(text);
      };
      try {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await p.click('.row-agent:has-text("atlas-main")');
        await p.click('.ab-space[data-space="northwind"]', { button: 'right' });
        await p.click('.cm-item:has-text("Space Settings")');
        await p.waitForSelector('.ns-dialog:has-text("Space Settings")');
        expect(await p.inputValue('#ns-title-input') === 'Northwind', 'the current name was not prefilled');
        expect(await p.locator('#ns-root').count() === 0, 'rename offers to change the folder');
        await name('Cancelled name');
        await p.click('.ns-dialog .btn:has-text("Cancel")');
        expect(!(await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.method === 'PATCH' && r.path === '/api/spaces/northwind'))), 'Cancel renamed the Space');
        await p.click('.space-menu-btn');
        await p.click('.cm-item:has-text("Space Settings")');
        await name('  RESEARCH  ');
        await p.click('.ns-create');
        await p.waitForSelector('.ns-error:has-text("already exists")');
        await name('Northwind Studio');
        await p.keyboard.press('Enter');
        await p.waitForSelector('.ns-dialog', { state: 'detached' });
        await p.waitForSelector('.space-view .pane-title-text:text-is("Northwind Studio")');
        await p.waitForSelector('.ab-space.selected[data-space="northwind"]');
        await p.waitForSelector('.tab.active:has-text("atlas-main")');
        await p.click('.ab-add');
        await p.click('.cm-item:has-text("New Space…")'); // + offers New Space…, Add Computer… and Connect Phone…
        await p.fill('#ns-root', '~/work/duplicate-space');
        await name('  NORTHWIND STUDIO  ');
        await p.click('.ns-create');
        await p.waitForSelector('.ns-error:has-text("already exists")');
        expect(await p.locator('.ab-space').count() === 3, 'a duplicate Space was created');
      } finally {
        await ctx.close();
      }
    });
  }
  await check('Space Settings: Closed to other Spaces is off at first, is saved, and says what it does not give', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const p = await ctx.newPage();
    watch(p);
    const patches = () => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && r.path === '/api/spaces/northwind').map((r) => r.body));
    const open = async () => {
      await p.click('.ab-space[data-space="northwind"]', { button: 'right' });
      await p.click('.cm-item:has-text("Space Settings")');
      await p.waitForSelector('.ns-dialog:has-text("Space Settings")');
      return p.getAttribute('.ns-dialog [role="switch"]', 'aria-checked');
    };
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.ab-space[data-space="northwind"]');
      expect(await open() === 'false', 'a Space is closed at first');
      expect(/can still read this Space's files on disk/.test(await p.innerText('.ns-dialog')), 'the limit is not said');
      await p.click('.ns-dialog [role="switch"]');
      await p.click('.ns-dialog .btn:has-text("Cancel")');
      expect(await open() === 'false', 'Cancel closed the Space');
      await p.click('.ns-dialog [role="switch"]');
      await p.click('.ns-create');
      await p.waitForSelector('.ns-dialog', { state: 'detached' });
      const sent = await patches();
      expect(sent.length === 1 && JSON.stringify(sent[0]) === '{"closed":true}', `sent ${JSON.stringify(sent)}`);
      expect(await open() === 'true', 'the switch did not stay on');
    } finally {
      await ctx.close();
    }
  });
  await check('narrow window: Space Settings rejects an existing name and saves a unique name', async () => {
    const ctx = await browser.newContext({ viewport: { width: 480, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.m-row-name:text-is("Northwind")');
      await p.click('button[aria-label="Space actions"]');
      await p.click('.cm-item:has-text("Space Settings")');
      await p.fill('#ns-title-input', ' personal ');
      await p.click('.ns-create');
      await p.waitForSelector('.ns-error:has-text("already exists")');
      await p.fill('#ns-title-input', 'Northwind Studio');
      await p.click('.ns-create');
      await p.waitForSelector('.ns-dialog', { state: 'detached' });
      await p.waitForSelector('.m-top:has-text("Northwind Studio")');
      await p.click('.m-top .m-back[aria-label="Back"]');
      await p.waitForSelector('.m-row-name:text-is("Northwind Studio")');
    } finally {
      await ctx.close();
    }
  });

  await check('sidebar: a long Space name ends in "…" before the header\'s buttons', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    const p = await ctx.newPage();
    watch(p);
    const long = 'Northwind Studio Platform Migration and Billing Team';
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.click('.row-agent:has-text("atlas-main")');
      await p.click('.ab-space[data-space="northwind"]', { button: 'right' });
      await p.click('.cm-item:has-text("Space Settings")');
      await p.click('#ns-title-input');
      await p.keyboard.press('Meta+a');
      await p.keyboard.insertText(long);
      await p.keyboard.press('Enter');
      await p.waitForSelector('.ns-dialog', { state: 'detached' });
      await p.waitForSelector(`.space-view .pane-title:has-text("${long}")`);
      const g = await p.evaluate(() => {
        const title = document.querySelector('.space-view .pane-header .pane-title');
        const walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
        let n = walk.nextNode();
        while (n && !n.data.includes('Northwind Studio')) n = walk.nextNode();
        const el = n.parentElement;
        const cs = getComputedStyle(el);
        // "…" is drawn only by a block box that holds the text (a flex container's own text gets none)
        return {
          ellipsis: cs.textOverflow === 'ellipsis' && cs.overflow === 'hidden' && /^(block|inline-block|flow-root)$/.test(cs.display) && el.scrollWidth > el.clientWidth,
          right: el.getBoundingClientRect().right,
          buttons: document.querySelector('.space-view .pane-header .pane-actions').getBoundingClientRect().left,
        };
      });
      expect(g.ellipsis, 'the long name is cut without "…"');
      expect(g.right <= g.buttons, `the name runs under the buttons: ${g.right} > ${g.buttons}`);
    } finally {
      await ctx.close();
    }
  });
  // ---------------------------------------------------------------- Choose… in a browser: the server's folders
  // No Real.app bridge: Choose… opens the folder browser (GET /api/dirs) inside the New Space dialog.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    const b = await ctx.newPage();
    b.on('pageerror', (e) => errors.push(e.message));
    b.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    try {
      await b.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await check('New Space in a browser: Choose… browses the server\'s folders (.. goes up, a click opens, hidden on request, Esc closes only the browser); Use This Folder fills the folder and the name', async () => {
        await b.waitForSelector('.ab-add');
        await b.click('.ab-add');
        await b.click('.cm-item:has-text("New Space…")'); // + offers New Space…, Add Computer… and Connect Phone…
        await b.waitForSelector('.ns-dialog');
        await b.click('.ns-choose');
        await b.waitForSelector('.fb .fb-dir');
        const at = async () => (await b.locator('.fb-path-text').innerText()).trim();
        const dirs = async () => (await b.locator('.fb .fb-dir').allInnerTexts()).map((t) => t.trim());
        expect((await at()) === '~' && (await b.locator('.fb-up').count()) === 0, `starts at ${await at()}, with an up row`);
        expect(JSON.stringify(await dirs()) === JSON.stringify(['Documents', 'Downloads', 'work']), `home: ${await dirs()}`);
        await b.click('.fb-dir:has-text("work")');
        await b.waitForFunction(() => document.querySelector('.fb-path-text')?.textContent === '~/work');
        expect((await dirs()).includes('northwind') && (await dirs()).includes('sandbox'), `work: ${await dirs()}`);
        await b.click('.fb-up');
        await b.waitForFunction(() => document.querySelector('.fb-path-text')?.textContent === '~');
        await b.click('.fb-hidden input');
        await b.waitForSelector('.fb-dir:has-text(".config")');
        await b.keyboard.press('Escape');
        await b.waitForSelector('.fb', { state: 'detached' });
        expect(await b.locator('.ns-dialog').isVisible(), 'Esc closed the dialog too');
        await b.click('.ns-choose');
        await b.click('.fb-dir:has-text("work")');
        await b.waitForFunction(() => document.querySelector('.fb-path-text')?.textContent === '~/work');
        await b.click('.fb-dir:has-text("sandbox")');
        await b.waitForFunction(() => document.querySelector('.fb-path-text')?.textContent === '~/work/sandbox');
        await b.waitForSelector('.fb-empty:has-text("No folders here")');
        await b.click('.fb-use');
        await b.waitForSelector('.fb', { state: 'detached' });
        expect((await b.inputValue('#ns-root')) === '~/work/sandbox' && (await b.inputValue('#ns-title-input')) === 'Sandbox',
          `filled: ${await b.inputValue('#ns-root')} / ${await b.inputValue('#ns-title-input')}`);
        await b.click('.ns-choose');
        await b.waitForFunction(() => document.querySelector('.fb-path-text')?.textContent === '~/work/sandbox');
        await b.keyboard.press('Escape');
        await b.keyboard.press('Escape');
        await b.waitForSelector('.ns-dialog', { state: 'detached' });
      });
    } finally {
      await ctx.close();
    }
  }

  // ---------------------------------------------------------------- first start: New Space, New Project, Remove Space
  // ?demo=new: no Space yet; six earlier chats in ~/work/acme/{website,api}, ~/side-project/{mobile-app,landing} and ~.
  // In Real.app (stubbed bridge): Choose… asks the native folder picker, which answers with __pickAnswer.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => {
        window.__posted.push(m);
        if (m.type === 'pickFolder') setTimeout(() => window.orbitApp.folderPicked({ requestId: m.requestId, path: window.__pickAnswer ?? null }), 20);
      } } } };
    });
    const n = await ctx.newPage();
    n.on('pageerror', (e) => errors.push(e.message));
    n.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
    const projectRow = (name) => `.row-project:has(.row-label:text-is("${name}"))`;
    try {
      await n.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);

      await check('first start: the sidebar says what a Space is, offers New Space and the folders chats ran in; ⌘N opens New Space', async () => {
        await n.waitForSelector('.start-panel h2:has-text("Start with a Space")');
        const sugg = await n.locator('.start-panel .ns-sugg').allInnerTexts();
        expect(sugg.length === 2 && /~\/work\/acme\s*3 chats · 2 projects/.test(sugg[0]) && /~\/side-project\s*2 chats · 2 projects/.test(sugg[1]), `suggestions: ${sugg.join(' | ')}`);
        expect((await n.locator('.ab-space').count()) === 0, 'a Space shows in the left bar');
        expect(/See all 6 chats first/.test(await n.locator('.start-other').innerText()), 'no link to the 6 chats');
        await n.waitForSelector('.welcome .watermark-row.primary:has-text("New Space…")');
        await n.keyboard.press('Meta+n');
        await n.waitForSelector('.ns-dialog');
        expect(await n.evaluate(() => document.activeElement?.id === 'ns-root'), 'the folder field has no focus');
        await n.keyboard.press('Escape');
        await n.waitForSelector('.ns-dialog', { state: 'detached' });
      });

      await check('New Space from a suggestion: the folder names it; Create moves its chats in, with its projects', async () => {
        await n.click('.start-panel .ns-sugg:has-text("~/work/acme")');
        await n.waitForSelector('.ns-dialog');
        expect((await n.inputValue('#ns-root')) === '~/work/acme' && (await n.inputValue('#ns-title-input')) === 'Acme', 'not filled in');
        expect(await n.evaluate(() => document.activeElement?.id === 'ns-title-input'), 'the name field has no focus');
        await n.keyboard.press('Enter');
        await n.waitForSelector('.ns-dialog', { state: 'detached' });
        await n.waitForSelector('.ab-space[data-space="acme"]');
        await n.waitForSelector('.space-view .pane-title:has-text("Acme")');
        for (const p of ['api', 'website']) await n.waitForSelector(projectRow(p));
        expect((await n.locator('.space-view .row-agent').count()) === 3, 'the 3 chats from ~/work/acme are not in it');
        await n.waitForSelector('.toast:has-text("Space Acme is ready")');
        const header = await n.locator('.space-view .pane-header .pane-actions button').evaluateAll((els) => els.map((e) => e.title));
        expect(!header.some((t) => /^New chat/i.test(t)), `the header still has a New chat "+": ${header}`);
        await n.waitForSelector('.row-add.add-chat:has-text("New chat") >> text=not about one project');
      });

      await check('New Space dialog: Choose… asks the Mac\'s folder picker; the server refuses / and a folder that is a Space already', async () => {
        await n.click('.ab-add');
        await n.click('.cm-item:has-text("New Space…")'); // + offers New Space…, Add Computer… and Connect Phone…
        await n.waitForSelector('.ns-dialog');
        await n.evaluate(() => { window.__pickAnswer = '/Users/dev/work/newco'; });
        await n.click('.ns-choose');
        await n.waitForFunction(() => document.querySelector('#ns-root')?.value === '~/work/newco');
        expect((await n.inputValue('#ns-title-input')) === 'Newco', 'the picked folder did not name the Space');
        const pick = (await n.evaluate(() => window.__posted.filter((m) => m.type === 'pickFolder'))).pop();
        expect(pick && pick.requestId && pick.start === '', `pickFolder: ${JSON.stringify(pick)}`);
        await n.fill('#ns-root', '/');
        await n.fill('#ns-title-input', 'Disk');
        await n.click('.ns-create');
        await n.waitForSelector('.ns-error:has-text("holds every other folder")');
        await n.fill('#ns-root', '~/work/acme');
        await n.click('.ns-create');
        await n.waitForSelector('.ns-error:has-text("already the Space Acme")');
        await n.keyboard.press('Escape');
        await n.waitForSelector('.ns-dialog', { state: 'detached' });
        expect((await n.locator('.ab-space').count()) === 1, 'a Space was created');
      });

      await check('New Project: "+" next to Projects asks a name; Enter makes it, shown open with New chat; a taken name is refused', async () => {
        await n.click('.row-section:has-text("Projects") .row-action[title^="New project"]');
        await n.waitForSelector('.np-input');
        await n.keyboard.type('billing');
        expect((await n.locator('.np-hint').innerText()) === '~/work/acme/billing', `hint: ${await n.locator('.np-hint').innerText()}`);
        await n.keyboard.press('Enter');
        await n.waitForSelector('.np-input', { state: 'detached' });
        await n.waitForSelector(projectRow('billing'));
        await n.click('.row-add.add-chat:has-text("in billing")');
        await n.waitForSelector('.new-form');
        expect((await n.inputValue('.new-form .nf-project')) === 'billing', 'the new chat is not in billing');
        await n.keyboard.press('Escape');
        await n.waitForSelector('.new-form', { state: 'detached' });
        await n.click('.row-section:has-text("Projects") .row-action[title^="New project"]');
        await n.keyboard.type('api');
        await n.keyboard.press('Enter');
        await n.waitForSelector('.np-hint.np-error:has-text("already exists")');
        await n.keyboard.press('Escape');
        await n.waitForSelector('.np-input', { state: 'detached' });
        expect((await n.locator(projectRow('api')).count()) === 1, 'two api projects');
      });

      await check('Remove Space: asks first; the chats go back to Other and the start screen offers the folder again', async () => {
        await n.click('.space-menu-btn');
        await n.click('.cm-item:has-text("Remove Space…")');
        await n.waitForSelector('.modal h3:has-text("Remove the Space Acme?")');
        await n.click('.modal .btn:has-text("Cancel")');
        expect((await n.locator('.ab-space').count()) === 1, 'Cancel removed it');
        await n.click('.space-menu-btn');
        await n.click('.cm-item:has-text("Remove Space…")');
        await n.click('.modal .btn.primary:has-text("Remove Space")');
        await n.waitForSelector('.start-panel .ns-sugg:has-text("~/work/acme")');
        expect((await n.locator('.ab-space').count()) === 0, 'still in the left bar');
        await n.click('.start-other');
        await n.waitForSelector('.space-view .pane-title:has-text("Other")');
        for (const more of await n.locator('.space-view .row-more:has-text("older")').all()) await more.click(); // asleep for over 2 days
        expect((await n.locator('.space-view .row-agent').count()) === 6, 'the 6 chats are not in Other');
        await n.click('.row-add.add-space');
        await n.waitForSelector('.ns-dialog');
        await n.keyboard.press('Escape');
      });
    } finally {
      await ctx.close();
    }
  }
  // ---------------------------------------------------------------- getting started: the tour, then the checklist
  // One record (tour.js): the spotlight on a first start, the "Get started" list when it is cut short, steps checked off
  // by doing them. Each context is a new browser profile, so a first start each time.
  {
    const open = async (viewport = { width: 1440, height: 900 }, phone = viewport.width < 768) => {
      const ctx = await browser.newContext({ viewport, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const g = await ctx.newPage();
      g.on('pageerror', (e) => errors.push(e.message));
      g.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
      return { ctx, g };
    };
    const record = (g) => g.evaluate(() => JSON.parse(localStorage.getItem('orbit.gettingStartedFixtures') || 'null'));
    const card = (g, text) => g.waitForSelector(`.tour-card:has-text("${text}")`);

    const preview = async (g, name) => {
      await g.waitForFunction((n) => {
        const map = window.__orbitMap;
        return map && map.idOf(n) && !map.busy();
      }, name);
      const point = await g.evaluate((n) => window.__orbitMap.point(window.__orbitMap.idOf(n)), name);
      await g.mouse.click(point.x, point.y);
      await g.waitForSelector('.map-card');
    };
    const chooseProject = async (g) => {
      if (await g.locator('.m-nc-place').count()) {
        await g.click('.m-nc-place');
        await g.locator('.m-nc-row[data-project]:not([data-project=""])').first().click();
        await g.click('.m-nc-btn[data-folder]');
        return g.locator('.m-nc-row[data-folder]:not([data-folder="root"])').first().click();
      }
      await g.waitForSelector('.nf-project');
      await g.selectOption('.nf-project', { index: 1 });
      await g.locator('.run-in .ri-opt:not([data-root])').first().click();
    };
    let { ctx, g } = await open();
    try {
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=tour&proactive=off`);
      await check('tour: the seven-step route follows the project, first task, Map preview, answer, Inbox and search result', async () => {
        await card(g, 'Pick the folder you work in');
        expect(/^1 of 7$/.test(await g.locator('.tour-count').innerText()), 'not step 1 of 7');
        expect((await g.locator('.tour-segs i').count()) === 7, 'not 7 segments');
        expect((await g.locator('.tour-spot').count()) === 1, 'no spotlight');
        expect((await g.locator('.tour-card button:text-matches("next", "i")').count()) === 0, 'a Next button');
        expect(!/worktree|repositor|git\b/i.test(await g.locator('.tour-card').innerText()), 'the tour talks about Git');
        await g.click('.start-panel .ns-sugg:has-text("~/work/acme")');
        await card(g, 'Create the Space');
        await g.keyboard.press('Enter');
        await card(g, 'Start a chat in a project');
        await g.waitForSelector('.tour-card[data-mode="plus"]');
        const plus = '.row-project[data-project="website"] .row-action';
        expect(await g.locator(plus).evaluate((b) => getComputedStyle(b).opacity === '1'), 'the + is hidden until hover');
        await g.click(plus);
        await card(g, 'Give an agent its first task');
        await g.click('.tour-action');
        await card(g, 'Start the task');
        expect(!(await record(g)).done.includes('chat'), 'example submitted without Create');
        await g.click('.new-form-actions .primary');
        await card(g, 'See every chat and its state');
        await g.keyboard.press('Meta+g');
        await card(g, 'See what needs a decision');
        expect(!(await record(g)).done.includes('map'), 'opening the Map counted as a preview');
        await preview(g, 'fix-login-bug');
        await card(g, 'Reply from the Map');
        await g.click('.tour-action');
        await card(g, 'Send your reply');
        expect(!(await record(g)).done.includes('reply'), 'example sent without Send');
        await g.click('.mc-send button');
        await card(g, 'Check your Inbox');
        await g.click('.ab-inbox');
        await card(g, 'Find a chat again');
        await g.keyboard.press('Meta+k');
        await card(g, 'Search for a chat');
        await g.keyboard.press('Escape');
        await card(g, 'Find a chat again');
        expect(!(await record(g)).done.includes('palette'), 'counted a search with no result opened');
        await g.click('.command-center');
        await card(g, 'Search for a chat');
        await g.click('.tour-action');
        await card(g, 'Reopen the chat');
        await g.click('.pal-item[data-agent]:has-text("fix-login-bug")');
        await card(g, 'Three more tools to try');
        const extras = await g.locator('.tour-extras').innerText();
        expect(['AJournal', 'Remind Me', 'Inbox', 'Board', 'Wall'].every((t) => extras.includes(t)), 'incomplete closing card');
        await g.click('.tour-done');
        await g.waitForSelector('.tour-card', { state: 'detached' });
        expect((await g.locator('.gs').count()) === 0, 'the checklist stays after every step is done');
        const r = await record(g);
        expect(r.view === 'done' && ['space', 'project', 'chat', 'map', 'reply', 'inbox', 'palette'].every((s) => r.done.includes(s)), `record: ${JSON.stringify(r)}`);
      });
      await check('tour: not shown a second time; the palette has no tour command (How Real works and Help have it)', async () => {
        await g.reload(); // the fixture world starts again without a Space; the record stays
        await g.waitForSelector('.activity-bar');
        await wait(400);
        expect((await g.locator('.tour-card, .gs').count()) === 0, 'the tour or the list came back');
        await g.keyboard.press('Meta+k');
        await g.keyboard.type('tour');
        await wait(200);
        expect(!/Take the Tour/i.test(await g.locator('.palette').innerText()), 'the palette offers the tour');
        await g.keyboard.press('Escape');
      });
    } finally {
      await ctx.close();
    }

    ({ ctx, g } = await open());
    try {
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=tour&proactive=off`);
      await check('tour: the form on General earns nothing before Create, a blank draft earns no task credit, a reply can be skipped, and the final card opens AJournal', async () => {
        await card(g, 'Pick the folder you work in');
        await g.click('.start-panel .ns-sugg:has-text("~/work/acme")');
        await g.click('.ns-create');
        await card(g, 'Start a chat in a project');
        await g.keyboard.press('Meta+n');
        await card(g, 'Choose a project');
        expect(!(await record(g)).done.includes('project'), 'the form on General counted before Create');
        await chooseProject(g);
        await card(g, 'Give an agent its first task');
        await g.click('.new-form-actions .primary');
        await g.waitForSelector('.new-form', { state: 'detached' });
        await g.waitForSelector('.tour-card[data-step="chat"]');
        expect(!(await record(g)).done.includes('chat'), 'blank draft counted as a first message');
        await g.keyboard.press('Meta+n');
        await chooseProject(g);
        await g.fill('.nf-prompt', 'Explain this project.');
        await g.keyboard.press('Meta+Enter');
        await card(g, 'See every chat and its state');
        await g.click('.ab-map');
        await preview(g, 'fix-login-bug');
        await card(g, 'Reply from the Map');
        await g.click('.tour-skip:text-is("Skip Step")');
        await card(g, 'Check your Inbox');
        expect(!(await record(g)).done.includes('reply'), 'skipping marked a reply as sent');
        await g.keyboard.press('Meta+i');
        await card(g, 'Find a chat again');
        await g.click('.tour-skip:text-is("Skip Step")');
        await g.click('.tour-extras [data-extra="journal"]');
        await g.waitForSelector('.journal-panel');
        expect((await record(g)).view === 'done', 'opening the journal left the tour up');
      });
    } finally {
      await ctx.close();
    }

    ({ ctx, g } = await open());
    try {
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);
      await check('tour: a chat in General with a prompt is the first task, as the card says: the tour moves on to the Map and the list checks it off', async () => {
        await card(g, 'Pick the folder you work in');
        await g.click('.start-panel .ns-sugg:has-text("~/work/acme")');
        await g.click('.ns-create');
        await card(g, 'Start a chat in a project');
        expect(/Choose General/.test(await g.locator('.tour-card').innerText()), 'the card no longer offers General');
        expect(/^2 of 6$/.test(await g.locator('.tour-count').innerText()), 'not step 2 of 6');
        await g.keyboard.press('Meta+n');
        await g.waitForSelector('.nf-prompt');
        expect((await g.locator('.nf-project').inputValue()) === '', 'the form did not open on General');
        await g.click('.nf-prompt');
        await g.keyboard.type('Summarize the README.');
        await g.click('.new-form-actions .primary');
        await g.waitForSelector('.new-form', { state: 'detached' });
        await card(g, 'See every chat and its state').catch(async () => {
          throw new Error(`the tour stayed on: ${await g.locator('.tour-count').innerText()} ${await g.locator('.tour-title').innerText()}`);
        });
        expect(/^4 of 6$/.test(await g.locator('.tour-count').innerText()), 'not step 4 of 6');
        const r = await record(g);
        expect(r.done.includes('project') && r.done.includes('chat'), `record: ${JSON.stringify(r)}`);
        await g.click('.tour-skip:text-is("Skip Tour")');
        await g.waitForSelector('.gs li.done[data-step="chat"]:has-text("Give an agent its first task")');
        await g.waitForSelector('.gs li.cur[data-step="map"]');
        expect(/3 of 6/.test(await g.locator('.gs-count').innerText()), 'not 3 of 6');
      });
    } finally {
      await ctx.close();
    }

    ({ ctx, g } = await open());
    try {
      await g.addInitScript(appBridge);
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);
      await check('tour in Real.app: the palette step names the shortcut the app has; turned off, the step is left out', async () => {
        await card(g, 'Pick the folder you work in');
        await g.mouse.click(1000, 140);
        await g.waitForSelector('.gs');
        await g.waitForSelector('.gs li[data-step="palette"]:has-text("⌥Space from any app")');
        await g.evaluate(() => window.orbitApp.paletteShortcut({ name: '⌥⌘P', state: 'registered' }));
        await g.waitForSelector('.gs li[data-step="palette"]:has-text("⌥⌘P from any app")');
        expect(/0 of 6/.test(await g.locator('.gs-count').innerText()), 'not 0 of 6');
        await g.evaluate(() => window.orbitApp.paletteShortcut({ state: 'off' }));
        await g.waitForSelector('.gs li[data-step="palette"]', { state: 'detached' });
        expect(/0 of 5/.test(await g.locator('.gs-count').innerText()), 'not 0 of 5 with the shortcut off');
      });
    } finally {
      await ctx.close();
    }

    ({ ctx, g } = await open());
    try {
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);
      await check('tour: a click outside hands over to the "Get started" list (0 of 6); the click still goes through', async () => {
        await card(g, 'Pick the folder you work in');
        await g.mouse.click(1000, 140); // the empty top of the start screen
        await g.waitForSelector('.gs');
        expect((await g.locator('.tour-card, .tour-spot').count()) === 0, 'the spotlight stays');
        expect(/0 of 6/.test(await g.locator('.gs-count').innerText()), 'not 0 of 6');
        await g.waitForSelector('.gs li.cur[data-step="space"] .gs-do:has-text("New Space…")');
      });
      await check('checklist: its button does the step, which checks itself off; Show Me brings the spotlight back; Esc hands over again', async () => {
        await g.click('.gs-do');
        await g.waitForSelector('.ns-dialog');
        expect((await g.locator('.gs').count()) === 0, 'the list sits over the dialog');
        await g.click('.ns-dialog .ns-sugg:has-text("~/work/acme")');
        await g.click('.ns-create');
        await g.waitForSelector('.gs li.done[data-step="space"]');
        expect(/1 of 6/.test(await g.locator('.gs-count').innerText()), 'not 1 of 6');
        await g.click('.gs-show');
        await card(g, 'Start a chat in a project');
        await g.click('.tour-card');
        await g.keyboard.press('Escape');
        await g.waitForSelector('.gs');
        expect((await g.locator('.tour-card').count()) === 0, 'Esc left the tour on');
      });
      await check('checklist: kept after a reload; × closes it for good; How Real works has Show Checklist and Take the Tour', async () => {
        await g.reload(); // the fixture world starts again without a Space; the record stays
        await g.waitForSelector('.gs li.cur[data-step="project"]');
        expect(/1 of 6/.test(await g.locator('.gs-count').innerText()), 'progress lost');
        await g.click('.gs-close');
        await g.waitForSelector('.gs', { state: 'detached' });
        await g.reload();
        await g.waitForSelector('.activity-bar');
        await wait(400);
        expect((await g.locator('.gs, .tour-card').count()) === 0, 'the closed list came back');
        await g.click('.help-btn');
        await g.click('.guide-modal .guide-list');
        await g.waitForSelector('.gs li.done[data-step="space"]');
        await g.click('.welcome-guide .guide-tour'); // How Real works on the start screen
        await card(g, 'Pick the folder you work in'); // from the start: no Space in this world now
        expect((await g.locator('.gs').count()) === 0, 'the list shows with the spotlight');
      });
      await check('tour: Skip Tour shows the list, a preview and Inbox finish it even if search is left', async () => {
        await g.click('.tour-skip');
        await g.waitForSelector('.gs');
        await g.click('.gs-do');
        await g.click('.ns-dialog .ns-sugg:has-text("~/work/acme")');
        await g.click('.ns-create');
        await g.waitForSelector('.gs li.cur[data-step="project"]');
        expect(/1 of 6/.test(await g.locator('.gs-count').innerText()), 'not 1 of 6');
        await g.click('.gs-do');
        await g.waitForSelector('.new-form');
        expect((await g.locator('.gs').count()) === 0, 'the list sits over the New chat form');
        await chooseProject(g);
        await g.fill('.nf-prompt', 'Write the tests.');
        await g.keyboard.press('Meta+Enter');
        await g.waitForSelector('.gs li.cur[data-step="map"]');
        await g.keyboard.press('Meta+g');
        await preview(g, 'fix-login-bug');
        await g.waitForSelector('.gs li.cur[data-step="inbox"]');
        await g.click('.gs-do');
        await g.waitForSelector('.gs', { state: 'detached' });
        const r = await record(g);
        expect(r.view === 'done' && !r.done.includes('palette') && r.done.length === 5, `record: ${JSON.stringify(r)}`);
      });
    } finally {
      await ctx.close();
    }

    ({ ctx, g } = await open({ width: 390, height: 844 }));
    try {
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);
      await check('tour, phone: three steps from + next to Spaces, scrolled into view above the tab bar when Home is long; Skip Tour leaves the list (0 of 3)', async () => {
        await card(g, 'Pick the folder you work in');
        expect(/1 of 3/.test(await g.locator('.tour-count').innerText()), 'not step 1 of 3');
        await g.waitForFunction(() => {
          const plus = document.querySelector('.m-new-space')?.getBoundingClientRect();
          return plus && plus.top >= 0 && plus.bottom <= document.querySelector('.m-tabbar').getBoundingClientRect().top;
        }, null, { timeout: 4000 });
        await g.click('.tour-skip');
        await g.waitForSelector('.gs.mobile');
        expect(/0 of 3/.test(await g.locator('.gs-count').innerText()), 'not 0 of 3');
      });
    } finally {
      await ctx.close();
    }

    for (const [width, height] of [[1440, 900], [420, 860]]) {
      ({ ctx, g } = await open({ width, height }, false));
      try {
        await ctx.addInitScript(() => localStorage.getItem('orbit.settings') || localStorage.setItem('orbit.settings', '{"layout":"mobile"}'));
        await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1&demo=new`);
        await check(`tour, mobile layout, ${width} px: the steps point into its list and its bar; New chat in a narrow window speaks for itself; the checklist stands clear of the bar`, async () => {
          const spot = async (sel) => {
            await g.waitForFunction((q) => {
              const [a, b] = [document.querySelector('.tour-spot'), document.querySelector(q)].map((x) => x?.getBoundingClientRect());
              return a && b && a.left <= b.left + 4 && a.right >= b.right - 4 && a.top <= b.top && a.bottom >= b.bottom;
            }, sel, { timeout: 4000 }).catch(() => expect(false, `the step does not point at ${sel}`));
          };
          await card(g, 'Pick the folder you work in');
          expect(!(await g.locator('.s-bar').count()), 'a chat opened before there is a Space');
          await spot('.s-list .start-actions');
          await g.click('.start-actions .start-new');
          await g.click('.ns-dialog .ns-sugg:has-text("~/work/acme")');
          await g.click('.ns-create');
          await card(g, 'Start a chat in a project');
          await spot('.s-list .m-project-head[data-project]:not([data-project=""]) .m-project-add');
          await g.keyboard.press('Meta+n');
          await g.waitForSelector('.m-new-chat .new-form');
          if (width > 768) await spot('.m-nc-place');
          else await g.waitForSelector('.tour-card', { state: 'detached' });
          await chooseProject(g);
          await g.click('.new-form textarea');
          await g.keyboard.type('Write the tests.');
          await g.keyboard.press('Meta+Enter');
          await g.waitForSelector('.new-form', { state: 'detached' });
          if (width < 768) await g.click('.s-list-btn');
          await card(g, 'See every chat and its state');
          await spot('.ab-map');
          await g.click('.tour-skip');
          await g.waitForSelector('.gs');
          const [gs, bar] = [await g.locator('.gs').boundingBox(), await g.locator('.activity-bar').boundingBox()];
          expect(width > 768 ? gs.x >= bar.x + bar.width : gs.y + gs.height <= bar.y, `the checklist is over the bar: ${JSON.stringify([gs, bar])}`);
        });
      } finally {
        await ctx.close();
      }
    }

    ({ ctx, g } = await open());
    try {
      await g.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await check('tour: a Real that has Spaces already does not start it', async () => {
        await g.waitForSelector('.ab-space');
        await wait(500);
        expect((await g.locator('.tour-card, .gs').count()) === 0, 'the tour starts with Spaces');
      });
      await check('getting started, an old user: open Map from Help, inspect a chat, start a task, reopen the list and replay', async () => {
        await g.click('.titlebar .help-btn');
        await g.click('.guide-modal .guide-link:has-text("Open the Map")');
        await g.waitForSelector('.guide-modal', { state: 'detached' });
        await preview(g, 'atlas-main');
        await g.click('.ab-space[title^="Research"]');
        await g.keyboard.press('Meta+n');
        await chooseProject(g);
        await g.fill('.nf-prompt', 'Write the tests.');
        await g.keyboard.press('Meta+Enter');
        await g.waitForSelector('.new-form', { state: 'detached' });
        await g.click('.ab-inbox');
        await g.waitForSelector('.inbox-view');
        const r = await record(g);
        expect(r.view === 'off' && ['space', 'project', 'chat', 'map', 'inbox'].every((s) => r.done.includes(s)), `record: ${JSON.stringify(r)}`);
        await g.click('.titlebar .help-btn');
        await g.click('.guide-modal .guide-list');
        await g.waitForSelector('.gs li.cur[data-step="palette"]');
        await wait(400);
        expect((await g.locator('.gs').count()) === 1, 'the list went away by itself');
        expect(/5 of 6/.test(await g.locator('.gs-count').innerText()), 'not 5 of 6');
        await g.click('.titlebar .help-btn');
        await g.click('.guide-modal .guide-tour');
        await card(g, 'Start a chat in a project'); // the Space stays checked off
        expect((await g.locator('.gs').count()) === 0, 'the list shows with the spotlight');
      });
    } finally {
      await ctx.close();
    }

    // The record as it is left after × or after every step: How Real works and Help bring the list back each time.
    const seeded = async (rec) => {
      const o = await open();
      await o.g.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await o.g.evaluate((r) => localStorage.setItem('orbit.gettingStartedFixtures', JSON.stringify(r)), rec);
      await o.g.reload();
      await o.g.waitForSelector('.home-guide .guide-list');
      await wait(400);
      expect((await o.g.locator('.gs, .tour-card').count()) === 0, 'the list or the tour shows by itself');
      return o;
    };
    ({ ctx, g } = await seeded({ view: 'closed', done: ['space', 'project', 'chat', 'map', 'inbox'], collapsed: true }));
    try {
      await check('checklist closed with × after its main steps: Show checklist on Home shows it unfolded (5 of 6), and again after × once more', async () => {
        await g.click('.home-guide .guide-list');
        await g.waitForSelector('.gs li.cur[data-step="palette"]');
        await wait(400);
        expect((await g.locator('.gs:not(.collapsed)').count()) === 1, 'the list went away or stays folded');
        expect(/5 of 6/.test(await g.locator('.gs-count').innerText()), 'not 5 of 6');
        await g.click('.gs-close');
        await g.waitForSelector('.gs', { state: 'detached' });
        await g.click('.home-guide .guide-list');
        await g.waitForSelector('.gs');
        await wait(400);
        expect((await g.locator('.gs').count()) === 1, 'the list went away the second time');
      });
    } finally {
      await ctx.close();
    }

    ({ ctx, g } = await seeded({ view: 'done', done: ['space', 'project', 'chat', 'map', 'inbox', 'palette'], collapsed: false }));
    try {
      await check('checklist with every step done: Help → Show checklist shows 6 of 6, kept until ×; Take the tour starts from the project step', async () => {
        await g.click('.titlebar .help-btn');
        await g.click('.guide-modal .guide-list');
        await g.waitForSelector('.gs');
        await wait(400);
        expect((await g.locator('.gs').count()) === 1, 'the list went away by itself');
        expect(/6 of 6/.test(await g.locator('.gs-count').innerText()), 'not 6 of 6');
        expect((await g.locator('.gs li.done').count()) === 6 && (await g.locator('.gs li.cur').count()) === 0, 'not every step checked off');
        await g.reload();
        await g.waitForSelector('.gs');
        await g.click('.home-guide .guide-tour');
        await card(g, 'Start a chat in a project');
        expect(/^2 of 7$/.test(await g.locator('.tour-count').innerText()), 'not step 2 of 7');
        expect((await g.locator('.gs').count()) === 0, 'the list shows with the spotlight');
      });
    } finally {
      await ctx.close();
    }
  }
  // ---------------------------------------------------------------- Real on a server (docs/self-hosting.md)
  // /api/health says capabilities.host = "server": no Space windows, no VS Code, no LAN mode; the sign-in screen
  // points to `orbit access`; Codex signs in with a device code.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    await ctx.routeWebSocket(/\/ws\//, () => {});
    await ctx.route('**/api/**', (r) => {
      const u = new URL(r.request().url());
      const json = (status, body) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (u.pathname === '/api/health') return json(200, { ok: true, version: 'test', authed: false, capabilities: { host: 'server', windows: false, vscode: false, lan: false } });
      if (u.pathname === '/api/pair') return json(401, { error: 'bad_code' });
      return json(401, { error: 'token_required' });
    });
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => errors.push(e.message));
    pg.on('console', (msg) => msg.type() === 'error' && !/Failed to load resource/.test(msg.text()) && errors.push(msg.text()));
    try {
      await check('server: the sign-in screen asks for the code from `orbit access`; a wrong code says to run it again', async () => {
        await pg.goto(`http://127.0.0.1:${PORT}/`);
        await pg.waitForSelector('.pair-screen h1:has-text("Sign in to Real")');
        await pg.waitForSelector('.pair-hint code:text-is("orbit access")');
        expect(!(await pg.locator('.pair-screen:has-text("Mac")').count()), 'the server sign-in mentions the Mac');
        await pg.locator('.pair-input').pressSequentially('111111');
        await pg.waitForSelector('.pair-error:has-text("Run orbit access on the server again")');
      });
    } finally {
      await ctx.close();
    }
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const t = await ctx.newPage();
    t.on('pageerror', (e) => errors.push(e.message));
    try {
      await t.goto(`http://127.0.0.1:${PORT}/?fixtures=1&host=server`);
      await t.waitForSelector('.home');
      await check('server: no Space windows (header, menu), no Open in VS Code', async () => {
        await t.waitForSelector('.space-view .space-meta .acct-chip');
        expect(!(await t.locator('.space-meta .sw-dot, .space-meta .sw-text').count()), 'the Space header shows window state');
        await t.click('.space-menu-btn');
        await t.waitForSelector('.cm-item:has-text("Accounts…")');
        expect(!(await t.locator('.cm-item:has-text("Enter Space"), .cm-item:has-text("Save Windows Now")').count()), 'the Space menu offers windows');
        await t.keyboard.press('Escape');
        await t.click('.row-agent:has(.row-label:text-is("atlas-main"))', { button: 'right' });
        await t.waitForSelector('.cm-item:has-text("Open to the Side")');
        expect(!(await t.locator('.cm-item:has-text("Open in VS Code")').count()), 'the chat menu offers VS Code');
        await t.keyboard.press('Escape');
      });
      await check('server: Remote has the phone relay only, no local network mode; the status bar is not "Remote on"', async () => {
        await t.click('.ab-item[title^="Remote"]');
        await t.waitForSelector('.relay-section .switch-row:has-text("Use from anywhere")');
        expect(!(await t.locator('.local-access').count()), 'the local network mode shows on a server');
        expect(!(await t.locator('.sb-item.sb-remote-on').count()), 'the status bar says Remote on with the relay off');
        expect(!(await t.locator('.ab-item[title^="Remote"] .ab-on').count()), 'the activity bar marks Remote as on with the relay off');
      });
      await check('server: Codex signs in with a device code shown in the dialog', async () => {
        await t.click('.ab-space[data-space="northwind"]');
        await t.click('.space-meta .acct-chip[data-agent="codex"]');
        await t.waitForSelector('.acct-dialog h3:has-text("Accounts for Northwind")');
        await t.click('.acct-dialog .acct-new');
        await t.click('.acct-apply:has-text("Apply and sign in")');
        await t.waitForSelector('.sign-in .si-codex:has-text("one-time code")');
        await t.click('.si-start');
        await t.waitForSelector('.si-device .si-device-code:text-is("FXTR-C0DE5")', { timeout: 4000 });
        await t.waitForSelector('.si-url .si-open');
        await t.waitForSelector('.si-done', { timeout: 8000 });
      });
    } finally {
      await ctx.close();
    }
  }
  await check('a Git handoff publishes to its own destination and a received link opens a review before import', async () => {
    const ctx = await browser.newContext();
    try {
      const t = await ctx.newPage();
      await t.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await t.locator('.row-agent').first().click({ button: 'right' });
      await t.getByText('Share from Here…', { exact: true }).click();
      await t.getByRole('button', { name: 'Review share' }).click();
      const url = 'git@gitlab.example:team/handoffs.git';
      await t.getByLabel('Private handoff repository').fill(url);
      await t.getByRole('button', { name: 'Copy Git link' }).click();
      const link = await t.locator('#share-result').inputValue();
      expect(link.startsWith('realhandoff://open/'), 'no usable Git link');
      const publication = await t.evaluate(() => window.__orbitFixtureRequests.find(x => x.path === '/api/shares/publish'));
      expect(publication.body.remote === url, 'changed the selected Git transport');
      await t.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
      await t.evaluate(link => window.orbitApp.openShareLink(link), link);
      await t.getByText('Invoice retry', { exact: true }).waitFor();
      expect(!await t.evaluate(() => window.__orbitFixtureRequests.some(x => x.path === '/api/shares/import')), 'imported on opening the URL');
      await t.getByLabel('Space', { exact: true }).selectOption('research');
      await t.getByLabel('Project', { exact: true }).selectOption('wiki');
      await t.getByLabel('Space', { exact: true }).selectOption('personal');
      expect(await t.getByLabel('Project', { exact: true }).inputValue() === '', 'kept a project from another Space');
      await t.getByLabel('Project', { exact: true }).selectOption('blog');
      await t.getByRole('button', { name: 'Open as new chat' }).click();
      await t.waitForFunction(() => window.__orbitFixtureRequests.some(x => x.path === '/api/shares/import'));
      await t.locator('.tab .tab-label', { hasText: 'Invoice retry' }).first().waitFor();
      await t.waitForFunction(() => {
        const calls = window.__orbitFixtureRequests;
        const { destination, requestId } = calls.find(x => x.path === '/api/shares/import').body;
        return destination.spaceId === 'personal' && destination.projectId === 'blog' &&
          calls.some(x => x.path === '/api/agents/' + requestId + '/resume');
      });
    } finally { await ctx.close(); }
  });
  await check('sharing an entire chat works without a repository on both Macs', async () => {
    const ctx = await browser.newContext();
    try {
      const t = await ctx.newPage();
      await t.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await t.locator('.row-agent').first().click({ button: 'right' });
      await t.getByText('Share from Here…', { exact: true }).click();
      await t.getByLabel('Conversation through').selectOption({ label: 'All completed turns' });
      const files = t.getByLabel('Include project files');
      expect(!await files.isChecked(), 'project files must be explicitly selected');
      await t.getByRole('button', { name: 'Review share' }).click();
      await t.getByText('No project files', { exact: true }).waitFor();
      await t.getByRole('button', { name: 'Save to Downloads' }).click();
      await t.getByText('Chat saved to Downloads').waitFor();
      const plan = await t.evaluate(() => window.__orbitFixtureRequests.find(x => x.path === '/api/shares/prepare'));
      expect(plan.body.repository === null && plan.body.turn === 'example-turn', 'whole-chat export requested the wrong scope');
      await t.getByText('Open shared chat…', { exact: true }).first().click();
      await t.locator('input[type=file]').setInputFiles({name:'chat.realshare',mimeType:'application/json',buffer:Buffer.from('{"version":2}')});
      await t.getByText('Invoice retry', { exact: true }).waitFor();
      expect(await t.getByPlaceholder('/path/to/repository').count() === 0, 'a chat without files asks for a clone');
      await t.getByRole('button',{name:'Open as new chat'}).click();
      await t.waitForFunction(() => window.__orbitFixtureRequests.some(x => x.path === '/api/shares/import'));
    } finally { await ctx.close(); }
  });
  await check('a chat can share a completed turn and explicitly include a new file', async () => {
    const ctx = await browser.newContext();
    try {
      const t = await ctx.newPage();
      await t.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await t.locator('.row-agent').first().click({ button: 'right' });
      await t.getByText('Share from Here…', { exact: true }).click();
      await t.getByLabel('Conversation through').selectOption('earlier-turn');
      await t.getByLabel('Include project files').check();
      const folder = t.getByLabel('Git repository to include');
      if (await folder.count()) await folder.fill('/Users/dev/billing');
      await t.getByRole('button', { name: 'Review share' }).click();
      await t.getByRole('button', { name: 'Select all' }).click();
      await t.getByRole('button', { name: 'Clear selection' }).click();
      const include = t.getByRole('checkbox', { name: /invoice.test.js/ });
      expect(!await include.isChecked(), 'a new file should require selection');
      await include.check();
      await t.getByRole('button', { name: 'Save to Downloads' }).click();
      await t.getByText('Chat saved to Downloads').waitFor();
      const saved = await t.evaluate(() => window.__orbitFixtureRequests.find(x => x.path === '/api/shares/export'));
      expect(saved.body.selected.join() === 'invoice.test.js', 'the selected file was omitted');
      await t.getByText('Open shared chat…', { exact: true }).first().click();
      await t.locator('input[type=file]').setInputFiles({name:'invoice.realshare',mimeType:'application/json',buffer:Buffer.from('{}')});
      await t.getByText('Invoice retry', { exact: true }).waitFor();
      await t.getByPlaceholder('/path/to/repository').pressSequentially('/Users/dev/billing');
      await t.getByRole('button',{name:'Open as new chat'}).click();
      await t.waitForFunction(() => window.__orbitFixtureRequests.some(x => x.path === '/api/shares/import'));
    } finally { await ctx.close(); }
  });
  // ---------------------------------------------------------------- tabs: which coding agent runs the chat
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    const t = await ctx.newPage();
    t.on('pageerror', (e) => errors.push(e.message));
    try {
      await t.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await check('tabs are status and name only; the chat list marks every chat with its agent (Claude Code ✻, Codex >_)', async () => {
        await t.click('.row-agent:has(.row-label:text-is("atlas-main"))');
        await t.click('.row-agent:has-text("ledger-csv-import")');
        const claudeTab = t.locator('.tab:has-text("atlas-main")');
        const codexTab = t.locator('.tab:has-text("ledger-csv-import")');
        await codexTab.waitFor();
        expect((await t.locator('.tab .agent-mark').count()) === 0, 'a tab still shows an agent mark');
        expect((await claudeTab.locator('.tab-label').innerText()) === 'atlas-main', 'the tab name is not clean');
        expect(/Claude Code/.test(await claudeTab.getAttribute('title')) && /Codex/.test(await codexTab.getAttribute('title')),
          'the tab tooltip does not name the agent');
        const claudeRow = t.locator('.row-agent:has(.row-label:text-is("atlas-main"))').first();
        const codexRow = t.locator('.row-agent:has-text("ledger-csv-import")').first();
        expect((await codexRow.locator('.chat-agent.codex').count()) === 1, 'the Codex chat has no >_ in the list');
        const glyph = await claudeRow.locator('.chat-agent.claude .agent-mark').evaluate((el) => getComputedStyle(el, '::before').content);
        expect(glyph === '"✻"', `Claude mark in the list: ${glyph}`);
        expect((await t.locator('.row-label .agent-mark, .inbox-name .agent-mark').count()) === 0, 'the mark is in the chat name');
        const grey = await claudeRow.locator('.chat-agent .agent-mark').evaluate((el) => getComputedStyle(el).color);
        expect(!/217, 119, 87/.test(grey), `the mark is colored: ${grey}`);
        expect((await t.locator('.row-agent').count()) === (await t.locator('.row-agent .chat-agent').count()), 'a chat in the list has no agent mark');
      });
    } finally {
      await ctx.close();
    }
  }
  await check('Remind Me: a due note is in Needs you (Inbox, Home) and first in AJournal; Done takes it out; a reminder that comes shows a toast; Remind Me on a note sets a preset; Add to Another Chat… attaches the note to the chosen chat (not sent) and the note says where it went', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const p = await ctx.newPage();
    watch(p);
    const reqs = (method, re) => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)), { method, re });
    try {
      await p.clock.install();
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await p.waitForSelector('.home');
      // Home: the reminder is a Needs you card; the Inbox has it with its clock.
      await p.waitForSelector('.home .hc-reminder:has-text("Vocoder needs 24 GB")');
      await p.keyboard.press('Meta+KeyI');
      await p.waitForSelector('.inbox-item.inbox-reminder:has-text("Vocoder needs 24 GB") .tag-warn');
      await p.click('.inbox-item.inbox-reminder');
      await p.waitForSelector('.journal-panel .jn-sheet .jn-due');
      expect((await p.locator('.jn-sheet .jn-quote-text').innerText()).includes('streaming vocoder'), 'the quote');
      await p.click('.jn-sheet .jn-due .btn.primary:has-text("Done")');
      await p.waitForSelector('.jn-sheet .jn-due', { state: 'detached' });
      await p.waitForSelector('.inbox-item.inbox-reminder', { state: 'detached' });
      const done = (await reqs('PATCH', '^/api/notes/')).pop();
      expect(done?.body.remindAt === null, `Done: ${JSON.stringify(done?.body)}`);
      // Remind Me on it: In 1 Hour; it comes back as a chip; Remove Reminder takes it off.
      await p.click('.jn-sheet button[aria-label="Remind Me"]');
      const presets = await p.locator('.context-menu .cm-item').allTextContents();
      expect(presets[0].startsWith('In 1 Hour') && presets.some((t) => t.startsWith('Tomorrow')) && presets.some((t) => t.startsWith('Next Week')) && presets.some((t) => t.startsWith('Pick a Date')), `presets: ${presets}`);
      await p.click('.context-menu .cm-item:has-text("In 1 Hour")');
      await p.waitForSelector('.jn-sheet .jn-remind-chip');
      const hour = (await reqs('PATCH', '^/api/notes/')).pop();
      expect(Math.abs(hour.body.remindAt - Date.now() - 3600e3) < 60e3, `In 1 Hour: ${hour.body.remindAt}`);
      await p.click('.jn-sheet .jn-remind-chip-x');
      await p.waitForSelector('.jn-sheet .jn-remind-chip', { state: 'detached' });
      await p.click('.jn-sheet .jn-back');

      await journalPage(p, 'All');
      // A reminder that comes: a toast (Open, Done); the note is in Needs you again.
      await p.click('.journal-panel .jn-entry:has-text("Eval drop")', { button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Change Reminder…")');
      const patches = (await reqs('PATCH', '^/api/notes/')).length;
      await p.click('.context-menu .cm-item:has-text("In 1 Hour")');
      await p.waitForFunction((n) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH').length > n, patches);
      const due = (await reqs('PATCH', '^/api/notes/')).pop().body.remindAt;
      // Up to a second before it (the pages' 30 s clocks tick), then just past it, between ticks: the list moves the note
      // into Reminders at once, with the toast and the Inbox, not at the next tick.
      await journalHome(p);
      await p.clock.fastForward(due - (await p.evaluate(() => Date.now())) - 1000);
      await p.clock.fastForward(1200);
      await p.waitForSelector('.toast:has-text("Reminder: Eval drop: rerun first")', { timeout: 4000 });
      await p.waitForSelector('.inbox-item.inbox-reminder:has-text("Eval drop")');
      await p.waitForSelector('.journal-panel .jh-due .jn-entry:has-text("Eval drop")', { timeout: 1500 });
      await p.click('.toast:has-text("Reminder: Eval drop") button:has-text("Done")');
      await p.waitForSelector('.inbox-item.inbox-reminder', { state: 'detached' });

      // Add to Another Chat…: the note's project's chats (not the one in focus), a new chat in it; picked: the note in that
      // chat's message, not sent.
      await p.click('.ab-space[data-space="northwind"]');
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Welcome to Claude Code'));
      await journalPage(p, 'This Chat');
      await p.click('.journal-panel .jn-entry:has-text("Design review sketch")', { button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Add to Another Chat…")');
      await p.waitForSelector('.qp-item');
      const chats = await p.locator('.qp-item').allTextContents();
      expect(!chats.some((t) => t.startsWith('atlas-evals')) && chats.some((t) => t.startsWith('New Chat in Atlas')) && chats.findIndex((t) => t.startsWith('New Chat in Atlas')) > 0, `chats: ${chats.slice(0, 4)}`);
      await p.click('.qp-item:has-text("atlas-main")');
      await p.waitForFunction(() => (globalThis.__orbitFakePastes || []).some((x) => /note\.md $/.test(x.text)));
      const handoff = (await reqs('POST', '/work$')).pop();
      expect(handoff?.body.agentId, 'the handoff is not recorded');
      const sends = await p.evaluate(() => (globalThis.__orbitFixtureCalls || []).filter((c) => c.endsWith('/send')).length);
      expect(sends === 0, `sent ${sends} times`);
      await p.click('.journal-panel .jn-entry:has-text("Design review sketch")');
      await p.waitForSelector('.jn-sheet .jn-work:has-text("atlas-main")');
    } finally {
      await ctx.close();
    }
  });
  await check('Remember This in the Chat view (phone): the message\'s words, quoted, in a new note in the chat\'s project; closing saves it with the words typed', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
    const p = await ctx.newPage();
    watch(p);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await phoneChat(p, 'Northwind', 'atlas-evals');
      const bubble = p.locator('.c-bubble').first();
      await bubble.waitFor();
      const quote = (await bubble.innerText()).trim();
      await bubble.click({ button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Remember This…")');
      await p.waitForSelector('.jn-sheet[aria-label="New note"] .jn-quote-text');
      expect((await p.locator('.jn-sheet .jn-quote-text').innerText()).trim() === quote, 'the quote is not the message');
      expect((await p.locator('.jn-sheet .jn-place-btn').getAttribute('aria-label')) === 'Place: Northwind, Atlas', 'not in the chat\'s project');
      await p.click('.jn-sheet .jn-text');
      await p.keyboard.type('Follow up with the team');
      await p.click('.jn-sheet .jn-back');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      const kept = await p.evaluate(() => (window.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && r.path === '/api/notes').pop()?.body);
      expect(kept?.source.quote === quote && kept.source.messageId && kept.source.role && kept.text === 'Follow up with the team' && kept.spaceId === 'northwind' && kept.projectId === 'atlas', `kept: ${JSON.stringify(kept)}`);
    } finally {
      await ctx.close();
    }
  });
  await check('features on hold are off by default: no ⇧⌘J or Remember This…, no Remind Me or Add to Chat, no reminders in Needs you, no history search', async () => {
    const requests = (p, path) => p.evaluate((x) => (window.__orbitFixtureRequests || []).filter((r) => r.path.endsWith(x)).length, path);
    const p = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      expect(!(await p.locator('.home .hc-reminder').count()), 'Home shows a reminder in Needs you');
      await p.click('.row-agent:has-text("ledger-csv-import")');
      const pos = await dragSelect(p, 'Make the CSV import', 'CSV import');
      const mac = await p.evaluate(() => /Mac/.test(navigator.platform));
      await p.keyboard.press(mac ? 'Meta+Shift+KeyJ' : 'Control+Shift+KeyJ');
      await p.waitForTimeout(300);
      expect(!(await p.locator('.jn-sheet').count()), '⇧⌘J opened a note');
      await p.mouse.click((pos.left + pos.right) / 2, pos.y, { button: 'right' });
      await p.waitForTimeout(200);
      expect(!(await p.locator('.cm-item:has-text("Remember This")').count()), 'the terminal offers Remember This…');
      await p.keyboard.press('Escape');
      await p.keyboard.press('Meta+KeyI');
      await p.waitForSelector('.inbox-item');
      expect(!(await p.locator('.inbox-item.inbox-reminder').count()), 'the Inbox has a reminder');
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel .jh-shelf');
      expect(!(await p.locator('.journal-panel .jh-due').count()), 'AJournal shows reminders');
      await journalPage(p, 'All');
      const row = p.locator('.journal-panel .jn-entry').first();
      await row.click({ button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Delete")');
      expect(!(await p.locator('.cm-item:has-text("Remind Me"), .cm-item:has-text("Add to"), .cm-item:has-text("Mark Done")').count()), 'a note offers Remind Me or Add to Chat');
      expect(!(await row.getAttribute('draggable')) && !(await p.locator('.journal-panel .jn-row-add').count()), 'a row offers Add to Chat');
      await p.keyboard.press('Escape');
      await row.locator('.jh-note-title').click();
      await p.waitForSelector('.jn-sheet .jn-text');
      expect(!(await p.locator('.jn-sheet button[aria-label="Remind Me"], .jn-sheet .jn-due, .jn-sheet .jn-remind-chip').count()), 'the open note offers Remind Me');
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.waitForSelector('.cm-item:has-text("Delete")');
      expect(!(await p.locator('.cm-item:has-text("Add to"), .jn-sheet .jn-add-bar').count()), 'the open note offers Add to Chat');
      await p.keyboard.press('Escape');
      await p.click('.jn-sheet .jn-back');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      await p.keyboard.press('Meta+k');
      await p.keyboard.type('session where I fixed the empty cart');
      await p.waitForSelector('.pal-section-title:has-text("Send to")');
      expect(!(await p.locator('.pal-answer').count()) && !(await requests(p, '/api/agents/search')), 'the palette searched the history');
      await p.keyboard.press('Escape');
    } finally { await p.close(); }
    const m = await browser.newPage({ viewport: { width: 390, height: 844 } });
    m.setDefaultTimeout(5000);
    try {
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      expect(!(await m.locator('.m-reminder').count()), 'the phone shows a reminder in Needs you');
      await phoneChat(m, 'Northwind', 'atlas-evals');
      await m.locator('.c-bubble').first().click({ button: 'right' });
      await m.waitForTimeout(200);
      expect(!(await m.getByText('Remember This…', { exact: true }).count()), 'a chat message offers Remember This…');
    } finally { await m.close(); }
  });

  await check('Notes in a chat\'s message stay chips when the terminal reflows (the sidebar hidden and shown, the window resized), never raw paths', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(6000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`); // Add to and Remind Me are on hold in deploy
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyK');
      await p.keyboard.type('atlas-evals');
      await p.waitForSelector('.palette .pal-item');
      await p.keyboard.press('Enter');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Welcome to Claude Code'));
      await p.keyboard.press('Meta+KeyJ');
      await journalPage(p, 'All');
      for (const t of ['Eval drop', 'Atlas launch retro']) {
        await p.hover(`.journal-panel .jn-entry:has-text("${t}")`);
        await p.click(`.journal-panel .jn-entry:has-text("${t}") .jn-row-add`);
        await p.waitForFunction((t) => (globalThis.__orbitFakePastes || []).filter((x) => /note\.md $/.test(x.text)).length >= t, t === 'Eval drop' ? 1 : 2);
      }
      // After the reflow has settled (the chat redraws its screen a moment after a resize), the chips are there.
      const chipped = async () => (await p.waitForTimeout(700), p.waitForFunction(() => {
        const refs = ((document.querySelector('.xterm-rows')?.textContent || '').match(/@~\/\.config\/orbit\/journal\/[\w-]+\/note\.md/g) || []).length;
        const chips = [...document.querySelectorAll('.term-chip')].filter((el) => el.getBoundingClientRect().width > 0 && el.querySelector('.term-chip-in:not(.tail)')).length;
        return refs === 2 && chips === 2;
      }, null, { timeout: 1500 }));
      await chipped();
      for (const width of [1100, 1270, 1440]) {
        await p.keyboard.press('Meta+KeyB');
        await chipped();
        await p.setViewportSize({ width, height: 900 });
        await chipped();
      }
    } finally {
      await ctx.close();
    }
  });

  await check('Remind Me after midnight: at 1:13 AM on a Tuesday, Tomorrow is this morning at 9 (not Wednesday) and Tonight is not offered', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(5000);
    try {
      await p.clock.install({ time: new Date(2026, 11, 15, 1, 13) });
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`); // Add to and Remind Me are on hold in deploy
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyJ');
      await journalPage(p, 'All');
      await p.click('.journal-panel .jn-entry:has-text("Quarterly planning")');
      await p.click('.jn-sheet button[aria-label="Remind Me"]');
      const items = await p.locator('.context-menu .cm-item').allTextContents();
      const tomorrow = items.find((t) => t.startsWith('Tomorrow'));
      expect(tomorrow && /9:00/.test(tomorrow) && !/Wed/.test(tomorrow), `Tomorrow: ${tomorrow}`);
      expect(!items.some((t) => t.startsWith('Tonight')), `menu: ${items}`);
    } finally {
      await ctx.close();
    }
  });

  await check('AJournal under the pointer: files from Finder dropped on the pane start a note in the place shown, on a card or a reminder they are added to it; a reminder has the note\'s menu, Add to the chat in focus, and drags into its terminal; a press held with the mouse opens no menu', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(6000);
    const reqs = (method, re) => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)), { method, re });
    // Real.app hands the paths to the drop target under the pointer (data-path-drop)
    const drop = (sel, path) => p.locator(sel).first().evaluate((el, x) => el.closest('[data-path-drop]').dispatchEvent(new CustomEvent('orbit-paths', { detail: [x] })), path);
    const pasted = () => p.evaluate(() => (globalThis.__orbitFakePastes || []).filter((x) => /note\.md $/.test(x.text)).length);
    const due = '.journal-panel .jh-due-row:has-text("Vocoder needs 24 GB")';
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await p.waitForSelector('.home');
      await p.click('.row-agent:has-text("atlas-evals")');
      await p.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('Welcome to Claude Code'));
      await p.keyboard.press('Meta+KeyJ');
      await p.click('.jh-place[data-at="space/northwind/atlas"]');
      await p.waitForSelector('.jh-bar-title:text-is("Atlas")');
      await drop('.journal-panel .jh-month', '/Users/dev/plan.pdf');
      await p.waitForSelector('.jn-sheet[aria-label="New note"] .jn-file:has-text("plan.pdf")');
      expect((await p.locator('.jn-sheet .jn-place-btn').getAttribute('aria-label')) === 'Place: Northwind, Atlas', 'the new note is not in the place shown');
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.click('.context-menu .cm-item:has-text("Discard Note")');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      const card = p.locator('.journal-panel .jn-entry:has-text("Atlas launch retro")');
      const files = async () => (await reqs('POST', '^/api/notes/[^/]+/(files|paths)')).length;
      const had = await files(); // the discarded note's file may have been sent already
      await drop('.journal-panel .jn-entry:has-text("Atlas launch retro") .jh-note-title', '/Users/dev/plan.pdf');
      await card.locator('.jh-files').waitFor();
      expect((await files()) === had + 1 && !(await p.locator('.jn-sheet').count()), 'the file did not go into the card\'s note');
      const at = await card.locator('.jh-note-title').boundingBox();
      await p.mouse.move(at.x + 20, at.y + 6);
      await p.mouse.down();
      await p.waitForTimeout(600);
      expect(!(await p.locator('.context-menu').count()), 'a press held with the mouse opened the menu');
      await p.mouse.up();
      await p.waitForSelector('.jn-sheet[aria-label="Note"]');
      await p.keyboard.press('Escape');
      await journalHome(p);
      await drop(`${due} .jh-due-title`, '/Users/dev/plan.pdf');
      await p.waitForFunction((n) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'POST' && /^\/api\/notes\/[^/]+\/(files|paths)/.test(r.path)).length === n, had + 2);
      await p.click(`${due} .jh-due-open`, { button: 'right' });
      const items = await p.locator('.context-menu .cm-item').allTextContents();
      expect(items[0] === 'Open' && items[1] === 'Add to atlas-evals' && items.includes('Mark Done') && items.at(-1).startsWith('Delete'), `a reminder's menu: ${items}`);
      await p.keyboard.press('Escape');
      await p.hover(due);
      await p.click(`${due} .jn-row-add`);
      await p.waitForFunction(() => (globalThis.__orbitFakePastes || []).some((x) => /note\.md $/.test(x.text)));
      await p.locator('.journal-panel .jh-place:has-text("Atlas")').waitFor();
      const before = await pasted();
      await p.evaluate(() => (globalThis.__orbitFakePastes.length = 0));
      expect(before === 1, `added ${before} times`);
      const [type, id] = await p.locator(due).evaluate((el) => {
        const data = new DataTransfer();
        el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
        return ['application/x-real-note', data.getData('application/x-real-note')];
      });
      expect(id && id === (await p.locator(`${due} .jn-entry`).getAttribute('data-note')) && (await p.locator(due).getAttribute('draggable')) === 'true', `a dragged reminder carries ${type}: ${id}`);
    } finally {
      await ctx.close();
    }
  });

  await check('AJournal from the keyboard: ⌘J takes the keyboard to the first row (the reminder that came); ↑ ↓ go through the rows; Enter opens it with the keyboard in it; Esc closes it back to its row; ⌘J closes the pane and gives the keyboard back', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(5000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1&features=journalActions`);
      await p.waitForSelector('.home');
      await p.locator('.sidebar input[placeholder^="Filter"]').focus();
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForFunction(() => document.activeElement?.matches('.journal-panel .jn-entry'));
      const id = await p.evaluate(() => document.activeElement.dataset.note);
      // ↓ and ↑ go from row to row.
      await p.keyboard.press('ArrowDown');
      const second = await p.evaluate(() => document.activeElement?.dataset.at);
      expect(second === 'space/northwind/*', `↓ went to ${second}`);
      await p.keyboard.press('ArrowUp');
      expect((await p.evaluate(() => document.activeElement?.dataset.note)) === id, '↑ did not come back to the first note');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.jn-sheet[aria-label="Note"]');
      await p.waitForFunction(() => document.activeElement?.closest('.jn-sheet'));
      // Esc closes the More menu and gives the keyboard back to the note, so the next Esc closes the note.
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.waitForFunction(() => document.activeElement?.closest('.context-menu'));
      await p.keyboard.press('Escape');
      await p.waitForSelector('.context-menu', { state: 'detached' });
      expect(await p.evaluate(() => !!document.activeElement?.closest('.jn-editor')), 'Esc in the More menu did not give the keyboard back to the note');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      await p.waitForFunction((id) => document.activeElement?.dataset.note === id, id);
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel', { state: 'detached' });
      await p.waitForFunction(() => document.activeElement?.matches('.sidebar input[placeholder^="Filter"]'));
    } finally {
      await ctx.close();
    }
  });

  await check('AJournal: a note being written survives a reload, a closed window or Quit (kept on this device as it is typed, saved at the next start); so does an edit not saved yet', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(6000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyJ');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await p.keyboard.type('Order the spare vocoder board before Friday');
      await p.waitForTimeout(400);
      await p.reload();
      await p.waitForSelector('.toast:has-text("The note you were writing was saved")');
      await p.waitForSelector('.journal-panel .jh-bar'); // the pane stays open after a reload
      await journalPage(p, 'All');
      await p.waitForSelector('.journal-panel .jn-entry:has-text("Order the spare vocoder board")');
      // An edit not saved yet: kept the same way, saved into the note.
      await p.click('.journal-panel .jn-entry:has-text("Quarterly planning")');
      await p.locator('.jn-sheet .jn-text').evaluate((el) => (el.focus(), el.setSelectionRange(el.value.length, el.value.length)));
      await p.keyboard.type(' Also book the room.');
      await p.waitForTimeout(400);
      await p.reload();
      await p.waitForSelector('.toast:has-text("Your changes to a note were saved")');
      const kept = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && /^\/api\/notes\//.test(r.path)).map((r) => r.body.text));
      expect(kept.some((t) => t?.endsWith('Also book the room.')), `the edit: ${JSON.stringify(kept)}`);
      expect(!(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('orbit.noteDraft')))), 'the draft stayed after it was saved');
      // A copy of words the server has already (saved as they were typed; the page went before the answer came back):
      // dropped at the next start without a word.
      await p.reload();
      await p.waitForSelector('.journal-panel .jh-bar');
      await journalPage(p, 'All');
      const row = p.locator('.journal-panel .jn-entry:has-text("Quarterly planning")').first();
      const noteId = await row.getAttribute('data-note');
      await row.click();
      const words = { title: await p.locator('.jn-sheet .jn-title-input').inputValue(), text: await p.locator('.jn-sheet .jn-text').inputValue() };
      await p.click('.jn-sheet .jn-back');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      await p.evaluate((d) => localStorage.setItem('orbit.noteDraft', JSON.stringify(d)), { id: noteId, fresh: false, ...words, place: null, source: null, remindAt: null });
      await p.reload();
      await p.waitForSelector('.journal-panel .jh-bar');
      await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('orbit.noteDraft')));
      await p.waitForTimeout(600);
      expect(!(await p.locator('.toast:has-text("were saved"), .toast:has-text("was saved")').count()), 'a toast about words the server had');
      const sentAgain = await p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && /^\/api\/notes\//.test(r.path)).length);
      expect(!sentAgain, 'the words the server had were sent again');
    } finally {
      await ctx.close();
    }
  });

  await check('AJournal: what is typed in a note reaches the server as you write (a pause, and every 2 s while it goes on) and at once when the page hides, since Quit in Real.app tells the page nothing; one note, placed by its whole words when done; Discard drops a note already saved', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(6000);
    const reqs = (method, re) => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)), { method, re });
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyJ');
      await journalPage(p, 'All');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.click('.jn-sheet .jn-place-btn');
      await p.click('.jn-sheet .jn-menu .jn-menu-back');
      await p.click('.jn-sheet .jn-menu [data-place="auto"]');
      await p.waitForSelector('.jn-sheet .jn-place-btn[aria-label="Place: Auto"]');
      await p.click('.jn-sheet .jn-text');
      await p.keyboard.type('Call the venue about the projector');
      await p.waitForTimeout(1100);
      let made = await reqs('POST', '^/api/notes$');
      expect(made.length === 1 && made[0].body.text === 'Call the venue about the projector' && made[0].body.writing === true && !made[0].body.spaceId, `saved as typed: ${JSON.stringify(made)}`);
      expect(await p.locator('.jn-sheet .jn-text').isVisible(), 'the note closed');
      const id = await p.locator('.journal-panel .jn-entry:has-text("Call the venue")').first().getAttribute('data-note');
      expect(!!id, 'the saved note is not in the list');
      await p.keyboard.type(' and the mics');
      await p.waitForTimeout(1100);
      let patched = await reqs('PATCH', `^/api/notes/${id}$`);
      expect(patched.at(-1)?.body.text === 'Call the venue about the projector and the mics', `the next words: ${JSON.stringify(patched.map((r) => r.body.text))}`);
      expect((await reqs('POST', '^/api/notes$')).length === 1, 'a second note was made');
      // Typing that does not pause is saved too, every 2 s.
      const before = patched.length;
      await p.keyboard.type(' at noon, then confirm the room booking', { delay: 120 });
      patched = await reqs('PATCH', `^/api/notes/${id}$`);
      expect(patched.slice(before).some((r) => r.body.text.includes(' at noon') && !r.body.text.endsWith('room booking')), `nothing saved while typing went on: ${JSON.stringify(patched.slice(before).map((r) => r.body.text))}`);
      // The page hides (the window closes, Quit): what was typed goes at once, before the pause.
      await p.keyboard.type(' tomorrow');
      await p.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p.waitForTimeout(150);
      patched = await reqs('PATCH', `^/api/notes/${id}$`);
      expect(patched.at(-1)?.body.text.endsWith('room booking tomorrow'), `not saved as the page hid: ${patched.at(-1)?.body.text}`);
      await p.evaluate(() => delete document.visibilityState);
      // Done: placed by its whole words (Auto), the draft gone.
      await p.waitForTimeout(700);
      await p.click('.jn-sheet .jn-back');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      expect((await reqs('POST', `^/api/notes/${id}/place$`)).length === 1, 'Done did not place it by its words');
      expect((await reqs('POST', '^/api/notes$')).length === 1, 'Done made another note');
      expect(!(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('orbit.noteDraft')))), 'the draft stayed after Done');
      // Discard Note on a note whose words were saved already: it is gone.
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await p.keyboard.type('A thought to drop');
      await p.waitForTimeout(1100);
      made = await reqs('POST', '^/api/notes$');
      expect(made.length === 2, `the second note was not saved as typed: ${made.length}`);
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.click('.context-menu .cm-item:has-text("Discard Note")');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      await p.waitForFunction(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.method === 'DELETE' && /^\/api\/notes\/[^/]+$/.test(r.path)));
      await p.waitForSelector('.journal-panel .jn-entry:has-text("A thought to drop")', { state: 'detached' });
      // A server that does not answer, and typing that never pauses: the words are kept on this device at least every
      // second, for the next start to save.
      await p.evaluate(() => (globalThis.__orbitFixtureSilent = true));
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      // typed in the page, a letter every 60 ms for 3 s (Playwright's own typing can pause longer under load)
      await p.evaluate(() => new Promise((done) => {
        const el = document.querySelector('.jn-sheet .jn-text');
        const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set;
        const words = 'Nobody answers while this is typed without a pause';
        let i = 0;
        const tick = setInterval(() => {
          set.call(el, words.slice(0, ++i));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          if (i === words.length) (clearInterval(tick), done());
        }, 60);
      }));
      const copy = await p.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.startsWith('orbit.noteDraft/'))?.[1] || 'null'));
      expect(copy?.text?.startsWith('Nobody answers'), `no copy on this device: ${JSON.stringify(copy)}`);
    } finally {
      await ctx.close();
    }
  });


  // The phone look: the iPhone app's colours (ios/Real/Theme.swift and iOS's own), and words that can be read.
  const faintWords = () => {
    const cv = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const rgba = (c) => {
      cv.clearRect(0, 0, 1, 1);
      cv.fillStyle = c;
      cv.fillRect(0, 0, 1, 1);
      const d = cv.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (f, g) => [0, 1, 2].map((i) => f[i] * f[3] + g[i] * (1 - f[3])).concat(1);
    const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((n, k, i) => n + k * (c[i] <= 10.31 ? c[i] / 255 / 12.92 : ((c[i] / 255 + 0.055) / 1.055) ** 2.4), 0);
    const found = [];
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const el = words.currentNode.parentElement;
      const text = words.currentNode.textContent.trim();
      if (!text || el.closest('.xterm, svg, script, style, :disabled, .off')) continue;
      const range = document.createRange();
      range.selectNodeContents(words.currentNode);
      const r = range.getBoundingClientRect();
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      const top = r.width > 1 && x > 0 && y > 0 && document.elementFromPoint(x, y);
      if (!top || !(el.contains(top) || top.contains(el))) continue; // off the screen, or covered
      const grounds = [];
      let opacity = 1;
      let picture = false;
      for (let e = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        opacity *= Number(cs.opacity);
        if (grounds.at(-1)?.[3] === 1) continue;
        grounds.push(rgba(cs.backgroundColor));
        picture ||= cs.backgroundImage !== 'none';
      }
      if (picture || opacity < 0.2) continue;
      const ground = grounds.reverse().reduce((g, c) => over(c, g), [255, 255, 255, 1]);
      const ink = rgba(getComputedStyle(el).color);
      const [hi, lo] = [lum(over([ink[0], ink[1], ink[2], ink[3] * opacity], ground)), lum(ground)].sort((a, b) => b - a);
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < 4.5) found.push(`${ratio.toFixed(2)} "${text.slice(0, 24)}" (${el.className || el.tagName})`);
    }
    return found;
  };
  await check('phone look: the iPhone\'s colours in both themes, words at 4.5:1 or more on every screen, the status bar goes on with the screen; a wide window keeps the computer\'s theme, the mobile layout has the phone\'s', async () => {
    const want = {
      light: { ground: 'rgb(242, 242, 247)', card: 'rgb(255, 255, 255)', chat: 'rgb(255, 255, 255)', bubble: 'rgb(242, 242, 247)', term: 'rgb(253, 246, 227)', bar: '#eee8d5' },
      dark: { ground: 'rgb(0, 0, 0)', card: 'rgb(28, 28, 30)', chat: 'rgb(0, 0, 0)', bubble: 'rgb(28, 28, 30)', term: 'rgb(31, 31, 31)', bar: '#181818' },
    };
    for (const theme of ['light', 'dark']) {
      const w = want[theme];
      const ctx = await browser.newContext({ ...devices['Pixel 7'], colorScheme: theme });
      const p = await ctx.newPage();
      watch(p);
      p.setDefaultTimeout(6000);
      const ground = (sel) => p.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
      const bar = () => p.evaluate(() => document.querySelector('meta[name="theme-color"]').content);
      const same = async (what, got, wanted) => expect(got === wanted, `${theme} ${what}: ${got}, the iPhone has ${wanted}`);
      const readable = async (screen) => {
        await p.waitForTimeout(400);
        const faint = await p.evaluate(faintWords);
        expect(!faint.length, `${theme} ${screen}: ${faint.slice(0, 4).join(', ')}`);
      };
      try {
        await p.addLocatorHandler(p.locator('.gs-close'), (x) => x.click());
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await p.waitForSelector('.m-row');
        await same('Spaces', await ground('.m-screen'), w.ground);
        await same('a card', await ground('.m-card'), w.card);
        await same('status bar', await bar(), w.ground);
        await readable('Spaces');
        await p.locator('.m-row:has-text("aiops-mcp-tools")').first().click();
        await p.waitForSelector('.m-agent.on-term');
        await same('Terminal', await ground('.m-agent .m-top'), w.term);
        await same('status bar over the terminal', await bar(), w.term);
        await readable('Terminal');
        await p.click('.m-seg-btn:has-text("Chat")');
        await p.waitForSelector('.c-bubble');
        await same('Chat', await ground('.c-chat'), w.chat);
        await same('your message', await ground('.c-bubble'), w.bubble);
        await readable('Chat');
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        for (const tab of ['map', 'journal', 'search']) {
          await p.click(`[data-tab="${tab}"]`);
          await readable(tab);
        }
        await p.click('[data-tab="spaces"]');
        await p.locator('.m-space-row').first().click();
        await readable('a Space');
        await p.locator('[aria-label="New chat"], [aria-label="New Chat"]').first().click();
        await p.waitForSelector('.m-new-chat');
        await same('a sheet', await ground('.m-switcher'), theme === 'dark' ? 'rgb(28, 28, 30)' : w.ground);
        await readable('New chat');
      } finally {
        await ctx.close();
      }
      const wide = await browser.newContext({ viewport: { width: 1200, height: 800 }, colorScheme: theme });
      const q = await wide.newPage();
      watch(q);
      try {
        await q.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await q.waitForSelector('.activity-bar');
        const look = () => q.evaluate(() => [document.documentElement.dataset.look, document.querySelector('meta[name="theme-color"]').content, getComputedStyle(document.documentElement).getPropertyValue('--bg-sidebar').trim()].join());
        expect((await look()) === `computer,${w.bar},${w.bar}`, `${theme} wide: ${await look()}`);
        await q.setViewportSize({ width: 430, height: 800 });
        await q.waitForSelector('.app.narrow');
        expect((await look()).startsWith('phone,'), `${theme} narrow: ${await look()}`);
        await q.setViewportSize({ width: 1200, height: 800 });
        await q.waitForSelector('.app:not(.narrow)');
        expect((await look()) === `computer,${w.bar},${w.bar}`, `${theme} wide again: ${await look()}`);
      } finally {
        await wide.close();
      }
    }
  });

  await check('AJournal: in Real.app a file in a note opens as a path in a chat does: Markdown in Real (Esc leaves the note open), a PDF in Quick Look, ⌘-click in its own app, the same menu', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 }, colorScheme: 'dark' });
    await ctx.addInitScript(() => {
      window.__posted = [];
      window.webkit = { messageHandlers: { orbit: { postMessage: (m) => window.__posted.push(m) } } };
    });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(6000);
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyJ');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      await p.keyboard.type('What the agent wrote');
      const file = (name) => p.locator(`.jn-sheet a.jn-file-name:has-text("${name}")`);
      for (const name of ['abot-tldr.md', 'plan.pdf']) {
        await p.locator('.jn-sheet input[type="file"]').last().setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
        await file(name).waitFor();
      }
      await file('abot-tldr.md').click();
      await p.waitForSelector('.fv-backdrop .fv-title:has-text("abot-tldr.md"), .fv-backdrop :text("abot-tldr.md")');
      await p.waitForSelector('.fv-md h1');
      if (process.env.SMOKE_SHOTS) await p.screenshot({ path: path.join(process.env.SMOKE_SHOTS, 'note-file.png') });
      await p.keyboard.press('Escape');
      await p.waitForSelector('.fv', { state: 'detached' });
      expect(await file('abot-tldr.md').isVisible(), 'Esc closed the note as well');
      await file('plan.pdf').click();
      await file('plan.pdf').click({ modifiers: ['Meta'] });
      const sent = await p.evaluate(() => window.__posted.filter((m) => /^(previewFile|openFile)$/.test(m.type)));
      expect(sent.map((m) => m.type).join() === 'previewFile,openFile' && sent.every((m) => /\/plan\.pdf$/.test(m.path)), `sent: ${JSON.stringify(sent)}`);
      await file('abot-tldr.md').click({ button: 'right' });
      await p.waitForSelector('.cm-item:has-text("Preview")');
      expect(ctx.pages().length === 1, 'a window opened');
    } finally {
      await ctx.close();
    }
  });

  await check('AJournal: Real quits (⌘Q gives the page no pagehide): orbitApp.saveAll saves the note being written, then answers', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const p = await ctx.newPage();
    watch(p);
    p.setDefaultTimeout(6000);
    const saves = () => p.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => (r.method === 'POST' && r.path === '/api/notes') || (r.method === 'PATCH' && /^\/api\/notes\/[^/]+$/.test(r.path))).map((r) => r.body.text));
    try {
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyJ');
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
      // Nothing written yet: nothing to save, and the answer comes at once.
      let answer = await p.evaluate(() => window.orbitApp.saveAll());
      expect(answer?.saved === 1 && answer.failed === 0 && !(await saves()).length, `empty note: ${JSON.stringify(answer)}`);
      // Quit right after typing, before the pause that saves it: the words are on the server when the answer comes.
      await p.keyboard.type('Ask the lab for the A100 slot');
      answer = await p.evaluate(() => window.orbitApp.saveAll());
      let sent = await saves();
      expect(answer?.saved === 1 && answer.failed === 0 && sent.at(-1) === 'Ask the lab for the A100 slot', `new note: ${JSON.stringify({ answer, sent })}`);
      expect(!(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('orbit.noteDraft')))), 'a copy stayed on this device after the quit save');
      // A note the server does not answer for: it counts as failed before the app's 2 s are up, and the copy on this
      // device stays for the next start.
      await p.keyboard.type(' on Tuesday');
      await p.evaluate(() => (globalThis.__orbitFixtureSilent = true));
      answer = await p.evaluate(() => Promise.race([window.orbitApp.saveAll(), new Promise((r) => setTimeout(() => r('waited 2 s'), 2000))]));
      const copy = await p.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.startsWith('orbit.noteDraft/'))?.[1] || 'null'));
      expect(answer?.failed === 1 && copy?.text === 'Ask the lab for the A100 slot on Tuesday', `silent server: ${JSON.stringify({ answer, copy })}`);
    } finally {
      await ctx.close();
    }
  });
  // A picture or a file added to a note is in it at once, as a board's are: nothing waits for Back. Both engines, as
  // for the recordings below.
  for (const engine of [chromium, webkit]) {
    const which = engine === webkit ? 'WebKit' : 'Chromium';
    const withNote = async (fn, { chat = false, ...view } = {}) => {
      const b = await engine.launch();
      const ctx = await b.newContext({ viewport: { width: 1370, height: 900 }, ...view });
      if (chat) await ctx.addInitScript(() => localStorage.setItem('orbit.settings', '{"layout":"mobile"}')); // the chat's AJournal button: its notes
      const p = await ctx.newPage();
      const real = (text) => !/access control checks/.test(text) && errors.push(text); // WebKit: an upload cut by a reload
      p.on('pageerror', (e) => real(e.message));
      p.on('console', (m) => m.type() === 'error' && real(m.text()));
      p.setDefaultTimeout(6000);
      const calls = (method, re) => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)), { method, re });
      const t = {
        p,
        calls,
        uploads: async () => (await calls('POST', '^/api/notes/[^/]+/files')).map((r) => r.body?.path?.split('/').pop() || new URL(r.path, 'http://x').searchParams?.get('name') || r.path),
        way: (way) => p.evaluate((w) => (globalThis.__orbitFixtureUpload = w), way),
        quit: () => p.evaluate(() => window.orbitApp.saveAll()),
        start: async () => {
          await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
          await p.waitForSelector('.home, .m-screen, .app.narrow, .s-journal-btn');
          const tab = p.locator('.m-journal-btn, [data-tab="journal"]').first();
          if (chat && !(await p.locator('.journal-panel').count())) await p.click('.s-journal-btn[title="Notes this chat can use"]');
          else if (await tab.count()) await tab.click();
          else if (!(await p.locator('.journal-panel').count())) await p.keyboard.press('Meta+KeyJ');
        },
        fresh: async (words = '') => {
          await p.locator(':is(.journal-panel, .m-journal) button[aria-label="New Note"]').first().click();
          await p.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
          if (words) await p.keyboard.type(words);
        },
        // ⌘V of a screenshot, a file dropped in a browser, Attach → File…, files from Finder in Real.app
        paste: () => p.evaluate(async (b64) => {
          const dt = new DataTransfer();
          dt.items.add(new File([await (await fetch(`data:image/png;base64,${b64}`)).blob()], 'image.png', { type: 'image/png' }));
          document.querySelector('.jn-sheet .jn-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        }, DOT),
        drop: (name, size = 4) => p.evaluate(({ name, size }) => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(size).fill(65)], name, { type: 'text/csv' }));
          document.querySelector('.jn-sheet .jn-editor').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        }, { name, size }),
        attach: (name) => p.locator('.jn-sheet input[type="file"]').last().setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF') }),
        finder: (path) => p.evaluate((path) => document.querySelector('.jn-sheet .jn-editor').dispatchEvent(new CustomEvent('orbit-paths', { detail: [path] })), path),
        images: () => p.locator('.jn-sheet .jn-att-img').count(),
        chips: () => p.locator('.jn-sheet .jn-file-label').allInnerTexts(),
        until: async (n, what) => {
          for (let i = 0; i < 40 && (await t.uploads()).length < n; i++) await p.waitForTimeout(100);
          expect((await t.uploads()).length === n, `${what}: uploads ${await t.uploads()}`);
        },
        more: async (item) => {
          await p.click('.jn-sheet button[aria-label="More"]');
          await p.click(`.context-menu .cm-item:has-text("${item}")`);
          await p.waitForSelector('.jn-sheet', { state: 'detached' });
        },
        back: async () => {
          await p.click('.jn-sheet .jn-back');
          await p.waitForSelector('.jn-sheet', { state: 'detached' });
        },
        // the next start finds nothing of these files on this device
        clean: async (what) => {
          await p.waitForTimeout(300);
          await t.start();
          await p.waitForTimeout(700);
          expect(!(await t.uploads()).length && !(await calls('POST', '^/api/notes$')).length, `${what}: the next start saved something again: ${await t.uploads()}`);
        },
      };
      try {
        await t.start();
        await fn(t);
      } finally {
        await b.close();
      }
    };
    for (const [layout, view] of [['the pane', {}], ['a chat\'s notes in the mobile layout', { chat: true }], ['a narrow window', { viewport: { width: 600, height: 900 } }], ['the phone page', { viewport: { width: 390, height: 844 }, hasTouch: true, ...(engine === chromium ? { isMobile: true } : {}) }]]) {
      await check(`AJournal: a picture pasted and a file attached, dropped or brought from Finder are in the note at once, without Back: saveAll has them, the next start finds nothing left; a new note and a saved one (${layout}, ${which})`, () => withNote(async (t) => {
        await t.fresh('The board under the lamp');
        await t.paste();
        let answer = await t.quit();
        expect(answer.saved >= 1 && answer.failed === 0 && (await t.uploads()).length === 1, `⌘V, then Quit: ${JSON.stringify(answer)}, uploads: ${await t.uploads()}`);
        const [made] = await t.calls('POST', '^/api/notes$');
        expect(made?.body.text === 'The board under the lamp' && made.body.id, `the note: ${JSON.stringify(made?.body)}`);
        await t.attach('plan.pdf');
        await t.until(2, 'Attach → File…');
        await t.drop('rates.csv');
        await t.until(3, 'a drop');
        await t.finder('/Users/dev/Downloads/invoice.pdf');
        await t.until(4, 'a file from Finder');
        await t.p.waitForFunction(() => document.querySelectorAll('.jn-sheet .jn-file').length === 3 && !document.querySelector('.jn-saving, .jn-att-stuck'));
        expect((await t.images()) === 1, `pictures in the note: ${await t.images()}`);
        await t.back();
        await t.until(4, 'Back sent them again');
        expect((await t.calls('POST', '^/api/notes$')).length === 1, 'more than one note');
        // the saved note, opened again
        await t.p.evaluate((id) => window.orbitApp.openNote(id), made.body.id);
        await t.p.waitForFunction(() => document.querySelectorAll('.jn-sheet .jn-file').length === 3);
        await t.attach('notes.pdf');
        await t.paste();
        answer = await t.quit();
        expect(answer.failed === 0 && (await t.uploads()).length === 6, `a saved note: ${JSON.stringify(answer)}, uploads: ${await t.uploads()}`);
        expect((await t.calls('POST', `^/api/notes/${made.body.id}/files`)).length === 6, 'a file went to another note');
        await t.clean('after Quit');
      }, view));
    }
    await check(`AJournal: a file on its way shows so and Quit waits for it, at most the app's 2 s (then it counts as failed); one the server did not take says so, Try Again and the next start attach it once; a closed pane's file is waited for too (${which})`, () => withNote(async (t) => {
      await t.way({ ms: 2600 });
      await t.fresh('Scope shots');
      await t.paste();
      await t.p.waitForSelector('.jn-sheet .jn-att-img .jn-saving');
      const from = Date.now();
      let answer = await t.quit();
      expect(answer.failed === 1 && Date.now() - from < 2000, `a slow upload: ${JSON.stringify(answer)} after ${Date.now() - from} ms`);
      await t.p.waitForSelector('.jn-sheet .jn-saving', { state: 'detached' });
      answer = await t.quit();
      expect(answer.failed === 0 && (await t.uploads()).length === 1 && (await t.images()) === 1, `after it got there: ${JSON.stringify(answer)}, uploads: ${await t.uploads()}`);
      // The server is away: the note says so, Quit counts it, Try Again attaches it.
      await t.way({ fail: true });
      await t.attach('plan.pdf');
      await t.p.waitForSelector('.jn-sheet .jn-att-stuck:has-text("plan.pdf is not in the note yet")');
      answer = await t.quit();
      expect(answer.failed === 1, `refused: ${JSON.stringify(answer)}`);
      await t.way(null);
      await t.p.click('.jn-sheet .jn-att-stuck button:has-text("Try Again")');
      await t.p.waitForSelector('.jn-sheet a.jn-file-name:has-text("plan.pdf")');
      expect((await t.chips()).length === 1 && !(await t.p.locator('.jn-att-stuck').count()), `Try Again: ${await t.chips()}`);
      // Attached, but its answer got lost: the second try does not make a copy.
      await t.way({ lost: true });
      await t.attach('rates.pdf');
      await t.p.waitForSelector('.jn-sheet .jn-att-stuck');
      await t.way(null);
      await t.p.click('.jn-sheet .jn-att-stuck button:has-text("Try Again")');
      await t.p.waitForSelector('.jn-sheet a.jn-file-name:has-text("rates.pdf")');
      expect((await t.chips()).join() === 'plan.pdf,rates.pdf', `a lost answer: ${await t.chips()}`);
      // The pane closed right after a paste, then Quit.
      await t.way({ ms: 700 });
      await t.paste();
      const n = (await t.uploads()).length;
      await t.p.keyboard.press('Meta+KeyJ');
      await t.p.waitForSelector('.jn-sheet', { state: 'detached' });
      answer = await t.quit();
      expect(answer.saved >= 1 && answer.failed === 0 && (await t.uploads()).length === Math.max(n, 1) && !(await t.p.locator('.toast:has-text("not in the note")').count()), `⌘J, then Quit: ${JSON.stringify(answer)}`);
      // A reload while the server is away: the next start puts the file in its note, once.
      await t.start();
      await t.way({ fail: true });
      await t.fresh();
      await t.paste();
      await t.p.waitForSelector('.jn-sheet .jn-att-stuck');
      await t.p.waitForTimeout(300);
      await t.start();
      await t.p.waitForSelector('.toast:has-text("What you were adding to a note was saved")');
      expect((await t.uploads()).length === 1, `the next start: ${await t.uploads()}`);
      await t.clean('the start after it');
    }));
    await check(`AJournal: a file taken out of a new note, Discard Note and words erased leave no file and no empty note, also while the file is on its way; a file over 30 MB is refused at once (${which})`, () => withNote(async (t) => {
      const left = async (what) => {
        const [made, gone] = [await t.calls('POST', '^/api/notes$'), await t.calls('DELETE', '^/api/notes/[^/]+$')];
        expect(made.length === gone.length, `${what}: ${made.length} notes made, ${gone.length} gone`);
      };
      const settle = () => t.p.waitForTimeout(500);
      await t.fresh();
      await t.paste();
      await t.until(1, '⌘V');
      await t.p.waitForFunction(() => !document.querySelector('.jn-sheet .jn-saving'));
      await t.p.click('.jn-sheet .jn-att-img .jn-x', { force: true });
      await settle();
      await left('taken out');
      await t.way({ ms: 700 });
      await t.paste();
      await t.p.click('.jn-sheet .jn-att-img .jn-x', { force: true });
      expect((await t.images()) === 0, 'it stayed on show');
      await t.p.waitForTimeout(1300);
      await left('taken out on its way');
      await t.back();
      await left('Back');
      await t.fresh('A thought');
      await t.paste();
      await t.more('Discard Note');
      await t.p.waitForTimeout(1300);
      await left('Discard Note');
      await t.way(null);
      await t.fresh('Typed, then erased');
      await t.p.waitForTimeout(1200);
      await t.p.locator('.jn-sheet .jn-text').fill('');
      await t.back();
      await settle();
      await left('erased');
      // One too big is not sent: the note says so and closes with Back.
      const n = (await t.calls('POST', '^/api/notes')).length;
      await t.fresh();
      await t.drop('capture.csv', 31 * 1024 * 1024);
      await t.p.waitForSelector('.jn-sheet .jn-att-stuck:has-text("The file is larger than 30 MB.")');
      await t.back();
      expect((await t.calls('POST', '^/api/notes')).length === n, 'it was sent');
      // An attachment taken out of a note with words: only it goes, at once.
      await t.fresh('Keep the words');
      await t.attach('old.pdf');
      await t.p.waitForSelector('.jn-sheet a.jn-file-name:has-text("old.pdf")');
      await t.p.click('.jn-sheet .jn-file .jn-x', { force: true });
      await settle();
      expect((await t.calls('DELETE', '/files/old.pdf$')).length === 1 && (await t.calls('DELETE', '^/api/notes/[^/]+$')).length === n - (await t.uploads()).length + 1, 'the file stayed, or the note went');
      await t.clean('after all that');
    }));
    await check(`AJournal: a sound file attached to an empty new note: its words come into the open note and Back keeps them; a note made for a picture is placed by the words written after it (${which})`, () => withNote(async (t) => {
      await t.fresh();
      await t.p.locator('.jn-sheet input[type="file"]').last().setInputFiles({ name: 'memo.m4a', mimeType: 'audio/mp4', buffer: Buffer.from('sound') });
      await t.p.click('.jn-sheet .jn-split .btn:has-text("Keep One Note")', { timeout: 12000 });
      await t.p.waitForFunction(() => document.querySelector('.jn-sheet .jn-text').value.length > 10);
      const words = await t.p.locator('.jn-sheet .jn-text').inputValue();
      await t.back();
      const texts = (await t.calls('PATCH', '^/api/notes/[^/]+$')).map((r) => r.body.text).filter((x) => x !== undefined);
      expect(texts.every((x) => x === words), `Back changed the words: ${JSON.stringify(texts)}`);
      await t.fresh();
      await t.paste();
      await t.until(2, '⌘V');
      await t.p.click('.jn-sheet .jn-place-btn');
      if (await t.p.locator('.jn-sheet .jn-menu .jn-menu-back').count()) await t.p.click('.jn-sheet .jn-menu .jn-menu-back');
      await t.p.click('.jn-sheet .jn-menu [data-place="auto"]');
      await t.p.click('.jn-sheet .jn-text');
      await t.p.keyboard.type('The vocoder rack in the lab');
      await t.p.waitForTimeout(1200);
      const placed = (await t.calls('POST', '/place$')).length;
      await t.back();
      expect((await t.calls('POST', '/place$')).length === placed + 1, 'Done did not place it by its words');
    }));
  }
  // A recording being made is never lost without a word: only Cancel (or Discard Note) throws it away. Both engines:
  // Real.app is WebKit, Real for Windows is Chromium. The microphone is a tone.
  for (const engine of [chromium, webkit]) {
    const which = engine === webkit ? 'WebKit' : 'Chromium';
    const withMic = async (fn) => {
      const b = await engine.launch();
      const ctx = await b.newContext({ viewport: { width: 1370, height: 900 } });
      await ctx.addInitScript(() => {
        const tone = async () => {
          const c = new AudioContext();
          await c.resume();
          const [o, d] = [c.createOscillator(), c.createMediaStreamDestination()];
          o.connect(d);
          o.start();
          return d.stream;
        };
        if (globalThis.MediaDevices) Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { configurable: true, value: tone });
      });
      const p = await ctx.newPage();
      // WebKit: a reload cuts the demo recording's waveform being read, an "access control checks" error (the console's,
      // now and then the page's too)
      const real = (text) => !/access control checks/.test(text) && errors.push(text);
      p.on('pageerror', (e) => real(e.message));
      p.on('console', (m) => m.type() === 'error' && real(m.text()));
      p.setDefaultTimeout(8000);
      const sent = (method = 'POST', re = '^/api/notes/[^/]+/files') => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)).map((r) => ({ path: r.path, size: r.body?.size || 0 })), { method, re });
      const open = async () => {
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await p.waitForSelector('.home');
        if (!(await p.locator('.journal-panel').count())) await p.keyboard.press('Meta+KeyJ');
        await journalPage(p, 'All');
      };
      const record = async (note, ms = 1000) => {
        if (note) await p.click(`.journal-panel .jn-entry:has-text("${note}")`);
        else await p.click('.journal-panel button[aria-label="New Note"]');
        await p.click('.jn-sheet button[aria-label="Record Voice"]');
        await p.waitForSelector('.jn-recorder .jn-rec-dot');
        await p.waitForTimeout(ms);
      };
      const one = async (what, n = 1) => {
        const files = await sent();
        expect(files.length === n && files.every((f) => f.size > 1000), `${what}: ${JSON.stringify(files)}`);
      };
      try {
        await open();
        await fn({ p, ctx, sent, open, record, one });
      } finally {
        await b.close();
      }
    };
    await check(`AJournal: a recording being made is saved in its note when the pane closes, another note opens or Real quits, and goes on as the window gets narrow (${which})`, () => withMic(async ({ p, open, record, one, sent }) => {
      const stopped = '.toast:has-text("The recording stopped and was saved")';
      await record('Quarterly planning');
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector(stopped);
      await one('⌘J');
      await p.click(`${stopped} button:has-text("Open")`);
      await p.waitForSelector('.journal-panel .jn-sheet .jn-voice');
      await open();
      await record('Quarterly planning');
      await p.evaluate(() => [...document.querySelectorAll('.journal-panel .jn-entry')].find((e) => !e.innerText.includes('Quarterly planning')).click());
      await p.waitForSelector(stopped);
      await one('another note');
      // The narrow window: the recording goes on there; the words and the recording are one note.
      await open();
      await record(null);
      await p.click('.jn-sheet .jn-text');
      await p.keyboard.type('Said on the way');
      await p.setViewportSize({ width: 600, height: 900 });
      await p.waitForSelector('.app.narrow.journal-open .jn-recorder .jn-rec-dot');
      await p.waitForTimeout(300);
      await one('a narrow window', 0);
      await p.click('.jn-recorder button:has-text("Done")');
      await p.waitForSelector('.jn-recorder', { state: 'detached' });
      await p.waitForTimeout(400);
      await one('Done in a narrow window');
      expect((await sent('POST', '^/api/notes$')).length === 1, 'the words and the recording are two notes');
      // Quit: the sound is on the server when the answer comes.
      await p.setViewportSize({ width: 1370, height: 900 });
      await open();
      await record(null);
      const answer = await p.evaluate(() => window.orbitApp.saveAll());
      expect(answer?.failed === 0, `saveAll: ${JSON.stringify(answer)}`);
      await one('Quit');
    }));
    await check(`AJournal: a recording being made survives a reload and a Quit the server does not answer: the next start puts it in its note, once; Cancel and Discard Note throw it away; another window leaves it alone (${which})`, () => withMic(async ({ p, ctx, sent, open, record, one }) => {
      const restored = '.toast:has-text("The recording you were making was saved")';
      await record('Quarterly planning', 2500);
      await p.reload();
      await p.waitForSelector(restored);
      await one('a reload');
      await p.click(`${restored} button:has-text("Open")`);
      await p.waitForSelector('.jn-sheet .jn-voice');
      const seconds = await p.evaluate(async () => {
        const data = await (await fetch(document.querySelector('.jn-sheet .jn-voice audio').src)).arrayBuffer();
        return (await new AudioContext().decodeAudioData(data)).duration;
      });
      expect(seconds > 1.5, `the recording plays ${seconds} s of 2.5`);
      await p.reload();
      await p.waitForSelector('.journal-panel .jh-bar');
      await p.waitForTimeout(600);
      await one('the next start again', 0);
      // Quit, and the server does not answer in the app's 2 s.
      await open();
      await record('Quarterly planning');
      await p.evaluate(() => (globalThis.__orbitFixtureSilent = true));
      const answer = await p.evaluate(() => Promise.race([window.orbitApp.saveAll(), new Promise((r) => setTimeout(() => r('waited 2 s'), 2000))]));
      expect(answer?.failed === 1, `saveAll answered: ${JSON.stringify(answer)}`);
      await p.reload();
      await p.waitForSelector(restored);
      await one('a Quit without an answer');
      // Another window starts while this one records: it leaves the recording alone.
      await open();
      await record('Quarterly planning');
      const q = await ctx.newPage();
      await q.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await q.waitForSelector('.home');
      await q.waitForTimeout(600);
      expect(!(await q.evaluate(() => (globalThis.__orbitFixtureRequests || []).some((r) => r.method === 'POST' && r.path.includes('/files')))), 'the other window took the recording');
      await q.close();
      await p.click('.jn-recorder button:has-text("Cancel")');
      await p.waitForSelector('.jn-recorder', { state: 'detached' });
      await p.click('.jn-sheet .jn-back');
      await record(null);
      await p.click('.jn-sheet button[aria-label="More"]');
      await p.click('.context-menu .cm-item:has-text("Discard Note")');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      await one('Cancel and Discard Note', 0);
      await p.waitForTimeout(200);
      await p.reload();
      await p.waitForSelector('.journal-panel .jh-bar');
      await p.waitForTimeout(600);
      await one('the start after Cancel and Discard Note', 0);
    }));
  }
  await check('Voice in a note: the mic records in the note (Cancel discards; Done saves and transcribes it, Stop stops); a recording with several ideas offers to split them in the note: a headline edited, one unchecked, Split makes the new note with its part of the audio, which opens its original; Keep One Note fills a blank note; a suggested project file attaches; the files asked for show what the voice understood (found, pick one, not found) and one tap fixes each', async () => {
    const micBrowser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    try {
      const p = await micBrowser.newPage({ permissions: ['microphone'], viewport: { width: 1370, height: 900 } });
      p.setDefaultTimeout(6000);
      const reqs = (method, re) => p.evaluate(({ method, re }) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === method && new RegExp(re).test(r.path)), { method, re });
      await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await p.waitForSelector('.home');
      await p.keyboard.press('Meta+KeyJ');
      await p.waitForSelector('.journal-panel .jh-bar');
      expect((await p.locator('.journal-panel').getByText('Record ideas').count()) === 0, 'a Record button outside notes');
      // A note whose recording asked for files Real could not settle says so (amber: it needs you): its project on the
      // home, and its card.
      await p.waitForSelector('.journal-panel .jh-place:has(.jn-nr-mark.needs)');
      await journalPage(p, 'All');
      await p.waitForSelector('.journal-panel .jn-entry:has-text("Call with the lab") .jn-nr-mark.needs');
      // The mic in a new note: Cancel discards the take (nothing saved); Done saves the note with it.
      await p.click('.journal-panel button[aria-label="New Note"]');
      await p.click('.jn-sheet button[aria-label="Record Voice"]');
      await p.waitForSelector('.jn-recorder .jn-rec-dot');
      // The level ends before Cancel, in the narrowest pane too: what does not fit leaves at its start.
      for (const width of [320, 360]) {
        const gap = await p.evaluate((w) => {
          document.querySelector('.journal-panel').style.width = `${w}px`;
          const box = document.querySelector('.jn-rec-level').getBoundingClientRect();
          const [last] = [...document.querySelectorAll('.jn-rec-level span')].slice(-1);
          const clipped = getComputedStyle(document.querySelector('.jn-rec-level')).overflowX !== 'visible';
          const cancel = [...document.querySelectorAll('.jn-recorder button')].find((b) => b.textContent.trim() === 'Cancel');
          return { last: cancel.getBoundingClientRect().left - last.getBoundingClientRect().right, box: cancel.getBoundingClientRect().left - box.right, clipped };
        }, width);
        expect(gap.last >= 10 && gap.box >= 10 && gap.clipped, `the level runs into Cancel at ${width} px: ${JSON.stringify(gap)}`);
      }
      await p.evaluate(() => (document.querySelector('.journal-panel').style.width = ''));
      await p.click('.jn-recorder button:has-text("Cancel")');
      await p.waitForSelector('.jn-recorder', { state: 'detached' });
      expect((await reqs('POST', '^/api/notes')).length === 0, 'Cancel saved something');
      await p.click('.jn-sheet button[aria-label="Record Voice"]');
      await p.waitForSelector('.jn-recorder .jn-rec-dot');
      await p.waitForTimeout(700);
      await p.click('.jn-recorder button:has-text("Done")');
      await p.waitForSelector('.jn-sheet .jn-rec-card.working');
      expect((await reqs('POST', '^/api/notes/[^/]+/files')).length === 1, 'the take was not uploaded');
      // Stop, then Transcribe; its three ideas are offered in the note.
      await p.click('.jn-sheet .jn-rec-card .jn-link:has-text("Stop")');
      await p.waitForSelector('.jn-sheet .jn-rec-line:has-text("Not transcribed")');
      await p.click('.jn-sheet .jn-rec-card .jn-link:has-text("Transcribe")');
      await p.waitForSelector('.jn-sheet .jn-split', { timeout: 6000 });
      expect((await p.locator('.jn-sheet .jn-split-head').innerText()) === '3 ideas in this recording', 'the offer');
      expect((await p.locator('.jn-sheet .jn-split-here').count()) === 1, 'the first idea goes in this blank note');
      // Keep One Note: the blank note takes the words; no new notes.
      const before = await p.locator('.journal-panel .jn-entry').count();
      await p.click('.jn-sheet .jn-split .btn:has-text("Keep One Note")');
      await p.waitForSelector('.jn-sheet .jn-split', { state: 'detached' });
      await p.waitForFunction(() => document.querySelector('.jn-sheet .jn-title-input')?.value === 'Evals, GPU time and the demo');
      const words = await p.locator('.jn-sheet .jn-text').inputValue();
      expect(words.includes('A100 node'), `the text of the ideas: ${JSON.stringify(words)}`);
      await p.waitForSelector('.jn-sheet .jn-file.suggested:has-text("latency-report.pdf")');
      await p.click('.jn-sheet .jn-file.suggested');
      await p.waitForSelector('.jn-sheet .jn-file:not(.suggested):has-text("latency-report.pdf")');
      await p.click('.jn-sheet .jn-back');
      await p.waitForSelector('.jn-sheet', { state: 'detached' });
      expect((await p.locator('.journal-panel .jn-entry').count()) === before, 'Keep One Note made more notes');

      // The fixture's recording with three ideas: a headline edited, one unchecked, Split into 2 Notes.
      await p.click('.journal-panel .jn-entry .jn-nr-mark.offer:has-text("3 ideas")');
      await p.waitForSelector('.jn-sheet .jn-split');
      // What the voice understood, before the split: the second idea's files, found (grey) or not (amber).
      const chips = p.locator('.jn-sheet .jn-split-list li').nth(1).locator('.jn-asked-chip');
      expect((await chips.count()) === 3 && (await p.locator('.jn-sheet .jn-split-list li').nth(1).locator('.jn-asked-chip.choose, .jn-asked-chip.missing').count()) === 2,
        `idea chips: ${await chips.allInnerTexts()}`);
      const titles = p.locator('.jn-sheet .jn-split-title');
      await titles.nth(1).click();
      await p.keyboard.press('Meta+A');
      await p.keyboard.type('Book the A100 for Tuesday');
      await p.locator('.jn-sheet .jn-split-list li').nth(2).locator('input[type=checkbox]').uncheck();
      await p.click('.jn-sheet .jn-split .btn.primary:has-text("Split into 2 Notes")');
      await p.waitForSelector('.jn-sheet .jn-split', { state: 'detached' });
      await p.waitForFunction(() => document.querySelector('.jn-sheet .jn-title-input')?.value === 'Rerun the multi-tool evals');
      const split = (await reqs('POST', '/voice$')).pop();
      expect(split.body.entries.length === 2 && split.body.entries[1].title === 'Book the A100 for Tuesday', `split: ${JSON.stringify(split.body)}`);
      // The new note keeps when its idea was said (the recording, 25 minutes ago), not when it was split.
      const minuteOf = async () => {
        const m = (await p.locator('.jn-sheet .jn-ed-date, .jn-sheet .jn-m-date').first().innerText()).match(/(\d+):(\d+)\s*(AM|PM)/);
        return m ? ((+m[1] % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + +m[2] : NaN;
      };
      const recorded = await minuteOf();
      await p.click('.jn-sheet .jn-back');
      const child = p.locator('.journal-panel .jn-entry:has-text("Book the A100 for Tuesday")');
      await child.waitFor();
      await child.locator('.jh-note-title').click();
      await p.waitForSelector('.jn-sheet .jn-rec-line:has-text("Part of a longer recording")');
      const said = await minuteOf();
      const apart = Math.abs(said - recorded) % 1440;
      expect(Math.min(apart, 1440 - apart) <= 1, `the idea was said at minute ${said}, the recording at ${recorded}`);
      // In the new note: the screenshot attached (the newest), gpu-schedule.pdf found twice (pick one), the CSV not found.
      const askedRow = (said) => p.locator(`.jn-sheet .jn-asked-row[aria-label^="${said}:"]`);
      await p.waitForSelector('.jn-sheet .jn-asked');
      expect((await askedRow('screenshot').getAttribute('class')).includes('attached') && (await askedRow('gpu-schedule.pdf').getAttribute('class')).includes('choose') &&
        (await askedRow('vocoder-results.csv').getAttribute('class')).includes('missing') && (await p.locator('.jn-sheet .jn-att-img').count()) === 1, 'the requests in the note');
      // Pick: one of the two files found attaches.
      await askedRow('gpu-schedule.pdf').locator('.jn-asked-btn:has-text("Pick")').click();
      await p.click('.context-menu .cm-item:has-text("gpu-schedule.pdf") >> nth=0');
      await p.waitForSelector('.jn-sheet .jn-asked-row.attached[aria-label^="gpu-schedule.pdf:"]');
      // Another screenshot swaps in (the first leaves the note).
      const shotWhen = askedRow('screenshot').locator('.jn-asked-where');
      const shotBefore = await shotWhen.innerText();
      expect(/\d:\d\d (AM|PM) · Desktop/.test(shotBefore) && (await shotWhen.evaluate((el) => el.scrollWidth <= el.clientWidth)), `the screenshot's time in its row: ${shotBefore}`);
      await askedRow('screenshot').locator('.jn-asked-btn:has-text("2 more")').click();
      // Each says its time, so that two of one day are told apart.
      const shots = (await p.locator('.context-menu .cm-item').allInnerTexts()).filter((t) => t.includes('Screenshot'));
      expect(shots.length === 3 && shots.every((t) => /\d:\d\d (AM|PM)/.test(t)), `the screenshots offered: ${JSON.stringify(shots)}`);
      await p.locator('.context-menu .cm-item').nth(1).click();
      await p.waitForFunction((was) => document.querySelector('.jn-sheet .jn-asked-row[aria-label^="screenshot:"] .jn-asked-where')?.textContent !== was, shotBefore);
      expect((await p.locator('.jn-sheet .jn-att-img').count()) === 1, 'the old screenshot stayed');
      // Choose File… answers the one not found with a file the user picks.
      const chooser = p.waitForEvent('filechooser');
      await askedRow('vocoder-results.csv').locator('.jn-asked-btn:has-text("Choose File")').click();
      await (await chooser).setFiles({ name: 'results.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') });
      await p.waitForSelector('.jn-sheet .jn-asked-row.attached[aria-label^="vocoder-results.csv:"] .jn-asked-where:text-is("Added by you")');
      const fixed = (await reqs('POST', '/file-requests/')).map((r) => r.body);
      expect(fixed.length === 3 && Number.isInteger(fixed[0].pick) && fixed[1].pick === 1 && fixed[2].attachment === 'results.csv', `answers: ${JSON.stringify(fixed)}`);
      // × answers "none": the screenshot leaves the note and the row goes.
      await askedRow('screenshot').hover();
      await askedRow('screenshot').locator('.jn-x').click();
      await askedRow('screenshot').waitFor({ state: 'detached' });
      expect((await p.locator('.jn-sheet .jn-att-img').count()) === 0, 'the dismissed screenshot stayed');
      await p.click('.jn-sheet .jn-rec-line .jn-link:has-text("Open It")');
      await p.waitForFunction(() => document.querySelector('.jn-sheet .jn-title-input')?.value === 'Rerun the multi-tool evals');
    } finally { await micBrowser.close(); }
  });

  // ---------------------------------------------------------------- the Wall (Wall.jsx)
  // Many chats side by side, each its live terminal: fill, layout, drag, resize, zoom, keys, focus, persistence.
  const wallPage = async (opts = {}) => {
    // Tall enough for the Space header's agents and General below them: a drag that scrolls the sidebar is not delivered.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark', ...opts });
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    watch(p);
    await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
    await p.waitForSelector('.activity-bar');
    const mac = await p.evaluate(() => /Mac/.test(navigator.platform));
    const mod = mac ? 'Meta' : 'Control';
    return { ctx, p, mod };
  };
  const tile = (name) => `.wall-tile[data-chat="${name}"]`;
  const tileNames = (p) => p.locator('.wall-tile').evaluateAll((l) => l.filter((t) => t.style.display !== 'none').map((t) => t.dataset.chat));
  const focusedTile = (p) => p.locator('.wall-tile.focused').getAttribute('data-chat');
  const fill = async (p, preset) => {
    await p.click('.wall-bar button:has-text("Fill")');
    await p.click(`.context-menu .cm-item:has-text("${preset}")`);
    // every terminal connected and drawn (keys typed before that are dropped, as on a server)
    await p.waitForFunction(() => {
      const rows = [...document.querySelectorAll('.wall-tile .xterm-rows')];
      return rows.length && rows.every((r) => r.innerText.trim().length > 20) && !document.querySelector('.wall-tile .term-status');
    });
    await p.evaluate(() => document.querySelectorAll('.toast .toast-close').forEach((b) => b.click()));
  };

  await check('Wall: ⌘E opens it empty with the quick fills; Running fills 12 tiles in reading order, each with status, name and Space/project; waiting ones are amber and counted on the tab', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.keyboard.press(`${mod}+KeyE`);
      await p.waitForSelector('.tab.active:has-text("Wall")');
      await p.waitForSelector('.wall-empty .wall-preset:has-text("Everything That Needs Me")');
      const presets = await p.locator('.wall-preset .wall-preset-label').allInnerTexts();
      expect(presets.join('|') === 'Everything That Needs Me|Working in Northwind|Running in Northwind|Chats Open as Tabs', `presets: ${presets}`);
      await p.click('.wall-preset:has-text("Running in Northwind")');
      await p.waitForFunction(() => document.querySelectorAll('.wall-tile .xterm-rows').length === 12);
      const names = await tileNames(p);
      expect(names.length === 12 && names[0] === 'atlas-evals' && names[1] === 'aiops-mcp-tools', `needs-input first: ${names}`);
      // 12 tiles in a 1100 px wide Wall: 3 columns, 4 rows; the status is on each tile
      const cols = await p.locator('.wall-grid').evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').length);
      expect(cols === 3, `columns: ${cols}`);
      expect((await p.locator(`${tile('atlas-evals')}.st-needs_input .wall-flag:has-text("Needs input")`).count()) === 1, 'the waiting tile is not flagged');
      expect((await p.locator(`${tile('atlas-main')}.st-working .wall-head .dot-working`).count()) === 1, 'a working tile lost its status');
      const border = await p.locator(tile('aiops-mcp-tools')).evaluate((el) => getComputedStyle(el).borderTopColor);
      const amber = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--status-needs').trim());
      expect(border.replace(/\s/g, '') === `rgb(${parseInt(amber.slice(1, 3), 16)},${parseInt(amber.slice(3, 5), 16)},${parseInt(amber.slice(5, 7), 16)})`, `needs-input frame ${border} vs ${amber}`);
      await p.waitForSelector('.tab:has-text("Wall") .tab-badge.warn:text-is("2")');
      // a tile of another Space's chat says where it is from; on its own Space the name is enough
      expect((await p.locator(`${tile('atlas-main')} .wall-name`).innerText()) === 'atlas-main', 'the name is missing');
      // more than 12: the Wall says so and adds none
      await p.click('.wall-bar button:has-text("Fill")');
      expect(await p.locator('.context-menu .cm-item:has-text("Running in Northwind")').innerText().then((t) => t.includes('14')), 'the fill counts 14 running chats');
      await p.keyboard.press('Escape');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: keys go to the focused tile only; a click, ⌘2 and ⌥⌘→ move the focus; ⇧⌘I goes to the chat waiting longest, then the next', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      const names = await tileNames(p);
      // what each fixture terminal got: the line typed so far, which Ctrl+U reports and clears
      const typed = async (text) => {
        await p.keyboard.type(text);
        await p.keyboard.press('Control+KeyU');
        await p.waitForFunction(() => (globalThis.__orbitFakeKills || []).length);
        return p.evaluate(() => globalThis.__orbitFakeKills.splice(0).map((k) => `${k.agent}:${k.text}`).join());
      };
      await p.click(`${tile(names[2])} .xterm-screen`);
      expect((await focusedTile(p)) === names[2], 'a click did not focus the tile');
      let got = await typed('onlyhere');
      expect(got === `${names[2]}:onlyhere`, `typing went to ${got}`);
      await p.keyboard.press(`${mod}+Digit2`);
      expect((await focusedTile(p)) === names[1], `⌘2 focused ${await focusedTile(p)}`);
      await p.waitForFunction((n) => document.activeElement?.closest('.wall-tile')?.dataset.chat === n, names[1]);
      got = await typed('second');
      expect(got === `${names[1]}:second`, `after ⌘2 typing went to ${got}`);
      await p.keyboard.press(`${mod}+Alt+ArrowRight`);
      expect((await focusedTile(p)) === names[2], `⌥⌘→ focused ${await focusedTile(p)}`);
      // the tab's number keys belong to the tiles here; the tile numbers show while ⌘ is held
      await p.keyboard.down(mod);
      await p.waitForSelector(`${tile(names[0])} .wall-index:visible`);
      expect((await p.locator('.tab-index:visible').count()) === 0, 'the tabs show numbers too, but ⌘1 goes to a tile here');
      await p.keyboard.up(mod);
      // ⇧⌘I: the waiting tiles, longest waiting first (atlas-evals has waited 6 min, aiops-mcp-tools 18 min)
      await p.keyboard.press(`${mod}+Shift+KeyI`);
      expect((await focusedTile(p)) === 'aiops-mcp-tools', `⇧⌘I first went to ${await focusedTile(p)}`);
      await p.keyboard.press(`${mod}+Shift+KeyI`);
      expect((await focusedTile(p)) === 'atlas-evals', `⇧⌘I then went to ${await focusedTile(p)}`);
      await p.keyboard.press(`${mod}+Shift+KeyI`);
      expect((await focusedTile(p)) === 'aiops-mcp-tools', `⇧⌘I came round to ${await focusedTile(p)}`);
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: of two tiles that wait for an answer, the one with the keys is framed differently, in dark and light', async () => {
    for (const colorScheme of ['dark', 'light']) {
      const { ctx, p } = await wallPage({ colorScheme });
      try {
        await p.click('.ab-wall');
        await fill(p, 'Working in Northwind');
        const look = (name) => p.locator(tile(name)).evaluate((el) => {
          const s = getComputedStyle(el);
          return { frame: `${s.borderTopColor} ${s.boxShadow}`, head: getComputedStyle(el.querySelector('.wall-head')).backgroundColor };
        });
        for (const [on, off] of [['atlas-evals', 'aiops-mcp-tools'], ['aiops-mcp-tools', 'atlas-evals']]) {
          await p.click(`${tile(on)} .xterm-screen`);
          await p.waitForSelector(`${tile(on)}.focused.st-needs_input`);
          const [a, b] = [await look(on), await look(off)];
          expect(a.frame !== b.frame, `${colorScheme}: both waiting tiles are framed ${a.frame}`);
          expect(a.head !== b.head, `${colorScheme}: both waiting tiles have the title bar ${a.head}`);
          expect((await p.locator(`${tile(on)} .wall-flag:has-text("Needs input")`).count()) === 1, 'the focused tile does not say it waits');
        }
      } finally {
        await ctx.close();
      }
    }
  });

  await check('Wall: the framed tile has the keys after its menus, a click on its title bar, ⌘ with its own number, the bar, a swap; a tile in Chat view gets them in its message field', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      const names = await tileNames(p);
      const me = names[3];
      const head = `${tile(me)} .wall-name`;
      // the Wall hands the keys over a moment after the action, later on a busy machine: wait for them, not for a time
      const keysIn = (name, field, how) => p.waitForFunction(([n, f]) => {
        const a = document.activeElement;
        return a?.matches(f) && a.closest('.wall-tile')?.dataset.chat === n;
      }, [name, field], { timeout: 5000 }).catch(async () => {
        throw new Error(`${how}: the keys are in ${await p.evaluate(() => `${document.activeElement?.className} of ${document.activeElement?.closest('.wall-tile')?.dataset.chat || 'no tile'}`)}`);
      });
      // what is typed next lands in the framed tile's terminal, and in no other
      const lands = async (how, name = me) => {
        await keysIn(name, '.xterm-helper-textarea', how);
        expect((await focusedTile(p)) === name, `${how}: the frame is on ${await focusedTile(p)}`);
        await p.evaluate(() => (globalThis.__orbitFakeKills = []));
        await p.keyboard.type('keys');
        await p.keyboard.press('Control+KeyU');
        await p.waitForTimeout(60);
        const got = await p.evaluate(() => (globalThis.__orbitFakeKills || []).map((k) => `${k.agent}:${k.text}`).join());
        expect(got === `${name}:keys`, `${how}: the keys went to ${got || 'nowhere'}`);
      };
      await p.click(`${tile(me)} .xterm-screen`);
      await lands('a click in the terminal');
      await p.click(`${tile(me)} .icon-btn[title="More"]`);
      await p.waitForSelector('.context-menu');
      await p.keyboard.press('Escape');
      await lands('its … menu, then Esc');
      await p.click(head, { button: 'right' });
      await p.waitForSelector('.context-menu');
      await p.keyboard.press('Escape');
      await lands('its title bar\'s menu, then Esc');
      await p.click(head);
      await lands('a click on its title bar');
      await p.click('.wall-bar button:has-text("Fill")');
      await p.waitForSelector('.context-menu');
      await p.keyboard.press('Escape');
      await lands('Fill, then Esc');
      await p.click('.wall-cols button:text-is("2")');
      await lands('Columns 2');
      await p.keyboard.press(`${mod}+KeyK`);
      await p.waitForSelector('.palette .pal-input');
      await p.keyboard.press('Escape');
      await lands('⌘K, then Esc');
      // the keys are in the sidebar's filter: ⌘4 takes them back though tile 4 has the frame already
      await p.click('.sidebar input[placeholder="Filter chats"]');
      await p.keyboard.press(`${mod}+Digit4`);
      await lands('⌘4 from the filter');
      // ... and a click there keeps them there
      await p.click('.sidebar input[placeholder="Filter chats"]');
      await p.waitForTimeout(60);
      expect(await p.evaluate(() => document.activeElement?.placeholder === 'Filter chats'), 'the Wall took the keys from the filter');
      await p.dragAndDrop(head, `${tile(names[1])} .wall-name`);
      await lands('a swap');
      // a tile in Chat view: ⌘1 puts the keys in its message field at once, none reach the terminal that had them
      await p.click(`${tile(names[0])} .icon-btn[title="More"]`, { force: true });
      await p.click('.context-menu .cm-item:has-text("Show Chat View")');
      await p.waitForSelector(`${tile(names[0])} .c-text`);
      await p.click(`${tile(me)} .xterm-screen`);
      await p.evaluate(() => (globalThis.__orbitFakeKills = []));
      await p.keyboard.press(`${mod}+Digit1`);
      await p.keyboard.type('to the chat'); // no wait: the first letter counts too
      const field = await p.inputValue(`${tile(names[0])} .c-text`);
      await p.keyboard.press('Control+KeyU');
      await p.waitForTimeout(60);
      const stray = await p.evaluate(() => (globalThis.__orbitFakeKills || []).map((k) => `${k.agent}:${k.text}`).join());
      expect(field === 'to the chat' && !stray, `Chat view: its field has ${JSON.stringify(field)}, terminals got ${stray || 'nothing'}`);
      // its messages can still be selected with the mouse, from another tile too
      await p.click(`${tile(me)} .xterm-screen`);
      const words = await p.locator(`${tile(names[0])} .c-md p`).last().boundingBox();
      await p.mouse.move(words.x + 5, words.y + 8);
      await p.mouse.down();
      await p.waitForTimeout(60);
      await p.mouse.move(words.x + 120, words.y + 8, { steps: 4 });
      await p.mouse.up();
      await p.waitForTimeout(60);
      const selected = await p.evaluate(() => window.getSelection().toString());
      expect(selected.length > 5, `selected ${JSON.stringify(selected)} in the Chat view`);
      // ... also when the page is busy as the mouse goes down, so the keys are handed over only after it is up again
      await p.evaluate(() => document.addEventListener('mousedown', () => { const end = performance.now() + 250; while (performance.now() < end); }, true));
      for (let i = 0; i < 3; i++) {
        await p.click(`${tile(me)} .xterm-screen`);
        await p.waitForTimeout(60);
        await p.mouse.dblclick(words.x + 20, words.y + 8);
        await p.waitForTimeout(300);
        const word = await p.evaluate(() => window.getSelection().toString());
        expect(word.trim().length > 2, `busy page: a double-click selected ${JSON.stringify(word)}`);
      }
      // the keyboard's choice goes over selected text: ⌘ and the tile's number
      await p.keyboard.press(`${mod}+Digit1`);
      await keysIn(names[0], '.c-text', '⌘1 while text was selected');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: what is typed right after ⌘1–9, ⌥⌘ arrows or ⇧⌘I goes to the tile they chose, on a busy page too; none to the chat that had the keys', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      const names = await tileNames(p);
      // a busy page runs its timers late, after the keys that are waiting
      await p.evaluate(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms || 200, ...a); });
      for (const [key, from] of [[`${mod}+Digit1`, 3], [`${mod}+Alt+ArrowLeft`, 1], [`${mod}+Shift+KeyI`, 3]]) {
        await p.click(`${tile(names[from])} .xterm-screen`);
        await p.waitForTimeout(300);
        await p.evaluate(() => (globalThis.__orbitFakeKills = []));
        await p.keyboard.press(key);
        await p.keyboard.type('keys');
        await p.keyboard.press('Control+KeyU');
        const to = await focusedTile(p);
        await p.waitForTimeout(60);
        const got = await p.evaluate(() => globalThis.__orbitFakeKills.map((k) => `${k.agent}:${k.text}`).join());
        expect(to !== names[from] && got === `${to}:keys`, `${key} from ${names[from]} to ${to}: the keys went to ${got || 'nowhere'}`);
      }
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: the server goes down and comes back: 12 tiles connect again by themselves, the one with the keys first, three at a time, and it gets what was typed; a tile detached before stays so', async () => {
    const { ctx, p } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Running in Northwind');
      const names = await tileNames(p);
      expect(names.length === 12, `tiles: ${names.length}`);
      await p.click(`${tile(names[4])} .xterm-screen`);
      const down = () => p.locator('.wall-tile .term-overlay').count();
      const restart = async (typed) => {
        await p.evaluate(() => { globalThis.__orbitServer(false); globalThis.__orbitFakeOpens = []; globalThis.__orbitFakeKills = []; });
        await p.waitForFunction(() => document.querySelectorAll('.wall-tile .term-overlay').length === 12);
        await p.keyboard.type(typed);
        await p.evaluate(() => globalThis.__orbitServer(true));
      };
      await restart('while it was down');
      await p.waitForFunction(() => !document.querySelector('.wall-tile .term-overlay, .wall-tile .term-status')).catch(async () => { throw new Error(`${await down()} of 12 tiles stayed detached`); });
      await p.waitForTimeout(300);
      await p.keyboard.type(', and after');
      await p.keyboard.press('Control+KeyU');
      await p.waitForTimeout(60);
      const kills = await p.evaluate(() => globalThis.__orbitFakeKills.map((k) => `${k.agent}:${k.text}`).join());
      expect(kills === `${names[4]}:while it was down, and after`, `typed: ${kills || 'nothing'}`);
      const opens = await p.evaluate(() => globalThis.__orbitFakeOpens);
      expect(opens.length === 12 && opens[0].agent === names[4], `connected: ${opens.map((o) => o.agent)}`);
      const most = Math.max(...opens.map((o) => o.connecting));
      expect(most <= 3, `${most} connected at once`);
      // detached on its own before the server went: it waits for a click
      await p.evaluate((n) => globalThis.__orbitDetach(n), names[7]);
      await p.waitForSelector(`${tile(names[7])} .term-overlay`);
      await restart('x');
      await p.waitForFunction(() => document.querySelectorAll('.wall-tile .term-overlay').length === 1 && !document.querySelector('.wall-tile .term-status'));
      await p.waitForTimeout(2500);
      expect((await p.locator(`${tile(names[7])} .term-overlay`).count()) === 1, 'the detached tile was attached again');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: zoomed, every one of 12 chats is in view as a chip, in a small window too', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Running in Northwind');
      await p.keyboard.press(`${mod}+Shift+Enter`);
      await p.waitForSelector('.wall-tile.zoomed');
      for (const width of [1440, 1100]) {
        await p.setViewportSize({ width, height: 900 });
        await p.waitForTimeout(150);
        const r = await p.evaluate(() => {
          const bar = document.querySelector('.wall-chips').getBoundingClientRect();
          const chips = [...document.querySelectorAll('.wall-chip')].map((c) => c.getBoundingClientRect());
          return { all: chips.length, seen: chips.filter((c) => c.left >= bar.left - 1 && c.right <= bar.right + 1 && c.top >= bar.top - 1 && c.bottom <= bar.bottom + 1).length };
        });
        expect(r.all === 12 && r.seen === 12, `${width} px: ${r.seen} of ${r.all} chips are in view`);
        expect(await p.locator('.wall-unzoom').isVisible(), `${width} px: no All Tiles`);
      }
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: in a low tile the Chat view still shows messages above its message field; a 13th chat is refused once, and a fill of an empty Wall has Undo', async () => {
    const { ctx, p } = await wallPage();
    try {
      await p.click('.ab-wall');
      await p.click('.wall-preset:has-text("Running in Northwind")');
      await p.waitForFunction(() => document.querySelectorAll('.wall-tile').length === 12);
      await p.waitForSelector('.toast:has-text("Wall: Running in Northwind") button:has-text("Undo")');
      await p.locator(`${tile('atlas-evals')} .wall-name`).click();
      await p.click(`${tile('atlas-evals')} .icon-btn[title="More"]`);
      await p.click('.context-menu .cm-item:has-text("Chat")');
      await p.waitForSelector(`${tile('atlas-evals')} .c-chat .c-list > *`);
      const room = await p.locator(`${tile('atlas-evals')} .wall-body`).evaluate((b) => ({ body: b.clientHeight, list: b.querySelector('.c-list').clientHeight }));
      expect(room.list >= 70, `messages have ${room.list} px of the tile's ${room.body}`);
      for (let i = 0; i < 3; i++) {
        await p.click('.row-agent:has-text("chat-panel-scroll")', { button: 'right' });
        await p.click('.context-menu .cm-item:has-text("Add to Wall")');
      }
      expect((await p.locator('.toast:has-text("The Wall shows up to 12 chats")').count()) === 1, 'the same refusal is stacked');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: ⇧⌘⏎ zooms the focused tile (its terminal grows, the others keep running as chips), ⌘3 walks the zoom to tile 3, ⇧⌘⏎ is back to the grid', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      const names = await tileNames(p);
      await p.click(`${tile(names[1])} .xterm-screen`);
      const small = await p.locator(tile(names[1])).boundingBox();
      await p.evaluate(() => (globalThis.__orbitFakeResizes = []));
      await p.keyboard.press(`${mod}+Shift+Enter`);
      await p.waitForSelector(`${tile(names[1])}.zoomed`);
      expect((await tileNames(p)).join() === names[1], `zoomed shows ${await tileNames(p)}`);
      const big = await p.locator(tile(names[1])).boundingBox();
      expect(big.width > small.width * 2 && big.height > small.height * 1.8, `zoomed ${JSON.stringify(big)} vs ${JSON.stringify(small)}`);
      await p.waitForFunction((n) => (globalThis.__orbitFakeResizes || []).some((r) => r.agent === n && r.cols > 100), names[1]);
      const chips = await p.locator('.wall-chip .wall-chip-name').allInnerTexts();
      expect(chips.join() === names.join(), `chips: ${chips}`);
      expect((await p.locator('.wall-chip.warn').count()) === 2, 'the waiting chats are not amber among the chips');
      await p.keyboard.press(`${mod}+Digit3`);
      await p.waitForSelector(`${tile(names[2])}.zoomed`);
      expect((await tileNames(p)).join() === names[2], 'the zoom did not follow ⌘3');
      await p.click(`.wall-chip:has-text("${names[0]}")`);
      await p.waitForSelector(`${tile(names[0])}.zoomed`);
      await p.keyboard.press(`${mod}+Shift+Enter`);
      await p.waitForFunction((n) => document.querySelectorAll('.wall-tile:not([style*="none"])').length === n, names.length);
      expect((await p.locator('.wall-tile.zoomed').count()) === 0, 'still zoomed');
      // double-click on a title bar zooms too
      await p.dblclick(`${tile(names[3])} .wall-name`);
      await p.waitForSelector(`${tile(names[3])}.zoomed`);
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: a title bar dragged onto another tile swaps them; a sidebar chat dropped on a tile goes before it; a column gap drags to resize and a double-click evens it', async () => {
    const { ctx, p } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      const names = await tileNames(p);
      await p.dragAndDrop(`${tile(names[0])} .wall-name`, `${tile(names[2])} .xterm-screen`);
      const swapped = await tileNames(p);
      expect(swapped[0] === names[2] && swapped[2] === names[0], `after the swap: ${swapped}`);
      await p.dragAndDrop('.row-agent:has-text("weekly-notes")', `${tile(swapped[1])} .xterm-screen`);
      await p.waitForSelector(tile('weekly-notes'));
      const added = await tileNames(p);
      expect(added[1] === 'weekly-notes' && added[2] === swapped[1], `the dropped chat: ${added}`);
      await p.dragAndDrop('.row-agent:has-text("slack-digest")', '.ab-wall');
      await p.waitForSelector(tile('slack-digest'));
      expect((await tileNames(p)).at(-1) === 'slack-digest', 'a chat dropped on the Wall button is not last');
      // resize: the first column gap, 120 px to the right
      const cols = () => p.locator('.wall-grid').evaluate((g) => getComputedStyle(g).gridTemplateColumns.split(' ').map(parseFloat));
      const before = await cols();
      const sash = await p.locator('.wall-sash.x').first().boundingBox();
      await p.mouse.move(sash.x + 3, sash.y + 40);
      await p.mouse.down();
      await p.mouse.move(sash.x + 63, sash.y + 40, { steps: 4 });
      await p.mouse.move(sash.x + 123, sash.y + 40, { steps: 4 });
      await p.mouse.up();
      await p.waitForTimeout(100);
      const after = await cols();
      expect(Math.abs(after[0] - before[0] - 120) < 8 && Math.abs(after[1] - before[1] + 120) < 8, `columns ${before} → ${after}`);
      await p.dblclick('.wall-sash.x >> nth=0');
      await p.waitForTimeout(100);
      const even = await cols();
      expect(Math.abs(even[0] - even[1]) < 2, `double-click left ${even}`);
      // a row gap too
      const rows = () => p.locator('.wall-grid').evaluate((g) => getComputedStyle(g).gridTemplateRows.split(' ').map(parseFloat));
      const r0 = await rows();
      const ysash = await p.locator('.wall-sash.y').first().boundingBox();
      await p.mouse.move(ysash.x + 200, ysash.y + 3);
      await p.mouse.down();
      await p.mouse.move(ysash.x + 200, ysash.y + 63, { steps: 5 });
      await p.mouse.up();
      await p.waitForTimeout(100);
      const r1 = await rows();
      expect(r1[0] - r0[0] > 50, `rows ${r0} → ${r1}`);
      // columns by hand: 2
      await p.click('.wall-cols button:text-is("2")');
      expect((await cols()).length === 2, 'Columns 2');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: kept per Space across a reload (chats, columns, sizes, zoom); another Space has its own; a saved layout opens on it; Clear has Undo', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      const names = await tileNames(p);
      await p.click('.wall-cols button:text-is("2")');
      await p.click(`${tile(names[1])} .xterm-screen`);
      await p.keyboard.press(`${mod}+Shift+Enter`);
      await p.waitForSelector(`${tile(names[1])}.zoomed`);
      await p.reload();
      await p.waitForSelector(`${tile(names[1])}.zoomed`);
      await p.click('.wall-unzoom');
      expect((await tileNames(p)).join() === names.join(), 'the chats changed after a reload');
      expect((await p.locator('.wall-cols button.on').innerText()) === '2', 'the columns were not kept');
      expect((await focusedTile(p)) === names[1], 'the focus was not kept');
      // Save Layout As…
      await p.click('.wall-bar button:has-text("Layouts")');
      await p.click('.context-menu .cm-item:has-text("Save Layout As…")');
      await p.fill('.wall-name-input', 'Morning');
      await p.keyboard.press('Enter');
      await p.waitForSelector('.toast:has-text("Layout Morning saved")');
      // Research: its own Wall, empty; the saved layout opens there
      await p.click('.ab-space[data-space="research"]');
      await p.keyboard.press(`${mod}+KeyE`);
      await p.waitForSelector('.wall-empty .wall-layouts button:has-text("Morning")');
      await p.click('.wall-empty .wall-layouts button:has-text("Morning")');
      await p.waitForFunction((n) => document.querySelectorAll('.wall-tile').length === n, names.length);
      expect((await p.locator(`${tile(names[0])} .wall-where`).innerText()).includes('Northwind'), 'a Northwind chat on Research\'s Wall does not say its Space');
      await p.click('.wall-bar .icon-btn[title^="Clear the Wall"]');
      await p.waitForSelector('.wall-empty');
      await p.click('.toast button:has-text("Undo")');
      await p.waitForFunction((n) => document.querySelectorAll('.wall-tile').length === n, names.length);
      // back on Northwind its Wall is as it was
      await p.click('.ab-space[data-space="northwind"]');
      await p.waitForSelector('.tab.active:has-text("Wall")');
      expect((await tileNames(p)).join() === names.join(), 'Northwind\'s Wall changed');
      // Delete the layout
      await p.click('.wall-bar button:has-text("Layouts")');
      await p.click('.context-menu .cm-item:has-text("Delete a Layout…")');
      await p.click('.quick-pick .qp-item:has-text("Morning")');
      await p.click('.wall-bar button:has-text("Layouts")');
      expect((await p.locator('.context-menu .cm-item:has-text("Morning")').count()) === 0, 'the layout was not deleted');
      await p.keyboard.press('Escape');
      await p.click('.toast:has-text("Layout Morning deleted") button:has-text("Undo")');
      await p.click('.wall-bar button:has-text("Layouts")');
      await p.waitForSelector('.context-menu .cm-item:has-text("Morning")');
      await p.keyboard.press('Escape');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: Add to Wall from a chat\'s menu and ⌥⏎ in ⌘K; a tile in Chat view shows its messages; the same chat in a tab beside shows its terminal there and the tile offers Show Here', async () => {
    const { ctx, p, mod } = await wallPage();
    try {
      await p.waitForSelector('.row-agent:has-text("ledger-perf")');
      await p.waitForTimeout(400); // the chat list settles after the first refresh; a right-click on a moving row misses
      await p.click('.row-agent:has-text("ledger-perf")', { button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Add to Wall")');
      await p.waitForSelector(`${tile('ledger-perf')} .xterm-rows`);
      await p.keyboard.press(`${mod}+KeyK`);
      await p.keyboard.type('atlas-main');
      await p.waitForSelector('.palette .pal-item.sel:has-text("atlas-main")');
      await p.keyboard.press('Alt+Enter');
      await p.waitForSelector(`${tile('atlas-main')} .xterm-rows`);
      expect((await tileNames(p)).join() === 'ledger-perf,atlas-main', `tiles: ${await tileNames(p)}`);
      expect((await focusedTile(p)) === 'atlas-main', 'the added chat has no focus');
      // its menu says Show on Wall now
      await p.click('.row-agent:has-text("ledger-perf")', { button: 'right' });
      expect((await p.locator('.context-menu .cm-item:has-text("Show on Wall")').count()) === 1, 'no Show on Wall');
      await p.keyboard.press('Escape');
      // Chat view
      await p.locator(`${tile('atlas-main')} .wall-name`).hover();
      await p.click(`${tile('atlas-main')} .wall-view button:has-text("Chat")`);
      await p.waitForSelector(`${tile('atlas-main')} .c-chat`);
      await p.click(`${tile('atlas-main')} .wall-view button:has-text("Terminal")`);
      await p.waitForSelector(`${tile('atlas-main')} .xterm-rows`);
      // the same chat as a tab beside the Wall: one terminal; the tile says where it is and takes it back
      await p.click('.row-agent:has-text("ledger-perf")', { button: 'right' });
      await p.click('.context-menu .cm-item:has-text("Open to the Side")');
      await p.waitForSelector('.group.split .tab.active:has-text("ledger-perf")');
      await p.waitForSelector(`${tile('ledger-perf')} .term-elsewhere`);
      expect((await p.locator('.xterm-screen').count()) >= 2, 'no terminal in the tab');
      await p.click(`${tile('ledger-perf')} .term-elsewhere button:has-text("Show Here")`);
      await p.waitForSelector(`${tile('ledger-perf')} .xterm-rows`);
      await p.waitForSelector('.group-body .tab-pane .term-elsewhere');
      // closing the tab: the tile keeps its terminal, connected
      await p.click('.tab:has-text("ledger-perf") .tab-close');
      await p.waitForSelector('.tab:has-text("ledger-perf")', { state: 'detached' });
      await p.waitForSelector(`${tile('ledger-perf')} .xterm-rows`);
      expect((await p.locator(`${tile('ledger-perf')} .term-elsewhere`).count()) === 0, 'the tile still says its terminal is elsewhere');
      expect((await p.locator(`${tile('ledger-perf')} .term-overlay`).count()) === 0, 'the tile lost its connection with the tab');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: a chat on the Wall in front raises no toast when it finishes, only its tile\'s Finished mark, which goes once it has the focus; behind the Map it does toast', async () => {
    const { ctx, p } = await wallPage();
    try {
      await p.click('.ab-wall');
      await fill(p, 'Working in Northwind');
      await p.evaluate(() => globalThis.__orbitFixtureFinish('atlas-main'));
      await p.waitForSelector(`${tile('atlas-main')} .wall-flag.done:has-text("Finished")`);
      await p.waitForTimeout(400);
      expect((await p.locator('.toast:has-text("atlas-main finished")').count()) === 0, 'a toast for a chat on screen');
      await p.click(`${tile('atlas-main')} .xterm-screen`);
      await p.waitForSelector(`${tile('atlas-main')} .wall-flag.done`, { state: 'detached' });
      await p.click('.ab-map');
      await p.waitForSelector('.tab.active:has-text("Map")');
      await p.evaluate(() => globalThis.__orbitFixtureFinish('query-helper'));
      await p.waitForSelector('.toast:has-text("query-helper finished")');
    } finally {
      await ctx.close();
    }
  });

  await check('Wall: a small window shows fewer columns and scrolls, a narrow one a single column; the phone has no Wall', async () => {
    const { ctx, p } = await wallPage({ viewport: { width: 1000, height: 640 } });
    try {
      await p.click('.ab-wall');
      await fill(p, 'Running in Northwind');
      const g = await p.locator('.wall-grid').evaluate((el) => ({ cols: getComputedStyle(el).gridTemplateColumns.split(' ').length, scroll: el.scrollHeight > el.clientHeight + 10 }));
      expect(g.cols === 2 && g.scroll, `small window: ${JSON.stringify(g)}`);
      await p.setViewportSize({ width: 390, height: 800 });
      await p.waitForSelector('.app.narrow');
      await p.waitForTimeout(300);
      const n = await p.locator('.wall-grid').evaluate((el) => ({ cols: getComputedStyle(el).gridTemplateColumns.split(' ').length, scroll: el.scrollHeight > el.clientHeight + 10, over: document.documentElement.scrollWidth - innerWidth }));
      expect(n.cols === 1 && n.scroll && n.over <= 0, `narrow window: ${JSON.stringify(n)}`);
    } finally {
      await ctx.close();
    }
    const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
    try {
      const m = await phone.newPage();
      await m.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await m.waitForSelector('.app.mobile .m-home');
      expect((await m.locator('.wall, .ab-wall').count()) === 0, 'a Wall on the phone');
    } finally {
      await phone.close();
    }
  });

  // ---------------------------------------------------------------- Board: a whiteboard tab
  for (const scheme of ['dark', 'light']) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
    const b = await ctx.newPage();
    b.on('pageerror', (e) => errors.push(e.message));
    b.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    try {
      await b.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await b.waitForSelector('.activity-bar');
      await b.click('.ab-space[data-space="research"]');
      await check(`Board (${scheme}): the activity bar opens the Board tab on the Space's newest board; the drawing is inverted only in the dark theme`, async () => {
        await b.click('.ab-board');
        await b.waitForSelector('.board-canvas .board-ink g[data-id]');
        expect((await b.inputValue('.board-title')) === 'Voice latency', `title: ${await b.inputValue('.board-title')}`);
        expect((await b.locator('.board-place').innerText()) === 'Research › voice-agents', `place: ${await b.locator('.board-place').innerText()}`);
        expect((await b.locator('.tab:has-text("Board")').count()) === 1, 'no Board tab');
        expect((await b.locator('.board-ink g[data-id]').count()) > 20, 'the demo drawing is not drawn');
        const filter = await b.locator('.board-ink').evaluate((el) => getComputedStyle(el).filter);
        expect(scheme === 'dark' ? /invert/.test(filter) : filter === 'none', `ink filter in ${scheme}: ${filter}`);
      });
      if (scheme === 'light') {
        const ui = await b.locator('.board-ui').boundingBox();
        const at = (x, y) => [ui.x + x, ui.y + y];
        const lastScene = () => b.evaluate(() => globalThis.__orbitFixtureBoards('GET', '/api/boards/mfvoicefx').scene.elements.filter((e) => !e.isDeleted)); // the board as saved
        await check('Board: a box (drag), its label (Enter, typed), a sticky (S, click, typed) and an arrow between them; saved as Excalidraw elements, the arrow bound at both ends', async () => {
          await b.mouse.click(...at(900, 520)); // the canvas takes the keys
          await b.keyboard.press('KeyR');
          await b.mouse.move(...at(200, 600));
          await b.mouse.down();
          await b.mouse.move(...at(300, 660), { steps: 3 });
          await b.mouse.move(...at(380, 700), { steps: 3 });
          await b.mouse.up();
          await b.keyboard.press('Enter');
          await b.waitForSelector('.board-text-edit');
          await b.keyboard.type('Interviews');
          await b.keyboard.press('Escape');
          await b.keyboard.press('KeyS');
          await b.mouse.click(...at(760, 650));
          await b.waitForSelector('.board-text-edit');
          await b.keyboard.type('Users drop at setup');
          await b.keyboard.press('Escape');
          await b.keyboard.press('KeyA');
          await b.mouse.move(...at(290, 650));
          await b.mouse.down();
          await b.mouse.move(...at(500, 650), { steps: 4 });
          await b.mouse.move(...at(740, 650), { steps: 4 });
          await b.mouse.up();
          await b.waitForTimeout(1200);
          const els = await lastScene();
          const box = els.find((e) => e.type === 'rectangle' && els.some((t) => t.containerId === e.id && t.originalText === 'Interviews'));
          const sticky = els.find((e) => e.customData?.real === 'sticky' && els.some((t) => t.containerId === e.id && t.originalText === 'Users drop at setup'));
          const arrow = box && sticky && els.find((e) => e.type === 'arrow' && e.startBinding?.elementId === box.id && e.endBinding?.elementId === sticky.id);
          expect(box && sticky, `box ${!!box}, sticky ${!!sticky} in ${els.length} saved elements`);
          expect(arrow, 'no arrow bound from the box to the sticky');
          expect(box.boundElements.some((x) => x.id === arrow.id) && sticky.boundElements.some((x) => x.id === arrow.id), 'the shapes do not list the arrow');
        });
        await check('Board: moving the box drags the bound arrow\'s end with it; ⌘Z puts it back, ⇧⌘Z again', async () => {
          const isBox = (els) => (e) => e.type === 'rectangle' && els.some((t) => t.containerId === e.id && t.originalText === 'Interviews');
          const was = await lastScene();
          const start = was.find(isBox(was));
          const arrows = () => b.evaluate(() => document.querySelectorAll('.board-ink g[data-id] path').length);
          const n = await arrows();
          await b.click('.board-tool[aria-label="Select"]');
          await b.mouse.move(...at(230, 690));
          await b.mouse.down();
          await b.mouse.move(...at(230, 600), { steps: 3 });
          await b.mouse.move(...at(230, 540), { steps: 3 });
          await b.mouse.up();
          await b.waitForTimeout(1000);
          const els = await lastScene();
          const box = els.find(isBox(els));
          const arrow = els.find((e) => e.type === 'arrow' && e.startBinding?.elementId === box?.id);
          expect(box && arrow && box.y < start.y - 50, `the box did not move up: ${start?.y} → ${box?.y}`);
          expect(Math.abs(arrow.y - (box.y + box.height / 2)) < 40, `the arrow did not follow: arrow y ${arrow.y}, box middle ${box.y + box.height / 2}`);
          await b.keyboard.press('Meta+KeyZ');
          await b.waitForTimeout(1000);
          const back = (await lastScene()).find((e) => e.id === box.id);
          expect(back.y > box.y + 50, `⌘Z did not move the box back: ${back.y} vs ${box.y}`);
          await b.keyboard.press('Meta+Shift+KeyZ');
          await b.waitForTimeout(1000);
          expect(Math.abs((await lastScene()).find((e) => e.id === box.id).y - box.y) < 1, '⇧⌘Z did not redo the move');
          expect((await arrows()) === n, 'an arrow was lost on the way');
        });
        await check('Board: Add to Chat puts its picture (uploaded) and the path of its words into a chat\'s input, beside the board; Save as Note makes an AJournal note with the picture and the words', async () => {
          await b.keyboard.press('Escape');
          await b.click('.board-act:has-text("Add to Chat")');
          await b.waitForSelector('.quick-pick');
          await b.keyboard.press('Enter');
          await b.waitForSelector('.toast-title:has-text("Board added to")', { timeout: 8000 });
          const calls = await b.evaluate(() => globalThis.__orbitFixtureCalls || []);
          expect(calls.some((c) => c === 'POST /api/uploads'), 'the picture was not uploaded');
          expect((await b.locator('.group').count()) === 2 && (await b.locator('.tab.active:has-text("Board"), .group .tab:has-text("Board")').count()) >= 1, 'the chat did not open beside the board');
          await b.click('.board-act:has-text("Save as Note")');
          await b.waitForSelector('.toast-title:has-text("Saved to AJournal")', { timeout: 8000 });
          const reqs = await b.evaluate(() => globalThis.__orbitFixtureRequests || []);
          const note = reqs.filter((r) => r.method === 'POST' && r.path === '/api/notes').pop();
          expect(note && note.body.title === 'Voice latency' && /Interviews/.test(note.body.text) && /Users drop at setup/.test(note.body.text) && note.body.spaceId === 'research', `note: ${JSON.stringify(note?.body).slice(0, 200)}`);
          expect(reqs.some((r) => r.method === 'POST' && /^\/api\/notes\/[^/]+\/files$/.test(r.path) && r.body?.type === 'image/png'), 'the note has no picture');
          expect(reqs.some((r) => r.method === 'PUT' && /\/api\/boards\/[^/]+\/image$/.test(r.path)), 'the board picture for agents was not kept');
        });
        await check('Board: New Board from the boards menu: empty, with a hint; its title renames it', async () => {
          await b.click('.board-list-btn');
          await b.click('.context-menu .cm-item:has-text("New Board")');
          await b.waitForFunction(() => document.querySelector('.board-title')?.value === 'Untitled board');
          await b.waitForSelector('.board-hint');
          await b.click('.board-title');
          await b.keyboard.press('Meta+KeyA');
          await b.keyboard.type('Pricing ideas');
          await b.keyboard.press('Enter');
          await b.waitForTimeout(300);
          const reqs = await b.evaluate(() => globalThis.__orbitFixtureRequests || []);
          expect(reqs.some((r) => r.method === 'PATCH' && r.body?.title === 'Pricing ideas'), 'the title was not saved');
          await b.click('.board-list-btn');
          const items = await b.locator('.context-menu .cm-item').allInnerTexts();
          expect(items.some((x) => x.includes('Pricing ideas')) && items.some((x) => x.includes('Voice latency')) && items.some((x) => x.includes('Atlas retro')), `menu: ${items.join(' | ')}`);
          await b.keyboard.press('Escape');
        });
      }
    } finally {
      await ctx.close();
    }
  }
  // Board: the keyboard is the canvas's as soon as the board is opened, and never taken from a field.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const b = await ctx.newPage();
    b.on('pageerror', (e) => errors.push(e.message));
    const tool = () => b.evaluate(() => document.querySelector('.board-tool[aria-pressed="true"]')?.getAttribute('aria-label'));
    const count = () => b.locator('.board-ink g[data-id]').count();
    try {
      await b.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await b.waitForSelector('.activity-bar');
      await b.click('.ab-space[data-space="research"]');
      await check('Board: R, O and S are tools right after the board opens, with no click on the canvas first; also after a button of the board and after another tab', async () => {
        await b.click('.ab-board');
        await b.waitForSelector('.board-canvas .board-ink g[data-id]');
        await b.waitForTimeout(100);
        const got = [];
        for (const [key, name] of [['KeyR', 'Rectangle'], ['KeyO', 'Ellipse'], ['KeyS', 'Sticky note']]) {
          await b.keyboard.press(key);
          if ((await tool()) !== name) got.push(`${key} → ${await tool()}`);
        }
        await b.keyboard.press('Escape');
        await b.click('.board-zoom .icon-btn[aria-label="Zoom out"]');
        await b.keyboard.press('KeyR');
        if ((await tool()) !== 'Rectangle') got.push(`R after Zoom out → ${await tool()}`);
        await b.keyboard.press('Escape');
        await b.click('.ab-map');
        await b.waitForTimeout(200);
        await b.click('.tab:has-text("Board")');
        await b.waitForTimeout(100);
        await b.keyboard.press('KeyO');
        if ((await tool()) !== 'Ellipse') got.push(`O after another tab → ${await tool()}`);
        await b.keyboard.press('Escape');
        expect(!got.length, got.join('; '));
      });
      await check('Board: letters typed in a field (the title, the palette, a sticky) stay text: no tool changes, nothing is drawn or deleted', async () => {
        const before = await count();
        await b.keyboard.press('KeyV');
        await b.click('.board-title');
        await b.keyboard.press('Meta+KeyA');
        await b.keyboard.type('rose');
        expect((await b.inputValue('.board-title')) === 'rose' && (await tool()) === 'Select', `title: ${await b.inputValue('.board-title')}, tool: ${await tool()}`);
        await b.keyboard.press('Enter');
        await b.keyboard.press('Meta+KeyK');
        await b.waitForSelector('.palette input');
        await b.keyboard.type('rose');
        await b.keyboard.press('Backspace');
        expect((await b.inputValue('.palette input')) === 'ros' && (await tool()) === 'Select', `palette: ${await b.inputValue('.palette input')}, tool: ${await tool()}`);
        await b.keyboard.press('Escape');
        expect((await count()) === before, `elements: ${before} → ${await count()}`);
        await b.waitForTimeout(100);
        await b.keyboard.press('KeyR');
        expect((await tool()) === 'Rectangle', `R after the palette closed → ${await tool()}`);
        const ui = await b.locator('.board-ui').boundingBox();
        await b.keyboard.press('KeyS');
        await b.mouse.click(ui.x + 800, ui.y + 700);
        await b.waitForSelector('.board-text-edit');
        await b.keyboard.type('rose');
        expect((await b.inputValue('.board-text-edit')) === 'rose' && (await count()) <= before + 2, `sticky: ${await b.inputValue('.board-text-edit')}, elements: ${before} → ${await count()}`);
        await b.keyboard.press('Escape');
      });
    } finally {
      await ctx.close();
    }
  }
  // Board in two tabs at once. The fixture world is per page, so each page's saves are passed on to the other's world,
  // as the server passes them on.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const tabs = [await ctx.newPage(), await ctx.newPage()];
    const [p1, p2] = tabs;
    const BOARD = '/api/boards/mfvoicefx';
    const ids = (p) => p.evaluate(() => [...document.querySelectorAll('.board-ink g[data-id]')].map((g) => g.dataset.id));
    const stored = (p) => p.evaluate((path) => globalThis.__orbitFixtureBoards('GET', path).scene.elements.filter((e) => !e.isDeleted), BOARD);
    const ask = (p, body) => p.evaluate(([path, x]) => globalThis.__orbitFixtureBoards('PATCH', path, x), [BOARD, body]);
    const passed = new Map(tabs.map((p) => [p, 0]));
    const pass = async () => {
      for (const [p, other] of [[p1, p2], [p2, p1]]) {
        const all = await p.evaluate((path) => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && r.path === path).map((r) => r.body), BOARD);
        for (const body of all.slice(passed.get(p))) await ask(other, body);
        passed.set(p, all.length);
      }
    };
    const settled = async () => {
      for (let i = 0; i < 8; i++) {
        await wait(250);
        await pass();
      }
    };
    const box = async (p, x, y, key = 'KeyR') => {
      const ui = await p.locator('.board-ui').boundingBox();
      await p.keyboard.press(key);
      await p.mouse.move(ui.x + x, ui.y + y);
      await p.mouse.down();
      await p.mouse.move(ui.x + x + 40, ui.y + y + 30, { steps: 2 });
      await p.mouse.move(ui.x + x + 90, ui.y + y + 60, { steps: 2 });
      await p.mouse.up();
    };
    try {
      for (const p of tabs) {
        p.on('pageerror', (e) => errors.push(e.message));
        await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
        await p.waitForSelector('.activity-bar');
        if (p === p2) {
          // the same board in both worlds, made of the same elements
          const mine = await stored(p1);
          const other = await stored(p2);
          await ask(p2, { elements: [...other.map((e) => ({ ...e, isDeleted: true, version: e.version + 1 })), ...mine] });
        }
        await p.click('.ab-space[data-space="research"]');
        await p.click('.ab-board');
        await p.waitForSelector('.board-canvas .board-ink g[data-id]');
        await p.mouse.click(1200, 820); // the canvas has the keys
      }
      const start = new Set(await ids(p1));
      let one;
      let two;
      await check('Board in two tabs: both draw at the same time, and each has both shapes a moment later, with no reload; so has the saved board', async () => {
        expect((await ids(p2)).length === start.size, `the two tabs start apart: ${start.size} and ${(await ids(p2)).length}`);
        await Promise.all([box(p1, 120, 620), box(p2, 320, 620, 'KeyO')]);
        one = (await ids(p1)).find((id) => !start.has(id));
        two = (await ids(p2)).find((id) => !start.has(id));
        expect(one && two && one !== two, `drawn: ${one}, ${two}`);
        await settled();
        const has = await Promise.all(tabs.map(ids));
        const saved = (await Promise.all(tabs.map(stored))).map((l) => l.map((e) => e.id));
        const lacks = [...has.map((l, i) => [`tab ${i + 1}`, l]), ...saved.map((l, i) => [`board ${i + 1}`, l])].filter(([, l]) => !l.includes(one) || !l.includes(two) || l.length !== start.size + 2);
        expect(!lacks.length, `missing in: ${lacks.map(([n, l]) => `${n} (first ${l.includes(one)}, second ${l.includes(two)}, ${l.length} of ${start.size + 2})`).join('; ')}`);
      });
      await check('Board in two tabs: ⌘Z takes back this tab\'s own last change and leaves the other\'s; ⇧⌘Z brings it back', async () => {
        await box(p2, 520, 620);
        await settled();
        const three = (await ids(p2)).find((id) => !start.has(id) && id !== one && id !== two);
        expect((await ids(p1)).includes(three), 'the third shape did not reach the first tab');
        await p1.keyboard.press('Meta+KeyZ');
        await settled();
        for (const p of tabs) {
          const l = await ids(p);
          expect(!l.includes(one) && l.includes(two) && l.includes(three), `after ⌘Z tab ${tabs.indexOf(p) + 1}: own ${l.includes(one)}, theirs ${l.includes(two)} ${l.includes(three)}`);
        }
        await p1.keyboard.press('Meta+Shift+KeyZ');
        await settled();
        for (const p of tabs) expect((await ids(p)).includes(one) && (await ids(p)).length === start.size + 3, `after ⇧⌘Z tab ${tabs.indexOf(p) + 1}: ${(await ids(p)).length} of ${start.size + 3}`);
      });
      await check('Board: a sticky an agent adds (orbit sticky) during a drag shows up, and what the person was drawing stays', async () => {
        const ui = await p1.locator('.board-ui').boundingBox();
        const before = new Set(await ids(p1));
        await p1.keyboard.press('KeyR');
        await p1.mouse.move(ui.x + 120, ui.y + 720);
        await p1.mouse.down();
        await p1.mouse.move(ui.x + 160, ui.y + 740, { steps: 2 });
        const at = { angle: 0, strokeColor: '#1e1e1e', isDeleted: false, version: 1, opacity: 100, strokeWidth: 1, strokeStyle: 'solid', groupIds: [] };
        await ask(p1, { by: 'agent', elements: [
          { ...at, id: 'agentnote', type: 'rectangle', x: 900, y: 0, width: 180, height: 110, backgroundColor: '#a5d8ff', versionNonce: 11, customData: { real: 'sticky', by: 'agent' } },
          { ...at, id: 'agenttext', type: 'text', x: 910, y: 40, width: 160, height: 22, backgroundColor: 'transparent', versionNonce: 12, text: 'Ask five users', originalText: 'Ask five users', fontSize: 18, fontFamily: 5, lineHeight: 1.25, textAlign: 'center', verticalAlign: 'middle', containerId: 'agentnote' },
        ] });
        await p1.mouse.move(ui.x + 220, ui.y + 780, { steps: 3 });
        await p1.mouse.up();
        const now = await ids(p1);
        const drawn = now.find((id) => !before.has(id) && !id.startsWith('agent'));
        expect(drawn && now.includes('agentnote'), `on the page: drawn ${!!drawn}, sticky ${now.includes('agentnote')}`);
        await settled();
        const saved = (await stored(p1)).map((e) => e.id);
        expect(saved.includes(drawn) && saved.includes('agentnote') && saved.includes('agenttext'), `saved: drawn ${saved.includes(drawn)}, sticky ${saved.includes('agentnote')}`);
        await p1.keyboard.press('Meta+KeyZ');
        await settled();
        const left = await ids(p1);
        expect(!left.includes(drawn) && left.includes('agentnote'), `after ⌘Z: drawn ${left.includes(drawn)}, sticky ${left.includes('agentnote')}`);
      });
    } finally {
      await ctx.close();
    }
  }
  // Board in Real for Windows: its keys and its words.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
      window.chrome = { ...(window.chrome || {}), webview: { postMessage: () => {} } };
    });
    const b = await ctx.newPage();
    b.on('pageerror', (e) => errors.push(e.message));
    try {
      await b.goto(`http://127.0.0.1:${PORT}/?fixtures=1&host=windows`);
      await b.waitForSelector('.activity-bar');
      await b.click('.ab-space[data-space="research"]');
      await b.click('.ab-board');
      await b.waitForSelector('.board-canvas .board-ink g[data-id]');
      await check('Board on Windows: tooltips, menus and hints say Ctrl+, Shift+, Delete and File Explorer; no ⌘, ⇧, ⌫, Finder or Mac', async () => {
        const said = () => b.evaluate(() => [...document.querySelectorAll('.board, .board *, .context-menu *')].flatMap((e) => [e.getAttribute('title'), e.getAttribute('aria-label'), e.getAttribute('placeholder'), ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data)]).filter(Boolean));
        const all = [...(await said())];
        const ui = await b.locator('.board-ui').boundingBox();
        await b.mouse.click(ui.x + 1000, ui.y + 700);
        await b.keyboard.press('Control+KeyA');
        await b.waitForSelector('.board-props');
        all.push(...(await said()));
        await b.locator('.board-ink g[data-id]').first().click({ button: 'right', force: true });
        await b.waitForSelector('.context-menu');
        all.push(...(await said()));
        await b.keyboard.press('Escape');
        await b.mouse.click(ui.x + 1000, ui.y + 700, { button: 'right' });
        await b.waitForSelector('.context-menu');
        all.push(...(await said()));
        await b.keyboard.press('Escape');
        await b.click('.board-head .icon-btn[aria-label="More"]');
        await b.waitForSelector('.context-menu');
        all.push(...(await said()));
        await b.keyboard.press('Escape');
        await b.click('.board-list-btn');
        await b.click('.context-menu .cm-item:has-text("New Board")');
        await b.waitForSelector('.board-hint');
        all.push(...(await said()));
        const mac = [...new Set(all)].filter((t) => /[⌘⇧⌥⌫]|Finder|\bMac\b/.test(t));
        expect(!mac.length, mac.join(' | '));
        expect(all.some((t) => t.includes('Ctrl+V')) && all.some((t) => t.includes('Shift+1')) && all.some((t) => t === 'Show in File Explorer'), `Ctrl+V ${all.some((t) => t.includes('Ctrl+V'))}, Shift+1 ${all.some((t) => t.includes('Shift+1'))}, File Explorer ${all.some((t) => t === 'Show in File Explorer')}`);
      });
    } finally {
      await ctx.close();
    }
  }
  // Board: what is drawn just before a reload (⌘R) or a closed window is kept, though saves wait for a pause in the edits.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const b = await ctx.newPage();
    b.on('pageerror', (e) => errors.push(e.message));
    try {
      const open = async () => {
        await b.waitForSelector('.activity-bar');
        await b.click('.ab-space[data-space="research"]');
        await b.click('.ab-board');
        await b.waitForSelector('.board-canvas .board-ink g[data-id]');
      };
      const ids = () => b.evaluate(() => [...document.querySelectorAll('.board-ink g[data-id]')].map((g) => g.dataset.id));
      const three = async () => {
        const ui = await b.locator('.board-ui').boundingBox();
        const before = new Set(await ids());
        await b.mouse.click(ui.x + 900, ui.y + 600); // the canvas takes the keys
        for (const x of [150, 330, 510]) {
          await b.keyboard.press('KeyR');
          await b.mouse.click(ui.x + x, ui.y + 620);
        }
        return (await ids()).filter((id) => !before.has(id));
      };
      await b.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await open();
      await check('Board: three shapes, then ⌘R at once: the board comes back with them', async () => {
        const added = await three();
        expect(added.length === 3, `drawn: ${added.length} of 3`);
        await b.reload();
        await open();
        const now = new Set(await ids());
        expect(added.every((id) => now.has(id)), `after the reload ${added.filter((id) => now.has(id)).length} of 3 shapes are there`);
      });
      await check('Board: leaving the page (pagehide) saves the drawing at once, not after the pause', async () => {
        await b.waitForTimeout(1000); // the save of the restored drawing is done
        const added = await three();
        await b.evaluate(() => window.dispatchEvent(new Event('pagehide')));
        await b.waitForTimeout(150);
        const saved = await b.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && /^\/api\/boards\/[^/]+$/.test(r.path) && r.body?.elements).pop()?.body.elements.map((e) => e.id) || []);
        expect(added.length === 3 && added.every((id) => saved.includes(id)), `saved at once: ${added.filter((id) => saved.includes(id)).length} of 3`);
      });
      await check('Board: Real quits (⌘Q gives the page no pagehide): orbitApp.saveAll saves the last change, then answers', async () => {
        await b.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await b.waitForTimeout(400);
        const added = await three();
        const answer = await b.evaluate(() => (window.orbitApp?.saveAll ? window.orbitApp.saveAll() : 'no saveAll'));
        const saved = await b.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.method === 'PATCH' && /^\/api\/boards\/[^/]+$/.test(r.path) && r.body?.elements).pop()?.body.elements.map((e) => e.id) || []);
        expect(answer?.saved >= 1 && answer.failed === 0, `answer: ${JSON.stringify(answer)}`);
        expect(added.length === 3 && added.every((id) => saved.includes(id)), `saved before the answer: ${added.filter((id) => saved.includes(id)).length} of 3`);
      });
    } finally {
      await ctx.close();
    }
  }
  // Board with a big picture (a 7 MB screenshot): it goes to the server once; the saves after it carry only the
  // elements; the copy kept on leaving the page fits in localStorage; nothing goes out then that a reload would cut.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const b = await ctx.newPage();
    b.on('pageerror', (e) => errors.push(e.message));
    try {
      await b.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
      await b.waitForSelector('.activity-bar');
      await b.click('.ab-space[data-space="research"]');
      await b.click('.ab-board');
      await b.waitForSelector('.board-canvas .board-ink g[data-id]');
      const boardReqs = () => b.evaluate(() => (globalThis.__orbitFixtureRequests || []).filter((r) => r.path.startsWith('/api/boards/')));
      await check('Board: a pasted 7 MB picture goes to the server once (POST …/files); the saves after it carry only the elements', async () => {
        const size = await b.evaluate(async () => {
          const side = 1500;
          const c = Object.assign(document.createElement('canvas'), { width: side, height: side });
          const g = c.getContext('2d');
          const d = g.createImageData(side, side);
          for (let i = 0; i < d.data.length; i += 4) {
            d.data[i] = Math.random() * 255;
            d.data[i + 1] = Math.random() * 255;
            d.data[i + 2] = Math.random() * 255;
            d.data[i + 3] = 255;
          }
          g.putImageData(d, 0, 0);
          const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
          const dt = new DataTransfer();
          dt.items.add(new File([blob], 'screenshot.png', { type: 'image/png' }));
          const keys = document.querySelector('.board-keys');
          keys.focus();
          keys.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
          return blob.size;
        });
        await b.waitForSelector('.board-ink g[data-id] image', { timeout: 10000 });
        await b.waitForTimeout(1500); // the save after the paste
        const reqs = await boardReqs();
        const uploads = reqs.filter((r) => r.method === 'POST' && r.path.endsWith('/files'));
        const patches = reqs.filter((r) => r.method === 'PATCH' && r.body?.elements);
        const heavy = patches.filter((r) => JSON.stringify(r.body).length > 100000);
        expect(size > 4e6, `the picture is only ${size} bytes`);
        expect(uploads.length === 1 && Object.values(uploads[0].body.files || {}).some((f) => f.dataURL?.length > 4e6), `uploads: ${uploads.length}`);
        expect(patches.length >= 1 && heavy.length === 0, `${heavy.length} of ${patches.length} saves carry the picture (${heavy.map((r) => JSON.stringify(r.body).length).join(', ')} chars)`);
      });
      let sentOnLeave = null;
      await check('Board: leaving the page with that picture: the copy kept in localStorage has the new shapes (it fits: no picture in it)', async () => {
        const ui = await b.locator('.board-ui').boundingBox();
        const before = new Set(await b.evaluate(() => [...document.querySelectorAll('.board-ink g[data-id]')].map((g) => g.dataset.id)));
        await b.mouse.click(ui.x + 1000, ui.y + 650);
        for (const y of [80, 160, 240]) {
          await b.keyboard.press('KeyR');
          await b.mouse.click(ui.x + 1000, ui.y + y);
        }
        const added = (await b.evaluate(() => [...document.querySelectorAll('.board-ink g[data-id]')].map((g) => g.dataset.id))).filter((id) => !before.has(id));
        const n = (await boardReqs()).length;
        // the copy as it is the moment the page goes (it is dropped once the save arrives)
        const draft = await b.evaluate(() => {
          window.dispatchEvent(new Event('pagehide'));
          const k = Object.keys(localStorage).find((x) => x.startsWith('orbit.boardDraft.'));
          return k ? JSON.parse(localStorage.getItem(k)) : null;
        });
        await b.waitForTimeout(150);
        sentOnLeave = (await boardReqs()).slice(n);
        const kept = draft?.changes?.map((c) => c.el.id) || [];
        expect(added.length === 3 && added.every((id) => kept.includes(id)), `the copy has ${added.filter((id) => kept.includes(id)).length} of ${added.length} new shapes (${draft ? 'a copy' : 'no copy'})`);
        expect(JSON.stringify(draft).length < 100000, `the copy is ${JSON.stringify(draft).length} chars`);
      });
      await check('Board: on pagehide nothing goes out that the reload would cut (WebKit: "access control checks"): the save goes with keepalive', async () => {
        const sent = sentOnLeave || [];
        expect(sent.length >= 1 && sent.every((r) => r.keepalive === true), `sent on pagehide: ${sent.map((r) => `${r.method} ${r.path} keepalive=${r.keepalive} ${JSON.stringify(r.body).length} chars`).join('; ') || 'nothing'}`);
      });
    } finally {
      await ctx.close();
    }
  }
  // Every window over the page keeps the keyboard, whatever Tab would do in the engine (Real.app's is WebKit). Last: it
  // takes a minute or two, and the chats of the shared page change by themselves meanwhile.
  {
    const help = (p) => press(p, '.titlebar .help-btn');
    const toChat = async (p) => {
      const seg = p.locator('.m-seg-btn:has-text("Chat")'); // where a chat opens in Terminal
      if (await seg.count()) await seg.click();
    };
    const back = async (p, to) => { // a chat's Back goes to its Space first, or right to Home
      for (let i = 0; i < 2 && !(await p.locator(to).count()); i++) {
        await p.click('.m-top .m-back[aria-label="Back"]');
        await p.waitForSelector(`${to}, .m-project-row`);
      }
    };
    const windows = [
      ['New Space', command('new space', 'New Space…'), '.ns-dialog'],
      ['New Space from "+"', async (p) => {
        await p.click('.ab-add'); // by the mouse: it leaves the keyboard where it is
        const item = p.locator('.cm-item:has-text("New Space…")'); // where "+" opens a menu
        if (await item.count()) await item.click();
      }, '.ns-dialog'],
      ['Space Settings', command('northwind settings', 'Northwind Settings'), '.ns-dialog'],
      ['Remove Space (a question)', command('remove northwind', 'Remove Northwind…'), '[role="alertdialog"]'],
      ['Trust This Folder', async (p) => {
        await p.click('.ab-space[data-space="personal"]');
        await p.keyboard.press('Meta+n');
        await p.locator('.new-form select').first().selectOption('blog');
        await press(p, '.new-form .btn.primary');
      }, '[role="alertdialog"]', { back: '.new-form' }],
      ["Claude Code's warning about Full Access", async (p) => {
        await p.evaluate(() => globalThis.__orbitFixtureAccepted(false));
        await p.click('.ab-space[data-space="personal"]'); // signed in to Claude
        await p.keyboard.press('Meta+n');
        await p.locator('.new-form .nf-project').selectOption('');
        await p.locator('.new-form .nf-permissions').selectOption('full');
        await press(p, '.new-form .btn.primary');
      }, '.modal.accept', { back: '.new-form' }],
      ['Tidy Up Chats', command('tidy up chats', 'Tidy Up Chats…'), '.td-review'],
      ['Open a Space Beside', command('space beside', 'Open a Space Beside…'), '.quick-pick'],
      ['the palette', (p) => p.keyboard.press('Meta+k'), '.palette', { keys: false }],
      ['Accounts', async (p) => {
        await press(p, '.space-menu-btn');
        await press(p, '.cm-item:has-text("Accounts…")');
      }, '.acct-dialog'],
      ['Add Account (sign-in)', command('add account', 'Add'), '.sign-in'],
      ['Rename Chat', chatMenu('Rename…'), '.modal[aria-labelledby="rename-title"]'],
      ['Branch Chat', chatMenu('Branch…'), '.modal[aria-labelledby="rename-title"]'],
      ['the guide', help, '.guide-modal'],
      ['the demo', async (p) => {
        await help(p);
        await press(p, '.guide-modal .guide-demo');
      }, '.demo-player', { back: '.guide-modal' }],
      ['Send Feedback', command('send feedback', 'Send Feedback…'), '.modal.feedback'],
      ["What's New", async (p) => {
        await p.evaluate(() => window.orbitApp.updateState({ current: '0.3.0', canInstall: true, announce: false, phase: 'available', version: '9.9.0',
          notesUrl: 'https://github.example/r/v9.9.0', notes: '### New\n\n- **Home.** The Spaces as cards.' }));
        await p.waitForSelector('.toast');
        await press(p, '.toast .btn:has-text("What\'s new")');
      }, '.whats-new'],
      ['a new feature', (p) => p.evaluate(() => window.__orbitOpenIntro({ id: 'x', title: 'A feature', text: 'One sentence.', image: '../icon.svg', button: 'Try It' })), '.modal.intro'],
      ['a note\'s picture', async (p) => {
        await p.keyboard.press('Meta+KeyJ');
        await p.click('.journal-panel button[aria-label="New Note"]');
        const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
        await p.locator('.jn-sheet input[type="file"]').first().setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
        await p.waitForSelector('.jn-att-img-open');
        await press(p, '.jn-att-img-open');
      }, '.jn-viewer', { back: '.jn-sheet' }],
      ['phone with a keyboard: Go to Chat', (p) => p.keyboard.press('Meta+k'), '.m-switcher', { phone: true, keys: false }], // ⌘K closes it
      ['phone with a keyboard: New Space', async (p) => {
        await back(p, '.m-new-space');
        await p.click('.m-new-space');
      }, '.m-create', { phone: true }],
      ['phone with a keyboard: New Chat', async (p) => {
        await back(p, '.m-project-row, .m-compose');
        if (await p.locator('.m-compose').count()) return p.click('.m-compose');
        await p.click('.m-project-row:has-text("design-system")'); // no chats: folded until tapped
        await p.click('.m-compose');
      }, '.m-new-chat', { phone: true }],
      ['phone with a keyboard: a note', async (p) => {
        await back(p, '.m-journal-btn');
        await p.click('.m-journal-btn');
        await p.locator('.m-journal button[aria-label="New Note"]').first().click();
      }, '.jn-sheet', { phone: true, goTo: true }],
      ['phone with a keyboard: a chat\'s Notes', async (p) => {
        await toChat(p);
        await p.click('.c-notes');
      }, '.jn-picker', { phone: true, goTo: true }],
      ['phone with a keyboard: a Markdown file', async (p) => {
        await toChat(p);
        await p.click('.c-md a.file-link:text-is("README.md")');
        await p.waitForSelector('.fv-md');
      }, '.fv', { phone: true, goTo: true }],
      ['phone with a keyboard: an HTML file', async (p) => {
        await toChat(p);
        await p.click('.c-md a.file-link:text-is("View report")');
        await p.frameLocator('.fv iframe').locator('h1').waitFor();
      }, '.fv', { phone: true, goTo: true }],
      ['mobile layout, narrow: New Chat', (p) => p.keyboard.press('Meta+n'), '.m-new-chat', { narrow: true }],
      ['mobile layout, narrow: New Space', async (p) => {
        await p.click('.s-list-btn');
        await p.click('.m-new-space');
        const item = p.locator('.cm-item:has-text("New Space…")');
        if (await item.count()) await item.click();
      }, '.ns-dialog', { narrow: true }],
      ['mobile layout, narrow: a Markdown file', async (p) => {
        await p.click('.s-seg-btn:has-text("Chat")');
        await p.click('.c-md a.file-link:text-is("README.md")');
        await p.waitForSelector('.fv-md');
      }, '.fv', { narrow: true, closes: true }],
    ];
    // Share from Here… and the question about unsaved files after Close: where the build has them.
    const p = await browser.newPage();
    await p.goto(`http://127.0.0.1:${PORT}/?fixtures=1`);
    await p.locator('.row-agent').first().click({ button: 'right' });
    if (await p.locator('.cm-item:has-text("Share from Here…")').count()) windows.push(['Share Chat', chatMenu('Share from Here…'), '.share-chat', { ring: false }]); // its own Tab (ShareChat.jsx) shows none in WebKit
    await p.keyboard.press('Escape');
    const close = (x) => press(x, '.sw-close');
    await close(p);
    if (await p.waitForSelector('.need-dialog', { timeout: 1500 }).catch(() => null)) windows.push(['Close with unsaved files', close, '.need-dialog']);
    await p.close();
    // Sharing (?people=…, off otherwise)
    for (const [name, who, open] of [['Share Chat', 'maya', chatMenu('Share…')], ['Share Chat, the first time', 'first', chatMenu('Share…')], ['Open Invitation', 'maya', command('open invitation', 'Open Invitation…')]]) {
      await check(`${name}, sharing: the window takes the keyboard, Tab and Shift+Tab stay in it, Esc gives it back (WebKit, Chromium)`, () => keepsKeyboard(`http://127.0.0.1:${PORT}/?fixtures=1&people=${who}`, open, '.modal.sh', {}));
    }
    for (const [name, open, box, o] of windows) {
      await check(`${name}: the window takes the keyboard, Tab and Shift+Tab stay in it, Esc gives it back (WebKit, Chromium)`, () => keepsKeyboard(`http://127.0.0.1:${PORT}/?fixtures=1`, open, box, o));
    }
    await check('tabs: what is typed right after ⌘1–9, ⇧⌘[, ⇧⌘] or ⌘W goes to the tab it shows, on a busy page too (WebKit, Chromium)', () => typesAfterTabKeys(`http://127.0.0.1:${PORT}/?fixtures=1`));
    await check('phone with a keyboard: ⌘K over a note being written or a file: the chat picked in Go to Chat shows, the note keeps its words (WebKit, Chromium)', () => picksOverNote(`http://127.0.0.1:${PORT}/?fixtures=1`));
  }

} finally {
  await closeEngines();
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(results.join('\n'));
if (errors.length) console.log('Console errors:\n' + errors.join('\n'));
plan.saveTimes();
const failed = results.filter((r) => r.startsWith('FAIL'));
const passed = results.length - failed.length;
console.log(`\nweb smoke${plan.label ? ` (${plan.label})` : ''}: ${passed}/${results.length} passed`);
if (failed.length) console.log(`failed:\n${failed.join('\n')}`);
if (process.env.GITHUB_ACTIONS) for (const f of failed) console.log(`::error title=web smoke${plan.label ? ` ${plan.label}` : ''}::${f.replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
if (plan.label.includes('SMOKE_ONLY') && !results.length) console.log('no check has these words in its name');
process.exit(failed.length || errors.length || !results.length ? 1 : 0);
