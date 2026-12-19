// The social promo's timeline (video seconds), shared by promo.js and record.mjs (--cut promo).
export const FPS = 30;
export const DURATION = 40;
export const VOICE = []; // no voice-over: social feeds play muted

// The beats: [from, to]
export const B = {
  map: [0, 4.6], // every chat on one map, the yellow one waits
  phone: [4.6, 12.4], // a push, an answer from the phone, the Mac's chat turns blue
  pal: [12.4, 19.0], // ⌥Space: a task goes to the chat that knows the code
  board: [19.0, 24.5], // the agent answers on the board
  journal: [24.5, 29.6], // and writes it down in AJournal
  pro: [29.6, 34.6], // Proactive: work left halfway, Yes, send
};
export const END = 34.6;

// Captions [from, to], one per beat in this order: map, phone, pal, board, journal, pro
export const CAPS = Object.values(B).map(([a, b]) => [a + 0.15, b - 0.1]);
