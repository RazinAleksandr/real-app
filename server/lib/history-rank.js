// Rank chats for a search. Two kinds of evidence, each a share of the query between 0 and 1, added up:
//   - what the chat is about: BM25F over the chat as one document with three fields, its label (name, project,
//     Space), the user's prompts and the agent's replies, a term counted once per message. A chat whose messages keep
//     coming back to the words outranks a long chat that mentions everything now and then (a coordinating chat);
//   - one message that says it: the share of the query (rare words weigh more) found in the chat's best message,
//     so "the chat where we sent birthday wishes" finds the one message even in a long chat.
// Shared by the search worker (hits from the on-disk index) and the fixture world (`searchMessages`).
import { matchText, snippet } from './history-text.js';

// Standard BM25 saturation and length normalisation.
const K1 = 1.2;
const B = 0.75;
// Prompts say what was asked; replies are long and repeat the context. A word of the chat's name counts in full: the
// name says what the whole chat is about.
const WEIGHT = { user: 1.5, assistant: 1 };

const idfOf = (n, total) => Math.log(1 + (total - n + 0.5) / (n + 0.5));

// chats: [{id, label, name, lastActive, user, assistant}] (user/assistant: how many messages of each). evidence:
//   counts: Map chat → [{user, assistant}], per term, how many of the chat's messages have it;
//   best(weights) → Map chat → {key, mask}: the chat's message with the most weight of terms (term i → bit i).
// → [{id, score, mask, best: messageKey|null, nameRanges}], best first; only chats that match something.
export function rankChats(terms, chats, { counts, best: bestOf }, { latest = false, limit = 20 } = {}) {
  if (!terms.length || !chats.length) return [];
  const T = terms.length;
  const bits = terms.map((_, i) => 1 << i);
  // Messages and chats that have each term.
  const messages = chats.reduce((s, c) => s + (c.user || 0) + (c.assistant || 0), 0) || 1;
  const labels = new Map(chats.map((c) => [c.id, matchText(c.label, terms).mask]));
  const msgDf = new Array(T).fill(0);
  const chatDf = new Array(T).fill(0);
  for (const c of chats) {
    const per = counts.get(c.id);
    for (let i = 0; i < T; i++) {
      const n = (per?.[i].user || 0) + (per?.[i].assistant || 0);
      msgDf[i] += n;
      if (n || labels.get(c.id) & bits[i]) chatDf[i]++;
    }
  }
  const idfChat = chatDf.map((n) => idfOf(n, chats.length));
  const idfMsg = msgDf.map((n) => idfOf(n, messages));
  const sumChat = idfChat.reduce((a, b) => a + b, 0) || 1;
  const sumMsg = idfMsg.reduce((a, b) => a + b, 0) || 1;
  const share = (mask) => idfMsg.reduce((s, w, i) => s + (mask & bits[i] ? w : 0), 0) / sumMsg;
  const best = bestOf(idfMsg); // the label counts as one message, below
  const avg = (k) => Math.max(1, chats.reduce((s, c) => s + (c[k] || 0), 0) / chats.length);
  const avgUser = avg('user');
  const avgAssistant = avg('assistant');
  const all = (1 << T) - 1;
  const out = [];
  for (const c of chats) {
    const label = labels.get(c.id);
    const per = counts.get(c.id);
    const normUser = 1 - B + B * ((c.user || 0) / avgUser);
    const normAssistant = 1 - B + B * ((c.assistant || 0) / avgAssistant);
    let about = 0, mask = 0;
    for (let i = 0; i < T; i++) {
      const p = per?.[i];
      const inLabel = label & bits[i] ? 1 : 0;
      if (!inLabel && !p?.user && !p?.assistant) continue;
      mask |= bits[i];
      const tf = WEIGHT.user * (p?.user || 0) / normUser + WEIGHT.assistant * (p?.assistant || 0) / normAssistant;
      about += idfChat[i] * (inLabel ? 1 : tf / (K1 + tf));
    }
    if (!mask) continue; // none of the words
    const b = best.get(c.id);
    const one = Math.max(b ? share(b.mask) : 0, share(label));
    out.push({ id: c.id, score: about / sumChat + one, mask, complete: mask === all, at: c.lastActive || 0, name: c.name, best: b?.key ?? null });
  }
  // "The last chat about X": the newest of the chats that have every word, then the rest by relevance.
  out.sort((a, b) => (latest && b.complete - a.complete) || (latest && a.complete && b.at - a.at) || b.score - a.score || b.at - a.at);
  return out.slice(0, limit).map(({ id, score, mask, best: key, name }) => ({ id, score, mask, best: key, nameRanges: matchText(name || '', terms).ranges.map(([a, b]) => [a, b]) }));
}

// Search messages held in memory (the fixture world, tests). docs: [{chat: {id, label, name, lastActive}, messages:
// [{role: 'user'|'assistant', text, at}]}] → [{id, nameRanges, snippet}] like the worker's answer.
export function searchMessages(terms, docs, opts = {}) {
  const hits = new Map(); // message key → {chat, mask}
  const texts = new Map();
  const counts = new Map();
  const chats = docs.map(({ chat, messages }) => {
    let user = 0, assistant = 0;
    const per = terms.map(() => ({ user: 0, assistant: 0 }));
    messages.forEach((m, i) => {
      const role = m.role === 'user' ? 'user' : 'assistant';
      if (role === 'user') user++; else assistant++;
      const { mask } = matchText(m.text, terms);
      if (!mask) return;
      terms.forEach((_, t) => { if (mask & (1 << t)) per[t][role]++; });
      const key = `${chat.id}:${i}`;
      hits.set(key, { chat: chat.id, mask });
      texts.set(key, m);
    });
    counts.set(chat.id, per);
    return { ...chat, user, assistant };
  });
  const best = (weights) => {
    const out = new Map();
    for (const [key, h] of hits) {
      const w = weights.reduce((s, x, i) => s + (h.mask & (1 << i) ? x : 0), 0);
      const b = out.get(h.chat);
      if (!b || w > b.w) out.set(h.chat, { key, mask: h.mask, w });
    }
    return out;
  };
  return rankChats(terms, chats, { counts, best }, opts).map((r) => {
    const m = r.best != null ? texts.get(r.best) : null;
    if (!m) return { id: r.id, nameRanges: r.nameRanges, snippet: null };
    const { terms: _, ...snip } = snippet(m.text, terms);
    return { id: r.id, nameRanges: r.nameRanges, snippet: { ...snip, role: m.role, at: m.at || null } };
  });
}
