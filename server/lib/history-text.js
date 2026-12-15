// Words for chat search, the same on both sides: what the index stores (server/lib/history-index.js) and what a query
// looks for, so a match and its highlight agree. English and Russian: a light stemmer for each, and a consonant key
// that lets a word written in one alphabet find the other ("скриншот" finds "screenshot", "deploy" finds "деплой").
// Shared with the fixture world (web/src/fixtures.js), so it has no Node imports.

// Lower case, ё → е, Latin accents dropped (Cyrillic й stays).
export function fold(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
    .normalize('NFD').replace(/([a-z])\p{M}+/gu, '$1').normalize('NFC');
}

const WORD = /[\p{L}\p{N}]+/gu;
const CYRILLIC = /^[а-яй]+$/;
const LATIN = /^[a-z]+$/;

// [{w, start, end}] over the original text: `w` is the folded word, start/end index the text itself.
export function words(text) {
  const s = String(text || '');
  const folded = fold(s);
  const out = [];
  // Folding keeps the length of almost any text; then the words are found once, in the folded copy.
  if (folded.length === s.length) {
    for (const m of folded.matchAll(WORD)) out.push({ w: m[0], start: m.index, end: m.index + m[0].length });
    return out;
  }
  for (const m of s.matchAll(WORD)) out.push({ w: fold(m[0]), start: m.index, end: m.index + m[0].length });
  return out;
}

// Inflection endings only (no derivation), longest first; a stem keeps at least three letters.
const byLength = (list) => list.split(' ').sort((a, b) => b.length - a.length);
// Case endings of nouns and adjectives; then the verb endings too. Loanwords ending like a verb ("реддит", "коммит")
// lose those letters only in the full stem, so a query also tries the noun stem (stemsOf).
const RU_NOUN = byLength('иями ями ами ией ием иях ениями ением ениях ение ения ений ению ении ание ания аний анию анием ании ' +
  'ость ости остью остей ого его ому ему ыми ими ым им ая яя ую юю ой ей ий ый ое ее ые ие ом ем их ых ах ях ам ям ов ев ию ия ии ' +
  'а я у ю ы и е о ь й');
const RU_ALL = byLength(RU_NOUN.join(' ') + ' ать ять ить еть уть ешь ете ите ает яет ует ит ет ут ют ат ят ала ила ела яла ' +
  'али или ели яли ыли ало ило ал ил ел ял ыл ть');

function strip(w, endings) {
  for (const e of endings) if (w.length - e.length >= 3 && w.endsWith(e)) return w.slice(0, -e.length);
  return w;
}
function ruStem(w, endings = RU_ALL) {
  if (w.length > 5 && /(?:ся|сь)$/.test(w)) w = w.slice(0, -2);
  return strip(w, endings);
}

function enStem(w) {
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (/(?:sses|[xz]es|[cs]hes)$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('ly')) w = w.slice(0, -2);
  if (w.length > 7 && w.endsWith('ation')) w = w.slice(0, -3);
  if (/([b-df-hj-km-np-rtv-z])\1$/.test(w) && !/(?:ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

// Words repeat, so stems and keys are remembered, up to a few thousand (then forgotten all at once).
function remembered(fn, size = 8000) {
  let cache = new Map();
  return (w) => {
    let v = cache.get(w);
    if (v === undefined) {
      if (cache.size >= size) cache = new Map();
      cache.set(w, (v = fn(w)));
    }
    return v;
  };
}

export const stem = remembered((w) => {
  if (CYRILLIC.test(w)) return ruStem(w);
  if (LATIN.test(w)) return enStem(w);
  return w; // numbers, mixed words, other scripts: as written
});

// The stems a query word looks for: its stem, and for Russian also the stem without verb endings.
export function stemsOf(w) {
  const s = stem(w);
  if (!CYRILLIC.test(w)) return [s];
  const noun = ruStem(w, RU_NOUN);
  return noun === s ? [s] : [s, noun];
}

const LATIN_OF = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e',
  ю: 'yu', я: 'ya',
};

// Consonants as they sound, vowels dropped, doubles merged: "screenshot", "скриншот" → "skrnst". Null when too short
// to tell words apart (fewer than three consonants). "дж" is a g ("бюджет", "budget"); "ц" stays a sound of its own (C),
// so "-ция" meets "-tion" without meeting every "к".
function skeleton(latin) {
  const s = latin.replace(/dzh/g, 'g').replace(/sch/g, 's').replace(/[sz]h/g, 's').replace(/ch/g, 'c').replace(/ts/g, 'C')
    .replace(/ph/g, 'f').replace(/th/g, 't').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/x/g, 'ks').replace(/w/g, 'v')
    .replace(/z/g, 's').replace(/c/g, 'k').replace(/[aeiouyj]/g, '').replace(/(.)\1+/g, '$1');
  return s.length >= 3 ? s : null;
}

// The key without an ending, unless too little is left: then the whole word's ("billing", "биллинг" keep their -ing).
const keyOf = (word, base) => (base !== word && skeleton(base)) || skeleton(word);

// An English word as Russian writes it, before the skeleton: -tion is "-ция" ("integration"), -sion "-сия" ("version"),
// a final -ce is "-с" ("interface", "интерфейс") and a soft c inside a word "ц" ("process", "процесс"), dg is "дж"
// ("budget", "бюджет"), a w after a vowel is not heard ("browser", "браузер").
const spoken = (w) => w.replace(/([^s])tion$/, '$1ts').replace(/sion$/, 's').replace(/ce$/, 'se').replace(/c(?=[eiy])/g, 'C')
  .replace(/dg/g, 'g').replace(/([aeiou])w/g, '$1');

// A borrowed Russian verb without its -ировать ("тестирование", "кэширую" → "тест", "кэш"), or null.
const verbBase = (w) => w.replace(/(?:ся|сь)$/, '').match(/^(.{3,}?)ир(?:ова[а-я]*|у[ейюя][а-я]*)$/)?.[1] ?? null;

// The cross-alphabet key of a folded word, and which alphabet it is in: {key, script} or null. Endings go on both
// sides, so the forms of a word share its key: "deployed", "deploying", "деплой", "деплоя" → "dpl";
// "тестирование", "testing" → "tst"; "мониторинг", "monitoring" → "mntr".
export const crossKey = remembered((w) => {
  if (w.length < 4) return null;
  if (CYRILLIC.test(w)) {
    const noun = ruStem(w, RU_NOUN);
    // a borrowed verb drops its -ировать ("тестирование" → "тест"), a borrowed noun its -инг ("мониторинг" → "монитор")
    const latin = (x) => [...x].map((c) => LATIN_OF[c] ?? '').join('');
    const key = keyOf(latin(noun), latin(verbBase(w) ?? noun.replace(/^(.{3,}?)инг$/, '$1')));
    return key && { key, script: 'cyr' };
  }
  if (LATIN.test(w)) {
    const plural = w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.endsWith('es') && /(?:[sxz]|[cs]h)es$/.test(w) ? w.slice(0, -2) : w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
    const base = plural.length > 5 && plural.endsWith('ing') ? plural.slice(0, -3)
      : plural.length > 4 && plural.endsWith('ed') ? plural.slice(0, -2) : plural;
    const key = keyOf(spoken(plural), spoken(base));
    return key && { key, script: 'lat' };
  }
  return null;
});

// Common words of work with code and apps, Russian → English, for a query in one language about a chat in the
// other ("ссылки на файлы" finds "file links"). Most loanwords need no entry: the consonant key finds them.
const RU_EN = {
  окно: 'window', вкладка: 'tab', новый: 'new', открыть: 'open', закрыть: 'close', файл: 'file', папка: 'folder',
  ссылка: 'link', приложение: 'app application', голос: 'voice', голосовой: 'voice', заметка: 'note', название: 'name',
  имя: 'name', почта: 'mail email', письмо: 'email letter', отзыв: 'review feedback', задача: 'task issue', ошибка: 'error bug',
  пароль: 'password', поиск: 'search', искать: 'search', удалить: 'delete remove', экран: 'screen display', телефон: 'phone',
  настройка: 'setting config', пользователь: 'user', память: 'memory', очистить: 'clean cleanup', чистить: 'clean cleanup',
  оценка: 'evaluation eval estimate', оценить: 'evaluate estimate', сравнение: 'comparison compare', сравнить: 'compare',
  ветка: 'branch', влить: 'merge', слить: 'merge', проверка: 'check test review', проверить: 'check test verify',
  здоровье: 'health', удаленный: 'remote', месяц: 'month', неделя: 'week', день: 'day', год: 'year', небольшой: 'small',
  маленький: 'small', большой: 'big large', быстрый: 'fast quick', медленный: 'slow', запуск: 'launch start run',
  запустить: 'launch start run', сборка: 'build', собрать: 'build', обновление: 'update', обновить: 'update',
  загрузка: 'upload load', загрузить: 'upload load', скачать: 'download', перетащить: 'drag drop', вставить: 'paste insert',
  копировать: 'copy', картинка: 'image picture', изображение: 'image picture', навигация: 'navigation',
  уведомление: 'notification', доступ: 'access', вход: 'login', войти: 'login', ключ: 'key', стоимость: 'cost price',
  цена: 'price cost', сообщение: 'message', ответ: 'answer reply', вопрос: 'question', история: 'history', список: 'list',
  карта: 'map', журнал: 'journal', статья: 'article post', реклама: 'ads advertising', продвижение: 'promotion marketing',
  конкурент: 'competitor', аналог: 'alternative analog', подарок: 'gift', маршрут: 'route', билет: 'ticket', игра: 'game',
  мак: 'mac', айфон: 'iphone', тур: 'tour', подсветка: 'highlight', кнопка: 'button', меню: 'menu', поздравление: 'congratulation',
  // Software work: loanwords too short for a consonant key, and Russian words for English terms.
  лог: 'log', баг: 'bug', кэш: 'cache', кеш: 'cache', пуш: 'push', мерж: 'merge', фича: 'feature', ревью: 'review',
  репо: 'repo', гит: 'git', веб: 'web', тул: 'tool', юзер: 'user', сайт: 'site website', код: 'code', деплой: 'deploy',
  развернуть: 'deploy', выкатить: 'deploy rollout', выкатка: 'deploy rollout', выпуск: 'release', откат: 'rollback revert',
  откатить: 'rollback revert', слияние: 'merge', прогон: 'run', сбой: 'failure crash', падение: 'crash failure',
  упал: 'crash fail', окружение: 'environment env', зависимость: 'dependency', переменная: 'variable', запрос: 'request query',
  событие: 'event', вызов: 'call', таблица: 'table', страница: 'page', строка: 'line string', данные: 'data', путь: 'path',
  звук: 'sound audio', черновик: 'draft', задержка: 'latency delay', подключение: 'connect', инструмент: 'tool', кейс: 'case',
  символ: 'symbol', логировать: 'log', кэшировать: 'cache',
};
// A noun in -й stems differently in its other cases ("деплой" → "депл", "деплоя" → "депло"): both are entered.
const TRANSLATIONS = new Map();
const translate = (a, b) => TRANSLATIONS.set(a, [...new Set([...(TRANSLATIONS.get(a) || []), b])]);
for (const [ru, en] of Object.entries(RU_EN)) {
  const forms = ru.endsWith('й') ? [ru, ru.slice(0, -1) + 'я'] : [ru];
  for (const r of new Set(forms.map((f) => stem(fold(f))))) {
    for (const e of en.split(' ').map((w) => stem(w))) { translate(r, e); translate(e, r); }
  }
}

// The stems a query word looks for, with its translations; those of a borrowed verb's base ("кэширую" finds "cache")
// and of an English noun's verb ("deployment" finds «деплоя») too.
function altsOf(w) {
  const own = stemsOf(w);
  const base = CYRILLIC.test(w) ? verbBase(w) : own[0].length > 7 && own[0].endsWith('ment') ? own[0].slice(0, -4) : null;
  const from = base ? [...own, stem(base)] : own;
  return [...new Set([...own, ...from.flatMap((s) => TRANSLATIONS.get(s) || [])])];
}

// Words a search ignores: function words, and the words people use to ask for a chat ("where did we", "найди чат").
const STOP = new Set(('a an the and or of in on at for to with from by as is are was were be been it its this that these those ' +
  'i we me my our you your he she they them what which who whom where when how why did do does done can could would should ' +
  'will shall about into over there here than then so if not no yes please find show open search look looking chat chats ' +
  'session sessions conversation conversations thread threads talk talked discuss discussed last latest recent ' +
  'и в во на с со по про о об обо от до из у к для за над под при где когда как что это этот эта эти тот та те то ' +
  'мы я мне меня ты вы он она они его ее их мой моя мое мои наш наша наше наши свой там тут ли же бы не ни да или а но ' +
  'найди найти покажи открой ищу чат чата чате чаты сессия сессию сессии разговор диалог обсуждали говорили делали ' +
  'последний последнюю последнем недавний был была было были').split(' '));

// A query → its terms. Each term is one word of the query (several tokens for "dev.to", "4.1", "tv_get_symbol_columns",
// matched as a phrase). `prefix`: the user is still typing the last word, so it also matches as the start of a word
// (of a phrase's last word: `open`).
// → [{text, tokens: [stem…], alts: [stem…]|null (one word), prefix: string|null, open, cross: {key, script}|null}]
export function queryTerms(q, { prefix = false } = {}) {
  const parts = String(q || '').trim().split(/\s+/).filter(Boolean);
  const all = [];
  parts.forEach((part, i) => {
    const ws = words(part).map((x) => x.w);
    if (!ws.length) return;
    const last = prefix && i === parts.length - 1;
    all.push({
      text: part,
      tokens: ws.map(stem),
      alts: ws.length === 1 ? altsOf(ws[0]) : null,
      prefix: last && ws.length === 1 && ws[0].length >= 2 ? ws[0] : null,
      open: last && ws.length > 1,
      cross: ws.length === 1 ? crossKey(ws[0]) : null,
      stop: ws.length === 1 && STOP.has(ws[0]),
    });
  });
  const kept = all.filter((t) => !t.stop);
  const terms = kept.length ? kept : all; // a query of only common words still searches for them
  const seen = new Set();
  return terms.filter((t) => {
    const k = t.tokens.join(' ') + '|' + (t.prefix || '') + (t.open ? '*' : '');
    return !seen.has(k) && (seen.add(k), true);
  }).slice(0, 12).map(({ stop, ...t }) => t);
}

// Does one folded word of a text match a single-token term? (the same rules as the index query)
// A stem of five letters or more also finds longer words that start with it ("deploy" finds "deployment").
export const PREFIX_MIN = 5;
function wordMatches(x, term) {
  for (const a of term.alts) if (x.s === a || (a.length >= PREFIX_MIN && x.s.startsWith(a))) return true;
  if (term.prefix && (x.w.startsWith(term.prefix) || x.s.startsWith(term.prefix))) return true;
  if (term.cross) {
    if (x.c === undefined) x.c = crossKey(x.w);
    if (x.c && x.c.script !== term.cross.script && x.c.key === term.cross.key) return true;
  }
  return false;
}

// Which terms a text contains, and where: {mask, ranges: [[start, end, term]]} (term i → bit i).
export function matchText(text, terms) {
  const ws = words(text);
  for (const x of ws) x.s = stem(x.w);
  let mask = 0;
  const ranges = [];
  terms.forEach((term, ti) => {
    const n = term.tokens.length;
    for (let i = 0; i + n <= ws.length; i++) {
      const hit = n === 1 ? wordMatches(ws[i], term)
        : term.tokens.every((t, j) => ws[i + j].s === t || (term.open && j === n - 1 && (ws[i + j].s.startsWith(t) || ws[i + j].w.startsWith(t))));
      if (!hit) continue;
      mask |= 1 << ti;
      ranges.push([ws[i].start, ws[i + n - 1].end, ti]);
    }
  });
  ranges.sort((a, b) => a[0] - b[0]);
  return { mask, ranges };
}

// A short passage of `text` around its matches: {text, ranges, terms} with ranges relative to the passage. The window that
// holds the most different terms wins; it starts at a word boundary and is marked … where it was cut.
export function snippet(text, terms, { width = 180 } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const { ranges } = matchText(clean, terms);
  if (!ranges.length) return { text: clean.length > width ? clean.slice(0, width - 1).trimEnd() + '…' : clean, ranges: [], terms: 0 };
  const termOf = ranges.map((r) => r[2]);
  let best = 0, bestCount = -1;
  for (let i = 0; i < ranges.length; i++) {
    const seen = new Set();
    for (let j = i; j < ranges.length && ranges[j][1] - ranges[i][0] <= width; j++) seen.add(termOf[j]);
    if (seen.size > bestCount) { bestCount = seen.size; best = i; }
  }
  let start = Math.max(0, ranges[best][0] - Math.round(width / 4));
  if (start > 0) {
    const space = clean.indexOf(' ', start);
    start = space >= 0 && space < ranges[best][0] ? space + 1 : start;
  }
  let end = Math.min(clean.length, start + width);
  if (end < clean.length) {
    const space = clean.lastIndexOf(' ', end);
    if (space > ranges[best][1]) end = space;
  }
  const lead = start > 0 ? '…' : '';
  const out = lead + clean.slice(start, end) + (end < clean.length ? '…' : '');
  const shift = lead.length - start;
  return {
    text: out,
    ranges: ranges.filter(([s, e]) => s >= start && e <= end).map(([s, e]) => [s + shift, e + shift]).filter((r, i, all) => !i || r[0] >= all[i - 1][1]),
    terms: bestCount, // how many different terms the passage has
  };
}

// The index's columns for one message: stems, and cross-alphabet keys by alphabet (space-separated tokens).
export function indexColumns(text) {
  const stems = [], lat = [], cyr = [];
  for (const { w } of words(text)) {
    stems.push(stem(w));
    const c = crossKey(w);
    if (c) (c.script === 'lat' ? lat : cyr).push(c.key);
  }
  return { stems: stems.join(' '), lat: lat.join(' '), cyr: cyr.join(' ') };
}
