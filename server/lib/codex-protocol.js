// Real-owned Codex backends and transparent native-terminal connections. No protocol payloads are logged or retained.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import WebSocket, { WebSocketServer } from 'ws';
import { CODEX_BIN, CODEX_DIR, VERSION, HttpError, codexEnv, run, sleep } from './util.js';
import { commandFor } from './launch.js';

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
let versionCheck;
async function supported() {
  versionCheck ??= run(CODEX_BIN, ['--version']).then(r => {
    const v = /(?:^|\s)(\d+)\.(\d+)\.(\d+)/.exec(r.stdout);
    if (!v || (+v[1] === 0 && +v[2] < 172)) throw new HttpError(400, { error: 'codex_update_required', message: 'Update Codex to version 0.172.0 or later, then try again.' });
  }).catch(e => { versionCheck = null; throw e; });
  return versionCheck;
}
function connect(socket) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://localhost', { createConnection: () => net.createConnection(socket), handshakeTimeout: 2000, perMessageDeflate: false });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}
class Backend {
  constructor(home, cwd) { this.home = home; this.cwd = cwd; this.refs = 0; this.seq = 0; this.pending = new Map(); this.peers = new Set(); }
  async start() {
    await supported();
    this.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'real-cx-'));
    this.socket = path.join(this.dir, 'rpc');
    const c = commandFor(CODEX_BIN, ['app-server', '--listen', `unix://${this.socket}`]);
    this.proc = spawn(c.file, c.args, { cwd: this.cwd, env: codexEnv(this.home), stdio: 'ignore', windowsHide: true });
    let error;
    this.proc.on('error', e => { error = e; });
    this.proc.once('exit', () => this.close());
    for (let n = 0; n < 100; n++) {
      if (error || this.closed) throw error || new Error('Codex app-server exited');
      try { this.control = await connect(this.socket); break; } catch { await sleep(50); }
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
  const socket = path.join(backend.dir, `t${++backend.seq}`);
  const http = createServer();
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const peers = new Set();
  let closed = false;
  let initialThread;
  http.on('upgrade', async (req, stream, head) => {
    let upstream;
    try { upstream = await connect(backend.socket); } catch { stream.destroy(); return; }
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
  await new Promise((resolve, reject) => { http.once('error', reject); http.listen(socket, resolve); });
  await fs.chmod(socket, 0o600);
  return { socket, close() { closed = true; for (const ws of peers) { backend.peers.delete(ws); ws.terminate(); } peers.clear(); wss.close(); http.close(); fs.unlink(socket).catch(() => {}); } };
}
