import { api } from './api.js';
import { agentById, upsertNote } from './state.js';

export function newJournalId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // LAN HTTP can use getRandomValues even when randomUUID needs a secure origin.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

const words = (s) => String(s || '').replace(/\s+/gu, ' ').trim();

export async function quotedMessages(agentId, quote, { signal, limit = Infinity } = {}) {
  const found = [];
  const needle = words(quote);
  let before;
  do {
    const page = await api.messages(agentId, { limit: 250, before });
    if (signal?.aborted) return [];
    for (const m of page.messages) {
      if (['user', 'assistant'].includes(m.role) && words(m.text).includes(needle)) {
        found.push(m);
        if (found.length === limit) return found;
      }
    }
    before = page.hasMore ? page.messages[0]?.id : null;
  } while (before);
  return found;
}

export async function saveJournalQuote(id, agentId, text, source, title = '') {
  const agent = agentById(agentId);
  const note = await api.createNote({ id, source, title, text, spaceId: agent?.spaceId === 'other' ? null : agent?.spaceId, projectId: agent?.projectId });
  upsertNote(note);
  return note;
}
