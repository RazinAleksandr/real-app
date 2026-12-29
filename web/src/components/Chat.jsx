// The phone chat view: a chat's transcript as normalized messages (GET /api/agents/:id/messages, polled while open)
// and a composer that sends through POST /api/agents/:id/send. Agent-neutral: it only reads the normalized messages.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from './Markdown.jsx';
import Icon from '../icons.jsx';
import { api, uploadFile } from '../api.js';
import { openContextMenu, deliverText, errorToast, useApp, branchSource, openAgent, captureQuote } from '../state.js';
import { pastedFiles, uploadName } from '../terminals.js';
import { noteItems, messageWith, isImagePath, readAttached, saveAttached } from '../attachments.js';
import { AttachTray, SentText } from './Attachments.jsx';
import { MOD, cx, hostName } from '../lib.js';
import { Spinner } from './common.jsx';
import { ChatNotesSheet, useNotesFor } from './Journal.jsx';

const POLL_MS = 1500;
const FAST_POLL_MS = 700;
const POLL_ERROR_MS = 5000;
const PENDING_MS = 20000;
const DOWN = '\x1b[B';

// raw keys for the key row (phone keyboards lack them)
export const KEYS = [
  ['Esc', '\x1b'],
  ['↑', '\x1b[A'],
  ['↓', DOWN],
  ['Enter', '\r'],
  ['Tab', '\t'],
  ['⇧Tab', '\x1b[Z'],
  ['^C', '\x03'],
];

const VIA = { attach: 'background', resume: 'asleep — will wake on send', vscode: 'open in VS Code' };
export const viaLabel = (sendVia) => VIA[sendVia] || 'read-only';

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ');

function sendError(e) {
  if (e?.code === 'live_elsewhere' || e?.code === 'not_reachable') return `This chat is open in a terminal Real can’t reach. Open it on the ${hostName()}.`;
  return e?.message || 'Could not send.';
}

// ---------------------------------------------------------------- data

// Messages of one chat. While `live`, polls `after=<cursor>` every 1.5 s, or 0.7 s while the chat works (`fast`), so its
// steps and replies show soon after the transcript has them (paused while the page is hidden).
export function useChat(id, live, fast = false) {
  const quick = useRef(fast);
  quick.current = fast;
  const [st, setSt] = useState({ messages: [], hasMore: false, sendVia: undefined, reason: null, live: null, loaded: false, error: null });
  const [pending, setPending] = useState([]); // sent, not in the transcript yet
  const cursor = useRef(null);
  const pollNow = useRef(() => {});

  const apply = useCallback((res, mode) => {
    setSt((s) => {
      const incoming = res.messages || [];
      let messages = s.messages;
      if (mode === 'initial' || res.reset) messages = incoming;
      else if (mode === 'before') {
        const have = new Set(s.messages.map((m) => m.id));
        messages = [...incoming.filter((m) => !have.has(m.id)), ...s.messages];
      } else if (incoming.length) {
        // a known id is an update (a tool's result arrived): replace it in place
        const at = new Map(s.messages.map((m, i) => [m.id, i]));
        messages = [...s.messages];
        for (const m of incoming) {
          if (at.has(m.id)) messages[at.get(m.id)] = m;
          else {
            at.set(m.id, messages.length);
            messages.push(m);
          }
        }
      }
      const sendVia = mode === 'before' || res.sendVia === undefined ? s.sendVia : res.sendVia;
      const reason = mode === 'before' || res.reason === undefined ? s.reason : res.reason;
      const hasMore = mode === 'after' && !res.reset ? s.hasMore : !!res.hasMore;
      // what a working chat does now, between the blocks of its transcript ("Running npm test")
      const live = mode === 'before' ? s.live : res.live?.detail || null;
      if (messages === s.messages && sendVia === s.sendVia && reason === s.reason && hasMore === s.hasMore && live === s.live && s.loaded && !s.error) return s;
      return { messages, hasMore, sendVia, reason, live, loaded: true, error: null };
    });
  }, []);

  useEffect(() => {
    if (!live) return undefined;
    let stop = false;
    let timer = null;
    let busy = false;
    const tick = async () => {
      timer = null;
      if (stop || busy || document.hidden) return;
      busy = true;
      let wait = quick.current ? FAST_POLL_MS : POLL_MS;
      try {
        const first = cursor.current == null;
        const res = await api.messages(id, first ? { limit: 150 } : { after: cursor.current });
        if (stop) return;
        if (res?.cursor != null) cursor.current = res.cursor; // `before` pages answer cursor:null
        apply(res || {}, first ? 'initial' : 'after');
      } catch (e) {
        if (stop) return;
        wait = POLL_ERROR_MS;
        setSt((s) => ({ ...s, error: e }));
      } finally {
        busy = false;
      }
      if (!stop && !timer) timer = setTimeout(tick, wait);
    };
    pollNow.current = () => {
      clearTimeout(timer);
      timer = null;
      tick();
    };
    const onVisible = () => !document.hidden && !timer && tick();
    document.addEventListener('visibilitychange', onVisible);
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
      pollNow.current = () => {};
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [id, live, apply]);

  // a pending bubble goes when its text shows up as a new user message, or after 20 s
  useEffect(() => {
    if (!pending.length) return;
    const left = pending.filter((p) => !st.messages.some((m) => m.role === 'user' && !p.known.has(m.id) && norm(m.text) === norm(p.text)));
    if (left.length !== pending.length) setPending(left);
  }, [st.messages, pending]);

  const addPending = (text) => {
    const p = { id: `p${Date.now()}${Math.random()}`, text, ts: Date.now(), known: new Set(st.messages.map((m) => m.id)), sending: true };
    setPending((l) => [...l, p]);
    setTimeout(() => setPending((l) => l.filter((x) => x.id !== p.id)), PENDING_MS);
    return p.id;
  };
  const updatePending = (pid, patch) => setPending((l) => (patch ? l.map((x) => (x.id === pid ? { ...x, ...patch } : x)) : l.filter((x) => x.id !== pid)));

  const loadEarlier = async () => {
    const first = st.messages[0];
    if (!first) return;
    apply(await api.messages(id, { before: first.id, limit: 100 }), 'before');
  };

  return { ...st, pending, addPending, updatePending, loadEarlier, pollNow: () => pollNow.current() };
}

// ---------------------------------------------------------------- view

// consecutive tool messages become one "steps" item
function groupItems(messages) {
  const items = [];
  messages.forEach((m, i) => {
    const prev = items[items.length - 1];
    if (m.role === 'tool' && prev?.kind === 'steps') prev.list.push(m);
    else if (m.role === 'tool') items.push({ kind: 'steps', key: m.id, list: [m], index: i, ts: m.ts });
    else items.push({ kind: m.role, key: m.id, msg: m, index: i, ts: m.ts });
  });
  return items;
}

function timeLabel(ts, now = Date.now()) {
  const d = new Date(ts);
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = (x) => new Date(x).toDateString();
  if (day(ts) === day(now)) return `Today ${t}`;
  if (day(ts) === day(now - 86400000)) return `Yesterday ${t}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${t}`;
}

const TOOL_ICON = [
  [/^(read|notebookread)$/i, 'file'],
  [/^(edit|multiedit|write|update|notebookedit|apply_patch)$/i, 'pencil'],
  [/^(bash|shell|exec|bashoutput|killshell)$/i, 'terminal'],
  [/^(grep|glob|search|ls|find)$/i, 'search'],
  [/^web/i, 'globe'],
  [/^(task|agent)$/i, 'subagent'],
  [/^todo/i, 'menu'],
];
const toolIcon = (name) => TOOL_ICON.find(([re]) => re.test(name || ''))?.[1] || 'tool';

function StepStatus({ status, running }) {
  if (status === 'ok') return <span className="c-step-ok" aria-label="done">✓</span>;
  if (status === 'error') return <span className="c-step-err" aria-label="failed">✗</span>;
  return running ? <Spinner size={10} /> : null;
}

function Step({ m, running }) {
  const [open, setOpen] = useState(false);
  const t = m.tool || {};
  const out = t.output ? String(t.output) : '';
  return (
    <div className={cx('c-step', open && 'open', t.status === 'error' && 'error')}>
      <button type="button" className="c-step-row" onClick={() => out && setOpen(!open)} aria-expanded={out ? open : undefined}>
        <Icon name={toolIcon(t.name)} size={14} className="c-step-icon" />
        <span className="c-step-name">{t.name}</span>
        <span className="c-step-title">{t.title}</span>
        <StepStatus status={t.status} running={running} />
      </button>
      {open && <pre className="c-step-out">{out}</pre>}
    </div>
  );
}

// `tail`: the chat's last item, where a step without a result is still running while the agent works
function Steps({ list, open, onToggle, working, tail }) {
  const last = list[list.length - 1];
  const running = (m) => working && tail && m === last && !m.tool?.status;
  if (list.length === 1) return <Step m={last} running={running(last)} />;
  const errors = list.filter((m) => m.tool?.status === 'error').length;
  return (
    <div className={cx('c-steps', open && 'open')}>
      <button type="button" className="c-steps-sum" onClick={onToggle} aria-expanded={open}>
        <Icon name="chevronRight" size={12} className="c-steps-chev" />
        <span className="c-steps-n">{list.length} steps</span>
        {!open && (
          <span className="c-step-title">
            {last.tool?.name} {last.tool?.title}
          </span>
        )}
        {errors > 0 && <span className="c-step-err">{errors} failed</span>}
        {!open && <StepStatus status={last.tool?.status} running={running(last)} />}
      </button>
      {open && (
        <div className="c-steps-list">
          {list.map((m) => (
            <Step key={m.id} m={m} running={running(m)} />
          ))}
        </div>
      )}
    </div>
  );
}

// The option the transcript says was picked (server: question.answer), if it matches one.
function answerIndex(q) {
  if (!q.answer) return undefined;
  const n = (q.options || []).findIndex((o) => o.label === q.answer);
  return n >= 0 ? n : undefined;
}

function Question({ q, answered, chosen, disabled, keys, onPick }) {
  const off = answered || chosen != null || disabled;
  return (
    <div className={cx('c-question', off && 'answered')}>
      {q.header && <div className="c-q-header">{q.header}</div>}
      <div className="c-q-text">{q.text}</div>
      <div className="c-q-options">
        {(q.options || []).map((o, n) => (
          <button key={n} type="button" className={cx('c-q-opt', chosen === n && 'chosen')} disabled={off} onClick={() => onPick(n)}>
            <span className="c-q-num">{chosen === n ? <Icon name="check" size={12} strokeWidth={2} /> : n + 1}</span>
            <span className="c-q-label">
              {o.label}
              {o.description && <span className="c-q-desc">{o.description}</span>}
            </span>
          </button>
        ))}
      </div>
      {answered && <div className="c-q-note">{q.answer && chosen == null ? `Answered: ${q.answer}` : 'Answered'}</div>}
      {q.multiSelect && !off && <div className="c-q-note">Several answers allowed: use {keys ? 'the keys or ' : ''}the Terminal to pick more than one.</div>}
    </div>
  );
}

// What is typed and not sent yet, per chat: it is still there after leaving the chat (and after a reload).
const draftKey = (id) => `orbit.chatDraft.${id}`;
export function readDraft(id) {
  try {
    return localStorage.getItem(draftKey(id)) || '';
  } catch {
    return '';
  }
}
// A draft put into a chat's message field from elsewhere (Yes on a moment that the user finishes); an open Chat view
// takes it at once. Text the user typed there and did not send stays: the new text goes below it. Returns true then.
export function setChatDraft(id, text) {
  const cur = readDraft(id).replace(/\s+$/, '');
  const kept = !!cur.trim() && !cur.includes(text.trim());
  const next = kept ? `${cur}\n\n${text}` : text;
  saveDraft(id, next);
  window.dispatchEvent(new CustomEvent('orbit-chat-draft', { detail: { id, text: next } }));
  return kept;
}

export function saveDraft(id, text) {
  try {
    if (text) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  } catch {}
}

// "/" in the message: the chat's commands and skills, narrowed as you type (the iPhone's SlashList). Names that start
// with the query (or a plugin's name part does), then names that contain it, then, from three letters on, the ones
// that say it in their description.
export function slashMatches(all, query) {
  const q = query.toLowerCase();
  if (!q) return all;
  const seen = new Set();
  const pass = (test) => all.filter((c) => !seen.has(c.name) && test(c) && seen.add(c.name));
  const starts = pass((c) => c.name.toLowerCase().startsWith(q) || c.name.toLowerCase().includes(':' + q));
  const inName = pass((c) => c.name.toLowerCase().includes(q));
  const inText = q.length < 3 ? [] : pass((c) => (c.description || '').toLowerCase().includes(q));
  return [...starts, ...inName, ...inText];
}
// Nothing typed after "/": Skills, Commands, Built-in under their names. Typed: one list, best match first.
function slashSections(all, query) {
  const list = slashMatches(all, query);
  if (query) return list.length ? [{ title: null, items: list }] : [];
  return [
    { title: 'Skills', items: list.filter((c) => c.kind === 'skill') },
    { title: 'Commands', items: list.filter((c) => c.kind !== 'skill' && c.kind !== 'builtin') },
    { title: 'Built-in', items: list.filter((c) => c.kind === 'builtin') },
  ].filter((x) => x.items.length);
}
const tokenOf = (c) => (c.trigger || '/') + c.name;
// Where it comes from, for all but the agent's own commands: a skill, the project's, yours, a plugin's.
function slashBadge(c) {
  const plugin = c.source && !['user', 'project', 'builtin'].includes(c.source) ? c.source : null;
  if (c.kind === 'builtin') return null;
  if (c.kind === 'skill') return plugin || 'skill';
  if (c.kind === 'prompt') return 'prompt';
  return plugin || (c.source === 'project' ? 'project' : 'custom');
}
// "/Compact now" → "/compact now" when the keyboard capitalized a known command.
export function canonical(text, commands) {
  if (!text.startsWith('/') || !commands) return text;
  const word = text.slice(1).split(/\s/)[0];
  const c = commands.find((x) => x.name.toLowerCase() === word.toLowerCase());
  return c && c.name !== word ? '/' + c.name + text.slice(1 + word.length) : text;
}

export function SlashList({ sections, sel, onPick }) {
  let i = -1;
  return (
    <div className="c-slash" role="listbox" aria-label="Commands and skills">
      {sections.map((s) => (
        <div key={s.title || 'all'}>
          {s.title && <div className="c-slash-title">{s.title}</div>}
          {s.items.map((c) => {
            i++;
            const badge = slashBadge(c);
            const n = i;
            return (
              <button
                key={c.name}
                type="button"
                role="option"
                aria-selected={sel === n}
                className={cx('c-slash-row', sel === n && 'sel')}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => onPick(c)}
              >
                <span className="c-slash-main">
                  <span className="c-slash-line">
                    <span className="c-slash-name">{tokenOf(c)}</span>
                    {c.args && <span className="c-slash-args">{c.args}</span>}
                  </span>
                  {c.description && <span className="c-slash-desc">{c.description}</span>}
                </span>
                {badge && <span className="c-slash-badge">{badge}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const COMPOSER_MAX = 6 * 22 + 14 + 2; // 6 lines of 22 px, padding and border (.c-text)

// Where each chat is scrolled, unless it is at the end: the first message on screen, and how far down it (or how far
// above it) the screen starts. It survives a new width, where every line wraps anew, and the view being rebuilt.
const places = new Map(); // chat id -> { id, in, gap }
function placeIn(el) {
  const top = el.getBoundingClientRect().top;
  const all = [...el.querySelectorAll('[data-m]')];
  const at = all.find((x) => x.getBoundingClientRect().bottom > top) || all[all.length - 1];
  if (!at) return null;
  const r = at.getBoundingClientRect();
  return r.top < top ? { id: at.dataset.m, in: (top - r.top) / r.height, gap: 0 } : { id: at.dataset.m, in: 0, gap: r.top - top };
}
function goToPlace(el, place) {
  const at = [...el.querySelectorAll('[data-m]')].find((x) => x.dataset.m === place.id);
  if (!at) return false;
  const r = at.getBoundingClientRect();
  el.scrollTop += r.top - el.getBoundingClientRect().top + r.height * place.in - place.gap;
  return true;
}

export function useAttachments(id, input, root, onNotes) {
  // Attachments (attachments.js), shown as cards above the message and sent as paths before its words, as the
  // terminal takes them: pictures and files dropped from Finder on the chat in Real.app (terminals.js dropPaths →
  // 'orbit-paths') or pasted with ⌘V (saved on the Mac first), and AJournal notes (the Notes button, or Add to chat in
  // AJournal → 'orbit-attach').
  const [attached, setAttached] = useState(() => readAttached(id));
  useEffect(() => saveAttached(id, attached), [id, attached]);
  const attach = (items) => {
    setAttached((cur) => [...cur, ...items.filter((it) => !cur.some((c) => c.key === it.key))]);
    setTimeout(() => input.current?.focus(), 50);
  };
  const detach = (key) => setAttached((cur) => cur.filter((it) => it.key !== key));
  const fileItem = (path, file = null) => ({
    kind: isImagePath(path) ? 'image' : 'file',
    key: `file:${path}`,
    path,
    name: path.split('/').pop(),
    thumb: file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
  });
  const addPaths = (paths) => attach(paths.map((p) => fileItem(p)));
  useEffect(() => {
    const el = root.current;
    const onPaths = (e) => addPaths(e.detail);
    const onAttach = (e) => attach(e.detail);
    el.addEventListener('orbit-paths', onPaths);
    el.addEventListener('orbit-attach', onAttach);
    return () => {
      el.removeEventListener('orbit-paths', onPaths);
      el.removeEventListener('orbit-attach', onAttach);
    };
  }, []);
  // pasted, or picked with "+" on the phone: saved on the Mac first
  const addFiles = async (files) => {
    try {
      const items = [];
      for (const f of files) items.push(fileItem((await uploadFile(f, uploadName(f))).path, f));
      attach(items);
    } catch (err) {
      errorToast(err, files.length > 1 ? 'Could not attach the files' : 'Could not attach the file');
    }
  };
  // Notes into the message as attachments: each one's file and its pictures.
  const addNotes = async (list) => {
    onNotes();
    try {
      attach(await noteItems(list));
    } catch (err) {
      errorToast(err, list.length > 1 ? 'Could not attach the notes' : 'Could not attach the note');
    }
  };
  return { attached, setAttached, detach, addFiles, addNotes };
}

export function useSlash(id, text, setText, input) {
  // "/" (or "$" for a Codex skill) while the message is still a bare name: the list of commands and skills
  const [commands, setCommands] = useState(null);
  const [slashSel, setSlashSel] = useState(0);
  const slashQuery = /^[/$]\S*$/.test(text) ? text.slice(1) : null;
  useEffect(() => {
    if (slashQuery == null || commands) return;
    let gone = false;
    api.commands(id).then((r) => !gone && setCommands(r.commands || []), () => !gone && setCommands([]));
    return () => {
      gone = true;
    };
  }, [slashQuery != null, id]);
  useEffect(() => setSlashSel(0), [slashQuery]);
  const listed = commands && (text.startsWith('$') ? commands.filter((c) => c.trigger === '$') : commands);
  const slash = slashQuery != null && listed ? slashSections(listed, slashQuery) : [];
  const slashItems = slash.flatMap((x) => x.items);
  const pickSlash = (c) => {
    setText(tokenOf(c) + ' ');
    setTimeout(() => input.current?.focus(), 0);
  };
  const browseSkills = () => {
    setText('/');
    setTimeout(() => input.current?.focus(), 0);
  };
  return { commands, slash, slashItems, slashSel, setSlashSel, pickSlash, browseSkills };
}

// "+" left of the message on the phone, as in the iPhone app: everything that goes into a message besides its words.
export function ComposerPlus({ disabled, onFiles, onNotes, onSkill, extra }) {
  const photos = useRef(null);
  const files = useRef(null);
  const picked = (e) => {
    const list = [...e.target.files];
    e.target.value = ''; // the same file can be picked again
    if (list.length) onFiles(list);
  };
  const open = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(r.left, r.top - 6, [
      { label: 'Photos', icon: 'image', run: () => photos.current.click() },
      { label: 'Files', icon: 'folder', run: () => files.current.click() },
      { label: 'Notes', icon: 'journal', run: onNotes },
      { label: 'Skills and commands', icon: 'terminal', disabled: !onSkill, run: onSkill },
      extra,
    ]);
  };
  return (
    <>
      <button type="button" className="c-plus" aria-label="Attach" title="Attach" disabled={disabled} onClick={open}>
        <Icon name="plus" size={20} strokeWidth={1.6} />
      </button>
      <input ref={photos} className="c-photos-in" type="file" accept="image/*" multiple hidden onChange={picked} />
      <input ref={files} className="c-files-in" type="file" multiple hidden onChange={picked} />
    </>
  );
}

// `onTerminal`: on a computer the chat's terminal takes the keys, so it is offered in place of the phone's key row.
export function ChatView({ agent, chat, onTerminal = null }) {
  const id = agent.id;
  const list = useRef(null);
  const input = useRef(null);
  const near = useRef(!places.has(id));
  const returning = useRef(places.has(id)); // go back to its place once the messages are there
  const width = useRef(0);
  const anchor = useRef(null); // scroll position to keep while older messages are prepended
  const lastCount = useRef(0);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);
  const [openSteps, setOpenSteps] = useState(() => new Set());
  const [text, setText] = useState(() => readDraft(id));
  useEffect(() => saveDraft(id, text), [id, text]);
  useEffect(() => {
    const take = (e) => e.detail.id === id && setText(e.detail.text);
    window.addEventListener('orbit-chat-draft', take);
    return () => window.removeEventListener('orbit-chat-draft', take);
  }, [id]);
  const [keys, setKeys] = useState(false);
  const [error, setError] = useState(null);
  const [chosen, setChosen] = useState({}); // question id -> option index tapped here
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const notesFor = useNotesFor(agent);
  const phone = useApp((s) => s.isMobile);
  const root = useRef(null);
  const { attached, setAttached, detach, addFiles, addNotes } = useAttachments(id, input, root, () => setNotesOpen(false));
  const onPaste = (e) => {
    const files = pastedFiles(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };

  const { commands, slash, slashItems, slashSel, setSlashSel, pickSlash, browseSkills } = useSlash(id, text, setText, input);

  const working = agent.status === 'working';
  const needsInput = agent.status === 'needs_input';
  const readOnly = chat.loaded && chat.sendVia === null;
  const keysAllowed = chat.sendVia === 'attach' || chat.sendVia === 'vscode';
  const items = useMemo(() => groupItems(chat.messages), [chat.messages]);
  const lastUser = useMemo(() => chat.messages.findLastIndex((m) => m.role === 'user'), [chat.messages]);
  const openQuestion = items.some((it) => it.kind === 'question' && it.index > lastUser && chosen[it.key] == null);

  const toBottom = (smooth) => {
    const el = list.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };
  const onScroll = () => {
    const el = list.current;
    const n = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    near.current = n;
    setAtBottom(n);
    if (n) setUnseen(false);
    if (returning.current || el.clientWidth !== width.current) return; // the new width's own scroll, not the reader's
    const at = n ? null : placeIn(el);
    if (at) places.set(id, at);
    else places.delete(id);
  };

  // follow the bottom when new messages arrive while the reader is there; keep the place when older ones load
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (returning.current && chat.messages.length) {
      returning.current = false;
      width.current = el.clientWidth;
      lastCount.current = chat.messages.length;
      if (goToPlace(el, places.get(id))) return setAtBottom(false);
      places.delete(id);
      near.current = true;
    }
    if (anchor.current && chat.messages[0]?.id !== anchor.current.first) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height);
      anchor.current = null;
    } else if (near.current) toBottom(false);
    else if (chat.messages.length > lastCount.current) setUnseen(true);
    lastCount.current = chat.messages.length;
  }, [chat.messages, chat.pending.length, working]);

  // the keyboard, the key row or a taller composer shrink the list: stay at the bottom
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      const at = el.clientWidth !== width.current && places.get(id);
      width.current = el.clientWidth;
      if (near.current) toBottom(false);
      else if (at && !returning.current) goToPlace(el, at);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The composer grows with its text up to 6 lines, and only then scrolls. scrollHeight leaves out the border, and the
  // box is border-box: without adding it the field is always 2 px short, and an empty one shows a scroll bar.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    const border = el.offsetHeight - el.clientHeight;
    const want = el.scrollHeight + border;
    el.style.height = `${Math.min(want, COMPOSER_MAX)}px`;
    el.style.overflowY = want > COMPOSER_MAX ? 'auto' : 'hidden';
  }, [text]);

  const loadEarlier = async () => {
    const el = list.current;
    setLoadingEarlier(true);
    try {
      anchor.current = { top: el.scrollTop, height: el.scrollHeight, first: chat.messages[0]?.id };
      await chat.loadEarlier();
      requestAnimationFrame(() => (anchor.current = null)); // nothing new came: drop it
    } catch (e) {
      anchor.current = null;
      setError(e.message || 'Could not load earlier messages.');
    }
    setLoadingEarlier(false);
  };

  const submit = async () => {
    const words = canonical(text.replace(/\s+$/, ''), commands);
    if ((!words.trim() && !attached.length) || readOnly) return;
    const t = messageWith(attached, words, agent.agentKind);
    const sentWith = attached;
    setText('');
    setAttached([]);
    setError(null);
    near.current = true;
    const pid = chat.addPending(t);
    try {
      await deliverText(id, t, true);
      chat.updatePending(pid, { sending: false });
      chat.pollNow();
    } catch (e) {
      chat.updatePending(pid, null);
      setText((cur) => cur || words);
      setAttached((cur) => (cur.length ? cur : sentWith));
      if (!e.cancelled) setError(sendError(e));
    }
  };

  const sendRaw = async (seq) => {
    setError(null);
    try {
      await deliverText(id, seq, false);
      chat.pollNow();
      return true;
    } catch (e) {
      if (!e.cancelled) setError(sendError(e));
      return false;
    }
  };

  const pick = async (qid, n) => {
    setChosen((c) => ({ ...c, [qid]: n }));
    near.current = true;
    // Claude Code's select starts on option 1: ↓ n times, then Enter
    if (!(await sendRaw(DOWN.repeat(n) + '\r'))) setChosen(({ [qid]: _, ...rest }) => rest);
  };

  const toggleSteps = (key) =>
    setOpenSteps((s) => {
      const next = new Set(s);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  // A branch: a thin line where it left its first chat (its messages up to `branchedAt` are that chat's), naming the
  // chat it came from; a click opens it. Before the first message newer than that; at the top when all are newer
  // (a Codex branch shows only its own) and nothing older is left to load; at the end when none is newer yet.
  const source = useApp((s) => branchSource(agent, s));
  const cut = agent.branchOf && chat.loaded ? items.findIndex((it) => !agent.branchedAt || !it.ts || it.ts > agent.branchedAt) : -2;
  const branchMark = agent.branchOf && chat.loaded && !(cut === 0 && chat.hasMore) && (
    <div key="branch-mark" className="c-branch" role="separator">
      {source ? (
        <button type="button" className="c-branch-chip" onClick={() => openAgent(source.id)} title={`Open ${source.name}`}>
          <Icon name="branch" size={11} /> Branched from {source.name} <Icon name="chevronRight" size={10} />
        </button>
      ) : (
        <span className="c-branch-chip">
          <Icon name="branch" size={11} /> Branched from another chat
        </span>
      )}
    </div>
  );
  const remember = (e, m) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    const selection = window.getSelection();
    const quote = selection && e.currentTarget.contains(selection.anchorNode) && e.currentTarget.contains(selection.focusNode) && selection.toString() || m.text;
    openContextMenu(e.clientX, e.clientY, [
      { label: 'Copy', icon: 'copy', kbd: `${MOD}C`, run: () => navigator.clipboard?.writeText(quote).catch(() => {}) },
      { separator: true },
      { label: 'Remember This…', icon: 'journal', run: () => captureQuote({ agentId: id, messageId: m.id, role: m.role, quote }) },
    ]);
  };
  let prevTs = 0;
  const rows = [];
  for (const it of items) {
    if (branchMark && it === items[cut]) rows.push(branchMark);
    if (it.ts && (!prevTs || it.ts - prevTs > 20 * 60000)) {
      rows.push(
        <div key={`t-${it.key}`} className="c-time">
          {timeLabel(it.ts)}
        </div>,
      );
    }
    prevTs = it.ts || prevTs;
    if (it.kind === 'user') {
      rows.push(
        <div key={it.key} data-m={it.msg.id} className="c-user" onContextMenu={(e) => remember(e, it.msg)}>
          <div className="c-bubble">
            <SentText text={it.msg.text} />
          </div>
        </div>,
      );
    } else if (it.kind === 'assistant') {
      rows.push(
        <div key={it.key} data-m={it.msg.id} className="c-assistant" onContextMenu={(e) => remember(e, it.msg)}>
          <Markdown text={it.msg.text} agentId={agent.id} />
        </div>,
      );
    } else if (it.kind === 'question' && it.msg.question) {
      rows.push(
        <Question
          key={it.key}
          q={it.msg.question}
          answered={it.index < lastUser || !!it.msg.question.answered}
          chosen={chosen[it.key] ?? answerIndex(it.msg.question)}
          disabled={!keysAllowed}
          keys={!onTerminal}
          onPick={(n) => pick(it.key, n)}
        />,
      );
    } else if (it.kind === 'steps') {
      rows.push(
        <Steps key={it.key} list={it.list} open={openSteps.has(it.key)} onToggle={() => toggleSteps(it.key)} working={working} tail={it === items[items.length - 1]} />,
      );
    }
  }

  return (
    <div
      className="c-chat"
      ref={root}
      data-path-drop
      data-chat={id}
      // A note dragged from AJournal goes into this chat's message (Journal.jsx adds it).
      onDragOver={(e) => e.dataTransfer.types.includes('application/x-real-note') && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'))}
      onDrop={(e) => {
        const noteId = e.dataTransfer.getData('application/x-real-note');
        if (!noteId) return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('orbit-note-drop', { detail: { noteId, agentId: id } }));
      }}
    >
      <div className="c-list-wrap">
        <div className="c-list" ref={list} onScroll={onScroll}>
          {chat.hasMore && (
            <button type="button" className="c-earlier" onClick={loadEarlier} disabled={loadingEarlier}>
              {loadingEarlier ? <Spinner size={10} /> : null} Load earlier
            </button>
          )}
          {!chat.loaded && !chat.error && (
            <div className="c-empty">
              <Spinner />
            </div>
          )}
          {!chat.loaded && chat.error && (
            <div className="c-empty">
              <p>Couldn’t load this chat.</p>
              <p className="muted">{chat.error.message}</p>
              <button type="button" className="btn" onClick={chat.pollNow}>
                Try again
              </button>
            </div>
          )}
          {chat.loaded && !chat.messages.length && !chat.pending.length && <div className="c-empty muted">No messages yet.</div>}
          {rows}
          {branchMark && cut === -1 && branchMark}
          {chat.pending.map((p) => (
            <div key={p.id} className="c-user pending">
              <div className="c-bubble">
                <SentText text={p.text} />
              </div>
              {p.sending && <div className="c-sending">Sending…</div>}
            </div>
          ))}
          {working && (
            <div className="c-working">
              <div className="c-typing" aria-label="Working">
                <span />
                <span />
                <span />
              </div>
              {chat.live && <div className="c-live">{chat.live}</div>}
            </div>
          )}
        </div>
        {!atBottom && (
          <button type="button" className="c-jump" onClick={() => toBottom(true)}>
            <Icon name="arrowDown" size={14} /> {unseen ? 'New messages' : 'Latest'}
          </button>
        )}
      </div>
      <form
        className="c-composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {needsInput && (
          <div className="c-banner" role="status">
            <span className="dot dot-needs_input" />
            <span className="c-banner-text">
              <b>Needs your input.</b> {openQuestion ? 'Pick an answer above.' : onTerminal ? 'It may be asking for permission: answer in the terminal.' : 'It may be asking for permission: answer with the keys.'}
            </span>
            {!openQuestion && (onTerminal || (keysAllowed && !keys)) && (
              <button type="button" className="c-banner-btn" onClick={() => (onTerminal ? onTerminal() : setKeys(true))}>
                {onTerminal ? 'Terminal' : 'Keys'}
              </button>
            )}
          </div>
        )}
        {chat.loaded && chat.error && <div className="c-offline">Not updating: {chat.error.message}. Retrying…</div>}
        {readOnly && <div className="c-readonly">Read-only. {chat.reason || 'Real can’t send messages to this chat.'}</div>}
        {keys && keysAllowed && (
          <div className="m-keys c-keys">
            {KEYS.map(([label, seq]) => (
              <button key={label} type="button" className="m-key" onPointerDown={(e) => e.preventDefault()} onClick={() => sendRaw(seq)}>
                {label}
              </button>
            ))}
          </div>
        )}
        {slash.length > 0 && !readOnly && <SlashList sections={slash} sel={slashSel} onPick={pickSlash} />}
        {!readOnly && <AttachTray items={attached} onRemove={detach} />}
        <div className="c-input-row">
          {phone ? (
            <ComposerPlus
              disabled={readOnly}
              onFiles={addFiles}
              onNotes={() => setNotesOpen(true)}
              onSkill={text.trim() ? null : browseSkills}
              extra={{ label: keys && keysAllowed ? 'Hide Keys' : 'Show Keys', icon: 'keyboard', disabled: !keysAllowed, run: () => setKeys(!keys) }}
            />
          ) : (
            <>
              {!onTerminal && (
                <button
                  type="button"
                  className={cx('c-kbd', keys && keysAllowed && 'on')}
                  aria-label="Keys"
                  aria-pressed={keys && keysAllowed}
                  title={keysAllowed ? 'Esc, arrows, Enter, Tab, Ctrl+C' : 'Keys work once the chat is running'}
                  disabled={!keysAllowed}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => setKeys(!keys)}
                >
                  <Icon name="keyboard" size={20} />
                </button>
              )}
              <button
                type="button"
                className={cx('c-notes', notesFor > 0 && 'has')}
                aria-label={`Notes${notesFor ? ` (${notesFor})` : ''}`}
                title="Attach notes from AJournal to the message"
                disabled={readOnly}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => setNotesOpen(true)}
              >
                <Icon name="journal" size={19} />
                {notesFor > 0 && <span className="c-notes-count">{notesFor}</span>}
              </button>
            </>
          )}
          <textarea
            ref={input}
            className="c-text"
            rows={1}
            value={text}
            disabled={readOnly}
            onChange={(e) => setText(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              // the "/" list from a keyboard: ↑ ↓ choose, Enter or Tab takes it
              if (slashItems.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                setSlashSel((n) => (n + (e.key === 'ArrowDown' ? 1 : slashItems.length - 1)) % slashItems.length);
                return;
              }
              if (slashItems.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey))) {
                e.preventDefault();
                pickSlash(slashItems[Math.min(slashSel, slashItems.length - 1)]);
                return;
              }
              // Enter is a new line (phone); Cmd/Ctrl+Enter sends from a hardware keyboard
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={readOnly ? 'Read-only' : `Message ${agent.name}`}
            autoCapitalize="sentences"
            autoComplete="off"
            enterKeyHint="enter"
          />
          <button type="submit" className="c-send" aria-label="Send" disabled={readOnly || (!text.trim() && !attached.length)} onPointerDown={(e) => e.preventDefault()}>
            <Icon name="arrowUp" size={18} strokeWidth={2} />
          </button>
        </div>
        {error && (
          <div className="c-error" role="alert">
            <span>{error}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setError(null)}>
              <Icon name="x" size={12} />
            </button>
          </div>
        )}
      </form>
      {notesOpen && <ChatNotesSheet agent={agent} onPick={addNotes} onClose={() => setNotesOpen(false)} />}
    </div>
  );
}
