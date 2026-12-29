import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, getState, renameChat, branchChat, closeContextMenu, dismissToast, errorToast, resolveDialog, closeQuickPick } from '../state.js';
import { cx, shortPath, fuzzyScore, windowsNeed } from '../lib.js';
import { needWindow, isApp } from '../app.js';
import { Spinner } from './common.jsx';
import { AcceptDialog } from './Permissions.jsx';
import { useFocusReturn } from '../focus.js';
import { copy } from '../menus.js';
import { useStarAsk, starFromCard, starLater, starNever } from '../star.js';

export function ContextMenu() {
  const menu = useApp((s) => s.contextMenu);
  if (!menu) return null;
  return <ContextMenuInner key={`${menu.x},${menu.y}`} menu={menu} />;
}

function ContextMenuInner({ menu }) {
  const ref = useRef(null);
  useFocusReturn(ref);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const items = menu.items.filter(Boolean);
  const actionable = items.map((it, i) => (!it.separator && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const [sel, setSel] = useState(-1);
  // Icons, when any item has one: a column of them, the labels aligned after it (as macOS draws a menu).
  const hasIcons = items.some((it) => it.icon);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4));
    const top = Math.max(4, menu.y + r.height > window.innerHeight - 4 ? menu.y - r.height : menu.y);
    setPos({ left, top });
    const opener = document.activeElement;
    el.focus();
    // Closed with the keyboard still in it, or nowhere (a copy through a hidden field): back to where it was, so the next
    // key (Esc in a note) is heard there. An item that moved the focus itself keeps it.
    return () => {
      const at = document.activeElement;
      if ((!at || at === document.body || el.contains(at)) && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [menu]);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) closeContextMenu();
    };
    const onBlur = () => closeContextMenu();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, []);

  const run = (it) => {
    closeContextMenu();
    if (it && it.run && !it.disabled) it.run();
  };

  const onKey = (e) => {
    const pos = actionable.indexOf(sel);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel(actionable[(pos + 1) % actionable.length]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel(actionable[(pos - 1 + actionable.length) % actionable.length]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (sel >= 0) run(items[sel]);
    }
  };

  return (
    <div className="context-menu" ref={ref} style={pos} tabIndex={-1} role="menu" onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it.separator ? (
          i > 0 && i < items.length - 1 && !items[i - 1].separator ? <div key={i} className="cm-sep" /> : null
        ) : (
          <button
            type="button"
            role="menuitem"
            key={i}
            className={cx('cm-item', sel === i && 'sel', it.danger && 'danger')}
            disabled={it.disabled}
            title={it.hint}
            onMouseEnter={() => setSel(i)}
            onClick={() => run(it)}
          >
            <span>
              {'checked' in it && <span className="cm-check">{it.checked ? '✓' : ''}</span>}
              {hasIcons && (it.icon ? <Icon name={it.icon} size={14} className="cm-icon" /> : <span className="cm-icon-gap" />)}
              {it.label}
            </span>
            {it.kbd && <span className="cm-kbd">{it.kbd}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const star = useStarAsk();
  if (!toasts.length && !star.open) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {star.open && <StarAsk ui={star} />}
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', `toast-${t.kind}`)}>
          {t.spinner ? (
            <span className="toast-spin">
              <Spinner size={10} />
            </span>
          ) : (
            <span className={cx('toast-mark', `mark-${t.kind}`)} />
          )}
          <div className={cx('toast-body', t.onClick && 'can-open')} {...(t.onClick && { role: 'button', tabIndex: 0, onClick: () => (dismissToast(t.id), t.onClick()), onKeyDown: (e) => e.key === 'Enter' && (dismissToast(t.id), t.onClick()) })}>
            <div className="toast-title">{t.title}</div>
            {t.body && <div className={cx('toast-text', t.mono && 'mono')}>{t.body}</div>}
            {t.actions && (
              <div className="toast-actions">
                {t.actions.map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    className="btn small"
                    onClick={() => {
                      if (!a.keep) dismissToast(t.id);
                      a.run();
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
            {t.command && (
              <div className="toast-actions">
                <button type="button" className="btn small" onClick={() => copy(t.command)}>
                  Copy Command
                </button>
              </div>
            )}
          </div>
          <button type="button" className="icon-btn toast-close" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}

// "Enjoying Real?" (web/src/star.js): the GitHub star card, on top of the toasts. It never takes the focus.
function StarAsk({ ui }) {
  return (
    <aside className="toast star-ask" aria-labelledby="star-ask-title">
      <span className="star-ask-mark">
        <Icon name="star" size={14} />
      </span>
      <div className="toast-body">
        <div className="toast-title" id="star-ask-title">{ui.thanks ? 'Thank you!' : 'Enjoying Real?'}</div>
        <div className="toast-text">
          {ui.thanks
            ? 'Real is starred on GitHub. It helps other developers find it.'
            : 'Real is open source. If it helped today, a GitHub star helps other developers find it.'}
        </div>
        {!ui.thanks && (
          <div className="toast-actions">
            <button type="button" className="btn small star-ask-star" onClick={starFromCard} disabled={ui.busy}>
              <Icon name={ui.mode === 'web' ? 'globe' : 'star'} size={12} />
              {ui.busy ? 'Starring…' : ui.mode === 'web' ? 'Open GitHub' : 'Star on GitHub'}
            </button>
            <button type="button" className="btn small star-ask-later" onClick={starLater} disabled={ui.busy}>Later</button>
            <button type="button" className="star-ask-never" onClick={starNever} disabled={ui.busy}>Don’t ask again</button>
          </div>
        )}
      </div>
      {!ui.thanks && (
        <button type="button" className="icon-btn toast-close" aria-label="Later" title="Later" onClick={starLater} disabled={ui.busy}>
          <Icon name="close" size={12} />
        </button>
      )}
    </aside>
  );
}

// Rename Chat, and Branch Chat (the same dialog; there the name may stay empty: the agent names the branch).
function RenameChatDialog({ dialog }) {
  const branch = dialog.kind === 'branch';
  const [name, setName] = useState(dialog.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const box = useRef(null);
  useFocusReturn(box);
  useEffect(() => { input.current.focus(); input.current.select(); }, []); // not autoFocus: it is there before useFocusReturn looks
  const close = () => resolveDialog(false);
  const submit = async e => {
    e.preventDefault();
    const value = name.trim();
    if ((!value && !branch) || busy) return;
    if (!branch && value === dialog.name) return close();
    setBusy(true);
    try {
      await (branch ? branchChat(dialog.id, value) : renameChat(dialog.id, value));
      if (getState().dialog === dialog) close();
    } catch (e) {
      if (branch && getState().dialog !== dialog) return errorToast(e, 'Could not branch chat');
      setError(e.message);
      setBusy(false);
      input.current?.focus();
    }
  };
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && close()} onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
      <form ref={box} className="modal" role="dialog" aria-modal="true" aria-labelledby="rename-title" onSubmit={submit}>
        <h3 id="rename-title">{branch ? 'Branch Chat' : 'Rename Chat'}</h3>
        {branch && <p className="muted">A new chat with {dialog.from}’s conversation so far. {dialog.from} goes on as it is.</p>}
        <input ref={input} className="input rename-input" aria-label="Chat name" value={name} placeholder={branch ? 'Name (optional)' : undefined}
          onChange={e => { setName(e.target.value); setError(''); }} readOnly={busy} />
        {error && <p className="muted" role="alert">{error}</p>}
        <div className="btn-row right">
          <button type="button" className="btn" onClick={close} data-back>Cancel</button>
          <button type="submit" className="btn primary" disabled={(!branch && !name.trim()) || busy}>{branch ? 'Branch' : 'Rename'}</button>
        </div>
      </form>
    </div>
  );
}

// After Close: the windows it left open because they have unsaved changes. The list follows the Space, so a window
// closed here or in its editor leaves it; the dialog closes itself when none is left.
function NeedYouDialog({ dialog }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === dialog.spaceId));
  const need = windowsNeed(space);
  const [busy, setBusy] = useState(null);
  const doneRef = useRef(null);
  useEffect(() => { doneRef.current?.focus(); }, []);
  useEffect(() => { if (!need.length) resolveDialog(false); }, [need.length]);
  if (!space || !need.length) return null;
  const run = async (folder, action) => {
    setBusy(`${folder}:${action}`);
    await needWindow(space.id, folder, action);
    setBusy(null);
  };
  const files = (n) => (n.files.length ? `${n.files.length === 1 ? '1 unsaved file' : `${n.files.length} unsaved files`}: ${n.files.slice(0, 3).join(', ')}${n.files.length > 3 ? ', …' : ''}` : n.reason || 'Unsaved changes');
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && resolveDialog(false)} onKeyDown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); resolveDialog(false); }
    }}>
      <div className="modal need-dialog" role="dialog" aria-modal="true" aria-labelledby="need-title">
        <h3 id="need-title">{space.title}: {need.length === 1 ? '1 window needs you' : `${need.length} windows need you`}</h3>
        <p className="muted">The other windows are saved and closed. {need.length === 1 ? 'This one has' : 'These have'} unsaved changes, so Real left {need.length === 1 ? 'it' : 'them'} open.</p>
        {need.map((n) => (
          <div key={n.folder} className="need-row">
            <Icon name="code" size={16} className="need-icon" />
            <div className="need-text">
              <div className="need-title">{n.app} · {n.title}</div>
              <div className="need-files">{files(n)}</div>
            </div>
            <button type="button" className="btn" disabled={!!busy} onClick={() => run(n.folder, 'show')}>Show</button>
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => run(n.folder, 'save')}>
              {busy === `${n.folder}:save` ? <Spinner size={10} /> : null}Save All and Close
            </button>
          </div>
        ))}
        <div className="need-foot">
          <span className="need-hint">{isApp() ? `${need.length === 1 ? 'Its desktop stays' : 'Their desktops stay'} until ${need.length === 1 ? 'it closes' : 'they close'}.` : ''}</span>
          <button type="button" className="btn" ref={doneRef} onClick={() => resolveDialog(false)}>Done</button>
        </div>
      </div>
    </div>
  );
}

// Modal dialog: 409 {error:"untrusted"} (trust the folder, then the caller retries) or a yes/no question.
export function Dialog() {
  const dialog = useApp((s) => s.dialog);
  const [busy, setBusy] = useState(false);
  const okRef = useRef(null);
  const box = useRef(null);
  useFocusReturn(box, !!dialog && !['rename', 'branch', 'accept'].includes(dialog.kind));
  useEffect(() => {
    setBusy(false);
    if (dialog) setTimeout(() => okRef.current?.focus(), 0);
  }, [dialog]);
  if (!dialog) return null;
  if (dialog.kind === 'accept') return <AcceptDialog key={dialog.key} dialog={dialog} />;
  if (dialog.kind === 'rename' || dialog.kind === 'branch') return <RenameChatDialog key={`${dialog.kind}:${dialog.id}`} dialog={dialog} />;
  if (dialog.kind === 'need') return <NeedYouDialog key={`need:${dialog.spaceId}`} dialog={dialog} />;
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      resolveDialog(false);
    }
  };
  if (dialog.kind === 'confirm') {
    return (
      <div className="modal-backdrop" onKeyDown={onKey} onMouseDown={(e) => e.target === e.currentTarget && resolveDialog(false)}>
        <div ref={box} className="modal" role="alertdialog" aria-labelledby="dlg-title" aria-describedby="dlg-body">
          <h3 id="dlg-title">{dialog.title}</h3>
          <div id="dlg-body" className="muted">
            {[dialog.body].flat().map((text, i) => <p key={i}>{text}</p>)}
          </div>
          <div className="btn-row right">
            <button type="button" ref={dialog.danger ? okRef : undefined} className="btn" onClick={() => resolveDialog(false)} data-back>
              Cancel
            </button>
            <button type="button" ref={dialog.danger ? undefined : okRef} className={cx('btn', dialog.danger ? 'danger' : 'primary')} onClick={() => resolveDialog(true)}>
              {dialog.ok || 'OK'}
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="modal-backdrop" onKeyDown={onKey} onMouseDown={(e) => e.target === e.currentTarget && resolveDialog(false)}>
      <div ref={box} className="modal" role="alertdialog" aria-labelledby="dlg-title">
        <h3 id="dlg-title">The agent has not trusted {shortPath(dialog.path) || 'this folder'} yet</h3>
        <p className="muted">
          The agent asks once per folder before it runs there. Trusting it records the folder as trusted for the agent (the same as
          answering "Yes, proceed" in the terminal), then Real retries.
        </p>
        <code className="modal-path">{dialog.path}</code>
        <div className="btn-row right">
          <button type="button" className="btn" onClick={() => resolveDialog(false)} data-back>
            Cancel
          </button>
          <button
            type="button"
            ref={okRef}
            className="btn primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              resolveDialog(true);
            }}
          >
            {busy ? <Spinner size={10} /> : null} Trust folder and retry
          </button>
        </div>
      </div>
    </div>
  );
}

// Palette-style single choice list (Move to project…). Type to filter, arrows + Enter, Esc closes.
export function QuickPick() {
  const qp = useApp((s) => s.quickPick);
  if (!qp) return null;
  return <QuickPickInner key={qp.nonce} qp={qp} />;
}

function QuickPickInner({ qp }) {
  const [text, setText] = useState('');
  const [sel, setSel] = useState(() => Math.max(0, qp.items.findIndex((i) => i.current)));
  const inputRef = useRef(null);
  useFocusReturn(inputRef);
  const q = text.trim();
  const items = q
    ? qp.items
        .map((it) => ({ it, s: Math.max(fuzzyScore(q, it.label), fuzzyScore(q, it.detail || '') - 30) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.it)
    : qp.items;
  const idx = Math.min(sel, Math.max(0, items.length - 1));
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    if (q) setSel(0);
  }, [q]);
  const pick = (it) => {
    if (!it) return;
    closeQuickPick(true);
    qp.onPick(it);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeQuickPick();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((idx + 1) % Math.max(1, items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((idx - 1 + items.length) % Math.max(1, items.length));
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      pick(items[idx]);
    }
  };
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), closeQuickPick())}>
      <div className="palette quick-pick" role="dialog" aria-label={qp.title}>
        <div className="qp-title">{qp.title}</div>
        <div className="pal-input-row">
          <input
            ref={inputRef}
            className="pal-input"
            value={text}
            placeholder={qp.placeholder || 'Type to filter'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        <div className="pal-list">
          {items.map((it, i) => (
            <div
              key={String(it.id)}
              className={cx('pal-item', 'qp-item', i === idx && 'sel')}
              onMouseMove={() => setSel(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(it)}
            >
              <div className="pal-line">
                {it.icon && <Icon name={it.icon} size={14} />}
                <span className="pal-label">{it.label}</span>
                <span className="pal-sub muted">{it.detail}</span>
                {it.current && <span className="pal-right muted small">current</span>}
              </div>
            </div>
          ))}
          {!items.length && <div className="pal-empty muted">No matches</div>}
        </div>
      </div>
    </div>
  );
}
