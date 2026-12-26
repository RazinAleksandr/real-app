// Terminal sessions: one xterm.js instance + one /ws/term socket per chat on view (a tab, a tile of a Wall).
// Sessions live outside React so a tab can move between editor groups (the host element is
// re-parented) without reconnecting. When no view holds the chat any more (its tab closed, its tile removed),
// the session is disposed, which only closes the attach socket; the agent keeps running on the server.
// One chat may be on view in two places at once (a Wall tile and a tab beside it): the terminal shows in the one that
// took it last, the other says so, and it comes back to the other when that one goes.

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { isMac, modClick } from './lib.js';
import '@xterm/xterm/css/xterm.css';
import { openAcceptSocket, openTermSocket, uploadFile } from './api.js';
import { openContextMenu, setState, getState, subscribeState, setOnTabClosed, setOnAgentRenamed, setOnServerBack, refresh, agentById, openAgent, resumeAgent, takeOverAgent, toast, errorToast, activeAgent, mobileChatId, captureQuote } from './state.js';

import { MONO, termFontFamily } from './settings.js';
import { findPaths, checkLinks, namedFolders, pickHits, openFileLink, localHtmlPath, openChatPage, showFileLinkMenu } from './filelinks.js';
import { windowOpen } from './focus.js';
import { quotePath, NOTE_REF, noteLabel, noteRef, excerptText } from './attachments.js';
import { glyphSwapper } from './android-glyphs.js';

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

// A terminal that is no chat: Claude Code's warning about Full Access (AcceptDialog). done(accepted) once it is over.
// Esc and Tab are the window's own: Cancel, and its button. Returns { send, end }.
export function openAcceptTerminal(host, key, spaceId, done) {
  const term = new Terminal({ ...termOptions(), theme: THEMES[getState().resolvedTheme] || THEMES.dark });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);
  fit.fit();
  term.attachCustomKeyEventHandler((e) => e.key !== 'Escape' && e.key !== 'Tab');
  const ws = openAcceptSocket(key, spaceId, term.cols, term.rows);
  const send = (d) => ws.readyState === 1 && ws.send(d);
  const drawn = glyphSwapper();
  ws.onmessage = (ev) => term.write(drawn(ev.data));
  ws.onclose = (ev) => done(ev.code === 4200);
  term.onData(send);
  const sized = new ResizeObserver(() => {
    fit.fit();
    send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
  });
  sized.observe(host);
  term.focus();
  const end = () => {
    ws.onclose = null;
    ws.close();
    sized.disconnect();
    term.dispose();
  };
  return { send, end };
}

const sessions = new Map();

// Images and files into a chat, the way a terminal app takes them: the agent gets each file's path as a paste.
// Claude Code and Codex turn a pasted image path into an attachment ([Image #1]); Codex takes one path per paste.
// Real.app hands over files dragged in from Finder by their own paths (dropPaths); an image pasted with ⌘V, or a
// file dropped in a browser, is saved on the Mac first (POST /api/uploads).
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
    const ids = [activeAgent()?.id, mobileChatId()];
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
export async function jumpToAgent(id, text = '', items = null) {
  let a = agentById(id);
  if (a && !a.attachable && a.status === 'unknown') {
    openAgent(a.id);
    if (text) toast({ kind: 'warn', title: 'Activity unknown', body: 'Resume this chat before sending text.', actions: [{ label: 'Resume', run: async () => { const resumed = await resumeAgent(a.id); if (resumed) queueInput(resumed.id, text); } }], timeout: 10000 });
    return;
  }
  if (a && !a.attachable && a.status === 'live_elsewhere') {
    openAgent(a.id);
    if (text || items?.length) {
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
  if (text || items?.length) getSession(target).queueInput(text, items);
  openAgent(target);
}

setOnAgentRenamed((from, to, reuse) => {
  const session = sessions.get(from);
  if (!session) return;
  sessions.delete(from);
  if (reuse || sessions.has(to)) session.dispose();
  else { session.agentId = to; sessions.set(to, session); }
});

// The server went away (it crashed, restarted, the network dropped) and is back: the terminals on screen attach again,
// the one with the keyboard first, at most three at a time. Only those it took from under us: one that was detached, or
// runs in another terminal, stays as it is, and a chat that ended with the server is for the user to resume. The tabs
// behind attach when they are shown.
const GONE = [1001, 1006]; // close codes without a word from the server about this chat
const AT_ONCE = 3;
const TRIES = 5; // in a row: a server that goes down each time a chat attaches is left alone
// What xterm sends that nobody typed: mouse and focus reports, answers to a program's questions.
const NOT_TYPED = /^\x1b(\[(<|M|[IO]$|\?|>|\d+;\d+R)|[\]P].)/;
let attaching = false;
let attachTimer = null;
// With a fresh list of chats: by an old one a chat that ended with the server still runs, and attaching would wake it.
const attachFresh = (list) => list.then(attachLost, attachLostSoon);
function attachLostSoon() {
  clearTimeout(attachTimer);
  attachTimer = setTimeout(() => {
    // without the events socket the server is away: it tells when it is back
    if (getState().events === 'open' && [...sessions.values()].some((s) => s.waits() && s.container)) attachFresh(refresh());
  }, 2000);
}
async function attachLost() {
  if (attaching) return attachLostSoon();
  attaching = true;
  const tried = new Set();
  const next = () => {
    const lost = [...sessions.values()].filter((s) => !tried.has(s) && s.waits() && s.container && agentById(s.agentId)?.attachable);
    return lost.find((s) => s.host.contains(document.activeElement)) || lost[0];
  };
  const work = async () => {
    for (let s; getState().events === 'open' && (s = next()); ) {
      tried.add(s);
      s.tries++;
      s.reconnect();
      await s.settled();
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  attaching = false;
}
setOnServerBack(attachFresh);

setOnTabClosed((key) => {
  if (key.startsWith('agent:')) {
    const id = key.slice(6);
    // On mobile the same session may be in use; only dispose when no view holds it.
    const s = sessions.get(id);
    if (s && !s.container) disposeSession(id);
    else if (s) s.disposeWhenDetached = true;
  }
});

// The notes' titles show in the chips over their references: draw them again when the notes change.
let lastNotes = null;
subscribeState(() => {
  const notes = getState().notes;
  if (notes === lastNotes) return;
  lastNotes = notes;
  for (const sess of sessions.values()) if (sess.chips.size) sess.redrawChips();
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

// A note's chip over its reference in the terminal (TermSession.drawChips): the journal icon and the note's title; a
// part of a note shows its words (when this page attached it) or "excerpt". The path under it stays the terminal's.
const CHIP_ICON = {
  note: '<path d="M3.5 2.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8Z"/><path d="M5.5 2.5v11M8.5 2.5v3.5l1.25-1 1.25 1V2.5"/>',
  excerpt: '<path d="M3 12.5V9.5c0-2.7 1.2-4.4 3.5-5.5M3 9.5h3.5v3H3ZM9.5 12.5V9.5c0-2.7 1.2-4.4 3.5-5.5M9.5 9.5H13v3H9.5Z"/>',
};
// part: 'head' or 'tail' of a reference broken over two rows; the label goes in one of them.
function fillChip(el, ref, part = null, label = true) {
  el.classList.add('term-chip');
  const chip = document.createElement('span');
  chip.className = part ? `term-chip-in ${part}` : 'term-chip-in';
  el.replaceChildren(chip);
  if (!label) return;
  const { title } = noteLabel(ref.noteId);
  const words = ref.excerpt ? excerptText(ref.path) : null;
  chip.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CHIP_ICON[ref.excerpt ? 'excerpt' : 'note']}</svg>`;
  const name = document.createElement('span');
  name.className = 'term-chip-name';
  name.textContent = words ? `“${words.replace(/\s+/g, ' ')}”` : title;
  chip.append(name);
  if (ref.excerpt) {
    const from = document.createElement('span');
    from.className = 'term-chip-from';
    from.textContent = words ? title : 'excerpt';
    chip.append(from);
  }
}

// A row's text and, for each character, its cell (a wide character takes two), as fileLinks reads them.
function rowCells(line, y) {
  if (!line) return null;
  let text = '';
  const col = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const ch = cell.getChars() || ' ';
    for (let i = 0; i < ch.length; i++) col.push(x);
    text += ch;
  }
  col.push(line.length);
  return { y, text, col };
}

class TermSession {
  constructor(agentId) {
    this.agentId = agentId;
    this.host = document.createElement('div');
    this.host.className = 'term-host';
    this.term = new Terminal({
      ...termOptions(),
      allowProposedApi: true, // registerDecoration: the chips over notes' references
      drawBoldTextInBrightColors: false,
      macOptionClickForcesSelection: true,
      // Links a program marks in its output (OSC 8, as Claude Code does) open on click. xterm's default asks
      // "could be dangerous" and opens a blank window first, which Real.app cannot hand to the browser.
      linkHandler: { activate: (e, uri) => {
        if (e.button) return; // a right-click's release over the link (its menu's rounded corner lets it through)
        const path = localHtmlPath(uri);
        if (path) openChatPage(this.agentId, path, modClick(e));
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
    this.pending = null; // { text, items } to type once the prompt is up
    this.lost = false; // the server went away under it, until it is attached again (attachLost)
    this.tries = 0;
    this.typed = ''; // what was typed meanwhile
    this.chips = new Map(); // key → { deco, marker }: notes' references shown as chips
    this.unsent = new Map(); // ref → when: notes' references pasted into the message since the last Enter
    this.gotOutput = false;
    this.tail = '';
    this.decoder = new TextDecoder();
    this.container = null;
    this.holders = []; // the views that want the terminal, oldest first: [{ el, opts }]; it shows in the last one
    this.opts = {}; // the shown view's own options: { fontSize } on a Wall
    this.disposeWhenDetached = false;

    this.term.onData((d) => {
      if (d.includes('\r')) this.unsent.clear(); // Enter: the message is sent (or a new one begins)
      this.type(d);
    });
    this.term.onRender(() => this.scheduleChips());
    this.term.onScroll(() => this.scheduleChips());
    this.host.addEventListener('keydown', (e) => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (e.code === 'KeyJ' && mod && e.shiftKey && !e.altKey && !e.isComposing) {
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
    this.term.onRender(() => this.scheduleChips());
    this.term.onScroll(() => this.scheduleChips());
    // File paths on screen become links (filelinks.js): click = Quick Look, ⌘-click = open, right-click = the menu.
    this.hoverLink = null;
    this.term.registerLinkProvider({ provideLinks: (y, done) => this.fileLinks(y, done) });
    // A right-click on a link opens its menu; the capture phase keeps xterm from selecting the word under it first.
    this.host.addEventListener(
      'contextmenu',
      (e) => {
        const quote = this.term.getSelection() || this.mouseQuote;
        if (quote?.trim()) {
          e.preventDefault();
          e.stopPropagation();
          openContextMenu(e.clientX, e.clientY, [
            { label: 'Copy', icon: 'copy', kbd: isMac ? '⌘C' : undefined, run: () => navigator.clipboard?.writeText(quote).catch(() => {}) },
            { separator: true },
            { label: 'Remember This…', icon: 'journal', kbd: '⇧⌘J', run: () => this.remember(quote) },
          ]);
          return;
        }
        if (!this.hoverLink) return;
        e.preventDefault();
        e.stopPropagation();
        showFileLinkMenu(this.hoverLink, e.clientX, e.clientY);
      },
      true,
    );
    this.term.onResize(({ cols, rows }) => {
      this.sendResize(cols, rows);
      this.redrawChips(); // the rows reflow under the chips: drawn again where the references are now
    });
    this.term.attachCustomKeyEventHandler((e) => {
      // Shift+Enter inserts a newline in Claude Code (sent as ESC CR, like Option+Enter).
      if (e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') this.type('\x1b\r');
        return false;
      }
      // Cmd+Backspace deletes the line before the cursor, as in macOS text fields. Sent as Ctrl+U, like iTerm2 and
      // VS Code's terminal; it never closes the chat.
      if (e.key === 'Backspace' && e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') {
          e.preventDefault();
          this.type('\x15');
        }
        return false;
      }
      // App shortcuts (Cmd+K, Cmd+1..9, ...) are handled by the window listener; keep xterm out of them.
      if (e.metaKey && !['c', 'v', 'a', 'x'].includes(String(e.key).toLowerCase())) return false;
      return true;
    });

    // Text that comes without key presses (dictation, the emoji panel, a text expander) xterm takes only while it
    // thinks no key is down. A shortcut that moves the keyboard away (⌘K, ⌘Tab) takes the key's release with it, and
    // everything dictated later was dropped. So the key is let go when the keyboard leaves: a bare Shift, the one kind
    // of release after which xterm does not take the focus back.
    this.host.addEventListener('focusout', (e) => {
      if (!e.target.matches?.('.xterm-helper-textarea')) return;
      const up = new KeyboardEvent('keyup', { key: 'Shift' });
      Object.defineProperty(up, 'keyCode', { value: 16 });
      e.target.dispatchEvent(up);
    });
    // Capture phase: ahead of xterm's own paste and drop handling on its textarea.
    this.host.addEventListener('paste', (e) => this.onPaste(e), true);
    this.host.addEventListener('dragover', (e) => {
      // A note dragged from AJournal: it goes into this chat's message (Journal.jsx adds it).
      if (e.dataTransfer?.types?.includes('application/x-real-note')) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        this.host.classList.add('file-over');
        return;
      }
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
      const noteId = e.dataTransfer?.getData('application/x-real-note');
      if (noteId) {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('orbit-note-drop', { detail: { noteId, agentId: this.agentId } }));
        return;
      }
      if (!hasFiles(e) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      this.attachFiles([...e.dataTransfer.files]);
    });
  }

  remember(quote) {
    setState({ contextMenu: null });
    captureQuote({ agentId: this.agentId, quote });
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
            // The left button only: a right-click opens the menu, and its release must not open the file too.
            activate: (e) => !e.button && openFileLink(link, { meta: modClick(e) }),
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

  // Attachments (attachments.js) into the input, not sent: each note's reference, then its pictures, each as its own
  // paste a moment apart, as files dropped one by one. A space closes Claude Code's "@" file list after a reference
  // and keeps the next one apart; Codex puts its own after a picture.
  // The items not in the message yet: a note already there is not pasted again.
  newAttachments(items) {
    const kind = agentById(this.agentId)?.agentKind;
    return items.filter((it) => !((it.kind === 'note' || it.kind === 'excerpt') && this.inMessage(noteRef(it, kind))));
  }

  async pasteAttachments(items) {
    const kind = agentById(this.agentId)?.agentKind;
    const steps = items.flatMap((it) => (it.kind === 'note' || it.kind === 'excerpt' ? [{ ref: noteRef(it, kind) }, ...it.images.map((p) => ({ path: p }))] : [{ path: it.path }]));
    let spaced = true;
    for (const [i, st] of steps.entries()) {
      if (i) await new Promise((r) => setTimeout(r, 250));
      if (st.ref) {
        this.term.paste(`${spaced ? '' : ' '}${st.ref} `);
        this.unsent.set(st.ref, Date.now());
        spaced = true;
      } else {
        if (!spaced && kind !== 'codex') this.send(' ');
        this.term.paste(quotePath(st.path));
        spaced = kind === 'codex';
      }
    }
    this.term.focus();
  }

  // A reference pasted since the last Enter and still in the message being written: the rows from the cursor up to
  // the input box's top line (Claude Code draws one; at most 8 rows), a wrapped reference read across its rows. One
  // pasted a moment ago counts before the chat has echoed it.
  inMessage(ref) {
    if (!this.unsent.has(ref)) return false;
    if (Date.now() - this.unsent.get(ref) < 2000) return true;
    const buf = this.term.buffer.active;
    const rows = [];
    for (let y = buf.baseY + buf.cursorY; y >= 0 && rows.length < 8; y--) {
      const text = rowCells(buf.getLine(y), y)?.text || '';
      if (text.includes('──')) break;
      rows.unshift(text);
    }
    if (rows.join('').includes(ref)) return true;
    this.unsent.delete(ref); // erased from the message
    return false;
  }

  // A note's reference on screen, in the message being written or in the conversation, is shown as a chip with the
  // note's title, as Claude Code shows a picture as [Image #1]. Only what the eye reads changes: the text under it
  // stays the path for editing, copying and sending. With the cursor in it, or split over two rows, it stays text.
  scheduleChips() {
    if (this.chipFrame || !this.opened) return;
    this.chipFrame = requestAnimationFrame(() => {
      this.chipFrame = 0;
      this.drawChips();
    });
  }

  drawChips() {
    const buf = this.term.buffer.active;
    const seen = new Set();
    if (buf.type === 'normal') {
      const cursorY = buf.baseY + buf.cursorY;
      const rows = [];
      for (let y = buf.viewportY; y < buf.viewportY + this.term.rows; y++) rows.push(rowCells(buf.getLine(y), y));
      const covered = new Map(); // row → first column taken by a reference that began on the row above
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!r) continue;
        // This row and the next as one text: a reference broken over two rows (Claude Code and Codex wrap the message
        // themselves and indent the next row; xterm wraps a long line) reads whole.
        const next = rows[i + 1];
        const end = r.text.trimEnd().length;
        const lead = next ? next.text.length - next.text.trimStart().length : 0;
        const joined = next ? r.text.slice(0, end) + next.text.slice(lead) : r.text;
        if (!joined.includes('/journal/')) continue;
        for (const m of joined.matchAll(NOTE_REF)) {
          const a = m.index;
          const b = a + m[0].length;
          if (a >= end || r.col[a] < (covered.get(r.y) ?? 0)) continue;
          const segs = [{ y: r.y, x: r.col[a], w: r.col[Math.min(b, end)] - r.col[a] }];
          if (b > end) {
            segs.push({ y: next.y, x: next.col[lead], w: next.col[lead + b - end] - next.col[lead] });
            covered.set(next.y, next.col[lead + b - end]);
          }
          if (segs.some((g) => g.y === cursorY && buf.cursorX >= g.x && buf.cursorX < g.x + g.w)) continue;
          const ref = { noteId: m[1], excerpt: !!m[3], path: m[0].replace(/^@/, '') };
          const main = segs.length > 1 && segs[1].w > segs[0].w ? 1 : 0; // the label goes in the longer part
          segs.forEach((g, k) => {
            const key = `${g.y}:${g.x}:${g.w}:${k}:${m[0]}`;
            seen.add(key);
            if (this.chips.has(key)) return;
            const marker = this.term.registerMarker(g.y - cursorY);
            const deco = marker && this.term.registerDecoration({ marker, x: g.x, width: g.w, layer: 'top' });
            if (!deco) return void marker?.dispose();
            // xterm drops a marker whose row goes in a reflow or a trim: forget its chip, so the reference gets a new one.
            marker.onDispose(() => {
              if (this.chips.get(key)?.marker !== marker) return;
              deco.dispose();
              this.chips.delete(key);
              this.scheduleChips();
            });
            const part = segs.length === 1 ? null : k === 0 ? 'head' : 'tail';
            deco.onRender((el) => {
              if (!el.firstChild) fillChip(el, ref, part, k === main);
            });
            this.chips.set(key, { deco, marker });
          });
        }
      }
    }
    for (const [key, c] of this.chips) {
      if (seen.has(key)) continue;
      c.deco.dispose();
      c.marker.dispose();
      this.chips.delete(key);
    }
  }

  // The notes' titles changed: draw the chips again.
  redrawChips() {
    for (const c of this.chips.values()) {
      c.deco.dispose();
      c.marker.dispose();
    }
    this.chips.clear();
    this.scheduleChips();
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
    const own = this.opts.fontSize && !getState().isMobile ? { fontSize: this.opts.fontSize } : {};
    for (const [k, v] of Object.entries({ ...termOptions(), ...own })) if (this.term.options[k] !== v) this.term.options[k] = v;
    this.scheduleFit();
  }

  // The views that want this terminal: attach puts a view last (it shows the terminal), detach takes one away (the
  // one before it shows it again). Views re-render through on() to say "shown in another place" when not last.
  attach(container, opts = {}) {
    this.holders = [...this.holders.filter((h) => h.el !== container), { el: container, opts }];
    this.mount(container, opts);
  }

  // A view's own options changed (a Wall's text size): applied when it shows the terminal.
  setViewOptions(container, opts) {
    const h = this.holders.find((x) => x.el === container);
    if (!h) return;
    h.opts = opts;
    if (this.container === container) {
      this.opts = opts;
      this.applyOptions();
    }
  }

  shownIn(container) {
    return this.container === container;
  }

  mount(container, opts) {
    // Shown again (tab switch, Chat → Terminal on the phone): another client of the same session may have set a
    // different screen size meanwhile, so take it back once laid out.
    if (this.status === 'open') this.needRefit = true;
    this.container = container;
    this.opts = opts || {};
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
    this.listeners.forEach((fn) => fn());
  }

  detach(container) {
    this.holders = this.holders.filter((h) => h.el !== container);
    if (this.container !== container) return;
    this.dragStart = null;
    this.mouseQuote = '';
    if (this.ro) this.ro.disconnect();
    this.ro = null;
    if (this.host.parentNode === container) container.removeChild(this.host);
    this.container = null;
    const back = this.holders.filter((h) => h.el.isConnected).pop();
    if (back) return this.mount(back.el, back.opts);
    this.listeners.forEach((fn) => fn());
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
    const { cols, rows } = this.term;
    const place = this.place || this.placeOnScreen();
    try {
      this.fit.fit();
    } catch {
      /* renderer not ready */
    }
    if (place && (this.term.cols !== cols || this.term.rows !== rows)) this.keepPlace(place);
    if (this.status === 'idle') this.connect();
    else if (this.needRefit && this.status === 'open') {
      this.needRefit = false;
      this.sendResize(this.term.cols, this.term.rows, true);
    }
  }

  // At a new size Claude Code and Codex paint the whole chat again, and a reader who had scrolled up was thrown out of
  // their place. The lines that were on screen are looked for once the painting is done.
  placeOnScreen() {
    const buf = this.term.buffer.active;
    if (buf.type !== 'normal' || buf.viewportY >= buf.baseY) return null; // at the end: it stays at the end
    const lines = [];
    for (let i = 0; i < this.term.rows; i++) {
      const text = buf.getLine(buf.viewportY + i)?.translateToString(true).trim().slice(0, 20) || '';
      if (text.length > 5) lines.push({ text, i });
    }
    return lines.length ? { lines, until: Date.now() + 1500 } : null;
  }
  keepPlace(place = this.place) {
    this.place = place;
    clearTimeout(this.placeTimer);
    this.placeTimer = setTimeout(() => {
      this.place = null;
      const buf = this.term.buffer.active;
      const rows = Array.from({ length: buf.length }, (_, y) => buf.getLine(y)?.translateToString(true).trim() || '');
      // the same words may stand in several places: the line with the most of its neighbours around it is the one
      let best = null;
      place.lines.slice(0, 8).forEach((l) => rows.forEach((row, y) => {
        if (!row.startsWith(l.text)) return;
        const near = rows.slice(Math.max(0, y - 10), y + 2 * this.term.rows);
        const score = place.lines.filter((x) => near.some((r) => r.startsWith(x.text))).length;
        if (!best || score > best.score) best = { score, top: y - l.i };
      }));
      if (best) this.term.scrollToLine(Math.max(0, best.top));
    }, Math.max(0, Math.min(250, place.until - Date.now())));
  }

  connect() {
    this.closeSocket();
    if (this.everConnected) this.term.write('\r\n\x1b[2m-- reconnecting --\x1b[0m\r\n');
    this.everConnected = true;
    this.gotOutput = false;
    this.openedAt = 0;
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
      if (this.lost) setTimeout(() => this.back(), 1500); // it drew nothing
    };
    const drawn = glyphSwapper();
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      const d = ev.data;
      if (typeof d === 'string') {
        this.term.write(drawn(d));
        this.noteOutput(d);
      } else if (d instanceof ArrayBuffer) {
        this.term.write(drawn(d));
        this.noteOutput(this.decoder.decode(d, { stream: true }));
      } else if (d && d.arrayBuffer) {
        d.arrayBuffer().then((b) => {
          this.term.write(drawn(b));
          this.noteOutput(this.decoder.decode(b, { stream: true }));
        });
        return;
      }
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearTimeout(this.fallbackTimer);
      const lived = this.openedAt ? Date.now() - this.openedAt : 0;
      if (lived > 10000) this.tries = 0;
      this.lost = GONE.includes(ev.code);
      if (!this.lost) this.typed = '';
      this.setStatus('closed', { code: ev.code, reason: ev.reason, lived });
      if (this.lost) attachLostSoon(); // when only this socket dropped: the server is there and will not come "back"
    };
    ws.onerror = () => {};
  }

  reconnect() {
    this.connect();
  }

  // The server is back and the chat drew itself: what was typed meanwhile goes first, in its order.
  back() {
    if (!this.lost || this.status !== 'open') return;
    this.lost = false;
    if (this.typed) this.send(this.typed);
    this.typed = '';
    this.setStatus(this.status, this.info);
  }

  // The server went away under it and it attaches again by itself.
  waits() {
    return this.lost && this.status === 'closed' && this.tries < TRIES;
  }

  // Attached and drawn, or closed again; a second at most.
  settled() {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        off();
        resolve();
      };
      const t = setTimeout(done, 1000);
      const off = this.on(() => (this.status === 'closed' || (this.status === 'open' && !this.lost)) && done());
    });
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

  // From the keyboard: kept while the server is away (back).
  type(data) {
    if (!this.lost || NOT_TYPED.test(data)) this.send(data);
    else this.typed = (this.typed + data).slice(0, 4000);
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
    if (this.lost && !this.gotOutput) setTimeout(() => this.back(), 150);
    this.gotOutput = true;
    this.armQuiet();
    if (this.place) this.keepPlace(); // still painting
  }

  // While a stopped session wakes, `claude attach` shows a transcript preview with a prompt of its own; text typed
  // there is lost. The real prompt is a ❯ printed after the last wake marker.
  waking() {
    const i = Math.max(...WAKE_MARKERS.map((m) => this.tail.lastIndexOf(m)));
    return i >= 0 && this.tail.indexOf('\u276f', i) < 0;
  }

  queueInput(text, items = null) {
    this.pending = text || items?.length ? { text, items } : null;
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
    const { text, items } = this.pending;
    this.pending = null;
    if (text) this.send(text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text);
    if (items?.length) this.pasteAttachments(items);
    this.focus();
  }

  // Programmatic focus never steals from a window over the page, the palette, a menu or the new-agent form.
  focus() {
    const s = getState();
    if (!this.opened || s.palette || s.newForm || s.contextMenu || windowOpen()) return;
    this.term.focus();
  }

  dispose() {
    this.closeSocket();
    clearTimeout(this.quietTimer);
    clearTimeout(this.placeTimer);
    cancelAnimationFrame(this.chipFrame);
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
