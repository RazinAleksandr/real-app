// Lists of chats that change under a finger (phone Home and Space): the order holds while the list is touched or
// scrolled and for 2 s after, a status dot changes in place, and the new order slides in when the hold ends.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const HOLD_MS = 2000;

// `groups`: [{ key, items: [agent], ...props }] in the order they would show now. Returns the same shape: while held,
// every chat stays in the group and place it had (with its fresh data); a new chat goes to the end of its group.
export function useStableGroups(groups, scrollRef, order) {
  const shown = useRef(null); // [{ ...group props, ids }] as last rendered
  const touching = useRef(false);
  const until = useRef(0);
  const [, rerender] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let timer;
    const hold = () => {
      until.current = Date.now() + HOLD_MS;
      clearTimeout(timer);
      timer = setTimeout(() => rerender((n) => n + 1), HOLD_MS + 30);
    };
    const down = () => {
      touching.current = true;
    };
    const up = () => {
      if (!touching.current) return;
      touching.current = false;
      hold();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('scroll', hold, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      clearTimeout(timer);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('scroll', hold);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [scrollRef]);

  // `order`: the list's chosen order (the ↑↓ menu); a new choice applies at once, held or not
  const lastOrder = useRef(order);
  if (lastOrder.current !== order) {
    lastOrder.current = order;
    until.current = 0;
    touching.current = false;
  }
  let out = groups;
  if (shown.current && (touching.current || Date.now() < until.current)) {
    const byId = new Map();
    for (const g of groups) for (const a of g.items) byId.set(a.id, a);
    const placed = new Set();
    out = shown.current.map(({ ids, ...g }) => ({
      ...g,
      ...groups.find((x) => x.key === g.key),
      items: ids.filter((id) => byId.has(id) && !placed.has(id) && placed.add(id)).map((id) => byId.get(id)),
    }));
    for (const g of groups) {
      const fresh = g.items.filter((a) => !placed.has(a.id));
      const at = out.find((x) => x.key === g.key);
      if (at) {
        if (fresh.length) at.items = [...at.items, ...fresh];
        continue;
      }
      // a group that was not there (a new project): in its place at once, after the group before it
      const before = groups.slice(0, groups.indexOf(g)).reverse().find((x) => out.some((o) => o.key === x.key));
      out.splice(before ? out.findIndex((o) => o.key === before.key) + 1 : 0, 0, { ...g, items: fresh });
    }
    // a group emptied while held goes; one that is meant to be empty (a project with no chats) stays
    const now = new Set(groups.map((g) => g.key));
    out = out.filter((g) => g.items.length || now.has(g.key));
  }
  shown.current = out.map(({ items, ...g }) => ({ ...g, ids: items.map((a) => a.id) }));
  return out;
}

// Rows marked `data-flip="<key>"` inside `ref` slide from where they were to where they are now (FLIP), so a reorder
// reads as movement, not as a jump. Positions are offsetTop inside the scroller, so scrolling is not movement.
export function useFlip(ref) {
  const tops = useRef(new Map());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const next = new Map();
    for (const row of el.querySelectorAll('[data-flip]')) {
      const key = row.dataset.flip;
      const top = row.offsetTop;
      next.set(key, top);
      const was = tops.current.get(key);
      if (!still && was != null && was !== top && row.animate) {
        row.animate([{ transform: `translateY(${was - top}px)` }, { transform: 'none' }], { duration: 220, easing: 'ease-out' });
      }
    }
    tops.current = next;
  });
}
