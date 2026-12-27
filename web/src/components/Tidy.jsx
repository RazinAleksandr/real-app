// Tidy Up in the UI: the card in the orb's panel (how many chats can go and why), Review (the list with ticks), the
// line after it with one Undo, and the Archive tab (find, bring back, delete). Rules: server lib/tidy.js.
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { api } from '../api.js';
import { useApp, setState, openAgent, agentById, rememberHistoryAgent, toggleProactivePanel, openContextMenu } from '../state.js';
import {
  ARCHIVED_WHY, TIDY_REASONS, archiveTidy, chats, deleteChats, notNowTidy, openArchive, openTidyReview, reasonText, setTidy, tidyItems, unarchive, undoTidy,
} from '../tidy.js';
import { cx, relTime, projectTitle } from '../lib.js';
import { messagePreview } from '../markdown.js';
import { ChatAgentMark } from './Accounts.jsx';
import { useFocusReturn } from '../focus.js';
import { useNow, Spinner } from './common.jsx';

const DAY = 86400e3;
const placeOf = (a, spaces) => {
  const sp = spaces.find((s) => s.id === a.spaceId);
  return `${sp?.title || a.spaceId} · ${a.projectId ? projectTitle(sp, a.projectId) : 'General'}`;
};
const ago = (t) => (relTime(t) === 'now' ? 'just now' : `${relTime(t)} ago`);

// ---------------------------------------------------------------- in the orb's panel

export function TidyCard() {
  const tidy = useApp((s) => s.tidy);
  useApp((s) => tidyItems(s).length);
  const items = tidyItems();
  useNow(60000);
  if (!tidy) return null;
  const last = tidy.last && Date.now() - tidy.last.at < DAY ? tidy.last : null;
  if (last) {
    return (
      <section className="td-card td-done" aria-label="Tidy Up">
        <div className="td-line">
          <Icon name="archive" size={14} className="td-icon" />
          <button type="button" className="td-line-text" onClick={() => { toggleProactivePanel(false); openArchive(); }} title="Open the archive">Archived {chats(last.count)}</button>
          <button type="button" className="link" onClick={() => undoTidy(last.id)}>Undo</button>
        </div>
        {!last.auto && !tidy.auto && tidy.days > 0 && (
          <label className="td-auto">
            <input type="checkbox" checked={false} onChange={() => setTidy({ auto: true })} />
            <span>Archive old chats by itself<small>Once a day. You see one line here, with Undo.</small></span>
          </label>
        )}
      </section>
    );
  }
  if (!items.length || tidy.auto || tidy.snoozedUntil > Date.now()) return null;
  const why = TIDY_REASONS.map((r) => [r, items.filter((x) => x.reason === r).length]).filter(([, n]) => n).map(([r, n]) => `${n} ${reasonText(r, tidy.days)}`);
  return (
    <section className="td-card" aria-label="Tidy Up">
      <h3 className="td-title">{chats(items.length)} can go to the archive</h3>
      <p className="td-note">{why.join(', ')}. Nothing is deleted.</p>
      <div className="td-actions">
        <button type="button" className="btn" onClick={() => archiveTidy(items.map((x) => x.id))}>Archive {items.length}</button>
        <button type="button" className="btn td-quiet" onClick={openTidyReview}>Review</button>
        <button type="button" className="btn td-quiet td-later" title="Real asks again in a month" onClick={notNowTidy}>Not Now</button>
      </div>
    </section>
  );
}

// A pinned chat its own agent is about to delete (Claude Code, 30 days without use): one quiet line over the chat.
export function ExpiryLine({ agent }) {
  const now = useNow(60000);
  if (!agent?.pinned || !agent.expiresAt || agent.expiresAt - now > 5 * DAY) return null;
  const days = Math.max(1, Math.ceil((agent.expiresAt - now) / DAY));
  return (
    <div className="td-expiry" role="note">
      <Icon name="clock" size={12} /> Claude Code deletes chats not used for a while: this one in {days} day{days === 1 ? '' : 's'}. A new message keeps it.
    </div>
  );
}

// ---------------------------------------------------------------- Review

export function TidyReview() {
  const open = useApp((s) => s.tidyReview);
  return open ? <Review /> : null;
}

function Tick({ checked, some, onChange, label }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.indeterminate = !!some && !checked; }, [some, checked]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={onChange} aria-label={label} />;
}

function Review() {
  const tidy = useApp((s) => s.tidy);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const [off, setOff] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const ok = useRef(null);
  useFocusReturn(box);
  useEffect(() => ok.current?.focus(), []);
  const items = useMemo(() => tidyItems(), [tidy, agents]);
  const groups = TIDY_REASONS.map((r) => [r, items.filter((x) => x.reason === r).map((x) => agentById(x.id)).sort((a, b) => a.lastActive - b.lastActive)]).filter(([, l]) => l.length);
  const ids = items.map((x) => x.id).filter((id) => !off.has(id));
  const close = () => !busy && setState({ tidyReview: false });
  const flip = (list, on) => setOff((o) => { const n = new Set(o); for (const id of list) on ? n.delete(id) : n.add(id); return n; });
  return (
    <div className={cx('modal-backdrop td-backdrop', busy && 'leaving')} onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
      <div ref={box} className="modal td-review" role="dialog" aria-modal="true" aria-labelledby="td-title">
        <h3 id="td-title">Tidy Up Chats</h3>
        <p className="muted">Untick a chat to keep it: Real will not suggest it again until you use it.</p>
        <div className="td-list">
          {!items.length && <div className="td-empty">Nothing to tidy up.</div>}
          {groups.map(([reason, list]) => {
            const on = list.filter((a) => !off.has(a.id)).length;
            return (
              <section key={reason}>
                <label className="td-group">
                  <Tick checked={on === list.length} some={on > 0} onChange={() => flip(list.map((a) => a.id), on < list.length)} label={`All: ${reasonText(reason, tidy.days)}`} />
                  <span className="td-group-name">{reasonText(reason, tidy.days)}</span>
                  <span className="count">{list.length}</span>
                </label>
                {list.map((a) => (
                  <label key={a.id} className={cx('td-row', off.has(a.id) && 'off')} data-agent={a.id}>
                    <input type="checkbox" checked={!off.has(a.id)} onChange={(e) => flip([a.id], e.target.checked)} />
                    <span className="td-name">{a.name}</span>
                    <span className="td-last" title={a.lastPrompt || ''}>{a.lastPrompt ? messagePreview(a.lastPrompt, { plain: true }) : ''}</span>
                    <span className="td-place">{placeOf(a, spaces)}</span>
                    <ChatAgentMark agent={a} />
                    <span className="row-time">{relTime(a.lastActive)}</span>
                  </label>
                ))}
              </section>
            );
          })}
        </div>
        <div className="btn-row right">
          <span className="td-foot">{off.size > 0 && `${off.size} will stay`}</span>
          <button type="button" className="btn" onClick={close} data-back>Cancel</button>
          <button ref={ok} type="button" className="btn primary" disabled={!ids.length || busy} onClick={() => { setBusy(true); archiveTidy(ids, [...off]); }}>Archive {ids.length || ''}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the Archive tab

const OLD_MS = 30 * DAY;

// Real tidied up by itself, and without Proactive there is no orb to say so: said here while it can be undone.
function ByItself() {
  const last = useApp((s) => (s.proactive === null && s.tidy?.last?.auto ? s.tidy.last : null));
  useNow(60000);
  if (!last) return null;
  return (
    <div className="td-line td-by-itself" role="status">
      <Icon name="archive" size={14} className="td-icon" />
      <span>Archived {chats(last.count)}</span>
      <span className="td-ago">{ago(last.at)}</span>
      <button type="button" className="link" onClick={() => undoTidy(last.id)}>Undo</button>
    </div>
  );
}

export function ArchivePage() {
  const spaces = useApp((s) => s.spaces);
  const agents = useApp((s) => s.agents);
  const rev = useApp((s) => s.archiveRev);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(() => new Set());
  const now = useNow(60000);
  useEffect(() => {
    let live = true;
    api.archive().then((r) => live && (setData(r), setError('')), (e) => live && setError(e.message || String(e)));
    return () => { live = false; };
  }, [agents, rev]);
  if (!data) return <div className="pane-empty">{error || <Spinner />}</div>;

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = data.chats
    .filter((a) => { const text = `${a.name} ${a.lastPrompt || ''} ${placeOf(a, spaces)}`.toLowerCase(); return words.every((w) => text.includes(w)); })
    .sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
  const old = data.chats.filter((a) => a.archivedAt && now - a.archivedAt > OLD_MS);
  const oldGone = old.filter((a) => a.canDelete);
  const picked = data.chats.filter((a) => sel.has(a.id));
  const flip = (id, on) => setSel((s) => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; });
  const remove = async (chatsToGo, opts) => {
    const can = chatsToGo.filter((a) => a.canDelete);
    if (await deleteChats(can.map((a) => a.id), { stay: chatsToGo.length - can.length, subs: can.reduce((n, a) => n + (a.subs || 0), 0), ...opts })) setSel(new Set());
  };
  const open = (a) => {
    if (!agentById(a.id)) rememberHistoryAgent(a); // too old for the list
    openAgent(a.id);
  };
  const back = (ids) => { setSel(new Set()); unarchive(ids); };
  const menu = (e, a) => {
    e.preventDefault();
    openContextMenu(e.clientX, e.clientY, [
      { label: 'Open', run: () => open(a) },
      { label: 'Unarchive', run: () => back([a.id]) },
      (a.canDelete || a.why) && { separator: true },
      a.why && { label: 'Delete…', disabled: true, hint: a.why },
      a.canDelete && { label: 'Delete…', danger: true, run: () => remove([a], { title: `Delete “${a.name}”?` }) },
    ]);
  };
  return (
    <div className="usage-page td-page">
      <header className="us-top">
        <div>
          <h1>Archive</h1>
          <p className="us-lead">{!data.chats.length ? 'Archived chats come here.' : `Write in a chat and it is back in the list.${data.claudeDays ? ` Claude Code deletes its own chats after ${data.claudeDays} days without use.` : ''}`}</p>
        </div>
        <div className="us-top-right">
          {oldGone.length > 0 && (
            <button type="button" className="btn" title={`${chats(oldGone.length)} archived more than 30 days ago`} onClick={() => remove(old, { lead: 'They were archived more than 30 days ago.' })}>
              Delete Older Than 30 Days…
            </button>
          )}
        </div>
      </header>
      <div className="us-body">
        <div className="td-wrap">
          <ByItself />
          <div className="td-tools">
            <div className="filter-box td-find">
              <Icon name="search" size={13} />
              <input className="input bare" placeholder="Find in the archive" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} aria-label="Find in the archive" />
            </div>
            {picked.length > 0 && (
              <div className="td-picked">
                <span>{picked.length} selected</span>
                <button type="button" className="btn small" onClick={() => back(picked.map((a) => a.id))}>Unarchive</button>
                {picked.some((a) => a.canDelete) && <button type="button" className="btn small" onClick={() => remove(picked)}>Delete…</button>}
                <button type="button" className="link" onClick={() => setSel(new Set())}>Clear</button>
              </div>
            )}
          </div>
          {!list.length && data.chats.length > 0 && <div className="td-empty">No archived chat matches.</div>}
          {list.map((a) => (
            <div key={a.id} className={cx('td-row td-arch', sel.has(a.id) && 'on')} data-agent={a.id} onContextMenu={(e) => menu(e, a)}>
              <input type="checkbox" checked={sel.has(a.id)} onChange={(e) => flip(a.id, e.target.checked)} aria-label={`Select ${a.name}`} />
              <ChatAgentMark agent={a} />
              <button type="button" className="td-name" onClick={() => open(a)} title={a.lastPrompt || 'Open the chat'}>{a.name}</button>
              <span className="td-place">{placeOf(a, spaces)}</span>
              <span className="td-when" title={a.archivedAt ? `Archived ${new Date(a.archivedAt).toLocaleString()}\nLast message ${ago(a.lastActive)}` : ''}>
                {ARCHIVED_WHY[a.archivedWhy] || ARCHIVED_WHY.you}{a.archivedAt ? ` · ${ago(a.archivedAt)}` : ''}
              </span>
              <span className="td-row-actions">
                <button type="button" className="btn small" onClick={() => back([a.id])}>Unarchive</button>
                <button type="button" className="icon-btn" title="More" aria-label={`More for ${a.name}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu({ preventDefault() {}, clientX: r.left, clientY: r.bottom + 2 }, a); }}><Icon name="more" size={14} /></button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
