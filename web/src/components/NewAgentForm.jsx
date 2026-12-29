import { useEffect, useRef, useState } from 'react';
import { useApp, getState, setState, machineFor, accountById, createFromForm, openChatDraft, closeNewForm, openAgent, errorToast, defaultRunIn, rememberRunIn, defaultRunInCopy, rememberRunInCopy, newChatKind, rememberAgentKind } from '../state.js';
import { MOD, cx, isSignedOut, rootLabel, projectFolderLabel, shortPath, spaceAccount, chatAccount, notInstalled, claudeInstall, AGENT_KINDS, AGENT_NAMES, AGENT_INSTALL } from '../lib.js';
import { inProjectFolder, markStep, useTourExample } from '../tour.js';
import { Spinner } from './common.jsx';
import { useFocusReturn } from '../focus.js';
import { PermissionsField, usePermissions } from './Permissions.jsx';
import { AcceptPermissions, AgentMark, InstallClaude, NewChatAccount } from './Accounts.jsx';

// What is typed in the open form: it stays when the layout changes and the form moves between the sidebar and the
// phone's screen.
let typed = null;

// The form's fields and Create, for its two layouts: inline in the sidebar (below) and the phone's screen
// (MobileNewChat.jsx). `keepCopy`: the copy picked last in a project is picked again; the phone starts in the main one.
export function useNewChat(form, space, { keepCopy = true } = {}) {
  const kept = typed?.nonce === form.nonce ? typed : null;
  const [name, setName] = useState(kept ? kept.name : form.name || '');
  const [projectId, setProjectId] = useState(kept ? kept.projectId : form.projectId || '');
  const [runIn, setRunIn] = useState(() => defaultRunIn(space.id));
  const [copyPick, setCopyPick] = useState({}); // per project in Git: a copy's path, 'project' or 'root'
  const [prompt, setPrompt] = useState(kept ? kept.prompt : form.prompt || '');
  useEffect(() => {
    typed = { nonce: form.nonce, name, projectId, prompt };
  }, [form.nonce, name, projectId, prompt]);
  const [busy, setBusy] = useState(false);
  const kinds = AGENT_KINDS.filter(k => k === 'claude' || spaceAccount(space, k));
  const missingCli = k => notInstalled(spaceAccount(space, k));
  const [pickedKind, setPickedKind] = useState(null);
  const agentKind = newChatKind(space, pickedKind); // follows an install while the form is open
  const machine = useApp((s) => machineFor(space, s)); // where its agents run, when not here
  // The account picked for this chat, per agent; unset = the Space's.
  const [picked, setPicked] = useState({});
  const accounts = useApp((s) => s.accounts);
  const account = chatAccount(space, agentKind, accounts, picked[agentKind])?.id || null;
  // Per agent too; unset = the default in Settings.
  const [allowed, setAllowed] = useState({});
  const permissionsInfo = usePermissions(space.id)?.agents[agentKind];
  const permissions = allowed[agentKind] ?? permissionsInfo?.mode;
  // Claude Code refused to start on this account until the user accepts its warning: {account, where, command}.
  const [toAccept, setToAccept] = useState(null);
  // General chats always run in the Space root. A project in Git lists its copies (the main one first), then its
  // folder when that holds them, then the Space root.
  const project = projectId ? space.projects.find((p) => p.id === projectId) : null;
  const copies = project?.checkouts || [];
  const last = copies.length ? defaultRunInCopy(space, project) : null;
  const usual = keepCopy || last === 'root' || last === 'project' ? last : copies[0]?.path;
  const pick = copies.length ? copyPick[projectId] || usual : null;
  const effectiveRunIn = !projectId ? 'root' : !copies.length ? runIn : pick === 'root' || pick === 'project' ? pick : 'checkout';
  const checkout = effectiveRunIn === 'checkout' ? pick : undefined;
  const choose = (value) => (copies.length ? setCopyPick({ ...copyPick, [projectId]: value }) : setRunIn(value));
  const outside = copies.length > 0 && effectiveRunIn !== 'checkout';

  const inProject = inProjectFolder(space, projectId, effectiveRunIn);
  useEffect(() => {
    if (inProject) markStep('project');
  }, [inProject]);
  useTourExample('chat', setPrompt);

  const submit = async () => {
    if (busy || missingCli(agentKind)) return;
    setBusy(true);
    setToAccept(null);
    try {
      const options = {
        spaceId: space.id, projectId: projectId || null, runIn: effectiveRunIn, checkout,
        name: name.trim(), prompt: prompt.trim(), agentKind, account, permissions: permissions || undefined,
      };
      let agent;
      // A signed-out account keeps an empty chat as a draft tab until its first message. The narrow window shows no
      // tabs: there Create asks for the sign-in at once (the server refuses the chat until then) and opens the chat.
      if (agentKind === 'claude' && !options.prompt && isSignedOut(accountById(account)) && !getState().isMobile) openChatDraft(options);
      else agent = await createFromForm({ ...options, account: account !== spaceAccount(space, agentKind)?.id ? account : undefined });
      if (copies.length) (keepCopy || effectiveRunIn !== 'checkout' || pick === copies[0].path) && rememberRunInCopy(space, project, pick);
      else if (projectId) rememberRunIn(space.id, effectiveRunIn);
      if (pickedKind) rememberAgentKind(space.id, agentKind);
      closeNewForm();
      if (agent && agent.id) openAgent(agent.id);
    } catch (e) {
      if (e.code === 'permissions_not_accepted') setToAccept({ ...e.body, account });
      else errorToast(e, 'Could not create chat');
      setBusy(false);
    }
  };

  return {
    name, setName, prompt, setPrompt, projectId, setProjectId, project, copies, effectiveRunIn, checkout, choose, outside,
    kinds, missingCli, machine, agentKind, pickAgent: setPickedKind,
    account, pickAccount: (id, kind = agentKind) => setPicked({ ...picked, [kind]: id }),
    permissionsInfo, permissions, pickPermissions: (v) => setAllowed({ ...allowed, [agentKind]: v }),
    toAccept: agentKind === 'claude' && toAccept?.account === account ? toAccept : null, busy, submit,
  };
}

// The open form goes to another Space with what is typed in it.
export function moveNewChat(form, spaceId, projectId) {
  typed = { ...typed, projectId: projectId || '' };
  setState({ newForm: { ...form, spaceId, projectId } });
}

// Inline form: optional name and first message, coding agent, project and working folder. Enter in the name field (or Mod+Enter anywhere) creates.
export default function NewAgentForm({ form, space }) {
  const {
    name, setName, prompt, setPrompt, projectId, setProjectId, project, copies, effectiveRunIn, checkout, choose, outside,
    kinds, missingCli, machine, agentKind, pickAgent, account, pickAccount, permissionsInfo, permissions, pickPermissions, toAccept, busy, submit,
  } = useNewChat(form, space);
  const isCodex = agentKind === 'codex';
  const nameRef = useRef(null);
  const formRef = useRef(null);
  useFocusReturn(formRef);
  const endRef = useRef(null);
  // What to do first appears under the fields: the form's end comes into view with it.
  useEffect(() => {
    if (toAccept) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [toAccept]);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, [form.nonce]);

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeNewForm();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.target.tagName === 'INPUT')) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    }
  };

  const projectLabel = projectId ? projectFolderLabel(space, projectId) : `${rootLabel(space)}<project>/`;
  // a copy by its folder inside the project's (atlas-main/), the Space root's (web-feat-x/), or its full path
  const under = (dir, p) => dir && p.startsWith(`${dir}/`) && p.slice(dir.length + 1);
  const copyLabel = (c) => `${c.path === project?.path ? project.id : under(project?.path, c.path) || under(space.root, c.path) || shortPath(c.path)}/`;
  const mainName = copies[0] ? copies[0].path.split('/').pop() : '';
  // Outside the copies Claude still loads the main copy's CLAUDE.md (Real adds it); Codex reads no AGENTS.md there.
  const outsideTitle = !outside || (agentKind !== 'claude' && !isCodex) ? '' : isCodex ? ` Codex will not read the repository's AGENTS.md here.` : ` Claude also loads ${mainName}'s CLAUDE.md.`;

  // the project's folder: after the copies when it holds them (a clone's folder is its first copy)
  const projectButton = !copies.some((c) => c.path === project?.path) && (
    <button
      type="button"
      role="radio"
      aria-checked={effectiveRunIn === 'project'}
      className={cx('ri-opt', effectiveRunIn === 'project' && 'on')}
      disabled={!projectId}
      onClick={() => choose('project')}
      title={projectId ? `Run in the project folder.${copies.length ? ` It holds the copies.${outsideTitle}` : ''}` : 'Pick a project to run inside its folder'}
    >
      <code>{projectLabel}</code>
      <span className="ri-hint">project folder</span>
    </button>
);

  return (
    <div ref={formRef} className="new-form" onKeyDown={onKey}>
      <div className="new-form-title">New chat</div>
      <input
        ref={nameRef}
        className="input"
        placeholder="Chat name (optional)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        spellCheck={false}
        autoComplete="off"
      />
      {kinds.length > 1 && (
        <div className="nf-field">
          <span className="nf-label">Agent</span>
          <div className="ri-group nf-agent" role="radiogroup" aria-label="Coding agent">
            {kinds.map((k) => {
              const missing = missingCli(k);
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={agentKind === k}
                  data-agent={k}
                  className={cx('ri-opt', agentKind === k && 'on')}
                  disabled={missing}
                  onClick={() => pickAgent(k)}
                  title={missing ? (k === 'claude' ? `Install Claude Code to use it here (${claudeInstall(machine).command})` : `Install ${AGENT_NAMES[k]} to use it here (${AGENT_INSTALL[k]})`) : `Run this chat with ${AGENT_NAMES[k]}`}
                >
                  <span className="ri-agent">
                    <AgentMark kind={k} /> {AGENT_NAMES[k]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {missingCli('claude') && (
        <div className="nf-field">
          <span />
          <InstallClaude machine={machine} />
        </div>
      )}
      <label className="nf-field">
        <span className="nf-label">Project</span>
        <select className="input nf-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">General (not about one project)</option>
          {space.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <div className="nf-field top">
        <span className="nf-label">Run in</span>
        <div className={cx('ri-group run-in', copies.length > 0 && 'copies')} role="radiogroup" aria-label="Run in">
          {copies.map((c, i) => (
            <button
              key={c.path}
              type="button"
              role="radio"
              aria-checked={checkout === c.path}
              className={cx('ri-opt', checkout === c.path && 'on')}
              onClick={() => choose(c.path)}
              title={`Run in ${shortPath(c.path)}${i === 0 ? ', the main copy' : ''}: the agent reads this copy's AGENTS.md and CLAUDE.md.`}
            >
              <code>{copyLabel(c)}</code>
              <span className="ri-hint">{c.branch || 'copy'}</span>
            </button>
          ))}
          {copies.length > 0 && projectButton}
          <button
            type="button"
            role="radio"
            data-root="true"
            aria-checked={effectiveRunIn === 'root'}
            className={cx('ri-opt', effectiveRunIn === 'root' && 'on')}
            onClick={() => choose('root')}
            title={`Run in the Space root.${projectId ? ' The chat still belongs to the project.' : ''}${copies.length ? outsideTitle : ''}`}
          >
            <code>{rootLabel(space)}</code>
            <span className="ri-hint">Space root</span>
          </button>
          {!copies.length && projectButton}
        </div>
      </div>
      {outside && isCodex && (
        <div className="nf-field">
          <span />
          <span className="nf-note">Codex won't read the repository's AGENTS.md here. Run it in a copy.</span>
        </div>
      )}
      <textarea
        className="input nf-prompt"
        rows={2}
        placeholder="First prompt (optional)"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <NewChatAccount space={space} kind={agentKind} value={account} onChange={(id) => pickAccount(id)} />
      <PermissionsField kind={agentKind} info={permissionsInfo} value={permissions} onChange={pickPermissions} />
      {toAccept && <AcceptPermissions machine={machine} where={toAccept.where} command={toAccept.command} />}
      <div className="new-form-actions" ref={endRef}>
        <span className="muted small" title={`Enter in the name field, or ${MOD}Enter in the prompt`}>Enter to create</span>
        <button type="button" className="btn" onMouseDown={(e) => e.preventDefault()} onClick={() => closeNewForm()}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={submit} disabled={busy || missingCli(agentKind)}>
          {busy ? <Spinner size={10} /> : 'Create'}
        </button>
      </div>
    </div>
  );
}
