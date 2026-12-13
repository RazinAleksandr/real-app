// Chat search memory on a large synthetic history, then on one four times larger. Each step runs in a fresh process:
//   cold   the first search indexes the whole history (once; later passes read only what was added);
//   steady the server starts with the index on disk and searches: what search costs day to day.
// The steady cost must stay under a cap and must not grow with the history.
//   node test/history-memory.mjs                  250 MB of transcripts, then 1 GB (CI)
//   HISTORY_MB=2048 node test/history-memory.mjs  2 GB, then 8 GB
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const MB = 1 << 20;
const HISTORY = (Number(process.env.HISTORY_MB) || 250) * MB;
const CAP = 50 * MB; // what searching may add to the server, whatever the history
// What four times the history may add to that. Memory that grew with the history would add three times the first
// cost (about 75 MB here); SQLite's caches filling up and the allocator keeping freed pages add a few MB.
const GROWTH = 16 * MB;
const COLD_CAP = 100 * MB; // a pass over the whole history (the first one), until the worker stops after a minute idle

// Transcripts like real ones: mostly tool output, some prompts and replies in English and Russian, a pasted image
// now and then, and the odd record longer than the read buffer. Every word is in many messages: the worst case.
const WORDS = ('deploy release ledger invoice checkout cart window branch merge screenshot palette search index memory ' +
  'worker server phone relay terminal session project space onboarding tour review sprint метрика релиз окно ветка ' +
  'память поиск сервер телефон проект задача отзыв скриншот приложение настройка проверка сборка запуск').split(' ');
function writeHistory(dir, from, bytes) {
  let seed = 7 + from;
  const rand = (n) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % n);
  const sentence = (n) => Array.from({ length: n }, () => WORDS[rand(WORDS.length)]).join(' ');
  const OUTPUT = 'x'.repeat(12_000);
  const IMAGE = 'iVBORw0KGgo'.repeat(20_000);
  const BIG = 'y'.repeat(1_500_000);
  for (let written = 0, n = from; written < bytes; n++) {
    const fd = fs.openSync(path.join(dir, `chat-${String(n).padStart(4, '0')}.jsonl`), 'w');
    let size = 0;
    for (let i = 0; size < 30 * MB && written + size < bytes; i++) {
      const at = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();
      const content = i % 10 === 0 ? sentence(25)
        : i % 500 === 7 ? [{ type: 'image', source: { type: 'base64', data: IMAGE } }, { type: 'text', text: sentence(10) }]
          : i % 900 === 8 ? [{ type: 'tool_result', tool_use_id: 'b', content: BIG }]
            : [{ type: 'tool_result', tool_use_id: 't', content: OUTPUT }];
      const r = i % 10 === 1
        ? { type: 'assistant', timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: sentence(80) }] } }
        : { type: 'user', timestamp: at, message: { role: 'user', content } };
      const line = JSON.stringify(r) + '\n';
      fs.writeSync(fd, line);
      size += Buffer.byteLength(line);
    }
    fs.closeSync(fd);
    written += size;
  }
}

// A server's worth of search over the transcripts in dir: memory before, after indexing everything, after 30 searches.
async function probe(dir) {
  process.env.ORBIT_HOME = dir;
  process.env.ORBIT_CONTEXTS_FILE = path.join(dir, 'contexts.json');
  process.env.ORBIT_SEARCH_IDLE_MS = '600000';
  const { searchChats, stopSearch } = await import('../lib/history-search.js');
  const rows = new Map(), meta = new Map();
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) {
    const id = name.slice(0, -6);
    rows.set(id, { id, short: id, name: id, spaceId: 'sample', projectId: 'sample', agentKind: 'claude', lastActive: rows.size });
    meta.set(id, { transcript: path.join(dir, name) });
  }
  const registry = { list: () => [...rows.values()], get: (id) => rows.get(id), meta };
  const rss = () => { globalThis.gc(); globalThis.gc(); return process.memoryUsage().rss; };
  const before = rss();
  const t0 = Date.now();
  while ((await searchChats(registry, { q: '' }, { wait: 60_000 })).indexing) { /* a long first pass: ask again */ }
  const indexMs = Date.now() - t0;
  const t1 = performance.now();
  for (let i = 0; i < 30; i++) {
    const { results } = await searchChats(registry, { q: `${WORDS[i % WORDS.length]} ${WORDS[(i * 7) % WORDS.length]}` });
    assert(results.length > 0);
  }
  const searchMs = (performance.now() - t1) / 30;
  const after = rss();
  stopSearch();
  return { before, after, indexMs, searchMs, transcripts: rows.size };
}

if (process.argv[2] === '--write') {
  writeHistory(process.argv[3], Number(process.argv[4]), Number(process.argv[5]));
  process.exit(0);
}
if (process.argv[2] === '--probe') {
  process.stdout.write('\n' + JSON.stringify(await probe(process.argv[3])) + '\n');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-history-mem-'));
const node = (...args) => {
  const r = spawnSync(process.execPath, ['--expose-gc', self, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  // the answer is the last line: a slow first pass logs "[orbit] chat search indexed …" before it
  const last = r.stdout.trim().split('\n').at(-1);
  return last ? JSON.parse(last) : null;
};
const fmt = (b) => `${(b / MB).toFixed(0)} MB`;
const show = (what, m) => console.log(`${what}: ${fmt(m.before)} → ${fmt(m.after)} (+${fmt(m.after - m.before)}); ` +
  `${m.transcripts} transcripts, ready in ${m.indexMs} ms, search ${m.searchMs.toFixed(1)} ms`);
try {
  const transcripts = () => fs.readdirSync(tmp).filter((f) => f.endsWith('.jsonl')).length;
  node('--write', tmp, '0', String(HISTORY));
  const cold = node('--probe', tmp);
  const steady = node('--probe', tmp);
  show(`${fmt(HISTORY)} cold`, cold);
  show(`${fmt(HISTORY)} steady`, steady);
  node('--write', tmp, String(transcripts()), String(3 * HISTORY));
  const added = node('--probe', tmp);
  const steady4 = node('--probe', tmp);
  show(`${fmt(4 * HISTORY)} after adding ${fmt(3 * HISTORY)}`, added);
  show(`${fmt(4 * HISTORY)} steady`, steady4);
  const cost = (m) => m.after - m.before;
  assert(cost(cold) < COLD_CAP, `the first pass added ${fmt(cost(cold))}, over ${fmt(COLD_CAP)}`);
  assert(cost(added) < COLD_CAP, `indexing three times more added ${fmt(cost(added))}, over ${fmt(COLD_CAP)}`);
  assert(cost(steady) < CAP, `searching added ${fmt(cost(steady))}, over ${fmt(CAP)}`);
  assert(cost(steady4) - cost(steady) < GROWTH, `four times the history added ${fmt(cost(steady4) - cost(steady))} more`);
  assert(steady4.searchMs < 100, `a warm search took ${steady4.searchMs.toFixed(0)} ms`);
  console.log('PASS history memory: bounded, and flat as the history grows fourfold');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
