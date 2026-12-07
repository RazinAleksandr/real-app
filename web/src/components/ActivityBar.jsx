import Icon from '../icons.jsx';
import {
  useApp, selectSpace, showSidebarView, openMapAt, openSettings, openUsage, visibleSpaces, inboxItems, activeTabKey, screenTabs,
  openSpaceBeside, spacesSideBySide, openContextMenu, setSpaceDrag,
} from '../state.js';
import { initials, cx, MOD, spaceAccent, SPACE_DND } from '../lib.js';

export default function ActivityBar() {
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const agents = useApp((s) => s.agents);
  const done = useApp((s) => s.done);
  const selected = useApp((s) => s.selectedSpaceId);
  const view = useApp((s) => s.sidebarView);
  const visible = useApp((s) => s.sidebarVisible);
  const remoteOn = useApp((s) => !!s.remote?.enabled);
  const mapActive = useApp((s) => activeTabKey(s) === 'map');
  const settingsActive = useApp((s) => activeTabKey(s) === 'settings');
  const usageActive = useApp((s) => activeTabKey(s) === 'usage');
  const groups = useApp((s) => s.groups);
  const screens = useApp((s) => s.screens);
  const theme = useApp((s) => s.resolvedTheme);

  const list = visibleSpaces({ spaces, settings: { showOther } });
  const inboxCount = inboxItems({ agents, done }).length;
  const clickSpace = (e, id) => (e.altKey ? openSpaceBeside(id) : selectSpace(id, { toggle: true }));
  const beside = spacesSideBySide({ groups }) || [];
  const spaceMenu = (e, sp) => {
    e.preventDefault();
    const shown = beside.includes(sp.id) || (!beside.length && sp.id === selected);
    openContextMenu(e.clientX, e.clientY, [
      { label: 'Open', run: () => selectSpace(sp.id) },
      beside.includes(sp.id)
        ? { label: 'Close This Side', kbd: '⌥-click', run: () => openSpaceBeside(sp.id) }
        : { label: 'Open Beside', kbd: '⌥-click', run: () => openSpaceBeside(sp.id), disabled: shown },
    ]);
  };

  return (
    <nav className="activity-bar" aria-label="Activity bar">
      <div className="ab-top">
        {list.map((sp) => {
          const needs = agents.filter((a) => a.spaceId === sp.id && a.status === 'needs_input' && !a.archived).length;
          const working = agents.some((a) => a.spaceId === sp.id && a.status === 'working' && !a.archived);
          const mine = selected === sp.id;
          const active = mine && visible && view === 'space';
          const tabs = screenTabs(sp.id, { selectedSpaceId: selected, groups, screens }).length;
          const notes = [needs && `${needs} need input`, tabs && `${tabs} tab${tabs === 1 ? '' : 's'} open on its screen`].filter(Boolean);
          const paired = beside.includes(sp.id) && !mine;
          return (
            <button
              key={sp.id}
              type="button"
              data-space={sp.id}
              className={cx('ab-item ab-space', active && 'active', mine && 'selected', paired && 'paired')}
              style={{ '--space': spaceAccent(spaces, sp.id, theme) }}
              title={`${sp.title}${notes.length ? ` — ${notes.join(', ')}` : ''}\n⌥-click: ${beside.includes(sp.id) ? 'close its side' : 'show beside the current Space'}\nDrag onto the left or right half of the window to open it there`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(SPACE_DND, sp.id);
                e.dataTransfer.effectAllowed = 'move';
                setSpaceDrag(sp.id);
              }}
              onDragEnd={() => setSpaceDrag(null)}
              onClick={(e) => clickSpace(e, sp.id)}
              onContextMenu={(e) => spaceMenu(e, sp)}
            >
              <span className="ab-initials">{initials(sp.title)}</span>
              {tabs > 0 && <span className="ab-screen" />}
              {needs > 0 && <span className="ab-badge warn">{needs}</span>}
              {!needs && working && <span className="ab-working" />}
            </button>
          );
        })}
        <div className="ab-sep" />
        <button type="button" className={cx('ab-item ab-map', mapActive && 'active-tab')} title={`Map (${MOD}G)`} onClick={() => openMapAt()}>
          <Icon name="graph" size={22} strokeWidth={1.1} />
        </button>
        <button
          type="button"
          className={cx('ab-item', visible && view === 'inbox' && 'active')}
          title={`Inbox (${MOD}I)`}
          onClick={() => showSidebarView('inbox')}
        >
          <Icon name="inbox" size={22} strokeWidth={1.1} />
          {inboxCount > 0 && <span className="ab-badge">{inboxCount}</span>}
        </button>
      </div>
      <div className="ab-bottom">
        <button
          type="button"
          className={cx('ab-item', visible && view === 'remote' && 'active')}
          title={`Remote access: ${remoteOn ? 'on' : 'off'}`}
          onClick={() => showSidebarView('remote')}
        >
          <Icon name="remote" size={22} strokeWidth={1.1} />
          {remoteOn && <span className="ab-on" />}
        </button>
        <button type="button" className={cx('ab-item ab-usage', usageActive && 'active-tab')} title="Usage: limits and cost per account" onClick={openUsage}>
          <Icon name="gauge" size={22} strokeWidth={1.1} />
        </button>
        <button type="button" className={cx('ab-item ab-settings', settingsActive && 'active-tab')} title={`Settings (${MOD},)`} onClick={openSettings}>
          <Icon name="settings" size={22} strokeWidth={1.1} />
        </button>
      </div>
    </nav>
  );
}
