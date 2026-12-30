// AJournal: notes about the work, kept on this Mac and shown on every device (the Mac's window, the phone). A note
// is a title and text with images, voice recordings and files, placed in Space → project (or the Space's General), or
// not placed yet (Unsorted). It may quote a chat (source: words kept from a conversation) and carry a reminder
// (remindAt): when it comes, the note is in Needs you and the Mac and the phone get a notification ('reminder'). Notes belong to a project, never to one chat: every chat of the project can use them. A
// note written without a place is placed by a one-shot haiku call, like the ⌥Space router, with where the user was as
// a hint; a note moved by hand becomes an example for the next ones. Chats get notes on request: the page attaches one
// to a chat's message as a file (note.md, or a part of it in excerpts/), as a picture goes in by its path, and agents
// read them with `orbit notes`.
//
//   ORBIT_HOME/journal/<id>/meta.json              the note (the source of truth)
//   ORBIT_HOME/journal/<id>/note.md                the same note for agents and people: text, place, attachments by path
//   ORBIT_HOME/journal/<id>/excerpts/<hash>.md     a part of the note, attached to a chat on its own
//   ORBIT_HOME/journal/<id>/<file>                 its attachments
//   ORBIT_HOME/journal/examples.json               placements made by hand (text → place), the newest 40
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { CLAUDE_BIN, HOME, HttpError, ORBIT_COMMAND, ORBIT_HOME, readJson, relTime, run, writeJsonAtomic } from './util.js';
import { OTHER_SPACE, discoverProjects, getSpace, loadSpaces, locate } from './spaces.js';
import { MAX_UPLOAD, uploadName, writeBody } from './uploads.js';
import { requestView } from './voice-requests.js';

export const JOURNAL_DIR = path.join(ORBIT_HOME, 'journal');
const EXAMPLES_FILE = path.join(JOURNAL_DIR, 'examples.json');
const CLASSIFY_DIR = path.join(JOURNAL_DIR, '.classify'); // the haiku call's cwd: no project files around it
const PARTS_DIR = path.join(JOURNAL_DIR, '.parts'); // attachments still coming in; each moves into its note once it is whole
const TIMEOUT_MS = 25000;
const MAX_TEXT = 100000;
const MAX_TITLE = 500;
// What Real reads to place a note, and what a search looks in: its title and its text.
const noteWords = (n) => [n.title, n.topic, n.text, n.source?.quote, n.recording?.quote, ...n.attachments.flatMap((f) => (f.voice?.passages || []).map((p) => p.text))].filter((x) => x && x.trim()).join('\n');
const EXCERPTS = 'excerpts';
// A path as a chat shows it: ~/… under the home folder, so the reference stays short in the message.
const tilde = (p) => (p.startsWith(HOME + path.sep) ? '~' + p.slice(HOME.length) : p);
const MAX_CHATS = 120;
const MAX_EXAMPLES = 40;
// A reminder is a time in ms; one far ahead waits in steps, so a sleeping Mac or a changed clock is caught up.
const REMIND_STEP_MS = 6 * 3600_000;
const remindTime = (v) => {
  if (v === null) return null;
  if (Number.isFinite(v) && v > Date.UTC(2020, 0, 1) && v < Date.UTC(2200, 0, 1)) return Math.round(v);
  throw new HttpError(400, { error: 'bad_reminder', message: 'Pick a date and time for the reminder.' });
};

const SCHEMA = {
  type: 'object',
  properties: {
    spaceId: { type: ['string', 'null'], description: 'the Space id, or null when the note fits no Space' },
    projectId: { type: ['string', 'null'], description: "a project id of that Space, or null for the Space's General" },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string', description: 'one short sentence' },
  },
  required: ['spaceId', 'projectId', 'confidence', 'reason'],
};

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', svg: 'image/svg+xml',
  m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg', caf: 'audio/x-caf',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json',
};
export const mimeOf = (name) => MIME[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';
const kindOf = (name) => {
  const m = mimeOf(name);
  return m.startsWith('image/') ? 'image' : m.startsWith('audio/') ? 'audio' : 'file';
};
const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const newId = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const clientId = (id) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const validId = (id) => typeof id === 'string' && (/^[a-z0-9]{8,24}$/.test(id) || clientId(id));
const fileKey = (key) => (typeof key === 'string' && /^[\w-]{8,64}$/.test(key) ? key : null);
const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);

export class Journal extends EventEmitter {
  constructor({ registry, config }) {
    super();
    this.registry = registry;
    this.config = config;
    this.notes = new Map();
    this.examples = [];
  }

  load() {
    fs.mkdirSync(JOURNAL_DIR, { recursive: true, mode: 0o700 });
    fs.rmSync(PARTS_DIR, { recursive: true, force: true }); // cut short by a stop: the page sends them again
    for (const e of fs.readdirSync(JOURNAL_DIR, { withFileTypes: true })) {
      if (!e.isDirectory() || !validId(e.name)) continue;
      const n = readJson(path.join(JOURNAL_DIR, e.name, 'meta.json'), null);
      if (!n || n.id !== e.name) continue;
      // A placement cut short by a restart: the note stays where it was (or Unsorted).
      if (n.placing) n.placing = false;
      n.attachments = Array.isArray(n.attachments) ? n.attachments : [];
      // Notes written when a note could belong to a chat: they stay in that chat's project.
      delete n.agentId;
      delete n.agentName;
      // Ideas recorded with the old Record button: a note like any other, placed when its words arrive.
      if (n.dictationContext && !n.placeLater) n.placeLater = n.dictationContext;
      delete n.dictation;
      delete n.dictationContext;
      this.notes.set(n.id, n);
    }
    const ex = readJson(EXAMPLES_FILE, []);
    this.examples = Array.isArray(ex) ? ex : [];
    return this;
  }

  dir(id) {
    return path.join(JOURNAL_DIR, id);
  }

  // The note as the API gives it: with the paths an agent or a chat needs.
  view(n) {
    const dir = this.dir(n.id);
    return {
      ...n,
      title: n.title || '',
      mdPath: path.join(dir, 'note.md'),
      attachments: n.attachments.map((f) => ({ ...f, path: path.join(dir, f.name) })),
      ...(n.fileRequests && { fileRequests: n.fileRequests.map(requestView) }),
    };
  }

  require(id) {
    const n = validId(id) && this.notes.get(id);
    if (!n) throw new HttpError(404, { error: 'not_found', message: 'no such note' });
    return n;
  }

  // Newest first. space/project narrow it (project "" or "general": the Space's General); a chat stands for its
  // project (or its Space's General), cwd for the Space and project of a folder (`orbit notes` run in a project);
  // q searches the text; sees: only the notes it lets through (lib/closed-spaces.js).
  list({ spaceId, projectId, agentId, cwd, q, limit, sees } = {}) {
    if (agentId) {
      const a = this.registry.get(agentId);
      if (!a || a.spaceId === OTHER_SPACE) return { notes: [], total: 0 };
      ({ spaceId, projectId } = { spaceId: a.spaceId, projectId: a.projectId || 'general' });
    }
    if (cwd && !spaceId) {
      const loc = locate(path.resolve(cwd));
      if (loc.spaceId !== OTHER_SPACE) ({ spaceId, projectId } = { spaceId: loc.spaceId, projectId: loc.projectId ?? 'general' });
    }
    const needle = String(q || '').trim().toLowerCase();
    let out = [...this.notes.values()];
    if (sees) out = out.filter(sees);
    if (spaceId === 'unsorted') out = out.filter((n) => !n.spaceId);
    else if (spaceId) out = out.filter((n) => n.spaceId === spaceId);
    if (projectId === 'general' || projectId === '') out = out.filter((n) => !n.projectId);
    else if (projectId) out = out.filter((n) => n.projectId === projectId);
    if (needle) out = out.filter((n) => noteWords(n).toLowerCase().includes(needle) || n.attachments.some((f) => f.name.toLowerCase().includes(needle)));
    out.sort((x, y) => y.createdAt - x.createdAt);
    const max = Math.max(1, Math.min(Number(limit) || 1000, 5000));
    return { notes: out.slice(0, max).map((n) => this.view(n)), total: out.length };
  }

  // A place from the page or the CLI, checked: a known Space and a project of it (or General). A chat (`orbit note
  // --chat`) stands for its project.
  place({ spaceId, projectId, agentId } = {}) {
    if (agentId) {
      const a = this.registry.get(agentId);
      if (!a) throw new HttpError(400, { error: 'bad_place', message: 'unknown chat' });
      return a.spaceId === OTHER_SPACE ? { spaceId: null, projectId: null } : { spaceId: a.spaceId, projectId: a.projectId || null };
    }
    if (!spaceId) return { spaceId: null, projectId: null };
    const sp = getSpace(spaceId);
    if (!sp) throw new HttpError(400, { error: 'bad_place', message: `unknown Space ${spaceId}` });
    return { spaceId: sp.id, projectId: projectId || null };
  }

  save(n, stage) {
    const dir = stage || this.dir(n.id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeJsonAtomic(path.join(dir, 'meta.json'), n);
    fs.writeFileSync(path.join(dir, 'note.md'), this.markdown(n), { mode: 0o600 });
    if (stage) fs.renameSync(stage, this.dir(n.id));
    this.notes.set(n.id, n);
    this.emit('note', this.view(n));
    if (this.reminding) this.armReminders();
  }

  // ---- reminders -------------------------------------------------------------------------------------------------

  // Starts the reminder clock (index.js calls it once its listeners are on): a reminder that came while the server
  // was off is announced now, like Mail's Remind Me after the Mac wakes.
  startReminders() {
    this.reminding = true;
    this.armReminders();
  }

  stopReminders() {
    this.reminding = false;
    clearTimeout(this.remindTimer);
  }

  armReminders() {
    clearTimeout(this.remindTimer);
    let next = Infinity;
    for (const n of this.notes.values()) if (n.remindAt && n.reminded !== n.remindAt) next = Math.min(next, n.remindAt);
    if (next === Infinity) return;
    const wait = Math.max(0, Math.min(next - Date.now(), REMIND_STEP_MS));
    this.remindTimer = setTimeout(() => this.fireReminders(), wait);
    this.remindTimer.unref?.();
  }

  // Every reminder that has come and was not announced: marked (reminded = its time) and announced once.
  fireReminders(now = Date.now()) {
    const due = [...this.notes.values()].filter((n) => n.remindAt && n.remindAt <= now && n.reminded !== n.remindAt);
    for (const n of due) {
      const next = { ...n, reminded: n.remindAt };
      this.save(next);
      this.emit('reminder', this.view(next));
    }
    this.armReminders();
    return due.length;
  }

  // note.md: what an agent reads when the note is attached to its message (Claude Code takes it as @file).
  markdown(n) {
    const v = this.view(n);
    const when = `Journal note · ${this.when(n)}`;
    const head = n.title ? [`# ${n.title}`, '', when] : [`# ${when}`, ''];
    const lines = [...head, `Place: ${this.placeLabel(v)}`, '', n.text.trim() || '(no text)'];
    if (n.source?.quote) lines.push('', 'Quoted from a chat:', ...n.source.quote.trim().split('\n').map((l) => '> ' + l));
    if (n.topic) lines.push('', 'Topic: ' + n.topic);
    if (n.recording) lines.push('', 'Original recording: ' + n.recording.name + ' (' + n.recording.start + '–' + n.recording.end + ' s)', n.recording.quote);
    for (const f of n.attachments) if (f.voice?.passages) lines.push('', 'Transcript · ' + f.name, ...f.voice.passages.map((s) => s.text));
    if (v.attachments.length) {
      lines.push('', 'Attachments:');
      for (const f of v.attachments) lines.push(`- ${f.kind}: ${f.path}`);
    }
    lines.push('', '---', '', this.howToWrite(n));
    return lines.join('\n') + '\n';
  }

  // A part of the note: the words picked, with where they come from and the whole note's path.
  excerptMarkdown(n, part) {
    const v = this.view(n);
    const lines = [`# ${n.title || 'Journal note'} (excerpt)`, '', `From a journal note · ${this.when(n)}`, `Place: ${this.placeLabel(v)}`, `The whole note: ${v.mdPath}`, '', part, '', '---', '', this.howToWrite(n)];
    return lines.join('\n') + '\n';
  }

  // For the agent that gets the note: Real keeps the note itself, so a change made in its files is not seen and is lost.
  howToWrite(n) {
    return `For agents: to write in this note, run ${ORBIT_COMMAND} note --to ${n.id} "text" --attach FILE (text, files or both). Do not edit the files in its folder: Real does not read them and writes over them.`;
  }

  when(n) {
    return new Date(n.createdAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  // The note as a file for a chat's message, the way a picture goes in by its path: note.md, written again so it is
  // current, or, with text, that part of it in excerpts/<hash>.md. → { noteId, path, chatPath (~/…), excerpt }
  forChat(id, { text } = {}) {
    const n = this.require(id);
    const dir = this.dir(n.id);
    if (text == null) {
      const file = path.join(dir, 'note.md');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, this.markdown(n), { mode: 0o600 });
      return { noteId: n.id, path: file, chatPath: tilde(file), excerpt: false };
    }
    const part = String(text).trim();
    if (!part) throw new HttpError(400, { error: 'empty_excerpt', message: 'Select some text in the note first.' });
    if (part.length > MAX_TEXT) throw new HttpError(413, { error: 'too_large', message: 'The selection is longer than 100,000 characters.' });
    const hash = crypto.createHash('sha256').update(part).digest('hex').slice(0, 12);
    const file = path.join(dir, EXCERPTS, `${hash}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, this.excerptMarkdown(n, part), { mode: 0o600 });
    return { noteId: n.id, path: file, chatPath: tilde(file), excerpt: true };
  }

  placeLabel(v) {
    if (!v.spaceId) return 'Unsorted';
    const sp = getSpace(v.spaceId);
    const proj = v.projectId ? discoverProjects(sp || { id: v.spaceId, root: null, overrides: {}, ignore: new Set() }).find((p) => p.id === v.projectId)?.title || v.projectId : 'General';
    return `${sp?.title || v.spaceId} › ${proj}`;
  }

  // title and text, a place (or none: placed automatically when it has words), context = where the user was
  // ({ spaceId, agentId }).
  // within: a Space the note goes in for sure (written in that Space's journal); Real picks the project in it.
  // createdAt: when it was written, for a note a phone kept while the Mac was away (a time in the past; else now).
  // source: words kept from a chat ({ agentId, quote, messageId?, role? }); remindAt: a reminder (ms).
  create({ id, source, title = '', text = '', spaceId, projectId, agentId, within, context, createdAt, remindAt, writing = false } = {}) {
    if (id !== undefined && !clientId(id)) throw new HttpError(400, { error: 'bad_note_id', message: 'Use a UUID for an offline entry.' });
    if (id && this.notes.has(id)) return this.view(this.require(id));
    if (source && !(typeof source.agentId === 'string' && source.agentId.length > 0 && source.agentId.length <= 160 &&
        (source.messageId == null || /^m\d+(?:\.\d+)?$/.test(source.messageId)) && (source.role == null || ['user', 'assistant'].includes(source.role)) &&
        typeof source.quote === 'string' && source.quote.trim() && source.quote.length <= MAX_TEXT)) {
      throw new HttpError(400, { error: 'bad_source', message: 'Select text from a conversation message.' });
    }
    const remind = remindAt == null ? null : remindTime(remindAt);
    text = String(text || '');
    title = String(title || '').trim();
    if (text.length > MAX_TEXT) throw new HttpError(413, { error: 'too_large', message: 'The note is longer than 100,000 characters.' });
    if (title.length > MAX_TITLE) throw new HttpError(413, { error: 'too_large', message: 'The title is longer than 500 characters.' });
    const place = this.place({ spaceId, projectId, agentId });
    const inSpace = !place.spaceId && within ? getSpace(within) : null;
    if (!place.spaceId && within && (!inSpace || inSpace.id === OTHER_SPACE)) throw new HttpError(400, { error: 'bad_place', message: `unknown Space ${within}` });
    const now = Date.now();
    const written = Number.isFinite(createdAt) && createdAt > Date.UTC(2020, 0, 1) && createdAt < now ? createdAt : now;
    const words = !!(title || text.trim() || source);
    // writing: the page saves a note while it is still being typed; it is placed by its whole words when it is done (the
    // page's Place), not by its first ones, and meanwhile it stays where the user was.
    const auto = !place.spaceId && words && !writing && this.config.classifyNotes !== false;
    const quote = source && { agentId: source.agentId, quote: source.quote, ...(source.messageId && { messageId: source.messageId }), ...(source.role && { role: source.role }) };
    const n = {
      id: id ?? newId(), ...(quote && { source: quote }), title, text, createdAt: written, updatedAt: now, ...place, ...(inSpace ? { spaceId: inSpace.id } : {}),
      placedBy: place.spaceId || (inSpace && !auto) ? 'user' : null, placing: auto, reason: null, confidence: null, attachments: [],
      ...(remind && { remindAt: remind }),
      // Nothing to read yet (a recording to come): placed when its words arrive.
      ...(!place.spaceId && !words && !context?.sees && { placeLater: { spaceId: context?.spaceId || null, within: inSpace?.id || null } }),
    };
    // Nothing to read (only attachments to come) and no place: it goes where the user was.
    if (!n.spaceId && !auto && context?.spaceId && getSpace(context.spaceId)) Object.assign(n, { spaceId: getSpace(context.spaceId).id, placedBy: 'auto', reason: 'Where you were when you wrote it' });
    this.save(n);
    if (auto) this.autoPlace(n.id, { ...context, within: inSpace?.id }).catch((e) => console.error('[orbit] journal: placing failed:', e.message));
    return this.view(n);
  }

  // title, text and/or a place. A place set by hand is final and, for a note that was placed automatically or not at all,
  // an example for the next placements.
  update(id, patch = {}) {
    const n = this.require(id);
    const next = { ...n };
    if (typeof patch.text === 'string') {
      if (patch.text.length > MAX_TEXT) throw new HttpError(413, { error: 'too_large', message: 'The note is longer than 100,000 characters.' });
      next.text = patch.text;
    }
    if (typeof patch.title === 'string') {
      if (patch.title.trim().length > MAX_TITLE) throw new HttpError(413, { error: 'too_large', message: 'The title is longer than 500 characters.' });
      next.title = patch.title.trim();
    }
    if ('spaceId' in patch || 'agentId' in patch) {
      const place = this.place(patch);
      const moved = place.spaceId !== n.spaceId || place.projectId !== n.projectId;
      Object.assign(next, place, { placedBy: place.spaceId ? 'user' : null, placing: false, reason: null, confidence: null });
      delete next.placeLater;
      if (moved && place.spaceId && n.placedBy !== 'user' && noteWords(next)) this.learn(next);
    }
    // A reminder set, moved (Later) or cleared (Done, Remove Reminder): announced again when it comes.
    if ('remindAt' in patch) {
      const remind = remindTime(patch.remindAt ?? null);
      if (remind) next.remindAt = remind;
      else delete next.remindAt;
      delete next.reminded;
    }
    next.updatedAt = Date.now();
    this.save(next);
    return this.view(next);
  }

  remove(id) {
    const n = this.require(id);
    fs.rmSync(this.dir(n.id), { recursive: true, force: true });
    this.notes.delete(n.id);
    this.emit('removed', n.id);
    return { ok: true };
  }

  // An attachment from the request body (?name=). The name stays unique within the note. key: the page's id for the
  // file, so one sent again (its answer was lost, the page was loaded again) is attached once.
  async addFile(id, req, name, key) {
    this.require(id);
    fs.mkdirSync(PARTS_DIR, { recursive: true, mode: 0o700 });
    const part = path.join(PARTS_DIR, crypto.randomUUID());
    const size = await writeBody(req, part);
    try {
      const n = this.require(id); // re-read: the note may have changed, or gone, while the body arrived
      if (this.hasFile(n, key)) return this.view(n);
      const file = this.freeName(n, uploadName(name || 'attachment'));
      fs.renameSync(part, path.join(this.dir(n.id), file));
      return this.attach(n.id, file, size, key);
    } finally {
      fs.rmSync(part, { force: true });
    }
  }

  hasFile(n, key) {
    return !!fileKey(key) && n.attachments.some((f) => f.key === key);
  }

  // An attachment copied from a path on this Mac (files dropped from Finder on Real.app's window).
  importFile(id, from, key) {
    const n = this.require(id);
    if (this.hasFile(n, key)) return this.view(n);
    let st;
    try { st = fs.statSync(String(from || '')); } catch { throw new HttpError(400, { error: 'bad_path', message: 'no such file' }); }
    if (!st.isFile()) throw new HttpError(400, { error: 'bad_path', message: 'not a file' });
    if (st.size > MAX_UPLOAD) throw new HttpError(413, { error: 'too_large', message: 'The file is larger than 30 MB.' });
    const file = this.freeName(n, uploadName(path.basename(from)));
    fs.copyFileSync(from, path.join(this.dir(n.id), file));
    return this.attach(n.id, file, st.size, key);
  }

  attach(id, file, size, key) {
    const n = this.require(id);
    const kind = kindOf(file);
    const voice = kind === 'audio' ? { key: crypto.randomUUID(), status: 'queued' } : null;
    const next = { ...n, attachments: [...n.attachments, { name: file, kind, mime: mimeOf(file), size, addedAt: Date.now(), ...(fileKey(key) && { key }), ...(voice && { voice }) }], updatedAt: Date.now() };
    this.save(next);
    if (voice) this.emit('voice', id, file, voice.key);
    return this.view(next);
  }

  removeFile(id, name) {
    const n = this.require(id);
    if (!n.attachments.some((f) => f.name === name)) throw new HttpError(404, { error: 'not_found', message: 'no such attachment' });
    fs.rmSync(path.join(this.dir(n.id), name), { force: true });
    // A file the speaker asked for, removed: the request is answered with none.
    const fileRequests = n.fileRequests?.map((r) => (r.attached === name ? { ...r, status: 'dismissed', picked: null, attached: null } : r));
    const next = { ...n, attachments: n.attachments.filter((f) => f.name !== name), ...(fileRequests && { fileRequests }), updatedAt: Date.now() };
    this.save(next);
    return this.view(next);
  }

  freeName(n, name) {
    const taken = new Set([...n.attachments.map((f) => f.name), 'meta.json', 'note.md', EXCERPTS]);
    if (!taken.has(name)) return name;
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let i = 2; ; i++) if (!taken.has(`${base}-${i}${ext}`)) return `${base}-${i}${ext}`;
  }

  // An attachment's file for GET /api/notes/:id/files/:name.
  filePath(id, name) {
    const n = this.require(id);
    const f = n.attachments.find((x) => x.name === name);
    if (!f) throw new HttpError(404, { error: 'not_found', message: 'no such attachment' });
    return { file: path.join(this.dir(n.id), f.name), mime: f.mime || mimeOf(f.name) };
  }

  // ---- placing ---------------------------------------------------------------------------------------------------

  // Places a note again (the page's "Place automatically"), or for the first time.
  async reclassify(id, context, signal) {
    const n = this.require(id);
    if (!noteWords(n)) throw new HttpError(400, { error: 'empty', message: 'A note without text cannot be placed automatically.' });
    this.save({ ...n, placing: true });
    await this.autoPlace(n.id, context, signal);
    return this.view(this.require(id));
  }

  async autoPlace(id, context = {}, signal) {
    let n = this.notes.get(id);
    if (!n) return;
    let out = null;
    try {
      out = await this.classify(noteWords(n), context, n.attachments, signal);
    } catch (e) {
      console.error('[orbit] journal: classify:', e.message);
    }
    if (signal?.aborted) return;
    if (!out) out = this.guess(noteWords(n), context);
    if (context.within && out.spaceId !== context.within) {
      out = { spaceId: context.within, projectId: null, confidence: out.confidence || 0, reason: 'Written in this Space; no project in it fits better' };
    }
    n = this.notes.get(id);
    if (!n || !n.placing) return; // removed, or placed by hand meanwhile
    this.save({ ...n, ...out, placing: false, placedBy: out.spaceId ? 'auto' : null, updatedAt: Date.now() });
  }

  // context.sees: only the Spaces and chats it lets through count (a note written by an agent, lib/closed-spaces.js).
  // haiku picks the place. → { spaceId, projectId, confidence, reason } or null when it fails. The recent chats tell it
  // what each project is about. context.within: only that Space's projects are offered.
  async classify(text, context = {}, attachments = [], signal) {
    const spaces = loadSpaces().filter((s) => s.id !== OTHER_SPACE && (!context.within || s.id === context.within) && (!context.sees || context.sees({ spaceId: s.id })));
    if (!spaces.length) return null;
    const chats = this.registry.list().filter((a) => !a.archived && a.spaceId !== OTHER_SPACE && (!context.within || a.spaceId === context.within) && (!context.sees || context.sees(a))).slice(0, MAX_CHATS);
    const prompt = this.buildPrompt(text, spaces, chats, context, attachments);
    fs.mkdirSync(CLASSIFY_DIR, { recursive: true });
    const r = await run(
      CLAUDE_BIN,
      ['-p', '--model', 'haiku', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
        '--no-session-persistence', '--strict-mcp-config', '--tools', ''],
      { cwd: CLASSIFY_DIR, signal, timeout: TIMEOUT_MS, input: prompt },
    );
    if (r.timedOut || r.code !== 0) return null;
    let out;
    try {
      const data = JSON.parse(r.stdout);
      out = data.structured_output || (typeof data.result === 'string' ? JSON.parse(data.result) : null);
    } catch {}
    if (!out) return null;
    const confidence = Math.max(0, Math.min(1, Number(out.confidence) || 0));
    const reason = clip(out.reason, 300) || null;
    const sp = out.spaceId && spaces.find((s) => s.id === out.spaceId);
    if (!sp) return { spaceId: null, projectId: null, confidence, reason };
    const projects = new Set([...discoverProjects(sp).map((p) => p.id), ...chats.filter((a) => a.spaceId === sp.id && a.projectId).map((a) => a.projectId)]);
    const projectId = out.projectId && projects.has(out.projectId) ? out.projectId : null;
    return { spaceId: sp.id, projectId, confidence, reason };
  }

  buildPrompt(text, spaces, chats, context, attachments) {
    const now = Date.now();
    const here = context.agentId ? this.registry.get(context.agentId) : null;
    const hereSpace = context.spaceId ? getSpace(context.spaceId) : here ? getSpace(here.spaceId) : null;
    const examples = this.examples.filter((e) => !context.sees || context.sees(e)).slice(-MAX_EXAMPLES).map((e) => `- "${clip(e.text, 160)}" → ${e.spaceId} / ${e.projectId || 'General'}`);
    const kinds = [...new Set(attachments.map((f) => f.kind))];
    return [
      'You file notes in Real, a workspace of coding agents organised as Space → project.',
      'A Space is a part of the user\'s life or work (a company, research, personal); a project is a folder in it, where',
      'coding agents work in chats. Choose where the note below belongs:',
      '- a project of a Space, when it is about that project (its name, or the work of its recent chats);',
      '- else the Space with projectId null (its General), when it belongs to that part of life or work but no project;',
      '- spaceId null only when it fits none of the Spaces.',
      context.within ? `The user wrote it in the journal of Space "${context.within}": it stays in that Space; pick its project, or its General.` : '',
      hereSpace && !context.within ? `The user wrote it while in Space "${hereSpace.id}" (${hereSpace.title})${here ? `, in its project ${here.projectId || 'General'}` : ''}: a weak hint, follow the content first.` : '',
      'Answer with a confidence between 0 and 1 and a one-sentence reason.',
      '',
      'Spaces (id (title): projects):',
      ...spaces.map((s) => `- ${s.id} (${s.title}): ${discoverProjects(s).map((p) => p.id).join(', ') || '(no projects)'}`),
      '',
      examples.length ? 'Notes the user placed by hand (note → place):' : '',
      ...examples,
      examples.length ? '' : '',
      'Recent chats, what each project is about (space/project | chat name | last active | last prompt):',
      ...chats.map((a) => [`${a.spaceId}/${a.projectId || 'General'}`, a.name, relTime(a.lastActive, now), clip(a.lastPrompt, 140)].join(' | ')),
      '',
      `Note${kinds.length ? ` (with ${kinds.join(', ')} attached)` : ''}:`,
      clip(text, 4000),
    ].filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n');
  }

  // Without haiku (off, signed out, offline): a project whose name (or one of whose chats' names) the note mentions,
  // else the Space the user was in, else Unsorted.
  guess(text, context = {}) {
    const only = (spaceId) => (!context.within || spaceId === context.within) && (!context.sees || context.sees({ spaceId }));
    const w = new Set(words(text));
    const hit = (name) => {
      const parts = words(String(name).replace(/[-_.]/g, ' '));
      return parts.length > 0 && parts.every((p) => w.has(p)) ? parts.join(' ').length : 0;
    };
    let best = null;
    const consider = (score, place, reason) => {
      if (score > (best?.score || 0)) best = { score, place, reason };
    };
    for (const a of this.registry.list().filter((x) => !x.archived && x.spaceId !== OTHER_SPACE && only(x.spaceId))) {
      consider(hit(a.name) + 1, { spaceId: a.spaceId, projectId: a.projectId || null }, `Mentions ${a.name}, a chat of ${a.projectId || 'its General'}`);
    }
    for (const s of loadSpaces().filter((x) => x.id !== OTHER_SPACE && only(x.id))) {
      for (const p of discoverProjects(s)) consider(Math.max(hit(p.id), hit(p.title)), { spaceId: s.id, projectId: p.id }, `Mentions the project ${p.title}`);
      consider(hit(s.title), { spaceId: s.id, projectId: null }, `Mentions ${s.title}`);
    }
    if (best && best.score > 1) return { ...best.place, confidence: 0.4, reason: best.reason };
    const sp = context.within ? getSpace(context.within) : context.spaceId ? getSpace(context.spaceId) : context.agentId ? getSpace(this.registry.get(context.agentId)?.spaceId) : null;
    if (sp && sp.id !== OTHER_SPACE && only(sp.id)) return { spaceId: sp.id, projectId: null, confidence: 0.2, reason: 'Where you were when you wrote it' };
    return { spaceId: null, projectId: null, confidence: 0, reason: 'No place fits yet' };
  }

  learn(n) {
    this.examples.push({ text: clip(noteWords(n), 300), spaceId: n.spaceId, projectId: n.projectId, at: Date.now() });
    if (this.examples.length > MAX_EXAMPLES) this.examples.splice(0, this.examples.length - MAX_EXAMPLES);
    try { writeJsonAtomic(EXAMPLES_FILE, this.examples); } catch (e) { console.error('[orbit] journal: examples:', e.message); }
  }
}
