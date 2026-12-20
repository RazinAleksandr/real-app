// Which checks of the web smoke (smoke.mjs) run in this process. SMOKE_SHARD=k/N runs part k of N (CI runs the parts
// in parallel; together they run every check once), SMOKE_GROUP=webkit|chromium the checks that use WebKit too or the
// others, SMOKE_ONLY=<words> the checks whose name, as written in smoke.mjs, has these words (case ignored), with the
// checks they depend on.
//
// The parts are made of units: the top-level statements of smoke.mjs's main block that call check(). A unit runs whole
// in one part, so the checks of a block or a loop that share its page or context stay together. The units that use the
// shared `page` (directly or through a helper declared at the top) leave its state to each other, so they all run, in
// order, in part 1. The other units are spread by duration (smoke-times.json, measured on macos-latest; a unit missing
// there is estimated from its length), the longest first, each to the part with the least so far.
import { parseSync } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const walk = (node, visit, parent) => {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const key in node) {
    const v = node[key];
    if (Array.isArray(v)) v.forEach((c) => walk(c, visit, node));
    else if (v && typeof v.type === 'string') walk(v, visit, node);
  }
};
// The names a piece of code refers to (not property names).
const refs = (node) => {
  const names = new Set();
  walk(node, (x, p) => {
    if (x.type !== 'Identifier') return;
    if (p?.type === 'MemberExpression' && p.property === x && !p.computed) return;
    if (p?.type === 'Property' && p.key === x && !p.computed && !p.shorthand) return;
    names.add(x.name);
  });
  return names;
};

export function smokePlan(file, env = process.env) {
  const src = readFileSync(file, 'utf8');
  const { program } = parseSync(path.basename(file), src);
  const lineAt = [];
  for (let i = 0, line = 1; i <= src.length; i++) {
    lineAt[i] = line;
    if (src[i] === '\n') line++;
  }
  const main = program.body.find((s) => s.type === 'TryStatement');
  if (!main) throw new Error(`${file}: no main try block`);

  // What a name declared at the top leads to, directly or through the helpers it uses: the shared page or state other
  // units may change (a top-level `let`); WebKit, launched here or by the keyboard walks of windows.mjs.
  const top = new Map();
  for (const s of [...program.body, ...main.block.body]) {
    if (s.type === 'VariableDeclaration') for (const d of s.declarations) if (d.id.type === 'Identifier') top.set(d.id.name, { kind: s.kind, node: d });
    if (s.type === 'FunctionDeclaration') top.set(s.id.name, { kind: 'function', node: s });
  }
  const leadsTo = (goal) => {
    const memo = new Map();
    const reach = (name, seen = new Set()) => {
      if (goal.names.includes(name)) return true;
      if (name === 'check' || !top.has(name) || seen.has(name)) return false; // check() uses the page only for a failure's screenshot
      if (memo.has(name)) return memo.get(name);
      seen.add(name);
      const { kind, node } = top.get(name);
      const r = (goal.lets && (kind === 'let' || kind === 'var')) || [...refs(node)].some((n) => n !== name && reach(n, seen));
      memo.set(name, r);
      return r;
    };
    return (node) => [...refs(node)].some((n) => reach(n));
  };
  const sharesPage = leadsTo({ names: ['page'], lets: true });
  const usesWebKit = leadsTo({ names: ['webkit', 'keepsKeyboard', 'picksOverNote', 'typesAfterTabKeys'] });

  const units = [];
  const keys = new Map();
  for (const s of main.block.body) {
    const names = [];
    walk(s, (x) => {
      if (x.type !== 'CallExpression' || x.callee.type !== 'Identifier' || x.callee.name !== 'check') return;
      const a = x.arguments[0]; // its name as written: a string, or a template with its ${…} as they stand
      names.push(a.type === 'Literal' ? String(a.value) : a.type === 'TemplateLiteral' ? a.quasis.map((q, i) => q.value.cooked + (a.expressions[i] ? src.slice(a.expressions[i].start - 2, a.expressions[i].end + 1) : '')).join('') : src.slice(a.start, a.end));
    });
    if (!names.length) continue;
    if (/Declaration/.test(s.type)) throw new Error(`${file}:${lineAt[s.start]}: a declaration that calls check() cannot be split into parts`);
    const base = createHash('sha1').update(names[0]).digest('hex').slice(0, 8);
    const n = (keys.get(base) || 0) + 1;
    keys.set(base, n);
    units.push({
      start: s.start,
      end: s.end,
      from: lineAt[s.start],
      to: lineAt[s.end],
      key: n > 1 ? `${base}-${n}` : base,
      names: names.map((t) => t.toLowerCase()),
      shared: sharesPage(s),
      webkit: usesWebKit(s),
    });
  }

  // Durations, measured; the rest estimated from their lines at the measured rate.
  const timesFile = path.join(path.dirname(file), 'smoke-times.json');
  const times = existsSync(timesFile) ? JSON.parse(readFileSync(timesFile, 'utf8')) : {};
  const known = units.filter((u) => typeof times[u.key] === 'number');
  const lines = (u) => u.to - u.from + 1;
  const rate = known.length ? known.reduce((a, u) => a + times[u.key], 0) / known.reduce((a, u) => a + lines(u), 0) : 0.1;
  for (const u of units) u.seconds = typeof times[u.key] === 'number' ? times[u.key] : lines(u) * rate;

  const shard = env.SMOKE_SHARD || '';
  const m = shard.match(/^(\d+)\/(\d+)$/);
  if (shard && !(m && +m[1] >= 1 && +m[1] <= +m[2])) throw new Error(`SMOKE_SHARD=${shard}: expected k/N, 1 ≤ k ≤ N`);
  const [part, parts] = m ? [+m[1], +m[2]] : [1, 1];
  // SMOKE_GROUP=webkit: the units that use WebKit too (they need the Mac's WebKit, so CI runs them on macOS);
  // SMOKE_GROUP=chromium: the rest, Chromium only (CI runs them on Linux, the page told it is on a Mac).
  const group = env.SMOKE_GROUP || '';
  if (group && !['webkit', 'chromium'].includes(group)) throw new Error(`SMOKE_GROUP=${group}: expected webkit or chromium`);
  const inGroup = (u) => !group || u.webkit === (group === 'webkit');
  const load = Array(parts).fill(0);
  for (const u of units) u.part = 0;
  for (const u of units.filter((u) => u.shared && inGroup(u))) {
    u.part = 1;
    load[0] += u.seconds;
  }
  for (const u of units.filter((u) => !u.shared && inGroup(u)).sort((a, b) => b.seconds - a.seconds || a.from - b.from)) {
    const k = load.indexOf(Math.min(...load));
    u.part = k + 1;
    load[k] += u.seconds;
  }

  const only = (env.SMOKE_ONLY || '').trim().toLowerCase();
  const picked = new Set(units.filter((u) => u.part === part && (!only || u.names.some((n) => n.includes(only)))));
  if (only) {
    const last = Math.max(-1, ...units.filter((u) => picked.has(u) && u.shared).map((u) => units.indexOf(u)));
    units.forEach((u, i) => u.shared && i < last && u.part === part && picked.add(u)); // the shared page's state before
  }
  const unitAt = (line) => units.find((u) => u.from <= line && line <= u.to);
  const ran = new Map(); // unit → seconds its checks took here
  // smoke.mjs as it runs here: the units of other parts are blank lines, so every line keeps its number.
  let source = null;
  if (picked.size < units.length) {
    source = src;
    for (const u of [...units].reverse()) if (!picked.has(u)) source = source.slice(0, u.start) + src.slice(u.start, u.end).replace(/[^\n]/g, '') + source.slice(u.end);
  }

  return {
    label: [group, m && `part ${part}/${parts}`, only && `SMOKE_ONLY="${env.SMOKE_ONLY.trim()}"`].filter(Boolean).join(', '),
    estimate: load[part - 1],
    units,
    source,
    // The time of the check that is being called, by the line that calls check() (in smoke.mjs or its copy).
    took(ms) {
      const callers = new Error().stack.split('\n').filter((l) => /\/\.?smoke(-part-\d+)?\.mjs:\d+/.test(l));
      const u = unitAt(Number(callers[1]?.match(/:(\d+):\d+\)?$/)?.[1]));
      if (u) ran.set(u, (ran.get(u) || 0) + ms / 1000);
    },
    // SMOKE_TIMES=1: write the measured durations of the units that ran into smoke-times.json (on macos-latest, for CI).
    saveTimes() {
      if (!env.SMOKE_TIMES) return;
      const out = existsSync(timesFile) ? JSON.parse(readFileSync(timesFile, 'utf8')) : {};
      for (const [u, s] of ran) out[u.key] = Math.round(s * 10) / 10;
      const live = new Set(units.map((u) => u.key));
      const sorted = Object.fromEntries(Object.keys(out).filter((k) => live.has(k)).sort().map((k) => [k, out[k]]));
      writeFileSync(timesFile, JSON.stringify(sorted, null, 1) + '\n');
    },
  };
}
