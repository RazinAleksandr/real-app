// Send Feedback (feedback.js): the text, an email for an answer, what else goes with it, and Send.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state.js';
import { useFocusReturn } from '../focus.js';
import { MOD } from '../lib.js';
import { Spinner } from './common.jsx';
import { openReport, openSupport } from '../report.js';
import { aboutLine, closeFeedback, MAX_TEXT, problemWith, readDraft, saveDraft, sendFeedback } from '../feedback.js';

export function Feedback() {
  const open = useApp((s) => s.feedback);
  return open ? <Form key={open.nonce} /> : null;
}

function Form() {
  const [draft, setDraft] = useState(readDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { text, email: offer the email instead }
  const box = useRef(null);
  const words = useRef(null);
  useFocusReturn(box);
  useEffect(() => {
    const el = words.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    const esc = (e) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.stopPropagation();
      closeFeedback();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, []);

  const change = (patch) => {
    const next = { ...draft, ...patch, id: undefined }; // other words: another message
    setDraft(next);
    saveDraft(next);
    setError(null);
  };
  const empty = !draft.text.trim();
  const send = async () => {
    if (busy || empty) return;
    const problem = problemWith(draft);
    if (problem) return setError({ text: problem });
    setBusy(true);
    setError(null);
    try {
      await sendFeedback(draft);
    } catch (e) {
      setBusy(false);
      setDraft(readDraft()); // with its id, for Try again
      setError({ text: e?.status === 0 ? 'Not sent: no connection. Your text is saved here.' : `Not sent. ${e?.message || ''} Your text is saved here.`, email: true });
    }
    return undefined;
  };
  const about = aboutLine();
  const left = MAX_TEXT - draft.text.length;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), closeFeedback())}>
      <div
        ref={box}
        className="modal ns-dialog feedback"
        role="dialog"
        aria-labelledby="fb-title"
        onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && (e.preventDefault(), send())}
      >
        <h3 id="fb-title">Send Feedback</h3>
        <p className="muted">What works, what doesn’t, what is missing. A person reads every message.</p>
        <textarea ref={words} className="input feedback-text" aria-label="Your message" rows={7} value={draft.text} readOnly={busy} onChange={(e) => change({ text: e.target.value })} />
        {left < 300 && <div className="ns-hint">{left < 0 ? `${-left} characters too long` : `${left} characters left`}</div>}
        <label className="ns-label" htmlFor="fb-email">
          Email <span className="feedback-soft">optional, if you want a reply or a 20-minute call</span>
        </label>
        <input id="fb-email" type="email" className="input ns-name" value={draft.email} readOnly={busy} autoComplete="email" spellCheck={false} onChange={(e) => change({ email: e.target.value })} />
        <div className="ns-hint feedback-about">{about ? `Also sent: ${about}. Nothing else.` : 'Nothing else is sent.'}</div>
        {error && (
          <p className="ns-error" role="alert">
            {error.text}
            {error.email && (
              <>
                {' '}
                Try again, or <button type="button" className="link" onClick={openSupport}>write an email</button>.
              </>
            )}
          </p>
        )}
        <div className="btn-row feedback-foot">
          <button type="button" className="link feedback-public" onClick={openReport} title="GitHub's bug form in the browser, with the versions filled in. Everyone can read it.">
            Report a bug on GitHub
          </button>
          <button type="button" className="btn" onClick={closeFeedback}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={empty} aria-disabled={busy || empty} title={`Send (${MOD}↩)`} onClick={send}>
            {busy ? <><Spinner size={10} /> Sending…</> : 'Send'}
          </button>
        </div>
      </div>
    </div>
  );
}
