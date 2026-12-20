// A board changed in several places at once (two windows, an agent): how the changes come together. Shared by the
// server (boards.js), the page (web/src/board-sync.js) and its fixture world, so no imports here.
//
// A save brings only the elements that changed. As in Excalidraw, each change moves an element's `version` on by one and
// gives it a random `versionNonce`, and a deleted element stays for a while marked `isDeleted`. The server takes an
// element made on top of the version it has, and answers with its own copy of one that is not: someone else changed it
// first. The page then puts its change on top of that copy and saves again, so neither change is lost.

// Is `e` a change on top of `had`?
export const newer = (e, had) => !had || (e.version || 0) > (had.version || 0);
export const sameVersion = (a, b) => (a.version || 0) === (b.version || 0) && a.versionNonce === b.versionNonce;

// ---- the order of the stack: `index`, Excalidraw's fractional index. Strings that compare in the order the elements are
// drawn. A key is an integer in base 62 whose first character says how long it is (a0 … az, b00 …; below them Zz …), and
// in Excalidraw's own files sometimes a fraction after it.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const intLength = (head) => (head >= 'a' ? head.charCodeAt(0) - 95 : 92 - head.charCodeAt(0));
const validIndex = (k) => typeof k === 'string' && /^[A-Za-z][0-9A-Za-z]+$/.test(k) && k.length >= intLength(k[0]);

function step(key, up) {
  const digits = [...key.slice(1, intLength(key[0]))];
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]) + (up ? 1 : -1);
    if (d >= 0 && d < 62) {
      digits[i] = DIGITS[d];
      return key[0] + digits.join('');
    }
    digits[i] = DIGITS[up ? 0 : 61];
  }
  const head = up ? (key[0] === 'Z' ? 'a' : String.fromCharCode(key.charCodeAt(0) + 1)) : key[0] === 'a' ? 'Z' : String.fromCharCode(key.charCodeAt(0) - 1);
  return head + (up ? '0' : 'z').repeat(intLength(head) - 1);
}
export const indexAfter = (key) => (key ? step(key, true) : 'a0');
// A key with a fraction is above its own integer, which is then the key below it.
export const indexBefore = (key) => (key.length > intLength(key[0]) ? key.slice(0, intLength(key[0])) : step(key, false));
// Two windows can give the same place to two new elements: then their ids decide, everywhere alike.
export const byIndex = (a, b) => (a.index < b.index ? -1 : a.index > b.index ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Every element with its place, in the order of the list: one that has none (a new one, a file from elsewhere), or a
// lower one than the element before it, gets the next one. The same list when nothing had to change.
export function indexed(list) {
  let last = null;
  let changed = false;
  const out = list.map((e) => {
    if (validIndex(e.index) && (last === null || e.index >= last)) {
      last = e.index;
      return e;
    }
    changed = true;
    last = indexAfter(last);
    return { ...e, index: last };
  });
  return changed ? out : list;
}

// ---- elements -------------------------------------------------------------------------------------------------------

// The fields that tell one version of an element from another, and boundElements, which follows from the arrows and labels
// (bound() below): drawing an arrow to a box is not a change of the box.
const NOT_A_CHANGE = new Set(['version', 'versionNonce', 'updated', 'boundElements']);
const equal = (a, b) => a === b || (a && b && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b)) || (a == null && b == null);

// The fields in which `to` differs from `from`.
export const changedKeys = (from, to) => [...new Set([...Object.keys(from), ...Object.keys(to)])]
  .filter((k) => !NOT_A_CHANGE.has(k) && (k === 'isDeleted' ? !from[k] !== !to[k] : !equal(from[k], to[k])));
export const pick = (e, keys) => Object.fromEntries(keys.map((k) => [k, e[k]]));

// Every shape lists the label and the arrows bound to it, as Excalidraw's files do.
export function bound(elements) {
  const live = new Set(elements.filter((e) => !e.isDeleted).map((e) => e.id));
  const on = new Map();
  const add = (id, type, by) => live.has(id) && on.set(id, [...(on.get(id) || []), { type, id: by }]);
  for (const e of elements) {
    if (e.isDeleted) continue;
    if (e.type === 'text' && e.containerId) add(e.containerId, 'text', e.id);
    for (const id of new Set([e.startBinding?.elementId, e.endBinding?.elementId])) if (id) add(id, 'arrow', e.id);
  }
  return elements.map((e) => {
    if (e.isDeleted) return e;
    const want = on.get(e.id) || [];
    const have = e.boundElements || [];
    const same = want.length === have.length && want.every((w) => have.some((h) => h.id === w.id));
    return same ? e : { ...e, boundElements: want };
  });
}

// The changes of a save put into the board's elements (tombstones included). → elements: the board after it; changed:
// the ones taken; refused: the board's own copy of each that someone else had changed first.
export function mergeElements(mine, changes) {
  const all = new Map(mine.map((e) => [e.id, e]));
  let top = mine.reduce((m, e) => (m === null || e.index > m ? e.index : m), null);
  const taken = new Set();
  const refused = [];
  for (const c of changes) {
    const had = all.get(c.id);
    if (had && !newer(c, had)) {
      if (!sameVersion(c, had)) refused.push(had);
      continue;
    }
    const index = validIndex(c.index) ? c.index : had?.index || indexAfter(top);
    if (top === null || index > top) top = index;
    all.set(c.id, { ...c, index });
    taken.add(c.id);
  }
  if (!taken.size) return { elements: mine, changed: [], refused };
  const elements = bound([...all.values()].sort(byIndex));
  return { elements, changed: elements.filter((e) => taken.has(e.id)), refused };
}

// A whole drawing in place of the board's (a script, a restored file), said as changes: what differs, what is new, and
// what is no longer there.
export function replacing(mine, next) {
  const nonce = () => Math.floor(Math.random() * 2 ** 31);
  const had = new Map(mine.map((e) => [e.id, e]));
  const list = indexed(next);
  const here = new Set(list.map((e) => e.id));
  const on = (old, e) => ({ ...e, version: (old.version || 0) + 1, versionNonce: nonce(), updated: Date.now() });
  return [
    ...list.filter((e) => !had.has(e.id) || changedKeys(had.get(e.id), e).length).map((e) => (had.has(e.id) ? on(had.get(e.id), e) : e)),
    ...mine.filter((e) => !here.has(e.id) && !e.isDeleted).map((e) => on(e, { ...e, isDeleted: true })),
  ];
}
