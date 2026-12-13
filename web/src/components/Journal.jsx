// AJournal: short notes with pictures and voice, each in a Space and one of its projects (or its General), never in a
// single chat: every chat of the project can use them (lib/journal.js on the server). Laid out like Apple's Journal: a
// home with Insights and the list of journals (All Entries, each Space, Unsorted); a journal is its entries by
// month, as cards with their pictures and voice notes under the text.
// On the Mac it is a panel on the right (⌘J); on the phone a screen of its own (Mobile.jsx).
import { createPortal } from 'react-dom';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { VoiceTopics, recordingProgress, voiceRange } from './VoiceTopics.jsx';
import { EntryActions, journalAction } from './JournalActions.jsx';
import { isApp } from '../app.js';
import Icon from '../icons.jsx';
import {
  useApp, getState, toggleJournal, setJournalAt, notesHere, saveNote, moveNote, deleteNote, defaultNotePlace,
  openContextMenu, noteContext, upsertNote, toast, errorToast, activeAgent, openNoteSheet, closeNoteSheet, visibleSpaces, featureOn,
} from '../state.js';
import { api, uploadNoteFile, noteFileUrl } from '../api.js';
import { cx, MOD, isMac, projectTitle, spaceAccent, initials } from '../lib.js';
import { Spinner } from './common.jsx';
import { peekSession, jumpToAgent } from '../terminals.js';
import { noteItems, excerptItem } from '../attachments.js';

// ------------------------------------------------------------------ helpers

const DAY = 864e5;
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
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
export const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export function matchesNote(n, q) {
  if (!q) return true;
  const hay = `${n.title || ''}\n${n.text}\n${[n.topic, n.recording?.quote, ...n.attachments.flatMap((f) => [f.name, ...(f.voice?.passages || []).map((s) => s.text)])].join(' ')}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

const kindOfFile = (f) => (f.type?.startsWith('image/') ? 'image' : f.type?.startsWith('audio/') ? 'audio' : 'file');
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|heif|svg|avif)$/i;
const AUDIO_EXT = /\.(m4a|mp3|wav|aac|webm|ogg|caf)$/i;
const kindOfPath = (p) => (IMAGE_EXT.test(p) ? 'image' : AUDIO_EXT.test(p) ? 'audio' : 'file');
const baseName = (p) => p.split('/').pop();
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
function fileName(f) {
  if (f.name && f.name !== 'image.png' && f.name !== 'image.jpg') return f.name; // WebKit names clipboard images image.png
  const ext = (f.type || 'image/png').split('/')[1]?.replace('jpeg', 'jpg').replace(/\+.*$/, '') || 'png';
  return `${kindOfFile(f) === 'image' ? 'photo' : 'file'}-${stamp()}.${ext}`;
}

// parts: what a card shows (Space › project / General); full: the same, for the tooltip.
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
// a chat that is not on screen opens and gets them once it is ready.
export async function addNotesToChat(notes, part = null) {
  const a = activeAgent();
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
  if (composer) composer.dispatchEvent(new CustomEvent('orbit-attach', { detail: items }));
  else if (s && s.container && s.status === 'open') s.pasteAttachments(items);
  else jumpToAgent(a.id, '', items);
  const what = part ? 'Selection' : notes.length === 1 ? 'Note' : `${notes.length} notes`;
  toast({ title: `${what} attached to ${a.name}`, body: 'In the message, not sent: add your words or press Enter.', timeout: 3500 });
  return true;
}

// The words selected in one entry on screen, or in the text of the entry open in the sheet, with its note and where
// they are (null when the selection is elsewhere). In the sheet's text field, "where" is the pointer that made the
// selection, else the top of the field.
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

// Words selected in an entry: a small button over them attaches just those words to the chat in focus.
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

// ------------------------------------------------------------------ voice

const canRecord = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
export const RECORD_HINT = 'Recording needs a secure page: Real on this Mac, or remote access over HTTPS (Tailscale). Keyboard dictation works anywhere.';
const fmtTime = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

// Records a voice note; onDone gets a File (m4a in Safari, webm in Chrome).
export function useRecorder(onDone) {
  const [rec, setRec] = useState(null); // { started }
  const [, tick] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  const ref = useRef(null); // { mr, stream, discard }
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [rec]);
  useEffect(() => () => {
    if (ref.current) { ref.current.discard = true; ref.current.stream.getTracks().forEach((t) => t.stop()); }
  }, []);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const start = async () => {
    if (ref.current || pending.current) return;
    if (!canRecord()) return toast({ kind: 'warn', title: 'Recording is not available here', body: RECORD_HINT });
    pending.current = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = [];
      const cur = { mr, stream, discard: false };
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (ref.current === cur) ref.current = null;
        setRec(null);
        if (cur.discard || !chunks.length) return;
        const mime = (mr.mimeType || type || 'audio/webm').split(';')[0];
        const ext = mime.includes('mp4') || mime.includes('aac') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        done.current(new File(chunks, `voice-${stamp()}.${ext}`, { type: mime }));
      };
      mr.start(250);
      ref.current = cur;
      setRec({ started: Date.now() });
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      errorToast(e, e?.name === 'NotAllowedError' ? 'Microphone access was refused' : 'Could not start recording');
    } finally { pending.current = false; }
  };
  const stop = (discard = false) => {
    if (ref.current) {
      ref.current.discard = discard;
      if (ref.current.mr.state !== 'inactive') ref.current.mr.stop();
    }
  };
  return { recording: !!rec, seconds: rec ? (Date.now() - rec.started) / 1000 : 0, start, stop, available: canRecord() };
}

const DictationMount = createContext(null);
export function DictationDock() {
  const mount = useContext(DictationMount);
  return <div ref={mount} />;
}

export function JournalDictation({ children }) {
  const [dock, mount] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [captureId, setCaptureId] = useState(() => {
    try { return sessionStorage.getItem('journal.dictation'); } catch { return null; }
  });
  useEffect(() => {
    try {
      if (captureId) sessionStorage.setItem('journal.dictation', captureId);
      else sessionStorage.removeItem('journal.dictation');
    } catch { /* Storage can be disabled. */ }
  }, [captureId]);
  const draft = useRef(null);
  const voice = useApp((s) => s.notes.find((n) => n.id === captureId)?.attachments.find((f) => f.voice?.automatic));
  const [cancelling, setCancelling] = useState(false);
  async function cancelSaved(id) {
    setCancelling(true);
    try {
      await api.cancelDictation(id);
      draft.current = null;
      setCaptureId(null);
      toast({ title: 'Dictation cancelled' });
    } catch (e) {
      if (e.code === 'dictation_finished') { draft.current = null; setCaptureId(null); }
      errorToast(e, 'Could not cancel dictation');
    } finally { setCancelling(false); }
  }
  async function send() {
    const capture = draft.current;
    if (!capture?.file || capture.sending) return;
    if (capture.cancelled) return cancelSaved(capture.body.id);
    capture.sending = true;
    capture.transfer = new AbortController();
    setUploading(true);
    try {
      let n = await api.createNote(capture.body);
      if (!capture.cancelled && !n.attachments.some((f) => f.name === capture.file.name))
        n = await uploadNoteFile(n.id, capture.file, capture.file.name, capture.transfer.signal);
      if (!capture.cancelled) {
        // A processing event can precede the upload acknowledgement (which still says queued).
        const live = getState().notes.find((item) => item.id === n.id);
        const liveVoice = live?.attachments.find((f) => f.voice?.automatic)?.voice;
        if (!liveVoice || live.updatedAt < n.updatedAt) upsertNote(n);
        setCaptureId(n.id);
        draft.current = null;
      }
    } catch (e) { if (!capture.cancelled) errorToast(e, 'Could not upload the recording. Click Retry upload.'); }
    finally {
      if (capture.cancelled) await cancelSaved(capture.body.id);
      capture.sending = false;
      setUploading(false);
    }
  }
  const rec = useRecorder((file) => { if (draft.current) { draft.current.file = file; send(); } });
  const status = voice?.voice.status;
  const processing = ['queued', 'processing', 'publishing'].includes(status);
  useEffect(() => {
    if (status === 'ready') {
      const count = voice.voice.entries.length;
      const suggestions = voice.voice.entries.map((e) => getState().notes.find((n) => n.id === e.id)).filter((n) => n?.suggestedFiles?.paths.length);
      toast({ title: count === 1 ? '1 Journal entry created' : count + ' Journal entries created',
        ...(suggestions.length && { body: 'Choose which matching project files to attach.',
          actions: suggestions.map((n) => ({ label: suggestions.length === 1 ? 'Choose files' : n.title, run: () => {
            if (!getState().isMobile && !getState().journalOpen) toggleJournal(true);
            openNoteSheet({ id: n.id });
          } })) }) });
      setCaptureId(null);
    }
    if (status === 'error') {
      const retry = () => api.voiceTopics(captureId, { name: voice.name }).then((note) => {
        upsertNote(note);
        setCaptureId(note.id);
      }).catch((e) => errorToast(e, 'Could not retry processing'));
      toast({ kind: 'error', title: 'Recording saved. Could not create entries.', body: voice.voice.error,
        actions: [{ label: 'Retry processing', run: retry }] });
      setCaptureId(null);
    }
  }, [status, captureId]);
  function begin() {
    if (!rec.available) return rec.start();
    const s = getState();
    const place = journalOf(s.journalAt, { notes: s.notes, spaces: s.spaces, theme: s.resolvedTheme })?.place || defaultNotePlace(s);
    const at = place === 'auto' ? {} : place;
    draft.current = { body: { id: crypto.randomUUID(), title: 'Voice recording', dictation: true, context: noteContext(), ...at } };
    rec.start();
  }
  const retryUpload = !!draft.current?.file;
  const canCancel = rec.recording || uploading || retryUpload || processing;
  const cancelLabel = rec.recording ? 'Cancel recording' : 'Cancel idea creation';
  function cancel() {
    if (rec.recording) {
      draft.current = null;
      rec.stop(true);
      toast({ title: 'Recording discarded' });
    } else if (draft.current?.sending) {
      draft.current.cancelled = true;
      setCancelling(true);
      draft.current.transfer.abort();
    } else {
      const id = draft.current?.body.id || captureId;
      if (id) cancelSaved(id);
    }
  }
  const label = rec.recording ? 'Finish recording' : cancelling ? 'Cancelling…' : uploading ? 'Uploading…' : retryUpload ? (draft.current.cancelled ? 'Retry cancel' : 'Retry upload') : processing ? recordingProgress(voice.voice) : 'Record ideas';
  const click = () => {
    if (rec.recording) rec.stop();
    else if (retryUpload) send();
    else begin();
  };
  const button = <div className={cx('jn-dictate', rec.recording && 'listening', !dock && 'floating')}>
    <button type="button" title={canCancel ? label : "Your signed-in Codex account transcribes recordings through Codex Voice or an audio-capable model. Real can also use a configured OpenAI transcription API. Whisper is the local fallback."} aria-label={label} disabled={uploading || processing || cancelling} onClick={click}>
      <Icon name={rec.recording ? 'check' : 'mic'} size={17} />{rec.recording ? 'Finish · ' + fmtTime(rec.seconds) : label}</button>
    {canCancel && <button type="button" className="jn-cancel-dictation" title={cancelLabel} aria-label={cancelLabel} disabled={cancelling} onClick={cancel}>
      <Icon name="stop" size={18} /></button>}
  </div>;
  return <DictationMount.Provider value={mount}>{children}
    {(dock || canCancel) && createPortal(button, dock || document.body)}
  </DictationMount.Provider>;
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

// Where a note is (Space › project), or Placing… while Real picks; click to move it.
// hideSpace: inside a Space's journal, only the project.
export function NotePlace({ note, onMove, className, hideSpace = false }) {
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  if (note.placing) {
    return (
      <span className={cx('jn-place placing', className)} title="Real is reading the note to file it">
        <Spinner size={9} /> Placing…
      </span>
    );
  }
  const { sp, parts: all, full } = placeParts(note, spaces);
  const parts = hideSpace && sp ? all.slice(1) : all;
  const how = note.placedBy === 'auto' ? `Placed by Real${note.reason ? `: ${note.reason}` : ''}` : note.placedBy === 'user' ? 'Placed by you' : '';
  return (
    <button
      type="button"
      className={cx('jn-place', !sp && 'unsorted', className)}
      style={sp ? { '--space': spaceAccent(spaces, sp.id, theme) } : undefined}
      title={[full, how, onMove ? 'Click to move' : ''].filter(Boolean).join('\n')}
      onClick={(e) => {
        e.stopPropagation();
        onMove?.();
      }}
    >
      <span className="jn-dot" />
      {parts.map((p, i) => (
        <span key={i} className="jn-crumb">
          {p}
        </span>
      ))}
      {note.placedBy === 'auto' && <Icon name="sparkle" size={10} className="jn-auto" />}
    </button>
  );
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

// Where the note goes: one button at the bottom saying where (or Auto), and a menu over it, as pop-up buttons work on
// the Mac and the phone: a check by the current choice; closed by a pick, a click outside, Esc or Tab; arrow keys move,
// → opens a Space, ← goes back. The first level is Auto and the Spaces; a Space opens its projects, Auto (Real picks the
// project) and General first, with ‹ Spaces to go back. Written in a Space's journal (fixed 'space') the menu is that
// Space's projects; in a project's (fixed 'project') the place is settled: shown, not asked.
// place: 'auto', { within } (Auto inside that Space) or { spaceId, projectId }; null: an edit keeping the note's place.
function PlaceMenu({ place, note, fixed = null, onPick }) {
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

  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };
  const pick = (p) => {
    onPick(p);
    close();
  };
  // Outside the button and its menu: a press closes it (the press still does what it does there).
  useEffect(() => {
    if (!open) return;
    const away = (e) => !wrap.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  // The checked item (else the first) has the focus, so the keys work at once.
  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const el = list.current.querySelector('.jn-menu-item.on') || list.current.querySelector('[role^="menuitem"]');
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [open, level]);

  if (fixed === 'project') {
    return sp ? (
      <span className="jn-place-btn static" style={{ '--space': accent(sp.id) }} title={`${sp.title} › ${hereLabel}`}>
        <span className="jn-dot" />
        <span className="jn-place-btn-text">{hereLabel}</span>
      </span>
    ) : null;
  }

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
    else if (e.key === 'ArrowLeft' && level && !fixed) setLevel(null);
    else if (e.key === 'Tab') return setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation(); // Esc closes the menu, not the note
  };
  const S = level ? spaces.find((x) => x.id === level) : null;
  const projects = S ? [...new Set([...(S.projects || []).map((p) => p.id), ...(sp?.id === S.id && projectId ? [projectId] : [])])] : [];
  const here = (id) => sp?.id === S?.id && !within && projectId === id;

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
        title={auto ? 'Real picks the Space and project' : within ? `Real picks the project in ${sp.title}` : undefined}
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
        {auto ? <Icon name="sparkle" size={12} className="jn-place-btn-icon" /> : sp && <span className="jn-dot" />}
        <span className="jn-place-btn-text">
          {auto ? 'Auto' : !sp ? 'Unsorted' : fixed === 'space' ? null : (
            <>
              <span className="jn-place-btn-space">{sp.title}</span>
              <span className="jn-place-btn-sep">›</span>
            </>
          )}
          {sp && (
            <span className={cx('jn-place-btn-here', within && 'auto')}>
              {within && <Icon name="sparkle" size={11} />}
              {hereLabel}
            </span>
          )}
        </span>
        <Icon name="chevronDown" size={11} className="jn-place-btn-chev" />
      </button>
      {open && (
        <div ref={list} className="jn-menu" role="menu" aria-label={S ? `Projects of ${S.title}` : 'Where the note goes'}>
          {S ? (
            <>
              <div className="jn-menu-head" style={{ '--space': accent(S.id) }}>
                {!fixed && (
                  <button type="button" className="jn-menu-back" tabIndex={-1} onClick={() => setLevel(null)} aria-label="Back to the Spaces">
                    <Icon name="back" size={13} /> Spaces
                  </button>
                )}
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

// ------------------------------------------------------------------ editor

// A note being written or changed, the whole height like Apple's Journal: a title and the text, then at the bottom its
// Images (+ adds), its Audio (Record) and any files; under it all, where it goes (PlaceMenu). actionsRef gets { save }
// for the sheet's Done. fixed: what the journal it was opened from settles (see PlaceMenu).
export function NoteEditor({ note = null, initialPlace = 'auto', initialPaths = [], fixed = null, autoFocus = 0, onDone, onCancel, actionsRef = null, recording = null }) {
  const [title, setTitle] = useState(note?.title || '');
  const [text, setText] = useState(note?.text || '');
  const [place, setPlace] = useState(note ? null : initialPlace); // null: an edit that keeps the note's place
  const [files, setFiles] = useState([]); // new attachments [{ key, file, url, kind, name }]
  const pathItem = (p) => ({ key: `${p}:${Math.random()}`, path: p, kind: kindOfPath(p), name: baseName(p) });
  const [paths, setPaths] = useState(() => initialPaths.map(pathItem)); // files on the Mac dropped from Finder
  const [removed, setRemoved] = useState([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const root = useRef(null);
  const ta = useRef(null);
  const picker = useRef(null);
  const filePicker = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  const addFiles = (list) => {
    const add = [...list].filter((f) => f && f.size > 0).map((f) => {
      const name = fileName(f);
      const file = f.name === name ? f : new File([f], name, { type: f.type });
      return { key: `${name}:${Math.random()}`, file, name, kind: kindOfFile(file), url: URL.createObjectURL(file) };
    });
    if (add.length) setFiles((xs) => [...xs, ...add]);
  };
  const rec = useRecorder((file) => save((saved) => openNoteSheet({ id: saved.id }), file));

  useEffect(() => () => filesRef.current.forEach((f) => URL.revokeObjectURL(f.url)), []);
  useEffect(() => {
    if (autoFocus) ta.current?.focus();
  }, [autoFocus]);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  // Real.app: files dragged in from Finder arrive as paths (terminals.js dropPaths → 'orbit-paths' on this element).
  useEffect(() => {
    const el = root.current;
    const onPaths = (e) => setPaths((xs) => [...xs, ...e.detail.map(pathItem)]);
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, []);

  const kept = note ? note.attachments.filter((f) => !removed.includes(f.name)) : [];
  const empty = !title.trim() && !text.trim() && !files.length && !paths.length && !kept.length;
  const dirty = note ? title !== (note.title || '') || text !== note.text || place !== null || files.length || paths.length || removed.length : !empty;

  const save = async (after = onDone, recordingFile = null) => {
    if (busy || rec.recording && !recordingFile) return;
    if (note && !dirty && !recordingFile) return after?.(note);
    if (!note && empty && !recordingFile) return onCancel?.();
    setBusy(true);
    const uploads = files.map((f) => f.file);
    if (recordingFile) uploads.push(recordingFile);
    const r = await saveNote({ id: note?.id, title, text, place: place ?? undefined, files: uploads, paths: paths.map((p) => p.path), removed });
    setBusy(false);
    if (r) after?.(r);
    else if (recordingFile) addFiles([recordingFile]);
  };
  const cancel = () => {
    if (rec.recording) rec.stop(true);
    onCancel?.();
  };
  if (actionsRef) actionsRef.current = { save: (after) => (rec.recording ? rec.stop() : save(after)), cancel, busy };
  const onKey = (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      if (rec.recording) rec.stop(); else save();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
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

  const pictures = [
    ...kept.filter((f) => f.kind === 'image').map((f) => ({ key: `k:${f.name}`, src: noteFileUrl(note, f), name: f.name, remove: () => setRemoved((r) => [...r, f.name]) })),
    ...files.filter((f) => f.kind === 'image').map((f) => ({ key: f.key, src: f.url, name: f.name, remove: () => dropFile(f.key) })),
  ];
  const voices = [
    ...kept.filter((f) => f.kind === 'audio').map((f) => ({ key: `k:${f.name}`, name: f.name, src: noteFileUrl(note, f), remove: () => setRemoved((r) => [...r, f.name]) })),
    ...files.filter((f) => f.kind === 'audio').map((f) => ({ key: f.key, name: f.name, src: f.url, remove: () => dropFile(f.key) })),
  ];
  const others = [
    ...kept.filter((f) => f.kind === 'file').map((f) => ({ key: `k:${f.name}`, name: f.name, remove: () => setRemoved((r) => [...r, f.name]) })),
    ...files.filter((f) => f.kind === 'file').map((f) => ({ key: f.key, name: f.name, remove: () => dropFile(f.key) })),
    ...paths.map((p) => ({ key: p.key, name: p.name, remove: () => setPaths((xs) => xs.filter((x) => x.key !== p.key)) })),
  ];
  function dropFile(key) {
    setFiles((xs) => {
      const f = xs.find((x) => x.key === key);
      if (f) URL.revokeObjectURL(f.url);
      return xs.filter((x) => x.key !== key);
    });
  }
  const keep = (e) => e.preventDefault(); // a button press keeps the cursor where it is

  return (
    <div
      ref={root}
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
      <div className="jn-compose" onClick={(e) => e.target === e.currentTarget && ta.current?.focus()}>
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
          rows={1}
          placeholder="Start writing…"
          aria-label={note ? 'Note text' : 'New note'}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
        />
        {!!note?.suggestedFiles?.paths.length && <strong>Suggested project files</strong>}
        {note?.suggestedFiles?.paths.map((path) => <button key={path} type="button" className="btn small"
          onClick={() => api.attachSuggested(note.id, path).then(upsertNote).catch((e) => errorToast(e, 'Could not attach the file'))}>Attach {path}</button>)}
        {note?.topic && !note.recording && <strong>{note.topic}</strong>}
        {note?.recording && <div className="jn-voice-topics"><strong>{note.topic}</strong><blockquote>{note.recording.quote}</blockquote>
          <button type="button" className="btn small" disabled={!getState().notes.some((n) => n.id === note.recording.noteId)}
            onClick={() => save(() => openNoteSheet({ id: note.recording.noteId, recording: note.recording }))}>Original recording · {voiceRange(note.recording)}</button></div>}
        <div className="jn-attach">
          <section className="jn-attach-sec" aria-label="Images">
            <h4 className="jn-attach-head">Images</h4>
            <div className="jn-thumbs">
              {pictures.map((p) => (
                <div key={p.key} className="jn-thumb">
                  <img src={p.src} alt={p.name} draggable={false} />
                  <button type="button" className="jn-x" aria-label={`Remove ${p.name}`} onClick={p.remove}>
                    <Icon name="close" size={10} />
                  </button>
                </div>
              ))}
              <button type="button" className="jn-thumb jn-thumb-add" aria-label="Add images" title="Add images (or paste, or drop them here)" onMouseDown={keep} onClick={() => picker.current?.click()}>
                <Icon name="plus" size={20} strokeWidth={1.6} />
              </button>
            </div>
          </section>
          <section className="jn-attach-sec" aria-label="Audio">
            <h4 className="jn-attach-head">Audio</h4>
            {voices.length > 0 && (
              <div className="jn-voices">
                {voices.map((v) => (
                  <div key={v.key} className="jn-voice-item">
                    <VoiceTile src={v.src} name={v.name} start={recording?.name === v.name ? recording.start : undefined} />
                    <button type="button" className="jn-x" aria-label={`Remove ${v.name}`} onClick={v.remove}>
                      <Icon name="close" size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {(rec.recording || files.some((f) => f.kind === 'audio')) && <small>Your signed-in Codex account transcribes recordings through Codex Voice or an audio-capable model. Real can also use a configured OpenAI transcription API. Whisper is the local fallback.</small>}
            {kept.filter((f) => f.kind === 'audio' && !f.excerpt).map((file) => <VoiceTopics key={file.voice?.key || file.name} note={note} file={file} />)}
            {rec.recording ? (
              <div className="jn-rec" role="group" aria-label="Recording">
                <span className="jn-rec-dot" />
                <span className="jn-rec-time">{fmtTime(rec.seconds)}</span>
                <span className="jn-grow" />
                <button type="button" className="jn-rec-discard" onMouseDown={keep} onClick={() => rec.stop(true)}>
                  Discard
                </button>
                <button type="button" className="jn-rec-save" onMouseDown={keep} onClick={() => rec.stop()}>
                  Save
                </button>
              </div>
            ) : (
              <button type="button" className={cx('jn-rec-btn', !rec.available && 'off')} title={rec.available ? 'Record a voice note' : RECORD_HINT} onMouseDown={keep} onClick={rec.start}>
                <span className="jn-rec-btn-dot" />
                Record
              </button>
            )}
          </section>
          <section className="jn-attach-sec" aria-label="Files">
              <h4 className="jn-attach-head">Files</h4>
              <div className="jn-files">
                {others.map((f) => (
                  <span key={f.key} className="jn-file" title={f.name}>
                    <Icon name="file" size={12} />
                    <span className="jn-file-name">{f.name}</span>
                    <button type="button" className="jn-x" aria-label={`Remove ${f.name}`} onClick={f.remove}>
                      <Icon name="close" size={10} />
                    </button>
                  </span>
                ))}
              </div>
              <button type="button" className="btn small" onClick={() => filePicker.current?.click()}>Add files…</button>
              <input ref={filePicker} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
            </section>
        </div>
      </div>
      <div className="jn-compose-foot">
        <PlaceMenu place={place} note={note} fixed={note ? null : fixed} onPick={setPlace} />
        <span className="jn-grow" />
        {busy && <Spinner size={12} />}
      </div>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {over && <div className="jn-drop-hint">Drop to attach</div>}
    </div>
  );
}

// ------------------------------------------------------------------ dates and numbers

const MONTH = (d, year) => d.toLocaleDateString('en-US', { month: 'long', ...(year ? { year: 'numeric' } : {}) });
// Entries by month; the current month has no heading (as in Apple's Journal).
export function groupByMonth(notes, now = Date.now()) {
  const t = new Date(now);
  const out = [];
  for (const n of notes) {
    const d = new Date(n.createdAt);
    const key = d.getFullYear() * 12 + d.getMonth();
    const last = out[out.length - 1];
    if (last && last.key === key) last.notes.push(n);
    else {
      const current = key === t.getFullYear() * 12 + t.getMonth();
      out.push({ key, label: current ? null : MONTH(d, d.getFullYear() !== t.getFullYear()), notes: [n] });
    }
  }
  return out;
}
// Sun, Dec 6 at 1:55 AM
export function entryDate(ms, now = Date.now()) {
  const d = new Date(ms);
  const year = d.getFullYear() !== new Date(now).getFullYear();
  return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) })} at ${timeOf(ms)}`;
}
// Weeks in a row with a note (this week counts once it has one), entries and days with a note this year.
export function insightsOf(notes, now = Date.now()) {
  const year = new Date(now).getFullYear();
  const mine = notes.filter((n) => new Date(n.createdAt).getFullYear() === year);
  const weekOf = (ms) => {
    const d = new Date(startOfDay(ms));
    return startOfDay(d.getTime() - ((d.getDay() + 6) % 7) * DAY);
  };
  const weeks = new Set(notes.map((n) => weekOf(n.createdAt)));
  let w = weekOf(now);
  if (!weeks.has(w)) w = weekOf(w - DAY);
  let streak = 0;
  while (weeks.has(w)) {
    streak++;
    w = weekOf(w - DAY);
  }
  return { streak, entries: mine.length, days: new Set(mine.map((n) => startOfDay(n.createdAt))).size };
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ journals

// The journal on screen: its title, colour, notes, and where a new note in it goes. A Space: project '*' is all of it,
// null its General, else one project; parent: where back goes.
export function journalOf(at, { notes, spaces, theme }) {
  if (at?.kind === 'space') {
    const sp = spaces.find((x) => x.id === at.id);
    if (!sp) return null;
    const mine = notes.filter((n) => n.spaceId === sp.id);
    const whole = at.project === '*' || at.project === undefined;
    return {
      at, title: whole ? sp.title : at.project ? projectTitle(sp, at.project) : 'General', sub: whole ? null : sp.title, space: sp,
      accent: spaceAccent(spaces, sp.id, theme), notes: whole ? mine : mine.filter((n) => (n.projectId || null) === at.project),
      place: whole ? { within: sp.id } : { spaceId: sp.id, projectId: at.project },
      fixed: whole ? 'space' : 'project',
      parent: at.project === undefined ? null : { kind: 'space', id: sp.id },
    };
  }
  if (at?.kind === 'unsorted') return { at, title: 'Unsorted', sub: null, accent: null, notes: notes.filter((n) => !n.spaceId && !n.placing), place: null };
  return { at: { kind: 'all' }, title: 'All Entries', sub: null, accent: null, notes, place: null };
}

function SpaceGlyph({ space, accent, size = 28 }) {
  return (
    <span className="jn-glyph" style={{ '--space': accent, width: size, height: size }}>
      {initials(space.title)}
    </span>
  );
}

// ------------------------------------------------------------------ voice tiles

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
// The recording's real waveform (decoded once, kept for the page's life); a stand-in until then or when it fails.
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

// A voice note: play, its waveform (tap it to seek), its length.
export function VoiceTile({ src, name = '', start }) {
  const ref = useRef(null);
  const wave = useWaveform(src, name);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(NaN);
  const length = Number.isFinite(dur) ? dur : wave.duration;
  const n = 28;
  const bars = Array.from({ length: n }, (_, i) => wave.peaks[Math.floor((i / n) * wave.peaks.length)] || 0.1);
  const pct = Number.isFinite(length) && length > 0 ? t / length : 0;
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
        <Icon name={playing ? 'pause' : 'play'} size={13} />
      </button>
      <div className="jn-voice-wave" onClick={seek} aria-hidden>
        {bars.map((b, i) => (
          <span key={i} className={i / n < pct ? 'on' : ''} style={{ height: `${Math.round(12 + b * 88)}%` }} />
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
          if (start !== undefined) { audio.currentTime = start; audio.parentElement.scrollIntoView({block: 'nearest'}); }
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

// An entry's pictures as a mosaic: one wide; two side by side; three: a big one and two beside it; four: a big one, a
// wide one and two small ones; more: two to a row.
const SPAN = (i, n) => {
  if (n === 1) return [4, 3];
  if (n === 2) return [2, 2];
  if (i === 0) return [2, 2];
  if (n === 3 || i === 1) return [2, 1];
  if (i < 4) return [1, 1];
  return [(n - 4) % 2 === 1 && i === n - 1 ? 4 : 2, 1];
};
export function PhotoMosaic({ note, onOpenImage, max = 8 }) {
  const images = note.attachments.filter((f) => f.kind === 'image').map((f) => ({ key: f.name, src: noteFileUrl(note, f), name: f.name }));
  if (!images.length) return null;
  const shown = images.slice(0, max);
  const n = shown.length;
  return (
    <div className="jn-mosaic">
      {shown.map((im, i) => {
        const [c, r] = SPAN(i, n);
        const more = i === n - 1 && images.length > n ? images.length - n : 0;
        return (
          <button type="button" key={im.key} className="jn-tile img" style={{ gridColumn: `span ${c}`, gridRow: `span ${r}` }} onClick={(e) => (e.stopPropagation(), onOpenImage?.(im, images))}>
            <img src={im.src} alt={im.name} loading="lazy" draggable={false} />
            {more > 0 && <span className="jn-more">+{more}</span>}
          </button>
        );
      })}
    </div>
  );
}
// An entry's voice notes, apart from its pictures: two to a row (one alone takes the row).
export function VoiceList({ note, max = 8 }) {
  const voices = note.attachments.filter((f) => f.kind === 'audio');
  if (!voices.length) return null;
  return (
    <div className="jn-voices">
      {voices.slice(0, max).map((f) => (
        <VoiceTile key={f.name} src={noteFileUrl(note, f)} name={f.name} />
      ))}
    </div>
  );
}

// An entry's title, then its text: paragraphs and lists (- or 1.).
function EntryText({ title = '', text, clamp = true }) {
  const body = useRef(null);
  const [cut, setCut] = useState(false); // longer than the card shows: fade its last line
  useLayoutEffect(() => {
    const el = body.current;
    setCut(!!el && clamp && el.scrollHeight > el.clientHeight + 1);
  }, [text, clamp]);
  const lines = text.replace(/\s+$/, '').split('\n');
  const blocks = [];
  let list = null;
  for (const raw of lines) {
    const bullet = raw.match(/^\s*[-*•]\s+(.*)$/);
    const num = raw.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (bullet || num) {
      const kind = bullet ? 'ul' : 'ol';
      if (!list || list.kind !== kind) blocks.push((list = { kind, items: [] }));
      list.items.push(bullet ? bullet[1] : num[2]);
    } else {
      list = null;
      if (raw.trim()) blocks.push({ kind: 'p', text: raw.trim() });
    }
  }
  if (!title && !blocks.length) return null;
  return (
    <div className="jn-entry-text">
      {title && <div className="jn-entry-title">{title}</div>}
      {blocks.length > 0 && (
        <div ref={body} className={cx('jn-entry-body', clamp && 'clamp', cut && 'cut')}>
          {blocks.map((b, i) =>
            b.kind === 'p' ? (
              <p key={i}>{b.text}</p>
            ) : b.kind === 'ul' ? (
              <ul key={i}>
                {b.items.map((x, j) => (
                  <li key={j}>{x}</li>
                ))}
              </ul>
            ) : (
              <ol key={i}>
                {b.items.map((x, j) => (
                  <li key={j}>{x}</li>
                ))}
              </ol>
            ),
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ entries

// part: words selected in the entry, attached on their own.
export function noteMenuItems(note, part = null) {
  const a = activeAgent();
  return [
    a && part && { label: `Add Selection to ${a.name}`, run: () => addNotesToChat([note], part) },
    a && { label: `Add to ${a.name}`, run: () => addNotesToChat([note]) },
    a && { separator: true },
    isApp() && featureOn('journalActions') && { label: 'Set Reminder…', run: () => journalAction('reminder', { note }) },
    { label: 'Edit', run: () => openNoteSheet({ id: note.id }) },
    { label: 'Move to…', run: () => openNoteSheet({ id: note.id }) },
    { label: 'Place Automatically', run: () => moveNote(note.id, 'auto'), disabled: !note.text.trim() || note.placing },
    { label: 'Copy Text', run: () => copyText(note.text), disabled: !note.text.trim() },
    { separator: true },
    { label: 'Delete…', run: () => deleteNote(note.id) },
  ].filter(Boolean);
}

// One entry: its title and text, its pictures, its voice notes, then the date, its place and ⋯ under a hairline.
export function EntryCard({ note, onOpenImage, chatName = null, hideSpace = false, onTap = null, compact = false }) {
  const files = note.attachments.filter((f) => f.kind === 'file');
  const cardRef = useRef(null);
  // Real.app: files from Finder dropped on an entry are added to it.
  useEffect(() => {
    const el = cardRef.current;
    if (!el || onTap) return;
    const onPaths = (e) => saveNote({ id: note.id, title: note.title, text: note.text, paths: e.detail });
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, [note.id, note.text, onTap]);
  const menu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.type === 'contextmenu' ? e.clientX : r.right - 200;
    const y = e.type === 'contextmenu' ? e.clientY : r.bottom + 4;
    const sel = e.type === 'contextmenu' ? selectionIn(cardRef.current) : null;
    openContextMenu(x, y, noteMenuItems(note, sel?.note.id === note.id ? sel.text : null));
  };
  // A click that ends a selection of its words keeps the selection (to attach it) instead of opening the entry.
  const open = () => (onTap ? onTap(note) : !selectionIn(cardRef.current) && openNoteSheet({ id: note.id }));
  return (
    <article
      ref={cardRef}
      data-path-drop={onTap ? undefined : ''}
      data-note={note.id}
      className={cx('jn-entry', note.placing && 'placing', compact && 'compact')}
      onClick={open}
      onContextMenu={onTap ? undefined : menu}
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open()}
    >
      {note.topic && <small className="jn-topic-label">{note.topic}</small>}
      <EntryText title={note.title} text={note.text} clamp />
      <PhotoMosaic note={note} onOpenImage={onOpenImage} max={compact ? 4 : 8} />
      <VoiceList note={note} max={compact ? 2 : 8} />
      {note.attachments.some((f) => f.voice?.entries?.some((e) => !e.saved)) && <button className="btn small" onClick={(e) => { e.stopPropagation(); open(); }}>Review recording topics</button>}
      {files.length > 0 && (
        <div className="jn-entry-files">
          {files.map((f) => (
            <a key={f.name} className="jn-file" href={noteFileUrl(note, f)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title={f.path}>
              <Icon name="file" size={12} />
              <span className="jn-file-name">{f.name}</span>
            </a>
          ))}
        </div>
      )}
      <footer className="jn-entry-foot">
        <span className="jn-entry-date">{entryDate(note.createdAt)}</span>
        <NotePlace note={note} hideSpace={hideSpace} onMove={onTap ? null : () => openNoteSheet({ id: note.id })} className="jn-entry-place" />
        <span className="jn-grow" />
        {!onTap && chatName && (
          <button type="button" className="jn-entry-btn" aria-label={`Add to ${chatName}`} title={`Add to ${chatName}: into its message box, not sent`} onClick={(e) => (e.stopPropagation(), addNotesToChat([note]))}>
            <Icon name="chatAdd" size={15} />
          </button>
        )}
        {!onTap && (
          <button type="button" className="jn-entry-btn" aria-label="More" title="More" onClick={menu}>
            <Icon name="more" size={15} />
          </button>
        )}
      </footer>
    </article>
  );
}

// ------------------------------------------------------------------ screens

// Insights, as on the iPhone: three numbers side by side (weeks in a row with a note, entries and days this year).
function Insights({ notes }) {
  const i = insightsOf(notes);
  const stats = [
    ['streak', 'sparkle', 'Streak', i.streak, i.streak === 1 ? 'week' : 'weeks'],
    ['year', 'journal', 'This year', i.entries, i.entries === 1 ? 'entry' : 'entries'],
    ['days', 'grid', 'Journaled', i.days, i.days === 1 ? 'day' : 'days'],
  ];
  return (
    <section className="jn-insights" aria-label="Insights">
      <div className="jn-list-head">Insights</div>
      <div className="jn-insights-card">
        {stats.map(([key, icon, label, n, unit]) => (
          <div key={key} className={`jn-stat jn-stat-${key}`} data-stat={key}>
            <span className="jn-stat-label">
              <Icon name={icon} size={12} /> {label}
            </span>
            <b className="jn-stat-n">{n}</b>
            <span className="jn-stat-unit">{unit}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Row({ icon, label, count, onClick, testid }) {
  return (
    <button type="button" className="jn-row" onClick={onClick} data-journal={testid}>
      <span className="jn-row-icon">{icon}</span>
      <span className="jn-row-label">{label}</span>
      <span className="jn-row-count">{count}</span>
      <Icon name="chevronRight" size={14} className="jn-row-chev" />
    </button>
  );
}

// The home: Insights, the journals (All Entries, each Space, Unsorted). A Space opens its projects, a project
// its notes.
export function JournalHome({ onOpen, onBack = null, onClose = null }) {
  const notes = useApp((s) => s.notes);
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const theme = useApp((s) => s.resolvedTheme);
  const list = visibleSpaces({ spaces, settings: { showOther } }).filter((x) => x.id !== 'other');
  const unsorted = notes.filter((n) => !n.spaceId && !n.placing).length;
  return (
    <div className="jn-screen jn-home">
      <header className="jn-bar">
        {onBack && (
          <button type="button" className="jn-circle" aria-label="Back" onClick={onBack}>
            <Icon name="back" size={18} />
          </button>
        )}
        <div className="jn-bar-title">
          <div className="jn-bar-main">AJournal</div>
          <div className="jn-bar-sub">{plural(notes.length, 'Entry', 'Entries')}</div>
        </div>
        <div className="jn-pill">
          <button type="button" aria-label="Search" title="Search all entries" onClick={() => onOpen({ kind: 'all', search: true })}>
            <Icon name="search" size={16} />
          </button>
          {onClose && (
            <button type="button" aria-label="Close" title={`Close${isMac ? ` (${MOD}J)` : ''}`} onClick={onClose}>
              <Icon name="close" size={15} />
            </button>
          )}
        </div>
      </header>
      <div className="jn-scroll">
        <Insights notes={notes} />
        <div className="jn-list-head">Journals</div>
        <div className="jn-list">
          <Row testid="all" icon={<span className="jn-glyph jn-glyph-all"><Icon name="journal" size={16} /></span>} label="All Entries" count={notes.length} onClick={() => onOpen({ kind: 'all' })} />
          {list.map((sp) => (
            <Row
              key={sp.id}
              testid={`space:${sp.id}`}
              icon={<SpaceGlyph space={sp} accent={spaceAccent(spaces, sp.id, theme)} />}
              label={sp.title}
              count={notes.filter((n) => n.spaceId === sp.id).length}
              onClick={() => onOpen({ kind: 'space', id: sp.id })}
            />
          ))}
          {unsorted > 0 && <Row testid="unsorted" icon={<span className="jn-glyph jn-glyph-unsorted"><Icon name="inbox" size={16} /></span>} label="Unsorted" count={unsorted} onClick={() => onOpen({ kind: 'unsorted' })} />}
        </div>
      </div>
      <button type="button" className="jn-fab" aria-label="New entry" title="New entry" onClick={() => openNoteSheet({ place: defaultNotePlace() })}>
        <Icon name="plus" size={24} strokeWidth={1.8} />
      </button>
    </div>
  );
}

// A Space, like the home's list: All Entries, General and the projects that have entries, with their counts; + files a
// new note inside the Space.
function SpaceJournals({ space, onBack }) {
  const notes = useApp((s) => s.notes);
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const mine = notes.filter((n) => n.spaceId === space.id);
  const count = (pid) => mine.filter((n) => (n.projectId || null) === pid).length;
  // Only what has entries: no list of empty projects.
  const projects = [...new Set(mine.map((n) => n.projectId).filter(Boolean))]
    .map((id) => ({ id, title: projectTitle(space, id), n: count(id) }))
    .sort((x, y) => y.n - x.n || x.title.localeCompare(y.title));
  const open = (project) => setJournalAt({ kind: 'space', id: space.id, project });
  return (
    <div className="jn-screen jn-view" style={{ '--tint': spaceAccent(spaces, space.id, theme) }}>
      <header className="jn-bar">
        <button type="button" className="jn-circle" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={18} />
        </button>
        <div className="jn-bar-title">
          <div className="jn-bar-main">{space.title}</div>
          <div className="jn-bar-sub">{plural(mine.length, 'Entry', 'Entries')}</div>
        </div>
      </header>
      <div className="jn-scroll">
        {mine.length ? (
          <div className="jn-list">
            <Row testid="space-all" icon={<Icon name="grid" size={20} />} label="All Entries" count={mine.length} onClick={() => open('*')} />
            {count(null) > 0 && <Row testid="project:general" icon={<Icon name="inbox" size={19} />} label="General" count={count(null)} onClick={() => open(null)} />}
            {projects.map((p) => (
              <Row key={p.id} testid={`project:${p.id}`} icon={<Icon name="folder" size={18} />} label={p.title} count={p.n} onClick={() => open(p.id)} />
            ))}
          </div>
        ) : (
          <div className="jn-empty">
            <div className="jn-empty-title">No entries yet</div>
            <div>Tap + to write one.</div>
          </div>
        )}
      </div>
      <button type="button" className="jn-fab" aria-label="New entry" title={`New entry: Real files it in ${space.title}’s project`} onClick={() => openNoteSheet({ place: { within: space.id }, fixed: 'space' })}>
        <Icon name="plus" size={24} strokeWidth={1.8} />
      </button>
    </div>
  );
}

// One journal: its entries by month, search, + for a new entry. A Space without a project is its list of projects.
// Back: from a project to its Space, from a Space to the home.
export function JournalView({ at, onBack }) {
  const notes = useApp((s) => s.notes);
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const chatName = useApp((s) => (s.isMobile ? null : activeAgent(s)?.name || null));
  const [searching, setSearching] = useState(!!at.search);
  const [query, setQuery] = useState('');
  const [openImage, viewer] = useImageViewer();
  const j = journalOf(at, { notes, spaces, theme });
  if (!j) return <JournalHome onOpen={setJournalAt} onBack={onBack} />;
  if (at.kind === 'space' && at.project === undefined) return <SpaceJournals space={j.space} onBack={onBack} />;
  const back = j.parent ? () => setJournalAt(j.parent) : onBack;
  const q = query.trim();
  const list = q ? j.notes.filter((n) => matchesNote(n, q)) : j.notes;
  return (
    <div className="jn-screen jn-view" style={j.accent ? { '--tint': j.accent } : undefined}>
      <header className="jn-bar">
        <button type="button" className="jn-circle" aria-label="Back" onClick={back}>
          <Icon name="back" size={18} />
        </button>
        <div className="jn-bar-title">
          <div className="jn-bar-main">{j.title}</div>
          <div className="jn-bar-sub">
            {plural(list.length, 'Entry', 'Entries')}
            {j.sub ? ` · ${j.sub}` : ''}
          </div>
        </div>
        <div className="jn-pill">
          <button type="button" aria-label="Search" className={cx(searching && 'on')} onClick={() => (setSearching((x) => !x), setQuery(''))}>
            <Icon name="search" size={16} />
          </button>
        </div>
      </header>
      {searching && (
        <div className="jn-search">
          <Icon name="search" size={13} />
          <input
            autoFocus
            value={query}
            placeholder={`Search ${j.title}`}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setSearching(false), setQuery(''))}
            enterKeyHint="search"
          />
        </div>
      )}
      <div className="jn-scroll">
        {list.length ? (
          groupByMonth(list).map((g) => (
            <section key={g.key} className="jn-month-group">
              {g.label && <h2 className="jn-month">{g.label}</h2>}
              {g.notes.map((n) => (
                <EntryCard key={n.id} note={n} chatName={chatName} hideSpace={at.kind === 'space'} onOpenImage={openImage} />
              ))}
            </section>
          ))
        ) : (
          <div className="jn-empty">
            <div className="jn-empty-title">{q ? 'No entries match' : 'No entries yet'}</div>
            {!q && <div>Tap + to write one.</div>}
          </div>
        )}
      </div>
      <button type="button" className="jn-fab" aria-label="New entry" title="New entry" onClick={() => openNoteSheet({ place: j.place || defaultNotePlace(), fixed: j.fixed })}>
        <Icon name="plus" size={24} strokeWidth={1.8} />
      </button>
      {viewer}
    </div>
  );
}

// The Mac's panel: the home or a journal, and the note being written over them.
export function JournalPanel() {
  const at = useApp((s) => s.journalAt);
  const ref = useRef(null);
  // Real.app: files from Finder dropped on the panel (not on an entry or an open note) start a new note with them.
  useEffect(() => {
    const el = ref.current;
    const onPaths = (e) => {
      const st = getState();
      const j = st.journalAt ? journalOf(st.journalAt, { notes: st.notes, spaces: st.spaces, theme: st.resolvedTheme }) : null;
      openNoteSheet({ place: j?.place || defaultNotePlace(), fixed: j?.fixed, paths: e.detail });
    };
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
        const st = getState();
        if (at) setJournalAt(journalOf(at, { notes: st.notes, spaces: st.spaces, theme: st.resolvedTheme })?.parent || null);
        else toggleJournal(false);
      }}
    >
      {at ? <JournalView key={JSON.stringify(at)} at={at} onBack={() => setJournalAt(null)} /> : <JournalHome onOpen={setJournalAt} onClose={() => toggleJournal(false)} />}
      <DictationDock />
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

// A note open over the journal (the whole screen on the phone): write, add pictures or voice, pick the place.
// Done saves, Cancel drops the changes.
export function NoteSheet({ inPanel = false }) {
  const sheet = useApp((s) => s.noteSheet);
  const note = useApp((s) => (s.noteSheet?.id ? s.notes.find((n) => n.id === s.noteSheet.id) || null : null));
  const actions = useRef(null);
  const entryActions = useApp((s) => featureOn('journalActions', s));
  const gone = !!sheet?.id && !note;
  useEffect(() => {
    if (gone) closeNoteSheet(); // deleted on another device
  }, [gone]);
  if (!sheet || gone) return null;
  const more = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const ta = e.currentTarget.closest('.jn-sheet')?.querySelector('.jn-text');
    const part = ta && ta.selectionEnd > ta.selectionStart ? ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() : null;
    openContextMenu(r.right - 200, r.bottom + 6, noteMenuItems(note, part || null).filter((i) => !['Edit', 'Move to…'].includes(i.label)));
  };
  return (
    <div className={cx('jn-sheet', inPanel && 'in-panel')} role="dialog" aria-label={note ? 'Entry' : 'New entry'}>
      <header className="jn-sheet-head">
        <button type="button" className="jn-circle jn-sheet-btn cancel" aria-label="Cancel" title="Cancel (Esc)" onClick={() => (actions.current ? actions.current.cancel() : closeNoteSheet())}>
          <Icon name="back" size={18} />
        </button>
        <div className="jn-sheet-title">
          {note ? dayLabel(note.createdAt) : 'New Entry'}
          <small>{note ? timeOf(note.createdAt) : dayLabel(Date.now())}</small>
        </div>
        {note && (
          <button type="button" className="jn-circle jn-sheet-btn more" aria-label="More" title="More" onClick={more}>
            <Icon name="more" size={16} />
          </button>
        )}
        <button type="button" className="jn-sheet-btn done" aria-label="Done" title={`Done (${MOD}↵)`} onClick={() => actions.current?.save()}>
          <Icon name="check" size={18} strokeWidth={2} />
        </button>
      </header>
      <NoteEditor
        key={sheet.nonce}
        note={note}
        actionsRef={actions}
        initialPlace={sheet.place || 'auto'}
        initialPaths={sheet.paths || []}
        recording={sheet.recording}
        fixed={sheet.fixed || null}
        autoFocus={note ? 0 : sheet.nonce}
        onDone={(saved) => {
          if (!note && saved?.attachments.some((f) => f.kind === 'audio')) openNoteSheet({ id: saved.id });
          else closeNoteSheet();
        }}
        onCancel={closeNoteSheet}
      />
      {note && entryActions && <EntryActions note={note} save={(after) => actions.current?.save(after)} />}
    </div>
  );
}

// The chat composer's Notes (phone): the entries of this chat's project and of its Space's General; a tap puts one in
// the message.
export function ChatNotesSheet({ agent, onPick, onClose }) {
  const notes = useApp((s) => s.notes);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const here = useMemo(() => notesHere({ notes, agents, spaces }, { spaceId: agent.spaceId, agentId: agent.id }), [notes, agents, spaces, agent.spaceId, agent.id]);
  const space = spaces.find((x) => x.id === agent.spaceId);
  const groups = [
    [here.projectId && space ? projectTitle(space, here.projectId) : null, here.project],
    [space ? `${space.title} · General` : null, here.space],
  ].filter(([t, l]) => t && l.length);
  const total = groups.reduce((x, [, l]) => x + l.length, 0);
  return (
    <div className="jn-sheet jn-picker" role="dialog" aria-label="Notes">
      <header className="jn-sheet-head">
        <button type="button" className="jn-circle jn-sheet-btn cancel" aria-label="Close" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
        <div className="jn-sheet-title">
          Notes
          <small>{agent.name}</small>
        </div>
        <button
          type="button"
          className="jn-sheet-btn done"
          aria-label="New entry"
          onClick={() => {
            onClose();
            if (!getState().isMobile) toggleJournal(true); // the Mac's note opens over the AJournal panel
            openNoteSheet({ place: { spaceId: agent.spaceId, projectId: agent.projectId || null } });
          }}
        >
          <Icon name="plus" size={18} strokeWidth={2} />
        </button>
      </header>
      <div className="jn-sheet-body">
        {total > 0 && <div className="jn-picker-hint">Tap an entry to add it to your message. Nothing is sent until you tap send.</div>}
        {groups.map(([title, list]) => (
          <section key={title} className="jn-month-group">
            <header className="jn-picker-head">
              <span>{title}</span>
              <span className="jn-grow" />
              {list.length > 1 && (
                <button type="button" className="jn-link" onClick={() => onPick(list)}>
                  Add all
                </button>
              )}
            </header>
            {list.map((n) => (
              <EntryCard key={n.id} note={n} compact onTap={() => onPick([n])} />
            ))}
          </section>
        ))}
        {!total && (
          <div className="jn-empty">
            <div className="jn-empty-title">No entries for {here.projectId && space ? projectTitle(space, here.projectId) : 'this chat'} yet</div>
            <div>Tap New to write one here, or write it in AJournal: Real files it where it belongs.</div>
          </div>
        )}
      </div>
    </div>
  );
}

// How many notes a chat can take in: its project's and its Space's General.
export function useNotesFor(agent) {
  return useApp((s) => (agent ? notesOfChat(s.notes, agent).length : 0));
}
