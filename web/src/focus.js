// The keyboard and the windows over the page: an open one keeps it, and returns it when it closes.
import { useLayoutEffect } from 'react';

// ref: the window's element. When it closes, the keyboard goes back to where it was when it opened, unless it is
// somewhere else by then. open: for one that stays mounted while closed.
export function useFocusReturn(ref, open = true) {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement; // a layout effect: before the window's own effects move the focus
    const el = ref.current;
    return () => {
      const at = document.activeElement;
      if ((!at || at === document.body || el?.contains(at)) && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

// What covers the page (a note beside the list in a wide mobile window does not). A new window is kept in by its
// backdrop's class; nothing to add to the window itself.
const WINDOWS = '.modal-backdrop, .palette-backdrop, .demo-backdrop, .m-switcher, .jn-viewer, .jn-sheet:not(.in-panel, .wide *)';
const CONTROLS = 'a[href], button, input, select, textarea, summary, video[controls], iframe, [tabindex]';
const layer = (el) => Number(getComputedStyle(el).zIndex) || 0;

// The window the user sees: the highest one, of equals the last opened.
const topWindow = () => [...document.querySelectorAll(WINDOWS)].reduce((top, el) => (top && layer(top) > layer(el) ? top : el), null);

// Is a window open? Then the page's shortcuts (App.jsx, Mobile.jsx) and a chat's terminal (terminals.js) wait. The
// palette is not one here: the shortcuts work in it. `but`: what else is not one to who asks.
export const windowOpen = (but) => {
  const win = topWindow();
  return !!win && !win.querySelector(':scope > .palette:not(.quick-pick)') && !(but && win.matches(but));
};

// Tab and Shift+Tab with a window open go around its controls, buttons too (WebKit's own Tab passes them over) and
// never to what is under it. One listener for every window (App.jsx), after the window's own keys.
export function keepTabInside(e) {
  if (e.key !== 'Tab' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey) return;
  if (stepInside(e.shiftKey)) e.preventDefault();
}

// One step in the open window; false when there is none. Also for a page in a frame, which passes its Tab on.
export function stepInside(back) {
  const win = topWindow();
  if (!win) return false;
  const all = [...win.querySelectorAll(CONTROLS)].filter((el) => el.tabIndex >= 0 && !el.disabled);
  const at = all.indexOf(document.activeElement);
  const from = at < 0 && back ? 0 : at; // from nowhere: the first one, or the last
  for (let i = 1; i <= all.length; i++) {
    const el = all[(from + (back ? all.length - i : i)) % all.length];
    if (el === document.activeElement && !el.matches(':focus-visible')) el.blur(); // the only one: so that it gets its ring
    el.focus({ focusVisible: true }); // WebKit shows no ring for a focus set from a script otherwise
    if (document.activeElement !== el) continue; // hidden: it cannot take the keyboard
    if (el.tagName === 'INPUT') el.select(); // as the engine's own Tab does
    break;
  }
  return true;
}
