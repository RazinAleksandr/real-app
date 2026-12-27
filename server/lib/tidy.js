// Tidy Up: chats nobody used for a while go to the archive. Plain rules, no model, so it also works with Proactive off.
// Real asks the first time; the user may then let it do the same by itself once a day. Archiving is easy to undo.
// Deleting is only ever the user's, from the archive, with the agent's own command (lib/chat-delete.js).
//
// What the server cannot see (tabs, the Wall, unsent text in the chat view, turns nobody looked at) every window reports
// (`held`); the reports are kept, so these chats stay also while Real is closed.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError, saveState as saveStateFile } from './util.js';

const DAY = 86400e3;
const SHORT_DAYS = 3; // a try, or a chat whose folder is gone
export const PERIODS = [0, 7, 14, 30]; // days without use; 0: never
const DEFAULT_DAYS = 14;
const SNOOZE_MS = 30 * DAY; // Not Now
const AUTO_EVERY_MS = DAY;
const WINDOW_GONE_MS = 15 * 60e3; // a window that reported nothing for this long while another of its app did is closed
const REPORT_TTL_MS = 60 * DAY; // the last report of an app or browser nobody opened since
const REPORT_MAX = 1000;
const STOPS = 4; // chats stopped at once

// A folder on a drive that is not connected is not gone.
export function folderGone(cwd) {
  if (!cwd || fs.existsSync(cwd)) return false;
  const volume = /^\/(?:Volumes|media\/[^/]+|mnt)\/[^/]+/.exec(cwd)?.[0] || path.parse(cwd).root;
  return fs.existsSync(volume);
}

// What a terminal's input leaves unsent: true (text after the last Enter), false (sent or cleared), null (no change:
// keys that type nothing, answers of the terminal itself).
export function unsentAfter(input) {
  const s = input.replace(/\x1b\r/g, ' ') // Option+Enter: a new line in the message
    .replace(/\x1b[\]P_^][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '').replace(/\x1bO./g, '').replace(/\x1b./g, '');
  const end = Math.max(s.lastIndexOf('\r'), s.lastIndexOf('\x03'), s.lastIndexOf('\x15'));
  if (/[^\x00-\x1f\x7f]/.test(s.slice(end + 1))) return true;
  return end >= 0 ? false : null;
}

export class Tidy extends EventEmitter {
  // deps: registry; stop(id) → {ok, output}; reminders() → chat ids with a reminder; moments() → chat ids with a live
  // Proactive card; elsewhere(agents) → ids open in a terminal the scan cannot see (Codex).
  constructor({ registry, state, stop, reminders = () => [], moments = () => [], elsewhere = async () => [], now = () => Date.now(), saveState = saveStateFile }) {
    super();
    Object.assign(this, { registry, state, stop, reminders, moments, elsewhere, now, saveState });
    this.chain = Promise.resolve();
    const s = state.tidy ||= {};
    s.windows ||= {};
    s.unseen ||= {};
    s.unsent ||= {};
    this.reported = new Map(); // window key → when it reported last; after a restart every window gets time to come back
    const t = now();
    for (const [k, w] of Object.entries(s.windows)) t - w.at > REPORT_TTL_MS ? delete s.windows[k] : this.reported.set(k, t);
    // Archived before Real kept the date: from now on, so nothing looks older than it is.
    const undated = Object.entries(state.agents).filter(([, f]) => f.archived && !f.archivedAt);
    for (const [, f] of undated) Object.assign(f, { archivedAt: t, archivedWhy: 'you' });
    if (undated.length) saveState(state);
    registry.on('notify', (ev) => { if (ev.kind === 'done') this.finished(ev.agentId); });
    registry.on('agents', () => this.bringBack());
  }

  get s() { return this.state.tidy; }
  get days() { return PERIODS.includes(this.s.days) ? this.s.days : DEFAULT_DAYS; }
  save() { this.saveState(this.state); }

  // One change at a time: two windows, the daily run and an Undo never overlap.
  serial(fn) {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => {});
    return p;
  }

  // ---- what stays ------------------------------------------------------------------------------------------------

  // A window's report: every chat it holds (tabs, Wall, unsent text, finished and not looked at) and the ones on screen.
  report({ client, window, ids = [], viewing = [] }) {
    const list = (v) => Array.isArray(v) && v.length <= REPORT_MAX && v.every((x) => typeof x === 'string' && x.length <= 160);
    if (![client, window].every((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)) || !list(ids) || !list(viewing)) {
      throw new HttpError(400, { error: 'bad_report', message: 'Not a window report.' });
    }
    const key = `${client}/${window}`;
    const t = this.now();
    let changed = false;
    for (const k of Object.keys(this.s.windows)) {
      if (k !== key && k.startsWith(`${client}/`) && t - (this.reported.get(k) || 0) > WINDOW_GONE_MS) { delete this.s.windows[k]; this.reported.delete(k); changed = true; }
    }
    this.reported.set(key, t);
    const held = [...new Set([...ids, ...viewing])].sort();
    const old = this.s.windows[key];
    if (!old || old.ids.join() !== held.join() || t - old.at > 3600e3) { this.s.windows[key] = { at: t, ids: held }; changed = true; }
    for (const id of viewing) if (this.s.unseen[id]) { delete this.s.unseen[id]; changed = true; }
    if (changed) this.save();
    return { ok: true };
  }

  finished(id) { this.mark('unseen', id, true); }
  seen(id) { this.mark('unseen', id, false); }
  typed(id, input) {
    const left = unsentAfter(String(input));
    if (left !== null) this.mark('unsent', id, left);
  }

  mark(what, id, on) {
    const m = this.s[what];
    if (!!m[id] === on) return;
    if (on) m[id] = this.now(); else delete m[id];
    this.save();
  }

  // Why this chat may go now: 'folder' | 'try' | 'quiet', or null. `ctx`: held (context()), days.
  reason(a, { held, days }, now = this.now()) {
    if (!a || a.archived || a.pinned || !a.lastActive) return null;
    if (a.status === 'working' || a.status === 'needs_input' || a.status === 'live_elsewhere' || a.pending || held.has(a.id)) return null;
    const age = now - a.lastActive;
    const f = this.state.agents[a.id] || {};
    // Kept by the user: not until it is used again, and then after the whole period.
    if (f.keptAt) {
      if (a.lastActive <= f.keptAt || age <= (days || DEFAULT_DAYS) * DAY) return null;
    }
    if (age > SHORT_DAYS * DAY && folderGone(a.cwd)) return 'folder';
    if (age > SHORT_DAYS * DAY && a.userCount === 1) return 'try';
    return days && age > days * DAY ? 'quiet' : null;
  }

  // Everything that is in use somewhere.
  held() {
    const out = new Set([...this.reminders(), ...this.moments(), ...Object.keys(this.s.unseen)]);
    for (const w of Object.values(this.s.windows)) for (const id of w.ids) out.add(id);
    for (const id of Object.keys(this.s.unsent)) if (this.registry.agents.get(id)?.attachable) out.add(id); // text typed in a terminal goes with its process
    for (const a of this.registry.agents.values()) {
      if (a.parent && !a.archived && (a.attachable || ['working', 'needs_input', 'live_elsewhere'].includes(a.status))) out.add(a.parent);
    }
    return out;
  }

  // The chats that can go: [{id, reason}], the ones in the list only (a chat past the list's age is out of the way).
  async items({ days = this.days } = {}) {
    const ctx = { held: this.held(), days };
    const found = this.registry.list().map((a) => [a, this.reason(a, ctx)]).filter(([, r]) => r);
    const elsewhere = new Set(found.length ? await this.elsewhere(found.map(([a]) => a)) : []);
    return found.filter(([a]) => !elsewhere.has(a.id)).map(([a, reason]) => ({ id: a.id, reason }));
  }

  // `look`: the user asked (Tidy Up Chats…), so also while Real does it by itself or was told never.
  async view({ look = false } = {}) {
    const { auto, batch, snoozedUntil } = this.s;
    // nothing of it is archived any more (brought back or deleted one by one): nothing to undo
    const last = batch?.ids.some((id) => this.state.agents[id]?.archived) ? { id: batch.id, at: batch.at, count: batch.ids.length, auto: !!batch.auto } : null;
    return { days: this.days, auto: !!auto, snoozedUntil: snoozedUntil || 0, items: look || (!auto && this.days) ? await this.items() : [], last };
  }

  // ---- the archive -----------------------------------------------------------------------------------------------

  set({ days, auto } = {}) {
    if (days !== undefined && !PERIODS.includes(days)) throw new HttpError(400, { error: 'bad_period', message: 'Choose 7, 14 or 30 days, or never.' });
    if (auto !== undefined && typeof auto !== 'boolean') throw new HttpError(400, { error: 'bad_setting', message: 'auto is true or false.' });
    if (days !== undefined) this.s.days = days;
    if (auto !== undefined) this.s.auto = auto;
    this.save();
    this.emit('changed');
  }

  snooze() {
    this.s.snoozedUntil = this.now() + SNOOZE_MS;
    this.save();
    this.emit('changed');
  }

  // Archive these chats, each only if the rules still allow it at that moment. `keep`: unticked in Review. The batch is
  // saved in the same write as the chats it archived, so an Undo is right also after a restart in the middle.
  archive(ids, { keep = [], auto = false } = {}) {
    return this.serial(async () => {
      await this.registry.refresh(true);
      const why = new Map((await this.items()).map((x) => [x.id, x.reason]));
      const kept = keep.filter((id) => why.has(id));
      const go = [...new Set(ids)].filter((id) => why.has(id) && !kept.includes(id));
      const batch = { id: crypto.randomUUID(), at: this.now(), auto, ids: [], open: true };
      // the daily run cut short by a restart goes on in its own batch: one line, one Undo
      if (auto && this.s.batch?.open && this.s.batch.auto) Object.assign(batch, this.s.batch);
      const allowed = (id) => this.reason(this.registry.agents.get(id), { held: this.held(), days: this.days });
      const put = (list) => {
        if (!list.length) return;
        batch.ids = [...batch.ids, ...list];
        this.s.batch = batch;
        this.registry.setFlagsMany(list.map((id) => [id, archivedFlags(this.registry.agents.get(id), why.get(id), this.now())]));
      };
      if (kept.length) this.registry.setFlagsMany(kept.map((id) => [id, { keptAt: this.registry.agents.get(id).lastActive }]));
      const runs = go.filter((id) => this.registry.agents.get(id)?.attachable);
      put(go.filter((id) => !runs.includes(id) && allowed(id)));
      const next = async () => {
        for (let id; (id = runs.shift());) {
          if (!allowed(id)) continue;
          const r = await this.stop(id).catch((e) => ({ ok: false, output: e.message }));
          if (r.ok && allowed(id)) put([id]);
        }
      };
      await Promise.all(Array.from({ length: STOPS }, next));
      delete batch.open;
      if (auto) this.s.autoAt = this.now();
      this.save();
      this.emit('changed');
      const done = new Set(batch.ids);
      return { last: batch.ids.length ? { id: batch.id, at: batch.at, count: batch.ids.length, auto } : null, archived: [...done],
        skipped: ids.filter((id) => this.registry.agents.has(id) && !this.registry.agents.get(id).archived && !keep.includes(id)).length };
    });
  }

  undo(id) {
    return this.serial(async () => {
      const { batch, undone } = this.s;
      if (undone && undone === id) return; // another window was faster
      if (!batch || batch.id !== id) throw new HttpError(409, { error: 'undo_gone', message: 'There is a newer batch. Open the archive to bring chats back.' });
      delete this.s.batch;
      this.s.undone = id;
      this.back(batch.ids);
      this.emit('changed');
    });
  }

  restore(ids) {
    return this.serial(async () => { this.back(ids); this.emit('changed'); });
  }

  // Back in the list by the user's hand: not suggested again until it is used and quiet for the whole period.
  back(ids) {
    const list = ids.filter((id) => this.state.agents[id]?.archived);
    if (list.length) this.registry.setFlagsMany(list.map((id) => [id, { ...NOT_ARCHIVED, keptAt: this.registry.agents.get(id)?.lastActive || this.now() }]));
    else this.save();
  }

  // A new message in an archived chat, from anywhere (Real, the phone, a terminal), brings it back.
  bringBack() {
    const used = [];
    for (const [id, f] of Object.entries(this.state.agents)) {
      if (!f.archived) continue;
      const a = this.registry.agents.get(id);
      if (!a) continue;
      if (!f.archivedMark) f.archivedMark = messageMark(a);
      else if (newMessage(f.archivedMark, a)) used.push([id, NOT_ARCHIVED]);
    }
    if (used.length) queueMicrotask(() => { this.registry.setFlagsMany(used.filter(([id]) => this.state.agents[id]?.archived)); this.emit('changed'); });
  }

  // ---- by itself -------------------------------------------------------------------------------------------------

  // Once a day, when the user turned it on. Quiet: no notification, one line in the orb's panel, or in the
  // archive when Proactive is off.
  async tick() {
    return this.ticking ||= this.daily().finally(() => { this.ticking = null; }); // one at a time, however long it takes
  }
  async daily() {
    if (!this.s.auto || !this.days || this.now() - (this.s.autoAt || 0) < AUTO_EVERY_MS) return null;
    const ids = (await this.items()).map((x) => x.id);
    if (!ids.length && !(this.s.batch?.open && this.s.batch.auto)) {
      this.s.autoAt = this.now();
      this.save();
      return null;
    }
    return this.archive(ids, { auto: true });
  }
}

export const NOT_ARCHIVED = { archived: null, archivedAt: null, archivedWhy: null, archivedMark: null };

// The user's last message of a chat, "<when>:<how many>:<which>". Opening or stopping a chat may move the time, never the
// rest: only both together are a new message.
export function messageMark(a) {
  const words = crypto.createHash('sha256').update(a.lastPrompt || '').digest('hex').slice(0, 8);
  return `${a.lastActive}:${a.userCount}:${words}`;
}
function newMessage(mark, a) {
  const [when, ...message] = mark.split(':');
  return a.lastActive > Number(when) && message.join(':') !== messageMark(a).split(':').slice(1).join(':');
}

// The flags of a chat going to the archive. why: 'you' or the rule's reason.
export const archivedFlags = (a, why, now = Date.now()) => ({ archived: true, archivedAt: now, archivedWhy: why, archivedMark: messageMark(a), keptAt: null });
