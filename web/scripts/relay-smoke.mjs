// The phone web app through the relay, in a browser: the relay build (relay/build.mjs), a local stand-in relay that
// serves it (server/test/dev-relay.mjs), a Real server with a scratch ORBIT_HOME, and an emulated iPhone.
// Nothing touches the user's own server or sessions. Run: npm run relay-smoke (builds the relay app first)
import { chromium, devices } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.dirname(root);
const PORT = Number(process.env.RELAY_SMOKE_PORT) || 47807; // the scratch Real server
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-relay-smoke-'));
const results = [];
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function check(name, fn) {
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (e) {
    results.push(`FAIL ${name}: ${e.message.split('\n')[0]}`);
  }
  console.log(results[results.length - 1]);
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const api = async (method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};

if (!process.env.RELAY_SMOKE_NO_BUILD) execFileSync(process.execPath, [path.join(repo, 'relay', 'build.mjs')], { stdio: 'ignore' });
const { startDevRelay } = await import(path.join(repo, 'server', 'test', 'dev-relay.mjs'));
const relay = await startDevRelay({ staticDir: path.join(repo, 'relay', 'public') });

const home = path.join(TMP, 'orbit');
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false } }));
fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));
// Not ORBIT_PARENT_PID: run from a terminal inside Real, the test server would watch that Real.app and stop with it.
const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
const server = spawn(process.execPath, ['index.js'], {
  cwd: path.join(repo, 'server'),
  stdio: 'ignore',
  env: { ...env, ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'), ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url },
});
for (let i = 0; i < 60; i++) {
  try {
    if ((await api('GET', '/api/health')).ok) break;
  } catch {}
  await sleep(250);
}

const browser = await chromium.launch();
const iphone = devices['iPhone 15'];
// navigator.standalone: false = Safari tab, true = opened from the Home Screen
async function phone(standalone) {
  const ctx = await browser.newContext({ ...iphone, colorScheme: 'dark' });
  if (standalone !== undefined) await ctx.addInitScript((v) => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => v, configurable: true }), standalone);
  const pg = await ctx.newPage();
  const direct = []; // API calls that went to the relay's origin in the clear (there must be none)
  pg.on('request', (r) => {
    const u = new URL(r.url());
    if (/^\/(api|ws)\//.test(u.pathname)) direct.push(u.pathname);
  });
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { ctx, pg, direct };
}
const pairLink = async () => {
  for (let i = 0; i < 40; i++) {
    const r = await api('GET', '/api/relay');
    if (r.status === 'online' && r.pair?.link) return r.pair.link;
    await sleep(150);
  }
  throw new Error('the Mac did not get online at the relay');
};

try {
  await api('POST', '/api/relay', { enabled: true });
  const link = await pairLink();
  let installUrl = null;

  await check('relay app without a pairing: "Pair with your Mac", nothing else loads', async () => {
    const { ctx, pg, direct } = await phone();
    await pg.goto(`${relay.url}/`);
    await pg.waitForSelector('.pair-screen h1:has-text("Pair with your Mac")');
    await pg.waitForSelector('.pair-screen :text("+ → Connect iPhone…")');
    expect(direct.length === 0, `direct calls: ${direct.join()}`);
    await ctx.close();
  });

  await check('iPhone Safari after the QR scan: Add to Home Screen; the offer moves into the address it will start from', async () => {
    const { ctx, pg } = await phone(false);
    await pg.goto(link);
    await pg.waitForSelector('.pair-screen h1:has-text("Add Real to your Home Screen")');
    const u = new URL(pg.url());
    expect(u.search.startsWith('?pair=v1.') && !u.hash, `address: ${u.pathname}${u.search.slice(0, 16)}… hash=${u.hash.slice(0, 8)}`);
    expect(!(await pg.evaluate(() => localStorage.getItem('real.relay'))), 'Safari paired itself and spent the one-time secret');
    const mf = await (await fetch(`${relay.url}/manifest.webmanifest`)).json();
    expect(!('start_url' in mf), 'the relay manifest has a start_url (the Home Screen app would lose the offer)');
    installUrl = pg.url();
    await ctx.close();
  });

  let app = null;
  await check('the Home Screen app pairs by itself and shows the chats, all through the encrypted session', async () => {
    app = await phone(true);
    await app.pg.goto(installUrl);
    await app.pg.waitForSelector('.app.mobile', { timeout: 15000 });
    const saved = await app.pg.evaluate(() => JSON.parse(localStorage.getItem('real.relay') || 'null'));
    expect(saved?.token?.length === 43 && saved.hostId, 'no pairing stored');
    expect(app.direct.length === 0, `direct calls: ${app.direct.join()}`);
    const devs = (await api('GET', '/api/relay')).devices;
    expect(devs.length === 1 && devs[0].label === 'iPhone' && devs[0].online, JSON.stringify(devs));
  });

  await check('the app starts again from the same address: uses its token, the spent offer is ignored', async () => {
    await app.pg.reload();
    await app.pg.waitForSelector('.app.mobile', { timeout: 15000 });
    expect(!(await app.pg.locator('.pair-error').count()), 'an error shows');
    expect((await api('GET', '/api/relay')).devices.length === 1, 'a second device was paired');
  });

  await check('the link to the Mac drops: a banner while it reconnects, gone when it is back', async () => {
    relay.kickHost(new URL(link).hash.split('.')[1]);
    await app.pg.waitForSelector('.relay-banner', { timeout: 5000 });
    await app.pg.waitForSelector('.relay-banner', { state: 'detached', timeout: 15000 });
  });

  // The whole way, with a real server and a real reload: what was added is in the note, without Back.
  const noteFiles = async (pg, open, ready) => {
    const found = async (text) => (await api('GET', '/api/notes')).notes.filter((n) => n.text === text);
    const names = (n) => n.attachments.map((f) => f.kind).join();
    const text = `The rack, front side (${ready})`;
    await open();
    await pg.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
    await pg.keyboard.type(text);
    await pg.evaluate(async (b64) => {
      const dt = new DataTransfer();
      dt.items.add(new File([await (await fetch(`data:image/png;base64,${b64}`)).blob()], 'image.png', { type: 'image/png' }));
      document.querySelector('.jn-sheet .jn-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==');
    const answer = await pg.evaluate(() => window.orbitApp.saveAll());
    await pg.reload();
    await pg.waitForSelector(ready);
    const [note, twin] = await found(text);
    expect(answer.failed === 0 && note && !twin && names(note) === 'image', `⌘V, saveAll, reload: ${JSON.stringify(answer)}, ${note ? names(note) || 'no picture' : 'no note'}${twin ? ', two notes' : ''}`);
    // the saved note: a file attached, and no word to the page before it goes
    await pg.waitForTimeout(500);
    await pg.evaluate((id) => window.orbitApp.openNote(id), note.id);
    await pg.waitForSelector('.jn-sheet .jn-att-img');
    await pg.locator('.jn-sheet input[type="file"]').last().setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await pg.waitForSelector('.jn-sheet a.jn-file-name:has-text("plan.pdf")');
    await pg.reload();
    await pg.waitForSelector(ready);
    await pg.waitForTimeout(700);
    const [again] = await found(text);
    expect(names(again) === 'image,file', `a saved note, a file, reload: ${names(again)}`);
  };
  await check('a picture pasted into a new note and a file attached to a saved one are there after a reload, without Back (the computer\'s page)', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1370, height: 900 } });
    const pg = await ctx.newPage();
    pg.setDefaultTimeout(8000);
    pg.on('pageerror', (e) => errors.push(e.message));
    await pg.goto(`http://127.0.0.1:${PORT}/`);
    await pg.waitForSelector('.app');
    await noteFiles(pg, async () => {
      await pg.click('.ab-journal'); // not ⌘J: CI runs this on Linux
      await pg.click('.journal-panel button[aria-label="New Note"]');
    }, '.app');
    const [note] = (await api('GET', '/api/notes')).notes;
    await pg.evaluate((id) => window.orbitApp.openNote(id), note.id);
    await pg.waitForFunction(() => document.querySelector('.jn-sheet .jn-att-img img')?.naturalWidth === 1);
    await ctx.close();
  });
  // a first start's list lies over New Note on the phone: closed whenever it comes
  await app.pg.addLocatorHandler(app.pg.locator('.gs-close'), (close) => close.click());
  await check('the same on the phone, through the relay', () => noteFiles(app.pg, async () => {
    await app.pg.locator('.m-journal-btn, [data-tab="journal"]').first().click();
    await app.pg.locator('.m-journal button[aria-label="New Note"]').first().click();
  }, '.app.mobile'));

  await check('"Use it in Safari instead": a Safari tab pairs itself with a fresh code', async () => {
    const fresh = (await api('POST', '/api/relay/pair')).pair.link;
    const { ctx, pg } = await phone(false);
    await pg.goto(fresh);
    await pg.click('button:has-text("Use it in Safari instead")');
    await pg.waitForSelector('.app.mobile', { timeout: 15000 });
    expect(!new URL(pg.url()).search.includes('pair='), `the offer stayed in the address: ${pg.url().slice(0, 60)}`);
    expect((await api('GET', '/api/relay')).devices.length === 2, 'not two devices');
    await ctx.close();
  });

  await check('Remove on the Mac: the phone is cut off and asked to scan again', async () => {
    const devs = (await api('GET', '/api/relay')).devices;
    const iphoneDev = devs.find((d) => d.online) || devs[0];
    await api('DELETE', `/api/relay/devices/${iphoneDev.id}`);
    await app.pg.waitForSelector('.pair-screen .pair-error:has-text("removed on the Mac")', { timeout: 10000 });
    expect(!(await app.pg.evaluate(() => localStorage.getItem('real.relay'))), 'the pairing was kept');
  });
} finally {
  await browser.close();
  // the server writes its state as it stops: remove its folder once it is gone
  const gone = server.exitCode !== null ? Promise.resolve() : new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await gone;
  await relay.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

const real = errors.filter((e) => !/Failed to load resource|WebSocket connection/.test(e));
if (real.length) results.push(`FAIL page errors: ${real.slice(0, 3).join(' | ')}`);
const failed = results.filter((r) => r.startsWith('FAIL'));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
