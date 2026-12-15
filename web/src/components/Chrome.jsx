import Icon from '../icons.jsx';
import { useApp, counts, openPalette, showSidebarView, activeAgent, inboxItems, openMapAt, openTab } from '../state.js';
import { MOD, cx, STATUS_LABEL, IN_DEMO } from '../lib.js';
import { leaveDemo } from '../app.js';
import { StatusDot } from './common.jsx';
import { HelpButton } from './Guide.jsx';

export function TitleBar() {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.selectedSpaceId) || null);
  const agent = useApp(activeAgent);
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button type="button" className="brand" onClick={() => openTab('home')} title="Home: the start keys and the guide">
          <img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />Real
        </button>
      </div>
      <button type="button" className="command-center" onClick={() => openPalette()} title={`Command palette (${MOD}K)`}>
        <Icon name="search" size={13} />
        <span className="cc-text">{agent ? `${agent.name} — ${space?.title || ''}` : space ? space.title : 'Real'}</span>
        <span className="cc-kbd">{MOD}K</span>
      </button>
      <div className="titlebar-right">
        <HelpButton />
      </div>
    </header>
  );
}

// Try the Demo (app.js): above every layout, wide and narrow, so the sample chats are never taken for the user's own and
// the way back is always in sight.
export function DemoBar() {
  return (
    <div className="demo-bar" role="status">
      <span>
        <b>Demo.</b> Sample chats, not yours.
      </span>
      <button type="button" className="btn small" onClick={() => leaveDemo()}>
        Leave the Demo
      </button>
    </div>
  );
}

export function StatusBar() {
  const agents = useApp((s) => s.agents);
  const done = useApp((s) => s.done);
  const notes = useApp((s) => s.notes); // a note whose reminder has come counts too
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.selectedSpaceId) || null);
  const remote = useApp((s) => s.remote);
  const relayOn = useApp((s) => !!s.relay?.enabled && Array.isArray(s.relay.devices));
  const fixtures = useApp((s) => s.fixtures);
  const events = useApp((s) => s.events);
  const agent = useApp(activeAgent);
  const c = counts(agents);
  const inbox = inboxItems({ agents, done, notes }).length;

  return (
    <footer className={cx('statusbar', fixtures && 'fixtures')}>
      <div className="sb-left">
        <button type="button" className={cx('sb-item', (remote?.enabled || relayOn) && 'sb-remote-on')} onClick={() => showSidebarView('remote', { toggle: false })} title="Remote access">
          <Icon name="remote" size={13} />
          {remote || relayOn ? (remote?.enabled || relayOn ? 'Remote on' : 'Remote off') : 'Remote ?'}
        </button>
        {space && (
          <button type="button" className="sb-item" onClick={() => showSidebarView('space', { toggle: false })} title="Current Space">
            {space.title}
          </button>
        )}
        {space && (
          <button type="button" className="sb-item" onClick={() => openMapAt(space.id)} title={`Show ${space.title} on the Map`}>
            <Icon name="graph" size={13} /> Map
          </button>
        )}
        {fixtures && !IN_DEMO && <span className="sb-item sb-fixtures" title="No server: demo data">Fixtures</span>}
        {!fixtures && events !== 'open' && (
          <span className="sb-item sb-error" title="Live updates disconnected; retrying">
            {events === 'connecting' ? 'Connecting…' : 'Disconnected, retrying'}
          </span>
        )}
      </div>
      <div className="sb-right">
        {agent && (
          <span className="sb-item" title={STATUS_LABEL[agent.status]}>
            <StatusDot agent={agent} /> {agent.name}
            {agent.short ? <span className="muted"> {agent.short}</span> : null}
          </span>
        )}
        <span className="sb-counts">
          <button type="button" className="sb-item sb-open" onClick={() => showSidebarView('inbox', { toggle: false })} title="Open chats: the process runs and waits (here or in another terminal)">
            <StatusDot state="open" /> {c.open} open
          </button>
          <span className="sb-sep">·</span>
          <button type="button" className="sb-item sb-working" onClick={() => showSidebarView('inbox', { toggle: false })} title="Working chats">
            <StatusDot state="working" /> {c.working} working
          </button>
          <span className="sb-sep">·</span>
          <button type="button" className={cx('sb-item sb-needs', c.needs_input > 0 && 'sb-warn')} onClick={() => showSidebarView('inbox', { toggle: false })} title={`${inbox} in inbox`}>
            <StatusDot state="needs_input" /> {c.needs_input} need input
          </button>
        </span>
      </div>
    </footer>
  );
}
