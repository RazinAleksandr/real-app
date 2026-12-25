// Spaces come from the contexts.json shared with `ctx`; projects are the root's immediate subdirectories, with the
// copies of one Git repository (a clone and its worktrees) counted as one project.
import fs from 'node:fs';
import path from 'node:path';
import { CONTEXTS_FILE, CTX_BIN, HOME, HttpError, expandHome, isUnder, readJson, realPath, run, writeJsonAtomic } from './util.js';
import { hasCtx } from './host.js';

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

// ---- copies of one repository --------------------------------------------------------------------------------------
// Read from Git's own files, never by running `git` (the folders are polled every 2 s): a clone's `.git` folder is
// the repository; a worktree's `.git` file says `gitdir: <repo>/worktrees/<name>`, whose `commondir` leads back.

const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const real = (p) => { try { return realPath(p); } catch { return path.resolve(p); } };

// The branch a HEAD file names (`ref: refs/heads/x` → x), or its commit for a detached HEAD.
function headBranch(gitdir) {
  const head = (readText(path.join(gitdir, 'HEAD')) || '').trim();
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
  return ref ? ref[1] : head ? head.slice(0, 7) : null;
}

// A folder's repository: { common: the shared git folder, gitdir: this copy's, bare, branch }, or null.
export function gitOf(dir) {
  const dotgit = path.join(dir, '.git');
  let st;
  try { st = fs.statSync(dotgit); } catch { return null; }
  let gitdir = dotgit;
  if (!st.isDirectory()) {
    const m = /^gitdir:\s*(.+)$/m.exec(readText(dotgit) || '');
    if (!m) return null;
    gitdir = path.resolve(dir, m[1].trim());
  }
  const commondir = (readText(path.join(gitdir, 'commondir')) || '').trim();
  const common = real(commondir ? path.resolve(gitdir, commondir) : gitdir);
  const bare = /^\s*bare\s*=\s*true\s*$/m.test(readText(path.join(common, 'config')) || '');
  return { common, gitdir, bare, branch: bare && gitdir === dotgit ? null : headBranch(gitdir) };
}

// The worktrees a repository lists (<common>/worktrees/<name>/gitdir → <copy>/.git), the ones still on disk.
function worktreesOf(common) {
  let names = [];
  try { names = fs.readdirSync(path.join(common, 'worktrees')); } catch {}
  const out = [];
  for (const n of names) {
    const meta = path.join(common, 'worktrees', n);
    const file = (readText(path.join(meta, 'gitdir')) || '').trim();
    const dir = file && path.dirname(path.resolve(meta, file));
    if (dir && fs.existsSync(path.join(dir, '.git'))) out.push({ path: dir, branch: headBranch(meta) });
  }
  return out;
}

// One project per repository among the root's folders. The main copy (a clone's own folder, else the copy on the
// repository's default branch) comes first and names the project; a folder that holds a bare repository and its
// worktrees (`api/.git` + `api/api-main/`…) is the project itself. Copies an agent made in a hidden folder
// (`.claude/worktrees/`, `~/.codex/worktrees/`) are not offered to run in, though their chats belong here (locate).
function groupCopies(space, dirs) {
  const byRepo = new Map();
  for (const d of dirs) {
    const g = gitOf(d.path);
    if (!g) continue;
    if (!byRepo.has(g.common)) byRepo.set(g.common, []);
    byRepo.get(g.common).push({ ...d, git: g });
  }
  const projects = new Map();
  for (const [common, members] of byRepo) {
    const holder = members.find((m) => m.git.bare && isUnder(common, real(m.path)));
    const defaultBranch = headBranch(common);
    const clone = members.find((m) => !m.git.bare && real(m.git.gitdir) === common);
    const named = holder || clone || members.find((m) => m.git.branch === defaultBranch)
      || [...members].sort((a, b) => a.name.localeCompare(b.name))[0];
    // Keyed by the resolved path: Git records worktrees by theirs (/private/var/… for /var/…).
    const base = real(space.root);
    const hidden = (p) => path.relative(base, real(p)).split(path.sep).some((x) => x.startsWith('.') && x !== '..');
    const copies = new Map();
    for (const m of members) if (m !== holder) copies.set(real(m.path), { path: m.path, branch: m.git.branch });
    for (const w of worktreesOf(common)) if (!copies.has(real(w.path)) && !hidden(w.path)) copies.set(real(w.path), w);
    const list = [...copies.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, c]) => c);
    const main = (clone && list.find((c) => c.path === clone.path)) || list.find((c) => c.branch === defaultBranch) || list[0] || null;
    const checkouts = main ? [main, ...list.filter((c) => c !== main)] : [];
    projects.set(named.name, {
      id: named.name, title: named.name, path: named.path, git: common,
      checkouts: checkouts.map((c, i) => ({ path: c.path, branch: c.branch || null, main: i === 0 })),
      aliases: members.filter((m) => m !== named).map((m) => m.name),
    });
  }
  return projects;
}

// [{id, title, path, checkouts?, aliases?}] — non-hidden immediate subdirectories of root (the copies of one
// repository as one project), merged with overrides, minus ignore.
export function discoverProjects(space, force = false) {
  const hit = projCache.get(space.id);
  if (!force && hit && Date.now() - hit.at < 10000) return hit.projects;
  const out = new Map();
  if (space.root) {
    let entries = [];
    try { entries = fs.readdirSync(space.root, { withFileTypes: true }); } catch {}
    const dirs = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || space.ignore.has(e.name)) continue;
      const p = path.join(space.root, e.name);
      let isDir = e.isDirectory();
      if (!isDir && e.isSymbolicLink()) { try { isDir = fs.statSync(p).isDirectory(); } catch {} }
      if (isDir) dirs.push({ name: e.name, path: p });
    }
    const grouped = groupCopies(space, dirs);
    const copyOf = new Set([...grouped.values()].flatMap((g) => g.aliases));
    for (const d of dirs) {
      if (grouped.has(d.name)) out.set(d.name, grouped.get(d.name));
      else if (!copyOf.has(d.name)) out.set(d.name, { id: d.name, title: d.name, path: d.path });
    }
  }
  const aliases = new Set([...out.values()].flatMap((p) => p.aliases || []));
  for (const [id, o] of Object.entries(space.overrides)) {
    if (space.ignore.has(id) || aliases.has(id)) continue;
    const ov = o && typeof o === 'object' ? o : {};
    const p = ov.path ? expandHome(ov.path) : space.root ? path.join(space.root, id) : null;
    if (!out.has(id) && !(p && fs.existsSync(p))) continue;
    out.set(id, { ...out.get(id), id, title: ov.title || out.get(id)?.title || id, path: p });
  }
  const projects = [...out.values()];
  projCache.set(space.id, { at: Date.now(), projects });
  return projects;
}

// Folder changes happen outside Real too. Keep this scan independent of slow agent commands, and its snapshot
// separate from the discovery cache: an API request may read new projects before the next poll can announce them.
export function startProjectPolling(onChange, intervalMs = 2000) {
  const snapshot = () => JSON.stringify(loadSpaces().map(s => [s.id, s.title, s.root,
    discoverProjects(s, true).slice().sort((a, b) => a.id.localeCompare(b.id)),
  ]).sort((a, b) => a[0].localeCompare(b[0])));
  let previous = snapshot();
  const timer = setInterval(() => {
    const next = snapshot();
    if (next === previous) return;
    previous = next;
    onChange();
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

// The repository a folder belongs to (its own or an enclosing copy's), cached: locate() runs for every chat on
// every registry refresh.
const repoCache = new Map(); // cwd -> {at, common}
function repoOf(cwd) {
  const hit = repoCache.get(cwd);
  if (hit && Date.now() - hit.at < 10000) return hit.common;
  let common = null;
  for (let cur = cwd; cur && cur !== path.dirname(cur); cur = path.dirname(cur)) {
    if (!fs.existsSync(path.join(cur, '.git'))) continue;
    common = gitOf(cur)?.common || null;
    break;
  }
  repoCache.set(cwd, { at: Date.now(), common });
  return common;
}

// A Space's folder or a project in it can be a link (~/work → /Volumes/Disk/work): the agents record the resolved folder of
// a chat, so it is put back under the folder Real knows. Links are read again every 10 s: a disk can come later.
let linkCache = { at: 0, spaces: null, links: [] };
function throughLink(cwd) {
  const spaces = loadSpaces();
  if (linkCache.spaces !== spaces || Date.now() - linkCache.at > 10000) {
    const folders = new Set(spaces.flatMap((s) => [s.root, ...s.folders, ...discoverProjects(s).map((p) => p.path)]).filter(Boolean));
    linkCache = { at: Date.now(), spaces, links: [...folders].map((folder) => ({ folder, real: real(folder) })).filter((l) => l.real !== l.folder) };
  }
  let best = null;
  for (const l of linkCache.links) if (isUnder(cwd, l.real) && (!best || l.real.length > best.real.length)) best = l;
  return best && path.join(best.folder, path.relative(best.real, cwd));
}

// A project id as saved before its copies were grouped (`real-feat-x`) → the project that has it now.
export function projectIdIn(space, id) {
  if (!space || !id) return id;
  return discoverProjects(space).find((p) => p.aliases?.includes(id))?.id || id;
}

// cwd → {spaceId, projectId}. Longest matching root wins; other folders of a Space map to Space level. A copy of a
// project's repository outside every Space (a worktree the Codex app or Conductor made) belongs to that project.
export function locate(cwd) {
  if (!cwd) return { spaceId: OTHER_SPACE, projectId: null };
  const found = locateIn(cwd);
  if (found.spaceId !== OTHER_SPACE) return found;
  const linked = throughLink(cwd);
  if (linked) return locateIn(linked);
  const common = repoOf(cwd);
  if (common) {
    for (const s of loadSpaces()) {
      const p = discoverProjects(s).find((x) => x.git === common);
      if (p) return { spaceId: s.id, projectId: p.id };
    }
  }
  return found;
}

function locateIn(cwd) {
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
  return { spaceId: s.id, projectId: projectIdIn(s, seg) };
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
  return list.find((p) => p.id === projectIdOrTitle) || list.find((p) => p.id.toLowerCase() === q || p.title.toLowerCase() === q)
    || list.find((p) => p.aliases?.includes(projectIdOrTitle)) || null;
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

// What a folder would be as a Space's folder, for the New Space dialog to warn before it is made:
//   repository   it is a Git repository (or inside one): its folders (src, docs) would become projects
//   holdsCopies  its folders are all copies of one repository (or it holds a bare one): they would be one project,
//                the whole Space; the folder above is the Space
//   copies       [[names]]: folders here that are copies of one repository, shown as one project
export function inspectFolder(where) {
  const dir = path.resolve(expandHome(String(where || '').trim()) || '.');
  let st;
  try { st = fs.statSync(dir); } catch {}
  if (!String(where || '').trim() || !st?.isDirectory()) return { path: dir, exists: false };
  let repository = false;
  let holdsCopies = false;
  for (let cur = dir; cur !== path.dirname(cur); cur = path.dirname(cur)) {
    if (!fs.existsSync(path.join(cur, '.git'))) continue;
    const g = gitOf(cur);
    if (g?.bare) holdsCopies = cur === dir;
    else if (g) repository = true;
    break;
  }
  const dirs = [];
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.name.startsWith('.') && (e.isDirectory() || e.isSymbolicLink())) dirs.push({ name: e.name, path: path.join(dir, e.name) });
    }
  } catch {}
  const copies = [...groupCopies({ root: dir }, dirs).values()].filter((p) => p.aliases.length).map((p) => [p.id, ...p.aliases]);
  if (!repository && copies.length === 1 && copies[0].length === dirs.length) holdsCopies = true;
  return { path: dir, exists: true, repository, holdsCopies, copies };
}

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
  // A full path (C:\work\acme on Windows), or one in the home folder (~/work/acme; ~\work\acme on Windows too).
  const full = path.isAbsolute(where) && (process.platform !== 'win32' || /^([a-z]:[\\/]|\\\\)/i.test(where));
  if (!where || !(full || where === '~' || where.startsWith('~/') || (process.platform === 'win32' && where.startsWith('~\\'))))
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
// A Space's windows: in Real.app on the Mac, the Chrome, VS Code, Cursor and Finder windows on the Space's desktops
// (ctx reads Real.app's desktops.json), saved per desktop; elsewhere its Chrome profile and its folders.

let winCache = { at: 0, map: null, pending: null };

// ctx must use the same contexts.json the server reads (a test server points ORBIT_CONTEXTS_FILE elsewhere).
function ctxEnv() {
  if (CONTEXTS_FILE === path.join(HOME, '.config', 'contexts', 'contexts.json')) return undefined;
  return { ...process.env, CONTEXTS_HOME: path.dirname(CONTEXTS_FILE) };
}

const WINDOW_KINDS = new Set(['chrome', 'code', 'cursor', 'finder']);

// One window as the sidebar lists it: desktop (1, 2, …), kind, title, detail, and its folder or macOS window number.
function windowItem(w) {
  if (!w || !WINDOW_KINDS.has(w.kind)) return null;
  return {
    desktop: Number(w.desktop) || 1, kind: w.kind, title: String(w.title || ''), detail: String(w.detail || ''),
    ...(w.folder && { folder: w.folder }), ...(w.wid && { wid: Number(w.wid) }),
    ...(w.key && { key: String(w.key) }), ...(typeof w.open === 'boolean' && { open: w.open }),
    ...(Array.isArray(w.tabs) && { tabs: w.tabs.map((t) => ({ title: String(t.title || ''), url: String(t.url || '') })) }),
  };
}

export function parseCtxList(stdout) {
  const data = JSON.parse(stdout);
  const map = new Map();
  for (const c of data.contexts || []) {
    const list = (c.windows || []).map(windowItem).filter(Boolean);
    map.set(c.name, {
      chromeWindows: c.live?.chrome_windows ?? 0,
      vscodeOpen: !!c.live?.vscode_open,
      windowCount: c.live?.window_count ?? null,
      savedAt: c.saved_at || null,
      mode: c.mode === 'desktops' ? 'desktops' : 'single',
      desktops: Array.isArray(c.desktops) ? c.desktops.map(Number).filter((n) => n > 0) : [],
      here: Number(c.here) || null,
      list,
      need: (c.need || []).map((n) => ({ kind: n.kind, app: n.app, folder: n.folder, title: n.title, files: n.files || [], ...(n.reason && { reason: n.reason }) })),
    });
  }
  return map;
}

async function fetchWindows() {
  const r = await run(CTX_BIN, ['list', '--json'], { timeout: 8000, env: ctxEnv() });
  if (r.code !== 0) return null;
  try {
    return parseCtxList(r.stdout);
  } catch {
    return null;
  }
}

// Cached for 5 s; a stale value is returned while a refresh runs in the background.
export async function getWindows() {
  if (!hasCtx()) return null; // no window state off the Mac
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
      const r = await run(CTX_BIN, ['autosave', '--quiet'], { timeout: 30000, env: ctxEnv() });
      if (r.code !== 0) console.error('[orbit] autosave failed:', (r.stderr || r.stdout).trim().slice(0, 300));
      invalidateWindows();
    } finally {
      running = false;
    }
  }, seconds * 1000);
  timer.unref?.();
  return timer;
}

// ctx prints its JSON result last on stdout (close, close-window); older ctx has no --json.
function lastJson(stdout) {
  const line = stdout.trim().split('\n').pop() || '';
  try { return line.startsWith('{') ? JSON.parse(line) : null; } catch { return null; }
}

// open | close | save | focus | autosave, for the whole Space. `desktop` (open): only the windows saved on that
// desktop of the Space; Real.app opens one desktop at a time.
export async function ctxAction(spaceId, action, { desktop } = {}) {
  let args = [action, spaceId];
  if (action === 'open' && Number.isInteger(desktop) && desktop > 0) args.push('--desktop', String(desktop));
  if (action === 'close' || action === 'open') args.push('--json');
  if (action === 'autosave') args = ['autosave', '--quiet', '--space', spaceId];
  let r = await run(CTX_BIN, args, { timeout: 60000, env: ctxEnv() });
  if (args.includes('--json') && r.code === 2 && /unrecognized arguments/.test(r.stderr)) {
    r = await run(CTX_BIN, args.filter((a) => a !== '--json'), { timeout: 60000, env: ctxEnv() }); // an older ctx
  }
  invalidateWindows();
  const result = args.includes('--json') && r.code === 0 ? lastJson(r.stdout) : null;
  if (result) {
    const log = (r.stderr || '').trim();
    return { ok: true, output: [log, result.summary].filter(Boolean).join('\n'), need: result.need || [] };
  }
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}

// Change the saved windows of a Space that is not open on its own desktops: what Enter opens next. `edit` is ctx's
// ({op: 'remove'|'restore'|'remove-tab'|'add-tab'|'add'|'move'|'add-desktop'|'remove-desktop', …}, SPEC.md); the answer
// has the edit that takes it back.
export async function ctxEdit(spaceId, edit) {
  if (!edit || typeof edit !== 'object' || typeof edit.op !== 'string') throw new HttpError(400, { error: 'bad_edit', message: 'op is required' });
  const r = await run(CTX_BIN, ['edit', spaceId, JSON.stringify(edit)], { timeout: 30000, env: ctxEnv() });
  invalidateWindows();
  const result = r.code === 0 ? lastJson(r.stdout) : null;
  if (!result) throw new HttpError(400, { error: 'bad_edit', message: (r.stderr || r.stdout).trim().replace(/^ctx: /, '') || 'The list did not change.' });
  return { ok: true, summary: result.summary || '', undo: result.undo || null };
}

// One VS Code or Cursor window that a Close left open: bring it forward, or save its files and close it.
export async function ctxWindowAction(spaceId, action, { folder, save } = {}) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new HttpError(400, { error: 'bad_folder', message: 'folder must be an absolute path' });
  const args = action === 'show' ? ['show-window', spaceId, '--folder', folder] : ['close-window', spaceId, '--folder', folder, '--json', ...(save ? ['--save'] : [])];
  const r = await run(CTX_BIN, args, { timeout: 60000, env: ctxEnv() });
  invalidateWindows();
  const result = action === 'close' && r.code === 0 ? lastJson(r.stdout) : null;
  if (result) return { ok: !!result.ok, output: result.summary || '', need: result.need || [] };
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}
