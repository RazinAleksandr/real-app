// Voice recordings being made, kept on this device until their note on the server has them. The sound goes into
// IndexedDB as it comes in, so a reload, a closed window, Quit or a crash loses at most its last moment; the next start
// puts what is left in its note (state.js restoreTakes). The page that makes a recording holds its lock, so another
// window of Real leaves it alone. Where a browser has neither, recording works as before, without the copy.
import { isFixtures } from './api.js';

const lockName = (id) => `orbit-take:${id}`;
const chunksOf = (id) => IDBKeyRange.bound([id], [id, []]);

let opening = null;
function db() {
  return (opening ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(isFixtures() ? 'orbit-takes-demo' : 'orbit-takes', 1); // the demo's never reach the real journal
    r.onupgradeneeded = () => {
      r.result.createObjectStore('takes', { keyPath: 'id' }); // { id, name, type, about }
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

const takeOf = new WeakMap(); // a finished recording (File) → its copy
/** Its note has this file (or it was thrown away): the copy on this device goes. Files that are no recording: nothing. */
export function dropTake(file) {
  takeOf.get(file)?.drop();
  takeOf.delete(file);
}

/** The copy of a recording that starts now. add(blob, about): its next piece, and what its note is now; file(blobs):
 *  the whole recording as a File; drop(): the copy goes. */
export function keepTake(name, type) {
  const id = globalThis.crypto?.randomUUID?.();
  let unlock = () => {};
  let n = 0;
  let told = '';
  let on = !!(id && globalThis.indexedDB && navigator.locks);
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
          if (now !== told) takes.put({ id, name, type, about });
          chunks.put({ take: id, n: k, data });
        });
        told = now;
      });
    },
    file(blobs) {
      const f = new File(blobs, name, { type });
      takeOf.set(f, take);
      return f;
    },
    drop() {
      work = work.then(() => id && n && erase(id)).catch(() => {}).then(() => unlock());
    },
  };
  return take;
}

/** The recordings no open page is making: save({ file, about }) puts one in its note; true: done, its copy goes. */
export async function eachLeftTake(save) {
  if (!globalThis.indexedDB || !navigator.locks) return;
  const ids = await tx('readonly', (takes) => takes.getAllKeys()).catch(() => []);
  for (const id of ids) {
    await navigator.locks.request(lockName(id), { ifAvailable: true }, async (lock) => {
      const take = lock && (await tx('readonly', (takes) => takes.get(id)));
      if (!take) return; // being made in another window, or saved by it meanwhile
      const chunks = await tx('readonly', (_takes, all) => all.getAll(chunksOf(id)));
      const file = new File(chunks.map((c) => c.data), take.name, { type: take.type });
      if (!file.size || (await save({ file, about: take.about }))) await erase(id);
    }).catch(() => {});
  }
}
