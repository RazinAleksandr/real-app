#!/usr/bin/env node
// Reach Real through the relay, end to end and offline: a local stand-in relay (test/dev-relay.mjs), a Real server
// with a scratch ORBIT_HOME, and a "phone" running the web app's own client (web/src/relay.js) in Node.
// No Claude sessions are started; nothing touches the user's own server. Run: node test/relay.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { startDevRelay } from './dev-relay.mjs';
import { startFakeApns, TEST_TOPIC } from './fake-apns.mjs';
import { decodeOffer } from '../lib/relay-wire.js';
import { remoteInfo } from '../lib/remote.js';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.RELAY_TEST_PORT || 47806);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-relay-test-'));
const HOME_DIR = path.join(TMP, 'orbit');
const LAN_TOKEN = crypto.randomBytes(24).toString('base64url');
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const td = new TextDecoder();

function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}

async function api(method, p, body) {
  const res = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function until(fn, ms = 8000, step = 50) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

const { RelayClient, offerFromLink } = await import('../../web/src/relay.js');

function phone(relay, offer, auth) { // relay: { url }, the address this phone keeps
  const states = [];
  let paired = null;
  const c = new RelayClient({
    base: relay.url,
    hostId: offer.hostId,
    key: offer.key,
    auth,
    onState: (s, e) => states.push(e ? `${s}:${e}` : s),
    onPaired: (p) => (paired = p),
  });
  c.start();
  return { c, states, paired: () => paired };
}
const json = (r) => JSON.parse(td.decode(r.body));

let server;
let relay;
let apple;
let serverLog = '';
// Not ORBIT_PARENT_PID: run from a terminal inside Real, the test server would watch that Real.app and stop with it.
const { ORBIT_PARENT_PID: _parent, ...envWithoutParent } = process.env;
async function startServer(url = relay.url) {
  server = spawn(process.execPath, ['index.js'], {
    cwd: SERVER_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...envWithoutParent,
      ORBIT_HOME: HOME_DIR,
      ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'),
      ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT),
      ORBIT_NO_OSNOTIFY: '1',
      ORBIT_NO_AUTOSAVE: '1',
      ORBIT_RELAY_URL: url,
    },
  });
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));
  await until(async () => {
    try {
      return (await api('GET', '/api/health')).status === 200;
    } catch {
      return false;
    }
  }, 15000, 250);
}

try {
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(path.join(HOME_DIR, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false, token: LAN_TOKEN } }));
  fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));
  // RELAY_TEST_URL: run against a real relay (wrangler dev, or the deployed one) instead of the local stand-in;
  // the checks that need to look inside the relay are skipped then.
  relay = process.env.RELAY_TEST_URL
    ? { url: process.env.RELAY_TEST_URL.replace(/\/+$/, ''), stats: null, rooms: null, kickHost: null, close: async () => {} }
    : await startDevRelay({ apns: (apple = await startFakeApns()).relay });
  await startServer();

  const off = await api('GET', '/api/relay');
  check('relay is off by default; no pairing link', off.status === 200 && off.data.enabled === false && off.data.status === 'off' && off.data.pair === null, JSON.stringify(off.data).slice(0, 120));

  const on = await api('POST', '/api/relay', { enabled: true });
  const online = await until(async () => (await api('GET', '/api/relay')).data.status === 'online');
  const info = (await api('GET', '/api/relay')).data;
  const link = info.pair?.link || '';
  const offer = decodeOffer(new URL(link).hash.replace(/^#pair=/, ''));
  check('turned on: the Mac connects out to the relay', on.status === 200 && !!online, info.status);
  check('pairing link = relay origin + #pair=<Mac id, key, one-time secret>; QR svg; 10 min', link.startsWith(`${relay.url}/#pair=v1.`) && !!offer && info.pair.qrSvg.startsWith('<svg') && Math.abs(info.pair.expiresAt - Date.now() - 600000) < 5000, link.replace(/\.[^.]+$/, '.…'));
  const mode = (fs.statSync(path.join(HOME_DIR, 'relay.json')).mode & 0o777).toString(8);
  check('keys and devices live in relay.json, mode 600', mode === '600', mode);

  // ---- a phone pairs with the QR secret ----
  const p1 = phone(relay, offer, { pair: offer.secret, label: 'iPhone' });
  await p1.c.whenSettled(8000);
  const paired = p1.paired();
  check('the phone pairs: handshake, one-time secret → its own device token', p1.c.state === 'ready' && paired?.token?.length === 43 && paired.device?.label === 'iPhone', `${p1.states.join(' → ')}`);
  const health = await p1.c.request('GET', '/api/health');
  const agents = await p1.c.request('GET', '/api/agents');
  check('HTTP through the tunnel: /api/health and /api/agents answer as on the Mac', health.status === 200 && json(health).ok === true && agents.status === 200 && Array.isArray(json(agents)), `${health.status} ${agents.status}`);
  const relayView = json(await p1.c.request('GET', '/api/relay'));
  check('a phone sees the devices but never the pairing link', relayView.pair === null && relayView.devices.length === 1 && relayView.devices[0].online === true);
  const newCode = await p1.c.request('POST', '/api/relay/pair');
  check('a phone cannot mint a pairing code (Mac only)', newCode.status === 403, newCode.status);

  // ---- what a paired device may not change ----
  {
    const ask = async (m, p, body) => { const r = await p1.c.request(m, p, body && { body: JSON.stringify(body) }); return { status: r.status, data: json(r) }; };
    const here1 = await api('GET', '/api/remote');
    const mine = await ask('GET', '/api/remote');
    check('remote access as a paired device sees it: the same fields', here1.data.token === LAN_TOKEN && mine.status === 200
      && Object.keys(mine.data).sort().join() === Object.keys(here1.data).sort().join() && !JSON.stringify(mine.data).includes(LAN_TOKEN), Object.keys(mine.data).join());
    // the same while it is on (not turned on here: Linux cannot listen on 127.0.0.1 and 0.0.0.0 at one port)
    const on1 = await remoteInfo({ port: PORT, remote: { enabled: true, token: LAN_TOKEN } }, { access: false });
    check('…also while it is on', on1.enabled === true && on1.urls.length === 0 && on1.token === null && on1.qrSvg === null && on1.pair === null, Object.keys(on1).join());
    const flip = await ask('POST', '/api/remote', { enabled: true });
    check('…and it does not turn it on or off', flip.status === 403 && flip.data.error === 'local_only' && (await api('GET', '/api/remote')).data.enabled === false, flip.status);
    const again = await ask('POST', '/api/relay', { enabled: true });
    check('a paired device does not turn Use from anywhere on', again.status === 403 && !again.data.pair, again.status);
    const stop = await ask('POST', '/api/relay', { enabled: false }).catch((e) => ({ status: e.message }));
    check('…or off', stop.status === 403 && (await api('GET', '/api/relay')).data.enabled === true, stop.status);

    // a second one, to see that neither removes the other, and that it can leave by itself
    const o2 = decodeOffer(new URL((await api('POST', '/api/relay/pair')).data.pair.link).hash.replace(/^#pair=/, ''));
    const other = phone(relay, o2, { pair: o2.secret, label: 'Tablet' });
    await other.c.whenSettled(8000);
    const devices = async () => (await api('GET', '/api/relay')).data.devices;
    const first = (await devices()).find((x) => x.label === 'iPhone');
    const second = (await devices()).find((x) => x.label === 'Tablet');
    const rm = await ask('DELETE', `/api/relay/devices/${second.id}`);
    check('a paired device does not remove another one', rm.status === 403 && (await devices()).length === 2, rm.status);
    await other.c.request('DELETE', `/api/relay/devices/${second.id}`).catch(() => null);
    const left = await until(async () => { const l = await devices(); return l.length === 1 && l; });
    check('…but takes itself off the list', left?.[0]?.id === first.id, JSON.stringify(left?.map((x) => x.label)));
    other.c.stop();

    const file = path.join(TMP, 'on-the-mac.txt');
    fs.writeFileSync(file, 'from the Mac');
    const note = (await ask('POST', '/api/notes', { text: 'a note from the phone', spaceId: null })).data;
    const byPath = await ask('POST', `/api/notes/${note.id}/files/import`, { path: file });
    const after = (await api('GET', `/api/notes/${note.id}`)).data;
    check('a file is attached by its path on this computer only', byPath.status === 403 && after.attachments.length === 0, byPath.status);
    const here = await api('POST', `/api/notes/${note.id}/files/import`, { path: file });
    const sent = await p1.c.request('POST', `/api/notes/${note.id}/files?name=photo.txt`, { ct: 'application/octet-stream', body: new TextEncoder().encode('from the phone') });
    check('…from it as before, and a paired device still sends its own files', here.status === 200 && sent.status === 200 && json(sent).attachments.length === 2, `${here.status} ${sent.status}`);
  }
  const big = await p1.c.request('POST', '/api/uploads?name=big.bin', { ct: 'application/octet-stream', body: new Uint8Array(300 * 1024).fill(7) });
  const up = json(big);
  check('a 300 KB upload goes through in chunks and lands on the Mac', big.status === 200 && up.size === 300 * 1024 && fs.existsSync(up.path), `${big.status} ${up.size}`);
  const notFound = await p1.c.request('GET', '/api/agents/nope/messages');
  check('errors come back as they are (404)', notFound.status === 404, notFound.status);
  const badPath = await p1.c.request('GET', '/index.html');
  check('only /api/ paths are forwarded', badPath.status === 400, badPath.status);

  // ---- notifications to the iPhone app (APNs through the relay, a stand-in Apple) ----
  if (apple) {
    const key = crypto.randomBytes(32).toString('base64');
    const token = 'ab'.repeat(32);
    const register = (b) => p1.c.request('POST', '/api/push/apns', { body: JSON.stringify(b) });
    const local = await api('POST', '/api/push/apns', { token, topic: TEST_TOPIC, key });
    check('only a paired phone, through the relay, registers for notifications', local.status === 403 && local.data.error === 'relay_only', local.status);
    const bad = await register({ token, topic: TEST_TOPIC, key: 'c2hvcnQ=' });
    check('a registration without a 32-byte key is refused', bad.status === 400 && json(bad).error === 'bad_push_registration', bad.status);
    const reg = await register({ token, topic: TEST_TOPIC, sandbox: false, key });
    const withPush = (await api('GET', '/api/relay')).data.devices;
    check('the iPhone registers its APNs token and key; the Mac lists it with notifications', reg.status === 200 && withPush[0]?.push === true, `${reg.status} push=${withPush[0]?.push}`);
    const test = await api('POST', '/api/push/test', {});
    const got = apple.pushes.at(-1);
    let sent = {};
    try {
      sent = JSON.parse(got.body);
    } catch {}
    check('a test from the Mac reaches Apple through the relay, signed with the relay’s key (ES256)',
      test.data.sent === 1 && got?.host === 'prod' && got.token === token && got.jwtOk && got.headers['apns-topic'] === TEST_TOPIC && got.headers['apns-push-type'] === 'alert',
      `sent=${test.data.sent} ${got?.host} jwt=${got?.jwtOk}`);
    const buf = Buffer.from(sent.e || '', 'base64');
    let opened = null;
    try {
      const d = crypto.createDecipheriv('chacha20-poly1305', Buffer.from(key, 'base64'), buf.subarray(0, 12), { authTagLength: 16 });
      d.setAuthTag(buf.subarray(buf.length - 16));
      opened = JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]));
    } catch {}
    check('Apple gets a generic alert for the extension to replace; the phone’s key opens the real text and which machine sent it',
      sent.aps?.alert?.body === 'A chat is waiting for you' && sent.aps['mutable-content'] === 1 && opened?.t === 'Real' && /Notifications work/.test(opened?.b) && opened?.k === 'test'
        && /^[A-Za-z0-9_-]{22}$/.test(opened?.h || ''),
      `${sent.aps?.alert?.body} → ${opened?.b?.slice(0, 20)}`);
    const seen = [relay.stats.pushes.at(-1) || '', got?.body || ''];
    check('neither the relay nor Apple sees the text or the key', seen.every((x) => x && !/Notifications work|"t"|"b"/.test(x) && !x.includes(key)), `${seen[0].length} B, ${seen[1].length} B`);
    await register({ token, topic: TEST_TOPIC, sandbox: true, key });
    const self = await p1.c.request('POST', '/api/push/test', { body: '{}' });
    check('a development build goes to Apple’s sandbox; the phone can test itself', json(self).sent === 1 && apple.pushes.at(-1)?.host === 'sandbox', `${json(self).sent} ${apple.pushes.at(-1)?.host}`);
    const secret = JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'relay.json'), 'utf8')).secret;
    const toRelay = (sec, b) => fetch(`${relay.url}/relay/push?id=${offer.hostId}`, { method: 'POST', headers: { 'x-real-host-secret': sec }, body: JSON.stringify(b) });
    const forgedPush = await toRelay('x'.repeat(43), { token, topic: TEST_TOPIC, e: 'AAAA' });
    const otherApp = await toRelay(secret, { token, topic: 'com.example.other', e: 'AAAA' });
    check('the relay sends only for the Mac’s own secret, and only to Real’s app id', forgedPush.status === 403 && otherApp.status === 400, `${forgedPush.status} ${otherApp.status}`);
    apple.gone.add(token);
    const gone = await api('POST', '/api/push/test', {});
    const after = (await api('GET', '/api/relay')).data.devices;
    check('Apple says the app is gone (410): the Mac forgets that token', gone.data.removed === 1 && after[0]?.push === false, `removed=${gone.data.removed} push=${after[0]?.push}`);
    await register({ token: 'cd'.repeat(32), topic: TEST_TOPIC, key });
    const off = await p1.c.request('DELETE', '/api/push/apns');
    check('the phone turns its notifications off', off.status === 200 && (await api('GET', '/api/relay')).data.devices[0]?.push === false, off.status);
  }

  // WebSocket through the tunnel: the events stream sends the agent list first.
  const ev = p1.c.socket('/ws/events');
  const evFrames = [];
  ev.onmessage = (e) => evFrames.push(e.data);
  const evOpen = await until(() => ev.readyState === 1 && evFrames.length > 0, 6000);
  const first = evOpen ? JSON.parse(evFrames[0]) : null;
  check('WebSocket through the tunnel: /ws/events opens and streams', first?.type === 'agents', first?.type);
  const vs = p1.c.socket('/ws/events?client=vscode');
  const vsFrames = [];
  vs.onmessage = (e) => vsFrames.push(e.data);
  await until(() => vsFrames.length > 0, 4000);
  check('?client=vscode is dropped: a phone never becomes a VS Code delivery channel', vsFrames.length > 0 && JSON.parse(vsFrames[0]).type === 'agents');
  vs.close();

  // What did the relay see? Only ciphertext: no JSON, no token, no path.
  if (relay.stats) {
    const seen = Buffer.concat(relay.stats.seen);
    const leaks = ['/api/', 'agents', paired.token, '"t":', 'health'].filter((s) => seen.includes(Buffer.from(s)));
    check('the relay saw only ciphertext (no paths, tokens or JSON)', relay.stats.seen.length > 5 && leaks.length === 0, `${relay.stats.seen.length} frames, leaks: ${leaks.join(',') || 'none'}`);
  }

  // ---- the same secret twice, a wrong key, a stolen offer ----
  const again = phone(relay, offer, { pair: offer.secret, label: 'Thief' });
  await again.c.whenSettled(6000);
  check('the QR secret works once', again.c.state === 'failed' && /offer_expired|bad_secret/.test(again.c.error), `${again.c.state} ${again.c.error}`);
  again.c.stop();
  const fake = phone(relay, { ...offer, key: offer.key.replace(/^./, (ch) => (ch === 'A' ? 'B' : 'A')) }, { token: paired.token });
  await sleep(1500);
  check('a phone with the wrong Mac key never gets a session', fake.c.state !== 'ready', fake.states.join(' → '));
  fake.c.stop();
  const badTok = phone(relay, offer, { token: 'x'.repeat(43) });
  await badTok.c.whenSettled(6000);
  check('an unknown device token is refused', badTok.c.state === 'failed' && badTok.c.error === 'unknown_device', `${badTok.c.state} ${badTok.c.error}`);
  badTok.c.stop();

  // ---- the token works again later; the Mac restarts; the relay drops ----
  p1.c.stop();
  const p2 = phone(relay, offer, { token: paired.token });
  await p2.c.whenSettled(6000);
  check('the paired phone comes back with its token', p2.c.state === 'ready' && p2.c.mac, `${p2.c.state} mac=${!!p2.c.mac}`);
  if (relay.kickHost) {
    relay.kickHost(offer.hostId);
    const back = await until(async () => p2.c.state === 'ready' && (await p2.c.request('GET', '/api/health').then((r) => r.status === 200, () => false)), 15000, 200);
    check('the Mac’s link drops: it reconnects, the phone gets a new session by itself', !!back, p2.states.slice(-4).join(' → '));
  }
  server.kill('SIGTERM');
  await until(() => server.exitCode !== null, 5000);
  await until(() => p2.c.state === 'waiting' || p2.c.state === 'connecting', 5000);
  const whileOff = p2.c.state;
  await startServer();
  const afterRestart = await until(async () => p2.c.state === 'ready' && (await p2.c.request('GET', '/api/health').then((r) => r.status === 200, () => false)), 20000, 250);
  check('Mac restarted: the phone waits ("Mac offline") and resumes with the same token', !!afterRestart && /waiting|connecting/.test(whileOff), `${whileOff} → ${p2.c.state}`);

  // ---- the relay's second address: the Mac moves to it, the phones paired at the first one stay there ----
  const second = process.env.RELAY_TEST_URL2 || (relay.stats && relay.url.replace('127.0.0.1', 'localhost'));
  if (second) {
    const answers = (c) => c.request('GET', '/api/health').then((r) => r.status === 200, () => false);
    const movedFrom = p2.states.length;
    server.kill('SIGTERM');
    await until(() => server.exitCode !== null, 5000);
    await until(() => p2.c.state !== 'ready', 5000);
    await startServer(second);
    const stayed = await until(async () => p2.c.state === 'ready' && (await answers(p2.c)), 20000, 250);
    check('the Mac moved to the relay’s second address: a phone paired at the first comes back with its token', !!stayed && p2.c.base === relay.url, `${p2.states.slice(movedFrom).join(' → ')} at ${p2.c.base}`);
    const live = p2.c.socket('/ws/events');
    let frames = 0;
    live.onmessage = () => frames++;
    check('and its WebSocket streams', !!(await until(() => frames > 0, 6000)), `${frames} frames`);
    live.close();
    const link2 = (await until(async () => (await api('GET', '/api/relay')).data.pair))?.link || '';
    const offer2 = decodeOffer(new URL(link2).hash.replace(/^#pair=/, ''));
    check('the QR code has the second address, the Mac’s id and key are the same', link2.startsWith(`${second}/#pair=v1.`) && offer2.hostId === offer.hostId && offer2.key === offer.key, new URL(link2).origin);
    const p3 = phone({ url: second }, offer2, { pair: offer2.secret, label: 'New phone' });
    await p3.c.whenSettled(8000);
    check('a new phone pairs at the second address while the first phone works at the old one', p3.c.state === 'ready' && (await answers(p3.c)) && (await answers(p2.c)), `${p3.c.state}, ${p2.c.state}`);
    const p4offer = decodeOffer(new URL((await api('POST', '/api/relay/pair')).data.pair.link).hash.replace(/^#pair=/, ''));
    const p4 = phone(relay, p4offer, { pair: p4offer.secret, label: 'Old page, new code' });
    await p4.c.whenSettled(8000);
    check('a code with the second address pairs a phone whose page is at the first', p4.c.state === 'ready' && (await answers(p4.c)), p4.c.state);
    p3.c.stop();
    p4.c.stop();
  }
  // The page takes a code of either address of the public relay, and of no other relay.
  const PUBLIC = ['https://relay.real-agents.dev', 'https://real-relay.real-agents.workers.dev'];
  const at = (origin, link) => {
    globalThis.location = { origin };
    const r = offerFromLink(link);
    delete globalThis.location;
    return r;
  };
  const code = `/#pair=v1.${offer.hostId}.${offer.key}.${offer.secret}`;
  const pairs = PUBLIC.flatMap((page) => PUBLIC.map((qr) => at(page, qr + code)?.hostId === offer.hostId));
  const others = [at(PUBLIC[0], `https://relay.example${code}`), at('https://relay.example', PUBLIC[0] + code)];
  check('the page reads a code of the public relay’s old and new address on either; another relay’s is refused', pairs.every(Boolean) && others.every((o) => o?.elsewhere), `${pairs.join(',')} ${others.map((o) => o?.elsewhere).join(',')}`);

  // ---- revoke ----
  const devs = (await api('GET', '/api/relay')).data.devices;
  const pushTo = (n) => ({ subscription: { endpoint: `https://push.example/${n}`, keys: { p256dh: 'p', auth: 'a' } }, label: n });
  await p2.c.request('POST', '/api/push/subscribe', { ct: 'application/json', body: JSON.stringify(pushTo('paired')) });
  const both = (await api('POST', '/api/push/subscribe', pushTo('page'))).data.subscriptions;
  const rv = await api('DELETE', `/api/relay/devices/${devs[0].id}`);
  const left = (await api('GET', '/api/push')).data.subscriptions;
  check('Remove on the Mac ends that phone’s Web Push, and only its own', both === 2 && left === 1, `${both} → ${left}`);
  await until(() => p2.c.state === 'failed', 8000);
  check('Remove on the Mac cuts the phone off for good', rv.status === 200 && p2.c.state === 'failed' && p2.c.error === 'unknown_device', `${p2.c.state} ${p2.c.error}`);
  p2.c.stop();

  // ---- off ----
  // The Mac drops its socket before it answers, but the relay (in this process) learns of it only when the TCP close
  // arrives, which can come after the HTTP answer: wait for the relay to see the host gone, not for a fixed time.
  const offAgain = await api('POST', '/api/relay', { enabled: false });
  const offAt = Date.now();
  const hostGone = !relay.rooms || !!(await until(() => !relay.rooms.get(offer.hostId)?.host, 5000, 10));
  check('turned off: no link to the relay', offAgain.data.status === 'off' && hostGone, `${offAgain.data.status}, relay saw the host leave: ${hostGone ? `${Date.now() - offAt} ms` : 'no'}`);
  const forged = await Promise.all([{ host: 'relay.real' }, { host: 'relay.real', 'x-real-relay': 'A'.repeat(43) }].map((headers) =>
    new Promise((resolve) => http.get({ host: '127.0.0.1', port: PORT, path: '/api/agents', headers }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', () => resolve(0)))));
  check('a local process faking a relay request (no or wrong secret) is refused', forged.every((st) => st === 403), forged.join(','));
} catch (e) {
  check(`no exception (${e.message})`, false, e.stack?.split('\n')[1]);
} finally {
  server?.kill('SIGTERM');
  await until(() => !server || server.exitCode !== null || server.signalCode !== null, 5000);
  await relay?.close();
  await apple?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

const failed = results.filter((r) => !r).length;
if (failed && process.env.RELAY_TEST_LOG) console.log(serverLog);
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
