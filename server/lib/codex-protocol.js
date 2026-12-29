// Real-owned Codex backends and transparent native-terminal connections. No protocol payloads are logged or retained.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import WebSocket, { WebSocketServer } from 'ws';
import { CODEX_BIN, CODEX_DIR, VERSION, HttpError, codexEnv, run, sleep } from './util.js';
import { clearCommandCache, commandFor } from './launch.js';

// Only the root turn can finish a chat. Idle/error snapshots may precede its terminal event.
export class CodexActivity {
  constructor(thread) { this.reset(thread); }
  reset(thread) {
    this.id = thread.id;
    this.turnId = thread.turns?.findLast(t => t.status === 'inProgress')?.id || null;
    this.status = this.turnId ? 'working' : 'unknown';
    this.since = Date.now();
    this.completed = new Set();
    this.snapshot(thread.status);
  }
  snapshot(s) {
    if (s?.type === 'active') {
      this.status = s.activeFlags?.some(f => f === 'waitingOnApproval' || f === 'waitingOnUserInput') ? 'needs_input' : 'working';
    } else if (!this.turnId) this.status = s?.type === 'idle' ? 'idle' : 'unknown';
  }
  accept(method, p) {
    if (p?.threadId !== this.id) return null;
    if (method === 'turn/started' && p.turn?.id && !this.completed.has(p.turn.id)) {
      if (this.turnId === p.turn.id) return null;
      this.turnId = p.turn.id; this.since = Date.now(); this.status = 'working';
    } else if (method === 'thread/status/changed') {
      const before = this.status;
      this.snapshot(p.status);
      if (before !== 'needs_input' && this.status === 'needs_input') return { kind: 'needs_input', turnId: this.turnId, workedMs: Date.now() - this.since };
    } else if (method === 'turn/completed' && p.turn?.id === this.turnId) {
      const id = this.turnId;
      this.turnId = null;
      this.completed.add(id);
      if (this.completed.size > 32) this.completed.delete(this.completed.values().next().value);
      this.status = p.turn.status === 'failed' ? 'failed' : 'idle';
      if (p.turn.status === 'completed') return { kind: 'done', turnId: id, workedMs: Date.now() - this.since };
    }
    return null;
  }
}

const pools = new Map();
const MIN_MINOR = 172;
const minimum = `0.${MIN_MINOR}.0`;
let versionCheck;
let offer;
async function codexVersion() {
  const r = await run(CODEX_BIN, ['--version']);
  return r.code === 0 ? /(?:^|\s)(\d+\.\d+\.\d+)/.exec(r.stdout)?.[1] : null;
}
function supported(version) {
  if (!version) return false;
  const [major, minor] = version.split('.').map(Number);
  return major > 0 || minor >= MIN_MINOR;
}

// Only an identified old CLI gets an update offer. Keep the error and manual instructions for older clients.
export async function requireCodexVersion() {
  versionCheck ??= codexVersion().then(version => {
    if (supported(version)) return;
    if (!version) throw new HttpError(400, { error: 'codex_version_failed', message: 'Real could not check the Codex version. Run codex --version in a terminal and check the installation.' });
    if (offer?.version !== version || offer.failed) offer = { id: crypto.randomUUID(), version };
    throw new HttpError(400, { error: 'codex_update_required', version, minimum, updateId: offer.id, message: `Update Codex to version ${minimum} or later, then try again.` });
  }).catch(e => { versionCheck = null; throw e; });
  return versionCheck;
}

async function installUpdate(expected) {
  // Someone may have updated it in a terminal while the dialog was open.
  const before = await codexVersion();
  if (supported(before)) return { ok: true, version: before };
  if (before !== expected) throw new HttpError(409, { error: 'codex_update_changed', message: 'The Codex installation changed. Open the chat again.' });
  const r = await run(CODEX_BIN, ['update'], { timeout: 180000 });
  clearCommandCache(); // npm can replace the Windows shim
  const version = await codexVersion();
  if (r.code !== 0 || !supported(version)) {
    const why = r.timedOut ? 'The Codex update timed out.' : r.code !== 0 ? 'Codex could not update itself.' : `Real still cannot find Codex ${minimum} or later.`;
    throw new HttpError(502, { error: 'codex_update_failed', message: `${why} Update Codex in a terminal and check codex --version, then try again.` });
  }
  return { ok: true, version };
}

// An offer belongs to this server and one installation. Windows and phones answering it share one run.
// Slow downloads can outlast the relay's request timeout, so let the client wait again with the same id.
export async function updateCodex(updateId) {
  if (!offer || offer.id !== updateId) throw new HttpError(409, { error: 'codex_update_changed', message: 'This Codex update request expired. Open the chat again.' });
  const current = offer;
  current.job ??= installUpdate(current.version).catch(e => { current.failed = true; throw e; });
  let timer;
  try {
    return await Promise.race([current.job, new Promise(resolve => { timer = setTimeout(() => resolve({ pending: true }), 15000); })]);
  } finally { clearTimeout(timer); }
}
// Windows has no Unix socket Node can use (a path there is a named pipe, which Codex does not listen on), so Real and
// Codex talk over loopback TCP, and a random token per backend and per terminal (Codex's capability token, and Real's
// own check in the gateway) keeps other programs on the computer out. ORBIT_CODEX_TCP=1 picks it elsewhere, for tests.
const TCP = process.platform === 'win32' || !!process.env.ORBIT_CODEX_TCP;
const TOKEN_ENV = 'REAL_CODEX_TOKEN';
const newToken = () => crypto.randomBytes(32).toString('hex');
const sameToken = (header, token) => {
  const a = Buffer.from(String(header || '')), b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
// `to` is a backend's endpoint: {socket} (a Unix socket) or {port, token} (loopback TCP).
function connect(to) {
  return new Promise((resolve, reject) => {
    const options = { handshakeTimeout: 2000, perMessageDeflate: false };
    const ws = to.socket
      ? new WebSocket('ws://localhost', { ...options, createConnection: () => net.createConnection(to.socket) })
      : new WebSocket(`ws://127.0.0.1:${to.port}`, { ...options, headers: { Authorization: `Bearer ${to.token}` } });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}
class Backend {
  constructor(home, cwd) { this.home = home; this.cwd = cwd; this.refs = 0; this.seq = 0; this.pending = new Map(); this.peers = new Set(); }
  async start() {
    await requireCodexVersion();
    this.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'real-cx-'));
    let listen;
    if (TCP) {
      const file = path.join(this.dir, 'token');
      this.endpoint = { port: await freePort(), token: newToken() };
      await fs.writeFile(file, this.endpoint.token, { mode: 0o600 });
      listen = ['--listen', `ws://127.0.0.1:${this.endpoint.port}`, '--ws-auth', 'capability-token', '--ws-token-file', file];
    } else {
      this.endpoint = { socket: path.join(this.dir, 'rpc') };
      listen = ['--listen', `unix://${this.endpoint.socket}`];
    }
    const c = commandFor(CODEX_BIN, ['app-server', ...listen]);
    this.proc = spawn(c.file, c.args, { cwd: this.cwd, env: codexEnv(this.home), stdio: 'ignore', windowsHide: true });
    let error;
    this.proc.on('error', e => { error = e; });
    this.proc.once('exit', () => this.close());
    for (let n = 0; n < 100; n++) {
      if (error || this.closed) throw error || new Error('Codex app-server exited');
      try { this.control = await connect(this.endpoint); break; } catch { await sleep(50); }
    }
    if (!this.control) throw new Error('Codex app-server did not start');
    this.control.on('message', data => {
      let m; try { m = JSON.parse(data); } catch { return; }
      const p = this.pending.get(m.id);
      if (p) { this.pending.delete(m.id); clearTimeout(p.timer); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    });
    this.control.on('error', () => this.close());
    this.control.on('close', () => this.close());
    await this.request('initialize', { clientInfo: { name: 'real', version: VERSION } });
    this.control.send(JSON.stringify({ method: 'initialized', params: {} }));
    return this;
  }
  request(method, params) {
    return new Promise((resolve, reject) => {
      if (this.closed || this.control?.readyState !== WebSocket.OPEN) return reject(new Error('Codex connection closed'));
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} timed out`)); }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.control.send(JSON.stringify({ id, method, params }), e => { if (e) { clearTimeout(timer); this.pending.delete(id); reject(e); } });
    });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idleTimer);
    if (pools.get(this.home || CODEX_DIR) === this) pools.delete(this.home || CODEX_DIR);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Codex connection closed')); }
    this.pending.clear();
    for (const ws of this.peers) ws.terminate();
    this.control?.terminate();
    this.proc?.kill();
    if (this.dir) fs.rm(this.dir, { recursive: true, force: true }).catch(() => {});
  }
  release() {
    if (--this.refs === 0) this.idleTimer = setTimeout(() => this.close(), 1000);
  }
}
export async function acquireBackend(home, cwd) {
  const key = home || CODEX_DIR;
  let b = pools.get(key);
  if (!b) { b = new Backend(home, cwd); pools.set(key, b); b.ready = b.start().catch(e => { b.close(); throw e; }); }
  clearTimeout(b.idleTimer);
  b.refs++;
  try { await b.ready; return b; } catch (e) { b.release(); throw e; }
}
export const ownsCodexBackend = pid => [...pools.values()].some(b => b.proc?.pid === pid);
export function closeCodexBackends() { for (const b of [...pools.values()]) b.close(); }

// Each launch has its own socket, so simultaneous new chats in the same cwd cannot steal each other's IDs.
// `developerInstructions` (the Space brief) goes into the TUI's thread/start, thread/resume and thread/fork unless the
// request sets its own; Codex records them in the thread once and again only when they change.
export async function terminalGateway(backend, { developerInstructions = null, shared = null } = {}, observe, disconnected) {
  const socket = TCP ? null : path.join(backend.dir, `t${++backend.seq}`);
  const token = TCP ? newToken() : null;
  const http = createServer();
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const peers = new Set();
  let closed = false;
  let initialThread;
  http.on('upgrade', async (req, stream, head) => {
    if (token && !sameToken(req.headers.authorization, token)) { stream.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
    let upstream;
    try { upstream = await connect(backend.endpoint); } catch { stream.destroy(); return; }
    if (closed || stream.destroyed) { upstream.terminate(); stream.destroy(); return; }
    wss.handleUpgrade(req, stream, head, client => {
      for (const ws of [client, upstream]) { peers.add(ws); backend.peers.add(ws); }
      const requests = new Map();
      const pipe = (from, to, outgoing) => from.on('message', (data, binary) => {
        try {
          const m = JSON.parse(data);
          const thread = outgoing && ['thread/start', 'thread/resume', 'thread/fork'].includes(m.method);
          // The launch brief describes the first chat's project. /resume can open an unrelated project.
          if (thread && developerInstructions && m.params && !m.params.ephemeral && !m.params.developerInstructions &&
              (!initialThread || m.params.threadId === initialThread)) {
            m.params.developerInstructions = developerInstructions;
            data = JSON.stringify(m);
            binary = false;
          }
          // A remote TUI can omit its local CLI overrides; enforce the handoff's policy at the native backend too.
          if (shared && outgoing && m.params && (thread || m.method === 'turn/start')) {
            if (thread) Object.assign(m.params, shared);
            else {
              m.params.approvalPolicy = shared.approvalPolicy;
              delete m.params.sandboxPolicy; // Keep the thread's workspace sandbox for this turn.
            }
            data = JSON.stringify(m);
            binary = false;
          }
          if (thread && m.id !== undefined && !m.params?.ephemeral) requests.set(m.id, m.method);
          if (!outgoing && requests.has(m.id)) {
            const method = requests.get(m.id);
            requests.delete(m.id);
            const t = m.result?.thread;
            if (t?.id && !t.ephemeral) {
              initialThread ||= t.id;
              observe('bound', t, method);
            }
          }
          if (!outgoing && m.method) observe(m.method, m.params);
          if (outgoing && m.method === 'turn/start') observe('prompt', m.params);
        } catch { /* malformed frames still reach Codex, which owns protocol validation */ }
        if (to.readyState !== WebSocket.OPEN) return;
        from.pause();
        to.send(data, { binary }, e => { if (e) to.terminate(); else from.resume(); });
      });
      pipe(client, upstream, true); pipe(upstream, client, false);
      let lost = false;
      const drop = () => {
        if (lost) return; lost = true;
        for (const ws of [client, upstream]) { peers.delete(ws); backend.peers.delete(ws); ws.terminate(); }
        requests.clear();
        if (!closed) disconnected();
      };
      for (const ws of [client, upstream]) { ws.on('error', drop); ws.on('close', drop); }
    });
  });
  await new Promise((resolve, reject) => { http.once('error', reject); TCP ? http.listen(0, '127.0.0.1', resolve) : http.listen(socket, resolve); });
  if (socket) await fs.chmod(socket, 0o600);
  // How the native terminal reaches the gateway: its --remote arguments and the environment they need.
  const remote = TCP
    ? { args: ['--remote', `ws://127.0.0.1:${http.address().port}`, '--remote-auth-token-env', TOKEN_ENV], env: { [TOKEN_ENV]: token } }
    : { args: ['--remote', `unix://${socket}`], env: {} };
  return { remote, close() { closed = true; for (const ws of peers) { backend.peers.delete(ws); ws.terminate(); } peers.clear(); wss.close(); http.close(); if (socket) fs.unlink(socket).catch(() => {}); } };
}
