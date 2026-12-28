// What's New: the text of a new release of Real.app, shown before the user updates (from the update toast and
// Settings → About). Only its New / Improved / Fixed lists are shown; the release page has the rest. Its last line asks
// for a GitHub star until you star Real or choose "Don't ask again" on the star card (star.js).
import { useEffect, useRef, useState } from 'react';
import { useApp, closeWhatsNew } from '../state.js';
import { updateApp } from '../app.js';
import { parseReleaseNotes } from '../lib.js';
import { useFocusReturn } from '../focus.js';
import { starLineMode, starFromLine } from '../star.js';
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

// "Enjoying Real?" as one row: asks the server (GET /api/star) once per opening; hidden when already starred.
function StarLine({ after }) {
  const [mode, setMode] = useState(null); // null (hidden), 'gh', 'web', 'busy', 'thanks'
  useEffect(() => {
    let live = true;
    starLineMode().then((m) => live && setMode(m));
    return () => {
      live = false;
    };
  }, []);
  if (!mode) return null;
  const star = async () => {
    if (mode === 'busy') return;
    const prev = mode;
    setMode('busy');
    const got = await starFromLine(prev);
    setMode(got === true ? 'thanks' : got);
    if (got === true) after.current?.focus(); // the button is gone: the keyboard stays in the dialog
  };
  return (
    <div className="wn-star">
      <Icon name="star" size={12} />
      <span className="wn-star-text">Enjoying Real? A star on GitHub helps the project grow.</span>
      {mode === 'thanks' ? (
        <span className="wn-star-thanks">Thanks!</span>
      ) : (
        <button type="button" className="btn small wn-star-btn" onClick={star} aria-disabled={mode === 'busy'}>
          {mode === 'web' ? 'Open GitHub' : mode === 'busy' ? 'Starring…' : 'Star on GitHub'}
        </button>
      )}
    </div>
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
        <StarLine after={last} />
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
