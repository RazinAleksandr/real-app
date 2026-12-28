// Small shared helpers: time, fuzzy matching, status, storage, platform.

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl+';
export const CLOSE_ALL_KBD = isMac ? '⌥⌘W' : 'Ctrl+Alt+W';
// The Wall's keys (App.jsx): zoom the focused tile, the next chat that needs input, move between tiles, add from ⌘K.
// The Wall's keys. Elsewhere it opens with Ctrl+Shift+E: Ctrl+E is the end of the line in the chats' terminals.
export const WALL_KBD = isMac
  ? { open: '⌘E', zoom: '⇧⌘⏎', next: '⇧⌘I', move: '⌥⌘ arrows', add: '⌥⏎' }
  : { open: 'Ctrl+Shift+E', zoom: 'Ctrl+Shift+Enter', next: 'Ctrl+Shift+I', move: 'Ctrl+Alt+arrows', add: 'Alt+Enter' };
// A click with the modifier that means "open it" (⌘ on a Mac, Ctrl elsewhere).
export const modClick = (e) => !!(isMac ? e?.metaKey : e?.ctrlKey || e?.metaKey);
export const ALT_CLICK = isMac ? '⌥-click' : 'Alt+click';
// Real's computer in a text: "Open it on the Mac".
export const hostName = () => ({ windows: 'PC', server: 'server' })[hostCaps.host] || 'Mac';

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

export function relTime(ms, now = Date.now()) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d}d`;
  const w = Math.round(d / 7);
  if (w < 9) return `${w}w`;
  return `${Math.round(d / 30)}mo`;
}

export function fullTime(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString();
}

export const STATUS_LABEL = {
  working: 'Working',
  needs_input: 'Needs input',
  idle: 'Open',
  failed: 'Failed',
  live_elsewhere: 'Open in another terminal',
  dormant: 'Not running',
  unknown: 'Activity unknown',
};

// What a status dot shows. "Open" means the process runs and waits: an idle background session, or a chat
// running in another terminal (VS Code). Everything without a process is "off" (not running).
export function stateOf(a) {
  if (!a) return 'off';
  switch (a.status) {
    case 'unknown':
      return 'unknown';
    case 'working':
      return 'working';
    case 'needs_input':
      return 'needs_input';
    case 'failed':
      return 'failed';
    case 'live_elsewhere':
      return 'elsewhere';
    case 'idle':
      return a.attachable === false ? 'off' : 'open';
    default:
      return 'off';
  }
}
export const STATE_LABEL = {
  working: 'Working',
  needs_input: 'Needs input',
  failed: 'Failed',
  open: 'Open (running, idle)',
  elsewhere: 'Open in another terminal (VS Code)',
  off: 'Not running',
  unknown: 'Activity unknown',
};
export const isOpenState = (st) => st === 'open' || st === 'elsewhere';

export const STATUS_ORDER = { needs_input: 0, working: 1, failed: 2, idle: 3, live_elsewhere: 4, unknown: 5, dormant: 6 };

// Chats of one project (or General), the same on the Mac, the phone and the iPhone: pinned first in the order they were
// pinned (pins from before pin times were kept come first, by name), then the most recent.
export function sortChats(list) {
  const pinRank = (a) => (a.pinnedAt == null ? -1 : a.pinnedAt);
  return [...list].sort((a, b) => {
    if (!!b.pinned - !!a.pinned) return !!b.pinned - !!a.pinned;
    if (a.pinned) return pinRank(a) - pinRank(b) || a.name.localeCompare(b.name);
    return (b.lastActive || 0) - (a.lastActive || 0);
  });
}

// Where a chat stands on the phone's Home: needs (waits for you), working, open (runs and is free; failed too, its
// process is there), or asleep (no process).
export function liveGroup(a) {
  const st = stateOf(a);
  if (st === 'needs_input') return 'needs';
  if (st === 'working') return 'working';
  if (st === 'off' || st === 'unknown') return 'asleep';
  return 'open';
}

// Asleep, not pinned and untouched for 2 days: behind "Show N older" in a project. A project never shows only that
// line: if nothing else is left, its 3 newest chats stay. `list` is sorted (sortChats).
export const OLDER_MS = 2 * 86400e3;
export function splitOlder(list, now = Date.now()) {
  const old = (a) => !a.pinned && liveGroup(a) === 'asleep' && now - (a.lastActive || 0) > OLDER_MS;
  let shown = list.filter((a) => !old(a));
  if (!shown.length) shown = list.slice(0, 3);
  const keep = new Set(shown);
  return { shown, older: list.filter((a) => !keep.has(a)) };
}

// A Space's rows on the phone (the iPhone app's RealKit ChatOrder.spaceRows, the same cases in the web smoke test):
// `projects` in the list's order (sortProjects), null for General; `chats` the Space's live chats. Active (`shown`):
// the projects with a chat in the last 14 days, in their order; Older: the quiet ones and the ones without chats;
// `general`: General has chats. When nothing moved lately, the 3 projects with the newest chats stay in `shown` and
// `quiet` is set, so the section says Recent. `keep`: projects made on this screen, shown though they have no chats.
export const QUIET_MS = 14 * 86400e3;
export function spaceRows(projects, chats, now = Date.now(), keep = new Set()) {
  const newest = new Map();
  for (const a of chats) if (a.projectId) newest.set(a.projectId, Math.max(newest.get(a.projectId) ?? 0, a.lastActive || 0));
  const ids = projects.filter((p) => p != null);
  let shown = ids.filter((p) => keep.has(p) || (newest.has(p) && now - newest.get(p) <= QUIET_MS));
  let quiet = false;
  if (!shown.some((p) => newest.has(p))) {
    const recent = ids.filter((p) => newest.has(p)).sort((x, y) => newest.get(y) - newest.get(x)).slice(0, 3);
    shown = ids.filter((p) => shown.includes(p) || recent.includes(p));
    quiet = recent.length > 0;
  }
  const out = new Set(shown);
  return { shown, older: ids.filter((p) => !out.has(p)), general: projects.includes(null), quiet };
}

// Projects are found by place, so they keep it: A–Z, ignoring case.
export const byTitle = (x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' });

// Where a Space's notes are, for AJournal's home: its projects with notes in `order` (the Spaces tab's, taken when
// AJournal opens), then projects that order does not have, by name; General (null) last. The same rules as the iPhone
// app (RealKit JournalHome.places).
export function notePlaces(notes, order, title) {
  const used = new Set(notes.map((n) => n.projectId).filter(Boolean));
  const known = order.filter((p) => used.has(p));
  const rest = [...used].filter((p) => !known.includes(p)).sort((x, y) => title(x).localeCompare(title(y), undefined, { numeric: true, sensitivity: 'base' }));
  return [...known, ...rest, ...(notes.some((n) => !n.projectId) ? [null] : [])];
}

// AJournal's line of insights, from when its notes were written: weeks in a row (Monday first) with a note, up to this
// week, or to last week while this one has none yet; this year's notes and the days they were written on (RealKit
// JournalHome.insights).
export function journalInsights(dates, now = Date.now()) {
  const day = (ms) => new Date(ms).setHours(0, 0, 0, 0);
  const week = (ms, back = 0) => {
    const d = new Date(day(ms));
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - back * 7);
    return d.getTime();
  };
  const seen = new Set(dates.map((ms) => week(ms)));
  let at = seen.has(week(now)) ? 0 : 1;
  let weeks = 0;
  for (; seen.has(week(now, at)); at++) weeks++;
  const year = dates.filter((ms) => new Date(ms).getFullYear() === new Date(now).getFullYear());
  return { weeks, year: year.length, days: new Set(year.map(day)).size };
}

// How a Space lists its projects (the ↑↓ menu by Projects). Each device remembers its choice, one for the sidebar
// (default Name: a project keeps its place) and one for the phone and the narrow window (default Recent activity).
export const PROJECT_SORTS = [
  { id: 'recent', label: 'Recent activity' },
  { id: 'name', label: 'Name' },
  { id: 'chats', label: 'Chats' },
];

// A Space's projects, `{ title, items }` with `items` its live chats: those with chats in the chosen order (ties by
// name), then the empty ones A–Z. The same rules as the iPhone app (RealKit ChatOrder.spaceProjects).
export function sortProjects(list, by) {
  const newest = (g) => Math.max(0, ...g.items.map((a) => a.lastActive || 0));
  const cmp =
    by === 'recent' ? (x, y) => newest(y) - newest(x) || byTitle(x.title, y.title)
    : by === 'chats' ? (x, y) => y.items.length - x.items.length || byTitle(x.title, y.title)
    : (x, y) => byTitle(x.title, y.title);
  const full = list.filter((g) => g.items.length).sort(cmp);
  const empty = list.filter((g) => !g.items.length).sort((x, y) => byTitle(x.title, y.title));
  return [...full, ...empty];
}

// Fuzzy subsequence score. Returns -1 when the query does not match.
export function fuzzyScore(query, text) {
  if (!query) return 0;
  if (!text) return -1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) {
    // contiguous match: strong, extra for word start / prefix
    const atStart = direct === 0 || /[\s\-_/.]/.test(t[direct - 1]);
    return 100 + (atStart ? 40 : 0) + (direct === 0 ? 20 : 0) - t.length * 0.1;
  }
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    if (ch === ' ') continue;
    let found = -1;
    while (ti < t.length) {
      if (t[ti] === ch) { found = ti; break; }
      ti++;
    }
    if (found < 0) return -1;
    const wordStart = found === 0 || /[\s\-_/.]/.test(t[found - 1]);
    score += 1 + (found === prev + 1 ? 4 : 0) + (wordStart ? 6 : 0);
    prev = found;
    ti = found + 1;
  }
  return score - t.length * 0.05;
}

export function bestScore(query, fields) {
  let best = -1;
  fields.forEach((f, i) => {
    const s = fuzzyScore(query, f);
    if (s >= 0) best = Math.max(best, s - i * 8);
  });
  return best;
}

// ?demo=app: the sample world opened from Real itself (Try the Demo). It keeps a layout and settings of its own, so
// Real is as it was on the way back, and asks nothing of the computer (app.js).
export const IN_DEMO = new URLSearchParams(globalThis.location?.search || '').get('demo') === 'app';
const STORE_PREFIX = IN_DEMO ? 'orbit.demo.' : 'orbit.';

export const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(STORE_PREFIX + key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(STORE_PREFIX + key, JSON.stringify(value));
    } catch {
      /* ignore quota / private mode */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(STORE_PREFIX + key);
    } catch {
      /* private mode */
    }
  },
  keys(start) {
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(STORE_PREFIX + start)).map((k) => k.slice(STORE_PREFIX.length));
    } catch {
      return [];
    }
  },
};

export function initials(title) {
  const words = String(title || '?').replace(/[^\p{L}\p{N}\s-]/gu, '').split(/[\s-]+/).filter(Boolean);
  if (words.length === 1) {
    const w = words[0];
    // GitHub -> GH, ACME -> AC
    const caps = w.match(/[A-Z]/g);
    if (caps && caps.length >= 2 && caps.length < w.length) return (caps[0] + caps[1]).toUpperCase();
    return w.slice(0, 2).toUpperCase();
  }
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function shortPath(p) {
  if (!p) return '';
  return p.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~').replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~');
}

// A Windows path (C:\…, \\server\share): the server runs on Windows (Real for Windows).
export const isWindowsPath = (p) => /^([A-Za-z]:[\\/]|\\\\)/.test(String(p || ''));

// New Space suggestions: folders where chats in no Space ran (the Other Space). A chat in ~/work/acme/api suggests
// ~/work/acme (its projects are the folders next to api); a chat right under the home folder suggests its own folder.
// Never the home folder, / or temporary folders; never a folder that is a Space already.
// → [{ path, title, chats, projects }], most chats first.
export function suggestSpaceFolders(agents, spaces, limit = 4) {
  // Windows paths are compared with / (C:/Users/dev/work) and given back with \.
  const slash = (p) => (isWindowsPath(p) ? p.replace(/\\/g, '/') : p).replace(/\/+$/, '') || '/';
  const native = (p, like) => (isWindowsPath(like) ? p.replace(/\//g, '\\') : p);
  const isHome = (p) => p === '/' || /^\/(Users|home)(\/[^/]+)?$/.test(p) || /^\/Users\/Shared$/.test(p)
    || /^[A-Za-z]:(\/(Users(\/[^/]+)?)?)?$/i.test(p) || /^[A-Za-z]:\/Users\/Public$/i.test(p);
  const temp = (p) => /^\/(tmp|private|var|Volumes|System|Library|opt)(\/|$)/.test(p) || /\/(node_modules|\.git|\.claude|\.codex|\.config)(\/|$)/.test(p)
    || /^[A-Za-z]:\/(Windows|Program Files( \(x86\))?|ProgramData)(\/|$)/i.test(p) || /\/AppData(\/|$)/i.test(p);
  const roots = new Set(spaces.filter((sp) => sp.root).map((sp) => slash(sp.root)));
  const found = new Map();
  for (const a of agents) {
    if (a.spaceId !== 'other' || !a.cwd || a.archived) continue;
    const cwd = slash(a.cwd);
    if (isHome(cwd) || temp(cwd)) continue;
    const up = cwd.slice(0, cwd.lastIndexOf('/')) || '/';
    const root = isHome(up) ? cwd : up;
    if (roots.has(root)) continue;
    const f = found.get(root) || { path: root, native: native(root, a.cwd), title: folderTitle(root), chats: 0, projects: new Set() };
    f.chats++;
    if (root !== cwd) f.projects.add(cwd.slice(root.length + 1).split('/')[0]);
    found.set(root, f);
  }
  // A folder inside another suggestion with as many chats goes into it (~/work/acme/api into ~/work/acme), deepest first.
  const list = [...found.values()].sort((x, y) => y.path.length - x.path.length);
  for (const f of list) {
    const parent = list.find((g) => g !== f && !g.merged && f.path.startsWith(`${g.path}/`) && g.chats >= f.chats);
    if (!parent) continue;
    f.merged = true;
    parent.chats += f.chats;
    parent.projects.add(f.path.slice(parent.path.length + 1).split('/')[0]);
  }
  return list
    .filter((f) => !f.merged)
    .sort((x, y) => y.chats - x.chats || x.path.localeCompare(y.path))
    .slice(0, limit)
    .map(({ native: path, title, chats, projects }) => ({ path, title, chats, projects: projects.size }));
}

// "acme" → "Acme", "side-project" → "Side project": a Space name from its folder.
export function folderTitle(p) {
  const base = String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  const words = base.replace(/[-_.]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

// "My App" → "my-app": a folder name from a Space name, as the server makes a Space id (lib/spaces.js slug; "" when
// nothing in it is a-z or 0-9).
export const folderSlug = (name) =>
  String(name || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

// The folder New Space offers for a name: the parent most Space folders share (a tie: A–Z), else ~/work, plus the
// name's slug, as ~/… ("" when the name has no slug).
export function defaultSpaceFolder(spaces, name) {
  const slug = folderSlug(name);
  if (!slug) return '';
  const n = new Map();
  for (const sp of spaces) {
    if (sp.virtual || !sp.root) continue;
    const r = shortPath(sp.root).replace(/[\\/]+$/, '');
    const up = r.slice(0, Math.max(r.lastIndexOf('/'), r.lastIndexOf('\\')));
    if (up) n.set(up, (n.get(up) || 0) + 1);
  }
  const best = [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
  if (!best) return `~/work/${slug}`;
  return `${best[0]}${best[0].includes('\\') ? '\\' : '/'}${slug}`;
}

export function debounce(fn, ms) {
  let t;
  const d = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function slugify(text, max = 24) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
}

// ---------------------------------------------------------------- chat placement (server contract v2)
// projectId is the LOGICAL project; runsIn says where the process runs. Older servers lack runsIn and
// projectSource: then a chat with a projectId runs in that project folder, otherwise in the Space root.
export function runsInOf(a) {
  if (!a) return 'root';
  if (a.runsIn === 'root' || a.runsIn === 'project') return a.runsIn;
  return a.projectId ? 'project' : 'root';
}
export function projectSourceOf(a) {
  if (!a || !a.projectId) return null;
  if (a.projectSource) return a.projectSource;
  return runsInOf(a) === 'project' ? 'folder' : 'manual';
}

function baseName(p) {
  const s = String(p || '').replace(/\/+$/, '');
  return s.slice(s.lastIndexOf('/') + 1) || s;
}
// "northwind/" for the Space root, "northwind/atlas/" for a project folder.
export function rootLabel(space) {
  return space?.root ? `${baseName(space.root)}/` : `${space?.id || 'root'}/`;
}
export function projectFolderLabel(space, project) {
  const p = typeof project === 'string' ? project : project?.id;
  return `${rootLabel(space)}${p}/`;
}
// Where a chat runs, in the short form above.
export function runsInLabel(a, space) {
  if (a.spaceSource === 'manual') return a.cwd ? `${shortPath(a.cwd)}/` : 'its own folder'; // moved here from another folder
  if (runsInOf(a) === 'project' && a.projectId) return projectFolderLabel(space, a.projectId);
  if (a.cwd && space?.root && a.cwd !== space.root && a.cwd.startsWith(space.root + '/')) {
    return `${rootLabel(space)}${a.cwd.slice(space.root.length + 1)}/`;
  }
  return rootLabel(space);
}

export function projectTitle(space, projectId) {
  if (!projectId) return 'General';
  return space?.projects?.find((p) => p.id === projectId)?.title || projectId;
}

// One accent per Space (soft regions on the Map, small marks elsewhere). Chosen to stay clear of the
// status colours (blue working, amber needs input, red failed, grey idle).
const ACCENTS = [
  { dark: '#35c4a8', light: '#2aa198' }, // teal
  { dark: '#a990ff', light: '#6c71c4' }, // violet
  { dark: '#f2789f', light: '#d33682' }, // rose
  { dark: '#9ccc58', light: '#859900' }, // green
  { dark: '#f0a35e', light: '#cb4b16' }, // orange
  { dark: '#62c3e8', light: '#2c8fbf' }, // sky
];
export function spaceAccent(spaces, spaceId, theme = 'dark') {
  const i = Math.max(0, (spaces || []).findIndex((s) => s.id === spaceId));
  const a = spaceId === 'other' ? { dark: '#a0a0a0', light: '#839496' } : ACCENTS[i % ACCENTS.length];
  return theme === 'light' ? a.light : a.dark;
}

// ---------------------------------------------------------------- Space windows (ctx list → Space.windows)
// What the server's machine offers (GET /api/health → capabilities), set once at boot. Real for Windows has no Space
// windows (Chrome and VS Code desktops, a Mac feature) and no VS Code integration; Real on a server (Linux, Docker,
// Coder) has neither, nor a LAN mode of its own. A server too old to say is a Mac.
export const hostCaps = { host: 'mac', windows: true, vscode: true, lan: true, feedback: false };
export function setHostCaps(caps) {
  if (caps && typeof caps === 'object') Object.assign(hostCaps, caps);
}
export const isServerHost = () => hostCaps.host === 'server';
// A Space can be entered when it is a real context (not the virtual "Other") on a Mac.
export const hasWindows = (space) => !!space && !space.virtual && space.id !== 'other' && !space.machine && hostCaps.windows;
// The machine of a chat or Space of another machine (server lib/machines.js: `<id>~<m>`), or null for this one's.
export const machineOf = (id) => {
  const s = String(id || '');
  const i = s.lastIndexOf('~');
  return i > 0 ? s.slice(i + 1) : null;
};
// true / false, or null when the server does not know (no ctx state).
export function windowsOpen(space) {
  const w = space?.windows;
  if (!w) return null;
  return (w.windowCount || 0) > 0 || (w.chromeWindows || 0) > 0 || !!w.vscodeOpen;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// The Space's windows by desktop, as saved (Real.app saves them per desktop): [{ n, items }], desktop 1 first.
export function windowsByDesktop(space) {
  const list = space?.windows?.list || [];
  const by = new Map(list.length ? (space.windows.desktops || []).map((n) => [n, []]) : []); // one may be empty
  for (const w of list) {
    const n = w.desktop || 1;
    if (!by.has(n)) by.set(n, []);
    by.get(n).push(w);
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([n, items]) => ({ n, items }));
}
// The list can be changed while the Space is not open on its own desktops (there the windows themselves are the list).
export const windowsEditable = (space) => hasWindows(space) && !!space.windows && !(space.windows.mode === 'desktops' && windowsOpen(space));
// Windows a Close left open because of unsaved changes.
export const windowsNeed = (space) => space?.windows?.need || [];
// "3 desktops · 7 windows", "Closed · 2 desktops · 5 windows", "Open · Chrome 2 · VS Code", "Closed", or
// "Window state unknown".
export function windowsSummary(space) {
  const open = windowsOpen(space);
  if (open === null) return 'Window state unknown';
  const w = space.windows;
  const desks = windowsByDesktop(space).length;
  if (desks) {
    const all = w.list.length;
    const some = open && w.list.filter((x) => x.open).length;
    const count = some && some < all ? `${some} of ${all} windows` : plural(open ? w.windowCount ?? all : all, 'window');
    const parts = [desks > 1 ? plural(desks, 'desktop') : null, count].filter(Boolean);
    return open ? (desks > 1 ? parts.join(' · ') : `Open · ${parts.join(' · ')}`) : ['Closed', ...parts].join(' · ');
  }
  if (!open) return 'Closed';
  const parts = ['Open'];
  if (w.chromeWindows) parts.push(w.chromeWindows > 1 ? `Chrome ${w.chromeWindows}` : 'Chrome');
  if (w.vscodeOpen) parts.push('VS Code');
  return parts.join(' · ');
}
// "just now", "15s ago", "52m ago"; '' when unknown.
export function savedAgoText(savedAt, now = Date.now()) {
  const t = savedAt ? Date.parse(savedAt) : NaN;
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 5 ? 'just now' : s < 60 ? `${s - (s % 5)}s ago` : `${relTime(t, now)} ago`;
}

// ---------------------------------------------------------------- Accounts (one per Space and coding agent)
// Space.accounts = { claude, codex, antigravity, qwen, kimi, opencode, orbit }, each { id, agent, configDir, label, loggedIn, email, orgName, plan, problem };
// Space.account is the Claude one (older servers send only that). configDir null = the default (~/.claude, ~/.codex),
// loggedIn null = not checked yet; label = orgName || email || dir name. GET /api/accounts adds isDefault, path
// ("~/.claude-accounts/northwind"), authMethod and spaces. problem: 'expired' (Codex said its login no longer works),
// 'not_installed' (the agent's CLI is not on the Space's computer) or 'unavailable' (the sign-in check failed).
// signIn: 'terminal' (Qwen Code, Kimi Code, OpenCode): the agent signs in inside its own chat, so Real has no sign-in to start.
// Orbit has none of its own: it uses Codex's, or an API key.
export const AGENT_KINDS = ['claude', 'codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit'];
export const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', qwen: 'Qwen Code', kimi: 'Kimi Code', opencode: 'OpenCode', orbit: 'Orbit' };
export const AGENT_SHORT = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', qwen: 'Qwen', kimi: 'Kimi', opencode: 'OpenCode', orbit: 'Orbit' };
const DEFAULT_DIRS = { claude: '~/.claude', codex: '~/.codex', antigravity: '~/.gemini/antigravity-cli', qwen: '~/.qwen', kimi: '~/.kimi-code', opencode: '~/.config/opencode', orbit: '~/.orbit-agent' };
// How to install each agent's CLI (Claude Code's own installer is claudeInstall()).
export const AGENT_INSTALL = { codex: 'npm i -g @openai/codex', antigravity: 'the Antigravity CLI (agy)', qwen: 'npm i -g @qwen-code/qwen-code', kimi: 'npm i -g @moonshot-ai/kimi-code', opencode: 'npm i -g @opencode/cli', orbit: 'npm i -g github:RazinAleksandr/orbit-agent' };
// Agents with one sign-in on the computer, shared by every Space (Real lists it, never switches it).
export const sharedAccount = (kind) => kind === 'antigravity' || kind === 'qwen' || kind === 'kimi' || kind === 'opencode' || kind === 'orbit';
export const signsInTerminal = (acc) => acc?.signIn === 'terminal';
// What to type in the chat of an agent that signs in there.
export const SIGN_IN_COMMAND = { qwen: '/auth', kimi: '/login', opencode: '/connect' };
// Real can branch a chat of these agents (Branch…).
export const canBranch = (a) => !a?.agentKind || a.agentKind === 'claude' || a.agentKind === 'codex';
export const agentKindOf = (a) => AGENT_KINDS.includes(a?.agentKind) ? a.agentKind : 'claude';
export function resumeCommand(a) {
  if (a.agentKind === 'antigravity') return `agy --conversation ${a.id}`;
  if (a.agentKind === 'qwen') return `qwen --resume ${a.id}`;
  if (a.agentKind === 'kimi') return `kimi --session ${a.id}`;
  if (a.agentKind === 'opencode') return `opencode -s ${a.id}`;
  if (a.agentKind === 'orbit') return `orbit-agent --resume ${a.id}`;
  return a.agentKind === 'codex' ? `codex resume ${a.id}` : `claude --resume ${a.id}`;
}
export const accountKind = (acc) => AGENT_KINDS.includes(acc?.agent) ? acc.agent : AGENT_KINDS.includes(acc?.id) ? acc.id : 'claude';
export const spaceAccount = (space, kind = 'claude') => space?.accounts?.[kind] || (kind === 'claude' ? space?.account : null) || null;
export const isDefaultAccount = (acc) => !!acc && (acc.id === 'default' || acc.id === 'codex' || sharedAccount(acc.id) || acc.isDefault === true);
export const accountDir = (acc) => acc?.path || (acc?.configDir ? shortPath(acc.configDir) : DEFAULT_DIRS[accountKind(acc)]);
export const accountLabel = (acc) => acc?.label || acc?.email || (isDefaultAccount(acc) ? 'Default' : acc?.id || '');
export const notInstalled = (acc) => acc?.problem === 'not_installed' || acc?.problem === 'outdated'; // outdated: Real runs only a newer version
// A sign-in would help (one Real can start: not an agent that signs in inside its own chat).
export const isSignedOut = (acc) => !!acc && acc.loggedIn === false && !notInstalled(acc) && !signsInTerminal(acc);
// The login of an account: agent, e-mail and organization, as the server tells accounts apart (accounts.js identityOf),
// also of a login that expired. Null without an e-mail to know it by, and for another provider's key.
const loginOf = (a) => (a?.email && !a.provider ? [accountKind(a), a.email.toLowerCase(), a.orgId || a.orgName || ''].join('\n') : null);
const worksRank = (a) => (a.loggedIn === false ? 2 : a.loggedIn ? 0 : 1);
// The accounts a new chat in a Space can start on, for one agent. `all` (GET /api/accounts) lists sign-in folders; here
// each login is one row: the Space's folder, first, for its own login, else the first folder that works. Another
// computer's Space has only its own: the accounts there are not known here. As the iPhone's Space.accounts(of:known:).
export function chatAccounts(space, kind, all) {
  const own = spaceAccount(space, kind);
  if (!own) return [];
  const listed = space.machine ? [] : (all || []).filter((a) => accountKind(a) === kind);
  const rows = [listed.find((a) => a.id === own.id) || own];
  for (const a of listed) {
    if (a.id === own.id || notInstalled(a)) continue;
    const login = loginOf(a);
    const i = login ? rows.findIndex((b) => loginOf(b) === login) : -1;
    if (i < 0) rows.push(a);
    else if (i > 0 && worksRank(a) < worksRank(rows[i])) rows[i] = a;
  }
  return rows;
}
// The row for a picked id (none: the Space's); a folder without a row of its own is its login's row.
export function chatAccount(space, kind, all, id) {
  const rows = chatAccounts(space, kind, all);
  const login = loginOf((all || []).find((a) => a.id === id));
  return rows.find((a) => a.id === id) || (login && rows.find((a) => loginOf(a) === login)) || rows[0] || null;
}
// Claude Code's own installer, for the computer the Space is on: another machine (machineFor), or the one Real runs on
// (a phone shows that computer's command too).
export const claudeInstall = (machine = null) => ((machine ? machine.host : hostCaps.host) === 'windows'
  ? { where: 'PowerShell', command: 'irm https://claude.ai/install.ps1 | iex' }
  : { where: 'a terminal', command: 'curl -fsSL https://claude.ai/install.sh | bash' });
const planName = (p) => (p ? `ChatGPT ${p.charAt(0).toUpperCase()}${p.slice(1)}` : null);
// "user@fabrikam.example · Fabrikam" (email plus org or plan when known), or the label.
export function accountWho(acc) {
  if (!acc) return '';
  const parts = [acc.email, acc.orgName || planName(acc.plan)].filter(Boolean);
  return parts.length ? parts.join(' · ') : accountLabel(acc);
}
// The account list's second line: what the label does not say yet ("user@fabrikam.example" under "Fabrikam").
export function accountDetail(acc) {
  if (!acc) return '';
  const label = accountLabel(acc);
  if (acc.provider) return 'Another provider, with an API key';
  return [acc.email, acc.orgName || planName(acc.plan)].filter((x) => x && x !== label).join(' · ') || (signsInTerminal(acc) ? 'Set up' : 'Signed in');
}
// Why an account cannot be used now, in a few words (null: it can, or it was not checked yet).
export function accountProblem(acc) {
  if (!acc) return null;
  if (acc.problem === 'not_installed') return `${AGENT_SHORT[accountKind(acc)]} CLI not installed`;
  if (acc.problem === 'outdated') return `Update ${AGENT_SHORT[accountKind(acc)]}: Real runs version 2`;
  if (acc.problem === 'unavailable') return 'Sign-in status unavailable';
  if (acc.problem === 'expired') return 'Signed out: the login expired';
  if (acc.loggedIn === false && accountKind(acc) === 'orbit') return 'Not set up: sign in to Codex (codex login)';
  if (acc.loggedIn === false && signsInTerminal(acc)) return `Not set up: type ${SIGN_IN_COMMAND[accountKind(acc)] || '/login'} in a chat`;
  if (acc.loggedIn === false) return 'Not signed in';
  return null;
}
// Multi-line tooltip for the account chip and the Map header.
export function accountTooltip(acc) {
  if (!acc) return '';
  const kind = accountKind(acc);
  const lines = [`${AGENT_SHORT[kind]} account: ${accountLabel(acc)}`];
  if (accountProblem(acc)) lines.push(accountProblem(acc));
  else if (acc.loggedIn == null) lines.push('Sign-in not checked yet');
  else if (acc.email || acc.orgName || acc.plan) lines.push(accountWho(acc));
  if (acc.provider) lines.push(`Claude Code runs on ${acc.provider.host}, not on Anthropic`);
  if (kind === 'antigravity') lines.push('One Google account for all Spaces on this computer');
  else if (sharedAccount(kind)) lines.push(`One setup for all Spaces on this computer, ${DEFAULT_DIRS[kind]}`);
  else lines.push(isDefaultAccount(acc) ? `default account, ${DEFAULT_DIRS[kind]}` : `separate account, ${accountDir(acc)}`);
  return lines.join('\n');
}
// The agent runs on another account than its Space uses now (it started before a switch).
export function agentOtherAccount(a, space) {
  const cur = spaceAccount(space, agentKindOf(a))?.id;
  return a?.account && cur && a.account !== cur ? a.account : null;
}

// Drag data type of a Space dragged from the activity bar onto a half of the window (Editor.jsx).
export const SPACE_DND = 'application/x-orbit-space';
export const AGENT_DND = 'application/x-orbit-agent'; // a chat dragged onto a Space in the left bar: Move to Space

// ------------------------------------------------------------------ release notes (What's New)

// A release's text is its section of CHANGELOG.md (app/release.sh puts it on the GitHub release; Updater.swift sends it
// as updateState.notes): "### New", "### Improved", "### Fixed", each a list of "- **Lead.** More text." items. Other
// headings (the install steps) and a "---" end a section.
export const RELEASE_SECTIONS = ['New', 'Improved', 'Fixed'];
export function parseReleaseNotes(md) {
  const found = new Map();
  let cur = null;
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    const head = /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (head || /^\s*-{3,}\s*$/.test(line)) {
      const title = head && RELEASE_SECTIONS.find((s) => s.toLowerCase() === head[1].toLowerCase());
      cur = title ? found.get(title) || found.set(title, []).get(title) : null;
    } else if (cur) {
      const item = /^[-*]\s+(.*)$/.exec(line);
      if (item) cur.push(item[1].trim());
      else if (/^\s+\S/.test(line) && cur.length) cur[cur.length - 1] += ` ${line.trim()}`;
    }
  }
  return RELEASE_SECTIONS.filter((t) => found.get(t)?.length).map((title) => ({ title, items: found.get(title) }));
}
// "2 new, 3 fixed": for the update toast.
export const releaseSummary = (md) =>
  parseReleaseNotes(md).map((s) => `${s.items.length} ${s.title.toLowerCase()}`).join(', ');

// Search over chats, the same on the phone page and the iPhone ("northwind atlas pass"): every word in the chat's
// Space, project or name → 2; failing that, in its prompt or reply too → 1; else 0.
// A project's copies besides the main one, with when a chat last ran in each (ms): the last used first, then by name
// (as RealKit's Worktree.list on the iPhone). A chat in a copy inside another one ran in the inner.
export function worktreesOf(project, agents) {
  const all = project?.checkouts || [];
  const used = new Map();
  for (const a of agents) {
    if (!a.cwd || !a.lastActive) continue;
    const home = all.filter((c) => a.cwd === c.path || a.cwd.startsWith(`${c.path}/`)).sort((x, y) => y.path.length - x.path.length)[0];
    if (home) used.set(home.path, Math.max(used.get(home.path) || 0, a.lastActive));
  }
  const name = (c) => c.path.split('/').pop();
  return all.slice(1).map((c) => ({ ...c, lastUsed: used.get(c.path) || 0 }))
    .sort((x, y) => y.lastUsed - x.lastUsed || name(x).localeCompare(name(y), undefined, { numeric: true, sensitivity: 'base' }));
}
export function matchChat(query, names, text) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const n = names.join(' ').toLowerCase();
  if (words.every((w) => n.includes(w))) return 2;
  const all = `${n} ${text.join(' ').toLowerCase()}`;
  return words.every((w) => all.includes(w)) ? 1 : 0;
}
