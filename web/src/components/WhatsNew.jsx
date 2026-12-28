// What's New: the text of a new release of Real.app, shown before the user updates (from the update toast and
// Settings → About). Only its New / Improved / Fixed lists are shown; the release page has the rest. Its last line
// is Send Feedback (feedback.js), when this Real can send it.
import { useEffect, useRef } from 'react';
import { useApp, closeWhatsNew } from '../state.js';
import { updateApp } from '../app.js';
import { parseReleaseNotes } from '../lib.js';
import { useFocusReturn } from '../focus.js';
import { FEEDBACK_LABEL, canSendFeedback, openFeedback } from '../feedback.js';
import { knownIntros, openIntro } from '../intro.js';
import Icon from '../icons.jsx';

// **bold**, `code` and [links](…) (as their text) inside an item.
function Inline({ text }) {
  const parts = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) =>
    p.length > 4 && p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong>
      : p.length > 2 && p.startsWith('`') && p.endsWith('`') ? <code key={i}>{p.slice(1, -1)}</code>
      : p,
  );
}

export function WhatsNew() {
  const open = useApp((s) => s.whatsNew);
  const u = useApp((s) => s.appUpdate);
  const last = useRef(null);
  const box = useRef(null);
  useFocusReturn(box, !!open);
  useEffect(() => {
    if (!open) return undefined;
    setTimeout(() => last.current?.focus(), 0);
    const esc = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeWhatsNew();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [open]);
  if (!open || !u?.notes) return null;
  const sections = parseReleaseNotes(u.notes);
  const next = u.phase === 'available' && u.canInstall ? ['Update', 'download'] : u.phase === 'ready' ? ['Restart to update', 'install'] : null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeWhatsNew()}>
      <div ref={box} className="modal whats-new" role="dialog" aria-labelledby="wn-title">
        <h3 id="wn-title">What's new in Real {u.version}</h3>
        <p className="muted">You have {u.current}.</p>
        <div className="wn-body">
          {sections.map((s) => (
            <section key={s.title} className="wn-section">
              <h4>{s.title}</h4>
              <ul>
                {s.items.map((t, i) => (
                  <li key={i}>
                    <Inline text={t} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {knownIntros().length > 0 && (
            <section className="wn-section">
              <h4>In your Real now</h4>
              <ul>
                {knownIntros().map((i) => (
                  <li key={i.id}>
                    {i.title}{' '}
                    <button type="button" className="link" onClick={() => { closeWhatsNew(); openIntro(i); }}>Show</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {canSendFeedback() && (
          <div className="wn-feedback">
            <Icon name="chat" size={12} />
            <span className="wn-feedback-text">Something missing? A person reads every message.</span>
            <button type="button" className="btn small" onClick={openFeedback}>{FEEDBACK_LABEL}</button>
          </div>
        )}
        <div className="btn-row wn-foot">
          <button type="button" className="btn small wn-page" onClick={() => updateApp('notes')}>
            Release page
          </button>
          <button type="button" className="btn" ref={next ? null : last} onClick={closeWhatsNew}>
            {next ? 'Later' : 'Close'}
          </button>
          {next && (
            <button
              type="button"
              className="btn primary"
              ref={last}
              onClick={() => {
                closeWhatsNew();
                updateApp(next[1]);
              }}
            >
              {next[0]}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
