import { useEffect, useState } from 'react';
import { isMac, cx, stateOf, STATE_LABEL } from '../lib.js';

// A status dot. Pass the agent (preferred: "open" needs to know whether the process runs), a raw `status`,
// or a `state` from stateOf(): open · working · needs_input · failed · elsewhere · off.
export function StatusDot({ agent, status, state, className, title }) {
  const st = state || (agent ? stateOf(agent) : status ? stateOf({ status, attachable: status !== 'dormant' && status !== 'live_elsewhere' }) : null);
  return <span className={cx('dot', `dot-${st || 'none'}`, className)} title={title ?? (STATE_LABEL[st] || '')} />;
}

// Keys as this computer's keyboard names them.
const KEY = isMac ? { Mod: '⌘' } : { Mod: 'Ctrl', '⌥': 'Alt', '⇧': 'Shift' };
export function Kbd({ children }) {
  const parts = Array.isArray(children) ? children : [children];
  return (
    <span className="kbd-group">
      {parts.map((p, i) => (
        <kbd key={i}>{KEY[p] || p}</kbd>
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
