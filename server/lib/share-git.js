// Publish immutable, encrypted chat snapshots to a separately configured Git repository.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { gzip, gunzip } from 'node:zlib';
import { HttpError, readJson, writeJsonAtomic } from './util.js';

const exec = promisify(execFile), compress = promisify(gzip), expand = promisify(gunzip);
const chunkSize = 8 * 1024 * 1024, limit = 180 * 1024 * 1024;
const week = 7 * 86400000;
const refFor = id => 'refs/heads/real-handoffs/' + id;
const identity = ['-c', 'user.name=Real Handoff', '-c', 'user.email=handoff@real.example', '-c', 'commit.gpgSign=false'];

function gitError(message) { return new HttpError(400, { error: 'chat_share_git', message }); }

// Only the configured destination is contacted. Links carry a portable hint, never a local path or credentials.
export function remoteAddress(value, local = false) {
  if (typeof value !== 'string' || value.length > 2000 || /[\x00-\x1f\x7f]/.test(value)) return null;
  if (local && path.isAbsolute(value)) return { url: path.resolve(value), hint: '' };
  const ssh = /^git@([\w.-]+):([\w./-]+)$/.exec(value);
  if (!ssh && !/^(?:ssh|https):\/\//.test(value)) return null;
  let u;
  try { u = new URL(ssh ? 'ssh://git@' + ssh[1] + '/' + ssh[2] : value); } catch { return null; }
  if (!['ssh:', 'https:'].includes(u.protocol) || u.password || u.search || u.hash ||
      u.username && !(u.protocol === 'ssh:' && u.username === 'git') || !/^[\w.-]+$/.test(u.hostname) ||
      !/^\/(?:[\w.-]+\/)+[\w.-]+\/?$/.test(u.pathname) || u.pathname.split('/').some(s => s === '.' || s === '..')) return null;
  const repo = u.pathname.replace(/\/$/, '').replace(/\.git$/, '');
  return { url: ssh ? value : u.href, hint: u.host + repo };
}

export function parseGitLink(value) {
  let u;
  try { u = new URL(value); } catch { /* reported below */ }
  const m = u && /^\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/([a-f0-9]{40}|[a-f0-9]{64})$/.exec(u.pathname);
  if (!m || u.protocol !== 'realhandoff:' || u.host !== 'open' || u.username || u.password ||
      !/^#[\w-]{43}$/.test(u.hash) || value.length > 2500) throw gitError('Paste a complete Real Git link.');
  return { id: m[1], commit: m[2], key: Buffer.from(u.hash.slice(1), 'base64url'), hint: u.searchParams.get('repo') || '' };
}

async function git(cwd, args, maxBuffer = 1024 * 1024) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_NAMESPACE']) delete env[key];
  try {
    const { stdout } = await exec('git', ['-c', 'push.followTags=false', ...args], { cwd, env, encoding: 'buffer', timeout: 90000, maxBuffer });
    return stdout;
  } catch {
    throw gitError('Git could not complete the handoff. Check the repository address, your Git access and whether the link is still available.');
  }
}
async function temporaryRepo(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'real-handoff-git-'));
  try {
    await git(dir, ['init', '-q', '--template=', '-b', 'handoff']);
    return await fn(dir);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
export async function projectRemote(cwd) {
  if (!cwd) return null;
  try { return remoteAddress((await git(cwd, ['config', '--get', 'remote.origin.url'])).toString().trim(), true); }
  catch { return null; }
}
export class GitHandoffs {
  constructor(storage) {
    this.config = path.join(storage, 'git-destination.json');
    this.sent = path.join(storage, 'published');
  }
  destination() { return readJson(this.config, {}).remote || ''; }
  address(value) {
    const valueOrDefault = value?.trim() || this.destination();
    const dest = remoteAddress(valueOrDefault, true);
    if (!dest) throw gitError('Enter the HTTPS or SSH clone URL of your private handoff repository.');
    return dest;
  }
  async publish(handoff, value, sourceRemote) {
    const dest = this.address(value);
    if (sourceRemote && (dest.url === sourceRemote.url || dest.hint && dest.hint === sourceRemote.hint))
      throw gitError('Use a separate private handoff repository. This address belongs to the project.');
    const body = Buffer.from(JSON.stringify(handoff));
    if (body.length > limit) throw gitError('This handoff exceeds the transfer limit.');
    const id = randomUUID(), key = randomBytes(32), iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([iv, cipher.update(await compress(body)), cipher.final(), cipher.getAuthTag()]);
    const commit = await temporaryRepo(async dir => {
      const head = await git(dir, ['ls-remote', '--symref', '--', dest.url, 'HEAD']);
      if (!head.toString().startsWith('ref: refs/heads/')) throw gitError('Initialize your private handoff repository with a default branch and README first.');
      for (let offset = 0; offset < encrypted.length; offset += chunkSize) {
        const part = 'part-' + String(offset / chunkSize).padStart(3, '0');
        await fs.writeFile(path.join(dir, part), encrypted.subarray(offset, offset + chunkSize));
      }
      await git(dir, ['add', '--', 'part-*']);
      await git(dir, [...identity, 'commit', '-qm', 'Real chat handoff [skip ci]']);
      const oid = (await git(dir, ['rev-parse', 'HEAD'])).toString().trim();
      // Record before the network operation so cleanup can recover from a lost push response.
      writeJsonAtomic(path.join(this.sent, id + '.json'), { remote: dest.url, commit: oid, expires: Date.now() + week });
      await git(dir, ['push', '--force-with-lease=' + refFor(id) + ':', '--', dest.url, 'HEAD:' + refFor(id)]);
      return oid;
    });
    writeJsonAtomic(this.config, { remote: dest.url });
    const link = new URL('realhandoff://open/' + id + '/' + commit);
    if (dest.hint) link.searchParams.set('repo', dest.hint);
    link.hash = key.toString('base64url');
    return link.href;
  }
  async read(link, value) {
    const { id, commit, key, hint } = parseGitLink(link);
    const dest = this.address(value);
    if (hint !== dest.hint) throw gitError('Choose the handoff repository shown in the link.');
    const handoff = await temporaryRepo(async dir => {
      await git(dir, ['fetch', '--depth=1', '--no-tags', '--no-recurse-submodules', '--', dest.url, refFor(id)]);
      if ((await git(dir, ['rev-parse', 'FETCH_HEAD'])).toString().trim() !== commit) throw gitError('The handoff branch has changed.');
      const rows = (await git(dir, ['ls-tree', '-l', commit])).toString().trimEnd().split('\n');
      let total = 0;
      const parts = [];
      for (const [index, row] of rows.entries()) {
        const m = /^100644 blob ([0-9a-f]+)\s+(\d+)\t(part-\d{3})$/.exec(row);
        if (!m || m[3] !== 'part-' + String(index).padStart(3, '0') || +m[2] > chunkSize || (total += +m[2]) > limit + 1048576)
          throw gitError('This repository entry is not a supported Real handoff.');
        parts.push(await git(dir, ['cat-file', 'blob', m[1]], chunkSize + 1));
      }
      const bytes = Buffer.concat(parts);
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        decipher.setAuthTag(bytes.subarray(-16));
        const packed = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
        return JSON.parse(await expand(packed, { maxOutputLength: limit }));
      } catch { throw gitError('Could not read the shared chat. Copy the complete link again.'); }
    });
    writeJsonAtomic(this.config, { remote: dest.url });
    return handoff;
  }
  async cleanup() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const files = await fs.readdir(this.sent).catch(() => []);
      for (const file of files) {
        const id = file.slice(0, -5), receipt = readJson(path.join(this.sent, file), null);
        if (!/^[a-f0-9-]{36}\.json$/.test(file) || !receipt || receipt.expires > Date.now()) continue;
        try {
          await temporaryRepo(async dir => {
            const ref = refFor(id);
            const found = (await git(dir, ['ls-remote', '--refs', '--', receipt.remote, ref])).toString().split(/\s/)[0];
            if (found === receipt.commit) await git(dir, ['push', '--force-with-lease=' + ref + ':' + found, '--', receipt.remote, ':' + ref]);
          });
          await fs.unlink(path.join(this.sent, file));
        } catch { /* Retry when the publishing Mac can reach its handoff repository. */ }
      }
    } finally { this.cleaning = false; }
  }
}
