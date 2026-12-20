// Connect a Server: the hosts of ~/.ssh/config, and a one-time pairing link fetched from a host over SSH.
// SSH runs as the user, with the user's keys and agent, in BatchMode: Real never asks for or keeps a password. The link
// comes back on stdout and goes straight to machines.add; it is never logged.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, HttpError, run } from './util.js';

const SSH_BIN = process.env.ORBIT_SSH_BIN || 'ssh';
// The user's ssh config; ORBIT_SSH_CONFIG points tests at a fixture file. Relative Include paths are read from the
// folder of the config (ssh reads them from ~/.ssh, which holds it).
const SSH_CONFIG = process.env.ORBIT_SSH_CONFIG || path.join(process.env.ORBIT_SSH_DIR || path.join(HOME, '.ssh'), 'config');
const SSH_DIR = process.env.ORBIT_SSH_DIR || path.dirname(SSH_CONFIG);
const DOCS = 'https://github.com/RazinAleksandr/real-app/blob/main/docs/self-hosting.md';

// "alias", "user@host" or "user@host:port" style names only: nothing that ssh could read as an option or the remote
// shell as more than a name.
const HOST_RE = /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9._-]+$/;
export const validHost = (h) => typeof h === 'string' && HOST_RE.test(h) && !h.startsWith('-') && h.length <= 255;

// Include paths: ~ and relative ones (to ~/.ssh), a * in the file name.
function includes(arg) {
  const out = [];
  for (const raw of arg.split(/\s+/).filter(Boolean)) {
    let p = raw.replace(/^~(?=\/)/, HOME);
    if (!path.isAbsolute(p)) p = path.join(SSH_DIR, p);
    const dir = path.dirname(p);
    const base = path.basename(p);
    if (!base.includes('*') && !base.includes('?')) { out.push(p); continue; }
    const re = new RegExp(`^${base.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
    try { for (const f of fs.readdirSync(dir).sort()) if (re.test(f)) out.push(path.join(dir, f)); } catch {}
  }
  return out;
}

// Git hosting, in many configs for keys per account: never a machine with Real.
const GIT_HOSTS = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)$/i;

// → [{ host, hostName, user }] in the file's order: concrete Host names only (no patterns, no Git hosting), the first
// block of each. Read-only: the files are parsed here, ssh is never run for it.
export function sshHosts() {
  const hosts = new Map();
  const seen = new Set();
  const read = (file, depth) => {
    if (depth > 3 || seen.has(file)) return;
    seen.add(file);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
    let current = [];
    for (const line of text.split('\n')) {
      const m = line.trim().match(/^([A-Za-z]+)\s*(?:=\s*|\s+)(.*)$/);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].replace(/\s+#.*$/, '').trim();
      if (key === 'include') { for (const f of includes(val)) read(f, depth + 1); continue; }
      if (key === 'match') { current = []; continue; }
      if (key === 'host') {
        current = [];
        for (const name of val.split(/\s+/)) {
          if (!name || /[*?!]/.test(name) || !validHost(name)) continue;
          if (!hosts.has(name)) hosts.set(name, { host: name, hostName: null, user: null });
          current.push(hosts.get(name));
        }
        continue;
      }
      for (const h of current) {
        if (key === 'hostname' && !h.hostName) h.hostName = val;
        if (key === 'user' && !h.user) h.user = val;
      }
    }
  };
  read(SSH_CONFIG, 0);
  return [...hosts.values()].filter((h) => !GIT_HOSTS.test(h.hostName || h.host));
}

// Run on the host by its own shell, as sh. It finds `orbit` for the SSH user; as root it uses the one account that has
// Real (~/.local/bin/orbit), since Real runs as an ordinary user there. `orbit pair --json` prints the link as JSON;
// an older orbit ignores --json and prints "Link: …", which works the same.
const PROBE = [
  'o=$(command -v orbit 2>/dev/null); [ -z "$o" ] && [ -x "$HOME/.local/bin/orbit" ] && o="$HOME/.local/bin/orbit"',
  'if [ -n "$o" ]; then exec "$o" pair --json; fi',
  'if [ "$(id -u)" = 0 ]; then',
  '  set --; for f in /home/*/.local/bin/orbit; do [ -x "$f" ] && set -- "$@" "$f"; done',
  '  if [ $# = 1 ]; then u=$(echo "$1" | cut -d/ -f3); exec su - "$u" -c "$1 pair --json"; fi',
  '  if [ $# -gt 1 ]; then echo "REAL_MANY_USERS $(for f; do echo "$f" | cut -d/ -f3; done | tr "\\n" " ")"; exit 3; fi',
  'fi',
  'echo REAL_NO_ORBIT; exit 3',
].join('\n');
const remoteCommand = `sh -c '${PROBE.replace(/'/g, `'\\''`)}'`;

// SSH's own words → what to do next.
function sshError(host, stderr, timedOut) {
  const err = String(stderr || '').trim();
  const last = err.split('\n').filter(Boolean).pop() || '';
  const base = { host };
  if (timedOut || /timed out/i.test(err)) return new HttpError(504, { ...base, error: 'ssh_timeout', message: `${host} did not answer over SSH. Check that it is on and reachable, then try again.` });
  if (/Could not resolve hostname/i.test(err)) return new HttpError(400, { ...base, error: 'ssh_unknown_host', message: `No host named ${host}. Check the name, or add it to ~/.ssh/config.` });
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(err)) return new HttpError(400, { ...base, error: 'ssh_host_key', message: `${host}'s host key is not confirmed yet. Run ssh ${host} once in Terminal and accept it, then try again.` });
  if (/Permission denied|passphrase|Too many authentication failures/i.test(err)) return new HttpError(401, { ...base, error: 'ssh_auth', message: `${host} did not accept your SSH key. Real signs in with your keys only, never a password: check that ssh ${host} works in Terminal without one (ssh-add for a key with a passphrase).` });
  return new HttpError(502, { ...base, error: 'ssh_failed', message: `SSH to ${host} failed${last ? `: ${last}` : ''}. Check that ssh ${host} works in Terminal.` });
}

// → the pairing link of Real on `host`, fetched over SSH.
export async function fetchInvite(host) {
  if (!validHost(host)) throw new HttpError(400, { error: 'bad_host', message: 'Type a host from ~/.ssh/config or user@host.' });
  const r = await run(SSH_BIN, ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'LogLevel=ERROR', host, remoteCommand], { timeout: 30000 });
  const out = r.stdout || '';
  const link = out.match(/https?:\/\/\S+#pair=v1\.[A-Za-z0-9._~-]+/)?.[0];
  if (link) return link;
  if (/REAL_NO_ORBIT/.test(out)) throw new HttpError(404, { host, error: 'no_real', docs: DOCS, message: `${host} has no Real yet.` });
  const many = out.match(/REAL_MANY_USERS (.*)/);
  if (many) {
    const users = many[1].trim().split(/\s+/).filter(Boolean);
    throw new HttpError(409, { host, users, error: 'several_users', message: `Several accounts on ${host} have Real (${users.join(', ')}). Connect as one of them: ${users[0]}@${host.split('@').pop()}.` });
  }
  if (r.code === 255 || r.timedOut) throw sshError(host, r.stderr, r.timedOut);
  // orbit ran and refused: its own message says why (relay not set, Real not running…)
  const said = (r.stderr || out).trim().split('\n').filter(Boolean).pop() || '';
  throw new HttpError(502, { host, error: 'no_invite', message: `Real on ${host} gave no pairing link${said ? `: ${said.replace(/^orbit:\s*/, '')}` : ''}.` });
}
