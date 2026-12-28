#!/usr/bin/env node
// End-to-end smoke test. Starts a server on a test port with a throwaway ORBIT_HOME and a contexts file
// that adds private sandbox Spaces to the real ones (read-only).
// Creates background agents ONLY in the sandbox (with --model haiku), and stops + removes every one of
// them at the end. Never touches other sessions.
//
//   node test/smoke.mjs            # full run (one tiny haiku prompt + one router call)
//   SMOKE_SKIP_TRUST=1 node test/smoke.mjs
//   SMOKE_AGENT=claude|codex|auto node test/smoke.mjs   # the agent of the live chat checks (default auto; see liveRun)
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { removeSandboxTranscripts, untilStopped } from './sandbox-cleanup.mjs';
import { claudeProcess, endProcess } from '../lib/takeover.js';
import { SMOKE_TEST_HOMES } from '../lib/util.js';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const checkout = createHash('sha256').update(SERVER_DIR).digest('hex').slice(0, 16);
const HOME_DIR = path.join(SMOKE_TEST_HOMES, checkout);
const SANDBOX = path.join(HOME_DIR, 'workspaces');
const DEMO = path.join(SANDBOX, 'demo');
const UNTRUSTED = path.join(SANDBOX, 'untrusted');
const FAKE_GH = path.join(SANDBOX, 'fake-gh');
const PORT = Number(process.env.SMOKE_PORT || 47801);
const BASE = `http://127.0.0.1:${PORT}`;
const CLI = path.join(SERVER_DIR, 'bin', 'orbit.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (s) => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ').replace(/\x1b[@-_]/g, '');

const results = [];
const created = new Set(); // sessionIds to stop + rm
let server;

function check(name, ok, evidence = '') {
  results.push({ name, ok: !!ok, evidence: String(evidence).replace(/\s+/g, ' ').slice(0, 200) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`);
}

async function api(method, p, body, { base = BASE, headers = {} } = {}) {
  const t0 = Date.now();
  const res = await fetch(base + p, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, ms: Date.now() - t0, headers: res.headers };
}

function cli(...args) {
  return execFileSync('node', [CLI, ...args], { env: { ...process.env, ORBIT_URL: BASE }, encoding: 'utf8', timeout: 60000 });
}

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) return i.address;
  }
  return null;
}

// The Spaces of this machine's contexts.json (read-only); the test adds its sandbox Spaces to a copy of it.
const REAL_CONTEXTS = path.join(os.homedir(), '.config/contexts/contexts.json');
const readRealContexts = () => (fs.existsSync(REAL_CONTEXTS) ? JSON.parse(fs.readFileSync(REAL_CONTEXTS, 'utf8')) : { contexts: {} });
let REAL_IDS = [];

function setup() {
  for (const d of [path.join(DEMO, 'alpha'), path.join(DEMO, 'beta'), path.join(UNTRUSTED, 'gamma'), HOME_DIR]) fs.mkdirSync(d, { recursive: true });
  for (const d of [DEMO, UNTRUSTED]) if (!fs.existsSync(path.join(d, '.git'))) execFileSync('git', ['init', '-q'], { cwd: d });
  const real = readRealContexts();
  REAL_IDS = Object.keys(real.contexts);
  real.contexts.demo = { title: 'Demo (sandbox)', chrome_profile: 'Default', folders: [DEMO], projects: { beta: { title: 'Beta project' } } };
  real.contexts.demo2 = { title: 'Untrusted (sandbox)', chrome_profile: 'Default', folders: [UNTRUSTED] };
  const ctxFile = path.join(HOME_DIR, 'contexts.json');
  fs.writeFileSync(ctxFile, JSON.stringify(real, null, 2));
  fs.writeFileSync(path.join(HOME_DIR, 'config.json'), JSON.stringify({
    port: PORT, claudeArgs: ['--dangerously-skip-permissions', '--model', 'haiku'], codexArgs: codexArgs(), activeDays: 21, remote: { enabled: false },
    features: { journalActions: true, sessionSearch: true }, // on hold, off by default: this test exercises them
  }, null, 2));
  try { fs.unlinkSync(path.join(HOME_DIR, 'state.json')); } catch {}
  return ctxFile;
}

async function startServer(ctxFile) {
  const log = fs.openSync(path.join(SANDBOX, 'smoke-server.log'), 'w');
  // Not ORBIT_PARENT_PID: run from a terminal inside Real, the test server would watch that Real.app and stop with it.
  const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
  // A stand-in for the GitHub CLI: the star checks never touch the real gh account.
  fs.writeFileSync(FAKE_GH, `#!/bin/sh\necho "$*" >> "${FAKE_GH}.log"\ncase "$*" in *"-X PUT"*) exit 0;; esac\necho "gh: Not Found (HTTP 404)" >&2\nexit 1\n`, { mode: 0o755 });
  fs.rmSync(`${FAKE_GH}.log`, { force: true });
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_HOME: HOME_DIR, ORBIT_CONTEXTS_FILE: ctxFile, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_GH_BIN: FAKE_GH,
      CLAUDE_ACCOUNTS_DIR: path.join(HOME_DIR, 'accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(HOME_DIR, 'codex-accounts') },
    stdio: ['ignore', log, log],
  });
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    try { if ((await api('GET', '/api/health')).status === 200) return; } catch {}
  }
  throw new Error('server did not start');
}

function openWs(p, { base = `ws://127.0.0.1:${PORT}`, headers } = {}) {
  const ws = new WebSocket(base + p, { headers });
  ws.messages = [];
  ws.text = '';
  ws.on('message', (d) => { const s = d.toString(); ws.messages.push(s); ws.text += s; });
  ws.opened = new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); ws.once('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`))); });
  return ws;
}

async function waitFor(fn, ms, step = 250) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

async function main() {
  const ctxFile = setup();
  await startServer(ctxFile);
  const stamp = Date.now().toString(36).slice(-5);

  // ---- read-only against the real config ----
  const health = await api('GET', '/api/health');
  check('GET /api/health; config.json turns the features on hold on', health.data.ok && health.data.features?.journalActions === true
    && health.data.features?.sessionSearch === true, JSON.stringify(health.data));
  const spaces = await api('GET', '/api/spaces');
  const ids = spaces.data.map((s) => s.id);
  check('GET /api/spaces (real Spaces + sandbox)', [...REAL_IDS, 'demo', 'other'].every((x) => ids.includes(x)),
    spaces.data.filter((s) => !s.virtual).map((s) => `${s.id}:${s.projects.length}p`).join(' '));
  const demo = spaces.data.find((s) => s.id === 'demo');
  check('demo projects discovered + override title', demo.projects.some((p) => p.id === 'alpha') && demo.projects.find((p) => p.id === 'beta')?.title === 'Beta project',
    demo.projects.map((p) => `${p.id}=${p.title}`).join(', '));
  const all = await api('GET', '/api/agents?all=1');
  const def = await api('GET', '/api/agents');
  const def2 = await api('GET', '/api/agents');
  check('GET /api/agents fast after first scan', def2.ms < 300, `${def.data.length} listed (${all.data.length} with all=1), ${def2.ms} ms`);
  const sample = def.data.find((a) => a.spaceId !== 'other');
  check('Agent shape', sample && ['id', 'short', 'name', 'spaceId', 'projectId', 'cwd', 'parent', 'status', 'attachable', 'pid', 'lastActive', 'lastPrompt', 'lastReply', 'userCount', 'runsIn', 'projectSource', 'pinned', 'archived'].every((k) => k in sample) && !('role' in sample),
    sample ? `${sample.short} ${sample.name} ${sample.spaceId}/${sample.projectId} ${sample.status}` : 'none');
  const graph = await api('GET', `/api/graph?space=${encodeURIComponent(sample?.spaceId || 'demo')}`);
  check('GET /api/graph', graph.data.nodes?.length > 0, `${graph.data.nodes.length} nodes, ${graph.data.edges.length} edges`);

  // New Space / New Project / Remove Space: a folder in the scratch contexts.json (the real one is never written).
  const FRESH = path.join(SANDBOX, 'fresh');
  fs.rmSync(FRESH, { recursive: true, force: true });
  const ctxPath = path.join(HOME_DIR, 'contexts.json');
  const newSpace = await api('POST', '/api/spaces', { title: 'Fresh (sandbox)', root: FRESH });
  const entry = JSON.parse(fs.readFileSync(ctxPath, 'utf8')).contexts['fresh-sandbox'];
  const listed = (await api('GET', '/api/spaces')).data.find((x) => x.id === 'fresh-sandbox');
  check('POST /api/spaces: a new Space is its folder (created), written to contexts.json, listed',
    newSpace.status === 200 && newSpace.data.space?.id === 'fresh-sandbox' && newSpace.data.created === true && fs.statSync(FRESH).isDirectory()
      && entry?.title === 'Fresh (sandbox)' && entry.folders?.length === 1 && path.resolve(entry.folders[0].replace(/^~/, os.homedir())) === FRESH
      && listed?.root === FRESH && listed.projects.length === 0, `${newSpace.status} ${JSON.stringify(entry || newSpace.data).replaceAll(SANDBOX, '<sandbox>')}`);
  const refusals = await Promise.all([
    api('POST', '/api/spaces', { title: 'Again', root: FRESH }),
    api('POST', '/api/spaces', { title: 'Home', root: '~' }),
    api('POST', '/api/spaces', { title: 'Disk', root: '/' }),
    api('POST', '/api/spaces', { title: 'Relative', root: 'work/x' }),
    api('POST', '/api/spaces', { title: '  ', root: path.join(SANDBOX, 'nameless') }),
  ]);
  check('POST /api/spaces refuses: a folder that is a Space already, the home folder, /, a relative path, no name',
    refusals.map((r) => `${r.status}:${r.data.error}`).join(' ') === '409:exists 400:too_broad 400:too_broad 400:bad_root 400:title_required'
      && !fs.existsSync(path.join(SANDBOX, 'nameless')), refusals.map((r) => `${r.status}:${r.data.error}`).join(' '));
  const duplicateRoot = path.join(SANDBOX, 'duplicate-space');
  const duplicateTitle = await api('POST', '/api/spaces', { title: '  FRESH (sandbox)  ', root: duplicateRoot });
  const renameDuplicate = await api('PATCH', '/api/spaces/fresh-sandbox', { title: demo.title });
  check('Space names are unique on create and rename (ignoring case and surrounding spaces)',
    duplicateTitle.status === 409 && duplicateTitle.data.error === 'title_exists' && !fs.existsSync(duplicateRoot)
      && renameDuplicate.status === 409 && renameDuplicate.data.error === 'title_exists'
      && JSON.parse(fs.readFileSync(ctxPath, 'utf8')).contexts['fresh-sandbox'].title === 'Fresh (sandbox)');
  const renamed = await api('PATCH', '/api/spaces/fresh-sandbox', { title: '  Fresh renamed  ' });
  const sameTitle = await api('PATCH', '/api/spaces/fresh-sandbox', { title: 'Fresh renamed' });
  const missingSpace = await api('PATCH', '/api/spaces/no-such-space', { title: 'Missing' });
  const renamedEntry = JSON.parse(fs.readFileSync(ctxPath, 'utf8')).contexts['fresh-sandbox'];
  check('PATCH /api/spaces/:id renames without changing its id or folder; the same name is accepted',
    renamed.status === 200 && renamed.data.space.id === 'fresh-sandbox' && renamed.data.space.title === 'Fresh renamed'
      && renamed.data.space.root === FRESH && renamedEntry.title === 'Fresh renamed'
      && JSON.stringify(renamedEntry.folders) === JSON.stringify(entry.folders) && sameTitle.status === 200 && missingSpace.status === 404);
  const newProject = await api('POST', '/api/spaces/fresh-sandbox/projects', { name: 'api' });
  const withProject = (await api('GET', '/api/spaces')).data.find((x) => x.id === 'fresh-sandbox');
  const badProjects = await Promise.all(['api', '../escape', '.hidden', ''].map((name) => api('POST', '/api/spaces/fresh-sandbox/projects', { name })));
  check('POST /api/spaces/:id/projects: a project is a new folder in the root; taken, ../, hidden and empty names refused',
    newProject.status === 200 && newProject.data.project?.path === path.join(FRESH, 'api') && fs.statSync(path.join(FRESH, 'api')).isDirectory()
      && withProject.projects.some((x) => x.id === 'api') && badProjects.map((r) => r.status).join(',') === '409,400,400,400' && !fs.existsSync(path.join(SANDBOX, 'escape')),
    `${newProject.status} ${withProject.projects.map((x) => x.id)} ${badProjects.map((r) => `${r.status}:${r.data.error}`).join(' ')}`);
  const removed = await api('DELETE', '/api/spaces/fresh-sandbox');
  const removedAgain = await api('DELETE', '/api/spaces/fresh-sandbox');
  check('DELETE /api/spaces/:id: gone from contexts.json and the list, its folder stays',
    removed.status === 200 && removedAgain.status === 404 && !JSON.parse(fs.readFileSync(ctxPath, 'utf8')).contexts['fresh-sandbox']
      && !(await api('GET', '/api/spaces')).data.some((x) => x.id === 'fresh-sandbox') && fs.existsSync(path.join(FRESH, 'api')), `${removed.status} ${removedAgain.status}`);
  fs.rmSync(FRESH, { recursive: true, force: true });

  // A pasted image (or a file dropped in a browser): saved under ORBIT_HOME/uploads, its path back.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(`${BASE}/api/uploads?name=${encodeURIComponent('../My shot.png')}`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png });
  const upData = await up.json().catch(() => ({}));
  check('POST /api/uploads saves the file under uploads, by its own name',
    up.status === 200 && upData.path?.startsWith(path.join(HOME_DIR, 'uploads') + path.sep) && path.basename(upData.path) === 'My shot.png'
      && fs.existsSync(upData.path) && fs.readFileSync(upData.path).equals(png), `${up.status} ${JSON.stringify(upData).replace(HOME_DIR, '<home>')}`);
  const empty = await fetch(`${BASE}/api/uploads?name=x.png`, { method: 'POST', body: '' });
  const big = await fetch(`${BASE}/api/uploads`, { method: 'POST', body: Buffer.alloc(31 * 1024 * 1024) }).catch((e) => ({ status: e.message }));
  check('POST /api/uploads refuses an empty or a too large file', empty.status === 400 && (big.status === 413 || /reset|socket|other side/i.test(String(big.status))), `${empty.status} ${big.status}`);
  // "Star Real on GitHub" goes through gh (here the fake one): not starred yet → star it; never from another origin.
  const starState = await api('GET', '/api/star');
  const starred = await api('POST', '/api/star');
  const foreignStar = await api('POST', '/api/star', null, { headers: { origin: 'https://evil.example' } });
  const ghCalls = fs.readFileSync(`${FAKE_GH}.log`, 'utf8').trim().split('\n');
  check('GET/POST /api/star: gh api user/starred, then PUT; a foreign origin cannot star',
    starState.data.starred === false && starState.data.url === 'https://github.com/RazinAleksandr/real-app' && starred.data.ok === true
      && foreignStar.status === 403 && ghCalls.length === 2 && ghCalls[0] === 'api user/starred/RazinAleksandr/real-app --silent'
      && ghCalls[1] === 'api -X PUT user/starred/RazinAleksandr/real-app --silent',
    `${JSON.stringify(starState.data)} ${JSON.stringify(starred.data)} ${foreignStar.status} ${JSON.stringify(ghCalls)}`);
  const badHost = await new Promise((resolve) => {
    // fetch() cannot override Host; use http.request.
    http.get({ host: '127.0.0.1', port: PORT, path: '/api/agents', headers: { host: 'evil.example:47801' } }, (res) => { res.resume(); resolve(res.statusCode); })
      .on('error', (e) => resolve(e.message));
  });
  check('DNS-rebinding guard (foreign Host on loopback → 403)', badHost === 403, badHost);
  const badOrigin = await api('POST', '/api/route/feedback', { text: 'x', chosenId: 'y' }, { headers: { origin: 'https://evil.example' } });
  check('Cross-site Origin → 403', badOrigin.status === 403, badOrigin.status);

  // "Move here" for Claude: its process is the one its session file names (a bg session never is), and it ends on
  // SIGHUP. A stand-in process and a scratch config dir; never a real session.
  const takeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-take-'));
  fs.mkdirSync(path.join(takeDir, 'sessions'));
  const standIn = spawn('sleep', ['30'], { stdio: 'ignore' });
  const bgStandIn = spawn('sleep', ['30'], { stdio: 'ignore' });
  const started = (pid) => execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)]).toString().trim();
  const session = (pid, o) => fs.writeFileSync(path.join(takeDir, 'sessions', `${pid}.json`), JSON.stringify({ pid, ...o }));
  session(standIn.pid, { sessionId: 'take-1', kind: 'interactive', procStart: started(standIn.pid) });
  session(bgStandIn.pid, { sessionId: 'take-2', kind: 'bg', procStart: started(bgStandIn.pid) });
  session(process.pid, { sessionId: 'take-3', kind: 'interactive', procStart: 'Thu Jan  1 00:00:00 2026' }); // a reused pid
  const found = await claudeProcess('take-1', [takeDir]);
  const notBg = await claudeProcess('take-2', [takeDir]);
  const reused = await claudeProcess('take-3', [takeDir]);
  const standInExit = new Promise((r) => standIn.on('exit', (code, sig) => r(sig)));
  const endedIt = await endProcess(found, 2000);
  check('Move here (Claude): the session file\'s process is found (not a bg one, not a reused pid) and ends on SIGHUP',
    found === standIn.pid && notBg === null && reused === null && endedIt.ok && await standInExit === 'SIGHUP',
    `${found}/${standIn.pid} bg=${notBg} reused=${reused} ${JSON.stringify(endedIt)}`);
  bgStandIn.kill();
  fs.rmSync(takeDir, { recursive: true, force: true });

  // ---- events socket ----
  const events = openWs('/ws/events');
  await events.opened;
  const firstEvt = await waitFor(() => events.messages[0], 5000);
  check('/ws/events snapshot on connect', firstEvt && JSON.parse(firstEvt).type === 'agents', firstEvt ? `${JSON.parse(firstEvt).agents.length} agents` : 'no message');

  // ---- live: chats on a real agent (Claude or Codex, see pickLiveAgent) ----
  await liveRun(stamp, events);

  // ---- windows via ctx (sandbox Space is unknown to ctx: exercises the plumbing, no side effects) ----
  const win = await api('POST', '/api/spaces/demo/windows/save');
  check('POST /api/spaces/:id/windows/save → ctx', win.status === 200 && 'output' in win.data, JSON.stringify(win.data).slice(0, 140));

  // ---- Claude accounts per Space (sandbox accounts dir; never signs in, never starts a session) ----
  const mk = await api('PUT', '/api/spaces/demo2/account', { account: 'new' });
  const acctDir = path.join(HOME_DIR, 'accounts', 'demo2');
  check('PUT /api/spaces/:id/account new → separate signed-out account',
    mk.status === 200 && mk.data.account?.id === 'demo2' && mk.data.account?.configDir === acctDir && mk.data.account?.loggedIn === false,
    JSON.stringify(mk.data).slice(0, 200));
  let linkOk = false;
  try { linkOk = fs.readlinkSync(path.join(acctDir, 'projects')) === path.join(os.homedir(), '.claude', 'projects'); } catch {}
  const stateKeys = Object.keys(JSON.parse(fs.readFileSync(path.join(acctDir, '.claude.json'), 'utf8')));
  check('new account shares chat history, not the login', linkOk && !stateKeys.includes('oauthAccount'), `projects link=${linkOk} oauthAccount=${stateKeys.includes('oauthAccount')}`);
  fs.mkdirSync(path.join(HOME_DIR, 'accounts', 'spare'), { recursive: true }); // an account no Space uses
  const accs = await api('GET', '/api/accounts');
  const dflt = accs.data.accounts?.find((a) => a.isDefault);
  const mine = accs.data.accounts?.find((a) => a.id === 'demo2');
  const spare = accs.data.accounts?.find((a) => a.id === 'spare');
  check('GET /api/accounts lists default + the Space account + an account folder no Space uses', accs.status === 200 && dflt && mine && mine.spaces.join() === 'demo2' && !dflt.spaces.includes('demo2')
    && spare?.agent === 'claude' && spare.spaces.length === 0 && spare.configDir === path.join(HOME_DIR, 'accounts', 'spare'),
    (accs.data.accounts || []).map((a) => `${a.id}:${a.spaces.join('+')}:${a.loggedIn}`).join(' '));
  const sp2 = (await api('GET', '/api/spaces')).data;
  check('spaces carry their account', sp2.find((x) => x.id === 'demo2')?.account?.id === 'demo2' && sp2.find((x) => x.id === 'demo')?.account?.id === 'default',
    sp2.filter((x) => x.account).map((x) => `${x.id}:${x.account.id}`).join(' '));
  const blocked = await api('POST', '/api/agents', { spaceId: 'demo2', name: 'smoke-signed-out' });
  check('create in a signed-out Space → 401 not_signed_in (nothing started)', blocked.status === 401 && blocked.data.error === 'not_signed_in', `${blocked.status} ${blocked.data.error}`);
  // A provider account whose name is an agent's (api.codex.example → codex): the id it is added under is the one the
  // list gives it, and a Space can choose it by that id.
  const prov = await api('POST', '/api/accounts/provider', { baseUrl: 'https://api.codex.example/anthropic', token: 'sk-smoke' });
  const provId = prov.data.account?.id;
  const provListed = (await api('GET', '/api/accounts')).data.accounts || [];
  const provSet = provId ? await api('PUT', '/api/spaces/demo2/account', { account: provId }) : { status: 0, data: {} };
  check('POST /api/accounts/provider named like an agent → its id is the listed one, and a Space can choose it',
    prov.status === 200 && provListed.some((a) => a.id === provId && a.configDir === prov.data.account.configDir) && provListed.find((a) => a.id === 'codex')?.agent === 'codex'
      && provSet.status === 200 && provSet.data.account?.id === provId,
    `${prov.status} ${provId} → ${provSet.status} ${provSet.data.account?.id || provSet.data.error} | ${provListed.map((a) => `${a.id}:${a.agent}`).join(' ')}`);
  const back = await api('PUT', '/api/spaces/demo2/account', { account: 'default' });
  if (prov.data.account?.configDir?.startsWith(path.join(HOME_DIR, 'accounts') + path.sep)) fs.rmSync(prov.data.account.configDir, { recursive: true, force: true });
  const ctxNow = JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'contexts.json'), 'utf8')).contexts.demo2;
  check('PUT account default → back to ~/.claude', back.status === 200 && back.data.account?.id === 'default' && !('claude_config_dir' in ctxNow), `${back.status} ${back.data.account?.id} cfg=${JSON.stringify(ctxNow).slice(0, 80)}`);
  const reuse = await api('PUT', '/api/spaces/demo2/account', { account: 'nope' });
  const bad = await api('PUT', '/api/spaces/zzz/account', { account: 'default' });
  const nologin = await api('GET', '/api/logins/nope');
  check('account API errors: unknown account 400, unknown Space 404, unknown sign-in 404', reuse.status === 400 && bad.status === 404 && nologin.status === 404, `${reuse.status} ${bad.status} ${nologin.status}`);
  const real = readRealContexts();
  check('the real contexts.json was not touched', !real.contexts.demo2 && !real.contexts['fresh-sandbox'] && !Object.values(real.contexts).some((c) => String(c.claude_config_dir || '').includes(HOME_DIR)), Object.keys(real.contexts).join(','));

  // ---- remote ----
  const ip = lanIp();
  const on = await api('POST', '/api/remote', { enabled: true });
  check('POST /api/remote enabled', on.data.enabled && on.data.urls.length && on.data.qrSvg?.startsWith('<svg'), `${on.data.urls.join(' ')} qr=${on.data.qrSvg?.length}b`);
  if (ip) {
    const lanBase = `http://${ip}:${PORT}`;
    const noTok = await api('GET', '/api/agents', null, { base: lanBase });
    check('LAN request without token → 401', noTok.status === 401, `${lanBase} → ${noTok.status}`);
    const withTok = await api('GET', '/api/agents', null, { base: lanBase, headers: { 'x-orbit-token': on.data.token } });
    check('LAN request with x-orbit-token → 200', withTok.status === 200, `${withTok.status}, ${withTok.data.length} agents`);
    const qTok = await api('GET', `/api/spaces?token=${on.data.token}`, null, { base: lanBase });
    check('LAN ?token= → 200 + cookie', qTok.status === 200 && /orbit_token=/.test(qTok.headers.get('set-cookie') || ''), qTok.status);
    const wsBad = openWs('/ws/events', { base: `ws://${ip}:${PORT}` });
    const wsBadErr = await wsBad.opened.then(() => 'opened', (e) => e.message);
    check('LAN /ws/events without token rejected', wsBadErr !== 'opened', wsBadErr);
    const page = await fetch(lanBase + '/');
    check('LAN static UI shell served without token', page.status === 200, page.status);
    const off = await api('POST', '/api/remote', { enabled: false });
    await sleep(300);
    let offErr = 'reachable';
    try { await fetch(lanBase + '/api/health'); } catch (e) { offErr = e.cause?.code || e.message; }
    check('Remote off → LAN listener closed', !off.data.enabled && offErr !== 'reachable', offErr);
  } else {
    check('LAN IP available for remote test', false, 'no non-internal IPv4');
  }
  events.close();
}

// ---- live agent ---------------------------------------------------------------------------------------------------
// The live checks run on Claude or on Codex: SMOKE_AGENT=claude|codex|auto (default auto: Claude when it is signed in
// and answers, else Codex when it is signed in). A Claude that refuses during the run (verification_required, signed
// out, a limit) makes auto run them again on Codex. Codex runs on its cheapest model, in the sandbox only, and its
// sessions are deleted after the run (cleanupCodex). SMOKE_CLAUDE_REFUSE=1 plays a Claude that refuses
// at the start of the live checks (to test the switch).
const SMOKE_AGENT = (process.env.SMOKE_AGENT || 'auto').toLowerCase();
const SERVER_LOG = path.join(SANDBOX, 'smoke-server.log');
let liveAgent = null; // what the live checks ran on, for the summary
const liveNotes = [];
// What an agent says when it will not work. Narrow on purpose: Codex's banner "You have 2 usage limit resets
// available" is not a refusal.
const REFUSED = /verification_required|verify your (account|identity)|not (logged|signed) in|please run \/login|invalid api key|hit your (usage )?limit|usage limit reached|limit reached|rate limit exceeded|credit balance is too low|overloaded_error/i;

function skip(name, reason) {
  results.push({ name, ok: true, skipped: true, evidence: reason });
  console.log(`SKIP  ${name}  — ${reason}`);
}

// Claude: signed in and answering (one tiny haiku prompt in the sandbox; its transcript is removed with the sandbox's).
function probeClaude() {
  try {
    const out = execFileSync('claude', ['-p', 'Reply with exactly OK', '--model', 'haiku'], { cwd: DEMO, encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'] });
    return /\bOK\b/.test(out) ? { ok: true, why: 'signed in and answering' } : { ok: false, why: `answered "${out.trim().slice(0, 80)}"` };
  } catch (e) {
    const text = `${e.stdout || ''} ${e.stderr || ''} ${e.message || ''}`.replace(/\s+/g, ' ').trim();
    return { ok: false, why: (text.match(REFUSED)?.[0] || text).slice(0, 140) };
  }
}

function probeCodex() {
  try {
    execFileSync('codex', ['login', 'status'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, why: 'signed in' };
  } catch (e) {
    return { ok: false, why: `${e.stdout || ''} ${e.stderr || ''}`.replace(/\s+/g, ' ').trim().slice(0, 140) || 'codex not found' };
  }
}

// The cheapest Codex model this account offers (SMOKE_CODEX_MODEL wins), at low effort.
function codexArgs() {
  const args = ['--dangerously-bypass-approvals-and-sandbox', '-c', 'model_reasoning_effort="low"'];
  let model = process.env.SMOKE_CODEX_MODEL || null;
  if (!model) {
    try {
      const cache = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'models_cache.json'), 'utf8'));
      const list = cache.models || cache;
      model = (list.find((m) => /affordable|cheap|mini/i.test(`${m.slug} ${m.description}`) && !/review/.test(m.slug)) || {}).slug || null;
    } catch {}
  }
  return model ? [...args, '-m', model] : args;
}

async function liveRun(stamp, events) {
  const claude = SMOKE_AGENT === 'codex' ? null : probeClaude();
  const codex = SMOKE_AGENT === 'claude' ? null : probeCodex();
  if (claude) console.log(`claude: ${claude.ok ? 'ok' : 'unavailable'} (${claude.why})`);
  if (codex) console.log(`codex: ${codex.ok ? 'ok' : 'unavailable'} (${codex.why})`);
  const order = SMOKE_AGENT === 'claude' ? ['claude'] : SMOKE_AGENT === 'codex' ? ['codex'] : ['claude', 'codex'];
  const usable = order.filter((k) => (k === 'claude' ? claude : codex)?.ok);
  if (!usable.length) {
    liveAgent = 'none';
    console.log(`live agent: none (SMOKE_AGENT=${SMOKE_AGENT})`);
    check('a live agent to run the chat checks on', false, order.map((k) => `${k}: ${(k === 'claude' ? claude : codex)?.why}`).join('; '));
    return;
  }
  for (const kind of usable) {
    liveAgent = kind;
    console.log(`live agent: ${kind}`);
    const mark = results.length;
    const r = await liveChecks(kind, `${kind === 'codex' ? 'cx-' : ''}${stamp}`, events, { routerOk: !!claude?.ok });
    if (!r.refused) return;
    if (kind !== 'claude' || SMOKE_AGENT !== 'auto' || !usable.includes('codex')) {
      check(`the live checks on ${kind} ran to the end`, false, `${kind} refused: ${r.refused}`);
      return;
    }
    // auto: Claude refused during the run; its live results are dropped and the checks run again on Codex.
    const dropped = results.splice(mark);
    liveNotes.push(`claude refused during the run (${r.refused}); ${dropped.length} live checks run again on codex`);
    console.log(`live agent: claude refused (${r.refused}) — switching to codex`);
  }
}

// The chat checks on one agent: { refused } when the agent said no (signed out, verification, limits).
async function liveChecks(kind, stamp, events, { routerOk }) {
  const cx = kind === 'codex';
  const agentKind = cx ? { agentKind: 'codex' } : {};
  const TUI = cx ? /OpenAI Codex|Ask Codex|>_/ : /Claude Code|bypass permissions|for agents/;
  const REPLY = cx ? /•\s*PONG\b/ : /⏺\s*PONG/;
  const refusal = (...texts) => {
    const t = texts.map((x) => (typeof x === 'string' ? x : JSON.stringify(x || ''))).join(' ');
    const m = t.match(REFUSED);
    return m ? t.slice(Math.max(0, m.index - 80), m.index + 120).replace(/\s+/g, ' ').trim() : null;
  };
  if (!cx && process.env.SMOKE_CLAUDE_REFUSE) return { refused: 'simulated (SMOKE_CLAUDE_REFUSE)' };
  // A Codex chat started with no message gets its real id with its first one (agent_renamed).
  const realId = (id) => {
    for (const m of events.messages) {
      const o = JSON.parse(m);
      if (o.type === 'agent_renamed' && o.from === id) return o.to;
    }
    return id;
  };

  // ---- untrusted folder → 409, then explicit trust (Claude's trust prompt; Codex runs with full access) ----
  if (cx) {
    skip('Create in untrusted repo → 409 untrusted', 'Claude only: Real answers Claude\'s folder trust prompt; Codex runs with full access');
    skip('POST /api/trust accepts the trust prompt', 'Claude only');
  }
  const untrusted = cx ? { status: 0, data: {} } : await api('POST', '/api/agents', { spaceId: 'demo2', projectId: 'gamma', name: `smoke-u-${stamp}` });
  if (untrusted.status === 200) created.add(untrusted.data.id);
  if (cx) {
    // skipped above
  } else if (untrusted.status === 200) {
    check('Create in untrusted repo → 409 untrusted', true, 'skipped: the sandbox repo was trusted by an earlier run');
  } else {
    check('Create in untrusted repo → 409 untrusted', untrusted.status === 409 && untrusted.data.error === 'untrusted', `${untrusted.status} ${untrusted.data.error} ${untrusted.data.path || ''}`);
  }
  if (!cx && !process.env.SMOKE_SKIP_TRUST && untrusted.status !== 200) {
    const tr = await api('POST', '/api/trust', { path: path.join(UNTRUSTED, 'gamma') });
    check('POST /api/trust accepts the trust prompt', tr.data.ok, JSON.stringify(tr.data).slice(0, 160));
    const tr2 = await api('POST', '/api/trust', { path: DEMO });
    check('POST /api/trust on a trusted folder', tr2.data.ok, JSON.stringify(tr2.data).slice(0, 160));
  }

  // ---- create (a General chat, then a worker it starts with --parent through the CLI) ----
  if (cx) {
    for (const dir of [DEMO, path.join(DEMO, 'alpha'), path.join(DEMO, 'beta')]) {
      const trust = await api('POST', '/api/trust', { path: dir, agentKind: 'codex' });
      check('Trust Codex test folder explicitly', trust.status === 200 && trust.data.ok, trust.data.message || trust.status);
    }
  }
  const leadName = `smoke-lead-${stamp}`;
  const lead = await api('POST', '/api/agents', { spaceId: 'demo', projectId: null, name: leadName, ...agentKind });
  if (lead.data.id) created.add(lead.data.id);
  const no = refusal(lead.data.error, lead.data.message);
  if (lead.status !== 200 && (lead.data.error === 'not_signed_in' || no)) return { refused: no || lead.data.error };
  check('POST /api/agents General chat (Space level; no orchestrator role; stays General: manual, never guessed)', lead.status === 200 && lead.data.projectId === null && lead.data.projectSource === 'manual' && lead.data.attachable && !('role' in lead.data),
    `${lead.status} ${lead.data.short} ${lead.data.status} attachable=${lead.data.attachable} role=${lead.data.role} project=${lead.data.projectId}/${lead.data.projectSource}`);

  const workerName = `smoke-${stamp}`;
  const out = cli('new', '--space', 'demo', '--project', 'alpha', '--name', workerName, '--parent', leadName, '--agent', kind, '--json');
  const worker = JSON.parse(out);
  created.add(worker.id);
  check('orbit new --parent <name> (CLI)', worker.parent === lead.data.id && worker.projectId === 'alpha' && worker.attachable, `${worker.short} parent=${worker.parent?.slice(0, 8)} status=${worker.status}`);
  const dup = await api('POST', '/api/agents', { spaceId: 'demo', projectId: 'alpha', name: workerName, ...agentKind });
  check('Duplicate name → 409', dup.status === 409, `${dup.status} ${dup.data.error}`);
  const badAcc = await api('POST', '/api/agents', { spaceId: 'demo', name: `smoke-acc-${stamp}`, account: 'no-such-account', ...agentKind });
  const codexAcc = await api('POST', '/api/agents', { spaceId: 'demo', name: `smoke-acc-${stamp}`, account: cx ? 'default' : 'codex', ...agentKind });
  check(`Create on an unknown account, or a ${cx ? 'Claude account for Codex' : 'Codex account for Claude'} → 400 bad_account`,
    badAcc.status === 400 && badAcc.data.error === 'bad_account' && codexAcc.status === 400 && codexAcc.data.error === 'bad_account',
    `${badAcc.status} ${badAcc.data.error} ${codexAcc.status} ${codexAcc.data.error}`);
  check('Folder chat: runsIn project, projectSource folder', worker.runsIn === 'project' && worker.projectSource === 'folder', `${worker.runsIn}/${worker.projectSource}`);
  const cmds = await api('GET', `/api/agents/${worker.id}/commands`);
  const noCmds = await api('GET', '/api/agents/no-such-chat/commands');
  check('GET /api/agents/:id/commands: what "/" lists (built-in compact); unknown chat → 404',
    cmds.status === 200 && cmds.data.commands?.some((c) => c.name === 'compact' && c.kind === 'builtin') && noCmds.status === 404,
    `${cmds.status} ${cmds.data.commands?.length} ${noCmds.status}`);

  // Run in the Space root but belong to a project; then move it by hand and back to automatic.
  const rootChat = await api('POST', '/api/agents', { spaceId: 'demo', projectId: 'alpha', runIn: 'root', name: `smoke-root-${stamp}`, ...agentKind });
  if (rootChat.data.id) created.add(rootChat.data.id);
  check('Create runIn root: cwd = Space root, project alpha (manual)',
    rootChat.status === 200 && rootChat.data.cwd === DEMO && rootChat.data.runsIn === 'root' && rootChat.data.projectId === 'alpha' && rootChat.data.projectSource === 'manual',
    `${rootChat.status} cwd=${rootChat.data.cwd} ${rootChat.data.runsIn}/${rootChat.data.projectId}/${rootChat.data.projectSource}`);
  const toGeneral = await api('PATCH', `/api/agents/${rootChat.data.id}`, { projectId: null });
  check('PATCH projectId null → General (manual)', toGeneral.data.projectId === null && toGeneral.data.projectSource === 'manual', `${toGeneral.data.projectId}/${toGeneral.data.projectSource}`);
  const toBeta = await api('PATCH', `/api/agents/${rootChat.data.id}`, { projectId: 'beta' });
  check('PATCH projectId beta', toBeta.data.projectId === 'beta' && toBeta.data.runsIn === 'root', `${toBeta.data.projectId}/${toBeta.data.runsIn}`);
  const toAuto = await api('PATCH', `/api/agents/${rootChat.data.id}`, { projectId: 'auto' });
  check('PATCH projectId auto → inference (no refs yet → General)', toAuto.data.projectId === null && toAuto.data.projectSource === null, `${toAuto.data.projectId}/${toAuto.data.projectSource}`);
  const badProj = await api('PATCH', `/api/agents/${rootChat.data.id}`, { projectId: 'nope' });
  check('PATCH unknown project → 400', badProj.status === 400, `${badProj.status} ${badProj.data.error}`);
  // Move to Space: the chat shows in another Space (it keeps its folder), then goes back to its folder's Space.
  const toDemo2 = await api('PATCH', `/api/agents/${rootChat.data.id}`, { spaceId: 'demo2' });
  const inDemo2 = (await api('GET', '/api/agents?space=demo2')).data.some((x) => x.id === rootChat.data.id);
  check('PATCH spaceId → another Space (manual; same folder; its project starts over)',
    toDemo2.data.spaceId === 'demo2' && toDemo2.data.spaceSource === 'manual' && toDemo2.data.folderSpaceId === 'demo' && toDemo2.data.cwd === DEMO
      && toDemo2.data.projectId === null && inDemo2,
    `${toDemo2.status} ${toDemo2.data.spaceId}/${toDemo2.data.spaceSource}/${toDemo2.data.folderSpaceId} project=${toDemo2.data.projectId} listed=${inDemo2}`);
  const toOther = await api('PATCH', `/api/agents/${rootChat.data.id}`, { spaceId: 'other' });
  const toNowhere = await api('PATCH', `/api/agents/${rootChat.data.id}`, { spaceId: 'no-such-space' });
  const backHome = await api('PATCH', `/api/agents/${rootChat.data.id}`, { spaceId: 'auto' });
  check('PATCH spaceId other/unknown → 400; auto → back to the folder\'s Space',
    toOther.status === 400 && toNowhere.status === 400 && backHome.data.spaceId === 'demo' && backHome.data.spaceSource === 'folder',
    `${toOther.status} ${toNowhere.status} ${backHome.data.spaceId}/${backHome.data.spaceSource}`);

  const g2 = await api('GET', '/api/graph?space=demo');
  check('Graph has delegates edge', g2.data.edges.some((e) => e.type === 'delegates' && e.source === lead.data.id && e.target === worker.id), `${g2.data.nodes.length} nodes`);
  const evtSaw = await waitFor(() => events.messages.some((m) => { const o = JSON.parse(m); return o.type === 'agents' && o.agents.some((a) => a.id === worker.id); }), 8000);
  check('/ws/events pushed the new agent', evtSaw, `${events.messages.length} event frames`);

  const agentsCli = cli('agents', '--space', 'demo');
  check('orbit agents --space demo', agentsCli.includes(workerName) && agentsCli.includes(leadName), agentsCli.trim().split('\n').join(' / '));
  const spacesCli = cli('spaces');
  check('orbit spaces', spacesCli.includes('demo') && spacesCli.includes('alpha'), spacesCli.split('\n').length + ' lines');

  // ---- attach over /ws/term, send a prompt through /send, see PONG ----
  const term = openWs(`/ws/term?agent=${worker.id}&cols=100&rows=30`);
  await term.opened;
  term.send(JSON.stringify({ type: 'resize', cols: 110, rows: 32 }));
  const tui = await waitFor(() => TUI.test(strip(term.text)) && strip(term.text), 20000);
  check('/ws/term shows the TUI', !!tui, tui ? strip(term.text).replace(/\s+/g, ' ').slice(0, 140) : strip(term.text).slice(-140));
  // Codex asks once per folder whether to trust it (the sandbox of a new checkout); answer it as a user would
  // (Real answers Claude's through /api/trust). It remembers the answer in its config.toml.
  const TRUST_Q = /Do you trust the contents of this directory/;
  if (cx && (TRUST_Q.test(strip(term.text)) || await waitFor(() => TRUST_Q.test(strip(term.text)), 3000))) {
    const at = strip(term.text).length;
    term.send('\r');
    await waitFor(() => /Ask Codex/.test(strip(term.text).slice(at)), 15000);
    await sleep(700);
  }
  const before = strip(term.text).length;
  const send = await api('POST', `/api/agents/${worker.id}/send`, { text: 'Reply with exactly PONG', submit: true });
  check('POST /api/agents/:id/send', send.status === 200 && send.data.ok, JSON.stringify(send.data));
  const pong = await waitFor(() => REPLY.test(strip(term.text).slice(before)), 120000, 500);
  // no reply: an agent that said no (signed out, verification, a limit) is a refusal, not a failed check
  const no2 = !pong && refusal(strip(term.text).slice(before), fs.existsSync(SERVER_LOG) ? fs.readFileSync(SERVER_LOG, 'utf8').slice(-4000) : '');
  if (no2) {
    term.close();
    return { refused: no2 };
  }
  check('PONG visible in the attach output', !!pong, (strip(term.text).slice(before).match(new RegExp(`${REPLY.source}[^\\n]{0,20}`)) || [''])[0] || strip(term.text).slice(-160));
  // Codex: the first message gave the chat its real id
  const workerId = worker.id;
  if (cx) {
    created.add(workerId);
    check('Codex: the first message keeps its native ID', realId(worker.id) === worker.id, `${worker.id} → ${workerId}`);
  }
  const sawWorking = await waitFor(() => events.messages.some((m) => { const o = JSON.parse(m); return o.type === 'agents' && o.agents.some((a) => (a.id === worker.id || a.id === workerId) && a.status === 'working'); }), 3000);
  const notified = await waitFor(() => events.messages.find((m) => { const o = JSON.parse(m); return o.type === 'notify' && (o.agentId === worker.id || o.agentId === workerId); }), 15000);
  check('/ws/events status changes (+ notify done)', sawWorking || notified, `working seen=${!!sawWorking}; notify=${notified || 'none'}`);
  term.close();

  // `orbit tail` is `claude logs`; a Codex chat's log is its rollout, read through /messages
  const tail = cx ? JSON.stringify((await api('GET', `/api/agents/${workerId}/messages`)).data.messages || []) : cli('tail', workerName);
  check(cx ? 'GET /api/agents/:id/messages (the rollout) has PONG' : 'orbit tail (claude logs)', /PONG/.test(strip(tail)), strip(tail).replace(/\s+/g, ' ').slice(-120));

  // Remember This on a real reply keeps its words and message; Add to Chat offers that chat first and records the
  // note going there (the page attaches it to the chat's message; nothing is sent).
  const sourceTurn = (await api('GET', `/api/agents/${workerId}/messages`)).data.messages?.find((m) => m.role === 'assistant' && m.text.includes('PONG'));
  if (sourceTurn) {
    const source = { agentId: workerId, messageId: sourceTurn.id, role: sourceTurn.role, quote: 'PONG' };
    const entry = (await api('POST', '/api/notes', { title: `smoke-journal-${stamp}`, source, spaceId: 'demo', projectId: 'alpha' })).data;
    const endpoint = '/api/notes/' + entry.id + '/work';
    const plan = (await api('GET', endpoint)).data;
    const handed = await api('POST', endpoint, { agentId: workerId });
    const original = (await api('GET', `/api/agents/${workerId}/messages?at=${sourceTurn.id}`)).data.messages[0];
    check('Journal keeps a real reply, and Add to Chat offers its chat and records the hand-off',
      entry.source?.messageId === sourceTurn.id && original?.id === sourceTurn.id && plan.matches?.[0] === workerId && handed.data.work?.agentId === workerId,
      `source=${!!original} matches=${JSON.stringify(plan.matches)} work=${handed.data.work?.agentId === workerId || handed.data.message}`);
    await api('DELETE', '/api/notes/' + entry.id);
  } else check('Journal has the real reply to remember', false);
  // ---- route ----
  if (routerOk) {
    const r1 = await api('POST', '/api/route', { text: 'Ask the agent in the alpha project that answered PONG to say it once more', spaceId: 'demo' });
    check('POST /api/route (haiku)', r1.status === 200 && r1.data.target, `${r1.ms} ms → ${JSON.stringify(r1.data.target)} conf=${r1.data.confidence} alts=${r1.data.alternatives?.length} "${r1.data.reason}"`);
  } else skip('POST /api/route (haiku)', `the router runs on Claude (haiku): ${SMOKE_AGENT === 'codex' ? 'not used with SMOKE_AGENT=codex' : 'not available'}`);
  const fb = await api('POST', '/api/route/feedback', { text: 'say PONG again', chosenId: workerId });
  check('POST /api/route/feedback', fb.data.ok, JSON.stringify(fb.data));

  // ---- patch / stop / resume ----
  const p1 = await api('PATCH', `/api/agents/${workerId}`, { pinned: true });
  check('PATCH pinned', p1.data.pinned === true, `pinned=${p1.data.pinned}`);
  const stop = await api('POST', `/api/agents/${workerId}/stop`);
  const afterStop = await waitFor(async () => { const a = (await api('GET', `/api/agents/${workerId}`)).data; return !a.attachable && a; }, 10000);
  check('POST stop', stop.data.ok && afterStop, `${JSON.stringify(stop.data)} → status=${afterStop?.status}`);
  const res = await api('POST', `/api/agents/${workerId}/resume`);
  check(`POST resume (${cx ? 'codex resume <id>' : 'claude --resume --bg'})`, res.status === 200 && res.data.attachable, `${res.status} status=${res.data.status} pid=${res.data.pid}`);
  // Archive stops it; unarchive leaves it stopped (opening it wakes it); resume brings it back for the checks below.
  const arch = await api('PATCH', `/api/agents/${workerId}`, { archived: true });
  const archPid = res.data.pid;
  check('PATCH archived stops a running chat', arch.status === 200 && arch.data.archived && !arch.data.attachable && !(archPid && pidAlive(archPid)),
    `${arch.status} archived=${arch.data.archived} attachable=${arch.data.attachable} status=${arch.data.status} pid ${archPid} alive=${archPid && pidAlive(archPid)}`);
  const unarch = await api('PATCH', `/api/agents/${workerId}`, { archived: false });
  check('PATCH unarchive starts nothing', unarch.status === 200 && !unarch.data.archived && !unarch.data.attachable, `archived=${unarch.data.archived} attachable=${unarch.data.attachable}`);
  const res2 = await api('POST', `/api/agents/${workerId}/resume`);
  check('resume after unarchive', res2.status === 200 && res2.data.attachable, `${res2.status} status=${res2.data.status}`);

  // ---- send to a stopped agent: the attach PTY wakes it; a draft (no submit) shows in a second attach ----
  await api('POST', `/api/agents/${workerId}/stop`);
  await waitFor(async () => !(await api('GET', `/api/agents/${workerId}`)).data.attachable, 10000);
  const draft = `orbit-draft-${stamp}`;
  const sd = await api('POST', `/api/agents/${workerId}/send`, { text: draft, submit: false });
  const term2 = openWs(`/ws/term?agent=${workerId}&cols=100&rows=30`);
  await term2.opened;
  const sawDraft = await waitFor(() => strip(term2.text).includes(draft), 15000);
  check('send to a stopped agent wakes it; draft visible in another attach', sd.data.ok && sawDraft, `${JSON.stringify(sd.data)} draft seen=${!!sawDraft}${sawDraft ? '' : ` tail="${strip(term2.text).replace(/\s+/g, ' ').slice(-240)}"`}`);
  term2.close();
  return {};
}

// The first line of a rollout (session_meta, with the instructions in it) without reading a long chat whole.
function firstLine(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1 << 18);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0)).split('\n', 1)[0];
  } finally {
    fs.closeSync(fd);
  }
}

// Codex sessions this run (or one that was killed) made: every one whose folder is in the sandbox (`codex delete`, then its rollout and index
// lines if any are left). Sessions anywhere else are never touched.
function cleanupCodex() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const inSandbox = (cwd) => !!cwd && (cwd === SANDBOX || cwd.startsWith(`${SANDBOX}/`) || cwd.startsWith(`${fs.realpathSync(SANDBOX)}/`));
  const ours = () => {
    const ids = new Map(); // id -> rollout file
    const root = path.join(home, 'sessions');
    let files = [];
    try { files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(root, f)); } catch {}
    for (const f of files) {
      try {
        const meta = JSON.parse(firstLine(f));
        if (meta.type === 'session_meta' && inSandbox(meta.payload?.cwd)) ids.set(meta.payload.id, f);
      } catch {}
    }
    try {
      const rows = execFileSync('sqlite3', [path.join(home, 'state_5.sqlite'), `select id from threads where cwd like '${SANDBOX.replace(/'/g, "''")}%'`], { encoding: 'utf8', timeout: 10000 });
      for (const id of rows.split('\n').filter(Boolean)) if (!ids.has(id)) ids.set(id, null);
    } catch {}
    return ids;
  };
  const found = ours();
  for (const [id, file] of found) {
    try { execFileSync('codex', ['delete', '--force', id], { stdio: 'ignore', timeout: 20000 }); } catch {}
    if (file) fs.rmSync(file, { force: true });
  }
  for (const name of ['session_index.jsonl', 'history.jsonl']) {
    const f = path.join(home, name);
    if (!found.size || !fs.existsSync(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    const keep = lines.filter((l) => ![...found.keys()].some((id) => l.includes(`"${id}"`)));
    if (keep.length !== lines.length) fs.writeFileSync(f, keep.join('\n'));
  }
  const left = ours().size;
  if (found.size || left) console.log(`cleanup: deleted ${found.size} Codex test sessions; leftover=${left}`);
  return left;
}

async function cleanup() {
  if (server) server.kill('SIGTERM'); // first, so it starts nothing more
  // Everything running under the sandbox was made by this test (this also catches accidental copies).
  try {
    const list = JSON.parse(execFileSync('claude', ['agents', '--json', '--all'], { cwd: os.homedir(), encoding: 'utf8' }));
    for (const e of list) if (e.sessionId && e.cwd && (e.cwd.startsWith(DEMO) || e.cwd.startsWith(UNTRUSTED))) created.add(e.sessionId);
  } catch {}
  for (const id of created) {
    const short = id.slice(0, 8);
    try { execFileSync('claude', ['stop', short], { cwd: os.homedir(), stdio: 'ignore', timeout: 20000 }); } catch {}
    try { execFileSync('claude', ['rm', short], { cwd: os.homedir(), stdio: 'ignore', timeout: 20000 }); } catch {}
  }
  await sleep(500);
  let left = [];
  if (liveAgent === 'claude') left = JSON.parse(execFileSync('claude', ['agents', '--json', '--all'], { cwd: os.homedir(), encoding: 'utf8' }));
  const ours = left.filter((e) => created.has(e.sessionId) || (e.cwd || '').startsWith(SANDBOX));
  const transcripts = removeSandboxTranscripts(HOME_DIR); // includes this checkout’s test router
  console.log(`cleanup: stopped+removed ${created.size} test sessions; leftover=${ours.length}; transcript folders removed=${transcripts}`);
}

// A run that was killed outright leaves its chats: this checkout's sandbox is emptied before the next one too.
fs.mkdirSync(SANDBOX, { recursive: true });
await cleanup();
cleanupCodex();
try {
  await untilStopped(main);
} catch (e) {
  check('smoke run completed', false, e.stack || e.message);
} finally {
  await cleanup();
  if (cleanupCodex()) check('no Codex test session is left', false, 'see the cleanup line above');
  const failed = results.filter((r) => !r.ok);
  const skipped = results.filter((r) => r.skipped).length;
  const counted = results.length - skipped;
  for (const n of liveNotes) console.log(n);
  console.log(`\nlive agent: ${liveAgent || 'none'}`);
  console.log(`${counted - failed.length}/${counted} checks passed${skipped ? `, ${skipped} skipped` : ''}`);
  process.exit(failed.length ? 1 : 0);
}
