// Codex history is imported from bounded rollout reads. Live chats use the native TUI and app-server events.
import fs from 'node:fs';
import path from 'node:path';
import { CODEX_BIN, CODEX_DIR, HttpError, codexEnv, sleep } from './util.js';
import { PtyRuntime } from './pty.js';
import { CodexActivity, acquireBackend, terminalGateway, closeCodexBackends } from './codex-protocol.js';
import { modeArgs } from './permissions.js';
import { HEAD_MAX, indexPrefix, prunePrefixes, readRange, rolloutFiles, rolloutId, rolloutPrefix, rolloutSegment } from './rollouts.js';

const HEAD_MORE = 64 * 1024; // read after it, for the first prompt
const TAIL = 256 * 1024;

// Codex v7 ids share their first characters within a minute: the short id is the tail.
export const codexShort = (id) => String(id).replace(/-/g, '').slice(-8);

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
    // Activity is the conversation (messages, tool calls, events), not what Codex writes when it merely starts.
    if (o.timestamp && (o.type === 'response_item' || o.type === 'event_msg')) {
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

// One logical rollout, including the retained part of any previous segments.
export async function parseRollout(file, size, mtimeMs) {
  if (size === undefined) {
    const st = await fs.promises.stat(file);
    size = st.size;
    mtimeMs = st.mtimeMs;
  }
  const prefix = rolloutPrefix(file);
  size += prefix?.size || 0;
  const acc = { firstPrompt: null, lastPrompt: null, lastReply: null, lastActive: 0, userCount: 0, turn: null };
  let meta = null;
  const fh = await fs.promises.open(file, 'r');
  const read = (start, len) => readRange(fh, start, len, prefix);
  try {
    const head = await read(0, Math.min(size, HEAD_MAX));
    const nl = head.indexOf(10);
    const metaEnd = nl < 0 ? head.length : nl + 1;
    try { meta = JSON.parse(head.subarray(0, nl < 0 ? head.length : nl).toString('utf8')); } catch {}
    // Read overlapping head and tail windows once, so a long result cannot hide the only prompt.
    if (size <= metaEnd + HEAD_MORE + TAIL) {
      absorb((await read(metaEnd, size - metaEnd)).toString('utf8').split('\n'), acc);
    } else {
      const first = (await read(metaEnd, HEAD_MORE)).toString('utf8').split('\n');
      first.pop();
      const early = { ...acc };
      absorb(first, early);
      const tail = (await read(size - TAIL, TAIL)).toString('utf8').split('\n');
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
    sessionId: m.id || rolloutId(file) || null,
    cwd: m.cwd || null,
    startedAt: Date.parse(m.timestamp || meta?.timestamp || '') || 0,
    // A branch (`codex fork`, thread/fork): the thread it was branched from.
    forkedFrom: typeof m.forked_from_id === 'string' ? m.forked_from_id : null,
    // …and whose file holds its beginning: without that thread the branch loses it.
    baseOf: m.history_base?.thread_id || null,
    // A sub-agent: the thread that started it.
    spawnedBy: source?.subagent?.thread_spawn?.parent_thread_id || null,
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

const cache = new Map(); // file -> {mtimeMs, size, prefix, info}
const names = new Map(); // home -> {mtimeMs, map: id -> thread name}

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
    const files = rolloutFiles(home || CODEX_DIR);
    for (const [id, group] of files) {
      const { file } = group;
      if (group.segment) await indexPrefix(id, group).catch(() => {});
      const managed = codexRuntime.get(id);
      if (managed && (managed.home || CODEX_DIR) === (home || CODEX_DIR)) {
        // A live thread can bind its new segment before it appears in the directory listing.
        if (group.segment >= rolloutSegment(managed.file)) managed.file = managed.info.file = file;
        seen.add(managed.file);
        continue;
      }
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      seen.add(file);
      const hit = cache.get(file);
      if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size || hit.prefix !== rolloutPrefix(file)) {
        todo.push({ file, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
    for (const t of todo) {
      try { cache.set(t.file, { mtimeMs: t.mtimeMs, size: t.size, prefix: rolloutPrefix(t.file), info: await parseRollout(t.file, t.size, t.mtimeMs) }); } catch {}
    }
    const index = threadNames(home);
    for (const { file } of files.values()) {
      const info = cache.get(file)?.info;
      if (!info?.sessionId || info.sub) continue;
      const prev = out.get(info.sessionId);
      if (prev && prev.lastActive >= info.lastActive) continue;
      out.set(info.sessionId, { ...info, name: index.get(info.sessionId) || null, file, home: home || null });
    }
  }
  prunePrefixes(seen);
  for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
  for (const proc of codexRuntime.procs.values()) if (proc.alive) out.set(proc.id, { ...proc.info, file: proc.file, home: proc.home });
  return out;
}

// What `codex delete` of this chat would touch besides it: the sub-agents under it (Codex deletes them with it) and the
// chats whose beginning is in its file or theirs (they would lose it).
export function codexFamily(id) {
  const all = [...cache.entries()].map(([file, { info }]) => ({ ...info, file })).filter((x) => x.sessionId);
  const family = new Set([id]);
  for (let n = 0; n !== family.size;) {
    n = family.size;
    for (const x of all) if (x.spawnedBy && family.has(x.spawnedBy)) family.add(x.sessionId);
  }
  return {
    subs: all.filter((x) => x.sessionId !== id && family.has(x.sessionId)).map((x) => ({ id: x.sessionId, file: x.file })),
    branches: all.filter((x) => !family.has(x.sessionId) && x.baseOf && family.has(x.baseOf)).map((x) => x.sessionId),
  };
}

// Rollout of one session, in a home (or in any of the given homes).
export function findRollout(id, homes = [null]) {
  for (const home of homes) {
    const f = rolloutFiles(home || CODEX_DIR).get(id)?.file;
    if (f) return { file: f, home: home || null };
  }
  return null;
}

// A file cannot prove whether an external process is still working.
export function codexStatus(t, proc) {
  return { status: proc?.alive ? proc.activity?.status || 'unknown' : proc?.stopped ? 'dormant' : 'unknown', attachable: !!proc?.alive, pid: proc?.alive ? proc.pid : null };
}

const EXPIRED_RE = /refresh token (was|has been) already used|log ?out and sign in again|please sign in again|token (has )?expired.{0,40}sign in/i;
const FULL_ACCESS = '--dangerously-bypass-approvals-and-sandbox';

// The Space brief comes as `-c developer_instructions=…` (agents.js withCodexBrief). A TUI on --remote does not pass
// config overrides to the app-server, so the gateway puts it into the thread's start, resume and fork.
function developerInstructionsOf(args) {
  const i = args.findIndex((a, k) => args[k - 1] === '-c' && /^developer_instructions=/.test(a));
  if (i < 0) return null;
  try { return JSON.parse(args[i].slice('developer_instructions='.length)); } catch { return null; }
}
const BASE_ARGS = ['-c', 'check_for_update_on_startup=false'];
const promptArgs = prompt => !prompt ? [] : prompt.startsWith('-') ? ['--', prompt] : [prompt];

// On a fork Codex can resolve a symlink in the Space root. Keep the path the Space knows if it is the same folder.
function threadFolder(reported, known) {
  if (!known || reported === known) return reported;
  try { if (fs.realpathSync(known) === fs.realpathSync(reported)) return known; } catch {}
  return reported;
}

class CodexRuntime extends PtyRuntime {
  constructor() {
    super({ bin: CODEX_BIN, env: codexEnv, ready: text => /›/.test(text), label: 'Codex' });
    this.limited = new Set();
    this.stopped = new Set();
    this.resuming = new Map();
    this.onExpired = () => {};
    this.on('exit', proc => {
      proc.gateway?.close();
      // A frontend may exit while its turn still runs. Interrupt only this thread, never the shared backend.
      const finish = proc.activity?.turnId ? proc.backend?.request('turn/interrupt', { threadId: proc.id, turnId: proc.activity.turnId }).catch(() => {}) : Promise.resolve();
      finish.finally(() => proc.backend?.release());
      if (proc.stopped && proc.id) this.stopped.add(proc.id);
    });
  }
  pending() { return [...this.procs.values()].filter(p => p.alive && p.pending); }
  onText(proc) {
    // There may be no viewer yet to answer the terminal's startup queries.
    if (!proc.viewers.size && proc.buf.endsWith('\x1b[6n')) proc.p.write('\x1b[1;1R');
    if (/Trust this folder\?/i.test(proc.text)) { proc.untrusted = true; proc.failStartup?.(); }
    if (EXPIRED_RE.test(proc.text.slice(-1500))) { proc.expired = true; this.onExpired(proc.home); }
  }
  async launch({ id, cwd, home, args = [], prompt, shared = null }) {
    // Remote resume retains the thread's permission policy; the native CLI rejects its full-access switch here.
    args = id || this.limited.has(home || '') ? args.filter(a => a !== FULL_ACCESS) : args;
    const attempt = async launchArgs => {
      const backend = await acquireBackend(home, cwd);
      let proc, gateway, timer;
      let resolveBound;
      const bound = new Promise(resolve => { resolveBound = resolve; });
      try {
        gateway = await terminalGateway(backend, { developerInstructions: developerInstructionsOf(launchArgs), shared }, (method, p, request) => {
          if (!proc?.alive) return;
          if (method === 'bound') {
            const old = proc.id;
            const pending = proc.pending;
            const existing = this.get(p.id);
            if (existing && existing !== proc) {
              // /resume selected a chat which already has a Real terminal: use that terminal.
              if (old) { this.procs.delete(old); this.emit('switched', { from: old, to: p.id, pending, reuse: true }); }
              this.kill(proc); resolveBound(existing); return;
            }
            const switched = old && old !== p.id;
            if (switched) this.procs.delete(old);
            const forkedFrom = request === 'thread/fork' ? p.forkedFromId || old : null;
            const knownFolder = switched && request === 'thread/resume' ? null : proc.info.cwd || cwd;
            proc.id = p.id;
            proc.file = p.path || (old === p.id ? proc.file : null);
            proc.activity = new CodexActivity(p);
            if (old !== p.id) proc.pending = request === 'thread/start' && (switched || !prompt) && !p.preview && !p.turns?.length;
            proc.info = {
              ...(switched ? { userCount: 0 } : proc.info),
              sessionId: p.id, cwd: threadFolder(p.cwd || cwd, knownFolder), name: p.name, file: proc.file, home: home || null,
              startedAt: (p.createdAt || Date.now() / 1000) * 1000,
              lastActive: (p.updatedAt || p.createdAt || Date.now() / 1000) * 1000,
              firstPrompt: p.preview || (!old && prompt) || null,
              forkedFrom: p.forkedFromId || forkedFrom,
            };
            this.stopped.delete(p.id);
            this.procs.set(p.id, proc); this.starting.delete(proc);
            if (switched) this.emit('switched', { from: old, to: p.id, pending, forkedFrom, branchedAt: proc.info.startedAt });
            this.emit('activity', proc);
            resolveBound(proc);
            return;
          }
          if (!proc.activity) return;
          if (method === 'prompt' && p.threadId === proc.id) {
            const text = (p.input || []).filter(i => i.type === 'text').map(i => i.text).join('\n').slice(0, 4000);
            proc.info.lastPrompt = text; proc.info.firstPrompt ||= text; proc.info.userCount = (proc.info.userCount || 0) + 1;
            proc.pending = false;
          }
          if (p?.threadId === proc.id && method === 'item/completed' && p.item?.type === 'agentMessage') proc.info.lastReply = (p.item.text || '').slice(-4000);
          const before = proc.activity.status;
          const notice = proc.activity.accept(method, p);
          if (method === 'turn/completed' && p?.threadId === proc.id) {
            const reply = p.turn?.items?.findLast(i => i.type === 'agentMessage')?.text;
            if (reply) proc.info.lastReply = reply.slice(-4000);
          }
          if (before !== proc.activity.status || notice) {
            proc.info.lastActive = Date.now();
            this.emit('activity', proc);
            if (notice) this.emit('notice', { ...notice, agentId: proc.id, prompt: proc.info.lastPrompt || null, reply: proc.info.lastReply || null });
          }
        }, () => { if (proc?.activity && proc.alive) { proc.activity.status = 'unknown'; this.emit('activity', proc); } });
        proc = this.spawn([...gateway.remote.args, ...(id ? ['resume'] : []), ...launchArgs, ...BASE_ARGS, '-C', cwd, ...(id ? [id] : []), ...promptArgs(prompt || '')], { cwd, home, env: gateway.remote.env });
        Object.assign(proc, { backend, gateway, failStartup: () => resolveBound(null), startedAt: Date.now(), info: { userCount: 0, lastPrompt: prompt?.slice(0, 4000) || null } });
        this.starting.add(proc);
        const outcome = await Promise.race([bound, proc.ready.then(ok => ok && !proc.expired ? bound : null), new Promise(resolve => { timer = setTimeout(() => resolve(null), 30000); })]);
        if (outcome && !outcome.expired) return outcome;
        const output = proc.text.trim().slice(-600);
        if (proc.untrusted) throw new HttpError(409, { error: 'untrusted', agent: 'codex', path: cwd, message: 'Trust this folder before opening it in Codex.' });
        if (proc.expired || /not logged in|sign in|log in/i.test(output)) throw new HttpError(401, { error: 'not_signed_in', agent: 'codex', message: 'Codex is not signed in. Sign in from the Space header, then try again.', output });
        throw new HttpError(500, { error: id ? 'resume_failed' : 'create_failed', message: 'Codex did not open the chat. ' + output, output });
      } catch (e) {
        // Close only here. Until onExit runs the PTY still looks alive, and closing ConPTY twice can crash Node.
        if (proc) this.kill(proc); else { gateway?.close(); backend.release(); }
        throw e;
      } finally { clearTimeout(timer); }
    };
    try { return await attempt(args); } catch (e) {
      const auto = modeArgs('codex', 'auto')[0];
      if (args.includes(auto) && /not allowed|policy|unexpected argument/i.test(e.body?.output || '')) {
        console.log(`[orbit] codex: ${auto} is not available here; it asks instead`);
        return attempt(args.flatMap(a => a === auto ? modeArgs('codex', 'ask') : [a]));
      }
      if (args.includes(FULL_ACCESS) && /not allowed|policy|sandbox mode/i.test(e.body?.output || '')) {
        const proc = await attempt(args.filter(a => a !== FULL_ACCESS)); this.limited.add(home || ''); console.log('[orbit] codex: its policy refused --dangerously-bypass-approvals-and-sandbox; running Codex with its own settings'); return proc;
      }
      throw e;
    }
  }
  async create(options) {
    const proc = await this.launch(options);
    if (!options.prompt?.trim() && options.name) {
      try {
        await proc.backend.request('thread/name/set', { threadId: proc.id, name: options.name });
        proc.pending = false;
      } catch (e) { this.kill(proc); throw e; }
    }
    return { id: proc.id, home: proc.home };
  }
  async createEmpty(options) { const proc = await this.launch(options); return { id: proc.id, home: proc.home }; }
  async resume(options) {
    if (this.get(options.id)) return this.get(options.id);
    if (!this.resuming.has(options.id)) this.resuming.set(options.id, this.launch(options).finally(() => this.resuming.delete(options.id)));
    return this.resuming.get(options.id);
  }
  async fork({ id, cwd, home, args = [], name, shared = null }) {
    const backend = await acquireBackend(home, cwd);
    try {
      const { thread } = await backend.request('thread/fork', { threadId: id, ...shared });
      if (name) await backend.request('thread/name/set', { threadId: thread.id, name });
      try { await this.resume({ id: thread.id, cwd, home, args, shared }); }
      finally { await backend.request('thread/unsubscribe', { threadId: thread.id }).catch(() => {}); }
      return { id: thread.id, home: home || null };
    } finally { backend.release(); }
  }
  async stop(id) {
    const proc = this.get(id);
    if (proc) {
      proc.stopped = true;
      if (proc.activity?.turnId) await proc.backend.request('turn/interrupt', { threadId: id, turnId: proc.activity.turnId }).catch(() => {});
    }
    return super.stop(id);
  }
  stopAll() { super.stopAll(); closeCodexBackends(); }
}
export const codexRuntime = new CodexRuntime();
