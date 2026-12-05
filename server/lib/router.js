// /api/route: pick the agent a free-text message should go to, using a one-shot haiku call.
import fs from 'node:fs';
import path from 'node:path';
import { discoverProjects, getSpace, loadSpaces } from './spaces.js';
import { CLAUDE_BIN, HttpError, ORBIT_HOME, relTime, run, saveState } from './util.js';

const ROUTER_DIR = path.join(ORBIT_HOME, 'router');
const TIMEOUT_MS = 25000;
const MAX_CARDS = 150;
const MAX_EXAMPLES = 20;

const SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['agent', 'new', 'orchestrator'] },
    agent: { type: 'string', description: 'id8 of the chosen agent when kind is "agent"' },
    alternatives: { type: 'array', items: { type: 'string' }, description: 'up to 3 other plausible agent id8s, best first' },
    spaceId: { type: 'string', description: 'Space of the new agent (kind "new") or of the orchestrator' },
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
      .filter((a) => !a.archived && (a.spaceId !== 'other' || a.attachable || a.pinned || a.status === 'live_elsewhere'))
      .slice(0, MAX_CARDS);
  }

  orchestratorOf(spaceId) {
    return this.registry.list({ space: spaceId, all: true }).find((a) => a.role === 'orchestrator' && !a.archived) || null;
  }

  async route({ text, spaceId, agentId, mode = 'auto' }) {
    text = String(text || '').trim();
    if (!text) throw new HttpError(400, { error: 'bad_text', message: 'text is required' });
    const space = spaceId ? getSpace(spaceId) : null;

    if (mode === 'orchestrator') {
      if (!space) throw new HttpError(400, { error: 'bad_space', message: 'orchestrator mode needs spaceId' });
      const orchs = this.registry.list({ space: space.id, all: true }).filter((a) => a.role === 'orchestrator' && !a.archived);
      if (orchs.length) {
        return { target: { kind: 'agent', id: orchs[0].id }, alternatives: orchs.slice(1, 4).map((a) => a.id), confidence: 1, reason: 'Space orchestrator' };
      }
      return {
        target: { kind: 'new', spaceId: space.id, projectId: null, name: 'orchestrator', role: 'orchestrator' },
        alternatives: [],
        confidence: 1,
        reason: 'This Space has no orchestrator yet',
      };
    }

    const cards = this.candidates();
    const byShort = new Map(cards.map((a) => [a.short, a]));
    const prompt = this.buildPrompt(text, cards, space, agentId ? this.registry.get(agentId) : null);
    fs.mkdirSync(ROUTER_DIR, { recursive: true });
    const r = await run(
      CLAUDE_BIN,
      ['-p', '--model', 'haiku', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
        '--no-session-persistence', '--strict-mcp-config', '--tools', ''],
      { cwd: ROUTER_DIR, timeout: TIMEOUT_MS, input: prompt },
    );
    if (r.timedOut) return this.fallback(cards, space, agentId, 'router timed out');
    let out;
    try {
      const data = JSON.parse(r.stdout);
      out = data.structured_output || (typeof data.result === 'string' ? JSON.parse(data.result) : null);
    } catch {}
    if (!out || !out.kind) return this.fallback(cards, space, agentId, `router failed: ${clip(r.stderr || r.stdout, 200)}`);

    const map = (id8) => byShort.get(String(id8 || '').slice(0, 8).toLowerCase());
    const alternatives = (out.alternatives || []).map(map).filter(Boolean).map((a) => a.id);
    const confidence = Math.max(0, Math.min(1, Number(out.confidence) || 0));
    const reason = clip(out.reason, 300);
    if (out.kind === 'agent' && map(out.agent)) {
      const id = map(out.agent).id;
      return { target: { kind: 'agent', id }, alternatives: alternatives.filter((x) => x !== id).slice(0, 3), confidence, reason };
    }
    if (out.kind === 'orchestrator') {
      const sp = getSpace(out.spaceId) || space;
      if (sp) {
        const orch = this.orchestratorOf(sp.id);
        return { target: { kind: 'orchestrator', spaceId: sp.id, id: orch ? orch.id : null }, alternatives: alternatives.slice(0, 3), confidence, reason };
      }
    }
    if (out.kind === 'new' || out.kind === 'orchestrator' || out.kind === 'agent') {
      const sp = getSpace(out.spaceId) || space || loadSpaces()[0];
      if (sp) {
        const proj = out.projectId && discoverProjects(sp).find((p) => p.id === out.projectId) ? out.projectId : null;
        const name = clip(String(out.name || 'new-agent').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''), 40) || 'new-agent';
        return { target: { kind: 'new', spaceId: sp.id, projectId: proj, name }, alternatives: alternatives.slice(0, 3), confidence, reason };
      }
    }
    return this.fallback(cards, space, agentId, 'router returned an unknown agent');
  }

  fallback(cards, space, agentId, reason) {
    const pool = space ? cards.filter((a) => a.spaceId === space.id) : cards;
    const cur = agentId && this.registry.get(agentId);
    const top = cur || pool[0] || cards[0];
    const alternatives = pool.filter((a) => a !== top).slice(0, 3).map((a) => a.id);
    if (!top) {
      const sp = space || loadSpaces()[0];
      return { target: { kind: 'new', spaceId: sp?.id || null, projectId: null, name: 'new-agent' }, alternatives: [], confidence: 0, reason };
    }
    return { target: { kind: 'agent', id: top.id }, alternatives, confidence: 0, reason };
  }

  buildPrompt(text, cards, space, current) {
    const now = Date.now();
    const lines = cards.map((a) =>
      [a.short, a.name, `${a.spaceId}/${a.projectId || '-'}`, a.role === 'orchestrator' ? `${a.status},orchestrator` : a.status, relTime(a.lastActive, now), clip(a.lastPrompt, 140)].join(' | '),
    );
    const spaces = loadSpaces().map((s) => `- ${s.id} (${s.title}): projects ${discoverProjects(s).map((p) => p.id).join(', ') || '(none)'}`);
    const known = new Map(cards.map((a) => [a.id, a]));
    const examples = this.state.routerExamples
      .filter((e) => known.has(e.chosenId))
      .slice(-MAX_EXAMPLES)
      .map((e) => `- "${clip(e.text, 160)}" → ${known.get(e.chosenId).short} (${known.get(e.chosenId).name})`);
    return [
      'You are the router of Orbit, a workspace of long-lived Claude Code agents organised as Space → Project → Agent.',
      'Pick the single agent that should receive the user message below. An agent is a conversation that already holds context;',
      'prefer the one whose recent topic (name, last prompt) matches, in the matching project, recently active.',
      space ? `The user is currently in Space "${space.id}" (${space.title}): prefer agents of that Space unless the message clearly belongs elsewhere.` : '',
      current ? `The user is currently looking at agent ${current.short} (${current.name}); choose it if the message continues that thread.` : '',
      'If the message asks about the whole Space (overview, status of everything, what is blocked), answer kind "orchestrator" with that spaceId.',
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
