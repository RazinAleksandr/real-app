// Rank short passages from conversations. Shared by the local search worker and the fixture palette.
const filler = new Set(('a an the my our i we me you and or of in on for to with from that this where when which was were is are had have has did do managed able successfully about session chat thread conversation discussed work worked working ' +
  'я мы мне в на с по про где когда как и что это удалось смог смогли обсуждали работали над').split(' '));

function words(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
    .match(/v?\d+(?:\.\d+)+|[\p{L}\p{N}]+/gu) || [];
}

function stem(word) {
  if (/^v?\d/.test(word)) return word.replace(/^v(?=\d+\.)/, '');
  if (/^(?:creat(?:e|ed|ing)|built|build|authored)$/.test(word)) return 'create';
  if (/^[а-я]{6,}$/.test(word)) return word.replace(/(?:иями|ами|ями|ого|ому|ую|ию|ия|ии|ие|ей|ой|ые|ый|ая|ам|ах|ов|ы|а|у|е|и)$/, '');
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

// Bounded, overlapping passages keep matching terms close together and return the words the user will recognize.
export function passages(text, role) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const out = [];
  for (let start = 0; start < clean.length;) {
    let end = Math.min(start + 340, clean.length);
    if (end < clean.length) {
      const space = clean.lastIndexOf(' ', end);
      if (space > start + 200) end = space;
    }
    const detail = clean.slice(start, end).trim();
    out.push({ detail, role, terms: ' ' + words(detail).map(stem).join(' ') + ' ' });
    if (end === clean.length) break;
    const next = clean.indexOf(' ', end - 85);
    start = next < 0 || next >= end ? end : next + 1;
  }
  return out;
}

export function rankHistory(topic, documents, { latest = false, limit = 8, minCoverage = 0.52 } = {}) {
  const distinct = [...new Set(words(topic).filter(w => !filler.has(w)).map(stem))];
  const terms = distinct.filter(t => !distinct.some(other => t.length >= 5 && other.length === t.length + 1 && other.startsWith(t) && !/\d/.test(t))).slice(0, 32);
  if (!terms.length) return [];
  // Whole numeric tokens preserve versions. A word prefix can match a longer word.
  const patterns = terms.map(t => new RegExp(/^\d/.test(t) || t.length < 5 ? ' ' + t.replaceAll('.', '\\.') + ' ' : ' ' + t + '[\\p{L}]{0,4} ', 'u'));
  const wantsOutcome = /\b(managed to|successfully|built|created|completed|fixed|implemented|resolved)\b|удалось|получилось/i.test(topic);
  const version = terms.map(t => /^\d+(?:\.\d+)+$/.test(t));
  const frequencies = terms.map(() => 0);
  const candidates = documents.map(({ agent, body }) => {
    const label = passages([agent.name, agent.projectId, agent.spaceTitle, agent.spaceId].filter(Boolean).join(' '))[0];
    const labelHits = patterns.map(re => !!label && re.test(label.terms));
    const seen = [...labelHits];
    const matches = [];
    for (const p of [...(label ? [label] : []), ...body]) {
      const own = patterns.map(re => re.test(p.terms));
      if (!own.some(Boolean)) continue;
      const hits = own.map((hit, i) => hit || labelHits[i]);
      for (let i = 0; i < hits.length; i++) seen[i] ||= hits[i];
      matches.push({ detail: p.detail, hits, own, role: p.role, label: p === label });
    }
    for (let i = 0; i < seen.length; i++) if (seen[i]) frequencies[i]++;
    return { agent, matches, seen };
  });
  const weights = frequencies.map(n => 1 + Math.log((documents.length + 1) / (n + 1)));
  const total = weights.reduce((a, b) => a + b, 0);
  const sum = hits => hits.reduce((s, hit, i) => s + (hit ? weights[i] : 0), 0);
  const results = [];
  for (const { agent, matches, seen } of candidates) {
    if (version.some((required, i) => required && !seen[i])) continue;
    let best = 0, detail = '';
    for (const m of matches) {
      if ((latest && !m.hits.every(Boolean)) || version.some((required, i) => required && !m.hits[i])) continue;
      const coverage = sum(m.hits) / total;
      if (coverage < minCoverage || m.hits.filter(Boolean).length < Math.min(2, terms.length)) continue;
      // A recollection of finished work favors a reply reporting the outcome over a request to do it.
      const outcome = wantsOutcome && m.role === 'assistant' && /\b(created|built|implemented|fixed|completed|passed|validated|shipped|resolved)\b|готово|создан|проверен/i.test(m.detail);
      const score = coverage + 0.22 * sum(m.own) / total + (m.label ? 0 : 0.04) + (outcome ? 0.12 : 0);
      if (score > best) { best = score; detail = m.detail; }
    }
    if (best) results.push({ id: agent.id, detail, score: best + 0.15 * sum(seen) / total, at: agent.lastActive || 0 });
  }
  if (!results.length && version.includes(true) && terms.filter((_, i) => !version[i]).length >= 2) {
    const broader = words(topic).filter(t => !/^v?\d+(?:\.\d+)+$/.test(t)).join(' ');
    return rankHistory(broader, documents, { latest, limit, minCoverage: 0.78 }).map(hit => ({ ...hit, related: true }));
  }
  results.sort((a, b) => (latest && b.at - a.at) || b.score - a.score || b.at - a.at || a.id.localeCompare(b.id));
  return results.slice(0, limit).map(({ id, detail }) => ({ id, detail }));
}
