// The "new feature" window (intro.js has the rules): a picture, a title, a sentence, Try It and Not Now.
import { useEffect, useRef } from 'react';
import { useApp, getState, activeTabKey, agentById, openSettings } from '../state.js';
import { useIntro, closeIntro, startIntros, holdIntros } from '../intro.js';
import { useFocusReturn, windowOpen } from '../focus.js';
import { getTour } from '../tour.js';
import { appHost } from '../app.js';
import { hostCaps } from '../lib.js';

// Try It opens the feature's place: action (intros.json) → what it does.
const ACTIONS = {
  'app-icon': () => openSettings('appIcon'),
};

// A chat on screen that waits for your answer, or for a permission.
const chatWaits = (s) => {
  const id = s.isMobile ? s.mobile.screen === 'agent' && s.mobile.agentId : activeTabKey(s)?.replace(/^agent:/, '');
  return !!id && agentById(id, s)?.status === 'needs_input';
};
// Text being written: a field with something in it, or a terminal with the keyboard.
const writing = () => {
  const a = document.activeElement;
  return !!a?.closest?.('.xterm') || !!(a?.matches?.('input, textarea') && a.value) || !!(a?.isContentEditable && a.textContent);
};
// Needs you on screen (Home, the Inbox, the phone's list): that comes first.
const needsYou = () =>
  [...document.querySelectorAll('.home-section .home-grid, .inbox-item .tag-warn, .m-group[data-group="needs"]')].some((el) => el.getClientRects().length);
function quiet() {
  const s = getState();
  if (getTour().view === 'tour') holdIntros();
  return !(
    getTour().view === 'tour' || windowOpen() || s.palette || s.quickPick || s.contextMenu || s.newForm || s.dialog || s.signIn ||
    s.accountDialog || s.spaceDialog || s.fileView || chatWaits(s) || needsYou() || writing() || document.querySelector('.jn-recorder')
  );
}

export function Intro() {
  const intro = useIntro();
  const boot = useApp((s) => s.boot);
  const fixtures = useApp((s) => s.fixtures);
  useEffect(() => {
    if (boot !== 'ready') return undefined;
    const client = appHost() || (getState().isMobile ? 'phone' : 'web');
    return startIntros({ fixtures, client, caps: () => ({ ...hostCaps, appIcon: !!getState().appIcon }), quiet });
  }, [boot, fixtures]);
  const box = useRef(null);
  const go = useRef(null);
  useFocusReturn(box, !!intro);
  useEffect(() => {
    if (!intro) return undefined;
    go.current?.focus();
    const esc = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeIntro();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [intro]);
  if (!intro) return null;
  return (
    <div className="modal-backdrop intro-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeIntro()}>
      <div ref={box} className="modal intro" role="dialog" aria-modal="true" aria-labelledby="intro-title" aria-describedby="intro-text">
        <div className="intro-art"><img src={`intros/${intro.image}`} alt="" /></div>
        <h3 id="intro-title">{intro.title}</h3>
        <p id="intro-text">{intro.text}</p>
        <div className="intro-foot">
          <button type="button" className="btn" onClick={closeIntro}>Not Now</button>
          <button
            type="button"
            className="btn primary"
            ref={go}
            onClick={() => {
              closeIntro();
              ACTIONS[intro.action]?.();
            }}
          >
            {intro.button}
          </button>
        </div>
      </div>
    </div>
  );
}
