// Create a Space from a folder, on this computer or another one in this Real (Where), or change its settings (Space
// Settings: its name, closed to other Spaces or not) without changing where its chats run.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, getState, closeNewSpace, createSpace, saveSpaceSettings, openNewSpace, updateSettings, selectSpace, inspectFolder, openConnectServer, machineStatus,
  sshHosts, connectFromWhere,
} from '../state.js';
import { RELAY_MODE } from '../api.js';
import { isApp, pickFolder, canTryDemo, tryDemo } from '../app.js';
import { suggestSpaceFolders, folderTitle, shortPath, cx, isServerHost, hostName } from '../lib.js';
import { Spinner } from './common.jsx';
import { FolderBrowser } from './FolderBrowser.jsx';
import { useFocusReturn } from '../focus.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Folders where chats in no Space ran, as one-click starts for the New Space dialog: those of one computer (machine:
// its short id; null for this one).
function useSuggestions(machine = null) {
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  return useMemo(() => {
    const on = (x) => (x.machine || null) === machine;
    return suggestSpaceFolders(agents.filter(on), spaces.filter(on));
  }, [agents, spaces, machine]);
}

// What an offline computer says in Where, short (the tooltip has the whole state).
const WHERE_STATE = { offline: 'offline', connecting: 'connecting…', failed: 'removed there' };

// Where: this computer, the computers added to this Real, then the hosts of ~/.ssh/config not added yet. One that is
// not online cannot be picked. Picking a host connects it right here over SSH (as Add Computer… does): "Connecting to
// build-box…", then it is picked, and Choose… lists its folders. A host that fails says why under its row and can be
// picked again. Add Computer… at the end is for a host that is not in the config, or a pairing link.
function WhereList({ machine, hosts, onPick, onAdd }) {
  const machines = useApp((s) => s.machines);
  const [joining, setJoining] = useState(null); // the host being connected
  const [failed, setFailed] = useState({}); // host → { text, docs }
  const here = isServerHost() ? 'This computer' : `This ${hostName()}`; // This Mac, This PC
  const added = (h) => machines.some((mc) => mc.ssh === h.host || mc.name === h.host);
  const fresh = hosts.filter((h) => !h.machine && !added(h));
  if (!machines.length && !fresh.length && !onAdd) return null; // a phone through the relay, and no other computer
  const join = async (host) => {
    if (joining) return;
    setJoining(host);
    setFailed((f) => ({ ...f, [host]: null }));
    try {
      const mc = await connectFromWhere(host);
      if (mc.status === 'online') onPick(mc.short);
      else setFailed((f) => ({ ...f, [host]: { text: `${host} joined, but it is offline now. Pick it when it is back.` } }));
    } catch (e) {
      setFailed((f) => ({ ...f, [host]: { text: e?.message || String(e), docs: e?.body?.docs || null } }));
    } finally {
      setJoining(null);
    }
  };
  // ↑ ↓ move between the rows, as in a list of radio buttons
  const onKeyDown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...e.currentTarget.querySelectorAll('button:not(:disabled)')];
    const i = rows.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length].focus();
  };
  const row = ({ key, on, off = false, icon, name, meta, title, data, run }) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={on}
      className={cx('ns-sugg ns-where-opt', on && 'on', off && 'off')}
      {...data}
      disabled={(off && !on) || (!!joining && key !== `h:${joining}`)}
      title={title}
      onClick={run}
    >
      <Icon name={icon} size={14} />
      <span className="ns-where-name">{name}</span>
      {meta && <span className="ns-sugg-meta">{meta}</span>}
    </button>
  );
  return (
    <>
      <div className="ns-label" id="ns-where-label">Where</div>
      <div className="ns-where" role="radiogroup" aria-labelledby="ns-where-label" onKeyDown={onKeyDown}>
        {row({ key: 'here', on: !machine, icon: 'desktop', name: here, title: `A Space on ${here.toLowerCase()}`, data: { 'data-machine': '' }, run: () => onPick(null) })}
        {machines.map((mc) => {
          const off = mc.status !== 'online';
          return row({
            key: `m:${mc.id}`, on: machine === mc.short, off, icon: 'globe', name: mc.name,
            meta: off ? WHERE_STATE[mc.status] || 'offline' : null,
            title: off ? `${mc.name}: ${machineStatus(mc)}` : `A Space on ${mc.name}`,
            data: { 'data-machine': mc.short }, run: () => onPick(mc.short),
          });
        })}
        {fresh.map((h) => {
          const at = h.hostName ? `${h.user ? `${h.user}@` : ''}${h.hostName}` : h.user ? `${h.user}@${h.host}` : '';
          const busy = joining === h.host;
          const err = failed[h.host];
          return (
            <div key={`h:${h.host}`} className="ns-where-host">
              {row({
                key: `h:${h.host}`, on: false, icon: 'globe', name: h.host,
                meta: busy ? <><Spinner size={10} /> Connecting to {h.host}…</> : at,
                title: `From ~/.ssh/config: Real signs in over SSH with your keys and ${h.host} joins this Real`,
                data: { 'data-host': h.host }, run: () => join(h.host),
              })}
              {err && (
                <p className="ns-where-err" role="alert" ref={(el) => el?.scrollIntoView({ block: 'nearest' })}>
                  {err.text}
                  {err.docs && (
                    <button type="button" className="link" onClick={() => window.open(err.docs, '_blank', 'noopener')}>
                      How to set up Real on a server
                    </button>
                  )}
                </p>
              )}
            </div>
          );
        })}
        {onAdd && (
          <button type="button" className="ns-sugg ns-where-add" disabled={!!joining} onClick={onAdd} title="Real on another computer: a host not in ~/.ssh/config, or a pairing link">
            <Icon name="plus" size={14} />
            <span className="ns-where-name">Add Computer…</span>
          </button>
        )}
      </div>
    </>
  );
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
export function useFolderNote(folder, machine = null) {
  const [note, setNote] = useState(null);
  useEffect(() => {
    const p = folder.trim();
    setNote(null);
    if (!p) return undefined;
    let live = true;
    const t = setTimeout(() => {
      inspectFolder(p, machine).then((r) => {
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
  }, [folder, machine]);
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
  const [machine, setMachine] = useState(d.machine || null); // Where: null for this computer
  const where = useApp((s) => (machine ? s.machines.find((x) => x.short === machine) : null));
  const suggestions = useSuggestions(machine);
  const [root, setRoot] = useState(d.root ? shortPath(d.root) : '');
  const [title, setTitle] = useState(d.title || (d.root ? folderTitle(d.root) : ''));
  const [named, setNamed] = useState(!!d.title); // the user typed a name: the folder no longer changes it
  const [closed, setClosed] = useState(!!d.closed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [browsing, setBrowsing] = useState(false); // Choose… without Real.app or on another computer: its folders below the field
  const rootRef = useRef(null);
  const titleRef = useRef(null);
  const dialogRef = useRef(null);
  useFocusReturn(dialogRef);
  const app = isApp();
  const note = useFolderNote(renaming ? '' : root, machine);
  // the hosts of ~/.ssh/config for Where (this computer's page only: not through the relay, not on the phone)
  const [hosts, setHosts] = useState([]);
  useEffect(() => {
    if (renaming || RELAY_MODE || getState().isMobile) return undefined;
    let live = true;
    sshHosts().then((h) => live && Array.isArray(h) && setHosts(h), () => {});
    return () => {
      live = false;
    };
  }, [renaming]);
  // another computer's folders: a path from this one means nothing there
  const pickWhere = (m) => {
    if (m === machine) return;
    setMachine(m);
    setBrowsing(false);
    setRoot('');
    if (!named) setTitle('');
    setError('');
    rootRef.current?.focus();
  };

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
    if (!app || machine) return setBrowsing(true);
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
      if (renaming) await saveSpaceSettings(d.id, { title: title.trim(), closed });
      else await createSpace({ title: title.trim(), root: root.trim(), machine });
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
        <h3 id="ns-title">{renaming ? 'Space Settings' : 'New Space'}</h3>
        {!renaming && (
          <>
            <p className="muted">A Space is a folder you work in. The folders inside it are its projects, and the chats that ran there show up in it.</p>
            <WhereList
              machine={machine}
              hosts={hosts}
              onPick={pickWhere}
              onAdd={RELAY_MODE ? null : () => openConnectServer({ root: '', title: named ? title : '' })}
            />
            <label className="ns-label" htmlFor="ns-root">
              {where ? `Folder on ${where.name}` : 'Folder'}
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
                key={machine || 'here'}
                machine={machine}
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
                <div className="ns-hint">{where ? `From your chats on ${where.name}` : 'From your chats'}</div>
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
        {renaming && d.closed !== undefined && (
          <div className="ns-closed">
            <div>
              <div className="ns-label" id="ns-closed-label">Closed to other Spaces</div>
              <div className="ns-hint" id="ns-closed-hint">
                Chats of other Spaces do not see this Space in Real and cannot write to it. Its own chats work as before.
                Agents run under your user account, so they can still read this Space's files on disk.
              </div>
            </div>
            <button type="button" role="switch" aria-checked={closed} aria-labelledby="ns-closed-label" aria-describedby="ns-closed-hint" className={cx('sp-switch', closed && 'on')} onClick={() => setClosed(!closed)}>
              <span />
            </button>
          </div>
        )}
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
            {busy ? <Spinner size={10} /> : renaming ? 'Save' : 'Create Space'}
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
        Claude Code or Codex chat that ran there shows up in it. You can also start Antigravity, Qwen Code, Kimi Code, OpenCode and Orbit chats here.
      </p>
      <div className="start-actions">
        <div className="start-btns">
          <button type="button" className="btn primary start-new" onClick={() => openNewSpace()}>
            <Icon name="plus" size={13} /> New Space…
          </button>
          {!RELAY_MODE && (
            <button type="button" className="btn start-connect" onClick={() => openConnectServer()} title="Real on another computer, over SSH">
              <Icon name="globe" size={13} /> Add Computer…
            </button>
          )}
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
