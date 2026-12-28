// The Home screen: what needs you across all Spaces, then one card per Space (its colour, counts and latest chat).
// An empty editor group shows it, and so does the Home tab (the Real mark in the title bar). Before the first Space it
// is the welcome: the start keys and the guide.
import { MessagePreview } from './Markdown.jsx';
import { canShareHere, showShare } from './ShareChat.jsx';
import Icon from '../icons.jsx';
import { GuideCard } from './Guide.jsx';
import {
  useApp, openAgent, selectSpace, openNewSpace, openPalette, newAgentHere, openMapAt, showSidebarView, openContextMenu,
  realSpaces, visibleSpaces, inboxItems, reminderNotes, counts, openNote,
  machineFor, machineLine, openConnectServer,
} from '../state.js';
import { RELAY_MODE } from '../api.js';
import { noteMenuItems, placeParts, summaryOf, whenLabel } from './Journal.jsx';
import { cx, relTime, initials, spaceAccent, projectTitle } from '../lib.js';
import { canTryDemo, tryDemo } from '../app.js';
import { agentMenuItems } from '../menus.js';
import { StatusDot, Kbd, useNow } from './common.jsx';

const NEEDS_SHOWN = 6;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const openInbox = () => showSidebarView('inbox', { toggle: false });

export default function Home() {
  const showGuide = useApp((s) => s.settings.showGuide !== false);
  const noSpaces = useApp((s) => !realSpaces(s).length);
  if (noSpaces) return <Welcome showGuide={showGuide} />;
  return (
    <div className="home">
      <div className={cx('home-wrap', showGuide && 'with-guide')}>
        <div className="home-main">
          <header className="home-top">
            <div className="home-brand">
              <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" />
              Real
            </div>
            <StartKeys className="home-keys" />
          </header>
          <NeedsYou />
          <SpaceCards />
        </div>
        {showGuide && <GuideCard className="welcome-guide home-guide" />}
      </div>
    </div>
  );
}

function StartKeys({ className, noSpaces }) {
  const keys = [
    [['Mod', 'K'], 'Command palette', () => openPalette()],
    noSpaces ? [null, 'New Space…', () => openNewSpace()] : [['Mod', 'N'], 'New chat', () => newAgentHere()],
    noSpaces && !RELAY_MODE && [null, 'Add Computer…', () => openConnectServer()],
    [['Mod', 'G'], 'Map', () => openMapAt()],
    [['Mod', 'I'], 'Inbox', openInbox],
    noSpaces && canTryDemo() && [null, 'Try the Demo', tryDemo],
  ].filter(Boolean);
  return (
    <div className={className}>
      {keys.map(([k, label, run]) => (
        <button type="button" key={label} className={cx('watermark-row', !k && 'primary')} onClick={run}>
          <span>{label}</span>
          {k && <Kbd>{k}</Kbd>}
        </button>
      ))}
      {canShareHere() && <button type="button" className="home-more" onClick={() => showShare()}>Open shared chat…</button>}
    </div>
  );
}

// No Space yet: the big mark, the start keys and the guide.
function Welcome({ showGuide }) {
  return (
    <div className="watermark">
      <div className="welcome">
        <div className="welcome-start">
          <div className="watermark-logo">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="watermark-mark" />
            Real
          </div>
          <StartKeys className="watermark-keys" noSpaces />
        </div>
        {showGuide && <GuideCard className="welcome-guide" />}
      </div>
    </div>
  );
}

// Chats that wait for an answer, then chats that finished a turn: the Inbox, as cards.
function NeedsYou() {
  const agents = useApp((s) => s.agents);
  const done = useApp((s) => s.done);
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const notes = useApp(reminderNotes); // a note whose reminder has come counts too
  const now = useNow();
  const items = inboxItems({ agents, done, notes }, now);
  return (
    <section className="home-section" aria-label="Needs you">
      <div className="home-head">
        <h2>Needs you</h2>
        {items.length > 0 && <span className="home-count">{items.length}</span>}
        <button type="button" className="home-more" onClick={openInbox}>
          Open Inbox <Kbd>{['Mod', 'I']}</Kbd>
        </button>
      </div>
      {items.length ? (
        <div className="home-grid">
          {items.slice(0, NEEDS_SHOWN).map((it) =>
            it.note ? (
              <ReminderCard key={it.note.id} note={it.note} spaces={spaces} accent={spaceAccent(spaces, it.note.spaceId, theme)} now={now} />
            ) : (
              <InboxCard key={it.agent.id} item={it} space={spaces.find((sp) => sp.id === it.agent.spaceId)} accent={spaceAccent(spaces, it.agent.spaceId, theme)} now={now} />
            ),
          )}
        </div>
      ) : (
        <div className="home-quiet">
          <Icon name="check" size={14} /> Nothing needs you right now.
        </div>
      )}
      {items.length > NEEDS_SHOWN && (
        <button type="button" className="home-more-row" onClick={openInbox}>
          {items.length - NEEDS_SHOWN} more in the Inbox
        </button>
      )}
    </section>
  );
}

function InboxCard({ item: { agent: a, kind, ts }, space, accent, now }) {
  const needs = kind === 'needs_input';
  const text = a.lastReply || a.lastPrompt;
  return (
    <button
      type="button"
      className={cx('home-card hc-inbox', needs ? 'needs' : 'done')}
      data-agent={a.id}
      data-space={a.spaceId}
      onClick={() => openAgent(a.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, agentMenuItems(a));
      }}
    >
      <div className="hc-line">
        {needs ? <StatusDot agent={a} /> : <Icon name="check" size={13} className="hc-check" />}
        <span className="hc-name">{a.name}</span>
        <span className="hc-time">{relTime(ts, now)}</span>
      </div>
      <div className="hc-kind">{needs ? 'Needs you' : 'Finished'}</div>
      {text && <div className="hc-text"><MessagePreview text={text} /></div>}
      <div className="hc-where" style={{ '--space': accent }}>
        <span className="hc-space" />
        <span className="hc-where-text">
          {space?.title || a.spaceId}
          {a.projectId ? ` · ${projectTitle(space, a.projectId)}` : ''}
        </span>
      </div>
    </button>
  );
}

// An AJournal note whose reminder has come, as a Needs you card: its title, its words, where it is.
function ReminderCard({ note, spaces, accent, now }) {
  const { title, preview } = summaryOf(note);
  return (
    <button
      type="button"
      className="home-card hc-inbox needs hc-reminder"
      data-note={note.id}
      onClick={() => openNote(note.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(e.clientX, e.clientY, noteMenuItems(note));
      }}
    >
      <div className="hc-line">
        <Icon name="clock" size={13} className="hc-clock" />
        <span className="hc-name">{title}</span>
        <span className="hc-time">{relTime(note.remindAt, now)}</span>
      </div>
      <div className="hc-kind">Reminder · {whenLabel(note.remindAt, now)}</div>
      {preview && <div className="hc-text">{preview}</div>}
      <div className="hc-where" style={accent ? { '--space': accent } : undefined}>
        <span className="hc-space" />
        <span className="hc-where-text">{placeParts(note, spaces).full}</span>
      </div>
    </button>
  );
}

// One card per Space: its mark in the Space's colour, how many chats wait, work or are open, and the latest chat.
function SpaceCards() {
  const allSpaces = useApp((s) => s.spaces);
  const showOther = useApp((s) => s.settings.showOther);
  const agents = useApp((s) => s.agents);
  const selected = useApp((s) => s.selectedSpaceId);
  const theme = useApp((s) => s.resolvedTheme);
  const now = useNow();
  const shown = visibleSpaces({ spaces: allSpaces, settings: { showOther } }).filter((sp) => !sp.virtual || agents.some((a) => a.spaceId === sp.id && !a.archived));
  return (
    <section className="home-section" aria-label="Spaces">
      <div className="home-head">
        <h2>Spaces</h2>
        <button type="button" className="home-more" onClick={() => openMapAt()}>
          Map <Kbd>{['Mod', 'G']}</Kbd>
        </button>
      </div>
      <div className="home-grid">
        {shown.map((sp) => (
          <SpaceCard
            key={sp.id}
            space={sp}
            chats={agents.filter((a) => a.spaceId === sp.id && !a.archived)}
            accent={spaceAccent(allSpaces, sp.id, theme)}
            selected={sp.id === selected}
            now={now}
          />
        ))}
        <div className="home-card hs-new">
          <button type="button" className="hs-new-btn" onClick={() => openNewSpace()}>
            <Icon name="plus" size={14} /> New Space…
          </button>
          {!RELAY_MODE && (
            <button type="button" className="hs-new-btn hs-connect" onClick={() => openConnectServer()} title="Real on another computer, over SSH">
              <Icon name="globe" size={14} /> Add Computer…
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function SpaceCard({ space, chats, accent, selected, now }) {
  const c = counts(chats);
  const latest = chats.reduce((best, a) => (!best || (a.lastActive || 0) > (best.lastActive || 0) ? a : best), null);
  const projects = (space.projects || []).length;
  const mc = useApp((s) => machineFor(space, s));
  const tally = [
    ['needs_input', c.needs_input, 'need input'],
    ['working', c.working, 'working'],
    ['open', c.open, 'open'],
  ].filter(([, n]) => n > 0);
  return (
    <div className={cx('home-card hs-card', selected && 'selected')} data-space={space.id} style={{ '--space': accent }}>
      <button type="button" className="hs-head" onClick={() => selectSpace(space.id)} title={`Open ${space.title}: its chats in the sidebar and its tabs`}>
        <span className="hs-mark">{initials(space.title)}</span>
        <span className="hs-title">
          <span className="hs-name">{space.title}</span>
          <span className="hs-sub">
            {plural(chats.length, 'chat')}
            {projects > 0 && ` · ${plural(projects, 'project')}`}
            {mc && ` · ${machineLine(mc)}`}
          </span>
        </span>
        <span className="hs-tally">
          {tally.map(([st, n, label]) => (
            <span key={st} className="hs-n" title={`${n} ${label}`}>
              <StatusDot state={st} className="mini" title="" />
              {n}
            </span>
          ))}
        </span>
      </button>
      {latest ? (
        <button type="button" className="hs-latest" onClick={() => openAgent(latest.id)} title={`Open ${latest.name}`}>
          <StatusDot agent={latest} />
          <span className="hs-latest-name">{latest.name}</span>
          <span className="hs-latest-text"><MessagePreview text={latest.lastPrompt} /></span>
          <span className="hc-time">{relTime(latest.lastActive, now)}</span>
        </button>
      ) : (
        <div className="hs-latest hs-empty">No chats yet</div>
      )}
    </div>
  );
}
