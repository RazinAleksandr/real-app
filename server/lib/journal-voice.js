// A note's recordings: transcribed in the background (one at a time), then read for ideas. A recording that holds
// several ideas is offered to be split, in the note: each idea becomes a note with its own excerpt of the audio, its
// files (the ones the speaker asked to attach) and the project files it mentions as suggestions. A blank note takes
// the first idea (or the only one) itself. Stop stops transcribing; Keep One Note leaves the recording whole.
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
const blank = (n) => !n.title?.trim() && !n.text?.trim();
const WORKING = ['queued', 'processing', 'publishing'];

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
        // A recording the old Record button was cancelling: it stays, not transcribed.
        if (f.voice?.status === 'cancelling') this.patch(n.id, f.name, { ...f.voice, status: 'stopped' });
        else if (WORKING.includes(f.voice?.status)) this.enqueue(n.id, f.name, f.voice.key);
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

  // Transcribe a recording (again): one not transcribed, stopped or failed. The words already heard are kept.
  start(id, name) {
    const f = this.file(id, name);
    if (!f || f.excerpt) throw invalid('Choose an original audio attachment.');
    if (!f.voice || ['error', 'stopped'].includes(f.voice.status)) {
      const voice = { ...f.voice, key: f.voice?.entries ? f.voice.key : randomUUID(), status: 'queued', error: null };
      this.patch(id, name, voice);
      this.enqueue(id, name, voice.key);
    }
    return this.journal.view(this.journal.require(id));
  }

  // Stop transcribing: the recording stays in the note, Transcribe starts again.
  stop(id, name) {
    const f = this.file(id, name);
    if (!f || f.excerpt) throw invalid('Choose an original audio attachment.');
    if (['queued', 'processing'].includes(f.voice?.status)) {
      this.jobs.get(f.voice.key)?.abort();
      this.patch(id, name, { ...f.voice, key: randomUUID(), status: 'stopped', stage: null });
    }
    return this.journal.view(this.journal.require(id));
  }

  // Keep One Note: the recording stays whole. A blank note takes its words: a headline and every idea's text, with
  // the files the speaker asked for and the project files it mentions.
  async keep(id, name) {
    const voice = this.file(id, name)?.voice;
    if (voice?.status !== 'ready') throw invalid('The recording is not transcribed yet.');
    const n = this.journal.require(id);
    if (voice.entries?.[0]?.id === id && blank(n)) {
      const paths = [...new Set(voice.entries.flatMap((e) => e.projectFiles || []))];
      this.journal.save({ ...n, title: voice.title || voice.entries[0].title, text: voice.entries.map((e) => e.text).join('\n\n'),
        ...(paths.length && { suggestedFiles: { scope: voice.scope, paths } }), updatedAt: Date.now() });
      for (const rel of voice.entries.flatMap((e) => e.spokenFiles || [])) this.attachSpoken(id, rel);
    }
    const current = this.file(id, name).voice;
    this.patch(id, name, { ...current, kept: true, entries: current.entries.map((e) => (e.id === id ? { ...e, saved: true } : e)) });
    if (this.journal.notes.get(id)?.placeLater) await this.placeNow(id);
    return this.journal.view(this.journal.require(id));
  }

  attachSpoken(id, rel) {
    try { this.attachSuggested(id, rel); }
    catch (e) { if (e.status !== 409 && e.status !== 400) throw e; }
  }

  // A note made without a place, recorded: placed by what was said (where the user was is the hint).
  async placeNow(id, signal) {
    const n = this.journal.notes.get(id);
    if (!n?.placeLater) return;
    const context = n.placeLater;
    this.journal.save({ ...n, placeLater: undefined });
    if (n.placedBy === 'user' || this.journal.config.classifyNotes === false) return;
    await this.journal.reclassify(id, context, signal).catch((e) => console.error('[orbit] journal: placing failed:', e.message));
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
        // The text model doesn't need the project index. Placement (a note made without a place, by what was said)
        // and the file lookup run while it writes.
        let locating = !!parent.placeLater;
        const findProjectFiles = async () => {
          if (locating) await this.placeNow(id, signal);
          locating = false;
          signal.throwIfAborted();
          return projectIndex(this.journal.require(id), signal);
        };
        let title = null;
        const drafts = this.draft(passages, files, signal).then((result) => {
          if (current()) this.patch(id, name, { ...current(), stage: locating ? 'placing' : 'matching' });
          title = typeof result?.title === 'string' && result.title.trim() ? result.title.trim().slice(0, 500) : null;
          return suggestions(Array.isArray(result) ? result : result?.entries, passages, files);
        });
        const [entries, index] = await Promise.all([drafts, findProjectFiles()]);
        if (!current()) return;
        for (const e of entries) {
          const quote = passages.slice(e.first, e.last + 1).map((p) => p.text).join(' ');
          const named = requestedProjectFiles(index, e.requestedFiles, quote);
          e.spokenFiles = named.exact;
          e.projectFiles = [...new Set([...named.suggestions, ...matchFiles(index, quote)])];
        }
        // A blank note (only the recording) becomes the first idea.
        if (blank(this.journal.require(id))) entries[0].id = id;
        this.patch(id, name, { ...current(), stage: null, scope: index.scope, ...(title && { title }), entries });
      }
      // The only idea of a blank note fills it in without asking (again after a failure: Transcribe Again).
      const v = current();
      if (!v) return;
      const only = v.entries.length === 1 && v.entries[0].id === id && !v.entries[0].saved && blank(this.journal.require(id));
      if (only) {
        this.patch(id, name, { ...v, status: 'publishing' });
        await this.accept(id, name, v.entries, true, signal);
      }
      if (current()) this.patch(id, name, { ...current(), status: 'ready' });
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

  // Split: each chosen idea becomes a note (the one with this note's id fills this note). automatic: the only idea of
  // a blank note, filled in without asking.
  async accept(id, name, choices, automatic = false, signal) {
    const voice = this.file(id, name)?.voice;
    if (voice?.status !== (automatic ? 'publishing' : 'ready') || !Array.isArray(choices) || !choices.length || choices.length > voice.entries.length) throw invalid('Select a suggested topic.');
    if (this.saving.has(voice.key)) throw new HttpError(409, { error: 'voice_busy', message: 'Entries are being saved. Try again shortly.' });
    const allowed = this.journal.require(id).attachments.filter((f) => f.kind !== 'audio').map((f) => f.name);
    const selected = choices.map((choice) => {
      const draft = voice.entries.find((s) => s.id === choice?.id);
      if (!draft) throw invalid('Open the current suggestions and choose a topic.');
      if (draft.saved) return draft;
      if (draft.id === id && !blank(this.journal.require(id))) return { ...draft, saved: true }; // written in meanwhile: kept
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
        const suggestedFiles = entry.projectFiles?.length ? { suggestedFiles: { scope: voice.scope, paths: entry.projectFiles } } : {};
        if (entry.id === id) {
          const parent = this.journal.require(id);
          this.journal.save({ ...parent, ...suggestedFiles, title: entry.title, topic: entry.topic, text: entry.text, updatedAt: Date.now() });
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
              attachments.push({ name, mime, kind: mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file', size, addedAt: now, projectPath: rel });
            }
            this.journal.save({ id: entry.id, title: entry.title, text: entry.text, topic: entry.topic, recording, attachments, ...suggestedFiles,
              spaceId: parent.spaceId, projectId: parent.projectId, placedBy: parent.placedBy, placing: false, createdAt: now, updatedAt: now }, stage);
          } finally { fs.rmSync(stage, { recursive: true, force: true }); }
        }
        for (const rel of entry.spokenFiles || []) this.attachSpoken(entry.id, rel);
        const current = this.file(id, name)?.voice;
        if (!current || current.key !== voice.key) throw invalid('The original recording was removed.');
        this.patch(id, name, { ...current, entries: current.entries.map((s) => s.id === entry.id ? { ...entry, saved: true } : s) });
      }
      // The offer is answered: the ideas not chosen stay in the transcript.
      const current = this.file(id, name)?.voice;
      if (current?.key === voice.key) this.patch(id, name, { ...current, kept: true });
      return this.journal.view(this.journal.require(id));
    } finally { this.saving.delete(voice.key); }
  }
}
