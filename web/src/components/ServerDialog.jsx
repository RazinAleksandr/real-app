// Add Computer…: pick a host from ~/.ssh/config (or type user@host) and Real on that computer joins this one. Real
// signs in over SSH with the user's own keys, takes a one-time pairing link from Real there and pairs through the
// relay (server lib/ssh.js). Pasting the link `orbit pair` prints stays as the way for hosts without SSH.
import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, closeConnectServer, sshHosts, connectServer, addMachine } from '../state.js';
import { cx } from '../lib.js';
import { Spinner } from './common.jsx';
import { useFocusReturn } from '../focus.js';

export function ServerDialog() {
  const d = useApp((s) => s.serverDialog);
  if (!d) return null;
  return <ServerDialogInner key={d.nonce} />;
}

function ServerDialogInner() {
  const [hosts, setHosts] = useState(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(null); // the host being connected, or 'link'
  const [error, setError] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [link, setLink] = useState('');
  const typedRef = useRef(null);
  const linkRef = useRef(null);
  const dialogRef = useRef(null);
  useFocusReturn(dialogRef);
  // at once, not when the hosts are read: until then what is typed would go to the chat under the dialog
  useEffect(() => typedRef.current?.focus(), []);

  useEffect(() => {
    let live = true;
    sshHosts().then((h) => live && setHosts(h), () => live && setHosts([]));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closeConnectServer();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);
  useEffect(() => {
    if (pasting) linkRef.current?.focus();
  }, [pasting]);

  const connect = async (host) => {
    if (busy || !host.trim()) return;
    setBusy(host);
    setError(null);
    try {
      await connectServer(host);
    } catch (e) {
      setError({ text: e?.message || String(e), docs: e?.body?.docs || null });
      setBusy(null);
    }
  };
  const add = async () => {
    if (busy || !link.trim()) return;
    setBusy('link');
    setError(null);
    try {
      await addMachine(link);
    } catch (e) {
      setError({ text: e?.message || String(e) });
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), closeConnectServer())}>
      <div ref={dialogRef} className="modal ns-dialog cs-dialog" role="dialog" aria-labelledby="cs-title">
        <h3 id="cs-title">Add Computer</h3>
        <p className="muted">
          Real on another computer: its Spaces and chats show here, and New Space can make Spaces there. Real signs in
          over SSH with your keys: nothing to copy, no password.
        </p>
        <div className="ns-label">From ~/.ssh/config</div>
        {hosts == null ? (
          <div className="ns-hint">
            <Spinner size={10} /> Reading your SSH hosts…
          </div>
        ) : hosts.length ? (
          <div className="ns-suggest cs-hosts" role="list">
            {hosts.map((h) => {
              const at = h.hostName ? `${h.user ? `${h.user}@` : ''}${h.hostName}` : h.user ? `${h.user}@${h.host}` : '';
              return (
                <button
                  key={h.host}
                  type="button"
                  role="listitem"
                  className={cx('ns-sugg cs-host', busy === h.host && 'on')}
                  data-host={h.host}
                  disabled={!!busy || !!h.machine}
                  onClick={() => connect(h.host)}
                  title={h.machine ? `${h.host} is connected` : `Connect ${h.host}`}
                >
                  <Icon name="globe" size={14} />
                  <span className="ns-sugg-path">{h.host}</span>
                  <span className="ns-sugg-meta">{busy === h.host ? <><Spinner size={10} /> Connecting…</> : h.machine ? 'Connected' : at}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="ns-hint">No hosts in ~/.ssh/config. Type one below.</div>
        )}
        <label className="ns-label" htmlFor="cs-host">
          Or a host
        </label>
        <div className="ns-row">
          <input
            id="cs-host"
            ref={typedRef}
            className="input ns-root"
            placeholder="user@host"
            value={typed}
            disabled={!!busy}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && connect(typed)}
            spellCheck={false}
            autoComplete="off"
          />
          <button type="button" className="btn primary cs-connect" disabled={!!busy || !typed.trim()} onClick={() => connect(typed)}>
            {busy && busy === typed ? <Spinner size={10} /> : 'Connect'}
          </button>
        </div>
        <div className="ns-hint">That computer needs Real and your SSH key.</div>
        {error && (
          <p className="ns-error" role="alert">
            {error.text}
            {error.docs && (
              <button type="button" className="link cs-docs" onClick={() => window.open(error.docs, '_blank', 'noopener')}>
                How to set up Real on a server
              </button>
            )}
          </p>
        )}
        {pasting ? (
          <>
            <label className="ns-label" htmlFor="cs-link">
              Pairing link
            </label>
            <div className="ns-row">
              <input
                id="cs-link"
                ref={linkRef}
                className="input ns-root"
                placeholder="https://…/#pair=v1.…"
                value={link}
                disabled={!!busy}
                onChange={(e) => {
                  setLink(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && add()}
                spellCheck={false}
                autoComplete="off"
              />
              <button type="button" className="btn cs-add" disabled={!!busy || !link.trim()} onClick={add}>
                {busy === 'link' ? <Spinner size={10} /> : 'Add'}
              </button>
            </div>
            <div className="ns-hint">On that computer run orbit pair (in Docker: docker compose exec real orbit pair) and paste the link it prints. It works once, for 10 minutes.</div>
          </>
        ) : (
          <button type="button" className="link cs-paste" onClick={() => setPasting(true)}>
            No SSH there (Coder, Docker)? Paste a link instead
          </button>
        )}
        <div className="btn-row right">
          <button type="button" className="btn" onClick={closeConnectServer}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
