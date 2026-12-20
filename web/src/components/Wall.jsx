// The Wall: a Space's tab with up to 12 chats side by side, each its live terminal (or its Chat view), to watch many
// and drive one. The tiles fill a grid with as many columns as fit (or 1–4 chosen), the gaps between them drag to
// resize, a tile's title bar drags onto another tile to change places, and one tile zooms to fill the Wall while the
// others keep running and show as chips above it. The focused tile takes the keys. Its state lives in state.js
// (walls[spaceId]); the terminals are the same sessions as the tabs' (terminals.js), so a chat keeps one connection.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, getState, agentById, wallOf, addToWall, removeFromWall, clearWall, swapWallTiles, setWallCols, setWallSizes, focusWallTile,
  toggleWallZoom, setWallView, wallPresets, fillWall, saveWallLayout, loadWallLayout, deleteWallLayout, noteWallGrid,
  openContextMenu, openQuickPick, updateSettings, openAgent, WALL_MAX, WALL_COLS, keyboardStays,
} from '../state.js';
import { agentMenuItems } from '../menus.js';
import { cx, stateOf, STATE_LABEL, STATUS_ORDER, projectTitle, spaceAccent, MOD, AGENT_DND, AGENT_NAMES, agentKindOf, WALL_KBD } from '../lib.js';
import { StatusDot, IconButton } from './common.jsx';
import { AgentView } from './Editor.jsx';
import { ChatView, useChat } from './Chat.jsx';

export const WALL_DND = 'application/x-real-wall-tile';
const GAP = 4; // px between tiles (the sashes sit in it)
const HEAD = 26; // a tile's title bar
const MIN_W = 300; // narrower than this a tile is unreadable: fewer columns instead
const MIN_H = 150; // lower than this the Wall scrolls instead
const NARROW_LINES = 12; // a narrow window's tile, one under another: enough to read the question and its answers
export const WALL_FONT = { min: 9, max: 18, fallback: 12 };

// Columns for n tiles in a width × height Wall: the count whose tiles hold the biggest 1.6:1 box (a terminal's
// shape), so 4 tiles make 2 × 2 and 6 make 3 × 2 on a wide window, and fewer columns when tiles would be too narrow.
export function wallColumns(n, width, height, cols = 0) {
  if (n <= 1) return 1;
  if (cols) return Math.min(cols, n);
  let best = 1;
  let bestScore = -1;
  for (let c = 1; c <= Math.min(n, WALL_COLS); c++) {
    const r = Math.ceil(n / c);
    const w = (width - GAP * (c - 1)) / c;
    const h = Math.max(MIN_H, (height - GAP * (r - 1)) / r) - HEAD;
    if (c > 1 && w < MIN_W) break;
    const score = Math.min(w, h * 1.6);
    // equal tiles (the rows are at their least height and scroll): more columns, less to scroll
    if (score >= bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

// The framed tile has the keys. A menu, a click on a title bar or a button of the Wall takes the browser's focus off its
// terminal, and a tile in Chat view has no terminal to take it: without this the typing is lost, or goes on to the
// chat that had the keys before. `chosen`: another tile got the frame, or the Wall came to the front; otherwise what is
// being used outside the Wall, and a name being typed in its bar, keep the keys. `asked`: by a command (⌘1–9, ⌘E…);
// otherwise text selected in a Chat view stays selected: the click that framed the tile may be the one selecting it.
const typesIn = (el) => !!el?.matches?.('input, textarea, select, [contenteditable="true"]');
const isCovered = (s) => !!(s.palette || s.quickPick || s.dialog || s.contextMenu || s.spaceDialog);

function giveKeys(pane, chosen, asked) {
  const tile = pane?.querySelector('.wall-tile.focused');
  if (!tile || isCovered(getState())) return;
  const at = document.activeElement;
  if (at?.closest('[role="dialog"]')) return; // the notes picker over a Chat view
  if (tile.contains(at) && typesIn(at)) return;
  if (!chosen && at && at !== document.body && (!pane.contains(at) || (typesIn(at) && !at.closest('.wall-tile')))) return;
  const sel = window.getSelection();
  if (!asked && sel && !sel.isCollapsed && tile.contains(sel.anchorNode)) return;
  const field = tile.querySelector('.term-elsewhere') ? null : tile.querySelector('.xterm-helper-textarea, .c-text:not(:disabled)');
  if (field) field.focus({ preventScroll: true });
  else if (!tile.contains(at)) tile.focus({ preventScroll: true }); // nothing to type in: at least not into another chat
}

const fracs = (sizes, n) => (sizes.length === n ? sizes : Array(n).fill(1));

export default function WallPane({ spaceId, visible, active }) {
  const wall = useApp((s) => wallOf(spaceId, s));
  const agents = useApp((s) => s.agents);
  const fontSize = useApp((s) => s.settings.wallFontSize || WALL_FONT.fallback);
  const paneRef = useRef(null);
  const usedRef = useRef(true); // the last thing clicked or focused was the Wall: what closes next gives it the keys back
  const pressedRef = useRef(false); // the mouse is down in the Wall
  const covered = useApp(isCovered);
  const asked = useApp((s) => s.wallKeys);
  const askedRef = useRef(asked); // the last of them that was answered
  const gridRef = useRef(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [over, setOver] = useState(false); // a chat dragged over the Wall's free space

  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return undefined;
    // a hidden Wall (another tab in front) measures 0: keep the last size, so its columns and its terminals' sizes
    // do not change for a frame when it shows again
    const measure = () => el.clientWidth > 0 && setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wall.tiles.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = wall.tiles.length;
  // a narrow window shows as many columns as can be read, whatever was picked for a wide one
  const narrow = useApp((s) => s.narrow);
  const cols = wallColumns(n, box.w - 2 * GAP, box.h - 2 * GAP, narrow ? 0 : wall.cols);
  const rows = Math.max(1, Math.ceil(n / cols));
  const minH = narrow ? Math.ceil(NARROW_LINES * fontSize * 1.45) + HEAD + 8 : MIN_H;
  useEffect(() => {
    noteWallGrid(spaceId, cols);
  }, [spaceId, cols]);
  const zoomed = wall.zoom && wall.tiles.includes(wall.zoom) ? wall.zoom : null;
  const lastSpan = n % cols ? cols - (n % cols) + 1 : 1;

  const focusView = wall.views[wall.focus];
  // while the mouse is down in a tile not at all (it may select text): its release asks again
  const give = (chosen) => {
    if (pressedRef.current) return;
    const now = getState().wallKeys;
    const byCommand = now !== askedRef.current;
    askedRef.current = now;
    giveKeys(paneRef.current, chosen, byCommand);
  };
  const giveSoon = (chosen) => setTimeout(() => give(chosen), 0); // after the event that asked did its work
  useEffect(() => {
    if (!active) {
      askedRef.current = asked; // answered by the Wall in front
      return undefined;
    }
    // By a command at once: the next key can come before any timer, and it would go to the chat that had the keys.
    if (asked !== askedRef.current) give(true);
    const t = giveSoon(!keyboardStays()); // a wider window brought the Wall back from under AJournal: it keeps its field
    return () => clearTimeout(t);
  }, [active, wall.focus, wall.zoom, focusView, asked]);
  useEffect(() => {
    if (!active || covered || !usedRef.current) return undefined;
    const t = giveSoon(false);
    return () => clearTimeout(t);
  }, [covered]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const note = (e) => {
      if (isCovered(getState())) return;
      usedRef.current = !!paneRef.current?.contains(e.target);
      if (e.type === 'mousedown') pressedRef.current = usedRef.current;
    };
    const release = () => {
      if (!pressedRef.current) return;
      pressedRef.current = false;
      if (active) giveSoon(false);
    };
    const typed = () => (pressedRef.current = false); // a release that never came (outside the window) must not hold the keys
    document.addEventListener('keydown', typed, true);
    document.addEventListener('mousedown', note, true);
    document.addEventListener('focusin', note, true);
    document.addEventListener('mouseup', release, true);
    document.addEventListener('dragend', release, true);
    return () => {
      document.removeEventListener('keydown', typed, true);
      document.removeEventListener('mousedown', note, true);
      document.removeEventListener('focusin', note, true);
      document.removeEventListener('mouseup', release, true);
      document.removeEventListener('dragend', release, true);
    };
  }, [active]);

  const dropChat = (e, at = null) => {
    const tile = e.dataTransfer.types.includes(WALL_DND) && readTile(e);
    const id = tile ? tile.id : e.dataTransfer.types.includes(AGENT_DND) && e.dataTransfer.getData(AGENT_DND);
    if (!id) return false;
    e.preventDefault();
    e.stopPropagation();
    if (tile && tile.spaceId === spaceId) {
      if (at) swapWallTiles(spaceId, id, at);
    } else addToWall([id], { spaceId, at });
    return true;
  };
  const takesDrop = (e) => e.dataTransfer.types.includes(AGENT_DND) || e.dataTransfer.types.includes(WALL_DND);

  return (
    <div className={cx('wall', zoomed && 'zoomed')} data-space={spaceId} ref={paneRef}>
      <WallBar spaceId={spaceId} wall={wall} cols={cols} fontSize={fontSize} zoomed={zoomed} agents={agents} />
      {n === 0 ? (
        <WallEmpty spaceId={spaceId} over={over} setOver={setOver} dropChat={dropChat} takesDrop={takesDrop} />
      ) : (
        <div
          ref={gridRef}
          className={cx('wall-grid', over && 'drop-over')}
          style={
            zoomed
              ? { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)' }
              : {
                  gridTemplateColumns: fracs(wall.colSizes, cols).map((f) => `minmax(0, ${f}fr)`).join(' '),
                  gridTemplateRows: fracs(wall.rowSizes, rows).map((f) => `minmax(${minH}px, ${f}fr)`).join(' '),
                }
          }
          onDragOver={(e) => {
            if (!takesDrop(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move'; // what the sidebar allows for a dragged chat (effectAllowed), or the drop is refused
            if (!over) setOver(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)}
          onDrop={(e) => {
            setOver(false);
            dropChat(e);
          }}
        >
          {wall.tiles.map((id, i) => (
            <WallTile
              key={id}
              id={id}
              index={i}
              spaceId={spaceId}
              focused={wall.focus === id}
              hidden={!!zoomed && zoomed !== id}
              zoomed={zoomed === id}
              wallActive={active}
              visible={visible}
              view={wall.views[id] === 'chat' ? 'chat' : 'terminal'}
              span={!zoomed && i === n - 1 ? lastSpan : 1}
              fontSize={fontSize}
              dropChat={dropChat}
              takesDrop={takesDrop}
            />
          ))}
          {!zoomed && <Sashes gridRef={gridRef} spaceId={spaceId} wall={wall} cols={cols} rows={rows} box={box} />}
        </div>
      )}
    </div>
  );
}

function readTile(e) {
  try {
    return JSON.parse(e.dataTransfer.getData(WALL_DND));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the bar above the tiles

function WallBar({ spaceId, wall, cols, fontSize, zoomed, agents }) {
  const [naming, setNaming] = useState(null); // the name being typed for Save Layout
  const narrow = useApp((s) => s.narrow); // the columns are the window's there
  const layouts = useApp((s) => s.wallLayouts);
  const n = wall.tiles.length;
  const needs = wall.tiles.filter((id) => agents.find((a) => a.id === id)?.status === 'needs_input').length;
  const menuAt = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [r.left, r.bottom + 2];
  };
  const fillMenu = (e) => {
    const items = wallPresets(spaceId).map((p) => ({
      label: p.label,
      kbd: String(p.ids.length),
      hint: p.detail,
      disabled: !p.ids.length,
      run: () => fillWall(spaceId, p.id),
    }));
    openContextMenu(...menuAt(e), items);
  };
  const layoutMenu = (e) => {
    const items = [
      { label: 'Save Layout As…', run: () => setNaming(''), disabled: !n, hint: n ? 'This Wall’s chats, columns and sizes, under a name' : 'Add chats first' },
      layouts.length > 0 && { separator: true },
      ...layouts.map((l) => ({ label: l.name, kbd: `${l.tiles.length}`, hint: `Open this layout on this Wall: ${l.tiles.length} chats`, run: () => loadWallLayout(spaceId, l.name) })),
      layouts.length > 0 && { separator: true },
      layouts.length > 0 && {
        label: 'Delete a Layout…',
        run: () =>
          openQuickPick({
            title: 'Delete a Wall layout',
            placeholder: 'Layout',
            items: layouts.map((l) => ({ id: l.name, label: l.name, detail: `${l.tiles.length} chats`, icon: 'trash' })),
            onPick: (it) => deleteWallLayout(it.id),
          }),
      },
    ].filter(Boolean);
    openContextMenu(...menuAt(e), items);
  };
  const setFont = (d) => updateSettings({ wallFontSize: Math.max(WALL_FONT.min, Math.min(WALL_FONT.max, fontSize + d)) });

  return (
    <div className="wall-bar">
      <span className="wall-count" title={`Up to ${WALL_MAX} chats`}>
        {n} chat{n === 1 ? '' : 's'}
      </span>
      {needs > 0 && (
        <span className="wall-needs" title={`Chats on this Wall that wait for your answer (${WALL_KBD.next} goes to the next)`}>
          <StatusDot state="needs_input" /> {needs} need{needs === 1 ? 's' : ''} input
        </span>
      )}
      {zoomed ? <ZoomChips spaceId={spaceId} wall={wall} /> : <span className="wall-bar-fill" />}
      {zoomed ? (
        <button type="button" className="wall-btn wall-unzoom" title={`Back to all tiles (${WALL_KBD.zoom})`} onClick={() => toggleWallZoom(spaceId)}>
          <Icon name="grid" size={13} /> All Tiles
        </button>
      ) : naming != null ? (
        <form
          className="wall-name-form"
          onSubmit={(e) => {
            e.preventDefault();
            saveWallLayout(spaceId, naming);
            setNaming(null);
          }}
        >
          <input
            className="input wall-name-input"
            autoFocus
            value={naming}
            placeholder="Layout name"
            aria-label="Layout name"
            maxLength={60}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), setNaming(null))}
            onBlur={() => setNaming(null)}
          />
        </form>
      ) : (
        <>
          <button type="button" className="wall-btn" title="Add a chat to this Wall" onClick={() => pickChat(spaceId)} disabled={n >= WALL_MAX}>
            <Icon name="plus" size={13} /> Add Chat…
          </button>
          <button type="button" className="wall-btn" title="Fill the Wall with a set of chats" onClick={fillMenu}>
            Fill <Icon name="sort" size={11} />
          </button>
          {!zoomed && !narrow && n > 1 && (
            <div className="seg wall-cols" role="group" aria-label="Columns" title="Columns: Auto fits as many as the window holds">
              {[0, 1, 2, 3, 4].map((c) => (
                <button key={c} type="button" className={cx(wall.cols === c && 'on')} aria-pressed={wall.cols === c} onClick={() => setWallCols(spaceId, c)}>
                  {c || 'Auto'}
                </button>
              ))}
            </div>
          )}
          <FontSize fontSize={fontSize} setFont={setFont} />
          <button type="button" className="wall-btn" title="Save this Wall's layout, or open a saved one" onClick={layoutMenu}>
            Layouts <Icon name="sort" size={11} />
          </button>
          {n > 0 && <IconButton icon={<Icon name="trash" size={13} />} title="Clear the Wall (the chats keep running)" onClick={() => clearWall(spaceId)} />}
        </>
      )}
      {zoomed && <FontSize fontSize={fontSize} setFont={setFont} />}
    </div>
  );
}

function FontSize({ fontSize, setFont }) {
  return (
    <div className="wall-font" role="group" aria-label="Text size on the Wall">
      <IconButton icon={<Icon name="minus" size={12} />} title="Smaller text on the Wall" onClick={() => setFont(-1)} disabled={fontSize <= WALL_FONT.min} />
      <span className="wall-font-size" title="Text size of the Wall's terminals">{fontSize}</span>
      <IconButton icon={<Icon name="plus" size={12} />} title="Larger text on the Wall" onClick={() => setFont(1)} disabled={fontSize >= WALL_FONT.max} />
    </div>
  );
}

// Zoomed: every chat of the Wall as a chip, so who waits for you stays in sight. A click zooms that one; ⌘1–9,
// ⌥⌘ arrows and ⇧⌘I walk the chats without leaving the zoom.
function ZoomChips({ spaceId, wall }) {
  return (
    <div className="wall-chips" role="tablist" aria-label="Chats on this Wall">
      {wall.tiles.map((id, i) => (
        <ZoomChip key={id} id={id} index={i} on={wall.zoom === id} spaceId={spaceId} />
      ))}
    </div>
  );
}

function ZoomChip({ id, index, on, spaceId }) {
  const a = useApp((s) => agentById(id, s));
  const st = stateOf(a);
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      className={cx('wall-chip', on && 'on', st === 'needs_input' && 'warn')}
      title={a ? `${a.name}: ${STATE_LABEL[st]}` : id}
      onClick={() => focusWallTile(spaceId, id)}
    >
      <StatusDot agent={a} />
      <span className="wall-chip-name">{a?.name || id.slice(0, 8)}</span>
      {index < 9 && <span className="wall-index">{index + 1}</span>}
    </button>
  );
}

// Add Chat…: every chat that is not on the Wall, the ones that need you or work first.
function pickChat(spaceId) {
  const { agents, spaces } = getState();
  const on = wallOf(spaceId).tiles;
  const items = agents
    .filter((a) => !a.archived && !on.includes(a.id))
    .sort((x, y) => (STATUS_ORDER[x.status] ?? 9) - (STATUS_ORDER[y.status] ?? 9) || (y.lastActive || 0) - (x.lastActive || 0))
    .map((a) => {
      const sp = spaces.find((s) => s.id === a.spaceId);
      return { id: a.id, label: a.name, detail: [STATE_LABEL[stateOf(a)], sp?.title, a.projectId ? projectTitle(sp, a.projectId) : null].filter(Boolean).join(' · '), icon: 'chat' };
    });
  openQuickPick({ title: 'Add a chat to the Wall', placeholder: 'Chat name, Space or status', items, onPick: (it) => addToWall([it.id], { spaceId }) });
}

function WallEmpty({ spaceId, over, setOver, dropChat, takesDrop }) {
  // (the presets are worked out from the chats and the tabs; a selector returning a new list would never settle)
  const agents = useApp((s) => s.agents);
  const tabs = useApp((s) => s.groups);
  const presets = useMemo(() => wallPresets(spaceId, getState()), [spaceId, agents, tabs]); // eslint-disable-line react-hooks/exhaustive-deps
  const layouts = useApp((s) => s.wallLayouts);
  return (
    <div
      className={cx('wall-empty', over && 'drop-over')}
      onDragOver={(e) => {
        if (!takesDrop(e)) return;
        e.preventDefault();
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        dropChat(e);
      }}
    >
      <div className="wall-empty-box">
        <h2>
          <Icon name="wall" size={18} /> The Wall
        </h2>
        <p>Watch several chats at once, each in its live terminal. Click a tile to type in it; the others keep running.</p>
        <div className="wall-presets">
          {presets.map((p) => (
            <button key={p.id} type="button" className="wall-preset" disabled={!p.ids.length} onClick={() => fillWall(spaceId, p.id)}>
              <span className="wall-preset-label">{p.label}</span>
              <span className="wall-preset-count">{p.ids.length}</span>
              <span className="wall-preset-detail">{p.detail}</span>
            </button>
          ))}
        </div>
        {layouts.length > 0 && (
          <div className="wall-layouts">
            <span className="muted small">Saved layouts</span>
            {layouts.map((l) => (
              <button key={l.name} type="button" className="btn small" onClick={() => loadWallLayout(spaceId, l.name)}>
                {l.name} <span className="muted">{l.tiles.length}</span>
              </button>
            ))}
          </div>
        )}
        <p className="muted small">
          Or drag chats here from the sidebar, choose <b>Add to Wall</b> in a chat’s menu, or press {WALL_KBD.add} on a chat in {MOD.replace('+', '')}K.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- a tile

function WallTile({ id, index, spaceId, focused, hidden, zoomed, wallActive, visible, view, span, fontSize, dropChat, takesDrop }) {
  const agent = useApp((s) => agentById(id, s));
  const space = useApp((s) => (agent ? s.spaces.find((sp) => sp.id === agent.spaceId) : null));
  const accent = useApp((s) => (agent ? spaceAccent(s.spaces, agent.spaceId, s.resolvedTheme) : null));
  const finished = useApp((s) => !!s.done[id]); // a turn ended since you last looked at it: gone once it has the focus
  const [dropOn, setDropOn] = useState(false);
  const st = stateOf(agent);
  const where = space ? (agent.projectId ? `${space.title} / ${projectTitle(space, agent.projectId)}` : space.title) : '';
  const canTerm = !!agent;
  const menu = (x, y) => {
    if (!agent) return;
    openContextMenu(x, y, [
      { label: zoomed ? 'Back to All Tiles' : 'Zoom', kbd: WALL_KBD.zoom, run: () => toggleWallZoom(spaceId, id) },
      { label: view === 'chat' ? 'Show Terminal' : 'Show Chat View', run: () => setWallView(spaceId, id, view === 'chat' ? 'terminal' : 'chat') },
      { label: 'Remove from Wall', run: () => removeFromWall(spaceId, id) },
      { separator: true },
      ...agentMenuItems(agent).filter((i) => !['Add to Wall', 'Show on Wall'].includes(i.label)),
    ]);
  };
  return (
    <section
      className={cx('wall-tile', `st-${st}`, focused && 'focused', zoomed && 'zoomed', dropOn && 'drop-on')}
      style={{ display: hidden ? 'none' : undefined, gridColumn: span > 1 ? `span ${span}` : undefined, '--space': accent || undefined }}
      aria-label={agent ? `${agent.name}: ${STATE_LABEL[st]}` : id}
      data-chat={agent?.name || id}
      tabIndex={-1}
      onMouseDownCapture={() => focusWallTile(spaceId, id)}
      onFocusCapture={() => focusWallTile(spaceId, id)}
      onDragOver={(e) => {
        if (!takesDrop(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move'; // what the sidebar allows for a dragged chat (effectAllowed), or the drop is refused
        if (!dropOn) setDropOn(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDropOn(false)}
      onDrop={(e) => {
        setDropOn(false);
        dropChat(e, id);
      }}
    >
      <header
        className="wall-head"
        draggable
        title={agent ? `${agent.name} — ${STATE_LABEL[st]} · ${AGENT_NAMES[agentKindOf(agent)]}\n${where}\nDrag onto another tile to change places · double-click to zoom` : id}
        onDragStart={(e) => {
          e.dataTransfer.setData(WALL_DND, JSON.stringify({ spaceId, id }));
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDoubleClick={(e) => !e.target.closest('button') && toggleWallZoom(spaceId, id)}
        onContextMenu={(e) => {
          e.preventDefault();
          menu(e.clientX, e.clientY);
        }}
      >
        <StatusDot agent={agent} />
        <span className="wall-name">{agent?.name || id.slice(0, 8)}</span>
        {where && (
          <span className="wall-where" title={where}>
            <span className="wall-space-mark" />
            {where}
          </span>
        )}
        {st === 'needs_input' && <span className="wall-flag">Needs input</span>}
        {st !== 'needs_input' && finished && (
          <span className="wall-flag done" title="It finished a turn since you last looked at it">
            Finished
          </span>
        )}
        {index < 9 && <span className="wall-index" title={`${MOD}${index + 1}`}>{index + 1}</span>}
        <span className="wall-head-fill" />
        <div className="seg wall-view" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'terminal'} className={cx(view === 'terminal' && 'on')} onClick={() => setWallView(spaceId, id, 'terminal')} disabled={!canTerm}>
            Terminal
          </button>
          <button type="button" role="tab" aria-selected={view === 'chat'} className={cx(view === 'chat' && 'on')} onClick={() => setWallView(spaceId, id, 'chat')} disabled={!agent}>
            Chat
          </button>
        </div>
        <IconButton
          className="wall-zoom"
          icon={<Icon name={zoomed ? 'restore' : 'fit'} size={13} />}
          title={zoomed ? `Back to all tiles (${WALL_KBD.zoom})` : `Zoom: fill the Wall (${WALL_KBD.zoom})`}
          onClick={() => toggleWallZoom(spaceId, id)}
        />
        <IconButton
          icon={<Icon name="more" size={13} />}
          title="More"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            menu(r.left, r.bottom + 2);
          }}
        />
        <IconButton icon={<Icon name="close" size={12} />} title="Remove from Wall (the chat keeps running)" onClick={() => removeFromWall(spaceId, id)} />
      </header>
      <div className="wall-body">
        {!agent ? (
          <div className="wall-missing muted small">
            This chat is not in the list any more.{' '}
            <button type="button" className="btn small" onClick={() => openAgent(id)}>
              Open
            </button>
          </div>
        ) : view === 'chat' ? (
          <WallChat agent={agent} live={visible && !hidden} onTerminal={() => setWallView(spaceId, id, 'terminal')} />
        ) : (
          <AgentView id={id} active={focused && wallActive && visible} fontSize={fontSize} wall />
        )}
      </div>
    </section>
  );
}

// A tile in Chat view: the transcript and a message field, polled only while the tile is on screen.
function WallChat({ agent, live, onTerminal }) {
  const chat = useChat(agent.id, live, agent.status === 'working');
  return <ChatView agent={agent} chat={chat} onTerminal={onTerminal} />;
}

// ---------------------------------------------------------------- resizing

// The gaps between columns and between rows, as handles: a drag moves the edge between the two tracks beside it
// (each keeps at least a fifth of their room); a double-click makes that direction's tracks equal again. The tracks'
// sizes in pixels come from the grid itself (its computed template).
const trackSizes = (el, axis) => getComputedStyle(el)[axis === 'x' ? 'gridTemplateColumns' : 'gridTemplateRows'].split(' ').map(parseFloat).filter(Number.isFinite);
const edgeAt = (tracks, i) => GAP + tracks.slice(0, i + 1).reduce((a, b) => a + b, 0) + GAP * i + GAP / 2;

function Sashes({ gridRef, spaceId, wall, cols, rows, box }) {
  const [edges, setEdges] = useState({ x: [], y: [] });
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const tx = trackSizes(el, 'x');
    const ty = trackSizes(el, 'y');
    if (tx.length !== cols || ty.length !== rows) return;
    // a column edge runs down the whole grid, but stops above a short last row's wide last tile (it spans that edge)
    const n = wall.tiles.length;
    const spanFrom = n % cols ? (n - 1) % cols : cols;
    const full = edgeAt(ty, rows - 1) - GAP / 2 + GAP;
    const short = rows > 1 ? edgeAt(ty, rows - 2) - GAP / 2 : 0;
    const x = tx.slice(0, -1).map((_, i) => `${edgeAt(tx, i)}:${i >= spanFrom ? short : full}`);
    const y = ty.slice(0, -1).map((_, i) => edgeAt(ty, i));
    setEdges((e) => (e.x.join() === x.join() && e.y.join() === y.join() ? e : { x, y }));
  }, [gridRef, cols, rows, box, wall.colSizes, wall.rowSizes, wall.tiles.length]);

  const drag = (axis, i) => (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = gridRef.current;
    const tracks = trackSizes(el, axis);
    const count = axis === 'x' ? cols : rows;
    if (tracks.length !== count) return;
    const sizes = [...fracs(axis === 'x' ? wall.colSizes : wall.rowSizes, count)];
    const r = el.getBoundingClientRect();
    const origin = (axis === 'x' ? r.left - el.scrollLeft : r.top - el.scrollTop) + edgeAt(tracks, i - 1) + GAP / 2;
    const total = tracks[i] + tracks[i + 1] + GAP;
    const pair = sizes[i] + sizes[i + 1];
    document.body.classList.add(axis === 'x' ? 'resizing-col' : 'resizing-row');
    let raf = 0;
    const move = (ev) => {
      const share = Math.max(0.2, Math.min(0.8, ((axis === 'x' ? ev.clientX : ev.clientY) - origin) / total));
      const next = [...sizes];
      next[i] = Math.round(pair * share * 1000) / 1000;
      next[i + 1] = Math.round((pair - next[i]) * 1000) / 1000;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setWallSizes(spaceId, axis === 'x' ? { colSizes: next } : { rowSizes: next }));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing-col', 'resizing-row');
    };
    // mouse events, not pointer ones: WebKit (Real.app) sends no pointerdown for the first press after a tile was dragged
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return (
    <>
      {edges.x.map((edge, i) => {
        const [x, height] = edge.split(':').map(Number);
        return height > 0 && (
        <div
          key={`x${i}`}
          className="wall-sash x"
          style={{ left: x - 3, height }}
          title="Drag to resize the columns · double-click to make them equal"
          onMouseDown={drag('x', i)}
          onDoubleClick={() => setWallSizes(spaceId, { colSizes: [] })}
        />
        );
      })}
      {edges.y.map((y, i) => (
        <div
          key={`y${i}`}
          className="wall-sash y"
          style={{ top: y - 3 }}
          title="Drag to resize the rows · double-click to make them equal"
          onMouseDown={drag('y', i)}
          onDoubleClick={() => setWallSizes(spaceId, { rowSizes: [] })}
        />
      ))}
    </>
  );
}
