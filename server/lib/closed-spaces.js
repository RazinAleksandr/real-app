// Closed Spaces (Space Settings): agents of other Spaces do not see a closed Space's chats, projects, notes and boards
// through Real, and cannot write there. The person sees everything, as before; a closed Space's own chats see each other
// and the other Spaces (only the way in is shut). Who asks is lib/caller.js; what each route touches, lib/routes.js.
//
// It guards against mistakes: every agent runs as the same user and can read the files on the disk.
//
// ORBIT_HOME/closed-spaces.json: { closed: [{ id, folders }] }. The folders are kept so that the rule stays when the
// Space is removed from Real and its chats go to Other, and when a Space is made of the same folder again. A file that
// does not read closes every Space: when the answer is not clear it is no.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, ORBIT_HOME, expandHome, isUnder, realPath, writeJsonAtomic } from './util.js';
import { OTHER_SPACE, getSpace, loadSpaces, locate } from './spaces.js';

const real = (p) => { try { return realPath(p); } catch { return path.resolve(p); } };
const under = (p, folder) => isUnder(p, folder) || isUnder(real(p), real(folder));

export const closedError = () => new HttpError(403, {
  error: 'space_closed',
  message: 'This Space is closed to chats of other Spaces. The person using Real can open it in its Space Settings; do not look for a way around.',
});

export class ClosedSpaces {
  // remote: () => the Spaces of other computers, as their servers list them (`closed` among their fields).
  // movedTo: chat id → the Space the person moved it to, also one that is gone since.
  constructor({ file = path.join(ORBIT_HOME, 'closed-spaces.json'), remote = () => [], movedTo = () => null } = {}) {
    Object.assign(this, { file, remote, movedTo });
    this.load();
  }

  load() {
    this.list = [];
    this.broken = false;
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) { this.broken = e.code !== 'ENOENT'; return; }
    try {
      const { closed } = JSON.parse(text);
      if (!closed.every((c) => typeof c.id === 'string' && Array.isArray(c.folders))) throw new Error('not a list of Spaces');
      this.list = closed;
    } catch (e) {
      this.broken = true;
      console.error(`[orbit] ${this.file} does not read (${e.message}): every Space is closed until it is fixed or removed`);
    }
  }

  any() {
    return this.broken || this.list.length > 0 || this.remote().some((s) => s.closed);
  }

  // The closed Space a thing belongs to, or null. It has the Space it is shown in; in Other, its folder may still be one
  // of a Space that was removed.
  keyOf({ id, spaceId, cwd } = {}) {
    if (this.broken) return spaceId || OTHER_SPACE;
    if (spaceId && this.list.some((c) => c.id === spaceId)) return spaceId;
    const gone = this.list.filter((c) => !getSpace(c.id));
    const moved = id && gone.length && this.movedTo(id);
    if (moved && gone.some((c) => c.id === moved)) return moved;
    if (spaceId && spaceId !== OTHER_SPACE) {
      const root = loadSpaces().find((s) => s.id === spaceId)?.root;
      const again = root && gone.find((c) => c.folders.some((f) => under(root, f)));
      return again ? again.id : this.remote().some((s) => s.id === spaceId && s.closed) ? spaceId : null;
    }
    return (cwd && gone.find((c) => c.folders.some((f) => under(cwd, f)))?.id) || null;
  }

  // Two chats with a closed border between them, whichever side is closed.
  apart(a, b) {
    return this.any() && this.keyOf(a) !== this.keyOf(b);
  }

  isClosed(spaceId) {
    return this.keyOf({ spaceId }) !== null;
  }

  // Closes or opens a Space.
  set(id, closed) {
    const sp = getSpace(id);
    if (!sp || sp.id === OTHER_SPACE) throw new HttpError(404, { error: 'not_found', message: 'unknown Space' });
    const folders = [...new Set([sp.root, ...sp.folders].filter(Boolean))];
    // What a removed Space of the same folders left behind goes with it.
    const rest = this.list.filter((c) => c.id !== sp.id && !(sp.root && !getSpace(c.id) && c.folders.some((f) => under(sp.root, f))));
    const list = closed ? [...rest, { id: sp.id, folders }] : rest;
    writeJsonAtomic(this.file, { closed: list });
    Object.assign(this, { list, broken: false });
  }

  // What a caller may reach: null for no limit (a person, or nothing is closed to this chat).
  view(caller) {
    if (!caller || !this.any()) return null;
    const own = caller.agent ? this.keyOf(caller.agent) : null;
    return new View(this, own, caller.agent?.id || null);
  }
}

// One agent's view: `own` is the closed Space it is in, or null.
class View {
  constructor(spaces, own, agentId) {
    Object.assign(this, { spaces, own, agentId });
  }

  sees(thing) {
    const key = this.spaces.keyOf(thing);
    return key === null || key === this.own;
  }

  space(id) {
    return this.sees({ spaceId: id });
  }

  // A chat, a note, a board, a moment: whatever has a spaceId (and a cwd). `this` is bound: they are passed as filters.
  thing = (x) => this.sees({ id: x.id, spaceId: x.spaceId, cwd: x.cwd });

  path(p) {
    const at = path.resolve(expandHome(String(p)));
    return this.sees({ spaceId: locate(at).spaceId, cwd: at });
  }

  // A chat as this caller gets it: no ids of chats it does not see.
  chat(a, get) {
    const shown = (id) => { const x = id && get(id); return !x || this.thing(x) ? id : null; };
    return { ...a, parent: shown(a.parent), branchOf: shown(a.branchOf) };
  }
}
