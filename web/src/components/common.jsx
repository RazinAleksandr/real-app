import { useEffect, useLayoutEffect, useState } from 'react';
import { MOD, cx, stateOf, STATE_LABEL } from '../lib.js';

// A status dot. Pass the agent (preferred: "open" needs to know whether the process runs), a raw `status`,
// or a `state` from stateOf(): open · working · needs_input · failed · elsewhere · off.
export function StatusDot({ agent, status, state, className, title }) {
  const st = state || (agent ? stateOf(agent) : status ? stateOf({ status, attachable: status !== 'dormant' && status !== 'live_elsewhere' }) : null);
  return <span className={cx('dot', `dot-${st || 'none'}`, className)} title={title ?? (STATE_LABEL[st] || '')} />;
}

export function Kbd({ children }) {
  const parts = Array.isArray(children) ? children : [children];
  return (
    <span className="kbd-group">
      {parts.map((p, i) => (
        <kbd key={i}>{p === 'Mod' ? MOD.replace('+', '') : p}</kbd>
      ))}
    </span>
  );
}

// Re-render every `ms` so relative times stay fresh.
export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

// Text with the words a search matched in bold: ranges are [start, end) pairs, in order (the palette, Go to Chat).
export function Marked({ text, ranges }) {
  if (!ranges?.length) return text;
  const out = [];
  let at = 0;
  ranges.forEach(([start, end], i) => {
    if (start < at) return;
    if (start > at) out.push(text.slice(at, start));
    out.push(
      <mark key={i} className="match">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  });
  out.push(text.slice(at));
  return out;
}

// For a window or a form that takes the keyboard (ref: its element): when it closes, the keyboard goes back to where it
// was, unless it is somewhere else by then. open: for one that stays mounted while closed.
export function useFocusReturn(ref, open = true) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    const el = ref.current;
    return () => {
      const at = document.activeElement;
      if ((!at || at === document.body || el?.contains(at)) && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function Spinner({ size = 12 }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-label="Loading" />;
}

export function IconButton({ icon, title, onClick, className, disabled, children, ...rest }) {
  return (
    <button type="button" className={cx('icon-btn', className)} title={title} aria-label={title} onClick={onClick} disabled={disabled} {...rest}>
      {icon}
      {children}
    </button>
  );
}
