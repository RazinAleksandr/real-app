// Context menu builders shared by the sidebar tree, tabs and graph.

import { openJoinDialog, openShareDialog, sharingMenuItem, sharingOn } from './share.js';
import { canShareHere, showShare } from './components/ShareChat.jsx';
import {
  openAgent, openRenameChat, openBranchChat, patchAgent, archiveAgent, stopAgent, resumeAgent, takeOverAgent, openInVscode, openNewForm, toast, toggleCollapsed,
  getState, openQuickPick, assignProject, assignSpace, openMapAt, proactiveLevel, setProactiveLevel, toggleProactivePanel, PROACTIVE_LEVELS,
  addToWall, wallOf, focusedSpaceId, openContextMenu, openNewSpace, openConnectServer, openConnectPhone,
  openNewProject, openSpaceSettings, removeSpace, openAccountDialog, refresh, errorToast,
} from './state.js';
import { RELAY_MODE } from './api.js';
import { enterSpace, closeSpace, saveSpace, isBusyOp } from './app.js';
import { MOD, hasWindows, windowsOpen, hostCaps, runsInOf, rootLabel, projectFolderLabel, projectTitle, shortPath, agentKindOf, resumeCommand, canBranch } from './lib.js';

export function copy(text, label = 'Copied') {
  const done = () => toast({ kind: 'info', title: label, body: text, timeout: 2500, mono: true });
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text) && done());
  } else if (fallbackCopy(text)) done();
}

function fallbackCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

// The "+" by the Spaces: a new one, another computer, the phone.
export function openNewSpaceMenu(e) {
  if (RELAY_MODE) return openNewSpace();
  const r = e.currentTarget.getBoundingClientRect();
  openContextMenu(r.right + 4, r.top, [
    { label: 'New Space…', run: () => openNewSpace() },
    { label: 'Add Computer…', run: () => openConnectServer() },
    { label: 'Connect Phone…', run: () => openConnectPhone() },
  ]);
}

// Quick pick: the Space's projects, General, Automatic. A chat that runs inside a project folder
// always belongs to that project, so it cannot be moved.
export function canMoveProject(a) {
  return !!a && a.spaceId !== 'other' && runsInOf(a) === 'root';
}

export function pickProject(a) {
  const space = getState().spaces.find((s) => s.id === a.spaceId);
  if (!space) return;
  const src = a.projectSource || null;
  const items = [
    ...space.projects.map((p) => ({
      id: p.id,
      label: p.title,
      detail: projectFolderLabel(space, p),
      current: src === 'manual' && a.projectId === p.id,
      icon: 'folder',
    })),
    {
      id: null,
      label: 'General',
      detail: `not about one project · runs in ${rootLabel(space)}`,
      current: src === 'manual' && !a.projectId,
      icon: 'chat',
    },
    {
      id: 'auto',
      label: 'Automatic',
      detail: `from the files it touched${src === 'inferred' || !src ? ` · now ${projectTitle(space, a.projectId)}` : ''}`,
      current: src === 'inferred' || !src,
      icon: 'refresh',
    },
  ];
  openQuickPick({
    title: `Move ${a.name} to`,
    placeholder: `Project in ${space.title}, General or Automatic`,
    items,
    onPick: (item) => assignProject(a.id, item.id),
  });
}

// Quick pick: every Space but the chat's own; a chat moved by hand can also go back to the Space of its folder.
// Any chat can move, whatever folder it runs in: it keeps running there, on the account it has.
export function pickSpace(a) {
  const st = getState();
  // a chat stays on its machine: only that machine's Spaces
  const spaces = st.spaces.filter((s) => !s.virtual && s.id !== a.spaceId && (s.machine || null) === (a.machine || null));
  const home = a.spaceSource === 'manual' ? st.spaces.find((s) => s.id === (a.folderSpaceId || 'other')) : null;
  const items = spaces.map((s) => ({ id: s.id, label: s.title, detail: s.root ? shortPath(s.root) : '', icon: 'folder' }));
  if (home) items.push({ id: 'auto', label: `Back to ${home.title}`, detail: `the Space of its folder, ${shortPath(a.cwd)}`, icon: 'refresh' });
  if (!items.length) return toast({ kind: 'info', title: 'No other Space to move to' });
  openQuickPick({
    title: `Move ${a.name} to a Space`,
    placeholder: 'Space',
    items,
    onPick: (item) => assignSpace(a.id, item.id),
  });
}

export function agentMenuItems(a, extra = []) {
  const running = a.attachable && a.status !== 'dormant';
  const canResume = a.status === 'dormant' || a.status === 'failed';
  const movable = canMoveProject(a);
  const claude = agentKindOf(a) === 'claude';
  return [
    { label: 'Open', run: () => openAgent(a.id) },
    { label: 'Open to the Side', run: () => openAgent(a.id, { side: true }), hidden: getState().isMobile },
    {
      label: wallOf(focusedSpaceId()).tiles.includes(a.id) ? 'Show on Wall' : 'Add to Wall',
      run: () => addToWall([a.id]),
      hidden: getState().isMobile || !focusedSpaceId(),
    },
    {
      label: 'Open in VS Code',
      run: () => openInVscode(a.id),
      hidden: getState().isMobile || a.spaceId === 'other' || !claude || !hostCaps.vscode || !!a.machine,
      disabled: a.status === 'live_elsewhere',
    },
    ...extra,
    { separator: true },
    {
      label: 'Branch…',
      hidden: !canBranch(a),
      run: () => openBranchChat(a),
      // Nothing to copy before its first message (a Codex branch's history is its source's).
      disabled: !a.userCount && !a.lastPrompt && !a.branchOf,
      hint: !a.userCount && !a.lastPrompt && !a.branchOf ? 'Send a first message, then branch it' : undefined,
    },
    { label: 'Share…', run: () => openShareDialog(a.id), hidden: !sharingOn() || !!a.machine || !!a.pending },
    { label: 'Rename…', run: () => openRenameChat(a) },
    {
      label: 'Move to Project…',
      run: () => pickProject(a),
      disabled: !movable,
      hint: !movable && a.projectId ? `Runs inside ${shortPath(a.cwd)}: its folder decides the project` : undefined,
    },
    { label: 'Move to Space…', run: () => pickSpace(a) },
    { label: a.pinned ? 'Unpin' : 'Pin', run: () => patchAgent(a.id, { pinned: !a.pinned }) },
    { label: a.archived ? 'Unarchive' : 'Archive', run: () => (a.archived ? patchAgent(a.id, { archived: false }) : archiveAgent(a.id)) },
    { separator: true },
    { label: 'Move Here (close it there)', run: () => takeOverAgent(a.id), hidden: a.status !== 'live_elsewhere' || a.attachable },
    { label: 'Resume', run: () => resumeAgent(a.id), disabled: !canResume },
    { label: 'Stop', run: () => stopAgent(a.id), disabled: !running },
    { separator: true },
    { label: 'Share from Here…', run: () => showShare(a.id), hidden: !['claude', 'codex'].includes(a.agentKind || 'claude') || !canShareHere() },
    { label: 'Copy Session ID', run: () => copy(a.id, 'Session ID copied'), disabled: !!a.pending },
    {
      label: running && claude ? 'Copy Attach Command' : 'Copy Resume Command',
      run: () => running && claude
        ? copy(`claude attach ${a.job || a.short}`, 'Attach command copied')
        : copy(resumeCommand(a), 'Resume command copied'),
      disabled: !!a.pending || a.status === 'live_elsewhere',
    },
  ].filter((i) => !i.hidden);
}

// The proactive layer in a Space's menu (it opens the orb's panel on that Space) and in a project's (its own level, or
// its Space's).
export function proactiveMenuItems(spaceId, projectId = null) {
  const st = getState();
  if (!spaceId || spaceId === 'other' || !st.proactive) return [];
  const { level, own } = proactiveLevel(spaceId, projectId);
  const name = (lv) => `${lv[0].toUpperCase()}${lv.slice(1)}`;
  if (!projectId) return [{ separator: true }, { label: `Proactive: ${name(level)}…`, hint: 'Choose what Real points out in this Space’s chats.', run: () => toggleProactivePanel(true, null, spaceId) }];
  const spaceLv = proactiveLevel(spaceId, null).level;
  return [
    { separator: true },
    {
      label: `Proactive: ${name(level)}${own ? '' : ' (Space)'}…`,
      hint: 'This project’s own level, or its Space’s.',
      run: () => openQuickPick({
        title: 'Proactive in this project',
        placeholder: 'What Real points out in its chats',
        items: [
          { id: null, label: `Like the Space (${name(spaceLv)})`, detail: 'follows the Space’s level', current: !own },
          ...PROACTIVE_LEVELS.map((lv) => ({ id: lv, label: name(lv), detail: LEVEL_HINT[lv], current: own && lv === level })),
        ],
        onPick: (item) => setProactiveLevel(spaceId, projectId, item.id),
      }),
    },
  ];
}
const LEVEL_HINT = {
  off: 'Nothing',
  light: 'Only what is stuck',
  medium: 'Also next steps',
  high: 'Also ideas, a look every morning',
};

export function projectMenuItems(space, project, collapsedKey, isCollapsed) {
  return [
    { label: 'New Chat Here', run: () => openNewForm({ spaceId: space.id, projectId: project.id }) },
    { label: isCollapsed ? 'Expand' : 'Collapse', run: () => toggleCollapsed(collapsedKey) },
    { label: 'Show on Map', run: () => openMapAt(space.id, project.id) },
    { separator: true },
    { label: 'Copy Path', run: () => copy(project.path, 'Path copied') },
    ...proactiveMenuItems(space.id, project.id),
  ];
}

// A Space's menu: the sidebar's header, the mobile layout's list.
export function spaceMenuItems(space) {
  const st = getState();
  const withWindows = hasWindows(space);
  const busy = isBusyOp(st.spaceOps[space.id]);
  const last = st.lastProject?.spaceId === space.id ? st.lastProject.projectId : null;
  return [
    { label: 'New Chat', kbd: `${MOD}N`, run: () => openNewForm({ spaceId: space.id, projectId: last }) },
    !space.virtual && space.root && { label: 'New Project…', run: () => openNewProject(space.id) },
    sharingOn() && !RELAY_MODE && { label: 'Open Invitation…', run: () => openJoinDialog() },
    withWindows && { separator: true },
    withWindows && { label: 'Enter Space', run: () => enterSpace(space.id), disabled: busy },
    withWindows && { label: 'Close Space', run: () => closeSpace(space.id), disabled: busy || windowsOpen(space) === false },
    withWindows && { label: 'Save Windows Now', run: () => saveSpace(space.id), disabled: busy || windowsOpen(space) === false },
    { separator: true },
    space.account && { label: 'Accounts…', run: () => openAccountDialog(space.id) },
    { label: 'Show on Map', run: () => openMapAt(space.id) },
    { label: 'Copy Root Path', run: () => copy(space.root || '', 'Path copied'), disabled: !space.root },
    { label: 'Refresh', run: () => refresh().catch((e) => errorToast(e)) },
    !space.virtual && { separator: true },
    ...(!space.virtual ? proactiveMenuItems(space.id) : []),
    !RELAY_MODE && sharingMenuItem(space),
    !space.virtual && { separator: true },
    !space.virtual && { label: 'Space Settings…', run: () => openSpaceSettings(space.id) },
    !space.virtual && { label: 'Remove Space…', run: () => removeSpace(space.id) },
  ].filter(Boolean);
}
