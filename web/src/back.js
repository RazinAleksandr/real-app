// Android's Back (the gesture or the button, in Chrome and in Real for Android): it presses the Back, Close or Cancel
// on top of the page (the controls marked data-back), so the phone page goes back a screen or closes a sheet instead
// of leaving Real. Chrome hands Back to the page through a CloseWatcher while one is open and leaves the page while
// none is, so one is open exactly while there is somewhere to go back to. (A history entry per step would not do:
// Chrome skips the entries a page adds without a tap, so the second Back in a row would leave.) On the home screen
// there is nowhere to go, and Back leaves Real as it leaves any Android app. Other platforms have no system Back, so
// this runs only on Android.
import { getState, setState, subscribeState } from './state.js';

const supported = () => typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent) && typeof CloseWatcher === 'function';

// What Back does now, or null when there is nothing to go back to.
function backAction() {
  const s = getState();
  if (s.contextMenu) return () => setState({ contextMenu: null });
  if (s.quickPick) return () => setState({ quickPick: null });
  // While a new chat, Space, project or note is being written, Back keeps it: a stray swipe must not throw the text
  // away. Its Cancel (or Create, Save) closes it.
  if (s.noteSheet || s.newForm || s.projectForm || s.mobile.newSpace) return () => {};
  // Sheets and dialogs come after the screen in the page, so the last marked control is the one on top.
  const marked = [...document.querySelectorAll('[data-back]')].filter((el) => el.getClientRects().length && !el.disabled);
  const el = marked[marked.length - 1];
  return el ? () => el.click() : null;
}

let watcher = null;
let escAt = -1e9; // Esc on a keyboard is a close request too, and the page's own Esc handlers have acted on it already

function onClose() {
  watcher = null;
  if (performance.now() - escAt > 100) backAction()?.();
  requestAnimationFrame(sync);
}

function sync() {
  const want = !!backAction();
  if (want && !watcher) {
    watcher = new CloseWatcher();
    watcher.addEventListener('close', onClose);
  } else if (!want && watcher) {
    watcher.destroy();
    watcher = null;
  }
}

export function startSystemBack() {
  if (!supported() || startSystemBack.on) return;
  startSystemBack.on = true;
  window.addEventListener('keydown', (e) => e.key === 'Escape' && (escAt = performance.now()), true);
  // after React has drawn each change, so the marked controls on screen are the new ones
  let queued = false;
  subscribeState(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sync();
    });
  });
  sync();
  // The smoke test's Back in the fixture world (Playwright has no Back key): true when the page took it, false when
  // Back would leave Real.
  window.__realSystemBack = () => {
    if (!getState().fixtures || !watcher) return false;
    watcher.requestClose();
    return true;
  };
}
