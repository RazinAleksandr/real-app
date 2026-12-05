import { useEffect, useRef, useState } from 'react';
import { createAgent, closeNewForm, openAgent, errorToast, getState, defaultRunIn, rememberRunIn } from '../state.js';
import { slugify, MOD, cx, rootLabel, projectFolderLabel } from '../lib.js';
import { Spinner } from './common.jsx';
import { NewChatAccount } from './Accounts.jsx';

// Inline form: name, project, where it runs, optional first prompt.
// Enter in the name field (or Mod+Enter anywhere) creates.
export default function NewAgentForm({ form, space }) {
  const isOrch = form.role === 'orchestrator';
  const [name, setName] = useState(() => {
    if (!isOrch) return '';
    const taken = new Set(getState().agents.filter((a) => a.spaceId === space.id).map((a) => a.name));
    const base = `${slugify(space.id) || 'space'}-orchestrator`;
    if (!taken.has(base)) return base;
    let i = 2;
    while (taken.has(`${base}-${i}`)) i++;
    return `${base}-${i}`;
  });
  const [projectId, setProjectId] = useState(form.projectId || '');
  const [runIn, setRunIn] = useState(() => defaultRunIn(space.id));
  const [prompt, setPrompt] = useState(form.prompt || '');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, [form.nonce]);

  // General chats always run in the Space root.
  const effectiveRunIn = projectId ? runIn : 'root';

  const submit = async () => {
    const n = name.trim();
    if (!n || busy) {
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const agent = await createAgent({
        spaceId: space.id,
        projectId: isOrch ? null : projectId || null,
        runIn: isOrch ? 'root' : effectiveRunIn,
        name: n,
        role: form.role,
        prompt: prompt.trim() || undefined,
      });
      if (!isOrch && projectId) rememberRunIn(space.id, effectiveRunIn);
      closeNewForm();
      if (agent && agent.id) openAgent(agent.id);
    } catch (e) {
      errorToast(e, `Could not create ${isOrch ? 'orchestrator' : 'chat'}`);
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
      <div className="new-form-title">{isOrch ? `New orchestrator in ${space.title}` : 'New chat'}</div>
      <input
        ref={nameRef}
        className="input"
        placeholder={isOrch ? 'orchestrator name' : 'chat name, e.g. fix-flaky-tests'}
        value={name}
        onChange={(e) => setName(e.target.value)}
        spellCheck={false}
        autoComplete="off"
      />
      {!isOrch && (
        <>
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
            <div className="run-in" role="radiogroup" aria-label="Run in">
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
        </>
      )}
      <textarea
        className="input"
        rows={2}
        placeholder="First prompt (optional)"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <NewChatAccount space={space} />
      <div className="new-form-actions">
        <span className="muted small" title={`Enter in the name field, or ${MOD}Enter in the prompt`}>Enter to create</span>
        <button type="button" className="btn" onClick={() => closeNewForm()}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={submit} disabled={busy || !name.trim()}>
          {busy ? <Spinner size={10} /> : 'Create'}
        </button>
      </div>
    </div>
  );
}
