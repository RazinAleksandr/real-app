// Journal: short notes with pictures and voice, each in a Space, a project or a chat (lib/journal.js on the server).
// On the Mac a panel on the right (⌘J); on the phone a screen of its own (Mobile.jsx) built from the same pieces.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, toggleJournal, setJournalScope, notesHere, saveNote, moveNote, deleteNote, pickNotePlace, noteForChat,
  openContextMenu, toast, errorToast, activeAgent, agentById, openNoteSheet, closeNoteSheet, visibleSpaces,
} from '../state.js';
import { noteFileUrl } from '../api.js';
import { cx, MOD, isMac, projectTitle, spaceAccent } from '../lib.js';
import { Spinner } from './common.jsx';
import { peekSession, jumpToAgent } from '../terminals.js';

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
// A card's time where no day header says the day: 6:07 PM, Yesterday, Monday, Nov 28.
export function whenOf(ms, now = Date.now()) {
  const diff = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  const d = new Date(ms);
  if (diff === 0) return timeOf(ms);
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return d.toLocaleDateString('en-US', { weekday: 'long' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

export function groupByDay(notes) {
  const out = [];
  for (const n of notes) {
    const key = startOfDay(n.createdAt);
    const last = out[out.length - 1];
    if (last && last.key === key) last.notes.push(n);
    else out.push({ key, label: dayLabel(n.createdAt), notes: [n] });
  }
  return out;
}

export function matchesNote(n, q) {
  if (!q) return true;
  const hay = `${n.text}\n${n.agentName || ''}\n${n.attachments.map((f) => f.name).join(' ')}`.toLowerCase();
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

// parts: what a card shows (Space › chat, or Space › project / General); full: the whole path, for the tooltip.
export function placeParts(note, spaces) {
  const sp = note.spaceId ? spaces.find((x) => x.id === note.spaceId) : null;
  if (!sp) return { sp: null, parts: ['Unsorted'], full: 'Unsorted' };
  const project = note.projectId ? projectTitle(sp, note.projectId) : 'General';
  const full = [sp.title, project, note.agentName && `chat ${note.agentName}`].filter(Boolean).join(' › ');
  return { sp, parts: [sp.title, note.agentName || project], full };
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

// Notes into a chat's input, never sent: the text (with a short header), then each picture by its path, which Claude
// Code and Codex turn into an attachment. A chat that is not on screen opens and gets the text once it is ready.
export function addNotesToChat(notes, agentId = null) {
  const a = (agentId && agentById(agentId)) || activeAgent();
  if (!a) {
    toast({ kind: 'warn', title: 'Open a chat first', body: 'A note goes into the input of the chat you are in; nothing is sent until you press Enter.' });
    return false;
  }
  const s = peekSession(a.id);
  const live = !!(s && s.container && s.status === 'open');
  const text = notes.map((n) => noteForChat(n, { withImages: !live })).join('\n\n');
  if (live) {
    const images = notes.flatMap((n) => n.attachments.filter((f) => f.kind === 'image').map((f) => f.path));
    s.term.paste(images.length ? `${text}\n` : text);
    if (images.length) setTimeout(() => s.pastePaths(images), 250);
    else s.term.focus();
  } else {
    jumpToAgent(a.id, text);
  }
  toast({ title: `${notes.length === 1 ? 'Note' : `${notes.length} notes`} added to ${a.name}`, body: 'It is in the input, not sent: edit it or press Enter.', timeout: 3500 });
  return true;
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
  const ref = useRef(null); // { mr, stream, discard }
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [rec]);
  useEffect(() => () => ref.current?.stream.getTracks().forEach((t) => t.stop()), []);
  const start = async () => {
    if (!canRecord()) return toast({ kind: 'warn', title: 'Recording is not available here', body: RECORD_HINT });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = [];
      const cur = { mr, stream, discard: false };
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (ref.current === cur) ref.current = null;
        if (cur.discard || !chunks.length) return;
        const mime = (mr.mimeType || type || 'audio/webm').split(';')[0];
        const ext = mime.includes('mp4') || mime.includes('aac') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        onDone(new File(chunks, `voice-${stamp()}.${ext}`, { type: mime }));
      };
      mr.start(250);
      ref.current = cur;
      setRec({ started: Date.now() });
    } catch (e) {
      errorToast(e, e?.name === 'NotAllowedError' ? 'Microphone access was refused' : 'Could not start recording');
    }
  };
  const stop = (discard = false) => {
    if (ref.current) {
      ref.current.discard = discard;
      if (ref.current.mr.state !== 'inactive') ref.current.mr.stop();
    }
    setRec(null);
  };
  return { recording: !!rec, seconds: rec ? (Date.now() - rec.started) / 1000 : 0, start, stop, available: canRecord() };
}

// ------------------------------------------------------------------ pieces

// A voice note: play, a waveform you can click to seek, the time.
export function AudioPill({ src, name = '', onRemove }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(NaN);
  const bars = useMemo(() => {
    let h = 7;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: 32 }, (_, i) => {
      h = (h * 1103515245 + 12345) >>> 0;
      return 0.25 + ((h >>> 16) % 1000) / 1000 * 0.75 * (0.6 + 0.4 * Math.sin((i / 32) * Math.PI));
    });
  }, [name]);
  const pct = Number.isFinite(dur) && dur > 0 ? t / dur : 0;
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
  };
  return (
    <div className={cx('jn-audio', playing && 'playing')} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="jn-audio-play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={13} />
      </button>
      <div className="jn-wave" onClick={seek} aria-hidden>
        {bars.map((b, i) => (
          <span key={i} className={i / bars.length < pct ? 'on' : ''} style={{ height: `${Math.round(b * 100)}%` }} />
        ))}
      </div>
      <span className="jn-audio-time">{fmtTime(playing || t ? t : dur)}</span>
      {onRemove && (
        <button type="button" className="jn-x" aria-label="Remove recording" onClick={(e) => (e.stopPropagation(), onRemove())}>
          <Icon name="close" size={11} />
        </button>
      )}
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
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

// Pictures of a note: one large; two side by side; three or more as a mosaic (+N on the last).
export function NoteMedia({ images, onOpen }) {
  if (!images.length) return null;
  const shown = images.slice(0, 4);
  return (
    <div className="jn-media" data-n={Math.min(images.length, 4)}>
      {shown.map((im, i) => (
        <button type="button" key={im.key} className="jn-media-item" onClick={(e) => (e.stopPropagation(), onOpen?.(im, images))}>
          <img src={im.src} alt={im.name} loading="lazy" draggable={false} />
          {i === shown.length - 1 && images.length > shown.length && <span className="jn-more">+{images.length - shown.length}</span>}
        </button>
      ))}
    </div>
  );
}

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

// Where a note is (Space › project › chat), or Placing… while Real picks; click to move it.
export function NotePlace({ note, onMove, className }) {
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  if (note.placing) {
    return (
      <span className={cx('jn-place placing', className)} title="Real is reading the note to file it">
        <Spinner size={9} /> Placing…
      </span>
    );
  }
  const { sp, parts, full } = placeParts(note, spaces);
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

// The place a new note will go: Auto, or one picked.
function PlaceChip({ place, current, onPick }) {
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const p = place && place !== 'auto' ? place : null;
  const shown = place === null ? current : p; // editing: no change yet, so the note's own place
  const pick = async () => {
    const r = await pickNotePlace({ title: 'Put the note in…', current: p || current || null });
    if (r) onPick(r);
  };
  if (!shown && place !== null) {
    return (
      <button type="button" className="jn-chip auto" onMouseDown={(e) => e.preventDefault()} onClick={pick} title="Real reads the note and files it in a Space, project or chat. Click to choose yourself.">
        <Icon name="sparkle" size={11} /> Auto
      </button>
    );
  }
  const view = placeParts({ ...shown, agentName: shown?.agentId ? agentById(shown.agentId)?.name || shown.agentName : null }, spaces);
  return (
    <button
      type="button"
      className="jn-chip"
      style={view.sp ? { '--space': spaceAccent(spaces, view.sp.id, theme) } : undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={pick}
      title="Where the note goes. Click to change."
    >
      <span className="jn-dot" />
      <span className="jn-chip-text" title={view.full}>
        {view.parts.join(' › ')}
      </span>
    </button>
  );
}

// ------------------------------------------------------------------ editor

// Writing a note, new or one being changed: text, pictures (button, ⌘V, a drop), voice, and where it goes.
// sheet: the phone's full-screen note, whose Cancel and Done are in its header (actionsRef gets { save }).
export function NoteEditor({ note = null, initialPlace = 'auto', autoFocus = 0, onDone, onCancel, className, placeholder = 'Write a note…', sheet = false, actionsRef = null }) {
  const [text, setText] = useState(note?.text || '');
  const [place, setPlace] = useState(note ? null : initialPlace); // null: an edit that keeps the note's place
  const [files, setFiles] = useState([]); // new attachments [{ key, file, url, kind, name }]
  const [paths, setPaths] = useState([]); // files on the Mac dropped from Finder [{ key, path, kind, name }]
  const [removed, setRemoved] = useState([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(!!note || sheet);
  const [over, setOver] = useState(false);
  const root = useRef(null);
  const ta = useRef(null);
  const picker = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  const addFiles = (list) => {
    const add = [...list].filter((f) => f && f.size > 0).map((f) => {
      const name = fileName(f);
      const file = f.name === name ? f : new File([f], name, { type: f.type });
      return { key: `${name}:${Math.random()}`, file, name, kind: kindOfFile(file), url: URL.createObjectURL(file) };
    });
    if (!add.length) return;
    setFiles((xs) => [...xs, ...add]);
    setOpen(true);
  };
  const rec = useRecorder((f) => addFiles([f]));

  useEffect(() => () => filesRef.current.forEach((f) => URL.revokeObjectURL(f.url)), []);
  useEffect(() => {
    if (autoFocus) ta.current?.focus();
  }, [autoFocus]);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 360)}px`;
  }, [text, open]);
  // Real.app: files dragged in from Finder arrive as paths (terminals.js dropPaths → 'orbit-paths' on this element).
  useEffect(() => {
    const el = root.current;
    const onPaths = (e) => {
      setPaths((xs) => [...xs, ...e.detail.map((p) => ({ key: `${p}:${Math.random()}`, path: p, kind: kindOfPath(p), name: baseName(p) }))]);
      setOpen(true);
    };
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, []);

  const kept = note ? note.attachments.filter((f) => !removed.includes(f.name)) : [];
  const empty = !text.trim() && !files.length && !paths.length && !kept.length;
  const dirty = note ? text !== note.text || place !== null || files.length || paths.length || removed.length : !empty;
  const editing = open || !!note || !empty || rec.recording || sheet;

  // A new note folds back to one line when the user clicks elsewhere and has written nothing. On the click, not the
  // press: folding moves the feed up, and a press that moved it would lose the click it started (Add to chat).
  useEffect(() => {
    if (note || !open || sheet) return;
    const onClick = (e) => {
      if (root.current?.contains(e.target) || e.target.closest?.('.palette, .context-menu')) return;
      if (empty && !rec.recording) setOpen(false);
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [note, open, empty, rec.recording, sheet]);

  const reset = () => {
    files.forEach((f) => URL.revokeObjectURL(f.url));
    setText('');
    setFiles([]);
    setPaths([]);
    setRemoved([]);
    setPlace(initialPlace);
  };
  const save = async () => {
    if (busy || rec.recording) return;
    if (note && !dirty) return onDone?.(note);
    if (!note && empty) return;
    setBusy(true);
    const r = await saveNote({ id: note?.id, text, place: place ?? undefined, files: files.map((f) => f.file), paths: paths.map((p) => p.path), removed });
    setBusy(false);
    if (!r) return;
    if (!note) {
      reset();
      ta.current?.focus();
    }
    onDone?.(r);
  };
  const cancel = () => {
    if (rec.recording) rec.stop(true);
    if (note) return onCancel?.();
    if (empty) {
      setOpen(false);
      ta.current?.blur();
    }
  };
  if (actionsRef) actionsRef.current = { save: () => (rec.recording ? rec.stop() : !note && empty ? onCancel?.() : save()), busy };
  const onKey = (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      save();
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
  const others = [
    ...kept.filter((f) => f.kind !== 'image').map((f) => ({ key: `k:${f.name}`, kind: f.kind, name: f.name, src: noteFileUrl(note, f), remove: () => setRemoved((r) => [...r, f.name]) })),
    ...files.filter((f) => f.kind !== 'image').map((f) => ({ key: f.key, kind: f.kind, name: f.name, src: f.url, remove: () => dropFile(f.key) })),
    ...paths.map((p) => ({ key: p.key, kind: 'path', name: p.name, remove: () => setPaths((xs) => xs.filter((x) => x.key !== p.key)) })),
  ];
  function dropFile(key) {
    setFiles((xs) => {
      const f = xs.find((x) => x.key === key);
      if (f) URL.revokeObjectURL(f.url);
      return xs.filter((x) => x.key !== key);
    });
  }

  return (
    <div
      ref={root}
      data-path-drop=""
      className={cx('jn-editor', editing && 'open', over && 'over', note && 'editing', sheet && 'sheet', className)}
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
      {pictures.length > 0 && (
        <div className="jn-thumbs">
          {pictures.map((p) => (
            <div key={p.key} className="jn-thumb">
              <img src={p.src} alt={p.name} draggable={false} />
              <button type="button" className="jn-x" aria-label={`Remove ${p.name}`} onClick={p.remove}>
                <Icon name="close" size={10} />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={ta}
        className="jn-text"
        value={text}
        rows={1}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        onPaste={onPaste}
        aria-label={note ? 'Note text' : 'New note'}
      />
      {others.length > 0 && (
        <div className="jn-files">
          {others.map((f) =>
            f.kind === 'audio' ? (
              <AudioPill key={f.key} src={f.src} name={f.name} onRemove={f.remove} />
            ) : (
              <span key={f.key} className="jn-file" title={f.name}>
                <Icon name="file" size={12} />
                <span className="jn-file-name">{f.name}</span>
                <button type="button" className="jn-x" aria-label={`Remove ${f.name}`} onClick={f.remove}>
                  <Icon name="close" size={10} />
                </button>
              </span>
            ),
          )}
        </div>
      )}
      {editing && (
        <div className="jn-tools">
          {rec.recording ? (
            <div className="jn-rec">
              <span className="jn-rec-dot" />
              <span className="jn-rec-time">{fmtTime(rec.seconds)}</span>
              <button type="button" className="jn-tool" title="Discard the recording" onMouseDown={(e) => e.preventDefault()} onClick={() => rec.stop(true)}>
                <Icon name="trash" size={14} />
              </button>
              <button type="button" className="jn-rec-stop" title="Stop and attach" onMouseDown={(e) => e.preventDefault()} onClick={() => rec.stop()}>
                <Icon name="stop" size={11} /> Done
              </button>
            </div>
          ) : (
            <>
              <button type="button" className="jn-tool" title="Add pictures (or paste, or drop them here)" onMouseDown={(e) => e.preventDefault()} onClick={() => picker.current?.click()}>
                <Icon name="image" size={15} />
              </button>
              <button
                type="button"
                className={cx('jn-tool', !rec.available && 'off')}
                title={rec.available ? 'Record a voice note' : RECORD_HINT}
                onMouseDown={(e) => e.preventDefault()}
                onClick={rec.start}
              >
                <Icon name="mic" size={15} />
              </button>
              <PlaceChip place={place} current={note ? { spaceId: note.spaceId, projectId: note.projectId, agentId: note.agentId, agentName: note.agentName } : null} onPick={setPlace} />
            </>
          )}
          <span className="jn-grow" />
          {note && !sheet && (
            <button type="button" className="jn-btn ghost" onClick={cancel}>
              Cancel
            </button>
          )}
          {!sheet && (
            <button
              type="button"
              className="jn-btn primary"
              disabled={busy || rec.recording || (note ? !dirty || empty : empty)}
              title={`${note ? 'Save' : 'Add the note'} (${MOD}↵)`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={save}
            >
              {busy ? <Spinner size={10} /> : note ? 'Save' : 'Add'}
            </button>
          )}
          {sheet && busy && <Spinner size={12} />}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        accept="image/*,audio/*"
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

// ------------------------------------------------------------------ card

export function noteMenuItems(note, { onEdit } = {}) {
  const a = activeAgent();
  const own = note.agentId && note.agentId !== a?.id ? agentById(note.agentId) : null;
  return [
    { label: a ? `Add to ${a.name}` : 'Add to Chat', run: () => addNotesToChat([note]), disabled: !a },
    own && { label: `Add to ${own.name}`, run: () => addNotesToChat([note], own.id) },
    { separator: true },
    onEdit && { label: 'Edit', run: onEdit },
    { label: 'Move to…', run: () => moveNotePicked(note) },
    { label: 'Place Automatically', run: () => moveNote(note.id, 'auto'), disabled: !note.text.trim() || note.placing },
    { label: 'Copy Text', run: () => copyText(note.text), disabled: !note.text.trim() },
    { separator: true },
    { label: 'Delete…', run: () => deleteNote(note.id) },
  ].filter(Boolean);
}

export async function moveNotePicked(note) {
  const r = await pickNotePlace({ title: 'Move the note to…', current: note });
  if (r) moveNote(note.id, r);
}

export function NoteCard({ note, onOpenImage, chatName, compact = false, onTap, dayShown = false }) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const textRef = useRef(null);
  const [long, setLong] = useState(false);
  const files = note.attachments;
  const images = files.filter((f) => f.kind === 'image').map((f) => ({ key: f.name, src: noteFileUrl(note, f), name: f.name }));
  const audio = files.filter((f) => f.kind === 'audio');
  const other = files.filter((f) => f.kind === 'file');
  useLayoutEffect(() => {
    const el = textRef.current;
    if (el && !expanded) setLong(el.scrollHeight > el.clientHeight + 2);
  }, [note.text, expanded, editing]);
  // Real.app: files from Finder dropped on a card are added to it.
  const cardRef = useRef(null);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const onPaths = (e) => saveNote({ id: note.id, text: note.text, paths: e.detail });
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, [note.id, note.text]);

  if (editing) {
    return <NoteEditor note={note} autoFocus={1} className="jn-card-editor" onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />;
  }
  const menu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect?.();
    const x = e.type === 'contextmenu' ? e.clientX : r.right - 190;
    const y = e.type === 'contextmenu' ? e.clientY : r.bottom + 4;
    openContextMenu(x, y, noteMenuItems(note, { onEdit: () => setEditing(true) }));
  };
  return (
    <article
      ref={cardRef}
      data-path-drop=""
      data-note={note.id}
      className={cx('jn-card', note.placing && 'placing', compact && 'compact')}
      onContextMenu={menu}
      onDoubleClick={() => !onTap && setEditing(true)}
      onClick={onTap ? () => onTap(note) : undefined}
    >
      <NoteMedia images={images} onOpen={onOpenImage} />
      {note.text.trim() && (
        <div ref={textRef} className={cx('jn-body', !expanded && 'clamp')}>
          {note.text}
        </div>
      )}
      {long && !expanded && (
        <button type="button" className="jn-more-link" onClick={(e) => (e.stopPropagation(), setExpanded(true))}>
          more
        </button>
      )}
      {(audio.length > 0 || other.length > 0) && (
        <div className="jn-files">
          {audio.map((f) => (
            <AudioPill key={f.name} src={noteFileUrl(note, f)} name={f.name} />
          ))}
          {other.map((f) => (
            <a key={f.name} className="jn-file" href={noteFileUrl(note, f)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title={f.path}>
              <Icon name="file" size={12} />
              <span className="jn-file-name">{f.name}</span>
            </a>
          ))}
        </div>
      )}
      <footer className="jn-foot">
        <NotePlace note={note} onMove={() => moveNotePicked(note)} />
        <span className="jn-time" title={new Date(note.createdAt).toLocaleString('en-US')}>
          {dayShown ? timeOf(note.createdAt) : whenOf(note.createdAt)}
        </span>
      </footer>
      {!onTap && (
        <div className="jn-actions">
          <button
            type="button"
            className="jn-act"
            title={chatName ? `Add to ${chatName}: into its input, not sent` : 'Open a chat to add the note to it'}
            disabled={!chatName}
            onClick={(e) => (e.stopPropagation(), addNotesToChat([note]))}
          >
            <Icon name="insert" size={13} />
          </button>
          <button type="button" className="jn-act" title="More" onClick={menu}>
            <Icon name="more" size={13} />
          </button>
        </div>
      )}
    </article>
  );
}

// ------------------------------------------------------------------ desktop panel

function Section({ title, sub, accent, notes, chatName, onOpenImage, addAll }) {
  if (!notes.length) return null;
  return (
    <section className="jn-section" style={accent ? { '--space': accent } : undefined}>
      <header className="jn-section-head">
        <span className="jn-section-title">{title}</span>
        {sub && <span className="jn-section-sub">{sub}</span>}
        <span className="jn-grow" />
        {addAll && notes.length > 1 && chatName && (
          <button type="button" className="jn-link" onClick={() => addNotesToChat(notes)} title={`Add all ${notes.length} to ${chatName}: into its input, not sent`}>
            Add all
          </button>
        )}
      </header>
      {notes.map((n) => (
        <NoteCard key={n.id} note={n} chatName={chatName} onOpenImage={onOpenImage} />
      ))}
    </section>
  );
}

export function JournalPanel() {
  const notes = useApp((s) => s.notes);
  const loaded = useApp((s) => s.notesLoaded);
  const spaces = useApp((s) => s.spaces);
  const agents = useApp((s) => s.agents);
  const theme = useApp((s) => s.resolvedTheme);
  const scope = useApp((s) => s.journalView);
  const focusNonce = useApp((s) => s.journalFocus);
  const spaceId = useApp((s) => s.selectedSpaceId);
  const chatId = useApp((s) => activeAgent(s)?.id || null);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [recent, setRecent] = useState([]); // notes added here this time: shown on top until they are in view
  const [openImage, viewer] = useImageViewer();
  const q = query.trim();

  const here = useMemo(() => notesHere({ notes, agents, spaces }, { spaceId, agentId: chatId }), [notes, agents, spaces, spaceId, chatId]);
  const chat = here.agent;
  const space = here.spaceId ? spaces.find((x) => x.id === here.spaceId) : null;
  const accent = space ? spaceAccent(spaces, space.id, theme) : undefined;

  const shownHere = new Set([...here.chat, ...here.project, ...here.space, ...here.unsorted].map((n) => n.id));
  const justAdded = recent.map((id) => notes.find((n) => n.id === id)).filter((n) => n && !shownHere.has(n.id));
  useEffect(() => setRecent([]), [chatId, spaceId]);

  const list = q || scope === 'all' || !(chat || space) ? notes.filter((n) => matchesNote(n, q)) : null;
  const hereCount = shownHere.size + justAdded.length;

  return (
    <aside className="journal-panel" aria-label="AJournal" data-path-drop="">
      <header className="jn-head">
        <span className="jn-title">AJournal</span>
        <div className="jn-seg" role="tablist">
          <button type="button" role="tab" aria-selected={scope === 'all'} className={cx(scope === 'all' && 'on')} title="Every note, by day" onClick={() => setJournalScope('all')}>
            All notes
          </button>
          {(chat || space) && (
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'here'}
              className={cx('jn-seg-here', scope === 'here' && 'on')}
              style={accent ? { '--space': accent } : undefined}
              title={chat ? `Notes about ${chat.name}, its project and ${space?.title || 'its Space'}` : `Notes in ${space.title}`}
              onClick={() => setJournalScope('here')}
            >
              <span className="jn-dot" />
              <span className="jn-seg-label">{chat ? chat.name : space.title}</span>
            </button>
          )}
        </div>
        <span className="jn-grow" />
        <button type="button" className={cx('jn-icon', searching && 'on')} title="Search notes" onClick={() => (setSearching((x) => !x), setQuery(''))}>
          <Icon name="search" size={14} />
        </button>
        <button type="button" className="jn-icon" title={`Close${isMac ? ` (${MOD}J)` : ''}`} onClick={() => toggleJournal(false)}>
          <Icon name="close" size={14} />
        </button>
      </header>
      {searching && (
        <div className="jn-search">
          <Icon name="search" size={12} />
          <input autoFocus value={query} placeholder="Search all notes" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setSearching(false), setQuery(''))} />
        </div>
      )}
      <div className="jn-compose">
        <NoteEditor
          autoFocus={focusNonce}
          onDone={(n) => n && setRecent((r) => [n.id, ...r.filter((x) => x !== n.id)].slice(0, 5))}
        />
      </div>
      <div className="jn-feed">
        {!loaded ? (
          <div className="jn-empty">
            <Spinner size={12} />
          </div>
        ) : list ? (
          list.length ? (
            groupByDay(list).map((g) => (
              <section key={g.key} className="jn-section">
                <header className="jn-section-head day">
                  <span className="jn-section-title">{g.label}</span>
                </header>
                {g.notes.map((n) => (
                  <NoteCard key={n.id} note={n} chatName={chat?.name} onOpenImage={openImage} dayShown />
                ))}
              </section>
            ))
          ) : (
            <div className="jn-empty">
              <div className="jn-empty-title">{q ? 'No notes match' : 'No notes yet'}</div>
              {!q && <div>Write one above. Leave the place on Auto and Real files it in the right Space, project or chat.</div>}
            </div>
          )
        ) : (
          <>
            <Section title="Just added" notes={justAdded} chatName={chat?.name} onOpenImage={openImage} />
            {chat && <Section title="This chat" sub={chat.name} accent={accent} notes={here.chat} chatName={chat.name} onOpenImage={openImage} addAll />}
            {here.projectId && space && (
              <Section title={projectTitle(space, here.projectId)} sub="project" accent={accent} notes={here.project} chatName={chat?.name} onOpenImage={openImage} addAll />
            )}
            {space && <Section title={space.title} sub="General" accent={accent} notes={here.space} chatName={chat?.name} onOpenImage={openImage} addAll />}
            <Section title="Unsorted" notes={here.unsorted} chatName={chat?.name} onOpenImage={openImage} />
            {!hereCount && (
              <div className="jn-empty">
                <div className="jn-empty-title">Nothing here yet</div>
                <div>
                  {chat ? `Notes about ${chat.name}, its project and ${space?.title || 'its Space'} show up here.` : space ? `Notes in ${space.title} show up here.` : 'Notes show up here.'}{' '}
                  <button type="button" className="jn-link" onClick={() => setJournalScope('all')}>
                    Show all notes
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {viewer}
    </aside>
  );
}

// The activity bar's count: notes about the focused chat (its own and its project's).
export function useChatNoteCount() {
  return useApp((s) => {
    const a = activeAgent(s);
    if (!a) return 0;
    return s.notes.filter((n) => n.agentId === a.id || (a.projectId && n.spaceId === a.spaceId && n.projectId === a.projectId)).length;
  });
}

// ------------------------------------------------------------------ phone

// The Journal screen: Spaces as chips, the notes by day, a big + at the bottom.
export function MobileJournalBody({ filter = 'all', onFilter, searching = false }) {
  const notes = useApp((s) => s.notes);
  const loaded = useApp((s) => s.notesLoaded);
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const theme = useApp((s) => s.resolvedTheme);
  const [query, setQuery] = useState('');
  const [openImage, viewer] = useImageViewer();
  const list = visibleSpaces({ spaces, settings: { showOther } }).filter((x) => x.id !== 'other');
  const unsorted = notes.some((n) => !n.spaceId);
  const shown = notes
    .filter((n) => (filter === 'all' ? true : filter === 'unsorted' ? !n.spaceId : n.spaceId === filter))
    .filter((n) => matchesNote(n, searching ? query.trim() : ''));
  const chip = (id, label, accent) => (
    <button key={id} type="button" className={cx('jn-m-chip', filter === id && 'on')} style={accent ? { '--space': accent } : undefined} onClick={() => onFilter(id)}>
      {accent && <span className="jn-dot" />}
      {label}
    </button>
  );
  return (
    <>
      <div className="jn-m-chips">
        {chip('all', 'All')}
        {list.map((sp) => chip(sp.id, sp.title, spaceAccent(spaces, sp.id, theme)))}
        {unsorted && chip('unsorted', 'Unsorted')}
      </div>
      {searching && (
        <div className="jn-search jn-m-search">
          <Icon name="search" size={14} />
          <input autoFocus value={query} placeholder="Search notes" onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" />
        </div>
      )}
      <div className="m-scroll jn-m-feed">
        {!loaded ? (
          <div className="jn-empty">
            <Spinner size={14} />
          </div>
        ) : shown.length ? (
          groupByDay(shown).map((g) => (
            <section key={g.key} className="jn-m-group">
              <h2 className="jn-m-day">{g.label}</h2>
              {g.notes.map((n) => (
                <NoteCard key={n.id} note={n} dayShown onOpenImage={openImage} onTap={() => openNoteSheet({ id: n.id })} />
              ))}
            </section>
          ))
        ) : (
          <div className="jn-empty jn-m-empty">
            <div className="jn-m-empty-icon">
              <Icon name="journal" size={30} strokeWidth={1.2} />
            </div>
            <div className="jn-empty-title">{searching && query.trim() ? 'No notes match' : filter === 'all' ? 'Start your journal' : 'No notes here yet'}</div>
            <div>Tap + and write. Real files the note in the right Space, project or chat, and your chats can take it in.</div>
          </div>
        )}
      </div>
      <button type="button" className="jn-fab" aria-label="New note" onClick={() => openNoteSheet()}>
        <Icon name="plus" size={26} strokeWidth={1.6} />
      </button>
      {viewer}
    </>
  );
}

// A note on the phone, full screen: write, add photos or voice, pick the place. Done saves, Cancel drops the changes.
export function NoteSheet() {
  const sheet = useApp((s) => s.noteSheet);
  const note = useApp((s) => (s.noteSheet?.id ? s.notes.find((n) => n.id === s.noteSheet.id) || null : null));
  const actions = useRef(null);
  const gone = !!sheet?.id && !note;
  useEffect(() => {
    if (gone) closeNoteSheet(); // deleted on another device
  }, [gone]);
  if (!sheet || gone) return null;
  return (
    <div className="jn-sheet" role="dialog" aria-label={note ? 'Note' : 'New note'}>
      <header className="jn-sheet-head">
        <button type="button" className="jn-sheet-btn" onClick={closeNoteSheet}>
          Cancel
        </button>
        <div className="jn-sheet-title">
          {note ? dayLabel(note.createdAt) : 'New Note'}
          {note && <small>{timeOf(note.createdAt)}</small>}
        </div>
        <button type="button" className="jn-sheet-btn done" onClick={() => actions.current?.save()}>
          Done
        </button>
      </header>
      <div className="jn-sheet-body">
        <NoteEditor
          key={sheet.nonce}
          note={note}
          sheet
          actionsRef={actions}
          initialPlace={sheet.place || 'auto'}
          autoFocus={note ? 0 : sheet.nonce}
          placeholder="What's on your mind?"
          onDone={closeNoteSheet}
          onCancel={closeNoteSheet}
        />
        {note && (
          <button
            type="button"
            className="jn-sheet-delete"
            onClick={async () => {
              if (await deleteNote(note.id)) closeNoteSheet();
            }}
          >
            Delete Note
          </button>
        )}
      </div>
    </div>
  );
}

// The chat composer's Notes: the notes about this chat, its project and its Space; a tap puts one in the message.
export function ChatNotesSheet({ agent, onPick, onClose }) {
  const notes = useApp((s) => s.notes);
  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const here = useMemo(() => notesHere({ notes, agents, spaces }, { spaceId: agent.spaceId, agentId: agent.id }), [notes, agents, spaces, agent.spaceId, agent.id]);
  const space = spaces.find((x) => x.id === agent.spaceId);
  const groups = [
    ['This chat', here.chat],
    [here.projectId && space ? projectTitle(space, here.projectId) : null, here.project],
    [space ? `${space.title} · General` : null, here.space],
  ].filter(([t, l]) => t && l.length);
  const total = groups.reduce((x, [, l]) => x + l.length, 0);
  return (
    <div className="jn-sheet jn-picker" role="dialog" aria-label="Notes">
      <header className="jn-sheet-head">
        <button type="button" className="jn-sheet-btn" onClick={onClose}>
          Close
        </button>
        <div className="jn-sheet-title">
          Notes
          <small>{agent.name}</small>
        </div>
        <button
          type="button"
          className="jn-sheet-btn done"
          onClick={() => {
            onClose();
            openNoteSheet({ place: { spaceId: agent.spaceId, projectId: agent.projectId || null, agentId: agent.id } });
          }}
        >
          New
        </button>
      </header>
      <div className="jn-sheet-body">
        {total > 0 && <div className="jn-picker-hint">Tap a note to add it to your message. Nothing is sent until you tap send.</div>}
        {groups.map(([title, list]) => (
          <section key={title} className="jn-m-group">
            <header className="jn-section-head">
              <span className="jn-section-title">{title}</span>
              <span className="jn-grow" />
              {list.length > 1 && (
                <button type="button" className="jn-link" onClick={() => onPick(list)}>
                  Add all
                </button>
              )}
            </header>
            {list.map((n) => (
              <NoteCard key={n.id} note={n} compact onTap={() => onPick([n])} />
            ))}
          </section>
        ))}
        {!total && (
          <div className="jn-empty jn-m-empty">
            <div className="jn-empty-title">No notes about this chat yet</div>
            <div>Tap New to write one here, or write it in the Journal: Real files it where it belongs.</div>
          </div>
        )}
      </div>
    </div>
  );
}

// How many notes a chat can take in: its own, its project's and its Space's General.
export function useNotesFor(agent) {
  return useApp((s) => {
    if (!agent) return 0;
    return s.notes.filter((n) => n.agentId === agent.id || (n.spaceId === agent.spaceId && !n.agentId && (!n.projectId || n.projectId === agent.projectId))).length;
  });
}
