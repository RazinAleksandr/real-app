// Spaces come from the contexts.json shared with `ctx`; projects are the root's immediate subdirectories.
import fs from 'node:fs';
import path from 'node:path';
import { CONTEXTS_FILE, CTX_BIN, expandHome, isUnder, readJson, run } from './util.js';

export const OTHER_SPACE = 'other';

let cfgCache = { mtimeMs: -1, spaces: [] };

export function loadSpaces() {
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(CONTEXTS_FILE).mtimeMs; } catch {}
  if (mtimeMs === cfgCache.mtimeMs) return cfgCache.spaces;
  const raw = readJson(CONTEXTS_FILE, { contexts: {} });
  const spaces = Object.entries(raw.contexts || {}).map(([id, c]) => {
    const folders = (c.folders || []).map(expandHome);
    const root = expandHome(c.root || folders[0] || null);
    return {
      id,
      title: c.title || id,
      root,
      chromeProfile: c.chrome_profile || null,
      claudeConfigDir: c.claude_config_dir ? path.resolve(expandHome(c.claude_config_dir)) : null,
      codexHome: c.codex_home ? path.resolve(expandHome(c.codex_home)) : null,
      folders,
      overrides: c.projects && typeof c.projects === 'object' ? c.projects : {},
      ignore: new Set(Array.isArray(c.ignore) ? c.ignore : []),
    };
  });
  cfgCache = { mtimeMs, spaces };
  projCache.clear();
  return spaces;
}

export function getSpace(idOrTitle) {
  if (!idOrTitle) return null;
  const spaces = loadSpaces();
  const q = String(idOrTitle).toLowerCase();
  return spaces.find((s) => s.id === idOrTitle) || spaces.find((s) => s.id.toLowerCase() === q || s.title.toLowerCase() === q) || null;
}

const projCache = new Map(); // spaceId -> {at, projects}

// [{id, title, path}] — non-hidden immediate subdirectories of root, merged with overrides, minus ignore.
export function discoverProjects(space) {
  const hit = projCache.get(space.id);
  if (hit && Date.now() - hit.at < 10000) return hit.projects;
  const out = new Map();
  if (space.root) {
    let entries = [];
    try { entries = fs.readdirSync(space.root, { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (e.name.startsWith('.') || space.ignore.has(e.name)) continue;
      const p = path.join(space.root, e.name);
      let isDir = e.isDirectory();
      if (!isDir && e.isSymbolicLink()) { try { isDir = fs.statSync(p).isDirectory(); } catch {} }
      if (isDir) out.set(e.name, { id: e.name, title: e.name, path: p });
    }
  }
  for (const [id, o] of Object.entries(space.overrides)) {
    if (space.ignore.has(id)) continue;
    const ov = o && typeof o === 'object' ? o : {};
    const p = ov.path ? expandHome(ov.path) : space.root ? path.join(space.root, id) : null;
    if (!out.has(id) && !(p && fs.existsSync(p))) continue;
    out.set(id, { id, title: ov.title || out.get(id)?.title || id, path: p });
  }
  const projects = [...out.values()];
  projCache.set(space.id, { at: Date.now(), projects });
  return projects;
}

// cwd → {spaceId, projectId}. Longest matching root wins; other folders of a Space map to Space level.
export function locate(cwd) {
  if (!cwd) return { spaceId: OTHER_SPACE, projectId: null };
  let best = null;
  for (const s of loadSpaces()) {
    if (s.root && isUnder(cwd, s.root) && (!best || s.root.length > best.len)) best = { s, len: s.root.length, viaRoot: true };
    for (const f of s.folders) {
      if (f !== s.root && isUnder(cwd, f) && (!best || f.length > best.len)) best = { s, len: f.length, viaRoot: false };
    }
  }
  if (!best) return { spaceId: OTHER_SPACE, projectId: null };
  const { s, viaRoot } = best;
  if (!viaRoot) return { spaceId: s.id, projectId: null };
  const rel = path.relative(s.root, cwd);
  if (!rel) return { spaceId: s.id, projectId: null };
  const seg = rel.split(path.sep)[0];
  if (seg.startsWith('.') || s.ignore.has(seg)) return { spaceId: s.id, projectId: null };
  // Projects with a custom path: match by path first.
  for (const p of discoverProjects(s)) {
    if (p.path && p.id !== seg && isUnder(cwd, p.path)) return { spaceId: s.id, projectId: p.id };
  }
  return { spaceId: s.id, projectId: seg };
}

export function projectPath(space, projectId) {
  if (!projectId) return space.root;
  const p = discoverProjects(space).find((x) => x.id === projectId || x.title.toLowerCase() === String(projectId).toLowerCase());
  return p ? p.path : null;
}

export function findProject(space, projectIdOrTitle) {
  if (!projectIdOrTitle) return null;
  const q = String(projectIdOrTitle).toLowerCase();
  const list = discoverProjects(space);
  return list.find((p) => p.id === projectIdOrTitle) || list.find((p) => p.id.toLowerCase() === q || p.title.toLowerCase() === q) || null;
}

// ---- ctx (window state and actions) --------------------------------------------------------

let winCache = { at: 0, map: null, pending: null };

async function fetchWindows() {
  const r = await run(CTX_BIN, ['list', '--json'], { timeout: 8000 });
  if (r.code !== 0) return null;
  try {
    const data = JSON.parse(r.stdout);
    const map = new Map();
    for (const c of data.contexts || []) {
      map.set(c.name, { chromeWindows: c.live?.chrome_windows ?? 0, vscodeOpen: !!c.live?.vscode_open, savedAt: c.saved_at || null });
    }
    return map;
  } catch {
    return null;
  }
}

// Cached for 5 s; a stale value is returned while a refresh runs in the background.
export async function getWindows() {
  const age = Date.now() - winCache.at;
  if (winCache.map && age < 5000) return winCache.map;
  if (!winCache.pending) {
    winCache.pending = fetchWindows().then((map) => {
      winCache = { at: Date.now(), map, pending: null };
      return map;
    });
  }
  if (winCache.map && age < 60000) return winCache.map;
  return winCache.pending;
}

export function invalidateWindows() {
  winCache.at = 0;
}

// Save Spaces with open windows every `seconds` (ctx autosave writes only when something changed).
export function startAutosave(seconds) {
  if (!seconds || seconds < 5) return null;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const r = await run(CTX_BIN, ['autosave', '--quiet'], { timeout: 30000 });
      if (r.code !== 0) console.error('[orbit] autosave failed:', (r.stderr || r.stdout).trim().slice(0, 300));
      invalidateWindows();
    } finally {
      running = false;
    }
  }, seconds * 1000);
  timer.unref?.();
  return timer;
}

export async function ctxAction(spaceId, action) {
  const r = await run(CTX_BIN, [action, spaceId], { timeout: 60000 });
  invalidateWindows();
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}
