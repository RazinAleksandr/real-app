// The video guide's timeline, shared by the stage (stage.js), the recorder (record.mjs: length, voice cues) and the
// website's clip cutter (site/tools/make-media.mjs).
//
// The Mac story is written on its own clock, "story time" (the first 30 s cut). Each of its beats is stretched to
// its place in the video so the voice-over fits, and the phone beat is new: while it plays, the Mac holds the story
// at PHONE.at and the phone runs on video time.
export const FPS = 30;
export const DURATION = 40; // seconds of video

// [story from, story to, video from, video to]
const SEGMENTS = [
  [0, 3, 0, 3.2], // title
  [3, 8, 3.2, 9.2], // Map
  [8, 13, 9.2, 14.2], // open a chat
  [13, 19.8, 14.2, 21.0], // ⌥Space
  [19.8, 25, 29.0, 34.4], // enter a Space (the phone beat plays before it)
  [25, 30, 34.4, DURATION], // end card
];
export const PHONE = { from: 21.0, to: 29.0, at: 19.8 };
export const END = 34.4; // the end card, video time

// video time → story time (constant during the phone beat)
export function story(t) {
  if (t >= PHONE.from && t < PHONE.to) return PHONE.at;
  for (const [a, b, va, vb] of SEGMENTS) if (t < vb || vb === DURATION) return a + ((Math.max(t, va) - va) * (b - a)) / (vb - va);
  return 30;
}
// story time → video time
export function video(s) {
  // at 19.8 (the phone beat's hold) this answers the later side: where the Space beat starts
  for (const [a, b, va, vb] of SEGMENTS) if (s < b || b === 30) return va + ((Math.max(s, a) - a) * (vb - va)) / (b - a);
  return DURATION;
}

// Captions, video time: [from, to] per line of captions.js (map, session, palette, phone, space).
export const CAPS = [
  [3.45, 9.1],
  [9.25, 14.1],
  [14.25, 20.9],
  [21.15, 28.75],
  [29.1, 34.1],
];

// Voice-over cues, video time: one per line of captions.js voice (title, map, session, palette, phone, space, end).
// record.mjs warns when a clip would run into the next cue.
export const VOICE = [0.2, 3.5, 9.55, 14.45, 21.35, 29.3, 34.9];

// The website's feature clips, cut from the captionless render: name, story from, story to, poster (story s).
export const CLIPS = [
  ['map', 3.45, 7.9, 6.65],
  ['session', 8.0, 12.9, 12.2],
  ['palette', 13.0, 19.6, 16.5],
  ['space', 19.8, 24.7, 23.2],
];
