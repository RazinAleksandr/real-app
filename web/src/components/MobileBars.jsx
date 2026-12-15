// The narrow window's bars (Mobile.jsx, and AJournal's in JournalHome.jsx), as the iPhone app draws them: a bar
// with a round Back, the title and round buttons, over a large title that shrinks into the bar as the list scrolls.
import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { cx } from '../lib.js';
import { openContextMenu } from '../state.js';

// The large title shrinks into the bar once the list scrolls under it.
export function useScrolled(ref) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const f = () => setOn(el.scrollTop > 40);
    f();
    el.addEventListener('scroll', f, { passive: true });
    return () => el.removeEventListener('scroll', f);
  }, [ref]);
  return on;
}

// A round toolbar button (an icon, its name for the screen reader and the tooltip; `title` when the tooltip says more).
export function Round({ icon, label, title, onClick, className, size = 19 }) {
  return (
    <button type="button" className={cx('m-round', className)} aria-label={label} title={title || label} onClick={onClick}>
      <Icon name={icon} size={size} strokeWidth={1.4} />
    </button>
  );
}

// The bar: Back (round), the title (with `large`, only once the large title has scrolled away), the buttons.
// `onTitle`: the title is a button (a chat's title opens Go to Chat). `onHoldBack`: touch and hold Back. `side`: a
// button in Back's place (a wide window's Hide List).
export function NavBar({ title, sub, large = false, scrolled = false, onBack, onHoldBack, onTitle, actions, side }) {
  const hold = useRef(null);
  const held = useRef(false);
  const holdProps = onHoldBack
    ? {
        onPointerDown: () => {
          held.current = false;
          hold.current = setTimeout(() => {
            held.current = true;
            onHoldBack();
          }, 450);
        },
        onPointerUp: () => clearTimeout(hold.current),
        onPointerLeave: () => clearTimeout(hold.current),
        onContextMenu: (e) => e.preventDefault(),
      }
    : {};
  const TitleTag = onTitle ? 'button' : 'div';
  return (
    <header className={cx('m-top', large && 'large', scrolled && 'scrolled')}>
      <div className="m-nav-side">
        {side}
        {onBack && (
          <button type="button" className="m-back m-round" onClick={() => !held.current && onBack()} aria-label="Back" title="Back" {...holdProps}>
            <Icon name="back" size={19} strokeWidth={1.6} />
          </button>
        )}
      </div>
      <TitleTag {...(onTitle ? { type: 'button', onClick: onTitle, 'aria-label': 'Go to Chat', className: 'm-title m-title-btn' } : { className: 'm-title' })}>
        <div className="m-title-main">
          <span className="m-title-text">{title}</span>
          {onTitle && <Icon name="chevronDown" size={11} className="m-title-chev" strokeWidth={1.8} />}
        </div>
        {sub && <div className="m-title-sub">{sub}</div>}
      </TitleTag>
      <div className="m-nav-side m-actions">{actions}</div>
    </header>
  );
}

// A press on the dimmed page beside a sheet (in a wide window, where a sheet does not fill it).
export const pressBeside = (close) => (e) => {
  if (e.target !== e.currentTarget) return;
  const r = e.currentTarget.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
};

export function LargeTitle({ title, sub }) {
  return (
    <div className="m-large">
      <h1 className="m-large-title">{title}</h1>
      {sub && <div className="m-large-sub">{sub}</div>}
    </div>
  );
}

// Touch and hold (or a right click) opens `menu()`; the click that ends a hold does nothing. mouse: false when a press
// of the mouse is something else there (a drag).
export function useHold(menu, { mouse = true } = {}) {
  const hold = useRef(null); // {timer, x, y} while a press may become a long press
  const held = useRef(false); // the press opened the menu: its click is not a tap
  const cancel = () => {
    clearTimeout(hold.current?.timer);
    hold.current = null;
  };
  return {
    tapped: () => {
      if (!held.current) return true;
      held.current = false;
      return false;
    },
    props: {
      onPointerDown: (e) => {
        held.current = false;
        if (e.button !== 0 || (!mouse && e.pointerType === 'mouse')) return;
        const { clientX: x, clientY: y } = e;
        hold.current = {
          x,
          y,
          timer: setTimeout(() => {
            held.current = true;
            hold.current = null;
            openContextMenu(x, y, menu());
          }, 450),
        };
      },
      onPointerMove: (e) => hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 8 && cancel(),
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      // no mouse click after a long press on a touch screen
      onTouchEnd: (e) => held.current && e.preventDefault(),
      onContextMenu: (e) => {
        e.preventDefault();
        cancel();
        if (held.current) return; // the long press already opened it (Android sends both)
        openContextMenu(e.clientX, e.clientY, menu());
      },
    },
  };
}
