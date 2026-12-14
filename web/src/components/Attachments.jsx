// Attachments of a chat's message as chips (attachments.js): above the Chat view's message, a card for each note, part
// of a note, picture or file, with × to take it off; in a message sent, small chips before its words.
import Icon from '../icons.jsx';
import { useApp } from '../state.js';
import { noteLabel, excerptText, splitMessage } from '../attachments.js';
import { cx } from '../lib.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// What a chip says: its title and a line under it (a note's title from the notes the page has).
function describe(item, notes) {
  if (item.kind === 'note' || item.kind === 'excerpt') {
    const { title } = noteLabel(item.noteId, { notes });
    if (item.kind === 'excerpt') {
      const words = item.text || excerptText(item.path);
      return { icon: 'quote', title: words ? `“${words.replace(/\s+/g, ' ')}”` : title, sub: words ? `From ${title}` : 'Excerpt' };
    }
    const extra = [item.images?.length && plural(item.images.length, 'image', 'images'), item.audio && plural(item.audio, 'voice note', 'voice notes')].filter(Boolean);
    return { icon: 'journal', title, sub: ['Note', ...extra].join(' · ') };
  }
  if (item.kind === 'image') return { icon: 'image', title: item.name, sub: 'Image' };
  return { icon: 'file', title: item.name, sub: 'File' };
}

// A card above the message.
export function AttachChip({ item, onRemove }) {
  const d = describe(item, useApp((s) => s.notes));
  const thumb = item.thumb || item.thumbs?.[0];
  const photo = item.kind === 'image' && thumb;
  return (
    <div className={cx('att-chip', `att-${item.kind}`, photo && 'photo')} data-attach={item.kind} title={d.title}>
      {photo ? (
        <img className="att-photo" src={thumb} alt={d.title} draggable={false} />
      ) : (
        <>
          <span className={cx('att-tile', thumb && 'has-thumb')}>
            {thumb ? <img src={thumb} alt="" draggable={false} /> : null}
            <Icon name={d.icon} size={thumb ? 11 : 15} />
          </span>
          <span className="att-text">
            <span className="att-title">{d.title}</span>
            <span className="att-sub">{d.sub}</span>
          </span>
        </>
      )}
      <button type="button" className="att-x" aria-label={`Remove ${d.title}`} title="Remove" onPointerDown={(e) => e.preventDefault()} onClick={onRemove}>
        <Icon name="x" size={9} strokeWidth={2} />
      </button>
    </div>
  );
}

export function AttachTray({ items, onRemove }) {
  if (!items.length) return null;
  return (
    <div className="att-tray" aria-label="Attached">
      {items.map((it) => (
        <AttachChip key={it.key} item={it} onRemove={() => onRemove(it.key)} />
      ))}
    </div>
  );
}

// A small chip in a message sent.
function SentChip({ chip }) {
  const d = describe(chip, useApp((s) => s.notes));
  return (
    <span className={cx('att-pill', `att-${chip.kind}`)} title={`${d.title} · ${d.sub}`}>
      <Icon name={d.icon} size={12} />
      <span className="att-pill-t">{d.title}</span>
      {chip.images?.length > 0 && (
        <span className="att-pill-n">
          <Icon name="image" size={11} />
          {chip.images.length > 1 && chip.images.length}
        </span>
      )}
    </span>
  );
}

// A message as the user sent it: its attachments as chips, then its words (a note named later in them is a chip there).
export function SentText({ text }) {
  const { chips, parts } = splitMessage(text);
  if (!chips.length && !parts.some((p) => typeof p !== 'string')) return text;
  return (
    <>
      {chips.length > 0 && (
        <span className="att-pills">
          {chips.map((c, i) => (
            <SentChip key={i} chip={c} />
          ))}
        </span>
      )}
      {parts.map((p, i) => (typeof p === 'string' ? <span key={i}>{p}</span> : <SentChip key={i} chip={p} />))}
    </>
  );
}
