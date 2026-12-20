// The board editor's drawing next to the server's (components/Board.jsx). The editor changes its list of elements as it
// likes; this compares the list with the copies the server is known to have. So a save brings only what changed here,
// and a change from another window or an agent comes into the list without undoing one made here meanwhile: of an
// element changed on both sides, the fields changed here stay and the others come in. The rules are the server's too
// (server/lib/board-merge.js).
import { byIndex, changedKeys, newer, pick, sameVersion } from '../../server/lib/board-merge.js';

const nonce = () => Math.floor(Math.random() * 2 ** 31);

export function createSync(elements) {
  // id → srv: the server's copy (none: made here, not saved yet); el: the list's object that says the same as srv;
  //      out: the copy a save sends, made of the list's object `of` on top of srv. It stays the same until one of them
  //      changes, so a save sent twice (a reload right after one) counts once.
  const known = new Map(elements.map((e) => [e.id, { srv: e, el: e }]));

  const outgoing = (id, e, k = {}) => {
    if (k.out && k.out.of === e && k.out.srv === k.srv) return k.out.el;
    const on = k.srv || (e ? null : k.out.el);
    const el = { ...(e || on), isDeleted: !e, version: (on?.version || 0) + 1, versionNonce: nonce(), updated: Date.now() };
    known.set(id, { ...k, out: { of: e, srv: k.srv, el } });
    return el;
  };

  // What the server has not got: [{ el: the element to send, keys: the fields changed here (null: a new element) }].
  const pending = (list) => {
    const here = new Set();
    const out = [];
    for (const e of list) {
      here.add(e.id);
      const k = known.get(e.id);
      if (k?.el === e) continue;
      const keys = k?.srv ? changedKeys(k.srv, e) : null;
      if (keys && !keys.length) k.el = e;
      else out.push({ keys, el: outgoing(e.id, e, k) });
    }
    for (const [id, k] of [...known]) {
      if (!here.has(id) && (k.srv ? !k.srv.isDeleted : k.out)) out.push({ keys: ['isDeleted'], el: outgoing(id, null, k) });
    }
    return out;
  };

  // The server's copies of some elements (an event, the answer to a save) or of all of them (full). → the list with them
  // in it, the same list when it already says what they say. held: ids being written in right now; they stay, whatever
  // happened to them elsewhere.
  const take = (list, theirs, { full = false, held = null } = {}) => {
    const at = new Map(list.map((e) => [e.id, e]));
    let all = theirs;
    if (full) {
      const ids = new Set(theirs.map((e) => e.id));
      all = [...theirs, ...[...known.values()].filter((k) => k.srv && !k.srv.isDeleted && !ids.has(k.srv.id)).map((k) => ({ ...k.srv, isDeleted: true, version: (k.srv.version || 0) + 1, versionNonce: nonce() }))];
    }
    let changed = false;
    for (const r of all) {
      const k = known.get(r.id) || {};
      if (k.srv && !newer(r, k.srv)) continue;
      const mine = at.get(r.id);
      if (!mine) {
        // not in the list: deleted here (the next save says so), or new to this window
        const goneHere = k.srv ? !k.srv.isDeleted : !!k.out;
        known.set(r.id, { srv: r, el: null });
        if (r.isDeleted || goneHere) continue;
        at.set(r.id, r);
        known.get(r.id).el = r;
        changed = true;
        continue;
      }
      const keys = changedKeys(k.srv || k.out?.el || r, mine);
      if (r.isDeleted && !keys.includes('isDeleted') && !held?.has(r.id)) {
        known.set(r.id, { srv: r, el: null });
        at.delete(r.id);
        changed = true;
        continue;
      }
      let el = keys.length || r.isDeleted ? { ...r, ...pick(mine, keys), isDeleted: false } : r;
      if (!changedKeys(mine, el).length) el = mine;
      known.set(r.id, { srv: r, el: changedKeys(r, el).length ? null : el });
      if (el === mine) continue;
      at.set(r.id, el);
      changed = true;
    }
    return changed ? [...at.values()].sort(byIndex) : list;
  };

  // Changes kept by a page that was left before they were saved (pending's, from localStorage), put back on the list.
  const restore = (list, changes) => {
    const at = new Map(list.map((e) => [e.id, e]));
    for (const { el, keys } of changes) {
      const srv = known.get(el.id)?.srv;
      if (srv && sameVersion(srv, el)) continue; // it was saved after all
      if (!keys) {
        if (!el.isDeleted && (!srv || !newer(srv, el))) at.set(el.id, el);
      } else if (srv && el.isDeleted) at.delete(el.id);
      else if (srv && (!srv.isDeleted || keys.includes('isDeleted'))) at.set(el.id, { ...srv, ...pick(el, keys), isDeleted: false });
    }
    return [...at.values()].sort(byIndex);
  };

  return { pending, take, restore };
}
