import { Markdown } from './Markdown.jsx';
import { Fragment, useEffect, useReducer, useRef, useState, lazy, Suspense } from 'react';
import { api } from '../api.js';
import Icon from '../icons.jsx';
import { ChatMoment } from './Proactive.jsx';
import Home from './Home.jsx';
import SettingsPage from './SettingsPage.jsx';
import UsagePage from './UsagePage.jsx';
import { ArchivePage, ExpiryLine } from './Tidy.jsx';
import {
  useApp, getState, editChatDraft, sendChatDraft, agentById, rememberHistoryAgent, activateTab, closeTab, closeOtherTabs, closeTabsToRight, closeAllTabs, focusGroup, moveTab,
  moveTabToOtherGroup,
  openContextMenu, setSplitRatio, resumeAgent, takeOverAgent, openPalette, openSignIn,
  visibleSpaces, listShown, closeSpaceSide, toggleSpaceFold, openSpaceAt, setSpaceDrag, wallOf, activeTabKey, keyboardStays, proactiveMarked,
} from '../state.js';
import { getSession } from '../terminals.js';
import { cx, STATUS_LABEL, relTime, shortPath, MOD, ALT_CLICK, CLOSE_ALL_KBD, runsInLabel, projectTitle, projectSourceOf, spaceAccent, SPACE_DND, AGENT_NAMES, AGENT_SHORT, agentKindOf, resumeCommand, WALL_KBD } from '../lib.js';
import { agentMenuItems, copy } from '../menus.js';
import { StatusDot, Spinner, IconButton } from './common.jsx';
import { SharedChat, ShareChip, sharedTab } from './Share.jsx';
import { sharedMenuItems } from '../share.js';
import { SimpleBar, SimpleChat, SimpleEmpty, TouchKeys } from './Simple.jsx';

const MapView = lazy(() => import('./MapView.jsx'));
const WallPane = lazy(() => import('./Wall.jsx'));
const BoardPane = lazy(() => import('./Board.jsx'));

const DND = 'application/x-orbit-tab';

// The selected Space's screen: its tabs and split, framed in the Space's colour. Switching Spaces slides the new
// screen in from the side the Space sits on in the activity bar, like moving between desktops. Two Spaces side by
// side (⌥-click a Space, or drag it from the activity bar onto a half): each half is one Space's whole screen, framed
// in its own colour. A folded Space (click its name) gives up its half: the other one fills the window and the folded
// one waits as its name in the other's tabs.
export default function Editor() {
  const groups = useApp((s) => s.groups);
  const activeGroup = useApp((s) => s.activeGroup);
  const ratio = useApp((s) => s.splitRatio);
  const spaceId = useApp((s) => s.selectedSpaceId);
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const order = useApp((s) => visibleSpaces(s).map((sp) => sp.id).join('\n'));
  const folded = useApp((s) => s.folded);
  // a narrow window's list or AJournal lies over it: it takes no keys then, and gets them back after
  const covered = useApp((s) => s.narrow && (listShown(s) || s.journalOpen));
  const ref = useRef(null);
  const pair = groups.length === 2 && !!groups[0].space;
  const foldedSide = pair ? groups.findIndex((g) => folded[g.space]) : -1;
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
      inert={covered}
    >
      {groups.map((g, gi) =>
        gi === foldedSide ? null : (
          <Fragment key={gi}>
            {gi === 1 && foldedSide < 0 && <SplitSash containerRef={ref} />}
            <EditorGroup
              gi={gi}
              group={g}
              active={gi === activeGroup && !covered}
              count={groups.length}
              pair={pair}
              accent={pair ? spaceAccent(spaces, g.space, theme) : null}
              flex={groups.length === 2 && foldedSide < 0 ? (gi === 0 ? ratio : 1 - ratio) : 1}
              foldedPeer={foldedSide >= 0 ? { gi: foldedSide, space: groups[foldedSide].space, tabs: groups[foldedSide].tabs.length } : null}
            />
          </Fragment>
        ),
      )}
      <SpaceDropZones pair={pair ? groups.map((g) => g.space) : null} />
    </div>
  );
}

// While a Space is dragged from the activity bar: the two halves of the window, each a place to drop it. It opens on
// that half, beside the Space on the other one (openSpaceAt). A drop that would change nothing has no zone.
function SpaceDropZones({ pair }) {
  const dragging = useApp((s) => s.spaceDrag);
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.spaceDrag));
  const here = useApp((s) => s.selectedSpaceId);
  const theme = useApp((s) => s.resolvedTheme);
  const spaces = useApp((s) => s.spaces);
  const folded = useApp((s) => s.folded);
  const [over, setOver] = useState(null);
  useEffect(() => setOver(null), [dragging]);
  if (!dragging || !space) return null;
  // (a folded Space dropped on its own half unfolds there)
  const noop = (side) => (pair ? pair[side] === dragging && !folded[dragging] : here === dragging);
  return (
    // No mouse moves reach the page while it drags: one here means the drag ended without a dragend (a safety net).
    <div className="space-drop" style={{ '--space': spaceAccent(spaces, dragging, theme) }} onMouseMove={() => setSpaceDrag(null)}>
      {[0, 1].map((side) => {
        const off = noop(side);
        const other = pair ? (pair[1 - side] === dragging ? pair[side] : pair[1 - side]) : here;
        const otherTitle = spaces.find((sp) => sp.id === other)?.title;
        return (
          <div
            key={side}
            className={cx('space-drop-half', side ? 'right' : 'left', over === side && 'over', off && 'off')}
            data-side={side}
            onDragOver={(e) => {
              if (off || !e.dataTransfer.types.includes(SPACE_DND)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== side) setOver(side);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget) && over === side) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setSpaceDrag(null);
              if (!off) openSpaceAt(dragging, side);
            }}
          >
            {!off && (
              <div className="space-drop-label">
                <span className="space-chip-mark" />
                <span>
                  {space.title} {side ? 'on the right' : 'on the left'}
                  {otherTitle && <span className="space-drop-sub"> · {otherTitle} beside</span>}
                </span>
              </div>
            )}
          </div>
        );
      })}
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

function EditorGroup({ gi, group, active, count, pair, accent, flex, foldedPeer }) {
  const [zone, setZone] = useState(null); // 'center' | 'right'
  const hasMap = group.tabs.includes('map');
  const hasWall = group.tabs.includes('wall'); // kept mounted while its tab is open: its terminals stay attached
  const selectedSpaceId = useApp((s) => s.selectedSpaceId);
  const hasBoard = group.tabs.includes('board'); // kept mounted while its tab is open: its undo and view survive tab switches
  const simple = useApp((x) => x.simple);
  const chatMode = useApp((x) => x.chatMode);
  const touch = useApp((x) => x.touch);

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
      {simple ? <SimpleBar gi={gi} group={group} /> : <TabStrip gi={gi} group={group} count={count} pair={pair} foldedPeer={foldedPeer} />}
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
        {hasWall && (
          <div className="tab-pane" style={{ display: group.active === 'wall' ? 'flex' : 'none' }}>
            <Suspense fallback={<div className="pane-empty"><Spinner /></div>}>
              <WallPane spaceId={pair ? group.space : selectedSpaceId} visible={group.active === 'wall'} active={active && group.active === 'wall'} />
            </Suspense>
          </div>
        )}
        {hasBoard && (
          <div className="tab-pane" style={{ display: group.active === 'board' ? 'flex' : 'none' }}>
            <Suspense fallback={<div className="pane-empty"><Spinner /></div>}>
              <BoardPane spaceId={group.space} active={active && group.active === 'board'} />
            </Suspense>
          </div>
        )}
        {group.active && group.active !== 'map' && group.active !== 'board' && group.active !== 'wall' && (
          <div className="tab-pane" key={group.active}>
            {group.active.startsWith('draft:') && <FirstMessage tab={group.active} active={active} />}
            {group.active.startsWith('agent:') ? simple && chatMode === 'chat' ? <SimpleChat id={group.active.slice(6)} active={active} /> : <AgentView id={group.active.slice(6)} active={active} mobile={simple && touch} /> : null}
            {simple && touch && chatMode !== 'chat' && group.active.startsWith('agent:') && <TouchKeys id={group.active.slice(6)} />}
            {group.active.startsWith('shared:') && <SharedChat key={group.active} id={group.active.slice(7)} bare={simple} />}
            {group.active === 'settings' && <SettingsPage />}
            {group.active === 'usage' && <UsagePage />}
            {group.active === 'archive' && <ArchivePage />}
            {group.active === 'home' && <Home />}
          </div>
        )}
        {!group.active && (simple ? <SimpleEmpty /> : <Home />)}
        {zone && <div className={cx('drop-zone', zone)} />}
      </div>
    </section>
  );
}

// A draft starts its session when the user sends the first message.
function FirstMessage({ tab, active }) {
  const draft = useApp(s => s.chatDrafts[tab]);
  const busy = useApp(s => !!s.startingDrafts[tab]);
  if (!draft) return null;
  return (
    <form className="first-message" onSubmit={e => { e.preventDefault(); sendChatDraft(tab); }}>
      {draft.nameTaken && <label>Chat name<input className="input" value={draft.name} onChange={e => editChatDraft(tab, { name: e.target.value })} /></label>}
      <label htmlFor={tab}>Message {AGENT_NAMES[draft.agentKind]}</label>
      <textarea id={tab} className="input" autoFocus={active} rows={4} value={draft.prompt} disabled={busy}
        onChange={e => editChatDraft(tab, { prompt: e.target.value })}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            sendChatDraft(tab);
          }
        }} />
      <button className="btn primary" type="submit" disabled={busy || !draft.prompt.trim()}>{busy ? 'Starting…' : 'Send'}</button>
    </form>
  );
}

export function tabInfo(key, agents, historyAgents, spaceId) {
  if (key.startsWith('draft:')) return { label: getState().chatDrafts[key]?.name || 'New chat', icon: <Icon name="plus" size={14} /> };
  if (key === 'map') return { label: 'Map', icon: <Icon name="graph" size={14} className="tab-icon" /> };
  if (key === 'wall') {
    // the count of its chats that wait for an answer, amber, as a folded Space shows it
    const needs = wallOf(spaceId).tiles.filter((id) => agentById(id, { agents, historyAgents })?.status === 'needs_input').length;
    return {
      label: 'Wall',
      icon: <Icon name="wall" size={14} className="tab-icon" />,
      badge: needs || null,
      title: `Wall: several chats at once (${WALL_KBD.open})${needs ? `\n${needs} need${needs === 1 ? 's' : ''} input` : ''}`,
    };
  }
  if (key === 'board') return { label: 'Board', icon: <Icon name="board" size={14} className="tab-icon" /> };
  if (key === 'settings') return { label: 'Settings', icon: <Icon name="settings" size={14} className="tab-icon" /> };
  if (key === 'usage') return { label: 'Usage', icon: <Icon name="gauge" size={14} className="tab-icon" /> };
  if (key === 'archive') return { label: 'Archive', icon: <Icon name="archive" size={14} className="tab-icon" /> };
  if (key === 'home') return { label: 'Home', icon: <Icon name="home" size={14} className="tab-icon" /> };
  if (key.startsWith('shared:')) return sharedTab(key.slice(7));
  const id = key.slice(6);
  const a = agentById(id, { agents, historyAgents });
  return {
    label: a ? a.name : id.slice(0, 8),
    agent: a,
    icon: <StatusDot agent={a} />,
    // a tab is status and name; which agent runs the chat is in the tooltip (the chat list shows its mark)
    title: a ? `${a.name} — ${STATUS_LABEL[a.status]} · ${AGENT_NAMES[agentKindOf(a)]}\n${shortPath(a.cwd)}` : id,
  };
}

// The screen's name at the start of the tab strip: which Space these tabs belong to. Side by side, each half has its
// own, with a × that leaves the other Space alone on screen. A click folds the Space's chats into its name (a count)
// and back (toggleSpaceFold).
function SpaceChip({ spaceId, gi, pair, tabs }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === (spaceId || s.selectedSpaceId)));
  // Each editor group keeps its active tab when folded. A paired Space can also give up its half.
  const canFold = useApp((s) => pair || s.groups.some((g) => g.tabs.some((key) => key !== g.active)));
  const folded = useApp((s) => canFold && !!space && !!s.folded[space.id]);
  const waits = useApp((s) => !!space && folded && tabsWaiting(s, pair ? s.groups.filter((g) => g.space === space.id) : s.groups));
  if (!space) return null;
  const what = pair ? `fold ${space.title} away: the other Space fills the window` : 'fold its chats into here';
  const name = (
    <>
      <span className="space-chip-mark" />
      <span className="space-chip-name">{space.title}</span>
    </>
  );
  return (
    <div className={cx('space-chip', pair && 'paired', folded && 'folded')} data-space={space.id}>
      {canFold ? (
        <button
          type="button"
          className="space-chip-main"
          aria-expanded={!folded}
          title={`${space.title}: this Space's screen. Its chats open here; other Spaces keep their own.\nClick: ${folded ? 'unfold its chats' : what}.${pair ? '' : '\nDrag another Space from the left bar here, or ${ALT_CLICK} it, to show it beside this one.'}`}
          onClick={() => toggleSpaceFold(space.id)}
        >
          {name}
          {folded && tabs > 0 && <span className={cx('space-chip-count', waits && 'warn')}>{tabs}</span>}
        </button>
      ) : (
        <span className="space-chip-main" title={space.title}>{name}</span>
      )}
      {pair && (
        <button type="button" className="space-chip-close" title={`Close ${space.title}'s side (its tabs stay on its screen)`} aria-label={`Close ${space.title}'s side`} onClick={() => closeSpaceSide(gi)}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}

// Whether a chat open in these groups waits for an answer (the count of folded chats turns amber).
function tabsWaiting(s, groups) {
  return groups.some((g) => g?.tabs.some((k) => k.startsWith('agent:') && agentById(k.slice(6), s)?.status === 'needs_input'));
}

// Side by side with one Space folded: its name, in its colour, at its end of the open Space's tabs. A click unfolds
// it back to two halves.
function FoldedSpace({ peer }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === peer.space));
  const accent = useApp((s) => spaceAccent(s.spaces, peer.space, s.resolvedTheme));
  const waits = useApp((s) => tabsWaiting(s, [s.groups[peer.gi]]));
  if (!space) return null;
  return (
    <div className={cx('space-fold', peer.gi ? 'end' : 'start')} data-space={space.id} style={{ '--space': accent }}>
      <button
        type="button"
        className="space-fold-main"
        aria-expanded="false"
        title={`${space.title}: folded, ${peer.tabs} tab${peer.tabs === 1 ? '' : 's'}${waits ? ', a chat needs input' : ''}. Click to show it beside again.`}
        onClick={() => toggleSpaceFold(space.id)}
      >
        <span className="space-chip-mark" />
        <span className="space-fold-name">{space.title}</span>
        {peer.tabs > 0 && <span className={cx('space-chip-count', waits && 'warn')}>{peer.tabs}</span>}
      </button>
      <button type="button" className="space-chip-close" title={`Close ${space.title}'s side (its tabs stay on its screen)`} aria-label={`Close ${space.title}'s side`} onClick={() => closeSpaceSide(peer.gi)}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

function TabStrip({ gi, group, count, pair, foldedPeer }) {
  const agents = useApp((s) => s.agents);
  const historyAgents = useApp((s) => s.historyAgents);
  const spaceId = useApp((s) => (pair ? group.space : s.selectedSpaceId));
  useApp((s) => s.sharedChats);
  useApp((s) => s.walls); // the Wall's tab counts its chats that need input
  const onWall = useApp((s) => activeTabKey(s) === 'wall'); // ⌘1–9 go to its tiles then, so the tabs show no numbers
  // Alone on screen and folded: only the chat on view keeps its tab; the rest are counted on the Space's name.
  const soloFolded = useApp((s) => !pair && !!s.folded[s.selectedSpaceId]);
  const screenTabCount = useApp((s) => (pair ? group.tabs.length : s.groups.reduce((n, g) => n + g.tabs.length, 0)));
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
    const info = tabInfo(key, agents, historyAgents, spaceId);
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
    if (info.shared) items.push({ separator: true }, ...sharedMenuItems(info.shared, { open: false }));
    openContextMenu(x, y, items);
  };

  return (
    <div className="tabs" role="tablist" ref={stripRef}>
      {foldedPeer?.gi === 0 && <FoldedSpace peer={foldedPeer} />}
      {(gi === 0 || pair) && <SpaceChip spaceId={pair ? group.space : null} gi={gi} pair={pair} tabs={screenTabCount} />}
      <div className="tabs-scroll">
        {group.tabs.map((key, i) => {
          const info = tabInfo(key, agents, historyAgents, spaceId);
          const isActive = key === group.active;
          if (soloFolded && !isActive) return null;
          return (
            <div
              key={key}
              role="tab"
              aria-selected={isActive}
              className={cx('tab', isActive && 'active', proactiveMarked(info.agent) && 'proactive')}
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
              {info.badge && <span className="tab-badge warn">{info.badge}</span>}
              {i < 9 && !onWall && <span className="tab-index">{i + 1}</span>}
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
        {group.active?.startsWith('agent:') && <ShareChip chat={group.active.slice(6)} />}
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
      {foldedPeer?.gi === 1 && <FoldedSpace peer={foldedPeer} />}
    </div>
  );
}

// ---------------------------------------------------------------- agent tab

// wall: a tile of a Wall, among many: it never takes the focus by itself.
export function AgentView({ id, active, mobile, fontSize, wall = false }) {
  const agent = useApp((s) => agentById(id, s));
  const [lookupError, setLookupError] = useState(null);
  useEffect(() => {
    if (agent) return;
    let open = true;
    api.agent(id).then(a => { if (open) rememberHistoryAgent(a); }).catch(e => {
      if (open) setLookupError({ id, message: e.message });
    });
    return () => { open = false; };
  }, [id, agent]);
  if (!agent) {
    return (
      <div className="agent-panel">
        <h2>{lookupError?.id === id ? 'Could not open chat' : 'Opening chat…'}</h2>
        {lookupError?.id === id && <p className="muted">{lookupError.message}</p>}
      </div>
    );
  }
  // A moment of this chat shows over it (the phone's chat screen shows it itself; a wall of chats keeps its tiles
  // clear: there the orb and the row's mark say it).
  const panel = !agent.attachable && agent.status === 'live_elsewhere' ? <LiveElsewherePanel agent={agent} />
    : !agent.attachable ? <DormantPanel agent={agent} takeFocus={!wall || active} /> : <TerminalView agent={agent} active={active} mobile={mobile} fontSize={fontSize} />;
  if (mobile || wall) return panel;
  // over a terminal the card floats (the terminal keeps its size); above a panel it takes its place in the flow
  return (
    <div className={cx('agent-view', proactiveMarked(agent) && 'proactive')}>
      <ExpiryLine agent={agent} />
      {!agent.attachable && <ChatMoment agentId={agent.id} inline />}
      {panel}
      {agent.attachable && <ChatMoment agentId={agent.id} />}
    </div>
  );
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
          <Markdown className="last-prompt" text={agent.lastPrompt} />
        </>
      )}
      {agent.lastReply && (
        <>
          <span>Last reply</span>
          <Markdown className="last-prompt" text={agent.lastReply} />
        </>
      )}
    </div>
  );
}

function LiveElsewherePanel({ agent }) {
  const busy = useApp((s) => !!s.moving[agent.id]);
  const claude = agentKindOf(agent) === 'claude'; // only Claude Code has /bg
  const move = () => takeOverAgent(agent.id, { open: false });
  return (
    <div className="agent-panel">
      <h2>
        <StatusDot state="elsewhere" /> {busy ? `Moving ${agent.name} here…` : `${agent.name} is running in another terminal`}
      </h2>
      <p>
        It is an interactive session{agent.pid ? <> (pid <code>{agent.pid}</code>)</> : null}, so Real cannot attach to it.
      </p>
      <p>
        <b>Move here</b> closes it in that terminal and continues it in Real with the same history. Anything typed there and not
        sent is lost.
        {!claude ? null : (
          <>
            {' '}
            To keep it open there as well, type <code>/bg</code> in that terminal instead: the session moves to the background under
            the same id, and this tab connects as soon as Real sees it.
          </>
        )}
      </p>
      <div className="btn-row">
        <button type="button" className="btn primary" onClick={move} disabled={busy}>
          {busy ? <Spinner size={10} /> : null} Move here
        </button>
        {!claude ? null : (
          <button type="button" className="btn" onClick={() => copy('/bg', 'Copied /bg')}>
            Copy /bg
          </button>
        )}
      </div>
      <AgentFacts agent={agent} />
    </div>
  );
}

function DormantPanel({ agent, takeFocus = true }) {
  const [busy, setBusy] = useState(false);
  const btn = useRef(null);
  useEffect(() => {
    if (takeFocus && !keyboardStays()) btn.current?.focus({ preventScroll: true });
  }, [takeFocus]);
  const resume = async () => {
    setBusy(true);
    await resumeAgent(agent.id);
    setBusy(false);
  };
  return (
    <div className="agent-panel">
      <h2>
        <StatusDot agent={agent} /> {agent.name}{agent.status === 'unknown' ? ': activity unknown' : ' is not running'}
      </h2>
      <p>{agent.status === 'unknown' ? 'The history is available, but Real cannot confirm whether this chat is active in another terminal. Resume checks before opening it here.' : 'The transcript is stored. Resume opens the same chat in Real.'}</p>
      <div className="btn-row">
        <button type="button" ref={btn} className="btn primary" onClick={resume} disabled={busy}>
          {busy ? <Spinner size={10} /> : <Icon name="play" size={12} />} Resume
        </button>
        <button type="button" className="btn" onClick={() => copy(resumeCommand(agent), 'Resume command copied')}>
          Copy resume command
        </button>
      </div>
      <AgentFacts agent={agent} />
    </div>
  );
}

// fontSize: the view's own text size (a Wall's); otherwise the terminal's from Settings.
function TerminalView({ agent, active, mobile, fontSize }) {
  const ref = useRef(null);
  const [session] = useState(() => getSession(agent.id));
  const [, force] = useReducer((x) => x + 1, 0);
  const [busy, setBusy] = useState(false);
  const opts = fontSize ? { fontSize } : {};

  useEffect(() => {
    const el = ref.current;
    const off = session.on(force);
    session.attach(el, opts);
    if (session.status === 'closed') session.reconnect();
    return () => {
      off();
      session.detach(el);
    };
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    session.setViewOptions(ref.current, opts);
  }, [session, fontSize]); // eslint-disable-line react-hooks/exhaustive-deps

  // The same chat on view in another place too (a Wall tile and its tab): the terminal is in one of them at a time.
  const elsewhere = !!ref.current && !!session.container && !session.shownIn(ref.current);
  useEffect(() => {
    if (active && !mobile && !elsewhere && !getState().palette && !keyboardStays()) {
      session.focus(); // at once: after ⌘1–9 or ⌘W the next key can come before any timer, and would be lost
      const t = setTimeout(() => session.focus(), 0); // and after a click, which moves the focus itself
      return () => clearTimeout(t);
    }
    return undefined;
  }, [active, session, mobile, elsewhere]);

  const st = session.status;
  const info = session.info;
  const failedEarly = st === 'closed' && info && info.lived < 1500 && info.code !== 1000;
  const unauthorized = info && (info.code === 4401 || info.code === 1008);
  // The server closes with code 4409 / reason "untrusted" when resuming needs a folder trust first.
  const untrusted = info && info.reason === 'untrusted';
  // ... and with reason "not_signed_in" when the account is signed out.
  const notSignedIn = info && info.reason === 'not_signed_in';
  const needsUpdate = info?.reason === 'codex_update_required';
  const agentName = AGENT_SHORT[agentKindOf(agent)];

  return (
    <div className="term-wrap">
      <div className="term-container" ref={ref} />
      {elsewhere && (
        <div className="term-elsewhere">
          <span>{agent.name} is on view in another place: its tab or a Wall.</span>
          <button type="button" className="btn small" onClick={() => session.attach(ref.current, opts)}>
            Show Here
          </button>
        </div>
      )}
      {st === 'connecting' && (
        <div className="term-status">
          <Spinner size={10} /> Attaching to {agent.name}…
        </div>
      )}
      {st === 'closed' && (
        <div className="term-overlay">
          <div className="term-overlay-box">
            <b>{failedEarly && !session.waits() ? `Could not attach to ${agent.name}` : `Detached from ${agent.name}`}</b>
            <p className="muted small">
              {session.waits()
                ? 'Real’s server does not answer. The chat connects again by itself when it is back; what you type now is sent then.'
                : unauthorized
                ? 'The server rejected the token. Open the pairing URL again.'
                : untrusted
                  ? 'Claude has not trusted this folder yet. The terminal above shows the details.'
                  : needsUpdate
                    ? 'This chat needs a newer version of Codex. Resume to review the update.'
                  : info?.reason === 'not_installed'
                    ? `${AGENT_NAMES[agent.agentKind || 'claude']} is not installed. The terminal above says how to install it.`
                  : info?.reason === 'permissions_not_accepted'
                    ? 'Claude Code asks you to accept one thing first. The terminal above says what to run.'
                  : notSignedIn
                    ? `This ${agentName} account is not signed in. Sign in, then Real attaches again.`
                    : info?.reason === 'session exited'
                      ? `${agentName} exited. Reconnect to resume the chat.`
                      : agentKindOf(agent) !== 'claude'
                        ? info?.reason || 'Reconnect to resume the chat.'
                      : info?.reason || (failedEarly ? 'The attach process exited right away.' : 'The attach process ended. The agent itself keeps running unless it was stopped.')}
            </p>
            <div className="btn-row">
              {notSignedIn && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => openSignIn(agent.spaceId, agentKindOf(agent) === 'claude' ? undefined : agent.account || agent.agentKind, { resolve: (ok) => ok && session.reconnect() })}
                >
                  Sign in…
                </button>
              )}
              {!needsUpdate && <button type="button" className={cx('btn', !notSignedIn && 'primary')} onClick={() => session.reconnect()}>
                Reconnect
              </button>}
              {(needsUpdate || untrusted || agent.status === 'failed' || agent.status === 'dormant') && (
                <button
                  type="button"
                  className={cx('btn', needsUpdate && 'primary')}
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
