// The agent registry: merges `claude agents --json --all`, ~/.claude/sessions/*.json and transcripts, plus the Codex
// sessions (rollout files and the ones Real runs), maps cwd → Space/Project, applies state.json flags, and emits
// changes and notify events.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import path from 'node:path';
import { listAgents, readSessionFiles } from './claude.js';
import { SHARED_KINDS, accountDirs, claudeKeepDays, accountIdForDir } from './accounts.js';
import { readTranscript, scanTranscripts } from './transcripts.js';
import { codexRuntime, codexShort, codexStatus, parseRollout, scanCodex } from './codex.js';
import { antigravityRuntime, scanAntigravity } from './antigravity.js';
import { orbitElsewhere, orbitRuntime, scanOrbit } from './orbit-agent.js';
import { qwenElsewhere, qwenRuntime, scanQwen } from './qwen.js';
import { kimiElsewhere, kimiRuntime, scanKimi } from './kimi.js';
import { opencodeRuntime, scanOpenCode } from './opencode.js';
import { transcriptSummary } from './chat.js';
import { discoverProjects, getSpace, loadSpaces, locate, OTHER_SPACE, projectIdIn } from './spaces.js';
import { guessProject, updateTopics } from './topics.js';
import { HOME, ORBIT_HOME, REAL_ORBIT_HOME, SMOKE_TEST_HOMES, isUnder, pidAlive, saveState } from './util.js';

const DAY = 86400000;
// The installed app excludes its whole internal folder. A smoke server sees only its own test workspaces inside it.
const smokeWorkspaces = isUnder(ORBIT_HOME, SMOKE_TEST_HOMES) ? path.join(ORBIT_HOME, 'workspaces') : null;
const formerSmokeCache = path.join(HOME, '.cache', 'real', 'smoke');

// A /branch copy: every line copied into it names the session it came from.
const branchOf = (id, t) => (t?.forkedFrom && t.forkedFrom !== id ? t.forkedFrom : null);
export const GENERAL = '__general__'; // projectSet value for "no project" chosen by the user

// A digest of a message's beginning: tells whether a chat's last prompt is this message, without keeping its text.
export const requestMark = (text) => crypto.createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim().slice(0, 80)).digest('hex').slice(0, 16);

// Saved flags keep `pinned` as the time of pinning (older saves: true, no time).
const pinnedAtOf = (f) => (typeof f.pinned === 'number' ? f.pinned : null);

function bgStatus(status, state) {
  if (status === 'busy') return 'working';
  if (status === 'waiting' || (state === 'blocked' && status !== 'idle')) return 'needs_input';
  if (state === 'failed') return 'failed';
  return 'idle';
}

// Explicit names (custom-title/agent-name, `-n`) beat Claude's derived names and AI titles. A chat started without a
// name and without a message is listed by Claude under its id8: not a name, so the folder-id8 stand-in shows instead.
function pickName({ live, derived, t, cwd, short }) {
  if (live === short) live = null;
  return t?.name || (live && !derived ? live : null) || t?.aiTitle || live || `${path.basename(cwd || '') || 'session'}-${short}`;
}

// A chat's short id: Kimi's ids start with "session_", OpenCode's with "ses_" and the time (its random part ends them).
const agentShort = (kind, id) => (kind === 'kimi' ? id.replace(/^session_/, '').slice(0, 8) : kind === 'opencode' ? id.slice(-8) : id.slice(0, 8));

export class Registry extends EventEmitter {
  constructor({ config, state }) {
    super();
    this.config = config;
    this.state = state;
    this.live = new Map(); // configDir|'' -> last good `claude agents` list of that account
    this.agents = new Map(); // sessionId -> Agent (API shape)
    this.meta = new Map(); // sessionId -> internal details
    this.jobs = new Map(); // background job id -> {sessionId (it runs, or continues when woken), configDir}
    this.prev = new Map(); // sessionId -> {status, workingSince}
    this.snapshot = '';
    this.inflight = null;
    this.freshNext = false; // the next cycle runs `claude agents` even if its files did not change
    this.timer = null;
    this.lastScanMs = 0;
  }

  start(intervalMs = 2000) {
    const tick = async () => {
      try { await this.refresh(); } catch (e) { console.error('[orbit] refresh failed:', e.message); }
      this.timer = setTimeout(tick, intervalMs);
    };
    tick();
  }

  stop() {
    clearTimeout(this.timer);
  }

  // Coalesces concurrent calls; `force` waits for a cycle that starts after this call, and that cycle asks Claude
  // afresh instead of keeping a list whose files did not change (a forced refresh follows the user's own action).
  async refresh(force = false) {
    if (force) this.freshNext = true;
    if (this.inflight) {
      if (!force) return this.inflight;
      await this.inflight.catch(() => {});
      if (this.inflight) return this.inflight;
    }
    this.inflight = (async () => {
      const t0 = Date.now();
      const fresh = !!this.freshNext;
      this.freshNext = false;
      const dirs = accountDirs();
      const [lists, transcripts, codex, antigravity, qwen, kimi, opencode, orbit] = await Promise.all([
        Promise.all(dirs.map((d) => listAgents(d, { fresh }))), scanTranscripts(dirs), scanCodex(accountDirs('codex')), scanAntigravity(this.state.agents),
        scanQwen(), scanKimi(), scanOpenCode(), scanOrbit(),
      ]);
      const keep = new Map();
      dirs.forEach((d, i) => { const k = d || ''; keep.set(k, lists[i] || this.live.get(k) || []); });
      this.live = keep;
      this.build([...keep.values()].flat(), readSessionFiles(dirs), transcripts, codex, antigravity, qwen, kimi, opencode, orbit);
      this.lastScanMs = Date.now() - t0;
      this.updateTopicsInBackground();
    })().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  build(live, sessions, transcripts, codex = new Map(), antigravity = new Map(), qwen = new Map(), kimi = new Map(), opencode = new Map(), orbit = new Map()) {
    const claudeDays = claudeKeepDays();
    this.inputs = [live, sessions, transcripts, codex, antigravity, qwen, kimi, opencode, orbit];
    codex = new Map(codex);
    // Overlay current runtime state after asynchronous scans, so an old scan cannot roll back a protocol event.
    for (const proc of codexRuntime.procs.values()) if (proc.alive) codex.set(proc.id, { ...proc.info, file: proc.file, home: proc.home });
    const now = Date.now();
    const flags = this.state.agents;
    const agents = new Map();
    const meta = new Map();
    // A session known to two accounts' services counts where it runs: moved between accounts, the live one; resumed in
    // a second account while the first still runs it, the one at work (busy, then waiting for input), then the newest.
    // Later entries win, so the best goes last.
    const aliveCache = new Map();
    const isAlive = (pid) => {
      if (!pid) return false;
      if (!aliveCache.has(pid)) aliveCache.set(pid, pidAlive(pid));
      return aliveCache.get(pid);
    };
    const rank = (x) => [isAlive(x.pid) ? 1 : 0, x.status === 'busy' ? 2 : x.status === 'waiting' ? 1 : 0, x.startedAt || 0];
    const byRank = (x, y) => {
      const a = rank(x);
      const b = rank(y);
      return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    };
    const sessByld = new Map([...sessions].sort(byRank).map((s) => [s.sessionId, s]));
    live = [...live].sort(byRank);
    const excluded = (cwd) => !isUnder(cwd, smokeWorkspaces) &&
      (isUnder(cwd, REAL_ORBIT_HOME) || isUnder(cwd, ORBIT_HOME) || isUnder(cwd, formerSmokeCache));

    const add = (id, { cwd, name, status, attachable, pid, startedAt, kind, state, inAgentList, configDir, job, shell, t: tx }) => {
      if (excluded(cwd)) return;
      const t = tx || transcripts.get(id);
      const isCodex = kind === 'codex';
      const native = isCodex || kind === 'antigravity' || kind === 'qwen' || kind === 'kimi' || kind === 'opencode' || kind === 'orbit';
      const s = sessByld.get(id);
      const f = flags[id] || {};
      // The Space: the folder's, unless the user moved the chat to another one (Move to Space, from any folder).
      const folderLoc = locate(cwd);
      const moved = typeof f.spaceSet === 'string' && f.spaceSet !== folderLoc.spaceId && (f.spaceSet === OTHER_SPACE || !!getSpace(f.spaceSet));
      const loc = moved ? { spaceId: f.spaceSet, projectId: null } : folderLoc;
      const short = isCodex ? codexShort(id) : agentShort(kind, id);
      // The account whose service knows the session; plain transcripts belong to none (null).
      const known = kind !== 'transcript';
      const dir = known ? (configDir !== undefined ? configDir : s?.configDir ?? null) : f.sharedAccount || null;
      // Claude resumed interactively while its id belongs to a job that runs a branch of it names it after that job, and
      // writes the branch's name into its transcript: a branch's name is never this chat's, the one before it counts.
      const own = t?.prevName && branchNames.get(id)?.has(t.name) ? { ...t, name: t.prevName } : t;
      const displayName = native ? name : pickName({ live: name || s?.name, derived: s?.nameSource === 'derived', t: own, cwd, short });
      // projectId is the logical project: manual choice > the folder it runs in > inferred from files it touched.
      const runsIn = loc.projectId ? 'project' : 'root';
      let projectId = loc.projectId;
      let projectSource = loc.projectId ? 'folder' : null;
      // Only a project in this Space can override the folder. Keep the saved choice if a drive is offline.
      const space = loc.spaceId !== 'other' && (!projectId || typeof f.projectSet === 'string') && getSpace(loc.spaceId);
      const choice = space && typeof f.projectSet === 'string' && projectIdIn(space, f.projectSet);
      if (choice === GENERAL || (choice && discoverProjects(space).some(p => p.id === choice))) {
        projectId = choice === GENERAL ? null : choice;
        projectSource = 'manual';
      } else if (!projectId && space) {
        const g = guessProject(t?.file, space, discoverProjects(space).map((p) => p.id), displayName);
        if (g) { projectId = g.projectId; projectSource = 'inferred'; }
      }
      agents.set(id, {
        id,
        short,
        name: f.displayName || displayName,
        spaceId: loc.spaceId,
        spaceSource: moved ? 'manual' : 'folder',
        folderSpaceId: folderLoc.spaceId,
        projectId,
        runsIn,
        projectSource,
        cwd: cwd || null,
        // Claude's /branch marks the copied lines; a Branch… from Real (`--fork-session`, Codex's fork) is a flag.
        branchOf: f.branchOf || branchOf(id, t),
        // Where it branched (ms): its messages up to then are the first chat's; the chat view marks the spot.
        branchedAt: f.branchOf ? f.branchedAt || null : branchOf(id, t) ? t.branchedAt || null : null,
        parent: f.parent || null,
        status,
        attachable,
        // The id `claude attach` and `claude stop` take: the job's, which stays when the session id changes (/clear,
        // compaction, /branch); null for a plain transcript.
        job: attachable && !native ? job || short : null,
        pid: pid || null,
        // The last message, not when its process started: opening (resuming) a chat does not move it up. A chat with
        // no messages yet counts from its start.
        lastActive: t?.lastActive || startedAt || 0,
        lastPrompt: t?.lastPrompt || null,
        lastReply: t?.lastReply ? t.lastReply.slice(0, 300) : null,
        userCount: t?.userCount ?? 0,
        pinned: !!f.pinned,
        pinnedAt: pinnedAtOf(f),
        archived: !!f.archived,
        // when, and why: a rule of Tidy Up ('quiet', 'try', 'folder') or 'you'
        ...(f.archived && { archivedAt: f.archivedAt || null, archivedWhy: f.archivedWhy || 'you' }),
        // Claude Code deletes its chats this long after their last use; said for the pinned ones only
        ...(f.pinned && !native && t?.mtimeMs && { expiresAt: t.mtimeMs + claudeDays * DAY }),
        // Proactive sent it a message (Yes on a moment): when, until the user looks at it after that turn (seenProactive).
        proactiveAt: f.proactiveAt || null,
        account: SHARED_KINDS.has(kind) ? kind : known ? accountIdForDir(dir, isCodex ? 'codex' : 'claude') : null,
        configDir: dir,
        agentKind: native ? kind : 'claude',
        ...((kind === 'antigravity' ? antigravityRuntime : kind === 'kimi' ? kimiRuntime : null)?.get(id)?.pending && { pending: true }),
      });
      meta.set(id, { kind, state: state || null, shell: !!shell, inAgentList: !!inAgentList, transcript: t?.file || null, userCount: t?.userCount ?? 0 });
    };

    // Which session each background job runs: after /branch (or /clear) the job keeps its id (the first 8 characters
    // of the session it started with) and runs the new session, stopped or not (listAgents). That id then no longer
    // reaches the first session (heldBy). A running entry wins over a stopped one (later entries rank higher).
    const jobs = new Map();
    for (const e of live) if (e.kind !== 'interactive' && e.id && e.sessionId) jobs.set(e.id, { sessionId: e.sessionId, configDir: e.configDir ?? null });
    for (const s of sessions) if (s.kind === 'bg' && s.jobId && s.sessionId && isAlive(s.pid) && !jobs.has(s.jobId)) jobs.set(s.jobId, { sessionId: s.sessionId, configDir: s.configDir ?? null });
    this.jobs = jobs;
    // The names of each chat's branches.
    const branchNames = new Map();
    for (const b of transcripts.values()) {
      const from = branchOf(b.sessionId, b);
      if (!from || !b.name) continue;
      if (!branchNames.has(from)) branchNames.set(from, new Set());
      branchNames.get(from).add(b.name);
    }

    for (const e of live) {
      if (!e.sessionId) continue;
      const alive = !!e.pid && pidAlive(e.pid);
      if (e.kind === 'interactive') {
        if (!alive) continue; // falls through to the transcript pass
        add(e.sessionId, { ...e, status: 'live_elsewhere', attachable: false, kind: 'interactive', inAgentList: true });
      } else {
        // `claude agents` says busy while a shell the chat left (a dev server, a watcher) still runs after its turn; the
        // session file tells them apart: "shell". (`state` lags a turn behind, so it can't.)
        const file = sessByld.get(e.sessionId);
        const own = file && file.pid === e.pid ? file.status : null;
        const status = alive ? bgStatus(own === 'shell' ? 'shell' : e.status, e.state) : e.state === 'failed' ? 'failed' : 'dormant';
        add(e.sessionId, { ...e, shell: alive && own === 'shell', pid: alive ? e.pid : null, status, attachable: alive, kind: 'background', inAgentList: true, job: e.id });
      }
    }
    for (const s of sessions) {
      if (agents.has(s.sessionId) || !pidAlive(s.pid)) continue;
      if (s.kind === 'bg') {
        add(s.sessionId, { ...s, status: bgStatus(s.status, null), attachable: true, kind: 'background', job: s.jobId });
      } else {
        add(s.sessionId, { ...s, status: 'live_elsewhere', attachable: false, kind: 'interactive' });
      }
    }
    for (const t of transcripts.values()) {
      if (agents.has(t.sessionId)) continue;
      if (t.userCount < 2 && !t.name && !flags[t.sessionId]) continue; // a one-prompt run, unless it was given a name
      add(t.sessionId, { cwd: t.cwd, name: t.name, status: 'dormant', attachable: false, kind: 'transcript' });
    }
    // Codex: the name Real gave it > Codex's thread name > its first prompt (a branch's: the first one's).
    for (const t of codex.values()) {
      if (agents.has(t.sessionId)) continue;
      const proc = codexRuntime.get(t.sessionId);
      if (!proc && t.userCount < 1 && !flags[t.sessionId]) continue;
      const st = codexStatus(t, proc || (codexRuntime.stopped.has(t.sessionId) ? { stopped: true } : null));
      const first = (t.firstPrompt || (t.forkedFrom && codex.get(t.forkedFrom)?.firstPrompt) || '').replace(/\s+/g, ' ').trim();
      const name = flags[t.sessionId]?.name || t.name || (first ? (first.length > 48 ? first.slice(0, 47) + '…' : first) : `codex-${codexShort(t.sessionId)}`);
      add(t.sessionId, {
        cwd: t.cwd, name, ...st, startedAt: t.startedAt, kind: 'codex', configDir: t.home,
        t: { file: t.file, lastActive: t.lastActive, lastPrompt: t.lastPrompt, lastReply: t.lastReply, userCount: t.userCount, forkedFrom: t.forkedFrom, branchedAt: t.forkedFrom ? t.startedAt || null : null },
      });
    }
    // agy owns its history. Only conversations opened in Real have a known Space and working folder.
    const google = new Map();
    for (const id of antigravity.keys()) if (flags[id]?.antigravity) google.set(id, flags[id].antigravity);
    for (const [id, proc] of antigravityRuntime.procs) google.set(id, proc);
    for (const [id, session] of google) {
      if (agents.has(id)) continue;
      const proc = antigravityRuntime.get(id);
      const t = antigravity.get(id);
      const first = t?.firstPrompt?.replace(/\s+/g, ' ').trim();
      add(id, {
        cwd: session.cwd, startedAt: session.startedAt, kind: 'antigravity', configDir: null,
        name: flags[id]?.name || (first ? (first.length > 48 ? first.slice(0, 47) + '…' : first) : 'antigravity'),
        status: proc?.status || 'dormant', attachable: !!proc, pid: proc?.pid,
        t: t || {},
      });
    }
    // Qwen Code, Kimi Code, OpenCode and Orbit: every chat in their history, and the ones Real runs that have no message yet.
    // One open in another Qwen, Kimi or Orbit terminal shows as running there. OpenCode's terminals all share one service,
    // where a chat may be open in several at once, so its chats open here whatever else shows them.
    const nowhere = () => new Map();
    for (const [kind, history, runtime, elsewhere] of [['qwen', qwen, qwenRuntime, qwenElsewhere], ['kimi', kimi, kimiRuntime, kimiElsewhere], ['opencode', opencode, opencodeRuntime, nowhere], ['orbit', orbit, orbitRuntime, orbitElsewhere]]) {
      const open = history.size ? elsewhere() : new Map();
      const ids = new Set([...history.keys(), ...[...runtime.procs.values()].filter((p) => p.alive).map((p) => p.id)]);
      for (const id of ids) {
        if (agents.has(id)) continue;
        const proc = runtime.get(id);
        const t = history.get(id);
        if (!proc && !t?.userCount && !flags[id]) continue;
        const pid = !proc && open.get(id);
        const first = t?.firstPrompt?.replace(/\s+/g, ' ').trim();
        add(id, {
          cwd: t?.cwd || proc?.cwd, startedAt: t?.startedAt || proc?.startedAt, kind, configDir: null,
          name: flags[id]?.name || t?.name || (first ? (first.length > 48 ? first.slice(0, 47) + '…' : first) : `${kind}-${agentShort(kind, id)}`),
          status: proc ? proc.status : pid ? 'live_elsewhere' : 'dormant', attachable: !!proc, pid: proc?.pid || pid || null,
          t: t || {},
        });
      }
    }
    this.agents = agents;
    this.meta = meta;
    // A chat Proactive sent a message to: seen at work once, its turn can end (seenProactive).
    let worked = false;
    for (const a of agents.values()) {
      const f = flags[a.id];
      if (f?.proactiveAt && !f.proactiveWorked && a.status === 'working') worked = f.proactiveWorked = true;
    }
    if (worked) saveState(this.state);
    this.detectTransitions(now);
    const list = this.list();
    const snap = JSON.stringify(list);
    if (snap !== this.snapshot) {
      this.snapshot = snap;
      this.emit('agents', list);
    }
  }

  rebuild() {
    if (this.inputs) this.build(...this.inputs);
  }

  updateCodex(proc, switched = false) {
    const a = proc && this.agents.get(proc.id);
    // A resumed terminal has no turn events yet. Keep only the destination chat's own preview.
    if (a && !proc.info.userCount && a.userCount) {
      proc.info.lastPrompt ??= a.lastPrompt;
      proc.info.lastReply ??= a.lastReply;
      proc.info.userCount = a.userCount;
    }
    if (!a || switched) { if (this.inputs) this.build(...this.inputs); return; }
    Object.assign(a, codexStatus(null, proc), {
      lastActive: proc.info.lastActive || a.lastActive,
      lastPrompt: proc.info.lastPrompt || a.lastPrompt,
      lastReply: proc.info.lastReply?.slice(0, 300) || a.lastReply,
      userCount: proc.info.userCount ?? a.userCount,
    });
    const meta = this.meta.get(proc.id);
    if (meta && proc.file) meta.transcript = proc.file;
    const list = this.list();
    const snapshot = JSON.stringify(list);
    if (snapshot !== this.snapshot) { this.snapshot = snapshot; this.emit('agents', list); }
  }

  notifyNative(ev) {
    const a = this.agents.get(ev.agentId);
    if (!a || (ev.kind === 'done' && a.status !== 'idle')) return;
    this.emit('notify', { type: 'notify', ...ev, name: a.name, reply: ev.reply?.slice(0, 400) || null });
  }

  detectTransitions(now) {
    const first = this.prev.size === 0;
    const next = new Map();
    for (const a of this.agents.values()) {
      const p = this.prev.get(a.id);
      const workingSince = a.status === 'working' ? (p?.status === 'working' ? p.workingSince : now) : null;
      next.set(a.id, { status: a.status, workingSince });
      if (a.agentKind !== 'claude' || first || !p || p.status !== 'working') continue;
      if (a.status === 'needs_input') this.notify(a, 'needs_input', now - p.workingSince);
      else if (a.status === 'idle' || a.status === 'dormant') this.notify(a, 'done', now - p.workingSince);
    }
    this.prev = next;
  }

  // The scan may not have the turn's last lines yet: re-read the transcript so the event carries the real
  // prompt and the agent's last reply.
  async notify(a, kind, workedMs) {
    let prompt = a.lastPrompt || null;
    let reply = null;
    const file = this.meta.get(a.id)?.transcript;
    if (file) {
      try {
        await new Promise((r) => setTimeout(r, 300));
        // Each agent's own transcript format: Codex's rollout, Claude's JSONL, or the plain chat of the others.
        const t = a.agentKind === 'codex' ? await parseRollout(file) : a.agentKind === 'claude' ? await readTranscript(file) : await transcriptSummary(file, a.agentKind);
        prompt = t.lastPrompt || prompt;
        reply = t.lastReply || null;
      } catch { /* keep what the scan had */ }
    }
    this.emit('notify', { type: 'notify', agentId: a.id, kind, name: a.name, workedMs, prompt, reply: reply ? reply.slice(0, 400) : null });
  }

  // The chat whose background job has this chat's id (it started as this chat) and runs another session now, after
  // /branch or /clear in it; null when the id is free. While it does, `claude --resume <id> --bg` only starts a copy.
  // Returns {job, configDir, agent} (agent: that chat, if listed).
  heldBy(a) {
    if (a.agentKind !== 'claude' || a.attachable) return null;
    const j = this.jobs.get(a.short);
    return j && j.sessionId !== a.id ? { job: a.short, configDir: j.configDir, agent: this.agents.get(j.sessionId) || null } : null;
  }

  isListed(a, now = Date.now()) {
    if (a.attachable || a.status === 'live_elsewhere' || a.pinned) return true;
    return a.lastActive >= now - (this.config.activeDays || 21) * DAY;
  }

  // Agent[] sorted by lastActive desc. Archived agents are included (flagged); the UI groups them.
  list({ space, all } = {}) {
    const now = Date.now();
    const out = [];
    for (const a of this.agents.values()) {
      if (space && a.spaceId !== space) continue;
      if (!all && !this.isListed(a, now)) continue;
      out.push(a);
    }
    return out.sort((x, y) => y.lastActive - x.lastActive);
  }

  // Exact sessionId, else unique id8/prefix match.
  get(id) {
    if (!id) return null;
    if (this.agents.has(id)) return this.agents.get(id);
    const hits = [...this.agents.values()].filter((a) => a.id.startsWith(id) || a.short === id);
    return hits.length === 1 ? hits[0] : null;
  }

  // Name/id resolution used by the CLI-facing endpoints: exact name, id prefix, case-insensitive substring. sees: only
  // among the chats it lets through (lib/closed-spaces.js).
  resolve(q, sees = () => true) {
    if (!q) return { agent: null, matches: [] };
    if (this.agents.has(q) && sees(this.agents.get(q))) return { agent: this.agents.get(q), matches: [this.agents.get(q)] }; // any agent's full id (Kimi's is not hex)
    const all = [...this.agents.values()].filter(sees);
    const pick = (arr) => (arr.length === 1 ? { agent: arr[0], matches: arr } : arr.length > 1 ? { agent: null, matches: arr } : null);
    return (
      pick(all.filter((a) => a.name === q)) ||
      (/^[0-9a-f-]{4,}$/i.test(q) && pick(all.filter((a) => a.id.startsWith(q.toLowerCase()) || a.short === q.toLowerCase()))) ||
      pick(all.filter((a) => a.name.toLowerCase().includes(q.toLowerCase()))) ||
      { agent: null, matches: [] }
    );
  }

  // Count project references in the transcripts of Space-root chats; the next refresh picks the results up.
  updateTopicsInBackground() {
    const roots = loadSpaces().map((s) => s.root).filter(Boolean);
    if (!roots.length) return;
    const files = [];
    for (const a of this.agents.values()) {
      if (a.runsIn !== 'root' || a.spaceId === 'other') continue;
      const m = this.meta.get(a.id);
      if (m?.transcript) files.push(m.transcript);
    }
    updateTopics(files, roots).catch(() => {});
  }

  // One chat wrote to another (`orbit send` from inside a chat, or `orbit new` with a first message): who, to whom, the
  // first and the last time, never what. For the Map's teams. An older Real kept only the last time (a number).
  // `text` leaves only its `mark`, and `starts` when it began the chat's turn (lib/no-report.js). Writing back is the
  // report: it closes the request the other way.
  addLink(from, to, at = Date.now(), { text, starts } = {}) {
    if (!from || !to || from === to || !this.agents.has(from) || !this.agents.has(to)) return;
    if (!this.state.links) this.state.links = {};
    const key = `${from}>${to}`;
    const old = this.state.links[key];
    this.state.links[key] = { first: old ? old.first || null : at, last: at, ...(text && { mark: requestMark(text), ...(starts && { starts: true }) }) };
    const back = this.state.links[`${to}>${from}`];
    if (back?.mark) this.forget(back);
    saveState(this.state);
    this.emit('talk', { source: from, target: to, at });
  }

  forget(link) {
    delete link.mark;
    delete link.starts;
  }

  // Nothing more to tell a lead about: these requests (link keys), or all to one chat (its id: a person stopped it).
  closeRequests(what) {
    const keys = Array.isArray(what) ? what : Object.keys(this.state.links || {}).filter((k) => k.endsWith(`>${what}`));
    const open = keys.map((k) => this.state.links?.[k]).filter((l) => l?.mark);
    open.forEach((l) => this.forget(l));
    if (open.length) saveState(this.state);
  }

  // Whether `from` leads `to`, as on the Map (web/src/components/map/team.js): it made it, or wrote to it first.
  leads(from, to) {
    const flags = this.state.agents;
    if (flags[to]?.parent === from) return true;
    if (flags[from]?.parent === to) return false;
    const links = this.state.links || {};
    const there = links[`${from}>${to}`];
    const back = links[`${to}>${from}`];
    if (!back) return !!there;
    return !!there?.first && !!back.first && there.first < back.first;
  }

  // → [{ from, to, first, last }]; `first` is null when it is not known
  links() {
    return Object.entries(this.state.links || {}).map(([k, v]) => {
      const [from, to] = k.split('>');
      return { from, to, first: v?.first || null, last: v?.last || (typeof v === 'number' ? v : null) };
    });
  }

  // Proactive sent this chat a message: every window and the phone mark it (`proactiveAt`) while it works on it and
  // until the user looks at it.
  markProactive(id, at = Date.now()) {
    return this.setFlags(id, { proactiveAt: at, proactiveWorked: null });
  }

  // The user has the chat on screen. Once its turn is over the mark goes; not before it started (a Yes sends while the
  // user looks at the chat, and a chat waking up takes seconds), unless it never started working within 2 minutes.
  seenProactive(id, now = Date.now()) {
    const f = this.state.agents[id];
    const a = this.agents.get(id);
    if (!f?.proactiveAt || !a) return a || null;
    if (a.status === 'working' || (!f.proactiveWorked && now - f.proactiveAt < 120e3)) return a;
    return this.setFlags(id, { proactiveAt: null, proactiveWorked: null });
  }

  // An unsent Codex draft has no saved thread to keep its name or project for.
  dropFlags(id) {
    if (!this.state.agents[id]) return;
    delete this.state.agents[id];
    saveState(this.state);
  }

  // A chat got its real id: its flags, its messages with other chats and the chats it made follow it.
  moveFlags(from, to) {
    const cur = this.state.agents[from];
    const linked = Object.keys(this.state.links || {}).filter((k) => k.split('>').includes(from));
    if (!cur && !linked.length) return;
    delete this.state.agents[from];
    if (cur && to) this.state.agents[to] = { ...cur, ...(this.state.agents[to] || {}) };
    for (const k of linked) {
      if (to) this.state.links[k.split('>').map((id) => (id === from ? to : id)).join('>')] = this.state.links[k];
      delete this.state.links[k];
    }
    if (to) for (const f of Object.values(this.state.agents)) if (f.parent === from) f.parent = to;
    saveState(this.state);
  }

  setFlags(id, patch) {
    this.setFlagsMany([[id, patch]]);
    return this.agents.get(id);
  }

  // Flags of several chats ([[id, patch]…]) in one write and one update of the windows.
  setFlagsMany(list) {
    let listed = false;
    for (const [id, patch] of list) {
      const cur = { ...(this.state.agents[id] || {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        if (v === null || v === false) delete cur[k];
        else cur[k] = v;
      }
      if (Object.keys(cur).length) this.state.agents[id] = cur;
      else delete this.state.agents[id];
      const a = this.agents.get(id);
      if (!a) continue;
      listed = true;
      if (cur.displayName) a.name = cur.displayName;
      a.pinned = !!cur.pinned;
      a.pinnedAt = pinnedAtOf(cur);
      a.archived = !!cur.archived;
      if (cur.archived) Object.assign(a, { archivedAt: cur.archivedAt || null, archivedWhy: cur.archivedWhy || 'you' });
      else { delete a.archivedAt; delete a.archivedWhy; }
      a.parent = cur.parent || null;
      a.proactiveAt = cur.proactiveAt || null;
    }
    saveState(this.state);
    if (!listed) return;
    const agents = this.list();
    this.snapshot = JSON.stringify(agents);
    this.emit('agents', agents);
  }
}
