// The Space header, Accounts, browser sign-in, and New Chat use the same account data.
// Claude and Codex allow separate accounts per Space. Antigravity shares the computer's Google sign-in; Qwen Code, Kimi
// Code and OpenCode their own setup, made in their terminal (/auth, /login, /connect); Orbit uses Codex's sign-in or an API key.

import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import { copy } from '../menus.js';
import {
  useApp, closeAccountDialog, closeSignIn, openSignIn, openAccountDialog, setSpaceAccount, accountSignedIn, accountById, errorToast, loadAccounts, toast,
} from '../state.js';
import {
  cx, accountLabel, accountWho, accountDetail, accountTooltip, accountDir, accountKind, accountProblem, isDefaultAccount, isSignedOut, notInstalled, spaceAccount, claudeInstall,
  AGENT_KINDS, AGENT_NAMES, AGENT_SHORT, isServerHost, agentKindOf, sharedAccount, signsInTerminal, SIGN_IN_COMMAND,
} from '../lib.js';
import { Spinner } from './common.jsx';
import { useFocusReturn } from '../focus.js';

// The Space header shows one chip per installed agent. Signed-out accounts open sign-in directly.
export function AccountChip({ space }) {
  if (!space?.account) return null;
  const chips = AGENT_KINDS.map((k) => [k, spaceAccount(space, k)]).filter(([, acc]) => acc && !notInstalled(acc));
  return (
    <div className="acct-chips">
      {chips.map(([kind, acc]) => (
        <OneChip key={kind} kind={kind} acc={acc} space={space} />
      ))}
    </div>
  );
}

function OneChip({ kind, acc, space }) {
  const name = AGENT_SHORT[kind];
  if (isSignedOut(acc)) {
    return (
      <button
        type="button"
        className="acct-chip signed-out"
        data-agent={kind}
        title={`${accountTooltip(acc)}\n${space.machine ? `Sign in on that machine (${space.title} is there)` : `Sign in to use ${name} in ${space.title}`}`}
        disabled={!!space.machine}
        onClick={() => openSignIn(space.id, acc.id)}
      >
        <AgentMark kind={kind} />
        <span className="acct-text">
          <span className="acct-k">{name} · </span>
          {acc.problem === 'expired' ? 'Signed out' : 'Not signed in'}
        </span>
        <span className="acct-sep">·</span>
        <span className="acct-action">Sign in</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className={cx('acct-chip', acc.loggedIn == null && 'unchecked')}
      data-agent={kind}
      title={`${accountTooltip(acc)}\n${space.machine ? `The ${name} account on that machine; change it there` : sharedAccount(kind) ? `View the ${kind === 'antigravity' ? 'Google' : name} account` : `Click to change the ${name} account of ${space.title}`}`}
      disabled={!!space.machine}
      onClick={() => openAccountDialog(space.id, kind)}
    >
      <AgentMark kind={kind} />
      <span className="acct-text">
        <span className="acct-k">{name} · </span>
        {sharedAccount(kind) && (acc.loggedIn == null || (signsInTerminal(acc) && acc.loggedIn === false)) ? accountProblem(acc) || 'Checking sign-in…' : kind === 'codex' ? acc.email || accountLabel(acc) : accountWho(acc)}
      </span>
    </button>
  );
}

// Small, neutral agent marks leave colour for activity.
export function AgentMark({ kind, size = 12, className }) {
  if (kind === 'antigravity') {
    return (
      <svg className={cx('agent-mark', kind, className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M1 13C5 13 5 3 8 3s3 10 7 10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'qwen') {
    return (
      <svg className={cx('agent-mark', kind, className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.5 13.6 4.75v6.5L8 14.5 2.4 11.25v-6.5Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M8 8v6.5M8 8l5.6-3.25M8 8 2.4 4.75" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (kind === 'opencode') {
    return (
      <svg className={cx('agent-mark', kind, className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 2.5h9v11h-9zM6.5 8.5h3v5h-3z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === 'orbit') {
    return (
      <svg className={cx('agent-mark', kind, className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="12" cy="4" r="2.3" fill="currentColor" />
      </svg>
    );
  }
  if (kind === 'kimi') {
    return (
      <svg className={cx('agent-mark', kind, className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.5 2v12M12.5 2.5 3.5 9.5M7 7l5.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'codex') {
    return (
      <span className={cx('agent-mark codex', className)} style={{ fontSize: size - 2 }} aria-hidden="true">
        {'>_'}
      </span>
    );
  }
  // the ✻ is drawn by CSS (::before), so it stays out of the text of chips, tabs and lists
  return <span className={cx('agent-mark claude', className)} style={{ fontSize: size + 1 }} aria-hidden="true" />;
}

// Which agent runs a chat, in the chat list and Inbox: every chat carries its mark, in one column before the time.
// Tabs leave it out (status and name only); their tooltip names the agent.
export function ChatAgentMark({ agent }) {
  const kind = agentKindOf(agent);
  return (
    <span className={cx('chat-agent', kind)} title={AGENT_NAMES[kind]}>
      <AgentMark kind={kind} size={11} />
    </span>
  );
}

// No Claude Code on the Space's computer (machine: another one): what to run there (a click copies it). Real offers it
// as soon as it is there.
export function InstallClaude({ machine = null }) {
  const { where, command } = claudeInstall(machine);
  return (
    <p className="install-cli">
      {machine ? `Claude Code is not installed on ${machine.name}. Run this there, in ${where}:` : `Claude Code is not installed. Run this in ${where}:`}
      <button type="button" title="Copy" onClick={() => copy(command, 'Copied')}>
        <code>{command}</code>
      </button>
    </p>
  );
}

// Claude Code has not been told yet that it may run with Full Access (409 permissions_not_accepted from a server that
// cannot show its warning in Real): what to run, as above. The user accepts it there; Real does not do it for them.
export function AcceptPermissions({ machine = null, where, command }) {
  return (
    <p className="install-cli accept-cli" role="alert">
      <b>Claude Code has a warning for you to accept first.</b> With Full Access it edits files and
      runs commands without asking. On {machine ? machine.name : 'the computer with Real'}, run this in {where}, accept if you agree, then press Create again:
      <button type="button" title="Copy" onClick={() => copy(command, 'Copied')}>
        <code>{command}</code>
      </button>
    </p>
  );
}

// New chat form: the account the chat runs on. The Space's by default; with more than one account of the agent, a
// list to run this one chat on another ("Account: Fabrikam" when there is nothing to pick; the email is in the tooltip).
export function NewChatAccount({ space, kind = 'claude', value, onChange }) {
  const all = useApp((s) => s.accounts);
  const own = spaceAccount(space, kind);
  const choices = space.machine ? [] : (all || []).filter((a) => accountKind(a) === kind); // another machine's are not listed here
  const acc = choices.find((a) => a.id === value) || own;
  if (!acc || notInstalled(acc)) return null; // the form says how to install it
  const problem = accountProblem(acc);
  const out = isSignedOut(acc);
  const identity = kind === 'antigravity'
    ? ['Google', acc.email || (acc.loggedIn == null ? problem || 'Checking sign-in…' : null)].filter(Boolean).join(' · ')
    : signsInTerminal(acc) ? (acc.loggedIn === false ? `${problem}. It asks in the terminal.` : `Model: ${accountLabel(acc)}`)
    : `Account: ${accountLabel(acc)}`;
  const pick = choices.length > 1 && (
    <label className="nf-field">
      <span className="nf-label">Account</span>
      <select className="input nf-account-pick" value={acc.id} onChange={(e) => onChange(e.target.value)} title={accountTooltip(acc)}>
        {choices.map((a) => (
          <option key={a.id} value={a.id}>
            {accountLabel(a)}
            {a.id === own?.id ? ` (${space.title}'s)` : ''}
            {isSignedOut(a) ? ' · not signed in' : ''}
          </option>
        ))}
      </select>
    </label>
  );
  if (pick && !out) return pick;
  return (
    <>
    {pick}
    <div className={cx('nf-account', out && 'signed-out')} title={`${accountTooltip(acc)}\nNew ${AGENT_SHORT[kind]} chats in ${space.title} use this account`}>
      {!pick && <span className="nf-account-text">{identity}</span>}
      {out && (
        <>
          <span className="nf-account-out">{pick ? '' : '· '}{problem?.toLowerCase() || 'not signed in'} ·</span>
          <button type="button" className="link" onClick={() => openSignIn(space.id, acc.id)}>
            Sign in
          </button>
        </>
      )}
    </div>
    </>
  );
}

// Accounts known from the Spaces, for servers whose GET /api/accounts is unavailable (and while it loads).
function accountsFromSpaces(spaces, kind) {
  const map = new Map();
  for (const sp of spaces) {
    const acc = spaceAccount(sp, kind);
    if (!acc) continue;
    const e = map.get(acc.id) || { ...acc, agent: kind, isDefault: isDefaultAccount(acc), spaces: [] };
    e.spaces.push(sp.id);
    map.set(acc.id, e);
  }
  const def = kind === 'claude' ? 'default' : kind;
  if (!map.has(def)) map.set(def, { id: def, agent: kind, configDir: null, isDefault: true, label: 'Default', loggedIn: null, email: null, orgName: null, spaces: [] });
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

// ---------------------------------------------------------------- "Accounts…"

export function AccountDialog() {
  const d = useApp((s) => s.accountDialog);
  if (!d) return null;
  return <AccountDialogOuter key={d.nonce} spaceId={d.spaceId} initial={d.agent || 'claude'} />;
}

// The agents a Space can use: with an account there, and their CLI installed.
const installedKinds = (space) => AGENT_KINDS.filter((k) => spaceAccount(space, k) && !notInstalled(spaceAccount(space, k)));

// One page per coding agent; switching the agent starts that page afresh.
function AccountDialogOuter({ spaceId, initial }) {
  const kinds = installedKinds(useApp((s) => s.spaces.find((x) => x.id === spaceId)));
  const [picked, setKind] = useState(initial);
  const kind = kinds.includes(picked) ? picked : kinds[0] || picked;
  return <AccountDialogInner key={kind} spaceId={spaceId} kind={kind} setKind={setKind} />;
}

function AccountDialogInner({ spaceId, kind, setKind }) {
  const spaces = useApp((s) => s.spaces);
  const loaded = useApp((s) => s.accounts);
  const space = spaces.find((x) => x.id === spaceId) || null;
  const spaceAcc = spaceAccount(space, kind);
  const current = spaceAcc?.id || (kind === 'claude' ? 'default' : kind);
  const google = sharedAccount(kind); // one sign-in for the computer: nothing to choose
  const [choice, setChoice] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  const box = useRef(null);
  useFocusReturn(box);

  useEffect(() => {
    listRef.current?.querySelector('[aria-checked="true"]')?.focus();
  }, []);
  useEscape(closeAccountDialog);

  if (!space) return null;
  const list = defaultFirst(loaded?.filter((a) => accountKind(a) === kind) || accountsFromSpaces(spaces, kind));
  const name = AGENT_SHORT[kind];
  const kinds = installedKinds(space);
  const missing = notInstalled(spaceAcc);
  // A Space with an account of its own (not the default, used by no other Space) has nothing to separate: "+ Separate
  // account" would give it the same folder. It signs that account in to another login instead.
  const own = list.find((a) => a.id === current);
  const ownAccount = !!own && !isDefaultAccount(own) && (own.spaces || []).every((id) => id === space.id);
  const canSeparate = !google && !ownAccount;
  const ids = [...list.map((a) => a.id), ...(canSeparate ? ['new'] : [])];
  const titleOf = (id) => spaces.find((s) => s.id === id)?.title || id;
  const chosen = list.find((a) => a.id === choice) || null;
  const unchanged = choice === current;
  const signInOnly = unchanged && isSignedOut(spaceAcc);
  const signInAgain = unchanged && ownAccount && !signInOnly && !missing;
  const willSignIn = !missing && (choice === 'new' || isSignedOut(chosen));

  const apply = async () => {
    if (busy) return;
    if (signInOnly || signInAgain) {
      openSignIn(space.id, current);
      return;
    }
    if (unchanged) return;
    setBusy(true);
    setError('');
    try {
      await setSpaceAccount(space.id, choice === 'new' ? 'new' : isDefaultAccount(chosen) ? 'default' : choice, kind);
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
      <div ref={box} className="modal acct-dialog" role="dialog" aria-labelledby="acct-title">
        <h3 id="acct-title">Accounts for {space.title}</h3>
        {kinds.length > 1 && (
          <div className="seg acct-agents" role="tablist" aria-label="Coding agent">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={k === kind}
                className={cx('seg-opt', k === kind && 'on')}
                data-agent={k}
                onClick={() => k !== kind && setKind(k)}
              >
                <AgentMark kind={k} /> {AGENT_NAMES[k]}
                <span className={cx('seg-state', isSignedOut(spaceAccount(space, k)) && 'signed-out')}>
                  {isSignedOut(spaceAccount(space, k)) ? '· sign in' : ''}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="acct-list" role="radiogroup" aria-label={`${name} account`} ref={listRef}>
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
                  {!google && isDefaultAccount(a) && <span className="tag">default</span>}
                  {a.id === current && <span className="ao-current">current</span>}
                  <code className="ao-dir">{accountDir(a)}</code>
                </span>
                <span className={cx('ao-who', (isSignedOut(a) || a.problem) && 'signed-out')}>
                  {accountProblem(a) || (a.loggedIn == null ? 'Sign-in not checked yet' : accountDetail(a))}
                </span>
                <span className="ao-used">{users.length ? `used by: ${users.join(', ')}` : 'not used by any Space'}</span>
              </button>
            );
          })}
          {canSeparate && (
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
              <span className="ao-used">
                {kind === 'codex'
                  ? 'Its own ChatGPT sign-in and its own chat history. config.toml, AGENTS.md, skills, plugins and prompts stay shared with ~/.codex.'
                  : 'Its own sign-in and org policies. Settings, skills, plugins, memory and chat history stay shared with the default.'}
              </span>
            </button>
          )}
        </div>
        {missing && kind === 'claude' && <InstallClaude />}
        <p className="acct-note">
          {kind === 'antigravity' ? 'All Spaces use the Google account signed in through the Antigravity CLI on this computer.'
            : kind === 'orbit' ? `All Spaces use Orbit's own setup on this computer (${accountDir(spaceAcc)}). It runs on the ChatGPT plan Codex is signed in to (codex login), or on an API key in its config.json.`
            : google ? `All Spaces use ${AGENT_NAMES[kind]}'s own setup on this computer (${accountDir(spaceAcc)}). Change it with ${SIGN_IN_COMMAND[kind]} in ${/^[AEIOU]/.test(AGENT_NAMES[kind]) ? 'an' : 'a'} ${AGENT_NAMES[kind]} chat.`
            : kind === 'codex'
            ? 'New Codex chats in this Space use this account. A Codex chat keeps the account it started with: its history lives there.'
            : 'New Claude chats in this Space use this account. Chats already running in the background keep the account they started with. VS Code windows of the Space switch within a few seconds (new terminals and new Claude sessions).'}
        </p>
        {error && <div className="acct-error">{error}</div>}
        <div className="btn-row right">
          <button type="button" className="btn" onClick={() => closeAccountDialog()}>
            {google ? 'Close' : 'Cancel'}
          </button>
          {(!google || signInOnly) && <button
            type="button"
            className="btn primary acct-apply"
            disabled={busy || (unchanged && !signInOnly && !signInAgain)}
            onClick={apply}
            title={signInAgain ? `Sign ${accountDir(own)} in to another ${name} login` : undefined}
          >
            {busy && <Spinner size={10} />}
            {signInOnly ? 'Sign in…' : signInAgain ? 'Sign In Again…' : willSignIn && !unchanged ? 'Apply and sign in' : 'Apply'}
          </button>}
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
  // Add Account: the server makes the account's folder when the sign-in starts (and removes it if it does not finish).
  const isNew = si.accountId === 'new';
  const [pickedKind, setNewKind] = useState(si.agent || 'claude');
  const [accountId, setAccountId] = useState(isNew ? null : si.accountId);
  const [started, setStarted] = useState(null); // the account POST …/login answered with
  const known = useApp((s) => accountById(accountId, s));
  const accounts = useApp(s => s.accounts);
  // Agents that sign in inside their own chat have nothing to sign in to here.
  const kinds = accounts ? AGENT_KINDS.filter((k) => accounts.some((a) => accountKind(a) === k && !notInstalled(a) && !signsInTerminal(a))) : ['claude'];
  const newKind = kinds.includes(pickedKind) ? pickedKind : kinds[0] || pickedKind;
  const space = spaces.find((x) => x.id === si.spaceId) || null;
  const kind = isNew ? newKind : known ? accountKind(known) : String(si.accountId).startsWith('codex-') ? 'codex' : accountKind({ id: si.accountId });
  const google = kind === 'antigravity';
  const missing = kind === 'claude' && (accounts || []).some((a) => accountKind(a) === kind && notInstalled(a)); // nothing to sign in with
  const loginCommand = google ? 'agy login' : kind === 'codex' ? 'codex login' : 'claude auth login';
  const sharedWith = spaces.filter((x) => x.id !== si.spaceId && spaceAccount(x, kind)?.id === accountId).map((x) => x.title);
  const [method, setMethod] = useState('claude'); // 'claude' | 'sso' | 'provider'
  const [email, setEmail] = useState('');
  const [provider, setProvider] = useState({ baseUrl: '', token: '', model: '' }); // another provider's address, key, model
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
  const box = useRef(null);
  useFocusReturn(box);

  const account = status?.account || (google ? accountById('antigravity') : known) || started;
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
    accountSignedIn(accountId, status?.account);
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

  if (si.spaceId && !space) return null;

  // Another provider: no sign-in, the account is ready once its folder holds the address and the key.
  const addProvider = async () => {
    const res = await api.saveProvider({ baseUrl: provider.baseUrl.trim(), token: provider.token.trim(), model: provider.model.trim() });
    await accountSignedIn(res.account.id, res.account);
    toast({ title: `Added ${accountLabel(res.account)}`, body: 'Choose it in a Space’s Accounts…' });
    closeSignIn(true);
  };

  const start = async () => {
    if (starting) return;
    setStarting(true);
    setError('');
    if (kind === 'claude' && method === 'provider') {
      try {
        await addProvider();
      } catch (e) {
        setError(e?.message || String(e));
        setStarting(false);
      }
      return;
    }
    setCode('');
    setCodeSent(false);
    try {
      const body = {};
      if (kind === 'claude' && email.trim()) body.email = email.trim();
      if (kind === 'claude' && method === 'sso') body.sso = true;
      if (isNew && !google) body.agent = kind;
      const res = await api.login(google ? 'antigravity' : isNew ? 'new' : accountId, body);
      if (!res || !res.loginId) throw new Error('The server did not start a sign-in.');
      if (res.accountId) setAccountId(res.accountId);
      if (res.account) setStarted(res.account);
      if (isNew) loadAccounts(); // the new folder is an account now; it goes again if the sign-in does not finish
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
      <div ref={box} className="modal sign-in" role="dialog" aria-labelledby="si-title" data-phase={phase}>
        <h3 id="si-title">
          {google ? 'Antigravity · Google account' : isNew ? `Add a ${AGENT_SHORT[kind]} account` : `Sign in to ${AGENT_SHORT[kind]}${space ? ` for ${space.title}` : ''}`}
        </h3>
        <p className="si-sub">
          {google ? 'All Spaces on this computer share this Google sign-in.' : isNew && !account ? (
            'A new account in a folder of its own. Your other accounts stay signed in.'
          ) : account ? (
            <>
              Account {accountLabel(account)} · <code>{accountDir(account)}</code>
              {sharedWith.length > 0 && ` · ${space ? 'also ' : ''}used by ${sharedWith.join(', ')}`}
            </>
          ) : (
            <code>{si.accountId}</code>
          )}
        </p>
        {isNew && phase === 'choose' && kinds.length > 1 && (
          <div className="seg acct-agents" role="tablist" aria-label="Coding agent">
            {kinds.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={k === kind} className={cx('seg-opt', k === kind && 'on')} data-agent={k} onClick={() => setNewKind(k)}>
                <AgentMark kind={k} /> {AGENT_NAMES[k]}
              </button>
            ))}
          </div>
        )}

        {phase === 'choose' && kind !== 'claude' && (
          <>
            <p className="si-codex">
              {google ? account?.loggedIn ? `Signed in as ${accountLabel(account)}.` : <><code>{loginCommand}</code> opens your browser to sign in with Google.</> : <>
              {account?.problem === 'expired' ? 'Codex said this login no longer works. ' : ''}
              {isServerHost() ? (
                <>
                  Sign in with your ChatGPT account: open OpenAI&apos;s sign-in page and type the one-time code Real shows. Device code
                  sign-in must be allowed in your ChatGPT security settings.
                </>
              ) : (
                <>
                  Sign in with your ChatGPT account: <code>codex login</code> opens the sign-in page in your browser and finishes on its own.
                </>
              )}
              </>}
            </p>
            {error && <div className="acct-error">{error}</div>}
            <div className="btn-row right">
              <button type="button" className="btn" onClick={cancel}>
                {google && account?.loggedIn ? 'Close' : 'Cancel'}
              </button>
              {!(google && account?.loggedIn) && <button type="button" ref={startRef} className="btn primary si-start" disabled={starting} onClick={start}>
                {starting && <Spinner size={10} />} Start
              </button>}
            </div>
          </>
        )}

        {phase === 'choose' && missing && (
          <>
            <InstallClaude />
            <div className="btn-row right">
              <button type="button" ref={startRef} className="btn" onClick={cancel}>
                Close
              </button>
            </div>
          </>
        )}

        {phase === 'choose' && kind === 'claude' && !missing && (
          <>
            {isNew && (
              <p className="si-codex si-orgs">
                One login in several organizations or teams: add an account for each and choose the organization on the sign-in page.
              </p>
            )}
            <div className="acct-list si-methods" role="radiogroup" aria-label="Sign in with">
              {[
                ['claude', 'Claude account', 'Claude subscription, claude.ai login'],
                ['sso', 'SSO', "Your organization's single sign-on"],
                ...(isNew ? [['provider', 'Another provider', 'DeepSeek, Kimi, GLM, Qwen… with an API key']] : []),
              ].map(([k, label, hint]) => (
                <button key={k} type="button" role="radio" aria-checked={method === k} className={cx('acct-opt', method === k && 'on')} onClick={() => setMethod(k)}>
                  <span className="ao-line">
                    <span className="ao-label">{label}</span>
                    <span className="ao-hint">{hint}</span>
                  </span>
                </button>
              ))}
            </div>
            {method === 'provider' ? (
              <>
                {[
                  ['baseUrl', 'Address', 'https://api.example.com/anthropic', 'url'],
                  ['token', 'API key', 'the key the provider gave you', 'password'],
                  ['model', 'Model', 'optional: the provider’s model name', 'text'],
                ].map(([k, label, placeholder, type]) => (
                  <label key={k} className="si-field">
                    <span className="si-label">{label}</span>
                    <input
                      className={cx('input', `si-provider-${k}`)}
                      type={type}
                      placeholder={placeholder}
                      value={provider[k]}
                      onChange={(e) => setProvider((p) => ({ ...p, [k]: e.target.value }))}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                ))}
                <p className="si-codex">
                  The provider’s address for Claude Code is in its docs. Its limits and prices are its own: Usage shows only
                  the tokens used.
                </p>
              </>
            ) : (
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
            )}
            {error && <div className="acct-error">{error}</div>}
            <div className="btn-row right">
              <button type="button" className="btn" onClick={cancel}>
                Cancel
              </button>
              <button type="button" ref={startRef} className="btn primary si-start" disabled={starting} onClick={start}>
                {starting && <Spinner size={10} />} {method === 'provider' ? 'Add' : 'Start'}
              </button>
            </div>
          </>
        )}

        {phase === 'waiting' && (
          <>
            <div className="si-wait">
              <Spinner size={12} />
              <span>{state === 'starting' ? `Starting ${loginCommand}…` : 'Finish signing in in your browser'}</span>
            </div>
            {status?.url && (
              <div className="si-url">
                <button type="button" className="btn si-open" onClick={() => window.open(status.url, '_blank', 'noopener')} title={status.url}>
                  Open sign-in page
                </button>
                <span className="si-hint">if the browser did not open</span>
              </div>
            )}
            {status?.deviceCode && (
              <div className="si-device">
                <span className="si-label">One-time code</span>
                <code className="si-device-code">{status.deviceCode}</code>
                <span className="si-hint">type it on the sign-in page; it expires in 15 minutes</span>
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
