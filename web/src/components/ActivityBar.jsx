import Icon from '../icons.jsx';
import {
  useApp, getState, setState, listShown, selectSpace, showSidebarView, openMapAt, openSettings, openUsage, visibleSpaces, inboxItems, activeTabKey, screenTabs,
  openSpaceBeside, spacesSideBySide, openContextMenu, setSpaceDrag, assignSpace, openNewSpace, openRenameSpace, removeSpace, toggleJournal, openBoard, remoteAccess,
  openWall, addToWall,
  machineFor, machineLine, openConnectServer, openConnectPhone,
} from '../state.js';
import { RELAY_MODE } from '../api.js';
import { useChatNoteCount } from './Journal.jsx';
import { proactiveMenuItems } from '../menus.js';
import { useState } from 'react';
import { initials, cx, ALT_CLICK, MOD, isMac, spaceAccent, SPACE_DND, AGENT_DND, WALL_KBD } from '../lib.js';

export default function ActivityBar() {
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  useApp((s) => s.machines); // a Space of another machine shows its name and whether it is online
  const agents = useApp((s) => s.agents);
  const done = useApp((s) => s.done);
  const notes = useApp((s) => s.notes); // a note whose reminder has come counts too
  const selected = useApp((s) => s.selectedSpaceId);
  const view = useApp((s) => s.sidebarView);
  const remote = useApp(remoteAccess);
  const mapActive = useApp((s) => activeTabKey(s) === 'map');
  const boardActive = useApp((s) => activeTabKey(s) === 'board');
  const wallActive = useApp((s) => activeTabKey(s) === 'wall');
  const [wallDrop, setWallDrop] = useState(false); // a chat dragged over the Wall's button: Add to Wall
  const settingsActive = useApp((s) => activeTabKey(s) === 'settings');
  const usageActive = useApp((s) => activeTabKey(s) === 'usage');
  const groups = useApp((s) => s.groups);
  const screens = useApp((s) => s.screens);
  const theme = useApp((s) => s.resolvedTheme);
  const journalOpen = useApp((s) => s.journalOpen);
  const chatNotes = useChatNoteCount();
  // The mobile layout: the Spaces are in its list, so the bar starts with Chats, and each button has its name. In a
  // narrow window it stands at the bottom (not under an open chat, which takes the whole height).
  const simple = useApp((s) => s.simple);
  const narrow = useApp((s) => s.narrow);
  const listOn = useApp((s) => (s.simple ? listShown(s) : s.sidebarVisible));
  const chatActive = useApp((s) => /^(agent|draft):/.test(activeTabKey(s) || ''));
  const name = (text) => simple && <span className="ab-label">{text}</span>;
  // In a narrow window the list is a screen of its own: only what is on view is marked.
  const on = (tab) => tab && !(narrow && listOn);

  const list = visibleSpaces({ spaces, settings: { showOther } });
  const [dropOn, setDropOn] = useState(null); // the Space a chat is being dragged over (Move to Space)
  const chatDrag = (e) => e.dataTransfer.types.includes(AGENT_DND);
  const inboxCount = inboxItems({ agents, done, notes }).length;
  const clickSpace = (e, id) => (e.altKey ? openSpaceBeside(id) : selectSpace(id, { toggle: true }));
  const beside = spacesSideBySide({ groups }) || [];
  const spaceMenu = (e, sp) => {
    e.preventDefault();
    const shown = beside.includes(sp.id) || (!beside.length && sp.id === selected);
    openContextMenu(e.clientX, e.clientY, [
      { label: 'Open', run: () => selectSpace(sp.id) },
      beside.includes(sp.id)
        ? { label: 'Close This Side', kbd: ALT_CLICK, run: () => openSpaceBeside(sp.id) }
        : { label: 'Open Beside', kbd: ALT_CLICK, run: () => openSpaceBeside(sp.id), disabled: shown },
      { separator: true },
      { label: 'New Space…', run: () => openNewSpace() },
      !RELAY_MODE && { label: 'Add Computer…', run: () => openConnectServer() },
      !sp.virtual && { label: 'Rename Space…', run: () => openRenameSpace(sp.id) },
      !sp.virtual && { label: 'Remove Space…', run: () => removeSpace(sp.id) },
      ...(!sp.virtual ? proactiveMenuItems(sp.id) : []),
    ]);
  };

  if (narrow && chatActive && !listOn) return null;
  const chats = () => {
    const m = getState().mobile;
    if (listOn && view === 'space' && (m.screen === 'space' || m.screen === 'project')) setState({ mobile: { ...m, screen: 'home', spaceId: null, projectId: null } });
    else showSidebarView('space', { toggle: !narrow });
  };
  const more = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(r.right - 180, r.top - 110, [
      { label: 'Remote', run: () => showSidebarView('remote') },
      { label: 'Usage', run: openUsage },
      { label: 'Settings', kbd: `${MOD},`, run: () => openSettings() },
    ]);
  };

  return (
    <nav className="activity-bar" aria-label="Activity bar">
      <div className="ab-top">
        {simple && (
          <button type="button" className={cx('ab-item ab-chats', (narrow ? listOn && view === 'space' : chatActive) && 'active-tab')} title={`Chats (${MOD}B)`} onClick={chats}>
            <Icon name="chat" size={22} strokeWidth={1.1} />
            {name('Chats')}
          </button>
        )}
        {!simple && list.map((sp) => {
          const needs = agents.filter((a) => a.spaceId === sp.id && a.status === 'needs_input' && !a.archived).length;
          const working = agents.some((a) => a.spaceId === sp.id && a.status === 'working' && !a.archived);
          const mine = selected === sp.id;
          const active = mine && listOn && view === 'space';
          const tabs = screenTabs(sp.id, { selectedSpaceId: selected, groups, screens }).length;
          const notes = [needs && `${needs} need input`, tabs && `${tabs} tab${tabs === 1 ? '' : 's'} open on its screen`].filter(Boolean);
          const paired = beside.includes(sp.id) && !mine;
          const mc = machineFor(sp);
          return (
            <button
              key={sp.id}
              type="button"
              data-space={sp.id}
              className={cx('ab-item ab-space', active && 'active', mine && 'selected', paired && 'paired', dropOn === sp.id && 'chat-drop', mc && mc.status !== 'online' && 'offline')}
              style={{ '--space': spaceAccent(spaces, sp.id, theme) }}
              title={`${sp.title}${mc ? ` · ${machineLine(mc)}` : ''}${notes.length ? ` — ${notes.join(', ')}` : ''}\n${ALT_CLICK}: ${beside.includes(sp.id) ? 'close its side' : 'show beside the current Space'}\nDrag onto the left or right half of the window to open it there`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(SPACE_DND, sp.id);
                e.dataTransfer.effectAllowed = 'move';
                setSpaceDrag(sp.id);
              }}
              onDragEnd={() => setSpaceDrag(null)}
              onDragOver={(e) => {
                if (!chatDrag(e) || sp.virtual) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropOn !== sp.id) setDropOn(sp.id);
              }}
              onDragLeave={() => dropOn === sp.id && setDropOn(null)}
              onDrop={(e) => {
                setDropOn(null);
                const id = chatDrag(e) && e.dataTransfer.getData(AGENT_DND);
                if (!id || sp.virtual) return;
                e.preventDefault();
                assignSpace(id, sp.id);
              }}
              onClick={(e) => clickSpace(e, sp.id)}
              onContextMenu={(e) => spaceMenu(e, sp)}
            >
              <span className="ab-initials">{initials(sp.title)}</span>
              {tabs > 0 && <span className="ab-screen" />}
              {needs > 0 && <span className="ab-badge warn">{needs}</span>}
              {!needs && working && <span className="ab-working" />}
              {mc && <span className={cx('ab-machine', mc.status)} aria-hidden="true"><Icon name="globe" size={9} strokeWidth={1.6} /></span>}
            </button>
          );
        })}
        <button
          type="button"
          className="ab-item ab-add"
          title={RELAY_MODE ? 'New Space: a folder you work in; its folders are its projects' : 'New Space, Add Computer (Real on another computer) or Connect iPhone'}
          onMouseDown={(e) => e.preventDefault()} // the keyboard stays where it was: the window gives it back there
          onClick={(e) => {
            if (RELAY_MODE) return openNewSpace();
            const r = e.currentTarget.getBoundingClientRect();
            openContextMenu(r.right + 4, r.top, [
              { label: 'New Space…', run: () => openNewSpace() },
              { label: 'Add Computer…', run: () => openConnectServer() },
              { label: 'Connect iPhone…', run: () => openConnectPhone() },
            ]);
          }}
        >
          <span className="ab-add-box">
            <Icon name="plus" size={16} strokeWidth={1.4} />
          </span>
        </button>
        <div className="ab-sep" />
        <button
          type="button"
          className={cx('ab-item ab-journal', journalOpen && 'active-tab')}
          title={`AJournal${isMac ? ` (${MOD}J)` : ''}${chatNotes ? `: ${chatNotes} note${chatNotes === 1 ? '' : 's'} about this chat` : ''}`}
          aria-pressed={journalOpen}
          onClick={() => toggleJournal()}
        >
          <Icon name="journal" size={22} strokeWidth={1.1} />
          {chatNotes > 0 && !journalOpen && <span className="ab-note-dot" />}
          {name('AJournal')}
        </button>
        <button type="button" className={cx('ab-item ab-map', on(mapActive) && 'active-tab')} title={`Map (${MOD}G)`} onClick={() => openMapAt()}>
          <Icon name="graph" size={22} strokeWidth={1.1} />
          {name('Map')}
        </button>
        <button type="button" className={cx('ab-item ab-board', on(boardActive) && 'active-tab')} title="Board: sketch with boxes, arrows and sticky notes, then hand it to a chat" onClick={() => openBoard()}>
          <Icon name="board" size={22} strokeWidth={1.1} />
          {name('Board')}
        </button>
        <button
          type="button"
          className={cx('ab-item ab-wall', on(wallActive) && 'active-tab', wallDrop && 'chat-drop')}
          title={`Wall (${WALL_KBD.open}): several chats at once, each a live terminal\nDrop a chat here to add it`}
          onClick={() => openWall()}
          onDragOver={(e) => {
            if (!chatDrag(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move'; // the sidebar's drag allows a move only
            if (!wallDrop) setWallDrop(true);
          }}
          onDragLeave={() => setWallDrop(false)}
          onDrop={(e) => {
            setWallDrop(false);
            const id = chatDrag(e) && e.dataTransfer.getData(AGENT_DND);
            if (!id) return;
            e.preventDefault();
            addToWall([id]);
          }}
        >
          <Icon name="wall" size={22} strokeWidth={1.1} />
          {name('Wall')}
        </button>
        <button
          type="button"
          className={cx('ab-item ab-inbox', listOn && view === 'inbox' && 'active')}
          title={`Inbox (${MOD}I)`}
          onClick={() => showSidebarView('inbox')}
        >
          <Icon name="inbox" size={22} strokeWidth={1.1} />
          {name('Inbox')}
          {inboxCount > 0 && <span className="ab-badge">{inboxCount}</span>}
        </button>
        {simple && (
          <button type="button" className={cx('ab-item ab-more', (on(usageActive || settingsActive) || (listOn && view === 'remote')) && 'active-tab')} title="Remote, Usage, Settings" onClick={more}>
            <Icon name="more" size={22} strokeWidth={1.1} />
            {name('More')}
          </button>
        )}
      </div>
      <div className="ab-bottom">
        <button
          type="button"
          className={cx('ab-item', listOn && view === 'remote' && 'active')}
          title={`Remote access: ${remote}`}
          onClick={() => showSidebarView('remote')}
        >
          <Icon name="remote" size={22} strokeWidth={1.1} />
          {name('Remote')}
          {remote === 'on' && <span className="ab-on" />}
        </button>
        <button type="button" className={cx('ab-item ab-usage', on(usageActive) && 'active-tab')} title="Usage: limits and cost per account" onClick={openUsage}>
          <Icon name="gauge" size={22} strokeWidth={1.1} />
          {name('Usage')}
        </button>
        <button type="button" className={cx('ab-item ab-settings', on(settingsActive) && 'active-tab')} title={`Settings (${MOD},)`} onClick={() => openSettings()}>
          <Icon name="settings" size={22} strokeWidth={1.1} />
          {name('Settings')}
        </button>
      </div>
    </nav>
  );
}
