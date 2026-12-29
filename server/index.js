#!/usr/bin/env node
// Orbit server: HTTP API + WebSockets on 127.0.0.1:<port>, optionally also 0.0.0.0 with token auth. Headless
// (ORBIT_HEADLESS=1, lib/host.js): one listener on ORBIT_HOST, and every request needs the token.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import {
  CLAUDE_BIN, CLAUDE_DIR, CODEX_DIR, HttpError, ORBIT_HOME, VERSION, WEB_DIST, claudeEnv, isUnder, loadConfig, loadState, newToken, requireFeature,
  run, saveRemoteConfig, saveState, writeCliCommand,
} from './lib/util.js';
import { Registry } from './lib/registry.js';
import { transcriptPath, Agents, branchFlags, terminalRuntime, trustFolder } from './lib/agents.js';
import { NoReport } from './lib/no-report.js';
import { searchChats, stopSearch } from './lib/history-search.js';
import { Router } from './lib/router.js';
import {
  OTHER_SPACE, createProject, createSpace, ctxAction, ctxEdit, ctxWindowAction, discoverProjects, inspectFolder, getSpace, getWindows, loadSpaces, locate, removeSpace, renameSpace, startAutosave, startProjectPolling,
} from './lib/spaces.js';
import { addViewer, closeAllSenders, refit, spawnAttach } from './lib/pty.js';
import { flushCache } from './lib/transcripts.js';
import { flushTopics } from './lib/topics.js';
import {
  AGENT_KINDS, SHARED_KINDS, accountEvents, agentChoices, accountForSpace, cancelLogin, claudeAccountsNow, claudeKeepDays, claudeStateFile, getLogin, keepLoginChange, listAccounts, loginChanges, markCodexExpired, refreshStatus, saveProviderAccount, sendLoginCode, setSpaceAccount, startLogin, stopAllLogins,
} from './lib/accounts.js';
import { codexRuntime } from './lib/codex.js';
import { updateCodex } from './lib/codex-protocol.js';
import { antigravityRuntime } from './lib/antigravity.js';
import { orbitHasHistory, orbitRuntime } from './lib/orbit-agent.js';
import { qwenHasHistory, qwenRuntime } from './lib/qwen.js';
import { kimiRuntime } from './lib/kimi.js';
import { opencodeHasHistory, opencodeRuntime } from './lib/opencode.js';
import { allIPv4, isLoopback, redeemPairCode, remoteInfo, requestToken } from './lib/remote.js';
import { addTerminalClient } from './lib/deliver.js';
import { listCommands } from './lib/commands.js';
import { forgetDevice, hasSubscriptions, notifyPayload, pushInfo, reminderPayload, sendPush, subscribe, unsubscribe } from './lib/push.js';
import { clearDevicePush, firstStartPairing, hasPushDevices, hostIdentity, internalOk, newOffer, onRelayChange, pushToDevices, relayEnabled, relayInfo, relayUrl, revokeDevice, setDevicePush, setRelayEnabled, startRelay, stopRelay } from './lib/relay.js';
import { cleanUploads, saveUpload } from './lib/uploads.js';
import { JournalVoice } from './lib/journal-voice.js';
import { JournalWork } from './lib/journal-work.js';
import { Journal } from './lib/journal.js';
import { Boards, MAX_SCENE } from './lib/boards.js';
import { checkPaths, fallbackDirs, openInVscode, spaceFile } from './lib/files.js';
import { listDirs } from './lib/dirs.js';
import { about } from './lib/about.js';
import { sendFeedback } from './lib/feedback.js';
import { starRepo, starStatus } from './lib/star.js';
import { HEADLESS, LISTEN_HOST, PUBLIC_URL, capabilities, hasCtx } from './lib/host.js';
import { Usage } from './lib/usage.js';
import { machines } from './lib/machines.js';
import { people } from './lib/people.js';
import { ChatShares as LiveShares, SharedChats, connect as connectShares } from './lib/chat-share.js';
import { SharePolicy } from './lib/share-policy.js';
import { sshHosts, fetchInvite } from './lib/ssh.js';
import { Brain } from './lib/brain.js';
import { initPermissions, permissionsPayload, setDefaultMode } from './lib/permissions.js';
import { acceptTerminal } from './lib/accept.js';
import { Tidy } from './lib/tidy.js';
import { deletable, deleteChats } from './lib/chat-delete.js';
import { codexHolder } from './lib/takeover.js';
import { ownsCodexBackend } from './lib/codex-protocol.js';
import { ClosedSpaces } from './lib/closed-spaces.js';
import { Caller } from './lib/caller.js';
import { Gate } from './lib/routes.js';
import { judge as brainJudge, makeContext as brainContext } from './lib/brain-io.js';
import { ChatShares } from './lib/shares.js';

const config = loadConfig();
initPermissions(config);
// A headless server is used only from other machines: the token is always on and remote access cannot be turned off.
if (HEADLESS) {
  if (!config.remote.enabled || !config.remote.token) {
    config.remote = { ...config.remote, enabled: true, token: config.remote.token || newToken() };
    saveRemoteConfig({ enabled: true, token: config.remote.token });
  }
}
const state = loadState();
const registry = new Registry({ config, state });
const agents = new Agents({ registry, config });
const shares = new ChatShares(registry);
void shares.git.cleanup();
setInterval(() => shares.git.cleanup(), 3600000).unref();
// A chat that stopped without reporting back: its lead chat hears of it once.
const wait = (process.env.ORBIT_NO_REPORT_MS || '').split(',').map(Number); // tests: "<gone>,<finished>"
const noReport = new NoReport({ registry, send: (id, text) => agents.send(id, text, true), apart: (a, b) => closedSpaces.apart(a, b), gone: wait[0] || undefined, finished: wait[1] || undefined });
const router = new Router({ registry, config, state });
// Chats shown to other people, and theirs here (lib/chat-share.js).
const sharePolicy = new SharePolicy();
const chatShares = new LiveShares({ people, policy: sharePolicy, chat: sharedChatOf, runs: (job) => registry.jobs?.get(job)?.sessionId || null });
const sharedChats = new SharedChats({ people });
connectShares(people, chatShares, sharedChats);
function sharedChatOf(id) {
  const a = registry.get(id);
  if (!a) return null;
  const file = registry.meta.get(a.id)?.transcript || (a.agentKind === 'claude' ? transcriptPath(a) : null);
  return { id: a.id, title: a.name, status: a.status, spaceId: a.spaceId, folderSpaceId: a.folderSpaceId, cwd: a.cwd, machine: a.machine, kind: a.agentKind, file, job: a.job, branchOf: a.branchOf };
}
const journal = new Journal({ registry, config }).load();
const journalWork = new JournalWork(journal);
const journalVoice = new JournalVoice(journal);
const boards = new Boards().load();
// Spaces closed to agents of other Spaces: who asks, and what each route touches.
const closedSpaces = new ClosedSpaces({ remote: () => machines.spaces(), movedTo: (id) => state.agents[id]?.spaceSet });
const callers = new Caller({ registry });
const gate = new Gate({ registry, journal, boards, machines });
// Limits and usage per account (the Usage page). A chat counts for the account that runs it, else its Space's.
const usage = new Usage({
  claudeAccounts: () => claudeAccountsNow(),
  codexAccounts: () => listAccounts('codex'),
  antigravityAccount: async () => {
    await refreshStatus(null, 'antigravity');
    return listAccounts('antigravity')[0];
  },
  claudeProjectsDir: (dir) => path.join(dir || CLAUDE_DIR, 'projects'),
  claudePricesFile: (dir) => claudeStateFile(dir),
  codexSessionsDir: (home) => path.join(home || CODEX_DIR, 'sessions'),
  claudeEnv: (dir) => claudeEnv(dir),
  claudeBin: CLAUDE_BIN,
  probeDir: path.join(ORBIT_HOME, 'usage-probe'),
  cacheFile: path.join(ORBIT_HOME, 'usage-cache.json'),
  accountOfClaudeFile: ({ sessionId, cwd }) => {
    const a = registry.agents.get(sessionId);
    if (a?.account && a.agentKind === 'claude') return a.account;
    return accountForSpace(a?.spaceId || (cwd ? locate(cwd).spaceId : null), 'claude').id;
  },
});
codexRuntime.onExpired = (home) => markCodexExpired(home);
// The proactive layer. It reads the chats of the Spaces and projects where it is on and finds moments; it never
// starts or types into a chat (a moment's Yes does, below). Its budget is the 5-hour window of the account it would
// call: the Space's Claude account, else its Codex account. "features": {"proactive": false} turns it off.
const proactiveOn = () => config.features?.proactive === true;
const brain = new Brain({
  registry, state, saveState,
  judge: brainJudge,
  context: brainContext({ registry, journal }),
  enabled: proactiveOn,
  usedPct: async (spaceId) => {
    const claude = accountForSpace(spaceId, 'claude');
    if (claude.loggedIn !== false && !claude.problem) return (await usage.claudeLimits(claude))?.fiveHour?.pct ?? null;
    const card = (await usage.report()).accounts.find((a) => a.agent === 'codex' && a.spaces.includes(spaceId));
    return card?.limits?.fiveHour?.pct ?? null;
  },
});
if (proactiveOn()) brain.start();
// Old and junk chats to the archive (lib/tidy.js).
const tidy = new Tidy({
  registry, state,
  stop: (id) => agents.stop(id),
  reminders: () => [...journal.notes.values()].filter((n) => n.remindAt && n.source?.agentId).map((n) => n.source.agentId),
  moments: () => brain.moments.filter((mo) => mo.agentId && ['pending', 'shown', 'snoozed'].includes(mo.status)).map((mo) => mo.agentId),
  // Codex says nothing about a chat open in another terminal: whoever has its file open does.
  elsewhere: async (list) => {
    const out = [];
    const todo = list.filter((a) => a.agentKind === 'codex' && !a.attachable);
    const next = async () => { for (let a; (a = todo.shift());) if (await codexHolder(registry.meta.get(a.id)?.transcript, ownsCodexBackend)) out.push(a.id); };
    await Promise.all(Array.from({ length: 8 }, next));
    return out;
  },
});
startAutosave(process.env.ORBIT_NO_AUTOSAVE || !hasCtx() ? 0 : config.autosaveSeconds);
const ready = registry.refresh().catch((e) => console.error('[orbit] first scan failed:', e.message));
cleanUploads();
setInterval(cleanUploads, 6 * 3600 * 1000).unref();
registry.start(2000);
noReport.start();

// ---- auth -----------------------------------------------------------------------------------

const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function hostname(hostHeader) {
  if (!hostHeader) return '';
  const h = String(hostHeader).toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

function tokenOk(tok) {
  const want = config.remote.token;
  if (!tok || !want || tok.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(want));
}

// Loopback requests need no token, but their Host must be local (blocks DNS rebinding).
// Every other request needs the token (header, ?token= or cookie) and remote must be enabled.
function authorize(req, url) {
  const addr = req.socket.remoteAddress;
  // A phone through the relay (lib/relay.js replays its requests here with a secret only this process knows):
  // authenticated by its device token inside the encrypted session, independent of LAN remote access.
  if (isLoopback(addr) && req.headers['x-real-relay'] && internalOk(req.headers['x-real-relay'])) {
    return { ok: true, relay: true, device: String(req.headers['x-real-device'] || '') || null };
  }
  const host = hostname(req.headers.host);
  const local = LOCAL_NAMES.has(host) || host.endsWith('.localhost') || allIPv4().includes(host);
  // On a server, loopback is not proof of the owner (other users, a proxy that rewrites Host): the token decides.
  // The orbit CLI and the chats on the server send it from config.json.
  if (isLoopback(addr) && local && !HEADLESS) return { ok: true, local: true };
  if (HEADLESS) return tokenOk(requestToken(req, url)) ? { ok: true, viaQuery: !!url.searchParams.get('token') } : { ok: false, status: 401, error: 'token_required' };
  // A foreign Host on loopback is either DNS rebinding or a local reverse proxy (`tailscale serve`):
  // both are treated as remote clients.
  if (!config.remote.enabled) return { ok: false, status: 403, error: isLoopback(addr) ? 'bad_host' : 'remote_disabled' };
  if (tokenOk(requestToken(req, url))) return { ok: true, viaQuery: !!url.searchParams.get('token') };
  return { ok: false, status: 401, error: 'token_required' };
}

// Browsers always send Origin on cross-site POSTs and WebSockets: allow only local or same-origin pages.
function originOk(req) {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin;
  try {
    const o = new URL(origin);
    const h = o.hostname.toLowerCase();
    if (PUBLIC_URL && o.origin === PUBLIC_URL) return true;
    if (HEADLESS) return o.host.toLowerCase() === String(req.headers.host || '').toLowerCase();
    return LOCAL_NAMES.has(h) || LOCAL_NAMES.has(`[${h}]`) || o.host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}

// What an agent may reach (lib/closed-spaces.js): null for a person, also for one on a phone or another computer, whose
// Real asked its own agents already. `always`: say so even while no Space is closed.
async function agentView(req, auth, always = false) {
  if (auth.relay || !isLoopback(req.socket.remoteAddress) || !(always || closedSpaces.any())) return null;
  await ready;
  const caller = await callers.of(req);
  req.byAgent = !!caller;
  return closedSpaces.view(caller);
}

// ---- helpers --------------------------------------------------------------------------------

function sendJson(res, status, body, extraHeaders = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders });
  res.end(data);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { chunks.length = 0; reject(new HttpError(413, 'body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      let body;
      try { body = JSON.parse(raw); } catch { return reject(new HttpError(400, 'invalid JSON body')); }
      try {
        if (req.byAgent && 'closed' in Object(body)) throw new HttpError(403, { error: 'person_only', message: 'Only the person using Real opens or closes a Space.' });
        if (req.view) gate.body(req.view, body);
      } catch (e) { return reject(e); }
      resolve(body);
    });
    req.on('error', reject);
  });
}

function spaceAccount(spaceId, kind = 'claude') {
  const a = accountForSpace(spaceId, kind);
  return {
    id: a.id, agent: a.agent, configDir: a.configDir, path: a.path, label: a.label, loggedIn: a.loggedIn, email: a.email, orgName: a.orgName,
    plan: a.plan, problem: a.problem, ...(a.signIn && { signIn: a.signIn }), ...(a.provider && { provider: a.provider }),
  };
}

function spacesPayload(windows) {
  const listed = registry.list().filter((a) => !a.archived);
  const out = loadSpaces().map((s) => {
    const projects = new Map(discoverProjects(s).map((p) => [p.id, { id: p.id, title: p.title, path: p.path, ...(p.checkouts && { checkouts: p.checkouts }), agentCount: 0, lastActive: null }]));
    for (const a of listed) {
      if (a.spaceId !== s.id || !a.projectId) continue;
      let p = projects.get(a.projectId);
      if (!p) { p = { id: a.projectId, title: a.projectId, path: path.join(s.root, a.projectId), agentCount: 0, lastActive: null }; projects.set(p.id, p); }
      p.agentCount++;
      p.lastActive = Math.max(p.lastActive || 0, a.lastActive);
    }
    const sorted = [...projects.values()].sort((x, y) => (y.lastActive || 0) - (x.lastActive || 0) || x.title.localeCompare(y.title));
    return {
      id: s.id, title: s.title, closed: closedSpaces.isClosed(s.id), root: s.root, chromeProfile: s.chromeProfile, folders: s.folders, projects: sorted,
      windows: windows?.get(s.id) || null,
      savedAt: windows?.get(s.id)?.savedAt || null,
      autosave: { everySec: config.autosaveSeconds || 0 },
      account: spaceAccount(s.id),
      accounts: Object.fromEntries(AGENT_KINDS.map((k) => [k, spaceAccount(s.id, k)])),
    };
  });
  out.push({ id: OTHER_SPACE, title: 'Other', root: null, chromeProfile: null, folders: [], projects: [], windows: null, virtual: true });
  return out;
}

function graphPayload(spaceFilter, view = null) {
  const nodes = [];
  const edges = [];
  let list = registry.list(spaceFilter ? { space: spaceFilter } : {}).filter((a) => !a.archived);
  if (!spaceFilter) list = list.filter((a) => a.spaceId !== OTHER_SPACE);
  if (view) list = list.filter(view.thing);
  const spaces = loadSpaces().filter((s) => (!spaceFilter || s.id === spaceFilter) && (!view || view.space(s.id)));
  if (spaceFilter === OTHER_SPACE) spaces.push({ id: OTHER_SPACE, title: 'Other' });
  const ids = new Set(list.map((a) => a.id));
  for (const s of spaces) {
    const sid = `space:${s.id}`;
    nodes.push({ id: sid, type: 'space', label: s.title, spaceId: s.id, projectId: null, status: null });
    const titles = new Map((s.root ? discoverProjects(s) : []).map((p) => [p.id, p.title]));
    const seen = new Set();
    for (const a of list.filter((x) => x.spaceId === s.id)) {
      let parentNode = sid;
      if (a.projectId) {
        const pid = `project:${s.id}/${a.projectId}`;
        if (!seen.has(pid)) {
          seen.add(pid);
          nodes.push({ id: pid, type: 'project', label: titles.get(a.projectId) || a.projectId, spaceId: s.id, projectId: a.projectId, status: null });
          edges.push({ source: sid, target: pid, type: 'contains' });
        }
        parentNode = pid;
      }
      nodes.push({ id: a.id, type: 'agent', label: a.name, spaceId: a.spaceId, projectId: a.projectId, runsIn: a.runsIn, projectSource: a.projectSource, status: a.status });
      edges.push({ source: parentNode, target: a.id, type: 'contains' });
    }
  }
  // `since` and `at`: the first and the last message this way, when known
  const links = new Map(registry.links().map((l) => [`${l.from}>${l.to}`, l]));
  const seenEdge = new Set();
  const delegate = (from, to) => {
    const key = `${from}>${to}`;
    if (!ids.has(from) || !ids.has(to) || seenEdge.has(key)) return;
    seenEdge.add(key);
    const l = links.get(key);
    edges.push({ source: from, target: to, type: 'delegates', since: l?.first || null, at: l?.last || null });
  };
  for (const a of list) {
    if (a.parent) delegate(a.parent, a.id);
    if (a.branchOf !== a.id && ids.has(a.branchOf)) edges.push({ source: a.branchOf, target: a.id, type: 'branches' });
  }
  for (const l of links.values()) delegate(l.from, l.to);
  return { nodes, edges };
}

// ---- static files ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.map': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.gif': 'image/gif',
};

const PLACEHOLDER = `<!doctype html><meta charset="utf-8"><title>Real</title>
<style>body{font:14px -apple-system,system-ui,sans-serif;margin:3rem;color:#586e75;background:#fdf6e3}code{background:#eee8d5;padding:2px 4px}</style>
<h1>Real server ${VERSION}</h1><p>The web UI is not built yet (no <code>web/dist</code>). The API is up: try <code>/api/health</code>, <code>/api/spaces</code>, <code>/api/agents</code>.</p>`;

function serveStatic(req, res, url) {
  const index = path.join(WEB_DIST, 'index.html');
  if (!fs.existsSync(index)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(PLACEHOLDER);
  }
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = '/'; }
  let file = path.join(WEB_DIST, rel);
  if (!isUnder(file, WEB_DIST)) { res.writeHead(403); return res.end(); }
  let st = null;
  try { st = fs.statSync(file); } catch {}
  if (st && st.isDirectory()) { file = path.join(file, 'index.html'); try { st = fs.statSync(file); } catch { st = null; } }
  if (!st) {
    if (path.extname(rel)) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
    file = index; // SPA fallback
  }
  const ext = path.extname(file).toLowerCase();
  const immutable = /[/\\]assets[/\\]/.test(file) && ext !== '.html';
  sendFile(req, res, file, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
}

// A file with the given headers, whole or a byte range: WebKit plays <video> and <audio> only from servers that
// answer Range requests.
function sendFile(req, res, file, extra) {
  const headers = { ...extra, 'accept-ranges': 'bytes' };
  const size = fs.statSync(file).size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ---- API ------------------------------------------------------------------------------------

async function api(req, res, url, auth = {}) {
  const m = req.method;
  const p = url.pathname.replace(/\/+$/, '');
  const q = url.searchParams;
  const { view = null } = req; // an agent's: what it does not see is left out of the lists
  const shown = (list) => (view ? list.filter(view.thing).map((a) => view.chat(a, (id) => gate.chat(id))) : list);
  let mm;

  // features: which features with a switch are on (config.json "features"); the pages and the phone show only those.
  if (m === 'GET' && p === '/api/health') return { ok: true, version: VERSION, scanMs: registry.lastScanMs, features: config.features, capabilities: { ...capabilities(), people: config.people === true } };
  await ready;

  if (p.startsWith('/api/shares/')) {
    if (!auth.local || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) {
      throw new HttpError(403, { error: 'local_only', message: 'Open Real on this Mac to share or import a chat.' });
    }
    if (m === 'POST' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON required');
    if (m === 'GET' && p === '/api/shares/destination') return { remote: shares.git.destination() };
    if (m === 'POST' && p === '/api/shares/publish') { const b = await readBody(req); return shares.publish(b.token, b.selected, b.remote); }
    if (m === 'POST' && p === '/api/shares/open-link') { const b = await readBody(req); return shares.openLink(b.link, b.remote); }
    if (m === 'GET' && p === '/api/shares/turns') return shares.turns(q.get('id'));
    if (m === 'POST' && p === '/api/shares/prepare') { const b = await readBody(req); return shares.prepare(b.id, b.turn, b.repository); }
    if (m === 'POST' && p === '/api/shares/export') { const b = await readBody(req); return shares.export(b.token, b.selected); }
    if (m === 'POST' && p === '/api/shares/inspect') return shares.inspect((await readBody(req, 180 * 1024 * 1024)).handoff);
    if (m === 'POST' && p === '/api/shares/import') {
      const b = await readBody(req, 180 * 1024 * 1024);
      return shares.receive(b.handoff, b.repository, b.requestId, b.destination);
    }
  }
  // A pasted image or a file dropped outside Real.app: the body is the file, ?name= its name. → { path }
  if (m === 'POST' && p === '/api/uploads') return saveUpload(req, q.get('name'));
  // Send Feedback and Report a Problem: this computer's system and installed agents, with their versions
  if (m === 'GET' && p === '/api/about') return about();
  if (m === 'POST' && p === '/api/codex/update') {
    const { updateId } = await readBody(req);
    const r = machines.route(updateId);
    return r ? r.machine.call(m, p, { updateId: r.id }) : updateCodex(updateId);
  }
  if (m === 'POST' && p === '/api/feedback') return sendFeedback(await readBody(req)); // Send Feedback, on the person's click
  // "Star Real on GitHub" through the user's own gh: GET → { starred: true|false|null }, POST → { ok }
  if (m === 'GET' && p === '/api/star') return starStatus();
  if (m === 'POST' && p === '/api/star') return starRepo();
  // Limits (5 hours, week) and usage per account; ?refresh=1 asks the agents again now
  if (m === 'GET' && p === '/api/usage') return usage.report({ refresh: q.get('refresh') === '1' });
  if (m === 'GET' && p === '/api/spaces') return [...spacesPayload(await getWindows().catch(() => null)), ...machines.spaces()].filter((s) => !view || view.space(s.id));
  // Other machines (lib/machines.js): the list for every page; adding, renaming and removing for the owner only.
  if (p === '/api/machines' || p.startsWith('/api/machines/')) return machinesApi(req, m, p, auth);
  // People to share with (lib/people.js): a probe, off unless config.people; no page uses it yet.
  if (config.people === true && (p === '/api/people' || p.startsWith('/api/people/'))) {
    if (!owner(auth) && !auth.relay) throw new HttpError(403, { error: 'local_only', message: 'People are managed in Real on this computer or on your paired phone.' });
    const done = await people.route(m, p, m === 'POST' ? await readBody(req) : {}, { relay: relayUrl, local: owner(auth) });
    if (done !== undefined) return done;
  }
  // A chat or Space of another machine: to that machine, its ids rewritten both ways.
  if ((mm = p.match(/^\/api\/(agents|spaces)\/([^/]+)(\/.*)?$/))) {
    const r = machines.route(decodeURIComponent(mm[2]));
    if (r) {
      const body = m === 'GET' || m === 'DELETE' ? undefined : await readBody(req);
      return r.machine.call(m, `/api/${mm[1]}/${encodeURIComponent(r.id)}${mm[3] || ''}${url.search}`, body);
    }
  }
  // New Space's Where: the folder check and the folder picker on another computer (`machine`: its short id).
  if (m === 'GET' && (p === '/api/folder' || p === '/api/dirs') && q.get('machine')) {
    const qs = new URLSearchParams(q);
    qs.delete('machine');
    return machines.require(q.get('machine')).call('GET', `${p}?${qs}`);
  }
  if (m === 'GET' && p === '/api/folder') return inspectFolder(q.get('path'));
  // New Space (a folder; its subfolders are its projects), Remove Space (contexts.json only), New Project (a subfolder)
  if (m === 'POST' && p === '/api/spaces') {
    const b = await readBody(req);
    // on another computer: made there, its id comes back as <id>~<m>
    if (b.machine) return machines.require(String(b.machine)).createSpace({ title: b.title, root: b.root });
    const { id, created } = createSpace({ title: b.title, root: b.root });
    await registry.refresh(true).catch(() => {}); // chats in that folder move in from Other
    broadcast({ type: 'spaces' });
    return { space: spacesPayload(await getWindows().catch(() => null)).find((s) => s.id === id), created };
  }
  if (m === 'PATCH' && (mm = p.match(/^\/api\/spaces\/([^/]+)$/))) {
    const id = decodeURIComponent(mm[1]);
    const b = await readBody(req);
    if (typeof b.title === 'string' || !('closed' in b)) renameSpace(id, b.title);
    if ('closed' in b) {
      closedSpaces.set(id, !!b.closed);
      for (const ws of wss.clients) if (ws.byAgent) ws.close(4403, 'space_closed'); // it connects again as what it may see now
    }
    await registry.refresh(true).catch(() => {});
    broadcast({ type: 'spaces' });
    return { space: spacesPayload(await getWindows().catch(() => null)).find((s) => s.id === id) };
  }
  if (m === 'DELETE' && (mm = p.match(/^\/api\/spaces\/([^/]+)$/))) {
    const out = removeSpace(decodeURIComponent(mm[1]));
    await registry.refresh(true).catch(() => {});
    broadcast({ type: 'spaces' });
    return out;
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/spaces\/([^/]+)\/projects$/))) {
    const space = loadSpaces().find((s) => s.id === decodeURIComponent(mm[1]));
    if (!space) throw new HttpError(404, { error: 'not_found', message: 'unknown Space' });
    const project = createProject(space, (await readBody(req)).name);
    broadcast({ type: 'spaces' });
    return { project };
  }
  if (m === 'POST' && p === '/api/agents/search') {
    requireFeature(config, 'sessionSearch');
    const b = await readBody(req);
    if (!view) return searchChats(registry, b);
    const found = await searchChats(registry, b, { ids: registry.list({ all: true }).filter(view.thing).map((a) => a.id) });
    return { ...found, results: found.results.map((r) => ({ ...r, agent: shown([r.agent])[0] })) };
  }
  if (m === 'GET' && p === '/api/agents') {
    const all = q.get('all') === '1' || q.get('all') === 'true';
    const r = machines.route(q.get('space'));
    if (r) return shown(await r.machine.call('GET', `/api/agents?space=${encodeURIComponent(r.id)}${all ? '&all=1' : ''}`));
    const own = shown(registry.list({ space: q.get('space') || undefined, all }));
    if (q.get('space')) return own;
    if (!all) return [...own, ...shown(machines.agents())];
    const online = machines.list.filter((mc) => mc.status === 'online');
    const theirs = await Promise.all(online.map((mc) => mc.call('GET', '/api/agents?all=1').catch(() => mc.agents)));
    return [...own, ...shown(theirs.flat())];
  }
  if (p === '/api/tidy' || p.startsWith('/api/tidy/') || p === '/api/archive' || p.startsWith('/api/archive/')) return tidyApi(req, m, p, q);
  if (m === 'GET' && p === '/api/graph') return graphPayload(q.get('space') || undefined, view);
  if (m === 'POST' && p === '/api/agents') {
    const b = await readBody(req);
    const r = machines.route(b.spaceId);
    if (r) return r.machine.call('POST', '/api/agents', b);
    return agents.create({
      spaceId: b.spaceId, projectId: b.projectId ?? null, name: b.name, prompt: b.prompt, parent: b.parent, from: b.from, runIn: b.runIn, checkout: b.checkout,
      agentKind: b.agentKind || 'claude', account: b.account || null, persistEmpty: b.persistEmpty === true, permissions: b.permissions,
    });
  }
  if ((mm = p.match(/^\/api\/agents\/([^/]+)$/))) {
    const id = decodeURIComponent(mm[1]);
    if (m === 'GET') return shown([agents.require(id)])[0];
    if (m === 'PATCH') {
      const b = await readBody(req);
      if (view && 'spaceId' in b) gate.move(view, agents.require(id), b.spaceId);
      return agents.patch(id, b);
    }
  }
  // Sharing a chat, and the chats shared with this Real (lib/chat-share.js): with config.people only.
  if (config.people === true && (/^\/api\/(shared|chat-shares|share-policy)(\/|$)/.test(p) || /^\/api\/agents\/[^/]+\/share(\/|$)/.test(p))) return sharesApi(req, m, p, q, auth);
  if (m === 'GET' && (mm = p.match(/^\/api\/agents\/([^/]+)\/commands$/))) {
    return listCommands(agents.require(decodeURIComponent(mm[1])));
  }
  if (m === 'GET' && (mm = p.match(/^\/api\/agents\/([^/]+)\/messages$/))) {
    const q = url.searchParams;
    if (auth.relay) tidy.seen(decodeURIComponent(mm[1])); // the phone has it on screen
    return agents.messages(decodeURIComponent(mm[1]), { at: q.get('at'), after: q.get('after'), before: q.get('before'), limit: q.get('limit') });
  }
  // Paths in a chat as links (lib/files.js): which are files or folders that exist; relative ones from the chat's
  // folder, then its project's and its Space's; bare file names also in `bases`, the folders named in the same message
  if (m === 'POST' && (mm = p.match(/^\/api\/agents\/([^/]+)\/paths$/))) {
    const a = agents.require(decodeURIComponent(mm[1]));
    const body = await readBody(req);
    return { links: checkPaths(body.paths, a.cwd, { fallback: fallbackDirs(a), named: body.bases || [] }) };
  }
  if (m === 'POST' && p === '/api/files/vscode') {
    if (!auth.local) throw new HttpError(403, { error: 'local_only', message: 'VS Code opens on the Mac only.' });
    return openInVscode(await readBody(req));
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/agents\/([^/]+)\/branch$/))) {
    return agents.branch(decodeURIComponent(mm[1]), await readBody(req));
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/agents\/([^/]+)\/(resume|stop|send|vscode|take-over|seen)$/))) {
    const id = decodeURIComponent(mm[1]);
    // The user has the chat on screen: a Proactive mark goes once its turn is over.
    if (mm[2] === 'seen') {
      const a = registry.seenProactive(agents.require(id).id);
      return { ok: true, proactiveAt: a?.proactiveAt ?? null };
    }
    if (mm[2] === 'take-over') return agents.takeOver(id);
    if (mm[2] === 'vscode') return agents.openInVscode(id);
    if (mm[2] === 'resume') return agents.resume(id, { free: !!(await readBody(req)).free });
    if (mm[2] === 'stop') return agents.stop(id);
    const b = await readBody(req);
    const sent = await agents.send(id, b.text, b.submit, b.from);
    if (typeof b.text === 'string' && b.text) tidy.mark('unsent', agents.require(id).id, !b.submit);
    return sent;
  }
  // Journal (lib/journal.js): notes with attachments, placed in Space → project
  if (p === '/api/notes') {
    if (m === 'GET') {
      return journal.list({ spaceId: q.get('space') || undefined, projectId: q.get('project') ?? undefined, agentId: q.get('chat') || undefined,
        cwd: q.get('cwd') || undefined, q: q.get('q') || undefined, limit: q.get('limit') || undefined, sees: view?.thing });
    }
    if (m === 'POST') {
      const b = await readBody(req);
      // On hold (journalActions): a reminder is set only with the feature on; one set before can still be cleared.
      if (b.remindAt != null) requireFeature(config, 'journalActions');
      return journal.create({ id: b.id, source: b.source, title: b.title, text: b.text, spaceId: b.spaceId, projectId: b.projectId, agentId: b.agentId, within: b.within, context: view ? { ...b.context, sees: view.thing } : b.context, createdAt: b.createdAt, remindAt: b.remindAt, writing: b.writing === true });
    }
  }
  if ((mm = p.match(/^\/api\/notes\/([^/]+)\/work$/))) {
    const id = decodeURIComponent(mm[1]);
    requireFeature(config, 'journalActions');
    if (m === 'GET') return journalWork.plan(id);
    if (m === 'POST') return journalWork.handoff(id, (await readBody(req)).agentId);
  }
  // A note's recording: { name } transcribes it (again), { name, entries } splits it into notes, { name, keep: true }
  // keeps it one note; DELETE ?name= stops transcribing.
  if ((mm = p.match(/^\/api\/notes\/([^/]+)\/voice$/))) {
    const id = decodeURIComponent(mm[1]);
    if (m === 'DELETE') return journalVoice.stop(id, q.get('name'));
    if (m === 'POST') {
      const { name, entries, keep } = await readBody(req);
      if (entries !== undefined) return journalVoice.accept(id, name, entries);
      return keep === true ? journalVoice.keep(id, name) : journalVoice.start(id, name);
    }
  }
  // The proactive layer: levels and quiet hours, its moments and the user's answers, a look now. Not there where
  // config.json says "features": {"proactive": false}.
  if (p === '/api/proactive' || p.startsWith('/api/proactive/')) {
    if (!proactiveOn()) throw new HttpError(404, { error: 'feature_off', message: 'The proactive layer is off on this server.' });
    if (m === 'GET' && p === '/api/proactive') return brain.snapshot({ space: q.get('space') || undefined });
    if (m === 'PUT' && p === '/api/proactive/level') {
      const b = await readBody(req);
      return brain.setLevel({ spaceId: b.spaceId, projectId: b.projectId || null, level: b.level });
    }
    if (m === 'PUT' && p === '/api/proactive/quiet') return brain.setQuiet((await readBody(req)).quiet);
    if (m === 'POST' && p === '/api/proactive/unmute') {
      const b = await readBody(req);
      return brain.unmute(b.spaceId, b.kind);
    }
    if (m === 'POST' && p === '/api/proactive/run') {
      const b = await readBody(req);
      if (!b.spaceId || !loadSpaces().some((sp) => sp.id === b.spaceId)) throw new HttpError(400, { error: 'bad_space', message: 'Choose one of your Spaces.' });
      return brain.run(b.spaceId, { force: true });
    }
    if ((mm = p.match(/^\/api\/proactive\/moments\/([^/]+)\/(yes|later|no|seen|closed|feedback)$/)) && m === 'POST') {
      const id = decodeURIComponent(mm[1]);
      const b = await readBody(req);
      // Yes is the user's word: only now does a moment's draft reach its chat, sent the way the composer sends (it wakes
      // a sleeping chat; a working one takes it as it takes any message then), or typed in for the user to finish. An
      // idea's Yes only opens the New chat form; it is taken when its chat starts (`started`: the new chat's id), so
      // Cancel leaves it waiting.
      if (mm[2] === 'yes') return brain.yes(id, { edit: b.edit === true, started: b.started }, (agentId, text) => agents.send(agentId, text, true));
      if (mm[2] === 'later') return brain.later(id, { until: b.until });
      if (mm[2] === 'no') return brain.dismiss(id, { reason: b.reason, comment: b.comment });
      if (mm[2] === 'seen') return brain.seen(id);
      if (mm[2] === 'closed') return brain.closed(id);
      return brain.feedback(id, b);
    }
    throw new HttpError(404, { error: 'not_found', message: 'No such proactive route.' });
  }
  if ((mm = p.match(/^\/api\/notes\/([^/]+)$/))) {
    const id = decodeURIComponent(mm[1]);
    if (m === 'GET') return journal.view(journal.require(id));
    if (m === 'PATCH') {
      const b = await readBody(req);
      if (b.remindAt != null) requireFeature(config, 'journalActions');
      return journal.update(id, b);
    }
    if (m === 'DELETE') return journal.remove(id);
  }
  // The note (or, with text, a part of it) as a file to attach to a chat's message.
  if (m === 'POST' && (mm = p.match(/^\/api\/notes\/([^/]+)\/for-chat$/))) return journal.forChat(decodeURIComponent(mm[1]), await readBody(req));
  if (m === 'POST' && (mm = p.match(/^\/api\/notes\/([^/]+)\/suggested-files$/))) {
    return journalVoice.attachSuggested(decodeURIComponent(mm[1]), (await readBody(req)).path);
  }
  // A file the speaker asked for in a recording: another of the files found, one the user added, or none.
  if (m === 'POST' && (mm = p.match(/^\/api\/notes\/([^/]+)\/file-requests\/([^/]+)$/))) {
    return journalVoice.answerRequest(decodeURIComponent(mm[1]), decodeURIComponent(mm[2]), await readBody(req));
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/notes\/([^/]+)\/place$/))) {
    const { context } = await readBody(req);
    return journal.reclassify(decodeURIComponent(mm[1]), view ? { ...context, sees: view.thing } : context);
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/notes\/([^/]+)\/files$/))) return journal.addFile(decodeURIComponent(mm[1]), req, q.get('name'), q.get('key'));
  // Files dropped from Finder on Real.app's window come as paths: copied, from this Mac only.
  if (m === 'POST' && (mm = p.match(/^\/api\/notes\/([^/]+)\/files\/import$/))) {
    if (!owner(auth) || !isLoopback(req.socket.remoteAddress)) throw new HttpError(403, { error: 'local_only', message: 'Only this computer can attach files by path.' });
    const b = await readBody(req);
    return journal.importFile(decodeURIComponent(mm[1]), b.path, b.key);
  }
  if (m === 'DELETE' && (mm = p.match(/^\/api\/notes\/([^/]+)\/files\/([^/]+)$/))) return journal.removeFile(decodeURIComponent(mm[1]), decodeURIComponent(mm[2]));
  // Boards (lib/boards.js): whiteboards placed in Space → project, read by agents with `orbit boards`
  if (p === '/api/boards') {
    if (m === 'GET') return boards.list({ spaceId: q.get('space') || undefined, projectId: q.get('project') ?? undefined, cwd: q.get('cwd') || undefined, sees: view?.thing });
    if (m === 'POST') {
      const b = await readBody(req, MAX_SCENE);
      return boards.create({ title: b.title, spaceId: b.spaceId, projectId: b.projectId, scene: b.scene });
    }
  }
  if ((mm = p.match(/^\/api\/boards\/([^/]+)$/))) {
    const id = decodeURIComponent(mm[1]);
    if (m === 'GET') return boards.view(boards.find(id, view?.thing), true);
    if (m === 'PATCH') return boards.update(id, await readBody(req, MAX_SCENE));
    if (m === 'DELETE') return boards.remove(id);
  }
  if (m === 'PUT' && (mm = p.match(/^\/api\/boards\/([^/]+)\/image$/))) return boards.setImage(decodeURIComponent(mm[1]), req);
  if (m === 'POST' && (mm = p.match(/^\/api\/boards\/([^/]+)\/files$/))) {
    const b = await readBody(req, MAX_SCENE);
    return boards.addFiles(decodeURIComponent(mm[1]), b.files, b.by);
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/boards\/([^/]+)\/notes$/))) {
    const b = await readBody(req);
    return boards.add(boards.find(decodeURIComponent(mm[1]), view?.thing).id, { texts: b.texts ?? b.text, to: b.to, color: b.color });
  }
  if (m === 'POST' && p === '/api/route') return router.route(await readBody(req));
  if (m === 'POST' && p === '/api/route/feedback') return router.feedback(await readBody(req));
  if (m === 'POST' && (mm = p.match(/^\/api\/spaces\/([^/]+)\/windows\/(open|close|save|focus|autosave)$/))) {
    const space = getSpace(decodeURIComponent(mm[1]));
    if (!space) throw new HttpError(404, { error: 'not_found', message: 'unknown Space' });
    if (!hasCtx()) throw new HttpError(404, { error: 'not_available', message: 'Space windows need Real on a Mac.' });
    const b = mm[2] === 'open' ? await readBody(req) : {};
    return ctxAction(space.id, mm[2], { desktop: b.desktop });
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/spaces\/([^/]+)\/windows\/edit$/))) {
    const space = getSpace(decodeURIComponent(mm[1]));
    if (!space) throw new HttpError(404, { error: 'not_found', message: 'unknown Space' });
    if (!hasCtx()) throw new HttpError(404, { error: 'not_available', message: 'Space windows need Real on a Mac.' });
    const result = await ctxEdit(space.id, await readBody(req));
    broadcast({ type: 'spaces' });
    return result;
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/spaces\/([^/]+)\/windows\/window\/(show|close)$/))) {
    const space = getSpace(decodeURIComponent(mm[1]));
    if (!space) throw new HttpError(404, { error: 'not_found', message: 'unknown Space' });
    if (!hasCtx()) throw new HttpError(404, { error: 'not_available', message: 'Space windows need Real on a Mac.' });
    const b = await readBody(req);
    return ctxWindowAction(space.id, mm[2], { folder: b.folder, save: !!b.save });
  }
  // The folder picker of a page without Real.app: folder names in one folder of the home folder or a Space.
  if (m === 'GET' && p === '/api/dirs') return listDirs(q.get('path') || '', { hidden: q.get('hidden') === '1' });
  // What new chats may do without asking (lib/permissions.js): the default and each agent's modes. ?space= of another
  // machine: that machine's.
  if (p === '/api/permissions') {
    if (m === 'GET') {
      const r = machines.route(q.get('space'));
      return r ? r.machine.call('GET', p) : permissionsPayload(config);
    }
    if (m === 'PUT') {
      setDefaultMode(config, (await readBody(req)).mode);
      broadcast({ type: 'permissions' });
      return permissionsPayload(config);
    }
  }
  if (m === 'GET' && p === '/api/accounts') {
    await Promise.all([...SHARED_KINDS].map((k) => refreshStatus(null, k)));
    return { accounts: listAccounts(), loginChanges: loginChanges() };
  }
  // A Claude account on another provider: its address, key and model (the key is never sent back).
  if (m === 'POST' && p === '/api/accounts/provider') {
    const account = saveProviderAccount(await readBody(req));
    broadcast({ type: 'spaces' });
    return { account };
  }
  mm = p.match(/^\/api\/accounts\/login-changes\/([^/]+)\/keep$/);
  if (m === 'POST' && mm) return keepLoginChange(decodeURIComponent(mm[1]));
  if (m === 'PUT' && (mm = p.match(/^\/api\/spaces\/([^/]+)\/account$/))) {
    const b = await readBody(req);
    if (typeof b.account !== 'string' || !b.account) throw new HttpError(400, { error: 'bad_account', message: 'account is required' });
    if (b.agent && !AGENT_KINDS.includes(b.agent)) throw new HttpError(400, { error: 'bad_agent', message: `Choose ${agentChoices()}.` });
    const account = await setSpaceAccount(decodeURIComponent(mm[1]), b.account, b.agent || 'claude');
    broadcast({ type: 'spaces' });
    return { ok: true, account };
  }
  if (m === 'POST' && (mm = p.match(/^\/api\/accounts\/([^/]+)\/login$/))) {
    const b = await readBody(req);
    // "new": add an account (a new folder in the accounts dir of b.agent) and sign it in
    return startLogin(decodeURIComponent(mm[1]), { email: b.email, sso: !!b.sso, agent: b.agent });
  }
  if ((mm = p.match(/^\/api\/logins\/([^/]+)(\/code)?$/))) {
    const id = decodeURIComponent(mm[1]);
    if (m === 'GET' && !mm[2]) return getLogin(id);
    if (m === 'POST' && mm[2]) return sendLoginCode(id, (await readBody(req)).code || '');
    if (m === 'DELETE' && !mm[2]) return cancelLogin(id);
  }
  if (p === '/api/remote') {
    if (m === 'GET') return remoteInfo(config, { access: !auth.relay });
    if (m === 'POST') {
      notPaired(auth);
      const b = await readBody(req);
      if (HEADLESS) throw new HttpError(409, { error: 'headless', message: 'This Real runs on a server: it is always reached remotely, with its access token.' });
      return setRemote(!!b.enabled, res);
    }
  }
  // Reach Real from anywhere through the relay: GET → status, pairing QR (pages on this Mac only), devices
  if (p === '/api/relay') {
    if (m === 'GET') return relayInfo({ local: owner(auth) });
    if (m === 'POST') {
      notPaired(auth);
      return setRelayEnabled(!!(await readBody(req)).enabled, { local: owner(auth) });
    }
  }
  if (m === 'POST' && p === '/api/relay/pair') {
    if (!owner(auth)) throw new HttpError(403, { error: 'local_only', message: 'A new pairing code is made on the Mac.' });
    newOffer();
    return relayInfo({ local: true });
  }
  if (m === 'DELETE' && (mm = p.match(/^\/api\/relay\/devices\/([^/]+)$/))) {
    const id = decodeURIComponent(mm[1]);
    if (id !== auth.device) notPaired(auth); // a phone or another computer may take itself off the list
    const r = revokeDevice(id);
    forgetDevice(id);
    return r;
  }
  if (p === '/api/push' && m === 'GET') return pushInfo();
  if (m === 'POST' && p === '/api/push/subscribe') {
    const b = await readBody(req);
    return subscribe(b.subscription, b.label, auth.relay ? auth.device : null);
  }
  if (m === 'POST' && p === '/api/push/unsubscribe') return unsubscribe((await readBody(req)).endpoint);
  // The Real iPhone app's notifications (APNs through the relay): only the phone itself, through the relay.
  if (p === '/api/push/apns' && (m === 'POST' || m === 'DELETE')) {
    if (!auth.relay || !auth.device) throw new HttpError(403, { error: 'relay_only', message: 'Only the Real iPhone app, paired through the relay, can turn on its notifications.' });
    return m === 'POST' ? setDevicePush(auth.device, await readBody(req)) : clearDevicePush(auth.device);
  }
  if (m === 'POST' && p === '/api/push/test') {
    const b = await readBody(req);
    const test = { title: 'Real', body: 'Notifications work. You will get one when a chat needs you.', kind: 'test', url: './' };
    // A web page names its own subscription; the iPhone app tests itself; the Mac (no endpoint) tests every phone.
    if (b.endpoint) return sendPush(test, { endpoint: b.endpoint });
    if (auth.relay) return pushToDevices(test, { deviceId: auth.device });
    const [web, iphone] = await Promise.all([hasSubscriptions() ? sendPush(test) : null, pushToDevices(test)]);
    return { sent: (web?.sent || 0) + iphone.sent, failed: (web?.failed || 0) + iphone.failed, removed: (web?.removed || 0) + iphone.removed, errors: [...(web?.errors || []), ...iphone.errors] };
  }
  if (m === 'POST' && p === '/api/trust') {
    const b = await readBody(req);
    return trustFolder(b.path, b.account || null, b.agentKind);
  }
  throw new HttpError(404, { error: 'not_found', message: `${m} ${p}` });
}

// GET /api/machines → [{ id, short, name, status, error, lastSeen, version }]; POST { link, name? } pairs with a machine;
// PATCH /api/machines/:id { name }; DELETE /api/machines/:id. Changing the list is the owner's (not a phone's).
async function sharesApi(req, m, p, q, auth) {
  if (!owner(auth) && !auth.relay) throw new HttpError(403, { error: 'local_only', message: 'Sharing is managed in Real on this computer or on your paired phone.' });
  const body = m === 'GET' || m === 'DELETE' ? {} : await readBody(req);
  let mm;
  if ((mm = /^\/api\/agents\/([^/]+)\/share(?:\/(hide|keys|[\w-]{12}))?$/.exec(p))) {
    const { id } = agents.require(decodeURIComponent(mm[1]));
    if (m === 'GET' && !mm[2]) return chatShares.info(id);
    if (m === 'POST' && !mm[2]) return chatShares.share(id, body);
    if (m === 'POST' && mm[2] === 'keys') return chatShares.keys(id, body);
    if (m === 'POST' && mm[2] === 'hide') return chatShares.hide(id, body.text);
    if (m === 'DELETE') return mm[2] ? chatShares.remove(id, mm[2]) : chatShares.stopSharing(id);
  }
  if ((mm = /^\/api\/share-policy\/([^/]+)$/.exec(p))) {
    const id = decodeURIComponent(mm[1]);
    if (m === 'GET') return { spaceId: id, allowed: sharePolicy.allowed(id) };
    if (m === 'PUT') {
      if (!owner(auth)) throw new HttpError(403, { error: 'local_only', message: 'This is changed in Real on this computer.' });
      sharePolicy.set(id, body.allowed === true);
      chatShares.enforce();
      return { spaceId: id, allowed: sharePolicy.allowed(id) };
    }
  }
  if (p === '/api/shared' && m === 'GET') return sharedChats.all();
  if (p === '/api/chat-shares' && m === 'GET') return chatShares.mine();
  if ((mm = /^\/api\/shared\/([\w.-]+)(?:\/(messages|leave))?$/.exec(p))) {
    if (m === 'GET' && mm[2] === 'messages') return sharedChats.messages(mm[1], { feed: q.get('feed'), rev: q.get('rev'), older: q.get('older') === '1' });
    if (m === 'POST' && mm[2] === 'leave') return sharedChats.leave(mm[1]), { ok: true };
    if (m === 'PATCH' && !mm[2]) return sharedChats.patch(mm[1], body);
  }
  throw new HttpError(404, { error: 'not_found', message: `${m} ${p}` });
}

async function machinesApi(req, m, p, auth) {
  const mm = p.match(/^\/api\/machines(?:\/([^/]+))?$/);
  if (!mm) throw new HttpError(404, { error: 'not_found', message: `${m} ${p}` });
  if (m === 'GET' && !mm[1]) return machines.info();
  if (!owner(auth)) throw new HttpError(403, { error: 'local_only', message: 'Computers are added and removed in Real on this computer.' });
  // New Space → Where and Add Computer…: the hosts of ~/.ssh/config, and pairing with one over SSH (lib/ssh.js).
  // `machine`: the computer added from that host, or added by its link under the same name.
  if (m === 'GET' && mm[1] === 'hosts') {
    const added = (h) => machines.list.find((mc) => mc.rec.ssh === h.host) || machines.list.find((mc) => !mc.rec.ssh && mc.rec.name === h.host);
    return sshHosts().map((h) => ({ ...h, machine: added(h)?.rec.id || null }));
  }
  if (m === 'POST' && mm[1] === 'connect') {
    const b = await readBody(req);
    const host = String(b.host || '').trim();
    const link = await fetchInvite(host);
    const me = hostIdentity();
    return machines.add({ link, name: b.name || host.split('@').pop(), ssh: host }, { ownHostId: me.hostId, label: `Real on ${me.name}`.slice(0, 40) });
  }
  if (m === 'POST' && !mm[1]) {
    const b = await readBody(req);
    const me = hostIdentity();
    return machines.add({ link: b.link, name: b.name }, { ownHostId: me.hostId, label: `Real on ${me.name}`.slice(0, 40) });
  }
  if (mm[1] && m === 'PATCH') return machines.rename(decodeURIComponent(mm[1]), (await readBody(req)).name);
  if (mm[1] && m === 'DELETE') return machines.remove(decodeURIComponent(mm[1]));
  throw new HttpError(404, { error: 'not_found', message: `${m} ${p}` });
}

// Who may pair a phone: a page on this Mac, or on a server anyone with the access token, but never a phone that came
// in through the relay.
// How this computer is reached and by whom is not changed from a device paired with it.
function notPaired(auth) {
  if (auth.relay) throw new HttpError(403, { error: 'local_only', message: 'Remote access is changed in Real on this computer.' });
}
const owner = (auth) => !!auth.local || (HEADLESS && !!auth.ok && !auth.relay);

const CORS_HEADERS = {
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, x-orbit-token',
  'access-control-allow-credentials': 'true',
};

async function handle(req, res) {
  const url = new URL(req.url, 'http://orbit.local');
  const isApi = url.pathname.startsWith('/api/');
  if (!originOk(req)) return sendJson(res, 403, { error: 'bad_origin' });
  const cors = req.headers.origin ? { 'access-control-allow-origin': req.headers.origin, vary: 'Origin', ...CORS_HEADERS } : {};
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (!isApi) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });
    // The UI shell itself is public; the API and WebSockets carry the auth.
    return serveStatic(req, res, url);
  }
  if (url.pathname === '/api/pair' && req.method === 'POST') return pairDevice(req, res, cors);
  const auth = authorize(req, url);
  if (!auth.ok && url.pathname !== '/api/health') return sendJson(res, auth.status, { error: auth.error }, cors);
  const headers = { ...cors };
  if (auth.viaQuery) headers['set-cookie'] = tokenCookie(req);
  if (auth.ok) {
    try {
      req.view = await agentView(req, auth, req.method === 'PATCH' && url.pathname.startsWith('/api/spaces/'));
      if (req.view) gate.request(req.view, req.method, url);
    } catch (e) {
      return sendJson(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.body : { error: 'internal', message: e.message }, headers);
    }
  }
  // A note's attachment, as a file (images and audio in the page load it by URL, with ?token= off this Mac).
  const fm = (req.method === 'GET' || req.method === 'HEAD') && url.pathname.match(/^\/api\/notes\/([^/]+)\/files\/([^/]+)$/);
  if (fm) {
    try {
      const { file, mime } = journal.filePath(decodeURIComponent(fm[1]), decodeURIComponent(fm[2]));
      return sendFile(req, res, file, { ...headers, 'content-type': mime, 'cache-control': 'private, max-age=3600' });
    } catch (e) {
      return sendJson(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.body : { error: 'internal', message: e.message }, headers);
    }
  }
  // A file from a chat of another machine: through its session, as that machine allows a device (inside its Spaces).
  // The relay keeps only the content type, so the safe headers are set here again.
  const rm = (req.method === 'GET' || req.method === 'HEAD') && url.pathname.match(/^\/api\/m\/([^/]+)\/files$/);
  if (rm) {
    try {
      const mc = machines.byShort(decodeURIComponent(rm[1]));
      if (!mc) throw new HttpError(404, { error: 'unknown_machine', message: 'No such machine. It may have been removed.' });
      const r = await mc.raw('GET', `/api/files?path=${encodeURIComponent(url.searchParams.get('path') || '')}`);
      res.writeHead(r.status, { ...headers, 'content-type': r.status < 400 ? r.ct || 'application/octet-stream' : 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'", 'cache-control': 'private, no-store' });
      return res.end(req.method === 'HEAD' ? undefined : Buffer.from(r.body));
    } catch (e) {
      return sendJson(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.body : { error: 'internal', message: e.message }, headers);
    }
  }
  // A board's latest picture, for the board list (and a phone, later).
  const bm = (req.method === 'GET' || req.method === 'HEAD') && url.pathname.match(/^\/api\/boards\/([^/]+)\/image$/);
  if (bm) {
    try {
      return sendFile(req, res, boards.imageFile(decodeURIComponent(bm[1])), { ...headers, 'content-type': 'image/png', 'cache-control': 'no-store' });
    } catch (e) {
      return sendJson(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.body : { error: 'internal', message: e.message }, headers);
    }
  }
  // A file from a chat's link, read-only: for a page without Real.app (a browser, the phone) inside a Space only; on
  // this Mac also for the Markdown preview, anywhere.
  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/files') {
    try {
      // Outside a Space only for Real's own page: another site's <img> on this Mac stays inside the Spaces too.
      const own = !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
      const { file, headers: fh } = spaceFile(url.searchParams.get('path'), { anywhere: !!auth.local && own });
      return sendFile(req, res, file, { ...headers, ...fh });
    } catch (e) {
      return sendJson(res, e instanceof HttpError ? e.status : 500, e instanceof HttpError ? e.body : { error: 'internal', message: e.message }, headers);
    }
  }
  try {
    const out = await api(req, res, url, auth);
    if (url.pathname === '/api/health') out.authed = auth.ok;
    sendJson(res, 200, out, headers);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status >= 500) console.error('[orbit]', req.method, url.pathname, e.stack || e.message);
    sendJson(res, status, e instanceof HttpError ? e.body : { error: 'internal', message: e.message }, headers);
  }
}

// Secure when the page came over https (a proxy in front says so in X-Forwarded-Proto, or ORBIT_PUBLIC_URL is https).
function tokenCookie(req) {
  const https = req.headers['x-forwarded-proto'] === 'https' || PUBLIC_URL?.startsWith('https:');
  return `orbit_token=${config.remote.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${https ? '; Secure' : ''}`;
}

// Public: trade the 6-digit code from the Remote panel for the token (the Home Screen app on iPhone cannot see
// the token Safari got from the QR code).
async function pairDevice(req, res, cors) {
  if (!config.remote.enabled || !config.remote.token) return sendJson(res, 403, { error: 'remote_disabled' }, cors);
  let body = {};
  try { body = await readBody(req); } catch {}
  const r = redeemPairCode(body.code);
  if (r === 'bad_code') return sendJson(res, 401, { error: 'bad_code' }, cors);
  if (r === 'code_expired') return sendJson(res, 410, { error: 'code_expired' }, cors);
  console.log(`[orbit] paired a device from ${req.socket.remoteAddress}`);
  return sendJson(res, 200, { token: config.remote.token }, { ...cors, 'set-cookie': tokenCookie(req) });
}

// Tidy Up and the archive (lib/tidy.js, lib/chat-delete.js). This computer's chats only: another one tidies its own.
async function tidyApi(req, m, p, q) {
  await ready;
  const body = m === 'GET' ? {} : await readBody(req, 4 * 1024 * 1024);
  const ids = () => {
    if (!Array.isArray(body.ids) || body.ids.some((x) => typeof x !== 'string')) throw new HttpError(400, { error: 'bad_ids', message: 'ids is a list of chat ids.' });
    return body.ids;
  };
  const both = async (extra) => ({ agents: allAgents(), tidy: await tidy.view(), ...extra });
  if (m === 'GET' && p === '/api/tidy') return tidy.view({ look: q.get('look') === '1' });
  if (m === 'PUT' && p === '/api/tidy') { tidy.set(body); return tidy.view(); }
  if (m === 'PUT' && p === '/api/tidy/held') return reportHeld(body);
  if (m === 'POST' && p === '/api/tidy/snooze') { tidy.snooze(); return tidy.view(); }
  if (m === 'POST' && p === '/api/tidy/archive') return both(await tidy.archive(ids(), { keep: Array.isArray(body.keep) ? body.keep : [] }));
  if (m === 'POST' && p === '/api/tidy/undo') { await tidy.undo(String(body.id || '')); return both(); }
  if (m === 'GET' && p === '/api/archive') {
    const list = registry.list({ all: true }).filter((a) => a.archived);
    return { claudeDays: list.some((a) => a.agentKind === 'claude') ? claudeKeepDays() : null, chats: await Promise.all(list.map(async (a) => ({ ...a, ...(await deletable(a, registry)) }))) };
  }
  if (m === 'POST' && p === '/api/archive/restore') { await tidy.restore(ids()); return both(); }
  if (m === 'POST' && p === '/api/archive/delete') {
    const r = await tidy.serial(() => deleteChats(ids(), registry));
    broadcast({ type: 'tidy' });
    return both(r);
  }
  throw new HttpError(404, { error: 'not_found', message: 'not found' });
}

// What a window holds: its own computer's chats stay here, another computer's are told to that one.
function reportHeld(body) {
  const mine = { ...body, ids: [], viewing: [] };
  const theirs = new Map();
  for (const k of ['ids', 'viewing']) {
    for (const id of Array.isArray(body[k]) ? body[k] : []) {
      const r = typeof id === 'string' && machines.route(id);
      if (!r) { mine[k].push(id); continue; }
      if (!theirs.has(r.machine)) theirs.set(r.machine, { ...body, ids: [], viewing: [] });
      theirs.get(r.machine)[k].push(r.id);
    }
  }
  for (const [mc, b] of theirs) if (mc.status === 'online') mc.call('PUT', '/api/tidy/held', b).catch(() => {}); // an older Real there has no such route
  return tidy.report(mine);
}

// ---- WebSockets -----------------------------------------------------------------------------

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
const eventClients = new Set();
const termPtys = new Set();

async function onUpgrade(req, socket, head) {
  const url = new URL(req.url, 'http://orbit.local');
  const auth = authorize(req, url);
  const deny = (code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
  if (!originOk(req)) return deny(403, 'Forbidden');
  if (!auth.ok) return deny(auth.status, auth.status === 401 ? 'Unauthorized' : 'Forbidden');
  if (url.pathname !== '/ws/term' && url.pathname !== '/ws/events') return deny(404, 'Not Found');
  socket.on('error', () => {}); // it may go while the caller is looked up
  try {
    const view = await agentView(req, auth);
    if (view) gate.request(view, 'GET', url);
  } catch {
    return deny(403, 'Forbidden');
  }
  if (socket.destroyed) return;
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.byAgent = !!req.byAgent;
    ws.isExternal = !isLoopback(req.socket.remoteAddress) || !!auth.relay;
    if (url.pathname === '/ws/events' && url.searchParams.get('client') === 'vscode' && !ws.isExternal) addTerminalClient(ws);
    else if (url.pathname === '/ws/events') eventsSocket(ws);
    else {
      const accept = url.searchParams.get('accept'); // not a chat: Claude Code's warning (lib/accept.js)
      const r = machines.route(url.searchParams.get(accept ? 'space' : 'agent'));
      if (r) remoteTermSocket(ws, url, r);
      else if (accept) acceptSocket(ws, url, accept);
      else termSocket(ws, url);
    }
  });
}

function eventsSocket(ws) {
  eventClients.add(ws);
  ready.then(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'agents', agents: allAgents() })); });
  ws.on('close', () => eventClients.delete(ws));
  ws.on('error', () => {});
}

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const ws of eventClients) if (ws.readyState === 1) ws.send(data);
}

// This machine's chats and the other machines' (lib/machines.js), one list.
const allAgents = (own = registry.list()) => [...own, ...machines.agents()];
registry.on('agents', (list) => broadcast({ type: 'agents', agents: allAgents(list) }));
chatShares.on('changed', () => broadcast({ type: 'shared' }));
sharedChats.on('changed', () => broadcast({ type: 'shared' }));
sharedChats.on('items', (id) => broadcast({ type: 'shared', id }));
people.on('people', () => config.people === true && broadcast({ type: 'people' }));
agents.onReport = (from, _to, text) => config.people === true && !sharePolicy.maySend(from) && chatShares.report(text);
registry.on('talk', (talk) => broadcast({ type: 'talk', ...talk })); // one chat wrote to another
machines.on('agents', () => broadcast({ type: 'agents', agents: allAgents() }));
machines.on('spaces', () => broadcast({ type: 'spaces' }));
machines.on('machines', () => broadcast({ type: 'machines' }));
machines.on('event', (msg) => broadcast(msg));
// Another machine's chat needs you or is done: this window and this Mac's notification. Its phones hear from it
// directly; a phone paired with this Mac only gets the event in the open app.
machines.on('notify', (ev) => {
  broadcast({ type: 'notify', agentId: ev.agentId, kind: ev.kind, name: ev.name, prompt: ev.prompt, reply: ev.reply, workedMs: ev.workedMs });
  if (ev.kind === 'needs_input' || (ev.kind === 'done' && ev.workedMs >= 20000)) {
    osNotify(ev.kind === 'needs_input' ? `${ev.name} needs your input` : `${ev.name} is done`, ev.reply);
  }
});
const stopProjectPolling = startProjectPolling(() => {
  broadcast({ type: 'spaces' });
  registry.refresh(true).catch(() => {});
});
journal.on('note', (note) => broadcast({ type: 'note', note }));
journal.on('removed', (id) => broadcast({ type: 'note', id, deleted: true }));
// A note's reminder came: every window shows it in Needs you; the Mac (Real.app posts its own notification from this
// event) and the phone are told.
journal.on('reminder', (note) => {
  broadcast({ type: 'reminder', note });
  const title = note.title || note.text.trim().split('\n')[0].slice(0, 80) || 'Note';
  osNotify(`Reminder: ${title}`, note.title ? note.text : '');
  phoneNotify(null, reminderPayload(note)).catch((e) => console.error('[orbit] push:', e.message));
});
boards.on('board', (board) => broadcast({ type: 'board', board }));
boards.on('removed', (id) => broadcast({ type: 'board', id, deleted: true }));
// The relay's status and paired phones changed: Settings reloads GET /api/relay.
let relayTick = null;
onRelayChange(() => {
  clearTimeout(relayTick);
  relayTick = setTimeout(() => broadcast({ type: 'relay' }), 150);
});
accountEvents.on('changed', () => broadcast({ type: 'spaces' }));
accountEvents.on('login_changed', (change) => broadcast({ type: 'account_login_changed', change }));
accountEvents.on('login_resolved', (id) => broadcast({ type: 'account_login_resolved', id }));
// A Codex session started or ended in Real: show it now rather than at the next scan.
codexRuntime.on('exit', (proc) => {
  // a chat closed before its first message is gone, its name with it
  if (proc.pending) registry.dropFlags(proc.id);
  registry.refresh().catch(() => {});
});
codexRuntime.on('activity', proc => registry.updateCodex(proc));
codexRuntime.on('notice', ev => registry.notifyNative(ev));
// /fork, /resume and /new switch the terminal between distinct threads. Only the open view follows it.
codexRuntime.on('switched', ({ from, to, pending, forkedFrom, branchedAt, reuse }) => {
  // a chat started with no message got its real id: the notes sent to it follow
  if (pending) { registry.dropFlags(from); journalWork.rename(from, to); }
  const source = forkedFrom && registry.get(forkedFrom);
  if (source && source.id !== to) registry.setFlags(to, branchFlags(source, branchedAt));
  registry.updateCodex(codexRuntime.get(to), true);
  broadcast({ type: 'agent_renamed', from, to, reuse });
  registry.refresh(true).catch(() => {});
});
antigravityRuntime.on('exit', (proc) => {
  if (proc.pending) registry.dropFlags(proc.id);
  registry.refresh().catch(() => {});
});
antigravityRuntime.on('notice', ev => registry.notifyNative(ev));
antigravityRuntime.on('activity', () => registry.rebuild());
antigravityRuntime.on('renamed', ({ from, to, pending }) => {
  if (pending) {
    journalWork.rename(from, to);
    registry.moveFlags(from, to);
  }
  const { cwd, startedAt } = antigravityRuntime.get(to);
  registry.setFlags(to, { antigravity: { cwd, startedAt } });
  registry.rebuild();
  broadcast({ type: 'agent_renamed', from, to, reuse: true });
  registry.refresh(true).catch(() => {});
});
qwenRuntime.on('exit', (proc) => {
  // a new chat closed before its first message is gone, its name with it
  if (proc.fresh && !qwenHasHistory(proc)) registry.dropFlags(proc.id);
  registry.refresh().catch(() => {});
});
qwenRuntime.on('notice', ev => registry.notifyNative(ev));
qwenRuntime.on('activity', () => registry.rebuild());
orbitRuntime.on('exit', (proc) => {
  // a new chat closed before its first message is gone, its name with it
  if (proc.fresh && !orbitHasHistory(proc)) registry.dropFlags(proc.id);
  registry.refresh().catch(() => {});
});
orbitRuntime.on('notice', ev => registry.notifyNative(ev));
orbitRuntime.on('activity', () => registry.rebuild());
// /new or /resume in the terminal switched to another chat: the tab follows. An empty one leaves nothing behind.
orbitRuntime.on('renamed', ({ from, to, empty }) => {
  if (empty) registry.dropFlags(from);
  broadcast({ type: 'agent_renamed', from, to, reuse: true });
  registry.refresh(true).catch(() => {});
});
kimiRuntime.on('exit', (proc) => {
  // a chat closed before its first message is gone, its name with it
  if (proc.pending) registry.dropFlags(proc.id);
  registry.refresh().catch(() => {});
});
kimiRuntime.on('notice', ev => registry.notifyNative(ev));
kimiRuntime.on('activity', () => registry.rebuild());
// The first message started its session, or /new or /resume in the terminal switched to another: the tab follows.
kimiRuntime.on('renamed', ({ from, to, pending }) => {
  if (pending) {
    journalWork.rename(from, to);
    registry.moveFlags(from, to);
  }
  broadcast({ type: 'agent_renamed', from, to, reuse: true });
  registry.refresh(true).catch(() => {});
});
opencodeRuntime.on('exit', async (proc) => {
  // a chat closed before its first message is gone, its name with it
  if (proc.fresh && !(await opencodeHasHistory(proc))) registry.dropFlags(proc.id);
  registry.refresh().catch(() => {});
});
opencodeRuntime.on('notice', ev => registry.notifyNative(ev));
// A finished turn is in OpenCode's database a moment after its report: Real's copy of the chat is brought up to date.
opencodeRuntime.on('activity', (proc) => {
  registry.rebuild();
  if (proc.status === 'idle' || proc.status === 'needs_input') setTimeout(() => registry.refresh().catch(() => {}), 300);
});
// A suggestion the gate let through: Real.app posts it as a macOS notification; the phone gets a push when nobody is
// at the Mac. Its tap opens ./?suggestion=<id>, which asks the server what to open.
// Every window and the phone redraw the orb and the cards from one frame; a moment the level lets interrupt is also
// a notification: Real.app posts it from the `suggestion` frame, a phone gets a push that opens its chat.
brain.on('changed', () => broadcast({ type: 'proactive', proactive: brain.snapshot() }));
brain.on('notify', (mo) => {
  broadcast({ type: 'suggestion', suggestion: mo });
  osNotify(mo.title, mo.why);
  phoneNotify(null, momentPayload(mo)).catch((e) => console.error('[orbit] push:', e.message));
});
registry.on('notify', (ev) => {
  broadcast({ type: 'notify', agentId: ev.agentId, kind: ev.kind, name: ev.name, prompt: ev.prompt, reply: ev.reply, workedMs: ev.workedMs, turnId: ev.turnId });
  if (ev.kind === 'needs_input' || (ev.kind === 'done' && ev.workedMs >= 20000)) {
    osNotify(ev.kind === 'needs_input' ? `${ev.name} needs your input` : `${ev.name} is done`, ev.reply);
    phoneNotify(ev).catch((e) => console.error('[orbit] push:', e.message));
  }
});
tidy.on('changed', () => broadcast({ type: 'tidy' }));
// The windows get ten minutes after a start to say what they hold; then once a day, when the user turned it on.
setInterval(() => tidy.tick().catch((e) => console.error('[orbit] tidy up:', e.message)), Number(process.env.ORBIT_TIDY_TICK_MS) || 10 * 60e3).unref();
journal.startReminders();

// Push to the phone only while nobody is at the Mac (no keyboard/mouse for 2 minutes), unless
// config.remote.pushWhen is "always".
// A push to the phone when nobody is at the Mac: Web Push to the phone page, and the Real iPhone app's chats and
// moments through the relay (it schedules note reminders itself).
async function phoneNotify(ev, payload = notifyPayload(ev)) {
  if ((!config.remote.enabled && !relayEnabled()) || (!hasSubscriptions() && !hasPushDevices())) return;
  if (config.remote.pushWhen !== 'always' && (await macIdleSeconds()) < 120) return;
  // The iPhone app schedules a note's reminder itself; its APNs notifications are only about chats (a moment opens its
  // chat there).
  await Promise.all([hasSubscriptions() && sendPush(payload), (ev || payload.kind === 'moment') && hasPushDevices() && pushToDevices(payload)]);
}

// A moment as a push: the phone page opens its chat with the card; the iPhone app opens the chat (`agentId`).
function momentPayload(mo) {
  return { title: mo.title, body: mo.why || '', kind: 'moment', suggestionId: mo.id, agentId: mo.agentId || undefined, url: `./?suggestion=${encodeURIComponent(mo.id)}` };
}

async function macIdleSeconds() {
  if (HEADLESS || process.platform !== 'darwin') return Infinity; // nobody sits at a server
  try {
    const out = await run('ioreg', ['-c', 'IOHIDSystem', '-d', '4', '-r', '-k', 'HIDIdleTime'], { timeout: 3000 });
    const m = /"HIDIdleTime" = (\d+)/.exec(typeof out === 'string' ? out : out?.stdout || '');
    return m ? Number(m[1]) / 1e9 : Infinity;
  } catch {
    return Infinity;
  }
}

function osNotify(title, body) {
  if (process.env.ORBIT_NO_OSNOTIFY || HEADLESS || process.platform !== 'darwin') return;
  const s = (x) => JSON.stringify(String(x)); // AppleScript string literal
  const text = body ? String(body).replace(/\s+/g, ' ').slice(0, 180) : title;
  const subtitle = body ? ` subtitle ${s(title)}` : '';
  run('osascript', ['-e', `display notification ${s(text)} with title "Real"${subtitle}`], { timeout: 5000 }).catch(() => {});
}

setInterval(() => {
  for (const ws of wss.clients) { try { ws.ping(); } catch {} }
}, 30000).unref();

const CLOSE = { 404: 4404, 409: 4409, 400: 4400, 504: 4504 };

// A terminal of another machine's chat: that machine's /ws/term through its session, frames passed both ways as they
// are (text stays text, bytes stay bytes).
function remoteTermSocket(ws, url, { machine, id }) {
  const q = new URLSearchParams(url.search);
  q.set(q.has('accept') ? 'space' : 'agent', id);
  const queue = [];
  const r = machine.status === 'online' ? machine.client.socket(`/ws/term?${q}`) : null;
  if (!r) return ws.close(4503, 'offline');
  r.onopen = () => { for (const d of queue.splice(0)) r.send(d); };
  r.onmessage = (ev) => { if (ws.readyState === 1) ws.send(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data)); };
  r.onclose = (ev) => { if (ws.readyState <= 1) ws.close(ev.code === 1000 || ev.code >= 3000 ? ev.code : 1011); };
  ws.on('message', (d, binary) => {
    const data = binary ? d : d.toString();
    if (r.readyState === 1) r.send(data);
    else queue.push(data);
  });
  ws.on('close', () => r.close());
  ws.on('error', () => {});
}

// Claude Code's warning in a terminal of its own. Closes with 4200 once the user accepted it, 1000 when Claude ended
// without that; closing the socket ends that Claude.
function acceptSocket(ws, url, key) {
  const num = (k, or) => Math.max(5, Math.min(500, Number(url.searchParams.get(k)) || or));
  let t;
  try {
    t = acceptTerminal(key, { cols: num('cols', 100), rows: num('rows', 30) }, (yes) => {
      termPtys.delete(t.pty);
      if (ws.readyState === 1) ws.close(yes ? 4200 : 1000, yes ? 'accepted' : 'ended');
    });
  } catch (e) {
    return ws.close(4500, String(e.message).slice(0, 100));
  }
  if (!t) return ws.close(4404, 'not_found');
  const p = t.pty;
  termPtys.add(p);
  p.onData((d) => { if (ws.readyState === 1) ws.send(d); });
  ws.on('message', (data, isBinary) => {
    const s = data.toString('utf8');
    let size = null;
    if (!isBinary && s.startsWith('{"type":"resize"')) try { size = JSON.parse(s); } catch {}
    try {
      if (size) p.resize(Math.max(10, Math.min(500, size.cols | 0)), Math.max(5, Math.min(200, size.rows | 0)));
      else p.write(s);
    } catch { /* it has just ended */ }
  });
  ws.on('close', () => t.stop());
  ws.on('error', () => {});
}

async function termSocket(ws, url) {
  const id = url.searchParams.get('agent');
  let cols = Number(url.searchParams.get('cols')) || 120;
  let rows = Number(url.searchParams.get('rows')) || 36;
  let p = null;
  let closed = false;
  const pending = [];
  ws.on('message', (data, isBinary) => {
    const s = data.toString('utf8');
    if (!isBinary && s.length < 200 && s.startsWith('{') && s.includes('"resize"')) {
      try {
        const msg = JSON.parse(s);
        if (msg.type === 'resize') {
          cols = Math.max(10, Math.min(500, msg.cols | 0 || cols));
          rows = Math.max(5, Math.min(200, msg.rows | 0 || rows));
          // refit: the view is shown again; its size wins back over other attach clients of the session
          if (p?.shared) msg.refit ? p.refit(cols, rows) : p.resize(cols, rows);
          else if (p) { if (msg.refit) refit(p, cols, rows); else try { p.resize(cols, rows); } catch {} }
          return;
        }
      } catch {}
    }
    tidy.typed(registry.get(id)?.id || id, s);
    if (p) p.write(s);
    else pending.push(s);
  });
  ws.on('close', () => {
    closed = true;
    if (p) { try { p.kill(); } catch {} }
  });
  ws.on('error', () => {});
  let agent;
  try {
    await ready;
    agent = agents.require(id);
    const meta = registry.meta.get(agent.id);
    if (!agent.attachable && (meta?.kind !== 'background' || agent.status === 'failed') && agent.status !== 'live_elsewhere') {
      ws.send(`\r\n\x1b[2m[orbit] resuming ${agent.name}…\x1b[0m\r\n`);
    }
    agent = await agents.ensureAttachable(id);
  } catch (e) {
    if (ws.readyState === 1) {
      ws.send(`\r\n\x1b[31m[orbit] ${e.message}\x1b[0m\r\n`);
      ws.close(CLOSE[e.status] || 4500, String(e.body?.error || 'error').slice(0, 100));
    }
    return;
  }
  if (closed) return;
  tidy.seen(agent.id);
  const runtime = terminalRuntime(agent.agentKind);
  if (runtime) return runtimeTerm(runtime, agent.id, ws, { cols, rows }, pending, (t) => { p = t; });
  try {
    p = spawnAttach(agent, { cols, rows });
  } catch (e) {
    // `claude` is not there (uninstalled, or not on PATH): say so in the terminal instead of failing the server.
    if (ws.readyState === 1) {
      ws.send(`\r\n\x1b[31m[orbit] cannot start claude attach: ${e.message}\x1b[0m\r\n`);
      ws.close(4500, 'spawn_failed');
    }
    return;
  }
  termPtys.add(p);
  const dropViewer = addViewer(agent.id, p);
  p.onData((d) => { if (ws.readyState === 1) ws.send(d); });
  p.onExit(() => {
    termPtys.delete(p);
    dropViewer();
    if (ws.readyState === 1) ws.close(1000, 'attach exited');
  });
  for (const s of pending) p.write(s);
}

// A viewer shares the interactive agent's PTY, and closing the view leaves
// the session running.
function runtimeTerm(runtime, id, ws, size, pending, setTerm) {
  const view = runtime.attach(id, {
    send: (d) => { if (ws.readyState === 1) ws.send(d); },
    exited: () => { if (ws.readyState === 1) ws.close(1000, 'session exited'); },
  }, size);
  if (!view) {
    if (ws.readyState === 1) ws.close(4409, 'not_running');
    return;
  }
  // The socket handlers call write / resize / kill on the "pty"; kill only detaches this viewer.
  setTerm({ write: view.write, resize: (c, r) => view.resize(c, r, false), kill: view.close, refit: (c, r) => view.resize(c, r, true), shared: true });
  ws.on('close', view.close);
  for (const s of pending) view.write(s);
}

// ---- listeners ------------------------------------------------------------------------------

const handler = (req, res) => {
  handle(req, res).catch((e) => {
    console.error('[orbit] unhandled', e);
    try { sendJson(res, 500, { error: 'internal' }); } catch {}
  });
};

// On the Mac: 127.0.0.1, plus 0.0.0.0 while remote access is on (below). On a server: ORBIT_HOST only.
const listenHost = HEADLESS ? LISTEN_HOST : '127.0.0.1';
const local = http.createServer(handler);
local.on('upgrade', onUpgrade);
local.on('error', (e) => {
  console.error(`[orbit] cannot listen on ${listenHost}:${config.port}: ${e.message}`);
  process.exit(1);
});
local.listen(config.port, listenHost, () => {
  console.log(`[orbit] ${VERSION} listening on http://${listenHost.includes(':') ? `[${listenHost}]` : listenHost}:${config.port}${HEADLESS ? ' (headless; sign in with `orbit access`)' : ''}`);
  writeCliCommand(config.port, ['0.0.0.0', '::'].includes(listenHost) ? '127.0.0.1' : listenHost);
  startRelay(config.port);
  machines.start();
  if (config.people === true) {
    try {
      people.start();
      chatShares.start();
      sharedChats.start();
    } catch (e) {
      console.error('[orbit] people.json was not read, nobody is connected:', e.message);
    }
  }
  if (HEADLESS) firstStartPairing().catch((e) => console.error('[orbit] pairing code:', e.message));
});

let external = null;

function listenExternal() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler);
    srv.on('upgrade', onUpgrade);
    srv.once('error', reject);
    srv.listen(config.port, '0.0.0.0', () => {
      srv.removeListener('error', reject);
      srv.on('error', (e) => console.error('[orbit] remote listener:', e.message));
      resolve(srv);
    });
  });
}

function closeExternal() {
  if (!external) return;
  const srv = external;
  external = null;
  srv.close();
  srv.closeAllConnections?.();
  for (const ws of wss.clients) if (ws.isExternal) ws.terminate();
}

async function setRemote(enabled, res) {
  if (enabled) {
    if (!config.remote.token) config.remote.token = newToken();
    if (!external) external = await listenExternal();
    config.remote.enabled = true;
    saveRemoteConfig({ enabled: true, token: config.remote.token });
    console.log(`[orbit] remote access on 0.0.0.0:${config.port}`);
  } else {
    config.remote.enabled = false;
    saveRemoteConfig({ enabled: false, token: config.remote.token });
    // Close after this response is flushed, in case it came through the remote listener.
    if (res) res.once('finish', () => setTimeout(closeExternal, 50));
    else closeExternal();
    console.log('[orbit] remote access off');
  }
  return remoteInfo(config);
}

if (config.remote.enabled && !HEADLESS) {
  setRemote(true).catch((e) => console.error('[orbit] remote listener failed:', e.message));
}

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  stopProjectPolling();
  noReport.stop();
  registry.stop();
  stopSearch();
  flushCache();
  flushTopics();
  closeAllSenders();
  stopAllLogins();
  for (const ws of wss.clients) ws.close(1001, 'server stopping'); // before their terminals end: the page attaches again (1012 is unknown to WebKit)
  codexRuntime.stopAll();
  antigravityRuntime.stopAll();
  qwenRuntime.stopAll();
  kimiRuntime.stopAll();
  opencodeRuntime.stopAll();
  orbitRuntime.stopAll();
  for (const p of termPtys) { try { p.kill(); } catch {} }
  closeExternal();
  stopRelay();
  machines.stop();
  chatShares.stop();
  sharedChats.stop();
  people.stop();
  local.close();
  setTimeout(() => process.exit(0), 200).unref();
}
process.on('SIGINT', shutdown);
// Started by Orbit.app: exit when the app is gone (killed or crashed), so no orphan server holds the port.
const parentPid = Number(process.env.ORBIT_PARENT_PID) || 0;
if (parentPid) {
  setInterval(() => {
    try { process.kill(parentPid, 0); } catch { console.error('[orbit] Orbit.app exited; stopping'); shutdown(); }
  }, 5000).unref();
}
process.on('SIGTERM', shutdown);
// Real for Windows keeps the server's stdin open and closes it to stop the server, because Windows has no SIGTERM;
// the pipe also closes when the app crashes.
if (process.env.ORBIT_STDIN_LIFELINE) {
  for (const ev of ['end', 'close', 'error']) process.stdin.on(ev, () => { console.error('[orbit] Real closed the lifeline; stopping'); shutdown(); });
  process.stdin.resume();
}
