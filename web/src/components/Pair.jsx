import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, pairWithCode } from '../state.js';
import { Spinner } from './common.jsx';
import { isServerHost } from '../lib.js';

// Shown instead of the app when the server answers token_required: the device trades the 6-digit code
// from the Mac's Remote panel for the token. A Home Screen app on iPhone has its own storage, so the
// token from a QR scan in Safari is not there; the code is typed inside the app. Real on a server (no Mac) prints the
// code with `orbit access` in a shell on that server.
const SERVER_MESSAGES = {
  bad_code: 'Wrong code. Run orbit access on the server again and type the new code.',
  code_expired: 'This code has expired or had too many tries. Run orbit access on the server for a new one.',
};
const MESSAGES = {
  bad_code: 'Wrong code. Check the Remote panel on the Mac and try again.',
  code_expired: 'This code has expired or had too many tries. Use the new code from the Remote panel on the Mac.',
  remote_disabled: 'Remote access is off on the Mac. In its Remote panel open Local network and Tailscale and turn on "Allow on this network".',
};

export default function PairScreen() {
  const bootError = useApp((s) => s.pairError);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(bootError);
  const input = useRef(null);
  useEffect(() => input.current?.focus(), []);

  const server = isServerHost();
  const message = (e) => (server && SERVER_MESSAGES[e]) || MESSAGES[e] || e;

  const submit = async (c) => {
    if (busy || c.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      await pairWithCode(c);
    } catch (e) {
      setError(MESSAGES[e.code] ? e.code : e.message);
      setCode('');
      setTimeout(() => input.current?.focus());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pair-screen">
      <form
        className="pair-card"
        onSubmit={(e) => {
          e.preventDefault();
          submit(code);
        }}
      >
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>{server ? 'Sign in to Real' : 'Pair with your Mac'}</h1>
        <p className="muted">Enter the 6-digit code to use Real on this device.</p>
        <input
          ref={input}
          className={error ? 'input pair-input bad' : 'input pair-input'}
          value={code}
          onChange={(e) => {
            const c = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(c);
            if (c.length === 6) submit(c);
          }}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="••••••"
          aria-label="Pairing code"
          readOnly={busy}
        />
        <div className="pair-status" role="status">
          {busy ? (
            <>
              <Spinner size={12} /> Pairing…
            </>
          ) : error ? (
            <span className="pair-error">{message(error)}</span>
          ) : null}
        </div>
        <p className="pair-hint muted">
          <Icon name="remote" size={14} />{' '}
          {server ? (
            <span>
              Get the code on the server: <code>orbit access</code>
            </span>
          ) : (
            'Mac → Real → Remote panel shows the code'
          )}
        </p>
      </form>
    </div>
  );
}
