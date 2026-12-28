// Send Feedback…: a message to the author from Real itself, without GitHub or a mail program. In Help (?), ⌘K, What's
// New, Settings → About, the Mac's Help menu and the phone's About, when the server can pass it on. It goes only when the person presses Send, and only
// what the window shows: the text, the email if one is given, Real's version and the system (feedbackAbout).
// The unsent text is kept in this browser until it is sent, so a lost connection or a closed window loses nothing.
import { api } from './api.js';
import { getState, setState, toast } from './state.js';
import { hostCaps } from './lib.js';
import { REPORT_LABEL, BY_EMAIL_LABEL, aboutNow, loadAbout, openReport, openSupport } from './report.js';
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
  if (email.trim() && (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) return 'Check the email address, or leave it empty.';
  return null;
}

/** Throws when it did not go; the text stays then. The id is the message's own: sent twice, it is one message. */
export async function sendFeedback(draft) {
  const id = draft.id || [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  saveDraft({ ...draft, id });
  await api.sendFeedback({ id, text: draft.text.trim(), email: draft.email.trim() || null, about: aboutLine() });
  saveDraft(EMPTY);
  closeFeedback();
  toast({ kind: 'success', title: 'Thank you. A person will read it.' });
}

/** The server knows where to send it. An older Real behind a newer phone page, a Real without the address and the demo
 * (which sends nothing) do not. */
export const canSendFeedback = () => !!hostCaps.feedback;

/** The ways to write to the author, for ⌘K, Help and Settings: this window, or GitHub and the email without it.
 * `also`: other words ⌘K finds it by. The places call loadAbout() when they open, for GitHub's address. */
export const contactCommands = () =>
  canSendFeedback()
    ? [{ id: 'feedback', label: FEEDBACK_LABEL, also: [REPORT_LABEL, BY_EMAIL_LABEL, 'Bug', 'Contact'], run: openFeedback }]
    : [
        { id: 'report', label: REPORT_LABEL, title: "Opens GitHub's bug form in the browser, with the versions filled in. You send it.", run: openReport },
        { id: 'support', label: BY_EMAIL_LABEL, title: 'Opens the support page, with an email address', run: openSupport },
      ];

/** Real.app's Help → Send Feedback…: false when the page cannot, and the app opens the support page. */
export function openFeedbackFromApp() {
  if (!canSendFeedback()) return false;
  openFeedback();
  return true;
}
