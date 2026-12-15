// The keyboard, given back: a window or a form that takes it returns it when it closes.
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
