// Connect a Journal entry to a sent turn. The source quotation stays independent of this link.
import { createHash } from 'node:crypto';
import { HttpError } from './util.js';

const digest = (s) => createHash('sha256').update(s.trim().replace(/\s+/gu, ' ')).digest('hex');
const stopWords = new Set(['the', 'and', 'with', 'this', 'that', 'from', 'for', 'can', 'how', 'let', 'should', 'into']);
function tokens(text) {
  const words = String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
  return new Set(words.filter((word) => !stopWords.has(word)));
}
function overlap(words, text) {
  return [...tokens(text)].filter((w) => words.has(w)).length;
}

export class JournalWork {
  constructor(journal, agents) {
    this.journal = journal;
    this.agents = agents;
    this.sending = new Set();
    this.pendingTargets = new Map();
  }

  plan(id) {
    const note = this.journal.require(id);
    const chats = this.journal.registry.list({ all: true }).filter((a) => !a.archived && a.spaceId === note.spaceId && (a.projectId || null) === note.projectId);
    const words = tokens([note.title, note.text].join(' '));
    const ranked = chats.map((a) => {
      const score = a.id === note.source?.agentId ? Infinity :
        3 * overlap(words, a.name) + overlap(words, a.lastPrompt) + overlap(words, a.lastReply);
      return { id: a.id, score };
    }).sort((a, b) => b.score - a.score);
    const best = ranked[0]?.score;
    const matches = ranked.filter((a) => best >= 3 && a.score === best).map((a) => a.id);
    const files = this.journal.view(note).attachments;
    const topicFiles = note.dictation && files.some((f) => f.excerpt) ? files.filter((f) => !f.voice?.automatic) : files;
    const draft = [note.title, note.text, ...topicFiles.map((f) => f.path)].filter(Boolean).join('\n\n');
    return { matches, draft };
  }

  rename(from, to) {
    for (const [id, target] of this.pendingTargets) if (target === from) this.pendingTargets.set(id, to);
    for (const n of this.journal.notes.values()) {
      if (n.source?.agentId !== from && n.work?.agentId !== from) continue;
      const next = { ...n };
      for (const key of ['source', 'work']) if (next[key]?.agentId === from) next[key] = { ...next[key], agentId: to };
      this.journal.save(next);
    }
  }

  async send(id, { agentId, agentKind = 'codex', text }) {
    const note = this.journal.require(id);
    if (note.work) return this.journal.view(note);
    if (this.sending.has(id)) throw new HttpError(409, { error: 'work_sending', message: 'This entry is already being sent.' });
    if (typeof text !== 'string' || !text.trim() || text.length > 200000) throw new HttpError(400, { error: 'bad_text', message: 'Enter a message of up to 200,000 characters.' });
    this.sending.add(id);
    try {
      let after = '0';
      if (agentId) {
        this.pendingTargets.set(id, agentId);
        after = (await this.agents.messages(agentId, { limit: 1 })).cursor ?? '0';
        await this.agents.send(agentId, text, true);
        agentId = this.pendingTargets.get(id);
      } else {
        const name = (note.title || note.text || 'Journal entry').trim().split('\n')[0].slice(0, 60);
        const names = new Set(this.journal.registry.list({ all: true }).filter((a) => a.spaceId === note.spaceId && !a.archived).map((a) => a.name));
        let unique = name;
        for (let i = 2; names.has(unique); i++) unique = name + ' (' + i + ')';
        const agent = await this.agents.create({ spaceId: note.spaceId, projectId: note.projectId, name: unique, agentKind, prompt: text });
        agentId = agent.id;
      }
      const next = { ...this.journal.require(id), work: { agentId, after, digest: digest(text) }, updatedAt: Date.now() };
      this.journal.save(next);
      return this.journal.view(next);
    } finally {
      this.sending.delete(id);
      this.pendingTargets.delete(id);
    }
  }

  async link(id) {
    const { work } = this.journal.require(id);
    if (!work || work.messageId) return work || null;
    const findUser = (m) => m.role === 'user' && typeof m.text === 'string' && digest(m.text) === work.digest;
    const { messages } = await this.agents.messages(work.agentId, { after: work.after, findUser });
    const m = messages.find(findUser);
    if (!m) throw new HttpError(409, { error: 'turn_pending', message: 'The chat has not recorded this message yet. Open it again shortly.' });
    const link = { agentId: work.agentId, messageId: m.id };
    this.journal.save({ ...this.journal.require(id), work: link });
    return link;
  }
}
