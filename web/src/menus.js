// Context menu builders shared by the sidebar tree, tabs and graph.

import {
  openAgent, patchAgent, archiveAgent, stopAgent, resumeAgent, takeOverAgent, openInVscode, openNewForm, toast, toggleCollapsed,
  getState, openQuickPick,
  assignProject, openMapAt,
} from './state.js';
import { runsInOf, rootLabel, projectFolderLabel, projectTitle, shortPath } from './lib.js';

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

export function agentMenuItems(a, extra = []) {
  const running = a.attachable && a.status !== 'dormant';
  const canResume = a.status === 'dormant' || a.status === 'failed';
  const movable = canMoveProject(a);
  const codex = a.agentKind === 'codex';
  return [
    { label: 'Open', run: () => openAgent(a.id) },
    { label: 'Open to the Side', run: () => openAgent(a.id, { side: true }), hidden: getState().isMobile },
    {
      label: 'Open in VS Code',
      run: () => openInVscode(a.id),
      hidden: getState().isMobile || a.spaceId === 'other' || codex,
      disabled: a.status === 'live_elsewhere',
    },
    ...extra,
    { separator: true },
    {
      label: 'Move to Project…',
      run: () => pickProject(a),
      disabled: !movable,
      hint: !movable && a.projectId ? `Runs inside ${shortPath(a.cwd)}: its folder decides the project` : undefined,
      hidden: a.role === 'orchestrator',
    },
    { label: a.pinned ? 'Unpin' : 'Pin', run: () => patchAgent(a.id, { pinned: !a.pinned }) },
    { label: a.archived ? 'Unarchive' : 'Archive', run: () => (a.archived ? patchAgent(a.id, { archived: false }) : archiveAgent(a.id)) },
    {
      label: a.role === 'orchestrator' ? 'Make Regular Chat' : 'Make Orchestrator',
      run: () => patchAgent(a.id, { role: a.role === 'orchestrator' ? 'agent' : 'orchestrator' }),
      hidden: codex && a.role !== 'orchestrator',
    },
    { separator: true },
    { label: 'Move Here (close it there)…', run: () => takeOverAgent(a.id), hidden: a.status !== 'live_elsewhere' || a.attachable },
    { label: 'Resume', run: () => resumeAgent(a.id), disabled: !canResume },
    { label: 'Stop', run: () => stopAgent(a.id), disabled: !running },
    { separator: true },
    { label: 'Copy Session ID', run: () => copy(a.id, 'Session ID copied') },
    {
      label: running && !codex ? 'Copy Attach Command' : 'Copy Resume Command',
      run: () =>
        codex
          ? copy(`codex resume ${a.id}`, 'Resume command copied')
          : running
            ? copy(`claude attach ${a.short}`, 'Attach command copied')
            : copy(`claude --resume ${a.id}`, 'Resume command copied'),
      disabled: a.status === 'live_elsewhere',
    },
  ].filter((i) => !i.hidden);
}

export function projectMenuItems(space, project, collapsedKey, isCollapsed) {
  return [
    { label: 'New Chat Here', run: () => openNewForm({ spaceId: space.id, projectId: project.id, role: 'agent' }) },
    { label: isCollapsed ? 'Expand' : 'Collapse', run: () => toggleCollapsed(collapsedKey) },
    { label: 'Show on Map', run: () => openMapAt(space.id, project.id) },
    { separator: true },
    { label: 'Copy Path', run: () => copy(project.path, 'Path copied') },
  ];
}
