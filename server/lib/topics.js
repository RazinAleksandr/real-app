// Which project a Space-root chat is about: count references to <space root>/<project>/ in its transcript
// (file paths in tool calls, cd, reads). Files are read incrementally: only bytes appended since the last pass,
// with counts cached in ORBIT_HOME/cache/topics.json. Work runs in the background, two files at a time.
import fs from 'node:fs';
import path from 'node:path';
import { ORBIT_HOME, readJson, writeJsonAtomic } from './util.js';

const CACHE_FILE = path.join(ORBIT_HOME, 'cache', 'topics.json');
const CACHE_VERSION = 1;
const CHUNK = 4 * 1024 * 1024;
const MIN_REFS = 10; // fewer references than this: no guess
const MIN_RATIO = 2; // the top project must have at least twice the references of the next one

let cache = null; // file -> {offset, size, mtimeMs, roots, counts: {"<root>/<seg>": n}}
let dirty = false;
let saveTimer = null;
let running = null;

function load() {
  if (cache) return;
  const data = readJson(CACHE_FILE, null);
  cache = new Map(data && data.v === CACHE_VERSION && data.entries ? Object.entries(data.entries) : []);
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushTopics();
  }, 5000);
  saveTimer.unref?.();
}

export function flushTopics() {
  if (!dirty || !cache) return;
  dirty = false;
  try { writeJsonAtomic(CACHE_FILE, { v: CACHE_VERSION, entries: Object.fromEntries(cache) }); } catch {}
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function countFile(file, roots) {
  const st = await fs.promises.stat(file);
  const key = roots.join('|');
  let e = cache.get(file);
  if (!e || e.roots !== key || st.size < e.offset) e = { offset: 0, size: 0, mtimeMs: 0, roots: key, counts: {} };
  if (st.size === e.size && st.mtimeMs === e.mtimeMs) return false;
  const re = new RegExp(`(${roots.map(escapeRe).join('|')})/([A-Za-z0-9._-]+)`, 'g');
  const fh = await fs.promises.open(file, 'r');
  try {
    let pos = e.offset;
    const buf = Buffer.alloc(CHUNK);
    while (pos < st.size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, st.size - pos), pos);
      if (!bytesRead) break;
      // Stop at the last newline so a reference is never split; the rest is read next time.
      let end = buf.lastIndexOf(10, bytesRead - 1);
      if (end < 0) end = bytesRead < CHUNK ? -1 : bytesRead - 1;
      if (end < 0) break;
      const text = buf.toString('utf8', 0, end + 1);
      for (const m of text.matchAll(re)) {
        const k = `${m[1]}/${m[2]}`;
        e.counts[k] = (e.counts[k] || 0) + 1;
      }
      pos += end + 1;
      await new Promise((r) => setImmediate(r)); // stay responsive
    }
    e.offset = pos;
  } finally {
    await fh.close();
  }
  e.size = st.size;
  e.mtimeMs = st.mtimeMs;
  cache.set(file, e);
  return true;
}

// Bring counts up to date for these transcript files. Returns true if anything changed.
// Concurrent calls share one run.
export function updateTopics(files, roots) {
  load();
  if (running) return running;
  running = (async () => {
    let i = 0;
    let changed = false;
    const list = [...new Set(files)].filter(Boolean);
    await Promise.all(Array.from({ length: 2 }, async () => {
      while (i < list.length) {
        const f = list[i++];
        try { if (await countFile(f, roots)) changed = true; } catch {}
      }
    }));
    if (changed) { dirty = true; scheduleSave(); }
    return changed;
  })().finally(() => { running = null; });
  return running;
}

// Projects the chat name mentions as whole words. A mention inside a longer mentioned project does not count:
// "real-website" names real-website, not real.
export function projectsNamed(name, projectIds) {
  const low = (name || '').toLowerCase();
  const hits = [];
  for (const id of projectIds) {
    if (id.length < 3) continue;
    const re = new RegExp(`(?<![a-z0-9])${escapeRe(id.toLowerCase())}(?![a-z0-9])`, 'g');
    for (const m of low.matchAll(re)) hits.push({ id, start: m.index, end: m.index + id.length });
  }
  const inside = (h) => hits.some((o) => o.id !== h.id && o.end - o.start > h.end - h.start && o.start <= h.start && h.end <= o.end);
  return [...new Set(hits.filter((h) => !inside(h)).map((h) => h.id))];
}

// {projectId, refs} or null. A chat whose name mentions exactly one project belongs to it; otherwise the project of
// `space` its transcript references most, if clear enough.
export function guessProject(file, space, projectIds, name) {
  load();
  const named = projectsNamed(name, projectIds);
  if (named.length === 1) return { projectId: named[0], refs: 0, byName: true };
  const e = file && cache.get(file);
  if (!e || !space.root) return null;
  const prefix = `${space.root}/`;
  const ids = new Set(projectIds);
  const scores = [];
  for (const [k, n] of Object.entries(e.counts)) {
    if (!k.startsWith(prefix)) continue;
    const seg = k.slice(prefix.length);
    if (ids.has(seg)) scores.push([seg, n]);
  }
  scores.sort((a, b) => b[1] - a[1]);
  if (!scores.length || scores[0][1] < MIN_REFS) return null;
  if (scores[1] && scores[0][1] < MIN_RATIO * scores[1][1]) return null;
  return { projectId: scores[0][0], refs: scores[0][1] };
}
