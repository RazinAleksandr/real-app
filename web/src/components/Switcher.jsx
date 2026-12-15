// Go to Chat on the phone page and in the narrow window (SPEC.md "Phone navigation"): from a chat's title, Home's
// search or ⌘K. Before typing: back to the chat before, the chat's project's other chats, the ones that need you, the
// ones opened last on this device. Typing searches Space, project and chat names and each chat's last prompt and reply
// at once, then the chat search (POST /api/agents/search, as the desktop palette) adds the conversations, older chats
// included, each with the passage that matched. Picking one opens it on top of the current chat, so Back leads through
// the chats before.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MessagePreview } from './Markdown.jsx';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import { useApp, getState, setState, openAgent, agentById, rememberHistoryAgent, findTab, featureOn, closeNoteSheet, mobileChatId, setOnMobileChatLeft, switchLayout } from '../state.js';
import { peekSession } from '../terminals.js';
import { store, projectTitle, sortChats, splitOlder, matchChat, relTime, cx, STATUS_LABEL } from '../lib.js';
import { StatusDot, Marked, useNow } from './common.jsx';
import { NavBar, LargeTitle, useScrolled, pressBeside } from './MobileBars.jsx';
import { useFocusReturn } from '../focus.js';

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
setOnMobileChatLeft(leave); // a wide window: another chat took its place on the right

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

function leaveMobile() {
  closeSwitcher();
  switchLayout();
}

// ↓ and ↑ walk the field and the chats under it, as in the desktop's ⌘K; Enter opens the one with the focus.
function walkRows(e) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const stops = [...e.currentTarget.querySelectorAll('input, .m-row')];
  const next = stops[stops.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
  e.preventDefault();
  next?.focus();
}

// over: a note, the notes or a file is open under it.
export const openSwitcher = (focus = false, over = false) => setState({ mobile: { ...getState().mobile, switcher: { focus, over, nonce: Date.now() } } });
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

function Row({ a, hit, now, spaces, onPick, where = true }) {
  const event = a.lastReply || a.lastPrompt;
  const space = spaces.find((s) => s.id === a.spaceId);
  const snip = hit?.snippet;
  const open = useApp((s) => s.mobileWide && s.mobile.agentId === a.id);
  return (
    <button type="button" className={cx('m-row m-row-home', open && 'open')} aria-current={open || undefined} onClick={() => onPick(a.id)}>
      <StatusDot agent={a} />
      <div className="m-row-main">
        <div className="m-row-line">
          <span className="m-row-name">
            <Marked text={a.name} ranges={hit?.nameRanges} />
          </span>
          <span className="m-row-time">{relTime(a.lastActive, now)}</span>
        </div>
        {where && (
          <div className="m-row-where">
            {space?.title || a.spaceId}
            {a.projectId ? ` › ${projectTitle(space, a.projectId)}` : ''}
          </div>
        )}
        <div className="m-row-sub">
          {snip ? (
            <>
              {snip.role === 'user' && <span className="pal-who">You: </span>}
              <Marked text={snip.text} ranges={snip.ranges} />
            </>
          ) : event ? (
            <MessagePreview text={event} />
          ) : (
            STATUS_LABEL[a.status]
          )}
        </div>
      </div>
    </button>
  );
}

// The sheet over a chat, or (`tab`) the Search tab: the same lists on a screen of its own, with a large title, as the
// iPhone's Search tab. The tab keeps its query, results and place while a chat opened from it is open (Back returns to
// them), and its field takes the focus when the tab is picked in the tab bar (`mobile.searchFocus`).
const TAB = { focus: false, nonce: 0 };
const kept = { q: '', found: null, top: 0 };
export function Switcher({ tab = false }) {
  const sheet = useApp((s) => s.mobile.switcher);
  const sw = tab ? TAB : sheet;
  const focusAt = useApp((s) => (tab ? s.mobile.searchFocus : null));
  const currentId = useApp((s) => (tab ? null : mobileChatId(s)));
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const trail = useApp((s) => s.mobile.trail) || [];
  const wide = useApp((s) => s.mobileWide);
  const now = useNow();
  const showOther = useApp((s) => s.settings.showOther);
  const searchOn = useApp((s) => featureOn('sessionSearch', s)); // on hold: names and last messages only while off
  const [q, setQ] = useState(() => (tab ? kept.q : ''));
  const [found, setFound] = useState(() => (tab ? kept.found : null)); // the chat search's answer for { q }
  const input = useRef(null);
  const scroll = useRef(null);
  const scrolled = useScrolled(scroll);
  useFocusReturn(input, !!sw?.focus); // opened to type in it (⌘K): back to the message being written
  const text = q.trim();
  useEffect(() => {
    if (!sw || !text || !searchOn) return undefined;
    let current = true;
    const t = setTimeout(() => {
      api
        .searchChats({ q: text, includeOther: showOther, prefix: !/\s$/.test(q) })
        .then((r) => current && setFound({ q: text, results: r.results || [] }))
        .catch(() => {}); // the names above still answer
    }, 120);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [q, sw?.nonce, showOther, searchOn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab) return;
    setQ('');
    if (sw?.focus) setTimeout(() => input.current?.focus(), 30);
  }, [sw?.nonce]);
  useEffect(() => {
    if (tab) Object.assign(kept, { q, found });
  }, [tab, q, found]);
  useLayoutEffect(() => {
    if (tab && scroll.current) scroll.current.scrollTop = kept.top;
  }, [tab]);
  useEffect(() => {
    if (focusAt) setTimeout(() => input.current?.focus(), 30);
  }, [focusAt]);
  useEffect(() => {
    if (!sw || tab) return;
    const onKey = (e) => e.key === 'Escape' && closeSwitcher();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [!!sw, tab]);
  if (!sw) return null;

  const current = currentId ? agentById(currentId) : null;
  const hits = new Map(found && found.q === text ? found.results.map((r) => [r.agent.id, r]) : []);
  const pick = (id) => {
    // the chat shows, not the note over it; the note saves its words as it closes (a wide window: openAgent decides)
    if (sw?.over && !wide) closeNoteSheet();
    if (sw?.over) setState({ fileView: null }); // nor a file over it
    if (id === currentId && !wide) closeSwitcher(); // in a wide window the Map or a note may be over it
    else {
      if (!agentById(id) && hits.has(id)) rememberHistoryAgent(hits.get(id).agent); // an older chat, outside the list
      switchTo(id);
    }
  };
  const live = agents.filter((a) => !a.archived);
  const sections = [];
  let back = null;
  if (text) {
    const named = live
      .map((a) => {
        const space = spaces.find((s) => s.id === a.spaceId);
        const names = [space?.title || '', a.projectId ? projectTitle(space, a.projectId) : '', a.name];
        return { a, score: matchChat(q, names, [a.lastPrompt || '', a.lastReply || '']) };
      })
      .filter((x) => x.score)
      .sort((x, y) => y.score - x.score || (y.a.lastActive || 0) - (x.a.lastActive || 0))
      .map((x) => x.a);
    // The search's chats first (names and conversations), then the names it did not find.
    const searched = [...hits.values()].map((r) => agentById(r.agent.id) || r.agent);
    const seen = new Set();
    const items = [...searched, ...named].filter((a) => !seen.has(a.id) && seen.add(a.id)).slice(0, RESULTS);
    sections.push({ key: 'found', title: null, items });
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

  // ⌘K holds the layout's command too: at the end of the lists, or by its words. Only a wide window has the choice.
  const toDesktop = wide && !tab && (!text || (text.length > 2 && 'switch to desktop layout mobile mode'.includes(text.toLowerCase())));
  const toDesktopRow = toDesktop && (
    <button type="button" className="m-row m-back-to m-sw-layout" onClick={leaveMobile}>
      <Icon name="desktop" size={16} />
      <div className="m-row-main">
        <div className="m-row-line">
          <span className="m-row-name">Switch to Desktop Layout</span>
        </div>
      </div>
    </button>
  );

  const field = (
    <input
      ref={input}
      value={q}
      onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => {
        const first = sections[0]?.items[0];
        if (e.key !== 'Enter' || !text || !(first || toDesktop)) return;
        e.preventDefault(); // the focus goes back to the button it came from: this Enter must not press it
        if (first) pick(first.id);
        else leaveMobile();
      }}
      placeholder="Search chats"
      aria-label="Search chats"
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="go"
    />
  );
  const lists = (
    <>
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
            <Row key={a.id} a={a} hit={s.key === 'found' ? hits.get(a.id) : null} now={now} spaces={spaces} onPick={pick} where={s.key !== 'near'} />
          ))}
        </section>
      ))}
      {toDesktopRow}
      {text && !toDesktop && !sections[0]?.items.length && <div className="pane-empty muted">No chat matches “{text}”.</div>}
    </>
  );
  if (tab) {
    return (
      <div className="m-screen m-search-screen">
        <NavBar title="Search" large scrolled={scrolled} />
        <div className="m-scroll" ref={scroll} onScroll={(e) => (kept.top = e.currentTarget.scrollTop)}>
          <LargeTitle title="Search" />
          <label className="m-find">
            <Icon name="search" size={15} strokeWidth={1.5} />
            {field}
          </label>
          {lists}
        </div>
      </div>
    );
  }
  return (
    <div className="m-switcher" role="dialog" aria-label="Go to Chat" onKeyDown={walkRows} onClick={pressBeside(closeSwitcher)}>
      <div className="m-switcher-top">
        <div className="m-search">
          <Icon name="search" size={15} />
          {field}
        </div>
        <button type="button" className="m-switcher-cancel" onClick={closeSwitcher}>
          Cancel
        </button>
      </div>
      <div className="m-scroll">{lists}</div>
    </div>
  );
}
