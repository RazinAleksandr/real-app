// Claude Code's warning about running without permission questions, shown to the user in a terminal inside Real. A start
// that Claude Code refused because nobody accepted it gets a one-time key (the 409's `accept`); /ws/term?accept=<key>
// runs `claude --dangerously-skip-permissions` for that account in the chat's folder. The user reads and answers it:
// Real types nothing, it only watches the account's settings for the answer, then ends that Claude.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnPty } from './pty.js';
import { CLAUDE_BIN, CLAUDE_DIR, claudeEnv, readJson } from './util.js';

const KEEP_MS = 3600 * 1000;
const waiting = new Map(); // key -> {configDir, cwd, at}

export function offerAccept(configDir, cwd) {
  for (const [k, w] of waiting) if (Date.now() - w.at > KEEP_MS) waiting.delete(k);
  const key = randomUUID();
  waiting.set(key, { configDir: configDir || null, cwd, at: Date.now() });
  return key;
}

const accepted = (configDir) => readJson(path.join(configDir || CLAUDE_DIR, 'settings.json'), {})?.skipDangerousModePermissionPrompt === true;

// → { pty, stop }, or null for an unknown key. done(true): accepted; done(false): Claude ended without that. stop() ends
// Claude without an answer. It is ended once and never after it exited: closing ConPTY twice can crash Node.
export function acceptTerminal(key, size, done) {
  const w = waiting.get(key);
  if (!w) return null;
  const p = spawnPty(CLAUDE_BIN, ['--dangerously-skip-permissions'], { ...size, cwd: w.cwd, env: claudeEnv(w.configDir) });
  let over = false;
  const end = (yes, exited = false) => {
    if (over) return;
    over = true;
    clearInterval(timer);
    if (yes) waiting.delete(key);
    if (!exited) try { p.kill(); } catch {}
    done(yes);
  };
  const timer = setInterval(() => accepted(w.configDir) && end(true), 300);
  p.onExit(() => end(accepted(w.configDir), true));
  return { pty: p, stop: () => end(false) };
}
