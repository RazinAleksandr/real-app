import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { contactCommands } from '../feedback.js';
import { loadAbout } from '../report.js';
import Icon from '../icons.jsx';
import { api, RELAY_MODE } from '../api.js';
import {
  useApp, getState, setState, closePalette, openAgent, showSidebarView, toggleSplit, toggleSidebar,
  setRemote, setTheme, refresh, closeActiveTab, closeAllTabs, closeOtherTabs, newAgentHere, openNewForm, selectSpace, toggleCollapsed,
  agentById, rememberHistoryAgent, activeAgent, createAgent, newChatKind, sendToAgent, deliverText, toast, errorToast, visibleSpaces,
  openMapAt, openBoard, createBoard, syncTheme, openSettings, openUsage, openQuickPick, switchLayout, openSpaceBeside, spacesSideBySide, closeSpaceSide,
  openNewSpace, openSpaceSettings, openNewProject, removeSpace, openAddAccount, featureOn,
  openConnectServer,
  openConnectPhone,
  focusedSpaceId, activeTabKey, wallOf, wallPresets, fillWall, openWall, addToWall, loadWallLayout, toggleWallZoom, clearWall, nextNeedsInput,
} from '../state.js';
import { queueInput, peekSession, jumpToAgent } from '../terminals.js';
import { post, panelHooks, enterSpace, closeSpace, saveSpace, isBusyOp } from '../app.js';
import { bestScore, relTime, cx, MOD, CLOSE_ALL_KBD, WALL_KBD, isMac, shortPath, runsInOf, hasWindows, windowsSummary } from '../lib.js';
import { StatusDot, Spinner, Marked } from './common.jsx';
import { openJoinDialog, sharingOn } from '../share.js';
import { parseQuestion, answerQuestion } from '../questions.js';
import { Dialog } from './Overlays.jsx';
import { openArchive, openTidyReview } from '../tidy.js';
import { notePaletteResult, getTour, openedResult, useTourExample } from '../tour.js';

let opener = null; // where the keyboard was when the palette opened

export default function Palette() {
  const palette = useApp((s) => s.palette);
  const open = !!palette;
  useLayoutEffect(() => {
    if (open) opener = document.activeElement; // before the palette's input takes the focus
  }, [open]);
  if (!palette) return null;
  return <PaletteInner key={palette.nonce} initial={palette.text || ''} />;
}

// ---------------------------------------------------------------- palette panel page (/?palette=1)
// Orbit.app shows this page in a floating panel (⌥Space): only the palette card, on a transparent page.
// Enter hands the chat to the main window (openAgent with the text as a draft), Cmd+Enter sends it from here.

export function PalettePage() {
  const boot = useApp((s) => s.boot);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let lastShow = 0;
    let blurAt = 0;
    // shown again: fresh input, fresh data, the theme the main window may have changed
    const show = () => {
      if (Date.now() - lastShow < 300) return;
      lastShow = Date.now();
      setNonce((n) => n + 1);
      syncTheme();
      refresh().catch(() => {});
    };
    panelHooks.show = show;
    const onVisibility = () => document.visibilityState === 'visible' && show();
    const onBlur = () => {
      blurAt = Date.now();
    };
    const onFocus = () => {
      if (blurAt && Date.now() - blurAt > 300) show();
      else document.querySelector('.pal-input')?.focus();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      panelHooks.show = () => {};
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  // Hide the panel; in a browser (no bridge) start over instead.
  const done = () => {
    post('closePalette');
    setNonce((n) => n + 1);
  };
  return (
    <>
      {boot === 'ready' ? (
        <PaletteInner key={nonce} initial="" panel onDone={done} />
      ) : (
        <div className="palette panel" role="dialog" aria-label="Real palette">
          <div className="pal-input-row">
            <input className="pal-input" disabled placeholder="Connecting to Real…" />
          </div>
          <div className="pal-status">
            <Spinner size={10} />
          </div>
        </div>
      )}
      <Dialog />
    </>
  );
}

// The main window takes over: Orbit.app gets openAgent; a browser opens the main page with the agent.
function openInMain(agentId, draft, done, viewOnly = false) {
  const payload = { agentId };
  if (draft) payload.draft = draft;
  if (viewOnly) payload.viewOnly = true;
  if (post('openAgent', payload)) {
    done();
    return;
  }
  const q = new URLSearchParams();
  if (getState().fixtures) q.set('fixtures', '1');
  q.set('agent', agentId);
  if (draft) q.set('draft', draft);
  if (viewOnly) q.set('viewOnly', '1');
  location.assign(`${location.pathname}?${q}`);
}

// Commands that make sense outside the main window: enter or close a Space.
function panelCommands(s) {
  return visibleSpaces(s)
    .filter(hasWindows)
    .flatMap((sp) => [
      { id: `enter:${sp.id}`, label: `Enter ${sp.title}`, run: () => enterSpace(sp.id) },
      { id: `close:${sp.id}`, label: `Close ${sp.title}`, run: () => closeSpace(sp.id) },
      { id: `save:${sp.id}`, label: `Save ${sp.title} Windows`, run: () => saveSpace(sp.id) },
    ]);
}

// refocus: the keyboard goes back to where it was, at once, so the next key lands there (a command that opens a field
// takes it from there). When that was nowhere, or the command removed it: to the active chat's terminal.
export function close({ refocus = true } = {}) {
  closePalette();
  if (!refocus) return;
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  const a = activeAgent();
  if (!a) return;
  setTimeout(() => {
    const at = document.activeElement;
    if (!at || at === document.body) peekSession(a.id)?.focus();
  }, 0);
}

async function jump(agent, text) {
  close({ refocus: false });
  await jumpToAgent(agent.id, text);
}

async function send(agent, text) {
  close();
  await sendToAgent(agent.id, text, { submit: true });
}

// The router's "new chat", with the agent New Chat would start there.
const createTarget = ({ spaceId, projectId, name }, prompt) => createAgent({
  spaceId, projectId: projectId || null, name, prompt, agentKind: newChatKind(getState().spaces.find((s) => s.id === spaceId)),
});

async function createFrom(target, text, submit) {
  close({ refocus: !!submit });
  try {
    const a = await createTarget(target, submit ? text : undefined);
    if (!a || !a.id) return;
    if (submit) {
      toast({ kind: 'success', title: `Created ${a.name}`, body: text, actions: [{ label: 'Open', run: () => openAgent(a.id) }] });
    } else {
      if (text) queueInput(a.id, text);
      openAgent(a.id);
    }
  } catch (e) {
    errorToast(e, `Could not create ${target.name}`);
  }
}

function buildCommands(s) {
  const sp = s.spaces.find((x) => x.id === s.selectedSpaceId);
  const cmds = [
    { id: 'new-agent', label: 'New Chat in Current Project', kbd: `${MOD}N`, run: newAgentHere },
    { id: 'new-space', label: 'Spaces: New Space…', run: () => openNewSpace() },
    { id: 'map', label: 'Open Map', kbd: `${MOD}G`, run: () => openMapAt() },
    { id: 'board', label: 'Open Board', run: () => openBoard() },
    { id: 'board-new', label: 'Boards: New Board', run: () => createBoard({ title: 'Untitled board', spaceId: sp && !sp.virtual ? sp.id : null }).catch((e) => errorToast(e, 'Could not make a board')) },
    { id: 'inbox', label: 'Show Inbox', kbd: `${MOD}I`, run: () => showSidebarView('inbox', { toggle: false }) },
    { id: 'split', label: 'Move Tab to Other Group', kbd: `${MOD}\\`, run: toggleSplit },
    { id: 'close', label: 'Close Tab', kbd: `${MOD}W`, run: closeActiveTab },
    { id: 'close-others', label: 'Close Other Tabs', run: () => { const st = getState(); const g = st.groups[st.activeGroup]; if (g?.active) closeOtherTabs(st.activeGroup, g.active); } },
    { id: 'close-all', label: 'Close All Tabs', kbd: CLOSE_ALL_KBD, run: () => closeAllTabs() },
    { id: 'sidebar', label: 'Toggle Sidebar', kbd: `${MOD}B`, run: toggleSidebar },
    // a narrow window has no room for the other one
    !s.narrow && !s.isMobile && { id: 'layout', label: s.simple ? 'Switch to Desktop Layout' : 'Switch to Mobile Layout', run: switchLayout },
  ].filter(Boolean);
  if (!RELAY_MODE) cmds.splice(2, 0, { id: 'connect-server', label: 'Computers: Add Computer…', run: () => openConnectServer() }, { id: 'connect-phone', label: 'Computers: Connect Phone…', also: ['Connect iPhone…', 'Connect Android…'], run: () => openConnectPhone() }, ...(sharingOn() ? [{ id: 'open-invitation', label: 'People: Open Invitation…', run: () => openJoinDialog() }] : []));
  // Two Spaces side by side (⌥-click a Space in the left bar).
  const beside = spacesSideBySide(s);
  const others = visibleSpaces(s).filter((x) => !(beside || [s.selectedSpaceId]).includes(x.id));
  if (others.length && !s.isMobile) {
    cmds.push({
      id: 'space-beside',
      label: beside ? 'Spaces: Replace the Other Side…' : 'Spaces: Open a Space Beside…',
      run: () => openQuickPick({
        title: beside ? 'Show beside the focused Space' : 'Open beside the current Space',
        placeholder: 'Space',
        items: others.map((x) => ({ id: x.id, label: x.title })),
        onPick: (item) => {
          const st = getState();
          const pair = spacesSideBySide(st);
          if (pair) openSpaceBeside(pair[1 - st.activeGroup]); // close the other side, then open the pick beside
          openSpaceBeside(item.id);
        },
      }),
    });
  }
  if (beside) cmds.push({ id: 'space-one', label: 'Spaces: Show One Space', run: () => { const st = getState(); closeSpaceSide(1 - st.activeGroup); } });
  if (sp) cmds.push({ id: 'map-space', label: `Map: Zoom to ${sp.title}`, run: () => openMapAt(sp.id) });
  // The Wall of the focused screen's Space (Wall.jsx): open it, fill it, a saved layout, zoom.
  const wallSpace = focusedSpaceId(s);
  if (wallSpace && !s.isMobile) {
    cmds.push(
      { id: 'wall', label: 'Open Wall', kbd: WALL_KBD.open, run: () => openWall() },
      { id: 'next-needs', label: 'Go to the Next Chat That Needs Input', kbd: WALL_KBD.next, run: nextNeedsInput },
      ...wallPresets(wallSpace, s)
        .filter((p) => p.ids.length)
        .map((p) => ({ id: `wall-${p.id}`, label: `Wall: ${p.label} (${p.ids.length})`, run: () => fillWall(wallSpace, p.id) })),
      ...s.wallLayouts.map((l) => ({ id: `wall-layout-${l.name}`, label: `Wall: Open Layout ${l.name}`, run: () => loadWallLayout(wallSpace, l.name) })),
    );
    if (activeTabKey(s) === 'wall' && wallOf(wallSpace, s).tiles.length) {
      cmds.push(
        { id: 'wall-zoom', label: 'Wall: Zoom the Focused Chat', kbd: WALL_KBD.zoom, run: () => toggleWallZoom(wallSpace) },
        { id: 'wall-clear', label: 'Wall: Clear', run: () => clearWall(wallSpace) },
      );
    }
  }
  if (sp && !sp.virtual && sp.root) {
    cmds.push(
      { id: 'new-project', label: `Projects: New Project in ${sp.title}…`, run: () => openNewProject(sp.id) },
      { id: 'space-settings', label: `Spaces: ${sp.title} Settings…`, run: () => openSpaceSettings(sp.id) },
      { id: 'remove-space', label: `Spaces: Remove ${sp.title}…`, run: () => removeSpace(sp.id) },
    );
  }
  if (hasWindows(sp)) {
    cmds.push(
      { id: 'w-enter', label: `Space: Enter ${sp.title}`, run: () => enterSpace(sp.id) },
      { id: 'w-close', label: `Space: Close ${sp.title}`, run: () => closeSpace(sp.id) },
      { id: 'w-save', label: `Space: Save ${sp.title} Windows`, run: () => saveSpace(sp.id) },
    );
  }
  cmds.push(
    { id: 'remote', label: s.remote?.enabled ? 'Remote: Turn Off' : 'Remote: Turn On', run: () => setRemote(!s.remote?.enabled) },
    { id: 'remote-p', label: 'Remote: Show Panel', run: () => showSidebarView('remote', { toggle: false }) },
    { id: 'theme-d', label: 'Theme: Dark', run: () => setTheme('dark') },
    { id: 'theme-l', label: 'Theme: Light (Solarized)', run: () => setTheme('light') },
    { id: 'theme-s', label: 'Theme: Follow System', run: () => setTheme('system') },
    { id: 'settings', label: 'Open Settings', kbd: `${MOD},`, run: () => openSettings() },
    { id: 'tidy', label: 'Tidy Up Chats…', run: () => openTidyReview() },
    { id: 'archive', label: 'Open Archive', run: () => openArchive() },
    { id: 'usage', label: 'Open Usage (Limits and Cost)', run: () => openUsage() },
    { id: 'add-account', label: 'Add Account… (Claude, Codex or Antigravity)', run: () => openAddAccount('claude') },
    ...contactCommands(),
    { id: 'refresh', label: 'Reload Chats', run: () => refresh().catch((e) => errorToast(e)) },
  );
  return cmds;
}

let routeCache = new Map();

// Does a row's name have every word that is typed?
function isNamed(item, words) {
  const name = (item?.cmd?.label || item?.project?.title || item?.space?.title || item?.agent?.name || '').toLowerCase();
  return words.length > 0 && words.every((w) => name.includes(w.toLowerCase()));
}

// By its name, or by another word for it (`also`).
const commandScore = (query, c) => bestScore(query, [c.label, ...(c.also || [])]);

// The whole name of a command, its "…" or not.
const isWholeName = (query, label) => label.toLowerCase().replace(/…$/, '') === query.toLowerCase().replace(/(…|\.{3})$/, '');

function PaletteInner({ initial, panel = false, onDone }) {
  const [text, setText] = useState(initial);
  useTourExample('palette', setText);
  useEffect(() => { if (!panel) loadAbout(); }, [panel]); // for Report a Problem
  const [picked, setPicked] = useState(null); // the row chosen with the keys or the mouse, until you type on
  const first = useRef({}); // the first row found by its name when this was typed: { query, item }
  const [found, setFound] = useState(null); // the chat search's answer: { key, text, results, indexing, error }
  const [route, setRoute] = useState({ status: 'idle' });
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState(null); // panel: { kind: busy|ok|error, text }
  const pendingAct = useRef(null);
  const seq = useRef(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const spaceId = useApp((s) => s.selectedSpaceId);
  const remote = useApp((s) => s.remote);
  // On hold: the chat search runs only with config.json "features": {"sessionSearch": true}; off, names only.
  const searchOn = useApp((s) => featureOn('sessionSearch', s));

  const trimmed = text.trim();
  const isCommand = trimmed.startsWith('>');
  const query = isCommand ? trimmed.slice(1).trim() : trimmed;
  const words = query.split(/\s+/).filter(Boolean);
  const commandsNow = () => (panel ? panelCommands(getState()) : buildCommands({ ...getState(), remote }));
  // a command's whole name is that command, however many words it has: it comes first and nothing is routed
  const exact = !isCommand && !!query && commandsNow().some((c) => isWholeName(query, c.label));
  // "who needs me?", "what was done today?", "open the last chat about X": answered here, never routed
  const question = useMemo(() => (isCommand || exact ? null : parseQuestion(query, { history: searchOn })), [isCommand, exact, query, searchOn]);
  const routeEligible = !isCommand && !exact && !question && (words.length >= 3 || query.length >= 24);
  const routeKey = `${spaceId}|${query}`;
  // Whatever is typed searches chat names and conversations ("the last chat about X" too, newest first); the last
  // word counts as a prefix until a space follows it.
  const about = question?.kind === 'about';
  const searchText = isCommand || (question && !about) ? '' : about ? question.topic : query;
  const searchLatest = !!(about && question.latest);
  const searchPrefix = !about && !/\s$/.test(text);
  const searchKey = searchOn && searchText ? `${showOther ? 1 : 0}${searchLatest ? 1 : 0}${searchPrefix ? 1 : 0}|${searchText}` : '';

  useEffect(() => {
    inputRef.current?.focus();
    const len = inputRef.current?.value.length || 0;
    inputRef.current?.setSelectionRange(len, len);
  }, []);

  // Opening the palette brings the search index up to date, so the first search finds it ready.
  useEffect(() => {
    if (searchOn) api.searchChats({ q: '' }).catch(() => {});
  }, [searchOn]);

  useEffect(() => {
    if (!searchKey) return undefined;
    let current = true;
    let timer;
    const ask = async () => {
      try {
        const r = await api.searchChats({ q: searchText, latest: searchLatest, includeOther: showOther, prefix: searchPrefix });
        if (!current) return;
        setFound({ key: searchKey, text: searchText, results: r.results || [], indexing: r.indexing || null });
        if (r.indexing) timer = setTimeout(ask, 700); // the first pass still reads older chats: ask again
      } catch (e) {
        if (current) setFound({ key: searchKey, text: searchText, results: [], indexing: null, error: e.message });
      }
    };
    timer = setTimeout(ask, 60);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [searchKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Debounced routing for free text.
  useEffect(() => {
    if (!routeEligible) {
      setRoute({ status: 'idle' });
      return undefined;
    }
    if (routeCache.has(routeKey)) {
      setRoute({ status: 'done', key: routeKey, result: routeCache.get(routeKey) });
      return undefined;
    }
    setRoute((r) => ({ status: 'loading', key: routeKey, result: null, prev: r.result || r.prev || null }));
    const my = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const a = activeAgent();
        const result = await api.route({ text: query, spaceId, agentId: a ? a.id : undefined });
        if (routeCache.size > 50) routeCache = new Map();
        routeCache.set(routeKey, result);
        if (my === seq.current) setRoute({ status: 'done', key: routeKey, result });
      } catch (e) {
        if (my === seq.current) setRoute({ status: 'error', key: routeKey, error: e.message });
      }
    }, 450);
    return () => clearTimeout(t);
  }, [routeKey, routeEligible, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Chats found by what was said in them come a moment after the rest and stand above it. Enter still runs the row that
  // was selected: the one you chose, or the first one found by its name when that has what is typed. One that only
  // resembles it (letters in order) gives way to the best answer.
  const keptRow = () => {
    if (picked) return picked;
    return !routeEligible && first.current.query === query && isNamed(first.current.item, words) ? first.current.item : null;
  };
  const held = keptRow();

  const sections = useMemo(() => {
    const st = getState();
    const out = [];
    const spaceTitle = (id) => spaces.find((s) => s.id === id)?.title || id;
    const visibleIds = new Set(visibleSpaces({ spaces, settings: { showOther } }).map((s) => s.id));
    const live = agents.filter((a) => visibleIds.has(a.spaceId));
    // The search's answer for what is typed; while the next one comes, the last one if this text goes on from it.
    const hits = found?.key === searchKey ? found : null;
    const shown = hits || (found && searchText.startsWith(found.text) && !found.error ? found : null);
    const indexing = hits?.indexing;
    const searchHint = indexing ? `Indexing older chats… ${indexing.total ? Math.floor((100 * indexing.done) / indexing.total) : 0}%` : null;
    const foundItems = (src) =>
      (src?.results || []).map((r) => {
        const a = agentById(r.agent.id, st) || r.agent; // the live record has the current status
        return { type: 'agent', agent: a, key: `a:${a.id}`, sub: spaceTitle(a.spaceId), nameRanges: r.nameRanges, snippet: r.snippet, found: true };
      });

    if (question) {
      const ans = about && searchOn
        ? {
            title: question.latest ? `Last chat about “${question.topic}”` : `Chats about “${question.topic}”`,
            items: foundItems(shown),
            empty: hits ? hits.error || `No chat mentions “${question.topic}”.` : 'Searching chats…',
          }
        : answerQuestion(question, live, { spaceTitle });
      out.push({
        title: ans.title,
        empty: ans.empty,
        answer: true,
        loading: about && searchOn && !hits,
        hint: about ? searchHint : null,
        items: about && searchOn ? ans.items : ans.items.map(({ agent: a, detail }) => ({ type: 'agent', agent: a, key: `q:${a.id}`, sub: spaceTitle(a.spaceId), detail })),
      });
      return out;
    }

    if (routeEligible) {
      const items = [];
      const result = route.status === 'done' ? route.result : null;
      const resolve = (target) => {
        if (!target) return null;
        if (target.kind === 'agent') {
          const a = agentById(target.id, st);
          return a ? { type: 'route', agent: a } : null;
        }
        if (target.kind === 'new') return { type: 'route-new', target };
        return null;
      };
      const top = result ? resolve(result.target) : null;
      if (top) {
        items.push({ ...top, rank: 0, key: 'r0', confidence: result?.confidence, reason: result?.reason });
      } else if (route.status === 'loading') {
        items.push({ type: 'route-pending', key: 'rp' });
      }
      const seen = new Set(top && top.agent ? [top.agent.id] : []);
      if (result) {
        (result.alternatives || [])
          .map((id) => agentById(id, st))
          .filter((a) => a && !seen.has(a.id) && (seen.add(a.id), true))
          .slice(0, 3)
          .forEach((a, i) => items.push({ type: 'route', agent: a, rank: i + 1, key: `r${i + 1}` }));
      }
      if (route.status === 'error') items.push({ type: 'route-error', key: 're', error: route.error });
      out.push({ title: 'Send to', loading: route.status === 'loading', items });
    }

    const spaceItems = (list) => list.map((sp) => ({ type: 'space', space: sp, key: `s:${sp.id}` }));

    if (isCommand) {
      const cmds = commandsNow()
        .map((c) => ({ c, s: query ? commandScore(query, c) : 0 }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s)
        .map(({ c }) => ({ type: 'command', cmd: c, key: `c:${c.id}` }));
      out.push({ title: 'Commands', items: cmds });
      return out;
    }

    if (!query) {
      const recent = [...live]
        .filter((a) => !a.archived)
        .sort((a, b) => (b.status === 'needs_input') - (a.status === 'needs_input') || (b.lastActive || 0) - (a.lastActive || 0))
        .slice(0, panel ? 6 : 8)
        .map((a) => ({ type: 'agent', agent: a, key: `a:${a.id}`, sub: spaceTitle(a.spaceId) }));
      out.push({ title: 'Recent chats', items: recent });
      if (panel) {
        out.push({ title: 'Spaces', hint: 'Enter opens its desktop', items: spaceItems(spaces.filter((sp) => visibleIds.has(sp.id) && hasWindows(sp))) });
        return out;
      }
      out.push({
        title: 'Commands',
        hint: 'type > for all',
        items: buildCommands({ ...st, remote })
          .slice(0, 5)
          .map((c) => ({ type: 'command', cmd: c, key: `c:${c.id}` })),
      });
      return out;
    }

    // One list of chats: the search's (names and conversations, each with the passage that matched), then names that
    // only match loosely (letters in order). Before the first answer, the names alone: instant.
    const byName = live
      .map((a) => ({ a, s: bestScore(query, [a.name, `${a.projectId || ''} ${a.name}`, spaceTitle(a.spaceId)]) }))
      .filter((x) => x.s >= 0)
      .sort((x, y) => y.s - x.s || (y.a.lastActive || 0) - (x.a.lastActive || 0))
      .map(({ a }) => ({ type: 'agent', agent: a, key: `a:${a.id}`, sub: spaceTitle(a.spaceId) }));
    const seen = new Set();
    const most = routeEligible ? 5 : 8;
    const named = new Set(byName.map((item) => item.agent.id));
    const ag = [...(shown ? foundItems(shown) : []).map((item) => ({ ...item, said: !named.has(item.agent.id) })), ...byName]
      .filter((item) => !seen.has(item.agent.id) && seen.add(item.agent.id))
      .slice(0, most);
    if (held?.type === 'agent' && !ag.some((item) => item.key === held.key)) ag.splice(most - 1, 1, held); // it keeps its row
    const waiting = searchOn && !hits;
    if (ag.length || waiting) out.push({ title: 'Chats', items: ag, loading: waiting, hint: searchHint, empty: 'Searching chats…' });

    const projects = [];
    for (const sp of spaces) {
      if (!visibleIds.has(sp.id)) continue;
      for (const p of sp.projects) {
        const s = bestScore(query, [p.title, p.id]);
        if (s >= 0) projects.push({ s, sp, p });
      }
    }
    projects.sort((a, b) => b.s - a.s);
    if (projects.length && !routeEligible && !panel)
      out.push({
        title: 'Projects',
        items: projects.slice(0, 5).map(({ sp, p }) => ({ type: 'project', space: sp, project: p, key: `p:${sp.id}/${p.id}` })),
      });

    const sps = spaces
      .filter((sp) => visibleIds.has(sp.id) && (!panel || hasWindows(sp)))
      .map((sp) => ({ sp, s: bestScore(query, [sp.title, sp.id]) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s);
    if (sps.length && !routeEligible) out.push({ title: 'Spaces', items: spaceItems(sps.slice(0, 3).map(({ sp }) => sp)) });

    const cmds = commandsNow()
      .map((c) => ({ c, s: commandScore(query, c) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => isWholeName(query, b.c.label) - isWholeName(query, a.c.label) || b.s - a.s)
      .slice(0, routeEligible ? 2 : 4)
      .map(({ c }) => ({ type: 'command', cmd: c, key: `c:${c.id}` }));
    if (cmds.length) out[exact ? 'unshift' : 'push']({ title: 'Commands', items: cmds });
    return out;
  }, [agents, spaces, showOther, route, routeEligible, isCommand, exact, query, question, spaceId, remote, panel, found, searchKey, searchOn, held]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  if (first.current.query !== query) first.current = { query, item: flat.find((item) => !item.said) };
  const kept = keptRow();
  const selIndex = kept ? Math.max(0, flat.findIndex((item) => item.key === kept.key)) : 0;
  const pick = (item) => item && item.key !== picked?.key && setPicked(item);

  useEffect(() => {
    const el = listRef.current?.querySelector('.pal-item.sel');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [selIndex]);

  // Panel: the main window does the work (openAgent), or the panel sends and says so inline, then hides.
  const finish = (st, ms = 900) => {
    setStatus(st);
    setTimeout(() => onDone(), ms);
  };
  const panelSend = async (agent, t) => {
    setStatus({ kind: 'busy', text: `Sending to ${agent.name}…` });
    try {
      await deliverText(agent.id, t, true);
      finish({ kind: 'ok', text: `Sent to ${agent.name} ✓` });
    } catch (e) {
      if (!e.cancelled) setStatus({ kind: 'error', text: `Send to ${agent.name} failed: ${e.message}` });
      else setStatus(null);
    }
  };
  const panelCreate = async (target, t, submit) => {
    setStatus({ kind: 'busy', text: `Creating ${target.name}…` });
    try {
      const a = await createTarget(target, submit ? t : undefined);
      if (!a || !a.id) throw new Error('the server returned no agent');
      if (submit) finish({ kind: 'ok', text: `Created ${a.name} and sent the request ✓` });
      else openInMain(a.id, t, onDone);
    } catch (e) {
      if (!e.cancelled) setStatus({ kind: 'error', text: `Could not create ${target.name}: ${e.message}` });
      else setStatus(null);
    }
  };
  const activatePanel = (item, how) => {
    if (status?.kind === 'busy') return;
    switch (item.type) {
      case 'route':
        if (item.rank > 0) api.feedback(query, item.agent.id).catch(() => {});
        if (how === 'send') panelSend(item.agent, query);
        else openInMain(item.agent.id, query, onDone);
        return;
      case 'route-new':
        panelCreate(item.target, query, how === 'send');
        return;
      case 'agent':
        if (query) notePaletteResult(item.agent.id);
        openInMain(item.agent.id, '', onDone, !!item.found); // a found chat opens to be read, not typed into
        return;
      case 'space':
        enterSpace(item.space.id);
        onDone();
        return;
      case 'command':
        item.cmd.run();
        onDone();
        return;
      default:
    }
  };

  const activate = (item, how) => {
    if (!item) return;
    const st = getState();
    if (panel && !['route-pending', 'route-error'].includes(item.type)) {
      activatePanel(item, how);
      return;
    }
    switch (item.type) {
      case 'route':
        if (item.rank > 0) api.feedback(query, item.agent.id).catch(() => {});
        if (how === 'send') send(item.agent, query);
        else jump(item.agent, query);
        return;
      case 'route-new':
        createFrom(item.target, query, how === 'send');
        return;
      case 'route-pending':
        pendingAct.current = how;
        return;
      case 'route-error':
        routeCache.delete(routeKey);
        setRetry((r) => r + 1);
        return;
      case 'agent':
        if (!agentById(item.agent.id)) rememberHistoryAgent(item.agent); // an older chat, outside the chat list
        close({ refocus: false });
        if (how === 'wall') addToWall([item.agent.id]);
        else {
          openAgent(item.agent.id, { side: how === 'send' });
          if (query) openedResult(item.agent.id, agentById(getTour().previewId));
        }
        return;
      case 'project':
        close();
        selectSpace(item.space.id);
        setState({ lastProject: { spaceId: item.space.id, projectId: item.project.id } });
        toggleCollapsed(`p:${item.space.id}/${item.project.id}`, false);
        if (how === 'send') openNewForm({ spaceId: item.space.id, projectId: item.project.id });
        return;
      case 'space':
        close();
        selectSpace(item.space.id);
        return;
      case 'command':
        close();
        item.cmd.run(st);
        return;
      default:
    }
  };

  // When the user pressed Enter while routing was still in flight, act on the result as soon as it lands.
  useEffect(() => {
    if (pendingAct.current && route.status === 'done') {
      const how = pendingAct.current;
      pendingAct.current = null;
      const top = flat.find((i) => i.type === 'route' || i.type === 'route-new');
      if (top) activate(top, how);
    } else if (pendingAct.current && route.status === 'error') {
      pendingAct.current = null;
    }
  }, [route, flat]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKey = (e) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (panel) onDone();
      else close();
    } else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
      e.preventDefault();
      pick(flat[(selIndex + 1) % flat.length]);
    } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
      e.preventDefault();
      pick(flat[(selIndex - 1 + flat.length) % flat.length]);
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      activate(flat[selIndex], e.altKey && !panel && flat[selIndex]?.type === 'agent' ? 'wall' : mod ? 'send' : 'jump');
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  };

  let idx = -1;
  const sel0 = flat[selIndex];
  const card = (
    <div className={cx('palette', panel && 'panel')} role="dialog" aria-label={panel ? 'Real palette' : 'Command palette'}>
      <div className="pal-input-row">
        <input
          ref={inputRef}
          className="pal-input"
          value={text}
          placeholder={
            panel
              ? 'Search chats, type a request to route it, or ask “who needs me?”'
              : 'Search chats, type a request to route it, or ask “who needs me?” ( > for commands)'
          }
          onChange={(e) => {
            setText(e.target.value);
            setPicked(null);
            if (status && status.kind !== 'busy') setStatus(null);
          }}
          onKeyDown={onKey}
          spellCheck={false}
          autoComplete="off"
        />
      </div>
      {panel && status && (
        <div className={cx('pal-status', `pal-status-${status.kind}`)} role="status">
          {status.kind === 'busy' && <Spinner size={10} />}
          <span>{status.text}</span>
        </div>
      )}
      <div className="pal-list" ref={listRef}>
        {sections.map((sec) => (
          <div key={sec.title} className={cx('pal-section', sec.answer && 'pal-answer')}>
            <div className="pal-section-title">
              <span>{sec.title}</span>
              {sec.loading && <Spinner size={10} />}
              {sec.hint && <span className="muted">{sec.hint}</span>}
            </div>
            {sec.items.map((item) => {
              idx++;
              const i = idx;
              return (
                <PaletteItem
                  key={item.key}
                  item={item}
                  selected={i === selIndex}
                  spaces={spaces}
                  onHover={() => pick(item)}
                  onClick={(e) => activate(item, (isMac ? e.metaKey : e.ctrlKey) ? 'send' : 'jump')}
                />
              );
            })}
            {!sec.items.length && <div className="pal-empty muted">{sec.loading ? 'Routing…' : sec.empty || 'No suggestions'}</div>}
          </div>
        ))}
        {!flat.length && !sections.length && <div className="pal-empty muted">No matches. Type a longer request to route it to a chat.</div>}
      </div>
      <div className="pal-footer muted">
        {sel0 && (sel0.type === 'route' || sel0.type === 'route-new' || sel0.type === 'route-pending') ? (
          <>
            <span>
              <kbd>⏎</kbd> {panel ? 'open in Real and type' : 'jump and type'}
            </span>
            <span>
              <kbd>{MOD.replace('+', '')}⏎</kbd> send in background
            </span>
          </>
        ) : sel0 && sel0.type === 'agent' ? (
          <>
            <span>
              <kbd>⏎</kbd> {panel ? 'open in Real' : 'open'}
            </span>
            {!panel && (
              <span>
                <kbd>{MOD.replace('+', '')}⏎</kbd> open to the side
              </span>
            )}
            {!panel && (
              <span>
                <kbd>{WALL_KBD.add}</kbd> add to Wall
              </span>
            )}
          </>
        ) : sel0 && sel0.type === 'space' && panel ? (
          <span>
            <kbd>⏎</kbd> enter Space
          </span>
        ) : (
          <span>
            <kbd>⏎</kbd> run
          </span>
        )}
        <span>
          <kbd>↑↓</kbd> select
        </span>
        <span>
          <kbd>esc</kbd> close
        </span>
        {!(panel && sel0 && sel0.type.startsWith('route')) && <span className="pal-footer-right">routes to the chat that has the context</span>}
      </div>
    </div>
  );
  if (panel) return card;
  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault(); // the click itself would take the focus away again
        close();
      }}
    >
      {card}
    </div>
  );
}

function PaletteItem({ item, selected, spaces, onHover, onClick }) {
  const spaceTitle = (id) => spaces.find((s) => s.id === id)?.title || id;
  const common = {
    'data-agent': item.type === 'agent' ? item.agent.id : undefined,
    className: cx('pal-item', selected && 'sel', item.type.startsWith('route') && 'route', item.rank === 0 && 'top'),
    onMouseMove: onHover,
    onMouseDown: (e) => e.preventDefault(),
    onClick,
  };
  if (item.type === 'route') {
    const a = item.agent;
    return (
      <div {...common}>
        <div className="pal-line">
          <StatusDot agent={a} />
          <span className="pal-label">{a.name}</span>
          {a.projectId && runsInOf(a) === 'root' && (
            <span className="pal-root muted" title="Runs in the Space root">
              <Icon name="home" size={11} />
            </span>
          )}
          <span className="pal-sub muted">
            {spaceTitle(a.spaceId)}
            {a.projectId ? ` / ${a.projectId}` : ''}
          </span>
          <span className="pal-right">
            {item.rank === 0 && item.confidence != null && <span className="conf">{Math.round(item.confidence * 100)}%</span>}
            {item.rank === 0 ? <span className="tag tag-accent">top</span> : <span className="muted small">alternative</span>}
          </span>
        </div>
        {item.rank === 0 && item.reason && <div className="pal-reason muted">{item.reason}</div>}
        {item.rank === 0 && !a.attachable && (
          <div className="pal-reason muted">{a.status === 'live_elsewhere' ? 'Runs in another terminal: opens its tab, Move here to type.' : 'Dormant: will be resumed first.'}</div>
        )}
      </div>
    );
  }
  if (item.type === 'route-new') {
    const t = item.target;
    return (
      <div {...common}>
        <div className="pal-line">
          <Icon name="plus" size={14} />
          <span className="pal-label">
            New chat <b>{t.name}</b>
          </span>
          <span className="pal-sub muted">
            {spaceTitle(t.spaceId)}
            {t.projectId ? ` / ${t.projectId}` : ''}
          </span>
          <span className="pal-right">
            {item.confidence != null && <span className="conf">{Math.round(item.confidence * 100)}%</span>}
            <span className="tag tag-accent">top</span>
          </span>
        </div>
        {item.reason && <div className="pal-reason muted">{item.reason}</div>}
      </div>
    );
  }
  if (item.type === 'route-pending')
    return (
      <div {...common}>
        <div className="pal-line">
          <Spinner size={11} />
          <span className="pal-label muted">Finding the best chat…</span>
        </div>
      </div>
    );
  if (item.type === 'route-error')
    return (
      <div {...common}>
        <div className="pal-line">
          <span className="pal-label">Routing failed: {item.error}</span>
          <span className="pal-right muted small">Enter to retry</span>
        </div>
      </div>
    );
  if (item.type === 'agent') {
    const a = item.agent;
    const snip = item.snippet;
    return (
      <div {...common}>
        <div className="pal-line">
          <StatusDot agent={a} />
          <span className="pal-label">
            <Marked text={a.name} ranges={item.nameRanges} />
          </span>
          <span className="pal-sub muted">
            {item.sub}
            {a.projectId ? ` / ${a.projectId}` : ''}
          </span>
          <span className="pal-right muted small">
            {a.archived && <span className="tag">Archived</span>}
            {relTime(a.lastActive)}
          </span>
        </div>
        {snip ? (
          <div className="pal-reason pal-snippet muted" title={snip.text}>
            {snip.role === 'user' && <span className="pal-who">You: </span>}
            <Marked text={snip.text} ranges={snip.ranges} />
          </div>
        ) : (
          item.detail && <div className="pal-reason muted">{item.detail}</div>
        )}
      </div>
    );
  }
  if (item.type === 'project')
    return (
      <div {...common}>
        <div className="pal-line">
          <Icon name="folder" size={14} />
          <span className="pal-label">{item.project.title}</span>
          <span className="pal-sub muted">
            {item.space.title} · {shortPath(item.project.path)}
          </span>
          <span className="pal-right muted small">{item.project.agentCount || 0} chats</span>
        </div>
      </div>
    );
  if (item.type === 'space') return <SpaceItem item={item} common={common} />;
  if (item.type === 'command')
    return (
      <div {...common}>
        <div className="pal-line">
          <Icon name="terminal" size={14} />
          <span className="pal-label">{item.cmd.label}</span>
          {item.cmd.kbd && <span className="pal-right muted small">{item.cmd.kbd}</span>}
        </div>
      </div>
    );
  return null;
}

function SpaceItem({ item, common }) {
  const sp = item.space;
  const op = useApp((s) => s.spaceOps[sp.id]);
  const busy = isBusyOp(op);
  return (
    <div {...common}>
      <div className="pal-line">
        <Icon name="home" size={14} />
        <span className="pal-label">{sp.title}</span>
        <span className="pal-sub muted">Space · {shortPath(sp.root)}</span>
        {hasWindows(sp) && (
          <span className="pal-right muted small">
            {busy ? (
              <>
                <Spinner size={9} /> {op.phase === 'entering' ? 'Entering…' : 'Closing…'}
              </>
            ) : (
              windowsSummary(sp)
            )}
          </span>
        )}
      </div>
    </div>
  );
}
