// The Journal's chat draft, saved quotations and native reminder sheet. On hold: only with config.json
// "features": {"journalActions": true} (state.features).
import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { isApp, journalReminder } from '../app.js';
import { newJournalId, quotedMessages, saveJournalQuote } from '../journal-quotes.js';
import { closeNoteSheet, featureOn, getState, openJournalChat, refresh, setState, toast, upsertNote, useApp } from '../state.js';

export function journalAction(type, data) {
  setState({ journalAction: { type, ...data, nonce: Date.now() }, contextMenu: null });
}
const close = () => setState({ journalAction: null });

function EntryReminder({ note }) {
  const [due, setDue] = useState(null);
  const nonce = useApp((s) => s.journalAction?.nonce);
  useEffect(() => {
    let alive = true;
    const read = () => journalReminder('get', note.id).then((d) => alive && setDue(d)).catch(() => {});
    read();
    window.addEventListener('focus', read);
    return () => { alive = false; window.removeEventListener('focus', read); };
  }, [note.id, nonce]);
  return <button className="btn small" onClick={() => journalAction('reminder', { note })}>
    {due ? '🔔 ' + new Date(due).toLocaleString() + ' · Mac' : 'Set reminder…'}</button>;
}

export function EntryActions({ note, save }) {
  return <div className="jn-entry-actions">
    {note.source && <button className="btn small" onClick={() => journalAction('source', { note })}>Original message · {note.source.role === 'user' ? 'You' : 'Assistant'}</button>}
    {isApp() && <EntryReminder note={note} />}
    <button className="btn primary" onClick={() => save((saved) => journalAction(saved.work ? 'conversation' : 'work', { note: saved }))}>
      {note.work ? 'Open conversation' : 'Work on this'}</button>
  </div>;
}

function Record({ m }) {
  return <div className="jn-record"><small>{m.role === 'user' ? 'You' : 'Assistant'}</small><div>{m.text}</div></div>;
}

function WorkDraft({ note, guard, busy }) {
  const [plan, setPlan] = useState(null);
  const [chats, setChats] = useState([]);
  const [to, setTo] = useState('');
  const [change, setChange] = useState(false);
  const [kind, setKind] = useState('codex');
  const [draft, setDraft] = useState('');
  const [recent, setRecent] = useState([]);
  useEffect(() => {
    let alive = true;
    guard(async () => {
      const [p, agents] = await Promise.all([api.journalPlan(note.id), api.agents(true)]);
      if (!alive) return;
      const available = agents.filter((a) => !a.archived);
      const target = p.matches.length === 1 ? p.matches[0] : p.matches.length || !note.spaceId ? '' : 'new';
      setChats(available);
      setTo(target);
      setChange(!target);
      setDraft(p.draft);
      setKind(available.find((a) => a.id === note.source?.agentId)?.agentKind || 'codex');
      setPlan(p);
    });
    return () => { alive = false; };
  }, [note.id]);
  useEffect(() => {
    let alive = true;
    setRecent([]);
    if (to && to !== 'new') {
      closeNoteSheet();
      const agent = chats.find((a) => a.id === to);
      if (agent) openJournalChat(agent);
    }
    if (to && to !== 'new') api.messages(to, { limit: 6 }).then((p) => {
      if (alive) setRecent(p.messages.filter((m) => ['user', 'assistant'].includes(m.role)).slice(-2));
    }).catch(() => {});
    return () => { alive = false; };
  }, [to]);
  if (!plan) return <p>Loading chats…</p>;
  const target = chats.find((a) => a.id === to);
  const ranked = [...chats].sort((a,b) => Number(plan.matches.includes(b.id)) - Number(plan.matches.includes(a.id)) || Number(b.projectId === note.projectId && b.spaceId === note.spaceId) - Number(a.projectId === note.projectId && a.spaceId === note.spaceId));
  return <>
    <div className="jn-destination">
      {change ? <label>Which chat? <select autoFocus aria-label="Which chat?" value={to} onChange={(e) => { setTo(e.target.value); setChange(false); }}>
        <option value="" disabled>Choose a chat…</option>
        {note.spaceId && <option value="new">New chat · {note.projectId || 'General'}</option>}
        {ranked.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.spaceId} / {a.projectId || 'General'}</option>)}
      </select></label> : <><strong>{target?.name || 'New chat · ' + (note.projectId || 'General')}</strong><button className="btn small" onClick={() => setChange(true)}>Change</button></>}
      {to === 'new' && <select aria-label="Agent" value={kind} onChange={(e) => setKind(e.target.value)}><option value="codex">Codex</option><option value="claude">Claude Code</option></select>}
    </div>
    {!!recent.length && <div className="jn-recent">{recent.map((m) => <Record key={m.id} m={m}/>)}</div>}
    <textarea aria-label="Message draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
    <footer><button className="btn primary" disabled={busy || !to || !draft.trim()} onClick={() => guard(async () => {
      const sent = await api.journalSend(note.id, { agentId: to === 'new' ? null : to, agentKind: kind, text: draft });
      upsertNote(sent);
      await refresh();
      const agent = await api.agent(sent.work.agentId);
      closeNoteSheet();
      close();
      openJournalChat(agent);
    }, true)}>Send</button></footer>
  </>;
}

function Conversation({ note, source, guard }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let alive = true;
    guard(async () => {
      const link = source ? note.source : await api.journalLink(note.id);
      const [at, before] = await Promise.all([api.messages(link.agentId, { at: link.messageId }), api.messages(link.agentId, { before: link.messageId, limit: 5 })]);
      if (!at.messages.length) throw new Error('The original message is no longer available.');
      if (alive) setResult({ link, message: at.messages[0], context: before.messages.filter((m) => ['user','assistant'].includes(m.role)).slice(-2) });
    });
    return () => { alive = false; };
  }, [note.id, source]);
  if (!result) return null;
  return <>{result.context.map((m) => <Record key={m.id} m={m}/>)}<div className="jn-anchor"><Record m={result.message}/></div>
    <footer><button className="btn" onClick={() => guard(async () => {
      const agent = await api.agent(result.link.agentId);
      closeNoteSheet();
      close();
      openJournalChat(agent);
    }, true)}>Open chat</button></footer></>;
}

function Capture({ action, guard, busy }) {
  const capturing = action.type === 'remember';
  const quote = action.source?.quote ?? action.quote ?? '';
  const [matches, setMatches] = useState([]);
  const [source, setSource] = useState(action.source);
  const lookup = useRef(null);
  const [entry, setEntry] = useState(action.note);
  const [title, setTitle] = useState('');
  const [annotation, setAnnotation] = useState('');
  const [reminder, setReminder] = useState(capturing ? 'none' : 'hour');
  const [date, setDate] = useState('');
  const [id] = useState(newJournalId);

  useEffect(() => {
    if (!capturing || action.source) return;
    const controller = new AbortController();
    lookup.current = quotedMessages(action.agentId, quote, { signal: controller.signal });
    guard(async () => {
      const found = await lookup.current;
      if (controller.signal.aborted) return;
      setMatches(found);
      if (found.length === 1) choose(found[0]);
    });
    return () => controller.abort();
  }, [action]);

  const choose = (m) => setSource(m && { agentId: action.agentId, role: m.role, messageId: m.id, quote });
  const save = () => guard(async () => {
    let due = null;
    if (reminder === 'hour') due = Date.now() + 3600000;
    if (reminder === 'tomorrow') {
      const next = new Date();
      next.setDate(next.getDate() + 1);
      due = next.setHours(9, 0, 0, 0);
    }
    if (reminder === 'custom') {
      due = new Date(date).getTime();
      if (!(due > Date.now())) throw new Error('Choose a future date and time.');
    }
    let note = entry;
    if (!note) {
      const text = [quote, annotation.trim()].filter(Boolean).join('\n\n');
      let link = source;
      if (!link && lookup.current) {
        const found = await lookup.current;
        if (found.length === 1) link = { agentId: action.agentId, role: found[0].role, messageId: found[0].id, quote };
      }
      note = await saveJournalQuote(id, link?.agentId ?? action.agentId, text, link, title.trim());
      setEntry(note);
    }
    if (due) {
      const place = [getState().spaces.find((sp) => sp.id === note.spaceId)?.title, note.projectId || 'General'].filter(Boolean).join(' › ');
      try {
        await journalReminder('set', note.id, { due, title: (note.title || note.text || 'Journal entry').slice(0, 100), place });
      } catch (e) {
        throw new Error('Entry saved. ' + e.message);
      }
    }
    toast({ key: 'journal-saved-' + note.id, title: due ? 'Reminder set on this Mac' : 'Saved to AJournal', kind: 'success' });
    close();
  }, true);
  return <form className="jn-capture" onSubmit={(e) => { e.preventDefault(); if (!busy) save(); }}
    onKeyDown={(e) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && !busy && e.currentTarget.reportValidity()) save();
    }}>
    <blockquote>{capturing ? quote : entry?.title || entry?.text}</blockquote>
    {capturing && <fieldset className="jn-capture-fields" disabled={busy || !!entry}>
      {matches.length > 1 && <label>Original message<select value={source?.messageId || ''} onChange={(e) => choose(matches.find((m) => m.id === e.target.value))}>
        <option value="">Save as a text entry</option>
        {matches.map((m) => <option key={m.id} value={m.id}>{m.role} · {new Date(m.ts).toLocaleString()} · {m.text.slice(0,80)}</option>)}
      </select></label>}
      <label>Title<input value={title} maxLength={500} placeholder="Optional" onChange={(e) => setTitle(e.target.value)}/></label>
      <label>Your note<textarea aria-label="Your note" data-capture-focus value={annotation} placeholder="Add context or #tags" onChange={(e) => setAnnotation(e.target.value)}/></label>
    </fieldset>}
    {isApp() && <label>Reminder<select aria-label="Reminder" disabled={busy} value={reminder} onChange={(e) => setReminder(e.target.value)}>
      {capturing && <option value="none">No reminder</option>}
      <option value="hour">In 1 hour</option><option value="tomorrow">Tomorrow at 9:00 AM</option><option value="custom">Choose date and time…</option>
    </select></label>}
    {reminder === 'custom' && <label>Date and time<input required type="datetime-local" value={date} disabled={busy} onChange={(e) => setDate(e.target.value)}/></label>}
    <footer>
      {!capturing && <button type="button" className="btn" disabled={busy} onClick={() => guard(async () => { await journalReminder('remove', entry.id); close(); }, true)}>Remove reminder</button>}
      <button type="submit" className="btn primary" disabled={busy}>{capturing ? 'Save entry' : 'Set reminder'}</button>
    </footer>
  </form>;
}

function Sheet({ action }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const root = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    (root.current?.querySelector('[data-capture-focus]') || root.current)?.focus();
    return () => { if (action.type === 'remember' && previous?.isConnected) previous.focus(); };
  }, []);
  const guard = async (fn, writing = false) => {
    if (writing && active.current) return;
    if (writing) { active.current = true; setBusy(true); }
    setError('');
    try { await fn(); } catch (e) { setError(e.message); } finally { if (writing) { active.current = false; setBusy(false); } }
  };
  const names = { work: 'Work on this', source: 'Original message', conversation: 'Open conversation', remember: 'Remember this', reminder: 'Reminder' };
  return <div className={'modal-backdrop jn-action-layer' + (action.type === 'work' ? ' drafting' : '')}><section className="modal jn-action" role="dialog" aria-modal="true" aria-label={names[action.type]} ref={root} tabIndex={-1}
    onKeyDown={(e) => {
      if (e.key === 'Escape' && !busy) { e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const controls = [...root.current.querySelectorAll('button, select, textarea, input')].filter((el) => !el.matches(':disabled'));
      if (!controls.length) return;
      if (e.shiftKey && document.activeElement === controls[0]) { e.preventDefault(); controls.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === controls.at(-1)) { e.preventDefault(); controls[0].focus(); }
    }}>
    <header><h3>{names[action.type]}</h3><button className="btn small" aria-label="Close" disabled={busy} onClick={close}>Close</button></header>
    {action.type === 'work' ? <WorkDraft note={action.note} guard={guard} busy={busy}/> :
      ['source','conversation'].includes(action.type) ? <Conversation note={action.note} source={action.type === 'source'} guard={guard}/> : <Capture action={action} guard={guard} busy={busy}/>}
    {error && <p role="alert">{error}</p>}
  </section></div>;
}

export default function JournalActions() {
  const action = useApp((s) => featureOn('journalActions', s) && s.journalAction);
  return action ? <Sheet key={action.nonce} action={action}/> : null;
}
