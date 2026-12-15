// The files a speaker asks for in a recording ("attach invoice.txt and the screenshot from my desktop"). Each request
// is looked up by name only, in the note's project, then on the Desktop, in Downloads and in Documents; a screenshot is
// one of the newest in the folder macOS saves them to. Nothing is read until a file is attached. One file with the
// spoken name is attached (the other files found are offered to swap to), two with that name or a near match wait for
// a tap, and a name found nowhere says so: the note shows what the voice understood, and one tap fixes it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { run } from './util.js';
import { MAX_UPLOAD } from './uploads.js';
import { spokenKey } from './voice-files.js';

const PLACES = [['desktop', 'Desktop'], ['downloads', 'Downloads'], ['documents', 'Documents']];
// macOS names screenshots by the system language; CleanShot and Shottr save to the same folder with their own names.
const SHOT = /^(screen ?shot|screenshot|снимок экрана|скриншот|cleanshot|shottr)/i;
const IMAGE = /\.(png|jpe?g|heic|tiff?|gif|webp)$/i;
const SECRET = /\.(pem|key|p12|pfx|keychain-db|kdbx|ovpn)$/i;
const BUNDLE = /\.(app|photoslibrary|bundle|pkg|framework|xcarchive)$/i;
const SPOKEN_SHOT = /скрин|снимок|screen ?shot|screenshot|screen/i;
const MAX_CANDIDATES = 6;

let shotDir = { at: 0, dir: null };
// Where macOS saves screenshots (Screenshot app → Options → Save to), else the Desktop.
async function screenshotFolder() {
  if (Date.now() - shotDir.at < 60_000) return shotDir.dir;
  const home = os.homedir();
  let dir = path.join(home, 'Desktop');
  if (process.platform === 'darwin' && !process.env.ORBIT_NO_SCREENCAPTURE_PREFS) {
    const r = await run('defaults', ['read', 'com.apple.screencapture', 'location'], { timeout: 3000 }).catch(() => null);
    const set = r?.code === 0 && r.stdout.trim().replace(/^~(?=$|\/)/, home);
    if (set && fs.existsSync(set)) dir = set;
  }
  shotDir = { at: Date.now(), dir };
  return dir;
}

const visible = (name) => name && !name.startsWith('.') && !SECRET.test(name);

// The files of a folder and of its folders one level down: names, sizes and times, never contents.
function listPlace(from, dir, label) {
  const out = [];
  const walk = (rel, depth) => {
    let items = [];
    try { items = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      if (out.length >= 5000 || !visible(item.name)) continue;
      const r = path.join(rel, item.name);
      if (item.isDirectory()) { if (depth < 1 && !BUNDLE.test(item.name)) walk(r, depth + 1); continue; }
      if (!item.isFile()) continue;
      try {
        const st = fs.statSync(path.join(dir, r));
        if (st.size <= MAX_UPLOAD) out.push({ from, dir, rel: r, name: item.name, where: rel ? `${label} › ${rel}` : label, size: st.size, mtime: st.mtimeMs });
      } catch {}
    }
  };
  walk('', 0);
  return out;
}

function userFiles() {
  const home = os.homedir();
  return PLACES.flatMap(([from, folder]) => listPlace(from, path.join(home, folder), folder));
}

async function screenshots() {
  const dir = await screenshotFolder();
  const label = path.basename(dir) === 'Desktop' ? 'Desktop' : path.basename(dir);
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
  const out = [];
  for (const item of items) {
    if (!item.isFile() || !visible(item.name) || !SHOT.test(item.name) || !IMAGE.test(item.name)) continue;
    try {
      const st = fs.statSync(path.join(dir, item.name));
      if (st.size <= MAX_UPLOAD) out.push({ from: 'screenshots', dir, rel: item.name, name: item.name, where: label, size: st.size, mtime: st.mtimeMs });
    } catch {}
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const stemKey = (name) => spokenKey(name.replace(/\.[^.]+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2'));
const STOP = new Set(['the', 'file', 'files', 'this', 'that', 'from', 'with', 'файл', 'файлы', 'этот', 'тот']);

// A file named as spoken: its whole name ("invoice txt") or its name without the extension ("invoice").
const exact = (key, name) => spokenKey(name) === key || stemKey(name) === key;
// A near match: most of the spoken words of four letters or more are in the file's name.
function near(key, name) {
  const words = key.split(' ').filter((w) => w.length >= 4 && !STOP.has(w));
  if (!words.length) return 0;
  const have = new Set(stemKey(name).split(' '));
  const hits = words.filter((w) => have.has(w)).length;
  return hits && hits >= Math.ceil(words.length / 2) ? hits : 0;
}

const candidate = (c) => ({ from: c.from, name: c.name, where: c.where, size: c.size, mtime: c.mtime, path: c.from === 'project' ? c.rel : path.join(c.dir, c.rel) });

// The requests of one idea: requestedFiles (names as spoken) and how many screenshots it asked for, checked against
// the passage the idea came from (a name or a screenshot not said there is not a request).
export async function resolveRequests({ index, names = [], screenshotCount = 0, quote = '', endedAt = null }) {
  const said = ' ' + spokenKey(quote) + ' ';
  const out = [];
  let mine = null;
  const projectFile = (rel) => {
    try {
      const st = fs.statSync(path.join(index.root, rel));
      return { from: 'project', rel, name: path.basename(rel), where: path.dirname(rel) === '.' ? 'Project' : path.dirname(rel), size: st.size, mtime: st.mtimeMs };
    } catch { return null; }
  };
  for (const asked of new Set(names.filter((n) => typeof n === 'string' && n.trim()))) {
    const key = spokenKey(asked);
    if (!key || !said.includes(' ' + key + ' ')) continue;
    mine ??= userFiles();
    const inProject = (index.paths || []).filter((rel) => exact(key, path.basename(rel))).map(projectFile).filter(Boolean);
    const inPlaces = mine.filter((f) => exact(key, f.name)).sort((a, b) => b.mtime - a.mtime);
    let found = [...inProject.sort((a, b) => b.mtime - a.mtime), ...inPlaces];
    // One file with that name in the project (said while in it), else one in the user's folders: attached. Two with
    // the same name: the user picks.
    const one = inProject.length === 1 || (!inProject.length && inPlaces.length === 1);
    let status = one ? 'attached' : found.length ? 'choose' : 'missing';
    if (!found.length) {
      const guesses = [
        ...(index.paths || []).map((rel) => ({ rel, hits: near(key, path.basename(rel)) })).filter((x) => x.hits).map((x) => ({ ...projectFile(x.rel), hits: x.hits })),
        ...mine.map((f) => ({ ...f, hits: near(key, f.name) })).filter((f) => f.hits),
      ].filter((f) => f.name);
      found = guesses.sort((a, b) => b.hits - a.hits || b.mtime - a.mtime);
      if (found.length) status = 'choose';
    }
    out.push({ id: randomUUID(), kind: 'file', said: asked.trim(), status, picked: status === 'attached' ? 0 : null, candidates: found.slice(0, MAX_CANDIDATES).map(candidate) });
  }
  const count = Math.min(Math.max(Number.isInteger(screenshotCount) ? screenshotCount : 0, 0), 5);
  if (count && SPOKEN_SHOT.test(quote)) {
    // The screenshots meant were taken by the end of the recording (it may be transcribed later, after newer ones were
    // taken): the newest of those are attached; the later ones are offered after them.
    const all = await screenshots();
    const taken = all.filter((s) => !endedAt || s.mtime <= endedAt);
    const shots = [...taken, ...all.filter((s) => !taken.includes(s))].slice(0, MAX_CANDIDATES).map(candidate);
    for (let i = 0; i < count; i++) {
      const ok = i < Math.min(taken.length, MAX_CANDIDATES);
      out.push({ id: randomUUID(), kind: 'screenshot', said: count > 1 ? `screenshot ${i + 1}` : 'screenshot', status: ok ? 'attached' : 'missing', picked: ok ? i : null, candidates: shots });
    }
  }
  return out;
}

// A file of the Desktop, Downloads, Documents or the screenshot folder, copied into a note: only one of those folders
// (no link out of it), a regular file, not too large, read once without following links.
export async function copyUserFile(abs, destination) {
  const home = os.homedir();
  const roots = [...PLACES.map(([, folder]) => path.join(home, folder)), await screenshotFolder()];
  try {
    const real = fs.realpathSync(abs);
    const inside = roots.some((root) => {
      try { const r = fs.realpathSync(root); return real.startsWith(r + path.sep) && path.relative(r, real) === path.relative(root, abs); } catch { return false; }
    });
    if (!inside || !visible(path.basename(abs)) || fs.lstatSync(abs).isSymbolicLink()) throw Error();
    const fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > MAX_UPLOAD) throw Error();
      const contents = Buffer.alloc(st.size);
      let offset = 0;
      while (offset < contents.length) {
        const read = fs.readSync(fd, contents, offset, contents.length - offset, offset);
        if (!read) throw Error();
        offset += read;
      }
      fs.writeFileSync(destination, contents, { flag: 'wx', mode: 0o600 });
      return contents.length;
    } finally { fs.closeSync(fd); }
  } catch {
    return null;
  }
}

// What the API shows of a request: where each file is, never a path outside the project.
export const requestView = ({ scope, ...r }) => ({ ...r, candidates: r.candidates.map(({ path: p, ...c }) => (c.from === 'project' ? { ...c, path: p } : c)) });
