// Go to Chat on the phone page and in the narrow window (SPEC.md "Phone navigation"): from a chat's title, Home's
// search or ⌘K. Before typing: back to the chat before, the chat's project's other chats, the ones that need you, the
// ones opened last on this device. Typing searches Space, project and chat names together, then prompts and replies.
// Picking one opens it on top of the current chat, so Back leads through the chats before.
import { useEffect, useRef, useState } from 'react';
import { MessagePreview } from './Markdown.jsx';
import Icon from '../icons.jsx';
import { useApp, getState, setState, openAgent, agentById, findTab } from '../state.js';
import { peekSession } from '../terminals.js';
import { store, projectTitle, sortChats, splitOlder, matchChat, relTime, cx, STATUS_LABEL } from '../lib.js';
import { StatusDot, useNow } from './common.jsx';

const RECENT_KEY = 'recentChats';
const RECENT_SHOWN = 8;
const RESULTS = 50;

// The chats opened on this device, the last first (kept for Recent and "Back to").
export const recentChats = () => store.get(RECENT_KEY, []);
export function noteOpened(id) {
  store.set(RECENT_KEY, [id, ...recentChats().filter((x) => x !== id)].slice(0, 20));
}

// The chats a Back from the open chat goes through: opened from a chat by the switcher or Next.
const trailOf = () => getState().mobile.trail || [];

// Leaving a chat's screen: its terminal closes once nothing shows it (unless a desktop tab has it).
function leave(id) {
  const s = id && peekSession(id);
  if (s && findTab(`agent:${id}`) < 0) s.disposeWhenDetached = true;
}

// Open a chat on top of the current one; one already on the way back is returned to instead.
export function switchTo(id) {
  const m = getState().mobile;
  if (m.screen === 'agent') leave(m.agentId);
  let trail = trailOf();
  if (trail.includes(id)) trail = trail.slice(0, trail.indexOf(id));
  else if (m.screen === 'agent' && m.agentId && m.agentId !== id) trail = [...trail, m.agentId];
  openAgent(id);
  setState({ mobile: { ...getState().mobile, trail } });
}

// Back from a chat: the chat it was opened from, else the screen it was opened from (a list, its project, AJournal,
// the Map), else its Space.
export function backFromChat(agent) {
  const m = getState().mobile;
  leave(m.agentId);
  const trail = trailOf();
  if (trail.length) {
    const prev = trail[trail.length - 1];
    openAgent(prev);
    setState({ mobile: { ...getState().mobile, trail: trail.slice(0, -1) } });
    return;
  }
  const to = m.back?.screen && m.back.screen !== 'agent' ? m.back : { screen: agent ? 'space' : 'home', spaceId: agent?.spaceId || null };
  setState({ mobile: { screen: to.screen, spaceId: to.spaceId || null, projectId: to.projectId ?? null, agentId: null, spacesAt: m.spacesAt } });
}

export const openSwitcher = (focus = false) => setState({ mobile: { ...getState().mobile, switcher: { focus, nonce: Date.now() } } });
const closeSwitcher = () => setState({ mobile: { ...getState().mobile, switcher: null } });

// The chat waiting longest for you, other than this one (the Next chip).
export function nextWaiting(agents, currentId) {
  return agents
    .filter((a) => !a.archived && a.status === 'needs_input' && a.id !== currentId)
    .sort((x, y) => (x.lastActive || 0) - (y.lastActive || 0))[0] || null;
}

// The chat's project's other chats, as its project shows them (pinned first, no old asleep ones).
function neighbours(agents, current, now) {
  if (!current) return [];
  const same = agents.filter((a) => !a.archived && a.spaceId === current.spaceId && (a.projectId || null) === (current.projectId || null));
  return splitOlder(sortChats(same), now).shown.filter((a) => a.id !== current.id);
}

function Row({ a, now, spaces, onPick, where = true }) {
  const event = a.lastReply || a.lastPrompt;
  const space = spaces.find((s) => s.id === a.spaceId);
  return (
    <button type="button" className="m-row m-row-home" onClick={() => onPick(a.id)}>
      <StatusDot agent={a} />
      <div className="m-row-main">
        <div className="m-row-line">
          <span className="m-row-name">{a.name}</span>
          <span className="m-row-time">{relTime(a.lastActive, now)}</span>
        </div>
        {where && (
          <div className="m-row-where">
            {space?.title || a.spaceId}
            {a.projectId ? ` › ${projectTitle(space, a.projectId)}` : ''}
          </div>
        )}
        <div className="m-row-sub">{event ? <MessagePreview text={event} /> : STATUS_LABEL[a.status]}</div>
      </div>
    </button>
  );
}

export function Switcher() {
  const sw = useApp((s) => s.mobile.switcher);
  const currentId = useApp((s) => (s.mobile.screen === 'agent' ? s.mobile.agentId : null));
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const trail = useApp((s) => s.mobile.trail) || [];
  const now = useNow();
  const [q, setQ] = useState('');
  const input = useRef(null);
  useEffect(() => {
    setQ('');
    if (sw?.focus) setTimeout(() => input.current?.focus(), 30);
  }, [sw?.nonce]);
  useEffect(() => {
    if (!sw) return;
    const onKey = (e) => e.key === 'Escape' && closeSwitcher();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [!!sw]);
  if (!sw) return null;

  const current = currentId ? agentById(currentId) : null;
  const pick = (id) => {
    if (id === currentId) closeSwitcher();
    else switchTo(id);
  };
  const live = agents.filter((a) => !a.archived);
  const sections = [];
  let back = null;
  if (q.trim()) {
    const found = live
      .map((a) => {
        const space = spaces.find((s) => s.id === a.spaceId);
        const names = [space?.title || '', a.projectId ? projectTitle(space, a.projectId) : '', a.name];
        return { a, score: matchChat(q, names, [a.lastPrompt || '', a.lastReply || '']) };
      })
      .filter((x) => x.score)
      .sort((x, y) => y.score - x.score || (y.a.lastActive || 0) - (x.a.lastActive || 0))
      .slice(0, RESULTS)
      .map((x) => x.a);
    sections.push({ key: 'found', title: null, items: found });
  } else {
    const prevId = trail.length ? trail[trail.length - 1] : recentChats().find((id) => id !== currentId);
    back = current && prevId ? agentById(prevId) : null;
    const near = neighbours(agents, current, now);
    const space = current && spaces.find((s) => s.id === current.spaceId);
    if (near.length) sections.push({ key: 'near', title: current.projectId ? projectTitle(space, current.projectId) : 'General', items: near });
    const needs = live.filter((a) => a.status === 'needs_input' && a.id !== currentId).sort((x, y) => (x.lastActive || 0) - (y.lastActive || 0));
    if (needs.length) sections.push({ key: 'needs', title: 'Needs you', items: needs });
    const waiting = new Set(needs.map((a) => a.id));
    const recent = recentChats()
      .filter((id) => id !== currentId && !waiting.has(id))
      .map((id) => agentById(id))
      .filter((a) => a && !a.archived)
      .slice(0, RECENT_SHOWN);
    if (recent.length) sections.push({ key: 'recent', title: 'Recent', items: recent });
  }

  return (
    <div className="m-switcher" role="dialog" aria-label="Go to Chat">
      <div className="m-switcher-top">
        <div className="m-search">
          <Icon name="search" size={15} />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              const first = sections[0]?.items[0];
              if (e.key === 'Enter' && q.trim() && first) pick(first.id);
            }}
            placeholder="Space, project or chat"
            aria-label="Search chats"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
        </div>
        <button type="button" className="m-switcher-cancel" onClick={closeSwitcher}>
          Cancel
        </button>
      </div>
      <div className="m-scroll">
        {back && (
          <button type="button" className="m-row m-back-to" onClick={() => pick(back.id)}>
            <Icon name="back" size={16} />
            <div className="m-row-main">
              <div className="m-row-line">
                <span className="m-row-name">Back to {back.name}</span>
              </div>
            </div>
            <StatusDot agent={back} />
          </button>
        )}
        {sections.map((s) => (
          <section key={s.key} className={cx('m-group', `m-sw-${s.key}`)}>
            {s.title && <div className="m-section">{s.title}</div>}
            {s.items.map((a) => (
              <Row key={a.id} a={a} now={now} spaces={spaces} onPick={pick} where={s.key !== 'near'} />
            ))}
          </section>
        ))}
        {q.trim() && !sections[0]?.items.length && <div className="pane-empty muted">No chat matches “{q.trim()}”.</div>}
      </div>
    </div>
  );
}
