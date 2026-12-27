// Scan ~/.claude/projects/*/*.jsonl for dormant agents. Only the head and tail of each file are read,
// and results are cached by path+mtime+size (in memory and in ORBIT_HOME/cache/transcripts.json).
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_DIR, ORBIT_HOME, readJson, writeJsonAtomic } from './util.js';

const CACHE_FILE = path.join(ORBIT_HOME, 'cache', 'transcripts.json');
const CACHE_VERSION = 9;
const HEAD = 32 * 1024;
const TAIL = 128 * 1024;
const REPLY_WINDOW = 2 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/;
const NOT_A_PROMPT = /^\s*<(local-command|command-|task-notification|bash-|system-reminder|user-memory-input)/;

let cache = new Map(); // file -> {mtimeMs, size, info}
let loaded = false;
let dirty = false;
let saveTimer = null;

function loadCache() {
  loaded = true;
  const data = readJson(CACHE_FILE, null);
  if (data && data.v === CACHE_VERSION && data.entries) cache = new Map(Object.entries(data.entries));
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!dirty) return;
    dirty = false;
    try { writeJsonAtomic(CACHE_FILE, { v: CACHE_VERSION, entries: Object.fromEntries(cache) }); } catch {}
  }, 5000);
  saveTimer.unref?.();
}

// Write the scan cache now (called on shutdown).
export function flushCache() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty) return;
  dirty = false;
  try { writeJsonAtomic(CACHE_FILE, { v: CACHE_VERSION, entries: Object.fromEntries(cache) }); } catch {}
}

export function promptText(o) {
  if (o.type !== 'user' || o.isMeta || o.isCompactSummary || o.isSidechain || o.promptSource === 'system') return null;
  if (o.origin && o.origin.kind && o.origin.kind !== 'human' && o.origin.kind !== 'user') return null;
  const c = o.message?.content;
  let text = null;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b && b.type === 'tool_result')) return null;
    const t = c.find((b) => b && b.type === 'text' && typeof b.text === 'string');
    text = t ? t.text : null;
  }
  if (!text || !text.trim() || NOT_A_PROMPT.test(text)) return null;
  // Claude Code keeps pasted text as <pasted_content id="…">…</pasted_content id="…">: the prompt is what was pasted.
  text = text.replace(/<\/?pasted_content(?:\s+id="[^"]*")?>\n?/g, '');
  return text.trim() ? text : null;
}

// The name, and the one before it: Claude may write another chat's name into this one (see registry).
function setName(acc, name) {
  if (acc.name && acc.name !== name) acc.prevName = acc.name;
  acc.name = name;
}

// Fold parsed lines into acc. Later lines win for name/lastPrompt/lastTs.
function absorb(text, acc, { dropFirst, dropLast }) {
  const lines = text.split('\n');
  if (dropFirst) lines.shift();
  if (dropLast) lines.pop();
  for (const line of lines) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    switch (o.type) {
      case 'custom-title': if (o.customTitle) setName(acc, o.customTitle); break;
      case 'agent-name': if (o.agentName) setName(acc, o.agentName); break;
      case 'ai-title': if (o.aiTitle) acc.aiTitle = o.aiTitle; break;
      case 'last-prompt': if (o.lastPrompt) { acc.lastPromptLine = o.lastPrompt; acc.prompts.add(o.lastPrompt); } break;
      default: break;
    }
    if (o.cwd && !acc.cwd) acc.cwd = o.cwd;
    // /branch copies the conversation into a new session; every copied line names the session it came from.
    if (o.forkedFrom?.sessionId && !acc.forkedFrom) acc.forkedFrom = o.forkedFrom.sessionId;
    // Where the branch starts: the newest copied line (the copies keep the first chat's timestamps).
    if (o.forkedFrom?.sessionId && o.timestamp) {
      const t = Date.parse(o.timestamp);
      if (t > (acc.branchedAt || 0)) acc.branchedAt = t;
    }
    // Activity is the conversation only: a prompt, a tool result or a reply. Lines Claude writes when it merely starts
    // (resume: titles, hooks, meta lines, attachments) do not count, or opening a chat would move it up its project.
    if (o.timestamp && ((o.type === 'user' && !o.isMeta) || o.type === 'assistant')) {
      const t = Date.parse(o.timestamp);
      if (t && (!acc.lastTs || t > acc.lastTs)) acc.lastTs = t;
    }
    // "User messages" are all non-meta user lines (prompts and tool results): an empty session has < 2.
    if (o.type === 'user' && !o.isMeta) acc.userCount++;
    const p = promptText(o);
    if (p) acc.lastUserPrompt = p;
    if (o.type === 'assistant' && Array.isArray(o.message?.content)) {
      const t = o.message.content.filter((x) => x && x.type === 'text').map((x) => x.text).join('').trim();
      if (t) acc.lastReply = t;
    }
  }
}

async function readRange(fh, start, len) {
  const buf = Buffer.alloc(len);
  const { bytesRead } = await fh.read(buf, 0, len, start);
  return buf.subarray(0, bytesRead).toString('utf8');
}

async function parseFile(file, size, mtimeMs) {
  const acc = { name: null, prevName: null, aiTitle: null, cwd: null, forkedFrom: null, branchedAt: 0, lastTs: 0, lastPromptLine: null, lastUserPrompt: null, lastReply: null, userCount: 0, prompts: new Set() };
  const fh = await fs.promises.open(file, 'r');
  try {
    if (size <= HEAD + TAIL) {
      absorb(await readRange(fh, 0, size), acc, { dropFirst: false, dropLast: false });
    } else {
      absorb(await readRange(fh, 0, HEAD), acc, { dropFirst: false, dropLast: true });
      const headName = acc.name;
      const headPrev = acc.prevName;
      const headTitle = acc.aiTitle;
      const headPrompt = acc.lastPromptLine || acc.lastUserPrompt;
      acc.name = null;
      acc.prevName = null;
      acc.aiTitle = null;
      absorb(await readRange(fh, size - TAIL, TAIL), acc, { dropFirst: true, dropLast: false });
      if (!acc.name) {
        acc.name = headName;
        acc.prevName = headPrev;
      } else if (!acc.prevName) acc.prevName = headName && headName !== acc.name ? headName : headPrev;
      if (!acc.aiTitle) acc.aiTitle = headTitle;
      if (!acc.lastPromptLine && !acc.lastUserPrompt) acc.lastUserPrompt = headPrompt;
      // Claude appends big lines after a reply (a prompt_snapshot attachment can be 150 KB): look further back.
      if (!acc.lastReply && size > HEAD + TAIL) {
        const len = Math.min(size - HEAD, REPLY_WINDOW);
        const more = { ...acc, prompts: new Set(), lastReply: null };
        absorb(await readRange(fh, size - len, len), more, { dropFirst: true, dropLast: false });
        acc.lastReply = more.lastReply;
      }
    }
  } finally {
    await fh.close();
  }
  return {
    sessionId: path.basename(file, '.jsonl'),
    cwd: acc.cwd,
    name: acc.name,
    prevName: acc.prevName,
    aiTitle: acc.aiTitle,
    forkedFrom: acc.forkedFrom,
    branchedAt: acc.branchedAt || null,
    lastPrompt: acc.lastPromptLine || acc.lastUserPrompt || null,
    lastReply: acc.lastReply,
    lastActive: acc.lastTs || Math.round(mtimeMs),
    // Only the head and tail of big files are read, so this is a lower bound.
    userCount: Math.max(acc.userCount, acc.prompts.size),
  };
}

// ~/.claude/history.jsonl records every typed prompt with its sessionId: a cheap, complete count for
// sessions whose transcripts are too large to read in full. Read incrementally.
const HISTORY_FILE = path.join(CLAUDE_DIR, 'history.jsonl');
const history = { offset: 0, counts: new Map(), rest: '' };

function historyCounts() {
  let size = 0;
  try { size = fs.statSync(HISTORY_FILE).size; } catch { return history.counts; }
  if (size < history.offset) Object.assign(history, { offset: 0, counts: new Map(), rest: '' });
  if (size === history.offset) return history.counts;
  try {
    const fd = fs.openSync(HISTORY_FILE, 'r');
    const buf = Buffer.alloc(size - history.offset);
    fs.readSync(fd, buf, 0, buf.length, history.offset);
    fs.closeSync(fd);
    history.offset = size;
    const lines = (history.rest + buf.toString('utf8')).split('\n');
    history.rest = lines.pop();
    for (const line of lines) {
      const m = line.match(/"sessionId":"([0-9a-f-]{36})"/);
      if (m) history.counts.set(m[1], (history.counts.get(m[1]) || 0) + 1);
    }
  } catch {}
  return history.counts;
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const it = items[i++]; await fn(it); }
  }));
}

// Returns Map sessionId -> {sessionId, cwd, name, lastPrompt, lastActive, userCount, file}.
// Fresh read of one transcript, bypassing the scan cache (used for notifications).
export async function readTranscript(file) {
  const st = await fs.promises.stat(file);
  return parseFile(file, st.size, st.mtimeMs);
}

export async function scanTranscripts(accounts = [null]) {
  if (!loaded) loadCache();
  const seen = new Set();
  const todo = [];
  const projects = new Set(accounts.map(account => path.join(account || CLAUDE_DIR, 'projects')));
  for (const root of projects) {
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch {}
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dir = path.join(root, d.name);
      let files = [];
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const f of files) {
        if (!UUID_RE.test(f)) continue;
        const file = path.join(dir, f);
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        seen.add(file);
        const hit = cache.get(file);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) continue;
        todo.push({ file, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  }
  await pool(todo, 8, async ({ file, size, mtimeMs }) => {
    try {
      const info = await parseFile(file, size, mtimeMs);
      cache.set(file, { mtimeMs, size, info });
      dirty = true;
    } catch {}
  });
  for (const k of cache.keys()) if (!seen.has(k)) { cache.delete(k); dirty = true; }
  if (dirty) scheduleSave();
  const hist = historyCounts();
  const out = new Map();
  for (const [file, { info, mtimeMs }] of cache) {
    const prev = out.get(info.sessionId);
    if (!prev || info.lastActive > prev.lastActive) {
      out.set(info.sessionId, { ...info, file, mtimeMs, userCount: Math.max(info.userCount, hist.get(info.sessionId) || 0) });
    }
  }
  return out;
}
