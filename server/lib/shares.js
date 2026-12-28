// Local-only handoffs. Only an explicit review of this chat can capture its current project files.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { HOME, ORBIT_HOME, CODEX_BIN, CLAUDE_BIN, run, writeJsonAtomic } from './util.js';
import { accountForSpace } from './accounts.js';
import { captureSettings, normalizeSettings } from './share-settings.js';
import { independentCodexHistory, packCodexPrefixes } from './share-codex-history.js';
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
    this.prepared = new Map();
    this.imports = new Map();
  }
  source(id) {
    const agent = this.registry.get(id);
    const file = this.registry.meta.get(id)?.transcript;
    if (!agent || !file) fail('This chat has no saved native history yet.', 404);
    return { agent, file, kind: agent.agentKind || 'claude' };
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
    const snap = repository ? await captureWorkspace(repository) : null;
    const prefixes = kind === 'codex' ? await packCodexPrefixes(history.data.subarray(0, turn.end), agent.configDir) : [];
    const settings = await captureSettings(agent);
    const token = randomUUID();
    const historical = false;
    const time = Date.now();
    // Bound the in-memory previews even when several windows repeatedly open the same large project.
    if (this.prepared.size >= 4) this.prepared.delete(this.prepared.keys().next().value);
    this.prepared.set(token, { id, turn, snap, settings, cwd: repository || agent.cwd, time, historical, links: new Map() });
    setTimeout(() => this.prepared.delete(token), 600000).unref();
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
    let history = prefix;
    if (kind === 'codex') {
      const prefixes = await packCodexPrefixes(prefix, agent.configDir);
      // Flatten first. Removing instruction records would otherwise invalidate inherited byte offsets.
      const portable = await independentCodexHistory(prefix, { prefixes }, null, agent.cwd);
      history = portable.bytes;
    }
    const handoff = { format: 'real-chat', version: item.snap ? 1 : 2, name: agent.name, historical: item.historical,
      session: { kind, settings: item.settings, turn: createHash('sha256').update(history).digest('hex'), history: history.toString('base64') }, workspace: null };
    if (item.snap) {
      handoff.workspace = packWorkspace(item.snap, selected);
    } else if (!Array.isArray(selected) || selected.length) fail('This share includes only the conversation.');
    return handoff;
  }
  async publish(token, selected, remote) {
    const item = this.prepared.get(token);
    const handoff = await this.package(token, selected);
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
      const preferences = { ...info.settings.values };
      if (info.model) preferences.model = info.model;
      if (info.kind === 'codex' && info.effort) preferences.model_reasoning_effort = info.effort;
      let localSource;
      if (info.kind === 'codex' && !handoff.session.prefixes) {
        const data = Buffer.from(handoff.session.history, 'base64');
        const meta = JSON.parse(data.subarray(0, data.indexOf(10))).payload;
        if (meta?.history_base) localSource = { file: this.registry.meta.get(meta.id)?.transcript, home: this.registry.get(meta.id)?.configDir };
      }
      id = await restoreNative(handoff.session, dir, cwd, account.configDir, localSource);
      this.registry.setFlags(id, { name: info.name, displayName: info.name, spaceSet: loc.spaceId, projectSet: loc.projectId,
        sharedPreferences: preferences, sharedAccount: account.configDir || null });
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
