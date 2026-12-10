import { useEffect, useRef, useState } from 'react';
import { accountById, createFromForm, openChatDraft, closeNewForm, openAgent, errorToast, defaultRunIn, rememberRunIn, defaultAgentKind, rememberAgentKind } from '../state.js';
import { MOD, cx, isSignedOut, rootLabel, projectFolderLabel, spaceAccount, AGENT_KINDS, AGENT_NAMES } from '../lib.js';
import { Spinner } from './common.jsx';
import { AgentMark, NewChatAccount } from './Accounts.jsx';

// Inline form: optional name and first message, coding agent, project and working folder. Enter in the name field (or Mod+Enter anywhere) creates.
export default function NewAgentForm({ form, space, opensTerminal = true }) {
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState(form.projectId || '');
  const [runIn, setRunIn] = useState(() => defaultRunIn(space.id));
  const [prompt, setPrompt] = useState(form.prompt || '');
  const [busy, setBusy] = useState(false);
  // Codex is offered when the server knows Codex accounts.
  const codexAcc = spaceAccount(space, 'codex');
  const offerAgents = !!codexAcc;
  const [agentKind, setAgentKind] = useState(() => (offerAgents && codexAcc.problem !== 'not_installed' ? defaultAgentKind(space.id) : 'claude'));
  const isCodex = agentKind === 'codex';
  // The account picked for this chat, per agent; unset = the Space's.
  const [picked, setPicked] = useState({});
  const account = picked[agentKind] || spaceAccount(space, agentKind)?.id || null;
  const nameRef = useRef(null);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, [form.nonce]);

  // General chats always run in the Space root.
  const effectiveRunIn = projectId ? runIn : 'root';

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const options = {
        spaceId: space.id, projectId: projectId || null, runIn: effectiveRunIn,
        name: name.trim(), prompt: prompt.trim(), agentKind, account, persistEmpty: opensTerminal && isCodex && !prompt.trim(),
      };
      let agent;
      if (!isCodex && !options.prompt && isSignedOut(accountById(account))) openChatDraft(options);
      else agent = await createFromForm({ ...options, account: account !== spaceAccount(space, agentKind)?.id ? account : undefined });
      if (projectId) rememberRunIn(space.id, effectiveRunIn);
      if (offerAgents) rememberAgentKind(space.id, agentKind);
      closeNewForm();
      if (agent && agent.id) openAgent(agent.id);
    } catch (e) {
      errorToast(e, 'Could not create chat');
      setBusy(false);
    }
  };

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

  return (
    <div className="new-form" onKeyDown={onKey}>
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
      {offerAgents && (
        <div className="nf-field">
          <span className="nf-label">Agent</span>
          <div className="ri-group nf-agent" role="radiogroup" aria-label="Coding agent">
            {AGENT_KINDS.map((k) => {
              const missing = k === 'codex' && codexAcc.problem === 'not_installed';
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={agentKind === k}
                  data-agent={k}
                  className={cx('ri-opt', agentKind === k && 'on')}
                  disabled={missing}
                  onClick={() => setAgentKind(k)}
                  title={missing ? 'Install the Codex CLI to use it here (npm i -g @openai/codex)' : `Run this chat with ${AGENT_NAMES[k]}`}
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
        <div className="ri-group run-in" role="radiogroup" aria-label="Run in">
          <button
            type="button"
            role="radio"
            aria-checked={effectiveRunIn === 'root'}
            className={cx('ri-opt', effectiveRunIn === 'root' && 'on')}
            onClick={() => setRunIn('root')}
            title={`Run in the Space root. ${projectId ? 'The chat still belongs to the project.' : ''}`}
          >
            <code>{rootLabel(space)}</code>
            <span className="ri-hint">Space root</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={effectiveRunIn === 'project'}
            className={cx('ri-opt', effectiveRunIn === 'project' && 'on')}
            disabled={!projectId}
            onClick={() => setRunIn('project')}
            title={projectId ? 'Run inside the project folder' : 'Pick a project to run inside its folder'}
          >
            <code>{projectLabel}</code>
            <span className="ri-hint">project folder</span>
          </button>
        </div>
      </div>
      <textarea
        className="input nf-prompt"
        rows={2}
        placeholder="First prompt (optional)"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <NewChatAccount space={space} kind={agentKind} value={account} onChange={(id) => setPicked({ ...picked, [agentKind]: id })} />
      <div className="new-form-actions">
        <span className="muted small" title={`Enter in the name field, or ${MOD}Enter in the prompt`}>Enter to create</span>
        <button type="button" className="btn" onClick={() => closeNewForm()}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={submit} disabled={busy}>
          {busy ? <Spinner size={10} /> : 'Create'}
        </button>
      </div>
    </div>
  );
}
