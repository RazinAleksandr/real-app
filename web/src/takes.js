// Voice recordings being made, and files being added to a note, kept on this device until their note on the server has
// them. The sound goes into IndexedDB as it comes in, so a reload, a closed window, Quit or a crash loses at most its
// last moment; the next start, or the connection coming back, puts what is left in its note (state.js restoreTakes). The page that makes a recording
// (or adds a file) holds its lock, so another window of Real leaves it alone. Where a browser has neither, both work as
// before, without the copy.
import { isFixtures } from './api.js';
import { relayHost } from './relay.js';

const lockName = (id) => `orbit-take:${id}`;
const chunksOf = (id) => IDBKeyRange.bound([id], [id, []]);

let opening = null;
function db() {
  return (opening ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(isFixtures() ? 'orbit-takes-demo' : 'orbit-takes', 1); // the demo's never reach the real journal
    r.onupgradeneeded = () => {
      r.result.createObjectStore('takes', { keyPath: 'id' }); // { id, name, type, about, host }
      r.result.createObjectStore('chunks', { keyPath: ['take', 'n'] }); // { take, n, data }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
async function tx(mode, fn) {
  const t = (await db()).transaction(['takes', 'chunks'], mode);
  const r = fn(t.objectStore('takes'), t.objectStore('chunks'));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(r?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}
const erase = (id) => tx('readwrite', (takes, chunks) => (takes.delete(id), chunks.delete(chunksOf(id))));

/** An id for a file. (A page without a secure address has no randomUUID.) */
export const newKey = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const keys = new WeakMap();
/** A file's id. The server gets it with the file, so one sent again is attached once. */
export function fileKey(file) {
  if (!keys.has(file)) keys.set(file, newKey());
  return keys.get(file);
}

const takeOf = new WeakMap(); // a finished recording or an added file (File) → its copy
/** Its note has this file (or it was thrown away): the copy on this device goes. One without a copy: nothing. */
export function dropTake(file) {
  takeOf.get(file)?.drop();
  takeOf.delete(file);
}

/** Its page gave up on sending it (the note was closed): the copy stays, and eachLeftTake may take it. */
export const leaveTake = (file) => takeOf.get(file)?.leave();

/** The copy of a recording that starts now. add(blob, about): its next piece, and what its note is now; file(blobs):
 *  the whole recording as a File; drop(): the copy goes. */
export function keepTake(name, type, id = newKey()) {
  let unlock = () => {};
  let n = 0;
  let told = '';
  let on = !!(globalThis.indexedDB && navigator.locks);
  let work = !on ? Promise.resolve() : new Promise((locked, failed) => {
    navigator.locks.request(lockName(id), () => new Promise((done) => {
      unlock = done;
      locked();
    })).catch(failed);
  });
  const step = (fn) => {
    work = work.then(() => on && fn()).catch(() => {
      on = false; // no room, or a private window: the recording goes on without the copy
    });
  };
  const take = {
    add(blob, about) {
      const k = n++;
      const now = JSON.stringify(about);
      step(async () => {
        const data = await blob.arrayBuffer();
        await tx('readwrite', (takes, chunks) => {
          if (now !== told) takes.put({ id, name, type, about, host: relayHost() });
          chunks.put({ take: id, n: k, data });
        });
        told = now;
      });
    },
    file(blobs) {
      const f = new File(blobs, name, { type });
      keys.set(f, id);
      takeOf.set(f, take);
      return f;
    },
    leave() {
      work = work.then(() => unlock());
    },
    drop() {
      work = work.then(() => n && erase(id)).catch(() => {}).then(() => unlock());
    },
  };
  return take;
}

/** A file added to a note: its copy, until the note has it (dropTake). about: what its note is, as for a recording. */
export function keepFile(file, about) {
  const take = keepTake(file.name, file.type, fileKey(file));
  take.add(file, { ...about, file: true });
  takeOf.set(file, take);
}

/** The recordings and files no open page holds: save({ file, about }) puts one in its note; true: done, its copy goes. */
export async function eachLeftTake(save) {
  if (!globalThis.indexedDB || !navigator.locks) return;
  const ids = await tx('readonly', (takes) => takes.getAllKeys()).catch(() => []);
  for (const id of ids) {
    await navigator.locks.request(lockName(id), { ifAvailable: true }, async (lock) => {
      const take = lock && (await tx('readonly', (takes) => takes.get(id)));
      if (!take) return; // being made in another window, or saved by it meanwhile
      if (take.host && take.host !== relayHost()) return; // another computer's: it waits for that one
      const chunks = await tx('readonly', (_takes, all) => all.getAll(chunksOf(id)));
      const file = new File(chunks.map((c) => c.data), take.name, { type: take.type });
      keys.set(file, id);
      if (!file.size || (await save({ file, about: take.about }))) await erase(id);
    }).catch(() => {});
  }
}
