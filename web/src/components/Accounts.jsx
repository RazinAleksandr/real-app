// Claude accounts, one per Space (a CLAUDE_CONFIG_DIR on the server): the Space header chip, the
// "Claude Account…" dialog, the sign-in dialog (`claude auth login` in a server PTY) and the new-chat line.

import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import {
  useApp, closeAccountDialog, closeSignIn, openSignIn, openAccountDialog, setSpaceAccount, accountSignedIn, accountById, errorToast,
} from '../state.js';
import { cx, accountLabel, accountWho, accountDetail, accountTooltip, accountDir, isDefaultAccount, isSignedOut } from '../lib.js';
import { Spinner } from './common.jsx';

// Sidebar Space header: "Claude · user@fabrikam.example · Fabrikam" (click: change the account).
// Signed out: an amber "Not signed in · Sign in" that starts the sign-in.
export function AccountChip({ space }) {
  const acc = space?.account;
  if (!acc) return null;
  if (isSignedOut(acc)) {
    return (
      <button
        type="button"
        className="acct-chip signed-out"
        title={`${accountTooltip(acc)}\nSign in to use Claude in ${space.title}`}
        onClick={() => openSignIn(space.id, acc.id)}
      >
        <Icon name="user" size={12} />
        <span className="acct-text">Not signed in</span>
        <span className="acct-sep">·</span>
        <span className="acct-action">Sign in</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className={cx('acct-chip', acc.loggedIn == null && 'unchecked')}
      title={`${accountTooltip(acc)}\nClick to change the Claude account of ${space.title}`}
      onClick={() => openAccountDialog(space.id)}
    >
      <Icon name="user" size={12} />
      <span className="acct-text">
        <span className="acct-k">Claude · </span>
        {accountWho(acc)}
      </span>
    </button>
  );
}

// New chat form: "Account: Fabrikam" (the email is in the tooltip).
export function NewChatAccount({ space }) {
  const acc = space?.account;
  if (!acc) return null;
  const out = isSignedOut(acc);
  return (
    <div className={cx('nf-account', out && 'signed-out')} title={`${accountTooltip(acc)}\nNew chats in ${space.title} use this account`}>
      <span className="nf-account-text">Account: {accountLabel(acc)}</span>
      {out && (
        <>
          <span className="nf-account-out">· not signed in ·</span>
          <button type="button" className="link" onClick={() => openSignIn(space.id, acc.id)}>
            Sign in
          </button>
        </>
      )}
    </div>
  );
}

// Accounts known from the Spaces, for servers whose GET /api/accounts is unavailable (and while it loads).
function accountsFromSpaces(spaces) {
  const map = new Map();
  for (const sp of spaces) {
    if (!sp.account) continue;
    const e = map.get(sp.account.id) || { ...sp.account, isDefault: isDefaultAccount(sp.account), spaces: [] };
    e.spaces.push(sp.id);
    map.set(sp.account.id, e);
  }
  if (!map.has('default')) map.set('default', { id: 'default', configDir: null, isDefault: true, label: 'Default', loggedIn: null, email: null, orgName: null, spaces: [] });
  return [...map.values()];
}
const defaultFirst = (list) => [...list].sort((a, b) => isDefaultAccount(b) - isDefaultAccount(a));

// Esc closes the dialog wherever the focus is (a focused button may have just unmounted).
function useEscape(fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

// ---------------------------------------------------------------- "Claude Account…"

export function AccountDialog() {
  const d = useApp((s) => s.accountDialog);
  if (!d) return null;
  return <AccountDialogInner key={d.nonce} spaceId={d.spaceId} />;
}

function AccountDialogInner({ spaceId }) {
  const spaces = useApp((s) => s.spaces);
  const loaded = useApp((s) => s.accounts);
  const space = spaces.find((x) => x.id === spaceId) || null;
  const current = space?.account?.id || 'default';
  const [choice, setChoice] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);

  useEffect(() => {
    listRef.current?.querySelector('[aria-checked="true"]')?.focus();
  }, []);
  useEscape(closeAccountDialog);

  if (!space) return null;
  const list = defaultFirst(loaded || accountsFromSpaces(spaces));
  const ids = [...list.map((a) => a.id), 'new'];
  const titleOf = (id) => spaces.find((s) => s.id === id)?.title || id;
  const chosen = list.find((a) => a.id === choice) || null;
  const unchanged = choice === current;
  const signInOnly = unchanged && isSignedOut(space.account);
  const willSignIn = choice === 'new' || isSignedOut(chosen);

  const apply = async () => {
    if (busy) return;
    if (signInOnly) {
      openSignIn(space.id, current);
      return;
    }
    if (unchanged) return;
    setBusy(true);
    setError('');
    try {
      await setSpaceAccount(space.id, choice === 'new' ? 'new' : isDefaultAccount(chosen) ? 'default' : choice);
    } catch (e) {
      setError(e?.message || String(e));
      setBusy(false);
    }
  };
  const move = (delta) => {
    const i = ids.indexOf(choice);
    const next = ids[(i + delta + ids.length) % ids.length];
    setChoice(next);
    listRef.current?.querySelector(`[data-acct="${CSS.escape(next)}"]`)?.focus();
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      apply();
    }
  };

  return (
    <div className="modal-backdrop" onKeyDown={onKey} onMouseDown={(e) => e.target === e.currentTarget && closeAccountDialog()}>
      <div className="modal acct-dialog" role="dialog" aria-labelledby="acct-title">
        <h3 id="acct-title">Claude account for {space.title}</h3>
        <div className="acct-list" role="radiogroup" aria-label="Claude account" ref={listRef}>
          {list.map((a) => {
            const users = (a.spaces || []).map(titleOf);
            const on = choice === a.id;
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={on}
                data-acct={a.id}
                tabIndex={on ? 0 : -1}
                className={cx('acct-opt', on && 'on')}
                onClick={() => setChoice(a.id)}
                onDoubleClick={apply}
                title={accountTooltip(a)}
              >
                <span className="ao-line">
                  <span className="ao-label">{accountLabel(a)}</span>
                  {isDefaultAccount(a) && <span className="tag">default</span>}
                  {a.id === current && <span className="ao-current">current</span>}
                  <code className="ao-dir">{accountDir(a)}</code>
                </span>
                <span className={cx('ao-who', isSignedOut(a) && 'signed-out')}>
                  {isSignedOut(a) ? 'Not signed in' : a.loggedIn == null ? 'Sign-in not checked yet' : accountDetail(a)}
                </span>
                <span className="ao-used">{users.length ? `used by: ${users.join(', ')}` : 'not used by any Space'}</span>
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={choice === 'new'}
            data-acct="new"
            tabIndex={choice === 'new' ? 0 : -1}
            className={cx('acct-opt acct-new', choice === 'new' && 'on')}
            onClick={() => setChoice('new')}
          >
            <span className="ao-line">
              <span className="ao-label">+ Separate account for this Space</span>
            </span>
            <span className="ao-used">Its own sign-in and org policies. Settings, skills, plugins, memory and chat history stay shared with the default.</span>
          </button>
        </div>
        <p className="acct-note">
          New chats in this Space use this account. Chats already running in the background keep the account they started with. VS Code
          windows of the Space switch within a few seconds (new terminals and new Claude sessions).
        </p>
        {error && <div className="acct-error">{error}</div>}
        <div className="btn-row right">
          <button type="button" className="btn" onClick={() => closeAccountDialog()}>
            Cancel
          </button>
          <button type="button" className="btn primary acct-apply" disabled={busy || (unchanged && !signInOnly)} onClick={apply}>
            {busy && <Spinner size={10} />}
            {signInOnly ? 'Sign in…' : willSignIn && !unchanged ? 'Apply and sign in' : 'Apply'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- sign-in

const TERMINAL = new Set(['done', 'failed', 'cancelled']);
const POLL_MS = 1000;

export function SignInDialog() {
  const si = useApp((s) => s.signIn);
  if (!si) return null;
  return <SignInInner key={si.nonce} si={si} />;
}

function SignInInner({ si }) {
  const spaces = useApp((s) => s.spaces);
  const account = useApp((s) => accountById(si.accountId, s));
  const space = spaces.find((x) => x.id === si.spaceId) || null;
  const sharedWith = spaces.filter((x) => x.id !== si.spaceId && x.account?.id === si.accountId).map((x) => x.title);
  const [method, setMethod] = useState('claude'); // 'claude' | 'sso'
  const [email, setEmail] = useState('');
  const [loginId, setLoginId] = useState(null);
  const [status, setStatus] = useState(null); // GET /api/logins/:id
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const live = useRef({ loginId: null, state: null });
  const startRef = useRef(null);
  const codeRef = useRef(null);
  const cancelRef = useRef(null);

  const state = status?.state || null;
  const phase = !loginId ? 'choose' : state === 'done' || state === 'failed' || state === 'cancelled' ? state : 'waiting';

  // Poll while the dialog is open and the CLI has not finished.
  useEffect(() => {
    if (!loginId) return undefined;
    let stop = false;
    let timer = null;
    const tick = async () => {
      try {
        const st = await api.loginStatus(loginId);
        if (stop) return;
        if (st && st.state) {
          live.current.state = st.state;
          setStatus(st);
          if (TERMINAL.has(st.state)) return;
        }
      } catch (e) {
        if (stop) return;
        if (e?.status === 404) {
          live.current.state = 'failed';
          setStatus({ state: 'failed', url: null, needsCode: false, output: 'The server no longer knows this sign-in (it may have restarted).' });
          return;
        }
        // transient network error: keep polling
      }
      timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [loginId]);

  // Done: refresh the chips and the account list, show who signed in, then close.
  useEffect(() => {
    if (phase !== 'done') return undefined;
    accountSignedIn(si.accountId, status?.account);
    const t = setTimeout(() => closeSignIn(true), 1400);
    return () => clearTimeout(t);
  }, [phase]);

  // Closing the dialog any other way while the CLI still waits cancels the login.
  useEffect(
    () => () => {
      const { loginId: id, state: st } = live.current;
      if (id && !TERMINAL.has(st)) {
        live.current.state = 'cancelled';
        api.cancelLogin(id).catch(() => {});
      }
    },
    [],
  );

  useEffect(() => {
    if (phase === 'choose') startRef.current?.focus();
  }, [phase]);
  const needsCode = phase === 'waiting' && !!status?.needsCode;
  useEffect(() => {
    if (needsCode) codeRef.current?.focus();
    else if (phase === 'waiting') cancelRef.current?.focus();
  }, [needsCode, phase]);
  useEscape(() => cancel());

  if (!space) return null;

  const start = async () => {
    if (starting) return;
    setStarting(true);
    setError('');
    setCode('');
    setCodeSent(false);
    try {
      const body = {};
      if (email.trim()) body.email = email.trim();
      if (method === 'sso') body.sso = true;
      const res = await api.login(si.accountId, body);
      if (!res || !res.loginId) throw new Error('The server did not start a sign-in.');
      live.current = { loginId: res.loginId, state: 'starting' };
      setStatus({ state: 'starting', url: null, needsCode: false, output: '' });
      setLoginId(res.loginId);
    } catch (e) {
      setError(e?.message || String(e));
    }
    setStarting(false);
  };

  // Cancel, Esc, Close: stops a login the CLI still waits on; tells a waiting caller whether it is signed in.
  const cancel = () => {
    const { loginId: id, state: st } = live.current;
    if (id && !TERMINAL.has(st)) {
      live.current.state = 'cancelled';
      api.cancelLogin(id).catch((e) => errorToast(e, 'Could not cancel the sign-in'));
    }
    closeSignIn(st === 'done');
  };

  const submitCode = async () => {
    const c = code.trim();
    if (!c || sending || !loginId) return;
    setSending(true);
    setError('');
    try {
      await api.loginCode(loginId, c);
      setCode('');
      setCodeSent(true);
    } catch (e) {
      setError(e?.message || String(e));
    }
    setSending(false);
  };

  const onKey = (e) => {
    if (e.key === 'Enter' && phase === 'choose' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      start();
    }
  };

  const who = status?.account ? accountWho(status.account) : '';
  const output = (status?.output || '').replace(/\s+$/, '');

  return (
    <div className="modal-backdrop" onKeyDown={onKey} onMouseDown={(e) => e.target === e.currentTarget && phase !== 'waiting' && cancel()}>
      <div className="modal sign-in" role="dialog" aria-labelledby="si-title" data-phase={phase}>
        <h3 id="si-title">Sign in to Claude for {space.title}</h3>
        <p className="si-sub">
          {account ? (
            <>
              Account {accountLabel(account)} · <code>{accountDir(account)}</code>
              {sharedWith.length > 0 && ` · also used by ${sharedWith.join(', ')}`}
            </>
          ) : (
            <code>{si.accountId}</code>
          )}
        </p>

        {phase === 'choose' && (
          <>
            <div className="acct-list si-methods" role="radiogroup" aria-label="Sign in with">
              {[
                ['claude', 'Claude account', 'Claude subscription, claude.ai login'],
                ['sso', 'SSO', "Your organization's single sign-on"],
              ].map(([k, label, hint]) => (
                <button key={k} type="button" role="radio" aria-checked={method === k} className={cx('acct-opt', method === k && 'on')} onClick={() => setMethod(k)}>
                  <span className="ao-line">
                    <span className="ao-label">{label}</span>
                    <span className="ao-hint">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <label className="si-field">
              <span className="si-label">Email</span>
              <input
                className="input si-email"
                type="email"
                placeholder="optional: fills in the login page"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                spellCheck={false}
                autoComplete="email"
              />
            </label>
            {error && <div className="acct-error">{error}</div>}
            <div className="btn-row right">
              <button type="button" className="btn" onClick={cancel}>
                Cancel
              </button>
              <button type="button" ref={startRef} className="btn primary si-start" disabled={starting} onClick={start}>
                {starting && <Spinner size={10} />} Start
              </button>
            </div>
          </>
        )}

        {phase === 'waiting' && (
          <>
            <div className="si-wait">
              <Spinner size={12} />
              <span>{state === 'starting' ? 'Starting claude auth login…' : 'Finish signing in in your browser'}</span>
            </div>
            {status?.url && (
              <div className="si-url">
                <button type="button" className="btn si-open" onClick={() => window.open(status.url, '_blank', 'noopener')} title={status.url}>
                  Open sign-in page
                </button>
                <span className="si-hint">if the browser did not open</span>
              </div>
            )}
            {needsCode && (
              <form
                className="si-code"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitCode();
                }}
              >
                <input
                  ref={codeRef}
                  className="input mono"
                  placeholder="Paste the code from the browser"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setCodeSent(false);
                  }}
                  spellCheck={false}
                  autoComplete="off"
                />
                <button type="submit" className="btn primary" disabled={sending || !code.trim()}>
                  {sending ? <Spinner size={10} /> : 'Submit'}
                </button>
              </form>
            )}
            {codeSent && needsCode && <div className="si-hint">Code sent, waiting for Claude…</div>}
            {error && <div className="acct-error">{error}</div>}
            {output && (
              <details className="si-details">
                <summary>CLI output</summary>
                <pre className="si-output">{output}</pre>
              </details>
            )}
            <div className="btn-row right">
              <button type="button" ref={cancelRef} className="btn si-cancel" onClick={cancel}>
                Cancel
              </button>
            </div>
          </>
        )}

        {phase === 'done' && (
          <div className="si-done">
            <Icon name="check" size={14} strokeWidth={1.8} />
            <span>Signed in{who ? ` as ${who}` : ''}</span>
          </div>
        )}

        {(phase === 'failed' || phase === 'cancelled') && (
          <>
            <div className={cx('si-result', phase === 'failed' && 'failed')}>{phase === 'failed' ? 'Sign-in failed' : 'Sign-in was cancelled'}</div>
            {output && <pre className="si-output">{output}</pre>}
            <div className="btn-row right">
              <button type="button" className="btn" onClick={cancel}>
                Close
              </button>
              <button type="button" className="btn primary" onClick={start} disabled={starting}>
                {starting && <Spinner size={10} />} Try again
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
