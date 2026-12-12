// Spaces come from the contexts.json shared with `ctx`; projects are the root's immediate subdirectories.
import fs from 'node:fs';
import path from 'node:path';
import { CONTEXTS_FILE, CTX_BIN, HOME, HttpError, expandHome, isUnder, readJson, run, writeJsonAtomic } from './util.js';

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

// What a chat Real starts is told about its Space, so it keeps a project's things in the project's folder (asked to
// clone and branch from the Space root, agents put the copies at the Space level otherwise). Passed at launch
// (Claude's system prompt, Codex's developer instructions), never as a file in the user's folders. Null outside a
// Space with a folder.
export function spaceBrief(space, project) {
  if (!space?.root || space.id === OTHER_SPACE) return null;
  return `You are working in a Real Space "${space.title}" (${space.root}): an area of the user's work. Each `
    + 'first-level folder of the Space is a project. Keep everything that belongs to a project (copies of its '
    + 'repository, branches, data, notes) inside that project\'s folder; do not create new folders at the Space '
    + 'level unless the user asks.'
    + (project?.path ? ` This chat belongs to project ${project.title} (${project.path}).` : '');
}

// ---- create and remove (the New Space dialog, the Projects "+") ---------------------------------------------------

const tilde = (p) => (isUnder(p, HOME) && p !== HOME ? `~/${path.relative(HOME, p)}` : p);
const slug = (text) => String(text || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

// contexts.json as written by ctx, or a new one. A file that does not parse is never overwritten.
function readContexts() {
  if (!fs.existsSync(CONTEXTS_FILE)) return { contexts: {} };
  const raw = readJson(CONTEXTS_FILE, null);
  if (!raw || typeof raw !== 'object') throw new HttpError(500, { error: 'bad_config', message: `${tilde(CONTEXTS_FILE)} does not parse: fix it first` });
  if (!raw.contexts || typeof raw.contexts !== 'object') raw.contexts = {};
  return raw;
}

function writeContexts(raw) {
  writeJsonAtomic(CONTEXTS_FILE, raw);
  cfgCache.mtimeMs = -1;
  loadSpaces();
}

// Names are unique even when their case or surrounding whitespace differs. Keep the saved spelling.
function spaceTitle(value, raw, exceptId) {
  const title = String(value || '').trim();
  if (!title) throw new HttpError(400, { error: 'title_required', message: 'Name the Space' });
  if (title.length > 60) throw new HttpError(400, { error: 'bad_title', message: 'The name is too long (60 characters at most)' });
  const key = (name) => String(name).trim().normalize('NFKC').toLowerCase();
  const same = Object.entries({ ...raw.contexts, [OTHER_SPACE]: { title: 'Other' } })
    .find(([id, c]) => id !== exceptId && key(c.title || id) === key(title));
  if (same) throw new HttpError(409, { error: 'title_exists', spaceId: same[0], message: `A Space named ${title} already exists. Choose another name.` });
  return title;
}

// A Space is a folder: { title, folders: [root] } in contexts.json (ctx reads the same entry). The folder is created
// when it does not exist. Refused: the home folder or / (every chat would land there), a folder that is already
// a Space's root. → the new Space's id.
export function createSpace({ title, root } = {}) {
  const raw = readContexts();
  title = spaceTitle(title, raw);
  const where = String(root || '').trim();
  if (!where || !(where.startsWith('/') || where === '~' || where.startsWith('~/')))
    throw new HttpError(400, { error: 'bad_root', message: 'Pick a folder: a full path such as ~/work/acme' });
  const dir = expandHome(where);
  if (dir === path.parse(dir).root || dir === HOME || isUnder(HOME, dir))
    throw new HttpError(400, { error: 'too_broad', message: `${tilde(dir)} holds every other folder: pick one inside it, such as ~/work` });
  const same = loadSpaces().find((s) => s.root === dir);
  if (same) throw new HttpError(409, { error: 'exists', spaceId: same.id, message: `${tilde(dir)} is already the Space ${same.title}` });
  let stat = null;
  try { stat = fs.statSync(dir); } catch {}
  if (stat && !stat.isDirectory()) throw new HttpError(400, { error: 'not_a_folder', message: `${tilde(dir)} is a file, not a folder` });
  if (!stat) fs.mkdirSync(dir, { recursive: true });
  const base = slug(title) || slug(path.basename(dir)) || 'space';
  let id = base;
  for (let i = 2; raw.contexts[id] || id === OTHER_SPACE; i++) id = `${base}-${i}`;
  raw.contexts[id] = { title, folders: [tilde(dir)] };
  writeContexts(raw);
  return { id, created: !stat };
}

// Change only the title: the id keeps chats, accounts and saved windows attached to the same Space.
export function renameSpace(id, title) {
  const raw = readContexts();
  if (id === OTHER_SPACE || !Object.hasOwn(raw.contexts, id)) throw new HttpError(404, { error: 'not_found', message: `no Space ${id}` });
  raw.contexts[id].title = spaceTitle(title, raw, id);
  writeContexts(raw);
  return { id };
}

// Removes the Space from contexts.json (Real and ctx forget it). Its folder, chats and window snapshots stay.
export function removeSpace(id) {
  const raw = readContexts();
  if (!raw.contexts[id]) throw new HttpError(404, { error: 'not_found', message: `no Space ${id}` });
  delete raw.contexts[id];
  writeContexts(raw);
  return { ok: true };
}

// A project is a folder in the Space root: creates <root>/<name>. → { id, title, path }
export function createProject(space, name) {
  name = String(name || '').trim();
  if (!space.root) throw new HttpError(400, { error: 'no_root', message: `${space.title} has no folder` });
  if (!name) throw new HttpError(400, { error: 'name_required', message: 'Name the project' });
  if (name.length > 80 || /[/\\:\0]/.test(name) || name.startsWith('.'))
    throw new HttpError(400, { error: 'bad_name', message: 'A project name is a folder name: no / or :, and not starting with a dot' });
  const dir = path.join(space.root, name);
  if (fs.existsSync(dir)) throw new HttpError(409, { error: 'exists', message: `${tilde(dir)} already exists` });
  fs.mkdirSync(space.root, { recursive: true });
  fs.mkdirSync(dir);
  projCache.delete(space.id);
  return { id: name, title: name, path: dir };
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
