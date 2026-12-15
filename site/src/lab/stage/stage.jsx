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
import { MomentCard } from '../../../../web/src/components/Proactive.jsx';
import { AgentView } from '../../../../web/src/components/Editor.jsx';
import { ContextMenu, QuickPick, Dialog } from '../../../../web/src/components/Overlays.jsx';
import { api } from '../../../../web/src/api.js';
import { initBridge } from '../../../../web/src/app.js';
import { startPulse } from '../../../../web/src/pulse.js';
import { boot, getState, setState, subscribeState, useApp, openAgent, openBoard, openMapAt, loadBoards, setJournalAt, agentById } from '../../../../web/src/state.js';
import '../../../../web/src/terminals.js';
import '../../../../web/src/styles.css';
import './stage.css';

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

// The moment of the piece: the chat somebody left halfway. Answered, its chat shows in the same place.
const LEFT = 'write-tests';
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
      {mo ? <MomentCard mo={mo} variant="chat" /> : agentById(id) ? <AgentView id={id} active /> : null}
    </div>
  );
}

// The board's view: everything on it, and room on the right for the note an agent is about to stick there, inside the
// paddings the page asks for. The board zooms and pans as with a wheel (Board.jsx).
const ROOM = 320; // the server puts an agent's sticky 120 to the right of everything, and it is 200 wide
let stuck = false;
function frameBoard(pad) {
  const g = document.querySelector('.board-ink > g');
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
// The Map close up on the Space whose agent draws the thread, from its upper left corner: its chats are read, and the
// other Spaces go on past the window's edge. Where all of them stay readable, all of them.
function frameMap(w, h) {
  const m = window.__orbitMap;
  const a = m?.rect('S:acme');
  const el = document.querySelector('.piece[data-piece="map"] .map-canvas');
  if (!a || !el || m.busy()) return false;
  const r = el.getBoundingClientRect();
  const wheel = (o) => el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.top, ...o }));
  const l = 26;
  const t = 26;
  const by = Math.min((h - t - 18) / (a.y2 - a.y1), (w * (w < 480 ? 0.86 : 0.62)) / (a.x2 - a.x1), 1.75 / m.zoom());
  wheel({ ctrlKey: true, deltaY: -Math.log(by) / 0.012 });
  const b = m.rect('S:acme');
  // the Map pans sideways with the wheel; up and down, it zooms: a zoom out and back in around two points moves it
  wheel({ deltaX: b.x1 - r.left - l });
  const dy = t - (m.rect('S:acme').y1 - r.top);
  const f = 2;
  wheel({ ctrlKey: true, deltaY: Math.log(f) / 0.012, clientX: r.left, clientY: r.top });
  wheel({ ctrlKey: true, deltaY: -Math.log(f) / 0.012, clientX: r.left, clientY: r.top - dy / (f - 1) });
  // the edge where the Map goes on fades; a small window ends where the Space does
  el.closest('.piece').style.setProperty('--fade', w < 600 ? '28px' : '130px');
  return true;
}
function Map_() {
  const { at } = useView();
  const r = at.map;
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => (frameMap(r.w, r.h) || ++n > 80) && clearInterval(t), 50);
    return () => clearInterval(t);
  }, [r.w, r.h]);
  return <MapView visible />;
}

function Piece({ name, children }) {
  const { at } = useView();
  const r = at[name];
  if (!r) return null;
  return (
    <div className="piece" data-piece={name} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} onMouseEnter={() => say('over', name)} onMouseLeave={() => say('over', null)}>
      {children}
    </div>
  );
}

function Stage() {
  const ready = useApp((s) => s.boot === 'ready');
  const { whole } = useView();
  if (!ready) return null;
  if (whole) return <App />;
  return (
    <>
      <Piece name="map"><Map_ /></Piece>
      <Piece name="board"><Board /></Piece>
      <Piece name="journal"><JournalPanel /></Piece>
      <Piece name="proactive"><Proactive /></Piece>
      <ContextMenu />
      <QuickPick />
      <Dialog />
    </>
  );
}

const $ = (sel) => document.querySelector(sel);
const box = (r) => r && { x: r.left, y: r.top, w: r.width, h: r.height };
const boxOf = (el) => (el && el.getClientRects().length ? box(el.getBoundingClientRect()) : null);

// What the page needs to know and to do. Rectangles are in this document's px.
window.realStage = {
  pieces: PIECES,
  on: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  place: (at) => setView({ at }),
  // The whole app, on what the piece shows; back to the pieces with whole(null).
  whole(piece) {
    if (!piece) {
      setState({ journalOpen: false, noteSheet: null, contextMenu: null });
      setJournalAt(JOURNAL);
      openMapAt();
      return setView({ whole: false });
    }
    if (piece === 'map') openMapAt();
    if (piece === 'board') openBoard('mfloginfx', 'acme');
    if (piece === 'proactive') openAgent(globalThis.__realDemo.agentId(LEFT));
    setState({ journalOpen: piece === 'journal' });
    setView({ whole: true });
  },
  // The whole app as it is: something opened from a piece that has no place among them.
  assemble: () => setView({ whole: true }),
  busy: () => !!document.querySelector('.context-menu, .palette-backdrop, .modal-backdrop, .map-card, [role="dialog"]'),
  // Where things are now: a chat on the Map, an agent's sticky on the board (or where it will land), a note in the list.
  chat(name) {
    const m = window.__orbitMap;
    const r = m && m.rect(globalThis.__realDemo.agentId(name));
    return r && { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 };
  },
  el: (sel) => boxOf($(sel)),
  region: (id) => {
    const r = window.__orbitMap?.rect(id);
    return r && { x: r.x1, y: r.y1, w: r.x2 - r.x1, h: r.y2 - r.y1 };
  },
  settled: () => !!window.__orbitMap && window.__orbitMap.count() > 0 && !window.__orbitMap.busy(),
  sticky() {
    const g = $('.board-ink > g');
    const m = g && /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
    if (!m) return null;
    const [x, y, z] = m.slice(1).map(Number);
    const r = g.ownerSVGElement.getBoundingClientRect();
    const b = g.getBBox();
    const right = b.x + b.width;
    return { x: r.left + x + (stuck ? right - 200 : right + 120) * z, y: r.top + y + -20 * z, w: 200 * z, h: 120 * z };
  },
  note: (title) => boxOf([...document.querySelectorAll('.jn-note-row')].find((el) => !title || el.textContent.includes(title))),
  // What an agent does in this world, as `orbit sticky` and `orbit note` do it.
  stick(text, to) {
    if (stuck) return;
    globalThis.__realDemo.stick('Logged out', text, to);
    stuck = true;
  },
  write: (title, text, agent) => api.createNote({ title, text, agentId: globalThis.__realDemo.agentId(agent) }),
  task: (name, text) => globalThis.__orbitFixtureType(name, text),
  finish: (name) => globalThis.__orbitFixtureFinish(name),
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
  openMapAt();
  await loadBoards();
  // A chat, a form or a page that has no place among the pieces opens in the whole app.
  let was = getState();
  subscribeState(() => {
    const s = getState();
    if (s === was) return;
    const tab = (x) => x.groups[x.activeGroup]?.active || null;
    const left = tab(s) !== tab(was) && tab(s) && tab(s) !== 'map' && tab(s) !== 'board';
    const asks = ['spaceDialog', 'shareDialog', 'accountDialog', 'signIn', 'fileView', 'dialog', 'quickPick'].some((k) => s[k] && !was[k]);
    was = s;
    if (view.whole || !(left || asks)) return;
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
