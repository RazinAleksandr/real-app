// AJournal: short notes with pictures and voice, each in a Space, a project or a chat (lib/journal.js on the server).
// Laid out like Apple's Journal: a home with Insights, Places and the list of journals (All Entries, the chat you are
// in, each Space, Unsorted); a journal is its entries by month, as cards with a mosaic of pictures and voice on top.
// On the Mac it is a panel on the right (⌘J); on the phone a screen of its own (Mobile.jsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import {
  useApp, getState, toggleJournal, setJournalAt, notesHere, saveNote, moveNote, deleteNote, noteForChat, defaultNotePlace,
  openContextMenu, toast, errorToast, activeAgent, agentById, openNoteSheet, closeNoteSheet, visibleSpaces,
} from '../state.js';
import { noteFileUrl } from '../api.js';
import { cx, MOD, isMac, projectTitle, spaceAccent, initials } from '../lib.js';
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
// hideSpace: inside a Space's journal, only the project or chat.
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

function Pick({ id, on, auto, children, run }) {
  return (
    <button type="button" data-pick={id} className={cx('jn-pick', on && 'on', auto && 'auto')} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {auto && <Icon name="sparkle" size={11} />}
      {children}
    </button>
  );
}

// Where the note goes, picked in steps right under it: the Space (or Auto), then its project (Auto, General or one),
// then one of its chats (or none). place: 'auto', { within } (Auto inside that Space), { spaceId, projectId, agentId };
// null: an edit that keeps the note's own place.
function PlacePicker({ place, note, onPick }) {
  const spaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const agents = useApp((s) => s.agents);
  const theme = useApp((s) => s.resolvedTheme);
  const cur = place ?? (note?.spaceId ? { spaceId: note.spaceId, projectId: note.projectId || null, agentId: note.agentId || null } : null);
  const sp = cur && cur !== 'auto' ? spaces.find((x) => x.id === (cur.within || cur.spaceId)) || null : null;
  const projectId = sp && !cur.within ? cur.projectId || null : undefined; // undefined: Auto
  // The picked project and chat come first after Auto, General and No chat: in view without scrolling the row.
  const projects = sp ? [...new Set([...(projectId ? [projectId] : []), ...(sp.projects || []).map((p) => p.id)])] : [];
  const byRecent = (x, y) => (y.lastActive || 0) - (x.lastActive || 0);
  const chats = projectId === undefined ? [] : agents.filter((a) => a.spaceId === sp.id && !a.archived && (a.projectId || null) === projectId).sort(byRecent).slice(0, 8);
  const chat = cur?.agentId ? agentById(cur.agentId) : null;
  if (chat) chats.splice(0, chats.length, chat, ...chats.filter((a) => a !== chat));
  const at = (patch) => onPick({ spaceId: sp.id, projectId: projectId ?? null, agentId: null, ...patch });
  const summary =
    cur === 'auto' ? 'Real picks the Space, project and chat' : !sp ? 'Unsorted' : [sp.title, projectId === undefined ? 'Real picks the project' : projectId ? projectTitle(sp, projectId) : 'General', chat?.name].filter(Boolean).join(' › ');
  return (
    <div className="jn-where" style={sp ? { '--space': spaceAccent(spaces, sp.id, theme) } : undefined}>
      <div className="jn-where-head">
        Goes to <b>{summary}</b>
      </div>
      <div className="jn-where-row" aria-label="Space">
        <Pick id="space:auto" auto on={cur === 'auto'} run={() => onPick('auto')}>
          Auto
        </Pick>
        {visibleSpaces({ spaces, settings: { showOther } })
          .filter((x) => x.id !== 'other')
          .map((x) => (
            <Pick key={x.id} id={`space:${x.id}`} on={sp?.id === x.id} run={() => sp?.id !== x.id && onPick({ spaceId: x.id, projectId: null, agentId: null })}>
              {x.title}
            </Pick>
          ))}
      </div>
      {sp && (
        <div className="jn-where-row" aria-label="Project">
          <Pick id="project:auto" auto on={projectId === undefined} run={() => onPick({ within: sp.id })}>
            Auto
          </Pick>
          <Pick id="project:general" on={projectId === null} run={() => at({ projectId: null })}>
            General
          </Pick>
          {projects.map((pid) => (
            <Pick key={pid} id={`project:${pid}`} on={projectId === pid} run={() => at({ projectId: pid })}>
              {projectTitle(sp, pid)}
            </Pick>
          ))}
        </div>
      )}
      {chats.length > 0 && (
        <div className="jn-where-row" aria-label="Chat">
          <Pick id="chat:none" on={!chat} run={() => at({ agentId: null })}>
            No chat
          </Pick>
          {chats.map((a) => (
            <Pick key={a.id} id={`chat:${a.name}`} on={chat?.id === a.id} run={() => at({ agentId: a.id })}>
              {a.name}
            </Pick>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ editor

// Writing a note, new or one being changed: text, pictures (button, ⌘V, a drop), voice, and where it goes.
// sheet: the phone's full-screen note, whose Cancel and Done are in its header (actionsRef gets { save }).
export function NoteEditor({ note = null, initialPlace = 'auto', initialPaths = [], autoFocus = 0, onDone, onCancel, className, placeholder = 'Write a note…', sheet = false, actionsRef = null }) {
  const [text, setText] = useState(note?.text || '');
  const [place, setPlace] = useState(note ? null : initialPlace); // null: an edit that keeps the note's place
  const [files, setFiles] = useState([]); // new attachments [{ key, file, url, kind, name }]
  const pathItem = (p) => ({ key: `${p}:${Math.random()}`, path: p, kind: kindOfPath(p), name: baseName(p) });
  const [paths, setPaths] = useState(() => initialPaths.map(pathItem)); // files on the Mac dropped from Finder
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
      setPaths((xs) => [...xs, ...e.detail.map(pathItem)]);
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
    <>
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
    <PlacePicker place={place} note={note} onPick={setPlace} />
    </>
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
      place: whole ? { within: sp.id } : { spaceId: sp.id, projectId: at.project, agentId: null },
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

// A voice note as a tile: play, its length, its waveform (tap it to seek).
export function VoiceTile({ src, name = '', small = false, wide = false }) {
  const ref = useRef(null);
  const wave = useWaveform(src, name);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(NaN);
  const length = Number.isFinite(dur) ? dur : wave.duration;
  const n = small ? 16 : wide ? 56 : 34;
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
    <div className={cx('jn-voice', small && 'small', playing && 'playing')} onClick={(e) => e.stopPropagation()}>
      <div className="jn-voice-head">
        <button type="button" className="jn-voice-play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          <Icon name={playing ? 'pause' : 'play'} size={small ? 12 : 14} />
        </button>
        <span className="jn-voice-time">{fmtTime(playing || t ? t : length)}</span>
      </div>
      <div className="jn-voice-wave" onClick={seek} aria-hidden>
        {bars.map((b, i) => (
          <span key={i} className={i / n < pct ? 'on' : ''} style={{ height: `${Math.round(10 + b * 90)}%` }} />
        ))}
      </div>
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

// Pictures and voice of an entry as a mosaic: one wide; two side by side; three: a big one and two beside it; four:
// a big one, a wide one and two small ones; more: two to a row.
const SPAN = (i, n, kind) => {
  if (n === 1) return [4, kind === 'image' ? 3 : 2];
  if (n === 2) return [2, 2];
  if (i === 0) return [2, 2];
  if (n === 3 || i === 1) return [2, 1];
  if (i < 4) return [1, 1];
  return [(n - 4) % 2 === 1 && i === n - 1 ? 4 : 2, 1];
};
export function MediaMosaic({ note, onOpenImage, max = 8 }) {
  const media = note.attachments.filter((f) => f.kind === 'image' || f.kind === 'audio');
  if (!media.length) return null;
  const shown = media.slice(0, max);
  const n = shown.length;
  const images = media.filter((f) => f.kind === 'image').map((f) => ({ key: f.name, src: noteFileUrl(note, f), name: f.name }));
  return (
    <div className="jn-mosaic">
      {shown.map((f, i) => {
        const [c, r] = SPAN(i, n, f.kind);
        const more = i === n - 1 && media.length > n ? media.length - n : 0;
        const style = { gridColumn: `span ${c}`, gridRow: `span ${r}` };
        if (f.kind === 'audio') {
          return (
            <div key={f.name} className="jn-tile" style={style}>
              <VoiceTile src={noteFileUrl(note, f)} name={f.name} small={c === 1} wide={c === 4} />
              {more > 0 && <span className="jn-more">+{more}</span>}
            </div>
          );
        }
        const im = images.find((x) => x.key === f.name);
        return (
          <button type="button" key={f.name} className="jn-tile img" style={style} onClick={(e) => (e.stopPropagation(), onOpenImage?.(im, images))}>
            <img src={im.src} alt={f.name} loading="lazy" draggable={false} />
            {more > 0 && <span className="jn-more">+{more}</span>}
          </button>
        );
      })}
    </div>
  );
}

// An entry's text: a short first line as its title, then paragraphs and lists (- or 1.).
function EntryText({ text, clamp = true }) {
  const body = useRef(null);
  const [cut, setCut] = useState(false); // longer than the card shows: fade its last line
  useLayoutEffect(() => {
    const el = body.current;
    setCut(!!el && clamp && el.scrollHeight > el.clientHeight + 1);
  }, [text, clamp]);
  const lines = text.replace(/\s+$/, '').split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return null;
  const title = lines[first].trim().length <= 80 ? lines[first].trim() : null;
  const blocks = [];
  let list = null;
  for (const raw of lines.slice(title ? first + 1 : first)) {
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

export function noteMenuItems(note) {
  const a = activeAgent();
  const own = note.agentId && note.agentId !== a?.id ? agentById(note.agentId) : null;
  return [
    a && { label: `Add to ${a.name}`, run: () => addNotesToChat([note]) },
    own && { label: `Add to ${own.name}`, run: () => addNotesToChat([note], own.id) },
    (a || own) && { separator: true },
    { label: 'Edit', run: () => openNoteSheet({ id: note.id }) },
    { label: 'Move to…', run: () => openNoteSheet({ id: note.id }) },
    { label: 'Place Automatically', run: () => moveNote(note.id, 'auto'), disabled: !note.text.trim() || note.placing },
    { label: 'Copy Text', run: () => copyText(note.text), disabled: !note.text.trim() },
    { separator: true },
    { label: 'Delete…', run: () => deleteNote(note.id) },
  ].filter(Boolean);
}

// One entry: pictures and voice on top, the title and text, then the date, its place and ⋯ under a hairline.
export function EntryCard({ note, onOpenImage, chatName = null, hideSpace = false, onTap = null, compact = false }) {
  const files = note.attachments.filter((f) => f.kind === 'file');
  const cardRef = useRef(null);
  // Real.app: files from Finder dropped on an entry are added to it.
  useEffect(() => {
    const el = cardRef.current;
    if (!el || onTap) return;
    const onPaths = (e) => saveNote({ id: note.id, text: note.text, paths: e.detail });
    el.addEventListener('orbit-paths', onPaths);
    return () => el.removeEventListener('orbit-paths', onPaths);
  }, [note.id, note.text, onTap]);
  const menu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.type === 'contextmenu' ? e.clientX : r.right - 200;
    const y = e.type === 'contextmenu' ? e.clientY : r.bottom + 4;
    openContextMenu(x, y, noteMenuItems(note));
  };
  const open = () => (onTap ? onTap(note) : openNoteSheet({ id: note.id }));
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
      <MediaMosaic note={note} onOpenImage={onOpenImage} max={compact ? 4 : 8} />
      <EntryText text={note.text} clamp />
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
          <button type="button" className="jn-entry-btn" title={`Add to ${chatName}: into its input, not sent`} onClick={(e) => (e.stopPropagation(), addNotesToChat([note]))}>
            <Icon name="insert" size={14} />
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

function Insights({ notes }) {
  const i = insightsOf(notes);
  return (
    <section className="jn-insights" aria-label="Insights">
      <div className="jn-card-title">Insights</div>
      <div className="jn-insights-body">
        <div className="jn-streak">
          <span className="jn-streak-n">{i.streak}</span>
          <span className="jn-streak-label">
            {i.streak === 1 ? 'Week' : 'Weeks'} <span>Streak</span>
          </span>
        </div>
        <div className="jn-stats">
          <div>
            <b>
              <Icon name="journal" size={13} /> {i.entries}
            </b>
            <span>{i.entries === 1 ? 'Entry' : 'Entries'} This Year</span>
          </div>
          <div>
            <b>
              <Icon name="grid" size={13} /> {i.days}
            </b>
            <span>{i.days === 1 ? 'Day' : 'Days'} Journaled</span>
          </div>
        </div>
      </div>
    </section>
  );
}

// Places: where the notes are, each Space a circle as large as its share of them. A tap opens its journal.
const ROW_Y = [0.6, 0.44, 0.66, 0.46, 0.62, 0.48];
function Places({ notes, spaces, accentOf, onOpen }) {
  const list = spaces
    .map((sp) => ({ sp, n: notes.filter((x) => x.spaceId === sp.id).length }))
    .filter((x) => x.n > 0)
    .sort((x, y) => y.n - x.n)
    .slice(0, ROW_Y.length);
  const W = 320;
  const H = 150;
  const top = list[0]?.n || 1;
  const cell = W / Math.max(list.length, 3);
  const left = (W - cell * list.length) / 2;
  return (
    <section className="jn-places" aria-label="Places">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
        <g className="jn-contours">
          <path d="M-10 40 C 60 10, 120 70, 200 35 S 300 10, 340 50" />
          <path d="M-10 80 C 50 55, 110 120, 190 80 S 290 60, 340 95" />
          <path d="M-10 125 C 70 100, 140 160, 220 120 S 300 110, 340 140" />
          <path d="M60 -10 C 80 40, 40 90, 90 160" />
          <path d="M240 -10 C 220 50, 270 100, 235 160" />
        </g>
        {list.map(({ sp, n }, i) => {
          const r = Math.min(cell * 0.42, 14 + 24 * Math.sqrt(n / top));
          const accent = accentOf(sp.id);
          return (
            <g key={sp.id} className="jn-place-dot" transform={`translate(${left + cell * (i + 0.5)} ${ROW_Y[i] * H})`} onClick={() => onOpen({ kind: 'space', id: sp.id })}>
              <circle r={r + 6} fill={accent} opacity="0.18" />
              <circle r={r} fill={accent} opacity="0.85" />
              <text y={r > 26 ? -2 : 5} textAnchor="middle" className="jn-place-n">
                {n}
              </text>
              {r > 26 && (
                <text y="13" textAnchor="middle" className="jn-place-name">
                  {sp.title.length > 12 ? `${sp.title.slice(0, 11)}…` : sp.title}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="jn-card-title">Places</div>
      {!list.length && <div className="jn-places-empty">Your notes’ Spaces show up here</div>}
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

// The home: Insights, Places, the journals (All Entries, each Space, Unsorted). A Space opens its projects, a project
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
        <Places notes={notes} spaces={list} accentOf={(id) => spaceAccent(spaces, id, theme)} onOpen={onOpen} />
        <div className="jn-list-head">Journals</div>
        <div className="jn-list">
          <Row testid="all" icon={<Icon name="grid" size={20} />} label="All Entries" count={notes.length} onClick={() => onOpen({ kind: 'all' })} />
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
          {unsorted > 0 && <Row testid="unsorted" icon={<Icon name="inbox" size={19} />} label="Unsorted" count={unsorted} onClick={() => onOpen({ kind: 'unsorted' })} />}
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
      <button type="button" className="jn-fab" aria-label="New entry" title={`New entry: Real files it in ${space.title}’s project`} onClick={() => openNoteSheet({ place: { within: space.id } })}>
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
      <button type="button" className="jn-fab" aria-label="New entry" title="New entry" onClick={() => openNoteSheet({ place: j.place || defaultNotePlace() })}>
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
      openNoteSheet({ place: j?.place || defaultNotePlace(), paths: e.detail });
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
      <NoteSheet inPanel />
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

// A note open over the journal (the whole screen on the phone): write, add pictures or voice, pick the place.
// Done saves, Cancel drops the changes.
export function NoteSheet({ inPanel = false }) {
  const sheet = useApp((s) => s.noteSheet);
  const note = useApp((s) => (s.noteSheet?.id ? s.notes.find((n) => n.id === s.noteSheet.id) || null : null));
  const actions = useRef(null);
  const gone = !!sheet?.id && !note;
  useEffect(() => {
    if (gone) closeNoteSheet(); // deleted on another device
  }, [gone]);
  if (!sheet || gone) return null;
  return (
    <div className={cx('jn-sheet', inPanel && 'in-panel')} role="dialog" aria-label={note ? 'Entry' : 'New entry'}>
      <header className="jn-sheet-head">
        <button type="button" className="jn-sheet-btn" onClick={closeNoteSheet}>
          Cancel
        </button>
        <div className="jn-sheet-title">
          {note ? dayLabel(note.createdAt) : 'New Entry'}
          <small>{note ? timeOf(note.createdAt) : dayLabel(Date.now())}</small>
        </div>
        <button type="button" className="jn-sheet-btn done" title={`Done (${MOD}↵)`} onClick={() => actions.current?.save()}>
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
          initialPaths={sheet.paths || []}
          autoFocus={note ? 0 : sheet.nonce}
          placeholder="Start writing…"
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
            Delete Entry
          </button>
        )}
      </div>
    </div>
  );
}

// The chat composer's Notes (phone): the entries about this chat, its project and its Space; a tap puts one in the
// message.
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
            if (!getState().isMobile) toggleJournal(true); // the Mac's note opens over the AJournal panel
            openNoteSheet({ place: { spaceId: agent.spaceId, projectId: agent.projectId || null, agentId: agent.id } });
          }}
        >
          New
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
            <div className="jn-empty-title">No entries about this chat yet</div>
            <div>Tap New to write one here, or write it in AJournal: Real files it where it belongs.</div>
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
