// Tidy Up in the fixture world (server: lib/tidy.js, the same answers). `?tidy=1` adds the chats it is about: tries of
// one message, chats whose folder is gone, long-quiet ones and an archive with a past. Without it nothing is suggested,
// so every other check and picture keeps its world. `?tidy=many`: 320 more old chats; `?tidy=one`: all in one Space.
const DAY = 86400e3;
const D = 24 * 60; // minutes, as in AGENT_DEFS
export const TIDY = new URLSearchParams(globalThis.location?.search || '').get('tidy') || '';

export const TIDY_AGENT_DEFS = [
  ['northwind', 'atlas', 'atlas-onboarding-copy', 'dormant', 24 * D, 'Rewrite the empty state of the chat panel', { run: 'root', uc: 7 }],
  ['northwind', 'atlas', 'hi', 'dormant', 4 * D, 'hi', { uc: 1, codex: true }],
  ['northwind', 'atlas', 'say-ok', 'dormant', 6 * D, 'Say ok', { uc: 1 }],
  ['northwind', 'atlas', 'atlas-passkeys-copy', 'dormant', 5 * D, 'Finish the passkeys worktree', { uc: 12, gone: true }],
  ['northwind', 'ledger', 'ledger-rounding', 'dormant', 22 * D, 'Totals differ by a cent: find the rounding', { run: 'root', uc: 16 }],
  ['northwind', 'ledger', 'ledger-print-view', 'dormant', 27 * D, 'A print view for the monthly ledger', { run: 'root', uc: 9 }],
  ['northwind', 'ledger', 'test', 'dormant', 8 * D, 'test', { uc: 1 }],
  ['northwind', null, 'offsite-agenda', 'dormant', 20 * D, 'Draft an agenda for the offsite', { uc: 6 }],
  ['northwind', null, 'expense-report', 'dormant', 26 * D, 'Fill in the expense report from my receipts', { uc: 4 }],
  ['research', 'voice-agents', 'noise-floor-check', 'dormant', 21 * D, 'Check the noise floor of the new microphones', { run: 'root', uc: 8 }],
  ['research', 'wiki', 'wiki-search', 'dormant', 25 * D, 'Why does the wiki search miss page titles?', { run: 'root', uc: 5 }],
  ['personal', 'blog', 'blog-theme', 'dormant', 23 * D, 'Try a serif theme for the blog', { uc: 11 }],
  ['personal', 'plant-monitor', 'sensor-case', 'dormant', 9 * D, 'Design a printed case for the sensor', { uc: 6, gone: true }],
  ['northwind', 'atlas', 'release-checklist', 'dormant', 27 * D, 'Keep the release checklist for atlas here', { run: 'root', pinned: true, uc: 35 }],
  // archived before
  ['northwind', 'atlas', 'atlas-0-9-notes', 'dormant', 26 * D, 'Release notes for 0.9', { archived: 2, why: 'quiet', uc: 5 }],
  ['northwind', 'atlas', 'tool-names-poll', 'dormant', 29 * D, 'Collect better names for the tools', { archived: 6, why: 'quiet', uc: 8 }],
  ['northwind', 'ledger', 'hello', 'dormant', 24 * D, 'hello', { archived: 18, why: 'try', uc: 1, codex: true }],
  ['northwind', 'ledger', 'ledger-v1-import', 'dormant', 61 * D, 'Import the 2025 ledger', { archived: 40, why: 'quiet', uc: 31, codex: true }],
  ['northwind', null, 'interview-questions', 'dormant', 70 * D, 'Questions for the frontend interview', { archived: 44, why: 'you', uc: 9, codex: true }],
  ['research', 'proposals', 'proposal-2025-draft', 'dormant', 80 * D, 'First draft of the 2025 proposal', { archived: 52, why: 'folder', uc: 27, codex: true }],
  ['personal', 'contexts', 'contexts-icons', 'dormant', 66 * D, 'Draw icons for the contexts', { archived: 47, why: 'quiet', uc: 13, kind: 'antigravity' }],
];

if (TIDY === 'many') {
  const places = [['northwind', 'atlas'], ['northwind', 'ledger'], ['northwind', null], ['research', 'voice-agents'], ['research', 'wiki'], ['personal', 'blog'], ['personal', 'contexts'], ['personal', null]];
  const work = ['Fix the login redirect', 'Draft the release notes', 'Speed up the import', 'Check the flaky test', 'Rename the settings page'];
  for (let i = 0; i < 320; i++) {
    const text = work[i % work.length];
    TIDY_AGENT_DEFS.push([...places[i % places.length], `${text.toLowerCase().replace(/ /g, '-')}-${i + 1}`, 'dormant', (15 + (i % 60)) * D + i, text, { uc: 2 + (i % 9) }]);
  }
}

// `?tidy=fail`: this chat turns out to be in use when it is deleted
const failing = new Set(TIDY === 'fail' ? ['proposal-2025-draft'] : []);
// the agents with a command that deletes one chat
const CAN_DELETE = new Set(['codex', 'antigravity', 'opencode']);

export function makeTidyFixture({ db, emit, emitAgents, HttpError }) {
  const t = { days: 14, auto: false, snoozedUntil: 0, keep: new Set(), last: null, batch: [] };
  let held = new Set();
  const items = () => (!TIDY ? [] : db().agents.flatMap((a) => {
    if (a.spaceId.includes('~') || (TIDY === 'one' && a.spaceId !== 'northwind')) return []; // another computer tidies its own
    if (a.archived || a.pinned || a.status !== 'dormant' || t.keep.has(a.id) || held.has(a.id)) return [];
    const age = Date.now() - a.lastActive;
    if (a._gone && age > 3 * DAY) return [{ id: a.id, reason: 'folder' }];
    if (a.userCount === 1 && age > 3 * DAY) return [{ id: a.id, reason: 'try' }];
    return t.days && age > t.days * DAY ? [{ id: a.id, reason: 'quiet' }] : [];
  }));
  // `?tidy=auto`: Real archived some by itself two hours ago
  if (TIDY === 'auto') {
    const at = Date.now() - 2 * 3600e3;
    const list = items().slice(0, 6);
    for (const { id, reason } of list) Object.assign(db().agents.find((a) => a.id === id), { archived: true, archivedAt: at, archivedWhy: reason });
    Object.assign(t, { auto: true, batch: list.map((x) => x.id), last: { id: 'by-itself', at, count: list.length, auto: true } });
  }
  const view = (look) => ({ days: t.days, auto: t.auto, snoozedUntil: t.snoozedUntil, items: look || (t.days && !t.auto) ? items() : [], last: db().agents.some((a) => a.archived && t.batch.includes(a.id)) ? t.last : null });
  const both = (extra) => {
    setTimeout(() => { emitAgents(); emit({ type: 'tidy' }); }, 30);
    return { agents: db().agents.map((a) => ({ ...a })), tidy: view(), ...extra };
  };
  const pick = (ids) => db().agents.filter((a) => (ids || []).includes(a.id));
  const back = (list) => { for (const a of list) { Object.assign(a, { archived: false, archivedAt: null, archivedWhy: null }); t.keep.add(a.id); } };
  // Real's own answers about a Codex chat: one has sub-agents, one was branched from
  const about = (a) => (!CAN_DELETE.has(a.agentKind) ? { canDelete: false, subs: 0, why: null }
    : a.name === 'hello' ? { canDelete: false, subs: 0, why: '“ledger-print-view” was branched from it and would lose its beginning.' }
      : { canDelete: true, subs: a.name === 'ledger-v1-import' ? 2 : 0, why: null });
  return (method, path, body, query) => {
    if (path === '/api/tidy' && method === 'GET') return view(/look=1/.test(query || ''));
    if (path === '/api/tidy/held') { held = new Set([...body.ids, ...body.viewing]); return { ok: true }; }
    if (path === '/api/tidy' && method === 'PUT') {
      for (const k of ['days', 'auto']) if (k in body) t[k] = body[k];
      return view();
    }
    if (path === '/api/tidy/snooze') { t.snoozedUntil = Date.now() + 30 * DAY; return view(); }
    if (path === '/api/tidy/archive') {
      const why = new Map(items().map((x) => [x.id, x.reason]));
      const list = pick(body.ids).filter((a) => why.has(a.id));
      for (const a of list) Object.assign(a, { archived: true, archivedAt: Date.now(), archivedWhy: why.get(a.id) });
      for (const id of body.keep || []) t.keep.add(id);
      t.batch = list.map((a) => a.id);
      t.last = { id: `b${Date.now()}`, at: Date.now(), count: list.length, auto: false };
      return both({ last: t.last, skipped: body.ids.length - list.length });
    }
    if (path === '/api/tidy/undo') {
      if (t.last?.id !== body.id) throw new HttpError(409, { error: 'undo_gone', message: 'There is a newer batch. Open the archive to bring chats back.' });
      back(pick(t.batch));
      t.last = null;
      return both();
    }
    if (path === '/api/archive' && method === 'GET') {
      return { claudeDays: 30, chats: db().agents.filter((a) => a.archived).map((a) => ({ ...a, ...about(a) })) };
    }
    if (path === '/api/archive/restore') { back(pick(body.ids)); return both(); }
    if (path === '/api/archive/delete') {
      const gone = new Set(pick(body.ids).filter((a) => a.archived && about(a).canDelete && !failing.has(a.name)).map((a) => a.id));
      db().agents = db().agents.filter((a) => !gone.has(a.id));
      return both({ deleted: [...gone], failed: pick(body.ids).filter((a) => !gone.has(a.id)).map((a) => ({ id: a.id, name: a.name, message: about(a).why || 'It is open in another terminal.' })) });
    }
    throw new HttpError(404, { error: 'not_found', message: 'Not found' });
  };
}
