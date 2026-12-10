// File paths in a chat as links, in the terminal (terminals.js) and in the Chat view (Chat.jsx). findPaths picks what
// looks like a path; the server says which are files or folders that exist (POST /api/agents/:id/paths: relative
// ones from the chat's folder, then its project's and its Space's; a bare file name also in the folders named in the
// same message or block of lines), and only those become links. Real opens a file but never shows or edits it
// itself: in Real.app a click is Quick Look and ⌘-click opens it in its app, a folder opens in Finder; a browser or
// the phone gets a file read-only from the server (GET /api/files, inside a Space only) and no folder links.
import { api, fileUrl, fileBlob, RELAY_MODE } from './api.js';
import { getState, setState, openContextMenu, toast, errorToast } from './state.js';
import { isApp, post } from './app.js';

// A token: no spaces, quotes, brackets or the like. Trailing punctuation and a dangling ":" are not part of a path.
const TOKEN = /[^\s'"`()<>[\]{},;|]+/g;
const TRAIL = /[.:!?]+$/;
const LINE = /(?::\d+){0,2}$/;
const EXT = /\.[A-Za-z][\w-]{0,11}$/;

// → [{ text, start, end }] (end exclusive): a token with a "/" (a folder may end with one) or a file extension, with
// an optional :line:col.
export function findPaths(s) {
  const out = [];
  for (const m of String(s).matchAll(TOKEN)) {
    let t = m[0];
    while (TRAIL.test(t) && !/:\d+$/.test(t)) t = t.replace(TRAIL, '');
    if (t.length < 3 || t.length > 512 || t.includes('://') || t.startsWith('www.') || /[*?$=]/.test(t)) continue;
    const file = t.replace(LINE, '');
    if (!file || file === '/' || !(file.includes('/') || EXT.test(file))) continue;
    out.push({ text: t, start: m.index, end: m.index + t.length });
  }
  return out;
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
    for (const l of links || []) known.set(key(w.agentId, w.basesKey, l.text), l);
  } catch {
    // Not now (offline, the chat gone): no links, and asked again next time.
  }
  w.resolvers.forEach((r) => r());
}

// A folder is a link only in Real.app, which opens it in Finder; a browser or the phone has nothing to show for it.
export const shownLink = (link) => !!link && (!link.dir || isApp());

// A click: Quick Look in Real.app (⌘: the file's own app), a folder in Finder; elsewhere the file read-only from the
// server.
export function openFileLink(link, { meta = false } = {}) {
  if (link.dir) return isApp() && post('openFolder', { path: link.path });
  if (!meta && isMarkdown(link.path) && (isApp() || link.space)) return viewMarkdown(link);
  if (isApp()) return post(meta ? 'openFile' : 'previewFile', { path: link.path });
  return viewFile(link);
}

// Markdown opens in Real's own read-only viewer, Preview or Raw (components/FileViewer.jsx), as in VS Code.
export const isMarkdown = (p) => /\.(md|markdown|mdx)$/i.test(p);
export function viewMarkdown(link) {
  setState({ fileView: { path: link.path, line: link.line || null, space: link.space, code: link.code, nonce: Date.now() }, contextMenu: null });
}

const SAFE_TYPE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|audio\/|video\/|text\/plain)/;
async function viewFile(link) {
  if (!link.space) {
    toast({ kind: 'warn', title: 'Open it on the Mac', body: 'Only files inside a Space’s folders can be opened from here.' });
    return;
  }
  if (!RELAY_MODE) {
    window.open(fileUrl(link.path), '_blank', 'noopener');
    return;
  }
  // Through the relay the page fetches the bytes itself. The window opens first: Safari blocks one opened later.
  const w = window.open('', '_blank');
  try {
    const blob = await fileBlob(link.path);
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
  const app = isApp();
  if (link.dir) {
    return [
      app && { label: 'Open in Finder', run: () => post('openFolder', { path: link.path }), hint: 'Click' },
      { separator: true },
      { label: 'Copy Path', run: () => copyPath(link) },
    ].filter(Boolean);
  }
  const mdOk = isMarkdown(link.path) && (app || link.space);
  return [
    mdOk && { label: 'Preview', run: () => viewMarkdown(link), hint: 'Click' },
    app && { label: 'Quick Look', run: () => post('previewFile', { path: link.path }), hint: mdOk ? undefined : 'Click' },
    app && { label: 'Open', run: () => post('openFile', { path: link.path }), hint: '⌘-click' },
    !app && { label: 'Open', run: () => viewFile(link), disabled: !link.space, hint: link.space ? undefined : 'Outside every Space: open it on the Mac' },
    link.code && !getState().isMobile && { label: 'Open in VS Code', run: () => openInVscode(link) },
    { separator: true },
    { label: 'Copy Path', run: () => copyPath(link) },
  ].filter(Boolean);
}

export function showFileLinkMenu(link, x, y) {
  openContextMenu(x, y, fileLinkMenu(link));
}

// The Chat view: the paths in an element's text become <a class="file-link">. Clicks and the menu are handled by
// the element's owner (onFileLinkClick), so the links survive nothing but this element.
const linkOf = new WeakMap(); // a.file-link → link
export async function linkifyElement(el, agentId) {
  const nodes = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('a') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const found = findPaths(n.nodeValue);
    if (found.length) nodes.push({ n, found });
  }
  if (!nodes.length) return;
  const all = nodes.flatMap((x) => x.found);
  const ok = await checkLinks(agentId, all.map((f) => f.text), namedFolders(all));
  for (const { n, found } of nodes) {
    if (!n.parentNode || !el.contains(n)) continue;
    const hits = found.filter((f) => shownLink(ok.get(f.text)));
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
      a.title = `${link.path}\n${link.dir ? 'Click: open in Finder' : isApp() ? 'Click: Quick Look · ⌘-click: open' : 'Click: open (read-only)'}`;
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
  const a = e.target.closest?.('a.file-link');
  const link = a && linkOf.get(a);
  if (!link) return false;
  e.preventDefault();
  e.stopPropagation();
  if (e.type === 'contextmenu') showFileLinkMenu(link, e.clientX, e.clientY);
  else openFileLink(link, { meta: e.metaKey });
  return true;
}
