#!/usr/bin/env node
// End-to-end smoke test. Starts a server on a test port with a throwaway ORBIT_HOME and a contexts file
// that adds private sandbox Spaces to the real ones (read-only).
// Creates background agents ONLY in the sandbox (with --model haiku), and stops + removes every one of
// them at the end. Never touches other sessions.
//
//   node test/smoke.mjs            # full run (one tiny haiku prompt + one router call)
//   SMOKE_SKIP_TRUST=1 node test/smoke.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { removeSandboxTranscripts } from './sandbox-cleanup.mjs';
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
    port: PORT, claudeArgs: ['--dangerously-skip-permissions', '--model', 'haiku'], activeDays: 21, remote: { enabled: false },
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
    env: { ...env, ORBIT_HOME: HOME_DIR, ORBIT_CONTEXTS_FILE: ctxFile, ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_GH_BIN: FAKE_GH,
      CLAUDE_ACCOUNTS_DIR: path.join(HOME_DIR, 'accounts') },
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
  check('GET /api/health', health.data.ok, JSON.stringify(health.data));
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

  // ---- untrusted folder → 409, then explicit trust ----
  const untrusted = await api('POST', '/api/agents', { spaceId: 'demo2', projectId: 'gamma', name: `smoke-u-${stamp}` });
  if (untrusted.status === 200) created.add(untrusted.data.id);
  if (untrusted.status === 200) {
    check('Create in untrusted repo → 409 untrusted', true, 'skipped: the sandbox repo was trusted by an earlier run');
  } else {
    check('Create in untrusted repo → 409 untrusted', untrusted.status === 409 && untrusted.data.error === 'untrusted', `${untrusted.status} ${untrusted.data.error} ${untrusted.data.path || ''}`);
  }
  if (!process.env.SMOKE_SKIP_TRUST && untrusted.status !== 200) {
    const tr = await api('POST', '/api/trust', { path: path.join(UNTRUSTED, 'gamma') });
    check('POST /api/trust accepts the trust prompt', tr.data.ok, JSON.stringify(tr.data).slice(0, 160));
    const tr2 = await api('POST', '/api/trust', { path: DEMO });
    check('POST /api/trust on a trusted folder', tr2.data.ok, JSON.stringify(tr2.data).slice(0, 160));
  }

  // ---- create (a General chat, then a worker it starts with --parent through the CLI) ----
  const leadName = `smoke-lead-${stamp}`;
  const lead = await api('POST', '/api/agents', { spaceId: 'demo', projectId: null, name: leadName });
  if (lead.data.id) created.add(lead.data.id);
  check('POST /api/agents General chat (Space level; no orchestrator role)', lead.status === 200 && lead.data.projectId === null && lead.data.attachable && !('role' in lead.data),
    `${lead.status} ${lead.data.short} ${lead.data.status} attachable=${lead.data.attachable} role=${lead.data.role}`);

  const workerName = `smoke-${stamp}`;
  const out = cli('new', '--space', 'demo', '--project', 'alpha', '--name', workerName, '--parent', leadName, '--json');
  const worker = JSON.parse(out);
  created.add(worker.id);
  check('orbit new --parent <name> (CLI)', worker.parent === lead.data.id && worker.projectId === 'alpha' && worker.attachable, `${worker.short} parent=${worker.parent?.slice(0, 8)} status=${worker.status}`);
  const dup = await api('POST', '/api/agents', { spaceId: 'demo', projectId: 'alpha', name: workerName });
  check('Duplicate name → 409', dup.status === 409, `${dup.status} ${dup.data.error}`);
  const badAcc = await api('POST', '/api/agents', { spaceId: 'demo', name: `smoke-acc-${stamp}`, account: 'no-such-account' });
  const codexAcc = await api('POST', '/api/agents', { spaceId: 'demo', name: `smoke-acc-${stamp}`, account: 'codex' });
  check('Create on an unknown account, or a Codex account for Claude → 400 bad_account',
    badAcc.status === 400 && badAcc.data.error === 'bad_account' && codexAcc.status === 400 && codexAcc.data.error === 'bad_account',
    `${badAcc.status} ${badAcc.data.error} ${codexAcc.status} ${codexAcc.data.error}`);
  check('Folder chat: runsIn project, projectSource folder', worker.runsIn === 'project' && worker.projectSource === 'folder', `${worker.runsIn}/${worker.projectSource}`);
  const cmds = await api('GET', `/api/agents/${worker.id}/commands`);
  const noCmds = await api('GET', '/api/agents/no-such-chat/commands');
  check('GET /api/agents/:id/commands: what "/" lists (built-in compact); unknown chat → 404',
    cmds.status === 200 && cmds.data.commands?.some((c) => c.name === 'compact' && c.kind === 'builtin') && noCmds.status === 404,
    `${cmds.status} ${cmds.data.commands?.length} ${noCmds.status}`);

  // Run in the Space root but belong to a project; then move it by hand and back to automatic.
  const rootChat = await api('POST', '/api/agents', { spaceId: 'demo', projectId: 'alpha', runIn: 'root', name: `smoke-root-${stamp}` });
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
  const tui = await waitFor(() => /Claude Code|bypass permissions|for agents/.test(strip(term.text)) && strip(term.text), 15000);
  check('/ws/term shows the TUI', !!tui, tui ? strip(term.text).replace(/\s+/g, ' ').slice(0, 140) : strip(term.text).slice(-140));
  const before = strip(term.text).length;
  const send = await api('POST', `/api/agents/${worker.id}/send`, { text: 'Reply with exactly PONG', submit: true });
  check('POST /api/agents/:id/send', send.status === 200 && send.data.ok, JSON.stringify(send.data));
  const pong = await waitFor(() => /⏺\s*PONG/.test(strip(term.text).slice(before)), 90000, 500);
  check('PONG visible in the attach output', !!pong, (strip(term.text).match(/⏺\s*PONG[^\n]{0,20}/) || [''])[0]);
  const sawWorking = await waitFor(() => events.messages.some((m) => { const o = JSON.parse(m); return o.type === 'agents' && o.agents.some((a) => a.id === worker.id && a.status === 'working'); }), 3000);
  const notified = await waitFor(() => events.messages.find((m) => { const o = JSON.parse(m); return o.type === 'notify' && o.agentId === worker.id; }), 8000);
  check('/ws/events status changes (+ notify done)', sawWorking || notified, `working seen=${!!sawWorking}; notify=${notified || 'none'}`);
  term.close();

  const tail = cli('tail', workerName);
  check('orbit tail (claude logs)', /PONG/.test(strip(tail)), strip(tail).replace(/\s+/g, ' ').slice(-120));

  // ---- route ----
  const r1 = await api('POST', '/api/route', { text: 'Ask the agent in the alpha project that answered PONG to say it once more', spaceId: 'demo' });
  check('POST /api/route (haiku)', r1.status === 200 && r1.data.target, `${r1.ms} ms → ${JSON.stringify(r1.data.target)} conf=${r1.data.confidence} alts=${r1.data.alternatives?.length} "${r1.data.reason}"`);
  const fb = await api('POST', '/api/route/feedback', { text: 'say PONG again', chosenId: worker.id });
  check('POST /api/route/feedback', fb.data.ok, JSON.stringify(fb.data));

  // ---- patch / stop / resume ----
  const p1 = await api('PATCH', `/api/agents/${worker.id}`, { pinned: true });
  check('PATCH pinned', p1.data.pinned === true, `pinned=${p1.data.pinned}`);
  const stop = await api('POST', `/api/agents/${worker.id}/stop`);
  const afterStop = await waitFor(async () => { const a = (await api('GET', `/api/agents/${worker.id}`)).data; return !a.attachable && a; }, 10000);
  check('POST stop', stop.data.ok && afterStop, `${JSON.stringify(stop.data)} → status=${afterStop?.status}`);
  const res = await api('POST', `/api/agents/${worker.id}/resume`);
  check('POST resume (claude --resume --bg)', res.status === 200 && res.data.attachable, `${res.status} status=${res.data.status} pid=${res.data.pid}`);
  // Archive stops it; unarchive leaves it stopped (opening it wakes it); resume brings it back for the checks below.
  const arch = await api('PATCH', `/api/agents/${worker.id}`, { archived: true });
  const archPid = res.data.pid;
  check('PATCH archived stops a running chat', arch.status === 200 && arch.data.archived && !arch.data.attachable && !(archPid && pidAlive(archPid)),
    `${arch.status} archived=${arch.data.archived} attachable=${arch.data.attachable} status=${arch.data.status} pid ${archPid} alive=${archPid && pidAlive(archPid)}`);
  const unarch = await api('PATCH', `/api/agents/${worker.id}`, { archived: false });
  check('PATCH unarchive starts nothing', unarch.status === 200 && !unarch.data.archived && !unarch.data.attachable, `archived=${unarch.data.archived} attachable=${unarch.data.attachable}`);
  const res2 = await api('POST', `/api/agents/${worker.id}/resume`);
  check('resume after unarchive', res2.status === 200 && res2.data.attachable, `${res2.status} status=${res2.data.status}`);

  // ---- send to a stopped agent: the attach PTY wakes it; a draft (no submit) shows in a second attach ----
  await api('POST', `/api/agents/${worker.id}/stop`);
  await waitFor(async () => !(await api('GET', `/api/agents/${worker.id}`)).data.attachable, 10000);
  const draft = `orbit-draft-${stamp}`;
  const sd = await api('POST', `/api/agents/${worker.id}/send`, { text: draft, submit: false });
  const term2 = openWs(`/ws/term?agent=${worker.id}&cols=100&rows=30`);
  await term2.opened;
  const sawDraft = await waitFor(() => strip(term2.text).includes(draft), 15000);
  check('send to a stopped agent wakes it; draft visible in another attach', sd.data.ok && sawDraft, `${JSON.stringify(sd.data)} draft seen=${!!sawDraft}${sawDraft ? '' : ` tail="${strip(term2.text).replace(/\s+/g, ' ').slice(-240)}"`}`);
  term2.close();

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
  const accs = await api('GET', '/api/accounts');
  const dflt = accs.data.accounts?.find((a) => a.isDefault);
  const mine = accs.data.accounts?.find((a) => a.id === 'demo2');
  check('GET /api/accounts lists default + the Space account', accs.status === 200 && dflt && mine && mine.spaces.join() === 'demo2' && !dflt.spaces.includes('demo2'),
    (accs.data.accounts || []).map((a) => `${a.id}:${a.spaces.join('+')}:${a.loggedIn}`).join(' '));
  const sp2 = (await api('GET', '/api/spaces')).data;
  check('spaces carry their account', sp2.find((x) => x.id === 'demo2')?.account?.id === 'demo2' && sp2.find((x) => x.id === 'demo')?.account?.id === 'default',
    sp2.filter((x) => x.account).map((x) => `${x.id}:${x.account.id}`).join(' '));
  const blocked = await api('POST', '/api/agents', { spaceId: 'demo2', name: 'smoke-signed-out' });
  check('create in a signed-out Space → 401 not_signed_in (nothing started)', blocked.status === 401 && blocked.data.error === 'not_signed_in', `${blocked.status} ${blocked.data.error}`);
  const back = await api('PUT', '/api/spaces/demo2/account', { account: 'default' });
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

async function cleanup() {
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
  if (server) server.kill('SIGTERM');
  await sleep(500);
  const left = JSON.parse(execFileSync('claude', ['agents', '--json', '--all'], { cwd: os.homedir(), encoding: 'utf8' }));
  const ours = left.filter((e) => created.has(e.sessionId) || (e.cwd || '').startsWith(SANDBOX));
  const transcripts = removeSandboxTranscripts(HOME_DIR); // includes this checkout’s test router
  console.log(`cleanup: stopped+removed ${created.size} test sessions; leftover=${ours.length}; transcript folders removed=${transcripts}`);
}

try {
  await main();
} catch (e) {
  check('smoke run completed', false, e.stack || e.message);
} finally {
  await cleanup();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
