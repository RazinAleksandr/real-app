#!/usr/bin/env node
// The self-host setup end to end, on this machine's Docker: compose.yaml + compose.caddy.yaml built and started as
// the project "real-smoke", with two stand-ins so no account is needed: oauth2-proxy is a tiny forward-auth stub (a
// cookie "_oauth2_proxy=ok" means signed in) and Codex is server/test/fake-codex.mjs. Caddy serves plain http on
// localhost:18080. Then, through Caddy only: sign-in redirect, `orbit access`, the UI in Chromium (Playwright from
// web/node_modules), a Codex chat with its terminal over the WebSocket, stop and resume. Everything is removed after.
//
//   node contrib/self-host/smoke.mjs            (KEEP=1 leaves it running)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const require = createRequire(path.join(REPO, 'web', 'package.json'));
const { chromium } = require('playwright');
const WebSocket = createRequire(path.join(REPO, 'server', 'package.json'))('ws');

const PORT = 18080;
const BASE = `http://localhost:${PORT}`;
const PROJECT = 'real-smoke';
// Under the repository, not /tmp: Docker Desktop and Colima share only the home folder with their VM.
fs.mkdirSync(path.join(REPO, '.sandbox'), { recursive: true });
const TMP = fs.mkdtempSync(path.join(REPO, '.sandbox', 'selfhost-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`);
}

// The stand-ins: a forward-auth stub where oauth2-proxy would be, Caddy on plain http, fake Codex in Real.
fs.writeFileSync(path.join(TMP, 'auth-stub.js'), `
require('http').createServer((req, res) => {
  const ok = /(^|;\\s*)_oauth2_proxy=ok/.test(req.headers.cookie || '');
  if (req.url.startsWith('/oauth2/auth')) { res.writeHead(ok ? 202 : 401); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/plain' }); res.end('sign-in page');
}).listen(4180);
`);
fs.writeFileSync(path.join(TMP, 'compose.smoke.yaml'), `
services:
  real:
    environment:
      ORBIT_PUBLIC_URL: ${BASE}
      ORBIT_FEEDBACK_URL: 'off'
      ORBIT_CODEX_BIN: /opt/fake/fake-codex.mjs
      FAKE_CODEX_TURN_MS: "800"
    volumes:
      - ${path.join(REPO, 'server', 'test', 'fake-codex.mjs')}:/opt/fake/fake-codex.mjs:ro
  caddy:
    ports: !override
      - "127.0.0.1:${PORT}:${PORT}"
    environment:
      REAL_DOMAIN: ${BASE}
  oauth2-proxy:
    image: node:22-bookworm-slim
    command: ["node", "/stub/auth-stub.js"]
    volumes: !override
      - ${TMP}:/stub:ro
`);

const env = { ...process.env, REAL_DOMAIN: BASE, OAUTH2_PROXY_CLIENT_ID: 'stub', OAUTH2_PROXY_CLIENT_SECRET: 'stub', OAUTH2_PROXY_COOKIE_SECRET: 'stub-stub-stub-stub-stub-stub-32' };
const compose = (...args) => execFileSync('docker', ['compose', '-p', PROJECT, '-f', path.join(HERE, 'compose.yaml'), '-f', path.join(HERE, 'compose.caddy.yaml'),
  '-f', path.join(TMP, 'compose.smoke.yaml'), ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const COOKIE = '_oauth2_proxy=ok';
let token = null;
async function api(method, p, body, { sso = true } = {}) {
  const res = await fetch(BASE + p, {
    method, redirect: 'manual',
    headers: { ...(sso ? { cookie: COOKIE } : {}), ...(token ? { 'x-orbit-token': token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
async function waitFor(fn, ms, step = 300) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return null;
}

async function main() {
  console.log('building and starting (docker compose -p real-smoke)…');
  compose('up', '-d', '--build', '--wait');
  const up = await waitFor(async () => (await api('GET', '/api/health')).status === 200, 60000);
  check('Caddy → Real: /api/health answers through the proxy', !!up);

  // Exposure: only Caddy, and only behind sign-in
  let published = '';
  try { published = compose('port', 'real', '47800').trim(); } catch { published = ''; }
  check('Real\'s own port is not published with compose.caddy.yaml', !published || /:0$/.test(published), published);
  const anon = await api('GET', '/', null, { sso: false });
  check('without single sign-on Caddy redirects to /oauth2/sign_in, nothing reaches Real', anon.status === 302 && /\/oauth2\/sign_in\?rd=/.test(anon.headers.get('location') || ''), `${anon.status} ${anon.headers.get('location')}`);
  const noTok = await api('GET', '/api/spaces');
  check('signed in at the proxy but without Real\'s token → 401', noTok.status === 401 && noTok.data.error === 'token_required', noTok.status);
  const user = compose('exec', '-T', 'real', 'id', '-un').trim();
  check('Real runs as the non-root user "real"', user === 'real', user);

  // Sign in with `orbit access`, in a real browser
  const access = compose('exec', '-T', 'real', 'orbit', 'access');
  const code = /Code: (\d{6})/.exec(access)?.[1];
  token = /#token=([0-9a-f]{64})/.exec(access)?.[1] || null;
  check('orbit access in the container prints the code and a link on ORBIT_PUBLIC_URL', !!code && access.includes(`${BASE}/#token=`), access.split('\n')[0]);

  // A Space and a signed-in Codex account (device code), through the proxy
  compose('exec', '-T', 'real', 'mkdir', '-p', '/home/real/work/demo/site');
  const sp = await api('POST', '/api/spaces', { title: 'Demo', root: '~/work/demo' });
  check('a Space in the volume', sp.status === 200 && sp.data.space?.id === 'demo', `${sp.status} ${JSON.stringify(sp.data).slice(0, 120)}`);
  await api('PUT', '/api/spaces/demo/account', { agent: 'codex', account: 'new' });
  const login = await api('POST', '/api/accounts/codex-demo/login', {});
  const signed = await waitFor(async () => { const r = (await api('GET', `/api/logins/${login.data.loginId}`)).data; return r.state === 'done' && r; }, 20000);
  check('Codex signs in with a device code', signed?.deviceCode === 'FAKE-C0DE1', signed?.deviceCode);
  const chat = await api('POST', '/api/agents', { spaceId: 'demo', projectId: 'site', runIn: 'root', name: 'proxy-chat', prompt: 'hello', agentKind: 'codex' });
  check('a Codex chat starts', chat.status === 200 && chat.data.attachable, chat.status);

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    await ctx.addCookies([{ name: '_oauth2_proxy', value: 'ok', url: BASE }]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE);
    await page.waitForSelector('.pair-screen h1:has-text("Sign in to Real")', { timeout: 15000 });
    check('the browser gets the sign-in screen', true);
    await page.locator('.pair-input').pressSequentially(code);
    await page.waitForSelector('.activity-bar', { timeout: 15000 });
    check('the code signs the browser in: the app loads', true);
    await page.click('.row-agent:has-text("proxy-chat")');
    const pong = await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('PONG: hello'), null, { timeout: 15000 }).then(() => true, () => false);
    check('the chat\'s terminal streams through Caddy (WebSocket)', pong);
    await page.keyboard.type('from the browser');
    await page.keyboard.press('Enter');
    const pong2 = await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('PONG: from the browser'), null, { timeout: 15000 }).then(() => true, () => false);
    check('… and takes what the browser types', pong2);
    const narrow = await browser.newPage({ viewport: { width: 390, height: 800 }, isMobile: true });
    await narrow.context().addCookies([{ name: '_oauth2_proxy', value: 'ok', url: BASE }]);
    await narrow.goto(`${BASE}/#token=${token}`);
    const mobile = await narrow.waitForSelector('.m-screen', { timeout: 15000 }).then(() => true, () => false);
    check('a narrow window gets the phone layout', mobile);
    if (process.env.SHOTS) {
      await page.screenshot({ path: path.join(process.env.SHOTS, 'selfhost-desktop.png') });
      await narrow.screenshot({ path: path.join(process.env.SHOTS, 'selfhost-phone.png') });
    }
    check('no page errors', errors.length === 0, errors.join(' | '));
  } finally {
    await browser.close();
  }

  // The WebSocket rules hold behind the proxy too
  const wsState = (headers) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/ws/events`, { headers });
    ws.once('open', () => { ws.close(); resolve('open'); });
    ws.once('unexpected-response', (_q, r) => resolve(r.statusCode));
    ws.once('error', () => resolve('error'));
  });
  const wsEvil = await wsState({ cookie: `${COOKIE}; orbit_token=${token}`, origin: 'https://evil.example' });
  const wsOk = await wsState({ cookie: `${COOKIE}; orbit_token=${token}`, origin: BASE });
  check('WebSocket through Caddy: another site\'s Origin → 403, Real\'s own → open', wsEvil === 403 && wsOk === 'open', `${wsEvil} ${wsOk}`);

  const stop = await api('POST', `/api/agents/${encodeURIComponent(chat.data.id)}/stop`);
  compose('restart', 'real');
  await waitFor(async () => (await api('GET', '/api/health')).status === 200, 60000);
  const after = await waitFor(async () => { const r = await api('GET', '/api/agents'); return r.status === 200 && r.data.find((a) => a.id === chat.data.id); }, 30000);
  const resumed = await api('POST', `/api/agents/${encodeURIComponent(chat.data.id)}/resume`, {});
  check('after a container restart the chat is still listed and resumes', stop.status === 200 && !!after && resumed.status === 200 && resumed.data.attachable, `${stop.status} ${after?.status} ${resumed.status}`);
  await api('POST', `/api/agents/${encodeURIComponent(chat.data.id)}/stop`);
}

main()
  .catch((e) => check('smoke ran to the end', false, e.stderr || e.stack || e.message))
  .finally(() => {
    if (!process.env.KEEP) {
      try { compose('down', '-v', '--remove-orphans'); } catch {}
    }
    fs.rmSync(TMP, { recursive: true, force: true });
    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  });
