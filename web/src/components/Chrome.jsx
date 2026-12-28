import Icon from '../icons.jsx';
import { useApp, activeTabKey, counts, openPalette, showSidebarView, activeAgent, inboxItems, reminderNotes, openMapAt, openTab, remoteAccess, switchLayout } from '../state.js';
import { appHost, leaveDemo } from '../app.js';
import { MOD, cx, STATUS_LABEL, IN_DEMO } from '../lib.js';
import { StatusDot } from './common.jsx';
import { HelpButton } from './Guide.jsx';
import { OrbButton } from './Proactive.jsx';

// Real for Windows has a system title bar with the icon and the name right above this one, so here the button to Home is
// a plain icon there.
export function TitleBar() {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.selectedSpaceId) || null);
  const agent = useApp(activeAgent);
  const shared = useApp((s) => (activeTabKey(s)?.startsWith('shared:') ? s.sharedChats.find((v) => `shared:${v.id}` === activeTabKey(s)) : null));
  const windows = appHost() === 'windows';
  const simple = useApp((s) => s.simple);
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button type="button" className="brand" onClick={() => openTab('home')} title="Home: the start keys and the guide" aria-label={windows ? 'Home' : undefined}>
          {windows ? <Icon name="home" /> : <><img className="brand-mark" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" /><span className="brand-name">Real</span></>}
        </button>
        <LayoutSwitch />
      </div>
      {/* a press keeps the keyboard where it is, so the palette can give it back */}
      <button type="button" className="command-center" onMouseDown={(e) => e.preventDefault()} onClick={() => openPalette()} title={`Command palette (${MOD}K)`}>
        <Icon name="search" size={13} />
        <span className="cc-text">{agent ? `${agent.name} — ${space?.title || ''}` : shared ? `${shared.title} — ${shared.owner}’s chat` : space ? space.title : 'Real'}</span>
        <span className="cc-kbd">{MOD}K</span>
      </button>
      <div className="titlebar-right">
        {simple && <Offline />}
        <OrbButton />
        <HelpButton />
      </div>
    </header>
  );
}

// The mobile layout, on and off, always in this place: a computer on its left, a phone on its right, the one in use
// brighter. A click on a picture chooses that one, anywhere else it switches. A press leaves the keyboard where it is: a
// switch in the middle of typing goes on in the same terminal.
function LayoutSwitch() {
  const on = useApp((s) => s.simple);
  const narrow = useApp((s) => s.narrow);
  const press = (e) => {
    const side = e.target.closest('.ls-side');
    if (narrow || (side && side.classList.contains('ls-phone') === on)) return;
    switchLayout();
  };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={narrow || undefined}
      aria-label="Mobile layout"
      className={cx('layout-switch', on && 'on')}
      title={narrow ? 'Mobile layout: this window is too narrow for the desktop one. Make it wider to switch.' : on ? 'Mobile layout is on. Click for the desktop layout.' : 'Mobile layout: the same Real, simpler'}
      onMouseDown={(e) => e.preventDefault()}
      onClick={press}
    >
      <span className="ls-side ls-desktop"><Icon name="desktop" size={14} /></span>
      <span className="ls-track"><span className="ls-knob" /></span>
      <span className="ls-side ls-phone"><Icon name="phone" size={14} /></span>
    </button>
  );
}

// The mobile layout has no status bar: a lost connection shows here.
function Offline() {
  const fixtures = useApp((s) => s.fixtures);
  const events = useApp((s) => s.events);
  if (fixtures || events === 'open') return null;
  return (
    <span className="tb-offline" title="Live updates disconnected; retrying">
      {events === 'connecting' ? 'Connecting…' : 'Disconnected, retrying'}
    </span>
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
  const notes = useApp(reminderNotes); // a note whose reminder has come counts too
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.selectedSpaceId) || null);
  const remote = useApp(remoteAccess);
  const fixtures = useApp((s) => s.fixtures);
  const events = useApp((s) => s.events);
  const agent = useApp(activeAgent);
  const c = counts(agents);
  const inbox = inboxItems({ agents, done, notes }).length;

  return (
    <footer className={cx('statusbar', fixtures && 'fixtures')}>
      <div className="sb-left">
        <button type="button" className={cx('sb-item', remote === 'on' && 'sb-remote-on')} onClick={() => showSidebarView('remote', { toggle: false })} title="Remote access">
          <Icon name="remote" size={13} />
          Remote {remote}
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
