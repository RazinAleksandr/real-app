#!/usr/bin/env node
// Real as a headless server (ORBIT_HEADLESS=1, docs/self-hosting.md), against test/fake-codex.mjs: no Claude or OpenAI
// account, no model calls, a throwaway ORBIT_HOME. Checks what a browser on another machine meets: the access token on
// every request (loopback too), the Origin rule for HTTP and WebSockets, the secure cookie, signing in with
// `orbit access`, the capabilities that hide the Mac's features, Space accounts without ctx, the Codex device-code
// sign-in and a Codex chat with its terminal.
//
//   node test/headless.mjs            (HEADLESS_TEST_PORT, default 47806)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.HEADLESS_TEST_PORT || 47806);
const BASE = `http://127.0.0.1:${PORT}`;
const PUBLIC = 'https://real.example.com';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-headless-test-'));
const HOME_DIR = path.join(TMP, 'orbit');
const WORK = path.join(TMP, 'work');
const FAKE = path.join(SERVER_DIR, 'test', 'fake-codex.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
}

let token = null;
async function api(method, p, body, headers = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { 'x-orbit-token': token } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

// fetch() drops Host and Origin, so requests that set them go through http.request.
function raw(p, headers) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: p, headers }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, cookie: String(res.headers['set-cookie'] || ''), body }));
    }).on('error', reject);
  });
}

// → 'open' | the HTTP status the upgrade was refused with
function wsTry(p, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${p}`, { headers });
    const first = new Promise((r) => ws.once('message', (d) => r(d.toString())));
    ws.once('open', async () => {
      const msg = await Promise.race([first, sleep(3000).then(() => '')]);
      ws.close();
      resolve({ state: 'open', msg });
    });
    ws.once('unexpected-response', (_req, res) => resolve({ state: res.statusCode }));
    ws.once('error', () => resolve({ state: 'error' }));
  });
}

async function waitFor(fn, ms, step = 200) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

let server;
async function main() {
  fs.mkdirSync(path.join(WORK, 'alpha'), { recursive: true });
  fs.mkdirSync(HOME_DIR, { recursive: true });
  const ctxFile = path.join(HOME_DIR, 'contexts.json');
  fs.writeFileSync(ctxFile, JSON.stringify({ contexts: { demo: { title: 'Demo (sandbox)', folders: [WORK] } } }, null, 2));
  fs.writeFileSync(path.join(HOME_DIR, 'config.json'), JSON.stringify({ port: PORT }));
  fs.chmodSync(FAKE, 0o755);
  const log = fs.openSync(path.join(TMP, 'server.log'), 'w');
  const { ORBIT_PARENT_PID: _p, CLAUDE_CONFIG_DIR: _c, ...env } = process.env;
  const serverEnv = {
    ...env, ORBIT_HEADLESS: '1', ORBIT_HOST: '127.0.0.1', ORBIT_PUBLIC_URL: PUBLIC, ORBIT_HOME: HOME_DIR, ORBIT_CONTEXTS_FILE: ctxFile,
    ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_AUTOSAVE: '1', ORBIT_CODEX_BIN: FAKE, ORBIT_CLAUDE_BIN: '/usr/bin/false',
    ORBIT_CTX_BIN: '/usr/bin/true', // even a ctx on PATH is never used by a server
    ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(TMP, 'claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(TMP, 'codex-accounts'),
    ORBIT_RELAY_URL: 'https://relay.invalid', FAKE_CODEX_TURN_MS: '800',
  };
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], { env: serverEnv, stdio: ['ignore', log, log] });
  if (!(await waitFor(async () => (await api('GET', '/api/health').catch(() => ({}))).status === 200, 10000))) throw new Error('server did not start');

  // Health is public and says what this host offers
  const health = (await api('GET', '/api/health')).data;
  const caps = health.capabilities || {};
  check('health: public, host server, no windows / VS Code / LAN mode', health.ok && health.authed === false && caps.host === 'server' && !caps.windows && !caps.vscode && !caps.lan,
    JSON.stringify(caps));
  const firstLog = (await waitFor(async () => { const t = fs.readFileSync(path.join(TMP, 'server.log'), 'utf8'); return /Add Computer → Scan/.test(t) && t; }, 5000)) || '';
  check('first start, nothing paired: the relay goes on and the log shows the pairing QR, its link and where to scan it', /[█▀▄]/.test(firstLog)
    && /Link: https:\/\/relay\.invalid\/#pair=v1\./.test(firstLog) && /Scan with Real on your iPhone: Add Computer → Scan\./.test(firstLog) && /Paste Link/.test(firstLog), firstLog.split('\n').slice(-6).join(' | '));
  const cfg = JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'config.json'), 'utf8'));
  check('first start: remote on with a new 64-hex token saved in config.json', cfg.remote?.enabled === true && /^[0-9a-f]{64}$/.test(cfg.remote?.token || ''));

  // The token on every request, loopback included
  const noTok = await api('GET', '/api/spaces');
  check('loopback without the token → 401 token_required', noTok.status === 401 && noTok.data.error === 'token_required', `${noTok.status} ${noTok.data.error}`);
  check('the system and the agents are not public: /api/about without the token → 401', (await api('GET', '/api/about')).status === 401);
  const badTok = await api('GET', '/api/spaces', null, { 'x-orbit-token': 'f'.repeat(64) });
  check('a wrong token → 401', badTok.status === 401);
  token = cfg.remote.token;
  check('with the token → 200', (await api('GET', '/api/spaces')).status === 200);
  token = null;

  // orbit access: the code and the link; the code signs a browser in once
  const cli = execFileSync('node', [path.join(SERVER_DIR, 'bin', 'orbit.js'), 'access'], { env: { ...serverEnv, ORBIT_URL: BASE }, encoding: 'utf8' });
  const code = /Code: (\d{6})/.exec(cli)?.[1];
  check('orbit access prints a 6-digit code and the link on ORBIT_PUBLIC_URL', !!code && cli.includes(`${PUBLIC}/#token=${cfg.remote.token}`), cli.split('\n')[0]);
  const wrong = await api('POST', '/api/pair', { code: code === '000000' ? '111111' : '000000' });
  check('a wrong code → 401 bad_code', wrong.status === 401 && wrong.data.error === 'bad_code', `${wrong.status} ${wrong.data.error}`);
  const paired = await api('POST', '/api/pair', { code }, { 'x-forwarded-proto': 'https' });
  const cookie = paired.headers.get('set-cookie') || '';
  check('the code → the token, an HttpOnly SameSite=Strict Secure cookie', paired.status === 200 && paired.data.token === cfg.remote.token && /HttpOnly/.test(cookie) && /SameSite=Strict/.test(cookie) && /Secure/.test(cookie),
    cookie.replace(/orbit_token=[0-9a-f]+/, 'orbit_token=…'));
  check('… and works only once', (await api('POST', '/api/pair', { code })).status !== 200);
  token = paired.data.token;

  // Origin: same origin or ORBIT_PUBLIC_URL; another site never
  const withCookie = { cookie: `orbit_token=${token}` };
  const sameOrigin = await raw('/api/spaces', { ...withCookie, host: 'real.home.example', origin: 'http://real.home.example' });
  const publicOrigin = await raw('/api/spaces', { ...withCookie, host: `127.0.0.1:${PORT}`, origin: PUBLIC });
  const evil = await raw('/api/spaces', { ...withCookie, host: 'real.home.example', origin: 'https://evil.example' });
  const localhostOrigin = await raw('/api/spaces', { ...withCookie, host: 'real.home.example', origin: 'http://localhost:3000' });
  check('HTTP: same origin and ORBIT_PUBLIC_URL pass; another site, even on localhost, → 403', sameOrigin.status === 200 && publicOrigin.status === 200 && evil.status === 403 && localhostOrigin.status === 403,
    `${sameOrigin.status} ${publicOrigin.status} ${evil.status} ${localhostOrigin.status}`);
  const wsNoTok = await wsTry('/ws/events', { origin: PUBLIC });
  const wsEvil = await wsTry('/ws/events', { origin: 'https://evil.example', ...withCookie });
  const wsOk = await wsTry('/ws/events', { origin: PUBLIC, ...withCookie });
  check('WebSocket: no token → 401, foreign Origin → 403, token + public origin → open with the chat list', wsNoTok.state === 401 && wsEvil.state === 403 && wsOk.state === 'open' && /"type":"agents"/.test(wsOk.msg),
    `${wsNoTok.state} ${wsEvil.state} ${wsOk.state}`);

  // Mac features answer plainly
  const remoteOff = await api('POST', '/api/remote', { enabled: false });
  check('turning remote access off → 409 headless', remoteOff.status === 409 && remoteOff.data.error === 'headless', `${remoteOff.status} ${remoteOff.data.error}`);
  const win = await api('POST', '/api/spaces/demo/windows/open');
  check('Space windows → 404 not_available', win.status === 404 && win.data.error === 'not_available', `${win.status} ${win.data.error}`);
  const sp = (await api('GET', '/api/spaces')).data.find((s) => s.id === 'demo');
  check('a Space has no window state', sp && sp.windows === null, JSON.stringify(sp?.windows));

  // The phone: the page with the token may show the relay QR
  const relayOn = await api('POST', '/api/relay', { enabled: true });
  const relay = await api('GET', '/api/relay');
  check('relay: a signed-in page gets the pairing QR', relayOn.status === 200 && !!relay.data.pair?.qrSvg && /^https:\/\/relay\.invalid/.test(relay.data.pair.link || ''), relay.data.pair?.link?.slice(0, 40));
  await api('POST', '/api/relay', { enabled: false });
  // orbit pair: the same, from the server's shell (Add Computer… on the iPhone): the relay goes on, a QR code and a fresh link
  const pairOut = execFileSync('node', [path.join(SERVER_DIR, 'bin', 'orbit.js'), 'pair'], { env: { ...serverEnv, ORBIT_URL: BASE }, encoding: 'utf8' });
  const pairLink = /Link: (\S+)/.exec(pairOut)?.[1] || '';
  const after = await api('GET', '/api/relay');
  check('orbit pair turns the relay on and prints a QR code and a fresh link', after.data.enabled === true && /^https:\/\/relay\.invalid\/#pair=v1\./.test(pairLink)
    && pairLink !== relay.data.pair?.link && /[█▀▄]/.test(pairOut) && /Add Computer → Scan/.test(pairOut) && pairOut.indexOf('Link: ') > pairOut.search(/[█▀▄]/), pairLink.slice(0, 40));
  await api('POST', '/api/relay', { enabled: false });

  // Space accounts without ctx
  const ctxRead = () => JSON.parse(fs.readFileSync(ctxFile, 'utf8')).contexts.demo;
  const own = await api('PUT', '/api/spaces/demo/account', { agent: 'claude', account: 'new' });
  const ownDir = path.join(TMP, 'claude-accounts', 'demo');
  check('Claude account "new" without ctx → its own folder, claude_config_dir in contexts.json', own.status === 200 && fs.existsSync(ownDir) && ctxRead().claude_config_dir === ownDir,
    `${own.status} ${JSON.stringify(own.data).slice(0, 120)} ${ctxRead().claude_config_dir}`);
  const back = await api('PUT', '/api/spaces/demo/account', { agent: 'claude', account: 'default' });
  check('… "default" takes it out again', back.status === 200 && !('claude_config_dir' in ctxRead()), JSON.stringify(ctxRead()));

  // Codex: device-code sign-in, then a chat with a live terminal
  await api('PUT', '/api/spaces/demo/account', { agent: 'codex', account: 'new' });
  const login = await api('POST', '/api/accounts/codex-demo/login', {});
  const shown = await waitFor(async () => { const r = (await api('GET', `/api/logins/${login.data.loginId}`)).data; return r.deviceCode && r; }, 8000);
  check('Codex sign-in on a server: codex login --device-auth → the page and the one-time code', shown?.deviceCode === 'FAKE-C0DE1' && shown.url === 'https://auth.openai.com/codex/device',
    `${shown?.deviceCode} ${shown?.url}`);
  const done = await waitFor(async () => { const r = (await api('GET', `/api/logins/${login.data.loginId}`)).data; return ['done', 'failed'].includes(r.state) && r; }, 15000);
  check('… then signed in', done?.state === 'done', done?.state);

  const cr = await api('POST', '/api/agents', { spaceId: 'demo', projectId: 'alpha', runIn: 'root', name: 'cx-server', prompt: 'hello', agentKind: 'codex' });
  check('a Codex chat starts', cr.status === 200 && cr.data.agentKind === 'codex' && cr.data.attachable, `${cr.status} ${JSON.stringify(cr.data).slice(0, 160)}`);
  const term = new WebSocket(`ws://127.0.0.1:${PORT}/ws/term?agent=${encodeURIComponent(cr.data.id)}&cols=100&rows=30`, { headers: { origin: PUBLIC, ...withCookie } });
  let screen = '';
  term.on('message', (d) => { screen += d.toString(); });
  await new Promise((r) => term.once('open', r));
  const pong = await waitFor(() => /PONG: hello/.test(screen), 10000);
  check('… its terminal streams over the WebSocket (first reply)', !!pong, screen.slice(-120));
  term.send('again\r');
  const pong2 = await waitFor(() => /PONG: again/.test(screen), 10000);
  check('… and takes input', !!pong2, screen.slice(-120));
  term.close();
  const stop = await api('POST', `/api/agents/${encodeURIComponent(cr.data.id)}/stop`);
  const res = await api('POST', `/api/agents/${encodeURIComponent(cr.data.id)}/resume`, {});
  check('… stop and resume', stop.status === 200 && res.status === 200 && res.data.attachable, `${stop.status} ${res.status}`);
  await api('POST', `/api/agents/${encodeURIComponent(cr.data.id)}/stop`);
}

main()
  .catch((e) => { check('test ran to the end', false, e.stack || e.message); })
  .finally(async () => {
    server?.kill('SIGTERM');
    await sleep(400);
    fs.rmSync(TMP, { recursive: true, force: true });
    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  });
