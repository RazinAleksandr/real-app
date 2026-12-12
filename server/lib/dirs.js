// The folder picker of a page without Real.app (a browser, a server): GET /api/dirs lists the folders in one folder,
// names only, never files. It reaches only the home folder of the user Real runs as and the Spaces' folders. A path is
// resolved to its real path first, so `..` or a link cannot lead outside; a link inside that points outside is left out.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, HttpError, isUnder } from './util.js';
import { OTHER_SPACE, loadSpaces } from './spaces.js';

const MAX_DIRS = 2000;

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};

// The real paths the picker may show: the home folder and every Space's folders.
export function dirRoots() {
  const roots = [real(HOME)];
  for (const s of loadSpaces()) {
    if (s.id === OTHER_SPACE) continue;
    for (const d of [s.root, ...(s.folders || [])]) if (d) roots.push(real(d));
  }
  return [...new Set(roots.filter(Boolean))];
}

const expand = (p) => (p === '~' || p.startsWith('~/') ? path.join(HOME, p.slice(1)) : p);

// path: '' for the home folder, `~/…` or a full path. → { path, home, parent, dirs, truncated }; `parent` is null at the
// top of what may be shown.
export function listDirs(p = '', { hidden = false } = {}) {
  const roots = dirRoots();
  const asked = String(p || '').trim();
  if (asked && !asked.startsWith('/') && !asked.startsWith('~')) {
    throw new HttpError(400, { error: 'bad_path', message: 'Give a full path, such as ~/work.' });
  }
  const dir = real(path.resolve(expand(asked || '~')));
  if (!dir) throw new HttpError(404, { error: 'not_found', message: `${asked} does not exist.` });
  if (!roots.some((r) => isUnder(dir, r))) {
    throw new HttpError(403, { error: 'outside_home', message: 'Only folders in your home folder or in a Space can be browsed.' });
  }
  let entries;
  try {
    if (!fs.statSync(dir).isDirectory()) throw new HttpError(400, { error: 'not_a_folder', message: `${asked} is a file, not a folder.` });
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(403, { error: 'unreadable', message: `Real cannot read ${asked || '~'}.` });
  }
  const dirs = [];
  for (const e of entries) {
    if (!hidden && e.name.startsWith('.')) continue;
    if (e.isDirectory()) dirs.push(e.name);
    else if (e.isSymbolicLink()) {
      // a link to a folder counts only when the folder it points to may be shown too
      const to = real(path.join(dir, e.name));
      if (to && roots.some((r) => isUnder(to, r)) && fs.statSync(to).isDirectory()) dirs.push(e.name);
    }
  }
  dirs.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  const up = path.dirname(dir);
  return {
    path: dir,
    home: real(HOME),
    parent: up !== dir && roots.some((r) => isUnder(up, r)) ? up : null,
    dirs: dirs.slice(0, MAX_DIRS),
    truncated: dirs.length > MAX_DIRS,
  };
}
