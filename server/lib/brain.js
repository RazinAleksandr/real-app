// The proactive brain (on hold: config "features": {"proactive": true}). It watches the chats of the Spaces and
// projects where it is switched on and now and then suggests one thing worth the user's attention; a click opens the
// right chat with a draft, never sends it. Five layers, only one of them calls a model:
//   1. detector (no model): signals from the chat list (a chat waiting for an answer, a failed chat, a finished turn);
//   2. judge (one haiku call per Space, `claude -p` with the Space's account and every hook off; `codex exec
//      --ephemeral` when the Space only has Codex), run after the signals settle, at most one per Space at a time;
//   3. gate (no model): level, quiet hours, a daily cap and a gap, repeats within 3 days, the account's 5-hour window,
//      and what the user's reactions taught it (a Beta per kind of suggestion);
//   4. delivery: an event the server broadcasts (Real.app posts a macOS notification) and a phone push;
//   5. memory: ORBIT_HOME/brain/ (suggestions with their outcomes, learning, the user's words about noise, a log of
//      every decision with its reason).
// It only reads: no chat is started, resumed or typed into by the brain.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { HttpError, ORBIT_HOME, readJson, writeJsonAtomic } from './util.js';

export const LEVELS = ['off', 'light', 'medium'];
// What each level lets through. Numbers are the ones from the research (CHI 2025: a moderate assistant preferred by
// 90 %, a frequent one by 47 %); the week of dogfooding will tune them.
export const LEVEL_RULES = {
  light: { kinds: ['owed', 'unfinished'], perDay: 2, gapMs: 4 * 3600e3 },
  medium: { kinds: ['owed', 'unfinished', 'next_step', 'idea'], perDay: 3, gapMs: 2 * 3600e3 },
};
export const KINDS = ['owed', 'unfinished', 'next_step', 'idea'];
const TTL_MS = 3 * 86400e3; // a suggestion not delivered by then, or delivered and not opened, is stale
const DISMISS_QUIET_MS = 14 * 86400e3; // the same suggestion does not come back for two weeks after "no"
const OWED_AFTER_MS = 15 * 60e3; // a chat that waits for an answer this long is a signal
const DONE_MIN_WORK_MS = 2 * 60e3; // a finished turn counts only after real work
const DEBOUNCE_MS = 3 * 60e3; // the judge runs once the signals of a Space settle…
const MAX_WAIT_MS = 30 * 60e3; // …but no later than this after the first one
const MIN_JUDGE_GAP_MS = 20 * 60e3; // and not more often than this per Space
const BUDGET_PCT = 80; // above this share of the 5-hour window the brain stays silent
const QUIET = { from: 22, to: 9 }; // local hours: deliver nothing, keep it for the morning
const HALF_LIFE_DAYS = 21; // what the reactions taught fades with this half-life
const PRIOR = { a: 3, b: 3 };
const LEARNED_FLOOR = 0.2; // a kind whose sampled usefulness is below this is not shown this time

// ------------------------------------------------------------------ levels

// The level that applies to a chat of this project: the project's own, else its Space's, else off.
export function levelOf(levels, spaceId, projectId) {
  if (!spaceId) return 'off';
  const own = projectId ? levels?.projects?.[`${spaceId}/${projectId}`] : undefined;
  const lv = own || levels?.spaces?.[spaceId] || 'off';
  return LEVELS.includes(lv) ? lv : 'off';
}

export function spaceIsOn(levels, spaceId) {
  if (levels?.spaces?.[spaceId] && levels.spaces[spaceId] !== 'off') return true;
  return Object.entries(levels?.projects || {}).some(([k, v]) => k.startsWith(`${spaceId}/`) && v !== 'off');
}

// ------------------------------------------------------------------ 1. detector

// Signals from the chat list, no model. `done` holds the finished turns the registry reported (agentId → {at, workedMs}).
// A signal key names the event, so the same state of a chat is a signal once.
export function detect(agents, { levels, now = Date.now(), done = new Map() } = {}) {
  const out = [];
  for (const a of agents) {
    if (a.archived || levelOf(levels, a.spaceId, a.projectId) === 'off') continue;
    const base = { agentId: a.id, spaceId: a.spaceId, projectId: a.projectId || null, name: a.name };
    if (a.status === 'needs_input' && now - (a.lastActive || now) >= OWED_AFTER_MS) {
      out.push({ ...base, signal: 'waiting', key: `waiting:${a.id}:${a.lastActive}` });
    }
    if (a.status === 'failed') out.push({ ...base, signal: 'failed', key: `failed:${a.id}:${a.lastActive}` });
    const d = done.get(a.id);
    if (d && d.workedMs >= DONE_MIN_WORK_MS && a.status !== 'working') {
      out.push({ ...base, signal: 'finished', key: `finished:${a.id}:${d.at}` });
    }
  }
  return out;
}

// ------------------------------------------------------------------ 3. gate

const localHour = (t) => new Date(t).getHours();
export function inQuietHours(t, quiet = QUIET) {
  const h = localHour(t);
  return quiet.from > quiet.to ? h >= quiet.from || h < quiet.to : h >= quiet.from && h < quiet.to;
}
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// One decision for one suggestion: {decision: 'deliver'|'defer'|'drop', reason}. `history` is every suggestion the
// brain kept; `agent` the target chat now (or null); `usedPct` the account's 5-hour window; `sample(kind)` a draw
// from what the reactions taught (1 = useful).
export function gate(s, { levels, history = [], agent = null, usedPct = null, now = Date.now(), sample = () => 1, quiet = QUIET } = {}) {
  const level = levelOf(levels, s.spaceId, s.projectId);
  if (level === 'off') return { decision: 'drop', reason: 'level_off' };
  const rules = LEVEL_RULES[level];
  if (!rules.kinds.includes(s.kind)) return { decision: 'drop', reason: `kind_not_in_${level}` };
  if (now - s.createdAt > TTL_MS) return { decision: 'drop', reason: 'expired' };
  if (s.agentId && !agent) return { decision: 'drop', reason: 'chat_gone' };
  if (agent && (agent.archived || agent.status === 'working')) return { decision: 'drop', reason: agent.archived ? 'chat_archived' : 'chat_working' };
  const others = history.filter((h) => h.id !== s.id && h.key === s.key);
  if (others.some((h) => h.status === 'dismissed' && now - (h.dismissedAt || h.createdAt) < DISMISS_QUIET_MS)) return { decision: 'drop', reason: 'dismissed_before' };
  if (others.some((h) => ['delivered', 'opened'].includes(h.status) && now - (h.deliveredAt || h.createdAt) < TTL_MS)) return { decision: 'drop', reason: 'repeat' };
  if (usedPct !== null && usedPct > BUDGET_PCT) return { decision: 'drop', reason: `budget_${Math.round(usedPct)}pct` };
  if (sample(s.kind) < LEARNED_FLOOR) return { decision: 'drop', reason: 'learned_not_useful' };
  if (inQuietHours(now, quiet)) return { decision: 'defer', reason: 'quiet_hours' };
  const delivered = history.filter((h) => h.spaceId === s.spaceId && h.deliveredAt);
  if (delivered.filter((h) => sameDay(h.deliveredAt, now)).length >= rules.perDay) return { decision: 'defer', reason: 'daily_cap' };
  const last = Math.max(0, ...delivered.map((h) => h.deliveredAt));
  if (now - last < rules.gapMs) return { decision: 'defer', reason: 'gap' };
  return { decision: 'deliver', reason: 'ok' };
}

// ------------------------------------------------------------------ 5. learning

// Beta(a, b) per Space and kind: a = useful, b = not. Opened or rated 4–5 counts as useful; dismissed, ignored or rated
// 0–1 as not; 2–3 as half of each. Counts fade toward the prior with a 3-week half-life.
export function decayed(entry, now = Date.now()) {
  if (!entry) return { ...PRIOR, at: now };
  const days = Math.max(0, (now - (entry.at || now)) / 86400e3);
  const f = 0.5 ** (days / HALF_LIFE_DAYS);
  return { a: PRIOR.a + (entry.a - PRIOR.a) * f, b: PRIOR.b + (entry.b - PRIOR.b) * f, at: now };
}

export function reward(outcome, rating) {
  if (rating !== undefined && rating !== null) return rating >= 4 ? 1 : rating <= 1 ? 0 : 0.5;
  if (outcome === 'opened') return 1;
  if (outcome === 'dismissed' || outcome === 'ignored') return 0;
  // The notification swiped away unopened: a weak "not now", not a "no".
  if (outcome === 'closed') return 0.25;
  return null;
}

export function learn(entry, r, now = Date.now()) {
  const e = decayed(entry, now);
  return { a: e.a + r, b: e.b + (1 - r), at: now };
}

// A draw from Beta(a, b) (Marsaglia–Tsang gammas). `rand` for tests.
export function sampleBeta(a, b, rand = Math.random) {
  const gamma = (k) => {
    if (k < 1) return gamma(k + 1) * rand() ** (1 / k);
    const d = k - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x;
      let v;
      do {
        const u1 = rand() || 1e-12;
        const u2 = rand();
        x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = rand();
      if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const x = gamma(a);
  const y = gamma(b);
  return x / (x + y);
}

// ------------------------------------------------------------------ 2. the judge's prompt and answer

export const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: KINDS },
          chat: { type: ['string', 'null'], description: 'id8 of the target chat; null for kind "idea" (a new chat)' },
          project: { type: ['string', 'null'], description: 'project id of the target; null = the Space\'s General' },
          title: { type: 'string', description: 'notification title, at most 60 characters, in the user\'s language' },
          body: { type: 'string', description: 'why now, at most 140 characters, in the user\'s language' },
          evidence: { type: 'string', description: 'an exact quote from the digest that justifies it' },
          draft: { type: 'string', description: 'the text the user would type to the agent; for "owed" it restates the question and never answers it' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
        required: ['kind', 'chat', 'project', 'title', 'body', 'evidence', 'draft', 'confidence'],
      },
    },
    silent_reason: { type: 'string', description: 'why nothing (else) is worth interrupting for, one sentence' },
  },
  required: ['suggestions', 'silent_reason'],
};

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const ago = (ms) => (ms < 3600e3 ? `${Math.round(ms / 60e3)} min` : ms < 86400e3 ? `${(ms / 3600e3).toFixed(1)} h` : `${(ms / 86400e3).toFixed(1)} d`);

// The digest of one Space for the judge. `chats`: [{agent, messages: [{role, text}]}]; `facts`: [{projectId, branch,
// dirty, commits: [subject]}]; `notes`: [{title, text, projectId}]; `recent`: the brain's own recent suggestions.
export function buildPrompt({ space, chats, signals, facts = [], notes = [], recent = [], profile = '', now = Date.now() }) {
  const lines = [];
  for (const { agent: a, messages } of chats) {
    const flags = [a.status, a.branchOf ? `continues ${String(a.branchOf).slice(0, 8)}` : null].filter(Boolean).join(', ');
    lines.push(`### chat ${a.short || a.id.slice(0, 8)} | ${clip(a.name, 60)} | project: ${a.projectId || 'General'} | ${flags} | last active ${ago(now - (a.lastActive || now))} ago`);
    const users = messages.filter((m) => m.role === 'user' && m.text).slice(-3);
    for (const m of users) lines.push(`- user: ${clip(m.text, 300)}`);
    const reply = [...messages].reverse().find((m) => m.role === 'assistant' && m.text);
    if (reply) lines.push(`- agent's last reply (end): ${clip(reply.text.slice(-900), 900)}`);
    lines.push('');
  }
  const factLines = facts.map((f) => `- ${f.projectId || 'General'}: branch ${f.branch || '?'}, ${f.dirty} uncommitted file(s); commits this week: ${f.commits.length ? f.commits.map((c) => clip(c, 80)).join(' · ') : 'none'}`);
  const noteLines = notes.map((n) => `- [${n.projectId || 'General'}] ${clip(n.title || '', 60)}: ${clip(n.text, 200)}`);
  const recentLines = recent.map((r) => `- ${new Date(r.createdAt).toISOString().slice(0, 16)} ${r.kind} "${clip(r.title, 60)}" → ${r.status}${r.rating !== undefined ? `, rated ${r.rating}` : ''}`);
  const sigLines = signals.map((s) => `- ${s.signal}: chat ${s.agentId.slice(0, 8)} (${clip(s.name, 50)})`);
  return [
    'You are the proactive layer of Real, an app where one person works with coding agents only through chats (Space → Project → Chat).',
    `Below is everything recent in the Space "${space.title}". Now is ${new Date(now).toString()}.`,
    'Decide whether anything is worth interrupting the person for. Each suggestion becomes a notification; a click opens the target chat with your draft typed in, and the person decides whether to send it.',
    '',
    'Rules:',
    '- Zero suggestions is a good and common answer. Interrupt only when the value clearly beats the cost of breaking focus. At most 3.',
    '- Ground each suggestion in the digest: quote the exact words. Check the facts (commits, later chats, continuations, your own recent suggestions) for signs it is already done, in progress or already suggested; if so, drop it.',
    '- A chat that is working, or idle and active in the last hour, is being handled: do not suggest its own work. A chat in needs_input waits for the person: that is not handled, and a "waiting" signal means it has waited 15 minutes or more.',
    '- Kinds: "owed" = the person owes a decision, an answer or a manual check that blocks a chat (the draft is the start of the person\'s reply to the agent with the answer left as "…", e.g. "Checked the screenshot drop in the test build: …"; never answer or decide for them). "unfinished" = an agent stopped before done (a failing check, not verified, cut off by a limit or an error). "next_step" = the obvious next step after finished work. "idea" = a new experiment or improvement grounded in a project, for a new chat (chat = null).',
    '- Drafts are in the person\'s language, short and self-contained, as the person would write them. Never ask for an irreversible or outward action (push to main, release, deploy, delete, send, publish, pay): ask the agent to prepare it and stop for confirmation.',
    '- confidence = the probability the person rates it 4–5 out of 5.',
    profile ? `\nWhat the person said about earlier suggestions (follow it):\n${profile}` : '',
    '',
    'NEW SIGNALS',
    ...(sigLines.length ? sigLines : ['- none (a periodic look)']),
    '',
    'CHATS',
    ...lines,
    'PROJECT FACTS',
    ...(factLines.length ? factLines : ['- none']),
    '',
    'JOURNAL NOTES',
    ...(noteLines.length ? noteLines : ['- none']),
    '',
    'YOUR RECENT SUGGESTIONS',
    ...(recentLines.length ? recentLines : ['- none']),
  ].join('\n');
}

// The judge's answer → suggestions bound to known chats and projects. Unknown chats are dropped; an "idea" never
// targets a chat.
export function bindSuggestions(out, { space, chats, projectIds, now = Date.now(), model = null }) {
  const byShort = new Map(chats.map(({ agent: a }) => [(a.short || a.id.slice(0, 8)).toLowerCase(), a]));
  const res = [];
  for (const x of Array.isArray(out?.suggestions) ? out.suggestions.slice(0, 3) : []) {
    if (!KINDS.includes(x.kind)) continue;
    const agent = x.kind === 'idea' ? null : byShort.get(String(x.chat || '').slice(0, 8).toLowerCase());
    if (x.kind !== 'idea' && !agent) continue;
    const projectId = agent ? agent.projectId || null : projectIds.includes(x.project) ? x.project : null;
    const title = clip(x.title, 80);
    const draft = String(x.draft || '').trim();
    if (!title || !draft) continue;
    res.push({
      id: crypto.randomUUID(),
      spaceId: space.id,
      projectId,
      agentId: agent ? agent.id : null,
      kind: x.kind,
      title,
      body: clip(x.body, 200),
      evidence: clip(x.evidence, 400),
      draft: draft.slice(0, 2000),
      confidence: Math.max(0, Math.min(1, Number(x.confidence) || 0)),
      key: agent ? `${x.kind}:${agent.id}` : `${x.kind}:${space.id}/${projectId || ''}:${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`,
      createdAt: now,
      status: 'pending',
      model,
    });
  }
  return res;
}

// ------------------------------------------------------------------ the brain

export class Brain extends EventEmitter {
  // deps: registry (list(), get(id), on('agents'|'notify')), state + saveState (levels live in state.proactive),
  // judge({space, prompt}) → {out, model, costUsd, ms} | {skip: reason}, usedPct(space) → number|null,
  // context(space, agents) → {chats, facts, notes}, now(), home (ORBIT_HOME), random.
  constructor({ registry, state, saveState, judge, usedPct = async () => null, context, now = () => Date.now(), home = ORBIT_HOME, random = Math.random, enabled = () => true }) {
    super();
    Object.assign(this, { registry, state, saveState, judge, usedPct, context, now, random, enabled });
    this.dir = path.join(home, 'brain');
    this.file = path.join(this.dir, 'suggestions.json');
    this.learnFile = path.join(this.dir, 'learning.json');
    this.logFile = path.join(this.dir, 'log.jsonl');
    this.suggestions = readJson(this.file, []);
    if (!Array.isArray(this.suggestions)) this.suggestions = [];
    this.learning = readJson(this.learnFile, {});
    this.seen = new Set(); // signal keys already handled
    this.done = new Map(); // agentId → {at, workedMs}: finished turns from the registry
    this.pending = new Map(); // spaceId → {signals, first, timer}
    this.running = new Map(); // spaceId → promise of the judge
    this.lastJudge = new Map(); // spaceId → time
    this.state.proactive ||= { spaces: {}, projects: {} };
  }

  get levels() {
    return this.state.proactive;
  }

  setLevel({ spaceId, projectId = null, level }) {
    if (!spaceId || typeof spaceId !== 'string') throw new HttpError(400, { error: 'bad_space', message: 'Choose a Space.' });
    if (!LEVELS.includes(level)) throw new HttpError(400, { error: 'bad_level', message: `Level is one of ${LEVELS.join(', ')}.` });
    const lv = this.levels;
    if (projectId) lv.projects[`${spaceId}/${projectId}`] = level;
    else lv.spaces[spaceId] = level;
    this.saveState(this.state);
    this.log({ type: 'level', spaceId, projectId, level });
    this.emit('levels', lv);
    return lv;
  }

  // ---- events from the registry

  start(intervalMs = 60e3) {
    this.onAgents = () => this.tick();
    this.onNotify = (ev) => {
      if (ev.kind === 'done') this.done.set(ev.agentId, { at: this.now(), workedMs: ev.workedMs || 0 });
    };
    this.registry.on('agents', this.onAgents);
    this.registry.on('notify', this.onNotify);
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.timer.unref?.();
    return this;
  }

  stop() {
    if (this.onAgents) this.registry.off('agents', this.onAgents);
    if (this.onNotify) this.registry.off('notify', this.onNotify);
    clearInterval(this.timer);
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }

  // New signals start (or extend) a Space's wait for the judge; waiting suggestions get another look at the gate.
  tick() {
    if (!this.enabled()) return;
    const now = this.now();
    const signals = detect(this.registry.list(), { levels: this.levels, now, done: this.done }).filter((s) => !this.seen.has(s.key));
    for (const s of signals) {
      this.seen.add(s.key);
      this.schedule(s.spaceId, [s]);
    }
    this.regate().catch((e) => console.error('[orbit] brain:', e.message));
  }

  schedule(spaceId, signals) {
    const now = this.now();
    let p = this.pending.get(spaceId);
    if (!p) {
      p = { signals: [], first: now, timer: null };
      this.pending.set(spaceId, p);
    }
    p.signals.push(...signals);
    clearTimeout(p.timer);
    const wait = Math.min(DEBOUNCE_MS, Math.max(0, p.first + MAX_WAIT_MS - now));
    p.timer = setTimeout(() => {
      this.pending.delete(spaceId);
      this.run(spaceId, { signals: p.signals }).catch((e) => console.error('[orbit] brain:', e.message));
    }, wait);
    p.timer.unref?.();
  }

  // ---- one judge run for a Space: digest → model → suggestions → gate

  async run(spaceId, { signals = [], force = false } = {}) {
    if (this.running.has(spaceId)) return this.running.get(spaceId);
    const p = this._run(spaceId, { signals, force }).finally(() => this.running.delete(spaceId));
    this.running.set(spaceId, p);
    return p;
  }

  async _run(spaceId, { signals, force }) {
    const now = this.now();
    if (!force && now - (this.lastJudge.get(spaceId) || 0) < MIN_JUDGE_GAP_MS) {
      // too soon after the last look: try again when the gap is over
      const left = MIN_JUDGE_GAP_MS - (now - this.lastJudge.get(spaceId));
      this.log({ type: 'skip', spaceId, reason: 'judge_gap', signals: signals.map((s) => s.key) });
      setTimeout(() => this.schedule(spaceId, signals), left).unref?.();
      return { skipped: 'judge_gap', suggestions: [] };
    }
    const agents = this.registry.list({ space: spaceId });
    const space = { id: spaceId, title: agents[0]?.spaceTitle || spaceId };
    const inScope = agents.filter((a) => !a.archived && levelOf(this.levels, spaceId, a.projectId) !== 'off');
    if (!force && !inScope.length) return { skipped: 'nothing_on', suggestions: [] };
    const used = await this.usedPct(spaceId).catch(() => null);
    if (used !== null && used > BUDGET_PCT) {
      this.log({ type: 'skip', spaceId, reason: `budget_${Math.round(used)}pct`, signals: signals.map((s) => s.key) });
      return { skipped: 'budget', suggestions: [] };
    }
    this.lastJudge.set(spaceId, now);
    const ctx = await this.context(spaceId, inScope);
    Object.assign(space, ctx.space || {});
    const recent = this.suggestions.filter((s) => s.spaceId === spaceId && now - s.createdAt < 14 * 86400e3 && s.status !== 'dropped').slice(-12);
    const prompt = buildPrompt({ space, chats: ctx.chats, signals, facts: ctx.facts, notes: ctx.notes, recent, profile: this.profile(spaceId), now });
    const r = await this.judge({ space, prompt });
    if (r.skip) {
      this.log({ type: 'skip', spaceId, reason: r.skip, signals: signals.map((s) => s.key) });
      return { skipped: r.skip, suggestions: [] };
    }
    const fresh = bindSuggestions(r.out, { space, chats: ctx.chats, projectIds: ctx.projectIds || [], now, model: r.model });
    this.log({
      type: 'judge', spaceId, model: r.model, costUsd: r.costUsd ?? null, ms: r.ms ?? null, promptChars: prompt.length, chats: ctx.chats.length,
      signals: signals.map((s) => s.key), suggestions: fresh.map((s) => ({ id: s.id, kind: s.kind, title: s.title, chat: s.agentId?.slice(0, 8) || null, confidence: s.confidence })),
      silentReason: clip(r.out?.silent_reason, 300) || null,
    });
    this.suggestions.push(...fresh);
    await this.regate();
    return { suggestions: fresh.map((s) => this.find(s.id)).filter(Boolean).map((s) => this.view(s)), costUsd: r.costUsd ?? null, model: r.model, silentReason: r.out?.silent_reason || null };
  }

  // Every pending suggestion through the gate: deliver, keep waiting, or drop.
  async regate() {
    const now = this.now();
    const pending = this.suggestions.filter((s) => s.status === 'pending');
    // delivered and never opened for 3 days: the user ignored it
    for (const s of this.suggestions.filter((x) => x.status === 'delivered' && now - x.deliveredAt > TTL_MS)) this.outcome(s, 'ignored');
    if (!pending.length) return this.persist();
    const usedBySpace = new Map();
    for (const s of pending.sort((a, b) => b.confidence - a.confidence)) {
      if (!usedBySpace.has(s.spaceId)) usedBySpace.set(s.spaceId, await this.usedPct(s.spaceId).catch(() => null));
      const agent = s.agentId ? this.registry.get(s.agentId) : null;
      const d = gate(s, {
        levels: this.levels, history: this.suggestions, agent, usedPct: usedBySpace.get(s.spaceId), now,
        sample: (kind) => {
          const e = decayed(this.learning[`${s.spaceId}/${kind}`], now);
          return sampleBeta(e.a, e.b, this.random);
        },
      });
      if (d.decision === 'defer') {
        if (s.deferReason !== d.reason) this.log({ type: 'gate', id: s.id, decision: 'defer', reason: d.reason });
        s.deferReason = d.reason;
        continue;
      }
      this.log({ type: 'gate', id: s.id, decision: d.decision, reason: d.reason, title: s.title });
      if (d.decision === 'drop') {
        s.status = 'dropped';
        s.dropReason = d.reason;
      } else {
        s.status = 'delivered';
        s.deliveredAt = now;
        delete s.deferReason;
        this.emit('suggestion', this.view(s));
      }
    }
    this.persist();
  }

  // ---- outcomes and feedback

  find(id) {
    return this.suggestions.find((s) => s.id === id) || null;
  }

  get(id) {
    const s = this.find(id);
    if (!s) throw new HttpError(404, { error: 'not_found', message: 'That suggestion is gone.' });
    return s;
  }

  // The click: what to open. A chat suggestion opens that chat with the draft typed; an idea opens the New chat form
  // in its project with the draft as the first prompt. Nothing is sent.
  open(id) {
    const s = this.get(id);
    if (s.status !== 'opened') this.outcome(s, 'opened');
    const agent = s.agentId ? this.registry.get(s.agentId) : null;
    const action = agent ? 'chat' : 'new_chat';
    return { action, agentId: agent?.id || null, spaceId: s.spaceId, projectId: s.projectId, draft: s.draft, name: s.kind === 'idea' ? s.title : null, suggestion: this.view(s) };
  }

  dismiss(id, { reason } = {}) {
    const s = this.get(id);
    if (s.status === 'dismissed') return this.view(s);
    s.dismissedAt = this.now();
    this.outcome(s, 'dismissed');
    if (reason) this.addToProfile(s.spaceId, `Dismissed "${clip(s.title, 60)}" (${s.kind}): ${clip(reason, 200)}`);
    return this.view(s);
  }

  // The notification was closed without opening it (Real.app's dismiss action).
  close(id) {
    const s = this.get(id);
    if (s.status === 'delivered') this.outcome(s, 'closed');
    return this.view(s);
  }

  feedback(id, { rating, comment } = {}) {
    const s = this.get(id);
    const n = Number(rating);
    if (rating !== undefined && rating !== null && !(Number.isInteger(n) && n >= 0 && n <= 5)) {
      throw new HttpError(400, { error: 'bad_rating', message: 'A rating is a whole number from 0 to 5.' });
    }
    if (rating !== undefined && rating !== null) {
      s.rating = n;
      this.teach(s, reward(null, n));
    }
    if (comment && String(comment).trim()) {
      s.comment = clip(comment, 1000);
      this.addToProfile(s.spaceId, `About "${clip(s.title, 60)}" (${s.kind}${s.rating !== undefined ? `, rated ${s.rating}/5` : ''}): ${clip(comment, 300)}`);
    }
    this.log({ type: 'feedback', id, rating: s.rating ?? null, comment: s.comment || null });
    this.persist();
    return this.view(s);
  }

  outcome(s, outcome) {
    s.status = outcome;
    if (outcome === 'opened') s.openedAt = this.now();
    this.log({ type: 'outcome', id: s.id, outcome, kind: s.kind });
    // A rating says more than the implicit signal: learn from the signal only while there is none.
    if (s.rating === undefined) this.teach(s, reward(outcome));
    this.persist();
  }

  teach(s, r) {
    if (r === null || r === undefined) return;
    const k = `${s.spaceId}/${s.kind}`;
    this.learning[k] = learn(this.learning[k], r, this.now());
    writeJsonAtomic(this.learnFile, this.learning);
  }

  // The user's own words about noise, one line each, newest last (the judge reads the last 30). Editable by hand.
  profileFile(spaceId) {
    return path.join(this.dir, `profile-${String(spaceId).replace(/[^\w.-]+/g, '_')}.md`);
  }

  profile(spaceId) {
    try {
      return fs.readFileSync(this.profileFile(spaceId), 'utf8').split('\n').filter((l) => l.trim()).slice(-30).join('\n');
    } catch {
      return '';
    }
  }

  addToProfile(spaceId, line) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.appendFileSync(this.profileFile(spaceId), `- ${new Date(this.now()).toISOString().slice(0, 10)} ${line}\n`);
  }

  // ---- views and files

  view(s) {
    const { key, deferReason, ...rest } = s;
    return { ...rest, ...(deferReason ? { waiting: deferReason } : {}) };
  }

  list({ space } = {}) {
    return this.suggestions.filter((s) => !space || s.spaceId === space).slice(-50).reverse().map((s) => this.view(s));
  }

  learned() {
    const now = this.now();
    return Object.fromEntries(Object.entries(this.learning).map(([k, e]) => {
      const d = decayed(e, now);
      return [k, { useful: Number((d.a / (d.a + d.b)).toFixed(2)), n: Number((d.a + d.b - PRIOR.a - PRIOR.b).toFixed(1)) }];
    }));
  }

  persist() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (this.suggestions.length > 500) this.suggestions.splice(0, this.suggestions.length - 500);
    writeJsonAtomic(this.file, this.suggestions);
  }

  log(entry) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.appendFileSync(this.logFile, `${JSON.stringify({ ts: new Date(this.now()).toISOString(), ...entry })}\n`);
    } catch (e) {
      console.error('[orbit] brain log:', e.message);
    }
  }
}
