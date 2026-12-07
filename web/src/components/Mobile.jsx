import { lazy, Suspense, useEffect, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, setState, getState, counts, inboxItems, agentById, findTab, openContextMenu, visibleSpaces, toast, errorToast,
} from '../state.js';
import { api } from '../api.js';
import { pushStatus, enablePush, disablePush } from '../push.js';
import { peekSession, getSession } from '../terminals.js';
import { relTime, STATUS_LABEL, cx, shortPath, initials, runsInOf, rootLabel, projectTitle } from '../lib.js';
import { agentMenuItems } from '../menus.js';
import { StatusDot, useNow, Spinner } from './common.jsx';
import { AgentView } from './Editor.jsx';
import { ChatView, useChat, viaLabel, KEYS } from './Chat.jsx';
import { MobileJournalBody, NoteSheet } from './Journal.jsx';

const MapView = lazy(() => import('./MapView.jsx'));
const byRecent = (x, y) => (y.lastActive || 0) - (x.lastActive || 0);

const go = (mobile) => setState({ mobile: { ...getState().mobile, ...mobile } });

export default function Mobile() {
  return (
    <>
      <MobileScreen />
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

// The Journal from the home screen (all notes) or a Space (its notes first); back returns there.
const openJournal = (filter = 'all') => go({ screen: 'journal', journalFrom: getState().mobile.screen, journalFilter: filter });
function JournalButton({ filter }) {
  return (
    <button type="button" className="m-back m-journal-btn" aria-label="AJournal" onClick={() => openJournal(filter)}>
      <Icon name="journal" size={20} />
    </button>
  );
}

function MobileJournal() {
  const m = useApp((s) => s.mobile);
  const [searching, setSearching] = useState(false);
  const from = m.journalFrom && m.journalFrom !== 'journal' ? m.journalFrom : 'home';
  return (
    <div className="m-screen m-journal">
      <TopBar
        title="AJournal"
        onBack={() => go({ screen: from === 'space' && !m.spaceId ? 'home' : from })}
        right={
          <button type="button" className={cx('m-back', searching && 'on')} aria-label="Search notes" onClick={() => setSearching((x) => !x)}>
            <Icon name="search" size={19} />
          </button>
        }
      />
      <MobileJournalBody filter={m.journalFilter || 'all'} onFilter={(f) => go({ journalFilter: f })} searching={searching} />
    </div>
  );
}

function TopBar({ title, sub, onBack, right }) {
  return (
    <header className="m-top">
      {onBack ? (
        <button type="button" className="m-back" onClick={onBack} aria-label="Back">
          <Icon name="back" size={20} />
        </button>
      ) : (
        <span className="m-brand-pad" />
      )}
      <div className="m-title">
        <div className="m-title-main">{title}</div>
        {sub && <div className="m-title-sub">{sub}</div>}
      </div>
      {right || <span className="m-brand-pad" />}
    </header>
  );
}

function AgentRow({ a, now, showSpace, spaces, inProject }) {
  const sp = showSpace ? spaces.find((s) => s.id === a.spaceId) : null;
  const space = spaces.find((s) => s.id === a.spaceId);
  const rootRun = inProject && runsInOf(a) === 'root';
  return (
    <button
      type="button"
      className="m-row"
      onClick={() => go({ screen: 'agent', agentId: a.id, spaceId: a.spaceId })}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, agentMenuItems(a));
      }}
    >
      <StatusDot agent={a} />
      <div className="m-row-main">
        <div className="m-row-line">
          <span className="m-row-name">{a.name}</span>
          {rootRun && (
            <span className="root-mark" title={`Runs in ${rootLabel(space)}`}>
              <Icon name="home" size={11} />
            </span>
          )}
          <span className="m-row-time">{relTime(a.lastActive, now)}</span>
        </div>
        <div className="m-row-sub">
          {sp ? `${sp.title}${a.projectId ? ' / ' + a.projectId : ''} · ` : ''}
          {a.lastPrompt || STATUS_LABEL[a.status]}
        </div>
      </div>
    </button>
  );
}

function MobileHome() {
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const agents = useApp((s) => s.agents);
  const done = useApp((s) => s.done);
  const fixtures = useApp((s) => s.fixtures);
  const now = useNow();
  const items = inboxItems({ agents, done });
  const c = counts(agents);
  return (
    <div className="m-screen">
      <TopBar
        title="Real"
        sub={`${c.working} working · ${c.needs_input} need input${fixtures ? ' · fixtures' : ''}`}
        right={
          <>
            <JournalButton />
            <button type="button" className="m-mode" onClick={() => go({ screen: 'map' })}>
              Map
            </button>
          </>
        }
      />
      <div className="m-scroll">
        {items.length > 0 && (
          <>
            <div className="m-section">Inbox</div>
            {items.map(({ agent }) => (
              <AgentRow key={agent.id} a={agent} now={now} showSpace spaces={spaces} />
            ))}
          </>
        )}
        <div className="m-section">Spaces</div>
        {visibleSpaces({ spaces, settings: { showOther } }).map((sp) => {
          const cc = counts(agents.filter((a) => a.spaceId === sp.id));
          return (
            <button type="button" key={sp.id} className="m-row" onClick={() => go({ screen: 'space', spaceId: sp.id })}>
              <span className="m-space-badge">{initials(sp.title)}</span>
              <div className="m-row-main">
                <div className="m-row-line">
                  <span className="m-row-name">{sp.title}</span>
                  <span className="m-counts">
                    {cc.needs_input > 0 && (
                      <span title="need input">
                        <StatusDot state="needs_input" /> {cc.needs_input}
                      </span>
                    )}
                    {cc.working > 0 && (
                      <span title="working">
                        <StatusDot state="working" /> {cc.working}
                      </span>
                    )}
                    {cc.open > 0 && (
                      <span title="open">
                        <StatusDot state="open" /> {cc.open}
                      </span>
                    )}
                  </span>
                </div>
                <div className="m-row-sub">
                  {cc.total} chats · {sp.projects.length} projects
                </div>
              </div>
              <Icon name="chevronRight" size={16} className="m-chev" />
            </button>
          );
        })}
        <div className="m-section">This device</div>
        <MobileNotify />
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
  const now = useNow();
  if (!space) return <MobileHome />;
  const mine = agents.filter((a) => a.spaceId === id && !a.archived);
  const pinned = mine.filter((a) => a.pinned).sort(byRecent);
  const orch = mine.filter((a) => a.role === 'orchestrator').sort(byRecent);
  const general = mine.filter((a) => a.role !== 'orchestrator' && !a.projectId).sort(byRecent);
  const projectIds = [...new Set([...space.projects.map((p) => p.id), ...mine.map((a) => a.projectId).filter(Boolean)])];
  const byProject = projectIds
    .map((pid) => ({ pid, title: projectTitle(space, pid), list: mine.filter((a) => a.role !== 'orchestrator' && a.projectId === pid).sort(byRecent) }))
    .filter((x) => x.list.length)
    .sort((x, y) => x.title.localeCompare(y.title));
  return (
    <div className="m-screen">
      <TopBar
        title={space.title}
        sub={shortPath(space.root)}
        onBack={() => go({ screen: 'home' })}
        right={
          <>
            <JournalButton filter={id} />
            <button type="button" className="m-mode" onClick={() => setState({ mobile: { ...getState().mobile, screen: 'map' }, mapFocus: { spaceId: id, projectId: null, nonce: Date.now() } })}>
              Map
            </button>
          </>
        }
      />
      <div className="m-scroll">
        {pinned.length > 0 && <div className="m-section">Pinned</div>}
        {pinned.map((a) => (
          <AgentRow key={`pin-${a.id}`} a={a} now={now} spaces={spaces} />
        ))}
        {byProject.map(({ pid, title, list }) => (
          <div key={pid}>
            <div className="m-section">
              {title} <span className="m-section-count">{list.length}</span>
            </div>
            {list.map((a) => (
              <AgentRow key={a.id} a={a} now={now} spaces={spaces} inProject />
            ))}
          </div>
        ))}
        {general.length > 0 && <div className="m-section">General</div>}
        {general.map((a) => (
          <AgentRow key={a.id} a={a} now={now} spaces={spaces} />
        ))}
        {orch.length > 0 && <div className="m-section">Orchestrators</div>}
        {orch.map((a) => (
          <AgentRow key={a.id} a={a} now={now} spaces={spaces} />
        ))}
        {!mine.length && <div className="pane-empty muted">No chats in this Space.</div>}
      </div>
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
  const chat = useChat(id, view === 'chat');
  const [text, setText] = useState('');
  const back = () => {
    const s = peekSession(id);
    if (s && findTab(`agent:${id}`) < 0) s.disposeWhenDetached = true;
    go({ screen: agent ? 'space' : 'home', spaceId: agent?.spaceId || null, agentId: null });
  };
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
