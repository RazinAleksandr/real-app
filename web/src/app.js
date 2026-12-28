// Orbit.app bridge (APP.md, "Native ↔ web bridge") and the Space enter/close actions built on it.
// In a browser there is no bridge: post() does nothing, and Enter/Close call the server's windows API.

import { api, RELAY_MODE } from './api.js';
import {
  getState, setState, subscribeState, openMapAt, openPalette, closePalette, selectSpace, toast, dismissToast,
  loadNotes, openNote, refresh, refreshSpaces, openAgent, agentById, rememberHistoryAgent, windowAction, openSettings, openWhatsNew, switchLayout,
  openNewForm, onOpenSuggestion, onMomentPlan, openMoment, toggleProactivePanel, openWindowForm, noteProactiveSeen,
} from './state.js';
import { jumpToAgent, dropPaths } from './terminals.js';
import { setChatDraft } from './components/Chat.jsx';
import { APP_ICONS } from './app-icons.js';
import { windowsNeed, releaseSummary, hostCaps, IN_DEMO } from './lib.js';
import { problemReportUrl } from './report.js';
import { canSendFeedback, openFeedbackFromApp } from './feedback.js';

// Real.app on the Mac (WKWebView) or Real for Windows (WebView2, windows/): the same messages either way.
const handler = () => window.webkit?.messageHandlers?.orbit || window.chrome?.webview || null;

// Running inside Real.app or Real for Windows.
export const isApp = () => !!handler();

// The app the page runs in: 'mac', 'windows', or null in a browser.
export const appHost = () => (window.webkit?.messageHandlers?.orbit ? 'mac' : window.chrome?.webview ? 'windows' : null);

// Web → native. Returns false when there is no bridge (browser). The demo speaks only for its own look and Real's
// update: its files and Spaces are made up.
const DEMO_MESSAGES = new Set(['ready', 'theme', 'zoom', 'update', 'appIcon']);
export function post(type, payload = {}) {
  const h = handler();
  if (!h || (IN_DEMO && !DEMO_MESSAGES.has(type))) return false;
  try {
    h.postMessage({ type, ...payload });
    return true;
  } catch {
    return false;
  }
}

// Real.app's folder picker (NSOpenPanel, APP.md): → the chosen folder's path, or null when cancelled.
// In a browser there is no picker: null at once (the folder is typed instead).
let pickSeq = 0;
const picks = new Map(); // requestId → resolve
export function pickFolder(start = '', message = '') {
  const requestId = `folder-${++pickSeq}`;
  return new Promise((resolve) => {
    picks.set(requestId, resolve);
    if (!post('pickFolder', { requestId, start, ...(message && { message }) })) {
      picks.delete(requestId);
      resolve(null);
    }
  });
}
function folderPicked({ requestId, path } = {}) {
  const resolve = picks.get(requestId);
  if (!resolve) return;
  picks.delete(requestId);
  resolve(typeof path === 'string' && path ? path : null);
}

// ------------------------------------------------------------------ the demo (Real for Windows; the phone's pairing screen)

// Try the Demo: the sample world (fixtures.js) in this window, to look around without an agent signed in. The real
// chats go on in the server meanwhile.
export const canTryDemo = () => appHost() === 'windows' && !IN_DEMO;
export const tryDemo = () => location.assign(`${import.meta.env.BASE_URL}?fixtures=1&demo=app&host=${RELAY_MODE ? 'mac' : hostCaps.host}&version=${encodeURIComponent(getState().version)}`);
export const leaveDemo = (params = {}) => {
  const q = new URLSearchParams(params).toString();
  location.assign(`${import.meta.env.BASE_URL}${q && `?${q}`}`);
};

// Run fn once the first data load is done (native calls may arrive before that).
function whenBooted(fn) {
  if (getState().boot === 'ready') {
    fn();
    return;
  }
  const off = subscribeState(() => {
    if (getState().boot !== 'ready') return;
    off();
    fn();
  });
}

// ------------------------------------------------------------------ Space progress

const BUSY = new Set(['entering', 'closing']);
const PHASES = new Set(['entering', 'entered', 'closing', 'closed', 'failed']);
const opTimers = new Map();

export const isBusyOp = (op) => !!op && BUSY.has(op.phase);

function clearOp(spaceId) {
  const op = getState().spaceOps[spaceId];
  if (op?.toast && BUSY.has(op.phase)) dismissToast(op.toast);
  const spaceOps = { ...getState().spaceOps };
  delete spaceOps[spaceId];
  setState({ spaceOps });
}

// The button Real.app asks for under "Entered …" (spaceEvent action). Without Accessibility the message stays until it
// is closed or Enter goes on; the button does not close it.
const ENTER_ACTIONS = {
  accessibility: () => ({ label: 'Open Accessibility Settings', keep: true, run: () => post('grantAccessibility') }),
  ownDesktops: (spaceId) => ({ label: 'Move to Its Own Desktops', run: () => post('moveSpaceToDesktops', { spaceId }) }),
};

// orbitApp.spaceEvent: progress of entering / closing a Space. Shows a toast (one per Space, updated in
// place) and the spinner on the Space header and the Map label while it is busy.
export function spaceEvent(ev) {
  const { spaceId, phase } = ev || {};
  if (!spaceId || !PHASES.has(phase)) return;
  const message = ev.message ? String(ev.message) : '';
  const prev = getState().spaceOps[spaceId];
  const name = getState().spaces.find((s) => s.id === spaceId)?.title || spaceId;
  const busy = BUSY.has(phase);
  const closingFailed = phase === 'failed' && prev?.phase === 'closing';
  const title = {
    entering: `Entering ${name}…`,
    entered: `Entered ${name}`,
    closing: `Closing ${name}…`,
    closed: `Closed ${name}`,
    failed: closingFailed ? `Could not close ${name}` : `Could not enter ${name}`,
  }[phase];
  const action = phase === 'entered' ? ENTER_ACTIONS[ev.action]?.(spaceId) : null;
  const id = toast({
    key: `space:${spaceId}`,
    kind: phase === 'failed' ? 'error' : busy || action ? 'info' : 'success',
    title,
    body: message,
    mono: message.includes('\n'),
    spinner: busy,
    timeout: busy || action?.keep ? 0 : action ? 20000 : phase === 'failed' ? 9000 : message ? 7000 : 4000,
    actions: action ? [action] : undefined,
  });
  setState((s) => ({ spaceOps: { ...s.spaceOps, [spaceId]: { phase, message, at: Date.now(), toast: id } } }));
  // A busy phase ends by itself if the final event never comes; a final phase lingers briefly (failed: in red).
  clearTimeout(opTimers.get(spaceId));
  opTimers.set(spaceId, setTimeout(() => clearOp(spaceId), busy ? 120000 : phase === 'failed' ? 9000 : 1500));
  if (!busy) refreshSpaces().then(() => phase === 'closed' && showNeedYou(spaceId));
}

// After Close: the windows with unsaved changes it left open, in a dialog (nothing when there are none).
export function showNeedYou(spaceId) {
  const space = getState().spaces.find((s) => s.id === spaceId);
  if (!windowsNeed(space).length || getState().dialog) return;
  setState({ dialog: { kind: 'need', spaceId }, contextMenu: null });
}

// One window Close left open: bring it forward, or save its files and close it.
export async function needWindow(spaceId, folder, action) {
  try {
    const res = await api.windowOne(spaceId, action === 'show' ? 'show' : 'close', { folder, save: action === 'save' });
    if (res && res.ok === false) throw new Error(res.output || 'The window did not close.');
  } catch (e) {
    toast({ kind: 'error', title: 'Window', body: e.message, timeout: 8000 });
  }
  await refreshSpaces();
}

// A row of the Space's Windows list (Real.app): switch to its desktop and raise it, or only go to the desktop.
export function showSpaceWindow(spaceId, desktop, wid) {
  post('showSpaceWindow', { spaceId, desktop, ...(wid ? { wid } : {}) });
}

// Remove from Space (Real.app): the window stays open where it is; Close and Enter leave it out from now on.
export function removeFromSpace(spaceId, item) {
  if (!item?.wid) return;
  post('removeSpaceWindow', { spaceId, wid: item.wid });
  const name = getState().spaces.find((s) => s.id === spaceId)?.title || spaceId;
  toast({ kind: 'info', title: `${item.title} is no longer in ${name}`, body: 'It stays open. To add it again, move it to another desktop and back.', timeout: 5000 });
}

// Change the saved windows (ctx edit): what Enter opens next. A toast says what changed, with Undo. → done?
export async function editWindows(spaceId, edit) {
  let res;
  try {
    res = await api.windows(spaceId, 'edit', edit);
  } catch (e) {
    toast({ kind: 'error', title: 'The Windows list did not change', body: e.message, timeout: 8000 });
    await refreshSpaces();
    return false;
  }
  await refreshSpaces();
  if (res.undo) {
    toast({
      kind: 'info', title: res.summary, timeout: 10000,
      actions: [{ label: 'Undo', run: () => editWindows(spaceId, res.undo) }],
    });
  }
  return true;
}

const FOLDER_APPS = { code: 'VS Code', cursor: 'Cursor', finder: 'Finder' };
// Add a folder's window: Real.app's folder picker, or a field in the list in a browser.
export async function addFolderWindow(space, kind, desktop) {
  if (!isApp()) return openWindowForm(space.id, { kind, desktop });
  const folder = await pickFolder(space.root || '', `The folder Enter opens in ${FOLDER_APPS[kind]}.`);
  if (folder) await editWindows(space.id, { op: 'add', kind, folder, desktop });
}

// orbitApp.spaceWindowAdded: the user moved a window onto a desktop of a Space.
function spaceWindowAdded(ev) {
  const { spaceId, wid, title } = ev || {};
  if (!spaceId || !wid) return;
  const name = getState().spaces.find((s) => s.id === spaceId)?.title || spaceId;
  toast({
    key: `added:${wid}`,
    kind: 'info',
    title: `${title || 'The window'} is now in ${name}`,
    body: 'It is on a desktop of the Space, so Close and Enter include it.',
    timeout: 8000,
    actions: [{ label: 'Undo', run: () => post('removeSpaceWindow', { spaceId, wid }) }],
  });
}

// ------------------------------------------------------------------ Enter / Close / Save

// Enter a Space: in Orbit.app the native side opens (or switches to) the Space's desktop with its saved
// windows. In a browser ctx brings the open ones to the front and opens the rest.
export async function enterSpace(spaceId) {
  if (isBusyOp(getState().spaceOps[spaceId])) return;
  if (isApp()) {
    spaceEvent({ spaceId, phase: 'entering' });
    post('enterSpace', { spaceId });
    return;
  }
  spaceEvent({ spaceId, phase: 'entering', message: 'Opening the saved windows' });
  try {
    const res = await api.windows(spaceId, 'open');
    if (res && res.ok === false) throw new Error(res.output || res.error || 'ctx failed');
    spaceEvent({ spaceId, phase: 'entered', message: (res && res.output) || '' });
  } catch (e) {
    spaceEvent({ spaceId, phase: 'failed', message: e.message });
  }
}

// Close a Space: save, close its windows (and, in Orbit.app, remove the desktop Orbit made for it).
export async function closeSpace(spaceId) {
  if (isBusyOp(getState().spaceOps[spaceId])) return;
  if (isApp()) {
    spaceEvent({ spaceId, phase: 'closing' });
    post('closeSpace', { spaceId });
    return;
  }
  spaceEvent({ spaceId, phase: 'closing', message: 'Saving, then closing the windows' });
  try {
    const res = await api.windows(spaceId, 'close');
    if (res && res.ok === false) throw new Error(res.output || res.error || 'ctx failed');
    spaceEvent({ spaceId, phase: 'closed', message: ((res && res.output) || '').split('\n').pop() });
  } catch (e) {
    spaceEvent({ spaceId, phase: 'failed', message: e.message });
  }
}

export const saveSpace = (spaceId) => windowAction(spaceId, 'save');

// ------------------------------------------------------------------ native → web

// orbitApp.openAgent: open the agent's tab; with a draft, type it once the terminal is quiet (no Enter).
async function openAgentFromApp(agentId, opts) {
  if (!agentId) return;
  const draft = opts && typeof opts.draft === 'string' ? opts.draft : '';
  if (IN_DEMO && !agentById(agentId)) return leaveDemo({ agent: agentId, ...(draft && { draft }) }); // a real chat's notification
  closePalette(); // an open in-window palette would keep the focus away from the terminal
  if (!agentById(agentId)) await api.agent(agentId).then(rememberHistoryAgent).catch(() => {});
  if (opts?.viewOnly) openAgent(agentId);
  else await jumpToAgent(agentId, draft);
}

async function selectSpaceFromApp(spaceId) {
  if (!spaceId) return;
  if (!getState().spaces.some((s) => s.id === spaceId)) await refreshSpaces();
  if (getState().spaces.some((s) => s.id === spaceId)) selectSpace(spaceId);
}

// Browser fallback of the palette panel: /?agent=<id>&draft=<text> opens the agent with the draft typed. A tapped
// reminder with Real closed: /?note=<id> opens the note.
function openFromUrl() {
  const params = new URLSearchParams(location.search);
  const suggestionId = params.get('suggestion');
  if (suggestionId) {
    params.delete('suggestion');
    const rest = params.toString();
    history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
    openSuggestion(suggestionId);
    return;
  }
  const noteId = params.get('note');
  if (noteId) {
    params.delete('note');
    history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
    openNoteLink(noteId);
    return;
  }
  const agentId = params.get('agent');
  if (!agentId) return;
  const draft = params.get('draft') || '';
  const viewOnly = params.get('viewOnly') === '1';
  params.delete('viewOnly');
  params.delete('agent');
  params.delete('draft');
  const rest = params.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  openAgentFromApp(agentId, { draft, viewOnly });
}

// A moment's notification was clicked (macOS, a push, the browser): open its chat, where its card is.
export function openSuggestion(id) {
  whenBooted(() => openMoment(id));
}
onOpenSuggestion((id) => openSuggestion(id));

// Yes on a moment: the server sent the draft and submitted it (open the chat to watch it work), or it is typed into the
// chat for the user to finish (draft; on the phone page it goes into the Chat view's message field, below any text not
// sent yet), or the New chat form opens in the moment's project with it (an idea, taken only when that chat starts).
// Nothing more is sent here.
onMomentPlan((plan) => {
  if (plan.action === 'new_chat') {
    const name = String(plan.name || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    toggleProactivePanel(false);
    openNewForm({ spaceId: plan.spaceId, projectId: plan.projectId || null, name, prompt: plan.draft, momentId: plan.moment?.id || null });
    return;
  }
  if (!plan.agentId) return;
  if (plan.action === 'draft' && getState().isMobile) {
    if (setChatDraft(plan.agentId, plan.draft)) toast({ title: 'Added below your unsent text', body: 'Nothing was sent.', timeout: 4000 });
    openAgent(plan.agentId);
    return;
  }
  if (plan.action === 'draft') openAgentFromApp(plan.agentId, { draft: plan.draft });
  else openAgent(plan.agentId);
});

// A tapped push notification while Real is open (sw.js posts open-agent): open it like the `?agent=` link.
export function openAgentLink(agentId) {
  whenBooted(() => jumpToAgent(agentId));
}

// A note from a notification (Real.app's, the phone's push, ?note=): the notes may not be loaded yet.
export function openNoteLink(id) {
  whenBooted(async () => {
    if (!getState().notes.some((n) => n.id === id)) await loadNotes();
    if (!getState().notes.some((n) => n.id === id)) return toast({ title: 'This note is no longer here.' });
    openNote(id);
  });
}

// Hooks the palette page sets (reset and focus when the panel is shown again).
export const panelHooks = { show: () => {} };

// ------------------------------------------------------------------ interface zoom (Real.app)

// Ask the app to zoom: 'in' | 'out' | 'reset'. It answers with orbitApp.zoomChanged.
export const zoomApp = (action) => post('zoom', { action });

// orbitApp.zoomChanged: the app's zoom level (1 = 100 %). `announce`: the user just changed it (menu, keys):
// show the level for a moment, like a browser does.
function zoomChanged(level, opts = {}) {
  const zoom = Number(level);
  if (!Number.isFinite(zoom) || zoom <= 0) return;
  setState({ zoom, zoomHud: opts.announce ? { level: zoom, at: Date.now() } : getState().zoomHud });
}

// ------------------------------------------------------------------ updates (Real.app, Updater.swift)

// Ask the app: 'check' | 'download' | 'install' (restart into the new version) | 'notes' (the release page) | 'store'
// (Real's page in the Microsoft Store, for the version installed from there).
export const updateApp = (action) => post('update', { action });

// orbitApp.updateState: where Real's own update is. A new version gets a toast once per version (and again when the
// user asked), with what is new in it (its release notes, What's New); a downloaded one waits with "Restart to update";
// a check the user asked for also says "up to date" or why not. The state also feeds Settings → About.
let toastedVersion = null;
function updateState(st) {
  if (!st || typeof st.phase !== 'string') return;
  setState({ appUpdate: st });
  const key = 'app-update';
  if (st.phase === 'available' && (st.announce || toastedVersion !== st.version)) {
    toastedVersion = st.version;
    const summary = releaseSummary(st.notes);
    const notes = summary ? { label: "What's new", run: openWhatsNew } : { label: 'Release notes', run: () => updateApp('notes') };
    toast({
      key,
      kind: 'info',
      title: `Real ${st.version} is available`,
      body: `${summary ? `${summary[0].toUpperCase()}${summary.slice(1)}. ` : ''}${
        st.canInstall ? `Real downloads it, checks ${appHost() === 'windows' ? 'it' : 'its signature'}, then asks to restart.` : 'Download it from the release page.'}`,
      actions: st.canInstall
        ? [{ label: 'Update', run: () => updateApp('download') }, notes]
        : [{ label: 'Release page', run: () => updateApp('notes') }, ...(summary ? [notes] : [])],
      timeout: 0,
    });
  } else if (st.phase === 'downloading') {
    toast({ key, kind: 'info', spinner: true, title: `Downloading Real ${st.version}…`, body: appHost() === 'windows' ? 'Then it is checked.' : 'Then its signature is checked.', timeout: 0 });
  } else if (st.phase === 'ready') {
    toast({
      key,
      kind: 'success',
      title: `Real ${st.version} is ready`,
      body: 'Restart Real to finish the update.',
      actions: [{ label: 'Restart to update', run: () => updateApp('install') }],
      timeout: 0,
    });
  } else if (st.phase === 'checking' && st.announce) {
    toast({ key, kind: 'info', spinner: true, title: 'Checking for updates…', timeout: 0 });
  } else if (st.phase === 'upToDate' && st.announce) {
    toast({ key, kind: 'success', title: `Real ${st.current} is up to date`, timeout: 4000 });
  } else if (st.phase === 'failed' && st.announce) {
    toast({ key, kind: 'error', title: 'Update', body: st.message || 'Failed.', timeout: 10000 });
  }
}

// ------------------------------------------------------------------ the palette's shortcut over any app (Real.app on the Mac, HotKey.swift)

// Settings asks the app: { action: 'set', code, meta, alt, ctrl, shift } (a KeyboardEvent's code and modifier keys),
// { action: 'off' } or { action: 'reset' } (back to ⌥Space). The app checks it, registers it at once and answers with
// orbitApp.paletteShortcut.
export const setPaletteShortcut = (change) => post('paletteShortcut', change);

// The shortcut's name as the page shows it until the app says otherwise, and its keys for <kbd>s: '⌥⌘P' → ⌥ ⌘ P.
export const PALETTE_SHORTCUT = '⌥Space';
export const paletteShortcutName = (st) => (st.paletteShortcut ? st.paletteShortcut.name : PALETTE_SHORTCUT);
export function shortcutKeys(name) {
  const m = /^([⌃⌥⇧⌘]*)(.+)$/u.exec(name || '');
  return m ? [...m[1], m[2]] : [];
}

// Recording a new one: a refusal said before goes (that another app holds the shortcut stays).
export function clearPaletteShortcutMessage() {
  const sc = getState().paletteShortcut;
  if (sc?.message && sc.state !== 'taken') setState({ paletteShortcut: { ...sc, message: '' } });
}

// orbitApp.paletteShortcut: { name ('⌥Space'; none when off), state ('registered' | 'off' | 'taken'), message (why a
// change was refused, or that another app holds it) }. Sent when the page is ready and after each change.
// Settings → App Icon: the app wears it and answers with orbitApp.appIcon. An app without the choice never says it.
export const setAppIcon = (id) => post('appIcon', { id });
function appIcon(id) {
  if (APP_ICONS.some((i) => i.id === id)) setState({ appIcon: id });
}

function paletteShortcut(sc) {
  if (!sc || !['registered', 'off', 'taken'].includes(sc.state)) return;
  setState({ paletteShortcut: { name: sc.state === 'off' ? null : String(sc.name || ''), state: sc.state, message: sc.message ? String(sc.message) : '' } });
}

// ------------------------------------------------------------------ the window's one bar (Real.app on the Mac, WindowBar.swift)

// Real.app's window has no title bar of its own: an empty place in the top bar moves it, and a double click there does
// what the Mac is set to (the app counts the clicks). The same strip moves the window while a dialog or a picture
// covers the page, and that one stays open.
const BAR = 32; // .titlebar in styles.css, WindowBar.height in the app
function pressBar(e) {
  if (e.button !== 0 || e.ctrlKey || e.clientY >= BAR || !e.target.closest) return;
  const cover = e.target.matches('.modal-backdrop, .demo-backdrop, .jn-viewer');
  const empty = e.target.matches('.palette-backdrop, .splash') || (e.target.closest('.titlebar') && !e.target.closest('button'));
  if (!cover && !empty) return;
  e.preventDefault(); // the keyboard stays where it is
  if (cover) e.stopPropagation();
  post('windowDrag');
}

// What the page has not saved yet when Real quits (a board's last strokes, the note being written): a WKWebView or
// WebView2 page gets no pagehide when its app quits, so the app asks first (orbitApp.saveAll) and waits up to 2 s
// before it stops the server. onBeforeQuit(fn) → unsubscribe; fn() → a Promise that settles once the data is on the
// server (rejects when it could not be saved). One still saving when the app's time is nearly up counts as failed, so
// the app hears the truth. Browsers without the app never call it: pagehide stays each part's own.
const QUIT_MS = 1800;
const beforeQuit = new Set();
export function onBeforeQuit(fn) {
  beforeQuit.add(fn);
  return () => beforeQuit.delete(fn);
}
async function saveAll() {
  const late = new Promise((_, reject) => setTimeout(() => reject(new Error('Not saved in time')), QUIT_MS));
  late.catch(() => {}); // with nothing registered no one else hears it
  const results = await Promise.allSettled([...beforeQuit].map((fn) => Promise.race([fn(), late])));
  return { saved: results.filter((r) => r.status === 'fulfilled').length, failed: results.filter((r) => r.status === 'rejected').length };
}

// Register window.orbitApp, then post `ready` once the page has its data. Methods return nothing (evaluateJavaScript
// never has to serialise a value), except saveAll: the app awaits its Promise (callAsyncJavaScript, or the DevTools
// protocol in WebView2) and reads {saved, failed}.
export function initBridge({ page = 'main' } = {}) {
  if (page === 'palette') {
    window.orbitApp = {
      openAgent() {},
      selectSpace() {},
      openMap() {},
      openPalette() {
        panelHooks.show();
      },
      spaceEvent(ev) {
        spaceEvent(ev);
      },
    };
    whenBooted(() => post('ready', { page: 'palette' }));
    return;
  }
  if (appHost() === 'mac') document.addEventListener('mousedown', pressBar, true);
  window.orbitApp = {
    openAgent(agentId, opts) {
      whenBooted(() => openAgentFromApp(agentId, opts));
    },
    openShareLink(link) {
      whenBooted(() => setState({ shareDialog: { link }, contextMenu: null }));
    },
    // Help → Report a Problem…: the address for the app to open.
    problemReportUrl() {
      return problemReportUrl();
    },
    // Help → Send Feedback…: true when its window opened.
    openFeedback() {
      return openFeedbackFromApp();
    },
    openSettings() {
      whenBooted(() => openSettings());
    },
    // A macOS notification of a moment was clicked.
    openSuggestion(id) {
      openSuggestion(id);
    },
    // View → Mobile Layout.
    switchLayout() {
      whenBooted(() => switchLayout());
    },
    zoomChanged(level, opts) {
      zoomChanged(level, opts);
    },
    selectSpace(spaceId) {
      whenBooted(() => selectSpaceFromApp(spaceId));
    },
    openMap(spaceId) {
      whenBooted(() => openMapAt(spaceId || null));
    },
    openPalette() {
      whenBooted(() => openPalette());
    },
    spaceEvent(ev) {
      spaceEvent(ev);
    },
    spaceWindowAdded(ev) {
      whenBooted(() => spaceWindowAdded(ev));
    },
    // Files dragged in from Finder: their paths go into the chat under the pointer (terminals.js).
    dropFiles(paths, at) {
      whenBooted(() => dropPaths(paths, at));
    },
    updateState(st) {
      whenBooted(() => updateState(st));
    },
    paletteShortcut(sc) {
      paletteShortcut(sc);
    },
    appIcon(id) {
      appIcon(id);
    },
    // A reminder's notification was clicked: its note, in the AJournal pane.
    openNote(id) {
      openNoteLink(id);
    },
    // The answer to pickFolder: { requestId, path } (path null when cancelled).
    folderPicked(result) {
      folderPicked(result);
    },
    // Real is quitting: everything not saved yet goes to the server now (see onBeforeQuit).
    saveAll() {
      return saveAll();
    },
  };
  // The app draws its part of the top bar in the page's theme (dark or light): the title bar on Windows, the window's
  // buttons on the Mac.
  if (isApp()) {
    let dark = null;
    const sendTheme = () => {
      const now = getState().resolvedTheme === 'dark';
      if (now !== dark) post('theme', { dark: (dark = now) });
    };
    sendTheme();
    subscribeState(sendTheme);
  }
  // The Mac's View → Mobile Layout: its checkmark, and off limits in a narrow window, which is always mobile.
  if (appHost() === 'mac') {
    let sent = null;
    const sendLayout = () => {
      const { simple, narrow } = getState();
      const now = { mobile: simple, narrow };
      if (sent && sent.mobile === now.mobile && sent.narrow === now.narrow) return;
      sent = now;
      post('layout', now);
    };
    sendLayout();
    subscribeState(sendLayout);
  }
  whenBooted(() => {
    if (appHost() === 'mac') post('feedback', { on: canSendFeedback() }); // which items its Help menu has
    post('ready');
    openFromUrl();
  });
  // Proactive's ring on a chat goes once the user looks at it after its turn (state.js, noteProactiveSeen).
  whenBooted(() => {
    const look = () => noteProactiveSeen();
    subscribeState(look);
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    look();
  });
}
