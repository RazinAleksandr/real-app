// A Git checkpoint for a shared chat. All bundle and snapshot data stays on this Mac until export.
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HttpError, isUnder } from './util.js';

const exec = promisify(execFile);
export const LIMIT = 64 * 1024 * 1024;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const digest = b => createHash('sha256').update(b).digest('hex');
const diffArgs = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--full-index', '--binary', '--src-prefix=a/', '--dst-prefix=b/'];
export function fail(message, status = 400) { throw new HttpError(status, { error: 'chat_share', message }); }
async function git(cwd, args) {
  try {
    const { stdout } = await exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'color.ui=false', ...args], {
      cwd, encoding: 'buffer', maxBuffer: LIMIT, timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    });
    return stdout;
  } catch (e) {
    fail(String(e.stderr || e.message).trim().slice(0, 360) || 'Git could not restore the shared workspace.', 409);
  }
}
const value = async (cwd, ...args) => (await git(cwd, args)).toString().trim();
const names = b => b.toString().split('\0').filter(Boolean);
function relative(name) {
  return typeof name === 'string' && !name.includes('\0') && !name.includes('\\') && name.split('/').every(part =>
    part && part !== '.' && part !== '..' && !/^\.git(?:\s*\.*)?$/i.test(part) && !part.includes(':'));
}
async function fileAt(root, name) {
  if (!relative(name)) fail('Invalid file path in the handoff.');
  const file = path.join(root, name);
  if (!isUnder(await fs.realpath(path.dirname(file)), root)) fail('A file points outside the working copy.');
  return file;
}
async function trackedFile(root, name) {
  const file = path.join(root, name);
  try {
    await fileAt(root, name);
    const st = await fs.lstat(file);
    if (st.isSymbolicLink()) return 'link:' + digest(await fs.readlink(file, { encoding: 'buffer' }));
    if (!st.isFile() || st.size > LIMIT) fail('A changed file exceeds the supported size or type.');
    const fh = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { return (st.mode & 0o111 ? 'x:' : 'f:') + digest(await fh.readFile()); }
    finally { await fh.close(); }
  } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
}
async function commonBase(root, head) {
  const containing = await value(root, 'for-each-ref', '--count=1', '--format=%(refname)', '--contains', head, 'refs/remotes');
  if (containing) return head;
  const refs = (await value(root, 'for-each-ref', '--format=%(refname)', 'refs/remotes')).split('\n').filter(Boolean);
  for (const ref of refs) {
    try { return await value(root, 'merge-base', head, ref); } catch { /* unrelated history */ }
  }
  // With no remote, the recipient supplies a clone sharing at least the initial commit.
  return (await value(root, 'rev-list', '--first-parent', '--max-parents=0', head)).split('\n')[0];
}
function blobName(hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) fail('Invalid checkpoint file.');
  return hash;
}
export async function projectRepository(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null;
  try {
    const root = await fs.realpath(await value(cwd, 'rev-parse', '--show-toplevel'));
    if (root === os.homedir() || root === path.parse(root).root) return null;
    await value(root, 'rev-parse', '--verify', 'HEAD^{commit}');
    return root;
  } catch { return null; }
}
export async function captureWorkspace(cwd, storage) {
  const root = await projectRepository(cwd);
  if (!root) fail('Choose a Git repository with a commit, or turn off Include project files.');
  const head = await value(root, 'rev-parse', '--verify', 'HEAD^{commit}');
  if ((await git(root, ['ls-files', '-u'])).length) fail('Resolve the merge conflicts before taking a checkpoint.');
  const base = await commonBase(root, head);
  const blobs = path.join(storage, 'blobs');
  await fs.mkdir(blobs, { recursive: true, mode: 0o700 });
  let bytes = 0;
  async function store(buf) {
    bytes += buf.length;
    if (bytes > LIMIT) fail('This checkpoint exceeds 64 MiB.');
    const hash = digest(buf);
    const target = path.join(blobs, hash);
    try { await fs.access(target); }
    catch {
      const tmp = target + '.' + randomUUID();
      await fs.writeFile(tmp, buf, { mode: 0o600 });
      await fs.rename(tmp, target);
    }
    return { hash, size: buf.length };
  }
  const indexHash = digest(await git(root, ['ls-files', '--stage', '-z']));
  const staged = await store(await git(root, [...diffArgs, '--cached', head, '--']));
  const unstaged = await store(await git(root, [...diffArgs, '--']));
  const changed = [...new Set([...names(await git(root, ['diff', '--cached', '--name-only', '-z', head, '--'])), ...names(await git(root, ['diff', '--name-only', '-z', '--']))])];
  // Git's submodule patches do not capture another repository's working files.
  const submodules = names(await git(root, ['ls-files', '--stage', '-z'])).filter(row => row.startsWith('160000 ')).map(row => row.slice(row.indexOf('\t') + 1));
  if (submodules.length) fail('This repository uses submodules. Nested repositories need a separate handoff.');
  const tracked = [];
  for (const name of changed) tracked.push({ name, content: await trackedFile(root, name) });
  const added = [];
  for (const name of names(await git(root, ['ls-files', '--others', '--exclude-standard', '-z']))) {
    if (!relative(name)) fail('A new file has an unsupported path.');
    const file = await fileAt(root, name);
    const st = await fs.lstat(file);
    if (!st.isFile() || st.size > LIMIT - bytes) { added.push({ name, unavailable: true }); continue; }
    const fh = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { added.push({ name, executable: !!(st.mode & 0o111), ...await store(await fh.readFile()) }); }
    finally { await fh.close(); }
  }
  let bundle = null;
  if (base !== head) {
    const tmp = path.join(storage, randomUUID() + '.bundle');
    try {
      await git(root, ['bundle', 'create', tmp, 'HEAD', '^' + base]);
      if ((await fs.stat(tmp)).size > LIMIT - bytes) fail('The unpublished commits exceed the handoff size limit.');
      bundle = await store(await fs.readFile(tmp));
    } finally { await fs.rm(tmp, { force: true }); }
  }
  if (await value(root, 'rev-parse', 'HEAD') !== head) fail('The repository changed while taking its checkpoint. Try again.', 409);
  return { indexHash, tracked, name: path.basename(root), subdir: path.relative(root, await fs.realpath(cwd)), base, head, staged, unstaged, added, changed, bundle };
}
export async function packWorkspace(snap, storage, selected) {
  if (!Array.isArray(selected) || selected.some(n => !snap.added.some(f => f.name === n && !f.unavailable))) fail('Choose files from the checkpoint.');
  const added = snap.added.filter(f => selected.includes(f.name));
  const blobs = Object.create(null);
  for (const f of [snap.staged, snap.unstaged, snap.bundle, ...added].filter(Boolean)) {
    if (!blobs[f.hash]) blobs[f.hash] = (await fs.readFile(path.join(storage, 'blobs', blobName(f.hash)))).toString('base64');
  }
  return { ...snap, added, blobs };
}
export async function restoreWorkspace(w, repository, workspaces, cloneRemote = null) {
  if (w === null) {
    await fs.mkdir(workspaces, { recursive: true, mode: 0o700 });
    const dir = await fs.mkdtemp(path.join(await fs.realpath(workspaces), 'chat-'));
    const cwd = path.join(dir, 'work');
    try { await fs.mkdir(cwd, { mode: 0o700 }); }
    catch (e) { await fs.rm(dir, { recursive: true, force: true }); throw e; }
    return { dir, cwd };
  }
  if (!w || !oid.test(w.head) || !oid.test(w.base) || !Array.isArray(w.added) ||
      typeof repository !== 'string' || (!cloneRemote && !path.isAbsolute(repository)) || w.subdir && !relative(w.subdir)) fail('Choose a local clone of the shared repository.');
  const repo = cloneRemote || await fs.realpath(await value(repository, 'rev-parse', '--show-toplevel'));
  if (repo === os.homedir() || repo === path.parse(repo).root) fail('Choose the project repository.');
  let bytes = 0;
  function unpack(f) {
    const hash = blobName(f?.hash);
    const data = w.blobs?.[hash];
    if (typeof data !== 'string') fail('The handoff is missing file data.');
    const b = Buffer.from(data, 'base64');
    bytes += b.length;
    if (bytes > LIMIT || digest(b) !== hash || f.size !== b.length) fail('The handoff failed its file integrity check.');
    return b;
  }
  await fs.mkdir(workspaces, { recursive: true, mode: 0o700 });
  const dir = await fs.mkdtemp(path.join(await fs.realpath(workspaces), 'chat-'));
  const checkout = path.join(dir, 'work');
  try {
    // A private clone has its own index, hooks and refs. Fetch only from the recipient's chosen origin.
    await git(dir, ['clone', '--no-checkout', '--no-recurse-submodules', '--', repo, checkout]);
    const remote = cloneRemote || await value(repo, 'config', '--get', 'remote.origin.url').catch(() => '');
    if (remote && !cloneRemote) await git(checkout, ['remote', 'set-url', 'origin', remote]);
    try { await git(checkout, ['cat-file', '-e', w.base + '^{commit}']); }
    catch {
      if (!remote) fail('The selected clone does not contain the shared base revision.');
      await git(checkout, ['fetch', '--no-tags', 'origin', w.base]);
    }
    if (w.bundle) {
      const bundle = path.join(dir, 'commits.bundle');
      await fs.writeFile(bundle, unpack(w.bundle), { mode: 0o600 });
      await git(checkout, ['bundle', 'verify', bundle]);
      if ((await value(checkout, 'bundle', 'list-heads', bundle)) !== w.head + ' HEAD') fail('Unexpected commits in the shared bundle.');
      await git(checkout, ['-c', 'fetch.fsckObjects=true', 'fetch', '--no-tags', bundle, 'HEAD']);
      await fs.unlink(bundle);
    } else if (w.base !== w.head) fail('The local commits are missing from the handoff.');
    await git(checkout, ['merge-base', '--is-ancestor', w.base, w.head]);
    await git(checkout, ['checkout', '--detach', w.head]);
    for (const [f, flags] of [[w.staged, ['--index']], [w.unstaged, []]]) {
      const data = unpack(f);
      if (!data.length) continue;
      const patch = path.join(dir, 'changes.patch');
      await fs.writeFile(patch, data, { mode: 0o600 });
      await git(checkout, ['apply', '--binary', '--whitespace=nowarn', ...flags, '--', patch]);
      await fs.unlink(patch);
    }
    if (digest(await git(checkout, ['ls-files', '--stage', '-z'])) !== w.indexHash) fail('The restored Git index differs from the checkpoint.');
    if (!Array.isArray(w.tracked)) fail('The checkpoint is missing its file manifest.');
    for (const entry of w.tracked) {
      if (!relative(entry.name) || await trackedFile(checkout, entry.name) !== entry.content) fail('A restored file differs from the checkpoint.');
    }
    for (const f of w.added) {
      if (!relative(f?.name)) fail('Invalid shared file name.');
      let parent = checkout;
      for (const part of f.name.split('/').slice(0, -1)) {
        parent = path.join(parent, part);
        try { await fs.mkdir(parent); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        if (!(await fs.lstat(parent)).isDirectory()) fail('Invalid shared file directory.');
      }
      const file = await fileAt(checkout, f.name);
      await fs.writeFile(file, unpack(f), { flag: 'wx', mode: f.executable ? 0o755 : 0o644 });
    }
    const cwd = await fs.realpath(path.join(checkout, w.subdir || ''));
    if (!isUnder(cwd, checkout)) fail('The chat folder points outside the shared repository.');
    return { dir, cwd };
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true });
    throw e;
  }
}
