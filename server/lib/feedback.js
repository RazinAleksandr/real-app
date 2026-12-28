// Send Feedback (POST /api/feedback): passes the message the person sent to the author's Worker (feedback/), exactly the
// fields its window showed and nothing of this computer. Without an address there is no Send Feedback: the page then
// offers GitHub's form and the email instead (capabilities.feedback in GET /api/health).
import { HttpError } from './util.js';

// The author's Worker (feedback/README.md). ORBIT_FEEDBACK_URL names another one; 'off' (anything that is no address)
// turns it off. Every test that starts a server sets it: test/feedback.mjs fails when one does not.
const DEFAULT_URL = 'https://feedback.real-agents.dev/';
const MAX_TEXT = 5000;

export function feedbackUrl(raw = process.env.ORBIT_FEEDBACK_URL ?? DEFAULT_URL) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)) ? u.href : null;
  } catch {
    return null;
  }
}

const fail = (status, error, message) => new HttpError(status, { error, message });
const later = () => fail(502, 'feedback_unreachable', 'The author’s server did not answer.');

export async function sendFeedback(body) {
  const url = feedbackUrl();
  if (!url) throw fail(404, 'feedback_off', 'This Real cannot send feedback.');
  const { id, text, email = null, about = '' } = body || {};
  if (typeof text !== 'string' || !text.trim()) throw fail(400, 'feedback_empty', 'Write a message first.');
  if (text.length > MAX_TEXT) throw fail(400, 'feedback_too_long', `The message is longer than ${MAX_TEXT} characters.`);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', 'user-agent': 'Real' }, body: JSON.stringify({ id, text, email, about }),
    });
  } catch {
    throw later();
  }
  await res.body?.cancel().catch(() => {});
  if (res.ok) return { ok: true };
  if (res.status === 429) throw fail(429, 'feedback_too_many', 'Too many messages for now. Try again later.');
  if (res.status >= 500) throw later();
  throw fail(400, 'feedback_refused', 'The author’s server did not take the message.');
}
