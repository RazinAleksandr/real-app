// Chat search (POST /api/agents/search): chat names and the conversation text of every local chat, older ones
// included. The work happens in one worker (history-worker.js) over an index on disk (history-index.js). The worker
// starts on the first search with a capped heap and is stopped after a minute without one, so the server's memory
// stays flat however much history there is; the index on disk makes the next start quick.
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { COPIED } from './history-index.js';
import { loadSpaces } from './spaces.js';
import { rolloutPrefix } from './rollouts.js';
import { HttpError, ORBIT_HOME } from './util.js';

const INDEX_FILE = path.join(ORBIT_HOME, 'cache', 'chat-search.sqlite');
const IDLE_MS = Number(process.env.ORBIT_SEARCH_IDLE_MS) || 60_000;
// The worker's JavaScript heap: what it reads goes through one buffer and SQLite, so this is a guard, not a budget.
const LIMITS = { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 2, stackSizeMb: 4 };

let worker = null;
let busy = false; // a pass over the transcripts is running
let idleTimer = null;
let sequence = 0;
const pending = new Map();

function start() {
  const w = new Worker(new URL('./history-worker.js', import.meta.url), { workerData: { file: INDEX_FILE }, resourceLimits: LIMITS });
  const stopped = (error) => {
    if (worker !== w) return;
    worker = null;
    busy = false;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  w.on('error', stopped);
  w.on('exit', () => stopped(new Error('Chat search stopped. Try again.')));
  w.on('message', (m) => {
    if (m.type === 'idle') { busy = false; return idleLater(); }
    if (m.type === 'log') return console.log('[orbit]', m.text);
    if (m.type) return;
    const job = pending.get(m.id);
    if (!job) return;
    pending.delete(m.id);
    if (!pending.size) w.unref();
    if (m.error) job.reject(new Error(m.error));
    else job.resolve(m);
    idleLater();
  });
  worker = w;
  return w;
}

function idleLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending.size || busy) return idleLater();
    stopSearch();
  }, IDLE_MS);
  idleTimer.unref();
}

export function stopSearch() {
  clearTimeout(idleTimer);
  const w = worker;
  worker = null;
  busy = false;
  if (w) w.terminate().catch(() => {});
  for (const { reject } of pending.values()) reject(new Error('Chat search stopped. Try again.'));
  pending.clear();
}

// What the index holds: the transcript of every chat the registry knows, older ones and the Other Space included. A
// branch's records from before it branched belong to the chat it came from, when that one is known too: Claude marks
// the records /branch copied; for Codex, the ones from before the branch.
function filesOf(all, registry) {
  const known = new Set(all.map((a) => a.id));
  return all.flatMap((a) => {
    const codex = a.agentKind === 'codex';
    const parent = a.branchOf && known.has(a.branchOf);
    const path = registry.meta.get(a.id)?.transcript;
    if (!path) return [];
    const file = { chat: a.id, kind: codex ? 'codex' : 'claude', path, skip: !parent ? 0 : codex ? a.branchedAt || 0 : COPIED };
    // A Codex chat that went on in a new rollout after a rewind: its earlier rollouts are the same conversation.
    const before = codex ? rolloutPrefix(path)?.parts || [] : [];
    return [...before.map((part) => ({ ...file, path: part.file })), file];
  });
}

// The chats a search ranks: without the Other Space unless asked, or only the given ones (the router's).
function scopeOf(all, { includeOther, ids }) {
  const titles = new Map(loadSpaces().map((s) => [s.id, s.title]));
  const only = ids ? new Set(ids) : null;
  return all
    .filter((a) => (includeOther || a.spaceId !== 'other') && (!only || only.has(a.id)))
    .map((a) => ({
      id: a.id,
      name: a.name,
      label: [a.name, a.projectId, titles.get(a.spaceId)].filter(Boolean).join(' · '),
      lastActive: a.lastActive || 0,
    }));
}

// {q, limit?, latest?, includeOther?, prefix?} → {results: [{agent, nameRanges, snippet: {text, ranges, role, at,
// msg}|null}], indexing: {done, total}|null}. An empty q only brings the index up to date (the palette opening).
export async function searchChats(registry, body = {}, { ids, wait } = {}) {
  const { q = '', latest, includeOther, prefix } = body;
  if (typeof q !== 'string' || q.length > 500) {
    throw new HttpError(400, { error: 'bad_query', message: 'Search text is up to 500 characters.' });
  }
  const limit = Math.max(1, Math.min(50, Number(body.limit) || 20));
  const all = registry.list({ all: true });
  const chats = scopeOf(all, { includeOther: includeOther === true, ids });
  const files = filesOf(all, registry);
  const w = worker || start();
  busy = true;
  clearTimeout(idleTimer);
  const id = ++sequence;
  const answer = await new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.ref(); // a search waiting for its answer keeps the process up; an idle worker does not
    w.postMessage({ id, q, chats, files, latest: latest === true, limit, prefix: prefix === true, wait });
  });
  const results = answer.hits
    .map(({ id: agentId, ...hit }) => ({ agent: registry.get(agentId), ...hit }))
    .filter((r) => r.agent);
  return { results, indexing: answer.indexing };
}
