// Usage per account: the plan limits (the 5-hour window and the week) and what the chats used.
//   Claude Code: the limits come from Claude Code itself: its `get_usage` control request (the data /usage shows) in a
//                short `claude -p --input-format stream-json` run with the account's config dir. No model call, no
//                user settings, hooks or MCP servers, no session saved; Real never handles a token.
//                What the chats used comes from the transcripts: tokens per model and day, priced with Claude Code's
//                own price table (additionalModelCostsCache in the account's .claude.json), so it is what the same
//                work would cost at API prices. Chat history is shared by all Claude accounts, so a chat counts for
//                the account that runs it, else for its Space's account.
//   Codex:       the limits as of the last turn, from the newest token_count event in the account's rollouts
//                (primary = 5 hours, secondary = week); what was used in tokens (there is no local price table).
// Files are append-only: each is read once, then only its new bytes, in chunks that let the server answer in between,
// and only when the Usage page asks (at most once a minute). Totals per file and day are kept in usage-cache.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { commandFor } from './launch.js';
import { AGY_BIN, realPath, renameReplacing, run } from './util.js';

const DAY_MS = 86400e3;
const KEEP_DAYS = 8;
const CHUNK = 4 << 20;
const SCAN_TTL_MS = 60e3;
const LIMITS_TTL_MS = 60e3;
const PROBE_TIMEOUT_MS = 20e3;
const CACHE_VERSION = 1;

const tick = () => new Promise((r) => setImmediate(r));
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// ------------------------------------------------------------------ reading files

// Calls onLine for every complete line from entry.offset on; a line still being written stays for the next read.
async function readNewLines(file, entry, onLine) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return;
  }
  try {
    const buf = Buffer.alloc(CHUNK);
    let carry = Buffer.alloc(0);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, entry.offset + carry.length);
      if (!n) break;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      const end = data.lastIndexOf(0x0a);
      if (end < 0) {
        carry = Buffer.from(data);
        continue;
      }
      for (const line of data.toString('utf8', 0, end).split('\n')) if (line) onLine(line);
      entry.offset += end + 1;
      carry = Buffer.from(data.subarray(end + 1));
      await tick();
    }
  } finally {
    fs.closeSync(fd);
  }
}

// Claude: one assistant message is written as several lines (one per content block) with the same id; the last one
// has the final output count. Rows per day and model: [input, output, cache write 5m, cache write 1h, cache read,
// web searches].
function addClaudeMessage(days, m) {
  const u = m.u;
  const cc = u.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens || 0;
  const w5m = cc.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
  const row = ((days[dayKey(m.ts)] ||= {})[m.model] ||= [0, 0, 0, 0, 0, 0]);
  row[0] += u.input_tokens || 0;
  row[1] += u.output_tokens || 0;
  row[2] += w5m;
  row[3] += w1h;
  row[4] += u.cache_read_input_tokens || 0;
  row[5] += u.server_tool_use?.web_search_requests || 0;
}

function claudeLine(entry, line) {
  if (!entry.cwd && line.includes('"cwd":"')) {
    const m = line.match(/"cwd":("(?:[^"\\]|\\.)*")/);
    if (m) try { entry.cwd = JSON.parse(m[1]); } catch { /* keep looking */ }
  }
  if (!line.includes('"type":"assistant"') || !line.includes('"usage"')) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const msg = o.message;
  if (o.type !== 'assistant' || !msg?.usage || !msg.model || msg.model === '<synthetic>') return;
  const ts = Date.parse(o.timestamp) || Date.now();
  const p = entry.pending;
  if (p && p.id === msg.id) {
    if ((msg.usage.output_tokens || 0) >= (p.u.output_tokens || 0)) p.u = msg.usage;
    return;
  }
  if (p) addClaudeMessage(entry.days, p);
  entry.pending = { id: msg.id, ts, model: msg.model, u: msg.usage };
}

// Codex: token_count events carry the running total of the session; a day gets the growth. Rows per day and model:
// [input (with cached), cached input, output, reasoning]. The newest event with rate_limits gives the limits.
function codexLine(entry, line) {
  if (line.includes('"turn_context"')) {
    const m = line.match(/"model":"([^"]+)"/);
    if (m) entry.model = m[1];
    return;
  }
  if (!line.includes('"token_count"')) return;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const p = o.payload;
  if (o.type !== 'event_msg' || p?.type !== 'token_count') return;
  const ts = Date.parse(o.timestamp) || Date.now();
  if (p.rate_limits) entry.limits = { ts, rl: p.rate_limits };
  const total = p.info?.total_token_usage;
  if (!total) return;
  const cur = [total.input_tokens || 0, total.cached_input_tokens || 0, total.output_tokens || 0, total.reasoning_output_tokens || 0];
  const prev = entry.prev || [0, 0, 0, 0];
  let delta = cur.map((v, i) => v - prev[i]);
  if (delta.some((v) => v < 0)) {
    const last = p.info.last_token_usage || {};
    delta = [last.input_tokens || 0, last.cached_input_tokens || 0, last.output_tokens || 0, last.reasoning_output_tokens || 0];
  }
  entry.prev = cur;
  if (!delta.some((v) => v > 0)) return;
  const row = ((entry.days[dayKey(ts)] ||= {})[entry.model || 'codex'] ||= [0, 0, 0, 0]);
  delta.forEach((v, i) => { row[i] += v; });
}

// Reads what is new in one file into its cache entry. → true when something was read.
export async function scanFile(file, entry, kind) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return false;
  }
  if (entry.size === st.size && entry.mtimeMs === st.mtimeMs) return false;
  if (st.size < (entry.offset || 0)) Object.assign(entry, { offset: 0, days: {}, pending: null, prev: null, limits: null });
  entry.offset ||= 0;
  entry.days ||= {};
  await readNewLines(file, entry, (line) => (kind === 'codex' ? codexLine(entry, line) : claudeLine(entry, line)));
  entry.size = st.size;
  entry.mtimeMs = st.mtimeMs;
  return true;
}

// Every *.jsonl under root changed in the last `days` days.
async function recentFiles(root, since) {
  const out = [];
  const walk = async (dir, depth) => {
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 6) await walk(p, depth + 1);
      } else if (e.name.endsWith('.jsonl')) {
        try {
          if (fs.statSync(p).mtimeMs >= since) out.push(p);
        } catch { /* gone */ }
      }
    }
    if (++dirs % 50 === 0) await tick();
  };
  let dirs = 0;
  await walk(root, 0);
  return out;
}

// ------------------------------------------------------------------ totals

const priceOf = (prices, model) => prices[model] || prices[model.replace(/-\d{8}$/, '')] || null;

// Claude rows → { cost (USD at API prices, null when no model had a price), tokens, unpricedTokens }
export function claudeTotals(rowsByModel, prices) {
  let cost = 0;
  let priced = false;
  let tokens = 0;
  let unpriced = 0;
  const models = [];
  for (const [model, r] of Object.entries(rowsByModel)) {
    const t = r[0] + r[1] + r[2] + r[3] + r[4];
    tokens += t;
    const p = priceOf(prices, model);
    if (!p) {
      unpriced += t;
      models.push({ model, tokens: t, cost: null });
      continue;
    }
    const c = (r[0] * (p.inputTokens || 0) + r[1] * (p.outputTokens || 0) + r[2] * (p.promptCacheWriteTokens || 0)
      + r[3] * (p.promptCacheWrite1hTokens || p.promptCacheWriteTokens || 0) + r[4] * (p.promptCacheReadTokens || 0)) / 1e6
      + r[5] * (p.webSearchRequests || 0);
    cost += c;
    priced = true;
    models.push({ model, tokens: t, cost: c });
  }
  models.sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || b.tokens - a.tokens);
  return { cost: priced ? cost : null, tokens, unpricedTokens: unpriced, models };
}

export function codexTotals(rowsByModel) {
  const t = { input: 0, cached: 0, output: 0, reasoning: 0, tokens: 0, models: [] };
  for (const [model, r] of Object.entries(rowsByModel)) {
    t.input += r[0];
    t.cached += r[1];
    t.output += r[2];
    t.reasoning += r[3];
    t.models.push({ model, tokens: r[0] + r[2] });
  }
  t.tokens = t.input + t.output;
  t.models.sort((a, b) => b.tokens - a.tokens);
  return t;
}

// Sum rows of the given files for the days >= fromDay (and the pending Claude message).
function sumRows(entries, fromDay, width) {
  const acc = {};
  const add = (model, r) => {
    const row = (acc[model] ||= new Array(width).fill(0));
    r.forEach((v, i) => { row[i] += v; });
  };
  for (const e of entries) {
    for (const [day, byModel] of Object.entries(e.days || {})) {
      if (day < fromDay) continue;
      for (const [model, r] of Object.entries(byModel)) add(model, r);
    }
    if (e.pending && dayKey(e.pending.ts) >= fromDay) {
      const tmp = {};
      addClaudeMessage(tmp, e.pending);
      for (const byModel of Object.values(tmp)) for (const [model, r] of Object.entries(byModel)) add(model, r);
    }
  }
  return acc;
}

// ------------------------------------------------------------------ limits

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null);

// The answer to Claude Code's get_usage → { plan, available, fiveHour, week, more }
export function parseClaudeUsage(resp, now = Date.now()) {
  const rl = resp?.rate_limits || null;
  const win = (w) => (w && pct(w.utilization_precise ?? w.utilization) != null
    ? { pct: pct(w.utilization_precise ?? w.utilization), resetsAt: Date.parse(w.resets_at) || null }
    : null);
  const more = (rl?.limits || [])
    .filter((l) => l.kind === 'weekly_scoped' && l.scope?.model?.display_name)
    .map((l) => ({ label: `${l.scope.model.display_name} this week`, pct: pct(l.percent_precise ?? l.percent), resetsAt: Date.parse(l.resets_at) || null }));
  return {
    source: 'claude',
    asOf: now,
    plan: resp?.subscription_type || null,
    available: !!(resp?.rate_limits_available && rl),
    fiveHour: win(rl?.five_hour),
    week: win(rl?.seven_day),
    more,
  };
}

// agy reports remaining quota per model group. Real's meters show the percentage used.
export function parseAntigravityUsage(resp) {
  const more = [];
  for (const group of resp?.command?.data?.groups || []) {
    for (const b of group.buckets || []) {
      if (!Number.isFinite(b.remaining_fraction)) continue;
      const window = b.name?.replace(/\s*(limit\s+)?remaining$/i, '') || b.window;
      more.push({ label: [group.name, window].filter(Boolean).join(' · '),
        pct: pct((1 - b.remaining_fraction) * 100), resetsAt: Date.parse(b.reset_time) || null });
    }
  }
  return { source: 'antigravity', available: more.length > 0, more };
}

// Codex rate_limits of the newest turn → the same shape. A window that has reset since shows 0.
export function parseCodexLimits(found, now = Date.now()) {
  if (!found) return { source: 'last turn', asOf: null, plan: null, available: false, fiveHour: null, week: null, more: [] };
  const { rl, ts } = found;
  const win = (w) => {
    if (!w || pct(w.used_percent) == null) return null;
    const resetsAt = w.resets_at ? w.resets_at * 1000 : null;
    const reset = resetsAt && resetsAt <= now;
    return { pct: reset ? 0 : pct(w.used_percent), resetsAt: reset ? null : resetsAt, minutes: w.window_minutes || null };
  };
  const wins = [win(rl.primary), win(rl.secondary)].filter(Boolean);
  const fiveHour = wins.find((w) => w.minutes && w.minutes <= 600) || null;
  const week = wins.find((w) => w !== fiveHour) || null;
  return { source: 'last turn', asOf: ts, plan: rl.plan_type || null, available: wins.length > 0, fiveHour, week, more: [] };
}

// Asks Claude Code for the account's usage (get_usage) → its response object. Rejects on a timeout or an error.
export function probeClaude({ bin, env, cwd, timeoutMs = PROBE_TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(cwd, { recursive: true });
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--setting-sources', 'project', '--no-session-persistence', '--strict-mcp-config'];
    let child;
    try {
      const c = commandFor(bin, args);
      child = spawn(c.file, c.args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      reject(e);
      return;
    }
    let out = '';
    let err = '';
    let done = false;
    const finish = (e, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* closed */ }
      setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 3000).unref();
      if (e) reject(e);
      else resolve(v);
    };
    const timer = setTimeout(() => finish(new Error('Claude Code did not answer in time')), timeoutMs);
    child.on('error', (e) => finish(e));
    child.on('exit', (code) => finish(new Error(`Claude Code exited (${code})${err ? `: ${err.trim().slice(0, 200)}` : ''}`)));
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', (d) => {
      out += d;
      let i;
      while ((i = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, i);
        out = out.slice(i + 1);
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          continue;
        }
        if (o.type !== 'control_response' || o.response?.request_id !== 'usage') continue;
        if (o.response.subtype === 'success') finish(null, o.response.response || {});
        else finish(new Error(o.response.error || 'get_usage failed'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } })}\n`);
  });
}

// Which login an account (a config dir) is signed in to: the e-mail and the organization id (one login can be in
// several organizations, and two organizations can have the same name; the name counts only when there is no id).
// A signed-out one or one without an e-mail is only itself.
const loginKey = (a) => (a.loggedIn !== false && a.email
  ? `${String(a.email).toLowerCase()}\n${a.orgId || a.orgName || ''}`
  : `id:${a.id}`);

// Accounts of one agent signed in to the same login → groups in the order of the list (the default first).
export function sameAccount(list) {
  const groups = new Map();
  for (const a of list) {
    const key = loginKey(a);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  return [...groups.values()];
}
// The account of a group whose limits and name its card shows.
const leadOf = (group) => group.find((a) => a.loggedIn !== false) || group[0];

// ------------------------------------------------------------------ the service

// claudeAccounts()/codexAccounts(): [{ id, label, configDir, loggedIn, plan, spaces }] (default first); claudeAccounts()
// may be async, and gives each dir the login it has at that moment
// claudeProjectsDir(configDir), codexSessionsDir(home), claudeEnv(configDir), claudePricesFile(configDir)
// accountOfClaudeFile({ sessionId, cwd }) → Claude account id
export class Usage {
  constructor(opts) {
    this.o = opts;
    this.cache = { version: CACHE_VERSION, files: {} };
    try {
      const c = JSON.parse(fs.readFileSync(opts.cacheFile, 'utf8'));
      if (c?.version === CACHE_VERSION && c.files) this.cache = c;
    } catch { /* first run */ }
    this.scanning = null;
    this.scannedAt = 0;
    this.scanMs = 0;
    this.limits = new Map(); // account id -> { at, login, value }
    this.prices = { at: 0, value: {}, mtimes: '' };
  }

  async scan() {
    const now = Date.now();
    const since = now - KEEP_DAYS * DAY_MS;
    const t0 = Date.now();
    const roots = new Map(); // real path -> kind (Claude history is shared: each folder once)
    for (const a of await this.o.claudeAccounts()) {
      const dir = this.o.claudeProjectsDir(a.configDir);
      try { roots.set(realPath(dir), { kind: 'claude' }); } catch { /* none yet */ }
    }
    for (const a of this.o.codexAccounts()) {
      const dir = this.o.codexSessionsDir(a.configDir);
      try { roots.set(realPath(dir), { kind: 'codex', account: a.id }); } catch { /* none yet */ }
    }
    const seen = new Set();
    let changed = false;
    for (const [root, r] of roots) {
      for (const file of await recentFiles(root, since)) {
        seen.add(file);
        const entry = (this.cache.files[file] ||= { kind: r.kind });
        if (r.kind === 'codex') entry.account = r.account;
        if (r.kind === 'claude' && !entry.sessionId) {
          const parts = file.split(path.sep);
          entry.sessionId = parts[parts.length - 2] === 'subagents' ? parts[parts.length - 3] : path.basename(file, '.jsonl');
        }
        if (await scanFile(file, entry, r.kind)) changed = true;
      }
    }
    // Forget files and days past the window.
    const oldest = dayKey(since);
    for (const [file, e] of Object.entries(this.cache.files)) {
      if (!seen.has(file)) {
        delete this.cache.files[file];
        changed = true;
        continue;
      }
      for (const day of Object.keys(e.days || {})) if (day < oldest) delete e.days[day];
    }
    if (changed && this.o.cacheFile) {
      try {
        fs.mkdirSync(path.dirname(this.o.cacheFile), { recursive: true });
        fs.writeFileSync(`${this.o.cacheFile}.tmp`, JSON.stringify(this.cache));
        renameReplacing(`${this.o.cacheFile}.tmp`, this.o.cacheFile);
      } catch { /* kept in memory */ }
    }
    this.scannedAt = Date.now();
    this.scanMs = this.scannedAt - t0;
  }

  ensureScanned(force) {
    if (this.scanning) return this.scanning;
    if (!force && Date.now() - this.scannedAt < SCAN_TTL_MS) return Promise.resolve();
    this.scanning = this.scan().finally(() => { this.scanning = null; });
    return this.scanning;
  }

  // Claude Code's price table, merged from every account's .claude.json (re-read when one changes).
  priceTable(claudeAccounts) {
    const files = claudeAccounts.map((a) => this.o.claudePricesFile(a.configDir));
    const mtimes = files.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join(',');
    if (mtimes === this.prices.mtimes) return this.prices.value;
    const value = {};
    for (const f of files) {
      try {
        Object.assign(value, JSON.parse(fs.readFileSync(f, 'utf8')).additionalModelCostsCache || {});
      } catch { /* no table there */ }
    }
    this.prices = { at: Date.now(), value, mtimes };
    return value;
  }

  async claudeLimits(a, force) {
    if (a.problem === 'not_installed') return { source: 'claude', available: false, notInstalled: true, fiveHour: null, week: null, more: [] };
    if (a.loggedIn === false) return { source: 'claude', available: false, signedOut: true, fiveHour: null, week: null, more: [] };
    // Another provider's limits are its own: Claude Code's /usage knows only Anthropic's.
    if (a.provider) return { source: 'provider', available: false, fiveHour: null, week: null, more: [] };
    const login = loginKey(a);
    const hit = this.limits.get(a.id);
    if (hit && hit.login === login && !force && Date.now() - hit.at < LIMITS_TTL_MS) return hit.value;
    let value;
    try {
      value = parseClaudeUsage(await probeClaude({ bin: this.o.claudeBin, env: this.o.claudeEnv(a.configDir), cwd: this.o.probeDir }));
    } catch (e) {
      value = { source: 'claude', available: false, error: e.message, fiveHour: null, week: null, more: [] };
    }
    this.limits.set(a.id, { at: Date.now(), login, value });
    return value;
  }

  async antigravityLimits(a, force) {
    if (!a.loggedIn) {
      this.limits.delete(a.id);
      return { source: a.agent, available: false, signedOut: a.loggedIn === false };
    }
    const hit = this.limits.get(a.id);
    if (hit && !force && hit.email === a.email && Date.now() - hit.at < LIMITS_TTL_MS) return hit.value;
    const r = await run(AGY_BIN, ['usage', '--json'], { timeout: 10000 });
    let value;
    try { if (r.code === 0) value = parseAntigravityUsage(JSON.parse(r.stdout)); } catch {}
    value ||= { source: a.agent, available: false, error: 'Could not read quota from agy usage. Try Refresh.' };
    this.limits.set(a.id, { at: Date.now(), email: a.email, value });
    return value;
  }

  // The Claude accounts, grouped by login, and the limits of each group's first one. The names and the groups come from
  // the login a config dir had when the list was made, its limits from the one it had when Claude Code was asked. A
  // /login in a chat can fall between the two (asking takes seconds), so the list is read again after it, and what
  // belongs to a login that changed is asked again: a card never has one login's name and another's limits.
  async claudeReport(force) {
    let list = await this.o.claudeAccounts();
    for (let round = 1; ; round++) {
      const limits = new Map(); // account id -> limits
      for (const group of sameAccount(list)) {
        const a = leadOf(group);
        limits.set(a.id, await this.claudeLimits(a, force && round === 1));
      }
      const before = new Map(list.map((a) => [a.id, loginKey(a)]));
      const now = await this.o.claudeAccounts();
      const moved = now.filter((a) => before.get(a.id) !== loginKey(a));
      for (const a of moved) this.limits.delete(a.id);
      if (!moved.length || round === 3) return { list, limits };
      list = now;
    }
  }

  async report({ refresh = false } = {}) {
    const google = Promise.resolve(this.o.antigravityAccount?.()).then(async a => a && ({
      id: a.id, agent: a.agent, label: a.label, spaces: a.spaces, loggedIn: a.loggedIn,
      limits: await this.antigravityLimits(a, refresh),
    }));
    await this.ensureScanned(refresh);
    const now = Date.now();
    const today = dayKey(now);
    const weekFrom = dayKey(now - 6 * DAY_MS);
    const files = Object.values(this.cache.files);
    const claude = await this.claudeReport(refresh);
    const prices = this.priceTable(claude.list);
    const byAccount = new Map();
    for (const e of files) {
      const id = e.kind === 'codex' ? e.account : this.o.accountOfClaudeFile({ sessionId: e.sessionId, cwd: e.cwd });
      if (!byAccount.has(id)) byAccount.set(id, []);
      byAccount.get(id).push(e);
    }
    // One card per signed-in account: config dirs logged in to the same login and organization share one plan,
    // so their limits are asked once and their chats add up; `parts` keeps what each config dir used.
    const accounts = [];
    for (const agent of ['claude', 'codex']) {
      const list = agent === 'claude' ? claude.list : this.o.codexAccounts();
      for (const group of sameAccount(list)) {
        const lead = leadOf(group);
        const files = (a) => byAccount.get(a.id) || [];
        const all = group.flatMap(files);
        // Another provider's models are not priced at Anthropic's prices, even under a Claude model's name.
        const totals = (entries, from) => (agent === 'claude' ? claudeTotals(sumRows(entries, from, 6), lead.provider ? {} : prices) : codexTotals(sumRows(entries, from, 4)));
        const limits = agent === 'claude' ? claude.limits.get(lead.id)
          : parseCodexLimits(all.map((e) => e.limits).filter(Boolean).sort((x, y) => y.ts - x.ts)[0] || null, now);
        const card = {
          id: lead.id, agent, label: lead.label, plan: limits.plan || lead.plan || null, ...(lead.provider && { provider: lead.provider }),
          spaces: [...new Set(group.flatMap((a) => a.spaces || []))], loggedIn: lead.loggedIn,
          limits,
          today: totals(all, today),
          week: totals(all, weekFrom),
        };
        if (group.length > 1) {
          card.ids = group.map((a) => a.id);
          card.parts = group.map((a) => {
            const t = totals(files(a), today);
            const w = totals(files(a), weekFrom);
            return { id: a.id, path: a.path || null, spaces: a.spaces || [], today: { cost: t.cost, tokens: t.tokens }, week: { cost: w.cost, tokens: w.tokens } };
          });
        }
        accounts.push(card);
      }
    }
    const card = await google;
    if (card) accounts.push(card);
    return { accounts, today, weekFrom, scannedAt: this.scannedAt, scanMs: this.scanMs, priced: Object.keys(prices).length > 0 };
  }
}
