// Whether something of a Space may be shared with other people: chats now, lists later. Allowed unless the Space is
// closed (Space settings: No sharing). Every way out asks maySend, and again before each packet, so the page is not what
// keeps the rule. When the answer is not clear it is no: a Space that cannot be told, a file that does not read, an error.
//
// ORBIT_HOME/share-policy.json: { closed: [{ id, folders }] }. The folders are kept so that the rule stays when the Space
// is removed from Real and its chats go to Other. It guards against mistakes: an agent on this computer that wants to
// send something out has other ways.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, ORBIT_HOME, isUnder, realPath, writeJsonAtomic } from './util.js';
import { OTHER_SPACE, getSpace } from './spaces.js';

const real = (p) => {
  try {
    return realPath(p);
  } catch {
    return path.resolve(p);
  }
};

export class SharePolicy {
  constructor({ file = path.join(ORBIT_HOME, 'share-policy.json'), space = getSpace } = {}) {
    Object.assign(this, { file, space });
  }
  read() {
    let text;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const { closed } = JSON.parse(text);
    if (!Array.isArray(closed) || !closed.every((c) => typeof c?.id === 'string' && Array.isArray(c.folders))) throw new Error('share-policy.json is not right');
    return closed;
  }
  // of: a chat. It has the Space it is shown in and the one of its folder: either can say no.
  maySend(of) {
    try {
      const closed = this.read();
      if (!of || of.machine || typeof of.cwd !== 'string' || !of.cwd) return false;
      for (const id of [of.spaceId, of.folderSpaceId]) {
        if (typeof id !== 'string' || !id) return false;
        if (id !== OTHER_SPACE && !this.space(id)) return false;
        if (closed.some((c) => c.id === id)) return false;
      }
      return !closed.some((c) => c.folders.some((f) => isUnder(of.cwd, f) || isUnder(real(of.cwd), real(f))));
    } catch {
      return false;
    }
  }
  require(of) {
    if (!this.maySend(of)) throw new HttpError(403, { error: 'sharing_off', message: 'Sharing is off in this Space. You can turn it on in the Space’s settings on this computer.' });
  }
  allowed(id) {
    try {
      return !this.read().some((c) => c.id === id);
    } catch {
      return false;
    }
  }
  set(id, allowed) {
    const sp = this.space(id);
    if (!sp || sp.id === OTHER_SPACE) throw new HttpError(404, { error: 'not_found', message: 'unknown Space' });
    const folders = [...new Set([sp.root, ...sp.folders].filter(Boolean))];
    // Allowing also lets go of what a removed Space of the same folders left behind.
    const rest = this.read().filter((c) => c.id !== sp.id && !(allowed && c.folders.some((f) => folders.includes(f))));
    writeJsonAtomic(this.file, { closed: allowed ? rest : [...rest, { id: sp.id, folders }] });
  }
}
