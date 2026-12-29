// Write-path actions on agents: create, resume, stop, send, patch, trust.
// Claude Code uses its background service. The other agents share Real's terminal lifecycle.
import fs from 'node:fs';
import path from 'node:path';
import { sharedCodexOptions, sharedLaunchArgs } from './share-settings.js';
import { claudeByHand, createBackground, forkBackground, jobActivity, jobArgs, removeSession, resumeBackground, stopSession } from './claude.js';
import { findProject, getSpace, loadSpaces, locate, OTHER_SPACE, spaceBrief } from './spaces.js';
import { AGENT_TITLES, SHARED_KINDS, accountDirs, agentChoices, getAccount, requireSignedIn } from './accounts.js';
import { claudeProcess, codexHolder, endProcess } from './takeover.js';
import { codexRuntime } from './codex.js';
import { defaultMode, modeArgs, pickMode, startArgs } from './permissions.js';
import { antigravityRuntime } from './antigravity.js';
import { orbitElsewhere, orbitRuntime } from './orbit-agent.js';
import { qwenElsewhere, qwenRuntime } from './qwen.js';
import { kimiElsewhere, kimiRuntime } from './kimi.js';
import { opencodeRuntime } from './opencode.js';
import { ownsCodexBackend, acquireBackend, requireCodexVersion } from './codex-protocol.js';
import { isSharedCodexBackend } from './takeover.js';
import { closeSenderFor, sendText, spawnPty, waitQuiet } from './pty.js';
import { trustPromptChoice } from './trust-prompt.js';
import { GENERAL } from './registry.js';
import { readMessages } from './chat.js';
import { deliverToTerminal, terminalClients } from './deliver.js';
import { hasCtx } from './host.js';
import { NOT_ARCHIVED, archivedFlags } from './tidy.js';
import { CLAUDE_BIN, CLAUDE_DIR, CLI_COMMAND, CODEX_DIR, CTX_BIN, HOME, HttpError, claudeEnv, isUnder, readJson, realPath, run, sleep, stripAnsi } from './util.js';

export function terminalRuntime(kind) {
  return { codex: codexRuntime, antigravity: antigravityRuntime, qwen: qwenRuntime, kimi: kimiRuntime, opencode: opencodeRuntime, orbit: orbitRuntime }[kind] || null;
}

// Claude stores transcripts under the account's projects folder.
export function transcriptPath(a) {
  if (!a.cwd) return null;
  return path.join(a.configDir || CLAUDE_DIR, 'projects', a.cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${a.id}.jsonl`);
}

// A branch keeps the source's logical location. Names, pins and other choices belong to individual chats.
export function branchFlags(a, branchedAt = Date.now()) {
  return {
    branchOf: a.id,
    branchedAt,
    projectSet: a.projectSource === 'manual' || a.projectSource === 'inferred' ? a.projectId || GENERAL : undefined,
    spaceSet: a.spaceSource === 'manual' ? a.spaceId : undefined,
  };
}

export class Agents {
  constructor({ registry, config }) {
    this.registry = registry;
    this.config = config;
    this.resuming = new Map(); // sessionId -> Promise
  }

  launchArgs(a, localArgs) {
    return sharedLaunchArgs(a.agentKind || 'claude', this.registry.state?.agents?.[a.id], localArgs);
  }

  require(id) {
    const a = this.registry.get(id);
    if (!a) throw new HttpError(404, { error: 'not_found', message: `unknown agent ${id}` });
    return a;
  }

  checkName(name, spaceId, exceptId) {
    const clash = this.registry.list({ space: spaceId, all: true }).find(a => a.id !== exceptId && a.name === name && !a.archived);
    if (clash) throw new HttpError(409, { error: 'name_taken', message: `A chat named “${name}” already exists in this Space.`, id: clash.id });
  }

  // The permissions a chat was made with (permissions.js), or undefined: made elsewhere, or before Real had the choice.
  madeWith(id) {
    return this.registry.state.agents[id]?.permissions;
  }

  // The arguments of a Claude chat no job knows (its options are gone, or it ran in another terminal). Claude restores
  // the mode it was in from its transcript, except for Full Access, which has to be asked for at each start.
  transcriptArgs(a) {
    const mode = this.madeWith(a.id) || defaultMode(this.config, 'claude');
    return this.config.claudeArgs || (mode === 'full' ? modeArgs('claude', 'full') : []);
  }

  // `permissions`: "ask", "auto" or "full"; by default as the settings say (permissions.js).
  // `account`: the id of the account to run on (GET /api/accounts); by default the Space's. `runIn`: "checkout" (one
  // of the project's copies, `checkout` its path; the default for a project in Git: its main copy), "project" (its
  // folder) or "root" (the Space root; the chat still belongs to the project).
  async create({ spaceId, projectId = null, name, prompt, parent, from, runIn, checkout, agentKind = 'claude', account = null, persistEmpty = false, permissions = null }) {
    if (agentKind !== 'claude' && !terminalRuntime(agentKind)) throw new HttpError(400, { error: 'bad_agent', message: `Choose ${agentChoices()}.` });
    const space = getSpace(spaceId);
    if (!space || space.id === OTHER_SPACE) throw new HttpError(400, { error: 'bad_space', message: `unknown Space ${spaceId}` });
    // No name: the agent names the chat (Claude from its first message, Codex its thread name or first message).
    name = String(name || '').trim();
    if (!name && persistEmpty) throw new HttpError(400, { error: 'bad_name', message: 'A chat kept without a first message needs a name.' });
    let cwd = space.root;
    let project = null;
    if (projectId) {
      project = findProject(space, projectId);
      if (!project || !project.path || !fs.existsSync(project.path)) {
        throw new HttpError(400, { error: 'bad_project', message: `unknown project ${projectId} in ${space.id}` });
      }
      if (!runIn && project.checkouts?.length) (runIn = 'checkout'), (checkout = project.checkouts[0].path);
      if (runIn === 'checkout') {
        const copy = project.checkouts?.find((c) => c.path === checkout);
        if (!copy) throw new HttpError(400, { error: 'bad_checkout', message: `${checkout || 'That folder'} is not a copy of ${project.title}. Pick one in Run in.` });
        cwd = copy.path;
      } else if (runIn !== 'root') cwd = project.path;
    }
    if (runIn && runIn !== 'root' && runIn !== 'project' && runIn !== 'checkout') throw new HttpError(400, { error: 'bad_run_in', message: 'runIn must be "checkout", "project" or "root"' });
    if (!cwd || !fs.existsSync(cwd)) throw new HttpError(400, { error: 'bad_root', message: `Space root ${cwd} does not exist` });
    if (name) this.checkName(name, space.id);

    let acc = null;
    if (SHARED_KINDS.has(agentKind) && account && account !== agentKind) throw new HttpError(400, { error: 'bad_account', message: `${AGENT_TITLES[agentKind]} uses its one sign-in on this computer.` });
    if (account && !SHARED_KINDS.has(agentKind)) {
      acc = getAccount(account);
      if (!acc || acc.agent !== agentKind) throw new HttpError(400, { error: 'bad_account', message: `No ${agentKind === 'codex' ? 'Codex' : 'Claude'} account "${account}". Pick one in the New chat form.` });
    }
    const mode = pickMode(this.config, agentKind, permissions);
    let parentId = null;
    if (!parent && from) parentId = this.registry.resolve(from).agent?.id || null;
    if (parent) {
      const r = this.registry.resolve(parent);
      if (!r.agent) throw new HttpError(400, { error: 'bad_parent', message: `parent ${parent} ${r.matches.length ? 'is ambiguous' : 'not found'}` });
      parentId = r.agent.id;
    }
    if (terminalRuntime(agentKind)) {
      let r;
      if (agentKind === 'antigravity') {
        r = await antigravityRuntime.start({ cwd, prompt: String(prompt ?? ''), args: modeArgs(agentKind, mode) });
      } else if (agentKind === 'qwen' || agentKind === 'kimi' || agentKind === 'opencode' || agentKind === 'orbit') {
        r = await terminalRuntime(agentKind).start({ cwd, prompt: String(prompt ?? ''), args: modeArgs(agentKind, mode) });
      } else {
        const home = acc ? acc.configDir : space.codexHome;
        await requireSignedIn(home, 'codex');
        const args = withCodexBrief(startArgs(this.config, 'codex', mode), chatBrief(space, project), home);
        r = persistEmpty || String(prompt ?? '').trim()
          ? await codexRuntime.create({ cwd, home, args, name, prompt: String(prompt ?? '') })
          : await codexRuntime.createEmpty({ cwd, home, args });
      }
      this.registry.setFlags(r.id, {
        name: name || undefined,
        permissions: mode || undefined,
        parent: parentId || undefined,
        projectSet: project ? (runIn === 'root' ? project.id : undefined) : GENERAL, // made in General: stays there, no guess
      });
      await this.registry.refresh(true);
      if (String(prompt ?? '').trim()) this.registry.addLink(parentId, r.id, undefined, { text: prompt, starts: true });
      return this.require(r.id);
    }
    // New chats run on the Space's Claude account, or the one picked in the form.
    const configDir = acc ? acc.configDir : space.claudeConfigDir;
    await requireSignedIn(configDir);
    const launch = (args) => createBackground({ cwd, name: name || undefined, args, prompt: prompt || undefined, configDir });
    const entry = await withInstructions(project, cwd, withClaudeBrief(startArgs(this.config, 'claude', mode), chatBrief(space, project)), launch);
    this.registry.setFlags(entry.sessionId, {
      permissions: mode || undefined,
      parent: parentId || undefined,
      projectSet: project ? (runIn === 'root' ? project.id : undefined) : GENERAL, // made in General: stays there, no guess
    });
    await this.registry.refresh(true);
    if (String(prompt ?? '').trim()) this.registry.addLink(parentId, entry.sessionId, undefined, { text: prompt, starts: true });
    return this.require(entry.sessionId);
  }

  // Branch…: a new chat with this one's conversation so far, in the same folder, Space and project, on the same
  // account; this one goes on as it was. Claude: `--fork-session` (a new session and a new job); Codex: its fork. No
  // name: the agent's (both keep the first chat's name).
  async branch(id, { name } = {}) {
    const a = this.require(id);
    if (a.agentKind !== 'claude' && a.agentKind !== 'codex') throw new HttpError(400, { error: 'not_supported', message: `Real cannot branch a ${AGENT_TITLES[a.agentKind]} chat.` });
    name = String(name ?? '').trim();
    if (name) this.checkName(name, a.spaceId);
    const file = this.registry.meta.get(a.id)?.transcript;
    if (!file || !fs.existsSync(file)) {
      throw new HttpError(409, { error: 'nothing_to_branch', message: `${a.name} has no messages yet. Send one first, then branch it.` });
    }
    if (!a.cwd || !fs.existsSync(a.cwd)) throw new HttpError(400, { error: 'bad_root', message: `${a.name}'s folder ${a.cwd || ''} no longer exists.` });
    // Every line the copy has is older than this and every message it gets is newer: the chat view's branch mark.
    const flags = { ...branchFlags(a), permissions: this.madeWith(a.id) };
    const parentFlags = this.registry.state?.agents?.[a.id];
    if (parentFlags?.sharedPreferences || parentFlags?.sharedArgs) {
      flags.sharedPreferences = parentFlags.sharedPreferences || {};
      flags.sharedAccount = a.configDir || null;
    }
    if (a.agentKind === 'codex') {
      await requireSignedIn(a.configDir, 'codex');
      const r = await codexRuntime.fork({ id: a.id, cwd: a.cwd, home: a.configDir, shared: sharedCodexOptions(this.registry.state?.agents?.[a.id]), args: this.launchArgs(a, withCodexBrief(this.config.codexArgs || [], briefFor(a), a.configDir)), name: name || undefined });
      this.registry.setFlags(r.id, { ...flags, name: name || undefined });
      await this.registry.refresh(true);
      return this.require(r.id);
    }
    const known = this.registry.meta.get(a.id)?.kind === 'background';
    const configDir = known || this.registry.state?.agents?.[a.id]?.sharedPreferences ? a.configDir : (getSpace(a.spaceId)?.claudeConfigDir || null);
    await requireSignedIn(configDir);
    const args = withClaudeBrief((a.job && jobArgs(a.job, configDir)) || this.transcriptArgs(a), briefFor(a));
    const entry = await forkBackground({ sessionId: a.id, cwd: a.cwd, name: name || undefined, args: this.launchArgs(a, args), configDir });
    this.registry.setFlags(entry.sessionId, flags);
    await this.registry.refresh(true);
    return this.require(entry.sessionId);
  }

  // Bring a non-running agent back as a background session (no-op if it already runs). `free`: the user confirmed
  // that a job holding its id (see freeJob) may be restarted.
  async resume(id, { free = false } = {}) {
    const a = this.require(id);
    if (a.attachable) return a;
    if (a.status === 'live_elsewhere') {
      throw new HttpError(409, { error: 'live_elsewhere', message: `${a.name} is running interactively in another terminal` });
    }
    if (this.resuming.has(a.id)) return this.resuming.get(a.id);
    if (a.agentKind === 'codex') return this.resumeCodex(a);
    const job = (async () => {
      if (a.agentKind === 'antigravity') {
        await antigravityRuntime.start({ id: a.id, cwd: a.cwd, startedAt: this.registry.state.agents[a.id]?.antigravity?.startedAt, args: modeArgs(a.agentKind, this.madeWith(a.id)) });
        await this.registry.refresh(true);
        return this.require(a.id);
      }
      if (a.agentKind === 'qwen' || a.agentKind === 'kimi' || a.agentKind === 'opencode' || a.agentKind === 'orbit') {
        await terminalRuntime(a.agentKind).start({ id: a.id, cwd: a.cwd, args: modeArgs(a.agentKind, this.madeWith(a.id)) });
        await this.registry.refresh(true);
        return this.require(a.id);
      }
      const cwd = a.cwd && fs.existsSync(a.cwd) ? a.cwd : HOME;
      const known = this.registry.meta.get(a.id)?.kind === 'background';
      // A session a background service knows is resumed there (elsewhere it would start a copy); a chat from history
      // resumes on its Space's current account.
      const configDir = known || this.registry.state?.agents?.[a.id]?.sharedPreferences ? a.configDir : (getSpace(a.spaceId)?.claudeConfigDir || null);
      await requireSignedIn(configDir);
      if (known && this.registry.state?.agents?.[a.id]?.sharedArgs && !this.registry.state.agents[a.id].sharedPreferences) {
        throw new HttpError(409, { error: 'share_reimport', message: 'Open the share again to continue with the updated permissions.' });
      }
      const held = this.registry.heldBy(a);
      if (held) {
        const other = held.agent?.name || held.job;
        if (!free) {
          throw new HttpError(409, {
            error: 'job_taken', other: held.agent?.id || null, running: !!held.agent?.attachable,
            message: `${a.name}'s background job now runs ${other} (after /branch or /clear in it), so ${a.name} cannot start under its own id. Resume it to give each its own background session: Real restarts ${other} and removes the job they share; both conversations stay.`,
          });
        }
        return this.freeJob(a, held, cwd);
      }
      const project = a.projectId ? findProject(getSpace(a.spaceId), a.projectId) : null;
      // A known session keeps the options it started with; a chat from history starts with them now.
      await withInstructions(known ? null : project, cwd, withClaudeBrief(this.transcriptArgs(a), briefFor(a)),
        (args) => resumeBackground({ sessionId: a.id, cwd, name: a.name, args: this.launchArgs(a, args), known, configDir }));
      await this.registry.refresh(true);
      return this.require(a.id);
    })().finally(() => this.resuming.delete(a.id));
    this.resuming.set(a.id, job);
    return job;
  }

  // After /branch (or /clear) in a background job, the job keeps this chat's id and runs the other session; waking it
  // always continues that one, and `claude --resume <id> --bg` only starts a copy. The id is freed by removing the job
  // (`claude rm`: its conversations stay, its job folder goes): then this chat starts under its own id, and the other
  // one, if it was running, under its own. Both with the job's options and their own names.
  async freeJob(a, held, cwd) {
    const { job, configDir } = held;
    const other = held.agent;
    const args = jobArgs(job, configDir) || this.transcriptArgs(a);
    const wasRunning = !!other?.attachable;
    if (wasRunning) {
      this.registry.closeRequests(other.id);
      closeSenderFor(other.id);
      await stopSession(job, other.pid, configDir);
    }
    const rm = await removeSession(job, configDir);
    if (!rm.ok) {
      await this.registry.refresh(true);
      throw new HttpError(409, { error: 'job_not_removed', message: `Claude did not remove job ${job}${wasRunning ? ` (${other.name} is stopped now)` : ''}: ${rm.output.split('\n')[0] || 'no reason given'}` });
    }
    await resumeBackground({ sessionId: a.id, cwd, name: a.name, args: this.launchArgs(a, withClaudeBrief(args, briefFor(a))), known: false, configDir });
    if (wasRunning) {
      const otherCwd = other.cwd && fs.existsSync(other.cwd) ? other.cwd : HOME;
      await resumeBackground({ sessionId: other.id, cwd: otherCwd, name: other.name, args: this.launchArgs(other, withClaudeBrief(args, briefFor(other))), known: false, configDir })
        .catch((e) => console.error(`[orbit] ${other.name} did not start again: ${e.message}`));
    }
    await this.registry.refresh(true);
    return this.require(a.id);
  }

  // `codex resume` in a PTY of Real's, under the account whose sessions folder has the rollout. A prompt is sent as
  // Codex starts. A Codex that still has it open in another terminal (even idle) is not started twice: 409, and the UI
  // offers Move here.
  resumeCodex(a, prompt) {
    if (this.resuming.has(a.id)) return this.resuming.get(a.id);
    const job = (async () => {
      const elsewhere = await this.externalProcess(a);
      if (elsewhere) {
        throw new HttpError(409, { error: 'live_elsewhere', pid: elsewhere, message: `${a.name} is open in another terminal (pid ${elsewhere})` });
      }
      const cwd = a.cwd && fs.existsSync(a.cwd) ? a.cwd : HOME;
      await requireSignedIn(a.configDir, 'codex');
      await codexRuntime.resume({ id: a.id, cwd, home: a.configDir, shared: sharedCodexOptions(this.registry.state?.agents?.[a.id]), args: this.launchArgs(a, withCodexBrief(this.config.codexArgs || [], briefFor(a), a.configDir)), prompt });
      await this.registry.refresh(true);
      return this.require(a.id);
    })().finally(() => this.resuming.delete(a.id));
    this.resuming.set(a.id, job);
    return job;
  }

  // The process that runs this chat in another terminal, or null. Claude: its interactive session file; Codex: whoever
  // holds its rollout file open, unless Real runs it itself.
  async externalProcess(a) {
    if (a.agentKind === 'antigravity' || a.agentKind === 'opencode') return null;
    if (a.agentKind === 'qwen') return qwenRuntime.get(a.id) ? null : qwenElsewhere().get(a.id) || null;
    if (a.agentKind === 'orbit') return orbitRuntime.get(a.id) ? null : orbitElsewhere().get(a.id) || null;
    if (a.agentKind === 'kimi') return kimiRuntime.get(a.id) ? null : kimiElsewhere().get(a.id) || null;
    if (a.agentKind === 'codex') {
      if (codexRuntime.get(a.id)?.alive) return null;
      return codexHolder(this.registry.meta.get(a.id)?.transcript, ownsCodexBackend);
    }
    return claudeProcess(a.id, accountDirs());
  }

  // Move here: end the chat in the terminal it runs in, then continue it in Real (same session id). The user confirmed
  // in the UI that anything typed there and not sent is lost.
  async takeOver(id) {
    const a = this.require(id);
    if (a.attachable) return a; // already Real's
    // Cancelling an update must leave the other terminal running.
    if (a.agentKind === 'codex') await requireCodexVersion();
    const pid = await this.externalProcess(a);
    if (!pid && a.status === 'live_elsewhere' && a.agentKind !== 'codex') {
      throw new HttpError(409, { error: 'not_found', message: `Real could not find the process of ${a.name}. Close it in its terminal, then open it here.` });
    }
    // Real keeps the chat from now on: one typed prompt (a chat started with a task, working on its own) would otherwise
    // hide it once its process ends, and there would be nothing to continue.
    this.registry.setFlags(a.id, { movedHere: true });
    this.registry.closeRequests(a.id);
    if (pid) {
      if (a.agentKind === 'codex' && await isSharedCodexBackend(pid)) throw new HttpError(409, { error: 'shared_codex_backend', message: 'This Codex backend serves other chats. Close this chat in its original terminal, then open it here.' });
      const r = await endProcess(pid);
      if (!r.ok) throw new HttpError(409, { error: 'still_running', pid, message: `${a.name} did not stop in its terminal (pid ${pid}). Close it there, then open it here.` });
    }
    await this.registry.refresh(true);
    const now = this.require(a.id);
    // Codex counts an unfinished turn as "open elsewhere" for a few minutes after its file changed; nobody holds it now.
    return now.agentKind === 'codex' ? this.resumeCodex(now) : this.resume(now.id);
  }

  // Make the agent attachable. Stopped background sessions are woken by `claude attach` itself;
  // failed ones and plain transcripts need `claude --resume --bg` first.
  async ensureAttachable(id) {
    const a = this.require(id);
    if (a.attachable) return a;
    if (a.status === 'live_elsewhere') {
      throw new HttpError(409, { error: 'live_elsewhere', message: `${a.name} is running interactively in another terminal` });
    }
    const meta = this.registry.meta.get(a.id);
    if (meta?.kind === 'background' && a.status !== 'failed') return a;
    return this.resume(a.id);
  }

  // Show the agent in a terminal of its Space's VS Code window (ctx attach -> Contexts extension -> claude attach).
  async openInVscode(id) {
    if (terminalRuntime(this.require(id).agentKind)) throw new HttpError(400, { error: 'not_supported', message: 'Open this chat in Real. Only Claude Code supports VS Code attach.' });
    if (!hasCtx()) throw new HttpError(404, { error: 'not_available', message: 'Open in VS Code needs Real on a Mac.' });
    const a = await this.ensureAttachable(id);
    if (!a.spaceId || a.spaceId === 'other') throw new HttpError(400, { error: 'no_space', message: `${a.name} is not in a Space with a VS Code folder` });
    const args = ['attach', a.spaceId, a.id, '--agent-name', a.name, '--cwd', a.cwd];
    if (a.configDir) args.push('--config-dir', a.configDir);
    const r = await run(CTX_BIN, args, { timeout: 45000 });
    const output = (r.stdout + r.stderr).trim();
    if (r.code !== 0) throw new HttpError(502, { error: 'vscode_failed', message: output || 'ctx attach failed' });
    return { ok: true, output };
  }

  async stop(id) {
    const a = this.require(id);
    if (a.status === 'live_elsewhere') {
      throw new HttpError(409, { error: 'live_elsewhere', message: `${a.name} is an interactive session; stop it in its terminal` });
    }
    this.registry.closeRequests(a.id); // stopped on purpose: its lead is not told (lib/no-report.js)
    const runtime = terminalRuntime(a.agentKind);
    if (runtime) {
      const r = await runtime.stop(a.id);
      await this.registry.refresh(true);
      return r;
    }
    closeSenderFor(a.id);
    const r = await stopSession(a.job || a.short, a.pid, a.configDir);
    await this.registry.refresh(true);
    return { ok: r.ok, output: r.output };
  }

  async send(id, text, submit, from) {
    if (typeof text !== 'string') throw new HttpError(400, { error: 'bad_text', message: 'text must be a string' });
    const cur = this.require(id);
    const starts = cur.status !== 'working' && cur.status !== 'needs_input'; // else it joins the turn that runs
    let a;
    let via;
    const runtime = terminalRuntime(cur.agentKind);
    if (runtime) {
      if (cur.status === 'live_elsewhere') {
        throw new HttpError(409, { error: 'not_reachable', message: `${cur.name} is running in another terminal; Real can't type into it.` });
      }
      if (cur.attachable) {
        via = 'attach';
        a = cur;
        await runtime.send(a.id, text, !!submit);
      } else if (cur.agentKind === 'codex' && submit && text.trim()) {
        via = 'resume';
        a = await this.resumeCodex(cur, text); // Codex sends it as it starts
      } else {
        via = 'resume';
        a = await this.resume(cur.id);
        await runtime.send(a.id, text, !!submit);
      }
    } else if (cur.status === 'live_elsewhere') {
      // Interactive in a VS Code terminal: the Contexts extension types it there.
      if (!(await deliverToTerminal(cur, text, !!submit))) {
        throw new HttpError(409, { error: 'not_reachable', message: `${cur.name} is open in a terminal Real can't reach. Open it on the Mac.` });
      }
      a = cur;
      via = 'vscode';
    } else {
      via = cur.attachable ? 'attach' : 'resume';
      // A stopped background session is woken by the attach PTY itself.
      a = await this.ensureAttachable(id);
      await sendText(a, text, !!submit);
    }
    if (from) {
      const r = this.registry.resolve(from);
      if (r.agent) this.registry.addLink(r.agent.id, a.id, undefined, submit ? { text, starts } : {});
      if (r.agent) this.onReport?.(r.agent, a, text); // lib/chat-share.js: a closed Space's words
    }
    return { ok: true, via };
  }

  // The chat view: transcript messages plus how a message would reach the session.
  async messages(id, query = {}) {
    const a = this.require(id);
    const native = terminalRuntime(a.agentKind);
    const file = this.registry.meta.get(a.id)?.transcript || (native ? null : transcriptPath(a));
    let sendVia = null;
    let reason = null;
    if (a.attachable) sendVia = 'attach';
    else if (native && a.status === 'live_elsewhere') reason = 'Running in another terminal; Real cannot type into it.';
    else if (a.status === 'live_elsewhere') {
      if (terminalClients()) sendVia = 'vscode';
      else reason = 'Open in a terminal Real cannot reach (no VS Code window with the Contexts extension is connected).';
    } else if (a.cwd && fs.existsSync(a.cwd)) sendVia = 'resume';
    else reason = 'Its folder no longer exists.';
    const page = file ? await readMessages(file, { ...query, format: a.agentKind }) : { messages: [], cursor: '0', hasMore: false };
    // `live`: what a working chat does now, between the blocks its transcript has (see jobActivity)
    const detail = !native && a.status === 'working' ? jobActivity(a.job, a.configDir) : null;
    return { agentId: a.id, agentKind: a.agentKind || 'claude', sendVia, reason, live: detail ? { detail } : null, ...page };
  }

  async patch(id, body) {
    const a = this.require(id);
    const patch = {};
    // The pin keeps when it was made (pinned chats stand at the top of their project in pin order); pinning a pinned chat
    // again keeps its place.
    if ('pinned' in body) patch.pinned = body.pinned ? (a.pinned ? undefined : Date.now()) : null;
    if (body.archived && !a.archived) patch.archived = true; // when and why: below, after it stopped
    else if ('archived' in body && !body.archived && a.archived) Object.assign(patch, NOT_ARCHIVED, { keptAt: a.lastActive || Date.now() });
    if ('spaceId' in body) {
      // Move to Space: any chat, from any folder, into a Space; "auto" (or its folder's Space) goes back to the folder.
      // Its project was the old Space's, so it starts over in the new one (inferred from the files it touched).
      const to = body.spaceId === 'auto' || !body.spaceId ? null : getSpace(body.spaceId);
      if (body.spaceId && body.spaceId !== 'auto' && (!to || to.id === OTHER_SPACE)) {
        throw new HttpError(400, { error: 'bad_space', message: `unknown Space ${body.spaceId}` });
      }
      patch.spaceSet = to && to.id !== locate(a.cwd).spaceId ? to.id : null;
      if (to?.id !== a.spaceId) patch.projectSet = null;
    }
    if ('projectId' in body) {
      // A project id or null ("General") is the user's choice; "auto" goes back to folder / inference.
      if (body.projectId === 'auto') patch.projectSet = null;
      else if (body.projectId === null || body.projectId === '') patch.projectSet = GENERAL;
      else {
        const space = getSpace(a.spaceId);
        const p = space && findProject(space, body.projectId);
        if (!p) throw new HttpError(400, { error: 'bad_project', message: `unknown project ${body.projectId} in ${a.spaceId}` });
        patch.projectSet = p.id;
      }
    }
    if ('parent' in body) {
      if (!body.parent) patch.parent = null;
      else {
        const r = this.registry.resolve(body.parent);
        if (!r.agent) throw new HttpError(400, { error: 'bad_parent' });
        patch.parent = r.agent.id;
      }
    }
    if ('name' in body) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) throw new HttpError(400, { error: 'bad_name', message: 'Enter a chat name.' });
      const space = 'spaceSet' in patch ? patch.spaceSet || a.folderSpaceId : a.spaceId;
      if (name !== a.name || space !== a.spaceId) this.checkName(name, space, a.id);
      patch.displayName = name;
    }
    // Archive stops a chat Real runs (a background session, or a Codex chat it started), so nothing keeps working out of
    // sight. If it can't be stopped, it isn't archived. Unarchive starts nothing: opening the chat wakes it.
    if (patch.archived && !a.archived && a.attachable) {
      const r = await this.stop(a.id);
      if (!r.ok) throw new HttpError(502, { error: 'stop_failed', message: r.output || `Could not stop ${a.name}` });
    }
    if (patch.archived) Object.assign(patch, archivedFlags(this.registry.agents.get(a.id) || a, 'you'));
    const out = this.registry.setFlags(a.id, patch);
    if (!('projectSet' in patch) && !('spaceSet' in patch)) return out;
    await this.registry.refresh(true); // spaceId and projectId are derived in build()
    return this.require(a.id);
  }
}

// ---- the repository's instructions --------------------------------------------------------------------------------

// Claude started outside the project's copies (the Space root, or the folder that holds them) does not read the
// repository's CLAUDE.md. It gets the main copy as an added folder, whose CLAUDE.md it then loads: the variable goes
// in --settings, since a background session does not get the environment of `claude --bg`; both stay in the job's
// options for resume and Branch…. A copy Claude does not trust yet would stop the start, so then it starts without.
async function withInstructions(project, cwd, args = [], launch) {
  const main = project?.checkouts?.[0]?.path;
  const inCopy = !main || project.checkouts.some((c) => isUnder(cwd, c.path));
  if (inCopy || !fs.existsSync(main) || args.includes('--add-dir')) return launch(args);
  const env = args.includes('--settings') ? [] : ['--settings', JSON.stringify({ env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } })];
  try {
    return await launch(['--add-dir', main, ...env, ...args]);
  } catch (e) {
    if (e.body?.error !== 'added_untrusted') throw e;
    return launch(args);
  }
}

// ---- trust (explicit, user-confirmed only) ---------------------------------------------------

// Trust is kept per account, in <config dir>/.claude.json (the default account: ~/.claude.json).
function isTrusted(dir, configDir) {
  const file = configDir && path.resolve(configDir) !== CLAUDE_DIR ? path.join(configDir, '.claude.json') : path.join(HOME, '.claude.json');
  const cfg = readJson(file, {});
  const projects = cfg.projects || {};
  let real = dir; // Claude records the resolved folder
  try { real = realPath(dir); } catch {}
  return [...new Set([dir, real])].some((d) => Object.entries(projects).some(([p, v]) => v && v.hasTrustDialogAccepted && isUnder(d, p) && (p === d || isGitRootOf(p, d))));
}

function isGitRootOf(root, dir) {
  // Trust is recorded per git root: the folder counts as trusted when root is its enclosing repository.
  let cur = dir;
  while (cur && cur !== path.dirname(cur)) {
    if (fs.existsSync(path.join(cur, '.git'))) return cur === root;
    cur = path.dirname(cur);
  }
  return false;
}

// Run interactive `claude` in a PTY in `dir`, accept the workspace trust prompt, then exit it.
// `account`: trust it for that Claude account (a chat started on another account than its Space's).
export async function trustFolder(dir, account = null, agentKind = 'claude') {
  if (agentKind !== 'claude' && agentKind !== 'codex') throw new HttpError(400, { error: 'not_supported', message: `Confirm folder trust in the ${AGENT_TITLES[agentKind] || 'agent'} terminal.` });
  dir = path.resolve(String(dir || ''));
  let st;
  try { st = fs.statSync(dir); } catch {}
  if (!st || !st.isDirectory()) throw new HttpError(400, { error: 'bad_path', message: `${dir} is not a directory` });
  const space = loadSpaces().find((s) => [s.root, ...s.folders].some((r) => r && isUnder(dir, r)));
  if (!space) throw new HttpError(400, { error: 'outside_spaces', message: `${dir} is not inside any Space folder` });
  const acc = account ? getAccount(account) : null;
  if (agentKind === 'codex') {
    if (acc && acc.agent !== 'codex') throw new HttpError(400, { error: 'bad_account', message: 'Choose a Codex account.' });
    const backend = await acquireBackend(acc ? acc.configDir : space.codexHome, dir);
    try {
      await backend.request('config/value/write', { keyPath: `projects.${JSON.stringify(dir)}.trust_level`, value: 'trusted', mergeStrategy: 'upsert' });
      return { ok: true };
    } finally { backend.release(); }
  }
  const configDir = acc?.agent === 'claude' ? acc.configDir : space.claudeConfigDir;

  const p = spawnPty(CLAUDE_BIN, [], { cwd: dir, cols: 120, rows: 40, env: claudeEnv(configDir) });
  let buf = '';
  let exited = false;
  p.onData((d) => { buf += d; if (buf.length > 200000) buf = buf.slice(-100000); });
  p.onExit(() => { exited = true; });
  const screen = () => stripAnsi(buf).replace(/\s+/g, '');
  let accepted = false;
  let already = false;
  try {
    const until = Date.now() + 20000;
    while (Date.now() < until && !exited) {
      await sleep(300);
      const s = screen();
      const seen = trustPromptChoice(buf);
      if (seen) {
        // Let the dialog settle first: keys sent while it initialises are dropped, and Enter on the
        // default choice ("No, exit") would quit. Then move to the "Yes, I trust this folder/repository" option,
        // wherever it is in the list.
        await waitQuiet(p, { quietMs: 1000, maxMs: 5000 });
        await sleep(500);
        const { moves } = trustPromptChoice(buf) || seen;
        for (let i = 0; i < Math.abs(moves); i++) {
          p.write(moves > 0 ? '\x1b[B' : '\x1b[A');
          await sleep(300);
        }
        await sleep(500);
        p.write('\r');
        accepted = true;
        buf = '';
        await waitQuiet(p, { quietMs: 1200, maxMs: 8000 });
        break;
      }
      if (/bypasspermissions|fortheshortcuts|\?forshortcuts|Try"/i.test(s)) { already = true; break; }
    }
  } finally {
    try { p.write('\x03'); await sleep(300); p.write('\x03'); await sleep(800); } catch {}
    try { p.kill(); } catch {}
  }
  const ok = isTrusted(dir, configDir) || already;
  if (ok) return { ok, alreadyTrusted: already && !accepted };
  // Claude asked something else first (its first-run questions, an API key to confirm): only the user can answer that.
  const { command, where } = claudeByHand(configDir);
  return {
    ok, alreadyTrusted: false,
    message: `Real could not get Claude Code to trust ${dir}: it has a question of its own first. On the computer with Real, open ${where} in that folder, run this, answer and choose Yes for the folder, then try again: ${command}`,
    output: stripAnsi(buf).replace(/\s+/g, ' ').trim().slice(-500),
  };
}

// ---- the Space brief (spaces.js spaceBrief) --------------------------------------------------------------------------

// What a chat Real starts in a Space is told: the Space's layout, and Real's command line, so that "give this to the
// chat X" is done with `orbit send` (it reaches a chat in any Space and starts a stopped one) instead of a prompt the
// user pastes by hand. The full path is for a chat whose PATH lacks Real's `orbit` (util.js CLI_COMMAND).
export function chatBrief(space, project) {
  const brief = spaceBrief(space, project);
  if (!brief) return null;
  const cmd = /\s/.test(CLI_COMMAND) ? `"${CLI_COMMAND}"` : CLI_COMMAND;
  return `${brief} Real's command line is \`orbit\` (${cmd} when it is not on PATH): \`orbit agents --all\` lists the `
    + 'user\'s chats in every Space (name, Space/project, status); `orbit send <name|id> "text" [--space S]` sends one a '
    + 'message and starts it if it is stopped. When the user asks to tell, ask or give something to another chat, send '
    + 'it with these instead of asking the user to paste it. `orbit help` lists the rest (Journal notes, boards).';
}

// A chat's brief from where the registry puts it: its Space and project now.
function briefFor(a) {
  const space = getSpace(a.spaceId);
  return chatBrief(space, space && a.projectId ? findProject(space, a.projectId) : null);
}

// Claude: an appended system prompt. It is not saved in the conversation, so a resume never repeats it; a job keeps
// it in its respawnFlags (a known resume and Branch… carry it). Left out when the args already set a system prompt
// (claudeArgs in the config, or the job's own flags).
const SYSTEM_PROMPT_FLAGS = ['--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file'];
export function withClaudeBrief(args = [], brief) {
  if (!brief || args.some((x) => SYSTEM_PROMPT_FLAGS.includes(x))) return args;
  return ['--append-system-prompt', brief, ...args];
}

// Codex: developer instructions. Codex writes them into the rollout once and again only when they change, so resume
// passes them too. An override replaces the account's own developer_instructions, so a config.toml that sets them
// keeps them and gets no brief.
export function withCodexBrief(args = [], brief, home) {
  if (!brief || args.some((x) => /^developer_instructions\s*=/.test(x))) return args;
  let toml = '';
  try { toml = fs.readFileSync(path.join(home || CODEX_DIR, 'config.toml'), 'utf8'); } catch {}
  if (/^\s*developer_instructions\s*=/m.test(toml)) return args;
  return ['-c', `developer_instructions=${JSON.stringify(brief)}`, ...args];
}
