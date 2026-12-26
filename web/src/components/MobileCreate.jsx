// Creating from the narrow window (and the phone's browser), as in the sidebar: New Space as a screen of its own ("+"
// by Spaces on Home), New project as a name field at the top of a Space's Projects, and the New chat form as a screen. The rules match the iPhone app (SPEC.md,
// "Phone navigation"): the folder follows the name until edited, the server's refusal shows under the fields.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, getState, setState, createSpace, createProject, closeNewForm, openNewForm, visibleSpaces } from '../state.js';
import { suggestSpaceFolders, defaultSpaceFolder, folderTitle, shortPath, projectTitle } from '../lib.js';
import { Spinner } from './common.jsx';
import NewAgentForm from './NewAgentForm.jsx';
import { useFolderNote } from './SpaceDialog.jsx';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const setMobile = (patch) => setState({ mobile: { ...getState().mobile, ...patch } });

export const openNewSpaceScreen = () => setMobile({ newSpace: true });
const closeNewSpaceScreen = () => setMobile({ newSpace: false });

// Esc leaves a create screen from wherever the keyboard is in it.
function useEsc(open, leave) {
  useEffect(() => {
    if (!open) return undefined;
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      leave();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

// The header of a create screen: Cancel, the title, the action.
function CreateTop({ title, sub, onCancel, action }) {
  return (
    <header className="m-create-top">
      <button type="button" className="m-switcher-cancel" onClick={onCancel} data-back="form">
        Cancel
      </button>
      <div className="m-create-title">
        <div>{title}</div>
        {sub && <div className="m-create-sub">{sub}</div>}
      </div>
      {action || <span className="m-create-gap" />}
    </header>
  );
}

// New Space: Name, then Folder, which follows the name (<the usual parent>/<name-slug>) until it is edited by hand;
// emptied, it follows again. Below, the folders chats outside Spaces ran in; a tap puts one in Folder.
export function NewSpaceScreen() {
  const open = useApp((s) => !!s.mobile.newSpace);
  if (!open) return null;
  return <NewSpaceInner />;
}

function NewSpaceInner() {
  const spaces = useApp((s) => s.spaces);
  const agents = useApp((s) => s.agents);
  const suggestions = useMemo(() => suggestSpaceFolders(agents, spaces), [agents, spaces]);
  const [title, setTitle] = useState('');
  const [typed, setTyped] = useState(''); // the folder as edited by hand; '' = it follows the name
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // {message, spaceId?}
  const nameRef = useRef(null);
  const folder = typed || defaultSpaceFolder(spaces, title);
  const note = useFolderNote(typed);
  useEffect(() => nameRef.current?.focus(), []);
  useEsc(true, closeNewSpaceScreen);
  const ready = !!title.trim() && !!folder.trim() && !busy;
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const space = await createSpace({ title: title.trim(), root: folder.trim() });
      setMobile({ newSpace: false, screen: 'space', spaceId: space.id });
    } catch (e) {
      setError({ message: e?.message || String(e), spaceId: e?.code === 'exists' ? e.body?.spaceId : null });
      setBusy(false);
    }
  };
  const onKey = (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  const existing = error?.spaceId ? spaces.find((x) => x.id === error.spaceId) : null;
  return (
    <div className="m-switcher m-create" role="dialog" aria-label="New Space" onKeyDown={onKey}>
      <CreateTop
        title="New Space"
        onCancel={closeNewSpaceScreen}
        action={
          <button type="button" className="m-create-go" disabled={!ready} onClick={submit}>
            {busy ? <Spinner size={12} /> : 'Create'}
          </button>
        }
      />
      <div className="m-create-body">
        <p className="m-create-hint">A Space is a folder you work in. The folders inside it are its projects, and the chats that ran there show up in it.</p>
        <label className="m-field">
          <span className="m-field-label">Name</span>
          <input
            ref={nameRef}
            className="m-input m-ns-name"
            placeholder="Acme"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="m-field">
          <span className="m-field-label">Folder</span>
          <input
            className="m-input m-ns-folder"
            placeholder="~/work/acme"
            value={folder}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
          />
        </label>
        {error && (
          <div className="m-create-error" role="alert">
            {error.message}
            {existing && (
              <button type="button" className="m-create-link" onClick={() => setMobile({ newSpace: false, screen: 'space', spaceId: existing.id })}>
                Open {existing.title}
              </button>
            )}
          </div>
        )}
        {note && <p className={`m-create-hint m-folder-note${note.warn ? ' warn' : ''}`} role="status">{note.text}</p>}
        <p className="m-create-hint">The folder that holds your projects. A folder that does not exist yet is created.</p>
        {suggestions.length > 0 && (
          <>
            <div className="m-section">Folders of chats outside your Spaces</div>
            {suggestions.map((f) => (
              <button
                key={f.path}
                type="button"
                className="m-row m-ns-sugg"
                onClick={() => {
                  setTyped(shortPath(f.path));
                  if (!title.trim()) setTitle(folderTitle(f.path));
                  setError(null);
                }}
              >
                <Icon name="folder" size={16} className="m-chev" />
                <div className="m-row-main">
                  <div className="m-row-name">{shortPath(f.path)}</div>
                  <div className="m-row-sub">
                    {plural(f.chats, 'chat')}
                    {f.projects ? ` · ${plural(f.projects, 'project')}` : ''}
                  </div>
                </div>
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// New project: a name field at the top of a Space's Active section ("+" in its header). Created, the project stays
// in Active though it has no chats yet; nothing else opens. Esc, ✕ or Create with no name cancels.
export function NewProjectField({ space, onDone }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  const submit = async () => {
    if (busy) return;
    if (!name.trim()) return onDone();
    setBusy(true);
    setError('');
    try {
      const project = await createProject(space.id, name.trim());
      onDone(project?.id);
    } catch (e) {
      setError(e?.message || String(e));
      setBusy(false);
    }
  };
  return (
    <div className="m-np">
      <div className="m-np-line">
        <input
          ref={ref}
          className="m-input m-np-name"
          placeholder="project name, e.g. website"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onDone();
            }
          }}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
        />
        <button type="button" className="btn primary m-np-go" disabled={busy} onClick={submit}>
          {busy ? <Spinner size={10} /> : 'Create'}
        </button>
        <button type="button" className="m-np-x" aria-label="Cancel" title="Cancel" onClick={onDone} data-back="form">
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className={error ? 'm-create-error' : 'm-create-hint'} role={error ? 'alert' : undefined}>
        {error || `A new folder in ${shortPath(space.root)}`}
      </div>
    </div>
  );
}

// The New chat form as a sheet of its own (the desktop shows it in the sidebar), with the Space to start it in.
export function NewChatScreen() {
  const form = useApp((s) => s.newForm);
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const space = form ? spaces.find((x) => x.id === form.spaceId) : null;
  useEsc(!!form && !!space, closeNewForm);
  if (!form || !space) return null;
  const choices = visibleSpaces({ spaces, settings: { showOther } }).filter((x) => !x.virtual);
  return (
    <div className="m-switcher m-create m-new-chat" role="dialog" aria-label="New chat">
      <CreateTop title="New chat" sub={form.projectId ? `${space.title} › ${projectTitle(space, form.projectId)}` : space.title} onCancel={closeNewForm} />
      <div className="m-create-body">
        {choices.length > 1 && (
          <label className="m-field m-nc-space">
            <span className="m-field-label">Space</span>
            <select className="m-input" value={space.id} onChange={(e) => openNewForm({ spaceId: e.target.value, projectId: null })}>
              {choices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <NewAgentForm key={form.nonce} form={form} space={space} />
      </div>
    </div>
  );
}
