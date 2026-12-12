// A single lazy worker indexes and searches history without blocking live terminal traffic.
import { Worker } from 'node:worker_threads';
import { loadSpaces } from './spaces.js';
import { rolloutPrefix } from './rollouts.js';
import { HttpError } from './util.js';

let worker;
let sequence = 0;
const pending = new Map();
function searchWorker() {
  if (worker) return worker;
  const next = new Worker(new URL('./history-worker.js', import.meta.url));
  function stopped(error) {
    if (worker !== next) return;
    worker = null;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  }
  next.on('error', stopped);
  next.on('exit', () => stopped(new Error('History search stopped.')));
  next.on('message', ({ id, hits, error }) => {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    if (error) job.reject(new Error(error));
    else job.resolve(hits);
    if (!pending.size) next.unref();
  });
  worker = next;
  return next;
}

export async function searchSessions(registry, { topic, latest, includeOther } = {}, candidates) {
  if (typeof topic !== 'string' || !topic.trim() || topic.length > 2000) {
    throw new HttpError(400, { error: 'bad_text', message: 'Enter a session description of up to 2000 characters.' });
  }
  const pool = (candidates ?? registry.list({ all: true })).filter(a => includeOther === true || a.spaceId !== 'other');
  const titles = new Map(loadSpaces().map(s => [s.id, s.title]));
  const agents = pool.map(({ id, name, projectId, spaceId, agentKind, lastActive, lastPrompt, lastReply }) => {
    const file = registry.meta.get(id)?.transcript;
    return {
      id, name, projectId, spaceId, spaceTitle: titles.get(spaceId), agentKind, lastActive, lastPrompt, lastReply, file,
      parts: rolloutPrefix(file)?.parts || [],
    };
  });
  const w = searchWorker(), id = ++sequence;
  const hits = await new Promise((resolve, reject) => {
    w.ref();
    pending.set(id, { resolve, reject });
    const registeredFiles = [...registry.meta.values()].map(m => m.transcript).filter(Boolean);
    w.postMessage({ id, agents, topic, registeredFiles, latest: latest === true });
  });
  return hits.map(({ id, ...match }) => ({ agent: registry.get(id), ...match })).filter(hit => hit.agent && (includeOther === true || hit.agent.spaceId !== 'other'));
}
