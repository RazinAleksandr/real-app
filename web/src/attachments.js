// What goes into a chat's message beside the words: pictures, files and AJournal notes, each by its path, as when a
// file is dropped on a terminal app. Claude Code and Codex turn a picture's path into an attachment ([Image #1]). A
// note goes in as its file, written by the server (POST /api/notes/:id/for-chat): note.md, or excerpts/<hash>.md for
// a part of it. Claude Code gets `@~/…/note.md` and reads the file into the message as it is sent; Codex gets the path
// and reads it itself. The note's pictures go in beside it, as pictures; its voice notes are listed in the file.
// The page shows each of them as a chip: above the Chat view's message (Chat.jsx), in the messages sent, and over the
// reference in the terminal (terminals.js).
import { api, noteFileUrl } from './api.js';
import { getState } from './state.js';

// A path as a terminal takes it: as it is when it has no spaces or quotes, else in single quotes. A Windows path (Real
// for Windows) is quoted the way Windows Terminal pastes a dropped file: in double quotes when it has a space or a
// character a shell would read.
export const quotePath = (p) => {
  if (/^([A-Za-z]:[\\/]|\\\\)/.test(p)) return /^[^\s"'&|<>^%!;,()]+$/.test(p) ? p : `"${p}"`;
  return /^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`;
};

// A note's file in a message: <ORBIT_HOME>/journal/<id>/note.md or …/excerpts/<hash>.md, with Claude Code's "@".
export const NOTE_REF = /@?(?:~|\/)[^\s'"`]*\/journal\/([A-Za-z0-9-]{1,40})\/(note|excerpts\/([0-9a-f]{6,16}))\.md/g;
export function noteRefAt(text) {
  NOTE_REF.lastIndex = 0;
  const m = NOTE_REF.exec(text);
  return m && m.index === 0 && m[0].length === text.length ? { noteId: m[1], excerpt: m[3] || null } : null;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)$/i;
export const isImagePath = (p) => IMAGE_EXT.test(p);
const baseName = (p) => p.split('/').pop();

// The words of each part attached in this page, by its path, so its chip can quote them.
const excerptWords = new Map();

// A note's chip: its title, else its first line.
export function noteLabel(noteId, s = getState()) {
  const n = s.notes.find((x) => x.id === noteId);
  if (!n) return { title: 'Journal note', note: null };
  const first = (n.title || n.text.trim().split('\n')[0] || '').trim();
  return { title: first || 'Untitled note', note: n };
}

// The notes as attachments: each one's file, its pictures beside it.
export async function noteItems(notes) {
  const out = [];
  for (const n of notes) {
    const r = await api.noteForChat(n.id);
    const images = n.attachments.filter((f) => f.kind === 'image');
    out.push({ kind: 'note', key: `note:${n.id}`, noteId: n.id, path: r.path, chatPath: r.chatPath, images: images.map((f) => f.path), thumbs: images.map((f) => noteFileUrl(n, f)), audio: n.attachments.filter((f) => f.kind === 'audio').length });
  }
  return out;
}

// A part of a note (words selected in it) as an attachment of its own: only those words, no pictures.
export async function excerptItem(note, text) {
  const r = await api.noteForChat(note.id, text);
  excerptWords.set(r.path, text.trim());
  excerptWords.set(r.chatPath, text.trim());
  return { kind: 'excerpt', key: `excerpt:${r.path}`, noteId: note.id, path: r.path, chatPath: r.chatPath, text: text.trim(), images: [], thumbs: [] };
}

export const excerptText = (path) => excerptWords.get(path) || null;

// How a note's file is named in a message for this agent: "@~/…/note.md" in Claude Code and Qwen Code (they read the
// file as the message is sent), the path in Codex. A path with spaces goes in whole, in quotes (Qwen: without the @).
export function noteRef(item, agentKind) {
  const plain = /^[\w@%+=:,./~-]+$/.test(item.chatPath) ? item.chatPath : null;
  if (agentKind === 'codex' || agentKind === 'antigravity' || agentKind === 'kimi' || agentKind === 'opencode' || agentKind === 'orbit') return plain || quotePath(item.path);
  if (agentKind === 'qwen') return plain ? `@${plain}` : quotePath(item.path);
  return plain ? `@${plain}` : `@"${item.path}"`;
}

// The words an attachment adds to a message: a note's reference and its pictures' paths, a picture's or file's path.
export function attachmentWords(item, agentKind) {
  if (item.kind === 'note' || item.kind === 'excerpt') return [noteRef(item, agentKind), ...item.images.map(quotePath)];
  return [quotePath(item.path)];
}

// A message from the Chat view: the attachments first (as the iPhone app sends them, and so Claude Code's file list
// for "@" is closed by the words after it), then the words.
export function messageWith(items, text, agentKind) {
  const words = items.flatMap((it) => attachmentWords(it, agentKind));
  // A command or skill runs only from the start of the message: it stays first.
  const cmd = /^[/$]\S+/.exec(text.trim())?.[0] || '';
  const rest = text.trim().slice(cmd.length).trim();
  const out = [cmd, ...words, rest].filter(Boolean).join(' ');
  // Claude Code gets a one-line message as typed: "@…" last would leave its file list open, and Enter would pick from
  // it instead of sending. A space after it closes the list.
  return !rest && words.at(-1)?.startsWith('@') ? `${out} ` : out;
}

// A message as sent → its attachments (as chips) and the rest. At the start: notes' references, pictures' and files'
// paths (bare or in quotes) and Claude Code's [Image #1]; a note's reference later in the text is a chip there too
// (`parts`: the text with the references cut out, in order).
export function splitMessage(text) {
  const chips = [];
  let rest = text;
  for (;;) {
    const m = /^\s*('[^']+'|"[^"]+"|\[Image #\d+\]|\S+)/.exec(rest);
    if (!m) break;
    const word = m[1];
    const unq = /^['"]/.test(word) ? word.slice(1, -1) : word;
    const ref = noteRefAt(word);
    const own = /\/journal\/([A-Za-z0-9-]{1,40})\/[^/]+$/.exec(unq); // a picture of the note before it
    const last = chips[chips.length - 1];
    if (ref) chips.push({ kind: ref.excerpt ? 'excerpt' : 'note', noteId: ref.noteId, path: word.replace(/^@/, ''), images: [] });
    else if (own && last?.kind === 'note' && last.noteId === own[1]) last.images.push(unq);
    else if (/^\[Image #\d+\]$/.test(word)) chips.push({ kind: 'image', name: word.slice(1, -1) });
    else if (/^[~/]/.test(unq) && (isImagePath(unq) || unq.includes('/uploads/'))) chips.push({ kind: isImagePath(unq) ? 'image' : 'file', path: unq, name: baseName(unq) });
    else break;
    rest = rest.slice(m[0].length);
  }
  const parts = [];
  let last = 0;
  rest = rest.trim();
  for (const m of rest.matchAll(NOTE_REF)) {
    if (m.index > last) parts.push(rest.slice(last, m.index));
    parts.push({ kind: m[3] ? 'excerpt' : 'note', noteId: m[1], path: m[0].replace(/^@/, '') });
    last = m.index + m[0].length;
  }
  if (last < rest.length) parts.push(rest.slice(last));
  return { chips, parts };
}

// What is attached to a chat's message in its Chat view, kept until it is sent (a pasted picture's preview lives only
// as long as the page). AJournal reads it so a note is not attached twice.
const attachKey = (id) => `orbit.chatAttach.${id}`;
export function readAttached(id) {
  try {
    const list = JSON.parse(localStorage.getItem(attachKey(id)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export function saveAttached(id, items) {
  try {
    if (items.length) localStorage.setItem(attachKey(id), JSON.stringify(items.map(({ thumb, ...it }) => (thumb && !thumb.startsWith('blob:') ? { ...it, thumb } : it))));
    else localStorage.removeItem(attachKey(id));
  } catch {}
}
