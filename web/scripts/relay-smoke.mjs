// The phone web app through the relay, in a browser: the relay build (relay/build.mjs), a local stand-in relay that
// serves it (server/test/dev-relay.mjs), a Real server with a scratch ORBIT_HOME, and an emulated iPhone and Android phone.
// Nothing touches the user's own server or sessions. Run: npm run relay-smoke (builds the relay app first)
import { chromium, devices } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.dirname(root);
// Free now, by the system's word. A fixed number is not: Linux gives 32768-60999 to outgoing connections, the browser's too,
// and a server cannot listen where one of them is.
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const PORT = Number(process.env.RELAY_SMOKE_PORT) || (await freePort()); // the scratch Real server
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-relay-smoke-'));
const results = [];
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// RELAY_SMOKE_ONLY=<words>: only the checks whose name has them (the Android ones stand alone; the others follow each other)
const only = (process.env.RELAY_SMOKE_ONLY || '').toLowerCase();
const shots = process.env.RELAY_SMOKE_SHOTS; // a folder: a picture of the last page of a failed check
let last = null;
async function check(name, fn) {
  if (only && !name.toLowerCase().includes(only)) return;
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (e) {
    results.push(`FAIL ${name}: ${e.message.split('\n').slice(0, 4).join(' ')}`);
    if (shots) await last?.screenshot({ path: path.join(shots, `${name.replace(/\W+/g, '-').slice(0, 40)}.png`) }).catch(() => {});
  }
  console.log(results[results.length - 1]);
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const api = (method, p, body) => apiOf(PORT, method, p, body);
const apiOf = async (port, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};

if (!process.env.RELAY_SMOKE_NO_BUILD) execFileSync(process.execPath, [path.join(repo, 'relay', 'build.mjs')], { stdio: 'ignore' });
const { startDevRelay } = await import(path.join(repo, 'server', 'test', 'dev-relay.mjs'));
// a stand-in Android app for the relay's Digital Asset Links (Real for Android, android/)
const ANDROID_APP = 'dev.example.real=aa:bb:cc';
const relay = await startDevRelay({ staticDir: path.join(repo, 'relay', 'public'), androidApps: ANDROID_APP });

// Not ORBIT_PARENT_PID: run from a terminal inside Real, the test server would watch that Real.app and stop with it.
const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
const servers = [];
async function startServer(name, port) {
  // Only our own: something else on the port (a `vite preview` passes /api on to the installed Real) would be switched on
  // at the relay and paired with instead of the scratch server.
  if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) throw new Error(`port ${port} is taken: stop what runs there, or set RELAY_SMOKE_PORT`);
  const home = path.join(TMP, name);
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port, activeDays: 1, remote: { enabled: false } }));
  fs.writeFileSync(path.join(TMP, `${name}.json`), JSON.stringify({ contexts: {} }));
  const server = spawn(process.execPath, ['index.js'], {
    cwd: path.join(repo, 'server'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, `${name}.json`), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url },
  });
  servers.push(server);
  let said = ''; // its last words, for the message when it does not come up
  for (const out of [server.stdout, server.stderr]) out.on('data', (d) => { said = (said + d).slice(-1000); });
  for (const until = Date.now() + 30000; Date.now() < until; await sleep(100)) {
    if (server.exitCode !== null || server.signalCode) throw new Error(`the server "${name}" stopped at its start: ${said.trim().replace(/\n/g, ' | ')}`);
    if (await apiOf(port, 'GET', '/api/health').then((h) => h.ok, () => false)) return;
  }
  server.kill();
  throw new Error(`the server "${name}" did not answer in 30 s: ${said.trim().replace(/\n/g, ' | ')}`);
}
await startServer('orbit', PORT);

const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); // a microphone that beeps
const iphone = devices['iPhone 15'];
// navigator.standalone: false = Safari tab, true = opened from the Home Screen. device: the phone to emulate.
async function phone(standalone, device = iphone) {
  const ctx = await browser.newContext({ ...device, colorScheme: 'dark' });
  if (standalone !== undefined) await ctx.addInitScript((v) => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => v, configurable: true }), standalone);
  const pg = (last = await ctx.newPage());
  pg.setDefaultTimeout(8000);
  const direct = []; // API calls that went to the relay's origin in the clear (there must be none)
  pg.on('request', (r) => {
    const u = new URL(r.url());
    if (/^\/(api|ws)\//.test(u.pathname)) direct.push(u.pathname);
  });
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { ctx, pg, direct };
}
const pairLink = async (port = PORT) => {
  for (let i = 0; i < 40; i++) {
    const r = await apiOf(port, 'GET', '/api/relay');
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
    await pg.waitForSelector('.pair-screen :text("+ → Connect Phone…")');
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
  await app?.pg.addLocatorHandler(app.pg.locator('.gs-close'), (close) => close.click());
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

  // Android: Chrome (and Real for Android, which is Chrome in a Trusted Web Activity) shares one storage, so the QR
  // link pairs right there; no Add to Home Screen step, and Web Push works in it.
  await check('Android Chrome after the QR scan: pairs at once, says "Android" on the Mac, offers notifications', async () => {
    const fresh = (await api('POST', '/api/relay/pair')).pair.link;
    const { ctx, pg, direct } = await phone(undefined, devices['Pixel 7']);
    // the headless shell answers "denied" to every page; a phone's Chrome says "default" until asked
    await ctx.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default', configurable: true }));
    await pg.goto(fresh);
    await pg.waitForSelector('.app.mobile', { timeout: 15000 });
    expect(!new URL(pg.url()).hash.includes('pair='), `the offer stayed in the address: ${pg.url().slice(0, 60)}`);
    expect(direct.length === 0, `direct calls: ${direct.join()}`);
    const devs = (await api('GET', '/api/relay')).devices;
    expect(devs.some((d) => d.label === 'Android' && d.online), JSON.stringify(devs));
    await pg.waitForSelector('.m-notify');
    const st = await pg.locator('.m-notify').getAttribute('data-state');
    expect(st === 'off' && (await pg.locator('.m-notify button:has-text("Turn on")').count()) === 1, `notifications: ${st}`);
    await ctx.close();
  });

  // A link opened while the page is open changes only the part after #: Android brings Real for Android to the front, and
  // nothing loads anew.
  const openLink = (pg, link) => pg.evaluate((url) => { location.href = url; }, link);
  const newLink = async (port = PORT) => (await apiOf(port, 'POST', '/api/relay/pair')).pair.link;
  await check('a pairing link opened in the page that is already open pairs it, also after a wrong start', async () => {
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await pg.goto(`${relay.url}/`);
    await pg.click('.pair-about');
    await pg.waitForSelector('.m-about');
    const used = await newLink();
    const good = await newLink(); // a new code: the one before is no good any more
    await openLink(pg, used);
    await pg.waitForSelector('.pair-error');
    expect(!(await pg.locator('.m-about').count()), 'About Real stayed over the pairing');
    await openLink(pg, good);
    await pg.waitForSelector('.app.mobile');
    expect(!pg.url().includes('pair='), `the offer stayed in the address: ${pg.url().slice(0, 60)}`);
    // the same computer's next code changes nothing
    await openLink(pg, await newLink());
    await pg.waitForFunction(() => !location.hash);
    expect(!(await pg.locator('.modal').count()) && (await pg.locator('.app.mobile').count()) === 1, 'it asked, or paired again');
    await ctx.close();
    // from the demo too
    const demo = await phone(undefined, devices['Pixel 7']);
    await demo.pg.goto(`${relay.url}/`);
    await demo.pg.click('.pair-screen button:has-text("Try the Demo")');
    await demo.pg.waitForSelector('.app.mobile .demo-bar');
    await openLink(demo.pg, await newLink());
    await demo.pg.waitForSelector('.app.mobile:not(:has(.demo-bar))');
    expect(await demo.pg.evaluate(() => !!localStorage.getItem('real.relay')), 'not paired from the demo');
    await demo.ctx.close();
  });

  const OTHER = await freePort();
  await check('a link of another computer: it asks first, open or not; Cancel changes nothing, a used code leads back, Pair keeps the draft for its own computer', async () => {
    await startServer('other', OTHER);
    await apiOf(OTHER, 'POST', '/api/relay', { enabled: true });
    await pairLink(OTHER);
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await pg.addLocatorHandler(pg.locator('.gs-close'), (x) => x.click());
    await pg.goto(await newLink());
    await pg.waitForSelector('.app.mobile');
    const host = () => pg.evaluate(() => JSON.parse(localStorage.getItem('real.relay')).hostId);
    const devicesOf = async (port) => (await apiOf(port, 'GET', '/api/relay')).devices.length;
    const notes = async (port) => (await apiOf(port, 'GET', '/api/notes')).notes.map((n) => n.text);
    const first = await host();
    // a note being written, which has not left the phone
    await pg.click('[data-tab="journal"]');
    await pg.locator('.m-journal button[aria-label="New Note"]').first().click();
    await pg.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
    await pg.keyboard.type('For the first computer');
    await openLink(pg, await newLink(OTHER));
    await pg.waitForSelector('.modal:has-text("Pair with the other computer?")');
    if (shots) {
      for (const colorScheme of ['dark', 'light']) {
        await pg.emulateMedia({ colorScheme });
        await pg.waitForTimeout(400);
        await pg.screenshot({ path: path.join(shots, `pair-other-${colorScheme}.png`) });
      }
    }
    await pg.click('.modal button:has-text("Cancel")');
    expect((await host()) === first && (await devicesOf(OTHER)) === 0, 'Cancel paired it');
    expect((await pg.locator('.jn-sheet .jn-text').inputValue()) === 'For the first computer', 'the note is gone after Cancel');
    await pg.reload(); // the address asks nothing again
    await pg.waitForSelector('.app.mobile');
    expect(!(await pg.locator('.modal').count()), 'asked again after a reload');
    // from a closed app the link loads the page: it asks there too
    const used = await newLink(OTHER);
    const good = await newLink(OTHER);
    await pg.goto('about:blank');
    await pg.goto(used);
    await pg.waitForSelector('.modal:has-text("Pair with the other computer?")');
    expect((await host()) === first, 'replaced without asking');
    await pg.click('.modal button:text-is("Pair")');
    await pg.waitForSelector('.pair-error');
    expect((await host()) === first, 'a used code cost the pairing');
    if (shots) await pg.screenshot({ path: path.join(shots, 'pair-other-used.png') });
    await pg.click('.pair-screen button:has-text("Back to")');
    await pg.waitForSelector('.app.mobile');
    await openLink(pg, good);
    await pg.click('.modal button:text-is("Pair")');
    await pg.waitForFunction((h) => JSON.parse(localStorage.getItem('real.relay')).hostId !== h, first);
    await pg.waitForSelector('.app.mobile');
    expect((await devicesOf(OTHER)) === 1, 'not paired with the other computer');
    // allowed to send now: the note waits for its own computer and is saved there
    await pg.evaluate(() => localStorage.setItem('real.aiConsent', '2'));
    await pg.reload();
    await pg.waitForSelector('.app.mobile');
    await pg.waitForTimeout(1500);
    expect(!(await notes(OTHER)).length, `the note went to the other computer: ${await notes(OTHER)}`);
    await openLink(pg, await newLink());
    await pg.click('.modal button:text-is("Pair")');
    await pg.waitForSelector('.toast:has-text("The note you were writing was saved")');
    expect((await notes(PORT)).includes('For the first computer') && !(await notes(OTHER)).length, 'the note did not reach its computer');
    await ctx.close();
  });

  // Turned on its side, a phone is as wide as a small window: the other layout, with the note's editor made anew. (A page
  // that goes away can change its layout for a moment too.)
  await check('the phone turned while a note is written that has not left it: the words stay in the note and on the phone, there and back', async () => {
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await pg.addLocatorHandler(pg.locator('.gs-close'), (x) => x.click());
    await pg.goto(await newLink());
    await pg.waitForSelector('.app.mobile');
    await pg.click('[data-tab="journal"]');
    await pg.locator('.m-journal button[aria-label="New Note"]').first().click();
    await pg.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
    await pg.keyboard.type('Written upright');
    const kept = () => pg.evaluate(() => Object.entries(localStorage).filter(([k]) => k.includes('noteDraft')).map(([, v]) => JSON.parse(v).text).join());
    const { width, height } = devices['Pixel 7'].viewport;
    for (const [size, app] of [[{ width: 900, height: width }, '.app:not(.mobile)'], [{ width, height }, '.app.mobile']]) {
      await pg.setViewportSize(size);
      await pg.waitForSelector(`${app} .jn-text`);
      await pg.waitForTimeout(900); // longer than the autosave, which must not clear the copy
      const words = await pg.locator('.jn-text').inputValue();
      expect(words === 'Written upright' && (await kept()) === 'Written upright', `${app}: in the note "${words}", on the phone "${await kept()}"`);
    }
    // allowed to send: one note, with what was added after the turn
    await pg.locator('.jn-text').click();
    await pg.keyboard.press('End');
    await pg.keyboard.type(', and after');
    await pg.click('.jn-sheet .jn-m-done');
    await pg.click('.m-consent button:has-text("Allow")');
    await pg.waitForSelector('.jn-sheet', { state: 'detached' });
    const made = (await api('GET', '/api/notes')).notes.filter((n) => n.text.startsWith('Written upright')).map((n) => n.text);
    expect(made.join('|') === 'Written upright, and after', `on the computer: ${JSON.stringify(made)}`);
    expect((await kept()) === '', `the copy stayed on the phone: ${await kept()}`);
    await ctx.close();
  });

  // The phone ends a page without a word (memory, a swipe), and a slow one loses what is written as it goes: every
  // letter is on the device as it is typed.
  await check('a page killed right after the last letter of a note: the next start has all of it and saves it', async () => {
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await pg.addLocatorHandler(pg.locator('.gs-close'), (x) => x.click());
    await pg.goto(await newLink());
    await pg.waitForSelector('.app.mobile');
    await pg.click('[data-tab="journal"]');
    await pg.locator('.m-journal button[aria-label="New Note"]').first().click();
    await pg.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
    await pg.keyboard.type('Killed at the last letter');
    const cdp = await ctx.newCDPSession(pg);
    const crashed = pg.waitForEvent('crash');
    cdp.send('Page.crash').catch(() => {});
    await crashed;
    const next = (last = await ctx.newPage());
    await next.goto(`${relay.url}/icon.svg`); // the storage before Real starts
    const kept = await next.evaluate(() => Object.entries(localStorage).filter(([k]) => k.includes('noteDraft')).map(([, v]) => JSON.parse(v).text));
    expect(kept.join() === 'Killed at the last letter', `kept on the phone: ${JSON.stringify(kept)}`);
    await next.evaluate(() => localStorage.setItem('real.aiConsent', '2'));
    await next.goto(`${relay.url}/`);
    await next.waitForSelector('.toast:has-text("The note you were writing was saved")', { timeout: 15000 });
    expect((await api('GET', '/api/notes')).notes.some((n) => n.text === 'Killed at the last letter'), 'not saved at the next start');
    await ctx.close();
  });

  // Notes that cannot be sent yet wait on the phone, each on its own, for their own computer.
  const newNote = async (pg, text) => {
    await pg.locator('button[aria-label="New Note"]:visible').first().click();
    await pg.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
    const was = await pg.locator('.jn-sheet .jn-text').inputValue();
    expect(was === '', `New Note opened with "${was}"`);
    await pg.keyboard.type(text);
  };
  const addFile = (pg, name) => pg.locator('.jn-sheet input[type="file"]').last().setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
  const record = async (pg) => {
    await pg.locator('.jn-sheet button[aria-label="Record Voice"]').click();
    await pg.waitForTimeout(1200);
  };
  const keptWords = (pg) => pg.evaluate(() => Object.entries(localStorage).filter(([k]) => k.includes('noteDraft')).map(([, v]) => JSON.parse(v).text).sort());
  const notesOn = async (port) => (await apiOf(port, 'GET', '/api/notes')).notes.map((n) => ({ text: n.text, files: n.attachments.map((f) => (f.kind === 'file' ? f.name : f.kind)).sort().join() }));
  const until = async (what, fn) => {
    for (let i = 0; i < 60; i++) {
      if (await fn()) return;
      await sleep(200);
    }
    throw new Error(`never: ${what}`);
  };
  await check('several notes that may not be sent yet, on two computers: a new one opens empty and replaces none, each goes to its own computer once allowed, with its file and recording', async () => {
    const third = await freePort();
    await startServer('third', third);
    await apiOf(third, 'POST', '/api/relay', { enabled: true });
    await pairLink(third);
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await ctx.grantPermissions(['microphone'], { origin: relay.url });
    await pg.addLocatorHandler(pg.locator('.gs-close'), (x) => x.click());
    const again = async () => { // the app closed and opened: the way out of a note that cannot be sent
      await pg.reload();
      await pg.waitForSelector('.app.mobile');
      await pg.click('[data-tab="journal"]');
    };
    const go = async (link) => {
      await openLink(pg, link);
      await pg.click('.modal button:text-is("Pair")');
      await pg.waitForFunction((h) => JSON.parse(localStorage.getItem('real.relay')).hostId === h, new URL(link).hash.split('.')[1]);
      await pg.waitForSelector('.app.mobile');
      await pg.click('[data-tab="journal"]');
    };
    await pg.goto(await newLink());
    await pg.waitForSelector('.app.mobile');
    await pg.click('[data-tab="journal"]');
    await newNote(pg, 'Waits one');
    await again();
    await newNote(pg, 'Waits two');
    await addFile(pg, 'two.txt');
    if (await pg.locator('.m-consent').count()) await pg.click('.m-consent button:has-text("Not Now")');
    await again();
    await newNote(pg, 'Waits three');
    await record(pg);
    await again();
    expect((await keptWords(pg)).join() === 'Waits one,Waits three,Waits two', `kept: ${await keptWords(pg)}`);
    // the other computer: a note of its own, then allowed there
    await go(await newLink(third));
    await newNote(pg, 'Only for the third');
    await pg.click('.jn-sheet .jn-m-done');
    await pg.click('.m-consent button:has-text("Allow")');
    await pg.waitForSelector('.jn-sheet', { state: 'detached' });
    await again();
    await pg.waitForTimeout(1500);
    const there = await notesOn(third);
    expect(there.length === 1 && there[0].text === 'Only for the third' && !there[0].files, `on the third computer: ${JSON.stringify(there)}`);
    expect((await keptWords(pg)).length === 3, `left on the phone: ${await keptWords(pg)}`);
    // back: all of them, once each, with what was in them
    await go(await newLink());
    const mine = async () => (await notesOn(PORT)).filter((n) => n.text.startsWith('Waits') || !n.text).sort((x, y) => (x.text < y.text ? -1 : 1));
    await until('the notes on their computer', async () => (await mine()).length >= 3 && (await mine()).every((n) => n.text === 'Waits one' || n.files)).catch(async (e) => {
      throw new Error(`${e.message}: ${JSON.stringify(await mine())}`);
    });
    const got = await mine();
    expect(JSON.stringify(got.map((n) => `${n.text}:${n.files}`)) === '["Waits one:","Waits three:audio","Waits two:two.txt"]', JSON.stringify(got));
    expect(!(await keptWords(pg)).length, `copies stayed on the phone: ${await keptWords(pg)}`);
    expect((await notesOn(third)).length === 1, 'something went to the third computer');
    await ctx.close();
  });

  await check('the computer is out of reach: notes closed meanwhile wait, with a file and a recording, and go when it is back, without a restart; an edit that waits is there when its note is opened again', async () => {
    const { ctx, pg } = await phone(undefined, { ...devices['Pixel 7'], viewport: { width: 1100, height: 800 }, isMobile: false }); // the wide layout: a note can be left for another
    await ctx.grantPermissions(['microphone'], { origin: relay.url });
    await ctx.addInitScript(() => localStorage.setItem('real.aiConsent', '2'));
    await pg.addLocatorHandler(pg.locator('.gs-close'), (x) => x.click());
    await pg.clock.install();
    await api('POST', '/api/notes', { text: 'Edited while away' });
    await pg.goto(await newLink());
    await pg.waitForSelector('.app:not(.mobile)');
    const panel = async (open) => {
      await pg.click('.ab-journal');
      await pg.waitForSelector('.journal-panel', { state: open ? 'visible' : 'detached' });
    };
    await panel(true);
    await api('POST', '/api/relay', { enabled: false });
    await pg.waitForSelector('.relay-banner');
    await newNote(pg, 'Away one');
    await addFile(pg, 'away.txt');
    await panel(false);
    await panel(true);
    await newNote(pg, 'Away two');
    await record(pg);
    await panel(false);
    await panel(true);
    const openEdited = async () => {
      const row = pg.locator('.journal-panel .jn-entry[data-note]:has-text("Edited while away")').first();
      if (!(await row.isVisible())) await pg.click('.journal-panel .jh-row:has-text("Unsorted")');
      await row.click();
      await pg.waitForSelector('.jn-sheet .jn-text');
    };
    await openEdited();
    await pg.locator('.jn-sheet .jn-text').click();
    await pg.keyboard.press('End');
    await pg.keyboard.type(', twice');
    await panel(false);
    await pg.clock.fastForward(50000); // the calls that waited for the computer give up
    await sleep(500);
    await pg.clock.fastForward(50000);
    await sleep(500);
    expect((await keptWords(pg)).join() === 'Away one,Away two,Edited while away, twice', `kept: ${await keptWords(pg)}`);
    await panel(true);
    if (!(await pg.locator('.jn-sheet').count())) await openEdited(); // the panel comes back with the note it had
    const words = await pg.locator('.jn-sheet .jn-text').inputValue();
    expect(words === 'Edited while away, twice', `the edit that waits: "${words}"`);
    await api('POST', '/api/relay', { enabled: true });
    const mine = async () => (await notesOn(PORT)).filter((n) => /away|^$/i.test(n.text)).map((n) => `${n.text}:${n.files}`).sort();
    const want = '["Away one:away.txt","Away two:audio","Edited while away, twice:"]';
    for (let i = 0; i < 100 && JSON.stringify(await mine()) !== want; i++) await sleep(200);
    expect(JSON.stringify(await mine()) === want, `on the computer: ${JSON.stringify(await mine())}`);
    await until('the copies gone', async () => !(await keptWords(pg)).length);
    await until('the warnings gone', async () => !(await pg.locator('.toast:has-text("not in the note yet"), .toast:has-text("not saved yet")').count()));
    await ctx.close();
  });

  // Notifications were turned on with another computer: this one must hear of the phone, with a subscription of its key.
  await check('notifications already on, then paired with this computer: it gets a subscription made with its own key', async () => {
    const before = await api('GET', '/api/push');
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await ctx.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true });
      const make = (key, name) => ({
        endpoint: `https://push.example/${name}`, options: { applicationServerKey: new Uint8Array(key).buffer },
        unsubscribe: async () => ((window.sub = null), true),
        toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'p', auth: 'a' } }; },
      });
      window.sub = make([1, 2, 3], 'old');
      PushManager.prototype.getSubscription = async () => window.sub;
      PushManager.prototype.subscribe = async (o) => (window.sub = make(o.applicationServerKey, 'new'));
    });
    await pg.goto((await api('POST', '/api/relay/pair')).pair.link);
    await pg.waitForSelector('.m-notify[data-state="on"]', { timeout: 15000 });
    expect((await pg.evaluate(() => window.sub.endpoint)).endsWith('/new'), 'kept the subscription of the other computer');
    const after = await api('GET', '/api/push');
    expect(after.subscriptions === before.subscriptions + 1, `subscriptions: ${before.subscriptions} → ${after.subscriptions}`);
    await ctx.close();
  });

  // The pairing screen on Android: the camera (a stand-in detector reads the link), Paste Link, About, the demo.
  await check('Android without a pairing: Scan QR Code pairs, a wrong link says so, About Real has the privacy policy and AI Services', async () => {
    const fresh = (await api('POST', '/api/relay/pair')).pair.link;
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await ctx.addInitScript((link) => {
      window.BarcodeDetector = class { detect() { return Promise.resolve([{ rawValue: link }]); } };
      navigator.mediaDevices.getUserMedia = async () => document.createElement('canvas').captureStream();
      HTMLMediaElement.prototype.play = async () => {};
      navigator.clipboard.readText = async () => 'https://example.com/not-a-code';
    }, fresh);
    await pg.goto(`${relay.url}/`);
    await pg.click('.pair-screen button:has-text("Paste Link")');
    await pg.waitForSelector('.pair-error:has-text("That isn’t a Real pairing code.")');
    await pg.click('.pair-about');
    await pg.waitForSelector('.m-about a[href="https://real-agents.dev/privacy/"]');
    await pg.click('.m-about .m-about-row:has-text("AI Services")');
    expect(!(await pg.locator('.m-about .m-switch').isChecked()), 'sending is allowed before it was asked');
    await pg.keyboard.press('Escape');
    await pg.click('.m-about .m-switcher-cancel:has-text("Done")');
    await pg.click('.pair-screen button:has-text("Scan QR Code")');
    await pg.waitForSelector('.app.mobile', { timeout: 15000 });
    await ctx.close();
  });

  await check('Try the Demo: the sample chats without a computer, nothing is asked or sent, and the way back', async () => {
    const { ctx, pg, direct } = await phone(undefined, devices['Pixel 7']);
    await pg.goto(`${relay.url}/`);
    await pg.click('.pair-screen button:has-text("Try the Demo")');
    await pg.waitForSelector('.app.mobile .demo-bar');
    await pg.locator('.m-row').first().click();
    await pg.waitForSelector('.m-composer input');
    await pg.fill('.m-composer input', 'Hello');
    await pg.click('.m-composer .m-send');
    await pg.waitForFunction(() => document.querySelector('.m-composer input').value === '');
    expect(!(await pg.locator('.m-consent').count()), 'the demo asks to send');
    await pg.click('.demo-bar button');
    await pg.waitForSelector('.pair-screen h1:has-text("Pair with your Mac")');
    expect(direct.length === 0, `direct calls: ${direct.join()}`);
    await ctx.close();
  });

  await check('Send to AI Services? on Android: a note waits for Allow, Not Now keeps it on the phone, off again nothing goes; the iPhone page does not ask', async () => {
    const fresh = (await api('POST', '/api/relay/pair')).pair.link;
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await pg.addLocatorHandler(pg.locator('.gs-close'), (x) => x.click());
    await pg.goto(fresh);
    await pg.waitForSelector('.app.mobile', { timeout: 15000 });
    const has = async (text) => (await api('GET', '/api/notes')).notes.some((n) => n.text === text);
    await pg.click('[data-tab="journal"]');
    await pg.locator('.m-journal button[aria-label="New Note"]').first().click();
    await pg.waitForFunction(() => document.activeElement?.matches('.jn-sheet .jn-text'));
    await pg.keyboard.type('Waits for a yes');
    await pg.waitForTimeout(2500); // longer than the autosave
    expect(!(await pg.locator('.m-consent').count()) && !(await has('Waits for a yes')), 'the autosave asked, or sent it');
    await pg.click('.jn-sheet .jn-m-done');
    await pg.click('.m-consent button:has-text("Not Now")');
    await pg.waitForTimeout(500);
    expect(!(await has('Waits for a yes')), 'Not Now sent it');
    expect((await pg.locator('.jn-sheet .jn-text').inputValue()) === 'Waits for a yes', 'the note is lost');
    await pg.click('.jn-sheet .jn-m-done');
    await pg.click('.m-consent button:has-text("Allow")');
    await pg.waitForSelector('.jn-sheet', { state: 'detached' });
    expect(await has('Waits for a yes'), 'Allow did not send it');
    // kept after a restart; taken back in About Real: a new Space is asked for again
    await pg.reload();
    await pg.waitForSelector('.app.mobile');
    await pg.click('[data-tab="spaces"]');
    await pg.click('.m-about-row:has-text("About Real")');
    await pg.click('.m-about .m-about-row:has-text("AI Services"):has-text("Allowed")');
    await pg.click('.m-about .m-switch');
    await pg.click('.m-about .m-switcher-cancel');
    await pg.click('.m-about .m-switcher-cancel');
    await pg.click('.m-new-space');
    await pg.keyboard.type('Acme');
    await pg.click('.m-create-go');
    await pg.click('.m-consent button:has-text("Not Now")');
    await pg.waitForSelector('.m-create-error:has-text("Nothing was sent")');
    expect(!JSON.stringify(await api('GET', '/api/spaces')).includes('Acme'), 'the Space was made');
    await ctx.close();
  });

  await check('the page opens without a network and says so; back online it connects', async () => {
    const fresh = (await api('POST', '/api/relay/pair')).pair.link;
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await pg.goto(fresh);
    await pg.waitForSelector('.app.mobile', { timeout: 15000 });
    await pg.evaluate(() => navigator.serviceWorker.ready);
    await ctx.setOffline(true);
    await pg.reload();
    await pg.waitForSelector('.pair-screen h1:has-text("No internet connection")');
    await ctx.setOffline(false);
    await pg.waitForSelector('.app.mobile', { timeout: 15000 });
    await ctx.close();
  });

  await check('an invitation to Real in a browser: the key leaves the address and the history, the copied link is whole, nothing connects', async () => {
    const link = `${relay.url}/#join=v1.${'D'.repeat(22)}.${'K'.repeat(43)}.${'S'.repeat(22)}`;
    const { ctx, pg } = await phone(undefined, devices['Pixel 7']);
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    const sockets = [];
    pg.on('websocket', (w) => sockets.push(w.url()));
    await pg.goto(link);
    await pg.waitForSelector('h1:has-text("You are invited to Real")');
    expect(!pg.url().includes('join') && !pg.url().includes('SSSS'), pg.url());
    await pg.click('button:has-text("Copy Link")');
    await pg.waitForSelector('button:has-text("Copied")');
    expect((await pg.evaluate(() => navigator.clipboard.readText())) === link, 'another link was copied');
    expect(!(await pg.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).includes('SSSS'), 'the secret is stored');
    await pg.goto(`${relay.url}/privacy-check`);
    await pg.goBack();
    expect(!pg.url().includes('SSSS'), `back: ${pg.url()}`);
    expect(!sockets.length, sockets.join());
    await ctx.close();
  });

  await check('the relay names the Android app in /.well-known/assetlinks.json', async () => {
    const r = await fetch(`${relay.url}/.well-known/assetlinks.json`);
    const links = await r.json();
    expect(r.ok && /application\/json/.test(r.headers.get('content-type')), `status ${r.status} ${r.headers.get('content-type')}`);
    const t = links[0]?.target;
    expect(links.length === 1 && links[0].relation[0] === 'delegate_permission/common.handle_all_urls', JSON.stringify(links));
    expect(t.namespace === 'android_app' && t.package_name === 'dev.example.real' && t.sha256_cert_fingerprints[0] === 'AA:BB:CC', JSON.stringify(t));
  });
} finally {
  await browser.close();
  // a server writes its state as it stops: remove its folder once it is gone
  await Promise.all(servers.map((server) => {
    const gone = server.exitCode !== null || server.signalCode ? Promise.resolve() : new Promise((r) => server.once('exit', r));
    server.kill('SIGTERM');
    return gone;
  }));
  await relay.close();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
}

const real = errors.filter((e) => !/Failed to load resource|WebSocket connection/.test(e));
if (real.length) results.push(`FAIL page errors: ${real.slice(0, 3).join(' | ')}`);
const failed = results.filter((r) => r.startsWith('FAIL'));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
