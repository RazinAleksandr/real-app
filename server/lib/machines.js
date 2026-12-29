// Other machines' Real servers in this one (SPEC "Machines"): this server pairs with each through the relay as an
// ordinary device (the same Noise NK session and device token as a phone), keeps one session per machine, and lists
// their Spaces and chats next to its own. A remote id is `<id>~<m>`, where m is the first 8 characters of the
// machine's hostId; local ids never change. Requests for a remote id go to its machine with the suffix taken off, and
// what comes back gets it put on (rewrite). For the other machine this one is just a device: it cannot pair others,
// reads files only inside Spaces, and is removed there like a phone.
//
// State: ORBIT_HOME/machines.json (mode 0600: it holds a device token per machine).
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { ORBIT_HOME, HttpError } from './util.js';
import { noise } from './noise-node.js';
import { decodeOffer } from './relay-wire.js';
import { RelayClient } from './relay-client.js';

const FILE = path.join(ORBIT_HOME, 'machines.json');
const SHORT = 8;
const PAIR_TIMEOUT = 20000;
const td = new TextDecoder();

export const shortId = (hostId) => String(hostId).slice(0, SHORT);

// '<id>~<m>' → { id, m }; the last '~', since a phone that has this server as its second machine adds its own.
export function splitId(s) {
  const t = String(s || '');
  const i = t.lastIndexOf('~');
  return i > 0 && i < t.length - 1 ? { id: t.slice(0, i), m: t.slice(i + 1) } : null;
}

// The id fields of a chat, a Space's own id, and agentId wherever it names a chat (a page of messages, an event).
// Anything else (project ids, paths, accounts) is the machine's own. Its chats outside every Space stay in "other":
// they show in this Real's Other, and the machine's own Other is not listed (one Other, not one per machine).
const OTHER = 'other';
const AGENT_IDS = ['id', 'spaceId', 'folderSpaceId', 'parent', 'branchOf'];

export function rewrite(v, m) {
  if (Array.isArray(v)) return v.map((x) => rewrite(x, m));
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = rewrite(x, m);
  const isChat = typeof v.id === 'string' && 'spaceId' in v;
  const isSpace = typeof v.id === 'string' && typeof v.title === 'string' && Array.isArray(v.projects);
  const inOther = (k) => (k === 'spaceId' || k === 'folderSpaceId') && out[k] === OTHER;
  if (isChat) for (const k of AGENT_IDS) if (typeof out[k] === 'string' && out[k] && !inOther(k)) out[k] = `${out[k]}~${m}`;
  if (isSpace) out.id = `${v.id}~${m}`;
  if (typeof v.agentId === 'string' && v.agentId) out.agentId = `${v.agentId}~${m}`;
  if (isChat || isSpace) out.machine = m;
  return out;
}

// A request body for machine m: its ids lose the suffix. A chat cannot move to a Space of another machine.
function localBody(b, m) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
  const out = { ...b };
  for (const [k, x] of Object.entries(out)) {
    if (typeof x !== 'string') continue;
    const s = splitId(x);
    if (s && s.m === m) out[k] = s.id;
    else if (k === 'spaceId') throw new HttpError(400, { error: 'other_machine', message: 'A chat stays on its computer: pick a Space on the same computer.' });
  }
  return out;
}

// The pairing link from `orbit pair` or the Remote panel: https://<relay>/#pair=v1.… → { base, offer }
export function parseLink(link) {
  const s = String(link || '').trim();
  const at = s.search(/[#?&]pair=/);
  if (at < 0) return null;
  const offer = decodeOffer(s.slice(at).replace(/^[#?&]pair=/, '').split(/[&#\s]/)[0]);
  let base;
  try {
    const u = new URL(s.slice(0, at));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    base = `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
  return offer ? { base, offer } : null;
}

const PAIR_ERRORS = {
  offer_expired: 'This link has expired or was already used. Run orbit pair on that computer again and paste the new link.',
  bad_secret: 'This link has expired or was already used. Run orbit pair on that computer again and paste the new link.',
  too_many_devices: 'That computer already has 20 paired devices. Remove one there (+ → Connect Phone… lists them), then try again.',
};

class Machine {
  constructor(rec, hub) {
    this.rec = rec;
    this.hub = hub;
    this.m = shortId(rec.id);
    this.status = 'connecting';
    this.error = null;
    this.lastSeen = rec.lastSeen || null;
    this.version = null;
    this.spaces = [];
    this.agents = [];
    this.events = null;
    this.stopped = false;
  }

  start() {
    this.client = new RelayClient({
      base: this.rec.relay,
      hostId: this.rec.id,
      key: this.rec.key,
      auth: { token: this.rec.token },
      noise,
      WebSocketImpl: WebSocket,
      onState: (s, e) => this.onState(s, e),
    });
    this.client.start();
  }

  stop() {
    this.stopped = true;
    this.events?.close();
    this.client?.stop();
  }

  // Relay states → what the user sees: online, connecting, offline (its Real is not on the relay, or the relay is out
  // of reach for a while) or failed (removed there: pair again).
  onState(s, error) {
    if (this.stopped) return;
    const status = s === 'ready' ? 'online'
      : s === 'failed' ? 'failed'
      : s === 'waiting' || this.status === 'offline' || this.client?.attempt >= 2 ? 'offline'
      : 'connecting';
    if (status === 'online' || this.status === 'online') this.lastSeen = Date.now();
    const changed = status !== this.status || (error || null) !== this.error;
    this.status = status;
    this.error = status === 'failed' ? error || null : null;
    if (s === 'ready') this.synced = this.sync();
    if (changed) this.hub.emit('machines');
  }

  info() {
    return { id: this.rec.id, short: this.m, name: this.rec.name, ssh: this.rec.ssh || null, status: this.status, error: this.error, lastSeen: this.lastSeen, version: this.version, host: this.host || null };
  }

  // → { status, ct, body: Uint8Array }
  async raw(method, p, body) {
    if (this.status !== 'online') {
      throw new HttpError(503, { error: 'machine_offline', message: `${this.rec.name} is offline. Try again when it is back.` });
    }
    try {
      return await this.client.request(method, p, body === undefined ? {} : { ct: 'application/json', body: JSON.stringify(body) });
    } catch (e) {
      throw new HttpError(503, { error: 'machine_offline', message: `${this.rec.name} did not answer (${e.message}). Try again in a moment.` });
    }
  }

  // A JSON request with ids rewritten both ways; the machine's own error codes pass through.
  async call(method, p, body) {
    const r = await this.raw(method, p, body === undefined ? undefined : localBody(body, this.m));
    let data = null;
    try {
      data = JSON.parse(td.decode(r.body));
    } catch {}
    // Send an accepted Codex update back to the computer whose CLI refused the launch.
    if (data?.error === 'codex_update_required' && data.updateId) data.updateId += `~${this.m}`;
    if (r.status >= 400) throw new HttpError(r.status, data && data.error ? data : { error: 'machine_error', message: `${this.rec.name} answered ${r.status}.` });
    return rewrite(data, this.m);
  }

  async sync() {
    try {
      const [health, spaces, agents] = await Promise.all([this.call('GET', '/api/health'), this.call('GET', '/api/spaces'), this.call('GET', '/api/agents')]);
      this.version = health?.version || null;
      this.host = health?.capabilities?.host || null;
      this.spaces = Array.isArray(spaces) ? spaces.filter((s) => !s.virtual) : [];
      this.agents = Array.isArray(agents) ? agents : [];
      this.hub.emit('spaces');
      this.hub.emit('agents');
      this.hub.emit('machines');
    } catch (e) {
      console.error(`[orbit] machine ${this.rec.name}: ${e.message}`);
    }
    this.openEvents();
  }

  async loadSpaces() {
    const s = await this.call('GET', '/api/spaces');
    if (Array.isArray(s)) this.spaces = s.filter((x) => !x.virtual);
    this.hub.emit('spaces');
  }

  // New Space with Where set to this machine: made there; its list here has it before the answer goes back, so the
  // page that asked can open it at once.
  async createSpace(body) {
    const out = await this.call('POST', '/api/spaces', body);
    await this.loadSpaces().catch(() => {});
    return out;
  }

  // The machine's /ws/events, kept open while it is online: its chats' changes and notifications come here.
  openEvents() {
    if (this.stopped || this.status !== 'online' || (this.events && this.events.readyState <= 1)) return;
    const s = this.client.socket('/ws/events');
    this.events = s;
    s.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : td.decode(ev.data));
      } catch {
        return;
      }
      this.event(msg);
    };
    s.onclose = () => {
      if (this.events !== s) return;
      this.events = null;
      if (!this.stopped && this.status === 'online') setTimeout(() => this.openEvents(), 2000);
    };
  }

  event(msg) {
    const m = this.m;
    if (msg.type === 'agents' && Array.isArray(msg.agents)) {
      this.agents = rewrite(msg.agents, m);
      this.hub.emit('agents');
    } else if (msg.type === 'spaces') {
      this.loadSpaces().catch(() => {});
    } else if (msg.type === 'agent_renamed' && msg.from && msg.to) {
      this.hub.emit('event', { type: 'agent_renamed', from: `${msg.from}~${m}`, to: `${msg.to}~${m}`, reuse: msg.reuse });
    } else if (msg.type === 'talk' && msg.source && msg.target) {
      this.hub.emit('event', { type: 'talk', source: `${msg.source}~${m}`, target: `${msg.target}~${m}`, at: msg.at });
    } else if (msg.type === 'notify' && msg.agentId) {
      this.hub.emit('notify', { ...msg, agentId: `${msg.agentId}~${m}`, machine: m });
    }
  }
}

class Machines extends EventEmitter {
  constructor() {
    super();
    this.list = [];
  }

  start() {
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch {}
    for (const rec of Array.isArray(data.machines) ? data.machines : []) {
      if (!rec?.id || !rec.token || !rec.key || !rec.relay) continue;
      const mc = new Machine(rec, this);
      this.list.push(mc);
      mc.start();
    }
  }

  stop() {
    for (const mc of this.list) mc.stop();
  }

  save() {
    fs.mkdirSync(ORBIT_HOME, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ machines: this.list.map((mc) => ({ ...mc.rec, lastSeen: mc.lastSeen })) }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE);
  }

  info() {
    return this.list.map((mc) => mc.info());
  }

  byShort(m) {
    return this.list.find((mc) => mc.m === m) || null;
  }

  // A remote id → { machine, id }; null for this machine's own ids.
  route(fullId) {
    const s = splitId(fullId);
    const mc = s && this.byShort(s.m);
    return mc ? { machine: mc, id: s.id } : null;
  }

  spaces() {
    return this.list.flatMap((mc) => mc.spaces);
  }

  agents() {
    return this.list.flatMap((mc) => mc.agents);
  }

  require(id) {
    const mc = this.list.find((x) => x.rec.id === id || x.m === id);
    if (!mc) throw new HttpError(404, { error: 'unknown_machine', message: 'No such computer. It may have been removed.' });
    return mc;
  }

  // Pair with a machine from its link, as a device named after this one (`ssh`: the host it came from, Connect a Server…). Pairing the same machine again replaces
  // its token (after "Removed there", say).
  async add({ link, name, ssh }, { ownHostId, label }) {
    const parsed = parseLink(link);
    if (!parsed) throw new HttpError(400, { error: 'bad_link', message: 'Paste the whole link that orbit pair printed on that computer.' });
    const { base, offer } = parsed;
    if (offer.hostId === ownHostId) throw new HttpError(400, { error: 'own_machine', message: 'This is the link of this Real. Paste the link from the other computer.' });
    const pairing = new RelayClient({ base, hostId: offer.hostId, key: offer.key, auth: { pair: offer.secret, label }, noise, WebSocketImpl: WebSocket });
    pairing.start();
    const state = await pairing.whenSettled(PAIR_TIMEOUT);
    const { auth, mac, device, error } = pairing;
    pairing.stop();
    if (state !== 'ready' || !auth.token) {
      throw new HttpError(state === 'failed' ? 400 : 504, {
        error: state === 'failed' ? error || 'pair_failed' : 'machine_unreachable',
        message: PAIR_ERRORS[error] || (state === 'failed' ? `Pairing failed (${error}).` : 'That computer did not answer. Check that its Real is running with the relay on, then try again.'),
      });
    }
    const old = this.list.find((x) => x.rec.id === offer.hostId);
    if (old) {
      old.stop();
      this.list = this.list.filter((x) => x !== old);
    }
    const rec = { id: offer.hostId, name: String(name || '').trim().slice(0, 60) || old?.rec.name || mac || 'Computer', relay: base, key: offer.key, token: auth.token, device: device?.id || null, ssh: ssh || old?.rec.ssh || null, addedAt: Date.now() };
    const mc = new Machine(rec, this);
    this.list.push(mc);
    this.save();
    mc.start();
    await mc.client.whenSettled(PAIR_TIMEOUT);
    // its lists first, so the page that added it can open its first Space at once
    if (mc.synced) await Promise.race([mc.synced, new Promise((r) => setTimeout(r, 8000))]);
    this.emit('machines');
    return mc.info();
  }

  rename(id, name) {
    const mc = this.require(id);
    const t = String(name || '').trim().slice(0, 60);
    if (!t) throw new HttpError(400, { error: 'bad_name', message: 'Give the computer a name.' });
    mc.rec.name = t;
    this.save();
    this.emit('machines');
    return mc.info();
  }

  // Forget the machine here and, when it answers, take this device off its list too.
  async remove(id) {
    const mc = this.require(id);
    if (mc.status === 'online' && mc.rec.device) {
      await mc.raw('DELETE', `/api/relay/devices/${encodeURIComponent(mc.rec.device)}`).catch(() => {});
    }
    mc.stop();
    this.list = this.list.filter((x) => x !== mc);
    this.save();
    this.emit('machines');
    this.emit('spaces');
    this.emit('agents');
    return { ok: true };
  }
}

export const machines = new Machines();
