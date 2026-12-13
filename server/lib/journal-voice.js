// Background transcription, editable topic suggestions, and independent entries with playable excerpts.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from './util.js';
import { copyProjectFile, matchFiles, projectIndex, requestedProjectFiles } from './voice-files.js';
import { uploadName } from './uploads.js';
import { JOURNAL_DIR, mimeOf } from './journal.js';
import { audioExcerpt, draftTopics, transcribe } from './voice-analysis.js';

const invalid = (message) => new HttpError(400, { error: 'bad_voice_topic', message });
const textField = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

function suggestions(entries, passages, files) {
  let previous = -1;
  if (!Array.isArray(entries) || !entries.length) throw Error('The agent returned no topics. Try again.');
  return entries.map((e) => {
    if (!textField(e.title, 500) || !textField(e.topic, 200) || !textField(e.text, 100000) ||
        !Number.isInteger(e.first) || !Number.isInteger(e.last) || e.first <= previous || e.first > e.last || !passages[e.last]) {
      throw Error('The agent returned an incomplete topic or an invalid passage. Try again.');
    }
    previous = e.last;
    return { id: randomUUID(), title: e.title.trim(), topic: e.topic.trim(), text: e.text.trim(), first: e.first, last: e.last,
      requestedFiles: Array.isArray(e.requestedFiles) ? e.requestedFiles.filter((f) => typeof f === 'string') : [],
      files: files.filter((name) => Array.isArray(e.files) && e.files.includes(name)) };
  });
}

export class JournalVoice {
  constructor(journal, { recognize = transcribe, draft = draftTopics, excerpt = audioExcerpt } = {}) {
    this.journal = journal;
    this.recognize = recognize;
    this.draft = draft;
    this.excerpt = excerpt;
    this.queue = Promise.resolve();
    this.saving = new Set();
    this.jobs = new Map();
    journal.on('voice', (id, name, key) => this.enqueue(id, name, key));
    for (const n of journal.notes.values()) {
      for (const f of n.attachments) {
        if (f.voice?.status === 'cancelling') { this.cancel(n.id); break; }
        if (['queued', 'processing', 'publishing'].includes(f.voice?.status)) this.enqueue(n.id, f.name, f.voice.key);
      }
    }
  }

  file(id, name) {
    return this.journal.notes.get(id)?.attachments.find((f) => f.name === name && f.kind === 'audio');
  }

  patch(id, name, voice) {
    const n = this.journal.require(id);
    this.journal.save({ ...n, updatedAt: Date.now(), attachments: n.attachments.map((f) => f.name === name ? { ...f, voice } : f) });
  }

  cancel(id) {
    const parent = this.journal.notes.get(id);
    if (!parent) return { ok: true };
    const source = parent.attachments.find((f) => f.voice?.automatic);
    if (!parent.dictation || source?.voice.status === 'ready') {
      throw new HttpError(409, { error: 'dictation_finished', message: 'This entry has already been saved.' });
    }
    if (source) {
      this.patch(id, source.name, { ...source.voice, status: 'cancelling' });
      this.jobs.get(source.voice.key)?.abort();
      for (const entry of source.voice.entries || []) {
        if (this.journal.notes.get(entry.id)?.recording?.noteId === id) this.journal.remove(entry.id);
      }
    }
    this.journal.remove(id);
    return { ok: true };
  }

  start(id, name) {
    const f = this.file(id, name);
    if (!f || f.excerpt) throw invalid('Choose an original audio attachment.');
    if (!f.voice || f.voice.status === 'error') {
      const voice = { ...f.voice, key: f.voice?.entries ? f.voice.key : randomUUID(), status: 'queued', error: null };
      this.patch(id, name, voice);
      this.enqueue(id, name, voice.key);
    }
    return this.journal.view(this.journal.require(id));
  }

  enqueue(id, name, key) {
    const controller = new AbortController();
    const { signal } = controller;
    this.jobs.set(key, controller);
    const current = () => {
      const v = this.file(id, name)?.voice;
      return !signal.aborted && v?.key === key ? v : null;
    };
    this.queue = this.queue.then(async () => {
      if (!current()) return;
      if (!current().entries) {
        this.patch(id, name, { ...current(), status: 'processing', stage: 'transcribing' });
        const passages = current().passages || await this.recognize(this.journal.filePath(id, name).file, signal, (provider) => {
          if (current()) this.patch(id, name, { ...current(), provider });
        });
        if (!current()) return;
        this.patch(id, name, { ...current(), passages, stage: 'drafting' });
        const parent = this.journal.require(id);
        const files = parent.attachments.filter((f) => f.kind !== 'audio').map((f) => f.name);
        // The text model doesn't need the project index. Placement and filename lookup can run while it writes.
        let locating = parent.dictationContext && current().automatic && this.journal.config.classifyNotes !== false;
        const findProjectFiles = async () => {
          if (locating) await this.journal.reclassify(id, parent.dictationContext, signal);
          locating = false;
          signal.throwIfAborted();
          return projectIndex(this.journal.require(id), signal);
        };
        const drafts = this.draft(passages, files, signal).then((result) => {
          if (current()) this.patch(id, name, { ...current(), stage: locating ? 'placing' : 'matching' });
          return suggestions(result, passages, files);
        });
        const [entries, index] = await Promise.all([drafts, findProjectFiles()]);
        if (!current()) return;
        for (const e of entries) {
          const quote = passages.slice(e.first, e.last + 1).map((p) => p.text).join(' ');
          e.projectFiles = matchFiles(index, quote);
          if (current().automatic) {
            const named = requestedProjectFiles(index, e.requestedFiles, quote);
            e.spokenFiles = named.exact;
            e.projectFiles = [...new Set([...named.suggestions, ...e.projectFiles])];
          }
        }
        if (current().automatic) entries[0].id = id;
        this.patch(id, name, { ...current(), status: current().automatic ? 'publishing' : 'ready', scope: index.scope, entries });
      }
      if (current()?.automatic) {
        this.patch(id, name, { ...current(), status: 'publishing' });
        await this.accept(id, name, current().entries, true, signal);
        if (current()) this.patch(id, name, { ...current(), status: 'ready' });
      }
    }).catch((e) => {
      if (current()) this.patch(id, name, { ...current(), status: 'error', error: e.message });
      controller.abort();
    }).finally(() => { if (this.jobs.get(key) === controller) this.jobs.delete(key); });
  }

  attachSuggested(id, relative) {
    const n = this.journal.require(id);
    if (typeof relative !== 'string') throw invalid('Select a suggested file.');
    if (n.attachments.some((f) => f.projectPath === relative)) return this.journal.view(n);
    if (!n.suggestedFiles?.paths.includes(relative)) throw invalid('Select a suggested file for this entry.');
    const name = this.journal.freeName(n, uploadName(relative));
    const dest = path.join(this.journal.dir(id), name);
    const size = copyProjectFile(n, n.suggestedFiles.scope, relative, dest);
    const mime = mimeOf(name);
    const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file';
    const now = Date.now();
    const next = { ...n, updatedAt: now, suggestedFiles: { ...n.suggestedFiles, paths: n.suggestedFiles.paths.filter((p) => p !== relative) },
      attachments: [...n.attachments, { name, kind, mime, size, addedAt: now, projectPath: relative }] };
    try { this.journal.save(next); } catch (e) { fs.rmSync(dest, { force: true }); throw e; }
    return this.journal.view(next);
  }

  async firstExcerpt(id, name, voice, recording, signal) {
    if (voice.entries.length === 1 || this.journal.require(id).attachments.some((f) => f.excerpt)) return [];
    const stage = fs.mkdtempSync(path.join(JOURNAL_DIR, '.excerpt-'));
    const output = path.join(stage, 'excerpt.m4a');
    try {
      await this.excerpt(this.journal.filePath(id, name).file, output, recording.start, recording.end, signal);
      if (this.file(id, name)?.voice?.key !== voice.key) throw invalid('The original recording was removed.');
      const clip = this.journal.freeName(this.journal.require(id), 'excerpt.m4a');
      const size = fs.statSync(output).size;
      fs.renameSync(output, path.join(this.journal.dir(id), clip));
      return [{ name: clip, mime: 'audio/mp4', kind: 'audio', size, addedAt: Date.now(), excerpt: true }];
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  }

  async accept(id, name, choices, automatic = false, signal) {
    const voice = this.file(id, name)?.voice;
    if (voice?.status !== (automatic ? 'publishing' : 'ready') || !Array.isArray(choices) || !choices.length || choices.length > voice.entries.length) throw invalid('Select a suggested topic.');
    if (this.saving.has(voice.key)) throw new HttpError(409, { error: 'voice_busy', message: 'Entries are being saved. Try again shortly.' });
    const allowed = this.journal.require(id).attachments.filter((f) => f.kind !== 'audio').map((f) => f.name);
    const selected = choices.map((choice) => {
      const draft = voice.entries.find((s) => s.id === choice?.id);
      if (!draft) throw invalid('Open the current suggestions and choose a topic.');
      if (draft.saved) return draft;
      if (!textField(choice.title, 500) || !textField(choice.topic, 200) || !textField(choice.text, 100000) ||
          !Array.isArray(choice.files) || choice.files.some((f) => !allowed.includes(f))) throw invalid('Give the entry a headline, topic and text, and select files attached to the recording.');
      const confirmed = choice.selectedProjectFiles ?? [];
      if (!Array.isArray(confirmed) || confirmed.some((f) => !draft.projectFiles?.includes(f))) throw invalid('Choose project files from the suggestions for this topic.');
      return { ...draft, selectedProjectFiles: [...new Set(confirmed)], title: choice.title.trim(), topic: choice.topic.trim(), text: choice.text.trim(), files: [...new Set(choice.files)] };
    });
    this.saving.add(voice.key);
    try {
      for (const entry of selected) {
        if (entry.saved) continue;
        const passage = voice.passages.slice(entry.first, entry.last + 1);
        const recording = { noteId: id, name, start: passage[0].start, end: passage.at(-1).end, quote: passage.map((p) => p.text).join(' ') };
        const suggestedFiles = automatic && entry.projectFiles?.length ? { suggestedFiles: { scope: voice.scope, paths: entry.projectFiles } } : {};
        if (automatic && entry.id === id) {
          const clip = await this.firstExcerpt(id, name, voice, recording, signal);
          const parent = this.journal.require(id);
          this.journal.save({ ...parent, ...suggestedFiles, attachments: [...parent.attachments, ...clip], title: entry.title, topic: entry.topic, text: entry.text, updatedAt: Date.now() });
        } else if (!this.journal.notes.has(entry.id)) {
          const stage = fs.mkdtempSync(path.join(JOURNAL_DIR, '.excerpt-'));
          try {
            const clip = 'excerpt.m4a';
            await this.excerpt(this.journal.filePath(id, name).file, path.join(stage, clip), recording.start, recording.end, signal);
            if (this.file(id, name)?.voice?.key !== voice.key) throw invalid('The original recording was removed.');
            const parent = this.journal.require(id);
            const now = Date.now();
            const attachments = [{ name: clip, mime: 'audio/mp4', kind: 'audio', size: fs.statSync(path.join(stage, clip)).size, addedAt: now, excerpt: true }];
            for (const file of entry.files) {
              const att = parent.attachments.find((f) => f.name === file && f.kind !== 'audio');
              if (!att) throw invalid('A selected attachment was removed. Review the files again.');
              fs.linkSync(this.journal.filePath(id, file).file, path.join(stage, file));
              attachments.push({ ...att });
            }
            for (const rel of entry.selectedProjectFiles) {
              const name = this.journal.freeName({ attachments }, uploadName(rel));
              const size = copyProjectFile(parent, voice.scope, rel, path.join(stage, name));
              const mime = mimeOf(name);
              attachments.push({ name, mime, kind: mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file', size, addedAt: now });
            }
            this.journal.save({ id: entry.id, title: entry.title, text: entry.text, topic: entry.topic, recording, attachments, ...suggestedFiles,
              spaceId: parent.spaceId, projectId: parent.projectId, placedBy: parent.placedBy, placing: false, createdAt: now, updatedAt: now }, stage);
          } finally { fs.rmSync(stage, { recursive: true, force: true }); }
        }
        for (const rel of automatic ? entry.spokenFiles || [] : []) {
          try { this.attachSuggested(entry.id, rel); }
          catch (e) { if (e.status !== 409) throw e; }
        }
        const current = this.file(id, name)?.voice;
        if (!current || current.key !== voice.key) throw invalid('The original recording was removed.');
        this.patch(id, name, { ...current, entries: current.entries.map((s) => s.id === entry.id ? { ...entry, saved: true } : s) });
      }
      return this.journal.view(this.journal.require(id));
    } finally { this.saving.delete(voice.key); }
  }
}
