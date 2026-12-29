// App state: a tiny external store (useSyncExternalStore) plus actions.

import { useSyncExternalStore } from 'react';
import { api, ApiError, initToken, setToken, probeServer, setFixtures, connectEvents, isFixtures, uploadNoteFile, RELAY_MODE } from './api.js';
import { loadPairing, savePairing, forgetPairing, readOffer, moveOfferToQuery, clearOfferFromAddress, offerText, isIOSSafari, startRelayClient, relayClient, relayHost, allowSwitch, takeSwitch, startOfferAnswered } from './relay.js';
import { maySend, whenAllowed } from './consent.js';
import { deviceLabel } from './push.js';
import { noteFinishedTurn } from './star.js';
import { holdIntros, introShown } from './intro.js';
import { dropTake, eachLeftTake, fileKey } from './takes.js';
import { ALT_CLICK, setHostCaps, MOD, store as ls, PROJECT_SORTS, runsInOf, projectTitle, stateOf, isOpenState, STATUS_ORDER, accountLabel, accountWho, isSignedOut, notInstalled, spaceAccount, AGENT_KINDS, AGENT_SHORT, shortPath, relTime, hostCaps, IN_DEMO } from './lib.js';
import { DEFAULTS as SETTING_DEFAULTS } from './settings.js';
import { markStep, createdChat, inProjectFolder } from './tour.js';

const mq = (q) => (typeof matchMedia === 'function' ? matchMedia(q) : { matches: false, addEventListener() {} });
const darkMq = mq('(prefers-color-scheme: dark)');
const mobileMq = mq('(max-width: 767px)');
const touchMq = mq('(hover: none) and (pointer: coarse)'); // fingers, no mouse: a phone or a tablet
const inApp = () => typeof window !== 'undefined' && !!(window.webkit?.messageHandlers?.orbit || window.chrome?.webview); // app.js isApp

// Layout keys carry an "@home" suffix (kept from the multi-window build so saved tabs survive).
const wls = {
  get: (k, fallback) => ls.get(`${k}@home`, ls.get(k, fallback)),
  set: (k, v) => ls.set(`${k}@home`, v),
};
// Spaces shown on the Map.
export function scopeSpaces(s = state) {
  return visibleSpaces(s);
}
const saveSelected = (id) => {
  ls.set('selectedSpace', id);
};

// The Map replaced both the Welcome and the Graph tabs: old saved layouts are migrated.
const OLD_TABS = { welcome: 'map', graph: 'map' };
const emptyGroups = () => [{ tabs: [], active: null }];
// A saved tab layout made safe to use: one or two groups of unique tab keys, each active tab one of its tabs.
function cleanGroups(g) {
  if (Array.isArray(g) && g.length >= 1 && g.length <= 2 && g.every((x) => Array.isArray(x?.tabs))) {
    const seen = new Set();
    const groups = g
      .map((x) => {
        const tabs = x.tabs
          .filter((t) => typeof t === 'string')
          .map((t) => OLD_TABS[t] || t)
          .filter((t) => !seen.has(t) && (seen.add(t), true));
        const active = OLD_TABS[x.active] || x.active;
        return { tabs, active: tabs.includes(active) ? active : tabs[0] || null };
      })
      .filter((x, i) => i === 0 || x.tabs.length);
    return groups;
  }
  // Nothing saved (first launch) or every tab closed: the main screen, with the guide open.
  return emptyGroups();
}

// Each Space has its own screen: its tabs and split. The selected Space's screen is state.groups + activeGroup; the
// others wait in state.screens (spaceId -> { groups, activeGroup }), and all of them are saved as "screens". The one
// layout saved before screens becomes the selected Space's screen; its chats of other Spaces then go to their own
// screens as soon as the agents are known (chatsToTheirScreens).
function cleanScreen(sc) {
  const groups = cleanGroups(sc?.groups);
  return { groups, activeGroup: Math.max(0, Math.min(Number(sc?.activeGroup) || 0, groups.length - 1)) };
}
const savedScreens = (() => {
  const v = wls.get('screens', null);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
})();
// Two Spaces side by side: each side of the split is one Space's whole screen, as one group whose .space says which.
// Its screens keep one group each (a Space's own split is folded in when it goes beside another).
const isPair = (s) => s.groups.length === 2 && !!s.groups[0].space;
function mergedScreen(sc) {
  const c = cleanScreen(sc);
  const tabs = c.groups.flatMap((g) => g.tabs);
  return { tabs, active: c.groups[c.activeGroup].active || tabs[0] || null };
}
let savedSpace = ls.get('selectedSpace', null);
const savedPair = (() => {
  const v = wls.get('pair', null);
  return savedScreens && Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'string') && v[0] !== v[1] ? v : null;
})();
let firstScreen;
if (savedPair) {
  const side = Math.max(0, savedPair.indexOf(savedSpace));
  savedSpace = savedPair[side];
  firstScreen = { groups: savedPair.map((id) => ({ ...mergedScreen(savedScreens[id]), space: id })), activeGroup: side };
} else {
  firstScreen = cleanScreen(savedScreens ? savedScreens[savedSpace] : { groups: wls.get('groups', null), activeGroup: wls.get('activeGroup', 0) });
}

// A Space's Wall (its 'wall' tab): up to WALL_MAX chats side by side, each a live terminal (Wall.jsx). It may hold
// chats of any Space. tiles: chat ids in reading order; cols: 0 = as many columns as fit, else 1–4; colSizes and
// rowSizes: the shares of the grid's tracks after a drag ([] = equal); zoom: the chat filling the Wall; focus: the chat
// that takes the keys; views: { id: 'chat' } for the tiles in Chat view. Saved per device, like the tabs.
export const WALL_MAX = 12;
export const WALL_COLS = 4;
const EMPTY_WALL = Object.freeze({ tiles: [], cols: 0, colSizes: [], rowSizes: [], zoom: null, focus: null, views: {} });
const shares = (v) => (Array.isArray(v) && v.length > 1 && v.every((x) => Number.isFinite(x) && x > 0) ? v : []);
function cleanWall(w) {
  const tiles = [...new Set(Array.isArray(w?.tiles) ? w.tiles.filter((t) => typeof t === 'string' && t) : [])].slice(0, WALL_MAX);
  const cols = Number.isInteger(w?.cols) && w.cols >= 0 && w.cols <= WALL_COLS ? w.cols : 0;
  const views = {};
  for (const id of tiles) if (w?.views?.[id] === 'chat') views[id] = 'chat';
  const pick = (id) => (tiles.includes(id) ? id : null);
  return { tiles, cols, colSizes: shares(w?.colSizes), rowSizes: shares(w?.rowSizes), zoom: pick(w?.zoom), focus: pick(w?.focus) || tiles[0] || null, views };
}
function cleanWalls(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([id, w]) => [id, cleanWall(w)]));
}
function cleanWallLayouts(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((l) => l && typeof l.name === 'string' && l.name.trim())
    .map((l) => ({ ...cleanWall(l), name: l.name.trim().slice(0, 60), zoom: null }))
    .slice(0, 30);
}

// The whole layout survives a restart (the app's WebKit storage persists): every Space's screen (tabs, split, which
// side has the focus), the sidebar's view, width and visibility, folded rows. setState saves the screens and the view.
const SIDEBAR_VIEWS = ['space', 'inbox', 'remote'];
const PERSISTED = ['sidebarView', 'folded', 'journalOpen', 'chatDrafts', 'walls', 'wallLayouts'];
const savedView = wls.get('sidebarView', 'space');

let state = {
  boot: 'loading', // loading · pair (this device needs the pairing code) · ready; relay web app: relay-install · relay-pair · relay-wait
  pairError: null, // the error code that brought up the pairing screen (remote_disabled)
  fixtures: false,
  fixturesReason: '',
  version: '',
  // The features on hold that the server has on (GET /api/health → features; config.json "features"); off until it says.
  features: {},
  // The proactive layer as the server sees it: {spaces: {id: level}, projects: {"space/project": level}, muted, quiet,
  // moments, today: {spaces: {id: {looks, costUsd}}}, looking: [spaceId]}; null until loaded or when the server has it
  // off. proactivePanel: the orb's panel is open (proactiveFocus: the moment to show first).
  proactive: null,
  // Tidy Up (tidy.js): {days, auto, snoozedUntil, items: [{id, reason}], last}; null when the server has none
  tidy: null,
  tidyReview: false,
  proactivePanel: false,
  proactiveFocus: null,
  proactiveSpace: null,
  events: 'connecting',
  spaces: [],
  agents: [],
  historyAgents: {}, // older sessions opened from search, outside the recent sidebar list
  selectedSpaceId: savedSpace,
  sidebarView: SIDEBAR_VIEWS.includes(savedView) ? savedView : 'space',
  sidebarVisible: wls.get('sidebarVisible', true),
  sidebarWidth: wls.get('sidebarWidth', 290),
  splitRatio: wls.get('splitRatio', 0.5),
  collapsed: ls.get('collapsed', {}),
  projectSort: { sidebar: 'name', phone: 'recent', ...ls.get('projectSort', {}) }, // lib.js PROJECT_SORTS
  groups: firstScreen.groups,
  activeGroup: firstScreen.activeGroup,
  screens: savedScreens || {}, // the other Spaces' screens (see cleanScreen)
  folded: (() => {
    const v = wls.get('folded', {});
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  })(), // spaceId -> true: its chats are folded into its name at the start of the tabs (toggleSpaceFold)
  spaceDrag: null, // the id of a Space being dragged from the activity bar (onto one half of the window)
  walls: cleanWalls(wls.get('walls', {})), // spaceId -> its Wall (the 'wall' tab): see "the Wall" below
  wallKeys: 0, // counts the times the framed tile was asked for, also when it had the frame already (Wall.jsx gives it the keys)
  wallLayouts: cleanWallLayouts(wls.get('wallLayouts', [])), // the Wall layouts saved by name, for any Space
  notes: [], // Journal: every note, newest first (loadNotes, then 'note' events)
  notesLoaded: false,
  boards: [], // Boards: every board, newest first, without its drawing (loadBoards, then 'board' events)
  boardsLoaded: false,
  boardAsked: 0, // counts openBoard: the board opened gets the keyboard
  boardBySpace: ls.get('boardBySpace', {}), // spaceId -> the board last open on its screen
  journalOpen: wls.get('journalOpen', false), // the Journal panel on the right (desktop)
  // all: every note by day (the default); here: the notes about the focused chat, its project and its Space
  // the journal on screen: null = the list of journals; { kind: 'all' | 'chat' | 'space' | 'unsorted', id }
  journalAt: null,
  noteSheet: null, // the note being written or read { id | null, place, paths, nonce }
  palette: null, // { text }
  chatDrafts: wls.get('chatDrafts', {}),
  startingDrafts: {},
  newForm: null, // { spaceId, projectId, role }
  spaceDialog: null, // New Space: { root, title, machine, nonce } (machine: Where, another computer's short id); Space Settings also has id and closed
  // people to share chats with, the chats shown to them, and theirs here (share.js); empty while the server has it off
  people: [],
  myName: null,
  shares: [],
  sharedChats: [],
  peopleDialog: null, // Share…: { chat }
  joinDialog: null, // Open Invitation…: { link, nonce }
  serverDialog: null, // Add Computer…: { nonce, back } (back: the New Space it came from, reopened after)
  phoneDialog: null, // Connect Phone…: { nonce }
  windowForm: null, // the field in a Space's Windows list (openWindowForm)
  projectForm: null, // New Project, the name field at the top of a Space's Projects: { spaceId, nonce }
  quickPick: null, // { title, placeholder, items: [{ id, label, detail, current }], onPick }
  permissionsRev: 0, // the default permissions of new chats changed (components/Permissions.jsx reads them again)
  settingsRow: null, // the setting Settings opens at
  appIcon: null, // the Mac and Windows apps: the icon Real wears (an id of app-icons.js); null: no choice here
  paletteShortcut: null, // Real.app on the Mac: the palette's shortcut over any app, { name, state: registered | off | taken, message } (app.js)
  appUpdate: null, // Real.app's own update: { phase, current, version, notesUrl, notes, message, canInstall, store } (app.js)
  feedback: null, // Send Feedback is open ({ nonce }; feedback.js)
  whatsNew: false, // What's New: the notes of the update on offer (WhatsNew.jsx)
  dialog: null, // { kind: 'trust', path, message, resolve } | { kind: 'confirm', title, body, ok, resolve }
  moving: {}, // chat id -> true while Move here closes it in its other terminal
  accounts: null, // GET /api/accounts → accounts[]; null = not loaded / server without accounts
  accountDialog: null, // { spaceId, agent, nonce }: "Accounts…"
  signIn: null, // { spaceId (null: no Space), accountId ('new': add one), agent, nonce }: sign-in dialog
  contextMenu: null, // { x, y, items }
  fileView: null, // { path, line, space, code, nonce }: the file viewer (components/FileViewer.jsx)
  talks: [], // the last messages from one chat to another, { source, target, at } (the Map's teams)
  done: {}, // agentId -> ts of the last "done" notify
  toasts: [],
  remote: null,
  machines: [], // other machines in this Real: GET /api/machines (their Spaces and chats carry `machine`: the short id)
  relay: null, // the Mac: GET /api/relay. The relay web app: { state, error, mac } of its connection (relay.js)
  theme: ls.get('theme', 'system'),
  resolvedTheme: 'dark',
  look: 'computer', // or 'phone': whose colours the page has
  settings: { ...SETTING_DEFAULTS, ...ls.get('settings', {}) },
  zoom: null, // interface zoom reported by Real.app (null in a browser)
  zoomHud: null, // { level, at }: the level shown for a moment after the user zoomed
  ...layoutOf(ls.get('settings', {}).layout),
  mobile: { screen: 'home', spaceId: null, agentId: null },
  winW: typeof window === 'undefined' ? 0 : window.innerWidth,
  listWidth: wls.get('listWidth', 340), // the mobile layout's list on a computer (its ⌘B is the sidebar's: sidebarVisible)
  listOver: false, // ...shown over the open chat, when the window has no room for both
  chatMode: ls.get('chatMode', 'terminal'), // how a chat opens in the mobile layout: terminal or chat
  lastProject: null, // { spaceId, projectId }
  mapFocus: null, // { spaceId, projectId, nonce }: ask the Map to zoom to a region
  focusTree: 0, // bump to focus the sidebar tree
  spaceOps: {}, // spaceId -> { phase: entering|entered|closing|closed|failed, message, at } (app.js)
  paletteMode: false, // the page is the palette panel (/?palette=1)
};

const subs = new Set();
export const getState = () => state;
export function setState(patch) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  for (const k of PERSISTED) if (k in next && next[k] !== state[k]) wls.set(k, next[k]);
  const prev = state;
  state = { ...state, ...next };
  // Side by side, the selected Space (the sidebar's) is the focused side's.
  if (isPair(state) && state.groups[state.activeGroup]?.space !== state.selectedSpaceId) {
    state.selectedSpaceId = state.groups[state.activeGroup].space;
    if (!state.paletteMode) saveSelected(state.selectedSpaceId);
  }
  // Side by side, the focused side is never folded (so one of the two is always open): a folded Space that gets the
  // focus (its chat opened, its Space clicked) unfolds.
  if (isPair(state) && state.folded[state.groups[state.activeGroup].space]) {
    state.folded = unfolded([state.groups[state.activeGroup].space], state.folded);
    if (!state.paletteMode) wls.set('folded', state.folded);
  }
  if (state.groups !== prev.groups || state.activeGroup !== prev.activeGroup || state.selectedSpaceId !== prev.selectedSpaceId) saveScreens();
  subs.forEach((fn) => fn());
  if (state.agents !== prev.agents) chatsToTheirScreens();
}
function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
export function useApp(selector) {
  return useSyncExternalStore(subscribe, () => selector(state));
}
export function subscribeState(fn) {
  return subscribe(fn);
}

// ------------------------------------------------------------------ derived

export function visibleSpaces(s = state) {
  return s.spaces.filter((sp) => sp.id !== 'other' || s.settings.showOther);
}
// A feature on hold (journalActions, sessionSearch, proactive): only when the server has it on.
export function featureOn(name, s = state) {
  return s.features?.[name] === true;
}
// A branch's first chat (Branch…, Claude's /branch, Codex's fork), by its id: null when it is not listed (gone).
export function branchSource(a, s = state) {
  return a?.branchOf ? s.agents.find((x) => x.id === a.branchOf) || null : null;
}
export const branchedFrom = (a) => `Branched from ${branchSource(a)?.name || 'another chat'}`;

export function agentById(id, s = state) {
  return s.agents.find((a) => a.id === id) || s.historyAgents?.[id] || s.journalChats?.[id] || null;
}

export function rememberHistoryAgent(agent) {
  if (!agent || state.agents.some(a => a.id === agent.id)) return;
  setState({ historyAgents: { ...state.historyAgents, [agent.id]: agent } });
}
export function activeTabKey(s = state) {
  const g = s.groups[s.activeGroup] || s.groups[0];
  return g ? g.active : null;
}
export function activeAgent(s = state) {
  const k = activeTabKey(s);
  return k && k.startsWith('agent:') ? agentById(k.slice(6), s) : null;
}
// What needs you: chats that wait for an answer or finished a turn, and AJournal notes whose reminder has come (they
// stay until Done or a snooze). `s` may be a part of the state ({ agents, done, notes }).
export function inboxItems(s = state, now = Date.now()) {
  const items = [];
  for (const a of s.agents) {
    if (a.archived) continue;
    if (a.status === 'needs_input') items.push({ agent: a, kind: 'needs_input', ts: a.lastActive || 0 });
    else if (s.done[a.id]) items.push({ agent: a, kind: 'done', ts: s.done[a.id] });
  }
  for (const n of s.notes || []) if (isDue(n, now)) items.push({ note: n, kind: 'reminder', ts: n.remindAt });
  return items.sort((x, y) => y.ts - x.ts);
}
// A note's reminder has come: it is back in Needs you. Reminders are on hold (features.journalActions). Come: its time
// has passed, or the server said so (reminded), so pages that tick every 30 s show it at once.
export const isDue = (n, now = Date.now()) => featureOn('journalActions') && !!n.remindAt && (n.reminded === n.remindAt || n.remindAt <= now);
// The notes whose reminders can count, for a component's selector: none while reminders are on hold (journalActions),
// so the Inbox counts and Needs you redraw when the server's features arrive after the notes.
const NO_NOTES = [];
export const reminderNotes = (s) => (featureOn('journalActions', s) ? s.notes : NO_NOTES);
// open = the process runs and waits (idle background session, or another terminal); see stateOf()
export function counts(list) {
  const c = { working: 0, needs_input: 0, idle: 0, failed: 0, live_elsewhere: 0, dormant: 0, unknown: 0, open: 0, total: 0 };
  for (const a of list) {
    if (a.archived) continue;
    c[a.status] = (c[a.status] || 0) + 1;
    if (isOpenState(stateOf(a))) c.open++;
    c.total++;
  }
  return c;
}

// ------------------------------------------------------------------ toasts

let toastSeq = 1;
const toastTimers = new Map();
// A toast with a `key` replaces the visible toast with the same key in place (progress updates).
// timeout 0 keeps it until it is replaced or dismissed.
export function toast(t) {
  const prev = t.key ? state.toasts.find((x) => x.key === t.key) : null;
  const id = prev ? prev.id : toastSeq++;
  const item = { kind: 'info', timeout: 5000, ...t, id };
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  setState((s) => (prev ? { toasts: s.toasts.map((x) => (x.id === id ? item : x)) } : { toasts: [...s.toasts.slice(-4), item] }));
  if (item.timeout) toastTimers.set(id, setTimeout(() => dismissToast(id), item.timeout));
  return id;
}
export function dismissToast(id) {
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
export function errorToast(e, title) {
  if (e && e.cancelled) return;
  // permissions_not_accepted: something to do in a terminal, so it stays, with a button that copies the command
  const command = e?.code === 'permissions_not_accepted' ? e.body.command : null;
  toast({ kind: 'error', title: title || 'Request failed', body: e?.message || String(e), timeout: command ? 0 : 8000, ...(command && { key: 'permissions', command }) });
}

// ------------------------------------------------------------------ theme

// The phone's page, the narrow window and the mobile layout have the iPhone app's colours (styles.css data-look). Set
// before the layout is drawn: the Map reads its colours from the page.
const LOOK_BARS = { phone: { dark: '#000000', light: '#f2f2f7' }, computer: { dark: '#181818', light: '#eee8d5' } };
/** The colour of the phone's status bar (and of a browser's bar): the screen's own under it (Mobile.jsx). */
export const paintBar = (colour) => document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour);
function applyLook({ isMobile, simple }, theme = state.resolvedTheme) {
  const look = (isMobile || simple) && !state.paletteMode ? 'phone' : 'computer';
  document.documentElement.dataset.look = look;
  paintBar(LOOK_BARS[look][theme]);
  if (look !== state.look) setState({ look });
}
function applyTheme() {
  const resolved = state.theme === 'system' ? (darkMq.matches ? 'dark' : 'light') : state.theme;
  document.documentElement.dataset.theme = resolved;
  applyLook(state, resolved);
  if (resolved !== state.resolvedTheme) setState({ resolvedTheme: resolved });
}
export function setTheme(theme) {
  ls.set('theme', theme);
  setState({ theme });
  applyTheme();
}
// Pick up a theme chosen in another Orbit page (the main window and the palette panel share localStorage).
export function syncTheme() {
  const theme = ls.get('theme', 'system');
  if (theme !== state.theme) setState({ theme });
  applyTheme();
}

// ------------------------------------------------------------------ boot

let stopEvents = null;
const WINDOWS_CAPS = { host: 'windows', windows: false, vscode: false, lan: true };
const SERVER_CAPS = { host: 'server', windows: false, vscode: false, lan: false };

// palette: the palette panel page loads only Spaces and chats (no events socket, no remote, never mobile);
// it refreshes them each time the panel is shown.
export async function boot({ palette = false } = {}) {
  if (RELAY_MODE && !palette) window.addEventListener('hashchange', onPairLink);
  if (RELAY_MODE && !palette && !IN_DEMO) return bootRelay();
  initToken();
  if (palette) setState({ paletteMode: true, isMobile: false, simple: false, narrow: false });
  applyTheme();
  darkMq.addEventListener?.('change', applyTheme);
  window.addEventListener('storage', (e) => e.key === 'orbit.theme' && syncTheme());
  if (!palette) watchLayout();

  const params = new URLSearchParams(location.search);
  let fixtures = params.get('fixtures') === '1';
  let reason = fixtures ? (IN_DEMO ? 'the demo' : 'requested with ?fixtures=1') : '';
  let version = '';
  let features;
  if (!fixtures) {
    let probe = await probeServer();
    // This page came from Real's server, so a server that is slow to answer (a busy computer, a sleeping one, a phone on
    // a weak network) is waited for: the sample world would pass for the user's own chats. Only `vite` has a page
    // without a server.
    while (!probe.ok && !import.meta.env.DEV) {
      await new Promise((r) => setTimeout(r, 1000));
      probe = await probeServer(10000);
    }
    if (!probe.ok) {
      fixtures = true;
      reason = `server unreachable (${probe.reason})`;
    } else {
      version = probe.version || '';
      features = probe.features;
      setHostCaps(probe.capabilities);
    }
  }
  // …&feedback=0: a Real that cannot send feedback; the demo sends nothing
  if (fixtures && !IN_DEMO) setHostCaps({ feedback: params.get('feedback') !== '0' });
  // ?fixtures=1&host=server: the fixture world as a browser sees Real on a server; host=windows: as Real for Windows
  if (fixtures && params.get('people')) setHostCaps({ people: true });
  if (fixtures && params.get('host') === 'server') setHostCaps(SERVER_CAPS);
  if (fixtures && params.get('host') === 'windows') setHostCaps(WINDOWS_CAPS);
  setFixtures(fixtures);
  if (fixtures) features = (await api.health().catch(() => null))?.features;
  setState({ fixtures, fixturesReason: reason, version: fixtures ? 'fixtures' : version, features: features || {} });
  await loadAll(palette);
}

// ------------------------------------------------------------------ the relay web app (phone, any network)

const RELAY_ERRORS_FORGET = new Set(['unknown_device']);
let relayLoaded = false;

// inBrowser: on iPhone, pair this Safari tab itself instead of asking to add Real to the Home Screen first.
// scanned: the offer of a code scanned (or a link pasted) on the pairing screen, instead of the one in the address.
export async function bootRelay({ inBrowser = false, scanned = null } = {}) {
  applyTheme();
  darkMq.addEventListener?.('change', applyTheme);
  watchLayout();
  setFixtures(false);
  const offer = scanned || readOffer();
  const saved = loadPairing();
  if (saved && ls.get('noteDraft', null)) {
    ls.set(`noteDraft@${saved.hostId}`, ls.get('noteDraft', null)); // kept before drafts were one per computer
    ls.remove('noteDraft');
  }
  let fresh = offer && !(saved && saved.hostId === offer.hostId);
  // A link of another computer never replaces the pairing by itself: this phone stays with its own and asks.
  if (fresh && saved && !scanned && !inBrowser && !isIOSSafari() && !takeSwitch(offer)) {
    fresh = false;
    if (!startOfferAnswered(offer)) askSwitch(offer);
    clearOfferFromAddress();
  }
  if (fresh && isIOSSafari() && !inBrowser) {
    // The Home Screen app has its own storage: let it pair itself from the address it is added from.
    moveOfferToQuery(offerText(offer));
    setState({ boot: 'relay-install', relay: { state: 'idle', error: null, mac: null } });
    return;
  }
  if (!fresh && !saved) {
    setState({ boot: 'relay-pair', relay: { state: 'idle', error: null, mac: null } });
    return;
  }
  const target = fresh ? offer : saved;
  const auth = fresh ? { pair: offer.secret, label: deviceLabel() } : { token: saved.token };
  relayLoaded = false;
  // back: the computer this phone keeps until the new one has answered
  const back = fresh && saved ? saved.mac || 'the other computer' : null;
  setState({ boot: 'relay-wait', relay: { state: 'connecting', error: null, mac: (!fresh && saved?.mac) || null, back } });
  const client = startRelayClient({
    hostId: target.hostId,
    key: target.key,
    auth,
    onPaired: ({ token, device, mac }) => savePairing({ hostId: target.hostId, key: target.key, token, device, mac }),
    onState: (st, error) => onRelayState(st, error),
  });
  return client;
}

function onRelayState(st, error) {
  const c = relayClient();
  setState({ relay: { state: st, error: error || null, mac: c?.mac || state.relay?.mac || null, back: st === 'ready' ? null : state.relay?.back || null } });
  if (st === 'ready') {
    const saved = loadPairing();
    if (saved && c?.mac && saved.mac !== c.mac) savePairing({ ...saved, mac: c.mac });
    if (!navigator.standalone) clearOfferFromAddress();
    if (!relayLoaded) {
      relayLoaded = true;
      api.health().then((h) => {
        setHostCaps(h?.capabilities);
        setState({ version: h?.version || '', features: h?.features || {} });
        onSharing();
      }, () => {});
      loadAll(false);
    }
  } else if (st === 'failed') {
    if (RELAY_ERRORS_FORGET.has(error) || !loadPairing()) forgetPairing();
    clearOfferFromAddress();
    stopEvents?.();
    stopEvents = null;
    setState({ boot: 'relay-pair' });
  }
}

// A pairing link opened while the page is open: Android brings Real for Android to the front and only the part after #
// changes, so nothing loads anew. Not paired: pair. Paired with that computer: nothing to do. With another one: ask.
function onPairLink() {
  const offer = readOffer();
  if (!offer) return;
  if (IN_DEMO) return location.replace(`${location.pathname}#pair=${offerText(offer)}`); // out of the demo, a start with the link
  const c = relayClient();
  const saved = loadPairing();
  if (c && c.auth.pair === offer.secret && !['ready', 'failed', 'stopped'].includes(c.state)) return; // on its way
  setState({ aboutReal: null });
  if (!saved) return bootRelay();
  clearOfferFromAddress();
  if (saved.hostId === offer.hostId) {
    if (c?.hostId !== saved.hostId || c.state === 'failed') bootRelay();
    return;
  }
  askSwitch(offer);
}

// Yes starts the page anew with the other computer: nothing of this one stays on screen, and what was typed waits on the
// phone. The pairing is replaced once the other computer has answered (savePairing), so an old code loses nothing.
let asked = null; // the last link's offer, while the question is open
async function askSwitch(offer) {
  const open = !!asked;
  asked = offer;
  if (open) return;
  while (state.dialog) await new Promise((r) => setTimeout(r, 200)); // under another question: after it
  const mac = loadPairing()?.mac || 'another computer';
  const form = state.newForm || state.projectForm || state.mobile.newSpace;
  const yes = await confirmDialog({
    title: 'Pair with the other computer?',
    body: `The link is from another computer. This phone is paired with ${mac} and shows one computer at a time.${form ? ' The form you are filling in will be lost; messages and notes stay on the phone.' : ' Unsent messages and notes stay on the phone.'}`,
    ok: 'Pair',
  });
  const last = asked;
  asked = null;
  if (!yes) return;
  allowSwitch(last);
  history.replaceState(null, '', `${location.pathname}#pair=${offerText(last)}`);
  location.reload();
}

// The other computer did not answer, or its code is no good: back to the one this phone is still paired with.
export function backToPairedMac() {
  clearOfferFromAddress();
  bootRelay();
}

// "Pair again" on the phone: forget this Mac and show the scan screen.
export function forgetRelayMac() {
  relayClient()?.stop();
  forgetPairing();
  stopEvents?.();
  stopEvents = null;
  setState({ boot: 'relay-pair', relay: { state: 'idle', error: null, mac: null } });
}

// The Mac's Remote panel: GET /api/relay (refreshed on the events stream's {type:'relay'}).
export async function loadMachines() {
  try {
    setState({ machines: await api.machines() });
  } catch {
    setState({ machines: [] }); // an older server
  }
}
// → the machine an item (a Space or chat with `machine`) is on, or null for this one
// (one object per unknown machine, so a component that selects it does not render again and again)
const unknownMachines = new Map();
export function machineFor(item, s = state) {
  const m = item?.machine;
  if (!m) return null;
  const mc = s.machines.find((x) => x.short === m);
  if (mc) return mc;
  if (!unknownMachines.has(m)) unknownMachines.set(m, { short: m, name: m, status: 'connecting' });
  return unknownMachines.get(m);
}
// "Offline, last seen 5m ago"
export function machineStatus(mc) {
  if (!mc) return '';
  if (mc.status === 'online') return 'Online';
  if (mc.status === 'connecting') return 'Connecting…';
  if (mc.status === 'failed') return 'Removed there: pair it again';
  const ago = mc.lastSeen ? relTime(mc.lastSeen) : '';
  return ago ? `Offline, last seen ${ago === 'now' ? 'just now' : `${ago} ago`}` : 'Offline';
}
// "Lab box" or "Lab box · Offline, last seen 5m ago": what a Space of another machine shows
export const machineLine = (mc) => (!mc ? '' : mc.status === 'online' ? mc.name : `${mc.name} · ${machineStatus(mc)}`);
export async function addMachine(link) {
  const mc = await api.addMachine(link.trim());
  await machineAdded(mc);
  return mc;
}
// The dialog closes. A computer with Spaces opens its first one; one without (or Add Computer… from New Space's Where)
// opens New Space with Where set to it, so the next step is right there.
async function machineAdded(mc) {
  await Promise.all([loadMachines(), refresh().catch(() => {})]);
  const back = state.serverDialog?.back;
  setState({ serverDialog: null });
  const first = state.spaces.find((sp) => sp.machine === mc.short && !sp.virtual);
  if (back || (!first && mc.status === 'online')) return openNewSpace({ ...back, machine: mc.short });
  if (first) selectSpace(first.id);
  const body = mc.status !== 'online' ? 'It is offline now: its Spaces show when it is back.' : 'Its Spaces and chats are in the list now.';
  toast({ title: `${mc.name} connected`, body, timeout: 4000 });
}
// Add Computer…: Real signs in to the host over SSH with the user's keys, takes a one-time pairing link from Real
// there and pairs through the relay (server lib/ssh.js). Errors come back to the dialog. `back`: the New Space dialog
// it was opened from (Where → Add Computer…), opened again when this one closes.
export function openConnectServer(back = null) {
  if (state.isMobile || RELAY_MODE) return;
  setState({ serverDialog: { nonce: Date.now(), back }, spaceDialog: null, contextMenu: null, palette: null, quickPick: null });
}
export function closeConnectServer() {
  const back = state.serverDialog?.back;
  if (state.serverDialog) setState({ serverDialog: null });
  if (back) openNewSpace(back);
}
// Connect Phone…: the pairing QR of the phone apps in one dialog. It needs the relay, so opening it turns the relay
// on (Remote access → Use from anywhere, the same switch).
export async function openConnectPhone() {
  if (state.isMobile || RELAY_MODE) return;
  setState({ phoneDialog: { nonce: Date.now() }, contextMenu: null, palette: null, quickPick: null });
  await loadRelay();
  if (state.phoneDialog && state.relay && !state.relay.enabled) await setRelayOn(true);
}
export function closeConnectPhone() {
  if (state.phoneDialog) setState({ phoneDialog: null });
}
export const sshHosts = () => api.machineHosts();
// New Space → Where: a host of ~/.ssh/config picked there joins over SSH (as Add Computer… does) and the dialog stays,
// with that computer to pick. Errors go back to its row.
export async function connectFromWhere(host) {
  const mc = await api.connectMachine(host.trim());
  await Promise.all([loadMachines(), refresh().catch(() => {})]);
  return mc;
}
export async function connectServer(host) {
  const mc = await api.connectMachine(host.trim());
  await machineAdded(mc);
  return mc;
}
export async function renameMachine(id, name) {
  try {
    await api.renameMachine(id, name);
    await loadMachines();
  } catch (e) {
    errorToast(e, 'Could not rename the computer');
  }
}
export async function removeMachine(id) {
  try {
    await api.removeMachine(id);
    await Promise.all([loadMachines(), refresh().catch(() => {})]);
  } catch (e) {
    errorToast(e, 'Could not remove the computer');
  }
}

export async function loadRelay() {
  try {
    setState({ relay: await api.relay() });
  } catch {
    setState({ relay: null });
  }
}
export async function setRelayOn(enabled) {
  try {
    setState({ relay: await api.setRelay(enabled) });
  } catch (e) {
    errorToast(e, 'Could not change the relay');
  }
}

// An unpaired device (no or stale token) gets the pairing screen instead of an empty app.
const needsPairing = (e) => e instanceof ApiError && ((e.status === 401 && e.code === 'token_required') || e.code === 'remote_disabled');

async function loadAll(palette) {
  try {
    await refresh();
  } catch (e) {
    if (!palette && needsPairing(e)) {
      setState({ boot: 'pair', pairError: e.code === 'remote_disabled' ? e.code : null });
      return;
    }
    errorToast(e, 'Could not load agents');
  }
  setState({ boot: 'ready', pairError: null });
  if (palette) return;
  loadProactive();
  if (!state.isMobile) api.tidy().then((tidy) => setState({ tidy }), () => {});
  loadRemote();
  loadMachines();
  onSharing();
  if (!RELAY_MODE) loadRelay();
  startEvents();
  openLastChat();
}

// The pairing screen: trade the 6-digit code for the token, keep it like `#token=`, then load the app.
// Errors (bad_code, code_expired, remote_disabled) are thrown to the screen.
export async function pairWithCode(code) {
  const res = await api.pair(code);
  if (!res || !res.token) throw new ApiError(500, { error: 'no_token', message: 'The server sent no token.' });
  setToken(res.token);
  await loadAll(false);
}

// Ignore an older list response if a newer event, settings change or Archive already superseded it.
let agentListVersion = 0;

export async function refresh() {
  const version = ++agentListVersion;
  const [spaces, agents] = await Promise.all([api.spaces(), api.agents(state.settings.showAll)]);
  let selected = state.selectedSpaceId;
  const vis = spaces.filter((sp) => sp.id !== 'other' || state.settings.showOther);
  if (!vis.some((sp) => sp.id === selected)) selected = vis[0]?.id || null;
  // A Space that is gone (or hidden) hands its screen to the one shown instead, unless that one has a screen of its own.
  // Side by side, the other side stays.
  const shown = (id) => vis.some((sp) => sp.id === id);
  let patch;
  if (isPair(state)) {
    const keep = state.groups.findIndex((g) => shown(g.space));
    if (state.groups.every((g) => shown(g.space))) patch = {};
    else if (keep >= 0) patch = soloPatch(keep);
    else patch = { ...soloPatch(0), ...screenPatch(selected, { ...state, ...soloPatch(0) }) };
  } else {
    const gone = !shown(state.selectedSpaceId);
    patch = gone && !state.screens[selected] ? { selectedSpaceId: selected } : screenPatch(selected);
  }
  if (version === agentListVersion) patch.agents = agents;
  setState({ spaces, ...patch });
  saveSelected(state.selectedSpaceId);
  if (!state.paletteMode) {
    loadAccounts();
    loadNotes();
    loadBoards();
  }
}

export async function refreshSpaces() {
  try {
    setState({ spaces: await api.spaces() });
  } catch {
    /* non-fatal */
  }
}

async function updateAgentList(agents) {
  const version = ++agentListVersion;
  if (!agents || state.settings.showAll) {
    // The socket sends the recent list. Only the full list distinguishes an older chat from a removed chat.
    try {
      agents = await api.agents(state.settings.showAll);
    } catch {
      return; // Keep the last complete list until the next update or refresh.
    }
    if (version !== agentListVersion) return;
  }
  const done = { ...state.done };
  let changed = false;
  for (const a of agents) {
    if (done[a.id] && (a.status === 'working' || a.status === 'needs_input')) {
      delete done[a.id];
      changed = true;
    }
  }
  setState(changed ? { agents, done } : { agents });
}

let onSharing = () => {}; // share.js, which needs this module
export function setOnSharing(fn) { onSharing = fn; }
let onServerBack = (list) => list.catch(() => {}); // the events socket is open again; `list`: the chats are read anew (terminals.js)
export function setOnServerBack(fn) { onServerBack = fn; }
function startEvents() {
  if (stopEvents) stopEvents();
  stopEvents = connectEvents({
    onState: (st, info) => {
      setState({ events: st });
      if (st !== 'open') return;
      onSharing();
      if (info?.reconnected) onServerBack(refresh());
      else refreshAccounts(); // a sign-in check that ended while the page loaded was told before this socket was open
    },
    onMessage: (msg) => {
      if (msg.type === 'agents' && Array.isArray(msg.agents)) {
        updateAgentList(msg.agents);
      } else if (msg.type === 'agent_renamed' && msg.from && msg.to) {
        renameAgent(msg.from, msg.to, msg.reuse);
      } else if (msg.type === 'notify') {
        onNotify(msg);
      } else if (msg.type === 'talk') {
        setState((s) => ({ talks: [...s.talks.slice(-19), msg] }));
      } else if (msg.type === 'permissions') {
        setState((s) => ({ permissionsRev: s.permissionsRev + 1 }));
      } else if (msg.type === 'spaces') {
        refreshAccounts(); // a Space switched an account, or a sign-in state changed
      } else if (msg.type === 'account_login_changed') {
        showLoginChange(msg.change);
      } else if (msg.type === 'account_login_resolved') {
        const t = state.toasts.find((x) => x.key === `login-change:${msg.id}`);
        if (t) dismissToast(t.id);
      } else if (msg.type === 'note') {
        if (msg.deleted) dropNote(msg.id);
        else if (msg.note) upsertNote(msg.note);
      } else if ((msg.type === 'shared' && !msg.id) || msg.type === 'people') {
        onSharing();
      } else if (msg.type === 'shared') {
        window.dispatchEvent(new CustomEvent('real-shared', { detail: msg.id }));
      } else if (msg.type === 'reminder' && msg.note) {
        upsertNote(msg.note);
        onReminder(msg.note);
      } else if (msg.type === 'machines') {
        loadMachines(); // another machine came online, went offline, was added or removed
      } else if (msg.type === 'proactive' && msg.proactive) {
        setState({ proactive: msg.proactive });
      } else if (msg.type === 'tidy') {
        api.tidy().then((tidy) => setState({ tidy }), () => {});
      } else if (msg.type === 'suggestion' && msg.suggestion) {
        onSuggestion(msg.suggestion);
      } else if (msg.type === 'board') {
        if (msg.deleted) dropBoard(msg.id);
        else if (msg.board) {
          upsertBoard(msg.board);
          boardWatchers.forEach((fn) => fn(msg.board));
        }
      } else if (msg.type === 'relay' && !RELAY_MODE) {
        loadRelay(); // the relay's status or the paired phones changed
      }
    },
  });
}

// The native terminal switched threads. Follow it in the open view, keeping both chats in the list and history.
let onAgentRenamed = () => {};
export function setOnAgentRenamed(fn) { onAgentRenamed = fn; }
export function renameAgent(from, to, reuse) {
  if (from === to) return;
  onAgentRenamed(from, to, reuse);
  const old = `agent:${from}`, next = `agent:${to}`;
  const fix = ({ groups, activeGroup }) => {
    const target = groups.findIndex(g => g.tabs.includes(next));
    const focus = groups[activeGroup]?.active === old;
    const updated = groups.map((g, i) => {
      const tabs = target < 0 ? g.tabs.map(t => t === old ? next : t) : g.tabs.filter(t => t !== old);
      let active = g.active === old ? (tabs.includes(next) ? next : tabs.at(-1) || null) : g.active;
      if (focus && i === target) active = next;
      return { ...g, tabs, active };
    });
    return normalizeGroups(updated, focus && target >= 0 ? target : activeGroup);
  };
  const screens = Object.fromEntries(Object.entries(state.screens).map(([sid, sc]) => [sid, fix(sc)]));
  const m = state.mobile;
  const id = (x) => (x === from ? to : x);
  // on a Wall the chat keeps its tile (Codex's fork gets the new id): unless the new id has one already
  const walls = Object.fromEntries(Object.entries(state.walls).map(([sid, w]) => [sid, !w.tiles.includes(from) ? w : cleanWall({
    ...w,
    tiles: w.tiles.includes(to) ? w.tiles.filter((t) => t !== from) : w.tiles.map(id),
    zoom: id(w.zoom),
    focus: id(w.focus),
    views: Object.fromEntries(Object.entries(w.views).map(([k, v]) => [id(k), v])),
  })]));
  const focused = state.groups[state.activeGroup]?.active === old;
  setState({ ...fix(state), screens, walls, mobile: m.agentId === from ? { ...m, agentId: to } : m });
  chatsToTheirScreens();
  if (focused && !state.isMobile && agentById(to)?.spaceId && agentById(to).spaceId !== state.selectedSpaceId) openAgent(to);
}

const notifiedTurns = new Set();
// ------------------------------------------------------------------ the proactive layer

export const PROACTIVE_LEVELS = ['off', 'light', 'medium', 'high'];
// What a moment is, in the user's words.
export const MOMENT_KIND = { owed: 'Waiting on you', unfinished: 'Left unfinished', next_step: 'Next step', idea: 'Idea' };

// The server's picture (levels, quiet hours, moments, the day's looks); null when the server has the layer off.
export function loadProactive() {
  return api.proactive().then((r) => setState({ proactive: r }), () => setState({ proactive: null }));
}

// The level that applies to a project (its own, else its Space's, else off) and whether it is the project's own.
export function proactiveLevel(spaceId, projectId = null, s = state) {
  const own = projectId ? s.proactive?.projects?.[`${spaceId}/${projectId}`] : undefined;
  return { level: own || s.proactive?.spaces?.[spaceId] || 'off', own: !projectId || !!own };
}

// Moments waiting for an answer, newest first; the one of a chat.
export const liveMoments = (s = state) => (s.proactive?.moments || []).filter((m) => m.status === 'shown');
export const momentOf = (agentId, s = state) => (agentId ? liveMoments(s).find((m) => m.agentId === agentId) || null : null);

// The server answers a change with the settings only; the moments stay as they are until its `proactive` frame comes.
const applyProactive = (settings) => setState((s) => ({ proactive: { ...s.proactive, ...settings } }));

export async function setProactiveLevel(spaceId, projectId, level) {
  try {
    applyProactive(await api.setProactiveLevel(spaceId, projectId || null, level));
  } catch (e) {
    errorToast(e, 'Could not change the proactive level');
  }
}

export async function setProactiveQuiet(quiet) {
  try {
    applyProactive(await api.setProactiveQuiet(quiet));
  } catch (e) {
    errorToast(e, 'Could not change the quiet hours');
  }
}

export async function unmuteMoments(spaceId, kind) {
  try {
    applyProactive(await api.unmuteProactive(spaceId, kind));
  } catch (e) {
    errorToast(e, 'Could not turn it back on');
  }
}

// "Look now": one look at a Space past the waiting; says what it found or why nothing.
export async function proactiveLook(spaceId) {
  try {
    const r = await api.proactiveLook(spaceId);
    if (r.skipped) toast({ title: 'No look this time', body: LOOK_SKIPPED[String(r.skipped).replace(/_\d+pct$/, '')] || r.skipped, timeout: 5000 });
    else if (!r.moments?.length) toast({ title: 'Nothing new', body: r.silentReason || 'Everything recent is handled.', timeout: 5000 });
  } catch (e) {
    errorToast(e, 'Could not look now');
  }
}
const LOOK_SKIPPED = {
  budget: 'The account is past 80 % of its 5-hour window. Real looks again when it frees up.',
  no_signed_in_agent: 'This Space has no signed-in Claude or Codex account.',
  judge_timeout: 'The model did not answer in time. Try again in a minute.',
};

// focus: the moment to show first; spaceId: the Space whose level the slider shows (else the selected one).
export function toggleProactivePanel(open = !state.proactivePanel, focus = null, spaceId = null) {
  setState({ proactivePanel: open, proactiveFocus: open ? focus : null, proactiveSpace: open ? spaceId : null });
  if (open && !state.proactive) loadProactive();
}

// The answers. Yes comes back with what to do: the server sent the draft (send), or the page types it (draft) or opens
// the New chat form (new_chat); app.js does that (it knows the terminals).
let momentOpener = () => {};
export function onMomentPlan(fn) {
  momentOpener = fn;
}

export async function answerMoment(mo, answer, body = {}) {
  try {
    const r = await api.momentAnswer(mo.id, answer, body);
    if (answer === 'yes') {
      momentOpener(r);
      if (r.action === 'send') toast({ title: `Sent to ${agentById(r.agentId)?.name || 'the chat'}`, body: 'Rate it when you have seen the result.', timeout: 4000 });
    } else if (answer === 'later') {
      toast({ title: 'Later', body: `Back ${dayTime(r.snoozedUntil)}.`, timeout: 3000 });
    } else if (answer === 'no' && body.reason === 'mute') {
      toast({ title: `No more “${MOMENT_KIND[mo.kind]}” here`, body: 'Turn it back on in the orb’s panel.', timeout: 5000 });
    }
    if (!['seen', 'closed'].includes(answer)) loadProactive();
    return r;
  } catch (e) {
    if (answer !== 'seen') errorToast(e, 'Could not answer the moment');
    if (e.status === 409 || e.status === 404) loadProactive();
    return null;
  }
}

// "today at 14:30", "tomorrow at 09:00", "Mon at 09:00".
export function dayTime(t, now = Date.now()) {
  const d = new Date(t);
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400e3);
  if (days === 0) return `today at ${hm}`;
  if (days === 1) return `tomorrow at ${hm}`;
  return `${d.toLocaleDateString([], { weekday: 'short' })} at ${hm}`;
}

// Chats Proactive sent a message to (`proactiveAt`, from the server, so every window and the phone agree) wear a violet
// ring while they work on it and until the user looks at them after the turn. Looking: the chat is on screen in a
// window that has the focus (a tab of either group, the Wall's focused tile, the phone's chat screen); the server
// decides whether the turn is over and clears the mark for everyone.
export const proactiveMarked = (a) => !!a?.proactiveAt;
export function chatsOnScreen(s = state) {
  if (s.isMobile) return mobileChatId(s) ? [mobileChatId(s)] : [];
  const ids = [];
  s.groups.forEach((g, gi) => {
    if (g.active?.startsWith('agent:')) ids.push(g.active.slice(6));
    else if (g.active === 'wall' && wallOf(wallSpaceOf(gi, s), s).focus) ids.push(wallOf(wallSpaceOf(gi, s), s).focus);
  });
  return ids;
}
const seenAsked = new Map(); // agentId -> what was last reported (its mark and status), so a look is said once
export function noteProactiveSeen(s = state) {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible' || !document.hasFocus()) return;
  for (const id of chatsOnScreen(s)) {
    const a = agentById(id, s);
    if (a?.status === 'working') seenAsked.delete(id); // its turn: the look after it counts
    if (!proactiveMarked(a) || a.status === 'working') continue;
    const key = `${a.proactiveAt}|${a.status}`;
    if (seenAsked.get(id) === key) continue;
    seenAsked.set(id, key);
    api.agentSeen(id).catch(() => {});
  }
}

// A notification of a moment was clicked (macOS, a push, the browser): open its chat, where the card is; an idea has
// no chat yet, so the orb's panel opens on it.
export async function openMoment(id) {
  let mo = (state.proactive?.moments || []).find((m) => m.id === id);
  if (!mo) {
    await loadProactive();
    mo = (state.proactive?.moments || []).find((m) => m.id === id);
  }
  if (!mo) {
    toast({ title: 'That moment is gone', body: 'It was answered or its chat moved on.', timeout: 4000 });
    return;
  }
  if (mo.agentId && mo.status === 'shown') {
    setState({ proactivePanel: false });
    openAgent(mo.agentId);
  } else toggleProactivePanel(true, mo.id);
}

// A moment the level lets interrupt. Real.app posts it as a macOS notification itself; a browser tab shows one only
// with desktop notifications on, like the chats' own.
let openSuggestionHandler = () => {};
export function onOpenSuggestion(fn) {
  openSuggestionHandler = fn;
}
function onSuggestion(sug) {
  if (window.webkit?.messageHandlers?.orbit) return;
  if (!state.settings.desktopNotify || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(sug.title, { body: sug.why || '', tag: `orbit-suggestion-${sug.id}` });
    n.onclick = () => {
      window.focus();
      openSuggestionHandler(sug.id);
    };
  } catch {
    /* ignore */
  }
}

function onNotify(msg) {
  if (msg.turnId) {
    const key = `${msg.agentId}:${msg.turnId}:${msg.kind}`;
    if (notifiedTurns.has(key)) return;
    notifiedTurns.add(key);
    if (notifiedTurns.size > 256) notifiedTurns.delete(notifiedTurns.values().next().value);
  }
  const a = agentById(msg.agentId);
  const name = msg.name || a?.name || 'Agent';
  if (msg.kind === 'done') setState((s) => ({ done: { ...s.done, [msg.agentId]: Date.now() } }));
  if (msg.kind === 'done' && !state.paletteMode) {
    noteFinishedTurn(() => !introShown() && !state.isMobile && !state.dialog && !state.accountDialog && !state.signIn && !state.palette);
  }
  // no toast for a chat you are looking at: its tab, or a tile (or a chip, zoomed) of the Wall in front
  const key = activeTabKey();
  const onScreen = key === `agent:${msg.agentId}` || (key === 'wall' && wallOf(focusedSpaceId()).tiles.includes(msg.agentId));
  const isOpenAndVisible = onScreen && document.visibilityState === 'visible';
  if (!isOpenAndVisible) {
    toast({
      kind: msg.kind === 'needs_input' ? 'warn' : 'success',
      title: msg.kind === 'needs_input' ? `${name} needs input` : `${name} finished`,
      body: msg.reply || msg.prompt || a?.lastPrompt || '',
      timeout: 9000,
      actions: [{ label: 'Open', run: () => openAgent(msg.agentId) }],
    });
  }
  if (state.settings.desktopNotify && document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(msg.kind === 'needs_input' ? `${name} needs input` : `${name} finished`, {
        body: msg.reply || msg.prompt || a?.lastPrompt || '',
        tag: `orbit-${msg.agentId}`,
      });
      n.onclick = () => {
        window.focus();
        openAgent(msg.agentId);
      };
    } catch {
      /* ignore */
    }
  }
}

// ------------------------------------------------------------------ journal

// A note's reminder came (server 'reminder'): it is in Needs you now; a toast says so (Real.app and the phone also
// get a notification), with the note one click away.
function onReminder(note) {
  const title = note.title || note.text.trim().split('\n')[0].slice(0, 80) || 'Note';
  toast({
    key: `reminder:${note.id}`,
    kind: 'warn',
    title: `Reminder: ${title}`,
    body: note.title ? note.text : '',
    timeout: 12000,
    actions: [
      { label: 'Open', run: () => openNote(note.id) },
      { label: 'Done', run: () => remindNote(note.id, null) },
    ],
  });
}

// Notes live on the server (lib/journal.js); every page keeps all of them, newest first, and the 'note' events keep
// them in step across the Mac and the phone.
let notesOf; // the computer the notes in `state` came from (relayHost; undefined: none yet)
export async function loadNotes() {
  const host = relayHost();
  try {
    const r = await api.notes({ limit: 5000 });
    if (host !== relayHost()) return; // paired with another computer meanwhile
    notesOf = host;
    setState({ notes: Array.isArray(r?.notes) ? r.notes : [], notesLoaded: true });
    sendKept();
  } catch {
    setState({ notesLoaded: true }); // an older server without the journal
  }
}

// A note being written is kept on this device as it is typed, so a reload, a closed window or Quit loses nothing. Its
// words only; its files have copies of their own (takes.js). Each note has its own copy, by its id, so one that could
// not be sent waits there while others are written. Through the relay the name has the computer too: a phone paired
// with another one neither sends it there nor loses it.
const draftStart = (host) => `noteDraft${host ? `@${host}` : ''}/`;
export const noteDraftName = (id) => draftStart(relayHost()) + id;
export const noteDraft = (name) => ls.get(name, null);
export function keepNoteDraft(name, draft) {
  if (draft) ls.set(name, { ...draft, at: Date.now() });
  else ls.remove(name);
}
// The note open in an editor is that editor's to send, in this window or another (its lock). Where a browser has no
// locks, in this window. → the end of it; unsent: the editor could not send it, so it goes with the kept ones
const openDrafts = new Map(); // name → how many editors
const draftLock = (name) => `orbit-draft:${name}`;
export function holdNoteDraft(name) {
  let over = false;
  let unlock = null;
  openDrafts.set(name, (openDrafts.get(name) || 0) + 1);
  navigator.locks?.request(draftLock(name), () => over || new Promise((done) => (unlock = done))).catch(() => {});
  return (unsent = false) => {
    if (over) return;
    over = true;
    unlock?.();
    const left = openDrafts.get(name) - 1;
    if (left) openDrafts.set(name, left);
    else openDrafts.delete(name);
    if (unsent && state.events === 'open') sendKept();
  };
}

// What waits on this device goes to its computer: at a start, when the connection is back, and once it may be sent
// (consent.js). The notes first, then the recordings and files, which look for their notes.
let sending = false;
let sendAgain = false;
async function sendKept() {
  if (!maySend() || notesOf === undefined || notesOf !== relayHost()) return;
  if (sending) {
    sendAgain = true;
    return;
  }
  sending = true;
  try {
    await sendDrafts();
    await restoreTakes();
  } catch {
    /* it stays on this device */
  }
  sending = false;
  if (!sendAgain) return;
  sendAgain = false;
  sendKept();
}
whenAllowed(() => sendKept());

async function sendDrafts() {
  const host = relayHost();
  // one copy for all notes, as it was kept before
  for (const old of ['noteDraft', ...(host ? [`noteDraft@${host}`] : [])]) {
    const d = noteDraft(old);
    if (d) keepNoteDraft(draftStart(host) + (d.id || d.newId || 'old'), d);
    ls.remove(old);
  }
  const names = ls.keys(draftStart(host)).sort((x, y) => (noteDraft(x)?.at || 0) - (noteDraft(y)?.at || 0));
  const saved = [];
  let failed = 0;
  for (const name of names) {
    if (host !== relayHost()) return;
    if (openDrafts.has(name)) continue;
    const send = async () => {
      const r = await sendDraft(name);
      if (r?.note) saved.push(r);
      else if (r?.failed) failed++;
    };
    if (navigator.locks) await navigator.locks.request(draftLock(name), { ifAvailable: true }, (lock) => lock && send());
    else await send();
  }
  if (saved.length === 1) {
    const { note, edited } = saved[0];
    toast({
      title: edited ? 'Your changes to a note were saved' : 'The note you were writing was saved',
      body: (note.title || note.text || '').slice(0, 80),
      timeout: 8000,
      actions: [{ label: 'Open', run: () => { openNote(note.id); openNoteSheet({ id: note.id }); } }],
    });
  } else if (saved.length) {
    toast({ title: `${saved.length} notes kept on this device were saved`, body: saved.map(({ note }) => (note.title || note.text || '').slice(0, 30)).join(' · '), timeout: 8000 });
  }
  if (failed) toast({ key: 'kept-notes', kind: 'warn', title: failed === 1 ? 'A note is not saved yet' : `${failed} notes are not saved yet`, body: 'Real did not answer. What you wrote stays on this device and is saved when it does.', timeout: 12000 });
}
// → { note, edited } saved, { failed }, or null when there was nothing to say
async function sendDraft(name) {
  const d = noteDraft(name);
  const was = JSON.stringify(d);
  // gone, unless an editor opened meanwhile wrote more
  const drop = () => JSON.stringify(noteDraft(name)) === was && keepNoteDraft(name, null);
  const id = d?.id || (state.notes.some((n) => n.id === d?.newId) ? d.newId : null); // made; the page went before the answer
  const there = id && state.notes.find((n) => n.id === id);
  if (!d || (!d.title?.trim() && !d.text?.trim()) || (id && !there)) return drop(), null;
  // The server got the words already (saved as they were typed; the page went before it heard back): nothing to say.
  // A new note set to Auto is placed by them, as Done would have.
  if (there && (there.title || '') === (d.title || '').trim() && (there.text || '') === (d.text || '')) {
    drop();
    if (d.place === 'auto' || d.place?.within) await saveNote({ id, title: d.title || '', text: d.text || '', place: d.place }, { quiet: true });
    return null;
  }
  const note = await saveNote({ id: id || undefined, newId: d.newId || undefined, title: d.title || '', text: d.text || '', place: d.place || undefined, source: d.source || null, remindAt: d.remindAt || undefined }, { quiet: true });
  if (!note) return { failed: true };
  drop();
  return { note, edited: !!id && !d.fresh };
}
// A recording or a file a page left without its note (a reload, a crash, Quit with no answer in time): in its note now,
// or in a note of its own when that one is gone. The server transcribes a recording as any other.
function restoreTakes() {
  if (!maySend()) return Promise.resolve();
  return eachLeftTake(async ({ file, about }) => {
    if (notesOf !== relayHost()) return false;
    const there = about.id && state.notes.find((n) => n.id === about.id);
    if (there?.attachments.some((f) => f.key === fileKey(file) || (!about.file && f.name === file.name))) return true; // it got there; the page went before the answer
    const note = await saveNote(there
      ? { id: there.id, files: [file] }
      : { ...(about.fresh ? { newId: about.id || undefined, source: about.source, remindAt: about.remindAt || undefined } : {}), place: about.place || 'auto', files: [file] }, { quiet: true });
    if (!note) {
      toast({ kind: 'warn', title: `${about.file ? file.name : 'A recording'} is not in its note yet`, body: 'Real did not take it. It stays on this device and is saved when it does.', timeout: 12000 });
      return false;
    }
    const told = about.id && state.toasts.find((t) => t.key === `unsent:${about.id}`); // Journal.jsx said it was not there
    if (told) dismissToast(told.id);
    toast({
      ...(about.file ? { key: `files:${note.id}` } : {}), // several files of one note: one message
      title: about.file ? 'What you were adding to a note was saved' : 'The recording you were making was saved',
      body: (note.title || note.text).slice(0, 80) || (about.file ? file.name : 'Its words come when it is transcribed.'),
      timeout: 8000,
      actions: [{ label: 'Open', run: () => openNote(note.id) }],
    });
    return true;
  });
}
const byNewest = (x, y) => y.createdAt - x.createdAt;
export function upsertNote(note) {
  setState((s) => ({ notes: [note, ...s.notes.filter((n) => n.id !== note.id)].sort(byNewest) }));
}
function dropNote(id) {
  if (state.notes.some((n) => n.id === id)) setState((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
}

// ------------------------------------------------------------------ boards

// Boards live on the server (lib/boards.js); every page keeps the list (no drawings), and 'board' events keep it
// current. The Board tab loads the drawing of the one it shows.
export async function loadBoards() {
  try {
    const r = await api.boards();
    setState({ boards: Array.isArray(r?.boards) ? r.boards : [], boardsLoaded: true });
  } catch {
    setState({ boardsLoaded: true }); // an older server without boards
  }
}
// An open drawing hears of every change of a board as it comes (Board.jsx): the event brings the changed elements.
const boardWatchers = new Set();
export function watchBoards(fn) {
  boardWatchers.add(fn);
  return () => boardWatchers.delete(fn);
}
const byChanged = (x, y) => y.updatedAt - x.updatedAt;
function upsertBoard(board) {
  const { scene: _scene, elements: _elements, files: _files, missingFiles: _missing, by: _by, sceneChanged: _changed, ...b } = board;
  const have = state.boards.find((x) => x.id === b.id);
  if (have && b.rev < have.rev) return; // the answer to a save, after the event of a later one
  setState((s) => ({ boards: [{ ...have, ...b }, ...s.boards.filter((x) => x.id !== b.id)].sort(byChanged) }));
}
function dropBoard(id) {
  if (state.boards.some((b) => b.id === id)) setState((s) => ({ boards: s.boards.filter((b) => b.id !== id) }));
}
// The board a Space's screen shows: the one last opened there, else its newest.
export function boardOnScreen(s, spaceId) {
  const last = s.boardBySpace[spaceId || '-'];
  if (last && s.boards.some((b) => b.id === last)) return last;
  return s.boards.find((b) => b.spaceId === spaceId)?.id || null;
}
function rememberBoard(spaceId, id) {
  const boardBySpace = { ...state.boardBySpace, [spaceId || '-']: id };
  ls.set('boardBySpace', boardBySpace);
  setState({ boardBySpace });
}
/** The Board tab, showing a board (or the one this Space's screen showed last). */
export function openBoard(id = null, spaceId = state.selectedSpaceId) {
  if (state.isMobile) return;
  if (id) rememberBoard(spaceId, id);
  if (!state.boardsLoaded) loadBoards();
  setState({ boardAsked: state.boardAsked + 1 });
  openTab('board');
}
export async function createBoard({ title, spaceId = null, projectId = null, scene } = {}) {
  const b = await api.createBoard({ title, spaceId, projectId, scene });
  upsertBoard(b);
  openBoard(b.id, state.selectedSpaceId);
  return b;
}
// The elements of a drawing that changed (Board.jsx waits for a pause in the edits; keepalive when the page is left).
// by: the editor, which knows its own saves in the events. The answer: the board, with `elements` when someone else had
// changed some of them first.
export async function saveBoardElements(id, elements, by, opts) {
  const b = await api.updateBoard(id, { elements, by }, opts);
  upsertBoard(b);
  return b;
}
export async function renameBoard(id, title) {
  try {
    upsertBoard(await api.updateBoard(id, { title }));
  } catch (e) {
    errorToast(e, 'Could not rename the board');
  }
}
export async function moveBoard(id, place) {
  try {
    upsertBoard(await api.updateBoard(id, { spaceId: place.spaceId, projectId: place.projectId }));
  } catch (e) {
    errorToast(e, 'Could not move the board');
  }
}
export async function deleteBoard(id) {
  const b = state.boards.find((x) => x.id === id);
  if (!b) return;
  const ok = await confirmDialog({ title: `Delete “${b.title}”?`, body: 'The drawing, its picture and its words for agents go away. Notes made from it stay in AJournal.', ok: 'Delete' });
  if (!ok) return;
  try {
    await api.deleteBoard(id);
    dropBoard(id);
  } catch (e) {
    errorToast(e, 'Could not delete the board');
  }
}

// Opened (⌘J, its button), AJournal's pane takes the keyboard: the open note, else its first row (Tab goes on from
// there); closed, the keyboard goes back where it was. It opens where it was closed: on that page (journalAt), with
// that note (a new one by the id its first save gave it); a new window starts on the home.
let journalReturn = null;
let journalNote = null; // the note open when the pane closed: { id, nonce } of its sheet
let noteMade = null; // the last new note saved: { id, nonce }
export const onNoteMade = (nonce, id) => (noteMade = { nonce, id });
export function toggleJournal(open = !state.journalOpen) {
  const was = state.journalOpen;
  if (open && !was) journalReturn = document.activeElement;
  if (!open && was) journalNote = state.noteSheet;
  setState({ journalOpen: open, ...(open ? {} : { noteSheet: null }) });
  if (open && !was && journalNote) {
    const id = journalNote.id || (noteMade?.nonce === journalNote.nonce && noteMade.id);
    journalNote = null;
    if (id && state.notes.some((n) => n.id === id)) openNoteSheet({ id });
  }
  if (open && !was) {
    requestAnimationFrame(() => {
      const pane = document.querySelector('.journal-panel');
      if (!pane || pane.contains(document.activeElement)) return;
      // focusVisible: a ring even when the mouse was used last (WebKit shows none for a focus made by a script then)
      (pane.querySelector('.jn-editor') || pane.querySelector('.jn-entry[tabindex], .jh-row, .jh-new') || pane.querySelector('button'))?.focus({ preventScroll: true, focusVisible: true });
    });
  } else if (!open && was) {
    const back = journalReturn;
    journalReturn = null;
    if (back?.isConnected) requestAnimationFrame(() => back.focus({ preventScroll: true }));
  }
}
// The notes a chat can use, in the pane (a chat's notes button); the button again closes it.
export function toggleChatNotes(id) {
  const shown = state.journalOpen && state.journalAt?.kind === 'chat' && state.journalAt.id === id && !state.noteSheet;
  if (shown) return toggleJournal(false);
  journalNote = null;
  closeNoteSheet();
  setJournalAt({ kind: 'chat', id });
  toggleJournal(true);
}
// Which notes AJournal lists: null (the home; on the phone the project of the chat it was opened from),
// { kind: 'all' }, { kind: 'unsorted' }, { kind: 'chat', id } (what that chat can use; no id: the chat in focus) or { kind: 'space', id, project }
// (project: '*' the whole Space, null its General, else one).
export function setJournalAt(at) {
  setState({ journalAt: at || null });
}
// A note open to write or read: an existing one ({ id }) or a new one. place: 'auto', { within: spaceId } (Auto inside
// that Space) or a place; fixed: 'space' or 'project' when the list it is written from settles that; paths: files
// from Finder to attach (Real.app); source: the words of a chat it quotes ({ agentId, quote, messageId?, role? });
// remind: show the date field of Remind Me; recording: the passage of an original recording to play.
export function openNoteSheet({ id = null, place = null, fixed = null, paths = [], recording = null, source = null, remind = false } = {}) {
  setState({ noteSheet: { id, place, fixed, paths, recording, source, remind, nonce: Date.now() }, contextMenu: null, quickPick: null });
}
// A note from anywhere (Inbox, Home, a notification): in the AJournal panel on the Mac, its screen on the phone.
export function openNote(id) {
  if (state.isMobile) setState({ mobile: { ...state.mobile, screen: 'journal', journalFrom: state.mobile.screen === 'journal' ? state.mobile.journalFrom : state.mobile.screen } });
  else setState({ journalOpen: true });
  openNoteSheet({ id });
}
// Words of a chat to keep (⇧⌘J in the terminal, Remember This… in the Chat view): a new note in the chat's project
// with the words as its quote; you add a title or your own words, Remind Me, then close it to save it.
export function captureQuote({ agentId, quote, messageId = null, role = null }) {
  const a = agentById(agentId);
  const place = a && a.spaceId !== 'other' ? { spaceId: a.spaceId, projectId: a.projectId || null } : 'auto';
  if (state.isMobile) setState({ mobile: { ...state.mobile, screen: 'journal', journalFrom: state.mobile.screen } });
  else setState({ journalOpen: true });
  openNoteSheet({ place, source: { agentId, quote, ...(messageId ? { messageId, role } : {}) } });
}
// Remind Me: the time the note comes back in Needs you (ms), or null to take the reminder off (Done).
export async function remindNote(id, remindAt) {
  try {
    const n = await api.updateNote(id, { remindAt });
    upsertNote(n);
    return n;
  } catch (e) {
    errorToast(e, remindAt ? 'Could not set the reminder' : 'Could not clear the reminder');
    return null;
  }
}
export function closeNoteSheet() {
  if (state.noteSheet) setState({ noteSheet: null });
}

// Where the user is (a hint for placing a note without a place): the focused chat and Space, on the phone the screen.
export function noteContext(s = state) {
  if (s.isMobile) return { spaceId: s.mobile.spaceId || null, agentId: mobileChatId(s) };
  return { spaceId: s.selectedSpaceId || null, agentId: activeAgent(s)?.id || null };
}

// The notes about where the user is: the chat's project's (notes belong to a project, never to one chat), then its
// Space's General, then Unsorted.
export function notesHere(s = state, ctx = noteContext(s)) {
  const a = ctx.agentId ? agentById(ctx.agentId, s) : null;
  const spaceId = a?.spaceId || ctx.spaceId;
  const projectId = a ? a.projectId || null : null;
  const project = projectId ? s.notes.filter((n) => n.spaceId === spaceId && n.projectId === projectId) : [];
  const space = spaceId ? s.notes.filter((n) => n.spaceId === spaceId && !n.projectId) : [];
  const unsorted = s.notes.filter((n) => !n.spaceId && !n.placing);
  return { agent: a, spaceId, projectId, project, space, unsorted };
}

// Saves a note: new (no id) or changed. place: undefined keeps it, 'auto' lets Real pick, { within } lets it pick inside
// that Space, or { spaceId, projectId }. files: new attachments (File or Blob with .name); paths: files on the Mac to copy in (Real.app's Finder
// drop); removed: names of attachments to drop. → the note.
// writing: saved while it is still typed (the editor's autosave): no error toast (what was typed is kept on this device
// too), a new note is placed when it is done, and keepalive lets the request outlive a page going away. quiet: no error
// toast either, the caller says it. newId: the id a new note gets (a repeat finds the note it made). No title and text
// for a note that is there: its words stay.
export async function saveNote({ id, newId, title, text, place, files = [], paths = [], removed = [], source = null, remindAt }, { writing = false, quiet = writing, keepalive = false } = {}) {
  let note;
  const opts = { keepalive };
  try {
    if (!id) {
      const at = place && place !== 'auto' ? (place.within ? { within: place.within } : { spaceId: place.spaceId || null, projectId: place.projectId || null }) : {};
      note = await api.createNote({ ...(newId ? { id: newId } : {}), title: title || '', text: text || '', ...at, ...(source ? { source } : {}), ...(remindAt ? { remindAt } : {}), ...(writing ? { writing } : {}), context: noteContext() }, opts);
    } else {
      const patch = { ...(title !== undefined ? { title } : {}), ...(text !== undefined ? { text } : {}), ...(remindAt !== undefined ? { remindAt } : {}) };
      const within = place?.within || null;
      if (within) Object.assign(patch, { spaceId: within, projectId: null });
      else if (place && place !== 'auto') Object.assign(patch, { spaceId: place.spaceId || null, projectId: place.projectId || null });
      note = Object.keys(patch).length ? await api.updateNote(id, patch, opts) : state.notes.find((n) => n.id === id);
      if ((place === 'auto' || within) && (title?.trim() || text?.trim())) note = await api.placeNote(id, { ...noteContext(), ...(within ? { within } : {}) });
      for (const name of removed) note = await api.deleteNoteFile(id, name);
    }
    upsertNote(note);
    for (const file of files) note = await addNoteFile(note.id, { file });
    for (const path of paths) note = await addNoteFile(note.id, { path });
    return note;
  } catch (e) {
    if (!quiet) errorToast(e, 'Could not save the note');
    if (note) upsertNote(note);
    return null;
  }
}

// One file into a note: a File, or a path on the Mac (key: its id, as fileKey gives a File). → the note with it; throws
// when the server did not take it.
export async function addNoteFile(id, { file, path, key }, signal) {
  const note = file ? await uploadNoteFile(id, file, file.name, { key: fileKey(file), signal }) : await api.importNoteFile(id, path, key);
  if (file) dropTake(file); // its note has it
  upsertNote(note);
  return note;
}
export async function removeNoteFile(id, name) {
  const note = await api.deleteNoteFile(id, name).catch((e) => {
    if (e.status !== 404) throw e; // gone already, on another device
  });
  if (note) upsertNote(note);
}

export async function moveNote(id, place) {
  try {
    const note = place === 'auto' ? await api.placeNote(id, noteContext()) : await api.updateNote(id, { spaceId: place.spaceId || null, projectId: place.projectId || null });
    upsertNote(note);
    return note;
  } catch (e) {
    errorToast(e, 'Could not move the note');
    return null;
  }
}

// A new note dropped (Discard Note, or left with nothing in it) after it was saved as it was written: gone without
// asking. → whether it is gone
export async function discardNote(id, { quiet = false } = {}) {
  try {
    await api.deleteNote(id);
    dropNote(id);
    return true;
  } catch (e) {
    if (!quiet) errorToast(e, 'Could not discard the note');
    return false;
  }
}

export async function deleteNote(id) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return false;
  const files = n.attachments.length ? ` and its ${n.attachments.length === 1 ? 'attachment' : `${n.attachments.length} attachments`}` : '';
  if (!(await confirmDialog({ title: 'Delete this note?', body: `The note${files} will be gone from every device.`, ok: 'Delete' }))) return false;
  try {
    await api.deleteNote(id);
    dropNote(id);
    return true;
  } catch (e) {
    errorToast(e, 'Could not delete the note');
    return false;
  }
}

// Where a new note goes when the journal does not say: the one Space on screen (its General, or the project of the chat
// in focus there), else Auto. On the phone: the Space or the chat AJournal was opened from.
export function defaultNotePlace(s = state) {
  const space = (id) => (id && id !== 'other' && s.spaces.some((x) => x.id === id) ? id : null);
  let spaceId = null;
  let a = null;
  if (s.isMobile) {
    const m = s.mobile;
    a = journalChat(s);
    spaceId = space(a ? a.spaceId : m.journalFrom === 'space' ? m.spaceId : null);
  } else {
    const shown = spacesSideBySide(s) || [s.selectedSpaceId];
    spaceId = shown.length === 1 ? space(shown[0]) : null;
    a = activeAgent(s);
  }
  if (!spaceId) return 'auto';
  return { spaceId, projectId: a && a.spaceId === spaceId ? a.projectId || null : null };
}

// ------------------------------------------------------------------ the layout: desktop or mobile

// A phone's browser has a page of its own (isMobile, Mobile.jsx). On a computer, and on a tablet, the window has the
// desktop layout or the mobile one (`simple`, Simple.jsx): the same Real with less around it, the list of chats in the
// sidebar's place, no tabs, no status bar. This device chooses it (settings.layout: the switch in the title bar,
// Settings → Appearance, the Mac's View menu); a window under 768 px (`narrow`) has no room for the desktop and is
// always in it. The editor and AJournal's pane are the same elements in both, so a switch in the middle of typing,
// recording or drawing loses nothing.
function layoutOf(layout) {
  const small = mobileMq.matches;
  const phone = small && !inApp() && touchMq.matches;
  return { isMobile: phone, simple: !phone && (small || layout === 'mobile'), narrow: small && !phone, touch: touchMq.matches };
}
function watchLayout() {
  mobileMq.addEventListener?.('change', applyLayout);
  touchMq.addEventListener?.('change', applyLayout); // a mouse joined the tablet, or left it
  window.addEventListener('resize', () => {
    if (window.innerWidth !== state.winW) setState({ winW: window.innerWidth });
  });
}
let layoutTurning = false;
function applyLayout() {
  if (state.paletteMode) return;
  layoutTurning = true;
  setTimeout(() => (layoutTurning = false)); // a timer runs after React has shown the new layout and its effects
  const next = layoutOf(state.settings.layout);
  applyLook(next);
  if (next.isMobile === state.isMobile) {
    if (next.simple === state.simple && next.narrow === state.narrow && next.touch === state.touch) return;
    setState({ ...next, listOver: false }); // what is open stays on view
    openLastChat();
    return;
  }
  // a tablet's browser beside another app turns into the phone's page and back: its open chat goes along
  const chat = state.isMobile ? mobileChatId() : activeAgent()?.id || null;
  if (!next.isMobile) {
    setState({ ...next, listOver: false, ...(state.noteSheet ? { journalOpen: true } : {}) });
    if (chat) openAgent(chat);
    return;
  }
  const a = chat && agentById(chat);
  const back = a && a.spaceId !== 'other' ? { screen: 'project', spaceId: a.spaceId, projectId: a.projectId || null } : { screen: 'home', spaceId: null, projectId: null };
  setState({ ...next, mobile: chat ? { ...state.mobile, screen: 'agent', spaceId: a?.spaceId || null, agentId: chat, back } : state.mobile });
}

/** The mobile layout on a computer, on and off (the title bar's switch, the Mac's View menu). */
export function switchLayout() {
  updateSettings({ layout: state.settings.layout === 'mobile' ? 'auto' : 'mobile' });
}
/** The layout is changing (the switch, the window's width) while the keyboard is in AJournal or a field: what comes on
    screen with it (a terminal, a chat's Resume) leaves it there. */
export function keyboardStays() {
  return layoutTurning && !!document.activeElement?.matches('.journal-panel *, input, textarea:not(.xterm-helper-textarea), [contenteditable="true"]');
}

// Where nothing is open the mobile layout shows the chat you had last: at the start, and as the layout comes on. Not
// after you close the last one, and not in a narrow window, which shows the list.
function openLastChat() {
  if (!state.simple || state.narrow || activeTabKey() || !realSpaces(state).length) return; // no Space yet: the welcome
  const all = state.agents.filter((a) => !a.archived);
  const here = all.filter((a) => a.spaceId === state.selectedSpaceId); // stay in the Space on screen when it has chats
  const live = here.length ? here : all;
  const id = recentChats().find((x) => live.some((a) => a.id === x)) || live.sort((x, y) => (y.lastActive || 0) - (x.lastActive || 0))[0]?.id;
  if (id) openAgent(id);
}

// The mobile layout's list stands beside what is open while that keeps the width it needs: 480 px for a chat, two
// columns of chats for the Wall, the same for a board. With less room (a narrow window, or AJournal open in a medium
// one) the list waits, and ⌘B or the list's button opens it over the rest.
export const LIST_MIN = 280;
const RAIL_W = 64;
const PANE_MIN = 480;
const WIDE_MIN = 640;
export function listBeside(s = state) {
  const journal = s.journalOpen ? (s.winW <= 980 ? 320 : 360) : 0;
  const wide = /^(wall|board)$/.test(activeTabKey(s) || '');
  return !s.narrow && s.winW - RAIL_W - journal - (wide ? Math.max(LIST_MIN, s.listWidth) : LIST_MIN) >= (wide ? WIDE_MIN : PANE_MIN);
}
export const listShown = (s = state) => s.simple && (listBeside(s) ? s.sidebarVisible : s.listOver || (s.narrow && !activeTabKey(s)));
export function setListWidth(w) {
  const listWidth = Math.round(Math.max(LIST_MIN, Math.min(520, w)));
  wls.set('listWidth', listWidth);
  setState({ listWidth });
}
export function showListOver(on) {
  if (state.listOver !== on) setState({ listOver: on });
}
export function setChatMode(chatMode) {
  ls.set('chatMode', chatMode);
  setState({ chatMode });
}

// The chats opened on this device, the last first: Recent and "Back to" in Go to Chat, the mobile layout's start.
export const recentChats = () => ls.get('recentChats', []);
export function noteOpened(id) {
  ls.set('recentChats', [id, ...recentChats().filter((x) => x !== id)].slice(0, 20));
}

/** The chat open on the phone's page: a screen of its own. */
export const mobileChatId = (s = state) => (s.mobile.screen === 'agent' ? s.mobile.agentId || null : null);
// The chat AJournal is about on the phone: the one it was opened from.
export function journalChat(s = state) {
  return s.mobile.journalFrom === 'agent' && s.mobile.agentId ? agentById(s.mobile.agentId, s) : null;
}
// ------------------------------------------------------------------ layout / tabs

// Drops an empty group of a split (two Spaces side by side keep both sides, empty or not).
function normalizeGroups(groups, activeGroup) {
  let g = groups;
  let ag = activeGroup;
  if (isPair({ groups: g })) {
    // keep both
  } else if (g.length === 2 && g[1].tabs.length === 0) {
    g = [g[0]];
    ag = 0;
  } else if (g.length === 2 && g[0].tabs.length === 0) {
    g = [g[1]];
    ag = 0;
  }
  if (ag >= g.length) ag = g.length - 1;
  return { groups: g, activeGroup: ag };
}
function setGroups(groups, activeGroup = state.activeGroup) {
  setState(normalizeGroups(groups, activeGroup));
}

// Every screen with the ones on view written in.
function withVisible(s = state) {
  const screens = { ...s.screens };
  if (isPair(s)) for (const g of s.groups) screens[g.space] = { groups: [{ tabs: g.tabs, active: g.active }], activeGroup: 0 };
  else if (s.selectedSpaceId) screens[s.selectedSpaceId] = { groups: s.groups, activeGroup: s.activeGroup };
  return screens;
}

// Every screen is saved by setState; the palette panel (another page on the same storage) never writes them.
function saveScreens() {
  if (state.paletteMode || !state.selectedSpaceId) return;
  wls.set('screens', withVisible(state));
  wls.set('pair', isPair(state) ? state.groups.map((g) => g.space) : null);
}

// The state patch that shows Space id's screen and keeps the current one. Coming from no Space (the first load) the
// current layout becomes that Space's screen. Side by side: a Space on view gets the focus; another one takes the
// focused side's place.
function screenPatch(id, s = state) {
  if (isPair(s)) {
    const gi = s.groups.findIndex((g) => g.space === id);
    if (gi >= 0) return gi === s.activeGroup ? {} : { selectedSpaceId: id, activeGroup: gi };
    const screens = withVisible(s);
    const groups = s.groups.map((g, i) => (i === s.activeGroup ? { ...mergedScreen(screens[id]), space: id } : g));
    return { selectedSpaceId: id, screens, groups };
  }
  if (id === s.selectedSpaceId) return {};
  if (s.selectedSpaceId == null) return { selectedSpaceId: id };
  const screens = withVisible(s);
  const to = cleanScreen(screens[id]);
  return { selectedSpaceId: id, screens, groups: to.groups, activeGroup: to.activeGroup };
}

// Back to one Space: the side gi's Space, with its whole screen.
function soloPatch(gi, s = state) {
  const id = s.groups[gi].space;
  const screens = withVisible(s);
  const to = cleanScreen(screens[id]);
  return { selectedSpaceId: id, screens, groups: to.groups, activeGroup: to.activeGroup, folded: unfolded([id], s.folded) };
}

// The folded map without the given Spaces (the same object when none of them is folded).
function unfolded(ids, folded = state.folded) {
  if (!ids.some((id) => folded[id])) return folded;
  const f = { ...folded };
  for (const id of ids) delete f[id];
  return f;
}

export const spacesSideBySide = (s = state) => (isPair(s) ? s.groups.map((g) => g.space) : null);

// ⌥-click on a Space: show it beside the current one, each with its whole screen. Beside it already: back to one.
export function openSpaceBeside(id) {
  if (state.isMobile) return selectSpace(id);
  const gi = isPair(state) ? state.groups.findIndex((g) => g.space === id) : -1;
  if (gi >= 0) return closeSpaceSide(gi);
  if (!isPair(state) && id === state.selectedSpaceId) {
    toast({ title: 'This Space is already on screen', body: `${ALT_CLICK} another Space to show it beside this one.` });
    return;
  }
  const screens = withVisible(state);
  const left = isPair(state) ? state.groups[0] : { ...mergedScreen(screens[state.selectedSpaceId]), space: state.selectedSpaceId };
  showPair(id, { screens, groups: [left, { ...mergedScreen(screens[id]), space: id }], activeGroup: 1 });
}

// Two Spaces on screen, both open (not folded), the focus and the sidebar on Space id.
function showPair(id, patch) {
  setState({ ...patch, selectedSpaceId: id, folded: unfolded(patch.groups.map((g) => g.space)) });
  saveSelected(id);
  wls.set('sidebarVisible', true);
  setState({ sidebarView: 'space', sidebarVisible: true });
}

// A Space dragged from the activity bar onto one half of the window (side 0 left, 1 right) opens there, beside the
// Space on the other half: the current one, or the other side of two. The other side's Space dropped: they swap.
export function openSpaceAt(id, side) {
  if (state.isMobile) return selectSpace(id);
  const screens = withVisible(state);
  const sideOf = (sp) => ({ ...mergedScreen(screens[sp]), space: sp });
  let groups;
  if (isPair(state)) {
    const on = state.groups.map((g) => g.space);
    if (on[side] === id) return selectSpace(id);
    groups = on[1 - side] === id ? [state.groups[1], state.groups[0]] : state.groups.map((g, i) => (i === side ? sideOf(id) : g));
  } else {
    const here = state.selectedSpaceId;
    if (!here || here === id) return selectSpace(id);
    groups = side === 0 ? [sideOf(id), sideOf(here)] : [sideOf(here), sideOf(id)];
  }
  showPair(id, { screens, groups, activeGroup: side });
}

// Click on a Space's name at the start of its tabs: its chats fold into the name (a count), and back. Alone on screen
// the chat on view stays; side by side the folded Space gives up its half, the other one fills the window and the
// folded one waits as its name in the tabs. Only one of two folds: folding one unfolds the other.
export function toggleSpaceFold(spaceId) {
  const gi = isPair(state) ? state.groups.findIndex((g) => g.space === spaceId) : -1;
  if (state.folded[spaceId]) {
    const folded = unfolded([spaceId]);
    setState(gi >= 0 ? { folded, activeGroup: gi } : { folded });
  } else if (gi >= 0) {
    setState({ folded: { ...unfolded([state.groups[1 - gi].space]), [spaceId]: true }, activeGroup: 1 - gi });
  } else {
    setState({ folded: { ...state.folded, [spaceId]: true } });
  }
}

export const setSpaceDrag = (id) => state.spaceDrag !== id && setState({ spaceDrag: id });

// Close one side of two Spaces: its tabs stay on its screen; the other Space fills the window.
export function closeSpaceSide(gi) {
  if (!isPair(state)) return;
  setState(soloPatch(1 - gi));
}

// The tabs open on a Space's screen (the selected Space's are state.groups).
export function screenTabs(spaceId, s = state) {
  if (isPair(s)) {
    const side = s.groups.find((g) => g.space === spaceId);
    if (side) return side.tabs;
    return (s.screens[spaceId]?.groups || []).flatMap((g) => g.tabs || []);
  }
  const groups = spaceId === s.selectedSpaceId ? s.groups : s.screens[spaceId]?.groups || [];
  return groups.flatMap((g) => g.tabs || []);
}

// A chat's tab lives on its Space's screen. Chats of other Spaces on the current screen (a layout saved before
// screens, or a chat whose Space changed) move to their screens, in the same group and keeping their sessions.
function chatsToTheirScreens() {
  if (!state.selectedSpaceId || state.paletteMode) return;
  const pair = isPair(state);
  let screens = null;
  let moved = false;
  const groups = state.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
  groups.forEach((g, gi) => {
    const here = pair ? g.space : state.selectedSpaceId;
    for (const key of [...g.tabs]) {
      const sp = key.startsWith('agent:') ? agentById(key.slice(6))?.spaceId : null;
      if (!sp || sp === here) continue;
      const beside = pair ? groups.find((x) => x.space === sp) : null;
      let to;
      if (beside) to = beside;
      else {
        screens = screens || { ...state.screens };
        const sc = cleanScreen(screens[sp]);
        if (!pair && gi >= sc.groups.length) sc.groups.push({ tabs: [], active: null });
        to = sc.groups[Math.min(pair ? 0 : gi, sc.groups.length - 1)];
        screens[sp] = sc;
      }
      if (!to.tabs.includes(key)) to.tabs.push(key);
      if (g.active === key || !to.active) to.active = key;
      moved = true;
      const i = g.tabs.indexOf(key);
      g.tabs.splice(i, 1);
      if (g.active === key) g.active = g.tabs[Math.min(i, g.tabs.length - 1)] || null;
    }
  });
  if (moved) setState({ ...(screens ? { screens } : {}), ...normalizeGroups(groups, state.activeGroup) });
}

export function findTab(key, s = state) {
  for (let i = 0; i < s.groups.length; i++) if (s.groups[i].tabs.includes(key)) return i;
  return -1;
}

export function openTab(key, { group, focus = true } = {}) {
  const existing = findTab(key);
  const groups = state.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
  let gi = existing;
  if (existing < 0) {
    gi = group != null ? group : state.activeGroup;
    if (gi >= groups.length) {
      groups.push({ tabs: [], active: null });
      gi = groups.length - 1;
    }
    const g = groups[gi];
    const at = g.active ? g.tabs.indexOf(g.active) + 1 : g.tabs.length;
    g.tabs.splice(at, 0, key);
  }
  groups[gi].active = key;
  setGroups(groups, focus ? gi : state.activeGroup);
  // what was asked for is on view: not under the list, nor in a narrow window under AJournal
  if (state.listOver) setState({ listOver: false });
  if (state.narrow && state.journalOpen) toggleJournal(false);
  if (key.startsWith('agent:')) {
    const id = key.slice(6);
    noteOpened(id);
    if (state.done[id]) {
      const done = { ...state.done };
      delete done[id];
      setState({ done });
    }
  }
}

// Open (or focus) the Map, optionally zoomed to a Space or a project region.
export function openMapAt(spaceId = null, projectId = null) {
  if (state.isMobile) {
    setState({ mobile: { ...state.mobile, screen: 'map' }, mapFocus: spaceId ? { spaceId, projectId, nonce: Date.now() } : null });
    return;
  }
  setState({ mapFocus: spaceId ? { spaceId, projectId, nonce: Date.now() } : null });
  openTab('map');
}

// A saved turn can outlive the sidebar's activity window. Keep its chat available to the tab.
export function openJournalChat(agent) {
  setState({ journalChats: { ...state.journalChats, [agent.id]: agent } });
  openAgent(agent.id);
}

export function openAgent(id, opts = {}) {
  const a = agentById(id);
  // Opening a chat leaves its other terminal running; only Move here takes it over.
  // A chat opens on its Space's screen: a chat of another Space switches to that Space first.
  if (a && a.spaceId !== state.selectedSpaceId) {
    setState(screenPatch(a.spaceId));
    saveSelected(a.spaceId);
  }
  if (state.isMobile) {
    // Back returns to the screen the chat was opened from (a list, a project, AJournal, the Map); chats opened from a
    // chat keep that one's way back (Switcher.jsx trail)
    const m = state.mobile;
    const back = m.screen === 'agent' ? m.back : { screen: m.screen, spaceId: m.spaceId, projectId: m.projectId };
    setState({ mobile: { screen: 'agent', spaceId: a?.spaceId || m.spaceId, agentId: id, back, spacesAt: m.spacesAt } });
    if (state.done[id]) {
      const done = { ...state.done };
      delete done[id];
      setState({ done });
    }
    return;
  }
  let group = opts.group;
  if (isPair(state)) group = state.activeGroup; // its Space's side (focused by the switch above)
  else if (opts.side) {
    group = 1 - state.activeGroup;
    const key = `agent:${id}`;
    const from = findTab(key);
    if (from >= 0 && from !== group) moveTab(from, key, group, undefined, true);
  }
  openTab(`agent:${id}`, { group });
}

export function activateTab(gi, key) {
  if (key.startsWith('agent:')) noteOpened(key.slice(6));
  const groups = state.groups.map((g, i) => (i === gi ? { ...g, active: key } : g));
  setGroups(groups, gi);
}

export function focusGroup(gi) {
  if (gi !== state.activeGroup && gi < state.groups.length) setState({ activeGroup: gi });
}

let onSessionTabClosed = () => {};
function onTabClosed(key) {
  if (state.chatDrafts[key]) {
    const drafts = { ...state.chatDrafts };
    delete drafts[key];
    setState({ chatDrafts: drafts });
  }
  // A chat's terminal stays connected while a Wall on screen still shows it; a closed Wall lets go of its chats.
  if (key === 'wall') for (const id of new Set(Object.values(state.walls).flatMap((w) => w.tiles))) releaseChat(id);
  else if (!key.startsWith('agent:') || !chatHeld(key.slice(6))) onSessionTabClosed(key);
}
export function setOnTabClosed(fn) {
  onSessionTabClosed = key => {
    const id = key.startsWith('agent:') && key.slice(6);
    if (id && state.historyAgents[id]) {
      const historyAgents = { ...state.historyAgents };
      delete historyAgents[id];
      setState({ historyAgents });
    }
    fn(key);
  };
}

export function closeTab(gi, key) {
  const groups = state.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
  const g = groups[gi];
  if (!g) return;
  const idx = g.tabs.indexOf(key);
  if (idx < 0) return;
  g.tabs.splice(idx, 1);
  if (g.active === key) g.active = g.tabs[Math.min(idx, g.tabs.length - 1)] || null;
  setGroups(groups, gi);
  if (findTab(key) < 0) onTabClosed(key);
}

export function closeOtherTabs(gi, key) {
  const g = state.groups[gi];
  if (!g) return;
  g.tabs.filter((t) => t !== key).forEach((t) => closeTab(gi, t));
}

export function closeTabsToRight(gi, key) {
  const g = state.groups[gi];
  if (!g) return;
  g.tabs.slice(g.tabs.indexOf(key) + 1).forEach((t) => closeTab(gi, t));
}

// Every tab of one group, or of both (no group given): the window goes back to the main screen.
export function closeAllTabs(gi) {
  const closing = gi == null ? state.groups.flatMap((g) => g.tabs) : [...(state.groups[gi]?.tabs || [])];
  if (!closing.length) return;
  const groups = state.groups.map((g, i) => (gi == null || i === gi ? { ...g, tabs: [], active: null } : g));
  setGroups(groups, isPair(state) ? state.activeGroup : 0);
  closing.forEach((k) => findTab(k) < 0 && onTabClosed(k));
}

export function closeActiveTab() {
  const g = state.groups[state.activeGroup];
  if (g && g.active) closeTab(state.activeGroup, g.active);
}

const stayOnItsSpace = () =>
  toast({ title: 'A chat stays on its Space’s side', body: 'Two Spaces side by side keep their own tabs. Drag within a side to reorder.' });

export function moveTab(fromGi, key, toGi, index, keepSplit = false) {
  if (isPair(state) && fromGi !== toGi) return stayOnItsSpace();
  const groups = state.groups.map((g) => ({ ...g, tabs: [...g.tabs] }));
  if (toGi >= groups.length) {
    if (groups.length === 2) toGi = 1;
    else groups.push({ tabs: [], active: null });
  }
  const from = groups[fromGi];
  const to = groups[toGi];
  if (!from || !to) return;
  const idx = from.tabs.indexOf(key);
  if (idx < 0) return;
  from.tabs.splice(idx, 1);
  if (from.active === key) from.active = from.tabs[Math.min(idx, from.tabs.length - 1)] || null;
  if (keepSplit && !from.tabs.length) {
    // Keep the split visible. Swap the previous destination tab back, or show the Map in a new split.
    const replacement = to.active || 'map';
    if (to.active) to.tabs.splice(to.tabs.indexOf(to.active), 1);
    from.tabs.push(replacement);
    from.active = replacement;
  }
  const at = index == null ? to.tabs.length : Math.min(index, to.tabs.length);
  to.tabs.splice(at, 0, key);
  to.active = key;
  let target = toGi;
  if (fromGi !== toGi && from.tabs.length === 0 && groups.length === 2 && fromGi === 0) target = 0;
  setGroups(groups, target);
}

export function moveTabToOtherGroup(gi, key) {
  if (isPair(state)) return stayOnItsSpace();
  const k = key || state.groups[gi]?.active;
  if (!k) return;
  if (state.groups.length === 1) {
    if (state.groups[0].tabs.length <= 1) {
      // splitting a single tab: open the Map on the left so both groups stay meaningful
      if (k === 'map') return;
      const groups = [{ tabs: ['map'], active: 'map' }, { tabs: [k], active: k }];
      setGroups(groups, 1);
      return;
    }
    moveTab(0, k, 1);
  } else moveTab(gi, k, 1 - gi);
}

export function toggleSplit() {
  // Cmd+\ : move the active tab to the other group (creating it when needed)
  moveTabToOtherGroup(state.activeGroup);
}

// ------------------------------------------------------------------ the Wall

export const wallOf = (spaceId, s = state) => s.walls[spaceId] || EMPTY_WALL;
// The Space whose screen has the focus: its Wall is the one "Add to Wall" fills.
export const focusedSpaceId = (s = state) => (isPair(s) ? s.groups[s.activeGroup].space : s.selectedSpaceId);
// The Space of the Wall in group gi of the screen on view.
export const wallSpaceOf = (gi, s = state) => (isPair(s) ? s.groups[gi]?.space : s.selectedSpaceId);

function patchWall(spaceId, patch) {
  if (!spaceId) return;
  const w = { ...wallOf(spaceId), ...(typeof patch === 'function' ? patch(wallOf(spaceId)) : patch) };
  setState({ walls: { ...state.walls, [spaceId]: cleanWall(w) } });
}

// Whether a chat is on view somewhere: a tab on any Space's screen, or a tile of a Wall whose tab is open.
function chatHeld(id, s = state) {
  const screens = withVisible(s);
  if (!isPair(s) && !s.selectedSpaceId) screens[''] = { groups: s.groups };
  return Object.entries(screens).some(([sp, sc]) =>
    (sc.groups || []).some((g) => g.tabs.includes(`agent:${id}`) || (g.tabs.includes('wall') && wallOf(sp, s).tiles.includes(id))),
  );
}
// A chat no view holds any more: its terminal disconnects (the chat keeps running), as when its tab closes.
function releaseChat(id) {
  if (!chatHeld(id)) onSessionTabClosed(`agent:${id}`);
}

// The Wall's tab on the focused screen (opened when missing).
export function openWall() {
  if (state.isMobile) return;
  openTab('wall');
  askWallKeys();
}
function askWallKeys() {
  setState((s) => ({ wallKeys: s.wallKeys + 1 }));
}

// Add chats to a Wall (the focused screen's) and show it; one that is there already just gets the focus. at: the
// tile they go before (a chat dropped on a tile).
export function addToWall(ids, { spaceId = focusedSpaceId(), at = null, open = true } = {}) {
  if (state.isMobile) return;
  if (!spaceId) return toast({ kind: 'warn', title: 'Select a Space first', body: 'Each Space has its own Wall.' });
  const w = wallOf(spaceId);
  const fresh = [...new Set(ids)].filter((id) => !w.tiles.includes(id));
  const room = WALL_MAX - w.tiles.length;
  if (fresh.length > room) {
    toast({ key: 'wall-full', kind: 'warn', title: `The Wall shows up to ${WALL_MAX} chats`, body: room ? `Added ${room} of ${fresh.length}. Remove a chat to make room.` : 'Remove a chat from it to make room.' });
  }
  const adding = fresh.slice(0, Math.max(0, room));
  const tiles = [...w.tiles];
  const i = at && tiles.includes(at) ? tiles.indexOf(at) : tiles.length;
  tiles.splice(i, 0, ...adding);
  const focus = adding[0] || (ids.length === 1 && w.tiles.includes(ids[0]) ? ids[0] : w.focus);
  patchWall(spaceId, { tiles, focus, zoom: w.zoom && focus !== w.focus ? null : w.zoom });
  if (open && spaceId === focusedSpaceId()) openWall();
}

export function removeFromWall(spaceId, id) {
  const w = wallOf(spaceId);
  const i = w.tiles.indexOf(id);
  if (i < 0) return;
  const tiles = w.tiles.filter((t) => t !== id);
  patchWall(spaceId, { tiles, zoom: w.zoom === id ? null : w.zoom, focus: w.focus === id ? tiles[Math.min(i, tiles.length - 1)] || null : w.focus });
  releaseChat(id);
}

export function clearWall(spaceId) {
  const before = wallOf(spaceId);
  if (!before.tiles.length) return;
  patchWall(spaceId, { tiles: [], zoom: null, focus: null });
  before.tiles.forEach(releaseChat);
  toast({ title: 'Wall cleared', actions: [{ label: 'Undo', run: () => restoreWall(spaceId, before) }], timeout: 8000 });
}

function restoreWall(spaceId, w) {
  const now = wallOf(spaceId).tiles;
  setState({ walls: { ...state.walls, [spaceId]: w } });
  now.filter((id) => !w.tiles.includes(id)).forEach(releaseChat);
  askWallKeys();
}

// A tile dragged onto another: they change places.
export function swapWallTiles(spaceId, a, b) {
  const w = wallOf(spaceId);
  const i = w.tiles.indexOf(a);
  const j = w.tiles.indexOf(b);
  if (i < 0 || j < 0 || i === j) return;
  const tiles = [...w.tiles];
  [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  patchWall(spaceId, { tiles, focus: a });
}

export const setWallCols = (spaceId, cols) => patchWall(spaceId, { cols, colSizes: [], rowSizes: [] });
export const setWallSizes = (spaceId, sizes) => patchWall(spaceId, sizes);
// The focus to a tile (a click, ⌘1–9, the arrows): zoomed, the zoom follows it. Its finished turn counts as seen.
export function focusWallTile(spaceId, id) {
  if (wallOf(spaceId).focus !== id) patchWall(spaceId, (w) => ({ focus: id, zoom: w.zoom ? id : null }));
  seen(id);
}
function seen(id) {
  if (!state.done[id]) return;
  const done = { ...state.done };
  delete done[id];
  setState({ done });
}
// Zoom: the focused chat (or id) fills the Wall; again, back to the grid. The others keep running.
export function toggleWallZoom(spaceId, id = null) {
  const w = wallOf(spaceId);
  const target = id || w.focus;
  if (!target) return;
  patchWall(spaceId, w.zoom === target ? { zoom: null, focus: target } : { zoom: target, focus: target });
  askWallKeys();
}
export function setWallView(spaceId, id, view) {
  patchWall(spaceId, (w) => {
    const views = { ...w.views };
    if (view === 'chat') views[id] = 'chat';
    else delete views[id];
    return { views, focus: id };
  });
}

// The columns each Wall shows now (Wall.jsx measures them), for the arrow keys between its tiles.
const wallGrid = new Map();
export const noteWallGrid = (spaceId, cols) => wallGrid.set(spaceId, cols);
// ⌥⌘← → ↑ ↓: the focus to the tile beside the focused one; ⌘1–9: to the tile with that number.
export function moveWallFocus(spaceId, dir) {
  const w = wallOf(spaceId);
  if (!w.tiles.length) return;
  const n = w.tiles.length;
  const cols = Math.max(1, wallGrid.get(spaceId) || 1);
  const i = Math.max(0, w.tiles.indexOf(w.focus));
  const row = Math.floor(i / cols);
  let j = i;
  if (dir === 'left') j = i % cols ? i - 1 : i;
  else if (dir === 'right') j = (i + 1) % cols && i + 1 < n ? i + 1 : i;
  else if (dir === 'up') j = row ? i - cols : i;
  // down from a row above the last, short one: its last tile spans the rest of that row
  else if (dir === 'down') j = row < Math.floor((n - 1) / cols) ? Math.min(n - 1, i + cols) : i;
  focusWallTile(spaceId, w.tiles[j]);
  askWallKeys();
}
export function focusWallIndex(spaceId, n) {
  const w = wallOf(spaceId);
  const id = n === 9 ? w.tiles[w.tiles.length - 1] : w.tiles[n - 1];
  if (!id) return;
  focusWallTile(spaceId, id);
  askWallKeys();
}

// Quick ways to fill a Wall: what works or waits in its Space, what needs you anywhere, the chats open as its tabs.
const byAttention = (x, y) => (STATUS_ORDER[x.status] ?? 9) - (STATUS_ORDER[y.status] ?? 9) || (y.lastActive || 0) - (x.lastActive || 0);
export function wallPresets(spaceId, s = state) {
  const space = s.spaces.find((sp) => sp.id === spaceId);
  const live = s.agents.filter((a) => !a.archived);
  const here = live.filter((a) => a.spaceId === spaceId);
  const title = space?.title || 'this Space';
  const pick = (list) => list.sort(byAttention).map((a) => a.id);
  return [
    { id: 'needs', label: 'Everything That Needs Me', detail: 'chats waiting for an answer, in every Space', ids: pick(live.filter((a) => a.status === 'needs_input')) },
    { id: 'working', label: `Working in ${title}`, detail: 'chats at work and the ones waiting for you', ids: pick(here.filter((a) => a.status === 'working' || a.status === 'needs_input')) },
    { id: 'running', label: `Running in ${title}`, detail: 'every chat with a process: working, waiting or open', ids: pick(here.filter((a) => ['working', 'needs_input', 'open'].includes(stateOf(a)))) },
    {
      id: 'tabs',
      label: 'Chats Open as Tabs',
      detail: `the chats in ${title}'s tabs`,
      ids: screenTabs(spaceId, s).filter((k) => k.startsWith('agent:')).map((k) => k.slice(6)).filter((id) => agentById(id, s)),
    },
  ];
}
export function fillWall(spaceId, presetId) {
  const p = wallPresets(spaceId).find((x) => x.id === presetId);
  if (!p) return;
  if (!p.ids.length) return toast({ title: `${p.label}: no chats right now` });
  const before = wallOf(spaceId);
  const tiles = p.ids.slice(0, WALL_MAX);
  patchWall(spaceId, { tiles, zoom: null, focus: tiles[0], colSizes: [], rowSizes: [] });
  before.tiles.filter((id) => !tiles.includes(id)).forEach(releaseChat);
  openWall();
  toast({
    title: `Wall: ${p.label}`,
    body: `${tiles.length} chat${tiles.length === 1 ? '' : 's'}${p.ids.length > WALL_MAX ? ` of ${p.ids.length} (the Wall shows up to ${WALL_MAX})` : ''}`,
    actions: [{ label: 'Undo', run: () => restoreWall(spaceId, before) }],
    timeout: 6000,
  });
}

// Named layouts: a Wall's chats, columns and sizes, kept to open again on any Space's Wall.
export function saveWallLayout(spaceId, name) {
  const n = String(name || '').trim().slice(0, 60);
  const w = wallOf(spaceId);
  if (!n || !w.tiles.length) return;
  const layout = { ...cleanWall(w), name: n, zoom: null };
  setState({ wallLayouts: [layout, ...state.wallLayouts.filter((l) => l.name !== n)].slice(0, 30) });
  toast({ kind: 'success', title: `Layout ${n} saved`, body: `${w.tiles.length} chat${w.tiles.length === 1 ? '' : 's'}` });
}
export function loadWallLayout(spaceId, name) {
  const l = state.wallLayouts.find((x) => x.name === name);
  if (!l) return;
  const known = l.tiles.filter((id) => agentById(id));
  const before = wallOf(spaceId);
  patchWall(spaceId, { ...l, tiles: known, zoom: null, focus: known[0] || null });
  before.tiles.filter((id) => !known.includes(id)).forEach(releaseChat);
  openWall();
  if (known.length < l.tiles.length) toast({ kind: 'info', title: `Layout ${name}`, body: `${l.tiles.length - known.length} of its chats are gone or archived.` });
}
export function deleteWallLayout(name) {
  const at = state.wallLayouts.findIndex((l) => l.name === name);
  if (at < 0) return;
  const gone = state.wallLayouts[at];
  setState({ wallLayouts: state.wallLayouts.filter((l) => l !== gone) });
  const undo = () => {
    const now = state.wallLayouts;
    if (!now.some((l) => l.name === name)) setState({ wallLayouts: [...now.slice(0, at), gone, ...now.slice(at)] }); // unless the name was taken again
  };
  toast({ title: `Layout ${name} deleted`, actions: [{ label: 'Undo', run: undo }], timeout: 8000 });
}

// ⇧⌘I: the next chat that waits for an answer, the one waiting longest first (then round to the others: a chat
// you skip does not keep coming back). On a Wall: its tiles that wait, zoomed or not; none: the chat opens as a tab.
export function nextNeedsInput() {
  const st = state;
  const longest = (list) => list.sort((x, y) => (x.lastActive || 0) - (y.lastActive || 0));
  if (activeTabKey(st) === 'wall') {
    const sp = focusedSpaceId(st);
    const w = wallOf(sp, st);
    const waiting = longest(w.tiles.map((id) => agentById(id, st)).filter((a) => a?.status === 'needs_input')).map((a) => a.id);
    if (waiting.length) {
      focusWallTile(sp, waiting[(waiting.indexOf(w.focus) + 1) % waiting.length]);
      return askWallKeys();
    }
  }
  const cur = activeAgent(st)?.id;
  const waiting = longest(st.agents.filter((a) => !a.archived && a.status === 'needs_input'));
  const next = waiting[(waiting.findIndex((a) => a.id === cur) + 1) % Math.max(1, waiting.length)];
  if (next && next.id !== cur) openAgent(next.id);
  else toast({ title: next ? 'No other chat needs input' : 'No chat needs input', key: 'next-needs-input' });
}

export function cycleTab(delta) {
  const g = state.groups[state.activeGroup];
  if (!g || !g.tabs.length) return;
  const i = g.tabs.indexOf(g.active);
  const next = g.tabs[(i + delta + g.tabs.length) % g.tabs.length];
  activateTab(state.activeGroup, next);
}

export function activateTabIndex(n) {
  const g = state.groups[state.activeGroup];
  if (!g) return;
  const key = n === 9 ? g.tabs[g.tabs.length - 1] : g.tabs[n - 1];
  if (key) activateTab(state.activeGroup, key);
}

export function setSidebarWidth(w) {
  const width = Math.round(Math.max(180, Math.min(640, w)));
  wls.set('sidebarWidth', width);
  setState({ sidebarWidth: width });
}
export function setSplitRatio(r) {
  const ratio = Math.max(0.2, Math.min(0.8, r));
  wls.set('splitRatio', ratio);
  setState({ splitRatio: ratio });
}

export function showSidebarView(view, { toggle = true } = {}) {
  if (state.sidebarView === view && (state.simple ? listShown() : state.sidebarVisible) && toggle) toggleSidebar();
  else showSidebar({ sidebarView: view });
}
// The sidebar, or the mobile layout's list in its place: beside the chat, or over it when there is no room.
function showSidebar(patch) {
  wls.set('sidebarVisible', true);
  setState({ ...patch, sidebarVisible: true, listOver: state.simple && !listBeside() });
}
export function toggleSidebar() {
  if (state.simple && !listBeside()) return setState({ listOver: !state.listOver });
  wls.set('sidebarVisible', !state.sidebarVisible);
  setState({ sidebarVisible: !state.sidebarVisible });
}

export function selectSpace(id, { toggle = false } = {}) {
  if (toggle && state.selectedSpaceId === id && state.sidebarView === 'space' && state.sidebarVisible) {
    toggleSidebar();
    return;
  }
  saveSelected(id);
  showSidebar({ ...screenPatch(id), sidebarView: 'space', ...(state.simple ? { mobile: { ...state.mobile, screen: 'space', spaceId: id, projectId: null } } : {}) });
}

export function toggleCollapsed(key, value) {
  const collapsed = { ...state.collapsed, [key]: value == null ? !state.collapsed[key] : value };
  ls.set('collapsed', collapsed);
  setState({ collapsed });
}

// The order of a Space's projects in the sidebar or on the phone (lib.js sortProjects), kept on this device.
export function projectSortMenu(where) {
  return PROJECT_SORTS.map((o) => ({ label: o.label, checked: state.projectSort[where] === o.id, run: () => setProjectSort(where, o.id) }));
}
export function setProjectSort(where, by) {
  const projectSort = { ...state.projectSort, [where]: by };
  ls.set('projectSort', { ...ls.get('projectSort', {}), [where]: by });
  setState({ projectSort });
}

export function updateSettings(patch) {
  const settings = { ...state.settings, ...patch };
  ls.set('settings', settings);
  setState({ settings });
  if ('layout' in patch) applyLayout();
  if ('showAll' in patch || 'showOther' in patch) refresh().catch((e) => errorToast(e));
}

/** Back to the defaults: the given keys, or every setting. */
export function resetSettings(keys = Object.keys(SETTING_DEFAULTS)) {
  updateSettings(Object.fromEntries(keys.map((k) => [k, SETTING_DEFAULTS[k]])));
}

/** The Settings tab (⌘, · the gear · the app menu). */
export function openSettings(row = null) { // row: a setting's id, to show it (SettingsPage)
  if (state.isMobile) return;
  openTab('settings');
  setState({ settingsRow: row }); // after the tab is in front: a hidden page cannot take the keyboard
}

/** The Usage tab: plan limits and what the chats used, per account. */
export function openUsage() {
  if (state.isMobile) return;
  openTab('usage');
}

// ------------------------------------------------------------------ overlays

export function openPalette(text = '') {
  setState({ palette: { text, nonce: Date.now() }, contextMenu: null, quickPick: null });
}
export function closePalette() {
  setState({ palette: null });
}
export function openQuickPick(qp) {
  setState({ quickPick: { ...qp, nonce: Date.now() }, contextMenu: null, palette: null });
}
// picked: closed by a choice; otherwise (Esc, a click outside) the list's onClose runs.
export function closeQuickPick(picked = false) {
  const qp = state.quickPick;
  if (!qp) return;
  setState({ quickPick: null });
  if (!picked) qp.onClose?.();
}
export function openContextMenu(x, y, items) {
  setState({ contextMenu: { x, y, items } });
}
export function closeContextMenu() {
  if (state.contextMenu) setState({ contextMenu: null });
}

export function openNewForm(form) {
  const spaceId = form.spaceId || state.selectedSpaceId;
  // the mobile layout and the phone show the form as a screen of its own (MobileCreate.jsx NewChatScreen)
  if (state.isMobile || state.simple) return setState({ newForm: { projectId: null, ...form, spaceId, nonce: Date.now() } });
  if (spaceId !== state.selectedSpaceId) selectSpace(spaceId);
  wls.set('sidebarVisible', true);
  setState({ newForm: { projectId: null, ...form, spaceId, nonce: Date.now() }, sidebarView: 'space', sidebarVisible: true });
  if (form.projectId) toggleCollapsed(`p:${spaceId}/${form.projectId}`, false);
}
export function closeNewForm() {
  setState({ newForm: null });
}

// ------------------------------------------------------------------ Spaces and projects

// Real Spaces (not the Other list of chats in no Space).
export const realSpaces = (s = state) => s.spaces.filter((sp) => !sp.virtual && sp.id !== 'other');

// The New Space dialog, optionally with a folder (a suggestion) or a name filled in.
export function openNewSpace(prefill = {}) {
  if (state.isMobile) return;
  setState({ spaceDialog: { root: '', title: '', ...prefill, nonce: Date.now() }, contextMenu: null, palette: null, quickPick: null });
}
export function closeNewSpace() {
  if (state.spaceDialog) setState({ spaceDialog: null });
}

// Space Settings: its name, and closed to other Spaces (absent from an older server's Spaces: no switch then).
export function openSpaceSettings(id) {
  const sp = state.spaces.find((s) => s.id === id);
  if (!sp || sp.virtual) return;
  setState({ spaceDialog: { id, title: sp.title, closed: sp.closed, nonce: Date.now() }, contextMenu: null, palette: null, quickPick: null });
}

// Sends only what changed.
export async function saveSpaceSettings(id, { title, closed }) {
  const sp = state.spaces.find((s) => s.id === id);
  const patch = { ...(title !== sp?.title && { title }), ...(sp?.closed !== undefined && closed !== sp.closed && { closed }) };
  if (!Object.keys(patch).length) return closeNewSpace();
  const { space } = await api.patchSpace(id, patch);
  setState({ spaceDialog: null });
  await refresh();
  return space;
}

// A Space is a folder: the server writes it to contexts.json (shared with ctx) and creates the folder if needed.
// The chats that ran in it leave Other for it. Errors are thrown to the dialog.
// machine: Where, another computer's short id; its server makes the Space there.
export async function createSpace({ title, root, machine = null }) {
  const { space } = await api.createSpace(title, root, machine);
  setState({ spaceDialog: null });
  await refresh();
  selectSpace(space.id);
  // the narrow window opens the new Space's screen, which says the same
  if (state.isMobile) return space;
  const chats = state.agents.filter((a) => a.spaceId === space.id && !a.archived).length;
  toast({
    title: `Space ${space.title} is ready`,
    body: chats
      ? `${chats} chat${chats === 1 ? '' : 's'} from ${shortPath(space.root)} ${chats === 1 ? 'is' : 'are'} in it now.`
      : `Projects are the folders in ${shortPath(space.root)}: add one with + next to Projects.`,
    timeout: 7000,
  });
  return space;
}

// Remove Space: Real and ctx forget it; its folder, files and chats stay (the chats show in Other again).
export async function removeSpace(id) {
  const sp = state.spaces.find((x) => x.id === id);
  if (!sp || sp.virtual) return false;
  const ok = await confirmDialog({
    title: `Remove the Space ${sp.title}?`,
    body: `Real and ctx forget it. The folder ${shortPath(sp.root)}, its files and its chats stay: the chats go back to Other (Settings → Chats shows it), and New Space brings them back.`,
    ok: 'Remove Space',
  });
  if (!ok) return false;
  try {
    await api.removeSpace(id);
    await refresh();
    toast({ title: `${sp.title} removed`, body: `${shortPath(sp.root)} is untouched.` });
    return true;
  } catch (e) {
    errorToast(e, 'Could not remove the Space');
    return false;
  }
}

// New Project: a name field at the top of the Space's Projects; the project is a new folder in the Space root.
export function openNewProject(spaceId = state.selectedSpaceId) {
  const sp = state.spaces.find((x) => x.id === spaceId);
  if (state.isMobile || !sp || sp.virtual || !sp.root) return;
  if (spaceId !== state.selectedSpaceId) selectSpace(spaceId);
  toggleCollapsed(`sec:${spaceId}:projects`, false);
  showSidebar({
    projectForm: { spaceId, nonce: Date.now() },
    sidebarView: 'space',
    contextMenu: null,
    palette: null,
    ...(state.simple ? { mobile: { ...state.mobile, screen: 'space', spaceId, projectId: null } } : {}),
  });
}
// Windows list: a field for a web page, a tab or (in a browser, which has no folder picker) a folder.
// form: { kind: 'chrome'|'tab'|'code'|'cursor'|'finder', desktop, key? }
export function openWindowForm(spaceId, form) {
  toggleCollapsed(`sec:${spaceId}:windows`, false);
  toggleCollapsed(`desk:${spaceId}:${form.desktop}`, false);
  setState({ windowForm: { ...form, spaceId, nonce: Date.now() }, contextMenu: null });
}
export function closeWindowForm() {
  if (state.windowForm) setState({ windowForm: null });
}
export function closeNewProject() {
  if (state.projectForm) setState({ projectForm: null });
}
// → the project; it is shown open, so its "New chat" row is right there. Errors are thrown to the field.
export async function createProject(spaceId, name) {
  const { project } = await api.createProject(spaceId, name);
  await refreshSpaces();
  toggleCollapsed(`p:${spaceId}/${project.id}`, false);
  setState({ projectForm: null, lastProject: { spaceId, projectId: project.id } });
  return project;
}

// "Run in" default for a new chat in a Space: what the user picked last time there, else where most of
// that Space's chats run (Northwind: mostly the root).
export function defaultRunIn(spaceId, s = state) {
  const remembered = ls.get('runIn', {})[spaceId];
  if (remembered === 'root' || remembered === 'project') return remembered;
  let root = 0;
  let project = 0;
  for (const a of s.agents) {
    if (a.spaceId !== spaceId) continue;
    if (runsInOf(a) === 'root') root++;
    else project++;
  }
  return project > root ? 'project' : 'root';
}
export function rememberRunIn(spaceId, runIn) {
  ls.set('runIn', { ...ls.get('runIn', {}), [spaceId]: runIn });
}
// A project kept in Git: where its last new chat ran (a copy's path, 'project' or 'root') if that is still there,
// else its main copy, so the agent reads the repository's AGENTS.md and CLAUDE.md.
export function defaultRunInCopy(space, project) {
  const copies = project?.checkouts || [];
  if (!copies.length) return null;
  const last = ls.get('runInCopy', {})[`${space.id}/${project.id}`];
  return last === 'root' || last === 'project' || copies.some((c) => c.path === last) ? last : copies[0].path;
}
// New Space's folder check (GET /api/folder): is it a repository, or a folder of one repository's copies?
export const inspectFolder = (path, machine = null) => api.inspectFolder(path, machine);
export function rememberRunInCopy(space, project, value) {
  ls.set('runInCopy', { ...ls.get('runInCopy', {}), [`${space.id}/${project.id}`]: value });
}

// The coding agent of a new chat in a Space: the one picked there last time, else Claude Code.
function defaultAgentKind(spaceId) {
  return ls.get('agentKind', {})[spaceId] || 'claude';
}
// The agent a new chat in a Space starts with: the one picked (now, else there last time). One that is not installed
// gives way to one that is.
export function newChatKind(space, picked = null) {
  const ready = (k) => !notInstalled(spaceAccount(space, k)) && (k === 'claude' || !!spaceAccount(space, k));
  const wanted = picked || defaultAgentKind(space?.id);
  return ready(wanted) ? wanted : AGENT_KINDS.find(ready) || 'claude';
}
export function rememberAgentKind(spaceId, kind) {
  ls.set('agentKind', { ...ls.get('agentKind', {}), [spaceId]: kind });
}

// Cmd+N: new chat in the current project (active chat's project, else the last clicked project).
export function newAgentHere() {
  if (!realSpaces().length) return openNewSpace(); // a chat lives in a Space: the first one comes first
  const { screen, spaceId, projectId } = state.mobile;
  if ((state.isMobile || listShown()) && spaceId && (screen === 'project' || screen === 'space')) return openNewForm({ spaceId, projectId: projectId ?? null }); // the list on screen
  const a = state.isMobile ? agentById(mobileChatId()) : activeAgent();
  if (a) return openNewForm({ spaceId: a.spaceId, projectId: a.projectId });
  const lp = state.lastProject;
  if (lp && lp.spaceId === state.selectedSpaceId) return openNewForm({ ...lp });
  return openNewForm({ spaceId: state.selectedSpaceId, projectId: null });
}

// ------------------------------------------------------------------ agent actions

function upsertAgent(agent) {
  if (!agent || !agent.id) return;
  setState((s) => {
    const i = s.agents.findIndex((a) => a.id === agent.id);
    const agents = [...s.agents];
    if (i >= 0) agents[i] = { ...agents[i], ...agent };
    else agents.push(agent);
    return { agents };
  });
}

const cancelledError = () => Object.assign(new Error('cancelled'), { cancelled: true });
export const isNotSignedIn = (e) => e instanceof ApiError && e.status === 401 && e.code === 'not_signed_in';

// Two launches on the same computer can hit the same version check while the question is open.
let codexUpdate;
async function askToUpdateCodex({ updateId, version, minimum }) {
  const machine = updateId.includes('~') && machineFor({ machine: updateId.split('~').at(-1) });
  const where = machine ? machine.name : 'The computer running this chat';
  const yes = await confirmDialog({
    title: 'Update Codex?',
    body: `${where} has Codex ${version}. Real needs ${minimum} or later and will open the chat after updating. The update may interrupt other Codex sessions.`,
    ok: 'Update and Continue',
  });
  if (!yes) throw cancelledError();
  const progress = toast({ title: 'Updating Codex…', timeout: 0 });
  try {
    let result;
    do { result = await api.updateCodex(updateId); } while (result.pending);
    if (!result.ok) throw new Error('Real could not verify the Codex update. Try again.');
  } finally { dismissToast(progress); }
}

// Wraps requests that start or resume a chat. They may fail with
// - 400 codex_update_required: ask once, update on the chat's computer, retry the same request;
// - 409 {error:"untrusted", path}: asks the user, trusts the folder, retries;
// - 409 {error:"permissions_not_accepted", accept}: Claude Code's warning about Full Access opens in a window of its own;
//   once the user has accepted it there, retries once;
// - 401 {error:"not_signed_in", agent, account}: that account is signed out: opens the sign-in dialog and
//   retries once it is done. spaceId names the Space (the dialog title); cancelling throws a `cancelled` error.
// account: the chat runs on that account, not the Space's: the folder is trusted for it.
async function withTrust(fn, spaceId, account) {
  let accepted = false;
  let updated = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= 3) throw e;
      if (e instanceof ApiError && e.code === 'codex_update_required' && e.body.updateId && !updated) {
        if (codexUpdate && codexUpdate.id !== e.body.updateId) throw e;
        codexUpdate ??= { id: e.body.updateId, done: askToUpdateCodex(e.body).finally(() => { codexUpdate = null; }) };
        await codexUpdate.done;
        updated = true;
        continue;
      }
      // not in the palette panel (no room), and not from a server without `accept`: its message says what to run
      if (e?.code === 'permissions_not_accepted' && e.body.accept && !accepted && !state.paletteMode) {
        accepted = await new Promise((resolve) => setState({ dialog: { kind: 'accept', key: e.body.accept, spaceId, resolve } }));
        setState({ dialog: null });
        if (!accepted) throw cancelledError();
      } else if (e instanceof ApiError && e.status === 409 && e.code === 'untrusted') {
        const ok = await new Promise((resolve) => {
          setState({ dialog: { kind: 'trust', path: e.body.path || '', message: e.body.message || '', resolve } });
        });
        setState({ dialog: null });
        if (!ok) throw cancelledError();
        const r = await api.trust(e.body.path, account, e.body.agent);
        // not trusted after all: say what to do, instead of asking the same question again
        if (r?.ok === false) throw new ApiError(409, { error: 'trust_failed', message: r.message || `${shortPath(e.body.path)} is still not trusted. Run claude in that folder, choose Yes, then try again.` });
      } else if (isNotSignedIn(e)) {
        const kind = Object.hasOwn(AGENT_SHORT, e.body.agent) ? e.body.agent : 'claude';
        const space = state.spaces.find((s) => s.id === spaceId) || state.spaces.find((s) => spaceAccount(s, kind)?.id === e.body.account);
        // the palette panel has no room for the dialog: the server's message says what to do
        if (state.paletteMode || !space) throw e;
        const ok = await new Promise((resolve) => openSignIn(space.id, e.body.account || spaceAccount(space, kind)?.id, { resolve }));
        if (!ok) throw cancelledError();
      } else throw e;
    }
  }
}

// The default for new chats (Settings); every open window reads it again.
export function setDefaultPermissions(mode) {
  api.setPermissions(mode).catch((e) => errorToast(e, 'Could not save'));
}

// A yes/no question in the modal. → true when the user confirms. body: text, or several paragraphs. danger: it cannot be
// undone, so the keyboard starts on Cancel.
export async function confirmDialog({ title, body, ok, danger = false }) {
  const yes = await new Promise((resolve) => setState({ dialog: { kind: 'confirm', title, body, ok, danger, resolve }, contextMenu: null, quickPick: null }));
  setState({ dialog: null });
  return yes;
}

export function resolveDialog(value) {
  const d = state.dialog;
  if (d && d.resolve) d.resolve(value);
  else setState({ dialog: null });
}

// An omitted name gets a readable default. The server also checks names from other windows.
// No name: the agent names the chat (Claude Code from its first message, Codex its thread name or first message).
// A form opened by Yes on a proactive idea (momentId) takes the idea once its chat starts; Cancel leaves it waiting.
export async function createFromForm(options) {
  const momentId = state.newForm?.momentId;
  const agent = await createAgent({ ...options, name: options.name?.trim() || undefined });
  if (momentId && agent?.id) api.momentAnswer(momentId, 'yes', { started: agent.id }).then(loadProactive, () => {});
  return agent;
}

// Keep a signed-out account’s unsent message with its tab. Also restores drafts created by earlier versions.
export function openChatDraft(options) {
  const key = `draft:${Array.from(crypto.getRandomValues(new Uint32Array(3))).join('-')}`;
  setState({ chatDrafts: { ...state.chatDrafts, [key]: { ...options, prompt: '' } } });
  openTab(key);
}

export function editChatDraft(key, patch) {
  setState({ chatDrafts: { ...state.chatDrafts, [key]: { ...state.chatDrafts[key], ...patch } } });
}

export async function sendChatDraft(key) {
  const draft = state.chatDrafts[key];
  if (!draft?.prompt.trim() || state.startingDrafts[key]) return;
  setState({ startingDrafts: { ...state.startingDrafts, [key]: true } });
  try {
    const a = await createFromForm({ ...draft, prompt: draft.prompt.trim() });
    if (!state.chatDrafts[key]) return; // closed while starting: the chat is in its Space's list
    const tab = `agent:${a.id}`;
    const replace = g => g.tabs.includes(key) ? { ...g, tabs: g.tabs.map(k => k === key ? tab : k), active: g.active === key ? tab : g.active } : g;
    const screens = { ...state.screens };
    const screen = screens[draft.spaceId];
    if (screen) screens[draft.spaceId] = { ...screen, groups: screen.groups.map(replace) };
    const drafts = { ...state.chatDrafts };
    delete drafts[key];
    setState({ groups: state.groups.map(replace), screens, chatDrafts: drafts });
  } catch (e) {
    if (e.code === 'name_taken' && state.chatDrafts[key]) editChatDraft(key, { nameTaken: true });
    errorToast(e, 'Could not start chat');
  } finally {
    const starting = { ...state.startingDrafts };
    delete starting[key];
    setState({ startingDrafts: starting });
  }
}

// `account`: run on that account instead of the Space's (the New chat form's Account list).
// runIn: 'root', 'project' or 'checkout' (with `checkout`, a copy's path); none for a project: the server's default
// (its main copy when it is in Git, else its folder). permissions: 'ask', 'auto' or 'full'; none: the default in Settings.
export async function createAgent({ spaceId, projectId = null, name, prompt, runIn, checkout, agentKind = 'claude', account, persistEmpty, permissions }) {
  const body = { spaceId, projectId };
  if (permissions) body.permissions = permissions;
  if (!projectId || runIn === 'root') body.runIn = 'root';
  else if (runIn === 'checkout' && checkout) Object.assign(body, { runIn, checkout });
  else if (runIn) body.runIn = 'project';
  if (name) body.name = name;
  if (prompt) body.prompt = prompt;
  if (persistEmpty) body.persistEmpty = true;
  if (agentKind !== 'claude') body.agentKind = agentKind;
  if (account) body.account = account;
  const agent = await withTrust(() => api.createAgent(body), spaceId, account);
  upsertAgent(agent);
  if (state.isMobile) markStep('chat');
  // The tour offers General for work across the Space, so a chat there counts as one in a project folder.
  else if (!projectId || inProjectFolder(state.spaces.find((s) => s.id === spaceId), projectId, runIn)) {
    markStep('project');
    createdChat(agent, prompt);
  }
  return agent;
}

export async function resumeAgent(id, { free = false } = {}) {
  try {
    const agent = await withTrust(() => api.resume(id, free), agentById(id)?.spaceId, agentById(id)?.account);
    upsertAgent(agent);
    return agent;
  } catch (e) {
    // After /branch (or /clear) in its background job, the job runs the other chat under this one's id: Real can give
    // each its own background session, once the user agrees to restart the other one.
    if (e instanceof ApiError && e.code === 'job_taken' && !free) {
      const name = agentById(id)?.name || id.slice(0, 8);
      const other = agentById(e.body?.other)?.name || 'the other chat';
      const ok = await confirmDialog({
        title: `Resume ${name}?`,
        body: e.body.running
          ? `Its background job runs ${other} now (after /branch in it). Real stops ${other}, removes the job they share and starts each as a background session of its own. Both conversations stay; a turn ${other} is working on stops, and the job's temporary files go.`
          : `Its stopped background job belongs to ${other} now (after /branch in it). Real removes that job and starts ${name} under its own id; ${other} starts under its own when you open it. Both conversations stay; the job's temporary files go.`,
        ok: 'Resume',
      });
      return ok ? resumeAgent(id, { free: true }) : null;
    }
    if (e instanceof ApiError && e.code === 'live_elsewhere') {
      const name = agentById(id)?.name || id.slice(0, 8);
      toast({
        kind: 'warn',
        title: `${name} runs in another terminal`,
        body: 'Move it here to continue in Real: it closes there.',
        actions: [{ label: 'Move here', run: () => takeOverAgent(id) }],
        timeout: 10000,
      });
    } else errorToast(e, 'Resume failed');
    return null;
  }
}

// Move here: after confirmation, close the chat in its other terminal and continue it under the same session id.
// state.moving tracks the transfer; open: false when its tab or screen is open already.
export async function takeOverAgent(id, { open = true } = {}) {
  if (state.moving[id]) return null;
  const a = agentById(id);
  const name = a?.name || id.slice(0, 8);
  const yes = await confirmDialog({
    title: `Move ${name} here?`,
    body: 'It closes in the other terminal and continues in Real with the same history. Anything typed there and not sent is lost.',
    ok: 'Move here',
  });
  if (!yes) return null;
  setState({ moving: { ...state.moving, [id]: true } });
  try {
    const agent = await withTrust(() => api.takeOver(id), a?.spaceId, a?.account);
    upsertAgent(agent);
    if (open) openAgent(agent.id);
    toast({ kind: 'info', title: `${name} moved here`, body: 'It closed in the other terminal.', timeout: 3000 });
    return agent;
  } catch (e) {
    errorToast(e, 'Move here failed');
    return null;
  } finally {
    const moving = { ...state.moving };
    delete moving[id];
    setState({ moving });
  }
}

// Show the agent in a terminal of its Space's VS Code window (the "old way" of working).
export async function openInVscode(id) {
  const a = agentById(id);
  const name = a?.name || id.slice(0, 8);
  toast({ kind: 'info', title: `Opening ${name} in VS Code…`, timeout: 2500 });
  try {
    await withTrust(() => api.vscode(id), a?.spaceId);
    toast({ kind: 'info', title: `${name} is open in VS Code`, timeout: 3000 });
  } catch (e) {
    errorToast(e, 'Open in VS Code failed');
  }
}

export async function stopAgent(id) {
  const a = agentById(id);
  try {
    await api.stop(id);
    toast({ kind: 'info', title: `Stopped ${a?.name || id.slice(0, 8)}` });
  } catch (e) {
    errorToast(e, 'Stop failed');
  }
}

// Archive stops a running chat (the server does it). A chat at work asks first, so a task isn't cut off by accident.
export async function archiveAgent(id) {
  const a = agentById(id);
  if (!a) return;
  if (a.attachable && (a.status === 'working' || a.status === 'needs_input')) {
    const yes = await confirmDialog({
      title: `Archive ${a.name}?`,
      body: `${a.status === 'working' ? 'It is working right now.' : 'It is waiting for your answer.'} Archiving stops it; open it later to wake it.`,
      ok: 'Stop and Archive',
    });
    if (!yes) return;
  }
  await patchAgent(id, { archived: true });
}

// Branch…: a new chat with this one's conversation so far; this one goes on as it was. The name is optional.
export function openBranchChat(agent) {
  setState({ dialog: { kind: 'branch', id: agent.id, name: '', from: agent.name }, contextMenu: null });
}

export async function branchChat(id, name) {
  const agent = await withTrust(() => api.branch(id, name), agentById(id)?.spaceId, agentById(id)?.account);
  upsertAgent(agent);
  openAgent(agent.id);
  return agent;
}

export function openRenameChat(agent) {
  setState({ dialog: { kind: 'rename', id: agent.id, name: agent.name }, contextMenu: null });
}

export async function renameChat(id, name) {
  const agent = await api.patch(id, { name });
  upsertAgent(agent);
}

export async function patchAgent(id, patch) {
  const before = agentById(id);
  // optimistic; a new pin is the newest, so it stands below the older pins right away (as the server will say)
  if (before) upsertAgent({ ...before, ...patch, ...('pinned' in patch ? { pinnedAt: patch.pinned ? before.pinnedAt || Date.now() : null } : {}) });
  try {
    const agent = await api.patch(id, patch);
    if (agent && agent.id) upsertAgent(agent);
  } catch (e) {
    if (patch.archived === true && e instanceof ApiError && e.status === 404 && e.code === 'not_found') {
      setState({ agents: state.agents.filter((a) => a.id !== id) });
      await updateAgentList(); // The same cleanup may have removed other chats from this window.
      return;
    }
    if (before) upsertAgent(before);
    errorToast(e, 'Update failed');
  }
}

// Move to Space: a chat from any folder into a Space, or 'auto' (back to the Space of its folder). Optimistic; the
// server then sets its project in the new Space (inferred from the files it touched).
export async function assignSpace(id, spaceId) {
  const before = agentById(id);
  if (!before) return;
  const target = spaceId === 'auto' ? before.folderSpaceId || before.spaceId : spaceId;
  if (target === before.spaceId) return;
  const manual = spaceId !== 'auto' && target !== before.folderSpaceId;
  upsertAgent({ ...before, spaceId: target, spaceSource: manual ? 'manual' : 'folder', projectId: null, projectSource: null });
  try {
    const agent = await api.patch(id, { spaceId });
    if (agent && agent.id) {
      upsertAgent(agent);
      if (agent.spaceId !== target) {
        toast({ kind: 'warn', title: 'The server kept the old Space', body: 'This Real server does not support moving chats between Spaces yet.' });
        return;
      }
    }
    const title = state.spaces.find((s) => s.id === target)?.title || target;
    toast({ kind: 'info', title: `${before.name} → ${title}`, body: manual ? `It still runs in ${shortPath(before.cwd)}` : '', timeout: 3000 });
  } catch (e) {
    upsertAgent(before);
    errorToast(e, 'Move failed');
  }
}

// Assign a chat to a project: a project id, null (General), or 'auto' (back to inference).
// Optimistic for explicit targets; 'auto' waits for the server's answer.
export async function assignProject(id, projectId) {
  const before = agentById(id);
  if (!before) return;
  const space = state.spaces.find((s) => s.id === before.spaceId);
  if (projectId !== 'auto') upsertAgent({ ...before, projectId, projectSource: 'manual' });
  try {
    const agent = await api.patch(id, { projectId });
    if (agent && agent.id) {
      upsertAgent(agent);
      if (projectId !== 'auto' && (agent.projectId ?? null) !== projectId) {
        toast({ kind: 'warn', title: 'The server kept the old project', body: 'This Real server does not support moving chats yet.' });
        return;
      }
    }
    const now = agentById(id);
    const where = projectId === 'auto' ? `automatic (${projectTitle(space, now?.projectId)})` : projectTitle(space, projectId);
    toast({ kind: 'info', title: `${before.name} → ${where}`, timeout: 3000 });
  } catch (e) {
    upsertAgent(before);
    errorToast(e, 'Move failed');
  }
}

// Type text into an agent through the server (resumes it when dormant); throws on failure.
export function deliverText(id, text, submit = true) {
  return withTrust(() => api.send(id, text, submit), agentById(id)?.spaceId, agentById(id)?.account);
}

export async function sendToAgent(id, text, { submit = true } = {}) {
  const a = agentById(id);
  try {
    await deliverText(id, text, submit);
    toast({ kind: 'success', title: `Sent to ${a?.name || id.slice(0, 8)}`, body: text, timeout: 4000 });
    return true;
  } catch (e) {
    errorToast(e, `Send to ${a?.name || 'agent'} failed`);
    return false;
  }
}

export async function windowAction(spaceId, action) {
  const sp = state.spaces.find((s) => s.id === spaceId);
  const label = { open: 'Open windows', close: 'Close windows', save: 'Save windows' }[action];
  try {
    const res = await api.windows(spaceId, action);
    toast({
      kind: res && res.ok === false ? 'error' : 'success',
      title: `${label}: ${sp?.title || spaceId}`,
      body: (res && res.output) || (res && res.ok ? 'Done' : ''),
      mono: true,
      timeout: 7000,
    });
    refreshSpaces();
  } catch (e) {
    errorToast(e, `${label} failed`);
  }
}

// Remote access by either way, the local network or Use from anywhere (the relay): 'on', 'off', or '?' before the
// server has said. In the relay web app `relay` is its own connection, without `devices`. On a server the network is
// always on (the only way in), so there it says whether the relay is.
export function remoteAccess(s = state) {
  const relayOn = !!s.relay?.enabled && Array.isArray(s.relay.devices);
  if ((hostCaps.lan && s.remote?.enabled) || relayOn) return 'on';
  return s.remote ? 'off' : '?';
}
export async function loadRemote() {
  try {
    setState({ remote: await api.remote() });
  } catch {
    setState({ remote: null });
  }
}
export async function setRemote(enabled) {
  try {
    setState({ remote: await api.setRemote(enabled) });
    toast({ kind: 'info', title: enabled ? 'Remote access on' : 'Remote access off' });
  } catch (e) {
    errorToast(e, 'Remote toggle failed');
  }
}

// ------------------------------------------------------------------ Accounts (one per Space and coding agent)

// Only servers that send Space.account know about accounts (older ones would answer 404).
export const accountsSupported = (s = state) => s.spaces.some((sp) => sp.account);

export async function loadAccounts() {
  if (!accountsSupported()) {
    if (state.accounts) setState({ accounts: null });
    return null;
  }
  try {
    const res = await api.accounts();
    const accounts = Array.isArray(res?.accounts) ? res.accounts : [];
    setState({ accounts });
    (res?.loginChanges || []).forEach(showLoginChange);
    return accounts;
  } catch {
    return state.accounts; // non-fatal: the chips still come from /api/spaces
  }
}
// A Claude account folder signed in to another login outside Real (e.g. /login in a chat): say so once per change, with
// the way back (Sign In Again for that folder) and Keep.
function showLoginChange(c) {
  if (!c?.id) return;
  const seen = ls.get('loginChangesShown', []);
  if (seen.includes(c.id)) return;
  ls.set('loginChangesShown', [...seen, c.id].slice(-50));
  const who = (w) => w?.orgName || w?.email || 'another login';
  const spaces = (c.spaces || []).map((id) => state.spaces.find((s) => s.id === id)?.title || id);
  toast({
    key: `login-change:${c.id}`,
    kind: 'warn',
    title: `${spaces.length ? spaces.join(', ') : c.label || 'An account'}: Claude account is now ${who(c.to)} (was ${who(c.from)})`,
    body: 'It was signed in again, e.g. with /login in a chat.',
    timeout: 0,
    actions: [
      { label: `Sign in to ${who(c.from)} again`, run: () => openSignIn(c.spaces?.[0] || null, c.accountId) },
      { label: 'Keep', run: () => api.keepLoginChange(c.id).catch((e) => errorToast(e, 'Could not keep the new login')) },
    ],
  });
}

export function refreshAccounts() {
  return Promise.all([refreshSpaces(), loadAccounts()]);
}

// An account by id: from GET /api/accounts, else from a Space that uses it.
export function accountById(id, s = state) {
  if (!id) return null;
  const fromSpace = (kind) => s.spaces.map((sp) => spaceAccount(sp, kind)).find((a) => a?.id === id);
  return s.accounts?.find((a) => a.id === id) || fromSpace('claude') || fromSpace('codex') || fromSpace('antigravity') || fromSpace('qwen') || fromSpace('kimi') || fromSpace('opencode') || fromSpace('orbit') || null;
}
export function accountNameOf(id, s = state) {
  const acc = accountById(id, s);
  return acc ? accountLabel(acc) : id === 'default' || id === 'codex' ? 'Default' : id;
}

export function openAccountDialog(spaceId = state.selectedSpaceId, agent = 'claude') {
  if (!spaceId) return;
  setState({ accountDialog: { spaceId, agent, nonce: Date.now() }, contextMenu: null, palette: null, quickPick: null });
  loadAccounts();
}
// What's New: the release notes of the update on offer (state.appUpdate.notes).
export function openWhatsNew() {
  holdIntros();
  if (state.appUpdate?.notes) setState({ whatsNew: true, contextMenu: null, palette: null, quickPick: null });
}
export function closeWhatsNew() {
  if (state.whatsNew) setState({ whatsNew: false });
}
export function closeAccountDialog() {
  if (state.accountDialog) setState({ accountDialog: null });
}
// Sign-in dialog for an account: a Space's (default: the one the Space uses now), any account by id (spaceId null,
// from Usage), or accountId 'new' to add an account (agent: the one to start with). resolve(signedIn) runs once when
// it closes.
export function openSignIn(spaceId, accountId, { resolve, agent } = {}) {
  const acc = accountId || state.spaces.find((s) => s.id === spaceId)?.account?.id;
  if (!acc) {
    resolve?.(false);
    return;
  }
  state.signIn?.resolve?.(false);
  setState({ signIn: { spaceId: spaceId || null, accountId: acc, agent: agent || null, resolve, nonce: Date.now() }, accountDialog: null, contextMenu: null, palette: null, quickPick: null });
}
// Add Account… starts sign-in without selecting a Space.
export function openAddAccount(agent = 'claude') {
  openSignIn(null, 'new', { agent });
}
export function closeSignIn(signedIn = false) {
  const si = state.signIn;
  if (!si) return;
  setState({ signIn: null });
  si.resolve?.(signedIn);
}

// PUT /api/spaces/:id/account; choice = 'default' | accountId | 'new' (a separate account for this Space), for one
// coding agent. A signed-out result goes straight to sign-in. Throws on failure (the dialog shows the error).
export async function setSpaceAccount(spaceId, choice, agent = 'claude') {
  const sp = state.spaces.find((s) => s.id === spaceId);
  const res = await api.setSpaceAccount(spaceId, choice, agent);
  const account = res?.account || null;
  if (account) {
    setState((s) => ({
      spaces: s.spaces.map((x) =>
        x.id === spaceId ? { ...x, ...(agent === 'claude' ? { account } : {}), accounts: { ...(x.accounts || {}), [agent]: account } } : x,
      ),
    }));
  }
  refreshAccounts();
  if (isSignedOut(account)) {
    openSignIn(spaceId, account.id);
  } else {
    closeAccountDialog();
    toast({ kind: 'info', title: `${sp?.title || spaceId} now uses ${accountLabel(account) || 'the new account'} for ${AGENT_SHORT[agent]}`, body: account ? accountWho(account) : '', timeout: 4000 });
  }
  return account;
}

// A sign-in finished: show the new state at once (GET /api/logins gives the account), then reload from the server.
export function accountSignedIn(accountId, account) {
  if (account && account.id === accountId) {
    const pick = ({ id, agent, configDir, label, loggedIn, email, orgName, plan, problem }) => ({ id, agent, configDir, label, loggedIn, email, orgName, plan, problem });
    const upd = (acc) => (acc?.id === accountId ? { ...acc, ...pick(account) } : acc);
    setState((s) => ({
      spaces: s.spaces.map((sp) => {
        const accounts = sp.accounts && Object.fromEntries(Object.entries(sp.accounts).map(([kind, a]) => [kind, upd(a)]));
        return sp.account?.id === accountId || accounts ? { ...sp, account: upd(sp.account), ...(accounts ? { accounts } : {}) } : sp;
      }),
      accounts: s.accounts ? s.accounts.map((a) => (a.id === accountId ? { ...a, ...account } : a)) : s.accounts,
    }));
  }
  return refreshAccounts();
}

export function getFixtures() {
  return isFixtures();
}
