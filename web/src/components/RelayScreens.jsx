import Icon from '../icons.jsx';
import { useApp, bootRelay, forgetRelayMac } from '../state.js';
import { Spinner } from './common.jsx';

// The phone web app served by the Real relay (web built with --mode relay), before it is connected to a Mac:
// add to the Home Screen (iPhone Safari), scan the QR code (not paired), or wait for the Mac.

const ERRORS = {
  offer_expired: 'This QR code was already used or is more than 10 minutes old. Show a new one on the Mac and scan it again.',
  bad_secret: 'This QR code is not valid any more. Show a new one on the Mac and scan it again.',
  unknown_device: 'This phone was removed on the Mac. Scan the QR code again to pair it.',
  too_many_devices: 'The Mac already has 20 paired devices. Remove one in its Remote panel, then scan again.',
  auth_required: 'Pairing did not finish. Scan the QR code on the Mac again.',
};

function ShareGlyph() {
  return (
    <svg className="relay-share" width="15" height="18" viewBox="0 0 15 18" aria-hidden="true">
      <path d="M7.5 1v11M3.8 4.6 7.5 1l3.7 3.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 7.5H2.5v9h10v-9H10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

// iPhone Safari after the QR scan: the Home Screen app keeps its own storage and starts from this address, so it
// pairs by itself on its first start (and only then gets notifications).
export function RelayInstall() {
  return (
    <div className="pair-screen">
      <div className="pair-card relay-card">
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>Add Real to your Home Screen</h1>
        <p className="muted">It connects to your Mac from any network, end-to-end encrypted.</p>
        <ol className="relay-steps">
          <li>
            Tap <b>Share</b> <ShareGlyph /> below.
          </li>
          <li>
            Choose <b>Add to Home Screen</b>, then <b>Add</b>.
          </li>
          <li>
            Open <b>Real</b> from the Home Screen: it pairs with the Mac by itself.
          </li>
        </ol>
        <p className="muted small">Do it within 10 minutes: the code in the QR works once.</p>
        <button type="button" className="link relay-alt" onClick={() => bootRelay({ inBrowser: true })}>
          Use it in Safari instead (no notifications)
        </button>
      </div>
    </div>
  );
}

export function RelayPair() {
  const relay = useApp((s) => s.relay);
  const error = relay?.error;
  return (
    <div className="pair-screen">
      <div className="pair-card relay-card">
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>Pair with your Mac</h1>
        <p className="muted">
          On the Mac open <b>Real → Remote</b>, turn on <b>Use from anywhere</b> and scan the QR code with this phone’s camera.
        </p>
        {error && <p className="pair-error relay-error">{ERRORS[error] || `Could not pair: ${error}`}</p>}
        <p className="pair-hint muted">
          <Icon name="remote" size={14} /> Works on any network, no Tailscale
        </p>
      </div>
    </div>
  );
}

export function RelayWait() {
  const relay = useApp((s) => s.relay);
  const mac = relay?.mac || 'your Mac';
  const offline = relay?.state === 'waiting';
  return (
    <div className="pair-screen">
      <div className="pair-card relay-card">
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>{offline ? `${mac} is offline` : `Connecting to ${mac}…`}</h1>
        <p className="muted">
          {offline
            ? 'Real must be running on the Mac, awake and online. This page connects as soon as it is.'
            : 'Through the Real relay, end-to-end encrypted.'}
        </p>
        <div className="pair-status" role="status">
          <Spinner size={12} /> {offline ? 'Waiting for the Mac…' : 'Connecting…'}
        </div>
        <button type="button" className="link relay-alt" onClick={forgetRelayMac}>
          Pair with another Mac
        </button>
      </div>
    </div>
  );
}

// Over the app once it runs: the link to the Mac dropped (network change, Mac asleep).
export function RelayBanner() {
  const relay = useApp((s) => s.relay);
  if (!relay || relay.state === 'ready' || relay.state === 'idle') return null;
  const text = relay.state === 'waiting' ? `${relay.mac || 'The Mac'} is offline · waiting` : 'Reconnecting to the Mac…';
  return (
    <div className="relay-banner" role="status">
      <Spinner size={10} /> {text}
    </div>
  );
}
