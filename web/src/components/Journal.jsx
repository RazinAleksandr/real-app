// AJournal: notes about the work. A note is a title, its text and its attachments (pictures, voice recordings with
// their transcript, files), in a Space and one of its projects (or its General), never in a single chat: every chat of
// the project can use it (lib/journal.js on the server). A note can quote a chat, come back later (Remind Me: it
// returns to Needs you) and go into a chat's message as an attachment (Add to <the chat in focus>, or another chat).
// On the Mac it is a pane on the right (⌘J), like the others: the notes of the chat in focus (its project), its Space or
// all of them, by project; a note opens over the list. On the phone it is a screen of its own (Mobile.jsx), by day.
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, getState, toggleJournal, setJournalAt, notesHere, saveNote, moveNote, deleteNote, defaultNotePlace,
  openContextMenu, upsertNote, toast, errorToast, activeAgent, agentById, openNote, openNoteSheet, closeNoteSheet, visibleSpaces,
  remindNote, isDue, openQuickPick, openNewForm, openAgent, openJournalChat, confirmDialog, toggleCollapsed, keepNoteDraft, discardNote, addNoteFile, removeNoteFile,
} from '../state.js';
import { api, noteFileUrl, uploadNoteFile } from '../api.js';
import { cx, MOD, isMac, projectTitle, spaceAccent, relTime, initials } from '../lib.js';
import { Spinner, useNow } from './common.jsx';
import { peekSession, jumpToAgent } from '../terminals.js';
import { noteItems, excerptItem, messageWith, readAttached } from '../attachments.js';
import { onBeforeQuit } from '../app.js';
import { dropTake, fileKey, keepFile, keepTake, newKey } from '../takes.js';


// ------------------------------------------------------------------ helpers

const DAY = 864e5;
// The open note's words are saved this long after typing stops, and at least this often while it goes on.
const AUTOSAVE_PAUSE = 600;
const AUTOSAVE_EVERY = 2000;
// …and kept on this device (for a server that does not answer) this long after, and at least this often.
const DRAFT_PAUSE = 250;
const DRAFT_EVERY = 1000;
const startOfDay = (ms) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
export function dayLabel(ms, now = Date.now()) {
  const diff = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  const d = new Date(ms);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return d.toLocaleDateString('en-US', { weekday: 'long' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
export const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
// Today, 9:00 PM · Tomorrow, 9:00 AM · Mon, Dec 15, 9:00 AM
export function whenLabel(ms, now = Date.now()) {
  const diff = Math.round((startOfDay(ms) - startOfDay(now)) / DAY);
  const d = new Date(ms);
  const year = d.getFullYear() !== new Date(now).getFullYear();
  const day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday'
    : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
  return `${day}, ${timeOf(ms)}`;
}
export function matchesNote(n, q) {
  if (!q) return true;
  const hay = `${n.title || ''}\n${n.text}\n${[n.source?.quote, n.recording?.quote, ...n.attachments.flatMap((f) => [f.name, ...(f.voice?.passages || []).map((s) => s.text)])].join(' ')}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

const kindOfFile = (f) => (f.type?.startsWith('image/') ? 'image' : f.type?.startsWith('audio/') ? 'audio' : 'file');
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|heif|svg|avif)$/i;
const AUDIO_EXT = /\.(m4a|mp3|wav|aac|webm|ogg|caf)$/i;
const kindOfPath = (p) => (IMAGE_EXT.test(p) ? 'image' : AUDIO_EXT.test(p) ? 'audio' : 'file');
const baseName = (p) => p.split('/').pop();
const MAX_FILE = 30 * 1024 * 1024; // server lib/uploads.js
const FILE_RETRY = 10000; // a file the server did not take is sent again
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
function fileName(f) {
  if (f.name && f.name !== 'image.png' && f.name !== 'image.jpg') return f.name; // WebKit names clipboard images image.png
  const ext = (f.type || 'image/png').split('/')[1]?.replace('jpeg', 'jpg').replace(/\+.*$/, '') || 'png';
  return `${kindOfFile(f) === 'image' ? 'photo' : 'file'}-${stamp()}.${ext}`;
}
const oneLine = (s, max = 220) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

// What a list shows of a note: its title (else its first line, else what it holds) and the words after it.
export function summaryOf(note) {
  const lines = note.text.split('\n').map((l) => l.trim()).filter(Boolean);
  const audio = note.attachments.some((f) => f.kind === 'audio');
  const image = note.attachments.some((f) => f.kind === 'image');
  let title = note.title?.trim();
  let rest = lines;
  if (!title && lines.length) [title, ...rest] = lines;
  if (!title) title = note.source ? 'Quote' : audio ? 'Voice recording' : image ? 'Picture' : note.attachments.length ? 'File' : 'New note';
  const preview = rest.length ? oneLine(rest.join(' ')) : note.source ? `“${oneLine(note.source.quote, 200)}”` : '';
  return { title, preview };
}

// parts: Space › project (or General); full: the same, for a tooltip.
export function placeParts(note, spaces) {
  const sp = note.spaceId ? spaces.find((x) => x.id === note.spaceId) : null;
  if (!sp) return { sp: null, parts: ['Unsorted'], full: 'Unsorted' };
  const project = note.projectId ? projectTitle(sp, note.projectId) : 'General';
  return { sp, parts: [sp.title, project], full: `${sp.title} › ${project}` };
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast({ title: 'Copied', timeout: 1500 });
}

// Notes into a chat's message as attachments, never sent (attachments.js), the way a picture goes in: each note's
// file and its pictures; with `part`, only those words of the one note (a selection), as a file of their own. The
// chat's Chat view on screen shows them as cards above its message; its terminal gets the references, shown as chips;
// a chat that is not on screen opens and gets them once it is ready. a: the chat (the one in focus by default).
export async function addNotesToChat(notes, part = null, a = activeAgent()) {
  if (!a) {
    toast({ kind: 'warn', title: 'Open a chat first', body: 'A note is attached to the message of the chat you are in; nothing is sent until you press Enter.' });
    return false;
  }
  let items;
  try {
    items = part ? [await excerptItem(notes[0], part)] : await noteItems(notes);
  } catch (e) {
    errorToast(e, part ? 'Could not attach the selection' : 'Could not attach the note');
    return false;
  }
  const composer = [...document.querySelectorAll('.c-chat[data-chat]')].find((el) => el.dataset.chat === a.id);
  const s = peekSession(a.id);
  let added = items;
  if (composer) {
    const there = readAttached(a.id);
    added = items.filter((it) => !there.some((c) => c.key === it.key));
    composer.dispatchEvent(new CustomEvent('orbit-attach', { detail: added }));
  } else if (s && s.container && s.status === 'open') {
    added = s.newAttachments(items);
    s.pasteAttachments(added);
  }
  else jumpToAgent(a.id, '', items);
  const what = part ? 'Selection' : notes.length === 1 ? 'Note' : `${notes.length} notes`;
  if (!added.length) toast({ title: `Already in the message to ${a.name}`, body: 'It is attached once; press Enter to send it.', timeout: 3500 });
  else toast({ title: `${what} attached to ${a.name}`, body: 'In the message, not sent: add your words or press Enter.', timeout: 3500 });
  return true;
}

// The words selected in a note's text in the open note, or in a note of the list, with the note and where they are
// (null when the selection is elsewhere). In the text field, "where" is the pointer that made the selection.
let pointerUp = null;
function selectionIn(root = document) {
  const ta = document.activeElement;
  const sheetNote = getState().noteSheet?.id;
  if (ta?.matches?.('.jn-sheet .jn-text') && sheetNote && root.contains(ta) && ta.selectionEnd > ta.selectionStart) {
    const text = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
    const note = getState().notes.find((n) => n.id === sheetNote);
    const r = ta.getBoundingClientRect();
    const at = pointerUp?.el === ta ? pointerUp : { x: r.left + r.width / 2, y: r.top + 4 };
    return text && note ? { note, text, rect: { left: at.x, top: at.y - 8, width: 1 } } : null;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const node = sel.getRangeAt(0).commonAncestorContainer;
  const card = (node.nodeType === 1 ? node : node.parentElement)?.closest('.jn-entry[data-note]');
  const text = sel.toString().trim();
  if (!card || !text || !root.contains(card)) return null;
  const note = getState().notes.find((n) => n.id === card.dataset.note);
  return note ? { note, text, card, rect: sel.getRangeAt(0).getBoundingClientRect() } : null;
}

// Words selected in a note: a small button over them attaches just those words to the chat in focus.
function SelectionAttach() {
  const chat = useApp((s) => activeAgent(s)?.name || null);
  const [sel, setSel] = useState(null);
  useEffect(() => {
    let raf = 0;
    const read = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setSel(selectionIn()));
    };
    const up = (e) => {
      pointerUp = { el: e.target, x: e.clientX, y: e.clientY };
      read();
    };
    document.addEventListener('selectionchange', read);
    document.addEventListener('select', read, true);
    document.addEventListener('pointerup', up, true);
    window.addEventListener('scroll', read, true);
    window.addEventListener('resize', read);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('selectionchange', read);
      document.removeEventListener('select', read, true);
      document.removeEventListener('pointerup', up, true);
      window.removeEventListener('scroll', read, true);
      window.removeEventListener('resize', read);
    };
  }, []);
  if (!sel || !chat || !sel.rect.width) return null;
  const top = Math.max(8, sel.rect.top - 34);
  const left = Math.min(Math.max(sel.rect.left + sel.rect.width / 2, 90), window.innerWidth - 90);
  return (
    <button
      type="button"
      className="jn-sel-attach"
      style={{ top, left }}
      title={`Attach the selected words to ${chat}'s message, not sent`}
      onPointerDown={(e) => e.preventDefault()}
      onClick={async () => {
        if (!(await addNotesToChat([sel.note], sel.text))) return;
        window.getSelection()?.removeAllRanges();
        setSel(null);
      }}
    >
      <Icon name="chatAdd" size={13} />
      <span>Add to {chat}</span>
    </button>
  );
}

// ------------------------------------------------------------------ reminders

// Remind Me: the times Mail offers (in an hour, tonight, tomorrow morning, next week), at 9 AM like Reminders. Before
// 5 AM the night is still yesterday's (as Things counts it): Tomorrow is this morning, and Tonight is gone.
export function remindPresets(now = Date.now()) {
  const d = new Date(now);
  const night = d.getHours() < 5;
  const at = (days, h) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, h, 0, 0, 0).getTime();
  const toMonday = (8 - d.getDay()) % 7 || 7;
  return [
    { label: 'In 1 Hour', at: now + 3600e3 },
    !night && d.getHours() < 20 && { label: 'Tonight', at: at(0, 21) },
    { label: 'Tomorrow', at: at(night ? 0 : 1, 9) },
    { label: 'Next Week', at: at(toMonday, 9) },
  ].filter(Boolean);
}
const shortWhen = (ms, now = Date.now()) => {
  const same = startOfDay(ms) === startOfDay(now);
  return same ? timeOf(ms) : `${new Date(ms).toLocaleDateString('en-US', { weekday: 'short' })} ${timeOf(ms)}`;
};

// The Remind Me menu: the presets with their times, a date of your own, and Remove when one is set.
// set(ms | null); pick: show the date field.
export function remindMenu(x, y, { current = null, set, pick, title = null }) {
  const now = Date.now();
  openContextMenu(x, y, [
    title && { label: title, disabled: true },
    ...remindPresets(now).map((p) => ({ label: p.label, kbd: shortWhen(p.at, now), run: () => set(p.at) })),
    pick && { label: 'Pick a Date & Time…', run: pick },
    current && { separator: true },
    current && { label: 'Remove Reminder', run: () => set(null) },
  ].filter(Boolean));
}
const at = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  return [Math.max(8, r.right - 220), r.bottom + 4];
};

// A reminder on a note in a list: when it comes back (grey), or amber once it has come.
function ReminderTag({ note, now }) {
  const due = isDue(note, now);
  return (
    <span className={cx('jn-remind-tag', due && 'due')} title={due ? 'Reminder: in Needs you until you mark it Done' : `Remind me ${whenLabel(note.remindAt, now)}`}>
      <Icon name="clock" size={11} />
      {whenLabel(note.remindAt, now)}
    </span>
  );
}

// ------------------------------------------------------------------ Add to chat

const NEW_CHAT = '\u0000new';
// A note's drag into a chat (its terminal or its Chat view): the type carries the note's id.
export const NOTE_DND = 'application/x-real-note';

// The chat a note goes into with one click: the chat in focus in the IDE (none on the phone page).
export const chatInFocus = (s = getState()) => (s.isMobile ? null : activeAgent(s));

// Add to <chat>: the note goes into that chat's message as an attachment (nothing is sent) and remembers where it went.
// No chat: choose one.
export async function addToChat(note, a = chatInFocus()) {
  if (!a) return chooseChat(note);
  if (!(await addNotesToChat([note], null, a))) return;
  api.journalHandoff(note.id, a.id).then(upsertNote).catch(() => {});
}

// Add to Chat… (Add to Another Chat… when a chat is in focus): the chats of the note's project first (the ones Real
// matches to the note on top), then its Space's, a new chat in its project, the rest. `except`: the chat in focus.
export async function chooseChat(note, except = null) {
  let matches = [];
  try {
    matches = (await api.journalPlan(note.id))?.matches || [];
  } catch {
    /* the project's chats still come first */
  }
  const s = getState();
  const sp = s.spaces.find((x) => x.id === note.spaceId);
  const project = (a) => (a.spaceId === note.spaceId && (a.projectId || null) === (note.projectId || null));
  const rank = (a) => (matches.includes(a.id) && project(a) ? 0 : project(a) ? 1 : matches.includes(a.id) ? 2 : a.spaceId === note.spaceId ? 4 : 5);
  const chats = s.agents.filter((a) => !a.archived && a.id !== except?.id).sort((x, y) => rank(x) - rank(y) || (y.lastActive || 0) - (x.lastActive || 0)).slice(0, 60);
  const where = (a) => {
    const space = s.spaces.find((x) => x.id === a.spaceId);
    return space ? `${space.title} › ${a.projectId ? projectTitle(space, a.projectId) : 'General'}` : '';
  };
  const hint = (a) => (matches.includes(a.id) ? 'About this · ' : '');
  const items = chats.map((a) => ({ id: a.id, label: a.name, detail: hint(a) + where(a), icon: 'chat', rank: rank(a) }));
  if (sp) {
    const label = `New Chat in ${note.projectId ? projectTitle(sp, note.projectId) : `${sp.title} › General`}…`;
    const i = items.findIndex((it) => it.rank > 1);
    items.splice(i < 0 ? items.length : i, 0, { id: NEW_CHAT, label, detail: 'With the note in its first message', icon: 'chatAdd' });
  }
  openQuickPick({
    title: except ? 'Add to Another Chat' : 'Add to Chat',
    placeholder: 'The chat whose message gets the note (nothing is sent)',
    items,
    onPick: async (it) => {
      if (it.id === NEW_CHAT) {
        try {
          const prompt = messageWith(await noteItems([note]), '', 'claude');
          openNewForm({ spaceId: note.spaceId, projectId: note.projectId || null, prompt: `${prompt} ` });
        } catch (e) {
          errorToast(e, 'Could not attach the note');
        }
        return;
      }
      const a = agentById(it.id);
      if (!a) return;
      if (!(await addNotesToChat([note], null, a))) return;
      api.journalHandoff(note.id, a.id).then(upsertNote).catch(() => {});
    },
  });
}

// The chat a note was added to, to open it again.
async function openWorkChat(note) {
  try {
    const a = agentById(note.work.agentId) || (await api.agent(note.work.agentId));
    if (agentById(a.id)) openAgent(a.id);
    else openJournalChat(a);
  } catch (e) {
    errorToast(e, 'That chat is no longer here');
  }
}
async function openSourceChat(note) {
  try {
    const a = agentById(note.source.agentId) || (await api.agent(note.source.agentId));
    if (agentById(a.id)) openAgent(a.id);
    else openJournalChat(a);
  } catch (e) {
    errorToast(e, 'That chat is no longer here');
  }
}

// ------------------------------------------------------------------ the note's menu

// For a note in a list or the open one. part: words selected in it, attached on their own.
export function noteMenuItems(note, part = null, { open = true, remove = () => deleteNote(note.id) } = {}) {
  const a = chatInFocus();
  const due = isDue(note);
  // what the note says: a note that is only a quote copies, and is placed by, its quote
  const words = [note.title, note.text, note.source?.quote].map((x) => x?.trim()).filter(Boolean).join('\n\n');
  return [
    open && { label: 'Open', icon: 'journal', run: () => openNoteSheet({ id: note.id }) },
    a && part && { label: `Add Selection to ${a.name}`, icon: 'chatAdd', run: () => addNotesToChat([note], part) },
    a && !part && { label: `Add to ${a.name}`, icon: 'chatAdd', run: () => addToChat(note, a) },
    { label: a ? 'Add to Another Chat…' : 'Add to Chat…', icon: a ? 'chat' : 'chatAdd', run: () => chooseChat(note, a) },
    { separator: true },
    due && { label: 'Mark Done', icon: 'check', run: () => remindNote(note.id, null) },
    {
      icon: 'clock',
      label: due ? 'Remind Me Later…' : note.remindAt ? 'Change Reminder…' : 'Remind Me…',
      run: () => {
        const r = document.querySelector(`[data-note="${note.id}"]`)?.getBoundingClientRect();
        remindMenu(r ? r.left + 24 : 80, r ? r.bottom : 80, { current: note.remindAt, set: (ms) => remindNote(note.id, ms), pick: () => openNoteSheet({ id: note.id, remind: true }) });
      },
    },
    { separator: true },
    { label: 'Copy Text', icon: 'copy', run: () => copyText(words), disabled: !words },
    { label: 'Place Automatically', icon: 'sparkle', run: () => moveNote(note.id, 'auto'), disabled: !words || note.placing },
    { separator: true },
    { label: 'Delete…', icon: 'trash', danger: true, run: remove },
  ].filter(Boolean);
}

// ------------------------------------------------------------------ voice

const canRecord = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
export const RECORD_HINT = 'Recording needs a secure page: Real on your computer, or remote access over HTTPS (Tailscale). Keyboard dictation works anywhere.';
export const fmtTime = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');
export const voiceRange = ({ start, end }) => `${fmtTime(start)}–${fmtTime(end)}`;
const WORKING = ['queued', 'processing', 'publishing'];

// What Real is doing with a recording, in a few words.
export function recordingProgress(voice) {
  if (voice?.status === 'queued') return 'Waiting to transcribe…';
  if (voice?.status === 'publishing') return 'Making the notes…';
  if (voice?.stage === 'placing') return 'Choosing the project…';
  if (voice?.stage === 'matching') return 'Looking for the files it mentions…';
  if (voice?.passages?.length) return 'Finding the ideas in it…';
  return voice?.provider ? `Transcribing with ${voice.provider}…` : 'Transcribing…';
}
// Several ideas in one recording, not split or kept as one yet: the note offers to split it.
export const splitOffer = (f) => f.voice?.status === 'ready' && (f.voice.entries?.length || 0) > 1 && !f.voice.kept && f.voice.entries.some((e) => !e.saved);

// Records a voice note; onDone gets a File (m4a in Safari, webm in Chrome). levels: the input's loudness, newest last.
// Only stop(true), Cancel, throws a recording away. Whoever shows the recorder calls finish() when it goes away; about():
// the note it is for, kept with its copy on this device (takes.js) for a page that goes without a word.
function useRecorder(onDone, about) {
  const [rec, setRec] = useState(null); // { started }
  const [, tick] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  const of = useRef(about);
  of.current = about;
  const ref = useRef(null); // { mr, stream, discard, analyser, ctx, ended, finish }
  const levels = useRef([]);
  useEffect(() => {
    if (!rec) return;
    const buf = new Uint8Array(512);
    const t = setInterval(() => {
      const an = ref.current?.analyser;
      if (an) {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        levels.current = [...levels.current.slice(-63), Math.min(1, Math.sqrt(sum / buf.length) * 4)];
      }
      tick((x) => x + 1);
    }, 100);
    return () => clearInterval(t);
  }, [rec]);
  const release = (cur) => {
    cur.stream.getTracks().forEach((t) => t.stop());
    cur.ctx?.close().catch(() => {});
  };
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const start = async () => {
    if (ref.current || pending.current) return;
    if (!canRecord()) return toast({ kind: 'warn', title: 'Recording is not available here', body: RECORD_HINT });
    pending.current = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) return stream.getTracks().forEach((t) => t.stop());
      const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const mr = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 64_000 }); // speech; an hour fits an attachment's 30 MB
      const chunks = [];
      const cur = { mr, stream, discard: false };
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        cur.ctx = new Ctx();
        cur.analyser = cur.ctx.createAnalyser();
        cur.analyser.fftSize = 512;
        cur.ctx.createMediaStreamSource(stream).connect(cur.analyser);
      } catch {
        /* no level meter: the time still runs */
      }
      const mime = (mr.mimeType || type || 'audio/webm').split(';')[0];
      const ext = mime.includes('mp4') || mime.includes('aac') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      const take = keepTake(`voice-${stamp()}.${ext}`, mime);
      mr.ondataavailable = (e) => {
        if (!e.data.size) return;
        chunks.push(e.data);
        take.add(e.data, of.current());
      };
      mr.onstop = () => {
        release(cur);
        if (ref.current === cur) ref.current = null;
        setRec(null);
        levels.current = [];
        const file = cur.discard || !chunks.length ? null : take.file(chunks);
        if (!file) take.drop();
        if (cur.finish) cur.finish(file);
        else if (file) done.current(file);
      };
      mr.start(250);
      ref.current = cur;
      setRec({ started: Date.now() });
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      errorToast(e, e?.name === 'NotAllowedError' ? 'Microphone access was refused' : 'Could not start recording');
    } finally {
      pending.current = false;
    }
  };
  const stop = (discard = false) => {
    if (ref.current) {
      ref.current.discard = discard;
      if (ref.current.mr.state !== 'inactive') ref.current.mr.stop();
    }
  };
  // Ends the recording for a save that does not wait for Done → its File, null when there is none.
  const finish = () => {
    const cur = ref.current;
    if (!cur) return Promise.resolve(null);
    return (cur.ended ||= new Promise((resolve) => {
      cur.finish = resolve;
      if (cur.mr.state !== 'inactive') cur.mr.stop();
    }));
  };
  return { recording: !!rec, seconds: rec ? (Date.now() - rec.started) / 1000 : 0, levels: levels.current, start, stop, finish, available: canRecord() };
}

// While recording, at the foot of the note: the time, the input's level, Cancel and Done (as Superwhisper's window).
function RecorderBar({ rec, onCancel, onDone }) {
  const N = 40;
  const lv = rec.levels.slice(-N);
  const bars = [...Array(Math.max(0, N - lv.length)).fill(0), ...lv];
  return (
    <div className="jn-recorder" role="group" aria-label="Recording">
      <span className="jn-rec-dot" />
      <span className="jn-rec-time">{fmtTime(rec.seconds)}</span>
      <div className="jn-rec-level" aria-hidden>
        {bars.map((b, i) => (
          <span key={i} style={{ height: `${Math.round(8 + b * 92)}%` }} />
        ))}
      </div>
      <button type="button" className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={onCancel} title="Throw this recording away (Esc)">
        Cancel
      </button>
      <button type="button" className="btn primary small" onMouseDown={(e) => e.preventDefault()} onClick={onDone} title={`Keep it and transcribe it (${MOD}↵)`}>
        Done
      </button>
    </div>
  );
}

const waves = new Map(); // src → { peaks, duration }
let audioCtx = null;
function hashedPeaks(name, n = 48) {
  let h = 7;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: n }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    return 0.15 + (((h >>> 16) % 1000) / 1000) * 0.85 * (0.55 + 0.45 * Math.sin((i / n) * Math.PI));
  });
}
// The recording's waveform (decoded once, kept for the page's life); a stand-in until then or when it fails.
function useWaveform(src, name) {
  const [w, setW] = useState(() => waves.get(src) || null);
  useEffect(() => {
    if (!src) return;
    if (waves.has(src)) return setW(waves.get(src));
    let live = true;
    (async () => {
      let r;
      try {
        const buf = await (await fetch(src)).arrayBuffer();
        const Ctx = window.AudioContext || window.webkitAudioContext;
        audioCtx ||= new Ctx();
        const audio = await audioCtx.decodeAudioData(buf);
        const data = audio.getChannelData(0);
        const N = 48;
        const step = Math.max(1, Math.floor(data.length / N));
        const peaks = [];
        for (let i = 0; i < N; i++) {
          let m = 0;
          for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 8) m = Math.max(m, Math.abs(data[j]));
          peaks.push(m);
        }
        const top = Math.max(...peaks) || 1;
        r = { peaks: peaks.map((x) => Math.max(0.06, x / top)), duration: audio.duration };
      } catch {
        r = { peaks: hashedPeaks(name), duration: NaN };
      }
      waves.set(src, r);
      if (live) setW(r);
    })();
    return () => {
      live = false;
    };
  }, [src, name]);
  return w || { peaks: hashedPeaks(name), duration: NaN };
}

// A recording: play, its waveform (click to seek), its length. start: where it begins (a part of a long recording);
// seekRef gets seek(seconds) for the transcript's times.
export function VoiceTile({ src, name = '', start, seekRef = null }) {
  const ref = useRef(null);
  const wave = useWaveform(src, name);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(NaN);
  const length = Number.isFinite(dur) ? dur : wave.duration;
  const n = 36;
  const bars = Array.from({ length: n }, (_, i) => wave.peaks[Math.floor((i / n) * wave.peaks.length)] || 0.1);
  const pct = Number.isFinite(length) && length > 0 ? t / length : 0;
  if (seekRef) {
    seekRef.current = (s) => {
      const a = ref.current;
      if (!a) return;
      a.currentTime = s;
      a.play().catch(() => {});
    };
  }
  const toggle = (e) => {
    e.stopPropagation();
    const a = ref.current;
    if (!a) return;
    if (a.paused) a.play().catch((err) => errorToast(err, 'Could not play the recording'));
    else a.pause();
  };
  const seek = (e) => {
    e.stopPropagation();
    const a = ref.current;
    if (!a || !Number.isFinite(a.duration)) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * a.duration;
    if (a.paused) a.play().catch(() => {});
  };
  return (
    <div className={cx('jn-voice', playing && 'playing')} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="jn-voice-play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={12} />
      </button>
      <div className="jn-voice-wave" onClick={seek} aria-hidden>
        {bars.map((b, i) => (
          <span key={i} className={i / n < pct ? 'on' : ''} style={{ height: `${Math.round(14 + b * 86)}%` }} />
        ))}
      </div>
      <span className="jn-voice-time">{fmtTime(playing || t ? t : length)}</span>
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const audio = e.currentTarget;
          setDur(audio.duration);
          if (start !== undefined) {
            audio.currentTime = start;
            audio.parentElement.scrollIntoView({ block: 'nearest' });
          }
        }}
        onDurationChange={(e) => setDur(e.currentTarget.duration)}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setT(0);
        }}
      />
    </div>
  );
}

// The files a speaker asked for in a recording and what became of each, as the best voice tools show what they did
// (a quiet receipt under the words, never a dialog). A found file says where it came from, and another of the files
// found swaps in from its menu; two files with that name or a near match wait for a pick (amber: it needs you); a
// name found nowhere says so, with Choose File… to add it. × answers "none".
export const openRequests = (n) => (n?.fileRequests || []).filter((r) => r.status === 'choose' || r.status === 'missing');
// A screenshot is known by when it was taken (its file name is long and says the same).
const requestName = (r, now = Date.now()) => {
  const c = r.status === 'attached' && r.picked != null ? r.candidates[r.picked] : null;
  if (c && r.kind === 'screenshot') return `Screenshot, ${writtenWhen(c.mtime, now)}`;
  return c ? c.name : r.attached || r.said;
};

function FileRequests({ note, now }) {
  const picker = useRef(null);
  const forReq = useRef(null);
  const [busy, setBusy] = useState(null);
  const shown = (note.fileRequests || []).filter((r) => r.status !== 'dismissed');
  if (!shown.length) return null;
  const answer = async (r, body) => {
    setBusy(r.id);
    try {
      upsertNote(await api.answerFileRequest(note.id, r.id, body));
    } catch (e) {
      errorToast(e, 'Could not change the file');
    } finally {
      setBusy(null);
    }
  };
  const choose = (r) => {
    forReq.current = r;
    picker.current?.click();
  };
  const chosen = async (e) => {
    const file = e.target.files?.[0];
    const r = forReq.current;
    e.target.value = '';
    if (!file || !r) return;
    setBusy(r.id);
    try {
      const withFile = await uploadNoteFile(note.id, file, file.name);
      upsertNote(await api.answerFileRequest(note.id, r.id, { attachment: withFile.attachments.at(-1).name }));
    } catch (err) {
      errorToast(err, 'Could not add the file');
    } finally {
      setBusy(null);
    }
  };
  const menu = (e, r) => {
    const [x, y] = at(e);
    openContextMenu(x, y, [
      ...r.candidates.map((c, i) => ({
        label: r.kind === 'screenshot' ? `Screenshot, ${writtenWhen(c.mtime, now)}` : c.name,
        kbd: c.where,
        hint: `${c.name} · ${c.where} · ${writtenWhen(c.mtime, now)}`,
        checked: r.status === 'attached' && r.picked === i,
        run: () => answer(r, { pick: i }),
      })),
      { separator: true },
      { label: 'Choose File…', icon: 'file', run: () => choose(r) },
      { label: 'None', icon: 'close', run: () => answer(r, { dismiss: true }) },
    ]);
  };
  return (
    <div className="jn-asked" role="group" aria-label="Files asked for in the recording">
      <div className="jn-asked-head">
        <Icon name="mic" size={11} />
        Asked for in the recording
      </div>
      <ul className="jn-asked-list">
        {shown.map((r) => {
          const got = r.status === 'attached';
          const c = got && r.picked != null ? r.candidates[r.picked] : null;
          const file = got && note.attachments.find((f) => f.name === r.attached);
          const more = r.candidates.length - (c ? 1 : 0);
          return (
            <li key={r.id} className={cx('jn-asked-row', r.status)} aria-label={`${r.said}: ${got ? 'attached' : r.status === 'choose' ? 'pick a file' : 'not found'}`}>
              <span className="jn-asked-icon" aria-hidden="true">
                <Icon name={got ? 'check' : r.status === 'choose' ? 'search' : 'file'} size={12} />
              </span>
              <span className="jn-asked-what">
                {got && file ? (
                  <a className="jn-asked-name" href={noteFileUrl(note, file)} target="_blank" rel="noreferrer" title={c ? `${c.name} · you asked for “${r.said}”` : `You asked for “${r.said}”`}>
                    {requestName(r, now)}
                  </a>
                ) : (
                  <span className="jn-asked-name" title={`You asked for “${r.said}”`}>
                    {got ? requestName(r, now) : r.kind === 'screenshot' ? 'Screenshot' : r.said}
                  </span>
                )}
                <span className="jn-asked-where">
                  {got ? (c ? c.where : 'Added by you') : r.status === 'choose' ? `${r.candidates.length} found, pick one` : 'Not found'}
                </span>
              </span>
              {busy === r.id && <Spinner size={11} />}
              {got && more > 0 && (
                <button type="button" className="jn-asked-btn" onClick={(e) => menu(e, r)} title="Swap in another file found for it">
                  {more} more
                  <Icon name="chevronDown" size={10} />
                </button>
              )}
              {r.status === 'choose' && (
                <button type="button" className="jn-asked-btn needs" onClick={(e) => menu(e, r)}>
                  Pick
                  <Icon name="chevronDown" size={10} />
                </button>
              )}
              {r.status === 'missing' && (
                <button type="button" className="jn-asked-btn needs" onClick={() => choose(r)}>
                  Choose File…
                </button>
              )}
              <button type="button" className="jn-x" aria-label={got ? `Remove ${requestName(r)}` : `Dismiss ${r.said}`} title={got ? 'Remove the file' : 'Not needed'} onClick={() => answer(r, { dismiss: true })}>
                <Icon name="close" size={9} />
              </button>
            </li>
          );
        })}
      </ul>
      <input ref={picker} type="file" hidden onChange={chosen} />
    </div>
  );
}

// An idea's files in the split offer, before it becomes a note: what was found (grey) and what was not (amber).
function AskedChips({ requests }) {
  const list = (requests || []).filter((r) => r.status !== 'dismissed');
  if (!list.length) return null;
  return (
    <span className="jn-asked-chips">
      {list.map((r) => (
        <span key={r.id} className={cx('jn-asked-chip', r.status)} title={`You asked for “${r.said}”`}>
          <Icon name={r.status === 'attached' ? (r.kind === 'screenshot' ? 'image' : 'paperclip') : 'search'} size={10} />
          {r.status === 'attached' ? requestName(r) : `${r.kind === 'screenshot' ? 'Screenshot' : r.said}${r.status === 'missing' ? ' not found' : '?'}`}
        </span>
      ))}
    </span>
  );
}

// Several ideas in one recording: their headlines (editable) and times; Split makes a note of each (the first goes in
// this note when it was empty), Keep One Note leaves it whole.
function SplitOffer({ note, file, seek }) {
  const v = file.voice;
  const [rows, setRows] = useState(() => v.entries.map((e) => ({ id: e.id, title: e.title, on: !e.saved })));
  const [busy, setBusy] = useState(false);
  const chosen = rows.filter((r, i) => r.on && !v.entries[i].saved);
  const send = async (body, what) => {
    setBusy(true);
    try {
      upsertNote(await api.voiceTopics(note.id, { name: file.name, ...body }));
      if (what) toast({ title: what, timeout: 3000 });
    } catch (e) {
      errorToast(e, 'Could not change the recording');
    } finally {
      setBusy(false);
    }
  };
  const split = () => {
    const entries = v.entries
      .filter((e) => chosen.some((c) => c.id === e.id))
      .map((e) => ({ id: e.id, title: rows.find((r) => r.id === e.id).title.trim() || e.title, topic: e.topic, text: e.text, files: e.files || [] }));
    const fresh = entries.filter((e) => e.id !== note.id).length;
    send({ entries }, fresh ? `${fresh} new ${fresh === 1 ? 'note' : 'notes'} in ${placeParts(note, getState().spaces).full}` : null);
  };
  return (
    <div className="jn-split" role="group" aria-label="Ideas in this recording">
      <div className="jn-split-head">{v.entries.length} ideas in this recording</div>
      <ul className="jn-split-list">
        {rows.map((r, i) => {
          const e = v.entries[i];
          const from = v.passages?.[e.first];
          const to = v.passages?.[e.last];
          return (
            <li key={r.id} className={cx(e.saved && 'saved')}>
              <input
                type="checkbox"
                checked={e.saved || r.on}
                disabled={e.saved || busy}
                aria-label={`Make a note of idea ${i + 1}`}
                onChange={(ev) => setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, on: ev.target.checked } : x)))}
              />
              <input
                className="jn-split-title"
                value={r.title}
                disabled={e.saved || busy}
                aria-label={`Headline of idea ${i + 1}`}
                onChange={(ev) => setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, title: ev.target.value } : x)))}
              />
              <AskedChips requests={e.requests} />
              {e.id === note.id && <span className="jn-split-here">this note</span>}
              {e.saved && e.id !== note.id && (
                <button type="button" className="jn-link" onClick={() => openNoteSheet({ id: e.id })}>
                  Open
                </button>
              )}
              {from && to && (
                <button type="button" className="jn-split-time" title="Play this part" onClick={() => seek(from.start)}>
                  {voiceRange({ start: from.start, end: to.end })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="jn-split-actions">
        <button type="button" className="btn primary small" disabled={busy || !chosen.length} onClick={split}>
          Split into {chosen.length} {chosen.length === 1 ? 'Note' : 'Notes'}
        </button>
        <button type="button" className="btn small" disabled={busy} onClick={() => send({ keep: true })}>
          Keep One Note
        </button>
        {busy && <Spinner size={11} />}
      </div>
    </div>
  );
}

// A recording in a note: the player, what Real is doing with it (Stop), its transcript (folded, each passage plays from
// its time), Add Transcript to Note, and the offer to split it. A new one not saved yet is only the player.
function RecordingCard({ note, file, src, start, onRemove, onAddText, text }) {
  const v = note ? file.voice : null;
  const seekRef = useRef(null);
  const [open, setOpen] = useState(false);
  const working = WORKING.includes(v?.status);
  const passages = v?.passages || [];
  const transcript = passages.map((p) => p.text.trim()).join(' ');
  const inText = transcript && text.replace(/\s+/g, ' ').includes(transcript.slice(0, 60));
  const seek = (s) => seekRef.current?.(s);
  const transcribe = () => api.voiceTopics(note.id, { name: file.name }).then(upsertNote).catch((e) => errorToast(e, 'Could not transcribe the recording'));
  const stop = () => api.stopVoice(note.id, file.name).then(upsertNote).catch((e) => errorToast(e, 'Could not stop'));
  const original = file.excerpt && note?.recording ? getState().notes.find((n) => n.id === note.recording.noteId) : null;
  return (
    <div className={cx('jn-rec-card', working && 'working')} data-recording={file.name}>
      <div className="jn-rec-top">
        <VoiceTile src={src} name={file.name} start={start} seekRef={seekRef} />
        {onRemove && (
          <button type="button" className="jn-x" aria-label={`Remove ${file.name}`} title="Remove the recording" onClick={onRemove}>
            <Icon name="close" size={10} />
          </button>
        )}
      </div>
      {file.excerpt && note?.recording && (
        <div className="jn-rec-line muted">
          Part of a longer recording · {voiceRange(note.recording)}
          {original && (
            <button type="button" className="jn-link" onClick={() => openNoteSheet({ id: original.id, recording: note.recording })}>
              Open It
            </button>
          )}
        </div>
      )}
      {working && (
        <div className="jn-rec-line">
          <Spinner size={10} />
          <span>{recordingProgress(v)}</span>
          <button type="button" className="jn-link" onClick={stop} title="Stop transcribing; the recording stays">
            Stop
          </button>
        </div>
      )}
      {v?.status === 'stopped' && (
        <div className="jn-rec-line muted">
          Not transcribed.
          <button type="button" className="jn-link" onClick={transcribe}>
            Transcribe
          </button>
        </div>
      )}
      {v?.status === 'error' && (
        <div className="jn-rec-line error">
          <span>{v.error || 'Could not transcribe the recording.'}</span>
          <button type="button" className="jn-link" onClick={transcribe}>
            Try Again
          </button>
        </div>
      )}
      {note && !v && !file.excerpt && (
        <div className="jn-rec-line muted">
          <button type="button" className="jn-link" onClick={transcribe}>
            Transcribe
          </button>
        </div>
      )}
      {passages.length > 0 && (
        <div className="jn-rec-line">
          <button type="button" className="jn-disclose" aria-expanded={open} onClick={() => setOpen((x) => !x)}>
            <Icon name="chevronRight" size={11} />
            Transcript
          </button>
          <span className="jn-grow" />
          {!inText && onAddText && (
            <button type="button" className="jn-link" onClick={() => onAddText(transcript)}>
              Add Transcript to Note
            </button>
          )}
        </div>
      )}
      {open && (
        <div className="jn-transcript">
          {passages.map((p, i) => (
            <button type="button" key={i} className="jn-passage" onClick={() => seek(p.start)} title="Play from here">
              <span className="jn-ts">{fmtTime(p.start)}</span>
              <span>{p.text}</span>
            </button>
          ))}
        </div>
      )}
      {note && splitOffer(file) && <SplitOffer key={file.voice.key} note={note} file={file} seek={seek} />}
    </div>
  );
}

// ------------------------------------------------------------------ pieces

// Full-size pictures over everything; arrows and Esc.
export function ImageViewer({ viewer, onClose }) {
  const [i, setI] = useState(viewer.index);
  const list = viewer.images;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') setI((x) => Math.min(list.length - 1, x + 1));
      else if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [list.length, onClose]);
  const im = list[i];
  return (
    <div className="jn-viewer" onClick={onClose} role="dialog" aria-label={im.name}>
      <img src={im.src} alt={im.name} onClick={(e) => e.stopPropagation()} />
      <div className="jn-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <span>{im.name}</span>
        {list.length > 1 && (
          <span className="muted">
            {i + 1} of {list.length}
          </span>
        )}
        <button type="button" className="jn-viewer-close" onClick={onClose} aria-label="Close">
          <Icon name="close" size={14} />
        </button>
      </div>
    </div>
  );
}

export function useImageViewer() {
  const [viewer, setViewer] = useState(null);
  const open = (im, images) => setViewer({ images, index: Math.max(0, images.indexOf(im)) });
  const node = viewer ? <ImageViewer key={viewer.images[viewer.index]?.key} viewer={viewer} onClose={() => setViewer(null)} /> : null;
  return [open, node];
}

// A line of the place menu: a check column, the label (and a second line), › for a Space that opens its projects.
function MenuItem({ checked = false, place, onClick, children, sub = null, more = false, space }) {
  return (
    <button
      type="button"
      role={more ? 'menuitem' : 'menuitemradio'}
      aria-checked={more ? undefined : checked}
      aria-haspopup={more ? 'menu' : undefined}
      className={cx('jn-menu-item', checked && 'on')}
      data-place={place}
      data-space={space}
      tabIndex={-1}
      onClick={onClick}
    >
      <span className="jn-menu-check">{checked && <Icon name="check" size={13} strokeWidth={2} />}</span>
      <span className="jn-menu-label">
        <span className="jn-menu-main">{children}</span>
        {sub && <small>{sub}</small>}
      </span>
      {more && <Icon name="chevronRight" size={12} className="jn-menu-more" />}
    </button>
  );
}

// Where the note is: Space › project (or Auto) at the top of the note, and its menu under it: Auto and the Spaces; a
// Space opens its projects (Auto, General first, ‹ Spaces to go back). Arrow keys move, → opens a Space, ← goes back;
// a pick, a click outside, Esc or Tab close it.
// place: 'auto', { within } (Auto inside that Space) or { spaceId, projectId }; null: the note's own place.
function PlaceMenu({ place, note, onPick }) {
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const theme = useApp((s) => s.resolvedTheme);
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(null); // null: the Spaces; a Space id: its projects
  const wrap = useRef(null);
  const btn = useRef(null);
  const list = useRef(null);
  const cur = place ?? (note?.spaceId ? { spaceId: note.spaceId, projectId: note.projectId || null } : null);
  const auto = cur === 'auto';
  const sp = cur && !auto ? spaces.find((x) => x.id === (cur.within || cur.spaceId)) || null : null;
  const within = !!(sp && cur.within);
  const projectId = sp && !within ? cur.projectId || null : undefined;
  const shownSpaces = visibleSpaces({ spaces, settings: { showOther } }).filter((x) => x.id !== 'other');
  const accent = (id) => spaceAccent(spaces, id, theme);
  const hereLabel = within ? 'Auto' : projectId ? projectTitle(sp, projectId) : 'General';
  const placing = !place && note?.placing;

  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };
  const pick = (p) => {
    onPick(p);
    close();
  };
  useEffect(() => {
    if (!open) return;
    const away = (e) => !wrap.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const el = list.current.querySelector('.jn-menu-item.on') || list.current.querySelector('[role^="menuitem"]');
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [open, level]);

  const items = () => [...(list.current?.querySelectorAll('[role^="menuitem"]') || [])];
  const onKey = (e) => {
    if (!open) return;
    const all = items();
    const i = all.indexOf(document.activeElement);
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') all[(i + 1) % all.length]?.focus();
    else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length]?.focus();
    else if (e.key === 'Home') all[0]?.focus();
    else if (e.key === 'End') all.at(-1)?.focus();
    else if (e.key === 'ArrowRight' && document.activeElement?.dataset.space) setLevel(document.activeElement.dataset.space);
    else if (e.key === 'ArrowLeft' && level) setLevel(null);
    else if (e.key === 'Tab') return setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation(); // Esc closes the menu, not the note
  };
  const S = level ? spaces.find((x) => x.id === level) : null;
  const projects = S ? [...new Set([...(S.projects || []).map((p) => p.id), ...(sp?.id === S.id && projectId ? [projectId] : [])])] : [];
  const here = (id) => sp?.id === S?.id && !within && projectId === id;
  const how = !place && note?.placedBy === 'auto' ? `Placed by Real${note.reason ? `: ${note.reason}` : ''}` : '';

  return (
    <div ref={wrap} className="jn-place-menu" onKeyDown={onKey}>
      <button
        ref={btn}
        type="button"
        className={cx('jn-place-btn', auto && 'auto', !auto && !sp && 'unsorted', open && 'open')}
        style={sp ? { '--space': accent(sp.id) } : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Place: ${auto ? 'Auto' : sp ? `${sp.title}, ${hereLabel}` : 'Unsorted'}`}
        title={[auto ? 'Real picks the Space and project' : within ? `Real picks the project in ${sp.title}` : how, 'Click to move the note'].filter(Boolean).join('\n')}
        onClick={() => {
          if (open) return close();
          setLevel(sp?.id || null);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          setLevel(sp?.id || null);
          setOpen(true);
        }}
      >
        {placing ? <Spinner size={9} /> : auto ? <Icon name="sparkle" size={11} className="jn-place-btn-icon" /> : sp && <span className="jn-dot" />}
        <span className="jn-place-btn-text">
          {placing ? 'Placing…' : auto ? 'Auto' : !sp ? 'Unsorted' : (
            <>
              <span className="jn-place-btn-space">{sp.title}</span>
              <span className="jn-place-btn-sep">›</span>
              <span className={cx('jn-place-btn-here', within && 'auto')}>{hereLabel}</span>
            </>
          )}
        </span>
        <Icon name="chevronDown" size={10} className="jn-place-btn-chev" />
      </button>
      {open && (
        <div ref={list} className="jn-menu" role="menu" aria-label={S ? `Projects of ${S.title}` : 'Where the note goes'}>
          {S ? (
            <>
              <div className="jn-menu-head" style={{ '--space': accent(S.id) }}>
                <button type="button" className="jn-menu-back" tabIndex={-1} onClick={() => setLevel(null)} aria-label="Back to the Spaces">
                  <Icon name="back" size={12} /> Spaces
                </button>
                <span className="jn-menu-title">
                  <span className="jn-dot" />
                  {S.title}
                </span>
              </div>
              <div className="jn-menu-scroll">
                <MenuItem place="within" checked={within && sp.id === S.id} onClick={() => pick({ within: S.id })} sub="Real picks the project">
                  <Icon name="sparkle" size={12} className="jn-menu-auto" /> Auto
                </MenuItem>
                <MenuItem place="general" checked={here(null)} onClick={() => pick({ spaceId: S.id, projectId: null })} sub="Not about one project">
                  <Icon name="inbox" size={13} className="jn-menu-glyph" /> General
                </MenuItem>
                {projects.length > 0 && <div className="jn-menu-sep" role="separator" />}
                {projects.map((pid) => (
                  <MenuItem key={pid} place={`project:${pid}`} checked={here(pid)} onClick={() => pick({ spaceId: S.id, projectId: pid })}>
                    <Icon name="folder" size={13} className="jn-menu-glyph" /> {projectTitle(S, pid)}
                  </MenuItem>
                ))}
              </div>
            </>
          ) : (
            <div className="jn-menu-scroll">
              <MenuItem place="auto" checked={auto} onClick={() => pick('auto')} sub="Real picks the Space and project">
                <Icon name="sparkle" size={12} className="jn-menu-auto" /> Auto
              </MenuItem>
              <div className="jn-menu-sep" role="separator" />
              {shownSpaces.map((x) => (
                <MenuItem key={x.id} place={`space:${x.id}`} space={x.id} more checked={sp?.id === x.id} onClick={() => setLevel(x.id)} sub={sp?.id === x.id ? hereLabel : null}>
                  <span className="jn-dot" style={{ '--space': accent(x.id) }} />
                  {x.title}
                </MenuItem>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// A date and time of your own for Remind Me, in a row under the note's head (no dialog).
function DatePick({ value, onSet, onCancel }) {
  const local = (ms) => {
    const d = new Date(ms - new Date(ms).getTimezoneOffset() * 6e4);
    return d.toISOString().slice(0, 16);
  };
  const [v, setV] = useState(() => local(value || remindPresets().find((p) => p.label === 'Tomorrow').at));
  const ms = new Date(v).getTime();
  const ok = Number.isFinite(ms) && ms > Date.now();
  return (
    <form
      className="jn-datepick"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSet(ms);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }}
    >
      <Icon name="clock" size={13} />
      <input className="input" type="datetime-local" value={v} autoFocus aria-label="Remind me at" onChange={(e) => setV(e.target.value)} />
      <button type="submit" className="btn primary small" disabled={!ok}>
        Remind Me
      </button>
      <button type="button" className="btn small" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}

// ------------------------------------------------------------------ the note

// The open note: its head (‹ back, where it is, Remind Me, Attach, Record, ⋯), when it was written and its reminder,
// the chat it quotes, its title and text, then its attachments as cards: pictures, recordings (transcript, split),
// files and the files a recording mentions. Pictures and files come in by Attach, a drop or a paste. Back, Esc and
// ⌘↵ keep what you wrote (an empty new note is dropped); so does leaving it any other way.
export function NoteEditor({ note = null, sheet, onClose, mobile = false }) {
  const [title, setTitle] = useState(note?.title || '');
  const [text, setText] = useState(note?.text || '');
  const base = useRef({ title: note?.title || '', text: note?.text || '' }); // the words the server has
  const sent = useRef(null);
  const [place, setPlace] = useState(note ? null : sheet.place || 'auto'); // null: the note's own place
  // Files on their way into the note. Each is sent as it is added, as a board sends its pictures: a reload, a closed
  // window or Quit loses none. { key, file | path (a file on the Mac, dropped from Finder), name, kind, url?, saving?,
  // error?, refused? (too big: not sent again) }. Kept in refs: an upload goes on after the note is closed.
  const added = useRef([]);
  const removed = useRef({ names: [], keys: new Set() }); // attachments taken out: until the server has it too
  const urls = useRef(new Map()); // key → the picture as it was added, shown on once the note has it (no blink)
  const upload = useRef(null); // the one being sent: Discard Note cuts it short
  const [drawn, draw] = useReducer((n) => n + 1, 0);
  const [remindAt, setRemindAt] = useState(null); // a new note's reminder, set when it is saved
  const [picking, setPicking] = useState(!!sheet.remind);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [openImage, viewer] = useImageViewer();
  const root = useRef(null);
  const ta = useRef(null);
  const picker = useRef(null);
  const filePicker = useRef(null);
  const closing = useRef(false); // close once the recording being stopped is saved
  const gone = useRef(false); // the editor went away
  const deleting = useRef(false); // Delete… from this note's menu: a recording being made goes with it
  const finished = useRef(false); // saved (or dropped) on the way out: nothing to keep on unmount
  const now = useNow(30000);
  const source = note?.source || sheet.source || null;
  const sourceChat = useApp((s) => (source ? agentById(source.agentId, s)?.name || null : null));
  const workChat = useApp((s) => (note?.work ? agentById(note.work.agentId, s)?.name || null : null));
  const theme = useApp((s) => s.resolvedTheme);

  const fileItem = (file) => {
    const url = URL.createObjectURL(file);
    urls.current.set(fileKey(file), url);
    return { key: fileKey(file), file, name: file.name, kind: kindOfFile(file), url };
  };
  const add = (items) => {
    if (!items.length) return;
    added.current = [...added.current, ...items];
    draw();
    send('now');
  };
  const addFiles = (list) => add([...list].filter((f) => f && f.size > 0).map((f) => {
    const name = fileName(f);
    const item = fileItem(f.name === name ? f : new File([f], name, { type: f.type }));
    if (f.size > MAX_FILE) return { ...item, refused: true, error: 'The file is larger than 30 MB.' };
    keepFile(item.file, whereNow());
    return item;
  }));
  const addPaths = (list) => add(list.map((path) => ({ key: newKey(), path, kind: kindOfPath(path), name: baseName(path) })));
  // What the note is now, for a copy of a recording or a file on this device (takes.js).
  const whereNow = () => {
    const p = latest.current.payload();
    return { id: p.id || p.newId || null, fresh: !note, place: p.place || null, source: p.source || null, remindAt: p.remindAt || null };
  };
  const rec = useRecorder((file) => save({ recording: file, close: closing.current }), whereNow);

  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);
  // A new note: the cursor in its words. An open one takes the keyboard without a cursor (Esc closes it, Tab goes on).
  useEffect(() => {
    if (!note) ta.current?.focus();
    else if (!mobile) root.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  // Real.app: files dragged in from Finder arrive as paths (terminals.js dropPaths → 'orbit-paths' on this element).
  useEffect(() => {
    const el = root.current;
    const onPaths = (e) => addPaths(e.detail);
    el.addEventListener('orbit-paths', onPaths);
    addPaths((sheet.paths || []).splice(0)); // taken once: the same sheet shown again in another layout adds none
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, []);

  const hasWords = !!(title.trim() || text.trim());
  // What the server has from this editor: the note it opened, or the new note its first save made (made), the words
  // (base) and the place last sent. A place chosen as Auto (or Auto within a Space) is sent when the note is done: it
  // is placed by its whole words then, not by its first ones.
  const made = useRef(null);
  const [madeId, setMadeId] = useState(null);
  const setMade = (id) => {
    made.current = id;
    setMadeId(id);
  };
  const own = useApp((s) => (madeId ? s.notes.find((n) => n.id === madeId) || null : null));
  const shown = note || own; // what the server has of it: its attachments, and what it heard in them
  // A new note's id is chosen here, so what is saved for it twice (a copy on this device, an answer that got lost) is
  // one note. (Only a secure page can; elsewhere the server chooses.)
  const [newId] = useState(() => globalThis.crypto?.randomUUID?.());
  const sentPlace = useRef(note ? null : undefined);
  const fixedPlace = (pl) => (pl && pl !== 'auto' && !pl.within ? pl : undefined);
  // The server changes a note too (a recording's words fill an empty one): take what changed unless you changed it.
  useEffect(() => {
    if (!shown) return;
    // The old values are kept apart: React may run an updater later, after base has moved on.
    const b = base.current;
    const nt = shown.title || '';
    const was = { ...b };
    const echo = sent.current; // what this editor saved last, coming back: not a change (the server trims the title)
    if (nt !== was.title) {
      if (!echo || nt !== echo.title.trim()) setTitle((cur) => (cur === was.title ? nt : cur));
      b.title = nt;
    }
    if (shown.text !== was.text) {
      if (!echo || shown.text !== echo.text) setText((cur) => (cur === was.text ? shown.text : cur));
      b.text = shown.text;
    }
  }, [shown?.title, shown?.text]);

  // Asked when needed, not when drawn: a save that has just landed moved the refs.
  const known = () => !!(note || made.current);
  const stored = () => (known() ? getState().notes.find((n) => n.id === (note?.id || made.current)) || null : null);
  const isOut = (f) => removed.current.names.includes(f.name) || (!!f.key && removed.current.keys.has(f.key));
  const kept = () => (stored()?.attachments || []).filter((f) => !isOut(f));
  const takenOut = () => (stored()?.attachments || []).filter(isOut);
  const waiting = () => added.current.filter((i) => !stored()?.attachments.some((f) => f.key === i.key));
  const toSend = () => waiting().filter((i) => !i.refused);
  const isEmpty = () => !hasWords && !toSend().length && !kept().length && !source;
  // A new note saved as it was written, with nothing left in it: it goes, so no empty note stays behind.
  const hollow = () => !note && !!made.current && isEmpty();
  // Auto places a note by its words: one made for a file, before them, is placed when they are there.
  const unread = () => hasWords && !!place && !fixedPlace(place) && !!stored()?.placeLater;
  const placeToSend = () => (place !== sentPlace.current || (!note && unread()) ? place ?? undefined : undefined);
  const textDirty = () => title.trim() !== base.current.title.trim() || text !== base.current.text;
  const wordsDirty = () => (known() ? textDirty() || (!!fixedPlace(place) && place !== sentPlace.current) : hasWords);
  const filesDirty = () => toSend().length > 0 || takenOut().length > 0;
  const dirty = () => (known() ? wordsDirty() || placeToSend() !== undefined || filesDirty() || hollow() : !isEmpty());
  const payload = () => ({
    id: note?.id || made.current || undefined, newId: known() ? undefined : newId, title, text, place: placeToSend(),
    ...(!note && source ? { source } : {}), ...(!note && remindAt ? { remindAt } : {}),
  });
  const latest = useRef(null);
  latest.current = { dirty, wordsDirty, textDirty, filesDirty, isEmpty, hollow, stored, waiting, toSend, takenOut, payload, note, place, recording: rec.recording };

  // The files not in the note yet, one after another, then the attachments taken out of it. retry: also those the
  // server did not take before. → the first that did not get there ({ name, error }), else null
  const sendFiles = async (id, retry) => {
    const l = latest.current;
    let failed = null;
    for (const i of l.toSend()) {
      if (!added.current.includes(i)) continue; // taken out, or the note dropped, meanwhile
      if (i.error && !retry) {
        failed ||= i;
        continue;
      }
      Object.assign(i, { saving: true, error: null });
      draw();
      upload.current = new AbortController();
      try {
        await addNoteFile(id, i, upload.current.signal);
        added.current = added.current.filter((x) => x !== i);
      } catch (e) {
        if (l.waiting().includes(i)) {
          i.error = e.message;
          i.refused = !i.recording && [400, 413].includes(e.status); // a recording stays on this device
          if (i.refused && i.file) dropTake(i.file);
          failed ||= i;
        }
      }
      i.saving = false;
      draw();
    }
    for (const f of l.takenOut()) {
      try {
        await removeNoteFile(id, f.name);
        removed.current.names = removed.current.names.filter((x) => x !== f.name);
      } catch (e) {
        failed ||= { name: f.name, error: e.message };
      }
    }
    return failed;
  };
  // The note goes away for good (discarded, deleted): so do its files that are not in it.
  const dropFiles = () => {
    added.current.forEach((i) => i.file && dropTake(i.file));
    added.current = [];
    upload.current?.abort();
  };

  // Saves go one after another, each with what is written when its turn comes (the first may be making the note the
  // next ones change). 'now': the title and text as they are typed (and a place picked) and the files added or taken
  // out, nothing if all that is saved; 'leave': everything, unless saved (the editor goes away); 'done': everything
  // (Back, a recording, Add to). recording: goes with any of them. Its note was deleted on another device: it gets a
  // note of its own there. retry: the files the server did not take go again.
  const queue = useRef(Promise.resolve());
  const send = (mode, { keepalive = false, recording = null, retry = mode !== 'now' } = {}) => {
    const run = queue.current.then(async () => {
      const l = latest.current;
      if (mode !== 'done') {
        if (finished.current && !recording) return null; // saved or dropped on the way out
        if (!recording && !(mode === 'now' ? l.wordsDirty() || l.filesDirty() || l.hollow() : l.dirty())) return null;
        if (l.note && !l.stored()) { // deleted meanwhile
          dropFiles();
          const { spaceId, projectId } = l.note;
          return recording && saveNote({ place: spaceId ? { spaceId, projectId } : 'auto', files: [recording] }, { quiet: true });
        }
      }
      if (made.current && !l.stored()) { // the new note was deleted on another device: what is written since goes in anew
        if (mode === 'leave' && !recording && !l.wordsDirty() && !l.filesDirty()) return null;
        setMade(null);
        base.current = { title: '', text: '' };
        sentPlace.current = null;
      }
      if (recording && !added.current.some((i) => i.file === recording)) added.current = [...added.current, { ...fileItem(recording), recording: true }];
      if (l.hollow()) {
        if (!(await discardNote(made.current, { quiet: mode !== 'done' }))) return null;
        setMade(null);
        sentPlace.current = null;
        base.current = { title: '', text: '' };
        return { dropped: true };
      }
      const p = l.payload();
      const words = !!(p.title.trim() || p.text.trim());
      if (mode === 'now' && (p.id || words)) p.place = fixedPlace(p.place); // a new note without words: its place says where they will go
      let r = l.stored();
      if (!p.id || l.textDirty() || p.place !== undefined) {
        sent.current = { title: p.title, text: p.text };
        r = await saveNote(p, { writing: mode === 'now' && words, quiet: mode === 'now' || (mode === 'leave' && (!!recording || l.toSend().length > 0)), keepalive });
        if (!r) {
          if (!l.note && getState().notes.some((n) => n.id === newId)) setMade(newId); // made, not placed
          l.toSend().forEach((i) => (i.error ||= 'Real did not take the note.'));
          draw();
          return null;
        }
        if (!l.note) setMade(r.id);
        base.current = { title: r.title || '', text: r.text || '' };
        if (p.place !== undefined) sentPlace.current = l.place;
      }
      const failed = r && (await sendFiles(r.id, retry));
      if (failed && mode === 'done') errorToast(new Error(failed.error), `${failed.name} could not be saved`);
      return failed ? null : l.stored() || r;
    });
    queue.current = run.catch(() => null);
    return run;
  };
  // A file the server did not take (it restarts, the phone is out of reach) goes again by itself.
  const stuck = waiting().filter((i) => i.error && !i.saving);
  const again = stuck.some((i) => !i.refused);
  useEffect(() => {
    if (!again) return undefined;
    const t = setTimeout(() => send('now', { retry: true }), FILE_RETRY);
    return () => clearTimeout(t);
  }, [again, drawn]);
  // Leaving without Back (the pane closed, another note opened, the window made narrow): what you wrote is kept, and so
  // is a recording being made. It stopped without Done, so it says where it is.
  // → whether all of it is saved
  const leave = async (recording) => {
    const r = await send('leave', { recording });
    if (r) keepNoteDraft(null);
    const id = r?.id || made.current;
    if (id && !note && getState().noteSheet === sheet) openNoteSheet({ id }); // the same new note, shown again in another layout
    if (finished.current && !recording) return true; // Back, or dropped: what is not in it was said there
    const left = latest.current.waiting();
    const missing = recording && !r ? recording : null;
    if (missing || left.length) {
      const refused = left.length > 0 && left.every((i) => i.refused);
      toast({
        kind: 'warn',
        title: missing ? 'The recording is not saved yet' : `${left.length === 1 ? left[0].name : `${left.length} files`} ${left.length === 1 ? 'is' : 'are'} not in the note${refused ? '' : ' yet'}`,
        body: refused ? left[0].error : missing ? 'Real did not take it. It is kept on this device and saved at the next start.'
          : left.every((i) => i.path) ? 'Real did not answer. What you dropped is still where it was.' : 'Real did not answer. What is missing is kept on this device and saved at the next start.',
        timeout: 0,
        actions: refused ? [] : [{ label: 'Try Again', run: () => leave(missing) }],
      });
      return false;
    }
    if (recording) toast({ title: 'The recording stopped and was saved', body: r.title || r.text.slice(0, 80) || 'Its words come when it is transcribed.', timeout: 8000, actions: [{ label: 'Open', run: () => openNote(r.id) }] });
    return !latest.current.wordsDirty() || (!!note && !latest.current.stored()); // a note deleted meanwhile has nothing to save
  };
  useEffect(() => () => {
    gone.current = true;
    if (deleting.current) {
      rec.stop(true);
      dropFiles();
    }
    // Quit right after the note was closed waits for this save too.
    const left = rec.finish().then(leave);
    const off = onBeforeQuit(async () => {
      if (!(await left) && !(await leave())) throw new Error('The note could not be saved');
    });
    left.then((ok) => ok && off());
  }, []);
  // What is typed reaches the server as you write (a pause, and at least every 2 s), and at once as the page goes or
  // hides: Quit in Real.app tells the page nothing. It is also kept on this device as you type, for a server that does
  // not answer, and saved at the next start (state.js restoreNoteDraft).
  const keepDraft = () => {
    const l = latest.current;
    if (finished.current) return;
    if (!l.dirty() || l.isEmpty()) return keepNoteDraft(null);
    const p = l.payload();
    keepNoteDraft({ id: p.id || null, newId: p.newId || null, fresh: !l.note, title: p.title, text: p.text, place: p.place || null, source: p.source || null, remindAt: p.remindAt || null });
  };
  const since = useRef(0); // when the words began to differ from the saved ones
  const copied = useRef(0); // when they began to differ from the copy on this device
  useEffect(() => {
    const now = Date.now();
    if (!copied.current) copied.current = now;
    if (!since.current) since.current = now;
    const draft = setTimeout(() => {
      copied.current = 0;
      keepDraft();
    }, Math.max(0, Math.min(DRAFT_PAUSE, copied.current + DRAFT_EVERY - now)));
    const auto = setTimeout(() => {
      since.current = 0;
      send('now').then(() => keepDraft()); // saved: the copy goes; not saved (no answer): the copy stays up to date
    }, Math.max(0, Math.min(AUTOSAVE_PAUSE, since.current + AUTOSAVE_EVERY - now)));
    return () => {
      clearTimeout(draft);
      clearTimeout(auto);
    };
  }, [title, text, place]);
  useEffect(() => {
    const flush = () => {
      keepDraft();
      send('now', { keepalive: true }).then((r) => r && keepDraft());
    };
    const hidden = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', keepDraft);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', keepDraft);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  // Real quits (⌘Q, Quit in the menu bar or the tray): no pagehide comes, so the app asks first and waits up to 2 s,
  // shared with the boards (app.js onBeforeQuit). The words, a recording being made and the files still on their way are
  // saved; it resolves once the server has them. What does not make it stays on this device for the next start.
  useEffect(() => onBeforeQuit(async () => {
    keepDraft();
    const recording = await rec.finish();
    const r = await send('now', { recording, retry: true });
    const l = latest.current;
    if ((recording && !r) || l.wordsDirty() || l.filesDirty() || l.waiting().length) throw new Error('The note could not be saved');
    keepDraft();
  }), []);

  // recording: a take to add (saved with the note); close: the note is done.
  const save = async ({ close = false, recording = null } = {}) => {
    if (busy && !recording) return null;
    setBusy(true);
    await queue.current; // a save in flight first: it may be making the note, or sending a file
    const l = latest.current;
    if (!recording && !l.dirty()) {
      setBusy(false);
      finished.current = true;
      keepNoteDraft(null);
      if (close) onClose();
      return note || l.stored();
    }
    const r = await send('done', { recording });
    setBusy(false);
    closing.current = false;
    if (!r) return null; // the note stays open; a recording or a file that did not get there is in it, to save again
    finished.current = true;
    keepNoteDraft(null);
    if (gone.current) return r;
    if (close || r.dropped) onClose();
    else openNoteSheet({ id: r.id }); // the note as saved, with what the server does next (the transcript)
    return r;
  };
  // Add to <chat>: what is written is saved first, so the chat gets the note as it is. other: choose another chat.
  const addTo = async (a, other = false) => {
    const r = await save();
    if (!r) return;
    if (other) chooseChat(r, a);
    else addToChat(r, a);
  };
  const back = () => {
    if (rec.recording) {
      closing.current = true;
      rec.stop();
    } else save({ close: true });
  };
  // Cancel a recording: a short one at once, a long one after asking (as Superwhisper does). → whether it is gone
  const cancelRecording = async () => {
    if (rec.seconds >= 30 && !(await confirmDialog({ title: 'Discard this recording?', body: `${fmtTime(rec.seconds)} of recording will be lost.`, ok: 'Discard' }))) return false;
    rec.stop(true);
    return true;
  };
  const onKey = (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      back();
    } else if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      if (rec.recording) cancelRecording();
      else back();
    }
  };
  const onPaste = (e) => {
    const cd = e.clipboardData;
    const list = [...(cd?.files || [])];
    if (!list.length) return;
    if (!cd.getData('text/plain')) e.preventDefault();
    addFiles(list);
  };
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  // Take an attachment out: of the note at once, so a reload does not bring it back.
  const takeOut = (f) => {
    removed.current.names.push(f.name);
    draw();
    send('now');
  };
  const dropFile = (i) => {
    removed.current.keys.add(i.key); // on its way: out of the note when it is there
    added.current = added.current.filter((x) => x !== i);
    if (i.file) dropTake(i.file);
    draw();
    send('now');
  };

  const inNote = kept();
  const coming = waiting();
  const way = (i) => ({ key: i.key, name: i.name, saving: i.saving, error: i.error, remove: () => dropFile(i) });
  const images = [
    ...inNote.filter((f) => f.kind === 'image').map((f) => ({ key: f.key || `k:${f.name}`, src: urls.current.get(f.key) || noteFileUrl(shown, f), name: f.name, remove: () => takeOut(f) })),
    ...coming.filter((i) => i.kind === 'image' && i.url).map((i) => ({ ...way(i), src: i.url })),
  ];
  const recordings = [
    ...inNote.filter((f) => f.kind === 'audio').map((f) => ({ key: f.key || `k:${f.name}`, file: f, src: noteFileUrl(shown, f), remove: () => takeOut(f) })),
    ...coming.filter((i) => i.kind === 'audio' && i.url).map((i) => ({ ...way(i), file: { name: i.name }, src: i.url, local: true })),
  ];
  // A file the speaker asked for is listed with its request (where it came from, what else was found).
  const asked = new Set((shown?.fileRequests || []).filter((r) => r.status === 'attached').map((r) => r.attached));
  const others = [
    ...inNote.filter((f) => f.kind === 'file' && !asked.has(f.name)).map((f) => ({ key: f.key || `k:${f.name}`, name: f.name, href: noteFileUrl(shown, f), title: f.projectPath || f.name, remove: () => takeOut(f) })),
    ...coming.filter((i) => i.kind === 'file' || !i.url).map((i) => ({ ...way(i), title: i.path })),
  ];
  const suggested = shown?.suggestedFiles?.paths || [];
  const requests = (shown?.fileRequests || []).filter((r) => r.status !== 'dismissed').length;
  const hasAttachments = images.length + recordings.length + others.length + suggested.length + requests > 0;
  const keep = (e) => e.preventDefault(); // a button press keeps the cursor where it is

  const reminder = note ? note.remindAt || null : remindAt;
  const setReminder = (ms) => {
    setPicking(false);
    if (note) remindNote(note.id, ms);
    else setRemindAt(ms);
  };
  const attachMenu = (e) => {
    const [x, y] = at(e);
    openContextMenu(x, y, [
      { label: 'Picture…', run: () => picker.current?.click() },
      { label: 'File…', run: () => filePicker.current?.click() },
      { label: 'Voice Recording', run: rec.start, disabled: rec.recording },
      { separator: true },
      { label: 'Or drop files here, or paste them', disabled: true },
    ]);
  };
  const moreMenu = (e) => {
    const [x, y] = at(e);
    const sel = ta.current && ta.current.selectionEnd > ta.current.selectionStart ? ta.current.value.slice(ta.current.selectionStart, ta.current.selectionEnd).trim() : null;
    if (!note) {
      const discard = async () => {
        if (rec.recording && !(await cancelRecording())) return;
        finished.current = true;
        keepNoteDraft(null);
        dropFiles();
        const dropped = queue.current.then(() => made.current && discardNote(made.current)); // it was saved as it was written
        const off = onBeforeQuit(() => dropped);
        dropped.finally(off);
        onClose();
      };
      openContextMenu(x, y, [{ label: 'Discard Note', run: discard }]);
      return;
    }
    const remove = async () => {
      deleting.current = true;
      deleting.current = await deleteNote(note.id);
    };
    openContextMenu(x, y, noteMenuItems(note, sel || null, { open: false, remove }).filter((i) => !/^(Remind Me|Change Reminder|Mark Done|Remind Me Later)/.test(i.label || '')));
  };
  const due = note && isDue(note, now);
  const spaces = getState().spaces;
  const sourceSpace = sourceChat && note?.spaceId ? spaceAccent(spaces, note.spaceId, theme) : null;

  return (
    <div
      ref={root}
      tabIndex={-1}
      data-path-drop=""
      className={cx('jn-editor', over && 'over')}
      onKeyDown={onKey}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        if (!over) setOver(true);
      }}
      onDragLeave={(e) => !root.current.contains(e.relatedTarget) && setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!hasFiles(e) || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        addFiles(e.dataTransfer.files);
      }}
    >
      <header className={cx('jn-ed-head', mobile ? 'm-top' : 'pane-header')}>
        <button type="button" className={cx('jn-back', mobile ? 'm-back' : 'icon-btn')} aria-label="Back" title="Back (Esc): the note is kept" onClick={back}>
          <Icon name="back" size={mobile ? 20 : 15} />
        </button>
        <PlaceMenu place={place} note={note} onPick={setPlace} />
        <span className="jn-grow" />
        {busy && <Spinner size={11} />}
        <button
          type="button"
          className={cx('icon-btn', reminder && 'on', due && 'due')}
          aria-label="Remind Me"
          title={reminder ? `Remind me ${whenLabel(reminder, now)}` : 'Remind Me: the note comes back in Needs you'}
          onClick={(e) => {
            const [x, y] = at(e);
            remindMenu(x, y, { current: reminder, set: setReminder, pick: () => setPicking(true) });
          }}
        >
          <Icon name="clock" size={mobile ? 18 : 15} />
        </button>
        <button type="button" className="icon-btn" aria-label="Attach" title="Attach a picture, a file or a recording" onMouseDown={keep} onClick={attachMenu}>
          <Icon name="paperclip" size={mobile ? 18 : 15} />
        </button>
        <button
          type="button"
          className={cx('icon-btn', rec.recording && 'on', !rec.available && 'off')}
          aria-label="Record Voice"
          title={rec.available ? 'Record Voice: Real transcribes it into the note' : RECORD_HINT}
          onMouseDown={keep}
          onClick={rec.start}
          disabled={rec.recording}
        >
          <Icon name="mic" size={mobile ? 18 : 15} />
        </button>
        <button type="button" className="icon-btn" aria-label="More" title="More" onClick={moreMenu}>
          <Icon name="more" size={mobile ? 18 : 15} />
        </button>
      </header>
      <div className="jn-ed-body" onClick={(e) => e.target === e.currentTarget && ta.current?.focus()}>
        <div className="jn-ed-meta">
          <span className="jn-ed-date">{note ? `${dayLabel(note.createdAt, now)}, ${timeOf(note.createdAt)}` : 'New note'}</span>
          <span className="jn-grow" />
          {reminder && !due && (
            <span className="jn-remind-chip">
              <button
                type="button"
                className="jn-remind-chip-when"
                title="Change the reminder"
                onClick={(e) => {
                  const [x, y] = at(e);
                  remindMenu(x, y, { current: reminder, set: setReminder, pick: () => setPicking(true) });
                }}
              >
                <Icon name="clock" size={11} />
                {whenLabel(reminder, now)}
              </button>
              <button type="button" className="jn-remind-chip-x" aria-label="Remove the reminder" title="Remove the reminder" onClick={() => setReminder(null)}>
                <Icon name="close" size={9} />
              </button>
            </span>
          )}
        </div>
        {due && (
          <div className="jn-due" role="status">
            <Icon name="clock" size={13} />
            <span className="jn-due-text">Reminder · {whenLabel(note.remindAt, now)}</span>
            <span className="jn-grow" />
            <button
              type="button"
              className="btn small"
              onClick={(e) => {
                const [x, y] = at(e);
                remindMenu(x, y, { set: setReminder, pick: () => setPicking(true), title: 'Remind Me Again' });
              }}
            >
              Later
            </button>
            <button type="button" className="btn primary small" onClick={() => setReminder(null)} title="Take it out of Needs you">
              Done
            </button>
          </div>
        )}
        {picking && <DatePick value={reminder} onSet={setReminder} onCancel={() => setPicking(false)} />}
        {source && (
          <blockquote className="jn-quote" style={sourceSpace ? { '--space': sourceSpace } : undefined}>
            <div className="jn-quote-text">{source.quote}</div>
            <footer className="jn-quote-from">
              <Icon name="quote" size={11} />
              <span>
                {source.role === 'assistant' ? 'Reply in ' : source.role === 'user' ? 'You in ' : 'From '}
                {sourceChat || 'a chat'}
              </span>
              {note && (
                <button type="button" className="jn-link" onClick={() => openSourceChat(note)}>
                  Open Chat
                </button>
              )}
            </footer>
          </blockquote>
        )}
        {note?.work && (
          <div className="jn-work">
            <Icon name="chat" size={12} />
            <span>
              Added to {workChat || 'a chat'} · {relTime(note.work.at || note.work.sentAt || note.updatedAt, now)}
            </span>
            <button type="button" className="jn-link" onClick={() => openWorkChat(note)}>
              Open Chat
            </button>
          </div>
        )}
        <input
          className="jn-title-input"
          value={title}
          maxLength={500}
          placeholder="Title"
          aria-label="Title"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.isComposing && !e.metaKey && !e.ctrlKey && (e.preventDefault(), ta.current?.focus())}
          onPaste={onPaste}
        />
        <textarea
          ref={ta}
          className="jn-text"
          value={text}
          rows={3}
          placeholder={source ? 'Why keep this? (optional)' : 'Write, or record your voice…'}
          aria-label={note ? 'Note text' : 'New note'}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
        />
        {hasAttachments && (
          <section className="jn-atts" aria-label="Attachments">
            {images.length > 0 && (
              <div className="jn-att-images">
                {images.map((im) => (
                  <div key={im.key} className={cx('jn-att-img', im.error && 'failed')}>
                    <button type="button" className="jn-att-img-open" onClick={() => openImage(im, images)} aria-label={`Open ${im.name}`}>
                      <img src={im.src} alt={im.name} draggable={false} />
                    </button>
                    {im.saving && <Saving />}
                    <button type="button" className="jn-x" aria-label={`Remove ${im.name}`} onClick={im.remove}>
                      <Icon name="close" size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {recordings.map((r) => (
              <RecordingCard
                key={r.key}
                note={r.local ? null : shown}
                file={r.file}
                src={r.src}
                text={text}
                start={sheet.recording?.name === r.file.name ? sheet.recording.start : undefined}
                onRemove={r.remove}
                onAddText={(words) => setText((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n\n${words}` : words))}
              />
            ))}
            {requests > 0 && <FileRequests note={shown} now={Date.now()} />}
            {(others.length > 0 || suggested.length > 0) && (
              <div className="jn-att-files">
                {others.map((f) => (
                  <span key={f.key} className={cx('jn-file', f.error && 'failed')} title={f.title || f.name}>
                    {f.saving ? <Saving /> : <Icon name="file" size={12} />}
                    {f.href ? (
                      <a className="jn-file-name" href={f.href} target="_blank" rel="noreferrer">
                        {f.name}
                      </a>
                    ) : (
                      <span className="jn-file-name">{f.name}</span>
                    )}
                    <button type="button" className="jn-x" aria-label={`Remove ${f.name}`} onClick={f.remove}>
                      <Icon name="close" size={9} />
                    </button>
                  </span>
                ))}
                {suggested.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="jn-file suggested"
                    title={`Mentioned in the recording: attach ${p} from the project`}
                    onClick={() => api.attachSuggested(shown.id, p).then(upsertNote).catch((e) => errorToast(e, 'Could not attach the file'))}
                  >
                    <Icon name="plus" size={11} />
                    <span className="jn-file-name">{baseName(p)}</span>
                  </button>
                ))}
              </div>
            )}
            {stuck.length > 0 && (
              <div className="jn-att-stuck" role="alert">
                <span>
                  {stuck.length === 1 ? `${stuck[0].name} is` : `${stuck.length} files are`} not in the note{again ? ' yet' : ''}. {again ? 'Real tries again by itself.' : stuck[0].error}
                </span>
                {again && (
                  <button type="button" className="jn-link" onClick={() => send('now', { retry: true })}>
                    Try Again
                  </button>
                )}
              </div>
            )}
          </section>
        )}
      </div>
      {!mobile && !rec.recording && !isEmpty() && <AddToChatBar onAdd={addTo} />}
      {rec.recording && <RecorderBar rec={rec} onCancel={cancelRecording} onDone={() => rec.stop()} />}
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
          ta.current?.focus(); // back to the words after the file dialog (Esc closes the note again)
        }}
      />
      <input
        ref={filePicker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
          ta.current?.focus(); // back to the words after the file dialog (Esc closes the note again)
        }}
      />
      {over && <div className="jn-drop-hint">Drop to attach to this note</div>}
      {viewer}
    </div>
  );
}

// A file still on its way to the server; a quick one never shows it (styles.css).
const Saving = () => (
  <span className="jn-saving" title="Saving in the note…">
    <Spinner size={11} />
  </span>
);

// The open note over the list (the whole screen on the phone).
export function NoteSheet({ inPanel = false }) {
  const sheet = useApp((s) => s.noteSheet);
  const mobile = useApp((s) => s.isMobile);
  const note = useApp((s) => (s.noteSheet?.id ? s.notes.find((n) => n.id === s.noteSheet.id) || null : null));
  const gone = !!sheet?.id && !note;
  useEffect(() => {
    if (gone) closeNoteSheet(); // deleted on another device
  }, [gone]);
  // Closed from the keyboard, the keyboard goes back to the note in the list (else the list's first note).
  const shown = useRef(null);
  useEffect(() => {
    if (sheet) shown.current = sheet.id || '';
    else if (shown.current != null && inPanel) {
      const id = shown.current;
      shown.current = null;
      const a = document.activeElement;
      if (a && a !== document.body && a.isConnected) return;
      const pane = document.querySelector('.journal-panel');
      (pane?.querySelector(`.jn-entry[data-note="${CSS.escape(id)}"]`) || pane?.querySelector('.jn-entry[tabindex]'))?.focus({ preventScroll: true, focusVisible: true });
    }
  }, [sheet]);
  if (!sheet || gone) return null;
  return (
    <div className={cx('jn-sheet', inPanel && 'in-panel')} role="dialog" aria-label={note ? 'Note' : 'New note'}>
      <NoteEditor key={sheet.nonce} note={note} sheet={sheet} onClose={closeNoteSheet} mobile={mobile && !inPanel} />
    </div>
  );
}

// The open note's main action (the IDE): Add to <the chat in focus>, its message gets the note and nothing is sent;
// the arrow picks another chat. No chat in focus: Add to Chat… picks one.
function AddToChatBar({ onAdd }) {
  const a = useApp((s) => chatInFocus(s));
  return (
    <div className="jn-add-bar">
      <button
        type="button"
        className="jn-add-main"
        title={a ? `Attach the note to ${a.name}'s message; nothing is sent` : 'Choose the chat whose message gets the note'}
        onClick={() => onAdd(a)}
      >
        <Icon name="chatAdd" size={14} />
        <span className="jn-add-label">
          {a ? (
            <>
              Add to <b>{a.name}</b>
            </>
          ) : (
            'Add to Chat…'
          )}
        </span>
      </button>
      {a && (
        <button type="button" className="jn-add-more" aria-label="Add to Another Chat…" title="Add to Another Chat…" onClick={() => onAdd(a, true)}>
          <Icon name="chevronDown" size={12} />
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the list

// Where the user is: the chat in focus (on the phone, the chat or Space AJournal was opened from).
function hereOf(s) {
  if (s.isMobile) {
    const m = s.mobile;
    const agent = m.journalFrom === 'agent' && m.agentId ? agentById(m.agentId, s) : null;
    return { agent, spaceId: agent ? agent.spaceId : m.journalFrom === 'space' ? m.spaceId : null };
  }
  return { agent: activeAgent(s), spaceId: s.selectedSpaceId || null };
}
const hereKey = (s) => {
  const h = hereOf(s);
  return h.agent && h.agent.spaceId !== 'other' ? `${h.agent.spaceId}\u0000${h.agent.projectId || ''}` : h.spaceId || '';
};

// The notes a list shows. at (state.journalAt): null = where you are: the chat's project (its notes and its Space's
// General, as the chat sees them), else every note; { kind: 'all' }; { kind: 'unsorted' }; { kind: 'space', id,
// project } (project '*' the whole Space, null its General). place: where a new note from this list goes.
export function scopeOf(at, s) {
  let here = false;
  if (!at) {
    const { agent, spaceId } = hereOf(s);
    if (agent && agent.spaceId !== 'other' && s.spaces.some((x) => x.id === agent.spaceId)) {
      at = { kind: 'space', id: agent.spaceId, project: agent.projectId || null };
      here = true;
    } else if (s.isMobile && spaceId && spaceId !== 'other' && s.spaces.some((x) => x.id === spaceId)) {
      at = { kind: 'space', id: spaceId, project: '*' }; // the phone's Space screen
      here = true;
    } else at = { kind: 'all' };
  }
  if (at.kind === 'space') {
    const sp = s.spaces.find((x) => x.id === at.id);
    if (!sp) return scopeOf({ kind: 'all' }, s);
    const mine = s.notes.filter((n) => n.spaceId === sp.id);
    if (at.project === '*' || at.project === undefined) return { at, here, sp, label: sp.title, notes: mine, place: { within: sp.id } };
    const project = at.project || null;
    const notes = here && project ? mine.filter((n) => !n.projectId || n.projectId === project) : mine.filter((n) => (n.projectId || null) === project);
    return { at, here, sp, label: project ? projectTitle(sp, project) : 'General', sub: sp.title, notes, place: { spaceId: sp.id, projectId: project } };
  }
  if (at.kind === 'unsorted') return { at, here, sp: null, label: 'Unsorted', notes: s.notes.filter((n) => !n.spaceId && !n.placing), place: 'auto' };
  return { at: { kind: 'all' }, here, sp: null, label: 'All Notes', notes: s.notes, place: defaultNotePlace(s) };
}

// The lists to pick from, as a menu: All Notes, the chat's project, each Space and its projects with notes, Unsorted.
function scopeMenu(e, scope) {
  const s = getState();
  const r = e.currentTarget.getBoundingClientRect();
  const count = (list) => String(list.length);
  const same = (x) => JSON.stringify(x) === JSON.stringify(scope.at) && !scope.here;
  const { agent } = hereOf(s);
  const items = [{ label: 'All Notes', kbd: count(s.notes), checked: same({ kind: 'all' }), run: () => setJournalAt({ kind: 'all' }) }];
  if (agent && agent.spaceId !== 'other' && s.spaces.some((x) => x.id === agent.spaceId)) {
    const h = scopeOf(null, s);
    items.push({ label: `${h.label} · This Chat`, kbd: count(h.notes), checked: scope.here, run: () => setJournalAt(null) });
  }
  for (const sp of visibleSpaces(s).filter((x) => x.id !== 'other')) {
    const mine = s.notes.filter((n) => n.spaceId === sp.id);
    items.push({ separator: true });
    items.push({ label: sp.title, kbd: count(mine), checked: same({ kind: 'space', id: sp.id, project: '*' }), run: () => setJournalAt({ kind: 'space', id: sp.id, project: '*' }) });
    const general = mine.filter((n) => !n.projectId);
    if (general.length) items.push({ label: `${sp.title} › General`, kbd: count(general), checked: same({ kind: 'space', id: sp.id, project: null }), run: () => setJournalAt({ kind: 'space', id: sp.id, project: null }) });
    const projects = [...new Set(mine.map((n) => n.projectId).filter(Boolean))].map((id) => ({ id, title: projectTitle(sp, id) })).sort((x, y) => x.title.localeCompare(y.title));
    for (const p of projects) {
      const list = mine.filter((n) => n.projectId === p.id);
      items.push({ label: `${sp.title} › ${p.title}`, kbd: count(list), checked: same({ kind: 'space', id: sp.id, project: p.id }), run: () => setJournalAt({ kind: 'space', id: sp.id, project: p.id }) });
    }
  }
  const unsorted = s.notes.filter((n) => !n.spaceId && !n.placing);
  if (unsorted.length) items.push({ separator: true }, { label: 'Unsorted', kbd: count(unsorted), checked: same({ kind: 'unsorted' }), run: () => setJournalAt({ kind: 'unsorted' }) });
  openContextMenu(r.left, r.bottom + 2, items);
}

// The segments, around the chat in focus: its project, its Space, everything. No chat: the Space you are in, everything.
function scopeChoices(s, scope) {
  const { agent, spaceId } = hereOf(s);
  const inChat = agent && agent.spaceId !== 'other';
  const hereSp = s.spaces.find((x) => x.id === (inChat ? agent.spaceId : spaceId) && x.id !== 'other') || null;
  const is = (at) => !scope.here && JSON.stringify(at) === JSON.stringify(scope.at);
  const main = [];
  if (inChat && hereSp) {
    main.push({ key: 'here', label: agent.projectId ? projectTitle(hereSp, agent.projectId) : 'General', sp: hereSp, on: scope.here, run: () => setJournalAt(null) });
  }
  if (hereSp) {
    main.push({ key: 'space', label: hereSp.title, sp: hereSp, on: is({ kind: 'space', id: hereSp.id, project: '*' }), run: () => setJournalAt({ kind: 'space', id: hereSp.id, project: '*' }) });
  }
  // No chat in focus: where you are is every note.
  main.push({ key: 'all', label: 'All', on: is({ kind: 'all' }) || (scope.here && !inChat), run: () => setJournalAt({ kind: 'all' }) });
  return main;
}

// Which notes (the IDE): segments for the chat's project, its Space and everything; another Space or Unsorted (a
// project's head, the search) shows as a line under them with the way back.
function ScopeBar({ scope }) {
  const s = getState();
  const theme = s.resolvedTheme;
  const accent = (sp) => (sp ? { '--space': spaceAccent(s.spaces, sp.id, theme) } : undefined);
  const main = scopeChoices(s, scope);
  const other = !main.some((c) => c.on);
  return (
    <div className="jn-seg-wrap">
      <div className="jn-seg" role="tablist" aria-label="Which notes">
        {main.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={c.on} className={cx('jn-seg-btn', c.on && 'on')} style={accent(c.sp)} onClick={c.run} title={c.key === 'here' ? "This chat's project" : undefined}>
            {c.key === 'here' && <span className="jn-dot" />}
            <span className="jn-seg-label">{c.label}</span>
          </button>
        ))}
      </div>
      {other && (
        <div className="jn-crumb" style={accent(scope.sp)}>
          <button type="button" className="jn-crumb-back" onClick={() => setJournalAt({ kind: 'all' })}>
            <Icon name="back" size={11} /> All
          </button>
          {scope.sp && <span className="jn-dot" />}
          <span className="jn-crumb-label">{scope.sub ? `${scope.sub} › ${scope.label}` : scope.label}</span>
        </div>
      )}
    </div>
  );
}

// The notes by place, in an order that never depends on the chat in focus: Spaces in the activity bar's order (then
// a Space it does not show), Unsorted last; in a Space its projects by name, General last.
function byPlace(notes, s) {
  const order = new Map(s.spaces.map((sp, i) => [sp.id, i]));
  const spaces = new Map();
  for (const n of notes) {
    const sid = n.spaceId || '';
    if (!spaces.has(sid)) {
      const sp = sid ? s.spaces.find((x) => x.id === sid) || null : null;
      spaces.set(sid, { key: sid || 'unsorted', spaceId: sid || null, title: sp ? sp.title : sid || 'Unsorted', sp, notes: [], projects: new Map() });
    }
    const g = spaces.get(sid);
    g.notes.push(n);
    const pid = (sid && n.projectId) || '';
    if (!g.projects.has(pid)) {
      g.projects.set(pid, { key: `${sid}/${pid}`, spaceId: sid || null, projectId: pid || null, name: !sid ? 'Unsorted' : pid ? projectTitle(g.sp, pid) : 'General', notes: [] });
    }
    g.projects.get(pid).notes.push(n);
  }
  const rank = (g) => (!g.spaceId ? 2e9 : order.get(g.spaceId) ?? 1e9);
  const byName = (x, y) => !x.projectId - !y.projectId || x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' });
  return [...spaces.values()]
    .sort((x, y) => rank(x) - rank(y) || x.title.localeCompare(y.title))
    .map((g) => ({ ...g, projects: [...g.projects.values()].sort(byName) }));
}

// A group's head (a Space, or a project): a band of its own that stays on top while its notes scroll. The chevron
// folds the group, remembered on this device as the sidebar's folds are; the name shows only that Space or project.
function GroupHead({ space = false, name, count, folded, onFold, onOpen, title }) {
  return (
    <h3 className={cx('jn-proj-head', space && 'jn-space-head')}>
      <button type="button" className="jn-proj-chev" aria-expanded={!folded} aria-label={`${folded ? 'Expand' : 'Collapse'} ${name}`} onClick={onFold}>
        <Icon name={folded ? 'chevronRight' : 'chevronDown'} size={12} />
      </button>
      <button type="button" className="jn-proj-head-btn" title={title} onClick={onOpen}>
        {space && <span className="jn-dot" />}
        <span className={space ? 'jn-space-name' : 'jn-proj-name'}>{name}</span>
      </button>
      <span className="jn-grow" />
      <span className="jn-group-count">{count}</span>
    </h3>
  );
}

// Notes by the day they were written, newest first.
function byDay(notes, now) {
  const out = [];
  for (const n of notes) {
    const key = startOfDay(n.createdAt);
    const last = out[out.length - 1];
    if (last && last.key === key) last.notes.push(n);
    else out.push({ key, label: dayLabel(n.createdAt, now), notes: [n] });
  }
  return out;
}

// When a note was written, short: the time today, Yesterday, a weekday this week, else the date.
function writtenWhen(ms, now) {
  const diff = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  const d = new Date(ms);
  if (diff === 0) return timeOf(ms);
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return d.toLocaleDateString('en-US', { weekday: 'short' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// A row's quick action (the IDE): Add to <the chat in focus>, or choose one.
function AddHover({ note }) {
  const a = useApp((s) => chatInFocus(s));
  return (
    <button
      type="button"
      className="jn-row-add"
      aria-label={a ? `Add to ${a.name}` : 'Add to Chat…'}
      title={a ? `Add to ${a.name}: the note goes into its message, nothing is sent` : 'Add to Chat…'}
      onClick={(e) => {
        e.stopPropagation();
        addToChat(note, a);
      }}
    >
      <Icon name="chatAdd" size={14} />
    </button>
  );
}

function PlaceText({ note }) {
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  if (note.placing) return <span className="jn-nr-place">Placing…</span>;
  const { sp, full } = placeParts(note, spaces);
  return (
    <span className="jn-nr-place" style={sp ? { '--space': spaceAccent(spaces, sp.id, theme) } : undefined} title={full}>
      {sp && <span className="jn-dot" />}
      {full}
    </span>
  );
}

// What a note holds, in small grey marks: its reminder, a recording (or what Real does with it), pictures, files, a quote.
// thumb: the row shows its first picture already, so no picture mark. marks: false when the row shows the icon marks on
// its title line (the IDE, like a paperclip next to a mail's date), so a quote alone does not take a line of its own.
function NoteMeta({ note, now, showPlace, time = true, thumb = false, marks = true }) {
  const audio = note.attachments.filter((f) => f.kind === 'audio');
  const working = audio.find((f) => WORKING.includes(f.voice?.status));
  const offer = audio.find(splitOffer);
  return (
    <div className="jn-nr-meta">
      {time && <span className="jn-nr-time">{timeOf(note.createdAt)}</span>}
      {note.remindAt && <ReminderTag note={note} now={now} />}
      {working && (
        <span className="jn-nr-mark">
          <Spinner size={9} /> Transcribing
        </span>
      )}
      {offer && <span className="jn-nr-mark offer">{offer.voice.entries.length} ideas</span>}
      {marks && <NoteMarks note={note} thumb={thumb} />}
      {showPlace && <PlaceText note={note} />}
    </div>
  );
}

// The icon marks: a recording, pictures, files, a quote, added to a chat.
function NoteMarks({ note, thumb = false }) {
  const audio = note.attachments.filter((f) => f.kind === 'audio');
  const images = note.attachments.filter((f) => f.kind === 'image').length;
  const files = note.attachments.filter((f) => f.kind === 'file').length;
  const busy = audio.some((f) => WORKING.includes(f.voice?.status) || splitOffer(f));
  const open = openRequests(note).length;
  return (
    <>
      {open > 0 && (
        <span className="jn-nr-mark needs" title={`${open} ${open === 1 ? 'file' : 'files'} asked for in the recording ${open === 1 ? 'needs' : 'need'} you: pick or add ${open === 1 ? 'it' : 'them'}`}>
          <Icon name="paperclip" size={11} />?
        </span>
      )}
      {!busy && audio.length > 0 && (
        <span className="jn-nr-mark" title={`${audio.length} recording${audio.length === 1 ? '' : 's'}`}>
          <Icon name="mic" size={11} />
          {audio.length > 1 ? audio.length : ''}
        </span>
      )}
      {images > 0 && !thumb && (
        <span className="jn-nr-mark" title={`${images} picture${images === 1 ? '' : 's'}`}>
          <Icon name="image" size={11} />
          {images > 1 ? images : ''}
        </span>
      )}
      {files > 0 && (
        <span className="jn-nr-mark" title={`${files} file${files === 1 ? '' : 's'}`}>
          <Icon name="paperclip" size={11} />
          {files > 1 ? files : ''}
        </span>
      )}
      {note.source && (
        <span className="jn-nr-mark" title="Quotes a chat">
          <Icon name="quote" size={11} />
        </span>
      )}
      {note.work && (
        <span className="jn-nr-mark" title="Added to a chat">
          <Icon name="chat" size={11} />
        </span>
      )}
    </>
  );
}

// One note in a list: rows (title, a line of its words, what it holds; a picture on the right) or cards.
function NoteItem({ note, now, showPlace, onTap = null, ide = false }) {
  const ref = useRef(null);
  // Real.app: files from Finder dropped on a note are added to it.
  useEffect(() => {
    const el = ref.current;
    if (!el || onTap) return;
    const onPaths = (e) => saveNote({ id: note.id, title: note.title, text: note.text, paths: e.detail });
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, [note.id, note.text, onTap]);
  const { title, preview } = summaryOf(note);
  const image = note.attachments.find((f) => f.kind === 'image');
  const audio = note.attachments.find((f) => f.kind === 'audio');
  const due = isDue(note, now);
  const menu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const sel = selectionIn(ref.current);
    openContextMenu(e.clientX, e.clientY, noteMenuItems(note, sel?.note.id === note.id ? sel.text : null));
  };
  const open = () => (onTap ? onTap(note) : !selectionIn(ref.current) && openNoteSheet({ id: note.id }));
  const props = {
    ref,
    'data-path-drop': onTap ? undefined : '',
    'data-note': note.id,
    role: 'listitem',
    tabIndex: 0,
    onClick: open,
    onContextMenu: onTap ? undefined : menu,
    onKeyDown: (e) => e.key === 'Enter' && e.target === e.currentTarget && open(),
  };
  const thumb = image && <img className="jn-nr-thumb" src={noteFileUrl(note, image)} alt="" loading="lazy" draggable={false} />;
  if (!ide) {
    return (
      <div {...props} className={cx('jn-entry jn-note-row', due && 'due', note.placing && 'placing')}>
        <div className="jn-nr-main">
          <div className="jn-nr-title">{title}</div>
          {preview && <div className="jn-nr-preview">{preview}</div>}
          <NoteMeta note={note} now={now} showPlace={showPlace} />
        </div>
        {thumb}
      </div>
    );
  }
  // The IDE: a note can be dragged into a chat (its terminal or its Chat view), and added to the chat in focus.
  Object.assign(props, {
    draggable: true,
    onDragStart: (e) => {
      e.dataTransfer.setData(NOTE_DND, note.id);
      e.dataTransfer.setData('text/plain', title);
      e.dataTransfer.effectAllowed = 'copy';
    },
  });
  const when = <span className="jn-nr-when">{writtenWhen(note.createdAt, now)}</span>;
  const cls = cx('jn-entry jn-note-row ide', due && 'due', note.placing && 'placing');
  return (
    <div {...props} className={cls}>
      <div className="jn-nr-main">
        <div className="jn-nr-line">
          <span className="jn-nr-title">{title}</span>
          <NoteMarks note={note} thumb={!!image} />
          {when}
        </div>
        {preview && <div className="jn-nr-preview">{preview}</div>}
        <NoteMeta note={note} now={now} showPlace={showPlace} time={false} marks={false} />
      </div>
      {thumb}
      <AddHover note={note} />
    </div>
  );
}

// The list: a head (AJournal, Search, New Note, Close; on the phone ‹ and the same), which notes (a menu), then the
// notes whose reminder has come, then the rest by day. Search looks in every note.
// ↑ and ↓ go from note to note, as in a list of VS Code.
function stepRows(e) {
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.metaKey || e.altKey || !e.target.matches?.('.jn-entry[tabindex]')) return;
  const rows = [...e.currentTarget.querySelectorAll('.jn-entry[tabindex]')];
  const next = rows[rows.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.focus({ focusVisible: true });
}

export function NotesList({ onClose = null, onBack = null, mobile = false }) {
  const at = useApp((s) => s.journalAt);
  useApp((s) => s.notes);
  useApp((s) => s.spaces);
  useApp(hereKey);
  const theme = useApp((s) => s.resolvedTheme);
  const loaded = useApp((s) => s.notesLoaded);
  const folded = useApp((s) => s.collapsed); // folded project groups, as in the sidebar
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const now = useNow(30000);
  const s = getState();
  const scope = scopeOf(at, s);
  const q = query.trim();
  const list = q ? s.notes.filter((n) => matchesNote(n, q)) : scope.notes;
  const due = q ? [] : list.filter((n) => isDue(n, now)).sort((x, y) => x.remindAt - y.remindAt);
  const days = byDay(q ? list : list.filter((n) => !isDue(n, now)), now);
  const ide = !mobile;
  const places = new Set(list.map((n) => `${n.spaceId}|${n.projectId}`)).size;
  const showPlace = ide ? !!q || places > 1 : !!q || !scope.sp || scope.here || scope.at.project === '*';
  const rest = q ? list : list.filter((n) => !isDue(n, now));
  // In the IDE, notes from more than one place are grouped: in All by Space, then project; else by project.
  const placed = ide && !q && new Set(rest.map((n) => `${n.spaceId}|${n.projectId}`)).size > 1 ? byPlace(rest, s) : null;
  const spaceLevel = placed && scope.at.kind === 'all';
  // In the IDE a group's notes sit inside a line, so it is plain which notes belong to which head.
  const inGroup = (rows) => (ide ? <div className="jn-group-notes">{rows}</div> : rows);
  const rows = (notes) => inGroup(notes.map((n) => <NoteItem key={n.id} note={n} now={now} showPlace={false} ide={ide} />));
  const projectGroup = (g) => {
    const key = `notes:p:${g.key}`;
    const only = g.spaceId ? { kind: 'space', id: g.spaceId, project: g.projectId } : { kind: 'unsorted' };
    const accent = g.spaceId ? spaceAccent(s.spaces, g.spaceId, theme) : null;
    return (
      <section key={g.key} className="jn-group jn-proj-group" aria-label={g.name} style={accent ? { '--space': accent } : undefined}>
        <GroupHead name={g.name} count={g.notes.length} folded={!!folded[key]} onFold={() => toggleCollapsed(key)} onOpen={() => setJournalAt(only)} title={`Only ${g.name}`} />
        {!folded[key] && rows(g.notes)}
      </section>
    );
  };
  // All: a Space's head (its colour, name and count), then its projects; Unsorted holds its notes directly.
  const spaceGroup = (g) => {
    const key = `notes:s:${g.key}`;
    const accent = g.spaceId ? spaceAccent(s.spaces, g.spaceId, theme) : null;
    const only = g.spaceId ? { kind: 'space', id: g.spaceId, project: '*' } : { kind: 'unsorted' };
    return (
      <section key={g.key} className={cx('jn-group jn-space-group', !g.spaceId && 'unsorted')} aria-label={g.title} style={accent ? { '--space': accent } : undefined}>
        <GroupHead space name={g.title} count={g.notes.length} folded={!!folded[key]} onFold={() => toggleCollapsed(key)} onOpen={() => setJournalAt(only)} title={`Only ${g.title}`} />
        {!folded[key] && (g.spaceId ? g.projects.map((p) => projectGroup(p)) : rows(g.notes))}
      </section>
    );
  };
  const newNote = () => openNoteSheet({ place: scope.place });
  const search = () => {
    setSearching((x) => !x);
    setQuery('');
  };
  const accent = scope.sp ? spaceAccent(s.spaces, scope.sp.id, theme) : null;
  return (
    <div className={cx('jn-list-view', ide && 'ide')}>
      {mobile ? (
        <header className="m-top jn-m-top">
          <button type="button" className="m-back" aria-label="Back" onClick={onBack}>
            <Icon name="back" size={20} />
          </button>
          <div className="m-title">
            <div className="m-title-main">AJournal</div>
          </div>
          <button type="button" className={cx('m-back', searching && 'on')} aria-label="Search" onClick={search}>
            <Icon name="search" size={18} />
          </button>
          <button type="button" className="m-back" aria-label="New Note" onClick={newNote}>
            <Icon name="pencil" size={18} />
          </button>
        </header>
      ) : (
        <div className="pane-header jn-head">
          <span className="pane-title">AJournal</span>
          <div className="pane-actions">
            <button type="button" className={cx('icon-btn', searching && 'on')} title="Search Notes" aria-label="Search Notes" onClick={search}>
              <Icon name="search" size={14} />
            </button>
            <button type="button" className="icon-btn" title="New Note" aria-label="New Note" onClick={newNote}>
              <Icon name="pencil" size={14} />
            </button>
            {onClose && (
              <button type="button" className="icon-btn" title={`Close${isMac ? ` (${MOD}J)` : ''}`} aria-label="Close" onClick={onClose}>
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      {searching ? (
        <div className="jn-search">
          <Icon name="search" size={13} />
          <input
            autoFocus
            value={query}
            placeholder="Search all notes"
            aria-label="Search all notes"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), search())}
            enterKeyHint="search"
          />
          <span className="jn-scope-count">{list.length}</span>
        </div>
      ) : ide ? (
        <ScopeBar scope={scope} />
      ) : (
        <div className="jn-scope-row">
          <button type="button" className="jn-scope" aria-haspopup="menu" title="Which notes to show" onClick={(e) => scopeMenu(e, scope)} style={accent ? { '--space': accent } : undefined}>
            {scope.sp && <span className="jn-dot" />}
            <span className="jn-scope-label">{scope.label}</span>
            {scope.sub && <span className="jn-scope-sub">{scope.sub}</span>}
            <Icon name="chevronDown" size={10} />
          </button>
          <span className="jn-grow" />
          <span className="jn-scope-count" title={`${list.length} note${list.length === 1 ? '' : 's'}`}>
            {list.length}
          </span>
        </div>
      )}
      <div className="jn-scroll" role="list" aria-label="Notes" onKeyDown={stepRows}>
        {due.length > 0 && (
          <section className="jn-group due" aria-label="Reminders">
            <h3 className="jn-group-head">
              {ide && <Icon name="clock" size={12} />}
              Reminders {ide && <span className="jn-grow" />}
              <span className="jn-group-count">{due.length}</span>
            </h3>
            {inGroup(
              due.map((n) => <NoteItem key={n.id} note={n} now={now} showPlace={showPlace} ide={ide} />),
            )}
          </section>
        )}
        {placed
          ? spaceLevel
            ? placed.map((g) => spaceGroup(g))
            : placed.flatMap((g) => g.projects).map((g) => projectGroup(g))
          : days.map((g) => (
              <section key={g.key} className="jn-group" aria-label={g.label}>
                <h3 className="jn-group-head">{g.label}</h3>
                {g.notes.map((n) => (
                  <NoteItem key={n.id} note={n} now={now} showPlace={showPlace} ide={ide} />
                ))}
              </section>
            ))}
        {!list.length && loaded && (
          <div className="jn-empty">
            {q ? (
              <div>No notes match.</div>
            ) : (
              <>
                <div className="jn-empty-title">No notes {scope.at.kind === 'all' ? 'yet' : `in ${scope.label}`}</div>
                <div>Write one, record your voice in it, or select words in a chat and press ⇧{MOD}J.</div>
                <div className="jn-empty-actions">
                  <button type="button" className="btn small" onClick={newNote}>
                    New Note
                  </button>
                  {scope.at.kind !== 'all' && s.notes.length > 0 && (
                    <button type="button" className="btn small" onClick={() => setJournalAt({ kind: 'all' })}>
                      All Notes
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// The Mac's pane: the list, the open note over it.
export function JournalPanel() {
  const ref = useRef(null);
  // A note dragged from the list into a chat (its terminal or its Chat view): Add to that chat.
  useEffect(() => {
    const onDrop = (e) => {
      const s = getState();
      const note = s.notes.find((n) => n.id === e.detail.noteId);
      const a = agentById(e.detail.agentId, s);
      if (note && a) addToChat(note, a);
    };
    window.addEventListener('orbit-note-drop', onDrop);
    return () => window.removeEventListener('orbit-note-drop', onDrop);
  }, []);
  // Real.app: files from Finder dropped on the pane (not on a note or the open one) start a new note with them.
  useEffect(() => {
    const el = ref.current;
    const onPaths = (e) => openNoteSheet({ place: scopeOf(getState().journalAt, getState()).place, paths: e.detail });
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, []);
  return (
    <aside
      ref={ref}
      className="journal-panel"
      aria-label="AJournal"
      data-path-drop=""
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || getState().noteSheet || e.defaultPrevented) return;
        e.preventDefault();
        toggleJournal(false);
      }}
    >
      <NotesList onClose={() => toggleJournal(false)} />
      <NoteSheet inPanel />
      <SelectionAttach />
    </aside>
  );
}

// The notes a chat can use: its project's and its Space's General (a note belongs to a project, never to one chat).
const notesOfChat = (notes, a) => notes.filter((n) => n.spaceId === a.spaceId && (!n.projectId || n.projectId === (a.projectId || null)));

// The activity bar's count: the notes the focused chat can use.
export function useChatNoteCount() {
  return useApp((s) => {
    const a = activeAgent(s);
    return a ? notesOfChat(s.notes, a).length : 0;
  });
}

// How many notes a chat can take in: its project's and its Space's General.
export function useNotesFor(agent) {
  return useApp((s) => (agent ? notesOfChat(s.notes, agent).length : 0));
}

// The chat composer's Notes (phone): the notes of this chat's project and of its Space's General; a tap puts one in
// the message.
export function ChatNotesSheet({ agent, onPick, onClose }) {
  const notes = useApp((s) => s.notes);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const now = useNow(30000);
  const here = useMemo(() => notesHere({ notes, agents, spaces }, { spaceId: agent.spaceId, agentId: agent.id }), [notes, agents, spaces, agent.spaceId, agent.id]);
  const space = spaces.find((x) => x.id === agent.spaceId);
  const groups = [
    [here.projectId && space ? projectTitle(space, here.projectId) : null, here.project],
    [space ? `${space.title} › General` : null, here.space],
  ].filter(([t, l]) => t && l.length);
  const total = groups.reduce((x, [, l]) => x + l.length, 0);
  return (
    <div className="jn-sheet jn-picker" role="dialog" aria-label="Notes">
      <header className="m-top">
        <button type="button" className="m-back" aria-label="Close" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
        <div className="m-title">
          <div className="m-title-main">Notes</div>
          <div className="m-title-sub">{agent.name}</div>
        </div>
        <button
          type="button"
          className="m-back"
          aria-label="New Note"
          onClick={() => {
            onClose();
            if (!getState().isMobile) toggleJournal(true); // the Mac's note opens over the AJournal pane
            openNoteSheet({ place: { spaceId: agent.spaceId, projectId: agent.projectId || null } });
          }}
        >
          <Icon name="pencil" size={18} />
        </button>
      </header>
      <div className="jn-scroll" role="list">
        {total > 0 && <div className="jn-picker-hint">Tap a note to add it to your message. Nothing is sent until you tap send.</div>}
        {groups.map(([title, list]) => (
          <section key={title} className="jn-group">
            <h3 className="jn-group-head">
              {title}
              <span className="jn-grow" />
              {list.length > 1 && (
                <button type="button" className="jn-link" onClick={() => onPick(list)}>
                  Add All
                </button>
              )}
            </h3>
            {list.map((n) => (
              <NoteItem key={n.id} note={n} now={now} onTap={() => onPick([n])} />
            ))}
          </section>
        ))}
        {!total && (
          <div className="jn-empty">
            <div className="jn-empty-title">No notes for {here.projectId && space ? projectTitle(space, here.projectId) : 'this chat'} yet</div>
            <div>Tap the pencil to write one here, or write it in AJournal: Real files it where it belongs.</div>
          </div>
        )}
      </div>
    </div>
  );
}
