// A chat's row on the phone page swipes as in the iPhone app (ios/Real/Components.swift ChatSwipes): right for Pin, left
// for Archive. The action shows behind the row and runs when the finger lets go past its half; a shorter swipe goes
// back. Fingers only: a mouse drags nothing here.
import { useEffect, useRef } from 'react';
import Icon from '../icons.jsx';
import { archiveAgent, patchAgent } from '../state.js';

const GO = 84; // px: let go past this and it runs
const MOST = 132;

export function SwipeRow({ agent, children }) {
  const box = useRef(null);
  const live = useRef(agent);
  live.current = agent;
  useEffect(() => {
    const el = box.current;
    const row = el.lastElementChild;
    let from = null; // { x, y, on } while a finger is down; on: it swipes the row
    let dx = 0;
    const move = (to, anim) => {
      dx = to;
      row.style.transition = anim ? 'transform 0.2s ease-out' : 'none';
      row.style.transform = to ? `translateX(${to}px)` : '';
      if (to) el.dataset.side = to > 0 ? 'pin' : 'archive';
      el.classList.toggle('go', Math.abs(to) >= GO);
    };
    const start = (e) => {
      from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, on: false } : null;
    };
    const drag = (e) => {
      if (!from) return;
      const x = e.touches[0].clientX - from.x;
      const y = e.touches[0].clientY - from.y;
      if (!from.on) {
        if (Math.abs(y) > 10) from = null; // the list scrolls
        else if (Math.abs(x) > 12) from.on = true;
        if (!from?.on) return;
      }
      e.preventDefault(); // no scroll, and no click after it
      move(Math.max(-MOST, Math.min(MOST, x)), false);
    };
    const end = (e) => {
      const go = from?.on && e.type === 'touchend' && Math.abs(dx) >= GO && dx;
      if (from?.on) {
        e.preventDefault();
        move(0, true);
      }
      from = null;
      const a = live.current;
      if (go > 0) patchAgent(a.id, { pinned: !a.pinned });
      else if (go < 0) archiveAgent(a.id);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', drag, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', drag);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);
  return (
    <div className="m-swipe" ref={box}>
      <span className="m-swipe-act pin" aria-hidden="true">
        <Icon name="pin" size={18} />
        {agent.pinned ? 'Unpin' : 'Pin'}
      </span>
      <span className="m-swipe-act archive" aria-hidden="true">
        <Icon name="archive" size={18} />
        Archive
      </span>
      {children}
    </div>
  );
}
