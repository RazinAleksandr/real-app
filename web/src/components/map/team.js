// Who leads whom on the Map: a lead chat and its helpers, and where each piece of work stands. Pure functions.
//   links   [{ source, target, since, at }] messages between chats (GET /api/graph, `delegates`): the first and the last
//   parent  the chat that created this one
import { stateOf } from '../../lib.js';

// Where a piece of work stands, in the order a team is summed up.
export const WORK = ['needs', 'failed', 'working', 'quiet', 'reported', 'idle'];

// The groups of a team's list, in the order a person needs them: what waits for you, what broke, what runs, what stopped
// (reported or not) within the last day, and the rest. Only what waits for you or runs stays up whatever its age.
export const GROUPS = ['needs', 'failed', 'working', 'recent', 'older'];
export const GROUP_LABEL = { needs: 'Needs you', failed: 'Failed', working: 'Working', recent: 'Recent' };
const RECENT_MS = 24 * 3600e3;
export const groupOf = (h, now) =>
  (h.work === 'needs' || h.work === 'working' ? h.work : now - lastOf(h) > RECENT_MS ? 'older' : h.work === 'failed' ? 'failed' : 'recent');

export const WORK_LABEL = {
  needs: 'Needs you', failed: 'Failed', quiet: 'No report', working: 'Working', reported: 'Reported back', idle: 'Idle',
};
const SUMMARY = { needs: 'needs you', failed: 'failed', quiet: 'no report', working: 'working', reported: 'reported', idle: 'idle' };

function workOf(a, asked, replied) {
  const s = stateOf(a);
  if (s === 'needs_input') return 'needs';
  if (s === 'failed') return 'failed';
  if (s === 'working') return 'working';
  if (replied && replied >= (asked || 0)) return 'reported';
  return asked ? 'quiet' : 'idle';
}

// → Map lead id -> { lead, helpers: [{ id, agent, work, asked, replied }], counts, waits }
export function teamsOf(agents, links) {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const at = new Map(links.map((l) => [`${l.source}>${l.target}`, l.at || 0]));
  const since = new Map(links.map((l) => [`${l.source}>${l.target}`, l.since || null]));
  const out = new Map(); // how many chats each one wrote to
  for (const l of links) out.set(l.source, (out.get(l.source) || 0) + 1);
  const pairs = new Map();
  const pair = (lead, helper) => {
    if (lead !== helper && byId.has(lead) && byId.has(helper) && !pairs.has(`${helper}>${lead}`)) pairs.set(`${lead}>${helper}`, [lead, helper]);
  };
  for (const a of agents) if (a.parent) pair(a.parent, a.id);
  for (const { source: s, target: t } of links) {
    if (pairs.has(`${s}>${t}`) || pairs.has(`${t}>${s}`)) continue;
    if (!at.has(`${t}>${s}`)) {
      pair(s, t);
      continue;
    }
    // both wrote: the lead wrote first; not known (an older record) = the one that writes to more chats
    const [there, back] = [since.get(`${s}>${t}`), since.get(`${t}>${s}`)];
    if (there && back ? there <= back : out.get(s) >= out.get(t)) pair(s, t);
    else pair(t, s);
  }
  const teams = new Map();
  for (const [lead, id] of pairs.values()) {
    if (!teams.has(lead)) teams.set(lead, { lead, helpers: [], counts: {} });
    const asked = at.get(`${lead}>${id}`) || null;
    const replied = at.get(`${id}>${lead}`) || null;
    const agent = byId.get(id);
    teams.get(lead).helpers.push({ id, agent, asked, replied, work: workOf(agent, asked, replied) });
  }
  const now = Date.now();
  for (const t of teams.values()) {
    t.helpers.sort((x, y) => GROUPS.indexOf(groupOf(x, now)) - GROUPS.indexOf(groupOf(y, now)) || lastOf(y) - lastOf(x));
    for (const h of t.helpers) t.counts[h.work] = (t.counts[h.work] || 0) + 1;
  }
  return teams;
}

// The links after one more message ({ source, target, at }).
export function withTalk(links, { source, target, at }) {
  const old = links.find((l) => l.source === source && l.target === target);
  return [...links.filter((l) => l !== old), { source, target, since: old ? old.since : at, at }];
}
export const lastOf = (h) => Math.max(h.asked || 0, h.replied || 0, h.agent.lastActive || 0);

// Lists that hold still while a person looks at them: an item keeps its place in its group, and one that is new to the
// group goes where its time puts it. `before` is the last result (group -> ids), null for a fresh order.
export function settle(items, { group, time, id }, before) {
  const out = new Map();
  for (const x of items) out.set(group(x), [...(out.get(group(x)) || []), x]);
  for (const [g, list] of out) {
    const old = before?.get(g) || [];
    const kept = list.filter((x) => old.includes(id(x))).sort((a, b) => old.indexOf(id(a)) - old.indexOf(id(b)));
    for (const x of list.filter((y) => !old.includes(id(y))).sort((a, b) => time(b) - time(a))) {
      const at = kept.findIndex((y) => time(y) < time(x));
      kept.splice(at < 0 ? kept.length : at, 0, x);
    }
    out.set(g, kept);
  }
  return out;
}
export const idsOf = (groups, id) => new Map([...groups].map(([g, list]) => [g, list.map(id)]));

// "2 need you · 3 working · 6 reported"
export const teamSummary = (counts) =>
  WORK.filter((w) => counts[w]).map((w) => `${counts[w]} ${w === 'needs' && counts[w] > 1 ? 'need you' : SUMMARY[w]}`.replace(/ /g, '\u00a0')).join(' · ');

// The team a chat belongs to: its own when it leads one, else its (busiest) lead's.
export function teamOfChat(teams, id) {
  if (!id) return null;
  if (teams.has(id)) return teams.get(id);
  return [...teams.values()].filter((t) => t.helpers.some((h) => h.id === id)).sort((a, b) => b.helpers.length - a.helpers.length)[0] || null;
}
