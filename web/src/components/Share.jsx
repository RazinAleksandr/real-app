// Sharing a chat with people (share.js): the owner's Share window, a guest's Open Invitation, and a shared chat as its
// guest sees it: live, read only. On the phone the window is a sheet, and joining is for the computer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, agentById, getState, openContextMenu } from '../state.js';
import { cx } from '../lib.js';
import { closeJoinDialog, closeShareDialog, backFromShared, joinWith, loadSharing, openShareDialog, shareApi, shareOf, sharedMenuItems, sharedOf } from '../share.js';
import { IconButton, Spinner, StatusDot } from './common.jsx';
import { Steps, timeLabel } from './Chat.jsx';
import { Markdown } from './Markdown.jsx';
import { NavBar } from './MobileBars.jsx';
import { useFocusReturn } from '../focus.js';

const Face = ({ name, icon }) => <span className="sh-face" aria-hidden="true">{icon ? <Icon name={icon} size={13} /> : (name || '?').trim()[0].toUpperCase()}</span>;
const day = (ts) => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
const hour = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const when = (ts) => (new Date(ts).toDateString() === new Date().toDateString() ? hour(ts) : `${day(ts)}, ${hour(ts)}`);
const whenNext = (ts) => (new Date(ts).toDateString() === new Date(Date.now() + 864e5).toDateString() ? `tomorrow, ${hour(ts)}` : when(ts));

function Window({ title, sub, onClose, closable = true, labelledby, className, children }) {
  const ref = useRef(null);
  const phone = useApp((s) => s.isMobile);
  useFocusReturn(ref);
  useEffect(() => {
    if (!ref.current.contains(document.activeElement)) (ref.current.querySelector('input:not([type=radio]), button.btn, button') || ref.current).focus();
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cx('modal-backdrop', 'sh-back', phone && 'sh-sheet')} onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), onClose())}>
      <div ref={ref} tabIndex={-1} className={cx('modal sh', className)} role="dialog" aria-modal="true" aria-labelledby={labelledby}>
        <div className="sh-top">
          <h3 id={labelledby}>{title}</h3>
          {closable && (phone ? <button type="button" className="sh-done" onClick={onClose}>Done</button> : <IconButton icon={<Icon name="close" size={14} />} title="Close" onClick={onClose} />)}
        </div>
        {sub && <p className="sh-sub">{sub}</p>}
        {children}
      </div>
    </div>
  );
}
const Row = ({ face, title, sub, children }) => (
  <div className="sh-row">
    {face}
    <span className="sh-main">
      {title}
      {sub && <small>{sub}</small>}
    </span>
    {children}
  </div>
);

export function PeopleDialog() {
  const d = useApp((s) => s.peopleDialog);
  return d ? <ShareWindow key={d.chat} chat={d.chat} /> : null;
}

// The link is made after the click, and a page may only write the clipboard at the click: so the clipboard gets the
// promise of it. → false: it was not copied, and the window shows it.
async function copyLater(link) {
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then((l) => new Blob([l], { type: 'text/plain' })) })]);
      return true;
    }
    await navigator.clipboard.writeText(await link);
    return true;
  } catch {
    return false;
  }
}

function ShareWindow({ chat }) {
  const agent = useApp((s) => agentById(chat, s));
  const everyone = useApp((s) => s.people);
  const shares = useApp((s) => s.shares);
  const phone = useApp((s) => s.isMobile);
  const [asked] = useState(() => !getState().myName); // the first time; the field stays until the window closes
  const [name, setName] = useState(() => getState().myName || '');
  const [info, setInfo] = useState(null);
  const [range, setRange] = useState('all');
  const [keys, setKeys] = useState(null);
  const [open, setOpen] = useState(false);
  const [hide, setHide] = useState([]);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [link, setLink] = useState(null); // { url, copied }: the invitation just made
  const field = useRef(null);
  useEffect(() => {
    if (!link?.copied) return undefined;
    const t = setTimeout(() => setLink(null), 3000); // the button is for the next person again
    return () => clearTimeout(t);
  }, [link]);

  const load = useCallback(() => shareApi.of(chat).then(setInfo, (e) => setError(e.message)), [chat]);
  useEffect(() => void load(), [load, shares, everyone]);
  useEffect(() => {
    shareApi.keys(chat, hide).then(setKeys, () => setKeys({ count: 0, list: [] }));
  }, [chat, hide, info?.hide]);

  const act = async (what, fn) => {
    if (busy) return;
    setBusy(what);
    setError(null);
    try {
      await fn();
      await loadSharing();
      await load();
    } catch (e) {
      if (e.code === 'name_needed' && field.current) {
        setNoName(true);
        field.current.focus();
      } else setError(e.message);
    }
    setBusy(null);
  };
  const body = { range: info?.shared ? info.range : range, hide };
  // Without a name neither button does anything: it takes you to the field and says why there.
  const [noName, setNoName] = useState(false);
  const named = () => {
    if (!asked || info?.shared || name.trim()) return true;
    setNoName(true);
    field.current?.focus();
    field.current?.scrollIntoView({ block: 'nearest' });
    return false;
  };
  const share = (person) => named() && act(person, () => shareApi.share(chat, { ...body, person }));
  const invite = () => {
    if (!named()) return undefined;
    return act('invite', async () => {
      const made = shareApi.invite(asked ? name.trim() : undefined).then(async (r) => {
        try {
          await shareApi.share(chat, { ...body, person: r.id });
        } catch (e) {
          await shareApi.cancel(r.id).catch(() => {});
          throw e;
        }
        return r.link;
      });
      const copied = await copyLater(made);
      setLink({ url: await made, copied });
    });
  };
  const addWord = () => {
    const w = word.trim();
    if (w.length < 3) return;
    setWord('');
    if (info?.shared) act('hide', () => shareApi.hide(chat, w));
    else setHide((l) => [...l, w]);
  };

  if (!agent) return null;
  const here = info?.people || [];
  const others = everyone.filter((p) => !p.invite && !here.some((h) => h.id === p.id));
  const found = keys?.count || 0;
  const off = info && !info.shared && info.allowed === false;
  return (
    <Window title="Share Chat" labelledby="sh-title" onClose={closeShareDialog} sub={`${agent.name}${info?.shared ? ` · they see ${info.range === 'now' ? 'what came since you shared it' : 'the whole chat'}` : ''}`}>
      {!info && !error && <p className="sh-wait"><Spinner size={12} /></p>}
      {off && <p className="sh-note">Sharing is off in this Space. Turn it on in the Space’s menu: {phone ? 'on your computer, ' : ''}Sharing…</p>}
      {info && !off && (
        <>
          {info.paused && <p className="sh-note" role="status">Paused: this chat’s terminal went on in another chat, so nothing new is shown. Stop sharing, then share the chat you want.</p>}
          {asked && !info.shared && (
            <div className="sh-box">
              <label className="sh-row">
                <span className="sh-main">Your name<small id="sh-name-why" className={cx(noName && 'bad')} role={noName ? 'alert' : undefined}>{noName ? 'Write it first: they see who invites them.' : 'They see it. Asked only this once.'}</small></span>
                <input ref={field} className="input" aria-invalid={noName} aria-describedby="sh-name-why" value={name} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => { setName(e.target.value); setNoName(false); }} />
              </label>
            </div>
          )}
          {!info.shared && (
            <>
              <div className="sh-label" id="sh-range">They see</div>
              <div className="sh-box" role="radiogroup" aria-labelledby="sh-range">
                {[['all', 'The whole chat'], ['now', 'Only what comes from now on']].map(([id, text]) => (
                  <label key={id} className="sh-row">
                    <input type="radio" name="sh-range" checked={range === id} onChange={() => setRange(id)} />
                    <span className="sh-main">{text}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <div className="sh-keys">
            <Icon name="key" size={15} />
            <span>
              {keys == null ? 'Looking for keys…' : found ? `${found} ${found === 1 ? 'value looks like a key' : 'values look like keys'}. Guests see •••• instead.` : 'No keys found.'}{' '}
              {keys && <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide List' : found ? 'Show' : 'Hide Something'}</button>}
              <br />
              Real can miss some: look through the chat first.
            </span>
          </div>
          {open && (
            <div className="sh-box sh-found">
              <div className="sh-found-list">
                {(keys?.list || []).map((k, i) => (
                  <Row key={i} title={<code>{k.sample}</code>} sub={`${k.who === 'owner' ? 'In your message' : k.who === 'agent' ? 'In the agent’s message' : `In ${k.part === 'output' ? 'the output of ' : ''}“${k.step}”`}${k.ts ? `, ${when(k.ts)}` : ''}`} />
                ))}
              </div>
              <div className="sh-row">
                <input className="input" placeholder="Hide something else, like a password" value={word} autoComplete="off" spellCheck={false} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && addWord()} />
                <button type="button" className="btn small" disabled={word.trim().length < 3} onClick={addWord}>Hide</button>
              </div>
            </div>
          )}
          <div className="sh-label">People</div>
          <div className="sh-box" data-people>
            {here.filter((p) => !p.invite).map((p) => (
              <Row key={p.id} face={<Face name={p.name} />} title={p.name} sub={p.watching ? 'Watching now' : p.online ? 'Online' : p.seen ? `Last here ${when(p.seen)}` : 'Not here yet'}>
                <button type="button" className="btn small" disabled={!!busy} onClick={() => act(p.id, () => shareApi.remove(chat, p.id))}>Remove</button>
              </Row>
            ))}
            {others.map((p) => (
              <Row key={p.id} face={<Face name={p.name} />} title={p.name} sub={`Connected since ${day(p.since)}`}>
                <button type="button" className="btn small" disabled={!!busy} onClick={() => share(p.id)}>Share</button>
              </Row>
            ))}
            {here.filter((p) => p.invite).map((p) => (
              <Row key={p.id} face={<Face icon="link" />} title="Invitation" sub={`Not used yet, until ${whenNext(p.invite.until)}`}>
                <button type="button" className="btn small" disabled={!!busy} onClick={() => act(p.id, async () => { await shareApi.remove(chat, p.id); setLink(null); })}>Cancel</button>
              </Row>
            ))}
            <Row face={<Face icon="plus" />} title="Someone new" sub="A link for one person, works once, 24 hours">
              <button type="button" className="btn small" disabled={!!busy} onClick={invite}>{busy === 'invite' ? <Spinner size={10} /> : link?.copied ? 'Copied' : 'Copy Invitation'}</button>
            </Row>
          </div>
          {link && !link.copied && (
            <label className="sh-link">
              Copy the link and send it to one person
              <input className="input" readOnly value={link.url} onFocus={(e) => e.target.select()} autoFocus />
            </label>
          )}
          {error && <p className="ns-error" role="alert">{error}</p>}
          <p className="sh-hint">
            {info.shared
              ? 'They also see messages you undo with /rewind. After Remove the chat disappears from their Real; what they have already read or copied stays with them.'
              : 'They follow messages, commands and the start of their output, live in their own Real. They also see messages you undo with /rewind, and reports your other chats sent here. The terminal, your files and your account stay hidden.'}
          </p>
          {info.shared && (here.length > 1 || info.paused) && (
            <div className="btn-row right"><button type="button" className="btn small" disabled={!!busy} onClick={() => act('stop', async () => { await shareApi.stop(chat); setLink(null); })}>Stop Sharing</button></div>
          )}
        </>
      )}
      {!info && error && <p className="ns-error" role="alert">{error}</p>}
    </Window>
  );
}

// Who sees the open chat, by its tabs' buttons; a click shows more.
export function ShareChip({ chat }) {
  const share = useApp((s) => shareOf(chat, s));
  if (!share) return null;
  const who = share.people.join(', ') || 'Invitation';
  return (
    <button type="button" className="share-chip" title={`Shown to ${who}`} aria-label={`Shared: ${who}`} onClick={() => openShareDialog(chat)}>
      <Icon name="people" size={13} /> <span>{share.paused ? 'Paused' : who}</span>
    </button>
  );
}

export function JoinDialog() {
  const d = useApp((s) => s.joinDialog);
  return d ? <JoinWindow key={d.nonce} first={d.link} /> : null;
}
const LINK = /#join=v1\.[\w-]{22}\.[\w-]{43}\.[\w-]{22,64}\s*$/;
function JoinWindow({ first }) {
  const [asked] = useState(() => !getState().myName);
  const [link, setLink] = useState(first);
  const [seen, setSeen] = useState(null); // who invites, and to what
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const linkRef = useRef(null);
  const nameRef = useRef(null);
  const look = async (text) => {
    if (!LINK.test(text)) return;
    setBusy(true);
    setError(null);
    try {
      setSeen(await shareApi.look(text.trim()));
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  useEffect(() => {
    if (first) look(first);
    linkRef.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void (seen && nameRef.current?.focus()), [seen]);
  const join = async () => {
    if (busy) return;
    if (asked && !name.trim()) {
      setError(`Write your name: ${seen.name} sees who joins.`);
      return nameRef.current?.focus();
    }
    setBusy(true);
    setError(null);
    try {
      await joinWith(link.trim(), asked ? name.trim() : undefined);
      closeJoinDialog();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const onEnter = (fn) => (e) => e.key === 'Enter' && !e.nativeEvent.isComposing && fn();
  if (!seen)
    return (
      <Window title="Open Invitation" labelledby="sj-title" onClose={closeJoinDialog}>
        <p className="sh-sub">Paste the link someone sent you. Their Real has to be on.</p>
        <input ref={linkRef} className="input sh-wide" placeholder="https://…/#join=…" aria-label="Invitation link" value={link} autoComplete="off" spellCheck={false} onChange={(e) => { setLink(e.target.value); setError(null); look(e.target.value); }} onKeyDown={onEnter(() => look(link))} />
        {busy && <p className="sh-wait"><Spinner size={12} /> Asking their Real…</p>}
        {!busy && !error && link.trim() && !LINK.test(link) && <p className="sh-hint">This is not a whole invitation link yet.</p>}
        {error && <p className="ns-error" role="alert">{error}</p>}
      </Window>
    );
  return (
    <Window title={`${seen.name} shares a chat with you`} labelledby="sj-title" onClose={closeJoinDialog} closable={false} sub={seen.what?.title}>
      {asked && (
        <div className="sh-box">
          <label className="sh-row">
            <span className="sh-main">Your name</span>
            <input ref={nameRef} className="input" value={name} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter(join)} />
          </label>
        </div>
      )}
      <p className="sh-hint">You see the chat live. {seen.name} sees your name and when you are watching, and nothing else of yours.</p>
      {error && <p className="ns-error" role="alert">{error}</p>}
      <div className="btn-row right">
        <button type="button" className="btn" onClick={closeJoinDialog}>Not Now</button>
        <button type="button" className="btn primary" disabled={busy} onClick={join}>{busy ? <Spinner size={10} /> : 'Join'}</button>
      </div>
    </Window>
  );
}

// ---- a guest's side ------------------------------------------------------------------------------------------------

const STATUS = { working: 'Working', needs_input: 'Waits for an answer', open: 'Open', stopped: 'Not running' };
export const sharedDot = (v) => (v.state !== 'live' || v.paused ? 'off' : { working: 'working', needs_input: 'needs_input', open: 'open' }[v.status] || 'off');
const stateLine = (v) => (v.state === 'owner_offline' ? 'Offline' : v.state === 'you_offline' ? 'Not updating' : v.paused ? 'Paused' : STATUS[v.status] || '');
export const sharedLine = (v) => [`${v.owner}’s chat`, stateLine(v)].filter(Boolean).join(' · ');
export function sharedTab(id) {
  const v = sharedOf(id);
  return { label: v?.title || 'Shared chat', shared: v, icon: <StatusDot state={v ? sharedDot(v) : 'off'} />, title: v ? `${v.title}: ${v.owner}’s chat, shown to you live` : 'This chat is no longer shared with you' };
}

// Its messages, kept by their numbers. The server says when there is more; the page also asks now and then, which tells
// the owner's Real that someone is looking.
const ASK = 10000;
function useSharedMessages(id) {
  const [st, setSt] = useState({ items: [], more: false, loaded: false, gone: false, error: null });
  const kept = useRef({ feed: null, rev: 0, items: new Map() });
  const ask = useRef(() => {});
  useEffect(() => {
    let stop = false;
    let busy = false;
    let again = false;
    let timer = null;
    kept.current = { feed: null, rev: 0, items: new Map() };
    const run = async (older) => {
      if (stop || (document.hidden && !older)) return;
      if (busy) return void (again = true);
      busy = true;
      clearTimeout(timer);
      try {
        const k = kept.current;
        const r = await shareApi.messages(id, { feed: k.feed, rev: k.rev, older });
        if (stop) return;
        if (r.feed !== k.feed) Object.assign(k, { feed: r.feed, items: new Map() });
        for (const i of r.items) k.items.set(i.n, i);
        k.rev = r.rev;
        setSt((s) => ({ items: r.items.length || !s.loaded || k.items.size !== s.items.length ? [...k.items.values()].sort((a, b) => a.n - b.n) : s.items, more: r.more, loaded: s.loaded || !!r.feed || r.state !== 'live', gone: false, error: null }));
      } catch (e) {
        if (!stop) setSt((s) => ({ ...s, gone: e.code === 'not_shared', error: e.code === 'not_shared' ? null : e }));
      }
      busy = false;
      if (stop) return;
      timer = setTimeout(run, again ? 0 : ASK);
      again = false;
    };
    ask.current = run;
    const on = (e) => e.detail === id && run();
    const shown = () => !document.hidden && run();
    window.addEventListener('real-shared', on);
    document.addEventListener('visibilitychange', shown);
    run();
    return () => {
      stop = true;
      clearTimeout(timer);
      window.removeEventListener('real-shared', on);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [id]);
  return { ...st, older: () => ask.current(true) };
}

const NOTES = { cleared: (o) => `${o} started over`, rewound: (o) => `${o} went back to an earlier message` };
// The steps between two messages are one item, as in one's own chats.
function grouped(items) {
  const out = [];
  for (const i of items) {
    const last = out.at(-1);
    if (i.role !== 'step') out.push(i);
    else {
      const m = { id: `s${i.n}`, tool: { name: i.name, title: i.title, status: i.status, output: i.output } };
      if (last?.steps) last.steps.push(m);
      else out.push({ n: i.n, ts: i.ts, steps: [m] });
    }
  }
  return out;
}

export function SharedChat({ id, bare = false }) {
  const v = useApp((s) => sharedOf(id, s));
  const chat = useSharedMessages(id);
  const [open, setOpen] = useState(() => new Set());
  const list = useRef(null);
  const near = useRef(true);
  const keep = useRef(null); // the place to stay at while older ones load
  const { items } = chat;
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (keep.current) {
      if (items[0]?.n === keep.current.first) return;
      el.scrollTop = keep.current.top + el.scrollHeight - keep.current.height;
      keep.current = null;
    } else if (near.current) el.scrollTop = el.scrollHeight;
  }, [items, v?.status, v?.state]);
  if (!v || chat.gone) return <div className="pane-empty"><p>This chat is no longer shared with you.</p></div>;
  const older = () => {
    const el = list.current;
    keep.current = { first: items[0]?.n, top: el.scrollTop, height: el.scrollHeight };
    chat.older();
  };
  const rows = [];
  let at = 0;
  const all = grouped(items);
  const live = v.state === 'live' && !v.paused;
  all.forEach((i, k) => {
    if (i.ts && (!at || i.ts - at > 20 * 60000)) rows.push(<div key={`t${i.n}`} className="c-time">{timeLabel(i.ts)}</div>);
    at = i.ts || at;
    if (i.steps) rows.push(<Steps key={i.n} list={i.steps} open={open.has(i.n)} working={live && v.status === 'working'} tail={k === all.length - 1} onToggle={() => setOpen((s) => { const n = new Set(s); n.has(i.n) ? n.delete(i.n) : n.add(i.n); return n; })} />);
    else if (i.role === 'owner')
      rows.push(
        <div key={i.n} className="sc-owner">
          <Face name={v.owner} />
          <div>
            <div className="sc-name">{v.owner}</div>
            <div className="c-bubble">{i.hidden ? <i>A report from another chat, hidden</i> : i.text}</div>
          </div>
        </div>,
      );
    else if (i.role === 'agent') rows.push(<div key={i.n} className="c-assistant"><Markdown text={i.text} /></div>);
    else if (i.role === 'question')
      rows.push(
        <div key={i.n} className="sc-question">
          {i.header && <div className="sc-q-head">{i.header}</div>}
          <div>{i.text}</div>
          <ol>{i.options.map((o, n) => <li key={n} className={cx(i.answer === o.label && 'on')}>{o.label}</li>)}</ol>
          <div className="sc-q-foot">{i.answered ? `${v.owner} answered${i.answer ? `: ${i.answer}` : ''}` : `${v.owner} answers this.`}</div>
        </div>,
      );
    else if (NOTES[i.what]) rows.push(<div key={i.n} className="c-time sc-note">{NOTES[i.what](v.owner)}</div>);
  });
  const since = v.until ? ` since ${when(v.until)}` : '';
  const foot = v.state === 'owner_offline' ? [`${v.owner}’s computer is offline${since}`, 'You see the chat up to then. It goes on by itself when their computer is back.']
    : v.state === 'you_offline' ? [`Your computer is offline${since}`, 'You see the chat up to then. It goes on by itself when you are connected.']
      : v.paused ? ['This chat is paused', `Its terminal went on in another chat. ${v.owner} can share it again.`] : null;
  return (
    <div className="sc c-chat" data-shared-chat={id}>
      {!bare && (
        <div className="sc-head">
          <Face name={v.owner} />
          <span><b>{v.owner}’s chat</b>{stateLine(v) && ` · ${stateLine(v)}`}</span>
        </div>
      )}
      <div className="c-list-wrap">
        <div className="c-list" ref={list} tabIndex={0} role="log" aria-label={`${v.owner}’s chat ${v.title}`} onScroll={(e) => (near.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 120)}>
          {chat.more && live && <button type="button" className="c-earlier" onClick={older}>Load earlier</button>}
          {!chat.loaded && !chat.error && <div className="c-empty"><Spinner /></div>}
          {chat.error && !items.length && <div className="c-empty"><p>Couldn’t load this chat.</p><p className="muted">{chat.error.message}</p></div>}
          {chat.loaded && !items.length && !chat.error && <div className="c-empty muted">{live ? 'Nothing here yet. New messages come by themselves.' : 'Nothing to show until it is connected again.'}</div>}
          {rows}
          {live && v.status === 'working' && <div className="c-working"><div className="c-typing" aria-label="Working"><span /><span /><span /></div></div>}
        </div>
      </div>
      {foot && <div className="sc-foot" role="status"><span>{foot[0]}<small>{foot[1]}</small></span></div>}
    </div>
  );
}

// The phone: the chat on a screen of its own.
export function MobileShared({ id }) {
  const v = useApp((s) => sharedOf(id, s));
  return (
    <div className="m-screen m-agent m-shared">
      <NavBar
        title={v?.title || 'Shared chat'}
        sub={v ? sharedLine(v) : ''}
        onBack={backFromShared}
        actions={v && (
          <button type="button" className="m-round" aria-label="Actions" title="Actions" onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openContextMenu(r.right - 180, r.bottom, sharedMenuItems(v, { open: false }));
          }}>
            <Icon name="more" size={18} strokeWidth={1.6} />
          </button>
        )}
      />
      <SharedChat id={id} bare />
    </div>
  );
}
