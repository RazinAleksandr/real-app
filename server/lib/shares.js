// Local-only chat handoffs. Remember files when a new native turn finishes and keep old chats explicit about timing.
import fs from 'node:fs/promises';
import { watch } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { HOME, ORBIT_HOME, CODEX_BIN, CLAUDE_BIN, run, writeJsonAtomic } from './util.js';
import { accountForSpace } from './accounts.js';
import { captureSettings, normalizeSettings, installSettings } from './share-settings.js';
import { packCodexPrefixes } from './share-codex-history.js';
import { GitHandoffs, projectRemote, remoteAddress } from './share-git.js';
import { findProject, getSpace, locate, OTHER_SPACE } from './spaces.js';
import { GENERAL } from './registry.js';
import { captureWorkspace, packWorkspace, projectRepository, restoreWorkspace, fail, LIMIT } from './share-workspace.js';
import { readNative, restoreNative, nativeTurns, supportedHarness } from './share-session.js';

const keyPattern = /^[a-f0-9]{64}$/;
export class ChatShares {
  constructor(registry, { storage = path.join(ORBIT_HOME, 'chat-shares'), downloads = path.join(HOME, 'Downloads'),
    workspaces = path.join(HOME, 'Real Handoffs') } = {}) {
    Object.assign(this, { registry, storage, downloads, workspaces });
    this.git = new GitHandoffs(storage);
    this.started = Date.now();
    this.watchers = new Map();
    this.prepared = new Map();
    this.imports = new Map();
  }
  source(id) {
    const agent = this.registry.get(id);
    const file = this.registry.meta.get(id)?.transcript;
    if (!agent || !file) fail('This chat has no saved native history yet.', 404);
    return { agent, file, kind: agent.agentKind || 'claude' };
  }
  checkpoint(key) { return path.join(this.storage, 'turns', key + '.json'); }
  async saved(key) {
    try { return JSON.parse(await fs.readFile(this.checkpoint(key), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }
  observe(list) {
    const keep = new Set();
    for (const a of list) {
      if (a.archived || (Date.now() - a.lastActive > 300000 && !a.attachable && a.status !== 'working')) continue;
      const file = this.registry.meta.get(a.id)?.transcript;
      if (!file) continue;
      keep.add(a.id);
      if (this.watchers.get(a.id)?.file === file) continue;
      this.watchers.get(a.id)?.close();
      let timer, busy = false, again = false, last;
      const inspect = async () => {
        if (busy) { again = true; return; }
        busy = true;
        try {
          const kind = a.agentKind || 'claude';
          const fh = await fs.open(file);
          let tail;
          try {
            const size = (await fh.stat()).size;
            if (size > LIMIT) return;
            const len = Math.min(16384, size);
            const buf = Buffer.alloc(len);
            await fh.read(buf, 0, len, size - len);
            tail = buf.toString();
          } finally { await fh.close(); }
          if (!/task_complete|end_turn|stop_sequence|max_tokens|turn_duration/.test(tail)) return;
          const history = await readNative(file, kind);
          const turn = history.turns.at(-1);
          const at = Date.parse(turn?.at);
          if (!turn || history.active || !Number.isFinite(at) || at < this.started || Math.abs(Date.now() - at) > 5000 || turn.key === last) return;
          last = turn.key;
          if (await this.saved(turn.key)) return;
          const snap = await captureWorkspace(a.cwd, this.storage);
          snap.settings = await captureSettings(a);
          const after = await readNative(file, kind);
          if (!after.active && after.turns.at(-1)?.key === turn.key) writeJsonAtomic(this.checkpoint(turn.key), snap);
        } catch { /* Older turns and unavailable repositories can still be shared with current files. */ }
        finally { busy = false; if (again) { again = false; schedule(); } }
      };
      const schedule = () => { clearTimeout(timer); timer = setTimeout(inspect, 100); timer.unref(); };
      try {
        const watcher = watch(file, { persistent: false }, schedule);
        const close = () => { clearTimeout(timer); watcher.close(); };
        watcher.on('error', () => { close(); this.watchers.delete(a.id); });
        this.watchers.set(a.id, { file, close });
        schedule();
      } catch { /* A deleted transcript disappears on the next registry refresh. */ }
    }
    for (const [id, w] of this.watchers) if (!keep.has(id)) { w.close(); this.watchers.delete(id); }
  }
  attachmentFile(id) {
    return path.join(this.storage, 'projects', createHash('sha256').update(id).digest('hex') + '.json');
  }
  async turns(id) {
    const { file, kind, agent } = this.source(id);
    const [{ turns }, repository] = await Promise.all([readNative(file, kind), projectRepository(agent.cwd)]);
    const attached = !repository && await fs.readFile(this.attachmentFile(id), 'utf8').then(json => projectRepository(JSON.parse(json).cwd)).catch(() => null);
    return { name: agent.name, repository, attached, destination: this.git.destination(), turns: turns.map(({ key, prompt, reply, at, end }) => ({ key, prompt, reply, at, end })).reverse() };
  }
  async prepare(id, key, repository) {
    const { file, agent, kind } = this.source(id);
    const history = await readNative(file, kind);
    const turn = history.turns.find(t => t.key === key);
    if (!turn) fail('Choose a completed turn from this chat.');
    const saved = await this.saved(key);
    let snap = null;
    if (repository === undefined) {
      snap = saved;
      if (!snap && await projectRepository(agent.cwd)) snap = await captureWorkspace(agent.cwd, this.storage);
    } else if (repository !== null) {
      const own = await projectRepository(agent.cwd);
      snap = own && repository === own ? (saved || await captureWorkspace(agent.cwd, this.storage)) : await captureWorkspace(repository, this.storage);
    }
    const prefixes = kind === 'codex' ? await packCodexPrefixes(history.data.subarray(0, turn.end), agent.configDir) : [];
    const settings = saved?.settings || await captureSettings(agent);
    const historical = !!saved && snap === saved;
    const token = randomUUID();
    const now = Date.now();
    for (const [k, item] of this.prepared) if (now - item.time > 600000) this.prepared.delete(k);
    this.prepared.set(token, { id, turn, snap, settings, cwd: repository || agent.cwd, time: now, historical, links: new Map() });
    return { token, historical, name: agent.name, kind, model: turn.model, version: turn.version, head: snap?.head,
      repository: snap?.name || null, base: snap?.base, added: snap?.added || [], changed: snap?.changed || [],
      commitBytes: snap?.bundle?.size || 0, historyBytes: turn.end + prefixes.reduce((n, p) => n + Buffer.byteLength(p, 'base64'), 0), settings, changeBytes: snap ? snap.staged.size + snap.unstaged.size : 0 };
  }
  async package(token, selected) {
    const item = this.prepared.get(token);
    if (!item || Date.now() - item.time > 600000) fail('The export preview has expired. Choose the turn again.', 409);
    const { file, kind, agent } = this.source(item.id);
    const { data } = await readNative(file, kind);
    const prefix = data.subarray(0, item.turn.end);
    if (createHash('sha256').update(prefix).digest('hex') !== item.turn.key) fail('The native session changed. Choose the turn again.', 409);
    const handoff = { format: 'real-chat', version: item.snap ? 1 : 2, name: agent.name, historical: item.historical,
      session: { kind, settings: item.settings, turn: item.turn.key, history: prefix.toString('base64') }, workspace: null };
    if (kind === 'codex') {
      const prefixes = await packCodexPrefixes(prefix, agent.configDir);
      if (prefixes.length) handoff.session.prefixes = prefixes;
    }
    if (item.snap) {
      const { settings, ...workspace } = item.snap;
      handoff.workspace = await packWorkspace(workspace, this.storage, selected);
    } else if (!Array.isArray(selected) || selected.length) fail('This share includes only the conversation.');
    return handoff;
  }
  async publish(token, selected, remote) {
    const handoff = await this.package(token, selected);
    const item = this.prepared.get(token);
    const source = await projectRemote(item.cwd);
    if (handoff.workspace && source?.hint) handoff.projectRemote = source.url;
    const dest = this.git.address(remote);
    const key = JSON.stringify([dest.url, selected]);
    if (!item.links.has(key)) {
      const job = this.git.publish(handoff, dest.url, source).catch(e => { item.links.delete(key); throw e; });
      item.links.set(key, job);
    }
    const link = await item.links.get(key);
    writeJsonAtomic(this.attachmentFile(item.id), { cwd: item.snap ? item.cwd : null });
    return { link };
  }
  async openLink(link, remote) {
    const handoff = await this.git.read(link, remote);
    return { handoff, info: await this.inspect(handoff) };
  }
  async export(token, selected) {
    const handoff = await this.package(token, selected);
    await fs.mkdir(this.downloads, { recursive: true });
    const name = String(handoff.name || 'Chat').replace(/[^\p{L}\p{N}_ -]/gu, '').trim().slice(0, 60) || 'Chat';
    const dest = path.join(this.downloads, name + '-' + randomUUID().slice(0, 8) + '.realshare');
    const tmp = dest + '.partial';
    try {
      await fs.writeFile(tmp, JSON.stringify(handoff), { mode: 0o600, flag: 'wx' });
      await fs.rename(tmp, dest);
    } finally { await fs.rm(tmp, { force: true }); }
    return { path: dest };
  }
  async inspect(handoff) {
    const validWorkspace = handoff?.version === 1 ? !!handoff.workspace && typeof handoff.workspace.name === 'string' && !!handoff.workspace.name
      : handoff?.version === 2 && handoff.workspace === null;
    if (handoff?.format !== 'real-chat' || !validWorkspace || !supportedHarness(handoff.session?.kind) ||
        typeof handoff.session.history !== 'string' || !keyPattern.test(handoff.session.turn)) fail('Choose a supported .realshare file.');
    const { kind, history } = handoff.session;
    const data = Buffer.from(history, 'base64');
    if (data.length > LIMIT) fail('The native history is too large.');
    const last = nativeTurns(data, kind).turns.at(-1);
    if (!last || last.end !== data.length || last.key !== handoff.session.turn) fail('The shared history failed its integrity check.');
    const result = await run(kind === 'codex' ? CODEX_BIN : CLAUDE_BIN, ['--version'], { timeout: 5000 });
    return { name: String(handoff.name || 'Shared chat').slice(0, 128), kind, model: last.model, version: last.version,
      settings: normalizeSettings(kind, handoff.session.settings), effort: last.effort, installed: result.code === 0 ? result.stdout.trim().slice(0, 100) : null, prompt: last.prompt, reply: last.reply,
      projectRemote: handoff.workspace && remoteAddress(handoff.projectRemote)?.url || null,
      repository: handoff.workspace?.name || null, head: handoff.workspace?.head, historical: !!handoff.workspace && handoff.historical === true };
  }
  async receive(handoff, repository, requestId, destination) {
    if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) fail('Invalid import request.');
    if (this.imports.has(requestId)) return this.imports.get(requestId);
    const job = this.importOnce(handoff, repository, requestId, destination);
    this.imports.set(requestId, job);
    try { return await job; } finally { this.imports.delete(requestId); }
  }
  async importOnce(handoff, repository, requestId, destination) {
    const receipt = path.join(this.storage, 'imports', requestId + '.json');
    try { return JSON.parse(await fs.readFile(receipt, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const info = await this.inspect(handoff);
    if (!info.installed) fail('Install the shared chat’s agent on this Mac to continue.', 409);
    let placement;
    if (destination != null) {
      const { spaceId, projectId } = destination;
      const space = getSpace(spaceId);
      if (spaceId !== OTHER_SPACE && (!space || space.id !== spaceId))
        fail('Choose an available Space on this Mac.');
      if (projectId != null && (!space || findProject(space, projectId)?.id !== projectId))
        fail('Choose a project in the selected Space.');
      placement = { spaceId, projectId: projectId ?? GENERAL };
    }
    const cloneRemote = info.projectRemote && repository === info.projectRemote ? info.projectRemote : null;
    const { dir, cwd } = await restoreWorkspace(handoff.workspace, repository, this.workspaces, cloneRemote);
    let id;
    try {
      const loc = placement || locate(info.repository && !cloneRemote ? repository : cwd);
      const account = accountForSpace(loc.spaceId, info.kind);
      const args = await installSettings(info.kind, info.settings, dir, info);
      let localSource;
      if (info.kind === 'codex' && !handoff.session.prefixes) {
        const data = Buffer.from(handoff.session.history, 'base64');
        const meta = JSON.parse(data.subarray(0, data.indexOf(10))).payload;
        if (meta?.history_base) localSource = { file: this.registry.meta.get(meta.id)?.transcript, home: this.registry.get(meta.id)?.configDir };
      }
      id = await restoreNative(handoff.session, dir, cwd, account.configDir, localSource);
      this.registry.setFlags(id, { name: info.name, spaceSet: loc.spaceId, projectSet: loc.projectId,
        sharedArgs: args });
      const result = { id, cwd, kind: info.kind };
      writeJsonAtomic(receipt, result);
      await this.registry.refresh(true);
      return result;
    } catch (e) {
      if (!id) await fs.rm(dir, { recursive: true, force: true });
      throw e;
    }
  }
}
