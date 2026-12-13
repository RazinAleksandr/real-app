// Work on This: the chats a note fits (its project's chats, ranked by the words they share with it; the chat it quotes
// first), and the chat it went to. The page attaches the note to that chat's message (nothing is sent for the user);
// the note remembers where it went (work: { agentId, at }).
import { HttpError } from './util.js';

const stopWords = new Set(['the', 'and', 'with', 'this', 'that', 'from', 'for', 'can', 'how', 'let', 'should', 'into']);
function tokens(text) {
  const words = String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
  return new Set(words.filter((word) => !stopWords.has(word)));
}
function overlap(words, text) {
  return [...tokens(text)].filter((w) => words.has(w)).length;
}

export class JournalWork {
  constructor(journal) {
    this.journal = journal;
  }

  // → { matches: [chat id] }: the chats of the note's project that fit it best (the quoted chat always does).
  plan(id) {
    const note = this.journal.require(id);
    const chats = this.journal.registry.list({ all: true }).filter((a) => !a.archived && a.spaceId === note.spaceId && (a.projectId || null) === (note.projectId || null));
    const words = tokens([note.title, note.text, note.source?.quote].join(' '));
    const ranked = chats.map((a) => {
      const score = a.id === note.source?.agentId ? Infinity :
        3 * overlap(words, a.name) + overlap(words, a.lastPrompt) + overlap(words, a.lastReply);
      return { id: a.id, score };
    }).sort((a, b) => b.score - a.score);
    const best = ranked[0]?.score;
    return { matches: ranked.filter((a) => best >= 3 && a.score === best).map((a) => a.id) };
  }

  // The note went to this chat's message (attached by the page).
  handoff(id, agentId) {
    const note = this.journal.require(id);
    if (typeof agentId !== 'string' || !this.journal.registry.get(agentId)) throw new HttpError(400, { error: 'bad_chat', message: 'Choose a chat to work on this note in.' });
    const next = { ...note, work: { agentId, at: Date.now() }, updatedAt: Date.now() };
    this.journal.save(next);
    return this.journal.view(next);
  }

  // A chat renamed (Codex threads change ids): the notes that quote it or went to it follow.
  rename(from, to) {
    for (const n of this.journal.notes.values()) {
      if (n.source?.agentId !== from && n.work?.agentId !== from) continue;
      const next = { ...n };
      for (const key of ['source', 'work']) if (next[key]?.agentId === from) next[key] = { ...next[key], agentId: to };
      this.journal.save(next);
    }
  }
}
