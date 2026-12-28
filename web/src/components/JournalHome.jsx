// AJournal's list on every client of the web UI (the pane on the computer, from 320 px wide; the phone's page), as the
// iPhone app shows it (ios/Real/JournalHome.swift, JournalView.swift, NoteCard.swift): a home with the reminders that
// came, every Space in a row, and each Space with notes as a card with its projects; a place opens as a page of its
// notes, large cards by month. The open note is NoteSheet, over it. The pane is sized for the computer: a head like the
// other panes' with New Note and Close, the desktop's type; the phone has a large title and a round + over the list.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, getState, setState, setJournalAt, openContextMenu, openNoteSheet, remindNote, isDue, featureOn, toggleCollapsed, visibleSpaces } from '../state.js';
import { noteFileUrl } from '../api.js';
import { cx, isMac, MOD, initials, journalInsights, notePlaces, projectTitle, relTime, sortProjects, spaceAccent } from '../lib.js';
import { useNow } from './common.jsx';
import { NavBar, LargeTitle, Round, useHold, useScrolled } from './MobileBars.jsx';
import { AddHover, NeedsMark, NoteMeta, VoiceTile, hereKey, hereOf, matchesNote, noteDrag, noteMenuItems, scopeMenu, scopeOf, stepRows, summaryOf, useNoteDrop, whenLabel } from './Journal.jsx';

const ROWS = '.jh-row, .jn-entry[tabindex]'; // ↑ and ↓ go through them
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const noteCount = (n) => plural(n, 'note');
const keyOf = (at) => (at ? `${at.kind}/${at.id || ''}/${at.project ?? ''}` : 'home');
const ALL = { kind: 'all' };
const UNSORTED = { kind: 'unsorted' };
const CHAT = { kind: 'chat' }; // the chat in focus, whichever it is

// The way back: the page before, where each was scrolled to. The pane's is kept while it is closed: it opens where it was.
const newTrail = () => ({ up: null, tops: {}, row: null, keys: false });
const PANE = newTrail();

// Each Space's projects as the Spaces tab orders them (the ↑↓ menu there). Taken when AJournal opens: nothing moves
// while you look, and a new note moves nothing at all.
function spacesOrder(s) {
  return Object.fromEntries(
    s.spaces.map((sp) => {
      const live = s.agents.filter((a) => a.spaceId === sp.id && !a.archived);
      const ids = [...new Set([...sp.projects.map((p) => p.id), ...live.map((a) => a.projectId).filter(Boolean)])];
      const groups = ids.map((pid) => ({ pid, title: projectTitle(sp, pid), items: live.filter((a) => a.projectId === pid) }));
      return [sp.id, sortProjects(groups, s.projectSort.phone).map((g) => g.pid)];
    }),
  );
}

// The notes by place: the Spaces in their order (then any a note names that is gone), in each its projects, General
// last; the notes without a Space on their own.
function shelvesOf(s, order) {
  const known = visibleSpaces(s).filter((sp) => sp.id !== 'other');
  const gone = [...new Set(s.notes.map((n) => n.spaceId).filter((id) => id && !known.some((sp) => sp.id === id)))].sort();
  return [...known.map((sp) => [sp.id, sp]), ...gone.map((id) => [id, s.spaces.find((sp) => sp.id === id) || null])].map(([id, sp]) => {
    const notes = s.notes.filter((n) => n.spaceId === id);
    const name = (pid) => (pid ? projectTitle(sp, pid) : 'General');
    const places = notePlaces(notes, order[id] || [], name).map((pid) => ({
      at: { kind: 'space', id, project: pid },
      title: name(pid),
      notes: notes.filter((n) => (n.projectId || null) === pid),
    }));
    return { id, sp, title: sp ? sp.title : id, notes, places };
  });
}

// onClose: it is the pane, beside the chat in focus, and opens on the home. Else the phone's page: onBack when a chat
// opened it, then it shows that chat's notes and Back returns there.
export function JournalHome({ onBack = null, onClose = null }) {
  const at = useApp((s) => s.journalAt);
  const notes = useApp((s) => s.notes);
  const loaded = useApp((s) => s.notesLoaded);
  const sortBy = useApp((s) => s.projectSort.phone);
  const ready = useApp((s) => !!s.spaces.length && !!s.agents.length);
  useApp((s) => s.spaces);
  useApp(hereKey);
  useApp((s) => featureOn('journalActions', s)); // reminders and dragging come when the server says they are on
  const now = useNow(30000);
  const [query, setQuery] = useState('');
  const scroll = useRef(null);
  const scrolled = useScrolled(scroll);
  const pane = !!onClose; // on the computer; else the phone's page
  const own = useRef(null);
  const trail = pane ? PANE : (own.current ||= newTrail());
  const order = useMemo(() => spacesOrder(getState()), [sortBy, ready]);
  const s = getState();
  const scope = scopeOf(at || (pane ? ALL : null), s);
  const home = !at && !scope.here; // the phone: a chat (or a Space) opened AJournal, its notes come first
  const key = home ? 'home' : at ? keyOf(at) : `here/${keyOf(scope.at)}`;
  const q = query.trim();

  const show = (to, e) => {
    const t = trail;
    t.tops[key] = scroll.current.scrollTop;
    delete t.tops[keyOf(to)];
    t.up = { of: keyOf(to), at };
    t.row = keyOf(to);
    t.keys = e?.detail === 0; // Enter, not the mouse: the keyboard goes along
    setJournalAt(to);
  };
  // A page goes back to the one it was opened from; a Space's, opened from that Space's screen, to the home.
  const up = home || onBack ? null : at ? () => setJournalAt(trail.up?.of === key ? trail.up.at : null)
    : !hereOf(s).agent ? () => setState({ mobile: { ...s.mobile, journalFrom: 'home' } }) : null;
  const was = useRef(key);
  useLayoutEffect(() => {
    if (was.current === key) return;
    const t = trail;
    const back = t.row === was.current;
    was.current = key;
    setQuery('');
    scroll.current.scrollTop = t.tops[key] || 0;
    if (t.keys) scroll.current.querySelector(back ? `[data-at="${CSS.escape(t.row)}"]` : ROWS)?.focus({ focusVisible: true });
  }, [key]);
  useLayoutEffect(() => {
    const el = scroll.current;
    el.scrollTop = trail.tops[key] || 0;
    return () => (trail.tops[was.current] = el.scrollTop);
  }, []);
  const back = onBack || up;
  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !up) return;
    e.preventDefault();
    e.stopPropagation();
    trail.keys = true;
    up();
  };

  const pool = home ? notes : scope.notes;
  const found = q ? pool.filter((n) => matchesNote(n, q)) : pool;
  // each card says where it is when the page holds more than one place
  const several = scope.at.project === '*' || (scope.here && new Set(pool.map((n) => n.projectId || '')).size > 1);
  const place = home || scope.at.kind === 'all' ? 'full' : several ? 'project' : null;
  const card = (n) => <NoteCard key={n.id} note={n} now={now} place={place} pane={pane} />;
  const shelves = useMemo(() => (q ? [] : shelvesOf(getState(), order)), [notes, s.spaces, order, q]);
  const shelf = !home && scope.at.kind === 'space' && scope.at.project === '*' ? shelves.find((x) => x.id === scope.at.id) : null;
  const title = home ? 'AJournal' : scope.label;
  const sub = home ? null : [scope.sub, noteCount(scope.notes.length)].filter(Boolean).join(' · ');
  const placeholder = home || scope.at.kind === 'all' ? 'Search Notes' : `Search ${scope.label}`;
  const newNote = () => openNoteSheet({ place: scope.place });
  return (
    <div className={cx('jn-list-view jh', pane && 'pane')} onKeyDown={onKeyDown}>
      {pane ? (
        <header className={cx('jh-bar', home && 'large', scrolled && 'scrolled')}>
          {back && (
            <button type="button" className="icon-btn jh-bar-btn" aria-label="Back" title="Back (Esc)" onClick={back}>
              <Icon name="back" size={16} strokeWidth={1.5} />
            </button>
          )}
          <div className="jh-bar-main">
            <h2 className="jh-bar-title" title={title}>{title}</h2>
            {sub && <div className="jh-bar-sub">{sub}</div>}
          </div>
          <button type="button" className="icon-btn jh-bar-btn jh-bar-new" aria-label="New Note" title={home || scope.at.kind === 'all' ? 'New Note' : `New Note in ${scope.label}`} onClick={newNote}>
            <Icon name="plus" size={16} strokeWidth={1.5} />
          </button>
          <button type="button" className="icon-btn jh-bar-btn" aria-label="Close" title={`Close${isMac ? ` (${MOD}J)` : ''}`} onClick={onClose}>
            <Icon name="close" size={15} />
          </button>
        </header>
      ) : (
        <NavBar
          title={title}
          sub={sub}
          large
          scrolled={scrolled}
          onBack={back || undefined}
          actions={!home && onBack && <Round icon="filter" label="Which Notes" className="jn-m-scope" onClick={(e) => scopeMenu(e, scope)} />}
        />
      )}
      <div className="jn-scroll" ref={scroll} onKeyDown={(e) => stepRows(e, ROWS)}>
        <div className="jh-body">
          {!pane && <LargeTitle title={title} sub={sub} />}
          <label className="m-find jn-m-search">
            <Icon name="search" size={15} strokeWidth={1.5} />
            <input
              value={query}
              placeholder={placeholder}
              aria-label={placeholder}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && query && (e.preventDefault(), e.stopPropagation(), setQuery(''))}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
            />
            {query && (
              <button type="button" className="m-find-clear" aria-label="Clear" onClick={() => setQuery('')}>
                <Icon name="x" size={11} strokeWidth={2} />
              </button>
            )}
          </label>
          {q ? (
            found.length ? (
              <div className="jh-cards" role="list" aria-label="Notes">{found.map(card)}</div>
            ) : (
              <div className="m-empty">
                <div className="m-empty-title">No notes match</div>
                No note {home || scope.at.kind === 'all' ? '' : `in ${scope.label} `}has “{q}” in it.
              </div>
            )
          ) : home ? (
            notes.length > 0 && <Home notes={notes} shelves={shelves} now={now} show={show} pane={pane} />
          ) : (
            <>
              {shelf && shelf.places.length > 1 && (
                <div className="m-card jh-card-gap" style={accentOf(shelf.id)}>
                  <PlaceRows places={shelf.places} now={now} show={show} />
                </div>
              )}
              {byMonth(scope.notes, now).map((m) => (
                <section key={m.key} aria-label={m.label}>
                  <h2 className="jh-month">{m.label}</h2>
                  <div className="jh-cards" role="list" aria-label="Notes">{m.notes.map(card)}</div>
                </section>
              ))}
            </>
          )}
          {!q && loaded && !pool.length && (
            <div className="m-empty">
              <div className="m-empty-title">{home || scope.at.kind === 'all' ? 'No notes yet' : `No notes in ${scope.label}`}</div>
              {pane
                ? `Write one, record your voice in it, or select words in a chat and press ⇧${MOD}J.`
                : home
                  ? 'Write an idea down, add a picture or record your voice. Press + to start.'
                  : 'Press + to write one here.'}
              {pane && (
                <div className="jh-empty-actions">
                  <button type="button" className="btn small" onClick={newNote}>
                    New Note
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {!q && !pane && (
        <button type="button" className="jh-new" aria-label="New Note" title="New Note" onClick={newNote}>
          <Icon name="plus" size={26} strokeWidth={1.3} />
        </button>
      )}
    </div>
  );
}

const accentOf = (id) => {
  const s = getState();
  return s.spaces.some((sp) => sp.id === id) ? { '--space': spaceAccent(s.spaces, id, s.resolvedTheme) } : undefined;
};

function Home({ notes, shelves, now, show, pane }) {
  useApp((s) => s.resolvedTheme);
  const folded = useApp((s) => s.collapsed); // kept on this device with the sidebar's folds
  // The pane: the notes the chat in focus can use (its project's and its Space's General), whichever chat that is.
  const s = getState();
  const { agent } = pane ? hereOf(s) : {};
  const chat = agent && scopeOf(CHAT, s);
  const due = notes.filter((n) => isDue(n, now)).sort((x, y) => x.remindAt - y.remindAt);
  const loose = notes.filter((n) => !n.spaceId);
  return (
    <>
      <Insights notes={notes} now={now} />
      {due.length > 0 && <Reminders notes={due} now={now} pane={pane} />}
      <nav className="jh-strip" aria-label="Journals">
        <Journal at={ALL} title="All" mark={<Mark icon="journal" tint />} show={show} />
        {chat?.here && <Journal at={CHAT} title="This Chat" hint={`${chat.label}, the project of ${agent.name}`} empty={!chat.notes.length} style={accentOf(agent.spaceId)} mark={<Mark icon="chat" space />} show={show} />}
        {shelves.map((x) => (
          <Journal key={x.id} at={{ kind: 'space', id: x.id, project: '*' }} title={x.title} empty={!x.notes.length} style={accentOf(x.id)} mark={x.sp ? <span className="m-space-badge">{initials(x.title)}</span> : <Mark icon="folder" />} show={show} />
        ))}
        {loose.length > 0 && <Journal at={UNSORTED} title="Unsorted" mark={<Mark icon="tray" />} show={show} />}
      </nav>
      {shelves.filter((x) => x.notes.length).map((x) => {
        const id = `notes:s:${x.id}`;
        const projects = x.places.filter((p) => p.at.project).length;
        return (
          <section key={x.id} className="m-card jh-card-gap jh-shelf" aria-label={x.title} style={accentOf(x.id)}>
            <div className="jh-shelf-head">
              <button type="button" className="jh-row jh-shelf-open" data-at={keyOf({ kind: 'space', id: x.id, project: '*' })} onClick={(e) => show({ kind: 'space', id: x.id, project: '*' }, e)}>
                {x.sp && <span className="m-space-badge" aria-hidden>{initials(x.title)}</span>}
                <span className="jh-main">
                  <span className="jh-shelf-name">{x.title}</span>
                  <span className="jh-sub">{projects ? `${noteCount(x.notes.length)} · ${plural(projects, 'project')}` : noteCount(x.notes.length)}</span>
                </span>
              </button>
              <button type="button" className={cx('jh-fold', folded[id] && 'folded')} aria-expanded={!folded[id]} aria-label={`${folded[id] ? 'Show' : 'Hide'} projects of ${x.title}`} title={folded[id] ? 'Show projects' : 'Hide projects'} onClick={() => toggleCollapsed(id)}>
                <Icon name="chevronDown" size={15} strokeWidth={2} />
              </button>
            </div>
            {!folded[id] && <PlaceRows places={x.places} now={now} show={show} />}
          </section>
        );
      })}
      {loose.length > 0 && (
        <div className="m-card jh-card-gap">
          <PlaceRows places={[{ at: UNSORTED, title: 'Unsorted', notes: loose }]} now={now} show={show} />
        </div>
      )}
    </>
  );
}

// "5 weeks in a row · 50 notes this year on 21 days"
function Insights({ notes, now }) {
  const { weeks, year, days } = journalInsights(notes.map((n) => n.createdAt), now);
  const n = (count, one, many) => (
    <>
      <b>{count}</b> {count === 1 ? one : many}
    </>
  );
  return (
    <div className="jh-insights">
      {weeks > 0 && (
        <>
          <Icon name="flame" size={14} className="jh-flame" />
          {n(weeks, 'week', 'weeks in a row')} ·{' '}
        </>
      )}
      {n(year, 'note this year', 'notes this year')}
      {days > 0 && <> on {n(days, 'day', 'days')}</>}
    </div>
  );
}

// The reminders that came: the circle marks one done, the row opens its note. The first few, then Show N more.
function Reminders({ notes, now, pane }) {
  const [all, setAll] = useState(false);
  const shown = all || notes.length <= 4 ? notes : notes.slice(0, 3);
  return (
    <section className="m-card jh-card-gap jh-due" aria-label="Reminders">
      <h2 className="jh-due-head">
        <Icon name="clock" size={13} strokeWidth={1.6} /> Reminders
      </h2>
      {shown.map((n) => (
        <DueRow key={n.id} note={n} now={now} pane={pane} />
      ))}
      {shown.length < notes.length && (
        <button type="button" className="jh-more" onClick={() => setAll(true)}>
          Show {notes.length - shown.length} more
        </button>
      )}
    </section>
  );
}

function DueRow({ note, now, pane }) {
  const ref = useRef(null);
  const { title } = summaryOf(note);
  const { tapped, props } = useHold(() => noteMenuItems(note), { mouse: !pane });
  useNoteDrop(ref, note);
  return (
    <div ref={ref} className="jh-due-row" data-path-drop="" {...(pane ? noteDrag(note, title) : null)}>
      <button type="button" className="jh-done" aria-label={`Mark Done: ${title}`} title="Mark Done" onClick={() => remindNote(note.id, null)} />
      <button type="button" className="jn-entry jh-row jh-due-open" data-note={note.id} onClick={() => tapped() && openNoteSheet({ id: note.id })} {...props}>
        <span className="jh-due-title">{title}</span>
        <span className="jh-due-sub">
          <span className="jh-due-when">{whenLabel(note.remindAt, now)}</span>
          <PlaceName note={note} />
        </span>
      </button>
      {pane && <AddHover note={note} />}
    </div>
  );
}

const Mark = ({ icon, tint = false, space = false }) => (
  <span className={cx('m-space-badge jh-mark', tint && 'tint', space && 'space')}>
    <Icon name={icon} size={21} strokeWidth={1.4} />
  </span>
);

function Journal({ at, title, hint = title, mark, empty = false, style, show }) {
  return (
    <button type="button" className={cx('jh-journal', empty && 'empty')} data-at={`strip/${keyOf(at)}`} style={style} aria-label={empty ? `${title}, no notes` : title} title={hint} onClick={(e) => show(at, e)}>
      {mark}
      <span className="jh-journal-name">{title}</span>
    </button>
  );
}

// A Space's projects (or Unsorted): the last picture or what the notes are, the name, when and what the last one is,
// how many there are.
function PlaceRows({ places, now, show }) {
  return places.map((p) => {
    const last = p.notes[0];
    const pictured = p.notes.find((n) => n.attachments.some((f) => f.kind === 'image'));
    const voice = p.notes.some((n) => n.attachments.some((f) => f.kind === 'audio'));
    return (
      <button key={keyOf(p.at)} type="button" className="jh-row jh-place" data-at={keyOf(p.at)} onClick={(e) => show(p.at, e)}>
        <span className="jh-cover" aria-hidden>
          {pictured ? (
            <img src={noteFileUrl(pictured, pictured.attachments.find((f) => f.kind === 'image'))} alt="" loading="lazy" draggable={false} />
          ) : (
            <Icon name={p.at.kind === 'unsorted' ? 'tray' : voice ? 'waveform' : 'text'} size={17} strokeWidth={1.5} />
          )}
        </span>
        <span className="jh-main">
          <span className="jh-place-name">{p.title}</span>
          {last && <span className="jh-sub">{`${relTime(last.createdAt, now)} · ${summaryOf(last).title}`}</span>}
        </span>
        <NeedsMark notes={p.notes} />
        <span className="jh-count" aria-label={noteCount(p.notes.length)}>{p.notes.length}</span>
        <Icon name="chevronRight" size={13} strokeWidth={1.8} className="m-chev" />
      </button>
    );
  });
}

// Where a note is, in its Space's colour: its project, or the Space for General (`inSpace`: "General").
function PlaceName({ note, inSpace = false }) {
  const spaces = useApp((s) => s.spaces);
  useApp((s) => s.resolvedTheme);
  if (note.placing) return <span className="jh-where">Placing…</span>;
  const sp = note.spaceId && spaces.find((x) => x.id === note.spaceId);
  if (!sp)
    return (
      <span className="jh-where">
        <Icon name="tray" size={11} />
        <span>Unsorted</span>
      </span>
    );
  return (
    <span className="jh-where in" style={accentOf(sp.id)} title={`${sp.title} › ${note.projectId ? projectTitle(sp, note.projectId) : 'General'}`}>
      <span className="jn-dot" />
      <span>{note.projectId ? projectTitle(sp, note.projectId) : inSpace ? 'General' : sp.title}</span>
    </span>
  );
}

function byMonth(notes, now) {
  const out = [];
  for (const n of notes) {
    const d = new Date(n.createdAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (out.at(-1)?.key !== key) out.push({ key, label: d.toLocaleDateString('en-US', { month: 'long', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) }), notes: [] });
    out.at(-1).notes.push(n);
  }
  return out;
}

// On screen, or nearly: a card's recordings are read (for their waveform) only then.
function useNear(ref) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return undefined;
    const io = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && setNear(true), { rootMargin: '400px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [near, ref]);
  return near;
}

const cardWhen = (ms) => `${new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;

// One note as a card: its pictures, title, words, quote and recordings; then where it is, its reminder and when it was
// written. A click opens it; "…", a long press or a right click has its menu. place: 'full', 'project' (within one
// Space) or null (every note here is of one place).
function NoteCard({ note, now, place, pane }) {
  const ref = useRef(null);
  const near = useNear(ref);
  const shown = useApp((s) => s.mobileWide && s.noteSheet?.id === note.id); // a wide window shows it beside the list
  // On the computer the menu is the right click's, a press drags the card; its words are selected in the open note.
  const { tapped, props } = useHold(() => noteMenuItems(note), { mouse: !pane });
  useNoteDrop(ref, note);
  const of = (kind) => note.attachments.filter((f) => f.kind === kind);
  const [images, voices, files] = [of('image'), of('audio'), of('file')];
  const words = note.text.trim().replace(/^(\s*)[-*] /gm, '$1• ');
  const title = note.title?.trim();
  const open = () => openNoteSheet({ id: note.id });
  const menu = (e) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu(r.right - 200, r.bottom + 2, noteMenuItems(note));
  };
  return (
    <div
      ref={ref}
      className={cx('jn-entry jh-note', shown && 'open', note.placing && 'placing')}
      data-note={note.id}
      data-path-drop=""
      role="listitem"
      tabIndex={0}
      onClick={() => tapped() && open()}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open()}
      {...(pane ? noteDrag(note, title || words) : null)}
      {...props}
    >
      {images.length > 0 && <Photos note={note} images={images} />}
      {title && <div className="jh-note-title">{title}</div>}
      {words && <div className={cx('jh-note-words', title && 'under')}>{words}</div>}
      {note.source?.quote && <blockquote className="jh-note-quote">{note.source.quote}</blockquote>}
      {!title && !words && !note.source && !images.length && <div className="jh-note-title">{summaryOf(note).title}</div>}
      {voices.map((f) => (
        <VoiceTile key={f.name} src={near ? noteFileUrl(note, f) : undefined} name={f.name} />
      ))}
      <div className="jh-foot">
        {(place || note.placing) && <PlaceName note={note} inSpace={place === 'project'} />}
        <NoteMeta note={note} now={now} time={false} marks={false} />
        <NeedsMark notes={[note]} />
        {note.work && (
          <span className="jn-nr-mark" title="Added to a chat">
            <Icon name="chat" size={11} />
          </span>
        )}
        {files.length > 0 && (
          <span className="jh-files" aria-label={plural(files.length, 'file')}>
            <Icon name="paperclip" size={12} /> {files.length}
          </span>
        )}
        <span className="jh-when">{cardWhen(note.createdAt)}</span>
        {pane && <AddHover note={note} />}
        <button type="button" className="jh-dots" aria-label="More" title="More" onPointerDown={(e) => e.stopPropagation()} onClick={menu}>
          <Icon name="more" size={16} />
        </button>
      </div>
    </div>
  );
}

// One picture across the card, two side by side, then a large one with up to three beside it and "+N".
function Photos({ note, images }) {
  const more = images.length - 4;
  return (
    <div className={cx('jh-photos', `n${Math.min(images.length, 4)}`)} role="img" aria-label={plural(images.length, 'picture')}>
      {images.slice(0, 4).map((f, i) => (
        <span key={f.name}>
          <img src={noteFileUrl(note, f)} alt="" loading="lazy" draggable={false} />
          {i === 3 && more > 0 && <b>+{more}</b>}
        </span>
      ))}
    </div>
  );
}
