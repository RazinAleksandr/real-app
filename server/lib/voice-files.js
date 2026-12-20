// Suggest filenames from the entry's own project. Read file contents only after the user selects a suggestion.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { discoverProjects, getSpace } from './spaces.js';
import { HttpError, run } from './util.js';
import { MAX_UPLOAD } from './uploads.js';

const skip = new Set(['node_modules', 'build', 'dist', 'target', 'vendor', 'Pods', '__pycache__']);
const eligible = (relative) => relative && !path.isAbsolute(relative) && !relative.split('/').some((s) => !s || s.startsWith('.') || skip.has(s)) &&
  !/[\x00-\x1f]|\.(?:pem|key|p12|pfx|keychain-db)$/i.test(relative);

function rootOf(note) {
  const space = note.spaceId && note.projectId && getSpace(note.spaceId);
  const project = space && discoverProjects(space).find((p) => p.id === note.projectId);
  try { return project && fs.realpathSync(project.path); } catch { return null; }
}

const identity = (root) => createHash('sha256').update(root).digest('hex');
const tokens = (value) => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

export async function projectIndex(note, signal) {
  const root = rootOf(note);
  if (!root) return { paths: [] };
  const git = await run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], { cwd: root, signal });
  let paths;
  if (git.code === 0) paths = git.stdout.split('\0').filter(eligible);
  else {
    paths = [];
    const dirs = [''];
    for (let i = 0; i < dirs.length && i < 5000 && paths.length < 50000; i++) {
      signal?.throwIfAborted();
      const items = await fs.promises.readdir(path.join(root, dirs[i]), { withFileTypes: true }).catch(() => []);
      for (const item of items) {
        const rel = path.join(dirs[i], item.name);
        if (!eligible(rel)) continue;
        if (item.isDirectory()) dirs.push(rel);
        else if (item.isFile()) paths.push(rel);
      }
    }
  }
  return { scope: identity(root), paths, root };
}

function available(index, rel) {
  try {
    const file = path.join(index.root, rel);
    const st = fs.lstatSync(file);
    return st.isFile() && st.size <= MAX_UPLOAD && fs.realpathSync(file) === file;
  } catch { return false; }
}

export function matchFiles(index, passage) {
  const speech = new Set(tokens(passage));
  const results = [];
  for (const rel of index.paths) {
    const { name, ext } = path.parse(rel);
    const stem = tokens(name.replace(/([a-z])([A-Z])/g, '$1 $2'));
    const matches = stem.filter((s) => s.length >= 3 && speech.has(s));
    if (!matches.length) continue;
    const type = ext && speech.has(ext.slice(1).toLowerCase());
    const exact = passage.toLowerCase().includes(path.basename(rel).toLowerCase());
    if (!exact && !type && (matches.length < 2 || matches.length < stem.length / 2)) continue;
    const score = (exact ? 10 : 0) + (type ? 3 : 0) + matches.length * 2 + matches.length / stem.length;
    results.push({ rel, score });
  }
  return results.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel)).filter(({ rel }) => available(index, rel)).slice(0, 5).map((r) => r.rel);
}

// A name as said: its words, without "dot" or "slash" ("invoice dot txt" is invoice.txt).
export const spokenKey = (s) => tokens(s).filter((t) => !['dot', 'точка', 'slash', 'слеш'].includes(t)).join(' ');

// A spoken basename must identify one file across the entire project. A spoken path can disambiguate it.
export function requestedProjectFiles(index, requests, passage) {
  const spoken = spokenKey;
  const quote = ' ' + spoken(passage) + ' ';
  const exact = new Set();
  const suggestions = new Set();
  for (const request of requests) {
    const key = spoken(request);
    if (!key || !quote.includes(' ' + key + ' ')) continue;
    const named = index.paths.filter((rel) => [rel, path.basename(rel)].some((v) => spoken(v) === key));
    const matches = named.length ? named : index.paths.filter((rel) => spoken(path.parse(rel).name) === key);
    const eligible = matches.filter((rel) => available(index, rel)).sort();
    for (const rel of eligible.slice(0, 5)) suggestions.add(rel);
    if (named.length === 1 && eligible.length === 1) exact.add(eligible[0]);
  }
  return { exact: [...exact], suggestions: [...suggestions] };
}

export function copyProjectFile(note, scope, rel, destination) {
  const root = rootOf(note);
  try {
    if (!root || identity(root) !== scope || !eligible(rel)) throw Error();
    const file = path.join(root, rel);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const st = fs.fstatSync(fd);
      if (fs.realpathSync(file) !== file || !st.isFile() || st.size > MAX_UPLOAD) throw Error();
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
    throw new HttpError(409, { error: 'voice_file_changed', message: 'A project file is no longer available here. Deselect it or add the file to the recording.' });
  }
}
