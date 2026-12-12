// Terminal sessions: one xterm.js instance + one /ws/term socket per open agent tab.
// Sessions live outside React so a tab can move between editor groups (the host element is
// re-parented) without reconnecting. Closing the tab disposes the session, which only closes the
// attach socket; the agent keeps running on the server.

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { isMac } from './lib.js';
import '@xterm/xterm/css/xterm.css';
import { openTermSocket, uploadFile } from './api.js';
import { featureOn, openContextMenu, setState, getState, subscribeState, setOnTabClosed, setOnAgentRenamed, agentById, openAgent, resumeAgent, takeOverAgent, toast, errorToast, activeAgent } from './state.js';

import { MONO, termFontFamily } from './settings.js';
import { findPaths, checkLinks, namedFolders, pickHits, openFileLink, localHtmlPath, openChatPage, showFileLinkMenu } from './filelinks.js';

export { MONO };

// What `claude attach` prints while it wakes a stopped session (see Session.waking).
const WAKE_MARKERS = ['Waking session', 'Session is starting'];

const THEMES = {
  dark: {
    background: '#1f1f1f',
    foreground: '#cccccc',
    cursor: '#aeafad',
    cursorAccent: '#1f1f1f',
    selectionBackground: '#264f78',
    scrollbarSliderBackground: 'rgba(121, 121, 121, 0.35)',
    scrollbarSliderHoverBackground: 'rgba(100, 100, 100, 0.7)',
    scrollbarSliderActiveBackground: 'rgba(191, 191, 191, 0.4)',
    black: '#000000', red: '#cd3131', green: '#0dbc79', yellow: '#e5e510',
    blue: '#2472c8', magenta: '#bc3fbc', cyan: '#11a8cd', white: '#e5e5e5',
    brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#23d18b', brightYellow: '#f5f543',
    brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#e5e5e5',
  },
  light: {
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#657b83',
    cursorAccent: '#fdf6e3',
    selectionBackground: '#d9d2bd',
    scrollbarSliderBackground: 'rgba(147, 161, 161, 0.35)',
    scrollbarSliderHoverBackground: 'rgba(147, 161, 161, 0.55)',
    scrollbarSliderActiveBackground: 'rgba(147, 161, 161, 0.7)',
    black: '#073642', red: '#dc322f', green: '#859900', yellow: '#b58900',
    blue: '#268bd2', magenta: '#d33682', cyan: '#2aa198', white: '#eee8d5',
    brightBlack: '#002b36', brightRed: '#cb4b16', brightGreen: '#586e75', brightYellow: '#657b83',
    brightBlue: '#839496', brightMagenta: '#6c71c4', brightCyan: '#93a1a1', brightWhite: '#fdf6e3',
  },
};

function currentFontSize() {
  const s = getState();
  return s.isMobile ? 12 : s.settings.fontSize || 13;
}

// The xterm options that come from Settings (Terminal section).
function termOptions() {
  const s = getState();
  const t = s.settings;
  return {
    fontFamily: termFontFamily(t),
    fontSize: currentFontSize(),
    fontWeight: t.termFontWeight || 'normal',
    fontWeightBold: t.termFontWeight === '600' ? '800' : 'bold',
    lineHeight: Number(t.termLineHeight) || 1.15,
    letterSpacing: Number(t.termLetterSpacing) || 0,
    cursorStyle: t.termCursor || 'block',
    cursorBlink: !!t.termCursorBlink,
    scrollback: Number(t.termScrollback) || 5000,
    macOptionIsMeta: !!t.termOptionMeta,
  };
}

const sessions = new Map();

// Images and files into a chat, the way a terminal app takes them: the agent gets each file's path as a paste.
// Claude Code and Codex turn a pasted image path into an attachment ([Image #1]); Codex takes one path per paste.
// Real.app hands over files dragged in from Finder by their own paths (dropPaths); an image pasted with ⌘V, or a
// file dropped in a browser, is saved on the Mac first (POST /api/uploads).
export const quotePath = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export function uploadName(file) {
  if (file.name && file.name !== 'image.png') return file.name; // WebKit names every clipboard image image.png
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  return `pasted-${stamp}.${IMAGE_EXT[file.type] || 'png'}`;
}

// The files a ⌘V should attach: the clipboard holds files and no text of its own. Copying a file (in Finder, or Copy
// on the screenshot thumbnail) puts its name or path beside it as text; that text alone would paste a bare name.
export function pastedFiles(cd) {
  const files = [...(cd?.files || [])].filter((f) => f.size > 0);
  if (!files.length) return [];
  const text = (cd.getData('text/plain') || '').trim();
  if (!text) return files;
  const names = new Set(files.map((f) => f.name));
  const nameOf = (line) => {
    const last = line.replace(/\/+$/, '').split('/').pop();
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.every((l) => names.has(nameOf(l))) ? files : [];
}

// Real.app: files dragged in from Finder or another app (orbitApp.dropFiles), with the point in page pixels. They go
// to the chat under the pointer, else to the chat on screen: the focused tab, or the narrow window's open chat (its
// Chat view's message, else its terminal). What lies over the chat at that point (a toast in the corner, where the
// screenshot thumbnail is dragged from) does not take the drop: every element under the point is asked, top first.
export function dropPaths(paths, at) {
  const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p);
  if (!list.length) return;
  const under = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? document.elementsFromPoint(at.x, at.y) : [];
  let target = null;
  let pathDrop = null; // AJournal, or the Chat view's message
  for (const el of under) {
    target = [...sessions.values()].find((s) => s.container && s.host.contains(el));
    pathDrop = target ? null : el.closest('[data-path-drop]');
    if (target || pathDrop) break;
  }
  if (!target && !pathDrop) {
    const m = getState().mobile;
    const ids = [activeAgent()?.id, m?.screen === 'agent' ? m.agentId : null];
    target = ids.map((id) => id && sessions.get(id)).find((s) => s?.container && document.contains(s.host));
    if (!target) pathDrop = document.querySelector('.c-chat[data-path-drop]');
  }
  // AJournal: the files go to the entry under the pointer, else to the note being written, else a new note.
  if (pathDrop) {
    const into = pathDrop.matches('.journal-panel') ? pathDrop.querySelector('.jn-sheet [data-path-drop]') : pathDrop;
    (into || pathDrop).dispatchEvent(new CustomEvent('orbit-paths', { detail: list }));
    return;
  }
  if (!target) {
    toast({ kind: 'warn', title: 'Drop files on a chat', body: 'Open a chat and drop them on its terminal: each goes in as its path, an image as an attachment.' });
    return;
  }
  target.pastePaths(list);
}

// Back from the background (phone app switch, minimized window): visible terminals take their size back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  for (const s of sessions.values()) {
    if (s.container && s.status === 'open') {
      s.needRefit = true;
      s.scheduleFit();
    }
  }
});

export function getSession(agentId) {
  let s = sessions.get(agentId);
  if (!s) {
    s = new TermSession(agentId);
    sessions.set(agentId, s);
  }
  return s;
}
export function peekSession(agentId) {
  return sessions.get(agentId) || null;
}
export function disposeSession(agentId) {
  const s = sessions.get(agentId);
  if (s) {
    s.dispose();
    sessions.delete(agentId);
  }
}

// Queue text to be typed (not submitted) once the terminal is attached and has rendered.
export function queueInput(agentId, text) {
  getSession(agentId).queueInput(text);
}

// Palette "jump" (also Orbit.app's openAgent with a draft): open the agent's tab and type `text` once the
// terminal is quiet, without Enter. A dormant agent is resumed first; one that runs in another terminal
// cannot take input, so it only opens (its tab offers Move here). An agent the store does not know yet (just created elsewhere) opens
// directly: attaching resumes it on the server.
export async function jumpToAgent(id, text = '') {
  let a = agentById(id);
  if (a && !a.attachable && a.status === 'unknown') {
    openAgent(a.id);
    if (text) toast({ kind: 'warn', title: 'Activity unknown', body: 'Resume this chat before sending text.', actions: [{ label: 'Resume', run: async () => { const resumed = await resumeAgent(a.id); if (resumed) queueInput(resumed.id, text); } }], timeout: 10000 });
    return;
  }
  if (a && !a.attachable && a.status === 'live_elsewhere') {
    openAgent(a.id);
    if (text) {
      toast({
        kind: 'warn',
        title: `${a.name} runs in another terminal`,
        body: 'Your text was not sent. Move it here to type in Real.',
        actions: [{ label: 'Move here', run: () => takeOverAgent(a.id) }],
        timeout: 10000,
      });
    }
    return;
  }
  if (a && !a.attachable) {
    a = await resumeAgent(a.id);
    if (!a) return;
  }
  const target = a ? a.id : id;
  if (text) queueInput(target, text);
  openAgent(target);
}

setOnAgentRenamed((from, to, reuse) => {
  const session = sessions.get(from);
  if (!session) return;
  sessions.delete(from);
  if (reuse || sessions.has(to)) session.dispose();
  else { session.agentId = to; sessions.set(to, session); }
});

setOnTabClosed((key) => {
  if (key.startsWith('agent:')) {
    const id = key.slice(6);
    // On mobile the same session may be in use; only dispose when no view holds it.
    const s = sessions.get(id);
    if (s && !s.container) disposeSession(id);
    else if (s) s.disposeWhenDetached = true;
  }
});

let lastTheme = null;
let lastOptions = null;
subscribeState(() => {
  const s = getState();
  const options = JSON.stringify(termOptions());
  if (s.resolvedTheme === lastTheme && options === lastOptions) return;
  lastTheme = s.resolvedTheme;
  lastOptions = options;
  for (const sess of sessions.values()) sess.applyOptions();
});

class TermSession {
  constructor(agentId) {
    this.agentId = agentId;
    this.host = document.createElement('div');
    this.host.className = 'term-host';
    this.term = new Terminal({
      ...termOptions(),
      allowProposedApi: false,
      drawBoldTextInBrightColors: false,
      macOptionClickForcesSelection: true,
      // Links a program marks in its output (OSC 8, as Claude Code does) open on click. xterm's default asks
      // "could be dangerous" and opens a blank window first, which Real.app cannot hand to the browser.
      linkHandler: { activate: (e, uri) => {
        const path = localHtmlPath(uri);
        if (path) openChatPage(this.agentId, path, e.metaKey);
        else window.open(uri, '_blank', 'noopener');
      } },
      theme: THEMES[getState().resolvedTheme] || THEMES.dark,
    });
    this.fit = new FitAddon();
    this.term.loadAddon(this.fit);
    this.opened = false;
    this.ws = null;
    this.status = 'idle'; // idle | connecting | open | closed
    this.info = null;
    this.listeners = new Set();
    this.pending = null;
    this.gotOutput = false;
    this.tail = '';
    this.decoder = new TextDecoder();
    this.container = null;
    this.disposeWhenDetached = false;

    this.term.onData((d) => this.send(d));
    this.host.addEventListener('keydown', (e) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (e.code === 'KeyJ' && mod && e.shiftKey && !e.altKey && !e.isComposing && featureOn('journalActions')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        const quote = this.term.getSelection() || this.mouseQuote;
        if (quote?.trim()) this.remember(quote);
        else toast({ key: 'journal-selection', title: 'Select words in the terminal first.' });
      } else if (!['Meta', 'Shift', 'Alt', 'Control'].includes(e.key)) {
        this.mouseQuote = '';
      }
    }, true);
    // File paths on screen become links (filelinks.js): click = Quick Look, ⌘-click = open, right-click = the menu.
    this.hoverLink = null;
    this.term.registerLinkProvider({ provideLinks: (y, done) => this.fileLinks(y, done) });
    // A right-click on a link opens its menu; the capture phase keeps xterm from selecting the word under it first.
    this.host.addEventListener(
      'contextmenu',
      (e) => {
        const quote = this.term.getSelection() || this.mouseQuote;
        if (quote?.trim() && featureOn('journalActions')) {
          e.preventDefault();
          e.stopPropagation();
          openContextMenu(e.clientX, e.clientY, [{ label: 'Remember This…', run: () => this.remember(quote) }]);
          return;
        }
        if (!this.hoverLink) return;
        e.preventDefault();
        e.stopPropagation();
        showFileLinkMenu(this.hoverLink, e.clientX, e.clientY);
      },
      true,
    );
    this.term.onResize(({ cols, rows }) => this.sendResize(cols, rows));
    this.term.attachCustomKeyEventHandler((e) => {
      // Shift+Enter inserts a newline in Claude Code (sent as ESC CR, like Option+Enter).
      if (e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') this.send('\x1b\r');
        return false;
      }
      // Cmd+Backspace deletes the line before the cursor, as in macOS text fields. Sent as Ctrl+U, like iTerm2 and
      // VS Code's terminal; it never closes the chat.
      if (e.key === 'Backspace' && e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') {
          e.preventDefault();
          this.send('\x15');
        }
        return false;
      }
      // App shortcuts (Cmd+K, Cmd+1..9, ...) are handled by the window listener; keep xterm out of them.
      if (e.metaKey && !['c', 'v', 'a', 'x'].includes(String(e.key).toLowerCase())) return false;
      return true;
    });

    // Capture phase: ahead of xterm's own paste and drop handling on its textarea.
    this.host.addEventListener('paste', (e) => this.onPaste(e), true);
    this.host.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      this.host.classList.add('file-over');
    });
    this.host.addEventListener('dragleave', (e) => {
      if (!this.host.contains(e.relatedTarget)) this.host.classList.remove('file-over');
    });
    this.host.addEventListener('drop', (e) => {
      this.host.classList.remove('file-over');
      if (!hasFiles(e) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      this.attachFiles([...e.dataTransfer.files]);
    });
  }

  remember(quote) {
    setState({ journalAction: { type: 'remember', agentId: this.agentId, quote, nonce: Date.now() }, contextMenu: null });
  }

  // In mouse-reporting mode Codex owns the drag. Read the selected cells without intercepting its mouse events.
  watchMouseSelection() {
    const screen = this.term.element.querySelector('.xterm-screen');
    const cell = (e) => {
      const bounds = screen.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return null;
      const col = Math.round((e.clientX - bounds.left) * this.term.cols / bounds.width);
      const row = Math.floor((e.clientY - bounds.top) * this.term.rows / bounds.height);
      return { x: Math.max(0, Math.min(this.term.cols, col)),
        y: this.term.buffer.active.viewportY + Math.max(0, Math.min(this.term.rows - 1, row)) };
    };
    screen.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.mouseQuote = '';
      this.dragStart = this.term.modes.mouseTrackingMode !== 'none' && !e.altKey && !e.ctrlKey && !e.metaKey ? cell(e) : null;
    }, true);
    screen.addEventListener('mouseup', (e) => {
      if (e.button !== 0 || !this.dragStart) return;
      const start = this.dragStart;
      this.dragStart = null;
      const end = cell(e);
      if (!end || (start.x === end.x && start.y === end.y)) return;
      const [from, to] = start.y < end.y || (start.y === end.y && start.x < end.x) ? [start, end] : [end, start];
      const buffer = this.term.buffer.active;
      let text = '';
      for (let y = from.y; y <= to.y; y++) {
        const line = buffer.getLine(y);
        if (!line) return;
        if (y > from.y && !line.isWrapped) text += '\n';
        text += line.translateToString(true, y === from.y ? from.x : 0, y === to.y ? to.x : this.term.cols);
      }
      this.mouseQuote = text;
    }, true);
    screen.addEventListener('wheel', () => { this.mouseQuote = ''; }, { passive: true });
  }

  // The file links on buffer line y (1-based). Cells, not characters, give the columns: a wide character (CJK,
  // emoji) takes two cells. A bare file name is also looked for in the folders named in the same block of lines (up
  // to an empty line), as an agent writes "results/examples/ … (clip_A.mp4, clip_B.mp4)".
  fileLinks(y, done) {
    const buf = this.term.buffer.active;
    const line = buf.getLine(y - 1);
    if (!line) return done(undefined);
    let text = '';
    const col = []; // character index → cell
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      const ch = cell.getChars() || ' ';
      for (let i = 0; i < ch.length; i++) col.push(x);
      text += ch;
    }
    col.push(line.length);
    const found = findPaths(text);
    if (!found.length) return done(undefined);
    let bases = [];
    if (found.some((f) => !f.text.includes('/'))) {
      const block = [];
      const lineText = (i) => buf.getLine(i)?.translateToString(true) ?? '';
      for (let i = y - 2, n = 0; i >= 0 && n < 30 && lineText(i).trim(); i--, n++) block.push(lineText(i));
      for (let i = y, n = 0; i < buf.length && n < 30 && lineText(i).trim(); i++, n++) block.push(lineText(i));
      bases = namedFolders([...found, ...block.flatMap((l) => findPaths(l))]);
    }
    checkLinks(this.agentId, found.map((f) => f.text), bases).then((ok) => {
      const links = pickHits(found, ok)
        .map((f) => {
          const link = ok.get(f.text);
          return {
            range: { start: { x: col[f.start] + 1, y }, end: { x: col[f.end - 1] + 1, y } },
            text: f.text,
            decorations: { pointerCursor: true, underline: true },
            activate: (e) => openFileLink(link, { meta: e.metaKey }),
            hover: () => (this.hoverLink = link),
            leave: () => (this.hoverLink = null),
          };
        });
      done(links.length ? links : undefined);
    });
  }

  // Each path as its own bracketed paste, a moment apart (see quotePath and the note above dropPaths).
  async pastePaths(paths) {
    for (const [i, p] of paths.entries()) {
      if (i) await new Promise((r) => setTimeout(r, 250));
      this.term.paste(quotePath(p));
    }
    this.term.focus();
  }

  // ⌘V with an image and no text on the clipboard (a screenshot, "Copy Image"): xterm alone would paste nothing.
  onPaste(e) {
    const files = pastedFiles(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    this.attachFiles(files);
  }

  // Files the page holds (a pasted image, a drop in a browser): saved on the Mac, then pasted by path.
  async attachFiles(files) {
    try {
      const paths = [];
      for (const f of files) paths.push((await uploadFile(f, uploadName(f))).path);
      await this.pastePaths(paths);
    } catch (e) {
      errorToast(e, files.length > 1 ? 'Could not attach the files' : 'Could not attach the file');
    }
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  setStatus(status, info = null) {
    this.status = status;
    this.info = info;
    this.listeners.forEach((fn) => fn());
  }

  applyOptions() {
    this.term.options.theme = THEMES[getState().resolvedTheme] || THEMES.dark;
    for (const [k, v] of Object.entries(termOptions())) if (this.term.options[k] !== v) this.term.options[k] = v;
    this.scheduleFit();
  }

  attach(container) {
    // Shown again (tab switch, Chat → Terminal on the phone): another client of the same session may have set a
    // different screen size meanwhile, so take it back once laid out.
    if (this.status === 'open') this.needRefit = true;
    this.container = container;
    if (this.host.parentNode !== container) container.appendChild(this.host);
    if (!this.opened) {
      this.term.open(this.host);
      this.watchMouseSelection();
      // xterm activates a link on its screen, then reports mouse presses from the enclosing terminal to the CLI.
      // Let the link receive the gesture once. A click anywhere else still belongs to the terminal program.
      const screen = this.host.querySelector('.xterm-screen');
      screen.addEventListener('mousedown', e => {
        if (e.button === 0 && this.term.modes.mouseTrackingMode !== 'none' && screen.classList.contains('xterm-cursor-pointer')) {
          e.stopPropagation();
          this.term.focus();
        }
      });
      this.opened = true;
    }
    this.applyOptions();
    if (this.ro) this.ro.disconnect();
    this.ro = new ResizeObserver(() => this.scheduleFit());
    this.ro.observe(container);
    this.scheduleFit();
  }

  detach(container) {
    if (this.container !== container) return;
    this.dragStart = null;
    this.mouseQuote = '';
    if (this.ro) this.ro.disconnect();
    this.ro = null;
    if (this.host.parentNode === container) container.removeChild(this.host);
    this.container = null;
    if (this.disposeWhenDetached) disposeSession(this.agentId);
  }

  scheduleFit() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.doFit());
  }

  doFit() {
    if (!this.opened || !this.host.isConnected) return;
    const r = this.host.getBoundingClientRect();
    if (r.width < 40 || r.height < 30) return; // hidden or collapsed
    try {
      this.fit.fit();
    } catch {
      /* renderer not ready */
    }
    if (this.status === 'idle') this.connect();
    else if (this.needRefit && this.status === 'open') {
      this.needRefit = false;
      this.sendResize(this.term.cols, this.term.rows, true);
    }
  }

  connect() {
    this.closeSocket();
    if (this.everConnected) this.term.write('\r\n\x1b[2m-- reconnecting --\x1b[0m\r\n');
    this.everConnected = true;
    this.gotOutput = false;
    this.tail = '';
    this.decoder = new TextDecoder();
    this.setStatus('connecting');
    const ws = openTermSocket(this.agentId, this.term.cols, this.term.rows);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.openedAt = Date.now();
      this.setStatus('open');
      // the size in the URL may be stale if layout changed while connecting
      this.sendResize(this.term.cols, this.term.rows);
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = setTimeout(() => this.flushPending(), 4000);
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      const d = ev.data;
      if (typeof d === 'string') {
        this.term.write(d);
        this.noteOutput(d);
      } else if (d instanceof ArrayBuffer) {
        this.term.write(new Uint8Array(d));
        this.noteOutput(this.decoder.decode(d, { stream: true }));
      } else if (d && d.arrayBuffer) {
        d.arrayBuffer().then((b) => {
          this.term.write(new Uint8Array(b));
          this.noteOutput(this.decoder.decode(b, { stream: true }));
        });
        return;
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearTimeout(this.fallbackTimer);
      this.setStatus('closed', { code: ev.code, reason: ev.reason, lived: Date.now() - (this.openedAt || Date.now()) });
    };
    ws.onerror = () => {};
  }

  reconnect() {
    this.connect();
  }

  closeSocket() {
    const ws = this.ws;
    this.ws = null;
    clearTimeout(this.fallbackTimer);
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
  }

  send(data) {
    const ws = this.ws;
    if (ws && ws.readyState === 1) ws.send(data);
  }

  // refit: the server makes this size the session's size again even if it did not change here
  sendResize(cols, rows, refit = false) {
    if (cols > 0 && rows > 0) this.send(JSON.stringify(refit ? { type: 'resize', cols, rows, refit } : { type: 'resize', cols, rows }));
  }

  // Mobile "Send": type the text, then Enter as a separate frame so the TUI does not treat it as a paste.
  submitText(text) {
    if (text) this.send(text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text);
    setTimeout(() => this.send('\r'), 60);
  }

  noteOutput(text) {
    this.tail = (this.tail + text).slice(-8000);
    this.gotOutput = true;
    this.armQuiet();
  }

  // While a stopped session wakes, `claude attach` shows a transcript preview with a prompt of its own; text typed
  // there is lost. The real prompt is a ❯ printed after the last wake marker.
  waking() {
    const i = Math.max(...WAKE_MARKERS.map((m) => this.tail.lastIndexOf(m)));
    return i >= 0 && this.tail.indexOf('\u276f', i) < 0;
  }

  queueInput(text) {
    this.pending = text;
    if (this.status === 'open' && this.gotOutput) this.armQuiet();
  }

  armQuiet() {
    if (!this.pending) return;
    clearTimeout(this.quietTimer);
    this.quietTimer = setTimeout(() => this.flushPending(), 350);
  }

  flushPending() {
    if (!this.pending || !this.ws || this.ws.readyState !== 1) return;
    if (this.waking()) return; // the next output arms the flush again
    const text = this.pending;
    this.pending = null;
    this.send(text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text);
    this.focus();
  }

  // Programmatic focus never steals from an open overlay (palette, dialog, new-agent form).
  focus() {
    const s = getState();
    if (!this.opened || s.palette || s.dialog || s.newForm || s.contextMenu) return;
    this.term.focus();
  }

  dispose() {
    this.closeSocket();
    clearTimeout(this.quietTimer);
    cancelAnimationFrame(this.raf);
    if (this.ro) this.ro.disconnect();
    this.listeners.clear();
    try {
      this.term.dispose();
    } catch {
      /* ignore */
    }
    this.host.remove();
  }
}
