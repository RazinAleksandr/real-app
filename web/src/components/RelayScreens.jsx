import { useEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, bootRelay, forgetRelayMac, backToPairedMac } from '../state.js';
import { offerFromLink } from '../relay.js';
import { tryDemo } from '../app.js';
import { Spinner } from './common.jsx';
import { openAboutReal } from './AboutReal.jsx';

// The phone web app served by the Real relay (web built with --mode relay), before it is connected to a Mac:
// add to the Home Screen (iPhone Safari), scan the QR code (not paired), or wait for the Mac.

const ERRORS = {
  offer_expired: 'This QR code was already used or is more than 10 minutes old. Show a new one on the Mac and scan it again.',
  bad_secret: 'This QR code is not valid any more. Show a new one on the Mac and scan it again.',
  unknown_device: 'This phone was removed on the Mac. Scan the QR code again to pair it.',
  too_many_devices: 'The Mac already has 20 paired devices. Remove one there (+ → Connect iPhone… lists them), then scan again.',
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

// Someone's invitation, opened in a browser (relay.js takeInvite): Real on the computer takes it.
export function RelayInvite({ link }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="pair-screen">
      <div className="pair-card relay-card">
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>You are invited to Real</h1>
        <p className="muted">Copy the link and paste it in Real on your computer. It works once, for one person.</p>
        <button type="button" className="btn primary" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}>
          {copied ? 'Copied' : 'Copy Link'}
        </button>
        <p className="muted small">
          No Real yet? <a href="https://github.com/RazinAleksandr/real-app/releases/latest">Get it</a>, then open the invitation again.
        </p>
      </div>
    </div>
  );
}

// Not paired: scan the code on the Mac here (where the browser reads QR codes: Android), paste its link, or look around
// in the demo. As the iPhone app's first screen (ios/Real/PairView.swift).
const canScan = () => typeof BarcodeDetector === 'function' && !!navigator.mediaDevices?.getUserMedia;

export function RelayPair() {
  const relay = useApp((s) => s.relay);
  const [scanning, setScanning] = useState(false);
  const [bad, setBad] = useState(null);
  const [typing, setTyping] = useState(false); // the browser did not let us read what was copied: paste it by hand
  const scan = canScan();
  const error = bad || (relay?.error && (ERRORS[relay.error] || `Could not pair: ${relay.error}`));
  const use = (text) => {
    const offer = offerFromLink(text);
    if (offer?.elsewhere) return setBad(`This code is for another relay (${offer.elsewhere}). Scan it with the phone’s camera instead.`);
    if (!offer) return setBad('That isn’t a Real pairing code.');
    setBad(null);
    bootRelay({ scanned: offer });
  };
  const paste = async () => {
    try {
      use(await navigator.clipboard.readText());
    } catch {
      setTyping(true);
    }
  };
  return (
    <div className="pair-screen">
      <button type="button" className="pair-about" aria-label="About Real" title="About Real" onClick={openAboutReal}>
        <Icon name="info" size={20} />
      </button>
      <div className="pair-card relay-card">
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>Pair with your Mac</h1>
        <p className="muted">
          On your Mac: <b>+ → Connect iPhone…</b>, then scan the {scan ? 'code' : 'QR code with this phone’s camera'}.
        </p>
        <p className="muted pair-get">
          No Real on your Mac yet? It’s free: <a href="https://real-agents.dev/" target="_blank" rel="noopener noreferrer">Get Real for Mac</a>
        </p>
        {error && <p className="pair-error relay-error" role="alert">{error}</p>}
        <div className="pair-actions">
          {scan && (
            <button type="button" className="m-big primary" onClick={() => (setBad(null), setScanning(true))}>
              Scan QR Code
            </button>
          )}
          {typing ? (
            <input
              className="m-input"
              autoFocus
              placeholder="Paste the pairing link here"
              aria-label="Pairing link"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => e.target.value.trim() && use(e.target.value)}
            />
          ) : (
            <button type="button" className="m-big" onClick={paste}>
              Paste Link
            </button>
          )}
          {relay?.back && (
            <button type="button" className="link relay-alt" onClick={backToPairedMac}>
              Back to {relay.back}
            </button>
          )}
          <button type="button" className="link relay-alt" onClick={tryDemo}>
            Try the Demo
          </button>
        </div>
        <p className="pair-hint muted">
          <Icon name="remote" size={14} /> End-to-end encrypted, on any network
        </p>
      </div>
      {scanning && (
        <Scanner
          onClose={() => setScanning(false)}
          onCode={(text) => {
            setScanning(false);
            use(text);
          }}
          onFail={(message) => {
            setScanning(false);
            setBad(message);
          }}
        />
      )}
    </div>
  );
}

// The camera, full screen, with a hint; a QR code with a Real pairing link closes it.
function Scanner({ onCode, onClose, onFail }) {
  const video = useRef(null);
  useEffect(() => {
    let stream = null;
    let timer = null;
    let over = false;
    const start = async () => {
      try {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (over) return stop();
        video.current.srcObject = stream;
        await video.current.play();
        const look = async () => {
          const codes = await detector.detect(video.current).catch(() => []);
          if (over) return;
          const hit = codes.find((c) => offerFromLink(c.rawValue));
          if (hit) onCode(hit.rawValue);
          else timer = setTimeout(look, 150);
        };
        look();
      } catch (e) {
        if (over) return;
        onFail(e?.name === 'NotAllowedError'
          ? 'Camera access is off. Allow it for Real, or copy the pairing link (on your Mac: + → Connect iPhone…, the copy button) and tap Paste Link.'
          : 'The camera is not available. Copy the pairing link on your Mac and tap Paste Link.');
      }
    };
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    start();
    return () => {
      over = true;
      clearTimeout(timer);
      stop();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pair-scan" role="dialog" aria-label="Scan QR Code">
      <video ref={video} muted playsInline />
      <button type="button" className="pair-scan-x" aria-label="Close" onClick={onClose} data-back>
        <Icon name="close" size={18} />
      </button>
      <p>Point at the code: + → Connect iPhone… on your Mac, or orbit pair</p>
    </div>
  );
}

export function RelayWait() {
  const relay = useApp((s) => s.relay);
  const mac = relay?.mac || 'your Mac';
  const offline = relay?.state === 'waiting';
  const noNet = navigator.onLine === false;
  return (
    <div className="pair-screen">
      <div className="pair-card relay-card">
        <img className="pair-logo" src="./icon.svg" alt="" width="56" height="56" />
        <h1>{noNet ? 'No internet connection' : offline ? `${mac} is offline` : `Connecting to ${mac}…`}</h1>
        <p className="muted">
          {noNet
            ? 'Real connects as soon as this phone is online.'
            : offline
            ? 'Real must be running on the Mac, awake and online. This page connects as soon as it is.'
            : 'Through the Real relay, end-to-end encrypted.'}
        </p>
        <div className="pair-status" role="status">
          <Spinner size={12} /> {noNet ? 'Waiting for the network…' : offline ? 'Waiting for the Mac…' : 'Connecting…'}
        </div>
        <button type="button" className="link relay-alt" onClick={relay?.back ? backToPairedMac : forgetRelayMac}>
          {relay?.back ? `Back to ${relay.back}` : 'Pair with another Mac'}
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
