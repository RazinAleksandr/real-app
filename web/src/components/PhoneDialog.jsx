// Connect Phone…: the one place with the pairing QR of Real for iPhone and Android. Opening it turns the relay on (the phone
// reaches this computer only through it); the QR, the paired phones and the switch are the Remote panel's own
// (RelaySection in Sidebar.jsx).
import { useEffect, useRef } from 'react';
import { useApp, closeConnectPhone } from '../state.js';
import { Spinner } from './common.jsx';
import { useFocusReturn } from '../focus.js';
import { RelaySection } from './Sidebar.jsx';

export function PhoneDialog() {
  const d = useApp((s) => s.phoneDialog);
  if (!d) return null;
  return <PhoneDialogInner key={d.nonce} />;
}

function PhoneDialogInner() {
  const relay = useApp((s) => s.relay);
  const dialogRef = useRef(null);
  const doneRef = useRef(null);
  useFocusReturn(dialogRef);
  useEffect(() => doneRef.current?.focus(), []); // keys go to the dialog, not to the chat under it
  useEffect(() => {
    const onEsc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      closeConnectPhone();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), closeConnectPhone())}>
      <div ref={dialogRef} className="modal ns-dialog ph-dialog" role="dialog" aria-labelledby="ph-title">
        <h3 id="ph-title">Connect Phone</h3>
        <p className="muted">
          Open Real on your iPhone or Android phone and tap <b>Scan QR Code</b>. iPhone already paired with another
          computer? Tap the computer menu at the top right, then <b>Add Computer…</b>
        </p>
        {!relay?.enabled ? (
          <div className="ns-hint">
            <Spinner size={10} /> Turning on Use from anywhere…
          </div>
        ) : null}
        <RelaySection />
        <div className="btn-row right">
          <button type="button" ref={doneRef} className="btn primary" onClick={closeConnectPhone}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
