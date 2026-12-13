// The chat search worker: keeps the on-disk index (history-index.js) in step with the transcripts and answers
// searches, off the server's event loop. Started on demand by history-search.js with a capped heap, and stopped by it
// when searches stop coming.
import { parentPort, workerData } from 'node:worker_threads';
import { openIndex } from './history-index.js';
import { queryTerms } from './history-text.js';

const index = await openIndex(workerData.file);
let syncing = null; // the pass in progress
let again = null; // the file list that arrived during it: one more pass after
let progress = null;

function sync(files) {
  if (syncing) { again = files; return syncing; }
  syncing = (async () => {
    try {
      let list = files;
      while (list) {
        again = null;
        const t0 = Date.now();
        const pass = await index.sync(list, (p) => { progress = p; });
        const ms = Date.now() - t0;
        if (ms > 1000) parentPort.postMessage({ type: 'log', text: `chat search indexed ${pass.files} transcripts (${(pass.bytes / 1e6).toFixed(0)} MB) in ${(ms / 1000).toFixed(1)} s` });
        list = again;
      }
    } finally {
      syncing = null;
      progress = null;
      parentPort.postMessage({ type: 'idle' });
    }
  })();
  return syncing;
}

parentPort.on('message', async ({ id, q, chats, files, latest, limit, prefix, wait }) => {
  try {
    const pass = sync(files);
    // A search waits for the pass a while; a first, long one goes on in the background and the answer says how far.
    let timer;
    const done = await Promise.race([pass.then(() => true), new Promise((r) => { timer = setTimeout(() => r(false), wait ?? 1500); })]);
    clearTimeout(timer);
    const terms = queryTerms(q, { prefix });
    const hits = index.search(terms, chats, { latest, limit });
    parentPort.postMessage({ id, hits, indexing: done ? null : progress || { done: 0, total: 0 } });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});
parentPort.postMessage({ type: 'ready' });
