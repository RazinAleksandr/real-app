// What a new chat may do without asking (server/lib/permissions.js): the New chat form's field, and the window with Claude Code's own warning about Full Access.
import { useEffect, useRef, useState } from 'react';
import { useApp, resolveDialog } from '../state.js';
import { api } from '../api.js';
import { AGENT_NAMES } from '../lib.js';
import { useFocusReturn } from '../focus.js';
import { openAcceptTerminal } from '../terminals.js';

export const PERMISSIONS = [['ask', 'Ask'], ['auto', 'Auto'], ['full', 'Full Access']];
const KEYS = [['↑', 'Up', '\x1b[A'], ['↓', 'Down', '\x1b[B'], ['⏎', 'Enter', '\r']];
const HINTS = { ask: 'edits and commands', auto: 'asks when risky', full: 'never asks' } // short: the sidebar is narrow;

// GET /api/permissions of the computer a Space is on; null while it loads, and from a server without it.
export function usePermissions(spaceId) {
  const rev = useApp((s) => s.permissionsRev);
  const [got, setGot] = useState(null);
  useEffect(() => {
    let gone = false;
    api.permissions(spaceId).then((r) => !gone && setGot(r?.agents ? r : null), () => !gone && setGot(null));
    return () => { gone = true; };
  }, [spaceId, rev]);
  return got;
}

// The form's field: only the modes the agent has, nothing when there is no choice. An empty value starts the agent as it
// is set up itself.
export function PermissionsField({ kind, info, value, onChange }) {
  if (!info || info.modes.length < 2) return null;
  return (
    <label className="nf-field">
      <span className="nf-label">Permissions</span>
      <select className="input nf-permissions" value={value || ''} onChange={(e) => onChange(e.target.value)} title="You can change it later in the chat's terminal">
        {!info.mode && <option value="">As set in {AGENT_NAMES[kind]}</option>}
        {PERMISSIONS.filter(([id]) => info.modes.includes(id)).map(([id, label]) => (
          <option key={id} value={id}>{label} · {HINTS[id]}</option>
        ))}
      </select>
    </label>
  );
}

// Claude Code refused Full Access until the user has read and accepted its warning on this account: the warning, in its
// own window. The user answers it there; accepted, the chat starts.
export function AcceptDialog({ dialog }) {
  const box = useRef(null);
  const host = useRef(null);
  useFocusReturn(box);
  const term = useRef(null);
  const phone = useApp((s) => s.isMobile || s.simple);
  useEffect(() => {
    term.current = openAcceptTerminal(host.current, dialog.key, dialog.spaceId, resolveDialog);
    return term.current.end;
  }, [dialog]);
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    resolveDialog(false);
  };
  return (
    <div className="modal-backdrop" onKeyDown={onKey}>
      <div ref={box} className="modal accept" role="dialog" aria-labelledby="dlg-title" aria-describedby="dlg-body">
        <h3 id="dlg-title">Claude Code asks you to accept Full Access</h3>
        <p id="dlg-body" className="muted">
          With Full Access it edits files and runs commands without asking. Read its warning and answer it here, once per account.
          Then the chat starts.
        </p>
        <div ref={host} className="accept-term term-host" />
        <div className="btn-row right">
          {phone && KEYS.map(([label, name, seq]) => ( // a phone keyboard has none of them
            <button key={name} type="button" className="btn" aria-label={name} onPointerDown={(e) => e.preventDefault()} onClick={() => term.current.send(seq)}>
              {label}
            </button>
          ))}
          <button type="button" className="btn" onClick={() => resolveDialog(false)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
