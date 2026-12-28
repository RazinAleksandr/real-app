// File paths in a chat as links, in the terminal (terminals.js) and in the Chat view (Chat.jsx). findPaths picks what
// looks like a path; the server says which are files or folders that exist (POST /api/agents/:id/paths: relative
// ones from the chat's folder, then its project's and its Space's; a bare file name also in the folders named in the
// same message or block of lines), and only those become links. Real opens a file but never shows or edits it
// itself: in Real.app a click is Quick Look and ⌘-click opens it in its app, a folder opens in Finder; a browser or
// the phone gets a file read-only from the server (GET /api/files, inside a Space only) and no folder links. A chat of
// another machine has its files there: read-only through that machine, never Quick Look, Finder or VS Code here.
import { api, fileUrl, fileBlob, RELAY_MODE } from './api.js';
import { getState, setState, openContextMenu, toast, errorToast } from './state.js';
import { isApp, appHost, post } from './app.js';
import { hostCaps, hostName, machineOf, MOD, modClick } from './lib.js';

// A token: no spaces, quotes, brackets or the like. Trailing punctuation and a dangling ":" are not part of a path.
const TOKEN = /[^\s'"`()<>[\]{},;|]+/g;
const TRAIL = /[.:!?]+$/;
const LINE = /(?::\d+){0,2}$/;
const EXT = /\.[A-Za-z][\w-]{0,11}$/;

// A path in quotes or backticks may have spaces ("~/My Notes/plan.md"): the text between them, whole. An apostrophe
// inside a word (don't) opens nothing.
const QUOTED = /(?<![\p{L}\p{N}])(['"`])([^'"`\n]{3,512}?)\1/gu;
// Text that may be a path as it is, spaces and all: a "/" (or a Windows "C:\", "src\x" on Real for Windows) or a file
// extension, no URL.
const WIN_DIR = /^([A-Za-z]:\\|\.{1,2}\\|[\w.-]+\\[\w.-])/;
export const pathLike = (t) => {
  const file = t.replace(LINE, '');
  return t.length >= 3 && t.length <= 512 && !t.includes('://') && !t.includes('\n') && !!file && file !== '/'
    && (file.includes('/') || (hostCaps.host === 'windows' && WIN_DIR.test(file)) || EXT.test(file));
};

// → [{ text, start, end }] (end exclusive): a token with a "/" (a folder may end with one) or a file extension, with
// an optional :line:col; and a quoted text with spaces that looks like a path. Candidates may overlap: pickHits keeps
// the longest of those that exist.
export function findPaths(s) {
  const out = [];
  for (const m of String(s).matchAll(TOKEN)) {
    let t = m[0];
    while (TRAIL.test(t) && !/:\d+$/.test(t)) t = t.replace(TRAIL, '');
    if (t.startsWith('www.') || /[*?$=]/.test(t) || !pathLike(t)) continue;
    out.push({ text: t, start: m.index, end: m.index + t.length });
  }
  for (const m of String(s).matchAll(QUOTED)) {
    const t = m[2].trim();
    if (!/\s/.test(t) || !pathLike(t)) continue;
    const start = m.index + 1 + m[2].indexOf(t);
    out.push({ text: t, start, end: start + t.length });
  }
  return out;
}

// The candidates that are links (ok: text → link), without overlaps: the longest wins where two overlap.
export function pickHits(found, ok) {
  const hits = found.filter((f) => shownLink(ok.get(f.text))).sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const f of hits) {
    const last = out[out.length - 1];
    if (last && f.start < last.end) {
      if (f.end - f.start > last.end - last.start) out[out.length - 1] = f;
      continue;
    }
    out.push(f);
  }
  return out;
}

// A Markdown link's target as a path to check: file:///… (this Mac only) or a path, absolute or relative; null for
// any other protocol or an anchor in the page.
export function hrefPath(href) {
  if (!href || href.startsWith('#')) return null;
  try {
    if (/^file:/i.test(href)) {
      const url = new URL(href);
      if (url.host && url.host !== 'localhost') return null;
      return decodeURIComponent(url.pathname) || null;
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(href)) return null;
    return decodeURIComponent(href.split(/[?#]/)[0]) || null;
  } catch {
    return null;
  }
}

// The folders among found paths (no extension, or a "/" at the end): where the bare file names next to them may be.
// "results/examples/ … (clip_A.mp4, clip_B.mp4)": the server looks for clip_A.mp4 in results/examples too.
const LINE_AT = /:\d+$/;
export function namedFolders(found) {
  return [...new Set(found.map((f) => f.text).filter((t) => t.includes('/') && !LINE_AT.test(t) && (t.endsWith('/') || !EXT.test(t))))].sort().slice(0, 20);
}
const isBare = (t) => !t.replace(LINE, '').includes('/');

// text → link | null per chat, asked in batches (a screenful of terminal lines at once). A bare file name's answer
// depends on the folders named next to it (bases), so it is remembered per set of bases.
const known = new Map(); // `${agentId}\n${bases}\n${text}` → link | null
const waiting = new Map(); // `${agentId}\n${bases}` → { agentId, bases, texts: Set, resolvers: [] }
const key = (agentId, basesKey, text) => `${agentId}\n${isBare(text) ? basesKey : ''}\n${text}`;

export function checkLinks(agentId, texts, bases = []) {
  const basesKey = bases.join('\n');
  const need = texts.filter((t) => !known.has(key(agentId, basesKey, t)));
  const answer = () => new Map(texts.map((t) => [t, known.get(key(agentId, basesKey, t)) || null]));
  if (!need.length) return Promise.resolve(answer());
  return new Promise((resolve) => {
    const wk = `${agentId}\n${basesKey}`;
    let w = waiting.get(wk);
    if (!w) {
      w = { agentId, bases, basesKey, texts: new Set(), resolvers: [] };
      waiting.set(wk, w);
      setTimeout(() => flush(wk), 30);
    }
    need.forEach((t) => w.texts.add(t));
    w.resolvers.push(() => resolve(answer()));
  });
}

async function flush(wk) {
  const w = waiting.get(wk);
  waiting.delete(wk);
  const texts = [...w.texts];
  try {
    const { links } = await api.filePaths(w.agentId, texts, w.bases);
    if (known.size > 5000) known.clear();
    for (const t of texts) known.set(key(w.agentId, w.basesKey, t), null);
    const machine = machineOf(w.agentId);
    for (const l of links || []) known.set(key(w.agentId, w.basesKey, l.text), machine ? { ...l, machine } : l);
  } catch {
    // Not now (offline, the chat gone): no links, and asked again next time.
  }
  w.resolvers.forEach((r) => r());
}

// Real.app and Real for Windows open this computer's files natively; a file of another machine's chat is not here.
const native = (link) => isApp() && !link.machine;

// A folder is a link only in Real.app (Finder) or Real for Windows (File Explorer); a browser or the phone has nothing
// to show for it.
export const shownLink = (link) => !!link && (!link.dir || native(link));

// A click: Quick Look in Real.app (⌘: the file's own app), the file's own app in Real for Windows (it has no Quick
// Look), a folder in Finder or File Explorer; elsewhere the file read-only from the server.
export function openFileLink(link, { meta = false } = {}) {
  if (link.dir) return native(link) && post('openFolder', { path: link.path });
  if (!meta && canPreview(link)) return viewDocument(link);
  if (native(link)) return post(meta || appHost() === 'windows' ? 'openFile' : 'previewFile', { path: link.path });
  return viewFile(link);
}

export const isHtml = (path) => /\.html?$/i.test(path);
const canPreview = (link) => (isHtml(link.path) || /\.(md|markdown|mdx)$/i.test(link.path)) && (native(link) || link.space);
function viewDocument(link) {
  setState({ fileView: { ...link, nonce: Date.now() }, contextMenu: null });
}

// An explicit local HTML link in Markdown or a terminal hyperlink can have a display label instead of a file name.
export function localHtmlPath(href) {
  if (!href || /^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(href) && !/^file:\/\//i.test(href)) return null;
  try {
    if (/^file:\/\//i.test(href)) {
      const url = new URL(href);
      if (url.host && url.host !== 'localhost') return null;
      href = url.pathname;
    }
    const path = decodeURIComponent(href.split(/[?#]/)[0]);
    return isHtml(path) ? path : null;
  } catch { return null; }
}

export function openChatPage(agentId, path, meta = false) {
  viewDocument({ path, agentId, machine: machineOf(agentId), openExternally: meta && isApp() && !machineOf(agentId) });
}

// "the Mac", or the other machine the file is on
const whereIs = (link) => (link.machine ? 'that machine' : `the ${hostName()}`);

const SAFE_TYPE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|audio\/|video\/|text\/plain)/;
async function viewFile(link) {
  if (!link.space) {
    toast({ kind: 'warn', title: `Open it on ${whereIs(link)}`, body: 'Only files inside a Space’s folders can be opened from here.' });
    return;
  }
  if (!RELAY_MODE) {
    window.open(fileUrl(link.path, link.machine), '_blank', 'noopener');
    return;
  }
  // Through the relay the page fetches the bytes itself. The window opens first: Safari blocks one opened later.
  const w = window.open('', '_blank');
  try {
    const blob = await fileBlob(link.path, link.machine);
    // Shown only as an inert type: a page of the relay's own origin must never run a file's script (HTML, SVG).
    const type = SAFE_TYPE.test(blob.type) ? blob.type : 'text/plain';
    const url = URL.createObjectURL(new Blob([blob], { type }));
    if (w) w.location = url;
    else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    w?.close();
    errorToast(e, 'Could not open the file');
  }
}

export async function openInVscode(link) {
  try {
    await api.openFileInVscode(link);
  } catch (e) {
    errorToast(e, 'Open in VS Code failed');
  }
}

async function copyPath(link) {
  try {
    await navigator.clipboard.writeText(link.path);
    toast({ title: 'Path copied', timeout: 1500 });
  } catch (e) {
    errorToast(e, 'Could not copy the path');
  }
}

// The link's right-click menu.
export function fileLinkMenu(link) {
  const app = native(link);
  const windows = appHost() === 'windows';
  if (link.dir) {
    return [
      app && { label: windows ? 'Open in File Explorer' : 'Open in Finder', run: () => post('openFolder', { path: link.path }), hint: 'Click' },
      { separator: true },
      { label: 'Copy Path', run: () => copyPath(link) },
    ].filter(Boolean);
  }
  const preview = canPreview(link);
  return [
    preview && { label: 'Preview', run: () => viewDocument(link), hint: 'Click' },
    app && !windows && { label: 'Quick Look', run: () => post('previewFile', { path: link.path }), hint: preview ? undefined : 'Click' },
    app && { label: 'Open', run: () => post('openFile', { path: link.path }), hint: windows ? (preview ? `${MOD}click` : 'Click') : '⌘-click' },
    !app && { label: 'Open', run: () => openFileLink(link), disabled: !link.space, hint: link.space ? undefined : `Outside every Space: open it on ${whereIs(link)}` },
    link.code && !link.machine && !getState().isMobile && hostCaps.vscode && { label: 'Open in VS Code', run: () => openInVscode(link) },
    { separator: true },
    { label: 'Copy Path', run: () => copyPath(link) },
  ].filter(Boolean);
}

export function showFileLinkMenu(link, x, y) {
  openContextMenu(x, y, fileLinkMenu(link));
}

const linkTitle = (link) => {
  const windows = appHost() === 'windows';
  const how = link.dir ? `Click: open in ${windows ? 'File Explorer' : 'Finder'}`
    : canPreview(link) ? 'Click: preview in Real'
    : windows ? 'Click: open'
    : isApp() ? 'Click: Quick Look · ⌘-click: open' : 'Click: open (read-only)';
  return `${link.path}\n${how}`;
};

// The Chat view: the paths in an element's text become <a class="file-link">. Clicks and the menu are handled by
// the element's owner (onFileLinkClick), so the links survive nothing but this element. A whole inline code span (or
// a code block of one line) is also a candidate as it is, spaces and all; a Markdown link to file:// or to a path is
// checked the same way and, when it exists, opens as a file link.
const chatForElement = new WeakMap();
const linkOf = new WeakMap(); // a.file-link → link
export async function linkifyElement(el, agentId) {
  chatForElement.set(el, agentId);
  const nodes = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('a') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const found = findPaths(n.nodeValue);
    if (n.parentElement?.tagName === 'CODE' && n.parentElement.childNodes.length === 1) {
      const t = n.nodeValue.trim();
      if (pathLike(t)) found.push({ text: t, start: n.nodeValue.indexOf(t), end: n.nodeValue.indexOf(t) + t.length });
    }
    if (found.length) nodes.push({ n, found });
  }
  const anchors = [...el.querySelectorAll('a[href]:not(.file-link)')].map((a) => ({ a, text: hrefPath(a.getAttribute('href')) })).filter((x) => x.text);
  if (!nodes.length && !anchors.length) return;
  const all = nodes.flatMap((x) => x.found);
  const ok = await checkLinks(agentId, [...all.map((f) => f.text), ...anchors.map((x) => x.text)], namedFolders(all));
  for (const { a, text } of anchors) {
    const link = ok.get(text);
    if (!shownLink(link) || !el.contains(a)) continue;
    a.classList.add('file-link');
    a.removeAttribute('target');
    a.title = linkTitle(link);
    linkOf.set(a, link);
  }
  for (const { n, found } of nodes) {
    if (!n.parentNode || !el.contains(n)) continue;
    const hits = pickHits(found, ok);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const f of hits) {
      frag.append(n.nodeValue.slice(at, f.start));
      const a = document.createElement('a');
      a.className = 'file-link';
      a.href = '#';
      a.textContent = f.text;
      const link = ok.get(f.text);
      a.title = linkTitle(link);
      linkOf.set(a, link);
      frag.append(a);
      at = f.end;
    }
    frag.append(n.nodeValue.slice(at));
    n.replaceWith(frag);
  }
}

// onClick / onContextMenu of an element linkifyElement worked on. → true when the event was a file link's.
export function onFileLinkEvent(e) {
  const a = e.target.closest?.('a');
  if (!a) return false;
  const link = linkOf.get(a);
  if (!link) {
    const agent = chatForElement.get(e.currentTarget);
    const href = a.getAttribute('href');
    const path = localHtmlPath(href);
    if (e.type === 'click' && agent && path) {
      e.preventDefault();
      e.stopPropagation();
      openChatPage(agent, path, e.metaKey);
      return true;
    }
    // A file: link that is not a file here (or not checked yet) opens nothing: never a browser window.
    if (/^file:/i.test(href || '')) {
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
    return false;
  }
  e.preventDefault();
  e.stopPropagation();
  if (e.type === 'contextmenu') showFileLinkMenu(link, e.clientX, e.clientY);
  else openFileLink(link, { meta: modClick(e) });
  return true;
}
