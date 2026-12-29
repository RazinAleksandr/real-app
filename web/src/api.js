// Transport: HTTP + WebSocket against the Orbit server, or the in-memory fixtures.

import { fixtureRequest, subscribeFixtureEvents, fixtureServer, FakeAcceptSocket, FakeTermSocket, fixtureAgent, FixtureHttpError } from './fixtures.js';
import { relayFetch, relayClient } from './relay.js';

// The phone web app served by the Real relay (relay/build.mjs builds web with --mode relay): every request and
// WebSocket goes through the encrypted relay session (relay.js) instead of straight to a server on this origin.
export const RELAY_MODE = import.meta.env.MODE === 'relay';

const TOKEN_KEY = 'orbit.token';
let token = null;
let fixtures = false;

// Read `#token=...` from the URL on first load, keep it in localStorage and strip it from the address bar.
export function initToken() {
  try {
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const fromHash = hash.get('token');
    if (fromHash) {
      localStorage.setItem(TOKEN_KEY, fromHash);
      hash.delete('token');
      const rest = hash.toString();
      history.replaceState(null, '', location.pathname + location.search + (rest ? '#' + rest : ''));
    }
    token = localStorage.getItem(TOKEN_KEY);
  } catch {
    token = null;
  }
  return token;
}

// The pairing code path (POST /api/pair): keep the token the same way as `#token=`.
export function setToken(t) {
  token = t || null;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: the token lives for this page only */
  }
}

export function setFixtures(on) {
  fixtures = on;
}
export function isFixtures() {
  return fixtures;
}

const FRIENDLY = {
  token_required: 'This device is not paired: enter the code from the Remote panel on the Mac, or scan its QR code.',
  remote_disabled: 'Remote access is turned off on the Real server.',
  bad_code: 'Wrong code. Check the Remote panel on the Mac and try again.',
  code_expired: 'This code has expired (or had too many tries). Use the new code from the Remote panel on the Mac.',
  bad_host: 'The server rejected this host name. Open Real via 127.0.0.1 or localhost.',
  bad_origin: 'The server rejected this page origin.',
};

export class ApiError extends Error {
  constructor(status, body, fallback) {
    super((body && (body.message || FRIENDLY[body.error] || body.error)) || fallback || `HTTP ${status}`);
    this.status = status;
    this.body = body || {};
    this.code = this.body.error || null;
  }
}

// keepalive: the request outlives the page (a reload, a closed window); browsers take at most 64 KB that way, so a
// bigger body goes as usual (the board keeps a copy of it for the next load).
const KEEPALIVE_MAX = 60000;
export const fitsKeepalive = (text) => new Blob([text]).size < KEEPALIVE_MAX; // in bytes: a Russian letter is two
export async function request(method, path, body, { keepalive = false } = {}) {
  const data = body !== undefined ? JSON.stringify(body) : undefined;
  keepalive = keepalive && fitsKeepalive(data || '');
  if (fixtures) {
    try {
      return await fixtureRequest(method, path, body, { keepalive });
    } catch (e) {
      if (e instanceof FixtureHttpError) throw new ApiError(e.status, e.body);
      throw e;
    }
  }
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers['x-orbit-token'] = token;
  let res;
  try {
    res = RELAY_MODE
      ? await relayFetch(method, path, data !== undefined ? { ct: 'application/json', body: data } : {})
      : await fetch(path, { method, headers, body: data, keepalive });
  } catch (e) {
    if (e.cancelled) throw e; // not allowed to send (consent.js)
    throw new ApiError(0, null, `Network error: ${e.message}`);
  }
  const text = await res.text();
  let out = null;
  if (text) {
    try {
      out = JSON.parse(text);
    } catch {
      out = { message: text.slice(0, 300) };
    }
  }
  if (!res.ok) throw new ApiError(res.status, out, `${res.status} ${res.statusText}`);
  return out;
}

// A file for a chat's terminal that the page cannot hand over by path (a pasted image, a file dropped in a
// browser): the server saves it on the Mac → { path, name, size }.
export async function uploadFile(blob, name) {
  const path = `/api/uploads?name=${encodeURIComponent(name || '')}`;
  if (fixtures) return request('POST', path, { size: blob.size });
  const headers = { accept: 'application/json', 'content-type': blob.type || 'application/octet-stream' };
  if (token) headers['x-orbit-token'] = token;
  let res;
  try {
    res = RELAY_MODE
      ? await relayFetch('POST', path, { ct: headers['content-type'], body: new Uint8Array(await blob.arrayBuffer()) })
      : await fetch(path, { method: 'POST', headers, body: blob });
  } catch (e) {
    if (e.cancelled) throw e; // not allowed to send (consent.js)
    throw new ApiError(0, null, `Network error: ${e.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data, `${res.status} ${res.statusText}`);
  return data;
}

// A note's attachment (Journal): the body is the file → the note with it. key: the file's id (takes.js fileKey), so one
// sent again is attached once.
export async function uploadNoteFile(noteId, blob, name, { key, signal } = {}) {
  const path = `/api/notes/${encodeURIComponent(noteId)}/files?name=${encodeURIComponent(name || '')}${key ? `&key=${encodeURIComponent(key)}` : ''}`;
  if (fixtures) return request('POST', path, { size: blob.size, type: blob.type, blob });
  const headers = { accept: 'application/json', 'content-type': blob.type || 'application/octet-stream' };
  if (token) headers['x-orbit-token'] = token;
  let res;
  try {
    res = RELAY_MODE
      ? await relayFetch('POST', path, { ct: headers['content-type'], body: new Uint8Array(await blob.arrayBuffer()) })
      : await fetch(path, { method: 'POST', headers, body: blob, signal });
  } catch (e) {
    if (e.cancelled) throw e; // not allowed to send (consent.js)
    throw new ApiError(0, null, `Network error: ${e.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data, `${res.status} ${res.statusText}`);
  return data;
}

// A board's picture (PNG), drawn by the page for agents and the board list (server lib/boards.js).
export async function uploadBoardImage(id, blob) {
  const path = `/api/boards/${encodeURIComponent(id)}/image`;
  if (fixtures) return request('PUT', path, { size: blob.size, blob });
  const headers = { accept: 'application/json', 'content-type': 'image/png' };
  if (token) headers['x-orbit-token'] = token;
  let res;
  try {
    res = RELAY_MODE
      ? await relayFetch('PUT', path, { ct: 'image/png', body: new Uint8Array(await blob.arrayBuffer()) })
      : await fetch(path, { method: 'PUT', headers, body: blob });
  } catch (e) {
    if (e.cancelled) throw e; // not allowed to send (consent.js)
    throw new ApiError(0, null, `Network error: ${e.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data, `${res.status} ${res.statusText}`);
  return data;
}

// The URL an <img> or <audio> loads a note's attachment from (with the token off this Mac: no headers there).
export function noteFileUrl(note, att) {
  if (att.url) return att.url; // fixtures: an object URL
  const u = `/api/notes/${encodeURIComponent(note.id)}/files/${encodeURIComponent(att.name)}`;
  return token ? `${u}?token=${encodeURIComponent(token)}` : u;
}

// A file from a chat's link, read-only (server lib/files.js): a URL for a browser, the bytes through the relay. A chat
// of another machine reads its files through it (machine: its short id, server lib/machines.js).
const filePath = (path, machine) => `${machine ? `/api/m/${encodeURIComponent(machine)}/files` : '/api/files'}?path=${encodeURIComponent(path)}`;
export function fileUrl(path, machine) {
  const u = filePath(path, machine);
  return token ? `${u}&token=${encodeURIComponent(token)}` : u;
}
// A text file (the Markdown viewer): the fixture world, the relay, or the server on this origin.
export async function fileText(path, machine) {
  if (fixtures) return (await fixtureRequest('GET', filePath(path, machine))).text;
  if (RELAY_MODE) return (await fileBlob(path, machine)).text();
  const r = await fetch(fileUrl(path, machine), { cache: 'no-store' });
  if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => null));
  return r.text();
}
export async function fileBlob(path, machine) {
  const r = await relayClient().request('GET', filePath(path, machine));
  if (r.status !== 200) {
    let body = null;
    try {
      body = JSON.parse(new TextDecoder().decode(r.body));
    } catch {}
    throw new ApiError(r.status, body);
  }
  return new Blob([r.body], { type: r.ct || 'application/octet-stream' });
}

export const api = {
  health: () => request('GET', '/api/health'),
  about: () => request('GET', '/api/about'),
  sendFeedback: (body) => request('POST', '/api/feedback', body),
  // Tidy Up and the archive (server lib/tidy.js). `look`: also after Not Now. The changes answer { agents, tidy, … }.
  tidy: (look) => request('GET', '/api/tidy' + (look ? '?look=1' : '')),
  held: (report) => request('PUT', '/api/tidy/held', report),
  setTidy: (patch) => request('PUT', '/api/tidy', patch),
  tidySnooze: () => request('POST', '/api/tidy/snooze'),
  tidyArchive: (ids, keep = []) => request('POST', '/api/tidy/archive', { ids, keep }),
  tidyUndo: (id) => request('POST', '/api/tidy/undo', { id }),
  archive: () => request('GET', '/api/archive'),
  unarchive: (ids) => request('POST', '/api/archive/restore', { ids }),
  deleteChats: (ids) => request('POST', '/api/archive/delete', { ids }),
  // The proactive layer: levels, quiet hours, moments and the answers to them (server lib/brain.js)
  proactive: () => request('GET', '/api/proactive'),
  setProactiveLevel: (spaceId, projectId, level) => request('PUT', '/api/proactive/level', { spaceId, projectId, level }),
  setProactiveQuiet: (quiet) => request('PUT', '/api/proactive/quiet', { quiet }),
  unmuteProactive: (spaceId, kind) => request('POST', '/api/proactive/unmute', { spaceId, kind }),
  proactiveLook: (spaceId) => request('POST', '/api/proactive/run', { spaceId }),
  // answer: 'yes' ({edit}), 'later' ({until}), 'no' ({reason, comment}), 'seen', 'closed', 'feedback' ({rating, comment})
  momentAnswer: (id, answer, body = {}) => request('POST', `/api/proactive/moments/${encodeURIComponent(id)}/${answer}`, body),
  // Paths in a chat → the ones that are files: { links: [{ text, path, line, col, space, code }] }
  filePaths: (agentId, paths, bases = []) => request('POST', `/api/agents/${encodeURIComponent(agentId)}/paths`, { paths, bases }),
  openFileInVscode: ({ path, line, col }) => request('POST', '/api/files/vscode', { path, line, col }),
  // Boards: whiteboards in Space → project (server lib/boards.js)
  boards: () => request('GET', '/api/boards'),
  board: (id) => request('GET', `/api/boards/${encodeURIComponent(id)}`),
  createBoard: (body) => request('POST', '/api/boards', body),
  updateBoard: (id, patch, opts) => request('PATCH', `/api/boards/${encodeURIComponent(id)}`, patch, opts),
  // a board's pictures, each sent once: its saves carry only the elements
  addBoardFiles: (id, files, by) => request('POST', `/api/boards/${encodeURIComponent(id)}/files`, { files, by }),
  deleteBoard: (id) => request('DELETE', `/api/boards/${encodeURIComponent(id)}`),
  // Journal: notes in Space → project → chat (server lib/journal.js)
  notes: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null) qs.set(k, String(v));
    return request('GET', `/api/notes${qs.size ? '?' + qs : ''}`);
  },
  // Add to Chat: the chats that fit the note ({ matches }), and the chat it went to ({ agentId }, recorded).
  journalPlan: (id) => request('GET', '/api/notes/' + encodeURIComponent(id) + '/work'),
  journalHandoff: (id, agentId) => request('POST', '/api/notes/' + encodeURIComponent(id) + '/work', { agentId }),
  // A recording in a note: { name } transcribes it (again), { name, entries } makes notes of its topics, { name, keep }
  // keeps it one note; DELETE stops the transcription.
  voiceTopics: (id, body) => request('POST', '/api/notes/' + encodeURIComponent(id) + '/voice', body),
  stopVoice: (id, name) => request('DELETE', '/api/notes/' + encodeURIComponent(id) + '/voice?name=' + encodeURIComponent(name)),
  attachSuggested: (id, path) => request('POST', '/api/notes/' + encodeURIComponent(id) + '/suggested-files', { path }),
  // A file asked for in a recording: { pick } another one found, { attachment } one the user added, { dismiss } none.
  answerFileRequest: (id, rid, body) => request('POST', '/api/notes/' + encodeURIComponent(id) + '/file-requests/' + encodeURIComponent(rid), body),
  createNote: (body, opts) => request('POST', '/api/notes', body, opts),
  updateNote: (id, patch, opts) => request('PATCH', `/api/notes/${encodeURIComponent(id)}`, patch, opts),
  deleteNote: (id) => request('DELETE', `/api/notes/${encodeURIComponent(id)}`),
  placeNote: (id, context) => request('POST', `/api/notes/${encodeURIComponent(id)}/place`, { context }),
  // The note, or with text a part of it, as a file to attach to a chat's message → { noteId, path, chatPath, excerpt }
  noteForChat: (id, text) => request('POST', `/api/notes/${encodeURIComponent(id)}/for-chat`, text == null ? {} : { text }),
  importNoteFile: (id, path, key) => request('POST', `/api/notes/${encodeURIComponent(id)}/files/import`, { path, ...(key ? { key } : {}) }),
  deleteNoteFile: (id, name) => request('DELETE', `/api/notes/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`),
  spaces: () => request('GET', '/api/spaces'),
  // New Space (a folder: its subfolders are its projects) → { space, created }; Remove Space; New Project → { project }
  // machine: the short id of another computer (New Space's Where); the server makes the Space there
  createSpace: (title, root, machine) => request('POST', '/api/spaces', { title, root, ...(machine ? { machine } : {}) }),
  // The folder picker without Real.app: folder names in one folder of the server (its home folder or a Space).
  dirs: (path = '', hidden = false, machine = null) => request('GET', `/api/dirs?path=${encodeURIComponent(path)}${hidden ? '&hidden=1' : ''}${machine ? `&machine=${encodeURIComponent(machine)}` : ''}`),
  inspectFolder: (path, machine = null) => request('GET', `/api/folder?path=${encodeURIComponent(path)}${machine ? `&machine=${encodeURIComponent(machine)}` : ''}`),
  renameSpace: (id, title) => request('PATCH', `/api/spaces/${encodeURIComponent(id)}`, { title }),
  removeSpace: (id) => request('DELETE', `/api/spaces/${encodeURIComponent(id)}`),
  createProject: (spaceId, name) => request('POST', `/api/spaces/${encodeURIComponent(spaceId)}/projects`, { name }),
  // {q, latest?, includeOther?, prefix?, limit?} → {results: [{agent, nameRanges, snippet}], indexing: {done, total}|null}
  searchChats: (body) => request('POST', '/api/agents/search', body),
  agent: (id) => request('GET', '/api/agents/' + encodeURIComponent(id)),
  agents: (all) => request('GET', '/api/agents' + (all ? '?all=1' : '')),
  graph: (spaceId) => request('GET', '/api/graph' + (spaceId ? `?space=${encodeURIComponent(spaceId)}` : '')),
  createAgent: (body) => request('POST', '/api/agents', body),
  updateCodex: (updateId) => request('POST', '/api/codex/update', { updateId }),
  // free: the user confirmed that the job holding its id (after /branch in it) may be restarted (409 job_taken)
  branch: (id, name) => request('POST', `/api/agents/${encodeURIComponent(id)}/branch`, name ? { name } : {}),
  resume: (id, free) => request('POST', `/api/agents/${encodeURIComponent(id)}/resume`, free ? { free: true } : undefined),
  stop: (id) => request('POST', `/api/agents/${encodeURIComponent(id)}/stop`),
  vscode: (id) => request('POST', `/api/agents/${encodeURIComponent(id)}/vscode`),
  takeOver: (id) => request('POST', `/api/agents/${encodeURIComponent(id)}/take-over`),
  send: (id, text, submit) => request('POST', `/api/agents/${encodeURIComponent(id)}/send`, { text, submit }),
  // The chat is on screen: Proactive's mark on it goes once its turn is over (an older server answers 404).
  agentSeen: (id) => request('POST', `/api/agents/${encodeURIComponent(id)}/seen`, {}),
  // the chat as normalized messages (phone chat view): { limit } | { after: cursor } | { before: messageId, limit }
  messages: (id, params = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v != null) qs.set(k, String(v));
    return request('GET', `/api/agents/${encodeURIComponent(id)}/messages${qs.size ? '?' + qs : ''}`);
  },
  // what "/" lists in a chat: its commands and skills (server lib/commands.js)
  commands: (id) => request('GET', `/api/agents/${encodeURIComponent(id)}/commands`),
  patch: (id, body) => request('PATCH', `/api/agents/${encodeURIComponent(id)}`, body),
  route: (body) => request('POST', '/api/route', body),
  feedback: (text, chosenId) => request('POST', '/api/route/feedback', { text, chosenId }),
  windows: (spaceId, action, body) => request('POST', `/api/spaces/${encodeURIComponent(spaceId)}/windows/${action}`, body),
  // One VS Code or Cursor window that Close left open: show it, or close it ({ folder, save }).
  windowOne: (spaceId, action, body) => request('POST', `/api/spaces/${encodeURIComponent(spaceId)}/windows/window/${action}`, body),
  remote: () => request('GET', '/api/remote'),
  setRemote: (enabled) => request('POST', '/api/remote', { enabled }),
  pair: (code) => request('POST', '/api/pair', { code }),
  // Reach Real from anywhere through the relay (status, the pairing QR on the Mac, paired phones)
  relay: () => request('GET', '/api/relay'),
  setRelay: (enabled) => request('POST', '/api/relay', { enabled }),
  relayNewCode: () => request('POST', '/api/relay/pair'),
  relayRemove: (id) => request('DELETE', `/api/relay/devices/${encodeURIComponent(id)}`),
  // Other computers in this Real (server lib/machines.js): paired through the relay from the link `orbit pair` prints
  machines: () => request('GET', '/api/machines'),
  addMachine: (link) => request('POST', '/api/machines', { link }),
  machineHosts: () => request('GET', '/api/machines/hosts'), // Add Computer…: the hosts of ~/.ssh/config
  connectMachine: (host) => request('POST', '/api/machines/connect', { host }),
  renameMachine: (id, name) => request('PATCH', `/api/machines/${encodeURIComponent(id)}`, { name }),
  removeMachine: (id) => request('DELETE', `/api/machines/${encodeURIComponent(id)}`),
  // Web Push for the phone (VAPID key, subscriptions, a test message)
  push: () => request('GET', '/api/push'),
  pushSubscribe: (subscription, label) => request('POST', '/api/push/subscribe', { subscription, label }),
  pushUnsubscribe: (endpoint) => request('POST', '/api/push/unsubscribe', { endpoint }),
  pushTest: (endpoint) => request('POST', '/api/push/test', endpoint ? { endpoint } : {}),
  trust: (path, account, agentKind) => request('POST', '/api/trust', { path, account, agentKind }),
  starStatus: () => request('GET', '/api/star'),
  // Limits (5 hours, week) and usage per account; refresh asks the agents again now
  usage: (refresh) => request('GET', `/api/usage${refresh ? '?refresh=1' : ''}`),
  star: () => request('POST', '/api/star'),
  // Accounts (one per Space and coding agent) and their sign-in (`claude auth login` / `codex login` in a server PTY)
  accounts: () => request('GET', '/api/accounts'),
  // what new chats may do without asking; spaceId: on the computer of that Space
  permissions: (spaceId) => request('GET', `/api/permissions${spaceId ? `?space=${encodeURIComponent(spaceId)}` : ''}`),
  setPermissions: (mode) => request('PUT', '/api/permissions', { mode }),
  keepLoginChange: (id) => request('POST', `/api/accounts/login-changes/${encodeURIComponent(id)}/keep`),
  setSpaceAccount: (spaceId, account, agent = 'claude') => request('PUT', `/api/spaces/${encodeURIComponent(spaceId)}/account`, { account, agent }),
  login: (accountId, body) => request('POST', `/api/accounts/${encodeURIComponent(accountId)}/login`, body),
  // A Claude account on another provider: {baseUrl, token, model?, id?} → {account} (the key is never sent back).
  saveProvider: (body) => request('POST', '/api/accounts/provider', body),
  loginStatus: (loginId) => request('GET', `/api/logins/${encodeURIComponent(loginId)}`),
  loginCode: (loginId, code) => request('POST', `/api/logins/${encodeURIComponent(loginId)}/code`, { code }),
  cancelLogin: (loginId) => request('DELETE', `/api/logins/${encodeURIComponent(loginId)}`),
};

export async function probeServer(timeoutMs = 1500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = token ? { 'x-orbit-token': token } : {};
    const res = await fetch('/api/health', { headers, signal: ctrl.signal });
    if (!res.ok) return { ok: false, reason: `health returned ${res.status}` };
    const data = await res.json();
    return data && data.ok ? { ok: true, version: data.version, features: data.features, capabilities: data.capabilities || null } : { ok: false, reason: 'health not ok' };
  } catch (e) {
    return { ok: false, reason: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

export function wsUrl(path, params = {}) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null) qs.set(k, String(v));
  if (token) qs.set('token', token);
  const s = qs.toString();
  return `${proto}//${location.host}${path}${s ? '?' + s : ''}`;
}

function relaySocket(path, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null) qs.set(k, String(v));
  const s = qs.toString();
  return relayClient().socket(path + (s ? '?' + s : ''));
}

export function openTermSocket(agentId, cols, rows) {
  if (fixtures) {
    const a = fixtureAgent(agentId);
    return new FakeTermSocket(a || { id: agentId, name: agentId, cwd: '~', status: 'idle', lastPrompt: null }, cols, rows);
  }
  const ws = RELAY_MODE ? relaySocket('/ws/term', { agent: agentId, cols, rows }) : new WebSocket(wsUrl('/ws/term', { agent: agentId, cols, rows }));
  ws.binaryType = 'arraybuffer';
  return ws;
}

// Claude Code's warning about Full Access, in its own window (the `accept` of a 409 permissions_not_accepted). Closes with
// 4200 once the user accepted it.
export function openAcceptSocket(key, spaceId, cols, rows) {
  if (fixtures) return new FakeAcceptSocket();
  const params = { accept: key, space: spaceId || '', cols, rows };
  const ws = RELAY_MODE ? relaySocket('/ws/term', params) : new WebSocket(wsUrl('/ws/term', params));
  ws.binaryType = 'arraybuffer';
  return ws;
}

// /ws/events with exponential backoff. Returns a stop function.
export function connectEvents({ onMessage, onState }) {
  if (fixtures) {
    onState && onState('open');
    fixtureServer(onState);
    return subscribeFixtureEvents(onMessage);
  }
  let ws = null;
  let stopped = false;
  let attempt = 0;
  let timer = null;
  const open = () => {
    if (stopped) return;
    onState && onState(attempt ? 'reconnecting' : 'connecting');
    ws = RELAY_MODE ? relaySocket('/ws/events') : new WebSocket(wsUrl('/ws/events'));
    ws.onopen = () => {
      const wasRetry = attempt > 0;
      attempt = 0;
      onState && onState('open', { reconnected: wasRetry });
    };
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(ev.data));
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = () => {
      if (stopped) return;
      attempt++;
      const wait = Math.min(15000, 500 * 2 ** Math.min(attempt, 5)) + Math.random() * 300;
      onState && onState('closed', { retryIn: wait });
      timer = setTimeout(open, wait);
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  };
  open();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (ws) ws.close();
  };
}
