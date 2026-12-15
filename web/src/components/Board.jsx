// Board: a whiteboard tab for thinking with pictures (shapes, arrows, sticky notes, text, freehand, images), a small
// Excalidraw. A board is placed in Space → project like a journal note; the server keeps it as a .excalidraw file
// with its latest picture and its words for agents (server/lib/boards.js). From here a board, or the part of it
// that is selected, goes into a chat's input as a picture with the path of its words, or into AJournal as a note.
// The drawing model is board.js; this file is the editor: tools, selection, text editing, the view, saving. The same
// board can be open in several windows, and agents add to it: board-sync.js brings the changes together.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Icon from '../icons.jsx';
import {
  useApp, getState, boardOnScreen, openBoard, createBoard, renameBoard, moveBoard, deleteBoard, saveBoardElements, watchBoards, toast, errorToast,
  openContextMenu, openQuickPick, visibleSpaces, saveNote, agentById, openAgent, toggleJournal,
} from '../state.js';
import { api, uploadFile, uploadBoardImage, fileUrl, fitsKeepalive } from '../api.js';
import { peekSession, jumpToAgent } from '../terminals.js';
import { isApp, appHost, post, onBeforeQuit } from '../app.js';
import {
  STROKES, FILLS, STICKY, FONT_SIZES, SHAPES, LINEAR, LINE_HEIGHT, newElement, bump, bounds, unionBounds, hits, reroute, setLinearPoints,
  bindTarget, bindEnd, fitText, layoutLabel, relabel, labelOf, isSticky, fontCss, newId, outline, changeOf, applyChange, settle,
} from '../board.js';
import { createSync } from '../board-sync.js';
import { bound, indexed, indexAfter, indexBefore } from '../../../server/lib/board-merge.js';
import { cx, isMac, MOD, projectTitle } from '../lib.js';
import { Spinner } from './common.jsx';

const SHIFT = isMac ? '⇧' : 'Shift+';
const DEL = isMac ? '⌫' : 'Delete';

const TOOLS = [
  { id: 'select', icon: 'bSelect', label: 'Select', key: 'V or 1', codes: ['KeyV', 'Digit1'] },
  { id: 'hand', icon: 'bHand', label: 'Move the view', key: 'H, or hold Space', codes: ['KeyH'] },
  { id: 'rectangle', icon: 'bRect', label: 'Rectangle', key: 'R or 2', codes: ['KeyR', 'Digit2'] },
  { id: 'diamond', icon: 'bDiamond', label: 'Diamond', key: 'D or 3', codes: ['KeyD', 'Digit3'] },
  { id: 'ellipse', icon: 'bEllipse', label: 'Ellipse', key: 'O or 4', codes: ['KeyO', 'Digit4'] },
  { id: 'arrow', icon: 'bArrow', label: 'Arrow: drag from one shape to another to join them', key: 'A or 5', codes: ['KeyA', 'Digit5'] },
  { id: 'line', icon: 'bLine', label: 'Line', key: 'L or 6', codes: ['KeyL', 'Digit6'] },
  { id: 'freedraw', icon: 'pencil', label: 'Pen', key: 'P or 7', codes: ['KeyP', 'Digit7'] },
  { id: 'text', icon: 'bText', label: 'Text (or double-click anywhere)', key: 'T or 8', codes: ['KeyT', 'Digit8'] },
  { id: 'sticky', icon: 'bSticky', label: 'Sticky note', key: 'S or 9', codes: ['KeyS', 'Digit9'] },
  { id: 'image', icon: 'image', label: `Picture from a file (or paste one with ${MOD}V)`, key: 'I', codes: ['KeyI'] },
  { id: 'eraser', icon: 'bEraser', label: 'Eraser', key: 'E or 0', codes: ['KeyE', 'Digit0'] },
];
const DRAW_TOOLS = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'sticky']);
const MIN_Z = 0.1;
const MAX_Z = 5;
const HANDLE = 8; // px on screen
const HISTORY = 100;
const PAUSE = 300; // ms without a change before a save, and at most LONGEST after the first unsaved one
const LONGEST = 1200;
const DRAFT_AGE = 7 * 24 * 3600 * 1000; // as long as the server remembers what was deleted (lib/boards.js)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slug = (s) => String(s || 'board').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'board';

// ------------------------------------------------------------------ the tab

let keysGiven = 0; // the last openBoard() whose board got the keyboard

// active: its tab is the one in front, in the group in use.
export default function BoardPane({ spaceId: groupSpace, active = false }) {
  const selected = useApp((s) => s.selectedSpaceId);
  const spaceId = groupSpace || selected;
  const loaded = useApp((s) => s.boardsLoaded);
  const id = useApp((s) => boardOnScreen(s, spaceId));
  const summary = useApp((s) => s.boards.find((b) => b.id === id) || null);
  const [scene, setScene] = useState(null); // { id, rev, scene } of the board on screen
  const [failed, setFailed] = useState(null);

  useEffect(() => {
    if (!id) return;
    let gone = false;
    setScene(null);
    setFailed(null);
    api.board(id).then(
      (b) => !gone && setScene({ id: b.id, rev: b.rev, scene: b.scene }),
      (e) => !gone && setFailed(e),
    );
    return () => { gone = true; };
  }, [id]);

  // Opened by the user: the keyboard leaves the field it was in (a chat's terminal, say), and the editor takes it as
  // soon as it is there.
  const asked = useApp((s) => s.boardAsked);
  useEffect(() => {
    if (!active || asked === keysGiven) return;
    keysGiven = asked;
    if (typing()) document.activeElement.blur();
  }, [active, asked]);

  if (!loaded) return <div className="pane-empty"><Spinner /></div>;
  if (!id) return <BoardsEmpty spaceId={spaceId} />;
  if (failed) return <div className="pane-empty">Could not open the board: {failed.message}</div>;
  if (!scene || scene.id !== id || !summary) return <div className="pane-empty"><Spinner /></div>;
  return <BoardEditor key={id} board={summary} initial={scene} spaceId={spaceId} active={active} asked={asked} />;
}

// Is the keyboard in a field someone writes in? The board's own (where its keys arrive) is not one.
const typing = (el = document.activeElement) => !!el && !el.classList.contains('board-keys') && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
// Does something cover the page (a dialog, the palette, a menu)? Then the keys are its.
const covered = () => !!document.querySelector('.modal-backdrop, .palette-backdrop, .demo-backdrop, .context-menu');

function BoardsEmpty({ spaceId }) {
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const others = useApp((s) => s.boards.length);
  const make = async () => {
    try {
      await createBoard({ title: 'Untitled board', spaceId: space && !space.virtual ? space.id : null });
    } catch (e) {
      errorToast(e, 'Could not make a board');
    }
  };
  return (
    <div className="board-empty">
      <Icon name="board" size={40} strokeWidth={0.9} />
      <h2>Boards</h2>
      <p>Sketch an idea with boxes, arrows and sticky notes, then hand the picture to a chat or keep it as a note. Chats of
        this {space && !space.virtual ? 'Space' : 'computer'} can read its words with <code>orbit board</code>.</p>
      <div className="board-empty-actions">
        <button type="button" className="btn primary" onClick={make}>New Board</button>
        {others > 0 && <button type="button" className="btn" onClick={(e) => boardsMenu(e, null, spaceId)}>Open a Board…</button>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ menus that need no editor

function placeLabel(board, spaces) {
  const sp = board.spaceId && spaces.find((s) => s.id === board.spaceId);
  if (!sp) return 'Unsorted';
  return `${sp.title} › ${board.projectId ? projectTitle(sp, board.projectId) : 'General'}`;
}

function boardsMenu(e, current, spaceId) {
  const s = getState();
  const r = e.currentTarget.getBoundingClientRect();
  const mine = s.boards.filter((b) => b.spaceId === spaceId);
  const rest = s.boards.filter((b) => b.spaceId !== spaceId);
  const item = (b) => ({ label: rest.includes(b) ? `${b.title} — ${placeLabel(b, s.spaces)}` : b.title, checked: b.id === current?.id, run: () => openBoard(b.id, spaceId) });
  openContextMenu(r.left, r.bottom + 2, [
    {
      label: 'New Board',
      run: () => {
        const sp = s.spaces.find((x) => x.id === spaceId);
        createBoard({ title: 'Untitled board', spaceId: sp && !sp.virtual ? sp.id : null }).catch((er) => errorToast(er, 'Could not make a board'));
      },
    },
    (mine.length || rest.length) && { separator: true },
    ...mine.map(item),
    mine.length && rest.length && { separator: true },
    ...rest.slice(0, 30).map(item),
  ]);
}

function pickPlace(board) {
  const s = getState();
  const items = [{ id: '', label: 'Unsorted', detail: 'No Space', current: !board.spaceId }];
  for (const sp of visibleSpaces(s).filter((x) => !x.virtual)) {
    items.push({ id: `${sp.id}\n`, label: `${sp.title} › General`, detail: 'The whole Space', current: board.spaceId === sp.id && !board.projectId });
    for (const p of sp.projects || []) items.push({ id: `${sp.id}\n${p.id}`, label: `${sp.title} › ${p.title || p.id}`, detail: 'Its chats read the board with orbit board', current: board.spaceId === sp.id && board.projectId === p.id });
  }
  openQuickPick({
    title: 'Move the board to…',
    placeholder: 'Space or project',
    items,
    onPick: (it) => {
      const [spaceId, projectId] = it.id.split('\n');
      moveBoard(board.id, { spaceId: spaceId || null, projectId: projectId || null });
    },
  });
}

// The chat a picture goes to: the one on screen next to the board, else a pick of the chats open in tabs and the
// Space's recent ones.
function pickChat(spaceId, onPick) {
  const s = getState();
  const chat = (k) => (k && k.startsWith('agent:') ? agentById(k.slice(6), s) : null);
  const onScreen = s.groups.map((g) => chat(g.active)).filter(Boolean);
  if (onScreen.length === 1) return onPick(onScreen[0]);
  const seen = new Set();
  const list = [
    ...onScreen,
    ...s.groups.flatMap((g) => g.tabs).map(chat).filter(Boolean),
    ...s.agents.filter((a) => !a.archived && (a.spaceId === spaceId || !spaceId)).sort((x, y) => (y.lastActive || 0) - (x.lastActive || 0)),
  ].filter((a) => !seen.has(a.id) && seen.add(a.id)).slice(0, 40);
  if (!list.length) return toast({ kind: 'warn', title: 'No chat to add it to', body: 'Start a chat in this Space first; the board goes into its input as a picture.' });
  openQuickPick({
    title: 'Add the board to a chat',
    placeholder: 'Chat',
    items: list.map((a, i) => ({ id: a.id, label: a.name, detail: `${a.projectId || 'General'}${onScreen.includes(a) ? ' · on screen' : ''}`, current: i === 0 })),
    onPick: (it) => onPick(agentById(it.id)),
  });
}

// Text and pictures into a chat's input, never sent. The chat opens beside the board, so both stay on screen.
async function pasteIntoChat(a, text, paths) {
  const live = () => {
    const s = peekSession(a.id);
    return s && s.container && s.status === 'open' ? s : null;
  };
  if (!live() && a.attachable) {
    openAgent(a.id, { side: true });
    for (let i = 0; i < 40 && !live(); i++) await sleep(150);
  }
  const s = live();
  if (s) {
    s.term.paste(`${text}\n`);
    setTimeout(() => s.pastePaths(paths), 250);
  } else {
    jumpToAgent(a.id, `${text}\n${paths.join(' ')}`);
  }
  toast({ title: `Board added to ${a.name}`, body: 'It is in the input, not sent: say what to do with it, then press Enter.', timeout: 3500 });
}

// ------------------------------------------------------------------ the editor

function BoardEditor({ board, initial, spaceId, active, asked }) {
  const spaces = useApp((s) => s.spaces);
  const dark = useApp((s) => s.resolvedTheme === 'dark');
  const [me] = useState(newId); // this editor, in its saves and their events
  const [start] = useState(() => {
    const sync = createSync(initial.scene.elements);
    // what a page drew just before it was left (a reload, a closed window) and the server never got
    const kept = takeDrafts(board.id);
    const drawn = sync.restore(initial.scene.elements.filter((e) => !e.isDeleted), kept.changes);
    return { sync, kept, els: indexed(settle(drawn)) };
  });
  const { sync } = start;
  const [els, drawEls] = useState(start.els);
  const [, redraw] = useReducer((n) => n + 1, 0);
  const files = useRef({ ...(initial.scene.files || {}), ...start.kept.files });
  // the pictures the server has: each goes once (POST …/files), and the saves carry only elements
  const onServer = useRef(new Set(Object.keys(initial.scene.files || {})));
  const sending = useRef(new Map()); // fileId → its upload
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [tool, setTool] = useState('select');
  const [sel, setSel] = useState(() => new Set());
  const [editing, setEditing] = useState(null); // { id, isNew }
  const [marquee, setMarquee] = useState(null); // scene rect
  const [hover, setHover] = useState(null); // a shape an arrow end would bind to
  const [style, setStyle] = useState({ strokeColor: STROKES[0], backgroundColor: 'transparent', strokeWidth: 2, strokeStyle: 'solid', fontSize: FONT_SIZES.M, fontFamily: 2 });
  const [title, setTitle] = useState(board.title);
  const [busy, setBusy] = useState(null); // 'chat' | 'note' | 'copy'
  const wrap = useRef(null);
  const ink = useRef(null);
  const keys = useRef(null);
  const editor = useRef(null); // the open text field
  const drag = useRef(null);
  const history = useRef({ past: [], future: [] }); // steps of this window (board.js changeOf), never someone else's
  const live = useRef({ els, view, sel, tool, editing });
  live.current = { els, view, sel, tool, editing };
  const space = useRef(false); // Space held: the view moves
  const pointer = useRef(null); // the last pointer position, in scene units (paste goes there)
  const save = useRef({ timer: null, since: 0, saving: null, leaving: false, imageTimer: null, imageDirty: false, rev: initial.rev, seen: initial.rev, asking: null, drafts: start.kept.keys });
  const theirs = useRef(null); // the list as it was when a change from elsewhere came in: not a change of ours to save
  const waiting = useRef([]); // …and those that came during a drag, which works on the list it began with

  // ---- view ----
  const toScene = useCallback((cx_, cy_) => {
    const r = wrap.current.getBoundingClientRect();
    const v = live.current.view;
    return [(cx_ - r.left - v.x) / v.z, (cy_ - r.top - v.y) / v.z];
  }, []);
  const fit = useCallback((list = live.current.els) => {
    const el = wrap.current;
    if (!el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const b = unionBounds(list);
    if (!b) return setView({ x: w / 2, y: h / 2, z: 1 });
    const pad = 80;
    const z = Math.max(MIN_Z, Math.min(1, (w - pad * 2) / Math.max(1, b.x2 - b.x1), (h - pad * 2) / Math.max(1, b.y2 - b.y1)));
    setView({ z, x: w / 2 - ((b.x1 + b.x2) / 2) * z, y: h / 2 - ((b.y1 + b.y2) / 2) * z });
  }, []);
  const zoomAt = useCallback((factor, sx, sy) => {
    setView((v) => {
      const z = Math.max(MIN_Z, Math.min(MAX_Z, v.z * factor));
      const r = wrap.current.getBoundingClientRect();
      const px = sx ?? r.width / 2;
      const py = sy ?? r.height / 2;
      return { z, x: px - ((px - v.x) / v.z) * z, y: py - ((py - v.y) / v.z) * z };
    });
  }, []);
  useLayoutEffect(() => fit(), [fit]);

  // ---- history and saving ----
  // live.current.els is the drawing as of now; React draws it a moment later.
  const setEls = useCallback((next) => {
    const list = indexed(typeof next === 'function' ? next(live.current.els) : next);
    live.current.els = list;
    drawEls(list);
  }, []);
  const commit = useCallback((next, { record = true, before = null } = {}) => {
    const list = indexed(next);
    const step = record ? changeOf(before || live.current.els, list) : [];
    if (step.length) {
      const h = history.current;
      h.past.push(step);
      if (h.past.length > HISTORY) h.past.shift();
      h.future = [];
    }
    setEls(list);
  }, [setEls]);
  const travel = (from, to, back) => {
    const step = from.pop();
    if (!step) return;
    to.push(step);
    setEls(settle(applyChange(live.current.els, step, back)));
    setSel(new Set());
  };
  const undo = () => travel(history.current.past, history.current.future, true);
  const redo = () => travel(history.current.future, history.current.past, false);

  const picturesOf = (list) => [...new Set(list.filter((e) => e.type === 'image' && e.fileId).map((e) => e.fileId))];
  // The drawing as a file of its own.
  const sceneOf = (list = live.current.els) => ({
    type: 'excalidraw', version: 2, source: 'real', elements: bound(list), appState: { viewBackgroundColor: '#ffffff' },
    files: Object.fromEntries(picturesOf(list).filter((fid) => files.current[fid]).map((fid) => [fid, files.current[fid]])),
  });
  // The pictures the elements use that the server has not got: sent now, once each (an upload under way is awaited).
  const sendFiles = useCallback((ids) => {
    const fresh = ids.filter((fid) => files.current[fid] && !onServer.current.has(fid) && !sending.current.has(fid));
    const up = fresh.length
      ? api.addBoardFiles(board.id, Object.fromEntries(fresh.map((fid) => [fid, files.current[fid]])), me).then(
          () => fresh.forEach((fid) => onServer.current.add(fid)),
          () => {}, // tried again when a save names it missing
        ).finally(() => fresh.forEach((fid) => sending.current.delete(fid)))
      : null;
    if (up) fresh.forEach((fid) => sending.current.set(fid, up));
    return Promise.all([...new Set(ids.map((fid) => sending.current.get(fid)).filter(Boolean))]);
  }, [board.id, me]);

  // A drag works on the list it began with, so nothing is saved or let in until it ends.
  const dragging = () => !!drag.current && !['pan', 'marquee'].includes(drag.current.kind);
  const unsaved = useCallback(() => sync.pending(live.current.els), [sync]);
  const drawImage = useCallback(async () => {
    const st = save.current;
    if (!st.imageDirty || !ink.current) return;
    st.imageDirty = false;
    try {
      const blob = await renderPng(ink.current, live.current.els);
      if (blob) await uploadBoardImage(board.id, blob);
    } catch {
      /* the picture is a convenience for agents; the drawing itself is saved */
    }
  }, [board.id]);
  const imageSoon = useCallback((ms = 2500) => {
    const st = save.current;
    st.imageDirty = true;
    clearTimeout(st.imageTimer);
    st.imageTimer = setTimeout(drawImage, ms);
  }, [drawImage]);

  // take (below) and flush need each other: a save's answer comes in as a change from elsewhere does.
  const takeRef = useRef(null);
  const flush = useCallback((opts) => {
    const st = save.current;
    clearTimeout(st.timer);
    st.since = 0;
    // one save at a time: the next one is made on top of its answer
    if (st.saving && !opts?.keepalive) return st.saving.then(() => flush(opts));
    const sent = unsaved().map((c) => c.el);
    if (!sent.length) return Promise.resolve();
    const run = (async () => {
      try {
        const b = await saveBoardElements(board.id, sent, me, opts);
        heard(b.rev);
        const first = new Set((b.elements || []).map((e) => e.id)); // changed by someone else before this save
        takeRef.current([...sent.filter((e) => !first.has(e.id)), ...(b.elements || [])]);
        if (b.missingFiles?.length) {
          b.missingFiles.forEach((fid) => onServer.current.delete(fid));
          await sendFiles(b.missingFiles);
        }
      } catch (e) {
        if (!st.leaving) errorToast(e, 'Could not save the board');
      } finally {
        if (st.saving === run) st.saving = null;
      }
    })();
    st.saving = run;
    return run;
  }, [board.id, me, sendFiles, unsaved]);
  const saveSoon = useCallback(() => {
    const st = save.current;
    const now = Date.now();
    st.leaving = false; // someone draws: the page did not go after all
    st.since = st.since || now;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => dragging() || flush(), Math.max(0, Math.min(PAUSE, st.since + LONGEST - now)));
  }, [flush]);

  // The server counts the changes of a board; a window that missed one (rev jumps) asks for the whole board.
  const heard = (rev) => {
    const st = save.current;
    if (rev === st.rev + 1) st.rev = rev;
    st.seen = Math.max(st.seen, rev);
  };
  // The server's copies of elements: from another window, an agent, or the answer to a save of this one.
  const take = useCallback((list, { full = false, picture = false } = {}) => {
    if (dragging()) {
      waiting.current.push([list, { full, picture }]);
      return;
    }
    const st = save.current;
    const ed = live.current.editing;
    const before = live.current.els;
    const next = sync.take(before, list, { full, held: ed && new Set([ed.id, ed.containerId]) });
    if (next !== before) {
      // drawn at once, so that the next click or key works on it and not on the list before
      flushSync(() => {
        setEls(settle(next));
        theirs.current = live.current.els;
        const here = new Set(live.current.els.map((e) => e.id));
        setSel((cur) => ([...cur].every((id) => here.has(id)) ? cur : new Set([...cur].filter((id) => here.has(id)))));
      });
    }
    if (picture) imageSoon(); // changed by no window that would draw it
    if (unsaved().length) {
      saveSoon();
      imageSoon();
    } else st.drafts.splice(0).forEach(dropDraft);
  }, [sync, setEls, unsaved, saveSoon, imageSoon]);
  takeRef.current = take;

  const ask = useCallback(() => {
    const st = save.current;
    if (st.asking) return st.asking;
    st.asking = api.board(board.id).then((b) => {
      const pics = b.scene.files || {};
      files.current = { ...files.current, ...pics };
      Object.keys(pics).forEach((fid) => onServer.current.add(fid));
      // older than a save of ours by now: only what it has is certain, not what it lacks
      const current = b.rev >= st.seen;
      st.rev = Math.max(st.rev, b.rev);
      take(b.scene.elements, { full: current, picture: true });
      redraw(); // a picture may have come for an element already drawn
      return current;
    }, () => true).then((current) => {
      st.asking = null;
      if (!current) ask();
    });
    return st.asking;
  }, [board.id, take]);
  useEffect(() => watchBoards((ev) => {
    if (ev.id !== board.id) return;
    const lacks = (fid) => !files.current[fid];
    if (ev.files) {
      if (ev.by !== me && picturesOf(live.current.els).some((fid) => lacks(fid) && ev.files.includes(fid))) ask();
      return;
    }
    if (ev.by !== me && ev.elements) take(ev.elements, { picture: !ev.by || ev.by === 'agent' });
    if (ev.by === me || !ev.sceneChanged || ev.elements) heard(ev.rev); // else too many to send: asked for below
    if (ev.elements && picturesOf(ev.elements.filter((e) => !e.isDeleted)).some(lacks)) ask();
  }), [board.id, me, take, ask]);
  useEffect(() => {
    if (board.rev <= save.current.rev) return undefined;
    const t = setTimeout(() => board.rev > save.current.rev && ask(), 500); // unless the event is only a little late
    return () => clearTimeout(t);
  }, [board.rev, ask]);

  // A copy of the unsaved changes in this browser, with any picture that is not on the server yet.
  const keep = () => {
    const changes = unsaved();
    if (!changes.length) return;
    const pics = picturesOf(changes.map((c) => c.el)).filter((fid) => files.current[fid] && !onServer.current.has(fid));
    const key = keepDraft(board.id, me, changes, Object.fromEntries(pics.map((fid) => [fid, files.current[fid]])));
    if (!save.current.drafts.includes(key)) save.current.drafts.push(key);
  };
  // Leaving the page (⌘R, a closed window, another app in front) does not wait for the pause in the edits. The copy
  // stays in case the save never arrives, and the next load takes it. The save itself goes now only when keepalive can
  // carry it: a plain request would be cut off by the reload (WebKit reports that as an access control error), and
  // the copy covers it.
  const endEdit = useRef(null);
  useEffect(() => {
    const send = () => {
      const changes = unsaved();
      if (!changes.length) return;
      if (fitsKeepalive(JSON.stringify({ elements: changes.map((c) => c.el), by: me }))) flush({ keepalive: true });
      else if (!save.current.leaving) flush();
    };
    const leave = () => {
      endEdit.current(); // a text being written is part of the drawing
      save.current.leaving = true;
      keep();
      send();
    };
    const hidden = () => document.visibilityState === 'hidden' && send();
    const back = () => { save.current.leaving = false; }; // the page came back from the back-forward cache
    window.addEventListener('pagehide', leave);
    window.addEventListener('beforeunload', leave);
    window.addEventListener('pageshow', back);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('pageshow', back);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [flush, unsaved, me]); // eslint-disable-line react-hooks/exhaustive-deps
  // Real quits (⌘Q): the app asks before it stops the server, as no pagehide comes (app.js onBeforeQuit). The drawing
  // and the pictures it uses reach the server, then its picture for agents, while the app waits.
  useEffect(() => onBeforeQuit(async () => {
    const st = save.current;
    endEdit.current();
    if (!unsaved().length && !st.saving && !st.imageDirty) return;
    keep();
    await sendFiles(picturesOf(live.current.els));
    for (let i = 0; i < 3 && (st.saving || unsaved().length); i++) await flush(); // again when someone else was first
    if (unsaved().length) throw new Error('The board could not be saved.');
    if (st.imageDirty) await drawImage();
  }), [flush, drawImage, sendFiles, unsaved]); // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = useRef(null);
  useEffect(() => {
    if (!drawn.current) {
      // a drawing just loaded: saved again only when labels or arrows had to be laid out here, or a copy of unsaved
      // changes was there; drawn again when it has no picture yet
      if (unsaved().length) saveSoon();
      else save.current.drafts.splice(0).forEach(dropDraft); // it had arrived; later it would undo newer changes
      if ((unsaved().length || !board.hasImage) && els.length) imageSoon(1500);
    } else if (drawn.current !== els && els !== theirs.current) {
      saveSoon();
      imageSoon();
    }
    drawn.current = els;
  }, [els]); // eslint-disable-line react-hooks/exhaustive-deps
  // Closing the tab or switching boards: the last change is saved, and its picture is taken from the drawing while it
  // is still on the page (a layout effect's cleanup runs before React removes it).
  useLayoutEffect(() => () => {
    keep(); // until the server has it
    flush();
    if (!save.current.imageDirty || !ink.current) return;
    const svg = sceneSvg(ink.current, live.current.els);
    if (svg) pngFromSvg(svg).then((blob) => uploadBoardImage(board.id, blob)).catch(() => {});
  }, [flush, board.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setTitle(board.title), [board.title]);

  // ---- the keyboard ----
  // The board in front has it from the start, and takes back a key pressed while nothing has it (after a click beside the
  // board): never from a field someone writes in, nor from under a dialog.
  const takeKeys = () => !typing() && !covered() && keys.current?.focus({ preventScroll: true });
  useEffect(() => {
    if (!active) return undefined;
    const t = setTimeout(takeKeys, 0); // after what opened it has closed (the palette, a menu)
    return () => clearTimeout(t);
  }, [active, asked]);
  const onKeyRef = useRef(null);
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (e.defaultPrevented || e.target !== document.body || covered()) return;
      keys.current?.focus({ preventScroll: true });
      onKeyRef.current(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
  // A click on one of the board's buttons leaves the keyboard on the canvas: the next key is a tool again.
  const holdKeys = (e) => document.activeElement === keys.current && e.preventDefault();

  // ---- element helpers ----
  const selected = useMemo(() => els.filter((e) => sel.has(e.id)), [els, sel]);
  const withLabels = (ids, list = live.current.els) => {
    const out = new Set(ids);
    for (const e of list) if (e.type === 'text' && e.containerId && out.has(e.containerId)) out.add(e.id);
    return out;
  };
  const topHit = (p, list = live.current.els) => {
    const tol = 6 / live.current.view.z;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.type === 'text' && e.containerId) continue; // a label belongs to its shape
      if (hits(e, p, tol, list)) return e;
    }
    return null;
  };
  const remove = (ids) => {
    const all = withLabels(ids);
    let next = live.current.els.filter((e) => !all.has(e.id));
    // arrows that pointed at what is gone keep their place, untied
    next = next.map((e) => {
      if (!LINEAR.has(e.type)) return e.boundElements?.some((b) => all.has(b.id)) ? bump(e, { boundElements: e.boundElements.filter((b) => !all.has(b.id)) }) : e;
      const patch = {};
      if (e.startBinding && all.has(e.startBinding.elementId)) patch.startBinding = null;
      if (e.endBinding && all.has(e.endBinding.elementId)) patch.endBinding = null;
      return Object.keys(patch).length ? bump(e, patch) : e;
    });
    commit(next);
    setSel(new Set());
  };

  // A copy of elements with new ids, the links between them kept, moved by (dx, dy).
  const cloneEls = (list, dx, dy) => {
    const ids = new Map(list.map((e) => [e.id, newId()]));
    return list.map((e) => {
      const c = { ...e, id: ids.get(e.id), x: e.x + dx, y: e.y + dy, seed: Math.floor(Math.random() * 2 ** 31), version: 1, updated: Date.now() };
      delete c.index; // its own place: on top
      if (c.containerId) c.containerId = ids.get(c.containerId) || null;
      c.boundElements = (e.boundElements || []).filter((b) => ids.has(b.id)).map((b) => ({ ...b, id: ids.get(b.id) }));
      if (c.startBinding) c.startBinding = ids.has(c.startBinding.elementId) ? { ...c.startBinding, elementId: ids.get(c.startBinding.elementId) } : null;
      if (c.endBinding) c.endBinding = ids.has(c.endBinding.elementId) ? { ...c.endBinding, elementId: ids.get(c.endBinding.elementId) } : null;
      return c;
    });
  };
  const insert = (list) => {
    commit([...live.current.els, ...list]);
    setSel(new Set(list.filter((e) => !(e.type === 'text' && e.containerId)).map((e) => e.id)));
  };
  const duplicate = () => {
    if (!selected.length) return;
    const all = withLabels(selected.map((e) => e.id));
    insert(cloneEls(live.current.els.filter((e) => all.has(e.id)), 20, 20));
  };
  const toFront = (front) => {
    const all = withLabels([...sel]);
    const list = live.current.els;
    const moving = list.filter((e) => all.has(e.id));
    const rest = list.filter((e) => !all.has(e.id));
    if (!rest.length) return;
    let at = front ? rest.at(-1).index : rest[0].index;
    const placed = (front ? moving : [...moving].reverse()).map((e) => bump(e, { index: (at = front ? indexAfter(at) : indexBefore(at)) }));
    commit(front ? [...rest, ...placed] : [...placed.reverse(), ...rest]);
  };

  // A style change: the defaults for what comes next, and the selection.
  const restyle = (patch) => {
    setStyle((s) => ({ ...s, ...patch }));
    if (!selected.length) return;
    const ids = withLabels([...sel]);
    let next = els.map((e) => {
      if (!ids.has(e.id)) return e;
      const p = {};
      for (const [k, v] of Object.entries(patch)) {
        if ((k === 'fontSize' || k === 'fontFamily') && e.type !== 'text') continue;
        if (k === 'backgroundColor' && !(SHAPES.has(e.type))) continue;
        if (k === 'strokeColor' && isSticky(e)) continue; // a sticky has no outline; its text takes the colour
        p[k] = v;
      }
      if (!Object.keys(p).length) return e;
      const n = bump(e, p);
      return n.type === 'text' && !n.containerId ? fitText(n) : n;
    });
    next = relabel(next, selected.filter((e) => SHAPES.has(e.type)).map((e) => e.id));
    commit(next);
  };

  // ---- text editing ----
  const startEdit = (el, isNew = false) => {
    setSel(new Set([el.id]));
    setEditing({ id: el.id, isNew });
  };
  const editLabel = (container, list = live.current.els, newContainer = false) => {
    let label = labelOf(list, container);
    let next = list;
    const fresh = !label;
    if (fresh) {
      label = newElement('text', container.x, container.y, { containerId: container.id, textAlign: 'center', verticalAlign: 'middle', strokeColor: isSticky(container) ? STROKES[0] : container.strokeColor, fontSize: style.fontSize, fontFamily: style.fontFamily });
      next = list.map((e) => (e.id === container.id ? bump(e, { boundElements: [...(e.boundElements || []), { type: 'text', id: label.id }] }) : e)).concat(label);
      setEls(next);
    }
    setSel(new Set([container.id]));
    setEditing({ id: label.id, isNew: fresh, newContainer: newContainer ? container.id : null, containerId: container.id });
  };
  const finishEdit = (text, byKey = false) => {
    const ed = live.current.editing;
    if (!ed) return;
    live.current.editing = null;
    setEditing(null);
    // the keys go back to the board (its shortcuts, ⌘Z): at once after Esc, so the next key is a shortcut; after a
    // click, unless it went somewhere else
    if (byKey) keys.current?.focus({ preventScroll: true });
    else setTimeout(takeKeys, 0);
    const cur = live.current.els;
    const el = cur.find((e) => e.id === ed.id);
    if (!el) return;
    const value = text.replace(/\s+$/, '');
    // what undo goes back to: before the new text (or the new sticky) was made
    const before = ed.isNew ? cur.filter((e) => e.id !== el.id && e.id !== ed.newContainer) : cur;
    if (!value) {
      // an empty text goes away; a sticky stays without a label
      const next = cur.filter((e) => e.id !== el.id).map((e) => (e.id === el.containerId ? bump(e, { boundElements: (e.boundElements || []).filter((b) => b.id !== el.id) }) : e));
      commit(next, { before, record: !ed.isNew || !!ed.newContainer });
      if (!el.containerId) setSel(new Set());
      return;
    }
    let next;
    if (el.containerId) {
      const c = cur.find((e) => e.id === el.containerId);
      const { container, label } = layoutLabel(c, bump(el, { originalText: value, text: value }));
      next = reroute(cur.map((e) => (e.id === c.id ? container : e.id === el.id ? label : e)), new Set([c.id]));
    } else {
      next = cur.map((e) => (e.id === el.id ? fitText(bump(el, { text: value, originalText: value })) : e));
    }
    commit(next, { before });
  };
  endEdit.current = () => editor.current && finishEdit(editor.current.value);

  // ---- pictures ----
  const addImage = async (file, at) => {
    try {
      const img = await shrinkImage(file, 1600);
      const fileId = newId();
      files.current[fileId] = { id: fileId, mimeType: img.mime, dataURL: img.dataURL, created: Date.now() };
      sendFiles([fileId]); // at once and apart: the saves then stay small
      const k = Math.min(1, 480 / Math.max(img.width, img.height));
      const w = img.width * k;
      const h = img.height * k;
      const p = at || pointer.current || toScene(wrap.current.getBoundingClientRect().left + wrap.current.clientWidth / 2, wrap.current.getBoundingClientRect().top + wrap.current.clientHeight / 2);
      insert([newElement('image', p[0] - w / 2, p[1] - h / 2, { width: w, height: h, fileId })]);
      setTool('select');
    } catch (e) {
      errorToast(e, 'Could not add the picture');
    }
  };
  const pickImage = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple: true });
    input.onchange = () => [...input.files].forEach((f, i) => addImage(f, i && pointer.current ? [pointer.current[0] + i * 40, pointer.current[1] + i * 40] : null));
    input.click();
  };

  // ---- pointer ----
  const onPointerDown = (e) => {
    if (e.button === 2) return;
    keys.current?.focus({ preventScroll: true });
    if (live.current.editing) return; // the text editor's blur finishes it first
    const p = toScene(e.clientX, e.clientY);
    const cur = live.current;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.button === 1 || cur.tool === 'hand' || space.current) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, view: cur.view };
      return;
    }
    const t = cur.tool;
    if (t === 'select') {
      const handle = handleAt(e);
      if (handle) {
        drag.current = { kind: handle.kind, handle: handle.h, index: handle.index, start: p, before: els, orig: els.find((x) => x.id === handle.id) };
        return;
      }
      const hit = topHit(p);
      if (hit) {
        let ids = sel;
        if (e.shiftKey) {
          ids = new Set(sel);
          if (ids.has(hit.id)) ids.delete(hit.id);
          else ids.add(hit.id);
        } else if (!sel.has(hit.id)) ids = new Set([hit.id]);
        setSel(ids);
        if (ids.has(hit.id)) startMove(p, ids, e.altKey);
        return;
      }
      if (!e.shiftKey) setSel(new Set());
      drag.current = { kind: 'marquee', start: p, base: e.shiftKey ? new Set(sel) : new Set() };
      return;
    }
    if (t === 'eraser') {
      drag.current = { kind: 'erase', gone: new Set(), before: els };
      eraseAt(p);
      return;
    }
    if (t === 'image') {
      pickImage();
      return;
    }
    if (t === 'text') {
      const el = newElement('text', p[0], p[1] - style.fontSize * 0.6, { strokeColor: style.strokeColor, fontSize: style.fontSize, fontFamily: style.fontFamily });
      setEls([...els, el]);
      startEdit(el, true);
      setTool('select');
      return;
    }
    if (t === 'sticky') {
      const w = 200;
      const h = 140;
      const st = newElement('rectangle', p[0] - w / 2, p[1] - h / 2, { width: w, height: h, strokeColor: 'transparent', backgroundColor: style.backgroundColor !== 'transparent' ? style.backgroundColor : STICKY, customData: { real: 'sticky' } });
      setTool('select');
      editLabel(st, [...els, st], true);
      return;
    }
    const common = { strokeColor: style.strokeColor, strokeWidth: style.strokeWidth, strokeStyle: style.strokeStyle };
    if (t === 'freedraw') {
      const el = newElement('freedraw', p[0], p[1], { ...common, strokeStyle: 'solid' });
      drag.current = { kind: 'draw', id: el.id, before: els };
      setEls([...els, el]);
      return;
    }
    if (LINEAR.has(t)) {
      const el = newElement(t, p[0], p[1], common);
      drag.current = { kind: 'linear', id: el.id, start: p, before: els, from: t === 'arrow' ? bindTarget(els, p, null) : null };
      setEls([...els, el]);
      return;
    }
    const el = newElement(t, p[0], p[1], { ...common, backgroundColor: style.backgroundColor });
    drag.current = { kind: 'create', id: el.id, start: p, before: els };
    setEls([...els, el]);
  };

  const startMove = (p, ids, copy) => {
    let list = els;
    let moving = ids;
    if (copy) {
      // ⌥-drag: move a copy, the original stays
      const all = withLabels([...ids]);
      const clones = cloneEls(els.filter((x) => all.has(x.id)), 0, 0);
      list = [...els, ...clones];
      moving = new Set(clones.filter((x) => !(x.type === 'text' && x.containerId)).map((x) => x.id));
      setSel(moving);
    }
    // an arrow moved without the shape at one of its ends lets go of it
    for (const a of list.filter((x) => moving.has(x.id) && LINEAR.has(x.type))) {
      if (a.startBinding && !moving.has(a.startBinding.elementId)) list = bindEnd(list, a.id, 'start', null);
      if (a.endBinding && !moving.has(a.endBinding.elementId)) list = bindEnd(list, a.id, 'end', null);
    }
    const all = withLabels([...moving], list);
    setEls(list);
    drag.current = { kind: 'move', start: p, ids: all, shapes: moving, before: els, orig: new Map(list.filter((x) => all.has(x.id)).map((x) => [x.id, x])), list, moved: false };
  };

  const eraseAt = (p) => {
    const d = drag.current;
    const hit = topHit(p, live.current.els.filter((x) => !d.gone.has(x.id)));
    if (!hit) return;
    d.gone.add(hit.id);
    setEls((cur) => cur.map((x) => (x.id === hit.id || x.containerId === hit.id ? { ...x, opacity: 25 } : x)));
  };

  const onPointerMove = (e) => {
    const p = toScene(e.clientX, e.clientY);
    pointer.current = p;
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') {
      setView({ ...d.view, x: d.view.x + e.clientX - d.sx, y: d.view.y + e.clientY - d.sy });
      return;
    }
    if (d.kind === 'marquee') {
      const r = { x1: Math.min(d.start[0], p[0]), y1: Math.min(d.start[1], p[1]), x2: Math.max(d.start[0], p[0]), y2: Math.max(d.start[1], p[1]) };
      setMarquee(r);
      const inside = els.filter((x) => !(x.type === 'text' && x.containerId)).filter((x) => {
        const b = bounds(x);
        return b.x1 >= r.x1 && b.x2 <= r.x2 && b.y1 >= r.y1 && b.y2 <= r.y2;
      });
      setSel(new Set([...d.base, ...inside.map((x) => x.id)]));
      return;
    }
    if (d.kind === 'erase') return eraseAt(p);
    if (d.kind === 'move') {
      let dx = p[0] - d.start[0];
      let dy = p[1] - d.start[1];
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      d.moved = d.moved || Math.hypot(dx, dy) * live.current.view.z > 2;
      if (!d.moved) return;
      const next = d.list.map((x) => (d.ids.has(x.id) ? { ...d.orig.get(x.id), x: d.orig.get(x.id).x + dx, y: d.orig.get(x.id).y + dy } : x));
      setEls(reroute(next, d.shapes));
      return;
    }
    if (d.kind === 'draw') {
      setEls((cur) => cur.map((x) => (x.id === d.id ? { ...x, points: [...x.points, [p[0] - x.x, p[1] - x.y]] } : x)));
      return;
    }
    if (d.kind === 'linear') {
      let end = p;
      if (e.shiftKey) end = snapAngle(d.start, p);
      const target = live.current.tool === 'arrow' ? bindTarget(els, end, d.id) : null;
      setHover(target && target.id !== d.from?.id ? target.id : null);
      setEls((cur) => cur.map((x) => (x.id === d.id ? setLinearPoints(x, [d.start, end]) : x)));
      return;
    }
    if (d.kind === 'create') {
      let w = p[0] - d.start[0];
      let h = p[1] - d.start[1];
      if (e.shiftKey) {
        const m = Math.max(Math.abs(w), Math.abs(h));
        w = Math.sign(w || 1) * m;
        h = Math.sign(h || 1) * m;
      }
      const x = w < 0 ? d.start[0] + w : d.start[0];
      const y = h < 0 ? d.start[1] + h : d.start[1];
      setEls((cur) => cur.map((el) => (el.id === d.id ? { ...el, x, y, width: Math.abs(w), height: Math.abs(h) } : el)));
      return;
    }
    if (d.kind === 'resize') {
      setEls(reroute(relabel(els.map((x) => (x.id === d.orig.id ? resized(d.orig, d.handle, d.start, p, e.shiftKey) : x)), [d.orig.id]), new Set([d.orig.id])));
      return;
    }
    if (d.kind === 'point') {
      const target = d.orig.type === 'arrow' && (d.index === 0 || d.index === d.orig.points.length - 1) ? bindTarget(els, p, d.orig.id) : null;
      setHover(target?.id || null);
      const abs = d.orig.points.map(([px, py]) => [d.orig.x + px, d.orig.y + py]);
      abs[d.index] = p;
      setEls((cur) => cur.map((x) => (x.id === d.orig.id ? setLinearPoints(x, abs) : x)));
    }
  };

  const onPointerUp = (e) => {
    const held = dragging();
    endDrag(e);
    if (!held) return;
    for (const [list, how] of waiting.current.splice(0)) take(list, how); // what came meanwhile
    if (unsaved().length) saveSoon();
  };
  const endDrag = (e) => {
    const d = drag.current;
    drag.current = null;
    setMarquee(null);
    setHover(null);
    if (!d) return;
    const cur = live.current.els;
    if (d.kind === 'move') {
      if (d.moved || d.list !== d.before) commit(cur, { before: d.before });
      else if (!e.shiftKey && sel.size > 1) {
        const hit = topHit(toScene(e.clientX, e.clientY));
        if (hit) setSel(new Set([hit.id]));
      }
      return;
    }
    if (d.kind === 'erase') {
      if (!d.gone.size) return;
      const all = withLabels([...d.gone], d.before);
      const next = d.before.filter((x) => !all.has(x.id)).map((x) => {
        if (!LINEAR.has(x.type)) return x.boundElements?.some((b) => all.has(b.id)) ? bump(x, { boundElements: x.boundElements.filter((b) => !all.has(b.id)) }) : x;
        const patch = {};
        if (x.startBinding && all.has(x.startBinding.elementId)) patch.startBinding = null;
        if (x.endBinding && all.has(x.endBinding.elementId)) patch.endBinding = null;
        return Object.keys(patch).length ? bump(x, patch) : x;
      });
      commit(next, { before: d.before });
      return;
    }
    if (d.kind === 'draw') {
      commit(cur, { before: d.before });
      return;
    }
    if (d.kind === 'linear') {
      const a = cur.find((x) => x.id === d.id);
      const { x1, y1, x2, y2 } = bounds(a);
      if (Math.hypot(x2 - x1, y2 - y1) < 6) {
        setEls(d.before);
        return;
      }
      let next = cur;
      if (a.type === 'arrow') {
        const end = [a.x + a.points.at(-1)[0], a.y + a.points.at(-1)[1]];
        const to = bindTarget(cur, end, a.id);
        if (d.from) next = bindEnd(next, a.id, 'start', d.from);
        if (to && to.id !== d.from?.id) next = bindEnd(next, a.id, 'end', to);
        next = reroute(next, new Set([a.id]));
      }
      commit(next.map((x) => (x.id === a.id ? bump(x, {}) : x)), { before: d.before });
      setSel(new Set([a.id]));
      setTool('select');
      return;
    }
    if (d.kind === 'create') {
      const el = cur.find((x) => x.id === d.id);
      // a click without a drag makes a shape of the usual size
      const sized = el.width < 4 && el.height < 4 ? { ...el, x: el.x - 80, y: el.y - 50, width: 160, height: 100 } : el;
      commit(cur.map((x) => (x.id === d.id ? bump(sized, {}) : x)), { before: d.before });
      setSel(new Set([d.id]));
      setTool('select');
      return;
    }
    if (d.kind === 'resize') {
      commit(cur, { before: d.before });
      return;
    }
    if (d.kind === 'point') {
      let next = cur;
      const a = cur.find((x) => x.id === d.orig.id);
      if (a.type === 'arrow' && (d.index === 0 || d.index === a.points.length - 1)) {
        const end = d.index === 0 ? 'start' : 'end';
        const pt = [a.x + a.points[d.index][0], a.y + a.points[d.index][1]];
        const other = end === 'start' ? a.endBinding?.elementId : a.startBinding?.elementId;
        const to = bindTarget(cur, pt, a.id);
        next = bindEnd(next, a.id, end, to && to.id !== other ? to : null);
        next = reroute(next, new Set([a.id]));
      }
      commit(next, { before: d.before });
    }
  };

  const onDoubleClick = (e) => {
    if (live.current.tool !== 'select') return;
    const p = toScene(e.clientX, e.clientY);
    const hit = topHit(p);
    if (hit?.type === 'text') return startEdit(hit);
    if (hit && SHAPES.has(hit.type)) return editLabel(hit);
    if (hit) return;
    const el = newElement('text', p[0], p[1] - style.fontSize * 0.6, { strokeColor: style.strokeColor, fontSize: style.fontSize, fontFamily: style.fontFamily });
    setEls([...els, el]);
    startEdit(el, true);
  };

  const onContextMenu = (e) => {
    e.preventDefault();
    const p = toScene(e.clientX, e.clientY);
    const hit = topHit(p);
    let ids = sel;
    if (hit && !sel.has(hit.id)) {
      ids = new Set([hit.id]);
      setSel(ids);
    }
    if (!hit) {
      openContextMenu(e.clientX, e.clientY, [
        { label: 'Add Picture…', run: pickImage },
        { label: 'Select All', kbd: `${MOD}A`, run: () => setSel(new Set(live.current.els.filter((x) => !(x.type === 'text' && x.containerId)).map((x) => x.id))), disabled: !els.length },
        { label: 'Fit the Board', kbd: `${SHIFT}1`, run: () => fit() },
      ]);
      return;
    }
    openContextMenu(e.clientX, e.clientY, [
      { label: 'Add to Chat…', run: () => toChat(ids) },
      { label: 'Copy as PNG', run: () => copyPng(ids) },
      { separator: true },
      { label: 'Duplicate', kbd: `${MOD}D`, run: duplicate },
      { label: 'Bring to Front', run: () => toFront(true) },
      { label: 'Send to Back', run: () => toFront(false) },
      { separator: true },
      { label: 'Delete', kbd: DEL, run: () => remove([...ids]) },
    ]);
  };

  // The handle under the pointer: a corner or side of the one selected shape, or a point of the one selected line.
  const handleAt = (e) => {
    if (sel.size !== 1) return null;
    const el = els.find((x) => sel.has(x.id));
    if (!el || el.locked) return null;
    const r = wrap.current.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    const near = (x, y) => Math.abs(sx - (x * view.z + view.x)) <= HANDLE && Math.abs(sy - (y * view.z + view.y)) <= HANDLE;
    if (LINEAR.has(el.type)) {
      const i = el.points.findIndex(([px, py]) => near(el.x + px, el.y + py));
      return i >= 0 ? { kind: 'point', id: el.id, index: i } : null;
    }
    const h = handlesOf(el, view.z).find((hd) => near(hd.x, hd.y));
    return h ? { kind: 'resize', id: el.id, h: h.h } : null;
  };

  // ---- wheel, pinch, keys, clipboard, drops ----
  useEffect(() => {
    const el = wrap.current;
    const onWheel = (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    // Safari's trackpad pinch
    let g = null;
    const onGestureStart = (e) => {
      e.preventDefault();
      g = { z: live.current.view.z };
    };
    const onGestureChange = (e) => {
      e.preventDefault();
      if (!g) return;
      const r = el.getBoundingClientRect();
      zoomAt((g.z * e.scale) / live.current.view.z, e.clientX - r.left, e.clientY - r.top);
    };
    const onPaths = (e) => {
      for (const [i, path] of (e.detail || []).entries()) {
        if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) continue;
        fetch(fileUrl(path)).then((r) => r.blob()).then((b) => addImage(new File([b], path.split(/[\\/]/).pop(), { type: b.type || 'image/png' }), pointer.current && [pointer.current[0] + i * 40, pointer.current[1] + i * 40]));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('orbit-paths', onPaths);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('orbit-paths', onPaths);
    };
  });

  const onKeyDown = (e) => {
    const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const c = e.code;
    let done = true;
    if (mod && c === 'KeyZ') e.shiftKey ? redo() : undo();
    else if (mod && c === 'KeyY') redo();
    else if (mod && c === 'KeyA') setSel(new Set(els.filter((x) => !(x.type === 'text' && x.containerId)).map((x) => x.id)));
    else if (mod && c === 'KeyD') duplicate();
    else if (mod) done = false; // ⌘C ⌘V ⌘X arrive as clipboard events
    else if (c === 'Delete' || c === 'Backspace') sel.size && remove([...sel]);
    else if (c === 'Escape') {
      setSel(new Set());
      setTool('select');
    } else if (c === 'Enter' && sel.size === 1) {
      const el = selected[0];
      if (el?.type === 'text') startEdit(el);
      else if (el && SHAPES.has(el.type)) editLabel(el);
    } else if (c.startsWith('Arrow') && sel.size) {
      const step = e.shiftKey ? 10 : 1;
      const dx = c === 'ArrowLeft' ? -step : c === 'ArrowRight' ? step : 0;
      const dy = c === 'ArrowUp' ? -step : c === 'ArrowDown' ? step : 0;
      const ids = withLabels([...sel]);
      commit(reroute(els.map((x) => (ids.has(x.id) ? bump(x, { x: x.x + dx, y: x.y + dy }) : x)), sel));
    } else if (c === 'Space') space.current = true;
    else if (e.shiftKey && c === 'Digit1') fit();
    else if (!e.altKey && !e.shiftKey) {
      const t = TOOLS.find((x) => x.codes.includes(c));
      if (t) t.id === 'image' ? pickImage() : setTool(t.id);
      else done = false;
    } else done = false;
    if (done) e.preventDefault();
  };
  onKeyRef.current = onKeyDown;
  const onKeyUp = (e) => {
    if (e.code === 'Space') space.current = false;
  };
  const onCopy = (e, cut = false) => {
    if (!sel.size) return;
    e.preventDefault();
    const all = withLabels([...sel]);
    const list = els.filter((x) => all.has(x.id));
    const used = new Set(list.filter((x) => x.type === 'image').map((x) => x.fileId));
    const data = { type: 'excalidraw/clipboard', elements: bound(list), files: Object.fromEntries(Object.entries(files.current).filter(([k]) => used.has(k))) };
    e.clipboardData.setData('text/plain', JSON.stringify(data));
    if (cut) remove([...sel]);
  };
  const onPaste = (e) => {
    e.preventDefault();
    const img = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (img) return addImage(img);
    const text = e.clipboardData?.getData('text/plain') || '';
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    const at = pointer.current || [(-view.x + wrap.current.clientWidth / 2) / view.z, (-view.y + wrap.current.clientHeight / 2) / view.z];
    if (data && Array.isArray(data.elements) && /excalidraw/.test(data.type || '')) {
      Object.assign(files.current, data.files || {});
      sendFiles(Object.keys(data.files || {}));
      const list = data.elements.filter((x) => x && !x.isDeleted);
      const b = unionBounds(list);
      if (b) insert(cloneEls(list, at[0] - (b.x1 + b.x2) / 2, at[1] - (b.y1 + b.y2) / 2));
      return;
    }
    if (text.trim()) {
      const el = fitText(newElement('text', at[0], at[1], { text: text.trim(), originalText: text.trim(), strokeColor: style.strokeColor, fontSize: style.fontSize, fontFamily: style.fontFamily }));
      insert([el]);
    }
  };
  const onDrop = (e) => {
    const list = [...(e.dataTransfer?.files || [])];
    if (!list.length) return;
    e.preventDefault();
    const p = toScene(e.clientX, e.clientY);
    list.forEach((f, i) => {
      if (f.type.startsWith('image/')) addImage(f, [p[0] + i * 40, p[1] + i * 40]);
      else if (/\.excalidraw$|\.json$/i.test(f.name)) importFile(f, spaceId);
    });
  };

  // ---- the board as a picture, to a chat, to a note ----
  const pictureOf = (ids) => {
    if (!ink.current) return null;
    const list = ids && ids.size ? els.filter((x) => withLabels([...ids]).has(x.id) || connects(x, ids)) : els;
    return renderPng(ink.current, list);
  };
  const toChat = async (ids = sel) => {
    if (!els.length) return toast({ kind: 'warn', title: 'The board is empty', body: 'Draw something first.' });
    pickChat(board.spaceId || spaceId, async (a) => {
      setBusy('chat');
      try {
        await flush();
        const blob = await pictureOf(ids);
        const up = await uploadFile(blob, `${slug(board.title)}.png`);
        const part = ids && ids.size ? ' (a part of it)' : '';
        await pasteIntoChat(a, `Board "${board.title}"${part}: the picture is attached. All its words and arrows: ${board.mdPath} (or run: orbit board ${board.id})`, [up.path]);
      } catch (er) {
        errorToast(er, 'Could not add the board to the chat');
      } finally {
        setBusy(null);
      }
    });
  };
  const toNote = async () => {
    if (!els.length) return toast({ kind: 'warn', title: 'The board is empty', body: 'Draw something first.' });
    setBusy('note');
    try {
      await flush();
      const ids = sel.size ? sel : null;
      const blob = await pictureOf(ids);
      const words = outline(ids ? els.filter((x) => withLabels([...ids]).has(x.id) || connects(x, ids)) : els);
      const note = await saveNote({
        title: board.title,
        text: `${words || '(a drawing without words)'}\n\nFrom the board "${board.title}" (orbit board ${board.id}).`,
        place: { spaceId: board.spaceId, projectId: board.projectId },
        files: [new File([blob], `${slug(board.title)}.png`, { type: 'image/png' })],
      });
      if (note) toast({ title: 'Saved to AJournal', body: `${ids ? 'The selection' : 'The board'} with its words, in ${placeLabel(board, spaces)}.`, actions: [{ label: 'Open AJournal', run: () => !getState().journalOpen && toggleJournal() }], timeout: 5000 });
    } catch (er) {
      errorToast(er, 'Could not save the note');
    } finally {
      setBusy(null);
    }
  };
  const copyPng = async (ids = sel) => {
    if (!els.length) return;
    setBusy('copy');
    try {
      // WebKit wants the ClipboardItem at once, with the picture as a promise
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pictureOf(ids) })]);
      toast({ title: 'Copied as PNG', timeout: 1500 });
    } catch (er) {
      errorToast(er, 'Could not copy the picture');
    } finally {
      setBusy(null);
    }
  };
  const download = async (kind) => {
    await flush();
    const name = slug(board.title);
    if (kind === 'excalidraw') return saveBlob(new Blob([JSON.stringify(sceneOf(), null, 2)], { type: 'application/json' }), `${name}.excalidraw`);
    if (kind === 'svg') return saveBlob(new Blob([sceneSvg(ink.current, els)], { type: 'image/svg+xml' }), `${name}.svg`);
    saveBlob(await pictureOf(null), `${name}.png`);
  };
  const moreMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(r.left, r.bottom + 2, [
      { label: 'Copy as PNG', run: () => copyPng(null), disabled: !els.length },
      isApp()
        ? { label: appHost() === 'windows' ? 'Show in File Explorer' : 'Show in Finder', hint: 'The board\'s folder: board.excalidraw (opens in excalidraw.com), board.png and board.md', run: () => post('openFolder', { path: board.scenePath.replace(/[\\/][^\\/]+$/, '') }) }
        : { label: 'Save as .excalidraw', hint: 'Opens in excalidraw.com', run: () => download('excalidraw') },
      !isApp() && { label: 'Save as PNG', run: () => download('png'), disabled: !els.length },
      !isApp() && { label: 'Save as SVG', run: () => download('svg'), disabled: !els.length },
      {
        label: 'Open .excalidraw File…',
        hint: 'A drawing from excalidraw.com or Obsidian, as a new board',
        run: () => {
          const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.excalidraw,.json,application/json' });
          input.onchange = () => input.files[0] && importFile(input.files[0], spaceId);
          input.click();
        },
      },
      { separator: true },
      { label: 'Move to…', run: () => pickPlace(board) },
      { label: 'Delete Board…', run: () => deleteBoard(board.id) },
    ]);
  };

  // ---- render ----
  const single = sel.size === 1 ? selected[0] : null;
  const editingEl = editing && els.find((x) => x.id === editing.id);
  const selBox = selected.length ? unionBounds(selected) : null;
  const showProps = selected.length > 0 || DRAW_TOOLS.has(tool);
  const propsFor = selected.length ? selected : [{ type: tool === 'sticky' ? 'rectangle' : tool === 'text' ? 'text' : tool, customData: tool === 'sticky' ? { real: 'sticky' } : null }];
  const hasText = propsFor.some((x) => x.type === 'text' || labelOf(els, x)) || tool === 'text' || tool === 'sticky';
  const hasFill = propsFor.some((x) => SHAPES.has(x.type));
  const hasStroke = propsFor.some((x) => !isSticky(x) && x.type !== 'image');
  const cur = selected[0] || style;
  const cursor = tool === 'hand' || space.current ? 'grab' : tool === 'select' ? 'default' : tool === 'eraser' ? 'cell' : 'crosshair';

  return (
    <div className="board">
      <div className="board-head" onMouseDown={(e) => e.target.closest('button') && holdKeys(e)}>
        <button type="button" className="icon-btn board-list-btn" title="Boards: switch, or make a new one" onClick={(e) => boardsMenu(e, board, spaceId)}>
          <Icon name="board" size={16} />
          <Icon name="chevronDown" size={12} />
        </button>
        <input
          className="board-title"
          value={title}
          size={Math.max(8, title.length + 1)}
          aria-label="Board title"
          spellCheck={false}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() !== board.title && renameBoard(board.id, title)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              if (e.key === 'Escape') setTitle(board.title);
              e.currentTarget.blur();
            }
          }}
        />
        <button type="button" className="board-place" title="Where the board lives: the chats of this project or Space read it with orbit board. Click to move it." onClick={() => pickPlace(board)}>
          {placeLabel(board, spaces)}
        </button>
        <span className="board-spacer" />
        <button type="button" className="btn small board-act" disabled={!!busy} title={`${sel.size ? 'The selection' : 'The whole board'} as a picture into a chat's input, with the path of its words; nothing is sent`} onClick={() => toChat()}>
          {busy === 'chat' ? <Spinner size={10} /> : <Icon name="chatAdd" size={14} />}
          <span>Add to Chat</span>
        </button>
        <button type="button" className="btn small board-act" disabled={!!busy} title={`${sel.size ? 'The selection' : 'The board'} into AJournal: its picture and its words, in the board's place`} onClick={toNote}>
          {busy === 'note' ? <Spinner size={10} /> : <Icon name="journal" size={14} />}
          <span>Save as Note</span>
        </button>
        <button type="button" className="icon-btn" title="More: copy, export, open a file, move, delete" aria-label="More" onClick={moreMenu}>
          <Icon name="more" size={16} />
        </button>
      </div>
      <div
        className={cx('board-canvas', `tool-${tool}`)}
        ref={wrap}
        data-path-drop
        style={{ cursor, backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.z}px ${24 * view.z}px` }}
        onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
        onDrop={onDrop}
      >
        <svg className="board-ink" ref={ink} aria-hidden="true">
          <defs>
            <filter id={`board-uninvert-${board.id}`} colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0" />
              <feColorMatrix type="hueRotate" values="180" />
            </filter>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
            {els.map((el) => (
              <ElementNode key={el.id} el={el} file={el.type === 'image' ? files.current[el.fileId] : null} uninvert={dark ? `url(#board-uninvert-${board.id})` : null} hidden={editing?.id === el.id} />
            ))}
          </g>
        </svg>
        <svg
          className="board-ui"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onMouseDown={(e) => e.preventDefault()}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
            {hover && <HoverBox el={els.find((x) => x.id === hover)} z={view.z} />}
            {selBox && !editing && (
              <rect className="board-sel" strokeDasharray={`${4 / view.z} ${3 / view.z}`} x={selBox.x1 - 4 / view.z} y={selBox.y1 - 4 / view.z} width={selBox.x2 - selBox.x1 + 8 / view.z} height={selBox.y2 - selBox.y1 + 8 / view.z} strokeWidth={1 / view.z} />
            )}
            {sel.size > 1 && selected.map((x) => {
              const b = bounds(x);
              return <rect key={x.id} className="board-sel-each" x={b.x1} y={b.y1} width={b.x2 - b.x1} height={b.y2 - b.y1} strokeWidth={1 / view.z} />;
            })}
            {single && !editing && !single.locked && (LINEAR.has(single.type)
              ? single.points.map(([px, py], i) => <circle key={i} className="board-handle" cx={single.x + px} cy={single.y + py} r={HANDLE / 2 / view.z} strokeWidth={1 / view.z} />)
              : handlesOf(single, view.z).map((h) => <rect key={h.h} className="board-handle" x={h.x - HANDLE / 2 / view.z} y={h.y - HANDLE / 2 / view.z} width={HANDLE / view.z} height={HANDLE / view.z} strokeWidth={1 / view.z} />))}
            {marquee && <rect className="board-marquee" x={marquee.x1} y={marquee.y1} width={marquee.x2 - marquee.x1} height={marquee.y2 - marquee.y1} strokeWidth={1 / view.z} />}
          </g>
        </svg>
        {editingEl && <TextEditor key={editingEl.id} el={editingEl} container={editingEl.containerId ? els.find((x) => x.id === editingEl.containerId) : null} view={view} dark={dark} field={editor} onDone={finishEdit} />}
        <textarea
          ref={keys}
          className="board-keys"
          aria-label="Board canvas: keyboard shortcuts and the clipboard"
          defaultValue=" "
          onFocus={(e) => e.target.select()}
          onInput={(e) => {
            e.target.value = ' ';
            e.target.select();
          }}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onCopy={(e) => onCopy(e)}
          onCut={(e) => onCopy(e, true)}
          onPaste={onPaste}
        />
        <div className="board-tools" role="toolbar" aria-label="Board tools" onMouseDown={holdKeys}>
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className={cx('board-tool', tool === t.id && 'on')} title={`${t.label} — ${t.key}`} aria-label={t.label} aria-pressed={tool === t.id}
              onClick={() => (t.id === 'image' ? pickImage() : setTool(t.id))}>
              <Icon name={t.icon} size={16} />
            </button>
          ))}
        </div>
        {showProps && (
          <div className="board-props" onPointerDown={(e) => e.stopPropagation()} onMouseDown={holdKeys}>
            {hasStroke && (
              <Row label={hasText && !hasFill ? 'Colour' : 'Stroke'}>
                {STROKES.map((c) => <Swatch key={c} color={c} on={cur.strokeColor === c} onClick={() => restyle({ strokeColor: c })} />)}
              </Row>
            )}
            {hasFill && (
              <Row label={propsFor.some(isSticky) ? 'Note' : 'Fill'}>
                {FILLS.map((c) => <Swatch key={c} color={c} on={(cur.backgroundColor || 'transparent') === c} onClick={() => restyle({ backgroundColor: c === 'transparent' && propsFor.some(isSticky) ? STICKY : c })} />)}
              </Row>
            )}
            {hasStroke && propsFor.some((x) => x.type !== 'text') && (
              <Row label="Width">
                {[1, 2, 4].map((w) => (
                  <button key={w} type="button" className={cx('board-opt', cur.strokeWidth === w && 'on')} title={['Thin', 'Regular', 'Bold'][[1, 2, 4].indexOf(w)]} onClick={() => restyle({ strokeWidth: w })}>
                    <svg width="18" height="12" aria-hidden="true"><path d="M2 6h14" stroke="currentColor" strokeWidth={w} strokeLinecap="round" /></svg>
                  </button>
                ))}
              </Row>
            )}
            {hasStroke && (
              <Row label="Line">
                {['solid', 'dashed'].map((s) => (
                  <button key={s} type="button" className={cx('board-opt', cur.strokeStyle === s && 'on')} title={s === 'solid' ? 'Solid' : 'Dashed'} onClick={() => restyle({ strokeStyle: s })}>
                    <svg width="18" height="12" aria-hidden="true"><path d="M2 6h14" stroke="currentColor" strokeWidth="1.5" strokeDasharray={s === 'dashed' ? '3 3' : undefined} /></svg>
                  </button>
                ))}
              </Row>
            )}
            {hasText && (
              <Row label="Text">
                {Object.entries(FONT_SIZES).map(([k, v]) => (
                  <button key={k} type="button" className={cx('board-opt', (labelSize(els, cur) || style.fontSize) === v && 'on')} onClick={() => restyle({ fontSize: v })}>{k}</button>
                ))}
                {[[2, 'Aa', 'Plain'], [5, 'Hand', 'Hand-drawn'], [3, '{ }', 'Code']].map(([f, l, t]) => (
                  <button key={f} type="button" className={cx('board-opt', (labelFont(els, cur) || style.fontFamily) === f && 'on')} title={t} style={{ fontFamily: fontCss(f) }} onClick={() => restyle({ fontFamily: f })}>{l}</button>
                ))}
              </Row>
            )}
            {selected.length > 0 && (
              <Row label="Layer">
                <button type="button" className="board-opt" title="Bring to front" onClick={() => toFront(true)}><Icon name="arrowUp" size={14} /></button>
                <button type="button" className="board-opt" title="Send to back" onClick={() => toFront(false)}><Icon name="arrowDown" size={14} /></button>
                <button type="button" className="board-opt" title={`Duplicate (${MOD}D)`} onClick={duplicate}><Icon name="copy" size={14} /></button>
                <button type="button" className="board-opt" title={`Delete (${DEL})`} onClick={() => remove([...sel])}><Icon name="trash" size={14} /></button>
              </Row>
            )}
          </div>
        )}
        <div className="board-zoom" onMouseDown={holdKeys}>
          <button type="button" className="icon-btn" title={`Undo your last change (${MOD}Z)`} aria-label="Undo" disabled={!history.current.past.length} onClick={undo}><Icon name="undo" size={14} /></button>
          <button type="button" className="icon-btn" title={`Redo (${isMac ? '⇧⌘' : 'Ctrl+Shift+'}Z)`} aria-label="Redo" disabled={!history.current.future.length} onClick={redo}><Icon name="redo" size={14} /></button>
          <span className="board-zoom-sep" />
          <button type="button" className="icon-btn" title={`Zoom out (${isMac ? '⌘-scroll or pinch' : 'Ctrl+scroll'})`} aria-label="Zoom out" onClick={() => zoomAt(1 / 1.2)}><Icon name="minus" size={14} /></button>
          <button type="button" className="board-zoom-val" title="Back to 100%" onClick={() => zoomAt(1 / view.z)}>{Math.round(view.z * 100)}%</button>
          <button type="button" className="icon-btn" title="Zoom in" aria-label="Zoom in" onClick={() => zoomAt(1.2)}><Icon name="plus" size={14} /></button>
          <button type="button" className="icon-btn" title={`Fit the board (${SHIFT}1)`} aria-label="Fit the board" onClick={() => fit()}><Icon name="fit" size={14} /></button>
        </div>
        {!els.length && (
          <div className="board-hint">
            Pick a tool above, or double-click to write.<br />
            Paste a picture with {MOD}V. Agents add sticky notes with <code>orbit sticky</code>.
          </div>
        )}
      </div>
    </div>
  );
}

// A board's unsaved changes, kept in this browser when the page is left (board-sync.js pending), a copy per editor: two
// windows can be left at once. → the key it is under
const draftPrefix = (id) => `orbit.boardDraft.${id}`;
function keepDraft(id, me, changes, files) {
  const key = `${draftPrefix(id)}.${me}`;
  const at = Date.now();
  // without the pictures when there is no room for them (localStorage holds about 5 MB): the edits at least
  for (const pics of [files, {}]) {
    try {
      localStorage.setItem(key, JSON.stringify({ changes, files: pics, at }));
      break;
    } catch {
      /* no room, or private mode */
    }
  }
  return key;
}
function dropDraft(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* private mode */
  }
}
// Every copy kept for a board. → { changes, files, keys: where they are, to be dropped once the server has the changes }
function takeDrafts(id) {
  const out = { changes: [], files: {}, keys: [] };
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(draftPrefix(id)))) {
      out.keys.push(key);
      const d = JSON.parse(localStorage.getItem(key));
      if (!Array.isArray(d?.changes) || Date.now() - d.at > DRAFT_AGE) continue;
      out.changes.push(...d.changes);
      Object.assign(out.files, d.files);
    }
  } catch {
    /* private mode, or a copy cut short */
  }
  return out;
}

function Row({ label, children }) {
  return (
    <div className="board-row">
      <span className="board-row-label">{label}</span>
      <div className="board-row-opts">{children}</div>
    </div>
  );
}

function Swatch({ color, on, onClick }) {
  return <button type="button" className={cx('board-swatch', on && 'on', color === 'transparent' && 'none')} style={color === 'transparent' ? undefined : { '--sw': color }} title={color === 'transparent' ? 'None' : color} onClick={onClick} />;
}

const labelSize = (els, el) => (el?.type === 'text' ? el.fontSize : el?.id ? labelOf(els, el)?.fontSize : null);
const labelFont = (els, el) => (el?.type === 'text' ? el.fontFamily : el?.id ? labelOf(els, el)?.fontFamily : null);
// An arrow between two of the given elements belongs in their picture.
const connects = (x, ids) => LINEAR.has(x.type) && x.startBinding && x.endBinding && ids.has(x.startBinding.elementId) && ids.has(x.endBinding.elementId);

function HoverBox({ el, z }) {
  if (!el) return null;
  const b = bounds(el);
  const pad = 6 / z;
  return <rect className="board-bind" x={b.x1 - pad} y={b.y1 - pad} width={b.x2 - b.x1 + pad * 2} height={b.y2 - b.y1 + pad * 2} rx={6 / z} strokeWidth={2 / z} />;
}

function handlesOf(el, z) {
  const { x1, y1, x2, y2 } = bounds(el);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const o = 4 / z;
  const all = [
    { h: 'nw', x: x1 - o, y: y1 - o }, { h: 'ne', x: x2 + o, y: y1 - o }, { h: 'se', x: x2 + o, y: y2 + o }, { h: 'sw', x: x1 - o, y: y2 + o },
    { h: 'n', x: mx, y: y1 - o }, { h: 'e', x: x2 + o, y: my }, { h: 's', x: mx, y: y2 + o }, { h: 'w', x: x1 - o, y: my },
  ];
  // text and pictures scale from their corners only; small shapes keep only the corners too
  const small = (x2 - x1) * z < 40 || (y2 - y1) * z < 40;
  return el.type === 'text' || el.type === 'image' || el.type === 'freedraw' || small ? all.slice(0, 4) : all;
}

// The element after dragging one of its handles from `start` to `p`.
function resized(o, h, start, p, shift) {
  const b = bounds(o);
  let { x1, y1, x2, y2 } = b;
  const dx = p[0] - start[0];
  const dy = p[1] - start[1];
  if (h.includes('w')) x1 = Math.min(b.x1 + dx, x2 - 8);
  if (h.includes('e')) x2 = Math.max(b.x2 + dx, x1 + 8);
  if (h.includes('n')) y1 = Math.min(b.y1 + dy, y2 - 8);
  if (h.includes('s')) y2 = Math.max(b.y2 + dy, y1 + 8);
  const keep = shift !== (o.type === 'image' || o.type === 'text' || o.type === 'freedraw');
  if (keep && h.length === 2) {
    const ratio = (b.x2 - b.x1) / Math.max(1, b.y2 - b.y1);
    const w = x2 - x1;
    const hh = y2 - y1;
    if (w / ratio > hh) {
      const nh = w / ratio;
      if (h.includes('n')) y1 = y2 - nh;
      else y2 = y1 + nh;
    } else {
      const nw = hh * ratio;
      if (h.includes('w')) x1 = x2 - nw;
      else x2 = x1 + nw;
    }
  }
  const sx = (x2 - x1) / Math.max(1, b.x2 - b.x1);
  const sy = (y2 - y1) / Math.max(1, b.y2 - b.y1);
  if (o.type === 'text') return fitText(bump(o, { x: x1, y: y1, fontSize: Math.max(6, Math.round(o.fontSize * sy * 10) / 10) }));
  if (o.type === 'freedraw') {
    const ox = b.x1 - o.x;
    const oy = b.y1 - o.y;
    const points = o.points.map(([px, py]) => [(px - ox) * sx, (py - oy) * sy]);
    return bump(o, { x: x1, y: y1, points, width: x2 - x1, height: y2 - y1 });
  }
  return bump(o, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
}

function snapAngle(a, p) {
  const dx = p[0] - a[0];
  const dy = p[1] - a[1];
  const len = Math.hypot(dx, dy);
  const step = Math.PI / 12;
  const ang = Math.round(Math.atan2(dy, dx) / step) * step;
  return [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
}

// ------------------------------------------------------------------ drawing one element

const dashOf = (el) => (el.strokeStyle === 'dashed' ? `${8 + el.strokeWidth * 2} ${6 + el.strokeWidth * 2}` : el.strokeStyle === 'dotted' ? `1 ${el.strokeWidth * 3}` : undefined);

function smoothPath(pts) {
  if (pts.length < 3) return pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('') + (pts.length === 1 ? 'l0.1 0' : '');
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
}

function arrowHead(tip, from, w) {
  const len = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  if (len < 1) return '';
  const size = Math.min(14 + w * 3, len * 0.5);
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const l = [tip[0] - size * Math.cos(a - 0.45), tip[1] - size * Math.sin(a - 0.45)];
  const r = [tip[0] - size * Math.cos(a + 0.45), tip[1] - size * Math.sin(a + 0.45)];
  return `M${l[0].toFixed(1)} ${l[1].toFixed(1)}L${tip[0].toFixed(1)} ${tip[1].toFixed(1)}L${r[0].toFixed(1)} ${r[1].toFixed(1)}`;
}

const ElementNode = memo(function ElementNode({ el, file, uninvert, hidden }) {
  const { x1, y1, x2, y2 } = bounds(el);
  const w = x2 - x1;
  const h = y2 - y1;
  const fill = el.backgroundColor && el.backgroundColor !== 'transparent' ? el.backgroundColor : 'none';
  const stroke = el.strokeColor === 'transparent' ? 'none' : el.strokeColor;
  const paint = { stroke, strokeWidth: el.strokeWidth, strokeDasharray: dashOf(el), strokeLinecap: 'round', strokeLinejoin: 'round' };
  const rot = el.angle ? `rotate(${(el.angle * 180) / Math.PI} ${(x1 + x2) / 2} ${(y1 + y2) / 2})` : undefined;
  let body = null;
  if (el.type === 'rectangle') {
    const r = el.roundness ? Math.min(16, Math.min(w, h) * 0.12) : 0;
    body = <rect x={x1} y={y1} width={w} height={h} rx={r} fill={fill} {...paint} />;
  } else if (el.type === 'ellipse') {
    body = <ellipse cx={x1 + w / 2} cy={y1 + h / 2} rx={w / 2} ry={h / 2} fill={fill} {...paint} />;
  } else if (el.type === 'diamond') {
    body = <polygon points={`${x1 + w / 2},${y1} ${x2},${y1 + h / 2} ${x1 + w / 2},${y2} ${x1},${y1 + h / 2}`} fill={fill} {...paint} />;
  } else if (LINEAR.has(el.type)) {
    const pts = el.points.map(([px, py]) => [el.x + px, el.y + py]);
    const n = pts.length;
    const heads = [
      el.endArrowhead && n > 1 ? arrowHead(pts[n - 1], pts[n - 2], el.strokeWidth) : '',
      el.startArrowhead && n > 1 ? arrowHead(pts[0], pts[1], el.strokeWidth) : '',
    ].join('');
    body = (
      <>
        <path d={el.roundness && n > 2 ? smoothPath(pts) : pts.map((q, i) => `${i ? 'L' : 'M'}${q[0]} ${q[1]}`).join('')} fill="none" {...paint} />
        {heads && <path d={heads} fill="none" {...paint} strokeDasharray={undefined} />}
      </>
    );
  } else if (el.type === 'freedraw') {
    body = <path d={smoothPath(el.points.map(([px, py]) => [el.x + px, el.y + py]))} fill="none" stroke={stroke} strokeWidth={el.strokeWidth * 1.5 + 0.5} strokeLinecap="round" strokeLinejoin="round" />;
  } else if (el.type === 'text') {
    const lines = String(el.text ?? '').split('\n');
    const lh = el.fontSize * (el.lineHeight || LINE_HEIGHT);
    const anchor = el.textAlign === 'center' ? 'middle' : el.textAlign === 'right' ? 'end' : 'start';
    const ax = el.textAlign === 'center' ? el.x + el.width / 2 : el.textAlign === 'right' ? el.x + el.width : el.x;
    body = (
      <text x={ax} y={el.y} fontSize={el.fontSize} fontFamily={fontCss(el.fontFamily)} fill={stroke === 'none' ? '#1e1e1e' : stroke} textAnchor={anchor}>
        {lines.map((l, i) => <tspan key={i} x={ax} y={el.y + i * lh + (lh + el.fontSize * 0.68) / 2}>{l || ' '}</tspan>)}
      </text>
    );
  } else if (el.type === 'image') {
    body = file?.dataURL ? (
      <image href={file.dataURL} x={x1} y={y1} width={w} height={h} preserveAspectRatio="none" filter={uninvert || undefined} />
    ) : (
      <rect x={x1} y={y1} width={w} height={h} fill="none" stroke="#868e96" strokeDasharray="6 6" />
    );
  }
  return (
    <g data-id={el.id} opacity={el.opacity != null && el.opacity !== 100 ? el.opacity / 100 : undefined} transform={rot} visibility={hidden ? 'hidden' : undefined}>
      {body}
    </g>
  );
});

// ------------------------------------------------------------------ text editor

function TextEditor({ el, container, view, dark, field: ref, onDone }) {
  const [value, setValue] = useState(el.originalText ?? el.text ?? '');
  const done = useRef(false);
  const finish = (byKey = false) => {
    if (done.current) return;
    done.current = true;
    onDone(ref.current.value, byKey);
  };
  useLayoutEffect(() => {
    const t = ref.current;
    t.focus({ preventScroll: true });
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  const lh = el.fontSize * (el.lineHeight || LINE_HEIGHT);
  const lines = value.split('\n');
  let box;
  if (container) {
    const b = bounds(container);
    const inset = container.type === 'rectangle' ? 10 : (b.x2 - b.x1) * 0.15 + 5;
    const w = Math.max(20, b.x2 - b.x1 - inset * 2);
    const hgt = Math.max(1, lines.length) * lh;
    box = { left: (b.x1 + inset) * view.z + view.x, top: ((b.y1 + b.y2) / 2 - hgt / 2) * view.z + view.y, width: w * view.z, height: hgt * view.z + 4, textAlign: 'center' };
  } else {
    const w = Math.max(40, ...lines.map((l) => l.length * el.fontSize * 0.62)) + el.fontSize;
    box = { left: el.x * view.z + view.x, top: el.y * view.z + view.y, width: w * view.z, height: lines.length * lh * view.z + 4, textAlign: 'left' };
  }
  return (
    <textarea
      ref={ref}
      className={cx('board-text-edit', dark && 'dark')}
      value={value}
      spellCheck={false}
      style={{ ...box, fontSize: el.fontSize * view.z, lineHeight: el.lineHeight || LINE_HEIGHT, fontFamily: fontCss(el.fontFamily), color: el.strokeColor === 'transparent' ? '#1e1e1e' : el.strokeColor }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          finish(true);
        }
      }}
    />
  );
}

// ------------------------------------------------------------------ pictures and files

// The drawn elements as a standalone SVG (the ink layer's own markup, light colours, on white).
function sceneSvg(inkSvg, list, pad = 24) {
  const ids = new Set(list.map((e) => e.id));
  const b = unionBounds(list.filter((e) => !e.isDeleted));
  if (!b) return null;
  const parts = [...inkSvg.querySelectorAll('g[data-id]')].filter((g) => ids.has(g.dataset.id)).map((g) => g.outerHTML.replace(/ filter="url\([^)]*\)"/g, '').replace(/ visibility="hidden"/g, ''));
  const x = b.x1 - pad;
  const y = b.y1 - pad;
  const w = b.x2 - b.x1 + pad * 2;
  const h = b.y2 - b.y1 + pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="${x} ${y} ${w} ${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>${parts.join('')}</svg>`;
}

// The elements as a PNG (2× for sharp text, at most 4096 px a side).
async function renderPng(inkSvg, list) {
  const svg = sceneSvg(inkSvg, list);
  return svg ? pngFromSvg(svg) : null;
}
async function pngFromSvg(svg) {
  const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/).map(Number);
  const scale = Math.min(2, 4096 / Math.max(w, h));
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(h * scale) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob((bl) => (bl ? resolve(bl) : reject(new Error('The picture could not be drawn'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

// A picture made small enough to keep inside the board (as Excalidraw does): at most `max` px a side.
async function shrinkImage(file, max) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * k));
    const height = Math.max(1, Math.round(img.naturalHeight * k));
    if (k === 1 && file.size < 1.5e6 && /png|jpe?g|gif|webp/.test(file.type)) {
      const dataURL = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      return { dataURL, width, height, mime: file.type };
    }
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    canvas.getContext('2d').drawImage(img, 0, 0, width, height);
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return { dataURL: canvas.toDataURL(mime, 0.85), width, height, mime };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function saveBlob(blob, name) {
  if (!blob) return;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// An .excalidraw file (or Obsidian's JSON of one) as a new board.
async function importFile(file, spaceId) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data?.elements)) throw new Error('This file has no Excalidraw drawing in it.');
    const sp = getState().spaces.find((x) => x.id === spaceId);
    await createBoard({ title: file.name.replace(/\.(excalidraw|json)$/i, ''), spaceId: sp && !sp.virtual ? sp.id : null, scene: { ...data, elements: data.elements.filter((e) => !e.isDeleted) } });
  } catch (e) {
    errorToast(e, 'Could not open the file');
  }
}
