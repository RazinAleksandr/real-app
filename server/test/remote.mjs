#!/usr/bin/env node
// Remote access checks (no Claude sessions are started): LAN URLs, Tailscale-style proxy auth, pairing codes,
// Web Push to a local mock push service. Run: node test/remote.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.REMOTE_TEST_PORT || 47804);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-remote-test-'));
const HOME_DIR = path.join(TMP, 'orbit');
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(name, ok, evidence = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}

async function api(method, p, body, { base = BASE, headers = {} } = {}) {
  const res = await fetch(base + p, {
    method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

// fetch() drops a custom Host header, so proxy-style requests go through http.request.
function raw(p, headers) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, cookie: String(res.headers['set-cookie'] || '') }));
    }).on('error', reject);
  });
}

function interfacesByIp() {
  const m = new Map();
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4') m.set(i.address, name);
  return m;
}

// ---- mock push service (https, self-signed) ------------------------------------------------
function mockPushService() {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', path.join(TMP, 'k.pem'), '-out', path.join(TMP, 'c.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const received = [];
  let status = 201;
  const srv = https.createServer({ key: fs.readFileSync(path.join(TMP, 'k.pem')), cert: fs.readFileSync(path.join(TMP, 'c.pem')) }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(status);
      res.end();
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({
    srv, received, url: `https://localhost:${srv.address().port}/push/abc`, setStatus: (s) => { status = s; },
  })));
}

let server;
async function main() {
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(path.join(HOME_DIR, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false, pushWhen: 'always' } }));
  const ctxFile = path.join(TMP, 'contexts.json');
  fs.writeFileSync(ctxFile, JSON.stringify({ contexts: {} }));
  server = spawn(process.execPath, ['index.js'], {
    cwd: SERVER_DIR, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ORBIT_HOME: HOME_DIR, ORBIT_CONTEXTS_FILE: ctxFile, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_PUSH_INSECURE_TLS: '1' },
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { if ((await api('GET', '/api/health')).status === 200) break; } catch {} await sleep(250); }

  // ---- remote off ----
  const off = await api('GET', '/api/remote');
  check('GET /api/remote (off) carries tailscale info', off.data.enabled === false && typeof off.data.tailscale?.installed === 'boolean', JSON.stringify(off.data.tailscale));
  const pairOff = await api('POST', '/api/pair', { code: '000000' });
  check('POST /api/pair while remote is off → 403', pairOff.status === 403 && pairOff.data.error === 'remote_disabled', pairOff.status);
  const proxyOff = await raw('/api/agents', { host: 'mac.tail1234.ts.net' });
  check('Foreign Host on loopback while off → 403', proxyOff.status === 403, proxyOff.status);

  // ---- remote on ----
  const on = await api('POST', '/api/remote', { enabled: true });
  const ifs = interfacesByIp();
  const ips = on.data.urls.map((u) => new URL(u).hostname);
  check('Remote URLs leave out VPN tunnels (utun/ppp/ipsec unless Tailscale)', ips.length > 0 && ips.every((ip) => !/^(utun|ppp|ipsec)/.test(ifs.get(ip) || '') || ip.startsWith('100.')),
    ips.map((ip) => `${ip}(${ifs.get(ip)})`).join(' '));
  const en0 = os.networkInterfaces().en0?.find((i) => i.family === 'IPv4')?.address;
  if (en0 && !ips.some((ip) => ip.startsWith('100.'))) check('Wi-Fi (en0) address comes first in the QR', ips[0] === en0, `${ips[0]} vs en0 ${en0}`);
  check('Pairing code: 6 digits, ~10 min', /^\d{6}$/.test(on.data.pair?.code || '') && Math.abs(on.data.pair.expiresAt - Date.now() - 600000) < 5000, JSON.stringify(on.data.pair));
  const token = on.data.token;

  // tailscale serve: loopback socket, foreign Host
  const tsHost = 'mac.tail1234.ts.net';
  const proxyNoTok = await raw('/api/agents', { host: tsHost });
  check('Proxied (tailscale serve) request without token → 401', proxyNoTok.status === 401, proxyNoTok.status);
  const proxyTok = await raw('/api/spaces', { host: tsHost, origin: `https://${tsHost}`, 'x-orbit-token': token });
  check('Proxied request with token + same Origin → 200', proxyTok.status === 200, proxyTok.status);
  const proxyCookie = await raw(`/api/spaces?token=${token}`, { host: tsHost });
  check('Proxied ?token= sets the cookie', /orbit_token=/.test(proxyCookie.cookie), proxyCookie.status);

  // pairing
  const lan = ips.find((ip) => !ip.startsWith('100.'));
  const lanBase = lan ? `http://${lan}:${PORT}` : BASE;
  const code = on.data.pair.code;
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  const bad = await api('POST', '/api/pair', { code: wrong }, { base: lanBase });
  check('Wrong code → 401 bad_code', bad.status === 401 && bad.data.error === 'bad_code', `${bad.status} ${bad.data.error}`);
  const good = await api('POST', '/api/pair', { code }, { base: lanBase });
  const cookie = (good.headers.get('set-cookie') || '').split(';')[0];
  check('Right code (from LAN) → token + HttpOnly cookie', good.status === 200 && good.data.token === token && /HttpOnly/.test(good.headers.get('set-cookie') || ''), `${good.status} cookie=${!!cookie}`);
  const withCookie = await api('GET', '/api/agents', null, { base: lanBase, headers: { cookie } });
  check('Paired cookie opens the API from LAN', withCookie.status === 200, withCookie.status);
  const reuse = await api('POST', '/api/pair', { code }, { base: lanBase });
  check('A code works once → 410 code_expired', reuse.status === 410, reuse.status);
  const fresh = (await api('GET', '/api/remote')).data.pair.code;
  check('Remote panel gets a new code after use', fresh && fresh !== code, `${code} → ${fresh}`);
  const freshWrong = String((Number(fresh) + 1) % 1e6).padStart(6, '0');
  const tries = [];
  for (let i = 0; i < 5; i++) tries.push((await api('POST', '/api/pair', { code: freshWrong }, { base: lanBase })).status);
  const afterBrute = await api('POST', '/api/pair', { code: fresh }, { base: lanBase });
  check('5 wrong tries kill the code (brute force)', tries.join() === '401,401,401,401,410' && afterBrute.status === 410, `${tries.join()} then right code → ${afterBrute.status}`);

  // ---- push ----
  const info = await api('GET', '/api/push');
  check('GET /api/push → VAPID public key', /^[A-Za-z0-9_-]{80,}$/.test(info.data.publicKey || '') && info.data.subscriptions === 0, `${info.data.publicKey?.slice(0, 12)}… subs=${info.data.subscriptions}`);
  const pushFile = path.join(HOME_DIR, 'push.json');
  check('push.json is private (0600)', (fs.statSync(pushFile).mode & 0o777) === 0o600, (fs.statSync(pushFile).mode & 0o777).toString(8));
  const badSub = await api('POST', '/api/push/subscribe', { subscription: { endpoint: 'http://x' } });
  check('Bad subscription → 400', badSub.status === 400, badSub.status);
  const lanSub = await api('POST', '/api/push/subscribe', { subscription: {} }, { base: lanBase });
  check('Subscribe from LAN without token → 401', lanSub.status === 401, lanSub.status);

  const mock = await mockPushService();
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const subscription = { endpoint: mock.url, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') } };
  const sub = await api('POST', '/api/push/subscribe', { subscription, label: 'iPhone' }, { base: lanBase, headers: { cookie } });
  check('Subscribe (paired phone)', sub.status === 200 && sub.data.subscriptions === 1, JSON.stringify(sub.data));
  const sent = await api('POST', '/api/push/test', {});
  const got = mock.received[0];
  let payload = null;
  try {
    const ece = createRequire(path.join(SERVER_DIR, 'node_modules', 'web-push', 'package.json'))('http_ece');
    payload = JSON.parse(ece.decrypt(got.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: authSecret.toString('base64url') }).toString('utf8'));
  } catch (e) {
    payload = { error: e.message };
  }
  check('Test push delivered: VAPID + aes128gcm, decrypts on the device', sent.data.sent === 1 && /^vapid t=.+, k=/.test(got?.headers.authorization || '') && got?.headers['content-encoding'] === 'aes128gcm' && payload?.title === 'Real',
    `sent=${sent.data.sent} enc=${got?.headers['content-encoding']} ttl=${got?.headers.ttl} payload=${JSON.stringify(payload)}`);
  mock.setStatus(410);
  const gone = await api('POST', '/api/push/test', {});
  const after = await api('GET', '/api/push');
  check('Push service says 410 → subscription dropped', gone.data.removed === 1 && after.data.subscriptions === 0, `${JSON.stringify(gone.data).slice(0, 120)} subs=${after.data.subscriptions}`);
  mock.srv.close();

  // payload text for a notify event (unit)
  process.env.ORBIT_HOME = path.join(TMP, 'unit');
  const { notifyPayload } = await import(path.join(SERVER_DIR, 'lib', 'push.js'));
  const p = notifyPayload({ agentId: 'abc-123', kind: 'needs_input', name: 'dark-mode', reply: 'Should dark mode\nfollow the system?' });
  check('needs_input payload: title, one-line body, deep link', p.title === 'dark-mode needs input' && p.body === 'Should dark mode follow the system?' && p.url === './?agent=abc-123', JSON.stringify(p));

  // ---- off again ----
  await api('POST', '/api/remote', { enabled: false });
  await sleep(300);
  const pairAfter = await api('POST', '/api/pair', { code: fresh });
  check('Remote off → pairing refused', pairAfter.status === 403, pairAfter.status);
  if (/Error|TypeError/.test(log)) console.log('server log:\n' + log.split('\n').filter((l) => /Error|push/.test(l)).slice(0, 10).join('\n'));
}

try {
  await main();
} catch (e) {
  check('remote test completed', false, e.stack || e.message);
} finally {
  server?.kill('SIGTERM');
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
