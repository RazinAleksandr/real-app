// The proactive layer in the UI: one entry point (the orb in the title bar, or the phone's top bar), its panel (the
// level slider of a Space, the moments waiting for an answer, back later and answered, quiet hours and the day's
// looks), and the moment's card inside its target chat with Yes / Later / No and why it was found. Nothing is sent
// without the Yes (server lib/brain.js; SPEC.md "Proactive").
import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, getState, PROACTIVE_LEVELS, MOMENT_KIND, liveMoments, momentOf, proactiveLevel, setProactiveLevel, setProactiveQuiet,
  unmuteMoments, proactiveLook, toggleProactivePanel, answerMoment, dayTime, openAgent, openContextMenu, agentById,
} from '../state.js';
import { cx, relTime, initials, spaceAccent, projectTitle } from '../lib.js';
import { useNow, Spinner } from './common.jsx';
import { TidyCard } from './Tidy.jsx';

// What each level does, in one sentence each (the slider shows the one under the thumb).
export const LEVEL_TEXT = {
  off: 'Real does not look at the chats of this Space.',
  light: 'Only what is stuck (a question you owe, broken work): up to 2 a day, never a notification.',
  medium: 'Also the next step after finished work: up to 4 a day, a notification only when a chat waits for you.',
  high: 'Also ideas for new work and a look every morning: up to 8 a day, notifications for all but ideas.',
};
const LEVEL_NAME = { off: 'Off', light: 'Light', medium: 'Medium', high: 'High' };
const YES_LABEL = { send: 'Yes, send', draft: 'Yes, type it', new_chat: 'Yes, new chat…' };
const YES_HINT = {
  send: 'Sends the message below to the chat as yours, and the agent starts on it.',
  draft: 'Types the message into the chat for you to finish; nothing is sent.',
  new_chat: 'Opens the New chat form in the project with this message; you start it.',
};

const inQuiet = (q, t = Date.now()) => {
  if (!q) return false;
  const h = new Date(t).getHours();
  return q.from > q.to ? h >= q.from || h < q.to : h >= q.from && h < q.to;
};
const hh = (h) => `${String(h).padStart(2, '0')}:00`;

// The sphere. state: off | quiet | looking | has | paused.
export function Orb({ state = 'quiet', size = 16 }) {
  return <span className={cx('orb', `orb-${state}`)} style={{ '--orb-size': `${size}px` }} aria-hidden="true" />;
}

// What the orb says: off (no Space on), looking (a look runs), has (moments wait), paused (quiet hours), quiet.
export function useOrbState() {
  const p = useApp((s) => s.proactive);
  const n = useApp((s) => liveMoments(s).length);
  useNow(60000);
  if (!p) return { state: 'off', n: 0, on: false };
  const on = Object.values(p.spaces || {}).some((v) => v && v !== 'off') || Object.values(p.projects || {}).some((v) => v && v !== 'off');
  const state = !on ? 'off' : p.looking?.length ? 'looking' : n ? 'has' : inQuiet(p.quiet) ? 'paused' : 'quiet';
  return { state, n, on, p };
}

const ORB_TITLE = {
  off: 'Proactive: off. Real can notice forgotten or half-done work in your chats.',
  quiet: 'Proactive: nothing waits for you.',
  looking: 'Proactive: looking at your chats…',
  paused: 'Proactive: quiet hours.',
};

// The single entry point, in the title bar.
export function OrbButton() {
  const { state, n } = useOrbState();
  const open = useApp((s) => s.proactivePanel);
  const exists = useApp((s) => s.proactive !== null);
  if (!exists) return null;
  return (
    <button
      type="button"
      className={cx('orb-btn', n > 0 && 'has', open && 'open')}
      onClick={() => toggleProactivePanel()}
      title={n ? `Proactive: ${n} moment${n === 1 ? '' : 's'} wait for your answer` : ORB_TITLE[state]}
      aria-label={n ? `Proactive, ${n} moment${n === 1 ? '' : 's'}` : 'Proactive'}
      aria-expanded={open}
    >
      <Orb state={state} />
      {n > 0 && <span className="orb-count">{n}</span>}
    </button>
  );
}

// ---------------------------------------------------------------- the panel

export function ProactivePanel({ mobile = false }) {
  const open = useApp((s) => s.proactivePanel);
  const p = useApp((s) => s.proactive);
  const spaces = useApp((s) => s.spaces);
  const selected = useApp((s) => s.selectedSpaceId);
  const focus = useApp((s) => s.proactiveFocus);
  const theme = useApp((s) => s.resolvedTheme);
  const ref = useRef(null);
  const real = spaces.filter((sp) => !sp.virtual && sp.id !== 'other');
  const asked = useApp((s) => s.proactiveSpace);
  const [spaceId, setSpaceId] = useState(null);
  useEffect(() => setSpaceId(asked), [open, asked]);

  useEffect(() => {
    if (!open || mobile) return undefined;
    const close = (e) => {
      if (ref.current?.contains(e.target) || e.target.closest?.('.context-menu, .orb-btn, .toast')) return;
      toggleProactivePanel(false);
    };
    const key = (e) => {
      if (e.key !== 'Escape' || getState().contextMenu) return;
      toggleProactivePanel(false);
      document.querySelector('.orb-btn')?.focus();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', key);
    };
  }, [open, mobile]);

  if (!open || !p) return null;
  // The panel shows one Space: the one asked for or clicked, else the focused moment's, else this window's Space when
  // something waits there (or nowhere), else the first Space where something waits. The chips count what waits.
  const waiting = (id) => (p.moments || []).filter((m) => m.status === 'shown' && m.spaceId === id).length;
  const has = (id) => id && real.some((sp) => sp.id === id);
  const focusSpace = (p.moments || []).find((m) => m.id === focus)?.spaceId;
  const busy = real.find((sp) => waiting(sp.id))?.id;
  const sid = has(spaceId) ? spaceId : has(focusSpace) ? focusSpace : has(selected) && (waiting(selected) || !busy) ? selected : busy || real[0]?.id;
  const moments = (p.moments || []).filter((m) => m.spaceId === sid);
  const now = moments.filter((m) => m.status === 'shown').sort((a, b) => (b.id === focus) - (a.id === focus) || b.shownAt - a.shownAt);
  const later = moments.filter((m) => m.status === 'snoozed').sort((a, b) => a.snoozedUntil - b.snoozedUntil);
  const earlier = moments.filter((m) => ['accepted', 'dismissed'].includes(m.status)).slice(0, 6);
  const level = sid ? proactiveLevel(sid, null, { proactive: p }).level : 'off';
  const today = p.today?.spaces?.[sid] || { looks: 0, costUsd: 0 };
  const looking = p.looking?.includes(sid);
  const muted = (p.muted?.[sid] || []);
  return (
    <div className={cx('pv-panel', mobile && 'pv-sheet')} ref={ref} role="dialog" aria-label="Proactive">
      <div className="pv-head">
        <Orb state={looking ? 'looking' : now.length ? 'has' : level === 'off' ? 'off' : 'quiet'} size={18} />
        <div className="pv-head-title">
          <b>Proactive</b>
          <span className="pv-head-sub">{now.length ? `${now.length} moment${now.length === 1 ? '' : 's'} for you` : !sid ? 'No Spaces yet' : level === 'off' ? 'Off in this Space' : 'Nothing waits for you'}</span>
        </div>
        {sid && level !== 'off' && (
          <button type="button" className="icon-btn" title={looking ? 'Looking…' : 'Look now: check this Space’s chats past the waiting'} disabled={looking} onClick={() => proactiveLook(sid)}>
            {looking ? <Spinner size={12} /> : <Icon name="refresh" size={14} />}
          </button>
        )}
        <button type="button" className="icon-btn" title="Close" aria-label="Close" data-back onClick={() => toggleProactivePanel(false)}>
          <Icon name="close" size={14} />
        </button>
      </div>

      {real.length > 1 && (
        <div className="pv-spaces" role="tablist" aria-label="Space">
          {real.map((sp) => {
            const lv = proactiveLevel(sp.id, null, { proactive: p }).level;
            const n = waiting(sp.id);
            return (
              <button key={sp.id} type="button" role="tab" aria-selected={sp.id === sid} className={cx('pv-space', sp.id === sid && 'on')}
                style={{ '--space': spaceAccent(spaces, sp.id, theme) }} onClick={() => setSpaceId(sp.id)} title={`${sp.title}: ${LEVEL_NAME[lv]}`}>
                <span className="pv-space-mark">{initials(sp.title)}</span>
                <span className="pv-space-name">{sp.title}</span>
                <span className={cx('pv-space-level', lv !== 'off' && 'on')}>{LEVEL_NAME[lv]}</span>
                {n > 0 && <span className="pv-space-count" aria-label={`${n} waiting`}>{n}</span>}
              </button>
            );
          })}
        </div>
      )}
      {sid && <LevelSlider spaceId={sid} level={level} />}
      {muted.length > 0 && (
        <div className="pv-muted">
          Not here:{' '}
          {muted.map((k) => (
            <button key={k} type="button" className="pv-chip" title="Show this kind again" onClick={() => unmuteMoments(sid, k)}>
              {MOMENT_KIND[k]} <Icon name="x" size={10} />
            </button>
          ))}
        </div>
      )}

      <div className="pv-body">
        {!mobile && <TidyCard />}
        {now.length > 0 && (
          <section className="pv-section">
            <div className="pv-section-title">Now <span className="pv-count">{now.length}</span></div>
            {now.map((m) => <MomentCard key={m.id} mo={m} variant="list" />)}
          </section>
        )}
        {!now.length && (
          <div className="pv-empty">
            {!sid ? 'Make a Space first (+ → New Space…): you turn this on for each Space.' : level === 'off'
              ? 'Turn it on and Real will point out work that looks forgotten or half-done, right in its chat. You answer Yes, Later or No; nothing is sent without your Yes.'
              : 'When a chat looks forgotten or half-done, its card appears here and in the chat.'}
          </div>
        )}
        {later.length > 0 && (
          <section className="pv-section">
            <div className="pv-section-title">Later <span className="pv-count">{later.length}</span></div>
            {later.map((m) => <MomentRow key={m.id} mo={m} note={`Back ${dayTime(m.snoozedUntil)}`} />)}
          </section>
        )}
        {earlier.length > 0 && (
          <section className="pv-section">
            <div className="pv-section-title">Earlier</div>
            {earlier.map((m) => <MomentRow key={m.id} mo={m} note={m.status === 'accepted' ? ANSWER[m.answer] || 'Yes' : NO_TEXT[m.answer] || 'No'} rate />)}
          </section>
        )}
      </div>

      <div className="pv-foot">
        <QuietHours quiet={p.quiet} />
        <span className="pv-today" title="The looks the model took in this Space today and what they would cost at API prices (a subscription counts them against its limits).">
          Today {today.looks} look{today.looks === 1 ? '' : 's'} · ${today.costUsd.toFixed(3)}
        </span>
      </div>
    </div>
  );
}
const ANSWER = { sent: 'Sent', draft: 'Typed in', new_chat: 'New chat', yes: 'Yes' };
const NO_TEXT = { done: 'Already done', not_useful: 'Not useful', mute: 'No more like this' };

// Off · Light · Medium · High, and what the level under the thumb does.
export function LevelSlider({ spaceId, level }) {
  const i = PROACTIVE_LEVELS.indexOf(level);
  const set = (lv) => lv !== level && setProactiveLevel(spaceId, null, lv);
  const onKey = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') set(PROACTIVE_LEVELS[Math.min(3, i + 1)]);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') set(PROACTIVE_LEVELS[Math.max(0, i - 1)]);
    else if (e.key === 'Home') set(PROACTIVE_LEVELS[0]);
    else if (e.key === 'End') set(PROACTIVE_LEVELS[3]);
    else return;
    e.preventDefault();
  };
  return (
    <div className="pv-level">
      <div className="pv-slider" role="slider" tabIndex={0} aria-label="Proactive level" aria-valuemin={0} aria-valuemax={3} aria-valuenow={i} aria-valuetext={LEVEL_NAME[level]}
        onKeyDown={onKey} style={{ '--pv-fill': `${(i / 3) * 100}%` }} data-level={level}>
        <div className="pv-track"><div className="pv-fill" /></div>
        {PROACTIVE_LEVELS.map((lv, k) => (
          <button key={lv} type="button" tabIndex={-1} className={cx('pv-stop', k <= i && 'past', k === i && 'on')} style={{ left: `${(k / 3) * 100}%` }} onClick={() => set(lv)} aria-label={LEVEL_NAME[lv]}>
            <span className="pv-dot" />
            <span className="pv-stop-label">{LEVEL_NAME[lv]}</span>
          </button>
        ))}
      </div>
      <p className="pv-level-text">{LEVEL_TEXT[level]}</p>
    </div>
  );
}

function QuietHours({ quiet }) {
  const pick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const opt = (from, to) => ({ label: `${hh(from)}–${hh(to)}`, kbd: quiet?.from === from && quiet?.to === to ? '✓' : undefined, run: () => setProactiveQuiet({ from, to }) });
    openContextMenu(r.left, r.top - 4 - 5 * 26, [opt(22, 9), opt(21, 8), opt(23, 10), opt(20, 7), { label: 'No Quiet Hours', kbd: quiet ? undefined : '✓', run: () => setProactiveQuiet(null) }]);
  };
  return (
    <button type="button" className="pv-quiet" onClick={pick} title="Quiet hours: no looks and no moments; what comes up waits for the morning">
      <Icon name="clock" size={12} /> {quiet ? `Quiet ${hh(quiet.from)}–${hh(quiet.to)}` : 'No quiet hours'}
    </button>
  );
}

// ---------------------------------------------------------------- a moment

function whereOf(mo, spaces) {
  const a = mo.agentId ? agentById(mo.agentId) : null;
  const space = spaces.find((sp) => sp.id === mo.spaceId);
  const project = mo.projectId ? projectTitle(space, mo.projectId) : 'General';
  return { a, space, label: a ? `${a.name} · ${project}` : `New chat in ${project}` };
}

function laterMenu(e, mo) {
  const r = e.currentTarget.getBoundingClientRect();
  const now = new Date();
  const evening = new Date(now).setHours(18, 0, 0, 0);
  const quiet = getState().proactive?.quiet;
  const morning = new Date(now);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(quiet?.to ?? 9, 0, 0, 0);
  openContextMenu(r.left, r.bottom + 4, [
    { label: 'In 1 Hour', run: () => answerMoment(mo, 'later', { until: Date.now() + 3600e3 }) },
    now.getHours() < 17 && { label: 'This Evening', kbd: '18:00', run: () => answerMoment(mo, 'later', { until: evening }) },
    { label: 'Tomorrow Morning', kbd: hh(morning.getHours()), run: () => answerMoment(mo, 'later', { until: morning.getTime() }) },
  ].filter(Boolean));
}

function noMenu(e, mo) {
  const r = e.currentTarget.getBoundingClientRect();
  openContextMenu(r.left, r.bottom + 4, [
    { label: 'Already Done', hint: 'It was done or is being done elsewhere; Real checks harder next time.', run: () => answerMoment(mo, 'no', { reason: 'done' }) },
    { label: 'Not Useful', hint: 'Real learns this kind is less useful here.', run: () => answerMoment(mo, 'no', { reason: 'not_useful' }) },
    { separator: true },
    { label: `No More “${MOMENT_KIND[mo.kind]}” Here`, hint: 'Real stops proposing this kind in this Space (you can turn it back on).', run: () => answerMoment(mo, 'no', { reason: 'mute' }) },
  ]);
}

// The card: in the orb's panel (list), floating in its chat's terminal (chat), or in the phone's chat (mobile).
export function MomentCard({ mo, variant = 'list', onCollapse }) {
  const spaces = useApp((s) => s.spaces);
  const working = useApp((s) => agentById(mo.agentId, s)?.status === 'working');
  const [why, setWhy] = useState(false);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(null);
  useNow(60000);
  const { label } = whereOf(mo, spaces);
  const act = async (answer, body) => {
    setBusy(answer);
    await answerMoment(mo, answer, body);
    setBusy(null);
  };
  const action = mo.action || 'send';
  return (
    <article className={cx('moment', `moment-${variant}`, `kind-${mo.kind}`)} data-moment={mo.id}>
      <header className="moment-head">
        <Orb state="has" size={variant === 'list' ? 10 : 12} />
        <span className="moment-kind">{MOMENT_KIND[mo.kind]}</span>
        <span className="moment-age" title={new Date(mo.shownAt || mo.createdAt).toLocaleString()}>{relTime(mo.shownAt || mo.createdAt)}</span>
        {variant !== 'list' && onCollapse && (
          <button type="button" className="icon-btn moment-hide" title="Hide the card (it stays in the orb)" aria-label="Hide" onClick={onCollapse}>
            <Icon name="chevronDown" size={12} />
          </button>
        )}
      </header>
      {variant === 'list' ? (
        <button type="button" className="moment-title" onClick={() => (mo.agentId ? (toggleProactivePanel(false), openAgent(mo.agentId)) : setFull(!full))} title={mo.agentId ? 'Open the chat' : undefined}>
          {mo.title}
        </button>
      ) : (
        <h3 className="moment-title">{mo.title}</h3>
      )}
      {variant === 'list' && <div className="moment-where">{label}</div>}
      {mo.why && <p className="moment-why">{mo.why}</p>}
      <blockquote className={cx('moment-draft', full && 'full')} onClick={() => setFull(!full)} title={full ? undefined : 'Show all'}>
        <span className="moment-draft-label">{action === 'new_chat' ? 'First message' : action === 'draft' ? 'You finish' : 'Message'}</span>
        <span className="moment-draft-text">{mo.draft}</span>
      </blockquote>
      {why && mo.evidence && (
        <p className="moment-evidence">
          <span className="muted">Found in the chat:</span> “{mo.evidence}”
        </p>
      )}
      <div className="moment-actions">
        <button type="button" className="btn primary moment-yes" disabled={!!busy} title={action === 'send' && working ? 'The chat is working: it gets the message the way it gets one you send while it works.' : YES_HINT[action]} onClick={() => act('yes')}>
          {busy === 'yes' ? <Spinner size={10} /> : null}
          {YES_LABEL[action]}
        </button>
        {action === 'send' && (
          <button type="button" className="btn moment-edit" disabled={!!busy} title="Types the message into the chat for you to change; nothing is sent" onClick={() => act('yes', { edit: true })}>
            Edit first
          </button>
        )}
        <button type="button" className="btn moment-later" disabled={!!busy} onClick={(e) => laterMenu(e, mo)}>
          Later <Icon name="chevronDown" size={10} />
        </button>
        <button type="button" className="btn moment-no" disabled={!!busy} onClick={(e) => noMenu(e, mo)}>
          No <Icon name="chevronDown" size={10} />
        </button>
        {mo.evidence && (
          <button type="button" className="link moment-why-btn" onClick={() => setWhy(!why)} aria-expanded={why}>
            {why ? 'Hide why' : 'Why this?'}
          </button>
        )}
      </div>
    </article>
  );
}

// A line for a moment back later or answered; answered ones take a rating 0–5.
function MomentRow({ mo, note, rate }) {
  const spaces = useApp((s) => s.spaces);
  const { label } = whereOf(mo, spaces);
  return (
    <div className="moment-row">
      <div className="moment-row-main">
        <span className="moment-row-title" title={mo.why}>{mo.title}</span>
        <span className="moment-row-meta">{label} · {note}</span>
      </div>
      {rate && <Rating mo={mo} compact />}
    </div>
  );
}

// 0–5: how useful a moment was, with an optional comment (the judge reads the comments).
export function Rating({ mo, compact = false, onDone }) {
  const [comment, setComment] = useState(null);
  const send = (body) => answerMoment(mo, 'feedback', body).then((r) => r && onDone?.());
  return (
    <div className={cx('rating', compact && 'compact')}>
      <div className="rating-scale" role="radiogroup" aria-label="How useful was it, 0 to 5">
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={mo.rating === n} className={cx('rating-n', mo.rating === n && 'on', mo.rating !== undefined && n <= mo.rating && 'lit')} onClick={() => send({ rating: n })} title={n === 0 ? 'Useless' : n === 5 ? 'Exactly right' : `${n} of 5`}>
            {n}
          </button>
        ))}
      </div>
      {!compact && comment === null && (
        <button type="button" className="link" onClick={() => setComment(mo.comment || '')}>Comment…</button>
      )}
      {!compact && comment !== null && (
        <form className="rating-comment" onSubmit={(e) => { e.preventDefault(); send({ comment }); setComment(null); }}>
          <input className="input" autoFocus value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What should Real do differently?" />
          <button type="submit" className="btn small" disabled={!comment.trim()}>Send</button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- in the chat

const hidden = new Set(); // cards hidden in this window (they stay in the orb)
const rated = new Set(); // rate lines closed in this window

// The moment of a chat, inside it: a card floating over the top right of the terminal (desktop) or above the phone's
// chat; after a Yes, a line to rate it. The card counts as seen when it shows.
export function ChatMoment({ agentId, mobile = false, inline = false }) {
  const mo = useApp((s) => momentOf(agentId, s));
  const recent = useApp((s) => (s.proactive?.moments || []).find((m) => m.agentId === agentId && m.status === 'accepted' && m.rating === undefined && Date.now() - (m.answeredAt || 0) < 2 * 3600e3 && !rated.has(m.id)) || null);
  const [, force] = useState(0);
  useEffect(() => {
    if (mo && !mo.seenAt) answerMoment(mo, 'seen');
  }, [mo?.id]);
  if (mo && !hidden.has(mo.id)) {
    return (
      <div className={cx('chat-moment', mobile && 'mobile', inline && 'inline')}>
        <MomentCard mo={mo} variant={mobile ? 'mobile' : 'chat'} onCollapse={() => { hidden.add(mo.id); force((x) => x + 1); }} />
      </div>
    );
  }
  if (mo) {
    return (
      <button type="button" className={cx('chat-moment-pill', mobile && 'mobile', inline && 'inline')} onClick={() => { hidden.delete(mo.id); force((x) => x + 1); }} title={mo.title}>
        <Orb state="has" size={10} /> {MOMENT_KIND[mo.kind]}
      </button>
    );
  }
  if (recent) {
    const close = () => { rated.add(recent.id); force((x) => x + 1); };
    return (
      <div className={cx('chat-rate', mobile && 'mobile', inline && 'inline')}>
        <Orb state="quiet" size={10} />
        <span className="chat-rate-text">{ANSWER[recent.answer] || 'Yes'}: “{recent.title}”. How useful?</span>
        <Rating mo={recent} onDone={close} />
        <button type="button" className="icon-btn" title="Not now" aria-label="Close" onClick={close}><Icon name="close" size={12} /></button>
      </div>
    );
  }
  return null;
}

// A chat row's mark in the sidebar: this chat has a moment waiting.
export function MomentMark({ agentId }) {
  const mo = useApp((s) => momentOf(agentId, s));
  if (!mo) return null;
  return <span className="moment-mark" title={`${MOMENT_KIND[mo.kind]}: ${mo.title}`}><Orb state="has" size={8} /></span>;
}
