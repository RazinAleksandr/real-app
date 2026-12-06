import Icon from '../icons.jsx';
import {
  useApp, selectSpace, showSidebarView, openMapAt, openSettings, visibleSpaces, inboxItems, activeTabKey,
} from '../state.js';
import { initials, cx, MOD } from '../lib.js';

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

  const list = visibleSpaces({ spaces, settings: { showOther } });
  const inboxCount = inboxItems({ agents, done }).length;
  const clickSpace = (id) => selectSpace(id, { toggle: true });

  return (
    <nav className="activity-bar" aria-label="Activity bar">
      <div className="ab-top">
        {list.map((sp) => {
          const needs = agents.filter((a) => a.spaceId === sp.id && a.status === 'needs_input' && !a.archived).length;
          const working = agents.some((a) => a.spaceId === sp.id && a.status === 'working' && !a.archived);
          const mine = selected === sp.id;
          const active = mine && visible && view === 'space';
          return (
            <button
              key={sp.id}
              type="button"
              data-space={sp.id}
              className={cx('ab-item ab-space', active && 'active', mine && 'selected')}
              title={`${sp.title}${needs ? ` — ${needs} need input` : ''}`}
              onClick={() => clickSpace(sp.id)}
            >
              <span className="ab-initials">{initials(sp.title)}</span>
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
        <button type="button" className={cx('ab-item ab-settings', settingsActive && 'active-tab')} title={`Settings (${MOD},)`} onClick={openSettings}>
          <Icon name="settings" size={22} strokeWidth={1.1} />
        </button>
      </div>
    </nav>
  );
}
