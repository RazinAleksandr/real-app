// The page in a phone's browser (SPEC.md "Phone navigation"), laid out as the iPhone app: a tab bar at the
// bottom (Spaces, AJournal, Map, Search), large titles that shrink into the bar as the list scrolls, round toolbar
// buttons, inset grouped lists. Spaces → a Space (Now, Active, Older, General) → a project → a chat; Back returns
// the way you came. The data rules are the iPhone app's (lib.js spaceRows, sortChats, splitOlder).
import { MessagePreview } from './Markdown.jsx';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { openShared, sharedMenuItems } from '../share.js';
import { MobileShared, sharedDot } from './Share.jsx';
import {
  useApp, setState, getState, counts, agentById, openContextMenu, visibleSpaces, toast, errorToast,
  setJournalAt, openAgent, openNewForm, openSpaceSettings, branchedFrom, projectSortMenu, openMapAt, isDue, reminderNotes, openNote,
  mobileChatId, setChatMode, activeTabKey, openNewSpace, closeNewProject, noteOpened,
  machineFor, machineLine, toggleProactivePanel, proactiveMarked, paintBar,
} from '../state.js';
import { api, RELAY_MODE } from '../api.js';
import { FEEDBACK_LABEL, canSendFeedback, openFeedback } from '../feedback.js';
import { openAboutReal } from './AboutReal.jsx';
import { askToSend } from '../consent.js';
import { windowOpen } from '../focus.js';
import { pushStatus, enablePush, disablePush, renewPush } from '../push.js';
import { getSession } from '../terminals.js';
import {
  relTime, STATUS_LABEL, cx, shortPath, initials, runsInOf, rootLabel, projectTitle, sortChats, splitOlder, sortProjects, liveGroup, store,
  spaceRows, spaceAccent, matchChat, hasWindows, IN_DEMO, agentKindOf, AGENT_SHORT,
} from '../lib.js';
import { isBusyOp } from '../app.js';
import { agentMenuItems, spaceMenuItems, openNewSpaceMenu, copy } from '../menus.js';
import { StatusDot, useNow, Spinner } from './common.jsx';
import { AgentView } from './Editor.jsx';
import { ChatView, useChat, viaLabel, KEYS, readDraft, saveDraft } from './Chat.jsx';
import { NoteSheet, noteMenuItems, placeParts, summaryOf, whenLabel } from './Journal.jsx';
import { useStableGroups, useFlip } from './stable.js';
import { SpaceWindows, WindowRows } from './Sidebar.jsx';
import { dragAgent, endDrag, useChatDrop } from './drag.js';
import { Switcher, openSwitcher, switchTo, backFromChat, nextWaiting } from './Switcher.jsx';
import { NewSpaceScreen, NewProjectField, openNewSpaceScreen } from './MobileCreate.jsx';
import { NewChatScreen } from './MobileNewChat.jsx';
import { NavBar, LargeTitle, Round, useHold, useScrolled } from './MobileBars.jsx';
import { JournalHome } from './JournalHome.jsx';
import { ChatMoment, Orb, ProactivePanel, useOrbState } from './Proactive.jsx';

const MapView = lazy(() => import('./MapView.jsx'));

const go = (mobile) => setState({ mobile: { ...getState().mobile, ...mobile } });
const holds = () => ({ mouse: !getState().simple }); // useHold: on a computer a press of the mouse drags the row
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// The tabs: each screen belongs to one. Spaces holds its way in (a Space, a project, a chat), kept while another tab
// is open; a tap on the open tab goes back to its first screen.
const TABS = [
  ['spaces', 'Spaces', 'layers'],
  ['journal', 'AJournal', 'journal'],
  ['map', 'Map', 'map'],
];
const tabOf = (screen) => (screen === 'journal' || screen === 'map' || screen === 'search' ? screen : 'spaces');
export function goTab(tab) {
  const m = getState().mobile;
  const from = tabOf(m.screen);
  if (tab === from) {
    if (tab === 'spaces') go({ screen: 'home', spaceId: null, projectId: null });
    if (tab === 'journal') {
      setJournalAt(null);
      go({ journalFrom: 'home' });
    }
    if (tab === 'search') go({ searchFocus: Date.now() });
    return;
  }
  const spacesAt = from === 'spaces' ? { screen: m.screen, spaceId: m.spaceId, projectId: m.projectId, agentId: m.agentId } : m.spacesAt;
  if (tab === 'spaces') {
    const at = spacesAt || { screen: 'home' };
    go({ screen: at.screen, spaceId: at.spaceId || null, projectId: at.projectId ?? null, agentId: at.agentId || null, spacesAt: null });
  } else {
    if (tab === 'journal' && getState().journalAt?.kind === 'chat') setJournalAt(null); // left so by the notes beside a chat
    go({ screen: tab, spacesAt, journalFrom: tab === 'journal' ? 'home' : m.journalFrom, searchFocus: tab === 'search' ? Date.now() : null });
  }
}

export default function Mobile() {
  // ⌘K opens Go to Chat
  const palette = useApp((s) => s.palette);
  const chat = useApp((s) => mobileChatId(s));
  const shared = useApp((s) => (s.mobile.screen === 'shared' ? s.mobile.sharedId : null));
  useEffect(() => {
    if (!palette) return;
    setState({ palette: null });
    openSwitcher(true);
  }, [palette]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK') {
        e.preventDefault();
        if (getState().mobile.switcher) setState({ mobile: { ...getState().mobile, switcher: null } });
        else if (!windowOpen('.jn-sheet, .fv-backdrop')) openSwitcher(true, windowOpen()); // a note, the notes, a file: screens here
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // the status bar goes on with the screen under it: a chat, its terminal and the Map have grounds of their own
  const screen = useApp((s) => s.mobile.screen);
  const mode = useApp((s) => s.chatMode);
  const theme = useApp((s) => s.resolvedTheme);
  useEffect(() => {
    const el = document.querySelector('.m-screen');
    if (el) paintBar(getComputedStyle(el).backgroundColor);
  }, [chat, screen, mode, theme]);
  return (
    <>
      {chat ? (
        <MobileAgent key={chat} id={chat} />
      ) : shared ? (
        <MobileShared key={shared} id={shared} />
      ) : (
        <>
          <MobileScreen />
          <TabBar />
        </>
      )}
      <Switcher />
      <NewSpaceScreen />
      <NewChatScreen />
      <NoteSheet />
      <MobileProactive />
    </>
  );
}

// The orb's panel as a sheet over the phone's screen.
function MobileProactive() {
  const open = useApp((s) => s.proactivePanel);
  if (!open) return null;
  return (
    <>
      <div className="pv-backdrop" onClick={() => toggleProactivePanel(false)} />
      <ProactivePanel mobile />
    </>
  );
}

// The proactive layer's one entry point on the phone: the orb, with the count of moments waiting; its panel is a sheet.
function MobileOrb() {
  const { state, n } = useOrbState();
  const exists = useApp((s) => s.proactive !== null);
  if (!exists) return null;
  return (
    <button type="button" className={cx('m-orb', n > 0 && 'has')} aria-label={n ? `Proactive, ${n} moments` : 'Proactive'} onClick={() => toggleProactivePanel(true)}>
      <Orb state={state} size={18} />
      {n > 0 && <span className="orb-count">{n}</span>}
    </button>
  );
}

function MobileScreen() {
  const screen = useApp((s) => s.mobile.screen);
  if (screen === 'map') return <MobileMap />;
  if (screen === 'journal') return <MobileJournal />;
  if (screen === 'search') return <Switcher tab />;
  return <ListScreen />;
}

// The chats: Home, a Space, a project. Also the list of the mobile layout on a computer (Simple.jsx).
export function ListScreen() {
  const m = useApp((s) => s.mobile);
  if (m.screen === 'project' && m.spaceId) return <MobileProject key={`${m.spaceId}/${m.projectId}`} spaceId={m.spaceId} projectId={m.projectId ?? null} />;
  if (m.screen === 'space' && m.spaceId) return <MobileSpace key={m.spaceId} id={m.spaceId} />;
  return <MobileHome />;
}

// The floating tab bar: Spaces (how many chats wait for you), AJournal, Map, and Search on its own, as on the iPhone.
function TabBar() {
  const tab = useApp((s) => tabOf(s.mobile.screen));
  const needs = useApp((s) => s.agents.filter((a) => !a.archived && a.status === 'needs_input').length);
  return (
    <nav className="m-tabbar" aria-label="Tabs">
      <div className="m-tabs" role="tablist">
        {TABS.map(([id, label, icon]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} aria-label={label} data-tab={id} className={cx('m-tab', tab === id && 'on')} onClick={() => goTab(id)}>
            <span className="m-tab-icon">
              <Icon name={icon} size={22} strokeWidth={1.4} />
              {id === 'spaces' && needs > 0 && (
                <span className="m-tab-badge" title={`${needs} need input`}>
                  {needs}
                </span>
              )}
            </span>
            <span className="m-tab-label">{label}</span>
          </button>
        ))}
      </div>
      <button type="button" role="tab" aria-selected={tab === 'search'} aria-label="Search" data-tab="search" className={cx('m-tab-search', tab === 'search' && 'on')} onClick={() => goTab('search')}>
        <Icon name="search" size={21} strokeWidth={1.4} />
      </button>
    </nav>
  );
}

// AJournal: a tab; a chat's Notes button opens its project's notes.
const openJournal = () => {
  setJournalAt(null);
  const m = getState().mobile;
  go({ screen: 'journal', journalFrom: m.screen, spacesAt: tabOf(m.screen) === 'spaces' ? { screen: m.screen, spaceId: m.spaceId, projectId: m.projectId, agentId: m.agentId } : m.spacesAt });
};

function MobileJournal() {
  const m = useApp((s) => s.mobile);
  // a tab of its own; from a chat's AJournal button (that chat's project's notes) Back returns to the chat
  const back = m.journalFrom === 'agent' && m.agentId ? () => go({ screen: 'agent' }) : null;
  return (
    <div className="m-screen m-journal">
      <JournalHome onBack={back} />
    </div>
  );
}

// A Space's place on a row: its colour, then "Space › project" (only the project when one Space's chip is on).
function Place({ space, projectId, inSpace }) {
  const theme = useApp((s) => s.resolvedTheme);
  const spaces = useApp((s) => s.spaces);
  if (!space) return null;
  return (
    <div className="m-row-where">
      {!inSpace && <span className="m-space-dot" style={{ background: spaceAccent(spaces, space.id, theme) }} />}
      {inSpace ? projectTitle(space, projectId) || 'General' : `${space.title}${projectId ? ` › ${projectTitle(space, projectId)}` : ''}`}
    </div>
  );
}

// A note whose reminder has come, in Needs you: what it is, where, when it was due; a tap opens it (Done, Later).
// With one Space's chip on (`inSpace`) the row names only the project, like the chats there.
function ReminderRow({ note, now, spaces, inSpace }) {
  const place = placeParts(note, spaces);
  const { tapped, props } = useHold(() => noteMenuItems(note), holds());
  return (
    <button type="button" className="m-row m-row-home m-reminder" data-note={note.id} onClick={() => tapped() && openNote(note.id)} {...props}>
      <span className="m-reminder-mark">
        <Icon name="clock" size={14} />
      </span>
      <div className="m-row-main">
        <div className="m-row-line">
          <span className="m-row-name">{summaryOf(note).title}</span>
          <span className="m-row-time">{relTime(note.remindAt, now)}</span>
        </div>
        <div className="m-row-where">{inSpace && place.sp ? place.parts[1] : place.full}</div>
        <div className="m-row-sub">Reminder · {whenLabel(note.remindAt, now)}</div>
      </div>
    </button>
  );
}

// On a computer the open chat is beside the list: its row is marked, and every list that has it shows it.
const openChatId = (s) => (s.simple && /^agent:/.test(activeTabKey(s) || '') ? activeTabKey(s).slice(6) : null);

// A chat in a list: its status, name and when. `place`: 'full' (Home and the switcher: where it is on its own line,
// then its last event), 'project' (a Space's Now: the project after the name, the last prompt), or none (a project's
// list: up to two lines of the last prompt).
function AgentRow({ a, now, place, inSpace, spaces }) {
  const space = spaces.find((s) => s.id === a.spaceId);
  const rootRun = !place && runsInOf(a) === 'root';
  const event = place === 'full' ? a.lastReply || a.lastPrompt : a.lastPrompt;
  const finished = useApp((s) => !!s.done[a.id]); // it finished while you were away, until you open it
  const open = useApp((s) => openChatId(s) === a.id);
  const drags = useApp((s) => s.simple && !s.touch);
  const { tapped, props } = useHold(() => agentMenuItems(a), holds());
  return (
    <button
      type="button"
      className={cx('m-row', place === 'full' && 'm-row-home', !place && 'm-row-two', open && 'open', proactiveMarked(a) && 'proactive')}
      aria-current={open || undefined}
      data-flip={a.id}
      onClick={() => tapped() && openAgent(a.id)}
      draggable={drags || undefined}
      onDragStart={drags ? (e) => dragAgent(e, a) : undefined}
      onDragEnd={drags ? endDrag : undefined}
      {...props}
    >
      <StatusDot agent={a} />
      <div className="m-row-main">
        <div className="m-row-line">
          {a.pinned && <Icon name="pin" size={12} className="m-pin" aria-label="Pinned" />}
          {a.branchOf && <Icon name="branch" size={12} className="branch-mark" title={branchedFrom(a)} />}
          <span className="m-row-name">{a.name}</span>
          {place === 'project' && <span className="m-row-project">{projectTitle(space, a.projectId) || 'General'}</span>}
          {rootRun && (
            <span className="root-mark" title={`Runs in ${rootLabel(space)}`}>
              <Icon name="home" size={11} />
            </span>
          )}
          {agentKindOf(a) !== 'claude' && <span className="m-codex">{AGENT_SHORT[a.agentKind]}</span>}
          <span className="m-row-time">{relTime(a.lastActive, now)}</span>
        </div>
        {place === 'full' && <Place space={space} projectId={a.projectId} inSpace={inSpace} />}
        <div className="m-row-sub">
          {finished && <span className="m-finished">Finished · </span>}
          {event ? <MessagePreview text={event} /> : STATUS_LABEL[a.status]}
        </div>
      </div>
      {place !== 'full' && <Icon name="chevronRight" size={13} strokeWidth={1.8} className="m-row-chev" />}
    </button>
  );
}

// Other people's chats, shown here live (share.js).
function SharedRows({ sid }) {
  const list = useApp((s) => s.sharedChats);
  const mine = list.filter((v) => !sid || v.spaceId === sid);
  if (!mine.length) return null;
  return (
    <section className="m-group" data-group="shared">
      <h2 className="m-section">Shared with me</h2>
      <div className="m-card">{mine.map((v) => <SharedRow key={v.id} v={v} />)}</div>
    </section>
  );
}
function SharedRow({ v }) {
  const { tapped, props } = useHold(() => sharedMenuItems(v), holds());
  return (
    <button type="button" className="m-row m-row-home" data-shared={v.id} onClick={() => tapped() && openShared(v.id)} {...props}>
      <StatusDot state={sharedDot(v)} />
      <div className="m-row-main">
        <div className="m-row-line"><span className="m-row-name">{v.title}</span></div>
        <div className="m-row-sub">{v.owner}’s chat</div>
      </div>
    </button>
  );
}

// Home: every live chat from every Space, by what it needs from you (waiting longest first, then the busy and the open
// ones, newest first), then the last few asleep; then the Spaces. Space chips narrow the lists in place; the choice
// is kept.
const HOME_GROUPS = [
  ['needs', 'Needs you', (x, y) => (x.lastActive || 0) - (y.lastActive || 0)],
  ['working', 'Working', (x, y) => (y.lastActive || 0) - (x.lastActive || 0)],
  ['open', 'Open', (x, y) => (y.lastActive || 0) - (x.lastActive || 0)],
  ['asleep', 'Recent', (x, y) => (y.lastActive || 0) - (x.lastActive || 0)],
];
const GROUP_LIMIT = 8;
const RECENT = 5;

function MobileHome() {
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const agents = useApp((s) => s.agents);
  const fixtures = useApp((s) => s.fixtures);
  const theme = useApp((s) => s.resolvedTheme);
  const now = useNow();
  const scroll = useRef(null);
  const scrolled = useScrolled(scroll);
  const simple = useApp((s) => s.simple);
  const [filter, setFilterState] = useState(() => store.get('mobileSpace', null));
  const [more, setMore] = useState({});
  const shownSpaces = visibleSpaces({ spaces, settings: { showOther } });
  const sid = filter && shownSpaces.some((sp) => sp.id === filter) ? filter : null;
  const setFilter = (id) => {
    store.set('mobileSpace', id);
    setFilterState(id);
  };
  const openId = useApp(openChatId);
  const openSpace = openId && agents.find((a) => a.id === openId)?.spaceId;
  useEffect(() => {
    if (openSpace && sid && openSpace !== sid) setFilter(openSpace); // a chat of another Space was opened: its chip comes on
  }, [openId, openSpace]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = agents.filter((a) => !a.archived && (!sid || a.spaceId === sid));
  const within = (items, n) => items.filter((a, i) => i < n || a.id === openId);
  // AJournal notes whose reminder has come wait in Needs you too, before the chats.
  const due = useApp(reminderNotes).filter((n) => isDue(n, now) && (!sid || n.spaceId === sid)).sort((x, y) => x.remindAt - y.remindAt);
  const reminders = due.map((n) => <ReminderRow key={n.id} note={n} now={now} spaces={spaces} inSpace={!!sid} />);
  const groups = useStableGroups(
    HOME_GROUPS.map(([key, title, order]) => {
      const list = live.filter((a) => liveGroup(a) === key).sort(order);
      return { key, title, items: key === 'asleep' ? within(list, RECENT) : list };
    }).filter((g) => g.items.length),
    scroll,
  );
  useFlip(scroll);
  const c = counts(agents);
  const sub = [c.working && `${c.working} working`, c.needs_input && `${c.needs_input} waiting`, fixtures && !IN_DEMO && 'fixtures'].filter(Boolean).join(' · ');
  // New chat: in the Space its chip shows, else the one open on the Mac
  const newChatSpace = sid || (shownSpaces.find((sp) => sp.id === getState().selectedSpaceId && !sp.virtual) || shownSpaces.find((sp) => !sp.virtual))?.id;
  return (
    <div className="m-screen m-home">
      <NavBar
        title={simple ? 'Chats' : 'Real'}
        sub={sub}
        large
        scrolled={scrolled}
        actions={
          <>
            {!simple && <MobileOrb />}
            {newChatSpace && <Round icon="compose" label="New Chat" className="m-compose" onClick={() => openNewForm({ spaceId: newChatSpace })} />}
          </>
        }
      />
      <div className="m-scroll" ref={scroll}>
        {!simple && <LargeTitle title="Real" sub={sub} />}
        {shownSpaces.length > 1 && (
          <SpaceChips spaces={shownSpaces} sid={sid} agents={agents} theme={theme} onPick={setFilter} />
        )}
        {due.length > 0 && !groups.some((g) => g.key === 'needs') && (
          <section className="m-group" data-group="needs">
            <h2 className="m-section">Needs you</h2>
            <div className="m-card">{reminders}</div>
          </section>
        )}
        {groups.map((g) => {
          const all = more[g.key] || g.items.length <= GROUP_LIMIT;
          const shown = all ? g.items : within(g.items, GROUP_LIMIT);
          return (
            <section key={g.key} className="m-group" data-group={g.key}>
              <h2 className="m-section">{g.title}</h2>
              <div className="m-card">
                {g.key === 'needs' && reminders}
                {shown.map((a) => (
                  <AgentRow key={a.id} a={a} now={now} place="full" inSpace={!!sid} spaces={spaces} />
                ))}
                {!all && (
                  <button type="button" className="m-more" onClick={() => setMore({ ...more, [g.key]: true })}>
                    Show {g.items.length - shown.length} more
                  </button>
                )}
              </div>
            </section>
          );
        })}
        <SharedRows sid={sid} />
        {!groups.length && !due.length && <div className="m-empty">{sid ? 'No chats in this Space yet.' : 'No chats yet.'}</div>}
        <section className="m-spaces">
          <h2 className="m-section m-section-add">
            Spaces
            <button type="button" className="m-section-plus m-new-space" aria-label="New Space" title="New Space" onClick={(e) => (simple ? openNewSpaceMenu(e) : openNewSpaceScreen())}>
              <Icon name="plus" size={20} strokeWidth={1.6} />
            </button>
          </h2>
          {shownSpaces.map((sp) => (
            <SpaceCard key={sp.id} space={sp} spaces={spaces} agents={agents} now={now} theme={theme} />
          ))}
        </section>
        {!simple && (
          <section className="m-device">
            <h2 className="m-section">This device</h2>
            <div className="m-card">
              {!IN_DEMO && <MobileNotify />}
              {!RELAY_MODE && canSendFeedback() && (
                <button type="button" className="m-about-row" onClick={openFeedback}>
                  <Icon name="chat" size={18} />
                  <span>{FEEDBACK_LABEL}</span>
                  <Icon name="chevronRight" size={13} className="m-chev" />
                </button>
              )}
              {RELAY_MODE && (
                <button type="button" className="m-about-row" onClick={openAboutReal}>
                  <Icon name="info" size={18} />
                  <span>About Real</span>
                  <Icon name="chevronRight" size={13} className="m-chev" />
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// A Space on Home: its mark in its colour, how many chats and projects, who waits and works, and its latest chat.
// The Spaces as chips that narrow the list: one row, sideways, on the phone; on a computer, where a mouse does not
// scroll sideways, two rows at most, then "+N" with the rest. A chat dropped on a chip moves to that Space.
function SpaceChips({ spaces, sid, agents, theme, onPick }) {
  const simple = useApp((s) => s.simple);
  const box = useRef(null);
  const [fit, setFit] = useState(null); // how many stand in two rows beside the "+N"; null: all do
  const [all, setAll] = useState(false);
  const chips = [{ id: null, title: 'All' }, ...spaces];
  const at = chips.findIndex((c) => c.id === sid);
  const shown = (n) => chips.map((c, i) => i).filter((i) => i < n - (at >= n ? 1 : 0) || i === at); // the chosen one always
  useLayoutEffect(() => {
    if (!simple) return undefined;
    const el = box.current;
    const measure = () => {
      const { paddingLeft, paddingRight, columnGap } = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
      const gap = parseFloat(columnGap) || 0;
      const w = [...el.querySelectorAll('.m-chip[data-chip]')].map((c) => c.getBoundingClientRect().width); // not rounded: a row is full to the pixel
      const rows = (list) => {
        let [n, x] = [1, 0];
        for (const c of list) {
          if (x && x + gap + c > room) [n, x] = [n + 1, c];
          else x += (x ? gap : 0) + c;
        }
        return n;
      };
      let n = w.length;
      if (rows(w) > 2) while (n > 1 && rows([...shown(n).map((i) => w[i]), MORE_W]) > 2) n--;
      setFit(n < w.length ? n : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
  const seen = new Set(shown(simple && !all && fit != null ? fit : chips.length));
  return (
    <div className="m-chips" role="tablist" aria-label="Space" ref={box}>
      {chips.map((sp, i) => (
        <SpaceChip key={sp.id || 'all'} space={sp} spaces={spaces} on={sid === sp.id} off={!seen.has(i)} agents={agents} theme={theme} onPick={onPick} />
      ))}
      {simple && fit != null && (
        <button type="button" className="m-chip m-chip-more" aria-expanded={all} title={all ? 'Show fewer Spaces' : 'Show every Space'} onClick={() => setAll(!all)}>
          {all ? 'Less' : `+${chips.length - seen.size}`}
        </button>
      )}
    </div>
  );
}
const MORE_W = 48; // "+N"

function SpaceChip({ space, spaces, on, off, agents, theme, onPick }) {
  const waiting = agents.filter((a) => !a.archived && a.status === 'needs_input' && (!space.id || a.spaceId === space.id)).length;
  const [over, drop] = useChatDrop(space.id ? space : null);
  return (
    <button type="button" role="tab" data-chip="" aria-selected={on} aria-hidden={off || undefined} tabIndex={off ? -1 : undefined} title={space.id ? space.title : undefined} className={cx('m-chip', on && 'on', off && 'off', over && 'chat-drop')} onClick={() => onPick(space.id)} {...drop}>
      {space.id && <span className="m-space-dot" style={{ background: spaceAccent(spaces, space.id, theme) }} />}
      <span className="m-chip-name">{space.title}</span>
      {waiting > 0 && space.id && (
        <span className="m-chip-badge" title={`${waiting} need input`}>
          {waiting}
        </span>
      )}
    </button>
  );
}

function SpaceCard({ space, spaces, agents, now, theme }) {
  const machines = useApp((s) => s.machines);
  const simple = useApp((s) => s.simple);
  const [over, drop] = useChatDrop(space);
  const chats = agents.filter((a) => a.spaceId === space.id && !a.archived);
  const projects = new Set([...space.projects.map((p) => p.id), ...chats.map((a) => a.projectId).filter(Boolean)]).size;
  const latest = chats.reduce((n, a) => ((a.lastActive || 0) > (n?.lastActive || 0) ? a : n), null);
  return (
    <button
      type="button"
      className={cx('m-row m-space-row', over && 'chat-drop')}
      style={{ '--space': spaceAccent(spaces, space.id, theme) }}
      onClick={() => go({ screen: 'space', spaceId: space.id, projectId: null })}
      onContextMenu={
        simple
          ? (e) => {
              e.preventDefault();
              openContextMenu(e.clientX, e.clientY, spaceMenuItems(space));
            }
          : undefined
      }
      {...drop}
    >
      <div className="m-space-head">
        <span className="m-space-badge" aria-hidden="true">
          {initials(space.title)}
        </span>
        <div className="m-row-main">
          <div className="m-row-line">
            <span className="m-row-name">{space.title}</span>
          </div>
          <div className="m-row-sub">
            {projects ? `${plural(chats.length, 'chat')} · ${plural(projects, 'project')}` : plural(chats.length, 'chat')}
            {space.machine && ` · ${machineLine(machineFor(space, { machines }))}`}
          </div>
        </div>
        <GroupCounts list={chats} />
        <Icon name="chevronRight" size={14} className="m-chev" strokeWidth={1.8} />
      </div>
      {latest && (
        <div className="m-space-latest">
          <StatusDot agent={latest} />
          <span className="m-space-latest-name">{latest.name}</span>
          {latest.lastPrompt && (
            <span className="m-space-latest-text">
              <MessagePreview text={latest.lastPrompt} />
            </span>
          )}
          <span className="m-row-time">{relTime(latest.lastActive, now)}</span>
        </div>
      )}
    </button>
  );
}

// Push notifications for this phone (push.js): what is missing, or the switch and a test.
const NOTIFY = {
  unsupported: ['Unavailable', 'Needs HTTPS: open the Tailscale https address from the Remote panel on the Mac.'],
  browser: ['Unavailable', 'This browser cannot receive push notifications.'],
  install: ['Not installed', 'Share → Add to Home Screen, then open Real from the icon.'],
  denied: ['Blocked', 'Notifications are blocked for Real. Allow them in Settings → Notifications → Real, then come back.'],
  off: ['Off', 'Get a notification when an agent needs input or finishes.'],
  on: ['On', 'This device gets a notification when an agent needs input or finishes.'],
};
const NOTIFY_ANDROID = {
  denied: ['Blocked', 'Notifications are blocked for Real. Touch and hold Real’s icon, open App info → Notifications and allow them, then come back.'],
};

function MobileNotify() {
  const [st, setSt] = useState(null);
  const [key, setKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const reload = () => pushStatus().then(setSt, () => setSt({ state: 'unsupported', reason: 'browser' }));
  useEffect(() => {
    renewPush().catch(() => {}).then(reload);
    // permission changed in Settings while Real was in the background
    const onShow = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);
  // the VAPID key is fetched before the tap, so Turn on goes straight to the permission prompt
  useEffect(() => {
    if (st?.state === 'off' && !key) api.push().then((r) => setKey(r.publicKey), () => {});
  }, [st?.state]);
  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      errorToast(e, 'Notifications');
    }
    setBusy(false);
    reload();
  };
  const test = async () => {
    const r = await api.pushTest(st.sub.endpoint);
    if (r?.sent) toast({ kind: 'success', title: 'Test notification sent' });
    else toast({ kind: 'error', title: 'Test notification failed', body: 'Turn notifications off and on again.' });
  };
  if (!st) return null;
  const k = st.state === 'unsupported' && st.reason === 'browser' ? 'browser' : st.state;
  const [tag, text] = (/Android/.test(navigator.userAgent) && NOTIFY_ANDROID[k]) || NOTIFY[k];
  return (
    <div className="m-notify" data-state={st.state}>
      <div className="m-notify-line">
        <Icon name="bell" size={18} />
        <span className="m-notify-title">Notifications</span>
        <span className={cx('tag', st.state === 'on' ? 'tag-done' : st.state !== 'off' && 'tag-warn')}>{tag}</span>
      </div>
      <div className="m-notify-text">{text}</div>
      {st.state === 'off' && (
        <div className="m-notify-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => run(() => enablePush(key))}>
            Turn on
          </button>
        </div>
      )}
      {st.state === 'on' && (
        <div className="m-notify-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => run(test)}>
            Send test
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => run(disablePush)}>
            Turn off
          </button>
        </div>
      )}
    </div>
  );
}

// Which of a Space's sections are folded, per Space, on this device: Older starts folded (and on a computer Windows and
// Archived), the others open (the iPhone app's spaceFolds). A token is kept only while a section differs from its default.
const FOLDS = 'spaceFolds';
const FOLDED = new Set(['older', 'windows', 'archived']);
const isOpen = (folds, spaceId, key) => folds.includes(`${spaceId}/${key}`) === FOLDED.has(key);
function setOpen(spaceId, key, open) {
  const token = `${spaceId}/${key}`;
  const set = new Set(store.get(FOLDS, []));
  if (open === !FOLDED.has(key)) set.delete(token);
  else set.add(token);
  store.set(FOLDS, [...set].sort());
  return [...set].sort();
}

// One Space, as the iPhone app shows it: Find a project; Now (the chats that wait for you, then the ones that work);
// Active (projects with a chat in the last 14 days, in the ↑↓ order; when none moved lately, Recent: the three with
// the newest chats), with ↑↓ and + in its header; Older (the quiet and empty ones, folded at first); General. A tap
// on a section's header folds or opens it. A project's row opens its chats on a screen of its own; its "+" starts a
// chat in it, its long press (a right click) opens its menu.
function MobileSpace({ id }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === id) || null);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const sortBy = useApp((s) => s.projectSort.phone);
  const [folds, setFolds] = useState(() => store.get(FOLDS, []));
  const simple = useApp((s) => s.simple);
  const asked = useApp((s) => s.projectForm?.spaceId === id); // New Project… from ⌘K
  const [addHere, setAdding] = useState(false); // the New project field at the top of Active
  const adding = addHere || asked;
  const [made, setMade] = useState(() => new Set()); // projects made on this screen: they stay in Active
  const [query, setQuery] = useState('');
  const now = useNow();
  const scroll = useRef(null);
  const scrolled = useScrolled(scroll);
  const op = useApp((s) => s.spaceOps[id] || null);
  const openId = useApp(openChatId);
  const mine = space ? agents.filter((a) => a.spaceId === id && !a.archived) : [];
  const archived = simple && space ? agents.filter((a) => a.spaceId === id && a.archived && a.id !== openId).sort((x, y) => (y.lastActive || 0) - (x.lastActive || 0)) : [];
  // the open chat stands in Now too when it neither waits nor works
  const openHere = agents.filter((a) => a.id === openId && a.spaceId === id && (a.archived || !['needs', 'working'].includes(liveGroup(a))));
  const projectIds = space ? [...new Set([...space.projects.map((p) => p.id), ...mine.map((a) => a.projectId).filter(Boolean)])] : [];
  const groups = projectIds.map((pid) => ({ key: pid, pid, title: projectTitle(space, pid), items: mine.filter((a) => a.projectId === pid) }));
  // while the list is touched (and 2 s after) the projects and the chats in Now hold their places
  const held = useStableGroups(sortProjects(groups, sortBy), scroll, sortBy);
  const [nowHeld] = useStableGroups(
    [
      {
        key: 'now',
        items: [
          ...mine.filter((a) => liveGroup(a) === 'needs').sort((x, y) => (x.lastActive || 0) - (y.lastActive || 0)),
          ...mine.filter((a) => liveGroup(a) === 'working').sort((x, y) => (y.lastActive || 0) - (x.lastActive || 0)),
          ...openHere,
        ],
      },
    ],
    scroll,
  );
  useFlip(scroll);
  if (!space) return <MobileHome />;
  const byPid = new Map(groups.map((g) => [g.pid, g.items]));
  byPid.set(null, mine.filter((a) => !a.projectId));
  const ordered = held.map((g) => g.pid);
  const rows = spaceRows([...ordered, ...(byPid.get(null).length ? [null] : [])], mine, now, made);
  const live = nowHeld.items;
  const canAdd = !!space.root && !space.virtual;
  const canChat = !space.virtual; // chats outside every Space start from the Space they go in
  const q = query.trim();
  const titleOf = (pid) => (pid ? projectTitle(space, pid) : 'General');
  const hits = q ? [...rows.shown, ...rows.older, ...(rows.general ? [null] : [])].filter((pid) => matchChat(q, [titleOf(pid)], []) > 0) : [];
  const chatHits = q && simple ? mine.filter((a) => matchChat(q, [a.name], [a.lastPrompt || '']) > 0).slice(0, 30) : [];
  const windowsBusy = isBusyOp(op) || op?.phase === 'failed'; // Enter and Close show how they go
  const open = (key) => isOpen(folds, id, key);
  const toggle = (key) => setFolds(setOpen(id, key, !open(key)));
  const row = (pid) => <ProjectRow key={pid ?? '(general)'} space={space} pid={pid} title={titleOf(pid)} items={byPid.get(pid) || []} now={now} canChat={canChat} />;
  const sub = isBusyOp(op) ? (op.phase === 'entering' ? 'Entering…' : 'Closing…') : shortPath(space.root);
  return (
    <div className="m-screen m-space">
      <NavBar
        title={space.title}
        sub={sub}
        large
        scrolled={scrolled}
        onBack={() => go({ screen: 'home', spaceId: null, projectId: null })}
        actions={
          <>
            {canChat && <Round icon="compose" label="New Chat" className="m-compose" onClick={() => openNewForm({ spaceId: id, projectId: null })} />}
            <Round icon="map" label="Show on Map" className="m-space-map" onClick={() => openMapAt(id, null)} />
            {(!space.virtual || simple) && (
              <Round
                icon="more"
                label="Space actions"
                className="m-space-more"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  openContextMenu(r.right - 180, r.bottom, simple ? spaceMenuItems(space) : [{ label: 'Space Settings…', run: () => openSpaceSettings(id) }]);
                }}
              />
            )}
          </>
        }
      />
      <div className="m-scroll" ref={scroll}>
        {!simple && <LargeTitle title={space.title} sub={sub} />}
        <label className="m-find">
          <Icon name="search" size={15} strokeWidth={1.5} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && query && (e.preventDefault(), e.stopPropagation(), setQuery(''))}
            placeholder={simple ? 'Find a project or a chat' : 'Find a project'}
            aria-label={simple ? 'Find a project or a chat' : 'Find a project'}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          {query && (
            <button type="button" className="m-find-clear" aria-label="Clear" onClick={() => setQuery('')}>
              <Icon name="x" size={11} strokeWidth={2} />
            </button>
          )}
        </label>
        {q ? (
          hits.length || chatHits.length ? (
            <div className="m-group m-hits">
              {hits.length > 0 && <div className="m-card">{hits.map(row)}</div>}
              {chatHits.length > 0 && (
                <div className="m-card">
                  {chatHits.map((a) => (
                    <AgentRow key={a.id} a={a} now={now} place="project" inSpace spaces={spaces} />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="m-empty m-no-match">
              <div className="m-empty-title">{simple ? 'Nothing matches' : 'No projects match'}</div>
              No project {simple && 'or chat '}in {space.title} has “{q}” in its name.
            </div>
          )
        ) : (
          <>
            {!mine.length && <div className="m-empty">No chats here yet.{canChat ? ' Start one with the pencil above.' : ''}</div>}
            {live.length > 0 && (
              <FoldSection id="now" title="Now" open={open('now')} onToggle={() => toggle('now')}>
                {live.map((a) => (
                  <AgentRow key={a.id} a={a} now={now} place="project" inSpace spaces={spaces} />
                ))}
              </FoldSection>
            )}
            {(!space.virtual || rows.shown.length > 0) && (
              <FoldSection
                id="active"
                title={rows.quiet ? 'Recent' : 'Active'}
                count={rows.shown.length}
                open={open('active')}
                onToggle={() => toggle('active')}
                tools={
                  <>
                    <button
                      type="button"
                      className="m-section-plus m-project-sort"
                      aria-label="Sort Projects"
                      title="Sort Projects"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        openContextMenu(r.right - 170, r.bottom, projectSortMenu('phone'));
                      }}
                    >
                      <Icon name="sort" size={17} strokeWidth={1.5} />
                    </button>
                    {canAdd && (
                      <button
                        type="button"
                        className="m-section-plus m-new-project"
                        aria-label="New project"
                        title="New project"
                        disabled={adding}
                        onClick={() => {
                          if (!open('active')) toggle('active');
                          setAdding(true);
                        }}
                      >
                        <Icon name="plus" size={18} strokeWidth={1.6} />
                      </button>
                    )}
                  </>
                }
              >
                {adding && (
                  <NewProjectField
                    space={space}
                    onDone={(pid) => {
                      if (pid) setMade(new Set([...made, pid]));
                      setAdding(false);
                      closeNewProject();
                    }}
                  />
                )}
                {!adding && canAdd && !projectIds.length && (
                  <button type="button" className="m-more m-add" onClick={() => setAdding(true)}>
                    <Icon name="plus" size={15} strokeWidth={1.6} /> New project
                  </button>
                )}
                {rows.shown.map(row)}
              </FoldSection>
            )}
            {rows.older.length > 0 && (
              <FoldSection id="older" title="Older" count={rows.older.length} open={open('older')} onToggle={() => toggle('older')}>
                {rows.older.map(row)}
              </FoldSection>
            )}
            {rows.general && (
              <div className="m-group" data-section="general">
                <div className="m-card">{row(null)}</div>
              </div>
            )}
            {simple && hasWindows(space) && (
              <FoldSection id="windows" title="Windows" open={open('windows') || windowsBusy} onToggle={() => toggle('windows')}>
                <SpaceWindows space={space} op={op} />
                <WindowRows space={space} />
              </FoldSection>
            )}
            {archived.length > 0 && (
              <FoldSection id="archived" title="Archived" count={archived.length} open={open('archived')} onToggle={() => toggle('archived')}>
                {archived.map((a) => (
                  <AgentRow key={a.id} a={a} now={now} place="project" inSpace spaces={spaces} />
                ))}
              </FoldSection>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// A section whose header folds and opens it: a chevron before the name, then how many rows it has; `tools` at the
// header's end.
function FoldSection({ id, title, count, open, onToggle, tools, children }) {
  return (
    <section className="m-group m-fold" data-section={id}>
      <div className="m-fold-head">
        <button type="button" className="m-fold-btn" aria-expanded={open} aria-label={count ? `${title}, ${count}` : title} onClick={onToggle}>
          <Icon name="chevronRight" size={12} strokeWidth={2.2} className={cx('m-fold-chev', open && 'open')} />
          <span className="m-fold-title">{title}</span>
          {count > 0 && <span className="m-fold-count">{count}</span>}
        </button>
        {tools}
      </div>
      {open && <div className="m-card">{children}</div>}
    </section>
  );
}

// A project in a Space's list (and General), as a folder in Files: its icon, name, and its newest chat with when under
// it; who waits for you (amber) and who works (blue), then how many chats it has. A tap opens its chats; "+" starts a
// chat in it; a long press (a right click in the Mac's narrow window) opens its menu. Without chats it is dimmed.
function ProjectRow({ space, pid, title, items, now, canChat }) {
  const c = counts(items);
  const newest = items.reduce((n, a) => ((a.lastActive || 0) > (n?.lastActive || 0) ? a : n), null);
  const newChat = canChat ? () => openNewForm({ spaceId: space.id, projectId: pid }) : null;
  const path = pid && space.projects.find((p) => p.id === pid)?.path;
  const [over, drop] = useChatDrop(space, pid);
  const { tapped, props } = useHold(() =>
    [
      newChat && { label: `New Chat in ${title}`, run: newChat },
      pid && { label: 'Show on Map', run: () => openMapAt(space.id, pid) },
      path && { separator: true },
      path && { label: 'Copy Path', run: () => copy(path, 'Path copied') },
    ].filter(Boolean),
    holds(),
  );
  return (
    <div className={cx('m-project-head', over && 'chat-drop')} {...drop} data-empty={items.length ? undefined : ''} data-project={pid ?? ''} data-flip={`project:${pid ?? ''}`}>
      <button type="button" className="m-project-row" onClick={() => tapped() && go({ screen: 'project', spaceId: space.id, projectId: pid })} {...props}>
        <Icon name={pid ? 'folder' : 'tray'} size={22} strokeWidth={1.3} className="m-project-icon" />
        <span className="m-project-main">
          <span className={cx('m-group-title', c.needs_input + c.working > 0 && 'busy')}>{title}</span>
          {newest && (
            <span className="m-project-sub">
              {newest.name} · {relTime(newest.lastActive, now)}
            </span>
          )}
        </span>
        {c.needs_input > 0 && (
          <span className="m-project-badge needs" title="need input">
            {c.needs_input}
          </span>
        )}
        {c.working > 0 && (
          <span className="m-project-badge working" title="working">
            {c.working}
          </span>
        )}
        {items.length > 0 && <span className="m-project-count">{items.length}</span>}
        <Icon name="chevronRight" size={13} strokeWidth={1.8} className="m-group-chev" />
      </button>
      {newChat && (
        <button type="button" className="m-project-add" aria-label={`New chat in ${title}`} title={`New chat in ${title}`} onClick={newChat}>
          <Icon name="plus" size={17} strokeWidth={1.6} />
        </button>
      )}
    </div>
  );
}

// A project's chats (General's for `projectId` null): the pinned ones first, then the newest; the ones asleep for
// more than two days wait behind "Show N older". The pencil at the top is the only button for a new one.
function MobileProject({ spaceId, projectId }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === spaceId) || null);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const [older, setOlder] = useState(false);
  const simple = useApp((s) => s.simple);
  const now = useNow();
  const scroll = useRef(null);
  const scrolled = useScrolled(scroll);
  useFlip(scroll);
  if (!space) return <MobileHome />;
  const list = sortChats(agents.filter((a) => a.spaceId === spaceId && (a.projectId || null) === projectId && !a.archived));
  const openId = useApp(openChatId);
  const split = older ? { shown: list, older: [] } : splitOlder(list, now);
  const openOlder = split.older.filter((a) => a.id === openId);
  const title = projectId ? projectTitle(space, projectId) : 'General';
  const newChat = space.virtual ? null : () => openNewForm({ spaceId, projectId });
  return (
    <div className="m-screen m-project">
      <NavBar
        title={title}
        sub={space.title}
        large
        scrolled={scrolled}
        onBack={() => go({ screen: 'space', spaceId, projectId: null })}
        actions={newChat && <Round icon="compose" label={`New chat in ${title}`} className="m-compose" onClick={newChat} />}
      />
      <div className="m-scroll" ref={scroll}>
        {!simple && <LargeTitle title={title} sub={space.title} />}
        {list.length > 0 && (
          <div className="m-group">
            <div className="m-card">
              {[...split.shown, ...openOlder].map((a) => (
                <AgentRow key={a.id} a={a} now={now} spaces={spaces} />
              ))}
              {split.older.length > openOlder.length && (
                <button type="button" className="m-more" onClick={() => setOlder(true)}>
                  Show {split.older.length - openOlder.length} older
                </button>
              )}
            </div>
          </div>
        )}
        {!list.length && <div className="m-empty">No chats in {title} yet.{newChat ? ' Start one with the pencil above.' : ''}</div>}
      </div>
    </div>
  );
}

// A Space on Home: how many chats wait for you, work and are open (no zeros).
function GroupCounts({ list }) {
  const c = counts(list);
  return (
    <span className="m-counts m-group-counts">
      {c.needs_input > 0 && (
        <span title="need input">
          <StatusDot state="needs_input" /> {c.needs_input}
        </span>
      )}
      {c.working > 0 && (
        <span title="working">
          <StatusDot state="working" /> {c.working}
        </span>
      )}
      {c.open > 0 && (
        <span title="open">
          <StatusDot state="open" /> {c.open}
        </span>
      )}
    </span>
  );
}

function MobileMap() {
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const live = agents.filter((a) => !a.archived);
  const sub = `${plural(live.length, 'chat')} · ${plural(new Set(live.map((a) => a.spaceId)).size || spaces.length, 'Space')}`;
  return (
    <div className="m-screen m-map">
      <NavBar title="Map" sub={sub} />
      <div className="m-map-body">
        <Suspense fallback={<div className="pane-empty"><Spinner /></div>}>
          <MapView visible mobile />
        </Suspense>
      </div>
    </div>
  );
}

function MobileAgent({ id }) {
  const agent = useApp((s) => agentById(id, s));
  const space = useApp((s) => (agent ? s.spaces.find((sp) => sp.id === agent.spaceId) : null));
  const canTerm = !!agent?.attachable;
  const mode = useApp((s) => s.chatMode); // Terminal (as on the Mac) or Chat, the last one picked on this device
  const view = mode === 'terminal' && canTerm ? 'terminal' : 'chat';
  const chat = useChat(id, view === 'chat', agent?.status === 'working');
  const next = useApp((s) => nextWaiting(s.agents, id));
  useEffect(() => noteOpened(id), [id]);
  const back = () => backFromChat(agent);
  // the terminal: keys and text go straight over its socket
  const where = chat.loaded ? viaLabel(chat.sendVia) : null;
  const sub = agent ? [STATUS_LABEL[agent.status], agent.projectId ? projectTitle(space, agent.projectId) : space?.title, where].filter(Boolean).join(' · ') : '';
  return (
    <div className={cx('m-screen m-agent', view === 'terminal' && 'on-term')}>
      <NavBar
        title={agent ? agent.name : id.slice(0, 8)}
        sub={sub}
        onBack={back}
        onHoldBack={() => openSwitcher(false)}
        onTitle={() => openSwitcher(false)}
        actions={
          agent ? (
            <div className="m-capsule">
              <button type="button" className="m-capsule-btn m-journal-btn" aria-label="AJournal" title="Notes of this chat's project" onClick={openJournal}>
                <Icon name="journal" size={18} strokeWidth={1.4} />
              </button>
              <button
                type="button"
                className="m-capsule-btn m-chat-more"
                aria-label="Actions"
                title="Actions"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  openContextMenu(r.right - 180, r.bottom, agentMenuItems(agent).filter((i) => !['Open', 'Open to the Side'].includes(i.label)));
                }}
              >
                <Icon name="more" size={18} strokeWidth={1.6} />
              </button>
            </div>
          ) : null
        }
      />
      <div className="m-seg-bar">
        <div className="m-seg" role="tablist" aria-label="View">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'terminal'}
            className={cx('m-seg-btn', view === 'terminal' && 'on')}
            disabled={!canTerm}
            title={canTerm ? undefined : 'Only chats running in the background have a terminal here'}
            onClick={() => setChatMode('terminal')}
          >
            Terminal
          </button>
          <button type="button" role="tab" aria-selected={view === 'chat'} className={cx('m-seg-btn', view === 'chat' && 'on')} onClick={() => setChatMode('chat')}>
            Chat
          </button>
        </div>
        {next && (
          <button type="button" className="m-next" onClick={() => switchTo(next.id)} title={`${next.name} needs input`} aria-label={`Next: ${next.name} needs input`}>
            <StatusDot state="needs_input" /> Next
            <Icon name="chevronRight" size={11} strokeWidth={2} />
          </button>
        )}
      </div>
      <ChatMoment agentId={id} mobile />
      {view === 'chat' ? (
        agent ? (
          <ChatView agent={agent} chat={chat} />
        ) : (
          <div className="m-term">
            <AgentView id={id} active mobile />
          </div>
        )
      ) : (
        <>
          <div className="m-term">
            <AgentView id={id} active mobile />
          </div>
          <TermKeys agent={agent} />
        </>
      )}
    </div>
  );
}

// Fingers have no Esc, arrows or Enter: the phone's page and a tablet without a mouse or a trackpad have them under the
// terminal, with a message line.
export function TermKeys({ agent }) {
  return (
    <>
      <div className="m-keys">
        {KEYS.map(([label, seq]) => (
          <button key={label} type="button" className="m-key" onPointerDown={(e) => e.preventDefault()} onClick={() => getSession(agent.id).send(seq)}>
            {label}
          </button>
        ))}
      </div>
      <TermComposer key={agent.id} agent={agent} />
    </>
  );
}

// The line under a chat's terminal: its text goes to the terminal with Enter, an empty one sends Enter itself. What is
// typed stays with the chat until it is sent, whatever the window or the layout does meanwhile.
function TermComposer({ agent }) {
  const key = `term.${agent.id}`;
  const [text, setTextState] = useState(() => readDraft(key));
  const setText = (t) => {
    setTextState(t);
    saveDraft(key, t);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!(await askToSend())) return; // what is typed stays
    if (!text) return getSession(agent.id).send('\r');
    getSession(agent.id).submitText(text);
    setText('');
  };
  return (
    <form className="m-input m-composer" onSubmit={submit}>
      <input
        className={cx('input', 'm-text')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`Message ${agent.name}`}
        enterKeyHint="send"
        autoCapitalize="sentences"
        autoComplete="off"
      />
      <button type="submit" className="m-send" aria-label="Send" title="Send" onPointerDown={(e) => e.preventDefault()}>
        <Icon name="arrowUp" size={17} strokeWidth={2} />
      </button>
    </form>
  );
}
