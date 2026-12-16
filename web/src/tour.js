// Getting started: one record of the steps done and how they are shown, kept between launches. Two views read it:
// the spotlight tour (first meeting, components/Tour.jsx) and the "Get started" checklist in the corner (the same
// file), which stays after the tour is cut short. A step is checked off by doing the real thing, in either view.
//
// The tour starts by itself once, when Real has no Space yet; a Real that already has Spaces never starts it on its
// own. "How Real works" (and Help, which shows the same card) has Take the Tour and Show Checklist.
import { useSyncExternalStore } from 'react';
import { store as ls } from './lib.js';

// The Mac window's steps; the narrow window (and the phone's browser) has a shorter list.
export const DESKTOP_STEPS = ['space', 'project', 'chat', 'map', 'palette'];
export const MOBILE_STEPS = ['space', 'chat', 'map'];
export const OPTIONAL_STEPS = new Set(['palette']);

// view: tour (the spotlight) | list (the checklist) | closed (× on the checklist) | done (every step) | off (never shown)
// done: the steps checked off; collapsed: the checklist folded to its header.
let key = 'gettingStarted';
let rec = { view: 'off', done: [], collapsed: false };
let ready = false;
const subs = new Set();

function save(patch) {
  rec = { ...rec, ...patch };
  if (ready) ls.set(key, rec);
  subs.forEach((f) => f());
}

export const getTour = () => rec;
export const useTour = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => rec);

/** After the first load. The fixture worlds keep their own record, so a demo never marks the real one as seen. */
export function initTour({ fixtures, hasSpaces }) {
  key = fixtures ? 'gettingStartedFixtures' : 'gettingStarted';
  const saved = ls.get(key, null);
  const early = rec.done; // steps done before the record was read (e.g. the Map restored with the layout)
  ready = true;
  if (saved?.view) save({ view: saved.view, done: [...new Set([...(saved.done || []), ...early])], collapsed: !!saved.collapsed });
  else save({ view: hasSpaces ? 'off' : 'tour', done: early, collapsed: false });
}

// Every view counts all the steps, the optional one too ("n of 5"). The tour runs to its last step (the optional one
// ends with Done); the checklist is finished once the steps that are not optional are done.
const isFinished = (steps, done, view) =>
  steps.filter((s) => view === 'tour' || !OPTIONAL_STEPS.has(s)).every((s) => done.includes(s));
export const finished = (steps) => isFinished(steps, rec.done, rec.view);

/** A step was done for real (anywhere: the tour, the checklist or on one's own). The view ends when this step finishes
 * it; a list opened again after its steps were done stays until ×. */
export function markStep(id, steps = DESKTOP_STEPS) {
  if (rec.done.includes(id)) return;
  const done = [...rec.done, id];
  const open = rec.view === 'tour' || rec.view === 'list';
  const ends = open && !isFinished(steps, rec.done, rec.view) && isFinished(steps, done, rec.view);
  save({ done, view: ends ? 'done' : rec.view });
}

/** The first step of the list not done yet. */
export const nextStep = (steps) => steps.find((s) => !rec.done.includes(s)) || null;

// The tour cut short (a click outside, Esc, Skip Tour) or ended with steps left: the checklist takes over.
export function leaveTour(steps) {
  save({ view: isFinished(steps, rec.done, 'list') ? 'done' : 'list', collapsed: false });
}
/** Take the Tour: the spotlight again, from the start (only a Space that exists stays checked off). */
export const takeTour = (hasSpaces) => save({ view: 'tour', done: hasSpaces ? ['space'] : [] });
/** Show Me in the checklist: the spotlight from the step it is at. */
export const showTour = () => save({ view: 'tour' });
/** Show Checklist: always the list, even after × or with every step done (then "5 of 5"). */
export const showChecklist = () => save({ view: 'list', collapsed: false });
export const closeChecklist = () => save({ view: 'closed' });
export const foldChecklist = (collapsed) => save({ collapsed });

// The ⌥Space panel is another page of the same origin: it notes the time it was shown, and the main window hears it.
const PALETTE_KEY = 'tourPaletteAt';
export const notePaletteShown = () => ls.set(PALETTE_KEY, Date.now());
export const PALETTE_STORAGE_KEY = `orbit.${PALETTE_KEY}`;
