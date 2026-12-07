import { Fragment, useEffect, useReducer, useRef, useState, lazy, Suspense } from 'react';
import Icon from '../icons.jsx';
import { GuideCard } from './Guide.jsx';
import SettingsPage from './SettingsPage.jsx';
import {
  useApp, getState, agentById, activateTab, closeTab, closeOtherTabs, closeTabsToRight, closeAllTabs, focusGroup, moveTab,
  moveTabToOtherGroup,
  openContextMenu, setSplitRatio, resumeAgent, openPalette, newAgentHere, openMapAt, showSidebarView, openSignIn,
  selectSpace, visibleSpaces, closeSpaceSide,
} from '../state.js';
import { getSession } from '../terminals.js';
import { cx, STATUS_LABEL, relTime, shortPath, MOD, CLOSE_ALL_KBD, runsInLabel, projectTitle, projectSourceOf, spaceAccent } from '../lib.js';
import { agentMenuItems, copy } from '../menus.js';
import { StatusDot, Spinner, IconButton, Kbd } from './common.jsx';

const MapView = lazy(() => import('./MapView.jsx'));

const DND = 'application/x-orbit-tab';

// The selected Space's screen: its tabs and split, framed in the Space's colour. Switching Spaces slides the new
// screen in from the side the Space sits on in the activity bar, like moving between desktops. Two Spaces side by
// side (⌥-click a Space): each half is one Space's whole screen, framed in its own colour.
export default function Editor() {
  const groups = useApp((s) => s.groups);
  const activeGroup = useApp((s) => s.activeGroup);
  const ratio = useApp((s) => s.splitRatio);
  const spaceId = useApp((s) => s.selectedSpaceId);
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const order = useApp((s) => visibleSpaces(s).map((sp) => sp.id).join('\n'));
  const ref = useRef(null);
  const pair = groups.length === 2 && !!groups[0].space;
  const view = pair ? `pair:${groups[0].space}|${groups[1].space}` : spaceId || '';
  const shown = useRef({ view, slide: null });
  if (shown.current.view !== view) {
    const ids = order.split('\n');
    const from = ids.indexOf(shown.current.view);
    const to = ids.indexOf(view);
    const slide = !shown.current.view ? null : from < 0 || to < 0 ? 'fade' : to > from ? 'next' : 'prev';
    shown.current = { view, slide };
  }
  return (
    <div
      key={view}
      className={cx('editor', pair && 'pair', shown.current.slide && `slide-${shown.current.slide}`)}
      style={{ '--space': spaceAccent(spaces, pair ? groups[0].space : spaceId, theme) }}
      ref={ref}
    >
      {groups.map((g, gi) => (
        <Fragment key={gi}>
          {gi === 1 && <SplitSash containerRef={ref} />}
          <EditorGroup
            gi={gi}
            group={g}
            active={gi === activeGroup}
            count={groups.length}
            pair={pair}
            accent={pair ? spaceAccent(spaces, g.space, theme) : null}
            flex={groups.length === 2 ? (gi === 0 ? ratio : 1 - ratio) : 1}
          />
        </Fragment>
      ))}
    </div>
  );
}

function SplitSash({ containerRef }) {
  const onPointerDown = (e) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing-col');
    const rect = containerRef.current.getBoundingClientRect();
    const move = (ev) => setSplitRatio((ev.clientX - rect.left) / rect.width);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing-col');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return <div className="sash sash-split" onPointerDown={onPointerDown} onDoubleClick={() => setSplitRatio(0.5)} />;
}

function readDrag(e) {
  try {
    return JSON.parse(e.dataTransfer.getData(DND));
  } catch {
    return null;
  }
}

function EditorGroup({ gi, group, active, count, pair, accent, flex }) {
  const [zone, setZone] = useState(null); // 'center' | 'right'
  const hasMap = group.tabs.includes('map');

  const onDragOver = (e) => {
    if (!e.dataTransfer.types.includes(DND)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = e.currentTarget.getBoundingClientRect();
    setZone(count === 1 && e.clientX > r.left + r.width / 2 ? 'right' : 'center');
  };
  const onDrop = (e) => {
    const d = readDrag(e);
    const z = zone;
    setZone(null);
    if (!d) return;
    e.preventDefault();
    if (z === 'right') {
      if (getState().groups[0].tabs.length <= 1) moveTabToOtherGroup(d.gi, d.key);
      else moveTab(d.gi, d.key, 1);
    } else if (d.gi !== gi) moveTab(d.gi, d.key, gi);
  };

  return (
    <section
      className={cx('group', active && 'active', count === 2 && 'split')}
      style={accent ? { flex, '--space': accent } : { flex }}
      onMouseDownCapture={() => focusGroup(gi)}
    >
      <TabStrip gi={gi} group={group} count={count} pair={pair} />
      <div
        className="group-body"
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setZone(null);
        }}
        onDrop={onDrop}
      >
        {hasMap && (
          <div className="tab-pane" style={{ display: group.active === 'map' ? 'flex' : 'none' }}>
            <Suspense fallback={<div className="pane-empty"><Spinner /></div>}>
              <MapView visible={group.active === 'map'} />
            </Suspense>
          </div>
        )}
        {group.active && group.active !== 'map' && (
          <div className="tab-pane" key={group.active}>
            {group.active.startsWith('agent:') ? <AgentView id={group.active.slice(6)} active={active} /> : null}
            {group.active === 'settings' && <SettingsPage />}
            {group.active === 'home' && <EmptyEditor />}
          </div>
        )}
        {!group.active && <EmptyEditor />}
        {zone && <div className={cx('drop-zone', zone)} />}
      </div>
    </section>
  );
}

function tabInfo(key, agents) {
  if (key === 'map') return { label: 'Map', icon: <Icon name="graph" size={14} className="tab-icon" /> };
  if (key === 'settings') return { label: 'Settings', icon: <Icon name="settings" size={14} className="tab-icon" /> };
  if (key === 'home') return { label: 'Home', icon: <Icon name="home" size={14} className="tab-icon" /> };
  const id = key.slice(6);
  const a = agents.find((x) => x.id === id);
  return {
    label: a ? a.name : id.slice(0, 8),
    agent: a,
    icon: <StatusDot agent={a} />,
    title: a ? `${a.name} — ${STATUS_LABEL[a.status]}\n${shortPath(a.cwd)}` : id,
  };
}

// The screen's name at the start of the tab strip: which Space these tabs belong to. Side by side, each half has its
// own, with a × that leaves the other Space alone on screen.
function SpaceChip({ spaceId, gi, pair }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === (spaceId || s.selectedSpaceId)));
  if (!space) return null;
  return (
    <div className={cx('space-chip', pair && 'paired')}>
      <button
        type="button"
        className="space-chip-main"
        title={`${space.title}: this Space's screen. Its chats open here; other Spaces keep their own.${pair ? '' : ' ⌥-click another Space in the left bar to show it beside this one.'}`}
        onClick={() => selectSpace(space.id)}
      >
        <span className="space-chip-mark" />
        <span className="space-chip-name">{space.title}</span>
      </button>
      {pair && (
        <button type="button" className="space-chip-close" title={`Close ${space.title}'s side (its tabs stay on its screen)`} aria-label={`Close ${space.title}'s side`} onClick={() => closeSpaceSide(gi)}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}

function TabStrip({ gi, group, count, pair }) {
  const agents = useApp((s) => s.agents);
  const stripRef = useRef(null);
  useEffect(() => {
    const el = stripRef.current?.querySelector('.tab.active');
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [group.active]);

  // Close Others / to the Right / All, as in an IDE: in the tab's menu (for that tab) and in the "…" menu (active tab).
  const closeItems = (key) => {
    const i = group.tabs.indexOf(key);
    return [
      { label: 'Close Others', run: () => closeOtherTabs(gi, key), disabled: !key || group.tabs.length < 2 },
      { label: 'Close to the Right', run: () => closeTabsToRight(gi, key), disabled: !key || i === group.tabs.length - 1 },
      count === 2
        ? { label: pair ? 'Close All in This Space' : 'Close All in This Group', run: () => closeAllTabs(gi) }
        : { label: 'Close All', kbd: CLOSE_ALL_KBD, run: () => closeAllTabs() },
      count === 2 && { label: pair ? 'Close All (Both Spaces)' : 'Close All (Both Groups)', kbd: CLOSE_ALL_KBD, run: () => closeAllTabs() },
    ].filter(Boolean);
  };

  const menu = (key, x, y) => {
    const info = tabInfo(key, agents);
    const items = [
      { label: 'Close', kbd: `${MOD}W`, run: () => closeTab(gi, key) },
      ...closeItems(key),
      !pair && { separator: true },
      !pair && { label: 'Move to Other Group', kbd: `${MOD}\\`, run: () => moveTabToOtherGroup(gi, key) },
    ].filter(Boolean);
    if (info.agent) {
      items.push({ separator: true });
      items.push(...agentMenuItems(info.agent).filter((i) => !['Open', 'Open to the Side'].includes(i.label)));
    }
    openContextMenu(x, y, items);
  };

  return (
    <div className="tabs" role="tablist" ref={stripRef}>
      {(gi === 0 || pair) && <SpaceChip spaceId={pair ? group.space : null} gi={gi} pair={pair} />}
      <div className="tabs-scroll">
        {group.tabs.map((key, i) => {
          const info = tabInfo(key, agents);
          const isActive = key === group.active;
          return (
            <div
              key={key}
              role="tab"
              aria-selected={isActive}
              className={cx('tab', isActive && 'active')}
              title={info.title || info.label}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DND, JSON.stringify({ gi, key }));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(DND)) {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
              onDrop={(e) => {
                const d = readDrag(e);
                if (!d) return;
                e.preventDefault();
                e.stopPropagation();
                moveTab(d.gi, d.key, gi, i);
              }}
              onMouseDown={(e) => {
                if (e.button === 0) activateTab(gi, key);
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(gi, key);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                menu(key, e.clientX, e.clientY);
              }}
            >
              {info.icon}
              <span className="tab-label">{info.label}</span>
              {i < 9 && <span className="tab-index">{i + 1}</span>}
              <button
                type="button"
                className="tab-close"
                title={`Close (${MOD}W)`}
                aria-label="Close tab"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(gi, key);
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
        <div
          className="tabs-fill"
          onDoubleClick={() => openPalette()}
          onDragOver={(e) => e.dataTransfer.types.includes(DND) && e.preventDefault()}
          onDrop={(e) => {
            const d = readDrag(e);
            if (d) moveTab(d.gi, d.key, gi);
          }}
        />
      </div>
      <div className="tabs-actions">
        {group.tabs.length > 0 && (
          <IconButton
            className="tabs-more"
            icon={<Icon name="more" size={14} />}
            title="More: close others, to the right, all"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openContextMenu(r.left, r.bottom + 2, closeItems(group.active)); // the menu keeps itself on screen
            }}
          />
        )}
        {group.active && (
          <IconButton
            icon={<Icon name="split" size={14} />}
            title={count === 2 ? `Move to other group (${MOD}\\)` : `Split right (${MOD}\\)`}
            onClick={() => moveTabToOtherGroup(gi, group.active)}
          />
        )}
      </div>
    </div>
  );
}

// The main screen: an empty group shows it, and so does the Home tab (the Real mark in the title bar opens it).
function EmptyEditor() {
  const showGuide = useApp((s) => s.settings.showGuide !== false);
  return (
    <div className="watermark">
      <div className="welcome">
        <div className="welcome-start">
          <div className="watermark-logo">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="watermark-mark" />
            Real
          </div>
          <div className="watermark-keys">
            {[
              [['Mod', 'K'], 'Command palette', () => openPalette()],
              [['Mod', 'N'], 'New chat', () => newAgentHere()],
              [['Mod', 'G'], 'Map', () => openMapAt()],
              [['Mod', 'I'], 'Inbox', () => showSidebarView('inbox', { toggle: false })],
            ].map(([k, label, run]) => (
              <button type="button" key={label} className="watermark-row" onClick={run}>
                <span>{label}</span>
                <Kbd>{k}</Kbd>
              </button>
            ))}
          </div>
        </div>
        {showGuide && <GuideCard className="welcome-guide" />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- agent tab

export function AgentView({ id, active, mobile }) {
  const agent = useApp((s) => agentById(id, s));
  if (!agent) {
    return (
      <div className="agent-panel">
        <h2>Chat not found</h2>
        <p className="muted">
          Session <code>{id.slice(0, 8)}</code> is not in the chat list. It may have been removed, or it is older than the
          active window (enable "Show older dormant chats" in Settings).
        </p>
      </div>
    );
  }
  if (!agent.attachable && agent.status === 'live_elsewhere') return <LiveElsewherePanel agent={agent} />;
  if (!agent.attachable) return <DormantPanel agent={agent} />;
  return <TerminalView agent={agent} active={active} mobile={mobile} />;
}

function AgentFacts({ agent }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === agent.spaceId));
  return (
    <div className="kv facts">
      <span>Space</span>
      <span>
        {space?.title || agent.spaceId} / {projectTitle(space, agent.projectId)}
        {projectSourceOf(agent) === 'inferred' ? ' (automatic)' : projectSourceOf(agent) === 'manual' ? ' (moved by you)' : ''}
      </span>
      <span>Runs in</span>
      <span>
        <code>{runsInLabel(agent, space)}</code> <span className="muted">{shortPath(agent.cwd)}</span>
      </span>
      <span>Session</span>
      <span>
        <code>{agent.id}</code>
      </span>
      <span>Last active</span>
      <span>{agent.lastActive ? `${relTime(agent.lastActive)} ago` : '—'}</span>
      {agent.lastPrompt && (
        <>
          <span>Last prompt</span>
          <span className="last-prompt">{agent.lastPrompt}</span>
        </>
      )}
      {agent.lastReply && (
        <>
          <span>Last reply</span>
          <span className="last-prompt">{agent.lastReply}</span>
        </>
      )}
    </div>
  );
}

function LiveElsewherePanel({ agent }) {
  return (
    <div className="agent-panel">
      <h2>
        <StatusDot state="elsewhere" /> {agent.name} is running in another terminal
      </h2>
      <p>
        It is an interactive session{agent.pid ? <> (pid <code>{agent.pid}</code>)</> : null}, so Real cannot attach to it.
      </p>
      <p>
        To make it attachable, type <code>/bg</code> in that terminal. The session moves to the background under the same id, and
        this tab connects as soon as Real sees it.
      </p>
      <div className="btn-row">
        <button type="button" className="btn" onClick={() => copy('/bg', 'Copied /bg')}>
          Copy /bg
        </button>
      </div>
      <AgentFacts agent={agent} />
    </div>
  );
}

function DormantPanel({ agent }) {
  const [busy, setBusy] = useState(false);
  const btn = useRef(null);
  useEffect(() => {
    btn.current?.focus({ preventScroll: true });
  }, []);
  const resume = async () => {
    setBusy(true);
    await resumeAgent(agent.id);
    setBusy(false);
  };
  return (
    <div className="agent-panel">
      <h2>
        <StatusDot agent={agent} /> {agent.name} is not running
      </h2>
      <p>The transcript is stored. Resuming starts it as a background session with the same id, then this tab attaches to it.</p>
      <div className="btn-row">
        <button type="button" ref={btn} className="btn primary" onClick={resume} disabled={busy}>
          {busy ? <Spinner size={10} /> : <Icon name="play" size={12} />} Resume
        </button>
        <button type="button" className="btn" onClick={() => copy(`claude --resume ${agent.id}`, 'Resume command copied')}>
          Copy resume command
        </button>
      </div>
      <AgentFacts agent={agent} />
    </div>
  );
}

function TerminalView({ agent, active, mobile }) {
  const ref = useRef(null);
  const [session] = useState(() => getSession(agent.id));
  const [, force] = useReducer((x) => x + 1, 0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const el = ref.current;
    session.attach(el);
    const off = session.on(force);
    if (session.status === 'closed') session.reconnect();
    return () => {
      off();
      session.detach(el);
    };
  }, [session]);

  useEffect(() => {
    if (active && !mobile && !getState().palette) {
      const t = setTimeout(() => session.focus(), 0);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [active, session, mobile]);

  const st = session.status;
  const info = session.info;
  const failedEarly = st === 'closed' && info && info.lived < 1500 && info.code !== 1000;
  const unauthorized = info && (info.code === 4401 || info.code === 1008);
  // The server closes with code 4409 / reason "untrusted" when resuming needs a folder trust first.
  const untrusted = info && info.reason === 'untrusted';
  // ... and with reason "not_signed_in" when the account is signed out.
  const notSignedIn = info && info.reason === 'not_signed_in';
  const codex = agent.agentKind === 'codex';

  return (
    <div className="term-wrap">
      <div className="term-container" ref={ref} />
      {st === 'connecting' && (
        <div className="term-status">
          <Spinner size={10} /> Attaching to {agent.name}…
        </div>
      )}
      {st === 'closed' && (
        <div className="term-overlay">
          <div className="term-overlay-box">
            <b>{failedEarly ? `Could not attach to ${agent.name}` : `Detached from ${agent.name}`}</b>
            <p className="muted small">
              {unauthorized
                ? 'The server rejected the token. Open the pairing URL again.'
                : untrusted
                  ? 'Claude has not trusted this folder yet. The terminal above shows the details.'
                  : notSignedIn
                    ? `This ${codex ? 'Codex' : 'Claude'} account is not signed in. Sign in, then Real attaches again.`
                    : codex
                      ? info?.reason === 'codex exited'
                        ? 'Codex exited. Reconnect to resume the chat.'
                        : info?.reason || 'Reconnect to resume the chat.'
                      : info?.reason || (failedEarly ? 'The attach process exited right away.' : 'The attach process ended. The agent itself keeps running unless it was stopped.')}
            </p>
            <div className="btn-row">
              {notSignedIn && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => openSignIn(agent.spaceId, codex ? agent.account || undefined : undefined, { resolve: (ok) => ok && session.reconnect() })}
                >
                  Sign in…
                </button>
              )}
              <button type="button" className={cx('btn', !notSignedIn && 'primary')} onClick={() => session.reconnect()}>
                Reconnect
              </button>
              {(untrusted || agent.status === 'failed' || agent.status === 'dormant') && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    const a = await resumeAgent(agent.id);
                    setBusy(false);
                    if (a) session.reconnect();
                  }}
                >
                  {busy ? <Spinner size={10} /> : null} {untrusted ? 'Trust folder and resume' : 'Resume'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
