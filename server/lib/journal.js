// AJournal: notes about the work, kept on this Mac and shown on every device (the Mac's window, the phone). A note
// is text with images, voice recordings and files, placed in Space → project (or the Space's General) → chat, or not
// placed yet (Unsorted). A note written without a place is placed by a one-shot haiku call, like the ⌥Space router,
// with where the user was as a hint; a note moved by hand becomes an example for the next ones. Chats get notes on
// request: the page pastes one into a chat's input, and agents read them with `orbit notes`.
//
//   ORBIT_HOME/journal/<id>/meta.json   the note (the source of truth)
//   ORBIT_HOME/journal/<id>/note.md     the same note for agents and people: text, place, attachments by path
//   ORBIT_HOME/journal/<id>/<file>      its attachments
//   ORBIT_HOME/journal/examples.json    placements made by hand (text → place), the newest 40
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { CLAUDE_BIN, HttpError, ORBIT_HOME, readJson, relTime, run, writeJsonAtomic } from './util.js';
import { OTHER_SPACE, discoverProjects, getSpace, loadSpaces, locate } from './spaces.js';
import { MAX_UPLOAD, uploadName, writeBody } from './uploads.js';

export const JOURNAL_DIR = path.join(ORBIT_HOME, 'journal');
const EXAMPLES_FILE = path.join(JOURNAL_DIR, 'examples.json');
const CLASSIFY_DIR = path.join(JOURNAL_DIR, '.classify'); // the haiku call's cwd: no project files around it
const TIMEOUT_MS = 25000;
const MAX_TEXT = 100000;
const MAX_TITLE = 500;
// What Real reads to place a note, and what a search looks in: its title and its text.
const noteWords = (n) => [n.title, n.text].filter((x) => x && x.trim()).join('\n');
const MAX_CHATS = 120;
const MAX_EXAMPLES = 40;

const SCHEMA = {
  type: 'object',
  properties: {
    spaceId: { type: ['string', 'null'], description: 'the Space id, or null when the note fits no Space' },
    projectId: { type: ['string', 'null'], description: "a project id of that Space, or null for the Space's General" },
    chat: { type: ['string', 'null'], description: 'id8 of the chat the note is about, or null' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string', description: 'one short sentence' },
  },
  required: ['spaceId', 'projectId', 'chat', 'confidence', 'reason'],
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
const validId = (id) => typeof id === 'string' && /^[a-z0-9]{8,24}$/.test(id);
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
    for (const e of fs.readdirSync(JOURNAL_DIR, { withFileTypes: true })) {
      if (!e.isDirectory() || !validId(e.name)) continue;
      const n = readJson(path.join(JOURNAL_DIR, e.name, 'meta.json'), null);
      if (!n || n.id !== e.name) continue;
      // A placement cut short by a restart: the note stays where it was (or Unsorted).
      if (n.placing) n.placing = false;
      n.attachments = Array.isArray(n.attachments) ? n.attachments : [];
      this.notes.set(n.id, n);
    }
    const ex = readJson(EXAMPLES_FILE, []);
    this.examples = Array.isArray(ex) ? ex : [];
    return this;
  }

  dir(id) {
    return path.join(JOURNAL_DIR, id);
  }

  // The note as the API gives it: with the chat's current name and the paths an agent or a chat needs.
  view(n) {
    const a = n.agentId ? this.registry.get(n.agentId) : null;
    const dir = this.dir(n.id);
    return {
      ...n,
      title: n.title || '',
      agentName: a?.name || n.agentName || null,
      mdPath: path.join(dir, 'note.md'),
      attachments: n.attachments.map((f) => ({ ...f, path: path.join(dir, f.name) })),
    };
  }

  require(id) {
    const n = validId(id) && this.notes.get(id);
    if (!n) throw new HttpError(404, { error: 'not_found', message: 'no such note' });
    return n;
  }

  // Newest first. space/project/chat narrow it (project "" or "general": the Space's General); cwd stands for the
  // Space and project of a folder (`orbit notes` run in a project); q searches the text.
  list({ spaceId, projectId, agentId, cwd, q, limit } = {}) {
    if (cwd && !spaceId) {
      const loc = locate(path.resolve(cwd));
      if (loc.spaceId !== OTHER_SPACE) ({ spaceId, projectId } = { spaceId: loc.spaceId, projectId: loc.projectId ?? 'general' });
    }
    const needle = String(q || '').trim().toLowerCase();
    let out = [...this.notes.values()];
    if (spaceId === 'unsorted') out = out.filter((n) => !n.spaceId);
    else if (spaceId) out = out.filter((n) => n.spaceId === spaceId);
    if (projectId === 'general' || projectId === '') out = out.filter((n) => !n.projectId);
    else if (projectId) out = out.filter((n) => n.projectId === projectId);
    if (agentId) out = out.filter((n) => n.agentId === agentId || this.registry.get(agentId)?.id === n.agentId);
    if (needle) out = out.filter((n) => noteWords(n).toLowerCase().includes(needle) || n.attachments.some((f) => f.name.toLowerCase().includes(needle)));
    out.sort((x, y) => y.createdAt - x.createdAt);
    const max = Math.max(1, Math.min(Number(limit) || 1000, 5000));
    return { notes: out.slice(0, max).map((n) => this.view(n)), total: out.length };
  }

  // A place from the page or the CLI, checked: a known Space, a project of it (or General), a chat of it.
  place({ spaceId, projectId, agentId } = {}) {
    if (agentId) {
      const a = this.registry.get(agentId);
      if (!a) throw new HttpError(400, { error: 'bad_place', message: 'unknown chat' });
      return { spaceId: a.spaceId === OTHER_SPACE ? null : a.spaceId, projectId: a.projectId || null, agentId: a.id, agentName: a.name };
    }
    if (!spaceId) return { spaceId: null, projectId: null, agentId: null, agentName: null };
    const sp = getSpace(spaceId);
    if (!sp) throw new HttpError(400, { error: 'bad_place', message: `unknown Space ${spaceId}` });
    return { spaceId: sp.id, projectId: projectId || null, agentId: null, agentName: null };
  }

  save(n) {
    const dir = this.dir(n.id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeJsonAtomic(path.join(dir, 'meta.json'), n);
    fs.writeFileSync(path.join(dir, 'note.md'), this.markdown(n), { mode: 0o600 });
    this.notes.set(n.id, n);
    this.emit('note', this.view(n));
  }

  markdown(n) {
    const v = this.view(n);
    const when = new Date(n.createdAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const lines = [`# Journal note · ${when}`, '', `Place: ${this.placeLabel(v)}`, '', ...(n.title ? [`## ${n.title}`, ''] : []), n.text.trim() || '(no text)'];
    if (v.attachments.length) {
      lines.push('', 'Attachments:');
      for (const f of v.attachments) lines.push(`- ${f.kind}: ${f.path}`);
    }
    return lines.join('\n') + '\n';
  }

  placeLabel(v) {
    if (!v.spaceId) return 'Unsorted';
    const sp = getSpace(v.spaceId);
    const proj = v.projectId ? discoverProjects(sp || { id: v.spaceId, root: null, overrides: {}, ignore: new Set() }).find((p) => p.id === v.projectId)?.title || v.projectId : 'General';
    return [sp?.title || v.spaceId, proj, v.agentName ? `chat ${v.agentName}` : null].filter(Boolean).join(' › ');
  }

  // title and text, a place (or none: placed automatically when it has words), context = where the user was
  // ({ spaceId, agentId }).
  // within: a Space the note goes in for sure (written in that Space's journal); Real picks the project or chat in it.
  create({ title = '', text = '', spaceId, projectId, agentId, within, context } = {}) {
    text = String(text || '');
    title = String(title || '').trim();
    if (text.length > MAX_TEXT) throw new HttpError(413, { error: 'too_large', message: 'The note is longer than 100,000 characters.' });
    if (title.length > MAX_TITLE) throw new HttpError(413, { error: 'too_large', message: 'The title is longer than 500 characters.' });
    const place = this.place({ spaceId, projectId, agentId });
    const inSpace = !place.spaceId && within ? getSpace(within) : null;
    if (!place.spaceId && within && (!inSpace || inSpace.id === OTHER_SPACE)) throw new HttpError(400, { error: 'bad_place', message: `unknown Space ${within}` });
    const now = Date.now();
    const auto = !place.spaceId && !!(title || text.trim()) && this.config.classifyNotes !== false;
    const n = {
      id: newId(), title, text, createdAt: now, updatedAt: now, ...place, ...(inSpace ? { spaceId: inSpace.id } : {}),
      placedBy: place.spaceId || (inSpace && !auto) ? 'user' : null, placing: auto, reason: null, confidence: null, attachments: [],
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
      const moved = place.spaceId !== n.spaceId || place.projectId !== n.projectId || place.agentId !== n.agentId;
      Object.assign(next, place, { placedBy: place.spaceId ? 'user' : null, placing: false, reason: null, confidence: null });
      if (moved && place.spaceId && n.placedBy !== 'user' && noteWords(next)) this.learn(next);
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

  // An attachment from the request body (?name=). The name stays unique within the note.
  async addFile(id, req, name) {
    const n = this.require(id);
    const file = this.freeName(n, uploadName(name || 'attachment'));
    const size = await writeBody(req, path.join(this.dir(n.id), file));
    return this.attach(n.id, file, size);
  }

  // An attachment copied from a path on this Mac (files dropped from Finder on Real.app's window).
  importFile(id, from) {
    const n = this.require(id);
    let st;
    try { st = fs.statSync(String(from || '')); } catch { throw new HttpError(400, { error: 'bad_path', message: 'no such file' }); }
    if (!st.isFile()) throw new HttpError(400, { error: 'bad_path', message: 'not a file' });
    if (st.size > MAX_UPLOAD) throw new HttpError(413, { error: 'too_large', message: 'The file is larger than 30 MB.' });
    const file = this.freeName(n, uploadName(path.basename(from)));
    fs.copyFileSync(from, path.join(this.dir(n.id), file));
    return this.attach(n.id, file, st.size);
  }

  attach(id, file, size) {
    const n = this.require(id); // re-read: the note may have changed while the body arrived
    const next = { ...n, attachments: [...n.attachments, { name: file, kind: kindOf(file), mime: mimeOf(file), size, addedAt: Date.now() }], updatedAt: Date.now() };
    this.save(next);
    return this.view(next);
  }

  removeFile(id, name) {
    const n = this.require(id);
    if (!n.attachments.some((f) => f.name === name)) throw new HttpError(404, { error: 'not_found', message: 'no such attachment' });
    fs.rmSync(path.join(this.dir(n.id), name), { force: true });
    const next = { ...n, attachments: n.attachments.filter((f) => f.name !== name), updatedAt: Date.now() };
    this.save(next);
    return this.view(next);
  }

  freeName(n, name) {
    const taken = new Set([...n.attachments.map((f) => f.name), 'meta.json', 'note.md']);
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
  async reclassify(id, context) {
    const n = this.require(id);
    if (!noteWords(n)) throw new HttpError(400, { error: 'empty', message: 'A note without text cannot be placed automatically.' });
    this.save({ ...n, placing: true });
    await this.autoPlace(n.id, context);
    return this.view(this.require(id));
  }

  async autoPlace(id, context = {}) {
    let n = this.notes.get(id);
    if (!n) return;
    let out = null;
    try {
      out = await this.classify(noteWords(n), context, n.attachments);
    } catch (e) {
      console.error('[orbit] journal: classify:', e.message);
    }
    if (!out) out = this.guess(noteWords(n), context);
    if (context.within && out.spaceId !== context.within) {
      out = { spaceId: context.within, projectId: null, agentId: null, agentName: null, confidence: out.confidence || 0, reason: 'Written in this Space; no project or chat in it fits better' };
    }
    n = this.notes.get(id);
    if (!n || !n.placing) return; // removed, or placed by hand meanwhile
    this.save({ ...n, ...out, placing: false, placedBy: out.spaceId ? 'auto' : null, updatedAt: Date.now() });
  }

  // haiku picks the place. → { spaceId, projectId, agentId, agentName, confidence, reason } or null when it fails.
  // context.within: only that Space's projects and chats are offered.
  async classify(text, context = {}, attachments = []) {
    const spaces = loadSpaces().filter((s) => s.id !== OTHER_SPACE && (!context.within || s.id === context.within));
    if (!spaces.length) return null;
    const chats = this.registry.list().filter((a) => !a.archived && a.spaceId !== OTHER_SPACE && (!context.within || a.spaceId === context.within)).slice(0, MAX_CHATS);
    const byShort = new Map(chats.map((a) => [a.short, a]));
    const prompt = this.buildPrompt(text, spaces, chats, context, attachments);
    fs.mkdirSync(CLASSIFY_DIR, { recursive: true });
    const r = await run(
      CLAUDE_BIN,
      ['-p', '--model', 'haiku', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
        '--no-session-persistence', '--strict-mcp-config', '--tools', ''],
      { cwd: CLASSIFY_DIR, timeout: TIMEOUT_MS, input: prompt },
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
    const chat = out.chat ? byShort.get(String(out.chat).slice(0, 8).toLowerCase()) : null;
    if (chat) return { spaceId: chat.spaceId, projectId: chat.projectId || null, agentId: chat.id, agentName: chat.name, confidence, reason };
    const sp = out.spaceId && spaces.find((s) => s.id === out.spaceId);
    if (!sp) return { spaceId: null, projectId: null, agentId: null, agentName: null, confidence, reason };
    const projects = new Set([...discoverProjects(sp).map((p) => p.id), ...chats.filter((a) => a.spaceId === sp.id && a.projectId).map((a) => a.projectId)]);
    const projectId = out.projectId && projects.has(out.projectId) ? out.projectId : null;
    return { spaceId: sp.id, projectId, agentId: null, agentName: null, confidence, reason };
  }

  buildPrompt(text, spaces, chats, context, attachments) {
    const now = Date.now();
    const here = context.agentId ? this.registry.get(context.agentId) : null;
    const hereSpace = context.spaceId ? getSpace(context.spaceId) : here ? getSpace(here.spaceId) : null;
    const examples = this.examples.slice(-MAX_EXAMPLES).map((e) => `- "${clip(e.text, 160)}" → ${e.spaceId} / ${e.projectId || 'General'}${e.agentName ? ` / chat ${e.agentName}` : ''}`);
    const kinds = [...new Set(attachments.map((f) => f.kind))];
    return [
      'You file notes in Real, a workspace of coding agents organised as Space → project → chat.',
      'A Space is a part of the user\'s life or work (a company, research, personal); a project is a folder in it; a chat is a',
      'long-lived conversation with a coding agent. Choose where the note below belongs:',
      '- a chat, when the note is clearly about that chat\'s task (its name or its last prompt);',
      '- else a project of the Space, when it is about that project;',
      '- else the Space with projectId null (its General), when it belongs to that part of life or work but no project;',
      '- spaceId null only when it fits none of the Spaces.',
      context.within ? `The user wrote it in the journal of Space "${context.within}": it stays in that Space; pick its chat, its project, or its General.` : '',
      hereSpace && !context.within ? `The user wrote it while in Space "${hereSpace.id}" (${hereSpace.title})${here ? `, looking at chat ${here.short} (${here.name})` : ''}: a weak hint, follow the content first.` : '',
      'Answer with a confidence between 0 and 1 and a one-sentence reason.',
      '',
      'Spaces (id (title): projects):',
      ...spaces.map((s) => `- ${s.id} (${s.title}): ${discoverProjects(s).map((p) => p.id).join(', ') || '(no projects)'}`),
      '',
      examples.length ? 'Notes the user placed by hand (note → place):' : '',
      ...examples,
      examples.length ? '' : '',
      'Chats (id8 | name | space/project | last active | last prompt):',
      ...chats.map((a) => [a.short, a.name, `${a.spaceId}/${a.projectId || 'General'}`, relTime(a.lastActive, now), clip(a.lastPrompt, 140)].join(' | ')),
      '',
      `Note${kinds.length ? ` (with ${kinds.join(', ')} attached)` : ''}:`,
      clip(text, 4000),
    ].filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n');
  }

  // Without haiku (off, signed out, offline): a project or chat whose name the note mentions, else the Space the
  // user was in, else Unsorted.
  guess(text, context = {}) {
    const only = (spaceId) => !context.within || spaceId === context.within;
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
      consider(hit(a.name) + 1, { spaceId: a.spaceId, projectId: a.projectId || null, agentId: a.id, agentName: a.name }, `Mentions the chat ${a.name}`);
    }
    for (const s of loadSpaces().filter((x) => x.id !== OTHER_SPACE && only(x.id))) {
      for (const p of discoverProjects(s)) consider(Math.max(hit(p.id), hit(p.title)), { spaceId: s.id, projectId: p.id, agentId: null, agentName: null }, `Mentions the project ${p.title}`);
      consider(hit(s.title), { spaceId: s.id, projectId: null, agentId: null, agentName: null }, `Mentions ${s.title}`);
    }
    if (best && best.score > 1) return { ...best.place, confidence: 0.4, reason: best.reason };
    const sp = context.within ? getSpace(context.within) : context.spaceId ? getSpace(context.spaceId) : context.agentId ? getSpace(this.registry.get(context.agentId)?.spaceId) : null;
    if (sp && sp.id !== OTHER_SPACE) return { spaceId: sp.id, projectId: null, agentId: null, agentName: null, confidence: 0.2, reason: 'Where you were when you wrote it' };
    return { spaceId: null, projectId: null, agentId: null, agentName: null, confidence: 0, reason: 'No place fits yet' };
  }

  learn(n) {
    this.examples.push({ text: clip(noteWords(n), 300), spaceId: n.spaceId, projectId: n.projectId, agentName: n.agentName || null, at: Date.now() });
    if (this.examples.length > MAX_EXAMPLES) this.examples.splice(0, this.examples.length - MAX_EXAMPLES);
    try { writeJsonAtomic(EXAMPLES_FILE, this.examples); } catch (e) { console.error('[orbit] journal: examples:', e.message); }
  }
}
