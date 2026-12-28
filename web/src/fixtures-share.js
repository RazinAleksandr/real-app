// The sample world's people and shared chats (share.js), on with ?people=…: `maya` has shared before, `first` shares for
// the first time, `guest` is Ben, who sees a chat of Maya's. The smoke test and the screenshots play the rest through
// globalThis.__orbitShare: { state: 'owner_offline' | 'you_offline' | 'live', items: [...], add(chat) }.
const MIN = 60000;
export const PEOPLE = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('people');

const LINK = `https://real-relay.example/#join=v1.D00r00000000000000000a.${'K'.repeat(43)}.${'S'.repeat(22)}`;
const t0 = Date.now() - 12 * MIN;
const ITEMS = [
  { n: 1, role: 'owner', text: 'Make the chat panel scroll position stick when new messages stream in' },
  { n: 2, role: 'agent', text: 'I’ll start by looking at the relevant code and the current test status.' },
  { n: 3, role: 'step', name: 'Read', title: 'src/index.ts', status: 'ok' },
  { n: 4, role: 'step', name: 'Read', title: 'README.md', status: 'ok' },
  { n: 5, role: 'step', name: 'Bash', title: 'npm test -- --reporter=dot', status: 'ok', output: '128 passing (4s)' },
  { n: 6, role: 'agent', text: 'The tests pass. The staging token in the setup is ••••, so I left that file alone. I am moving the scroll check into the list itself.' },
  { n: 7, role: 'step', name: 'Update', title: 'src/index.ts', status: null },
].map((i) => ({ ts: t0 + i.n * MIN, rev: i.n, ...i }));
const KEYS = [
  { who: 'agent', part: 'text', step: null, ts: t0 + 3 * MIN, sample: '-H "Authorization: Bearer ••••' },
  { who: 'step', part: 'output', step: 'Bash npm run deploy:staging', ts: t0, sample: 'ATLAS_TOKEN=••••' },
];

let db = null;
function world() {
  if (db) return db;
  const known = [
    { id: 'person-ben-1', name: 'Ben', since: Date.now() - 7 * 864e5, seen: Date.now() - MIN, online: true, here: true, invite: null },
    { id: 'person-chlo', name: 'Chloe', since: Date.now() - 6 * 864e5, seen: Date.now() - 180 * MIN, online: false, here: true, invite: null },
  ];
  db = { name: PEOPLE === 'first' ? null : PEOPLE === 'guest' ? null : 'Maya', people: PEOPLE === 'maya' ? known : [], shares: new Map(), closed: new Set(), shared: [], items: ITEMS.map((i) => ({ ...i })), state: 'live', until: null, watching: new Set() };
  if (PEOPLE === 'guest') {
    db.name = 'Ben';
    addShared('atlas-ui-polish', 'working');
  }
  if (PEOPLE === 'invited') db.name = null;
  return db;
}
function addShared(title, status = 'open') {
  const n = db.shared.length + 1;
  db.shared.push({ id: `personmaya${n}.shared${n}`, person: 'person-maya', owner: 'Maya', title, status, paused: null, spaceId: null, muted: false });
}

export async function shareRequest(method, path, q, body, { error, emit, agents }) {
  const d = world();
  globalThis.__orbitShare ||= {
    set: (patch) => (Object.assign(d, patch, patch.state ? { until: patch.state === 'live' ? null : Date.now() - 6 * MIN } : {}), emit({ type: 'shared' }), d.shared.forEach((v) => emit({ type: 'shared', id: v.id }))),
    say: (item) => (item.role === 'question' && (d.shared[0].status = 'needs_input'), d.items.push({ n: d.items.length + 1, rev: Math.max(...d.items.map((i) => i.rev)) + 1, ts: Date.now(), ...item }), emit({ type: 'shared' }), d.shared.forEach((v) => emit({ type: 'shared', id: v.id }))),
    add: (title, status) => (addShared(title, status), emit({ type: 'shared' })),
    end: (title) => ((d.shared = d.shared.filter((v) => v.title !== title)), emit({ type: 'shared' })),
    join: (name) => {
      const p = d.people.find((x) => x.invite);
      Object.assign(p, { name, invite: null, since: Date.now(), online: true });
      emit({ type: 'people' });
    },
  };
  const people = () => d.people.map((p) => ({ ...p }));
  let m;
  if (path === '/api/people' && method === 'GET') return { name: d.name, people: people() };
  if (path === '/api/people/invite') {
    if (body?.name) d.name = body.name.trim();
    if (!d.name) throw error(409, { error: 'name_needed', message: 'Write your name first: the other person sees who invites them.' });
    const p = { id: `invite-${d.people.length}`.padEnd(12, '0'), name: null, since: null, seen: null, online: false, here: true, invite: { until: Date.now() + 864e5 } };
    d.people.push(p);
    return { id: p.id, until: p.invite.until, link: LINK };
  }
  if (path === '/api/people/look') {
    if (d.state !== 'live') throw error(503, { error: 'person_offline', message: 'Their computer is off or not connected. Try again when it is on.' });
    return { name: 'Maya', what: { kind: 'chat', title: 'atlas-ui-polish' } };
  }
  if (path === '/api/people/join') {
    if (body?.name) d.name = body.name.trim();
    addShared('atlas-ui-polish', 'working');
    emit({ type: 'shared' }); // as it is: the chat comes first
    await new Promise((r) => setTimeout(r, 300));
    return { id: 'person-maya', name: 'Maya', online: true };
  }
  if ((m = /^\/api\/people\/([\w-]+)$/.exec(path)) && method === 'DELETE') {
    d.people = d.people.filter((p) => p.id !== m[1]);
    return { ok: true };
  }
  if (path === '/api/chat-shares') return [...d.shares].map(([chat, s]) => ({ chat, paused: s.paused || null, people: s.people.map((id) => d.people.find((p) => p.id === id)?.name).filter(Boolean) }));
  if (path === '/api/shared') return d.shared.map((v) => view(d, v));
  if ((m = /^\/api\/shared\/([\w.-]+)(?:\/(messages|leave))?$/.exec(path))) {
    const v = d.shared.find((x) => x.id === decodeURIComponent(m[1]));
    if (!v) throw error(404, { error: 'not_shared', message: 'This chat is no longer shared with you.' });
    if (m[2] === 'leave') {
      d.shared = d.shared.filter((x) => x !== v);
      return { ok: true };
    }
    if (m[2] === 'messages') return { ...view(d, v), feed: 'feed', rev: Math.max(...d.items.map((i) => i.rev)), more: false, items: d.items.filter((i) => q.get('feed') !== 'feed' || i.rev > Number(q.get('rev'))).map((i) => ({ ...i })) };
    Object.assign(v, body);
    emit({ type: 'shared' });
    return view(d, v);
  }
  if ((m = /^\/api\/share-policy\/(.+)$/.exec(path))) {
    if (method === 'PUT') {
      body.allowed ? d.closed.delete(m[1]) : d.closed.add(m[1]);
      if (!body.allowed) for (const [chat] of d.shares) if (agents().find((a) => a.id === chat)?.spaceId === m[1]) d.shares.delete(chat);
      emit({ type: 'shared' });
    }
    return { spaceId: m[1], allowed: !d.closed.has(m[1]) };
  }
  if ((m = /^\/api\/agents\/([^/]+)\/share(?:\/([\w-]+))?$/.exec(path))) {
    const chat = decodeURIComponent(m[1]);
    const s = d.shares.get(chat);
    const closed = d.closed.has(agents().find((a) => a.id === chat)?.spaceId);
    const info = () => {
      const x = d.shares.get(chat);
      if (!x) return { shared: false, allowed: !closed };
      return { shared: true, id: `share-${chat}`, range: x.range, paused: x.paused || null, hide: x.hide.length, found: KEYS.length, people: x.people.map((id) => ({ ...d.people.find((p) => p.id === id), watching: id === 'person-ben-1' })) };
    };
    if (m[2] === 'keys') {
      const more = [...(s?.hide || []), ...(body?.hide || [])].map((w) => ({ who: 'owner', part: 'text', step: null, ts: t0, sample: `••••`, w }));
      return { count: KEYS.length + more.length, list: [...more, ...KEYS] };
    }
    if (method === 'GET') return info();
    if (closed) throw error(403, { error: 'sharing_off', message: 'Sharing is off in this Space. You can turn it on in the Space’s settings on this computer.' });
    if (m[2] === 'hide') s.hide.push(body.text);
    else if (method === 'POST') {
      const x = s || { range: body.range, people: [], hide: body.hide || [] };
      if (!x.people.includes(body.person)) x.people.push(body.person);
      d.shares.set(chat, x);
    } else if (m[2]) {
      s.people = s.people.filter((id) => id !== m[2]);
      if (d.people.find((p) => p.id === m[2])?.invite) d.people = d.people.filter((p) => p.id !== m[2]);
      if (!s.people.length) d.shares.delete(chat);
    } else {
      d.people = d.people.filter((p) => !(p.invite && s.people.includes(p.id)));
      d.shares.delete(chat);
    }
    emit({ type: 'shared' });
    return info();
  }
  return undefined;
}
const view = (d, v) => ({ ...v, status: d.state === 'live' ? v.status : null, state: d.state, until: d.until });
