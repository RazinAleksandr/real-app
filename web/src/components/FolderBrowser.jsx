// Choose… in a page without Real.app (a browser, Real on a server), or for another computer (New Space's Where): the
// folders of that computer, one folder at a time (GET /api/dirs, with `machine` asked through this Real). A click opens
// a folder, ".." goes up, Use This Folder picks the one shown. Real.app keeps its own folder panel for this Mac
// (pickFolder in app.js).
import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import { Spinner } from './common.jsx';

// "~/work/acme" for a path in that computer's home folder.
const tilde = (p, home) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);

export function FolderBrowser({ start = '', machine = null, onPick, onCancel }) {
  const [view, setView] = useState(null); // { path, home, parent, dirs, truncated }
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef(null);

  const load = async (p, withHidden = hidden, fallback = false) => {
    setBusy(true);
    try {
      const v = await api.dirs(p, withHidden, machine);
      setView(v);
      setError('');
      listRef.current?.scrollTo?.(0, 0);
    } catch (e) {
      // the folder typed in the dialog may not exist yet: start at the home folder instead
      if (fallback) return load('', withHidden);
      setError(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    load(start.trim(), false, !!start.trim());
  }, []);
  useEffect(() => {
    listRef.current?.querySelector('button')?.focus();
  }, [view?.path]);

  const open = (name) => load(`${view.path}/${name}`);
  // Esc closes the browser, not the dialog; Enter in it never creates the Space.
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Enter') e.stopPropagation();
  };

  return (
    <div className="fb" onKeyDown={onKeyDown}>
      <div className="fb-path" title={view?.path}>
        <Icon name="folder" size={14} />
        <span className="fb-path-text">{view ? tilde(view.path, view.home) : start || '~'}</span>
        {busy && <Spinner size={10} />}
      </div>
      <div className="fb-list" ref={listRef} role="list" aria-label="Folders">
        {view?.parent && (
          <button type="button" role="listitem" className="ns-sugg fb-up" onClick={() => load(view.parent)} title="Up one folder">
            <span className="ns-sugg-path">..</span>
          </button>
        )}
        {view?.dirs.map((name) => (
          <button key={name} type="button" role="listitem" className="ns-sugg fb-dir" onClick={() => open(name)}>
            <Icon name="folder" size={14} />
            <span className="ns-sugg-path">{name}</span>
          </button>
        ))}
        {view && !view.dirs.length && <div className="fb-empty">No folders here</div>}
        {view?.truncated && <div className="fb-empty">Only the first {view.dirs.length} folders are shown</div>}
      </div>
      {error && (
        <p className="ns-error" role="alert">
          {error}
        </p>
      )}
      <div className="fb-foot">
        <label className="fb-hidden">
          <input
            type="checkbox"
            checked={hidden}
            onChange={(e) => {
              setHidden(e.target.checked);
              if (view) load(view.path, e.target.checked);
            }}
          />
          Show hidden folders
        </label>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn primary fb-use" disabled={!view} onClick={() => onPick(view.path)}>
          Use This Folder
        </button>
      </div>
    </div>
  );
}
