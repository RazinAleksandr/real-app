// Real Lab: one live Real taken apart. The Lab page shows four pieces of the app (the Map, a Board, AJournal and a
// Proactive card) in four places of one iframe. They are the app's own components over one sample world, so what
// happens in one shows in the others; expanded, the same world is the whole app (App.jsx), where the visitor left it.
// site/tools/lab-app.mjs builds it as lab/app/stage.html; site/src/lab/lab.js says where each piece goes (realStage).
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../../../../web/src/App.jsx';
import MapView from '../../../../web/src/components/MapView.jsx';
import BoardPane from '../../../../web/src/components/Board.jsx';
import { JournalPanel } from '../../../../web/src/components/Journal.jsx';
import { MomentCard, ProactivePanel } from '../../../../web/src/components/Proactive.jsx';
import { AgentView } from '../../../../web/src/components/Editor.jsx';
import { ChatView, useChat } from '../../../../web/src/components/Chat.jsx';
import { StatusDot } from '../../../../web/src/components/common.jsx';
import { ContextMenu, QuickPick, Dialog } from '../../../../web/src/components/Overlays.jsx';
import { api } from '../../../../web/src/api.js';
import { initBridge } from '../../../../web/src/app.js';
import { startPulse } from '../../../../web/src/pulse.js';
import { boot, getState, setState, subscribeState, useApp, openAgent, openBoard, openMapAt, loadBoards, setJournalAt, agentById, setProactiveLevel } from '../../../../web/src/state.js';
import { peekSession } from '../../../../web/src/terminals.js';
import '../../../../web/src/styles.css';
import './stage.css';

// ?scene=: one stage of its own further down the page. `board`: the whole app, a board with a chat beside it.
// `proactive`: the app's Proactive panel alone, off until the visitor moves its slider (with ?proactive=off).
const SCENE = new URLSearchParams(location.search).get('scene') || '';
if (SCENE) document.documentElement.classList.add(`scene-${SCENE}`);
const PIECES = ['map', 'board', 'journal', 'proactive'];
const listeners = new Set();
const say = (type, data) => listeners.forEach((fn) => fn(type, data));

// where the pieces go (px, in this document) and whether the whole app shows instead
let view = { whole: false, at: {} };
const JOURNAL = { kind: 'space', id: 'acme', project: 'website' };
const subs = new Set();
const setView = (patch) => {
  view = { ...view, ...patch };
  document.documentElement.classList.toggle('whole', view.whole);
  subs.forEach((fn) => fn());
};
const useView = () => useSyncExternalStore((fn) => (subs.add(fn), () => subs.delete(fn)), () => view);

// The moment of the piece: the chat somebody left halfway. Answered, its chat shows in the same place, as the app's
// Chat view: the message that went, the agent at work and, soon, its answer.
const LEFT = 'write-tests';
const ANSWER_MS = 3400;
function Answered({ id }) {
  const agent = useApp((s) => agentById(id, s));
  const chat = useChat(id, true, true);
  const works = agent.status === 'working';
  // from the message that went: the chat before it is in the whole app
  const from = chat.messages.findLastIndex((m) => m.role === 'user');
  const last = { ...chat, messages: from < 0 ? [] : chat.messages.slice(from), hasMore: false };
  useEffect(() => {
    if (!works) return undefined;
    const t = setTimeout(() => globalThis.__orbitFixtureFinish(LEFT), ANSWER_MS);
    return () => clearTimeout(t);
  }, [works]);
  return (
    <div className="stage-chat">
      <div className="stage-chat-head"><StatusDot agent={agent} /><b>{agent.name}</b><span>Acme › api</span><span>{works ? 'working' : 'done'}</span></div>
      <ChatView agent={agent} chat={last} />
    </div>
  );
}
function Proactive() {
  const { at } = useView();
  const id = globalThis.__realDemo.agentId(LEFT);
  const mo = useApp((s) => (s.proactive?.moments || []).find((m) => m.agentId === id && m.status === 'shown') || null);
  const ref = useRef(null);
  useEffect(() => {
    say('moment', mo ? 'waits' : 'answered');
    const el = ref.current?.firstElementChild;
    if (!mo || !el) return undefined;
    // the card is as tall as its words: the page gives it that much
    const ro = new ResizeObserver(() => say('height', { piece: 'proactive', h: Math.ceil(el.getBoundingClientRect().height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!mo]);
  // on the whole screen of a phone: the chat itself, with the card over it
  if (at.proactive?.chat) return <AgentView id={id} active />;
  return (
    <div className="stage-moment" ref={ref}>
      {mo ? <MomentCard mo={mo} variant="chat" /> : agentById(id) ? <Answered id={id} /> : null}
    </div>
  );
}

// The board's view: everything on it, and room on the right for the note an agent is about to stick there, inside the
// paddings the page asks for. The board zooms and pans as with a wheel (Board.jsx).
const ROOM = 320; // the server puts an agent's sticky 120 to the right of everything, and it is 200 wide
let stuck = false;
function frameBoard(pad) {
  const g = document.querySelector(SCENE ? '.board-ink > g' : '.piece .board-ink > g');
  const el = g?.closest('.board-canvas');
  const m = g && /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
  if (!m || !el.clientWidth) return false;
  const [x, y, z] = m.slice(1).map(Number);
  const b = g.getBBox();
  const p = { l: 32, t: 32, r: 32, b: 32, ...pad };
  const w = b.width + (stuck ? 0 : ROOM);
  const to = Math.min(1.4, (el.clientWidth - p.l - p.r) / w, (el.clientHeight - p.t - p.b) / b.height);
  const r = el.getBoundingClientRect();
  const wheel = (o) => el.dispatchEvent(new WheelEvent('wheel', { bubbles: false, cancelable: true, clientX: r.left, clientY: r.top, ...o }));
  wheel({ ctrlKey: true, deltaY: -Math.log(to / z) / 0.01 });
  const left = p.l + (el.clientWidth - p.l - p.r - w * to) * (p.end ? 1 : 0.5);
  const top = p.t + (el.clientHeight - p.t - p.b - b.height * to) / 2;
  wheel({ deltaX: (x * to) / z - (left - b.x * to), deltaY: (y * to) / z - (top - b.y * to) });
  return true;
}
function Board() {
  const { at } = useView();
  const r = at.board;
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => (frameBoard(r.pad) || ++n > 60) && clearInterval(t), 50);
    return () => clearInterval(t);
  }, [r.w, r.h]);
  return <BoardPane spaceId="acme" />;
}
// The Map with its Spaces whole, as large as the window lets them be, from the upper left corner: the thread comes in
// from the left. The app lays the Spaces out for the shape of the canvas; a canvas taller than its window keeps them
// side by side in one column each (two Spaces) or makes one tall (one Space).
let map = null; // the piece's own Map: the whole app has another one
const mapShape = (r) => Math.max(r.h, (r.w - 56) / (getState().spaces.filter((s) => s.id !== 'other').length > 1 ? 2.05 : 1) + 120);
function frameMap(w, h) {
  map = map || window.__orbitMap;
  const ids = getState().spaces.filter((s) => s.id !== 'other').map((s) => `S:${s.id}`);
  const all = () => {
    const r = ids.map((id) => map.rect(id)).filter(Boolean);
    return r.length && { x1: Math.min(...r.map((x) => x.x1)), y1: Math.min(...r.map((x) => x.y1)), x2: Math.max(...r.map((x) => x.x2)), y2: Math.max(...r.map((x) => x.y2)) };
  };
  const el = document.querySelector('.piece[data-piece="map"] .map-canvas');
  const a = map && all();
  if (!a || !el || map.busy()) return false;
  const r = el.getBoundingClientRect();
  const wheel = (o) => el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.top, ...o }));
  const [pl, pr, pt, pb] = w < 420 ? [20, 20, 18, 18] : [26, 22, 20, 20];
  const by = Math.min((h - pt - pb) / (a.y2 - a.y1), (w - pl - pr) / (a.x2 - a.x1), 1.6 / map.zoom());
  wheel({ ctrlKey: true, deltaY: -Math.log(by) / 0.012 });
  const b = all();
  // the Map pans sideways with the wheel; up and down, it zooms: a zoom out and back in around two points moves it
  wheel({ deltaX: b.x1 - r.left - Math.max(pl, w < 420 ? (w - b.x2 + b.x1) / 2 : pl) });
  const dy = Math.max(pt, (h - b.y2 + b.y1) / 2) - (b.y1 - r.top);
  const f = 2;
  wheel({ ctrlKey: true, deltaY: Math.log(f) / 0.012, clientX: r.left, clientY: r.top });
  wheel({ ctrlKey: true, deltaY: -Math.log(f) / 0.012, clientX: r.left, clientY: r.top - dy / (f - 1) });
  return true;
}
function Map_() {
  const { at, whole } = useView();
  const r = at.map;
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => (frameMap(r.w, r.h) || ++n > 80) && clearInterval(t), 50);
    return () => clearInterval(t);
  }, [r.w, r.h]);
  return <MapView visible={!whole} />;
}

function Piece({ name, children }) {
  const { at } = useView();
  const r = at[name];
  if (!r) return null;
  return (
    <div className="piece" data-piece={name} style={{ left: r.x, top: r.y, width: r.w, height: r.h, ...(name === 'map' && { '--canvas-h': `${mapShape(r)}px` }) }} onMouseEnter={() => say('over', name)} onMouseLeave={() => say('over', null)}>
      {children}
    </div>
  );
}

function Stage() {
  const ready = useApp((s) => s.boot === 'ready');
  const { whole } = useView();
  if (!ready) return null;
  if (SCENE === 'board') return <App />;
  if (SCENE === 'proactive') return <><ProactivePanel /><ContextMenu /><QuickPick /><Dialog /></>;
  // Opened, the whole app covers the pieces; they stay as they are under it, so closing it finds them as they were.
  return (
    <>
      <div className="pieces" inert={whole}>
        <Piece name="map"><Map_ /></Piece>
        <Piece name="board"><Board /></Piece>
        <Piece name="journal"><JournalPanel /></Piece>
        <Piece name="proactive"><Proactive /></Piece>
      </div>
      {whole ? <div className="whole-app"><App /></div> : <><ContextMenu /><QuickPick /><Dialog /></>}
    </>
  );
}

const $ = (sel) => document.querySelector(sel);
const box = (r) => r && { x: r.left, y: r.top, w: r.width, h: r.height };
const boxOf = (el) => (el && el.getClientRects().length ? box(el.getBoundingClientRect()) : null);

const PLAN = { id: 'mflaunchfx', space: 'side', title: 'Launch page', chat: 'pricing-page' }; // the board of ?scene=board
let kept = { journalAt: JOURNAL }; // what AJournal shows in its window
// What the page needs to know and to do. Rectangles are in this document's px.
window.realStage = {
  pieces: PIECES,
  on: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  place: (at) => setView({ at }),
  // The whole app, on what the piece shows; back to the pieces with whole(null).
  whole(piece) {
    if (!piece) {
      setState({ journalOpen: false, noteSheet: null, contextMenu: null, toasts: [] });
      setJournalAt(kept.journalAt);
      openMapAt();
      return setView({ whole: false });
    }
    kept = { journalAt: getState().journalAt };
    if (piece === 'map') openMapAt();
    if (piece === 'board') openBoard('mfloginfx', 'acme');
    if (piece === 'proactive') openAgent(globalThis.__realDemo.agentId(LEFT));
    setState({ journalOpen: piece === 'journal', toasts: [] });
    setView({ whole: true });
  },
  // The whole app as it is: something opened from a piece that has no place among them.
  assemble: () => (setState({ toasts: [] }), setView({ whole: true })),
  busy: () => !!document.querySelector('.context-menu, .palette-backdrop, .modal-backdrop, .map-card, [role="dialog"]'),
  // Where things are now: a chat on the Map, an agent's sticky on the board (or where it will land), a note in the list.
  chat(name) {
    const r = map && map.rect(globalThis.__realDemo.agentId(name));
    return r && { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 };
  },
  el: (sel) => boxOf($(`.piece ${sel}`)),
  region: (id) => {
    const r = map?.rect(id);
    return r && { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 };
  },
  settled: () => !!map && map.count() > 0 && !map.busy(),
  sticky() {
    const g = $('.piece .board-ink > g');
    const m = g && /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
    if (!m) return null;
    const [x, y, z] = m.slice(1).map(Number);
    const r = g.ownerSVGElement.getBoundingClientRect();
    const b = g.getBBox();
    const right = b.x + b.width;
    return { x: r.left + x + (stuck ? right - 200 : right + 120) * z, y: r.top + y + -20 * z, w: 200 * z, h: 120 * z };
  },
  note: (title) => boxOf([...document.querySelectorAll('.piece .jn-note-row')].find((el) => !title || el.textContent.includes(title))),
  // What an agent does in this world, as `orbit sticky` and `orbit note` do it.
  stick(text, to) {
    if (stuck) return;
    globalThis.__realDemo.stick('Logged out', text, to);
    stuck = true;
  },
  write: (title, text, agent) => api.createNote({ title, text, agentId: globalThis.__realDemo.agentId(agent) }),
  task: (name, text) => globalThis.__orbitFixtureType(name, text),
  finish: (name) => globalThis.__orbitFixtureFinish(name),
  openChat: (name) => openAgent(globalThis.__realDemo.agentId(name)), // its chat in the whole app
  level: (lv) => setProactiveLevel('acme', null, lv),
  // the board beside its chat: Add to Chat as the visitor clicks it, the words to go with it, the agent's answer
  add() {
    [...document.querySelectorAll('.board-head .board-act')].find((b) => /Add to Chat/.test(b.textContent))?.click();
  },
  ask(text) {
    const term = peekSession(globalThis.__realDemo.agentId(PLAN.chat))?.term;
    term?.input(` ${text}`);
    setTimeout(() => term?.input('\r'), 500);
  },
  reply(text, to) {
    if (stuck) return;
    globalThis.__realDemo.stick(PLAN.title, text, to);
    stuck = true;
    globalThis.__orbitFixtureFinish(PLAN.chat);
  },
  // Until the visitor is inside, the wheel scrolls the page, not the Map, the board or a list.
  quiet(on) {
    quiet = on;
    document.documentElement.classList.toggle('quiet', on);
  },
};
let quiet = true;
document.documentElement.classList.add('quiet');
window.addEventListener('wheel', (e) => quiet && e.isTrusted && !view.whole && e.stopImmediatePropagation(), { capture: true, passive: true });
window.addEventListener('pointerdown', (e) => say('down', e.target.closest?.('.piece')?.dataset.piece || null), true);
// A menu is wider than its piece: the page shows as much of this document as the menu takes.
new MutationObserver(() => say('menus', [...document.querySelectorAll('.context-menu')].map((el) => boxOf(el)).filter(Boolean))).observe(document.body, { childList: true, subtree: true });

initBridge({ page: 'main' });
boot().then(async () => {
  setState({ isMobile: false, journalOpen: false, tour: null });
  setJournalAt(JOURNAL);
  if (!SCENE) openMapAt();
  await loadBoards();
  if (SCENE === 'board') {
    setState({ selectedSpaceId: PLAN.space, sidebarVisible: false, splitRatio: 0.57 });
    openBoard(PLAN.id, PLAN.space);
    openAgent(globalThis.__realDemo.agentId(PLAN.chat), { side: true });
    let n = 0;
    const t = setInterval(() => (frameBoard({ l: 30, r: 10, t: 70, b: 40 }) || ++n > 60) && clearInterval(t), 60);
  }
  if (SCENE === 'proactive') {
    // the panel is the whole stage: it stays open, and a level turned up is followed by a look at the Space's chats
    setState({ proactivePanel: true, proactiveSpace: 'acme', selectedSpaceId: 'acme' });
    const order = ['off', 'light', 'medium', 'high'];
    let levels = {};
    subscribeState(() => {
      const s = getState();
      if (!s.proactivePanel) setState({ proactivePanel: true, proactiveSpace: 'acme' });
      for (const [id, lv] of Object.entries(s.proactive?.spaces || {})) {
        const old = levels[id] || 'off';
        if (old === lv) continue;
        levels = { ...levels, [id]: lv };
        if (id === 'acme') say('level', lv);
        if (order.indexOf(lv) > order.indexOf(old)) globalThis.__realDemo.look(id);
      }
    });
  }
  // A chat, a form or a page that has no place among the pieces opens in the whole app.
  let was = getState();
  subscribeState(() => {
    const s = getState();
    if (s === was) return;
    const tab = (x) => x.groups[x.activeGroup]?.active || null;
    const left = tab(s) !== tab(was) && tab(s) && tab(s) !== 'map' && tab(s) !== 'board';
    const asks = ['spaceDialog', 'shareDialog', 'accountDialog', 'signIn', 'fileView', 'dialog', 'quickPick'].some((k) => s[k] && !was[k]);
    was = s;
    if (SCENE || view.whole || !(left || asks)) return;
    // an answered moment opens its chat: here the chat takes the card's place
    const id = globalThis.__realDemo.agentId(LEFT);
    if (left && !asks && tab(s) === `agent:${id}` && !s.proactive?.moments?.some((m) => m.agentId === id && m.status === 'shown')) return setTimeout(() => openMapAt());
    say('leave', tab(s));
  });
  window.realStage.ready = true;
  say('ready');
});
startPulse();
createRoot(document.getElementById('root')).render(<Stage />);
