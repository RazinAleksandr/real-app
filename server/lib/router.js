// /api/route: pick the agent a free-text message should go to, using a one-shot haiku call.
import fs from 'node:fs';
import path from 'node:path';
import { searchChats } from './history-search.js';
import { notFound } from './launch.js';
import { discoverProjects, getSpace, loadSpaces } from './spaces.js';
import { CLAUDE_BIN, HttpError, ORBIT_HOME, relTime, run, saveState } from './util.js';

const ROUTER_DIR = path.join(ORBIT_HOME, 'router');
const TIMEOUT_MS = 25000;
const MAX_CARDS = 150;
const MAX_EXAMPLES = 20;

const SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['agent', 'new'] },
    agent: { type: 'string', description: 'id8 of the chosen agent when kind is "agent"' },
    alternatives: { type: 'array', items: { type: 'string' }, description: 'up to 3 other plausible agent id8s, best first' },
    spaceId: { type: 'string', description: 'Space of the new agent (kind "new")' },
    projectId: { type: ['string', 'null'], description: 'project id for a new agent, null for a Space-level agent' },
    name: { type: 'string', description: 'short kebab-case name for a new agent' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string', description: 'one short sentence' },
  },
  required: ['kind', 'alternatives', 'confidence', 'reason'],
};

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

export class Router {
  constructor({ registry, config, state }) {
    this.registry = registry;
    this.config = config;
    this.state = state;
  }

  // Non-archived listed agents, most recent first. Dormant agents outside every Space (scratch dirs,
  // one-off runs) are left out unless pinned; running ones stay.
  candidates() {
    return this.registry
      .list()
      .filter((a) => !a.archived && (a.spaceId !== 'other' || a.attachable || a.pinned || a.status === 'live_elsewhere'));
  }

  async route({ text, spaceId, agentId }) {
    text = String(text || '').trim();
    if (!text) throw new HttpError(400, { error: 'bad_text', message: 'text is required' });
    const space = spaceId ? getSpace(spaceId) : null;

    const eligible = this.candidates();
    // No history with config.json "features": {"sessionSearch": false}.
    const { results } = !this.config?.features?.sessionSearch ? { results: [] } : await searchChats(this.registry, { q: text.slice(0, 500), includeOther: true, limit: 8 }, { ids: eligible.map((a) => a.id), wait: 800 })
      .catch(() => ({ results: [] }));
    const matched = results.map((r) => r.agent);
    const matchedIds = new Set(matched.map(a => a.id));
    const cards = [...matched, ...eligible.filter(a => !matchedIds.has(a.id))].slice(0, MAX_CARDS);
    const byShort = new Map(cards.map((a) => [a.short, a]));
    const prompt = this.buildPrompt(text, cards, space, agentId ? this.registry.get(agentId) : null, matched);
    fs.mkdirSync(ROUTER_DIR, { recursive: true });
    const r = await run(
      CLAUDE_BIN,
      ['-p', '--model', 'haiku', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
        '--no-session-persistence', '--strict-mcp-config', '--tools', ''],
      { cwd: ROUTER_DIR, timeout: TIMEOUT_MS, input: prompt },
    );
    let out;
    try {
      const data = JSON.parse(r.stdout);
      out = data.structured_output || (typeof data.result === 'string' ? JSON.parse(data.result) : null);
    } catch {}
    if (!out || !out.kind) {
      const missing = notFound(r);
      // The palette shows the reason; what the call printed is for the log.
      if (!missing) console.error('[orbit] router:', r.timedOut ? 'timed out' : clip(r.stderr || r.stdout, 200));
      return this.fallback(cards, space, agentId, matched, `No suggestion from Claude: ${missing ? 'Claude Code is not installed' : 'it did not answer'}.`);
    }

    const map = (id8) => byShort.get(String(id8 || '').slice(0, 8).toLowerCase());
    const alternatives = (out.alternatives || []).map(map).filter(Boolean).map((a) => a.id);
    const confidence = Math.max(0, Math.min(1, Number(out.confidence) || 0));
    const reason = clip(out.reason, 300);
    if (out.kind === 'agent' && map(out.agent)) {
      const id = map(out.agent).id;
      return { target: { kind: 'agent', id }, alternatives: alternatives.filter((x) => x !== id).slice(0, 3), confidence, reason };
    }
    if (out.kind === 'new' || out.kind === 'agent') {
      const sp = getSpace(out.spaceId) || space || loadSpaces()[0];
      if (sp) {
        const proj = out.projectId && discoverProjects(sp).find((p) => p.id === out.projectId) ? out.projectId : null;
        const name = clip(String(out.name || 'new-agent').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''), 40) || 'new-agent';
        return { target: { kind: 'new', spaceId: sp.id, projectId: proj, name }, alternatives: alternatives.slice(0, 3), confidence, reason };
      }
    }
    return this.fallback(cards, space, agentId, matched, 'No suggestion from Claude: it named a chat that is not here.');
  }

  fallback(cards, space, agentId, matched, reason) {
    const pool = space ? cards.filter((a) => a.spaceId === space.id) : cards;
    const cur = agentId && this.registry.get(agentId);
    const top = matched[0] || cur || pool[0] || cards[0];
    if (matched.length) reason = 'Matched earlier conversation history.';
    const alternatives = pool.filter((a) => a !== top).slice(0, 3).map((a) => a.id);
    if (!top) {
      const sp = space || loadSpaces()[0];
      return { target: { kind: 'new', spaceId: sp?.id || null, projectId: null, name: 'new-agent' }, alternatives: [], confidence: 0, reason };
    }
    return { target: { kind: 'agent', id: top.id }, alternatives, confidence: 0, reason };
  }

  buildPrompt(text, cards, space, current, matched) {
    const now = Date.now();
    const lines = cards.map((a) =>
      [a.short, a.name, `${a.spaceId}/${a.projectId || '-'}`, a.status, relTime(a.lastActive, now), clip(a.lastPrompt, 140)].join(' | '),
    );
    const spaces = loadSpaces().map((s) => `- ${s.id} (${s.title}): projects ${discoverProjects(s).map((p) => p.id).join(', ') || '(none)'}`);
    const known = new Map(cards.map((a) => [a.id, a]));
    const examples = this.state.routerExamples
      .filter((e) => known.has(e.chosenId))
      .slice(-MAX_EXAMPLES)
      .map((e) => `- "${clip(e.text, 160)}" → ${known.get(e.chosenId).short} (${known.get(e.chosenId).name})`);
    return [
      'You are the router of Real, a workspace of long-lived Claude Code agents organised as Space → Project → Agent.',
      'Pick the single agent that should receive the user message below. An agent is a conversation that already holds context;',
      'Prefer a conversation with matching work in its history. Use its name, project, latest prompt and recency as additional evidence.',
      matched.length ? 'Local conversation history matches, strongest first: ' + matched.map(a => a.short).join(', ') : '',
      space ? `The user is currently in Space "${space.id}" (${space.title}): prefer agents of that Space unless the message clearly belongs elsewhere.` : '',
      current ? `The user is currently looking at agent ${current.short} (${current.name}); choose it if the message continues that thread.` : '',
      'If the message asks about the whole Space (overview, status of everything, what is blocked), prefer its most recent Space-level agent (project "-").',
      'If no agent fits, answer kind "new" with spaceId, projectId (from the list, or null for Space-level) and a short kebab-case name.',
      'Give up to 3 alternatives (id8s), best first, and a confidence between 0 and 1.',
      '',
      'Spaces:',
      ...spaces,
      '',
      examples.length ? 'Past choices made by the user (message → agent):' : '',
      ...examples,
      examples.length ? '' : '',
      'Agents (id8 | name | space/project | status | last active | last prompt):',
      ...lines,
      '',
      'User message:',
      clip(text, 4000),
    ].filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n');
  }

  feedback({ text, chosenId }) {
    const a = this.registry.get(chosenId);
    if (!text || !a) throw new HttpError(400, { error: 'bad_feedback', message: 'text and a known chosenId are required' });
    this.state.routerExamples.push({ text: clip(text, 300), chosenId: a.id, name: a.name, spaceId: a.spaceId, at: Date.now() });
    if (this.state.routerExamples.length > 50) this.state.routerExamples.splice(0, this.state.routerExamples.length - 50);
    saveState(this.state);
    return { ok: true };
  }
}
