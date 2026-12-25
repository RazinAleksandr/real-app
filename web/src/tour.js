// Getting started: one record of the steps done and how they are shown, kept between launches. Two views read it:
// the spotlight tour (first meeting, components/Tour.jsx) and the "Get started" checklist in the corner (the same
// file), which stays after the tour is cut short. A step is checked off by doing the real thing, in either view.
//
// The tour starts by itself once, when Real has no Space yet; a Real that already has Spaces never starts it on its
// own. "How Real works" (and Help, which shows the same card) has Take the Tour and Show Checklist.
import { useEffect, useSyncExternalStore } from 'react';
import { store as ls } from './lib.js';

// A waiting chat adds a practice reply. The phone keeps its shorter route.
export const DESKTOP_STEPS = ['space', 'project', 'chat', 'map', 'reply', 'inbox', 'palette'];
export const MOBILE_STEPS = ['space', 'chat', 'map'];
export const OPTIONAL_STEPS = new Set(['reply', 'palette']);
export const BASIC_STEPS = DESKTOP_STEPS.filter((s) => s !== 'reply');

// view: tour (the spotlight) | list (the checklist) | closed (× on the checklist) | done (every step) | off (never shown)
// done: the steps checked off; collapsed: the checklist folded to its header.
let key = 'gettingStarted';
let rec = { view: 'off', done: [], skipped: [], collapsed: false };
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
  if (saved?.view) save({
    view: saved.view,
    done: [...new Set([...(saved.done || []), ...early])],
    skipped: saved.skipped || [],
    previewId: saved.previewId,
    emptyId: saved.emptyId,
    collapsed: !!saved.collapsed,
  });
  else save({ view: hasSpaces ? 'off' : 'tour', done: early, collapsed: false });
}

// The checklist can close after the required steps. The spotlight ends with a card even if an optional step was skipped.
export const finished = (steps) => steps.every((s) => OPTIONAL_STEPS.has(s) || rec.done.includes(s) || rec.skipped.includes(s));
export const nextStep = (steps) => steps.find((s) => !rec.done.includes(s) && !rec.skipped.includes(s)) || null;

export function markStep(id) {
  if (!rec.done.includes(id)) save({ done: [...rec.done, id] });
}
// The Map can also be skipped if there is no visible chat. Skips never earn a check mark.
export function skipStep(id) {
  if (id === 'map' || OPTIONAL_STEPS.has(id)) save({ skipped: [...rec.skipped, id] });
}

export const inProjectFolder = (space, projectId, runIn) =>
  space?.projects.length === 0 || (!!projectId && runIn !== 'root');

// An empty session can receive its first prompt later in the terminal.
export function createdChat(agent, prompt) {
  if (rec.done.includes('chat')) return;
  if (prompt?.trim()) markStep('chat');
  else save({ emptyId: agent.id });
}

export function previewChat(id, waiting) {
  if (waiting && rec.view === 'tour' && rec.done.includes('map') && !rec.done.includes('reply') && rec.previewId !== id) save({ previewId: id });
  if (!rec.done.includes('map')) save({ previewId: id, done: [...rec.done, 'map'] });
}

// The tour returns to the previewed chat. Outside the tour a search for any chat counts.
export function openedResult(id, previousExists) {
  if (rec.view !== 'tour' || !previousExists || id === rec.previewId) markStep('palette');
}

// The tour cut short (a click outside, Esc, Skip Tour) or ended with steps left: the checklist takes over.
export function leaveTour(steps) {
  save({ view: finished(steps) ? 'done' : 'list', collapsed: false });
}
/** Take the Tour: the spotlight again, from the start (only a Space that exists stays checked off). */
export const takeTour = (hasSpaces) => save({ view: 'tour', skipped: [], previewId: null, emptyId: null, done: hasSpaces ? ['space'] : [] });
/** Show Me in the checklist: the spotlight from the step it is at. */
export const showTour = () => save({ view: 'tour' });
/** Show Checklist: always the list, even after × or with every step done. */
export const showChecklist = () => save({ view: 'list', skipped: [], collapsed: false });
export const closeChecklist = () => save({ view: 'closed' });
export const foldChecklist = (collapsed) => save({ collapsed });

// The ⌥Space panel is another page of the same origin: it reports opening a search result, and the main window hears it.
const PALETTE_KEY = 'tourPaletteAt';
export const notePaletteResult = (id) => ls.set(PALETTE_KEY, { id, at: Date.now() });
export const paletteResult = () => ls.get(PALETTE_KEY, null)?.id;
export const PALETTE_STORAGE_KEY = `orbit.${PALETTE_KEY}`;

// The Map uses a canvas. Read its current node bounds on demand, including pan, zoom and layout animation.
let measureChat;
export function registerMap(measure) {
  measureChat = measure;
  return () => { if (measureChat === measure) measureChat = null; };
}
export const chatBounds = (id) => measureChat?.(id);

// Sample buttons fill the controlled input in the active form. They never submit it.
const examples = new Map();
export function useTourExample(step, setText) {
  useEffect(() => {
    examples.set(step, setText);
    return () => { if (examples.get(step) === setText) examples.delete(step); };
  }, [step, setText]);
}
export const fillExample = (step, text) => examples.get(step)?.(text);
