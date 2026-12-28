// The mobile layout on a computer and a tablet (SPEC.md "The mobile layout"): the desktop with less around it. The list
// of chats (the phone's, Mobile.jsx ListScreen) stands in the sidebar's place, and one bar with the open chat's name in
// the place of the tabs. The editor, AJournal's pane and the activity bar are the desktop's own.
import { useEffect } from 'react';
import Icon from '../icons.jsx';
import { sharedMenuItems } from '../share.js';
import { sharedLine } from './Share.jsx';
import {
  useApp, agentById, listBeside, listShown, setListWidth, showListOver, toggleSidebar, showSidebarView, activateTab, closeTab, closeOtherTabs,
  openContextMenu, toggleJournal, toggleChatNotes, setChatMode, openAgent, activeTabKey, getState, setState, realSpaces, newAgentHere, openPalette,
} from '../state.js';
import { cx, MOD, isMac, STATUS_LABEL, projectTitle } from '../lib.js';
import { agentMenuItems } from '../menus.js';
import { StatusDot, Kbd } from './common.jsx';
import Home from './Home.jsx';
import { StartPanel } from './SpaceDialog.jsx';
import { ChatView, useChat } from './Chat.jsx';
import { InboxView, RemoteView } from './Sidebar.jsx';
import { ListScreen, TermKeys } from './Mobile.jsx';
import { nextWaiting } from './Switcher.jsx';
import { AgentView, tabInfo } from './Editor.jsx';

// The list: the chats, or what the activity bar shows in the sidebar (Inbox, Remote). Beside the chat when both fit,
// else over it; a narrow window shows the one or the other.
export function SimpleList() {
  const view = useApp((s) => s.sidebarView);
  const width = useApp((s) => s.listWidth);
  const over = useApp((s) => !listBeside(s));
  const narrow = useApp((s) => s.narrow);
  const hasSpaces = useApp((s) => realSpaces(s).length > 0);
  useFollowOpenChat();
  return (
    <>
      {over && !narrow && <div className="s-list-dim" onClick={() => showListOver(false)} />}
      <aside className={cx('s-list', over && 'over')} style={{ width }} aria-label="Chats">
        {view === 'space' && (hasSpaces ? <ListScreen /> : <StartPanel />)}
        {view === 'inbox' && <InboxView />}
        {view === 'remote' && <RemoteView />}
        {!over && <ListSash />}
      </aside>
    </>
  );
}

// A chat opened from elsewhere (⌘K, the Map, a note): the list goes to where it is, as the sidebar does, and its row
// comes into view.
function useFollowOpenChat() {
  const id = useApp((s) => (/^agent:/.test(activeTabKey(s) || '') ? activeTabKey(s).slice(6) : null));
  const where = useApp((s) => (id ? `${agentById(id, s)?.spaceId || ''}/${agentById(id, s)?.projectId || ''}` : '/'));
  useEffect(() => {
    const [spaceId, projectId] = where.split('/');
    const m = getState().mobile;
    if (spaceId && (m.screen === 'space' ? m.spaceId !== spaceId : m.screen === 'project' && (m.spaceId !== spaceId || (m.projectId || '') !== projectId)))
      setState({ mobile: { ...m, spaceId, projectId: m.screen === 'project' ? projectId || null : null } });
    const list = document.querySelector('.s-list');
    // By offsets: a row on its way to a new place (useFlip) is still drawn at the old one.
    const at = () => {
      const row = list?.querySelector('.m-row.open');
      const box = row?.closest('.m-scroll');
      return box && { row, box, top: row.offsetTop, end: row.offsetTop + row.offsetHeight };
    };
    const show = () => {
      const p = at();
      if (!p) return;
      const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(p.row);
      const [top, end] = [p.top - parseFloat(scrollMarginTop), p.end + parseFloat(scrollMarginBottom)];
      if (top < p.box.scrollTop) p.box.scrollTop = top;
      else if (end > p.box.scrollTop + p.box.clientHeight) p.box.scrollTop = end - p.box.clientHeight;
    };
    const t = requestAnimationFrame(show);
    if (!id || !list) return () => cancelAnimationFrame(t);
    // Chats that start to need you come in above and push the row down: it stays in view, unless the list was scrolled
    // away from it.
    let seen = true;
    const onScroll = () => {
      const p = at();
      seen = !!p && p.top >= p.box.scrollTop && p.end <= p.box.scrollTop + p.box.clientHeight;
    };
    const keep = () => seen && show();
    const rows = new MutationObserver(keep);
    const size = new ResizeObserver(keep);
    rows.observe(list, { childList: true, subtree: true });
    size.observe(list);
    list.addEventListener('scroll', onScroll, true);
    return () => {
      cancelAnimationFrame(t);
      rows.disconnect();
      size.disconnect();
      list.removeEventListener('scroll', onScroll, true);
    };
  }, [id, where]);
}

function ListSash() {
  const onPointerDown = (e) => {
    e.preventDefault();
    const el = e.currentTarget;
    const left = el.parentElement.getBoundingClientRect().left;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing-col');
    const move = (ev) => setListWidth(ev.clientX - left);
    const up = () => {
      el.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing-col');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
    el.addEventListener('pointercancel', up, { once: true });
  };
  return <div className="sash sash-v" onPointerDown={onPointerDown} onDoubleClick={() => setListWidth(340)} />;
}

// The open chat in one bar: the list's button (Back in a narrow window), the name (a click lists everything open here,
// as the tabs do on the desktop), Terminal or Chat, and the actions. The Map, a Board or Settings have none: the
// activity bar says which is open, and they have their own tools.
export function SimpleBar({ gi, group }) {
  const spaceId = useApp((s) => group.space || s.selectedSpaceId);
  const agents = useApp((s) => s.agents);
  const historyAgents = useApp((s) => s.historyAgents);
  const narrow = useApp((s) => s.narrow);
  const listOn = useApp((s) => listShown(s));
  const mode = useApp((s) => s.chatMode);
  const key = group.active || '';
  const info = tabInfo(key, agents, historyAgents, spaceId);
  const agent = info.agent;
  const notesOpen = useApp((s) => s.journalOpen && (!agent || (s.journalAt?.kind === 'chat' && s.journalAt.id === agent.id)));
  const space = useApp((s) => (agent ? s.spaces.find((sp) => sp.id === agent.spaceId) : null));
  const next = useApp((s) => (agent ? nextWaiting(s.agents, agent.id) : null));
  const sub = agent ? [STATUS_LABEL[agent.status], space?.title, agent.projectId && projectTitle(space, agent.projectId)].filter(Boolean).join(' · ') : info.shared ? sharedLine(info.shared) : '';
  if (!/^(agent|draft|shared):/.test(key)) return null;
  const openTabs = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(r.left, r.bottom + 2, [
      ...group.tabs.map((k, i) => ({ label: tabInfo(k, agents, historyAgents, spaceId).label, kbd: i < 9 ? `${MOD}${i + 1}` : undefined, checked: k === key, run: () => activateTab(gi, k) })),
      { separator: true },
      { label: 'Close', kbd: `${MOD}W`, run: () => closeTab(gi, key) },
      { label: 'Close Others', disabled: group.tabs.length < 2, run: () => closeOtherTabs(gi, key) },
    ]);
  };
  const actions = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(r.right - 200, r.bottom + 2, info.shared ? sharedMenuItems(info.shared, { open: false }) : [
      ...(narrow && next ? [{ label: `Next: ${next.name}`, run: () => openAgent(next.id) }, { separator: true }] : []), // no room for its button
      ...agentMenuItems(agent).filter((i) => i.label !== 'Open'),
    ]);
  };
  const listLabel = narrow ? 'Chats' : listOn ? 'Hide List' : 'Show List';
  return (
    <header className="s-bar">
      {gi === 0 && (
        <button type="button" className="s-btn s-list-btn" aria-label={listLabel} title={`${listLabel} (${MOD}B)`} onClick={() => (narrow ? showSidebarView('space', { toggle: false }) : toggleSidebar())}>
          <Icon name={narrow ? 'back' : 'sidebar'} size={16} />
        </button>
      )}
      <button type="button" className="s-title" title="What is open here" onClick={openTabs}>
        {info.icon}
        <span className="s-name">{info.label}</span>
        {group.tabs.length > 1 && <Icon name="chevronDown" size={11} className="s-chev" />}
        {sub && <span className="s-sub">{sub}</span>}
      </button>
      {next && !narrow && (
        <button type="button" className="s-next" onClick={() => openAgent(next.id)} title={`${next.name} needs input`} aria-label={`Next: ${next.name} needs input`}>
          <StatusDot state="needs_input" /> Next
        </button>
      )}
      {agent && (
        <div className="s-seg" role="tablist" aria-label="View">
          {[['terminal', 'Terminal'], ['chat', 'Chat']].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id} className={cx('s-seg-btn', mode === id && 'on')} onMouseDown={(e) => e.preventDefault()} onClick={() => setChatMode(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="s-btn s-journal-btn" aria-label="AJournal" aria-pressed={notesOpen} title={agent ? 'Notes this chat can use' : `AJournal${isMac ? ` (${MOD}J)` : ''}`} onClick={() => (agent ? toggleChatNotes(agent.id) : toggleJournal())}>
        <Icon name="journal" size={16} />
      </button>
      {(agent || info.shared) && (
        <button type="button" className="s-btn s-more" aria-label="Actions" title="Actions" onClick={actions}>
          <Icon name="more" size={16} />
        </button>
      )}
    </header>
  );
}

// A chat as messages instead of its terminal. What needs the keys (a permission, a menu) is answered in the terminal.
export function SimpleChat({ id, active }) {
  const touch = useApp((s) => s.touch); // fingers have no keyboard for the terminal: the chat's own Keys stay
  const agent = useApp((s) => agentById(id, s));
  const chat = useChat(id, !!agent, agent?.status === 'working');
  if (!agent) return <AgentView id={id} active={active} />; // looks it up
  return (
    <div className="s-chat">
      <ChatView agent={agent} chat={chat} onTerminal={touch ? null : () => setChatMode('terminal')} />
    </div>
  );
}

// The keys fingers do not have, under the terminal.
export function TouchKeys({ id }) {
  const agent = useApp((s) => agentById(id, s));
  return agent?.attachable ? <TermKeys agent={agent} /> : null;
}

// Nothing is open (the last chat was closed): one line and the way on. What needs you is in the list beside it; the
// Home page, with the Spaces and the guide, is under the Real button.
export function SimpleEmpty() {
  const hasSpaces = useApp((s) => realSpaces(s).length > 0);
  if (!hasSpaces) return <Home />; // the welcome
  return (
    <div className="s-empty">
      <p>No chat is open</p>
      <button type="button" className="btn primary" onClick={() => newAgentHere()}>
        New Chat <Kbd>{['Mod', 'N']}</Kbd>
      </button>
      <button type="button" className="link" onClick={() => openPalette()}>
        Find a chat <Kbd>{['Mod', 'K']}</Kbd>
      </button>
    </div>
  );
}
