import { MessagePreview } from './Markdown.jsx';
import { messagePreview } from '../markdown.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { openShared, sharedMenuItems } from '../share.js';
import { sharedDot } from './Share.jsx';
import {
  useApp, getState, setState, openAgent, openNewForm, toggleCollapsed, openContextMenu,
  activeTabKey, setSidebarWidth, inboxItems, reminderNotes, setRemote, loadRemote, refresh,
  errorToast, toast, openMapAt, openAccountDialog, accountNameOf, realSpaces, openNewSpace, openNewProject, closeNewProject,
  openWindowForm, closeWindowForm,
  createProject, openRenameSpace, removeSpace, loadRelay, setRelayOn, branchedFrom, assignProject, projectSortMenu, openNote,
  machineFor, machineLine, proactiveMarked,
} from '../state.js';
import { api, RELAY_MODE } from '../api.js';
import {
  store, relTime, fuzzyScore, cx, STATUS_LABEL, shortPath, MOD, runsInOf, projectSourceOf, rootLabel, runsInLabel,
  projectTitle, spaceAccent, hasWindows, windowsOpen, windowsSummary, savedAgoText, agentOtherAccount, stateOf, isOpenState,
  AGENT_DND, AGENT_SHORT, agentKindOf, sortChats, splitOlder, sortProjects, hostCaps, windowsByDesktop, windowsNeed, windowsEditable,
} from '../lib.js';
import { enterSpace, closeSpace, saveSpace, isBusyOp, isApp, showSpaceWindow, removeFromSpace, showNeedYou, editWindows, addFolderWindow } from '../app.js';
import { agentMenuItems, projectMenuItems, spaceMenuItems, copy } from '../menus.js';
import { dragAgent, endDrag, takesChat, dropChat } from './drag.js';
import { StatusDot, useNow, Spinner, IconButton, Kbd } from './common.jsx';
import { useFocusReturn } from '../focus.js';
import NewAgentForm from './NewAgentForm.jsx';
import { MomentMark } from './Proactive.jsx';
import { AccountChip, ChatAgentMark } from './Accounts.jsx';
import { openArchive } from '../tidy.js';
import { StartPanel } from './SpaceDialog.jsx';
import { noteMenuItems, placeParts, summaryOf, whenLabel } from './Journal.jsx';

// A project row says what runs in it, folded or not: need input (yellow badge), working (blue), open (green), then
// how many chats it has. The tooltip spells it out.
function projectStateSummary(r) {
  const parts = [
    r.needs && `${r.needs} need${r.needs === 1 ? 's' : ''} input`,
    r.working && `${r.working} working`,
    r.open && `${r.open} open`,
  ].filter(Boolean);
  return r.count ? [...parts, `${r.count} chat${r.count === 1 ? '' : 's'}`].join(' · ') : '';
}

export default function Sidebar() {
  const view = useApp((s) => s.sidebarView);
  const width = useApp((s) => s.sidebarWidth);
  return (
    <aside className="sidebar" style={{ width }}>
      {view === 'space' && <SpaceView />}
      {view === 'inbox' && <InboxView />}
      {view === 'remote' && <RemoteView />}
      <Sash />
    </aside>
  );
}

function Sash() {
  const onPointerDown = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = getState().sidebarWidth;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing-col');
    const move = (ev) => setSidebarWidth(startW + ev.clientX - startX);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing-col');
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return <div className="sash sash-v" onPointerDown={onPointerDown} onDoubleClick={() => setSidebarWidth(290)} />;
}

function matches(a, f) {
  if (!f) return true;
  return (
    fuzzyScore(f, a.name) >= 0 ||
    (a.projectId || '').toLowerCase().includes(f) ||
    (a.lastPrompt || '').toLowerCase().includes(f)
  );
}

const byRecent = (x, y) => (y.lastActive || 0) - (x.lastActive || 0);

// Small house mark on chats that run in the Space root but belong to a project.
export function RootMark({ agent, space }) {
  const src = projectSourceOf(agent);
  const proj = projectTitle(space, agent.projectId);
  const why =
    src === 'inferred'
      ? `Assigned to ${proj} automatically from files it touched`
      : src === 'manual'
        ? `Moved to ${proj} by you`
        : `Belongs to ${proj}`;
  return (
    <span className={cx('root-mark', src === 'inferred' && 'inferred')} title={`Runs in ${rootLabel(space)} (the Space root)\n${why}`}>
      <Icon name="home" size={11} />
    </span>
  );
}

// The project a sidebar row takes a dropped chat into: a project header, General's header, a chat's project.
// undefined: not a drop target.
function dropProject(r) {
  if (r.type === 'project') return r.project.id;
  if (r.type === 'section') return r.key.endsWith(':chats') ? null : undefined;
  if (r.type === 'agent' && !r.agent.archived) return r.agent.projectId || null;
  return undefined;
}

function agentTooltip(a, space) {
  const where = runsInLabel(a, space);
  const src = projectSourceOf(a);
  const proj = a.projectId ? ` · ${projectTitle(space, a.projectId)}${src === 'inferred' ? ' (automatic)' : src === 'manual' ? ' (moved by you)' : ''}` : '';
  const other = agentOtherAccount(a, space);
  const acct = other ? `\nRuns on account ${accountNameOf(other)}` : '';
  const kind = agentKindOf(a) === 'claude' ? '' : ` · ${AGENT_SHORT[a.agentKind]}`;
  const branch = a.branchOf ? `\n${branchedFrom(a)}` : '';
  return `${a.name} — ${STATUS_LABEL[a.status] || a.status}${kind}${branch}\nRuns in ${where}${proj}${acct}${a.lastPrompt ? `\n${messagePreview(a.lastPrompt, { plain: true })}` : ''}`;
}

// A chat other people see (share.js).
function ShareMark({ share }) {
  return share ? <Icon name="people" size={13} className="share-mark" title={`Shown to ${share.people.join(', ') || 'an invitation'}`} /> : null;
}

function SpaceView() {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.selectedSpaceId) || null);
  const agents = useApp((s) => s.agents);
  const shared = useApp((s) => s.sharedChats);
  const shares = useApp((s) => s.shares);
  const collapsed = useApp((s) => s.collapsed);
  const projectSort = useApp((s) => s.projectSort.sidebar);
  const mc = useApp((s) => machineFor(space, s));
  // While the pointer is over the list (and a second after), projects keep their places: a project does not move
  // away from under the mouse when another one gets a new chat.
  const [held, setHeld] = useState(false);
  const heldOrder = useRef({ sort: null, ids: [] });
  const release = useRef(null);
  const newForm = useApp((s) => s.newForm);
  const projectForm = useApp((s) => s.projectForm);
  const windowForm = useApp((s) => s.windowForm);
  const hasSpaces = useApp((s) => realSpaces(s).length > 0);
  const activeKey = useApp(activeTabKey);
  const accent = useApp((s) => spaceAccent(s.spaces, s.selectedSpaceId, s.resolvedTheme));
  const [filter, setFilter] = useState('');
  const [cursor, setCursor] = useState(null);
  const [dropOn, setDropOn] = useState(null); // the row a dragged chat would move into (Move to Project)
  const op = useApp((s) => (space ? s.spaceOps[space.id] : null));
  const [expanded, setExpanded] = useState(() => store.get('expanded', {})); // project key -> show all chats (kept)
  const rowRefs = useRef(new Map());
  const treeRef = useRef(null);
  const filterRef = useRef(null);
  const pointerFocus = useRef(false);
  const now = useNow();

  const rows = useMemo(() => {
    if (!space) return [];
    const sid = space.id;
    const f = filter.trim().toLowerCase();
    const mine = agents.filter((a) => a.spaceId === sid);
    const isCol = (key, dflt = false) => (f ? false : collapsed[key] ?? dflt);
    const out = [];
    // Chats in no Space (Other): the way to give their folder a Space
    if (space.virtual && !f) out.push({ key: 'add:space', type: 'add', act: 'space', depth: 0, label: 'New Space…', hint: 'give these folders a Space' });
    // New Chat and New Project show their field whatever the filter says: it has the keyboard
    const formIn = (projectId) => newForm && newForm.spaceId === sid && (newForm.projectId || null) === projectId;
    const formRow = (projectId) => (formIn(projectId) ? [{ key: `form`, type: 'form' }] : []);
    const live = mine.filter((a) => !a.archived);
    const chats = live;

    // A project's (or General's) chats: pinned at the top, then the most recent; asleep ones older than 2 days
    // behind "Show N older" (kept open per project), all of them while filtering.
    const chatRows = (list, key, depth, extra) => {
      const { shown, older } = f ? { shown: list, older: [] } : splitOlder(list, Date.now());
      const all = expanded[key];
      const rows = (all ? list : shown).map((a) => ({ key: `a:${a.id}`, type: 'agent', agent: a, depth, ...extra }));
      if (older.length) rows.push({ key: `more:${key}`, type: 'more', depth, projectKey: key, hidden: all ? 0 : older.length, older: all ? [] : older.map((a) => a.id) });
      return rows;
    };

    // Windows: what the Space brings back, by desktop (saved by Real.app; not while filtering chats)
    const desks = f || !hasWindows(space) ? [] : windowsByDesktop(space);
    const editable = !f && windowsEditable(space);
    if (desks.length || editable) {
      const kWin = `sec:${sid}:windows`;
      const total = desks.reduce((n, d) => n + d.items.length, 0);
      const here = windowsOpen(space) ? space.windows.here : null;
      out.push({ key: kWin, type: 'section', label: 'Windows', count: total, collapsed: isCol(kWin), windows: true, add: editable ? 'window' : null });
      if (!isCol(kWin)) {
        const form = editable && windowForm && windowForm.spaceId === sid ? windowForm : null;
        const formRow = (depth) => ({ key: `wform:${form.nonce}`, type: 'wform', form, depth });
        if (!desks.length) out.push(form ? formRow(1) : { key: `${kWin}:empty`, type: 'empty', text: 'No saved windows' });
        for (const d of desks) {
          const kDesk = `desk:${sid}:${d.n}`;
          const many = desks.length > 1;
          if (many) out.push({ key: kDesk, type: 'desk', n: d.n, count: d.items.length, here: here === d.n, depth: 1, collapsed: isCol(kDesk) });
          if (many && isCol(kDesk)) continue;
          const depth = many ? 2 : 1;
          d.items.forEach((w, i) => {
            const key = `win:${sid}:${w.key || `${d.n}:${w.wid || i}:${w.title}`}`;
            const adding = form?.kind === 'tab' && form.key === w.key;
            const folded = w.tabs?.length ? isCol(key, true) && !adding : undefined; // a Chrome window opens into its tabs
            out.push({ key, type: 'win', item: w, n: d.n, depth, collapsed: folded });
            if (folded === false) w.tabs.forEach((t, j) => out.push({ key: `${key}:${j}`, type: 'tab', item: w, tab: t, at: j, n: d.n, depth: depth + 1 }));
            if (adding) out.push(formRow(depth + 1));
          });
          if (form && form.kind !== 'tab' && form.desktop === d.n) out.push(formRow(depth));
        }
      }
    }

    // Projects: every chat that belongs to the project, wherever it runs
    const projects = [...space.projects];
    const known = new Set(projects.map((p) => p.id));
    for (const a of mine) {
      if (a.projectId && !known.has(a.projectId)) {
        known.add(a.projectId);
        projects.push({ id: a.projectId, title: a.projectId, path: `${space.root}/${a.projectId}`, agentCount: 0, lastActive: null });
      }
    }
    const projRows = [];
    const withAgents = [];
    const empty = [];
    for (const p of projects) {
      const all = chats.filter((a) => a.projectId === p.id);
      const list = sortChats(all.filter((a) => matches(a, f)));
      const nameHit = f && (p.title.toLowerCase().includes(f) || p.id.toLowerCase().includes(f));
      if (f && !list.length && !nameHit && !formIn(p.id)) continue;
      (all.length ? withAgents : empty).push({ p, list, all });
    }
    // in the order of the ↑↓ menu by Projects (Name unless changed on this device), the empty ones after them A–Z
    let ordered = sortProjects([...withAgents, ...empty].map((x) => ({ ...x, title: x.p.title, items: x.all })), projectSort);
    // a new choice in the ↑↓ menu applies at once
    if (held && heldOrder.current.sort === projectSort && heldOrder.current.ids.length) {
      const at = (x) => heldOrder.current.ids.indexOf(x.p.id);
      ordered = ordered.map((x, i) => ({ x, i })).sort((a, b) => (at(a.x) < 0 ? 1e6 + a.i : at(a.x)) - (at(b.x) < 0 ? 1e6 + b.i : at(b.x))).map(({ x }) => x);
    }
    heldOrder.current = { sort: projectSort, ids: ordered.map((x) => x.p.id) };
    for (const { p, list } of ordered) {
      const key = `p:${sid}/${p.id}`;
      const c = isCol(key, list.length === 0);
      const needs = list.filter((a) => a.status === 'needs_input').length;
      const working = list.filter((a) => a.status === 'working').length;
      const open = list.filter((a) => isOpenState(stateOf(a))).length;
      projRows.push({ key, type: 'project', project: p, depth: 1, count: list.length, needs, working, open, collapsed: c });
      if (!c) {
        const form = formRow(p.id);
        projRows.push(...form);
        if (!list.length && !f && !form.length)
          projRows.push({ key: `add:${key}`, type: 'add', act: 'chat', projectId: p.id, depth: 2, label: 'New chat', hint: `in ${p.title}` });
        projRows.push(...chatRows(list, key, 2, { inProject: true }));
      }
    }
    // Other people's chats, first (share.js): they are no chats of this Real, so they have rows of their own.
    const theirs = shared.filter((v) => v.spaceId === sid && (!f || v.title.toLowerCase().includes(f) || v.owner.toLowerCase().includes(f)));
    const kShared = `shared:${sid}`;
    if (theirs.length) projRows.unshift({ key: kShared, type: 'shared-head', collapsed: isCol(kShared) }, ...(isCol(kShared) ? [] : theirs.map((v) => ({ key: `s:${v.id}`, type: 'shared', chat: v, depth: 2 }))));
    const kProj = `sec:${sid}:projects`;
    const pForm = projectForm && projectForm.spaceId === sid && space.root;
    if (!space.virtual && (!f || projRows.length || pForm)) {
      out.push({ key: kProj, type: 'section', label: 'Projects', count: withAgents.length, collapsed: isCol(kProj) && !pForm, legend: true, sort: true, add: space.root ? 'project' : null });
      if (!isCol(kProj) || pForm) {
        if (pForm) out.push({ key: `pform:${projectForm.nonce}`, type: 'pform' });
        out.push(...projRows);
        if (!projects.length && !f && !pForm)
          out.push({ key: 'add:project', type: 'add', act: 'project', depth: 1, label: 'New project', hint: `a folder in ${rootLabel(space)}: one per product or repository` });
      }
    }

    // General: Space-root chats that are not about one project
    const general = sortChats(chats.filter((a) => !a.projectId && matches(a, f)));
    const kGen = `sec:${sid}:chats`;
    if (!f || general.length || formIn(null)) {
      out.push({ key: kGen, type: 'section', label: 'General', count: general.length, collapsed: isCol(kGen), add: space.virtual ? null : 'chat' });
      if (!isCol(kGen)) {
        out.push(...formRow(null));
        out.push(...chatRows(general, kGen, 1));
        if (!general.length && !space.virtual && !(newForm && newForm.spaceId === sid && !newForm.projectId))
          out.push({ key: 'add:chat', type: 'add', act: 'chat', projectId: null, depth: 1, label: 'New chat', hint: `in ${rootLabel(space)}, not about one project` });
      }
    }

    // Archived
    const archived = mine.filter((a) => a.archived && matches(a, f)).sort(byRecent);
    const kArch = `sec:${sid}:archived`;
    if (archived.length) {
      out.push({ key: kArch, type: 'section', label: 'Archived', archive: true, count: archived.length, collapsed: isCol(kArch, true) });
      if (!isCol(kArch, true)) archived.forEach((a) => out.push({ key: `a:${a.id}`, type: 'agent', agent: a, depth: 1 }));
    }
    for (const row of out) {
      if (row.agent) row.title = agentTooltip(row.agent, space);
    }
    return out;
  }, [space, agents, shared, collapsed, newForm, projectForm, windowForm, filter, expanded, projectSort, held]);

  const navRows = rows.filter((r) => r.type !== 'form' && r.type !== 'empty' && r.type !== 'pform');

  useEffect(() => {
    if (!cursor) return;
    const el = rowRefs.current.get(cursor);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!space || (!hasSpaces && !space.virtual)) return <StartPanel />;

  const winOpen = (w) => w.open ?? !!windowsOpen(space);
  const activate = (r, e) => {
    setCursor(r.key);
    if (r.type === 'shared') openShared(r.chat.id);
    else if (r.type === 'shared-head') toggleCollapsed(r.key, !r.collapsed);
    else if (r.type === 'agent') {
      openAgent(r.agent.id, { side: e && (e.altKey || e.metaKey) });
    } else if (r.type === 'project') {
      setState({ lastProject: { spaceId: space.id, projectId: r.project.id } });
      toggleCollapsed(r.key, !r.collapsed);
    } else if (r.type === 'section' || r.type === 'desk') {
      toggleCollapsed(r.key, !r.collapsed);
    } else if (r.type === 'win') {
      if (isApp() && winOpen(r.item) && r.item.wid) showSpaceWindow(space.id, r.n, r.item.wid);
      else if (r.collapsed !== undefined) toggleCollapsed(r.key, !r.collapsed);
    } else if (r.type === 'add') {
      if (r.act === 'space') openNewSpace();
      else if (r.act === 'project') openNewProject(space.id);
      else add(r.projectId);
    } else if (r.type === 'more') {
      setExpanded((x) => {
        const next = { ...x, [r.projectKey]: !x[r.projectKey] };
        if (!next[r.projectKey]) delete next[r.projectKey];
        store.set('expanded', next);
        return next;
      });
    }
  };

  // Drop props for a row: the same rule as Move to Project… (a chat run inside a project folder stays in that
  // project), within this Space, and not into the project it is in already. A row that cannot take it does not light up.
  const dropProps = (r) => {
    const target = dropProject(r);
    if (target === undefined) return {};
    const takes = (e) => takesChat(e, space.id, target);
    return {
      onDragOver: (e) => {
        if (!takes(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dropOn !== r.key) setDropOn(r.key);
      },
      onDragLeave: () => setDropOn((k) => (k === r.key ? null : k)),
      onDrop: (e) => {
        setDropOn(null);
        if (takes(e)) dropChat(e, target);
      },
    };
  };

  const showMenu = (r, x, y) => {
    setCursor(r.key);
    if (r.type === 'shared') openContextMenu(x, y, sharedMenuItems(r.chat));
    if (r.type === 'win' || r.type === 'desk' || r.type === 'tab') {
      return openContextMenu(x, y, windowMenuItems(space, r, windowsEditable(space)));
    }
    if (r.type === 'agent') openContextMenu(x, y, agentMenuItems(r.agent));
    else if (r.type === 'project') {
      setState({ lastProject: { spaceId: space.id, projectId: r.project.id } });
      openContextMenu(x, y, projectMenuItems(space, r.project, r.key, r.collapsed));
    }
  };

  const add = (projectId = null) => openNewForm({ spaceId: space.id, projectId });

  const withWindows = hasWindows(space);
  const busy = isBusyOp(op);
  const spaceMenu = (x, y) => openContextMenu(x, y, spaceMenuItems(space));

  const depthOf = (r) => (r.type === 'section' ? 0 : r.type === 'project' || r.type === 'shared-head' ? 1 : r.depth);
  const winTip = (r) =>
    [`${r.item.title}${r.item.detail ? ` · ${r.item.detail}` : ''}`, windowsByDesktop(space).length > 1 && `Desktop ${r.n}`,
      winOpen(r.item) ? isApp() && 'Click to show it. Right-click for more.' : 'Not open: Enter opens it.']
      .filter(Boolean).join('\n');

  const onTreeKey = (e) => {
    // The New chat form sits inside the tree: its keys are its own (typing, Space, Enter, arrows).
    const t = e.target;
    if (t.closest?.('.new-form') || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (!navRows.length) return;
    let i = navRows.findIndex((r) => r.key === cursor);
    const cur = navRows[i];
    const go = (j) => {
      e.preventDefault();
      setCursor(navRows[Math.max(0, Math.min(navRows.length - 1, j))].key);
    };
    switch (e.key) {
      case 'ArrowDown':
        return go(i < 0 ? 0 : i + 1);
      case 'ArrowUp':
        return go(i < 0 ? 0 : i - 1);
      case 'Home':
        return go(0);
      case 'End':
        return go(navRows.length - 1);
      case 'Enter':
      case ' ':
        if (cur) {
          e.preventDefault();
          activate(cur, e);
        }
        return;
      case 'ArrowRight':
        if (cur && cur.collapsed) {
          e.preventDefault();
          toggleCollapsed(cur.key, false);
        } else go(i + 1);
        return;
      case 'ArrowLeft':
        if (cur && cur.collapsed === false) {
          e.preventDefault();
          toggleCollapsed(cur.key, true);
        } else if (cur) {
          // jump to parent row
          const depth = depthOf(cur);
          for (let j = i - 1; j >= 0; j--) {
            if (depthOf(navRows[j]) < depth) {
              e.preventDefault();
              setCursor(navRows[j].key);
              break;
            }
          }
        }
        return;
      case 'ContextMenu':
      case 'F10':
        if (cur && (e.key === 'ContextMenu' || e.shiftKey)) {
          e.preventDefault();
          const el = rowRefs.current.get(cur.key);
          const rect = el ? el.getBoundingClientRect() : { left: 40, bottom: 100 };
          showMenu(cur, rect.left + 24, rect.bottom);
        }
        return;
      default:
        if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && /\S/.test(e.key)) {
          // type-to-filter, VS Code style
          filterRef.current?.focus();
        }
    }
  };

  return (
    <div className="space-view">
      <div
        className="pane-header"
        onContextMenu={(e) => {
          e.preventDefault();
          spaceMenu(e.clientX, e.clientY);
        }}
      >
        <span className="pane-title" title={space.root}>
          <span className="space-accent" style={{ background: accent }} />
          <span className="pane-title-text">{space.title}</span>
          {mc && <span className={cx('pane-title-machine', mc.status !== 'online' && 'offline')} title={`On ${mc.name}, another computer in this Real`}>{machineLine(mc)}</span>}
          {busy && (
            <span className="pane-title-busy" title={op.phase === 'entering' ? 'Entering…' : 'Closing…'}>
              <Spinner size={10} />
            </span>
          )}
        </span>
        <div className="pane-actions">
          <IconButton icon={<Icon name="refresh" />} title="Refresh" onClick={() => refresh().catch((e) => errorToast(e))} />
          <IconButton
            className="space-menu-btn"
            icon={<Icon name="more" />}
            title="More: new chat or project, windows, accounts, map"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              spaceMenu(r.left, r.bottom + 2);
            }}
          />
        </div>
      </div>
      {(withWindows || space.account) && (
        <div className="space-meta">
          {withWindows ? <SpaceWindows space={space} op={op} /> : <AccountChip space={space} />}
        </div>
      )}
      <div className="filter-box">
        <Icon name="search" size={13} />
        <input
          ref={filterRef}
          className="input bare"
          placeholder="Filter chats"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              if (filter) setFilter('');
              else treeRef.current?.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
              e.preventDefault();
              treeRef.current?.focus();
              const firstAgent = navRows.find((r) => r.type === 'agent');
              if (firstAgent) {
                setCursor(firstAgent.key);
                if (e.key === 'Enter') activate(firstAgent);
              }
            }
          }}
          spellCheck={false}
        />
        {filter && <IconButton icon={<Icon name="close" size={12} />} title="Clear filter" onClick={() => setFilter('')} />}
      </div>
      <div
        className="tree"
        role="tree"
        tabIndex={0}
        ref={treeRef}
        onPointerEnter={() => {
          clearTimeout(release.current);
          setHeld(true);
        }}
        onPointerLeave={() => {
          clearTimeout(release.current);
          release.current = setTimeout(() => setHeld(false), 1000);
        }}
        onKeyDown={onTreeKey}
        // Focus from the keyboard (Tab) puts the cursor on the first row. A click or right-click further down must
        // not: the list would scroll to the top under the pointer before the click lands.
        onPointerDown={() => { pointerFocus.current = true; }}
        onPointerUp={() => { pointerFocus.current = false; }}
        onFocus={(e) => e.target === e.currentTarget && !pointerFocus.current && !cursor && navRows[0] && setCursor(navRows[0].key)}>
        {rows.map((r) => {
          if (r.type === 'form') return <NewAgentForm key={`form-${newForm.nonce}`} form={newForm} space={space} />;
          if (r.type === 'pform') return <NewProjectRow key={r.key} space={space} />;
          if (r.type === 'wform') return <WindowFormRow key={r.key} space={space} form={r.form} depth={r.depth} />;
          if (r.type === 'empty')
            return (
              <div key={r.key} className="row row-empty" style={{ paddingLeft: 28 }}>
                {r.text}
              </div>
            );
          const isCursor = cursor === r.key;
          const ref = (el) => (el ? rowRefs.current.set(r.key, el) : rowRefs.current.delete(r.key));
          if (r.type === 'add')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                className={cx('row row-add', `add-${r.act}`, isCursor && 'cursor')}
                style={{ paddingLeft: r.depth ? 10 + r.depth * 10 : 8 }}
                onClick={(e) => activate(r, e)}
              >
                <Icon name="plus" size={12} className="row-add-icon" />
                <span className="row-label">
                  {r.label}
                  {r.hint && <span className="row-sub"> {r.hint}</span>}
                </span>
              </div>
            );
          if (r.type === 'section')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                aria-expanded={!r.collapsed}
                className={cx('row row-section', isCursor && 'cursor', dropOn === r.key && 'chat-drop')}
                onClick={(e) => activate(r, e)}
                {...dropProps(r)}
                title={
                  r.legend
                    ? `Every chat that belongs to a project, wherever it runs.\nThe house mark means it runs in ${rootLabel(space)} (the Space root); no mark means it runs inside the project folder.`
                    : r.windows
                      ? `The Chrome, VS Code, Cursor and Finder windows on the desktops of ${space.title}, as last saved.\nClose saves and closes them; Enter brings them back, each on its desktop.`
                      : undefined
                }
              >
                <Icon name={r.collapsed ? 'chevronRight' : 'chevronDown'} size={12} className="chev" />
                <span className="row-label">{r.label}</span>
                {r.collapsed && r.count > 0 && <span className="count">{r.count}</span>}
                {r.sort && (
                  <IconButton
                    className="row-action project-sort"
                    icon={<Icon name="sort" size={13} />}
                    title="Sort Projects"
                    onClick={(e) => {
                      e.stopPropagation();
                      const b = e.currentTarget.getBoundingClientRect();
                      openContextMenu(b.left, b.bottom + 2, projectSortMenu('sidebar'));
                    }}
                  />
                )}
                {r.archive && (
                  <IconButton
                    className="row-action"
                    icon={<Icon name="archive" size={13} />}
                    title="Open Archive: find, bring back or delete"
                    onClick={(e) => {
                      e.stopPropagation();
                      openArchive();
                    }}
                  />
                )}
                {r.add && (
                  <IconButton
                    className="row-action"
                    icon={<Icon name="plus" size={13} />}
                    title={r.add === 'window' ? 'Add a window, a web page or a desktop for Enter to open' : r.add === 'project' ? `New project: a folder in ${rootLabel(space)}, one per product or repository. A repository's copies (clone, worktrees) go inside it.` : `New General chat in ${rootLabel(space)}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (r.add === 'window') {
                        const b = e.currentTarget.getBoundingClientRect();
                        const last = windowsByDesktop(space).length || 1;
                        openContextMenu(b.left, b.bottom + 2, [...addWindowItems(space, last), { separator: true }, { label: 'Desktop', run: () => editWindows(space.id, { op: 'add-desktop' }) }]);
                      } else if (r.add === 'project') openNewProject(space.id);
                      else add();
                    }}
                  />
                )}
              </div>
            );
          if (r.type === 'desk')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                aria-expanded={!r.collapsed}
                className={cx('row row-desk', isCursor && 'cursor')}
                style={{ paddingLeft: 16 }}
                onClick={(e) => activate(r, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenu(r, e.clientX, e.clientY);
                }}
                title={r.here ? `Desktop ${r.n} of ${space.title}: you are on it` : `Desktop ${r.n} of ${space.title}`}
              >
                <Icon name={r.collapsed ? 'chevronRight' : 'chevronDown'} size={12} className="chev" />
                <span className="row-label">Desktop {r.n}</span>
                {r.here && (
                  <span className="desk-here">
                    <span className="desk-here-dot" style={{ background: accent }} />
                    here
                  </span>
                )}
                <span className="count">{r.count}</span>
              </div>
            );
          if (r.type === 'win')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                aria-expanded={r.collapsed === undefined ? undefined : !r.collapsed}
                className={cx('row row-win', isCursor && 'cursor', !winOpen(r.item) && 'dim')}
                style={{ paddingLeft: 10 + r.depth * 12 }}
                onClick={(e) => activate(r, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenu(r, e.clientX, e.clientY);
                }}
                title={winTip(r)}
              >
                {r.collapsed !== undefined && (
                  <span
                    className="win-chev"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCollapsed(r.key, !r.collapsed);
                    }}
                  >
                    <Icon name={r.collapsed ? 'chevronRight' : 'chevronDown'} size={12} className="chev" />
                  </span>
                )}
                <Icon name={WINDOW_ICONS[r.item.kind] || 'windowOpen'} size={13} className="win-icon" />
                <span className="row-label">{r.item.title}</span>
                {r.item.detail && <span className="win-detail">{r.item.detail}</span>}
              </div>
            );
          if (r.type === 'tab')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                className={cx('row row-tab', isCursor && 'cursor', !winOpen(r.item) && 'dim')}
                style={{ paddingLeft: 10 + r.depth * 12 }}
                onClick={() => setCursor(r.key)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenu(r, e.clientX, e.clientY);
                }}
                title={[r.tab.title, r.tab.url].filter(Boolean).join('\n')}
              >
                <span className="row-label">{r.tab.title || r.tab.url.replace(/^https?:\/\//, '')}</span>
              </div>
            );
          if (r.type === 'more')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                className={cx('row row-more', isCursor && 'cursor')}
                data-older={r.older.join(' ')}
                style={{ paddingLeft: 24 + r.depth * 10 }}
                onClick={(e) => activate(r, e)}
              >
                <span className="row-label">{r.hidden ? `Show ${r.hidden} older` : 'Show fewer'}</span>
              </div>
            );
          if (r.type === 'shared-head')
            return (
              <div key={r.key} ref={ref} role="treeitem" aria-expanded={!r.collapsed} className={cx('row row-project row-shared-head', isCursor && 'cursor')} style={{ paddingLeft: 16 }} onClick={(e) => activate(r, e)}>
                <Icon name={r.collapsed ? 'chevronRight' : 'chevronDown'} size={12} className="chev" />
                <span className="row-label">Shared with me</span>
              </div>
            );
          if (r.type === 'shared')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                data-shared={r.chat.id}
                className={cx('row row-agent row-shared', isCursor && 'cursor', activeKey === `shared:${r.chat.id}` && 'active')}
                style={{ paddingLeft: 30 }}
                title={`${r.chat.title}: ${r.chat.owner}’s chat, shown to you live`}
                onClick={(e) => activate(r, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenu(r, e.clientX, e.clientY);
                }}
              >
                <StatusDot state={sharedDot(r.chat)} />
                <span className="row-label">
                  {r.chat.title} <span className="row-sub">· {r.chat.owner}</span>
                </span>
              </div>
            );
          if (r.type === 'project')
            return (
              <div
                key={r.key}
                ref={ref}
                role="treeitem"
                aria-expanded={!r.collapsed}
                data-project={r.project.id}
                className={cx('row row-project', isCursor && 'cursor', !r.count && 'dim', dropOn === r.key && 'chat-drop')}
                style={{ paddingLeft: 6 + r.depth * 10 }}
                onClick={(e) => activate(r, e)}
                {...dropProps(r)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenu(r, e.clientX, e.clientY);
                }}
                title={[shortPath(r.project.path), projectStateSummary(r)].filter(Boolean).join('\n')}
              >
                <Icon name={r.collapsed ? 'chevronRight' : 'chevronDown'} size={12} className="chev" />
                <span className="row-label">{r.project.title}</span>
                {r.needs > 0 && <span className="count warn">{r.needs}</span>}
                {r.working > 0 && <span className="pc pc-working"><span className="dot dot-working mini" />{r.working}</span>}
                {r.open > 0 && <span className="pc pc-open"><span className="dot dot-open mini" />{r.open}</span>}
                {r.count > 0 && <span className="count">{r.count}</span>}
                <IconButton
                  className="row-action"
                  icon={<Icon name="plus" size={13} />}
                  title={`New chat in ${r.project.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    add(r.project.id);
                  }}
                />
              </div>
            );
          const a = r.agent;
          const rootRun = r.inProject && runsInOf(a) === 'root';
          return (
            <div
              key={r.key}
              ref={ref}
              role="treeitem"
              data-agent={a.id}
              className={cx('row row-agent', isCursor && 'cursor', activeKey === `agent:${a.id}` && 'active', a.archived && 'dim', rootRun && 'root-run', dropOn === r.key && 'chat-drop', proactiveMarked(a) && 'proactive')}
              style={{ paddingLeft: 10 + r.depth * 10 }}
              onClick={(e) => activate(r, e)}
              onContextMenu={(e) => {
                e.preventDefault();
                showMenu(r, e.clientX, e.clientY);
              }}
              title={r.title}
              draggable
              onDragStart={(e) => dragAgent(e, a)}
              onDragEnd={() => {
                endDrag();
                setDropOn(null);
              }}
              {...dropProps(r)}
            >
              <StatusDot agent={a} />
              {a.branchOf && <Icon name="branch" size={11} className="branch-mark" title={branchedFrom(a)} />}
              <span className="row-label">
                {a.name}
              </span>
              <MomentMark agentId={a.id} />
              <ShareMark share={shares.find((x) => x.chat === a.id)} />
              {rootRun && <RootMark agent={a} space={space} />}
              {a.pinned && <Icon name="pin" size={11} className="pin" />}
              <ChatAgentMark agent={a} />
              <span className="row-time">{relTime(a.lastActive, now)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// New Project: a name field at the top of Projects, VS Code's New Folder. Enter creates the folder in the Space
// root, Esc (or leaving it empty) cancels.
function NewProjectRow({ space }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  useFocusReturn(inputRef);
  useEffect(() => inputRef.current?.focus(), []);
  const submit = async () => {
    const n = name.trim();
    if (!n) return closeNewProject();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await createProject(space.id, n);
    } catch (e) {
      setError(e?.message || String(e));
      setBusy(false);
      inputRef.current?.select();
    }
  };
  return (
    <div className="new-project" onKeyDown={(e) => e.stopPropagation()}>
      <div className="np-row">
        <Icon name="folder" size={13} className="np-icon" />
        <input
          ref={inputRef}
          className="input np-input"
          placeholder="project name"
          value={name}
          readOnly={busy}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              closeNewProject();
            } else if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onBlur={() => !name.trim() && !busy && setTimeout(closeNewProject, 0)} // once the click has put the keyboard elsewhere
          spellCheck={false}
          autoComplete="off"
          aria-label={`New project in ${space.title}`}
        />
        {busy && <Spinner size={10} />}
      </div>
      <div className={cx('np-hint', error && 'np-error')} role={error ? 'alert' : undefined}>
        {error || `${shortPath(space.root)}/${name.trim() || '…'}`}
      </div>
    </div>
  );
}

// The line icon of a window in the Windows list.
const WINDOW_ICONS = { chrome: 'globe', code: 'code', cursor: 'code', finder: 'folder' };

// The Space's windows in the mobile layout's list, by desktop: the sidebar's rows in its size.
export function WindowRows({ space }) {
  const desks = windowsByDesktop(space);
  const open = !!windowsOpen(space);
  const menu = (r) => (e) => {
    e.preventDefault();
    openContextMenu(e.clientX, e.clientY, windowMenuItems(space, r));
  };
  return desks.map((d) => (
    <div key={d.n} className="s-wins">
      {desks.length > 1 && (
        <div className="s-desk" onContextMenu={menu({ type: 'desk', n: d.n })}>
          Desktop {d.n}
          {open && space.windows.here === d.n && <span className="s-desk-here">here</span>}
        </div>
      )}
      {d.items.map((w, i) => (
        <button
          key={`${w.wid || i}:${w.title}`}
          type="button"
          className={cx('s-win', !(w.open ?? open) && 'dim')}
          title={[w.title, w.detail].filter(Boolean).join(' · ')}
          onClick={() => isApp() && (w.open ?? open) && w.wid && showSpaceWindow(space.id, d.n, w.wid)}
          onContextMenu={menu({ type: 'win', n: d.n, item: w })}
        >
          <Icon name={WINDOW_ICONS[w.kind] || 'windowOpen'} size={14} />
          <span className="s-win-name">{w.title}</span>
          {w.detail && <span className="s-win-detail">{w.detail}</span>}
        </button>
      ))}
    </div>
  ));
}

// Add to the Windows list on desktop n ("+" adds to the last one).
function addWindowItems(space, n) {
  return [
    { label: 'Web Page…', run: () => openWindowForm(space.id, { kind: 'chrome', desktop: n }) },
    { label: 'Folder in VS Code…', run: () => addFolderWindow(space, 'code', n) },
    { label: 'Folder in Cursor…', run: () => addFolderWindow(space, 'cursor', n) },
    { label: 'Folder in Finder…', run: () => addFolderWindow(space, 'finder', n) },
  ];
}

// The menu of a window (r.type 'win'), a tab of it or a desktop in that list. Real.app moves between windows and
// desktops; a browser only lists them. `edit`: the list can be changed (windowsEditable).
function windowMenuItems(space, r, edit = false) {
  const app = isApp();
  const open = !!windowsOpen(space);
  const desks = windowsByDesktop(space).map((d) => d.n);
  const w = r.item;
  const change = (op) => () => editWindows(space.id, op);
  // The tabs of an open window are changed in Chrome: what it shows is what is saved.
  if (r.type === 'tab') return [{ label: 'Remove Tab', run: change({ op: 'remove-tab', key: w.key, tab: r.at, url: r.tab.url }), disabled: !edit || w.open }];
  const goTo = desks.length > 1 && { label: `Go to Desktop ${r.n}`, run: () => showSpaceWindow(space.id, r.n), disabled: !app || !open || space.windows.mode !== 'desktops' };
  if (r.type === 'desk') {
    return [
      goTo,
      ...(edit ? [{ separator: true }, ...addWindowItems(space, r.n), { separator: true }, { label: 'Remove Desktop', run: change({ op: 'remove-desktop', desktop: r.n }), disabled: r.count > 0 }] : []),
    ];
  }
  return [
    { label: 'Show Window', run: () => showSpaceWindow(space.id, r.n, w.wid), disabled: !app || !(w.open ?? open) || !w.wid },
    goTo,
    { separator: true },
    ...(edit ? [
      w.kind === 'chrome' && { label: 'Add Tab…', run: () => openWindowForm(space.id, { kind: 'tab', desktop: r.n, key: w.key }), disabled: w.open },
      ...desks.filter((n) => n !== r.n).map((n) => ({ label: `Move to Desktop ${n}`, run: change({ op: 'move', key: w.key, desktop: n }) })),
      { label: 'Move to New Desktop', run: change({ op: 'move', key: w.key, desktop: desks.length + 1 }) },
      { separator: true },
      { label: 'Remove from Space', run: change({ op: 'remove', key: w.key }) },
    ] : [{ label: 'Remove from Space', run: () => removeFromSpace(space.id, w), disabled: !app || !open || !w.wid }]),
  ];
}

// The field of the Windows list: a web address for a new window or tab, or (in a browser) a folder's path.
function WindowFormRow({ space, form, depth }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => inputRef.current?.focus(), []);
  const page = form.kind === 'chrome' || form.kind === 'tab';
  const submit = async () => {
    const value = text.trim();
    if (!value) return closeWindowForm();
    if (busy) return;
    setBusy(true);
    const edit = form.kind === 'tab' ? { op: 'add-tab', key: form.key, url: value }
      : { op: 'add', kind: form.kind, desktop: form.desktop, ...(page ? { url: value } : { folder: value }) };
    if (await editWindows(space.id, edit)) return closeWindowForm();
    setBusy(false);
    inputRef.current?.select();
  };
  return (
    <div className="new-project" style={{ paddingLeft: 10 + depth * 12 }} onKeyDown={(e) => e.stopPropagation()}>
      <div className="np-row">
        <Icon name={WINDOW_ICONS[form.kind] || 'globe'} size={13} className="np-icon" />
        <input
          ref={inputRef}
          className="input np-input"
          placeholder={page ? 'web address' : 'folder path'}
          aria-label={form.kind === 'tab' ? 'Address of the new tab' : page ? 'Address of the web page' : 'Path of the folder'}
          value={text}
          readOnly={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              closeWindowForm();
            } else if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onBlur={() => !text.trim() && !busy && closeWindowForm()}
          spellCheck={false}
          autoComplete="off"
        />
        {busy && <Spinner size={10} />}
      </div>
    </div>
  );
}

// Window state and the Space actions: "3 desktops · 7 windows · saved 12s ago", then Enter / Close / Save.
// While Orbit.app (or the server) enters or closes the Space, the line shows the progress instead.
export function SpaceWindows({ space, op }) {
  const open = windowsOpen(space);
  const busy = isBusyOp(op);
  const app = isApp();
  const name = space.title;
  const need = windowsNeed(space);
  const desks = windowsByDesktop(space).length;
  const enterTip = app
    ? open
      ? `Bring the ${name} windows forward (or go to their desktop) and open the saved ones that are missing`
      : desks > 1
        ? `Open ${desks} desktops with the saved ${name} windows: Chrome, VS Code or Cursor with its Claude terminals, Finder`
        : `Open a desktop with the saved ${name} windows: Chrome, VS Code or Cursor with its Claude terminals, Finder`
    : open
      ? `Bring the ${name} windows to the front and open the saved ones that are missing (ctx open ${space.id})`
      : `Open the saved ${name} windows (ctx open ${space.id})`;
  const closeTip = `Save, then close the ${name} windows${app ? ' and remove the desktops Real made for them' : ` (ctx close ${space.id})`}. A window with unsaved changes stays open.`;
  let line;
  if (busy) {
    line = (
      <>
        <Spinner size={10} />
        <span className="sw-text">
          {op.phase === 'entering' ? 'Entering' : 'Closing'}…{op.message ? ` ${op.message.split('\n')[0]}` : ''}
        </span>
      </>
    );
  } else if (op && op.phase === 'failed') {
    line = (
      <>
        <span className="sw-dot failed" />
        <span className="sw-text sw-failed" title={op.message}>
          Failed{op.message ? `: ${op.message.split('\n')[0]}` : ''}
        </span>
      </>
    );
  } else if (need.length) {
    line = (
      <>
        <span className="sw-dot needs" />
        <button type="button" className="sw-text sw-need" onClick={() => showNeedYou(space.id)} title="Windows with unsaved changes that Close left open">
          {need.length === 1 ? '1 window needs you' : `${need.length} windows need you`}
        </button>
      </>
    );
  } else {
    line = (
      <>
        <span className={cx('sw-dot', open ? 'open' : open === false ? 'closed' : 'unknown')} />
        <span className="sw-text" title={`Chrome profile: ${space.chromeProfile || '—'}`}>
          {windowsSummary(space)}
          <SavedAgo space={space} />
        </span>
      </>
    );
  }
  return (
    <div className={cx('space-windows', open && 'is-open', busy && 'busy')}>
      <div className="sw-state small">{line}</div>
      <AccountChip space={space} />
      <div className="sw-actions">
        <button type="button" className="btn primary sw-enter" disabled={busy} onClick={() => enterSpace(space.id)} title={enterTip}>
          {busy && op.phase === 'entering' ? <Spinner size={10} /> : <Icon name="windowOpen" size={13} />}
          Enter
        </button>
        <button type="button" className="btn sw-close" disabled={busy || open === false} onClick={() => closeSpace(space.id)} title={closeTip}>
          {busy && op.phase === 'closing' ? <Spinner size={10} /> : <Icon name="windowClose" size={13} />}
          Close
        </button>
        <IconButton
          className="sw-save"
          icon={<Icon name="save" size={13} />}
          title={`Save the ${name} windows now (autosave runs every ${space.autosave?.everySec || 15} s while they are open)`}
          disabled={busy || open === false}
          onClick={() => saveSpace(space.id)}
        />
      </div>
    </div>
  );
}

// "saved 12s ago": the server snapshots the Space windows every few seconds (autosave). Nothing when unknown.
function SavedAgo({ space }) {
  const t = space.savedAt ? Date.parse(space.savedAt) : NaN;
  const recent = Number.isFinite(t) && Date.now() - t < 120000;
  const now = useNow(recent ? 5000 : 30000);
  if (!Number.isFinite(t)) return null;
  const every = space.autosave?.everySec;
  return (
    <span className="saved-ago" title={`Windows snapshot: ${new Date(t).toLocaleTimeString()}${every ? ` · autosave every ${every} s` : ''}`}>
      {' · '}saved {savedAgoText(space.savedAt, now)}
    </span>
  );
}

export function InboxView() {
  const agents = useApp((s) => s.agents);
  const done = useApp((s) => s.done);
  const notes = useApp(reminderNotes); // a note whose reminder has come counts too
  const spaces = useApp((s) => s.spaces);
  const now = useNow();
  const items = inboxItems({ agents, done, notes }, now);
  return (
    <div className="inbox-view">
      <div className="pane-header">
        <span className="pane-title">Inbox</span>
        <div className="pane-actions">
          {Object.keys(done).length > 0 && (
            <button type="button" className="link small" onClick={() => setState({ done: {} })}>
              Clear done
            </button>
          )}
        </div>
      </div>
      <InboxList items={items} spaces={spaces} now={now} />
    </div>
  );
}

export function InboxList({ items, spaces, now, compact }) {
  if (!items.length) return <div className="pane-empty muted">Nothing needs you right now.</div>;
  return (
    <div className="inbox-list">
      {items.map(({ agent: a, note, kind, ts }) => {
        if (note) return <ReminderItem key={note.id} note={note} spaces={spaces} now={now} />;
        const sp = spaces.find((s) => s.id === a.spaceId);
        return (
          <button
            type="button"
            key={a.id}
            className={cx('inbox-item', proactiveMarked(a) && 'proactive')}
            draggable={!compact}
            onDragStart={(e) => dragAgent(e, a)}
            onDragEnd={endDrag}
            onClick={() => openAgent(a.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              openContextMenu(e.clientX, e.clientY, agentMenuItems(a));
            }}
          >
            <div className="inbox-line">
              <StatusDot agent={a} />
              <span className="inbox-name">{a.name}</span>
              <span className={cx('tag', kind === 'done' ? 'tag-done' : 'tag-warn')}>{kind === 'done' ? 'done' : 'needs input'}</span>
              <ChatAgentMark agent={a} />
              <span className="row-time">{relTime(ts, now)}</span>
            </div>
            <div className="inbox-sub muted">
              {sp?.title || a.spaceId}
              {a.projectId ? ` / ${a.projectId}` : ''}
            </div>
            {!compact && a.lastPrompt && <div className="inbox-prompt muted"><MessagePreview text={a.lastPrompt} /></div>}
          </button>
        );
      })}
    </div>
  );
}

// An AJournal note whose reminder has come: amber like a chat that needs you; a click opens the note (Done, Later).
function ReminderItem({ note, spaces, now }) {
  return (
    <button
      type="button"
      className="inbox-item inbox-reminder"
      data-note={note.id}
      onClick={() => openNote(note.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, noteMenuItems(note));
      }}
    >
      <div className="inbox-line">
        <Icon name="clock" size={12} className="inbox-clock" />
        <span className="inbox-name">{summaryOf(note).title}</span>
        <span className="tag tag-warn">reminder</span>
        <span className="row-time">{relTime(note.remindAt, now)}</span>
      </div>
      <div className="inbox-sub muted">
        {placeParts(note, spaces).full} · {whenLabel(note.remindAt, now)}
      </div>
    </button>
  );
}

const countdown = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// The Remote tab. On top the usual way: the phone through the Real relay (one QR code, any network). Below, folded:
// the local network / Tailscale mode (server listens on 0.0.0.0, a 6-digit code or a QR with the token).
export function RemoteView() {
  const remote = useApp((s) => s.remote);
  const relayOn = useApp((s) => !!s.relay?.enabled);
  return (
    <div className="remote-view">
      <div className="pane-header">
        <span className="pane-title">Remote access</span>
      </div>
      <div className="pane-body">
        {!RELAY_MODE && <RelaySection />}
        {RELAY_MODE || !hostCaps.lan ? null : remote ? <LocalAccess remote={remote} relayOn={relayOn} /> : <p className="muted">Remote status unavailable.</p>}
        <PushTest />
      </div>
    </div>
  );
}

const RELAY_STATUS = {
  connecting: 'Connecting to the relay…',
  offline: 'Relay unreachable, retrying',
  unconfigured: 'No relay address set (see relay/README.md)',
};

// Use from anywhere: the phone reaches this Mac through the Real relay (server/lib/relay.js), end-to-end encrypted.
export function RelaySection() {
  const relay = useApp((s) => s.relay);
  const fixtures = useApp((s) => s.fixtures);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadRelay();
  }, []);
  if (!relay || !Array.isArray(relay.devices)) return null;
  const toggle = async () => {
    setBusy(true);
    await setRelayOn(!relay.enabled);
    setBusy(false);
  };
  const remove = async (dv) => {
    try {
      await api.relayRemove(dv.id);
      toast({ kind: 'info', title: `${dv.label} removed`, body: 'It needs a new QR code to connect again.' });
    } catch (e) {
      errorToast(e, 'Could not remove the device');
    }
    loadRelay();
  };
  return (
    <div className="relay-section">
      <label className="switch-row">
        <span>
          <b>Use from anywhere</b>
          <span className="muted small block">Your phone, on any network. End-to-end encrypted.</span>
        </span>
        <button type="button" className={cx('switch', relay.enabled && 'on')} role="switch" aria-checked={!!relay.enabled} aria-label="Use from anywhere" onClick={toggle} disabled={busy}>
          <span />
        </button>
      </label>
      {relay.enabled && relay.status !== 'online' && (
        <div className="relay-status">
          <span className="relay-dot warn" />
          <span>{RELAY_STATUS[relay.status] || relay.status}</span>
          {relay.error && <span className="muted">· {relay.error}</span>}
        </div>
      )}
      {relay.enabled && relay.pair && <RelayCode key={relay.pair.link} pair={relay.pair} fixtures={fixtures} />}
      {relay.devices.length > 0 && (
        <div className="relay-devices">
          {relay.devices.map((dv) => (
            <div key={dv.id} className="relay-device">
              <span className={cx('relay-dot', dv.online && 'on')} />
              <span className="grow">
                {dv.label}{' '}
                <span className="muted small">{dv.online ? 'connected' : `seen ${relTime(dv.lastSeen) === 'now' ? 'just now' : `${relTime(dv.lastSeen)} ago`}`}</span>
              </span>
              <button type="button" className="link small" onClick={() => remove(dv)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// The QR a phone scans with its camera: the relay address, this Mac's key and a one-time secret (10 min). A new
// one comes by itself when it runs out or a phone used it.
function RelayCode({ pair, fixtures }) {
  const now = useNow(1000);
  const left = Math.max(0, Math.ceil((pair.expiresAt - now) / 1000));
  useEffect(() => {
    if (left === 0) loadRelay();
  }, [left === 0]);
  return (
    <div className="relay-code">
      <div className="qr relay-qr" dangerouslySetInnerHTML={{ __html: pair.qrSvg }} />
      <div className="relay-code-line">
        <span className="grow">
          Scan with the phone’s camera
          <span className="muted small block">
            {fixtures ? 'Fixtures: a placeholder · ' : ''}
            {left ? `One-time code · ${countdown(left)}` : 'Getting a new code…'}
          </span>
        </span>
        <IconButton icon={<Icon name="copy" size={13} />} title="Copy the pairing link" onClick={() => copy(pair.link, 'Pairing link copied')} />
      </div>
    </div>
  );
}

// The other way in, folded: Real listens on the local network (and Tailscale) with a token. Open by itself when it
// is the one in use (on, and the relay off).
function LocalAccess({ remote, relayOn }) {
  const fixtures = useApp((s) => s.fixtures);
  const [busy, setBusy] = useState(false);
  const [userOpen, setUserOpen] = useState(null);
  const open = userOpen ?? (!!remote.enabled && !relayOn);
  const toggle = async () => {
    setBusy(true);
    await setRemote(!remote.enabled);
    setBusy(false);
  };
  const urls = remote.urls || [];
  const ts = remote.tailscale;
  const hint = urls.some((u) => u.startsWith('https://'))
    ? 'Use the https address: it is encrypted, and notifications work.'
    : ts?.installed
      ? 'For https and notifications, run “tailscale serve --bg 47800”.'
      : 'Plain http: anyone on this Wi‑Fi can read it. Tailscale makes it private.';
  return (
    <details className="local-access" open={open} onToggle={(e) => setUserOpen(e.currentTarget.open)}>
      <summary>
        <Icon name="chevronRight" size={12} />
        <span className="grow">Local network and Tailscale</span>
        <span className={cx('small', remote.enabled ? 'local-on' : 'muted')}>{remote.enabled ? 'On' : 'Off'}</span>
      </summary>
      <label className="switch-row">
        <span>
          <b>Allow on this network</b>
          <span className="muted small block">Phones on the same Wi‑Fi or your tailnet.</span>
        </span>
        <button type="button" className={cx('switch', remote.enabled && 'on')} role="switch" aria-checked={!!remote.enabled} aria-label="Allow on this network" onClick={toggle} disabled={busy}>
          <span />
        </button>
      </label>
      {remote.enabled && (
        <>
          <div className="local-pair">
            {remote.qrSvg && <div className="qr local-qr" dangerouslySetInnerHTML={{ __html: remote.qrSvg }} />}
            {remote.pair?.code && <PairCode key={remote.pair.code} pair={remote.pair} />}
          </div>
          {urls.map((u) => (
            <div key={u} className="url-row">
              <code className="url">{u.replace(/token=[^&#]+/, 'token=••••••')}</code>
              <IconButton icon={<Icon name="copy" size={13} />} title="Copy the address" onClick={() => copy(u, 'Address copied')} />
            </div>
          ))}
          <p className="muted small local-hint">{fixtures ? 'Fixtures: a placeholder pattern. ' : ''}{hint}</p>
        </>
      )}
    </details>
  );
}

// The code a phone types on its pairing screen. It rotates every 10 min: when it runs out, ask for the new one.
function PairCode({ pair }) {
  const now = useNow(1000);
  const left = Math.max(0, Math.ceil((pair.expiresAt - now) / 1000));
  useEffect(() => {
    if (left === 0) loadRemote();
  }, [left === 0]);
  return (
    <div className="pair-code">
      <span className="pair-digits" aria-label={`Pairing code ${pair.code}`}>
        {pair.code.slice(0, 3)}
        <span className="pair-gap" />
        {pair.code.slice(3)}
      </span>
      <span className="muted small">Scan, or type this code in Real on the phone</span>
      <span className="muted small">{left ? `Changes in ${countdown(left)}` : 'Getting a new code…'}</span>
    </div>
  );
}

// One line once a phone gets notifications (GET /api/push): send a test to all of them.
function PushTest() {
  const [n, setN] = useState(0);
  const [busy, setBusy] = useState(false);
  const load = () => api.push().then((p) => setN(p?.subscriptions || 0), () => setN(0));
  useEffect(() => {
    load();
  }, []);
  if (!n) return null;
  const test = async () => {
    setBusy(true);
    try {
      const r = await api.pushTest();
      toast({ kind: r?.failed ? 'warn' : 'success', title: `Test notification: ${r?.sent || 0} sent${r?.failed ? `, ${r.failed} failed` : ''}` });
    } catch (e) {
      errorToast(e, 'Test notification failed');
    }
    setBusy(false);
    load();
  };
  return (
    <div className="push-row">
      <span className="muted small">
        Notifications on {n} phone{n > 1 ? 's' : ''}
      </span>
      <button type="button" className="link small" disabled={busy} onClick={test}>
        Send a test
      </button>
    </div>
  );
}
