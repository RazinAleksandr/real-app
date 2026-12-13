import { MessagePreview } from './Markdown.jsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, setState, getState, counts, agentById, openContextMenu, visibleSpaces, toast, errorToast,
  setJournalAt, openAgent, toggleCollapsed, openNewForm, openRenameSpace, branchedFrom, projectSortMenu, openMapAt, isDue, reminderNotes, openNote,
  machineFor, machineLine,
} from '../state.js';
import { api } from '../api.js';
import { isApp } from '../app.js';
import { pushStatus, enablePush, disablePush } from '../push.js';
import { getSession } from '../terminals.js';
import { relTime, STATUS_LABEL, cx, shortPath, initials, runsInOf, rootLabel, projectTitle, sortChats, splitOlder, sortProjects, liveGroup, store } from '../lib.js';
import { agentMenuItems, copy } from '../menus.js';
import { StatusDot, useNow, Spinner } from './common.jsx';
import { AgentView } from './Editor.jsx';
import { ChatView, useChat, viaLabel, KEYS } from './Chat.jsx';
import { NotesList, NoteSheet, noteMenuItems, placeParts, summaryOf, whenLabel } from './Journal.jsx';
import { useStableGroups, useFlip } from './stable.js';
import { Switcher, openSwitcher, switchTo, backFromChat, noteOpened, nextWaiting } from './Switcher.jsx';
import { NewSpaceScreen, NewProjectField, NewChatScreen, openNewSpaceScreen } from './MobileCreate.jsx';

const MapView = lazy(() => import('./MapView.jsx'));

const go = (mobile) => setState({ mobile: { ...getState().mobile, ...mobile } });

export default function Mobile() {
  // ⌘K in the narrow window (or the app's own ⌘K, which asks for the palette) opens Go to Chat
  const palette = useApp((s) => s.palette);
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
        else openSwitcher(true);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <>
      <MobileScreen />
      <Switcher />
      <NewSpaceScreen />
      <NewChatScreen />
      <NoteSheet />
    </>
  );
}

function MobileScreen() {
  const m = useApp((s) => s.mobile);
  if (m.screen === 'agent' && m.agentId) return <MobileAgent key={m.agentId} id={m.agentId} />;
  if (m.screen === 'map') return <MobileMap />;
  if (m.screen === 'journal') return <MobileJournal />;
  if (m.screen === 'space' && m.spaceId) return <MobileSpace id={m.spaceId} />;
  return <MobileHome />;
}

// AJournal from the home screen, a Space or a chat: the notes of that chat's project or that Space (else all of
// them); Back goes to where it was opened.
const openJournal = () => {
  setJournalAt(null);
  go({ screen: 'journal', journalFrom: getState().mobile.screen });
};
function JournalButton() {
  return (
    <button type="button" className="m-back m-journal-btn" aria-label="AJournal" onClick={openJournal}>
      <Icon name="journal" size={20} />
    </button>
  );
}

function MobileJournal() {
  const m = useApp((s) => s.mobile);
  const from = m.journalFrom && m.journalFrom !== 'journal' ? m.journalFrom : 'home';
  const exit = () => go({ screen: from === 'space' && !m.spaceId ? 'home' : from });
  return (
    <div className="m-screen m-journal">
      <NotesList mobile onBack={exit} />
    </div>
  );
}

// A note whose reminder has come, in Needs you: what it is, where, when it was due; a tap opens it (Done, Later).
// With one Space's chip on (`inSpace`) the row names only the project, like the chats there.
function ReminderRow({ note, now, spaces, inSpace }) {
  const place = placeParts(note, spaces);
  return (
    <button
      type="button"
      className="m-row m-row-home m-reminder"
      data-note={note.id}
      onClick={() => openNote(note.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, noteMenuItems(note));
      }}
    >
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

// `onTitle`: the title is a button (a chat's title opens Go to Chat). `onHoldBack`: touch and hold Back.
function TopBar({ title, sub, onBack, onHoldBack, onTitle, left, right }) {
  const hold = useRef(null);
  const held = useRef(false);
  const holdProps = onHoldBack
    ? {
        onPointerDown: () => {
          held.current = false;
          hold.current = setTimeout(() => {
            held.current = true;
            onHoldBack();
          }, 450);
        },
        onPointerUp: () => clearTimeout(hold.current),
        onPointerLeave: () => clearTimeout(hold.current),
        onContextMenu: (e) => e.preventDefault(),
      }
    : {};
  const TitleTag = onTitle ? 'button' : 'div';
  return (
    <header className="m-top">
      {onBack ? (
        <button type="button" className="m-back" onClick={() => !held.current && onBack()} aria-label="Back" {...holdProps}>
          <Icon name="back" size={20} />
        </button>
      ) : (
        left || <span className="m-brand-pad" />
      )}
      <TitleTag {...(onTitle ? { type: 'button', onClick: onTitle, 'aria-label': 'Go to Chat', className: 'm-title m-title-btn' } : { className: 'm-title' })}>
        <div className="m-title-main">
          {title}
          {onTitle && <Icon name="chevronDown" size={12} className="m-title-chev" />}
        </div>
        {sub && <div className="m-title-sub">{sub}</div>}
      </TitleTag>
      {right || <span className="m-brand-pad" />}
    </header>
  );
}

// A chat row. On Home (`showSpace`) it says where the chat is (Space › project; only the project when one Space's chip
// is on, `inSpace`) and its last event: the question it waits on or the reply it gave, else what you asked.
function AgentRow({ a, now, showSpace, inSpace, spaces, inProject }) {
  const space = spaces.find((s) => s.id === a.spaceId);
  const rootRun = inProject && runsInOf(a) === 'root';
  const event = showSpace ? a.lastReply || a.lastPrompt : a.lastPrompt;
  const finished = useApp((s) => !!s.done[a.id]); // it finished while you were away, until you open it
  return (
    <button
      type="button"
      className={cx('m-row', showSpace && 'm-row-home')}
      data-flip={a.id}
      onClick={() => openAgent(a.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, agentMenuItems(a));
      }}
    >
      <StatusDot agent={a} />
      <div className="m-row-main">
        <div className="m-row-line">
          {a.branchOf && <Icon name="branch" size={12} className="branch-mark" title={branchedFrom(a)} />}
          <span className="m-row-name">{a.name}</span>
          {rootRun && (
            <span className="root-mark" title={`Runs in ${rootLabel(space)}`}>
              <Icon name="home" size={11} />
            </span>
          )}
          {a.pinned && <Icon name="pin" size={12} className="m-pin" aria-label="Pinned" />}
          <span className="m-row-time">{relTime(a.lastActive, now)}</span>
        </div>
        {showSpace && space && (
          <div className="m-row-where">
            {inSpace ? projectTitle(space, a.projectId) || 'General' : `${space.title}${a.projectId ? ` › ${projectTitle(space, a.projectId)}` : ''}`}
          </div>
        )}
        <div className="m-row-sub">
          {finished && <span className="m-finished">Finished · </span>}
          {event ? <MessagePreview text={event} /> : STATUS_LABEL[a.status]}
        </div>
      </div>
    </button>
  );
}

// Home: every live chat from every Space, by what it needs from you (waiting longest first, then the busy and the open
// ones, newest first), then the last few asleep. Space chips narrow the list in place; the choice is kept.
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
  const machines = useApp((s) => s.machines);
  const showOther = useApp((s) => s.settings.showOther);
  const agents = useApp((s) => s.agents);
  const fixtures = useApp((s) => s.fixtures);
  const now = useNow();
  const scroll = useRef(null);
  const [filter, setFilterState] = useState(() => store.get('mobileSpace', null));
  const [more, setMore] = useState({});
  const shownSpaces = visibleSpaces({ spaces, settings: { showOther } });
  const sid = filter && shownSpaces.some((sp) => sp.id === filter) ? filter : null;
  const setFilter = (id) => {
    store.set('mobileSpace', id);
    setFilterState(id);
  };
  const live = agents.filter((a) => !a.archived && (!sid || a.spaceId === sid));
  // AJournal notes whose reminder has come wait in Needs you too, before the chats.
  const due = useApp(reminderNotes).filter((n) => isDue(n, now) && (!sid || n.spaceId === sid)).sort((x, y) => x.remindAt - y.remindAt);
  const reminders = due.map((n) => <ReminderRow key={n.id} note={n} now={now} spaces={spaces} inSpace={!!sid} />);
  const groups = useStableGroups(
    HOME_GROUPS.map(([key, title, order]) => {
      const list = live.filter((a) => liveGroup(a) === key).sort(order);
      return { key, title, items: key === 'asleep' ? list.slice(0, RECENT) : list };
    }).filter((g) => g.items.length),
    scroll,
  );
  useFlip(scroll);
  const c = counts(agents);
  return (
    <div className="m-screen">
      <TopBar
        title="Real"
        sub={`${c.working} working · ${c.needs_input} need input${fixtures ? ' · fixtures' : ''}`}
        left={
          <button type="button" className="m-back" aria-label="Go to Chat" onClick={() => openSwitcher(true)}>
            <Icon name="search" size={18} />
          </button>
        }
        right={
          <>
            <JournalButton />
            <button type="button" className="m-mode" onClick={() => go({ screen: 'map' })}>
              Map
            </button>
          </>
        }
      />
      <div className="m-scroll" ref={scroll}>
        {shownSpaces.length > 1 && (
          <div className="m-chips" role="tablist" aria-label="Space">
            {[{ id: null, title: 'All' }, ...shownSpaces].map((sp) => {
              const waiting = agents.filter((a) => !a.archived && a.status === 'needs_input' && (!sp.id || a.spaceId === sp.id)).length;
              return (
                <button key={sp.id || 'all'} type="button" role="tab" aria-selected={sid === sp.id} className={cx('m-chip', sid === sp.id && 'on')} onClick={() => setFilter(sp.id)}>
                  {sp.title}
                  {waiting > 0 && <span className="m-chip-badge" title={`${waiting} need input`}>{waiting}</span>}
                </button>
              );
            })}
          </div>
        )}
        {due.length > 0 && !groups.some((g) => g.key === 'needs') && (
          <section className="m-group" data-group="needs">
            <div className="m-section">
              Needs you <span className="m-section-count">{due.length}</span>
            </div>
            {reminders}
          </section>
        )}
        {groups.map((g) => {
          const all = more[g.key] || g.items.length <= GROUP_LIMIT + 1;
          const shown = all ? g.items : g.items.slice(0, GROUP_LIMIT);
          return (
            <section key={g.key} className="m-group" data-group={g.key}>
              <div className="m-section">
                {g.title} <span className="m-section-count">{g.key === 'asleep' ? '' : g.items.length + (g.key === 'needs' ? due.length : 0)}</span>
              </div>
              {g.key === 'needs' && reminders}
              {shown.map((a) => (
                <AgentRow key={a.id} a={a} now={now} showSpace inSpace={!!sid} spaces={spaces} />
              ))}
              {!all && (
                <button type="button" className="m-more" onClick={() => setMore({ ...more, [g.key]: true })}>
                  Show {g.items.length - shown.length} more
                </button>
              )}
            </section>
          );
        })}
        {!groups.length && !due.length && <div className="pane-empty muted">{sid ? 'No chats in this Space yet.' : 'No chats yet.'}</div>}
        <div className="m-section m-section-add">
          Spaces
          <button type="button" className="m-section-plus m-new-space" aria-label="New Space" title="New Space" onClick={openNewSpaceScreen}>
            <Icon name="plus" size={15} />
          </button>
        </div>
        {shownSpaces.map((sp) => {
          const cc = counts(agents.filter((a) => a.spaceId === sp.id));
          return (
            <button type="button" key={sp.id} className="m-row m-space-row" onClick={() => go({ screen: 'space', spaceId: sp.id })}>
              <span className="m-space-badge">{initials(sp.title)}</span>
              <div className="m-row-main">
                <div className="m-row-line">
                  <span className="m-row-name">{sp.title}</span>
                  <GroupCounts list={agents.filter((a) => a.spaceId === sp.id)} />
                </div>
                <div className="m-row-sub">
                  {cc.total} chats · {sp.projects.length} projects
                  {sp.machine && ` · ${machineLine(machineFor(sp, { machines }))}`}
                </div>
              </div>
              <Icon name="chevronRight" size={16} className="m-chev" />
            </button>
          );
        })}
        {/* push is for a phone's browser; Real.app (its narrow window shows this page) notifies natively */}
        {!isApp() && (
          <>
            <div className="m-section">This device</div>
            <MobileNotify />
          </>
        )}
      </div>
    </div>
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

function MobileNotify() {
  const [st, setSt] = useState(null);
  const [key, setKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const reload = () => pushStatus().then(setSt, () => setSt({ state: 'unsupported', reason: 'browser' }));
  useEffect(() => {
    reload();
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
  const [tag, text] = NOTIFY[k];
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

function MobileSpace({ id }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === id) || null);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const collapsed = useApp((s) => s.collapsed);
  const sortBy = useApp((s) => s.projectSort.phone);
  const [older, setOlder] = useState({}); // group key -> "Show N older" was tapped (this visit only)
  const [adding, setAdding] = useState(false); // the New project field at the top of Projects
  const now = useNow();
  const scroll = useRef(null);
  const mine = space ? agents.filter((a) => a.spaceId === id && !a.archived) : [];
  const projectIds = space ? [...new Set([...space.projects.map((p) => p.id), ...mine.map((a) => a.projectId).filter(Boolean)])] : [];
  // Projects with chats in the order of the ↑↓ menu (Recent activity unless changed on this device), then the empty
  // ones A–Z (folded until opened), General last. An open one starts with a "New chat" row. General is there without
  // chats too (folded), as in the sidebar, so a Space's first chat can start in it. The keys are the sidebar's, so a
  // project folded in the narrow window is folded on the Mac too.
  const all = projectIds.map((pid) => ({ key: `p:${id}/${pid}`, pid, title: projectTitle(space, pid), items: sortChats(mine.filter((a) => a.projectId === pid)), inProject: true }));
  const sorted = sortProjects(all, sortBy);
  const general = sortChats(mine.filter((a) => !a.projectId));
  if (general.length || (space && !space.virtual)) sorted.push({ key: `sec:${id}:chats`, pid: null, title: 'General', items: general });
  const groups = useStableGroups(sorted, scroll, sortBy);
  useFlip(scroll);
  if (!space) return <MobileHome />;
  const canAdd = !!space.root && !space.virtual;
  const canChat = !space.virtual; // chats outside every Space start from the Space they go in
  const projectGroups = groups.filter((g) => g.inProject);
  const rest = groups.filter((g) => !g.inProject);
  // the long-press (and right-click) menu of a project's row
  const projectMenu = (g, folded, newChat) => {
    const path = g.pid && space.projects.find((p) => p.id === g.pid)?.path;
    return [
      newChat && { label: `New Chat in ${g.title}`, run: newChat },
      { label: folded ? 'Expand' : 'Collapse', run: () => toggleCollapsed(g.key, !folded) },
      g.pid && { label: 'Show on Map', run: () => openMapAt(id, g.pid) },
      path && { separator: true },
      path && { label: 'Copy Path', run: () => copy(path, 'Path copied') },
    ].filter(Boolean);
  };
  const group = (g) => {
    const folded = collapsed[g.key] ?? !g.items.length;
    const split = older[g.key] ? { shown: g.items, older: [] } : splitOlder(g.items, now);
    const newChat = canChat ? () => openNewForm({ spaceId: id, projectId: g.pid }) : null;
    return (
      <section key={g.key} className="m-group m-project" data-empty={g.items.length ? undefined : ''}>
        <ProjectRow g={g} folded={folded} now={now} onClick={() => toggleCollapsed(g.key, !folded)} onNew={newChat} menu={() => projectMenu(g, folded, newChat)} />
        {!folded && (
          <>
            {newChat && (
              <button type="button" className="m-more m-add m-new-chat-row" onClick={newChat}>
                <Icon name="plus" size={13} /> New chat
              </button>
            )}
            {split.shown.map((a) => (
              <AgentRow key={a.id} a={a} now={now} spaces={spaces} inProject={g.inProject} />
            ))}
            {split.older.length > 0 && (
              <button type="button" className="m-more" onClick={() => setOlder({ ...older, [g.key]: true })}>
                Show {split.older.length} older
              </button>
            )}
          </>
        )}
      </section>
    );
  };
  return (
    <div className="m-screen">
      <TopBar
        title={space.title}
        sub={shortPath(space.root)}
        onBack={() => go({ screen: 'home' })}
        right={
          <>
            <JournalButton />
            <button type="button" className="m-mode" onClick={() => setState({ mobile: { ...getState().mobile, screen: 'map' }, mapFocus: { spaceId: id, projectId: null, nonce: Date.now() } })}>
              Map
            </button>
            {!space.virtual && (
              <button type="button" className="m-back" aria-label="Space actions" onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openContextMenu(r.right - 180, r.bottom, [{ label: 'Rename Space…', run: () => openRenameSpace(id) }]);
              }}>
                <Icon name="more" size={20} />
              </button>
            )}
          </>
        }
      />
      <div className="m-scroll" ref={scroll}>
        {(canAdd || projectGroups.length > 0) && (
          <div className="m-section m-section-add m-projects-head">
            Projects
            <button type="button" className="m-section-plus m-project-sort" aria-label="Sort Projects" title="Sort Projects" onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openContextMenu(r.right - 170, r.bottom, projectSortMenu('phone'));
            }}>
              <Icon name="sort" size={15} />
            </button>
            {canAdd && (
              <button type="button" className="m-section-plus m-new-project" aria-label="New project" title="New project" onClick={() => setAdding(true)}>
                <Icon name="plus" size={15} />
              </button>
            )}
          </div>
        )}
        {adding && <NewProjectField space={space} onDone={() => setAdding(false)} />}
        {projectGroups.map(group)}
        {canAdd && !projectGroups.length && !adding && (
          <button type="button" className="m-more m-add" onClick={() => setAdding(true)}>
            <Icon name="plus" size={13} /> New project
          </button>
        )}
        {rest.map(group)}
        {!mine.length && <div className="pane-empty muted">No chats in this Space.</div>}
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

// A project in a Space (and General): its name and its newest chat with when; how many chats wait for you (amber) and
// work (blue), then how many it has; the chevron turns when it is open. A tap opens or folds it; "+" at the end starts
// a chat in it, as in the sidebar; a long press (or a right click in the Mac's narrow window) opens its menu. Without
// chats it is dimmed (CSS, data-empty).
function ProjectRow({ g, folded, now, onClick, onNew, menu }) {
  const c = counts(g.items);
  const newest = g.items.reduce((n, a) => ((a.lastActive || 0) > (n?.lastActive || 0) ? a : n), null);
  const hold = useRef(null); // {timer, x, y} while a press may become a long press
  const held = useRef(false); // the press opened the menu: its click does not fold the project
  const cancel = () => {
    clearTimeout(hold.current?.timer);
    hold.current = null;
  };
  return (
    <div className="m-project-head">
      <button
        type="button"
        className="m-project-row"
        aria-expanded={!folded}
        onClick={() => {
          if (held.current) held.current = false;
          else onClick();
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          held.current = false;
          const { clientX: x, clientY: y } = e;
          hold.current = {
            x,
            y,
            timer: setTimeout(() => {
              held.current = true;
              hold.current = null;
              openContextMenu(x, y, menu());
            }, 450),
          };
        }}
        onPointerMove={(e) => hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 8 && cancel()}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        // no mouse click after a long press on a touch screen
        onTouchEnd={(e) => held.current && e.preventDefault()}
        onContextMenu={(e) => {
          e.preventDefault();
          cancel();
          if (held.current) return; // the long press already opened it (Android sends both)
          openContextMenu(e.clientX, e.clientY, menu());
        }}
      >
        <span className="m-project-main">
          <span className="m-group-title">{g.title}</span>
          {newest && (
            <span className="m-project-sub">
              {newest.name} · {relTime(newest.lastActive, now)}
            </span>
          )}
        </span>
        {c.needs_input > 0 && <span className="m-project-badge needs" title="need input">{c.needs_input}</span>}
        {c.working > 0 && <span className="m-project-badge working" title="working">{c.working}</span>}
        {g.items.length > 0 && <span className="m-project-count">{g.items.length}</span>}
        <Icon name="chevronRight" size={14} className={cx('m-group-chev', !folded && 'open')} />
      </button>
      {onNew && (
        <button type="button" className="m-project-add" aria-label={`New chat in ${g.title}`} title={`New chat in ${g.title}`} onClick={onNew}>
          <Icon name="plus" size={15} />
        </button>
      )}
    </div>
  );
}

function MobileMap() {
  const back = getState().mobile.spaceId ? 'space' : 'home';
  return (
    <div className="m-screen m-map">
      <TopBar title="Map" sub="tap a region to zoom, a chat for details" onBack={() => go({ screen: back })} />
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
  const [mode, setMode] = useState('chat');
  const view = mode === 'terminal' && canTerm ? 'terminal' : 'chat';
  const chat = useChat(id, view === 'chat', agent?.status === 'working');
  const [text, setText] = useState('');
  const next = useApp((s) => nextWaiting(s.agents, id));
  useEffect(() => noteOpened(id), [id]);
  const back = () => backFromChat(agent);
  // the terminal: keys and text go straight over its socket
  const sendKey = (seq) => getSession(id).send(seq);
  const submit = () => {
    if (!text) {
      sendKey('\r');
      return;
    }
    getSession(id).submitText(text);
    setText('');
  };
  const where = chat.loaded ? viaLabel(chat.sendVia) : null;
  const sub = agent ? [STATUS_LABEL[agent.status], agent.projectId ? projectTitle(space, agent.projectId) : space?.title, where].filter(Boolean).join(' · ') : '';
  return (
    <div className="m-screen m-agent">
      <TopBar
        title={
          <>
            {agent && <StatusDot agent={agent} />} {agent ? agent.name : id.slice(0, 8)}
          </>
        }
        sub={sub}
        onBack={back}
        onHoldBack={() => openSwitcher(false)}
        onTitle={() => openSwitcher(false)}
        right={
          agent ? (
            <button
              type="button"
              className="m-back"
              aria-label="Actions"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openContextMenu(r.right - 180, r.bottom, agentMenuItems(agent).filter((i) => !['Open', 'Open to the Side'].includes(i.label)));
              }}
            >
              <Icon name="more" size={20} />
            </button>
          ) : null
        }
      />
      <div className="m-seg-bar">
        <div className="m-seg" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'chat'} className={cx('m-seg-btn', view === 'chat' && 'on')} onClick={() => setMode('chat')}>
            Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'terminal'}
            className={cx('m-seg-btn', view === 'terminal' && 'on')}
            disabled={!canTerm}
            title={canTerm ? undefined : 'Only chats running in the background have a terminal here'}
            onClick={() => setMode('terminal')}
          >
            Terminal
          </button>
        </div>
        {next && (
          <button type="button" className="m-next" onClick={() => switchTo(next.id)} title={`${next.name} needs input`} aria-label={`Next: ${next.name} needs input`}>
            <StatusDot state="needs_input" /> Next
          </button>
        )}
      </div>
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
          <div className="m-keys">
            {KEYS.map(([label, seq]) => (
              <button key={label} type="button" className="m-key" onPointerDown={(e) => e.preventDefault()} onClick={() => sendKey(seq)}>
                {label}
              </button>
            ))}
          </div>
          <form
            className="m-input"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              className={cx('input', 'm-text')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`Message ${agent.name}`}
              enterKeyHint="send"
              autoCapitalize="sentences"
              autoComplete="off"
            />
            <button type="submit" className="btn primary m-send" onPointerDown={(e) => e.preventDefault()}>
              Send
            </button>
          </form>
        </>
      )}
    </div>
  );
}
