import { lazy, Suspense, useEffect, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, setState, getState, counts, inboxItems, agentById, findTab, openContextMenu, visibleSpaces, toast, errorToast,
  setJournalAt, toggleCollapsed,
} from '../state.js';
import { api } from '../api.js';
import { pushStatus, enablePush, disablePush } from '../push.js';
import { peekSession, getSession } from '../terminals.js';
import { relTime, STATUS_LABEL, cx, shortPath, initials, runsInOf, rootLabel, projectTitle, sortChats, splitOlder, byTitle } from '../lib.js';
import { agentMenuItems } from '../menus.js';
import { StatusDot, useNow, Spinner } from './common.jsx';
import { AgentView } from './Editor.jsx';
import { ChatView, useChat, viaLabel, KEYS } from './Chat.jsx';
import { JournalHome, JournalView, NoteSheet } from './Journal.jsx';

const MapView = lazy(() => import('./MapView.jsx'));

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

// AJournal from the home screen or a Space: always its home (Insights, Places, the journals). Back goes from a project
// to its Space, from a Space to the AJournal home, and from there to where it was opened.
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
  const at = useApp((s) => s.journalAt);
  const from = m.journalFrom && m.journalFrom !== 'journal' ? m.journalFrom : 'home';
  const exit = () => go({ screen: from === 'space' && !m.spaceId ? 'home' : from });
  return (
    <div className="m-screen m-journal">
      {at ? <JournalView key={JSON.stringify(at)} at={at} onBack={() => setJournalAt(null)} /> : <JournalHome onOpen={setJournalAt} onBack={exit} />}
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
          {a.pinned && <Icon name="pin" size={12} className="m-pin" aria-label="Pinned" />}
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
  const collapsed = useApp((s) => s.collapsed);
  const [older, setOlder] = useState({}); // group key -> "Show N older" was tapped (this visit only)
  const now = useNow();
  if (!space) return <MobileHome />;
  const mine = agents.filter((a) => a.spaceId === id && !a.archived);
  const projectIds = [...new Set([...space.projects.map((p) => p.id), ...mine.map((a) => a.projectId).filter(Boolean)])];
  // Projects A–Z (a place you find by name), General last; the keys are the sidebar's, so a project folded in the
  // narrow window is folded on the Mac too.
  const groups = projectIds
    .map((pid) => ({ key: `p:${id}/${pid}`, title: projectTitle(space, pid), list: sortChats(mine.filter((a) => a.projectId === pid)), inProject: true }))
    .filter((g) => g.list.length)
    .sort((x, y) => byTitle(x.title, y.title));
  const general = sortChats(mine.filter((a) => !a.projectId));
  if (general.length) groups.push({ key: `sec:${id}:chats`, title: 'General', list: general });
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
          </>
        }
      />
      <div className="m-scroll">
        {groups.map((g) => {
          const folded = !!collapsed[g.key];
          const split = older[g.key] ? { shown: g.list, older: [] } : splitOlder(g.list, now);
          return (
            <section key={g.key} className="m-group">
              <button type="button" className="m-section m-group-head" aria-expanded={!folded} onClick={() => toggleCollapsed(g.key, !folded)}>
                <Icon name="chevronRight" size={12} className={cx('m-group-chev', !folded && 'open')} />
                <span className="m-group-title">{g.title}</span>
                {folded ? <GroupCounts list={g.list} /> : <span className="m-section-count">{g.list.length}</span>}
              </button>
              {!folded && (
                <>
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
        })}
        {!mine.length && <div className="pane-empty muted">No chats in this Space.</div>}
      </div>
    </div>
  );
}

// A folded project's header: how many chats wait for you, work and are open (no zeros).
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
