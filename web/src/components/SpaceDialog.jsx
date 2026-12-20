// Create a Space from a folder, or rename it without changing where its chats run.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, closeNewSpace, createSpace, renameSpace, openNewSpace, updateSettings, selectSpace, inspectFolder } from '../state.js';
import { isApp, pickFolder, canTryDemo, tryDemo } from '../app.js';
import { suggestSpaceFolders, folderTitle, shortPath, cx } from '../lib.js';
import { Spinner } from './common.jsx';
import { FolderBrowser } from './FolderBrowser.jsx';
import { useFocusReturn } from '../focus.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Folders where chats in no Space ran, as one-click starts for the New Space dialog.
function useSuggestions() {
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  return useMemo(() => suggestSpaceFolders(agents, spaces), [agents, spaces]);
}

function SuggestionList({ items, onPick, current }) {
  return (
    <div className="ns-suggest" role="list">
      {items.map((f) => (
        <button
          key={f.path}
          type="button"
          role="listitem"
          className={cx('ns-sugg', current === shortPath(f.path) && 'on')}
          onClick={() => onPick(f)}
          title={`New Space from ${f.path}`}
        >
          <Icon name="folder" size={14} />
          <span className="ns-sugg-path">{shortPath(f.path)}</span>
          <span className="ns-sugg-meta">
            {plural(f.chats, 'chat')}
            {f.projects ? ` · ${plural(f.projects, 'project')}` : ''}
          </span>
        </button>
      ))}
    </div>
  );
}

// What the folder would make, said before the Space is made: a repository's folders (src, docs) would become its
// projects; a folder of one repository's copies would be one project, the whole Space; copies among other folders
// show as one project. Asked once the typing stops.
const names = (list) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(', ').replace(/, ([^,]*)$/, ' and $1'));
export function useFolderNote(folder) {
  const [note, setNote] = useState(null);
  useEffect(() => {
    const p = folder.trim();
    setNote(null);
    if (!p) return undefined;
    let live = true;
    const t = setTimeout(() => {
      inspectFolder(p).then((r) => {
        if (!live || !r?.exists) return;
        const at = shortPath(r.path);
        if (r.repository) setNote({ warn: true, text: `${at} is a Git repository: its folders (src, docs) would become projects. Pick the folder that holds it.` });
        else if (r.holdsCopies) setNote({ warn: true, text: `The folders in ${at} are copies of one repository. Pick the folder above it, so they show as one project there.` });
        else if (r.copies?.length) setNote({ warn: false, text: r.copies.map((c) => `${names(c)} are copies of one repository: they show as one project.`).join(' ') });
      }).catch(() => {});
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [folder]);
  return note;
}

// New Space: a folder and a name. The folder's subfolders become its projects; chats that ran in it move in.
export function SpaceDialog() {
  const d = useApp((s) => s.spaceDialog);
  if (!d) return null;
  return <SpaceDialogInner key={d.nonce} d={d} />;
}

function SpaceDialogInner({ d }) {
  const renaming = !!d.id;
  const suggestions = useSuggestions();
  const [root, setRoot] = useState(d.root ? shortPath(d.root) : '');
  const [title, setTitle] = useState(d.title || (d.root ? folderTitle(d.root) : ''));
  const [named, setNamed] = useState(!!d.title); // the user typed a name: the folder no longer changes it
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [browsing, setBrowsing] = useState(false); // Choose… without Real.app: the server's folders below the field
  const rootRef = useRef(null);
  const titleRef = useRef(null);
  const dialogRef = useRef(null);
  useFocusReturn(dialogRef);
  const app = isApp();
  const note = useFolderNote(renaming ? '' : root);

  useEffect(() => {
    const el = d.id || d.root ? titleRef.current : rootRef.current;
    el?.focus();
    if (d.id || d.root) el?.select();
  }, [d]);
  // Esc closes from anywhere (after a refused Create the focus may be on nothing).
  useEffect(() => {
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closeNewSpace();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);

  const setFolder = (p) => {
    setRoot(shortPath(p));
    if (!named) setTitle(folderTitle(p));
    setError('');
  };
  const choose = async () => {
    if (!app) return setBrowsing(true);
    const p = await pickFolder(root);
    if (p) {
      setFolder(p);
      titleRef.current?.focus();
    }
  };
  const ready = (renaming || !!root.trim()) && !!title.trim();
  const submit = async () => {
    if (busy) return;
    if (!renaming && !root.trim()) return rootRef.current?.focus();
    if (!title.trim()) return titleRef.current?.focus();
    setBusy(true);
    setError('');
    try {
      if (renaming) await renameSpace(d.id, title.trim());
      else await createSpace({ title: title.trim(), root: root.trim() });
    } catch (e) {
      setError(e?.message || String(e));
      setBusy(false);
      // the field to fix: the name only when the server says so
      setTimeout(() => (renaming || /title/.test(e?.code || '') ? titleRef : rootRef).current?.focus(), 0);
    }
  };
  const onKey = (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="modal-backdrop" onKeyDown={onKey} onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), closeNewSpace())}>
      <div ref={dialogRef} className="modal ns-dialog" role="dialog" aria-labelledby="ns-title">
        <h3 id="ns-title">{renaming ? 'Rename Space' : 'New Space'}</h3>
        {!renaming && (
          <>
            <p className="muted">A Space is a folder you work in. The folders inside it are its projects, and the chats that ran there show up in it.</p>
            <label className="ns-label" htmlFor="ns-root">
              Folder
            </label>
            <div className="ns-row">
              <input
                id="ns-root"
                ref={rootRef}
                className="input ns-root"
                placeholder="~/work/acme"
                value={root}
                onChange={(e) => {
                  setRoot(e.target.value);
                  if (!named) setTitle(folderTitle(e.target.value));
                  setError('');
                }}
                spellCheck={false}
                autoComplete="off"
              />
              <button type="button" className="btn ns-choose" onClick={choose} disabled={browsing}>
                Choose…
              </button>
            </div>
            {browsing && (
              <FolderBrowser
                start={root}
                onCancel={() => {
                  setBrowsing(false);
                  rootRef.current?.focus();
                }}
                onPick={(p) => {
                  setBrowsing(false);
                  setFolder(p);
                  titleRef.current?.focus();
                }}
              />
            )}
            {!browsing && <div className="ns-hint">The folder that holds your projects.</div>}
            {note && (
              <p className={cx('ns-note', note.warn && 'warn')} role="status">
                {note.text}
              </p>
            )}
            {!browsing && suggestions.length > 0 && (
              <>
                <div className="ns-hint">From your chats</div>
                <SuggestionList items={suggestions} current={root.trim()} onPick={(f) => setFolder(f.path)} />
              </>
            )}
            {!browsing && <div className="ns-hint">Or type a path. A folder that does not exist yet is created.</div>}
          </>
        )}
        <label className="ns-label" htmlFor="ns-title-input">
          Name
        </label>
        <input
          id="ns-title-input"
          ref={titleRef}
          className="input ns-name"
          placeholder="Acme"
          maxLength={60}
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            setNamed(!!e.target.value.trim());
            setError('');
          }}
          spellCheck={false}
          autoComplete="off"
        />
        {error && (
          <p className="ns-error" role="alert">
            {error}
          </p>
        )}
        <div className="btn-row right">
          <button type="button" className="btn" onClick={closeNewSpace}>
            Cancel
          </button>
          <button type="button" className="btn primary ns-create" onClick={submit} disabled={busy || !ready}>
            {busy ? <Spinner size={10} /> : renaming ? 'Save Name' : 'Create Space'}
          </button>
        </div>
      </div>
    </div>
  );
}

// The sidebar before the first Space: what a Space is, New Space, and the folders the user's chats ran in.
export function StartPanel() {
  const suggestions = useSuggestions();
  const loose = useApp((s) => s.agents.filter((a) => a.spaceId === 'other' && !a.archived).length);
  const alone = useApp((s) => s.narrow); // no start screen beside it, which has Try the Demo (Home.jsx)
  return (
    <div className="start-panel">
      <h2>Start with a Space</h2>
      <p>
        A Space is a folder you work in, such as <code>~/work/acme</code>. The folders inside it are its projects, and every
        Claude Code or Codex chat that ran there shows up in it. You can also start Antigravity, Qwen Code, Kimi Code and OpenCode chats here.
      </p>
      <div className="start-actions">
        <div className="start-btns">
          <button type="button" className="btn primary start-new" onClick={() => openNewSpace()}>
            <Icon name="plus" size={13} /> New Space…
          </button>
          {alone && canTryDemo() && (
            <button type="button" className="btn" onClick={tryDemo} title="Sample chats, to look around">
              Try the Demo
            </button>
          )}
        </div>
        {suggestions.length > 0 && (
          <>
            <div className="ns-hint start-from">Or start from a folder your chats ran in</div>
            <SuggestionList items={suggestions} onPick={(f) => openNewSpace({ root: f.path })} />
          </>
        )}
      </div>
      {loose > 0 && (
        <button
          type="button"
          className="link start-other"
          onClick={() => {
            updateSettings({ showOther: true });
            selectSpace('other');
          }}
        >
          See all {plural(loose, 'chat')} first
        </button>
      )}
    </div>
  );
}
