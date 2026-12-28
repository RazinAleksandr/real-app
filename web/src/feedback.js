// Send Feedback…: a message to the author from Real itself, without GitHub or a mail program. In Help (?), ⌘K, What's
// New, Settings → About, the Mac's Help menu and the phone's About. It goes only when the person presses Send, and only
// what the window shows: the text, the email if one is given, Real's version and the system (feedbackAbout).
// The unsent text is kept in this browser until it is sent, so a lost connection or a closed window loses nothing.
import { api } from './api.js';
import { getState, setState, toast } from './state.js';
import { hostCaps } from './lib.js';
import { aboutNow, loadAbout } from './report.js';
import { feedbackAbout } from './report-url.js';

export const FEEDBACK_LABEL = 'Send Feedback…';
export const MAX_TEXT = 5000;
const KEY = 'orbit.feedbackDraft';
const EMPTY = { text: '', email: '' };

export function readDraft() {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return EMPTY;
  }
}
export function saveDraft(draft) {
  try {
    if (draft.text.trim() || draft.email.trim()) localStorage.setItem(KEY, JSON.stringify(draft));
    else localStorage.removeItem(KEY);
  } catch { /* storage is full or off: the window still has the text */ }
}

export function openFeedback() {
  setState({ feedback: { nonce: Date.now() }, whatsNew: false, aboutReal: null, contextMenu: null, palette: null, quickPick: null });
  loadAbout().then(() => getState().feedback && setState({ feedback: { ...getState().feedback } })); // the versions line
}
export const closeFeedback = () => setState({ feedback: null });

export const aboutLine = () => feedbackAbout(aboutNow());

/** What stops the message from going, in words; null when it can go. */
export function problemWith({ text, email }) {
  if (text.length > MAX_TEXT) return `The message is ${text.length - MAX_TEXT} characters too long.`;
  if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) return 'Check the email address, or leave it empty.';
  return null;
}

/** Throws when it did not go; the text stays then. The id is the message's own: sent twice, it is one message. */
export async function sendFeedback(draft) {
  const id = draft.id || crypto.randomUUID?.() || String(Math.random()).slice(2);
  saveDraft({ ...draft, id });
  await api.sendFeedback({ id, text: draft.text.trim(), email: draft.email.trim() || null, about: aboutLine() });
  saveDraft(EMPTY);
  closeFeedback();
  toast({ kind: 'success', title: 'Thank you. A person will read it.' });
}

/** A server that cannot pass it on (an older Real behind a newer phone page) has no such command. */
export const canSendFeedback = () => !!hostCaps.feedback;
