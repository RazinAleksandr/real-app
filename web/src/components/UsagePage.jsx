// The Usage tab: one card per signed-in account (every account Real knows, used by a Space or not), the plan limits (the 5-hour window and the week, as the agent reports them) and what
// the chats used today and in the last 7 days. Claude: the cost at API prices; Codex: tokens. Refreshes every minute
// while it is open.
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import { useApp, openAddAccount, openSignIn } from '../state.js';
import { Spinner } from './common.jsx';
import { AGENT_NAMES, cx, relTime } from '../lib.js';

const ago = (t) => (relTime(t) === 'now' ? 'just now' : `${relTime(t)} ago`);

export const money = (v) => (v == null ? '—' : v >= 100 ? `$${Math.round(v).toLocaleString('en-US')}` : `$${v.toFixed(2)}`);
export const tokens = (n) => {
  const v = n || 0;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}K`;
  return String(v);
};

function resetText(t, now) {
  if (!t) return '';
  const ms = t - now;
  if (ms <= 60e3) return 'resets now';
  const mins = Math.round(ms / 60e3);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 24) {
    const d = new Date(t);
    return `resets ${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  }
  return h ? `resets in ${h} h ${m} min` : `resets in ${m} min`;
}

// One window: label, % used (with words past 80% and at 100%, not colour alone), a thin bar, when it resets.
function Meter({ label, win, now }) {
  if (!win) return null;
  const p = Math.round(win.pct);
  const level = win.pct >= 100 ? 'full' : win.pct >= 80 ? 'high' : 'ok';
  return (
    <div className={cx('us-meter', level)}>
      <div className="us-meter-head">
        <span className="us-meter-label">{label}</span>
        <span className="us-meter-value">
          {p}% used{level === 'full' ? ' · limit reached' : level === 'high' ? ' · near the limit' : ''}
        </span>
      </div>
      <div className="us-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
        <div className="us-fill" style={{ width: `${Math.max(0, Math.min(100, win.pct))}%` }} />
      </div>
      <div className="us-meter-foot">{resetText(win.resetsAt, now)}</div>
    </div>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="us-stat">
      <div className="us-stat-label">{label}</div>
      <div className="us-stat-value">{value}</div>
      {sub && <div className="us-stat-sub">{sub}</div>}
    </div>
  );
}

function Limits({ a, now }) {
  const L = a.limits || {};
  if (L.notInstalled) return <p className="us-msg">Claude Code is not installed: its limits show once it is.</p>;
  if (L.signedOut) {
    return (
      <p className="us-msg">
        Signed out.{' '}
        <button type="button" className="link" onClick={() => openSignIn(a.spaces[0] || null, a.id)}>
          Sign in
        </button>{' '}
        to see its limits.
      </p>
    );
  }
  if (L.error) return <p className="us-msg us-error">Limits unavailable: {L.error}</p>;
  if (!L.available) {
    if (a.agent === 'antigravity') return <p className="us-msg">Google quota is unavailable. Try Refresh.</p>;
    if (a.provider) return <p className="us-msg">Runs on {a.provider.host}: its limits and prices are the provider’s. Real counts the tokens.</p>;
    return (
      <p className="us-msg">
        {a.agent === 'codex' ? 'No Codex turn in the last week: the limits show after the next one.' : 'No plan limits for this account (an API key).'}
      </p>
    );
  }
  return (
    <>
      <Meter label="5-hour window" win={L.fiveHour} now={now} />
      <Meter label="Week" win={L.week} now={now} />
      {(L.more || []).map((m) => (
        <Meter key={m.label} label={m.label} win={m} now={now} />
      ))}
      {L.source === 'last turn' && L.asOf ? <p className="us-note">As of the last Codex turn, {ago(L.asOf)}.</p> : null}
    </>
  );
}

// Config folders signed in to this same account (two Spaces, one login): what each used. The plan and its limits are one.
function Parts({ a, spaces }) {
  if (!(a.parts?.length > 1)) return null;
  const claude = a.agent === 'claude';
  const value = (t) => (claude ? money(t?.cost) : tokens(t?.tokens));
  return (
    <div className="us-parts">
      <div className="us-parts-title">
        Signed in from {a.parts.length} config folders. It is one account, so its limits show once and the totals add up.
      </div>
      <table className="us-models" aria-label="By config folder">
        <thead>
          <tr>
            <td />
            <td className="us-num muted">Today</td>
            <td className="us-num muted">7 days</td>
          </tr>
        </thead>
        <tbody>
          {a.parts.map((p) => {
            const names = (p.spaces || []).map((id) => spaces.find((s) => s.id === id)?.title || id).join(', ');
            return (
              <tr key={p.id} className="us-part">
                <td className="us-model" title={[p.path, names].filter(Boolean).join(' · ')}>
                  <code>{p.path || p.id}</code>
                  {names && <span className="muted"> · {names}</span>}
                </td>
                <td className="us-num">{value(p.today)}</td>
                <td className="us-num">{value(p.week)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AccountCard({ a, spaces, now }) {
  const names = (a.spaces || []).map((id) => spaces.find((s) => s.id === id)?.title || id);
  const claude = a.agent === 'claude';
  const models = (a.week?.models || []).slice(0, 4);
  return (
    <section className="us-card" aria-label={`${a.label} (${AGENT_NAMES[a.agent]})`}>
      <header className="us-card-head">
        <Icon name={claude ? 'chat' : 'terminal'} size={14} />
        <span className="us-name" title={a.label}>
          {a.label}
        </span>
        <span className="tag">{AGENT_NAMES[a.agent]}</span>
        {a.plan && <span className="tag">{a.plan}</span>}
        <span className="us-spaces">{names.length ? names.join(', ') : 'No Space uses it'}</span>
      </header>
      <div className="us-card-body">
        <div className="us-limits">
          <Limits a={a} now={now} />
        </div>
        {a.agent === 'antigravity' ? (
          <p className="us-note">Google reports quota by model group. All Spaces share this account.</p>
        ) : <div className="us-usage">
          <div className="us-stats">
            {claude ? (
              <>
                <Stat label="Today" value={money(a.today?.cost)} sub={`${tokens(a.today?.tokens)} tokens`} />
                <Stat label="Last 7 days" value={money(a.week?.cost)} sub={`${tokens(a.week?.tokens)} tokens`} />
              </>
            ) : (
              <>
                <Stat label="Today" value={tokens(a.today?.tokens)} sub="tokens" />
                <Stat label="Last 7 days" value={tokens(a.week?.tokens)} sub="tokens" />
              </>
            )}
          </div>
          {models.length > 0 && (
            <table className="us-models" aria-label="Last 7 days by model">
              <tbody>
                {models.map((m) => (
                  <tr key={m.model}>
                    <td className="us-model">{m.model}</td>
                    <td className="us-num">{claude ? money(m.cost) : ''}</td>
                    <td className="us-num muted">{tokens(m.tokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>}
      </div>
      <Parts a={a} spaces={spaces} />
    </section>
  );
}

export default function UsagePage() {
  const spaces = useApp((s) => s.spaces);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async (refresh) => {
    setBusy(true);
    try {
      setData(await api.usage(refresh));
      setError(null);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
      setNow(Date.now());
    }
  }, []);
  useEffect(() => {
    load(false);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load(false);
    }, 60e3);
    return () => clearInterval(t);
  }, [load]);
  // A sign-in (Add Account… or a card's Sign in) just closed, or an account (or its agent's CLI) came or went: show the cards as they are now.
  const signingIn = useApp((s) => !!s.signIn);
  const accountIds = useApp((s) => (s.accounts || []).map((a) => a.id + (a.problem || '')).join());
  const seen = useRef(null);
  useEffect(() => {
    const now = `${signingIn}|${accountIds}`;
    if (seen.current != null && seen.current !== now && !signingIn) load(false);
    seen.current = now;
  }, [signingIn, accountIds, load]);
  const accounts = data?.accounts || [];
  return (
    <div className="usage-page">
      <div className="us-top">
        <div>
          <h1>Usage</h1>
          <p className="us-lead">Plan limits and what your chats used, per account.</p>
        </div>
        <div className="us-top-right">
          {data && <span className="us-updated">Updated {ago(data.scannedAt || now)}</span>}
          <button type="button" className="btn small us-add" onClick={() => openAddAccount('claude')} title="Sign in to Claude Code, Codex or Antigravity">
            <Icon name="plus" size={12} /> Add Account…
          </button>
          <button type="button" className="btn small" onClick={() => load(true)} disabled={busy}>
            {busy ? <Spinner size={10} /> : <Icon name="refresh" size={12} />} Refresh
          </button>
        </div>
      </div>
      <div className="us-body">
        {error && <p className="us-msg us-error">Could not load usage: {error}</p>}
        {!data && !error && (
          <p className="us-msg">
            <Spinner size={10} /> Reading limits and transcripts…
          </p>
        )}
        {accounts.map((a) => (
          <AccountCard key={`${a.agent}:${a.id}`} a={a} spaces={spaces} now={now} />
        ))}
        {data && (
          <p className="us-foot">
            Claude Code costs are estimates based on token counts and API prices. Your plan determines the bill.
            Codex reports tokens and limits with each turn. Antigravity reports quota by model group.
            Folders with the same login and organization share one card.
          </p>
        )}
      </div>
    </div>
  );
}
