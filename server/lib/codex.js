// Codex sessions.
//
// What a session is and what it does comes from its rollout file, <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<ts>-<id>.jsonl
// (append-only JSONL: session_meta first, then response items and events). Names come from
// <CODEX_HOME>/session_index.jsonl.
//
// Codex has no background-session service like `claude --bg`: Real runs each Codex session it opens as a `codex` TUI
// in a PTY of its own (CodexRuntime). Viewers (/ws/term) share that PTY: a new viewer gets the output so far, then
// takes the size. The session ends when Real quits; opening it again runs `codex resume <id>`.
//
// A chat started with no first message: Codex writes its rollout (and so has an id) only with the first message, so
// until then the chat runs under a stand-in id, codex-new-<uuid>, and Real watches for the rollout; with it, the chat
// takes its real id ('renamed'). Closed before a first message, it is gone: there is nothing to keep.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { CODEX_BIN, CODEX_DIR, VERSION, HttpError, codexEnv, sleep, stripAnsi } from './util.js';
import { spawnPty } from './pty.js';

const HEAD_MAX = 1024 * 1024; // the session_meta line carries the base instructions: it can be long
const HEAD_MORE = 64 * 1024; // read after it, for the first prompt
const TAIL = 256 * 1024;
const ID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;
const LIVE_ELSEWHERE_MS = 3 * 60 * 1000; // a turn still open in a file written this recently runs somewhere else

// Codex v7 ids share their first characters within a minute: the short id is the tail.
export const codexShort = (id) => String(id).replace(/-/g, '').slice(-8);

// The stand-in id of a Codex chat that has no first message yet.
export const PENDING_PREFIX = 'codex-new-';
export const isPendingCodex = (id) => String(id || '').startsWith(PENDING_PREFIX);

// ---- records ------------------------------------------------------------------------------------------------------

const joinText = (content) =>
  Array.isArray(content)
    ? content.map((c) => (typeof c === 'string' ? c : c?.text || '')).filter(Boolean).join('\n')
    : typeof content === 'string' ? content : '';

// The text the user typed, or null. Codex 0.15x writes item_completed UserMessage; older versions user_message.
export function codexUserText(o) {
  const p = o?.payload;
  if (o?.type !== 'event_msg' || !p) return null;
  let t = null;
  if (p.type === 'item_completed' && p.item?.type === 'UserMessage') t = joinText(p.item.content);
  else if (p.type === 'user_message') t = typeof p.message === 'string' ? p.message : null;
  return t && t.trim() ? t : null;
}

export function codexAgentText(o) {
  const p = o?.payload;
  if (o?.type !== 'event_msg' || !p) return null;
  let t = null;
  if (p.type === 'item_completed' && p.item?.type === 'AgentMessage') t = joinText(p.item.content);
  else if (p.type === 'agent_message') t = typeof p.message === 'string' ? p.message : null;
  return t && t.trim() ? t : null;
}

const NEEDS_INPUT = /approval_request$|^request_user_input$|^elicitation_request$/;

// Fold records into acc (later records win).
function absorb(lines, acc) {
  for (const line of lines) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.timestamp) {
      const t = Date.parse(o.timestamp);
      if (t && t > acc.lastActive) acc.lastActive = t;
    }
    if (o.type !== 'event_msg') continue;
    const p = o.payload || {};
    const u = codexUserText(o);
    if (u) {
      acc.userCount++;
      acc.lastPrompt = u;
      if (!acc.firstPrompt) acc.firstPrompt = u;
    }
    const a = codexAgentText(o);
    if (a) acc.lastReply = a;
    if (p.type === 'task_started') acc.turn = 'working';
    else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
      acc.turn = 'idle';
      if (typeof p.last_agent_message === 'string' && p.last_agent_message.trim()) acc.lastReply = p.last_agent_message;
    } else if (NEEDS_INPUT.test(p.type || '')) {
      if (acc.turn === 'working') acc.turn = 'needs_input';
    } else if (acc.turn === 'needs_input' && p.type !== 'token_count') acc.turn = 'working';
  }
}

async function readRange(fh, start, len) {
  const buf = Buffer.alloc(Math.max(0, len));
  const { bytesRead } = await fh.read(buf, 0, buf.length, start);
  return buf.subarray(0, bytesRead);
}

// One rollout file → {sessionId, cwd, startedAt, sub, firstPrompt, lastPrompt, lastReply, lastActive, userCount, turn}.
export async function parseRollout(file, size, mtimeMs) {
  if (size === undefined) {
    const st = await fs.promises.stat(file);
    size = st.size;
    mtimeMs = st.mtimeMs;
  }
  const acc = { firstPrompt: null, lastPrompt: null, lastReply: null, lastActive: 0, userCount: 0, turn: null };
  let meta = null;
  const fh = await fs.promises.open(file, 'r');
  try {
    const head = await readRange(fh, 0, Math.min(size, HEAD_MAX));
    const nl = head.indexOf(10);
    const metaEnd = nl < 0 ? head.length : nl + 1;
    try { meta = JSON.parse(head.subarray(0, nl < 0 ? head.length : nl).toString('utf8')); } catch {}
    if (size <= metaEnd + TAIL) {
      absorb((await readRange(fh, metaEnd, size - metaEnd)).toString('utf8').split('\n'), acc);
    } else {
      const first = (await readRange(fh, metaEnd, HEAD_MORE)).toString('utf8').split('\n');
      first.pop();
      const early = { ...acc };
      absorb(first, early);
      const tail = (await readRange(fh, size - TAIL, TAIL)).toString('utf8').split('\n');
      tail.shift();
      absorb(tail, acc);
      acc.firstPrompt = early.firstPrompt || acc.firstPrompt;
      acc.userCount = Math.max(1, acc.userCount + early.userCount);
    }
  } finally {
    await fh.close();
  }
  const m = meta?.type === 'session_meta' ? meta.payload || {} : {};
  const source = m.source;
  return {
    sessionId: m.id || ID_RE.exec(file)?.[1] || null,
    cwd: m.cwd || null,
    startedAt: Date.parse(m.timestamp || meta?.timestamp || '') || 0,
    // Sub-agents of another session and `codex exec` runs are not chats of their own.
    sub: !!(source && typeof source === 'object') || source === 'exec' || source === 'sub_agent',
    firstPrompt: acc.firstPrompt,
    lastPrompt: acc.lastPrompt,
    lastReply: acc.lastReply,
    lastActive: acc.lastActive || Math.round(mtimeMs),
    mtimeMs: Math.round(mtimeMs),
    userCount: acc.userCount,
    turn: acc.turn,
  };
}

// ---- scan ---------------------------------------------------------------------------------------------------------

const cache = new Map(); // file -> {mtimeMs, size, info}
const names = new Map(); // home -> {mtimeMs, map: id -> thread name}

function rolloutFiles(home) {
  const root = path.join(home || CODEX_DIR, 'sessions');
  const out = [];
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (depth === 3 && e.isFile() && e.name.startsWith('rollout-') && ID_RE.test(e.name)) out.push(p);
    }
  };
  walk(root, 0);
  return out;
}

function threadNames(home) {
  const file = path.join(home || CODEX_DIR, 'session_index.jsonl');
  let st;
  try { st = fs.statSync(file); } catch { return new Map(); }
  const hit = names.get(home || '');
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.map;
  const map = new Map();
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const o = JSON.parse(line);
        if (o.id && typeof o.thread_name === 'string') map.set(o.id, o.thread_name.trim());
      } catch {}
    }
  } catch {}
  names.set(home || '', { mtimeMs: st.mtimeMs, map });
  return map;
}

// Map sessionId -> {…parseRollout, name, file, home} over the given Codex homes (null = ~/.codex).
export async function scanCodex(homes = [null]) {
  const out = new Map();
  const seen = new Set();
  for (const home of homes) {
    const todo = [];
    const files = rolloutFiles(home);
    for (const file of files) {
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      seen.add(file);
      const hit = cache.get(file);
      if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) todo.push({ file, size: st.size, mtimeMs: st.mtimeMs });
    }
    for (const t of todo) {
      try { cache.set(t.file, { mtimeMs: t.mtimeMs, size: t.size, info: await parseRollout(t.file, t.size, t.mtimeMs) }); } catch {}
    }
    const index = threadNames(home);
    for (const file of files) {
      const info = cache.get(file)?.info;
      if (!info?.sessionId || info.sub) continue;
      const prev = out.get(info.sessionId);
      if (prev && prev.lastActive >= info.lastActive) continue;
      out.set(info.sessionId, { ...info, name: index.get(info.sessionId) || null, file, home: home || null });
    }
  }
  for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
  return out;
}

// The rollouts of the last two days (local and UTC dates), where a session started now writes its own: watching a new
// chat reads a handful of folders, not every session ever.
function recentRolloutFiles(home) {
  const root = path.join(home || CODEX_DIR, 'sessions');
  const dirs = new Set();
  const pad = (n) => String(n).padStart(2, '0');
  for (const t of [Date.now(), Date.now() - 86400000]) {
    const d = new Date(t);
    dirs.add(path.join(root, String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate())));
    dirs.add(path.join(root, String(d.getUTCFullYear()), pad(d.getUTCMonth() + 1), pad(d.getUTCDate())));
  }
  const out = [];
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) if (n.startsWith('rollout-') && ID_RE.test(n)) out.push(path.join(dir, n));
  }
  return out;
}

// Rollout of one session, in a home (or in any of the given homes).
export function findRollout(id, homes = [null]) {
  for (const home of homes) {
    const f = rolloutFiles(home).find((x) => x.endsWith(`${id}.jsonl`));
    if (f) return { file: f, home: home || null };
  }
  return null;
}

// Agent status of a session: from Real's own PTY when it runs one, else from the file.
export function codexStatus(t, proc, now = Date.now()) {
  if (proc?.alive) {
    const status = t?.turn === 'working' ? 'working' : t?.turn === 'needs_input' ? 'needs_input' : 'idle';
    return { status, attachable: true, pid: proc.pid };
  }
  const open = (t?.turn === 'working' || t?.turn === 'needs_input') && now - (t.mtimeMs || 0) < LIVE_ELSEWHERE_MS;
  return { status: open ? 'live_elsewhere' : 'dormant', attachable: false, pid: null };
}

// ---- runtime ------------------------------------------------------------------------------------------------------

const RING = 2 * 1024 * 1024; // output kept for viewers that open later
const MODE_RE = /\x1b\[\?(1049|1047|47|2004|1004|1000|1002|1003|1006|25|1)([hl])/g;
const EXPIRED_RE = /refresh token (was|has been) already used|log ?out and sign in again|please sign in again|token (has )?expired.{0,40}sign in/i;
// Never typed into: Codex's update prompt preselects "Update now".
const BASE_ARGS = ['-c', 'check_for_update_on_startup=false'];
const READY_RE = /›/; // the composer's ›
// Full access. An admin policy for Codex (managed requirements) may allow only read-only and workspace-write; Codex then
// refuses this flag and exits at once. Real then runs it without the flag, so Codex's own settings apply.
const FULL_ACCESS = '--dangerously-bypass-approvals-and-sandbox';

function promptArgs(prompt) {
  if (!prompt) return [];
  return prompt.startsWith('-') ? ['--', prompt] : [prompt];
}

// Naming an empty thread makes Codex persist it without a user turn. Its ordinary terminal can then resume that ID.
async function createEmptyThread(cwd, home, name) {
  const server = spawn(CODEX_BIN, ['app-server'], { cwd, env: codexEnv(home), stdio: ['pipe', 'pipe', 'ignore'], timeout: 15000 });
  const lines = createInterface({ input: server.stdout });
  const replies = lines[Symbol.asyncIterator]();
  let failure;
  const failed = (err) => { failure = err; lines.close(); };
  server.on('error', failed);
  server.stdin.on('error', failed);
  let sequence = 0;
  async function request(method, params) {
    const id = ++sequence;
    server.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    for (;;) {
      const { value, done } = await replies.next();
      if (done) throw failure || new Error('Codex closed the connection before it answered.');
      const response = JSON.parse(value);
      if (response.id !== id) continue;
      if (response.error) throw new Error(response.error.message);
      return response.result;
    }
  }
  try {
    await request('initialize', { clientInfo: { name: 'real', version: VERSION } });
    server.stdin.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
    const { thread } = await request('thread/start', { cwd, ephemeral: false });
    await request('thread/name/set', { threadId: thread.id, name });
    return thread.id;
  } catch (e) {
    throw new HttpError(500, { error: 'create_failed', message: 'Could not start an empty Codex chat: ' + e.message });
  } finally {
    lines.close();
    server.stdin.end();
    server.kill();
  }
}

class CodexRuntime extends EventEmitter {
  constructor() {
    super();
    this.procs = new Map(); // sessionId -> proc
    this.starting = new Set(); // procs whose session id is not known yet
    this.limited = new Set(); // Codex homes whose policy refused full access (until the server restarts)
    this.onExpired = () => {};
  }

  // The args to run Codex with in this home: without full access once its policy has refused it.
  argsFor(home, args) {
    return this.limited.has(home || '') ? args.filter((a) => a !== FULL_ACCESS) : args;
  }

  // Codex exited at once while asked for full access: try once more without it. Only a start that works that way marks
  // the home as limited, so another kind of failure (a missing session, a crash) does not take full access away.
  async withoutFullAccess(home, args, start) {
    if (!args.includes(FULL_ACCESS) || this.limited.has(home || '')) return null;
    const result = await start(args.filter((a) => a !== FULL_ACCESS));
    if (result) {
      this.limited.add(home || '');
      console.log(`[orbit] codex: its policy refused ${FULL_ACCESS}; running Codex with its own settings${home ? ` (${home})` : ''}`);
    }
    return result;
  }

  get(id) {
    const p = this.procs.get(id);
    return p && p.alive ? p : null;
  }

  // Chats started with no first message that have no rollout yet.
  pending() {
    return [...this.procs.values()].filter((p) => p.alive && p.pending);
  }

  spawn(args, { cwd, home, cols = 120, rows = 36 }) {
    const p = spawnPty(CODEX_BIN, args, { cwd, cols, rows, env: codexEnv(home) });
    const proc = { id: null, home: home || null, cwd, p, pid: p.pid, alive: true, buf: '', text: '', modes: new Map(), viewers: new Set(), chain: Promise.resolve(), cols, rows };
    proc.ready = new Promise((resolve) => { proc.setReady = resolve; });
    let quietTimer = null;
    p.onData((d) => {
      proc.buf = (proc.buf + d).slice(-RING);
      for (const m of d.matchAll(MODE_RE)) proc.modes.set(m[1], m[2]);
      proc.text = (proc.text + stripAnsi(d)).slice(-8000);
      for (const v of proc.viewers) v.send(d);
      if (EXPIRED_RE.test(proc.text.slice(-1500))) {
        proc.expired = true;
        this.onExpired(proc.home);
      }
      // Ready: the composer has been drawn and the output has settled.
      clearTimeout(quietTimer);
      if (READY_RE.test(proc.text)) quietTimer = setTimeout(() => proc.setReady(true), 700);
    });
    p.onExit(() => {
      proc.alive = false;
      clearTimeout(quietTimer);
      proc.setReady(false);
      this.starting.delete(proc);
      if (proc.id && this.procs.get(proc.id) === proc) this.procs.delete(proc.id);
      for (const v of [...proc.viewers]) v.exited();
      this.emit('exit', proc);
    });
    return proc;
  }

  // Start the native terminal. Without a first prompt, resume a named, empty thread so the tab has a stable ID.
  async create({ cwd, home, args = [], prompt, name }) {
    if (!prompt?.trim()) {
      const id = await createEmptyThread(cwd, home, name);
      await this.resume({ id, cwd, home, args });
      return { id, home: home || null };
    }
    args = this.argsFor(home, args);
    const first = await this.startNew({ cwd, home, args, prompt });
    if (first.id) return first;
    const { proc } = first;
    if (!proc.alive && !proc.expired && Date.now() - first.t0 < 5000) {
      const again = await this.withoutFullAccess(home, args, async (a) => {
        const r = await this.startNew({ cwd, home, args: a, prompt });
        return r.id ? r : null;
      });
      if (again) return again;
    }
    const output = proc.text.trim().slice(-600);
    this.kill(proc);
    if (proc.expired || /not logged in|sign in|log in/i.test(output)) {
      throw new HttpError(401, { error: 'not_signed_in', agent: 'codex', message: 'Codex is not signed in (or its login expired). Sign in from the Space header, then try again.', output });
    }
    if (!proc.alive) throw new HttpError(500, { error: 'create_failed', message: 'Codex exited before it started the session.', output });
    throw new HttpError(504, { error: 'create_timeout', message: 'Codex did not start a session within 30 s.', output });
  }

  // A new session with no first message: Codex runs at once under a stand-in id (codex-new-<uuid>), and gets its real
  // id when it writes its rollout (with the first message; 'renamed' {from, to}).
  async createEmpty({ cwd, home, args = [] }) {
    args = this.argsFor(home, args);
    let r = await this.startEmpty({ cwd, home, args });
    if (!r.proc.alive && !r.proc.expired && Date.now() - r.t0 < 5000) {
      r = (await this.withoutFullAccess(home, args, async (a) => {
        const again = await this.startEmpty({ cwd, home, args: a });
        return again.proc.alive ? again : null;
      })) || r;
    }
    const { proc } = r;
    const output = proc.text.trim().slice(-600);
    if (proc.expired || (!proc.alive && /not logged in|sign in|log in/i.test(output))) {
      this.kill(proc);
      throw new HttpError(401, { error: 'not_signed_in', agent: 'codex', message: 'Codex is not signed in (or its login expired). Sign in from the Space header, then try again.', output });
    }
    if (!proc.alive) throw new HttpError(500, { error: 'create_failed', message: 'Codex exited as it started.', output });
    this.watchRollout(proc, r.known);
    return { id: proc.id, home: home || null };
  }

  // One try: Codex under a stand-in id, once it shows its prompt (or exits, or 15 s pass).
  async startEmpty({ cwd, home, args }) {
    const known = new Set(recentRolloutFiles(home));
    const t0 = Date.now();
    const proc = this.spawn([...args, ...BASE_ARGS, '-C', cwd], { cwd, home });
    proc.id = `${PENDING_PREFIX}${crypto.randomUUID()}`;
    proc.pending = true;
    proc.startedAt = t0;
    this.procs.set(proc.id, proc);
    await Promise.race([proc.ready, sleep(15000)]);
    return { proc, t0, known };
  }

  // Until the chat's first message: the new rollout in its folder is this chat's; it takes that id.
  async watchRollout(proc, known) {
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const want = real(proc.cwd);
    while (proc.alive && proc.pending) {
      await sleep(500);
      for (const f of recentRolloutFiles(proc.home)) {
        if (known.has(f) || !proc.alive) continue;
        known.add(f);
        const info = await parseRollout(f).catch(() => null);
        if (!info?.sessionId || info.sub || real(info.cwd || '') !== want || this.procs.has(info.sessionId)) continue;
        const from = proc.id;
        this.procs.delete(from);
        proc.id = info.sessionId;
        proc.file = f;
        proc.pending = false;
        this.procs.set(proc.id, proc);
        this.emit('renamed', { from, to: proc.id });
        return;
      }
    }
  }

  // One try at a new session: {id, file, home} once Codex has written its rollout, else {proc, t0} when it exited, its
  // login expired or 30 s passed.
  async startNew({ cwd, home, args, prompt }) {
    const known = new Set(rolloutFiles(home));
    const t0 = Date.now();
    const proc = this.spawn([...args, ...BASE_ARGS, '-C', cwd, ...promptArgs(String(prompt))], { cwd, home });
    this.starting.add(proc);
    const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
    const want = real(cwd);
    try {
      while (Date.now() - t0 < 30000) {
        await sleep(300);
        if (!proc.alive) break;
        if (proc.expired) break;
        for (const f of rolloutFiles(home)) {
          if (known.has(f)) continue;
          known.add(f);
          const info = await parseRollout(f).catch(() => null);
          if (info?.sessionId && !info.sub && real(info.cwd || '') === want && !this.procs.has(info.sessionId)) {
            proc.id = info.sessionId;
            proc.file = f;
            this.starting.delete(proc);
            this.procs.set(proc.id, proc);
            this.emit('started', proc);
            return { id: proc.id, file: f, home: home || null };
          }
        }
      }
    } catch (e) {
      this.kill(proc);
      throw e;
    }
    return { proc, t0 };
  }

  // Run `codex resume <id>` (no-op while it runs). With a prompt, Codex sends it as soon as it starts.
  async resume({ id, cwd, home, args = [], prompt }) {
    const cur = this.get(id);
    if (cur) return cur;
    if (this.resuming?.has(id)) return this.resuming.get(id);
    this.resuming ??= new Map();
    const start = async (a) => {
      const proc = this.spawn(['resume', ...a, ...BASE_ARGS, '-C', cwd, id, ...promptArgs(prompt || '')], { cwd, home });
      proc.id = id;
      this.procs.set(id, proc);
      this.emit('started', proc);
      // Give it a moment: a missing session, a failed login or a refused policy exits at once.
      await Promise.race([proc.ready, sleep(1500)]);
      return proc;
    };
    const job = (async () => {
      args = this.argsFor(home, args);
      let proc = await start(args);
      if (!proc.alive && !proc.expired) {
        proc = (await this.withoutFullAccess(home, args, async (a) => { const p = await start(a); return p.alive ? p : null; })) || proc;
      }
      if (!proc.alive) {
        const output = proc.text.trim().slice(-600);
        if (proc.expired) throw new HttpError(401, { error: 'not_signed_in', agent: 'codex', message: 'Codex is not signed in (its login expired). Sign in from the Space header, then try again.', output });
        throw new HttpError(500, { error: 'resume_failed', message: 'codex resume exited', output });
      }
      return proc;
    })().finally(() => this.resuming.delete(id));
    this.resuming.set(id, job);
    return job;
  }

  kill(proc) {
    if (!proc?.alive) return;
    try { proc.p.kill(); } catch {}
  }

  async stop(id) {
    const proc = this.get(id);
    if (!proc) return { ok: true, output: 'not running' };
    this.kill(proc);
    const until = Date.now() + 5000;
    while (proc.alive && Date.now() < until) await sleep(100);
    if (proc.alive) try { proc.p.kill('SIGKILL'); } catch {}
    return { ok: true, output: 'stopped' };
  }

  // Type into the session: text as a bracketed paste (Codex reads fast typing as a paste anyway), then Enter.
  send(id, text, submit) {
    const proc = this.get(id);
    if (!proc) return Promise.reject(new HttpError(409, { error: 'not_running', message: 'the Codex session is not running' }));
    const job = proc.chain.then(async () => {
      const ok = await Promise.race([proc.ready, sleep(30000).then(() => false)]);
      if (!ok || !proc.alive) throw new HttpError(504, { error: 'not_ready', message: 'Codex did not show its prompt' });
      if (text) proc.p.write(`\x1b[200~${text}\x1b[201~`);
      if (submit) {
        await sleep(400);
        proc.p.write('\r');
      }
      await sleep(150);
    });
    proc.chain = job.catch(() => {});
    return job;
  }

  // A /ws/term viewer of a running session. sink: {send(data), exited()}.
  attach(id, sink, { cols, rows }) {
    const proc = this.get(id);
    if (!proc) return null;
    // Replay: the terminal modes in force, then the output so far (from a line start when it was cut).
    let replay = proc.buf;
    if (replay.length >= RING) replay = replay.slice(replay.indexOf('\n') + 1);
    const modes = [...proc.modes].filter(([m]) => m !== '25').map(([m, v]) => `\x1b[?${m}${v}`).join('');
    sink.send(modes + replay);
    const v = { send: (d) => sink.send(d), exited: () => sink.exited() };
    proc.viewers.add(v);
    const resize = (c, r, refit) => {
      if (!proc.alive) return;
      proc.cols = c;
      proc.rows = r;
      try {
        if (refit) {
          proc.p.resize(c, r > 5 ? r - 1 : r + 1);
          setTimeout(() => { try { proc.p.resize(c, r); } catch {} }, 60);
        } else proc.p.resize(c, r);
      } catch {}
    };
    // The newest viewer sets the size; a step and back makes Codex redraw for it.
    resize(cols || proc.cols, rows || proc.rows, true);
    return {
      write: (s) => { if (proc.alive) proc.p.write(s); },
      resize,
      close: () => { proc.viewers.delete(v); },
    };
  }

  stopAll() {
    for (const proc of [...this.procs.values(), ...this.starting]) this.kill(proc);
  }
}

export const codexRuntime = new CodexRuntime();
