// The proactive layer. Where the user turned it on, it watches the chats of a Space and now and then finds a moment:
// a chat that looks forgotten or left half-done, the next step after finished work, or a new idea for a project. A
// moment belongs to its target, an existing chat (its card shows inside that chat) or a project (a new chat there),
// and the user answers it there: Yes, Later or No. Nothing reaches a chat without the Yes. Five layers, only one calls
// a model:
//   1. detector (no model): signals from the chat list: a chat waiting for an answer for an hour, a failed chat, a
//      finished turn, a chat gone quiet on an open question or a limit, the first look of the day (High);
//   2. judge (one haiku call per Space, `claude -p` with the Space's account and every hook off; `codex exec
//      --ephemeral` when the Space only has Codex), after the signals settle, at most one per Space at a time and a
//      number a day per level;
//   3. gate (no model): level, quiet hours, a daily cap, repeats, a chat that moved on, the user's "no" and what the
//      answers taught it; a notification only for the kinds the level lets interrupt, with a gap between them;
//   4. delivery: the list of moments every window shows (the orb, the card in the chat); a notification on the Mac and
//      the phone where the level says;
//   5. memory: ORBIT_HOME/brain/ (moments with their answers, learning, the day's looks and cost, the user's words
//      about noise, a log of every decision with its reason).
// It only reads: the brain starts, resumes or types into no chat. The Yes is the user's: the server sends a moment's
// draft into its chat then (index.js), and only then.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { HttpError, ORBIT_HOME, readJson, writeJsonAtomic } from './util.js';

export const LEVELS = ['off', 'light', 'medium', 'high'];
export const KINDS = ['owed', 'unfinished', 'next_step', 'idea'];
// What each level does. perDay: moments shown a day in a Space; looksPerDay: judge calls a day in a Space; notify: the
// kinds that may interrupt with a notification (ideas never do), at most one per gapMs. The numbers follow the research
// (CHI 2025: a moderate assistant preferred by 90 %, a frequent one by 47 %) and are tuned by use.
export const LEVEL_RULES = {
  light: { kinds: ['owed', 'unfinished'], perDay: 2, looksPerDay: 4, notify: [], gapMs: 4 * 3600e3 },
  medium: { kinds: ['owed', 'unfinished', 'next_step'], perDay: 4, looksPerDay: 8, notify: ['owed'], gapMs: 2 * 3600e3 },
  high: { kinds: KINDS, perDay: 8, looksPerDay: 16, notify: ['owed', 'unfinished', 'next_step'], gapMs: 45 * 60e3, dailyLook: true },
};
const TTL_MS = 3 * 86400e3; // a moment nobody answered for 3 days is stale
const DISMISS_QUIET_MS = 14 * 86400e3; // after "no" the same moment does not come back for two weeks
const WAITING_AFTER_MS = 60 * 60e3; // a chat that waits for an answer this long may be forgotten (Needs you shows it before)
const DONE_MIN_WORK_MS = 2 * 60e3; // a finished turn counts only after real work
const QUIET_CHAT_MS = 18 * 3600e3; // a chat silent this long on an open question…
const QUIET_CHAT_MAX_MS = 10 * 86400e3; // …but not older than this
const MOVED_ON_MS = 5000; // the target chat was active this much after the look: the moment is handled
const DEBOUNCE_MS = 3 * 60e3; // the judge runs once the signals of a Space settle…
const MAX_WAIT_MS = 30 * 60e3; // …but no later than this after the first one
const MIN_JUDGE_GAP_MS = 20 * 60e3; // and not more often than this per Space
const BUDGET_PCT = 80; // above this share of the 5-hour window the judge stays silent
export const DEFAULT_QUIET = { from: 22, to: 9 }; // local hours: show and look at nothing, keep it for the morning
const HALF_LIFE_DAYS = 21; // what the answers taught fades with this half-life
const PRIOR = { a: 3, b: 3 };
// An agent's last words that leave something open: a question to the person, work not verified, a failing check.
const OPEN_LOOP = /\?\s*$|\b(todo|next step|not (yet )?(verified|tested|checked)|still (fail|failing|broken)|left to do|remaining|follow[- ]?up|should i|shall i|want me to|do you want)\b|не провер|осталось|не сделан|пада[юе]т|хочешь|сделать ли|дальше можно/i;
const LIMIT_HIT = /usage limit|rate limit|limit reached|hit (the|your) limit|limit (will )?resets?|5-hour limit|weekly limit/i;

// ------------------------------------------------------------------ levels

// The level that applies to a chat of this project: the project's own, else its Space's, else off.
export function levelOf(levels, spaceId, projectId) {
  if (!spaceId) return 'off';
  const own = projectId ? levels?.projects?.[`${spaceId}/${projectId}`] : undefined;
  const lv = own || levels?.spaces?.[spaceId] || 'off';
  return LEVELS.includes(lv) ? lv : 'off';
}

// The highest level anywhere in a Space (its own or a project's): what its judge may look for.
export function spaceLevel(levels, spaceId) {
  const all = [levels?.spaces?.[spaceId], ...Object.entries(levels?.projects || {}).filter(([k]) => k.startsWith(`${spaceId}/`)).map(([, v]) => v)];
  return LEVELS[Math.max(0, ...all.map((v) => LEVELS.indexOf(v)))];
}

// ------------------------------------------------------------------ quiet hours

export function inQuietHours(t, quiet = DEFAULT_QUIET) {
  if (!quiet) return false;
  const h = new Date(t).getHours();
  return quiet.from > quiet.to ? h >= quiet.from || h < quiet.to : h >= quiet.from && h < quiet.to;
}

// The first moment after the quiet hours that contain `t` (t itself when it is outside them).
export function afterQuiet(t, quiet = DEFAULT_QUIET) {
  if (!inQuietHours(t, quiet)) return t;
  const d = new Date(t);
  if (d.getHours() >= quiet.to) d.setDate(d.getDate() + 1);
  d.setHours(quiet.to, 0, 0, 0);
  return d.getTime();
}

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ 1. detector

// Signals from the chat list, no model. `done` holds the finished turns the registry reported (agentId → {at, workedMs}).
// A signal key names the event, so the same state of a chat is a signal once.
export function detect(agents, { levels, now = Date.now(), done = new Map() } = {}) {
  const out = [];
  for (const a of agents) {
    if (a.archived || levelOf(levels, a.spaceId, a.projectId) === 'off') continue;
    const base = { agentId: a.id, spaceId: a.spaceId, projectId: a.projectId || null, name: a.name };
    const idle = now - (a.lastActive || now);
    if (a.status === 'needs_input' && idle >= WAITING_AFTER_MS) out.push({ ...base, signal: 'waiting', key: `waiting:${a.id}:${a.lastActive}` });
    if (a.status === 'failed') out.push({ ...base, signal: 'failed', key: `failed:${a.id}:${a.lastActive}` });
    const d = done.get(a.id);
    if (d && d.workedMs >= DONE_MIN_WORK_MS && a.status !== 'working') out.push({ ...base, signal: 'finished', key: `finished:${a.id}:${d.at}` });
    if (a.status !== 'working' && a.status !== 'needs_input' && a.lastReply) {
      if (LIMIT_HIT.test(a.lastReply)) out.push({ ...base, signal: 'limit', key: `limit:${a.id}:${a.lastActive}` });
      else if (idle >= QUIET_CHAT_MS && idle <= QUIET_CHAT_MAX_MS && OPEN_LOOP.test(a.lastReply)) out.push({ ...base, signal: 'quiet', key: `quiet:${a.id}:${a.lastActive}` });
    }
  }
  return out;
}

// ------------------------------------------------------------------ 3. gate

// A Beta(a, b) entry's mean and how much evidence it holds beyond the prior.
export function usefulness(entry, now = Date.now()) {
  const d = decayed(entry, now);
  return { mean: d.a / (d.a + d.b), n: d.a + d.b - PRIOR.a - PRIOR.b };
}

// One decision for one pending moment: {decision: 'deliver'|'defer'|'drop'|'resolve', reason, notify}. `history`: every
// moment the brain kept; `agent`: the target chat now (or null); `learned(kind)`: {mean, n} of what the answers taught;
// `muted`: kinds the user said no to in this Space.
export function gate(m, { levels, history = [], agent = null, now = Date.now(), quiet = DEFAULT_QUIET, learned = () => ({ mean: 0.5, n: 0 }), muted = [] } = {}) {
  const level = levelOf(levels, m.spaceId, m.projectId);
  if (level === 'off') return { decision: 'drop', reason: 'level_off' };
  const rules = LEVEL_RULES[level];
  if (!rules.kinds.includes(m.kind)) return { decision: 'drop', reason: `kind_not_in_${level}` };
  if (muted.includes(m.kind)) return { decision: 'drop', reason: 'kind_muted' };
  if (now - Math.max(m.createdAt, m.snoozedUntil || 0) > TTL_MS) return { decision: 'drop', reason: 'expired' };
  if (m.agentId && !agent) return { decision: 'drop', reason: 'chat_gone' };
  if (agent?.archived) return { decision: 'drop', reason: 'chat_archived' };
  if (agent && m.basisActive && (agent.lastActive || 0) > m.basisActive + MOVED_ON_MS) return { decision: 'resolve', reason: 'chat_moved_on' };
  const others = history.filter((h) => h.id !== m.id && h.key === m.key);
  if (others.some((h) => h.status === 'dismissed' && now - (h.answeredAt || h.createdAt) < DISMISS_QUIET_MS)) return { decision: 'drop', reason: 'dismissed_before' };
  if (others.some((h) => ['shown', 'snoozed', 'accepted'].includes(h.status) && now - (h.shownAt || h.createdAt) < TTL_MS)) return { decision: 'drop', reason: 'repeat' };
  const taught = learned(m.kind);
  if (taught.n >= 6 && taught.mean < 0.15) return { decision: 'drop', reason: 'learned_not_useful' };
  if (agent?.status === 'working') return { decision: 'defer', reason: 'chat_working' };
  if (inQuietHours(now, quiet)) return { decision: 'defer', reason: 'quiet_hours' };
  const shown = history.filter((h) => h.spaceId === m.spaceId && h.shownAt && h.id !== m.id);
  if (shown.filter((h) => sameDay(h.shownAt, now)).length >= rules.perDay) return { decision: 'defer', reason: 'daily_cap' };
  // A notification interrupts: only the kinds the level names, never a kind the answers call weak, one per gap.
  let notify = rules.notify.includes(m.kind) && !(taught.n >= 4 && taught.mean < 0.35);
  if (notify) {
    const last = Math.max(0, ...shown.filter((h) => h.notified).map((h) => h.shownAt));
    if (now - last < rules.gapMs) notify = false;
  }
  return { decision: 'deliver', reason: 'ok', notify };
}

// ------------------------------------------------------------------ 5. learning

// Beta(a, b) per Space and kind: a = useful, b = not. Counts fade toward the prior with a 3-week half-life.
export function decayed(entry, now = Date.now()) {
  if (!entry) return { ...PRIOR, at: now };
  const days = Math.max(0, (now - (entry.at || now)) / 86400e3);
  const f = 0.5 ** (days / HALF_LIFE_DAYS);
  return { a: PRIOR.a + (entry.a - PRIOR.a) * f, b: PRIOR.b + (entry.b - PRIOR.b) * f, at: now };
}

// What an answer says about a kind (1 = useful). A rating says more than the answer: 4–5 useful, 0–1 not, 2–3 half.
// "Already done" blames the facts more than the kind; Later is relevant but not now, and a second Later on the same
// moment is a soft no (people re-defer what they will not do); an unanswered moment the user saw is a weak no, one
// never seen says nothing; a notification closed unopened is a weak "not now".
export function reward(outcome, rating) {
  if (rating !== undefined && rating !== null) return rating >= 4 ? 1 : rating <= 1 ? 0 : 0.5;
  return { accepted: 1, later: 0.5, later_again: 0.3, done_already: 0.3, closed: 0.25, ignored_seen: 0.2, not_useful: 0, muted: 0 }[outcome] ?? null;
}

export function learn(entry, r, now = Date.now()) {
  const e = decayed(entry, now);
  return { a: e.a + r, b: e.b + (1 - r), at: now };
}

// ------------------------------------------------------------------ 2. the judge's prompt and answer

export const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    moments: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: KINDS },
          chat: { type: ['string', 'null'], description: 'id8 of the target chat; null for kind "idea" (a new chat)' },
          project: { type: ['string', 'null'], description: 'project id of the target; null = the Space\'s General' },
          title: { type: 'string', description: 'what to do, a short imperative, at most 60 characters, in the language the person writes in' },
          why: { type: 'string', description: 'what you noticed and why now, one sentence, at most 140 characters, same language' },
          evidence: { type: 'string', description: 'an exact quote from the digest that justifies it' },
          draft: { type: 'string', description: 'the message to the agent, as the person would write it; for "owed" it restates the question and leaves the answer as "…"' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
        required: ['kind', 'chat', 'project', 'title', 'why', 'evidence', 'draft', 'confidence'],
      },
    },
    silent_reason: { type: 'string', description: 'why nothing (else) is worth the person\'s attention, one sentence' },
  },
  required: ['moments', 'silent_reason'],
};

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const ago = (ms) => (ms < 3600e3 ? `${Math.round(ms / 60e3)} min` : ms < 86400e3 ? `${(ms / 3600e3).toFixed(1)} h` : `${(ms / 86400e3).toFixed(1)} d`);
const SIGNAL_TEXT = {
  waiting: 'has waited for the person\'s answer an hour or more',
  failed: 'failed',
  finished: 'finished a turn of real work',
  limit: 'stopped on a usage limit',
  quiet: 'went quiet on an open question or unverified work',
  daily: 'the first look of the day',
};

// The digest of one Space for the judge. `chats`: [{agent, messages: [{role, text}]}]; `facts`: [{projectId, branch,
// dirty, ahead, commits: [subject]}]; `notes`: [{title, text, projectId, remindAt?, ageMs?}]; `recent`: the brain's own
// recent moments with their answers; `kinds`: what this Space's level lets through.
export function buildPrompt({ space, chats, signals, facts = [], notes = [], recent = [], profile = '', kinds = KINDS, now = Date.now() }) {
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
  const factLines = facts.map((f) => `- ${f.projectId || 'General'}: branch ${f.branch || '?'}, ${f.dirty} uncommitted file(s)${f.ahead ? `, ${f.ahead} commit(s) not pushed` : ''}; commits this week: ${f.commits.length ? f.commits.map((c) => clip(c, 90)).join(' · ') : 'none'}`);
  const noteLines = notes.map((n) => `- [${n.projectId || 'General'}]${n.remindAt ? ` (reminder ${n.remindAt <= now ? 'came' : 'set'} ${new Date(n.remindAt).toISOString().slice(0, 16)})` : ''}${n.ageMs ? ` ${ago(n.ageMs)} old` : ''} ${clip(n.title || '', 60)}: ${clip(n.text, 200)}`);
  const recentLines = recent.map((r) => `- ${new Date(r.createdAt).toISOString().slice(0, 16)} ${r.kind} "${clip(r.title, 60)}" → ${r.status}${r.answer ? ` (${r.answer})` : ''}${r.rating !== undefined ? `, rated ${r.rating}` : ''}`);
  const sigLines = signals.map((s) => (s.agentId ? `- chat ${s.agentId.slice(0, 8)} (${clip(s.name, 50)}) ${SIGNAL_TEXT[s.signal] || s.signal}` : `- ${SIGNAL_TEXT[s.signal] || s.signal}`));
  return [
    'You are the proactive layer of Real, an app where one person works with coding agents only through chats (Space → Project → Chat).',
    `Below is everything recent in the Space "${space.title}". Now is ${new Date(now).toString()}.`,
    'Find the moments worth the person\'s attention. Each moment is shown as a card inside its target chat (or, for an idea, in its project) with Yes / Later / No. On Yes your draft is sent to that chat as the person\'s message and the agent starts on it at once, so it must work as sent.',
    '',
    'Rules:',
    '- Zero moments is a good and common answer. Propose one only when it clearly helps the person. At most 3, at most one per chat.',
    `- Kinds allowed in this Space now: ${kinds.join(', ')}. Propose no other kind.`,
    '- Ground each moment in the digest: quote the exact words. Check the facts (commits, later chats, continuations, notes, your own recent moments and how they were answered) for signs it is already done, in progress or already proposed; if so, drop it.',
    '- A chat that is working, or idle and active in the last hour, is being handled: do not propose its own work. A chat in needs_input waits for the person.',
    '- Kinds: "owed" = the person owes a decision, an answer or a manual check that holds a chat up (the draft brings the agent back to the open point without answering it, e.g. "Back to the drop in the test build: say in short what you need from me and the options, then wait for my answer"; never answer or decide for them, and leave no blanks like "…"). "unfinished" = an agent stopped before done, or a task was left half-done and forgotten (a failing check, not verified, cut off by a limit or an error, an open TODO nobody came back to). "next_step" = the obvious next step after finished work, or a natural extension of it. "idea" = something new to start in a project, grounded in its chats, notes or commits, for a new chat (chat = null).',
    '- Drafts are short and self-contained, in the language the person writes in, as the person would write them. Never ask for an irreversible or outward action (push to main, release, deploy, delete, send, publish, pay): ask the agent to prepare it and stop for confirmation.',
    '- Name chats by their names in every text (title, why, silent_reason); the ids are only for the "chat" field.',
    '- confidence = the probability the person answers Yes.',
    profile ? `\nWhat the person said about earlier moments (follow it):\n${profile}` : '',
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
    'YOUR RECENT MOMENTS',
    ...(recentLines.length ? recentLines : ['- none']),
  ].join('\n');
}

// What the Yes does with a moment: an idea opens a new chat in its project; a draft that ends on a blank for the person
// ("…", which earlier judges wrote for "owed") is only typed in; the rest is sent to the chat, and the agent starts.
export function actionOf(kind, draft) {
  if (kind === 'idea') return 'new_chat';
  if (/(…|\.\.\.)\s*$/.test(draft)) return 'draft';
  return 'send';
}

// A chat id the judge let slip into a text the person reads → the chat's name.
export function nameChats(text, chats) {
  if (!text) return text;
  const names = new Map(chats.map(({ agent: a }) => [(a.short || a.id.slice(0, 8)).toLowerCase(), a.name]));
  return String(text).replace(/\b[0-9a-f]{8}\b/gi, (id) => (names.get(id.toLowerCase()) ? `“${names.get(id.toLowerCase())}”` : id));
}

// The judge's answer → moments bound to known chats and projects. Unknown chats are dropped; an idea never targets a
// chat; one moment per chat.
export function bindMoments(out, { space, chats, projectIds, now = Date.now(), model = null }) {
  const byShort = new Map(chats.map(({ agent: a }) => [(a.short || a.id.slice(0, 8)).toLowerCase(), a]));
  const named = (t) => nameChats(t, chats);
  const res = [];
  const list = Array.isArray(out?.moments) ? out.moments : Array.isArray(out?.suggestions) ? out.suggestions : [];
  for (const x of list.slice(0, 3)) {
    if (!KINDS.includes(x.kind)) continue;
    const agent = x.kind === 'idea' ? null : byShort.get(String(x.chat || '').slice(0, 8).toLowerCase());
    if (x.kind !== 'idea' && !agent) continue;
    if (agent && res.some((m) => m.agentId === agent.id)) continue;
    const projectId = agent ? agent.projectId || null : projectIds.includes(x.project) ? x.project : null;
    const title = clip(named(x.title), 80);
    const draft = String(x.draft || '').trim();
    if (!title || !draft) continue;
    res.push({
      id: crypto.randomUUID(),
      spaceId: space.id,
      projectId,
      agentId: agent ? agent.id : null,
      kind: x.kind,
      action: actionOf(x.kind, draft),
      title,
      why: clip(named(x.why ?? x.body), 200),
      evidence: clip(x.evidence, 400),
      draft: draft.slice(0, 2000),
      confidence: Math.max(0, Math.min(1, Number(x.confidence) || 0)),
      key: agent ? `${x.kind}:${agent.id}` : `${x.kind}:${space.id}/${projectId || ''}:${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`,
      basisActive: agent ? agent.lastActive || 0 : null,
      createdAt: now,
      status: 'pending',
      model,
    });
  }
  return res;
}

// Moments kept by the first brain (suggestions.json, before moments) in today's words.
function migrate(old) {
  const status = { delivered: 'shown', opened: 'accepted', closed: 'shown', ignored: 'expired' };
  return old.map((s) => ({
    ...s,
    status: status[s.status] || s.status,
    why: s.why ?? s.body ?? '',
    action: s.action || actionOf(s.kind, s.draft || ''),
    shownAt: s.shownAt ?? s.deliveredAt,
    answeredAt: s.answeredAt ?? s.dismissedAt ?? s.openedAt,
  }));
}

// ------------------------------------------------------------------ the brain

export class Brain extends EventEmitter {
  // deps: registry (list(), get(id), on('agents'|'notify')), state + saveState (levels and quiet hours live in
  // state.proactive), judge({space, prompt}) → {out, model, costUsd, ms} | {skip: reason}, usedPct(space) →
  // number|null, context(space, agents) → {chats, facts, notes, projectIds}, now(), home (ORBIT_HOME), enabled().
  constructor({ registry, state, saveState, judge, usedPct = async () => null, context, now = () => Date.now(), home = ORBIT_HOME, enabled = () => true }) {
    super();
    Object.assign(this, { registry, state, saveState, judge, usedPct, context, now, enabled });
    this.dir = path.join(home, 'brain');
    this.file = path.join(this.dir, 'moments.json');
    this.learnFile = path.join(this.dir, 'learning.json');
    this.dayFile = path.join(this.dir, 'today.json');
    this.logFile = path.join(this.dir, 'log.jsonl');
    let moments = readJson(this.file, null);
    if (!Array.isArray(moments)) {
      const old = readJson(path.join(this.dir, 'suggestions.json'), []);
      moments = Array.isArray(old) ? migrate(old) : [];
    }
    this.moments = moments;
    this.learning = readJson(this.learnFile, {});
    this.day = readJson(this.dayFile, { date: '', spaces: {} });
    this.handled = new Set(); // signal keys already handled
    this.done = new Map(); // agentId → {at, workedMs}: finished turns from the registry
    this.pending = new Map(); // spaceId → {signals, first, timer}
    this.running = new Map(); // spaceId → promise of the judge
    this.sending = new Set(); // moments whose Yes is being sent
    this.lastJudge = new Map(); // spaceId → time
    this.state.proactive ||= {};
    this.state.proactive.spaces ||= {};
    this.state.proactive.projects ||= {};
    this.state.proactive.muted ||= {};
  }

  get levels() {
    return this.state.proactive;
  }

  get quiet() {
    const q = this.state.proactive.quiet;
    return q === null ? null : q && Number.isInteger(q.from) && Number.isInteger(q.to) ? q : DEFAULT_QUIET;
  }

  // The settings every window shows: levels, muted kinds and quiet hours.
  settings() {
    const { spaces, projects, muted } = this.levels;
    return { spaces, projects, muted, quiet: this.quiet };
  }

  // A Space's or a project's level. A project's `null` follows its Space again.
  setLevel({ spaceId, projectId = null, level }) {
    if (!spaceId || typeof spaceId !== 'string') throw new HttpError(400, { error: 'bad_space', message: 'Choose a Space.' });
    if (!(LEVELS.includes(level) || (projectId && level === null))) throw new HttpError(400, { error: 'bad_level', message: `Level is one of ${LEVELS.join(', ')}.` });
    const lv = this.levels;
    if (projectId && level === null) delete lv.projects[`${spaceId}/${projectId}`];
    else if (projectId) lv.projects[`${spaceId}/${projectId}`] = level;
    else lv.spaces[spaceId] = level;
    this.saveState(this.state);
    this.log({ type: 'level', spaceId, projectId, level });
    this.changed();
    this.regate().catch((e) => console.error('[orbit] brain:', e.message));
    return this.settings();
  }

  // Quiet hours: {from, to} (whole local hours), or null for none.
  setQuiet(quiet) {
    const ok = quiet === null || (quiet && [quiet.from, quiet.to].every((h) => Number.isInteger(h) && h >= 0 && h <= 23) && quiet.from !== quiet.to);
    if (!ok) throw new HttpError(400, { error: 'bad_quiet', message: 'Quiet hours are two different whole hours from 0 to 23, or none.' });
    this.state.proactive.quiet = quiet === null ? null : { from: quiet.from, to: quiet.to };
    this.saveState(this.state);
    this.log({ type: 'quiet', quiet: this.state.proactive.quiet });
    this.changed();
    this.regate().catch((e) => console.error('[orbit] brain:', e.message));
    return this.settings();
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

  // New signals start (or extend) a Space's wait for the judge; waiting moments get another look at the gate.
  tick() {
    if (!this.enabled()) return;
    const now = this.now();
    const agents = this.registry.list();
    const signals = detect(agents, { levels: this.levels, now, done: this.done }).filter((s) => !this.handled.has(s.key));
    // High: one look a day without a signal, once the Space has been in use today and the quiet hours are over.
    for (const spaceId of new Set(agents.map((a) => a.spaceId))) {
      if (!LEVEL_RULES[spaceLevel(this.levels, spaceId)]?.dailyLook || inQuietHours(now, this.quiet)) continue;
      const usedToday = agents.some((a) => a.spaceId === spaceId && !a.archived && a.lastActive && sameDay(a.lastActive, now));
      const key = `daily:${spaceId}:${dayKey(now)}`;
      if (usedToday && !this.handled.has(key) && !this.looks(spaceId).looks) signals.push({ spaceId, signal: 'daily', key });
    }
    for (const s of signals) {
      this.handled.add(s.key);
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
    // In the quiet hours the look waits for the morning.
    const wait = Math.max(Math.min(DEBOUNCE_MS, Math.max(0, p.first + MAX_WAIT_MS - now)), afterQuiet(now, this.quiet) - now);
    p.timer = setTimeout(() => {
      this.pending.delete(spaceId);
      this.run(spaceId, { signals: p.signals }).catch((e) => console.error('[orbit] brain:', e.message));
    }, wait);
    p.timer.unref?.();
  }

  // The day's looks and their cost per Space (what the popover shows and the cap counts).
  looks(spaceId) {
    if (this.day.date !== dayKey(this.now())) this.day = { date: dayKey(this.now()), spaces: {} };
    return spaceId ? this.day.spaces[spaceId] || { looks: 0, costUsd: 0 } : this.day;
  }

  countLook(spaceId, costUsd) {
    const d = this.looks();
    const s = (d.spaces[spaceId] ||= { looks: 0, costUsd: 0 });
    s.looks += 1;
    s.costUsd = Number((s.costUsd + (Number(costUsd) || 0)).toFixed(5));
    fs.mkdirSync(this.dir, { recursive: true });
    writeJsonAtomic(this.dayFile, d);
  }

  // ---- one judge run for a Space: digest → model → moments → gate

  async run(spaceId, { signals = [], force = false } = {}) {
    if (this.running.has(spaceId)) return this.running.get(spaceId);
    const p = this._run(spaceId, { signals, force }).finally(() => {
      this.running.delete(spaceId);
      this.changed(); // also after a look that found nothing or was skipped: the windows stop saying "Looking…"
    });
    this.running.set(spaceId, p);
    this.changed();
    return p;
  }

  async _run(spaceId, { signals, force }) {
    const now = this.now();
    const keys = signals.map((s) => s.key);
    const skip = (reason) => {
      this.log({ type: 'skip', spaceId, reason, signals: keys });
      return { skipped: reason, moments: [] };
    };
    if (!force && now - (this.lastJudge.get(spaceId) || 0) < MIN_JUDGE_GAP_MS) {
      // too soon after the last look: try again when the gap is over
      const left = MIN_JUDGE_GAP_MS - (now - this.lastJudge.get(spaceId));
      setTimeout(() => this.schedule(spaceId, signals), left).unref?.();
      return skip('judge_gap');
    }
    const level = spaceLevel(this.levels, spaceId);
    const agents = this.registry.list({ space: spaceId });
    const inScope = agents.filter((a) => !a.archived && levelOf(this.levels, spaceId, a.projectId) !== 'off');
    if (!force && (level === 'off' || !inScope.length)) return skip('nothing_on');
    if (!force && this.looks(spaceId).looks >= LEVEL_RULES[level].looksPerDay) return skip('looks_per_day');
    const used = await this.usedPct(spaceId).catch(() => null);
    if (used !== null && used > BUDGET_PCT) return skip(`budget_${Math.round(used)}pct`);
    this.lastJudge.set(spaceId, now);
    const space = { id: spaceId, title: agents[0]?.spaceTitle || spaceId };
    const ctx = await this.context(spaceId, force && !inScope.length ? agents.filter((a) => !a.archived) : inScope);
    Object.assign(space, ctx.space || {});
    const recent = this.moments.filter((m) => m.spaceId === spaceId && now - m.createdAt < 14 * 86400e3 && m.status !== 'dropped').slice(-12);
    const kinds = level === 'off' ? KINDS : LEVEL_RULES[level].kinds;
    const prompt = buildPrompt({ space, chats: ctx.chats, signals, facts: ctx.facts, notes: ctx.notes, recent, profile: this.profile(spaceId), kinds, now });
    const r = await this.judge({ space, prompt });
    if (r.skip) return skip(r.skip);
    this.countLook(spaceId, r.costUsd);
    const fresh = bindMoments(r.out, { space, chats: ctx.chats, projectIds: ctx.projectIds || [], now, model: r.model });
    this.log({
      type: 'judge', spaceId, model: r.model, costUsd: r.costUsd ?? null, ms: r.ms ?? null, promptChars: prompt.length, chats: ctx.chats.length,
      signals: keys, moments: fresh.map((m) => ({ id: m.id, kind: m.kind, title: m.title, chat: m.agentId?.slice(0, 8) || null, confidence: m.confidence })),
      silentReason: clip(nameChats(r.out?.silent_reason, ctx.chats), 300) || null,
    });
    this.moments.push(...fresh);
    await this.regate();
    return { moments: fresh.map((m) => this.find(m.id)).filter(Boolean).map((m) => this.view(m)), costUsd: r.costUsd ?? null, model: r.model, silentReason: nameChats(r.out?.silent_reason, ctx.chats) || null };
  }

  // Every waiting moment through the gate (deliver, keep waiting, drop, or resolved because its chat moved on); a shown
  // or snoozed one whose chat moved on is resolved too, one nobody answered for 3 days expires, and one its level no
  // longer allows (turned off or down, or its kind muted) is dropped.
  async regate() {
    const now = this.now();
    let dirty = false;
    for (const m of this.moments) {
      if (m.status === 'snoozed' && now >= (m.snoozedUntil || 0)) {
        m.status = 'pending';
        delete m.shownAt;
        delete m.notified;
        dirty = true;
      }
      if (m.status === 'shown' || m.status === 'snoozed') {
        const agent = m.agentId ? this.registry.get(m.agentId) : null;
        let end = null;
        const level = levelOf(this.levels, m.spaceId, m.projectId);
        if (level === 'off') end = ['dropped', 'level_off'];
        else if (!LEVEL_RULES[level].kinds.includes(m.kind)) end = ['dropped', `kind_not_in_${level}`];
        else if ((this.levels.muted[m.spaceId] || []).includes(m.kind)) end = ['dropped', 'kind_muted'];
        else if (m.agentId && (!agent || agent.archived)) end = ['resolved', agent ? 'chat_archived' : 'chat_gone'];
        else if (agent && m.basisActive && (agent.lastActive || 0) > m.basisActive + MOVED_ON_MS) end = ['resolved', 'chat_moved_on'];
        else if (m.status === 'shown' && now - m.shownAt > TTL_MS) end = ['expired', 'unanswered', m.seenAt ? 'ignored_seen' : null];
        if (end) {
          this.close(m, ...end);
          dirty = true;
        }
      }
    }
    const waiting = this.moments.filter((m) => m.status === 'pending').sort((a, b) => b.confidence - a.confidence);
    for (const m of waiting) {
      const agent = m.agentId ? this.registry.get(m.agentId) : null;
      const d = gate(m, {
        levels: this.levels, history: this.moments, agent, now, quiet: this.quiet,
        learned: (kind) => usefulness(this.learning[`${m.spaceId}/${kind}`], now),
        muted: this.levels.muted[m.spaceId] || [],
      });
      if (d.decision === 'defer') {
        if (m.waiting !== d.reason) this.log({ type: 'gate', id: m.id, decision: 'defer', reason: d.reason });
        m.waiting = d.reason;
        continue;
      }
      dirty = true;
      this.log({ type: 'gate', id: m.id, decision: d.decision, reason: d.reason, title: m.title, notify: d.notify || false });
      delete m.waiting;
      if (d.decision === 'drop') this.close(m, 'dropped', d.reason);
      else if (d.decision === 'resolve') this.close(m, 'resolved', d.reason);
      else {
        m.status = 'shown';
        m.shownAt = now;
        m.notified = !!d.notify;
        if (d.notify) this.emit('notify', this.view(m));
      }
    }
    if (dirty) {
      this.persist();
      this.changed();
    }
  }

  // A moment leaves the list: answered, resolved, expired or dropped. `taught`: what it says about its kind.
  close(m, status, reason, taught = null) {
    m.status = status;
    m.closedReason = reason;
    if (!m.answeredAt && ['resolved', 'expired'].includes(status)) m.answeredAt = this.now();
    if (taught && m.rating === undefined) this.teach(m, reward(taught));
    if (status !== 'dropped') this.log({ type: 'outcome', id: m.id, outcome: status, reason, kind: m.kind });
  }

  // ---- the user's answers

  find(id) {
    return this.moments.find((m) => m.id === id) || null;
  }

  get(id) {
    const m = this.find(id);
    if (!m) throw new HttpError(404, { error: 'not_found', message: 'That moment is gone.' });
    return m;
  }

  // What Yes would do now. A "send" is sent and submitted whether the chat runs, sleeps (it wakes first) or works (it
  // takes the message the way it takes one from the composer then). It is typed only (draft) when the chat waits on a
  // question of its own (needs_input: the text would answer it). `edit`: the user wants to change it first.
  plan(id, { edit = false } = {}) {
    const m = this.get(id);
    if (!['shown', 'snoozed', 'pending'].includes(m.status)) throw new HttpError(409, { error: 'answered', message: 'This moment was already answered.' });
    const agent = m.agentId ? this.registry.get(m.agentId) : null;
    if (m.agentId && !agent) throw new HttpError(409, { error: 'chat_gone', message: 'That chat is gone.' });
    let action = actionOf(m.kind, m.draft);
    if (action === 'send' && (edit || agent?.status === 'needs_input')) action = 'draft';
    return { action, agentId: agent?.id || null, spaceId: m.spaceId, projectId: m.projectId, draft: m.draft, name: m.kind === 'idea' ? m.title : null, moment: this.view(m) };
  }

  // The Yes (POST /api/proactive/moments/:id/yes). `send(agentId, text)`: the composer's way into a chat (submitted);
  // a chat it reached is marked as Proactive's (registry.markProactive) until the user looks at it after the turn. An
  // idea's Yes only answers the plan (the New chat form opens) until `started` names the chat it began.
  async yes(id, { edit = false, started } = {}, send) {
    const plan = this.plan(id, { edit });
    if (plan.action === 'new_chat' && typeof started !== 'string') return plan;
    if (plan.action === 'send') {
      await this.sendOnce(id, () => send(plan.agentId, plan.draft));
      this.registry.markProactive?.(plan.agentId);
    }
    return { ...plan, moment: this.accept(id, { via: plan.action === 'send' ? 'sent' : plan.action, agentId: plan.action === 'new_chat' ? started : null }) };
  }

  // Sends a Yes's draft once: waking a chat takes seconds, and a phone whose connection dropped meanwhile may say Yes
  // again. A send that failed can be said again.
  async sendOnce(id, send) {
    if (this.sending.has(id)) throw new HttpError(409, { error: 'answering', message: 'This answer is already on its way to the chat.' });
    this.sending.add(id);
    try {
      return await send();
    } finally {
      this.sending.delete(id);
    }
  }

  // Yes. `via`: what happened (sent, draft, new_chat); `agentId`: the chat an idea started, where its rating is asked.
  accept(id, { via, agentId = null } = {}) {
    const m = this.get(id);
    if (!['shown', 'snoozed', 'pending'].includes(m.status)) throw new HttpError(409, { error: 'answered', message: 'This moment was already answered.' });
    if (agentId && !m.agentId) m.agentId = agentId;
    m.answeredAt = this.now();
    m.answer = via || 'yes';
    this.close(m, 'accepted', 'yes', 'accepted');
    this.persist();
    this.changed();
    return this.view(m);
  }

  // Later: back at `until` (ms), by default in 3 hours and never inside the quiet hours.
  later(id, { until } = {}) {
    const m = this.get(id);
    if (!['shown', 'pending', 'snoozed'].includes(m.status)) throw new HttpError(409, { error: 'answered', message: 'This moment was already answered.' });
    const now = this.now();
    const t = Number(until);
    if (until !== undefined && until !== null && !(Number.isFinite(t) && t > now && t < now + 30 * 86400e3)) {
      throw new HttpError(400, { error: 'bad_time', message: 'Later is a time within the next 30 days.' });
    }
    m.status = 'snoozed';
    m.snoozedUntil = afterQuiet(until ? t : now + 3 * 3600e3, this.quiet);
    m.snoozes = (m.snoozes || 0) + 1;
    if (m.rating === undefined) this.teach(m, reward(m.snoozes > 1 ? 'later_again' : 'later'));
    this.log({ type: 'outcome', id: m.id, outcome: 'later', until: m.snoozedUntil, kind: m.kind });
    this.persist();
    this.changed();
    return this.view(m);
  }

  // No. reason: 'done' (it was already done), 'not_useful', 'mute' (no more of this kind in this Space); `comment`
  // goes to the Space's profile the judge reads.
  dismiss(id, { reason = 'not_useful', comment } = {}) {
    const m = this.get(id);
    if (m.status === 'dismissed') return this.view(m);
    if (!['done', 'not_useful', 'mute'].includes(reason)) throw new HttpError(400, { error: 'bad_reason', message: 'No is done, not_useful or mute.' });
    m.answeredAt = this.now();
    m.answer = reason;
    this.close(m, 'dismissed', reason, { done: 'done_already', not_useful: 'not_useful', mute: 'muted' }[reason]);
    const what = `"${clip(m.title, 60)}" (${m.kind})`;
    if (reason === 'done') this.addToProfile(m.spaceId, `${what} was already done: check commits and later chats harder before proposing.`);
    if (reason === 'mute') {
      const muted = (this.levels.muted[m.spaceId] ||= []);
      if (!muted.includes(m.kind)) muted.push(m.kind);
      this.saveState(this.state);
      this.addToProfile(m.spaceId, `No more "${m.kind}" moments in this Space.`);
      this.regate().catch((e) => console.error('[orbit] brain:', e.message)); // the others of that kind go too
    }
    if (comment && String(comment).trim()) {
      m.comment = clip(comment, 1000);
      this.addToProfile(m.spaceId, `No to ${what}: ${clip(comment, 300)}`);
    }
    this.persist();
    this.changed();
    return this.view(m);
  }

  // A muted kind comes back (the popover lists them).
  unmute(spaceId, kind) {
    const muted = this.levels.muted[spaceId] || [];
    this.levels.muted[spaceId] = muted.filter((k) => k !== kind);
    this.saveState(this.state);
    this.log({ type: 'unmute', spaceId, kind });
    this.changed();
    return this.settings();
  }

  // The card was on screen (in its chat or the list): an unanswered moment the user saw is a weak no when it expires.
  seen(id) {
    const m = this.get(id);
    if (!m.seenAt) {
      m.seenAt = this.now();
      this.persist();
    }
    return this.view(m);
  }

  // Its notification was closed without opening it (Real.app's dismiss action).
  closed(id) {
    const m = this.get(id);
    if (m.status === 'shown' && !m.closedAt) {
      m.closedAt = this.now();
      if (m.rating === undefined) this.teach(m, reward('closed'));
      this.log({ type: 'outcome', id: m.id, outcome: 'notification_closed', kind: m.kind });
      this.persist();
    }
    return this.view(m);
  }

  feedback(id, { rating, comment } = {}) {
    const m = this.get(id);
    const n = Number(rating);
    if (rating !== undefined && rating !== null && !(Number.isInteger(n) && n >= 0 && n <= 5)) {
      throw new HttpError(400, { error: 'bad_rating', message: 'A rating is a whole number from 0 to 5.' });
    }
    if (rating !== undefined && rating !== null) {
      m.rating = n;
      this.teach(m, reward(null, n));
    }
    if (comment && String(comment).trim()) {
      m.comment = clip(comment, 1000);
      this.addToProfile(m.spaceId, `About "${clip(m.title, 60)}" (${m.kind}${m.rating !== undefined ? `, rated ${m.rating}/5` : ''}): ${clip(comment, 300)}`);
    }
    this.log({ type: 'feedback', id, rating: m.rating ?? null, comment: m.comment || null });
    this.persist();
    this.changed();
    return this.view(m);
  }

  teach(m, r) {
    if (r === null || r === undefined) return;
    const k = `${m.spaceId}/${m.kind}`;
    this.learning[k] = learn(this.learning[k], r, this.now());
    fs.mkdirSync(this.dir, { recursive: true });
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

  // `action` follows today's rules (a moment kept from before may say "draft" for an "owed" one it would now send).
  view(m) {
    const { key, basisActive, ...rest } = m;
    return { ...rest, action: actionOf(m.kind, m.draft || '') };
  }

  // The moments every window shows: waiting for an answer (shown), back later (snoozed), and the last week's answered
  // ones (for a rating). Newest first.
  list({ space } = {}) {
    const now = this.now();
    return this.moments
      .filter((m) => (!space || m.spaceId === space) && (['shown', 'snoozed'].includes(m.status) || (['accepted', 'dismissed', 'resolved', 'expired'].includes(m.status) && now - (m.answeredAt || m.createdAt) < 7 * 86400e3)))
      .slice(-60).reverse().map((m) => this.view(m));
  }

  // The whole picture for a window: settings, moments, the day's looks and cost, whether a look runs now.
  snapshot({ space } = {}) {
    return { ...this.settings(), moments: this.list({ space }), today: this.looks(), looking: [...this.running.keys()], learned: this.learned() };
  }

  learned() {
    const now = this.now();
    return Object.fromEntries(Object.entries(this.learning).map(([k, e]) => {
      const u = usefulness(e, now);
      return [k, { useful: Number(u.mean.toFixed(2)), n: Number(u.n.toFixed(1)) }];
    }));
  }

  // Something every window shows changed: one event, the windows ask again (debounced).
  changed() {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => this.emit('changed'), 50);
    this.changeTimer.unref?.();
  }

  persist() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (this.moments.length > 500) this.moments.splice(0, this.moments.length - 500);
    writeJsonAtomic(this.file, this.moments);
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
