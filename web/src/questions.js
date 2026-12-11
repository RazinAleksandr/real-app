// Questions about the chat list and conversation history, in English and Russian.
//   "who needs me?"                  / "кому я нужен?"            → chats waiting for an answer, then failed ones
//   "what was done today?"           / "что сделано сегодня?"     → chats active since midnight, each with its last reply
//   "open the last chat about X"     / "последний чат про X"      → the newest chats that mention X
// A phrase is a question only when it has one of these shapes; anything else is routed or searched as before.
// With session search on (config "features": {"sessionSearch": true}) the server searches the conversations for X and
// more phrasings count ("the session where we …"); off, the chat list answers it from names and last messages.

import { messagePreview } from './markdown.js';

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»"“”„'’`]/g, (c) => (c === '’' || c === "'" ? "'" : ''))
    .replace(/[?!,;:]+|(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const NEEDS = [
  /^(who|which chats?|what chats?|who else|does anyone|does anybody|is anyone|is anybody|anyone|anybody)( still)? (needs?|is waiting for|are waiting for|waits? for|waiting for|wants?) (me|my input|input|an answer|my answer|my attention|attention)$/,
  /^(who's|whos|who is|who are|anyone|anybody|is anyone|is anybody) (still )?waiting( for me| on me)?$/,
  /^(waiting for me|needs me|needs input|needs you|needs attention|need me)$/,
  /^(кому|где)( я)? нуж(ен|на|ны|но)( я)?( сейчас)?$/,
  /^(кто|что|какие чаты|какие|кто-нибудь|кто нибудь|кто-то|кто то)( меня)? (еще )?жд(е|у)т( меня)?( ответа| моего ответа)?$/,
  /^(я кому-нибудь нужен|я кому-то нужен|я кому нибудь нужен|ждут ответа|ждут меня|кто ждет ответа)$/,
];

const TODAY_WORD = /(^|\s)(today|today's|todays|сегодня|за сегодня|за день|итоги дня)(\s|$)/;
const TODAY_START = /^(what|what's|whats|done|today|today's|todays|show|summary|recap|что|итоги|сегодня|покажи|сводка|чем)(\s|$)/;
const NOT_A_QUESTION = /(^|\s)(should|need|needs|must|will|plan|to do|gonna|нужно|надо|должен|должны|план|сделай|сделать|будем)(\s|$)/;

// The topic after "about": the chat is the newest one that mentions it. The first ones only with session search.
const HISTORY_ABOUT = [
  /^(?:(?:please )?(?:open|show|find|search for|look for|take me to|pull up|where is|where's|i'm looking for|i am looking for|i want to find|i need to find)(?: me)? )?(?:(?:a|the|that|my|our|which|what|last|latest|recent) )*(?:chats?|sessions?|conversations?|threads?) (?:where|in which|when|that mentioned|about|regarding|on) (.+)$/,
  /^(?:in )?which (?:chat|session|thread|conversation) did (?:we|i) (.+)$/,
  /^where did (?:we|i) (.+)$/,
  /^(?:(?:найди|покажи|открой|ищу)(?: мне)? )?(?:(?:мой|наш|тот|ту) )?(?:чат|сесси[юя]|разговор|диалог) (?:где|в котор(?:ом|ой)|про|об?) (.+)$/,
];
const ABOUT = [
  /^(?:(?:please )?(?:open|show|find|go to|jump to|take me to|where is|where's)(?: me)? )?(?:the |my )?(?:last|latest|recent|newest|most recent) (?:chat|conversation|session|thread) (?:about|on|regarding|re|with|for) (.+)$/,
  /^(?:please )?(?:open|show|find|go to|jump to|take me to|where is|where's)(?: me)? (?:the |my )?(?:chat|conversation|session|thread) (?:about|on|regarding|re) (.+)$/,
  /^where (?:did|do) (?:we|i) (?:talk|discuss|work on|chat)(?: about)? (.+)$/,
  /^(?:(?:открой|покажи|найди|где)(?: мне)? )?(?:мой |наш )?(?:последний|последнюю|недавний|недавнюю|свежий|свежую|прошлый|прошлую) (?:чат|разговор|сессию|сессия|беседу|диалог) (?:про|о|об|обо|по|насчет|с) (.+)$/,
  /^(?:открой|покажи|найди|где)(?: мне)? (?:мой |наш )?(?:чат|разговор|сессию|беседу|диалог) (?:про|о|об|обо|насчет) (.+)$/,
  /^где (?:мы |я )?(?:обсуждали|говорили|работали над|делали)(?: про| о| об| над)? (.+)$/,
];

const STOP = new Set(['the', 'a', 'an', 'my', 'our', 'this', 'that', 'мой', 'наш', 'этот', 'эту', 'тот']);

// → { kind: 'needs' } | { kind: 'today' } | { kind: 'about', topic, latest } | null. history: session search is on.
export function parseQuestion(text, { history = false } = {}) {
  const q = norm(text);
  if (!q || q.length > (history ? 2000 : 120)) return null;
  if (NEEDS.some((re) => re.test(q))) return { kind: 'needs' };
  if (TODAY_WORD.test(q) && TODAY_START.test(q) && !NOT_A_QUESTION.test(q) && q.split(' ').length <= 7) return { kind: 'today' };
  for (const re of history ? [...HISTORY_ABOUT, ...ABOUT] : ABOUT) {
    const m = q.match(re);
    if (m && m[1].trim()) return { kind: 'about', topic: m[1].trim(), latest: /(?:last|latest|recent|newest|последн|недавн|свеж|прошл)/.test(q.slice(0, -m[1].length)) };
  }
  return null;
}

// A word matches the start of a word in the text, give or take an ending ("авторизацию" finds "авторизация").
const stem = (w) => (w.length > 4 ? w.slice(0, Math.max(4, w.length - 2)) : w);
function topicTerms(topic) {
  return norm(topic)
    .split(' ')
    .filter((w) => w.length >= 2 && !STOP.has(w))
    .map(stem);
}

const firstLine = (s, n = 140) => {
  const t = messagePreview(s, { plain: true }).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const startOfDay = (now) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// → { title, items: [{ agent, detail }], empty } for the palette.
// "about" is answered here only with session search off: by the chat's name, project, Space and last messages.
export function answerQuestion(question, agents, { now = Date.now(), spaceTitle = (id) => id } = {}) {
  const byNewest = (a, b) => (b.lastActive || 0) - (a.lastActive || 0);
  if (question.kind === 'needs') {
    const waiting = agents.filter((a) => !a.archived && a.status === 'needs_input').sort(byNewest);
    const failed = agents.filter((a) => !a.archived && a.status === 'failed').sort(byNewest);
    const items = [
      ...waiting.map((a) => ({ agent: a, detail: firstLine(a.lastReply) || 'Waits for your answer' })),
      ...failed.map((a) => ({ agent: a, detail: `Failed${a.lastReply ? `: ${firstLine(a.lastReply, 120)}` : ''}` })),
    ];
    const n = waiting.length;
    return {
      title: n ? `Needs you · ${n} ${n === 1 ? 'chat' : 'chats'}${failed.length ? ` · ${failed.length} failed` : ''}` : failed.length ? `Nobody waits · ${failed.length} failed` : 'Needs you',
      items,
      empty: 'Nobody is waiting for you.',
    };
  }
  if (question.kind === 'today') {
    const since = startOfDay(now);
    const today = agents.filter((a) => (a.lastActive || 0) >= since).sort(byNewest);
    const working = today.filter((a) => a.status === 'working').length;
    const waiting = today.filter((a) => a.status === 'needs_input').length;
    const parts = [`${today.length} ${today.length === 1 ? 'chat' : 'chats'}`];
    if (working) parts.push(`${working} working`);
    if (waiting) parts.push(`${waiting} need${waiting === 1 ? 's' : ''} you`);
    return {
      title: `Today · ${parts.join(' · ')}`,
      items: today.map((a) => ({ agent: a, detail: firstLine(a.lastReply || a.lastPrompt) })),
      empty: 'No chat was active today.',
    };
  }
  if (question.kind === 'about') {
    const terms = topicTerms(question.topic);
    const hay = (a) => norm([a.name.replace(/[-_]+/g, ' '), a.projectId, spaceTitle(a.spaceId), a.lastPrompt, a.lastReply].filter(Boolean).join(' '));
    const found = terms.length ? agents.filter((a) => { const h = hay(a); return terms.every((t) => h.includes(t)); }).sort(byNewest) : [];
    return {
      title: `Last chat about “${question.topic}”`,
      items: found.slice(0, 6).map((a) => ({ agent: a, detail: firstLine(a.lastPrompt || a.lastReply) })),
      empty: `No chat mentions “${question.topic}” in its name, project or last messages.`,
    };
  }
  return null;
}
