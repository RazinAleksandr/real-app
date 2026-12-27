// Tidy Up: chats nobody used for a while go to the archive (server lib/tidy.js decides which and why), the rows that are
// on screen fly to the orb, one Undo brings the whole batch back, and only the user deletes, from the archive
// (SPEC.md "Tidy Up").
import { api } from './api.js';
import { getState, setState, toast, dismissToast, errorToast, confirmDialog, openTab, refresh, agentById } from './state.js';

// Why a chat can go, in the user's words: the card and Review say it with the period, the archive about one chat.
export const TIDY_REASONS = ['quiet', 'try', 'folder'];
export const reasonText = (reason, days) => ({
  quiet: `quiet for ${days} days`,
  try: 'with one message',
  folder: 'without their folder',
}[reason]);
export const ARCHIVED_WHY = { quiet: 'Quiet for a while', try: 'One message', folder: 'Folder is gone', you: 'By you' };
export const TIDY_DAYS = [[7, '7 days'], [14, '14 days'], [30, '30 days'], [0, 'Never']];

export const chats = (n) => `${n} chat${n === 1 ? '' : 's'}`;

export function loadTidy() {
  return api.tidy().then((r) => setState({ tidy: r }), () => setState({ tidy: null }));
}

// The chats Real suggests to archive now, those this window still has.
export function tidyItems(s = getState()) {
  return (s.tidy?.items || []).filter((x) => { const a = agentById(x.id, s); return a && !a.archived; });
}

// Open Review: from the card, or "Tidy Up Chats…" in the palette (which looks again, also after Not Now).
export async function openTidyReview() {
  try {
    const tidy = await api.tidy(true);
    setState({ tidy, tidyReview: true, proactivePanel: false });
  } catch (e) {
    errorToast(e, 'Could not look for old chats');
  }
}

// Archive these; `keep`: the ones unticked in Review, which are not suggested again until they are used.
export async function archiveTidy(ids, keep = []) {
  // asked while they fly, once the rows have closed up: the list and the card change as the last one lands
  const flight = flyToOrb(ids);
  const answer = Promise.race([flight, new Promise((r) => setTimeout(r, SPREAD_MS + 160))]).then(() => api.tidyArchive(ids, keep));
  answer.catch(() => {});
  await flight;
  setState({ tidyReview: false });
  try {
    const r = await answer;
    apply(r);
    if (r.skipped) toast({ kind: 'info', title: `${chats(r.skipped)} stayed`, body: 'They were in use again.' });
    if (!getState().proactivePanel) {
      toast({ key: 'tidy', kind: 'info', title: `Archived ${chats(r.last.count)}`, timeout: 10000, actions: [{ label: 'Undo', run: () => undoTidy(r.last.id) }] });
    }
  } catch (e) {
    await refresh().catch(() => {});
    errorToast(e, 'Could not archive the chats');
  }
}

export async function undoTidy(id) {
  dismissToast(getState().toasts.find((t) => t.key === 'tidy')?.id);
  try {
    const r = await api.tidyUndo(id);
    apply(r);
  } catch (e) {
    errorToast(e, 'Could not bring the chats back');
  }
}

export function notNowTidy() {
  api.tidySnooze().then((tidy) => setState({ tidy }), (e) => errorToast(e, 'Could not save'));
}

export function setTidy(patch) {
  const before = getState().tidy;
  setState({ tidy: { ...before, ...patch } });
  api.setTidy(patch).then((tidy) => setState({ tidy }), (e) => { setState({ tidy: before }); errorToast(e, 'Could not save'); });
}

// ---------------------------------------------------------------- the archive

export function openArchive() {
  if (!getState().isMobile) openTab('archive');
}

export async function unarchive(ids) {
  try {
    apply(await api.unarchive(ids));
  } catch (e) {
    errorToast(e, 'Could not bring back the chats');
  }
}

// Only by hand, always with a question that says how many and that it is for good. `stay`: the chats of agents that have
// no command to delete one. true: deleted.
export async function deleteChats(ids, { title, lead, stay = 0 } = {}) {
  const yes = await confirmDialog({
    title: title || `Delete ${chats(ids.length)}?`,
    body: [
      lead,
      `The conversation${ids.length === 1 ? '' : 's'} will be gone for good: this cannot be undone. Your code, worktrees, notes and boards stay.`,
      stay ? `${chats(stay)} will stay: ${stay === 1 ? 'its agent has' : 'their agents have'} no way to delete a chat.` : '',
    ].filter(Boolean),
    ok: ids.length === 1 ? 'Delete' : `Delete ${ids.length}`,
    danger: true,
  });
  if (!yes) return false;
  try {
    const r = await api.deleteChats(ids);
    apply(r);
    if (r.failed?.length) toast({ kind: 'warn', title: `${chats(r.failed.length)} could not be deleted`, body: r.failed[0].message, timeout: 8000 });
    return true;
  } catch (e) {
    errorToast(e, 'Could not delete');
    return false;
  }
}

function apply(r) {
  setState({ ...(r.agents && { agents: r.agents }), ...(r.tidy && { tidy: r.tidy }), archiveRev: (getState().archiveRev || 0) + 1 });
}

// ---------------------------------------------------------------- the flight

const FLY_MAX = 14; // rows that fly: the ones on screen, never more
const FLY_MS = 560; // one row's way
const SPREAD_MS = 330; // from the first start to the last; with the way and the glow it stays under a second

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const onScreen = (el) => {
  const r = el.getBoundingClientRect();
  const box = el.closest('.tree, .td-list')?.getBoundingClientRect();
  const top = Math.max(0, box?.top ?? 0);
  const bottom = Math.min(innerHeight, box?.bottom ?? innerHeight);
  return r.width > 0 && r.top >= top - 2 && r.bottom <= bottom + 2 ? r : null;
};

// Where the chats leave from: their rows in Review when it is open, else the sidebar's rows; the ones folded under
// "Show N older" come out of that line, a few for each.
function starts(ids) {
  const want = new Set(ids);
  const out = [];
  const seen = new Set();
  const review = document.querySelector('.td-list');
  for (const el of (review || document).querySelectorAll(review ? '.td-row[data-agent]' : '.tree .row-agent[data-agent]')) {
    if (!want.has(el.dataset.agent)) continue;
    const r = onScreen(el);
    if (r) { out.push({ id: el.dataset.agent, r, el }); seen.add(el.dataset.agent); }
  }
  if (!review) {
    for (const el of document.querySelectorAll('.tree .row-more[data-older]')) {
      const r = onScreen(el);
      if (!r) continue;
      for (const id of el.dataset.older.split(' ').filter((x) => want.has(x) && !seen.has(x)).slice(0, 5)) out.push({ id, r, fold: true });
    }
  }
  out.sort((a, b) => a.r.top - b.r.top);
  const step = Math.max(1, out.length / FLY_MAX);
  return out.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)).slice(0, FLY_MAX);
}

// Each row draws together into a small pill and goes to the orb on an arc, one after another; the orb takes them with a
// soft glow. Resolves when the last one is in. Nothing moves with reduced motion.
async function flyToOrb(ids) {
  const orb = document.querySelector('.orb-btn .orb');
  const from = orb && !reduced() ? starts(ids) : [];
  if (!from.length) return;
  const o = orb.getBoundingClientRect();
  const to = { x: o.left + o.width / 2, y: o.top + o.height / 2 };
  const layer = document.createElement('div');
  layer.className = 'tidy-fly';
  layer.setAttribute('aria-hidden', 'true');
  document.body.append(layer);
  const gap = from.length > 1 ? Math.min(55, SPREAD_MS / (from.length - 1)) : 0;
  const moves = from.map(({ id, r, el, fold }, i) => {
    const pill = document.createElement('span');
    pill.className = 'tidy-pill';
    pill.textContent = agentById(id)?.name || '';
    layer.append(pill);
    const x0 = r.left + (fold ? 18 : 10);
    const y0 = r.top;
    const w = pill.offsetWidth;
    // the end: the pill's middle on the orb's; the arc leans up, more for rows further down
    const end = { x: to.x - w / 2, y: to.y - r.height / 2 };
    const mid = { x: x0 + (end.x - x0) * 0.42, y: Math.min(y0, end.y) + (y0 - end.y) * 0.12 };
    const at = (t) => ({ x: (1 - t) ** 2 * x0 + 2 * (1 - t) * t * mid.x + t * t * end.x, y: (1 - t) ** 2 * y0 + 2 * (1 - t) * t * mid.y + t * t * end.y });
    const frames = [{ transform: `translate(${x0}px, ${y0}px) scale(1)`, opacity: 0, offset: 0 }];
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      const p = at(t * t * (3 - 2 * t)); // slow out of the list, slow into the orb
      frames.push({ transform: `translate(${p.x}px, ${p.y}px) scale(${(0.94 - 0.8 * t ** 2.2).toFixed(3)})`, opacity: t < 0.85 ? 1 : 1 - (t - 0.85) * 4, offset: 0.16 + 0.84 * t });
    }
    const delay = i * gap;
    if (el) {
      el.style.overflow = 'hidden';
      el.animate([{ height: `${r.height}px`, opacity: 1 }, { height: `${r.height}px`, opacity: 0, offset: 0.35 }, { height: 0, minHeight: 0, paddingTop: 0, paddingBottom: 0, opacity: 0 }], { duration: 260, delay: delay + 40, easing: 'ease-in-out', fill: 'forwards' });
    }
    return pill.animate(frames, { duration: FLY_MS, delay, fill: 'both' }).finished;
  });
  const button = orb.closest('.orb-btn');
  const glow = setTimeout(() => button.classList.add('takes'), FLY_MS * 0.7);
  await Promise.all(moves).catch(() => {});
  clearTimeout(glow);
  layer.remove();
  setTimeout(() => button.classList.remove('takes'), 500);
}
