// The phone side of the Real relay (relay/, server/lib/relay.js): the web app served by the relay reaches the Mac
// through it. One WebSocket to the relay; a Noise NK handshake against the Mac's key from the QR code; then the
// device token (or, the first time, the one-time secret from the QR code); then HTTP requests and WebSockets
// multiplexed inside the encrypted session (server/lib/relay-wire.js). The relay sees only ciphertext.
//
// The client itself is server/lib/relay-client.js (a Real server uses it to reach other machines); here it runs on
// @noble's Noise, with the browser glue (pairing kept in localStorage, the offer in the address).

import { noise } from './noise-web.js';
import { decodeOffer } from '../../server/lib/relay-wire.js';
import { RelayClient as Client, RelaySocket } from '../../server/lib/relay-client.js';
import { maySend, askToSend, needsConsent, isPassive, notAllowed } from './consent.js';

const td = new TextDecoder();

// The browser's client: the shared one (server/lib/relay-client.js) on @noble's Noise. What carries something of the
// user's to an AI service waits for their permission (consent.js, Android), whatever screen sent it.
export class RelayClient extends Client {
  constructor(opts) {
    super({ noise, ...opts });
    this.held = null; // typed into a terminal while the question is open
  }

  async request(method, path, opts = {}) {
    if (!maySend() && needsConsent(method, path, typeof opts.body === 'string' ? opts.body : opts.body && ' ') && !(await askToSend())) throw notAllowed();
    return super.request(method, path, opts);
  }

  send(msg) {
    if (msg.t !== 'wsm' || maySend() || (msg.b64 == null && isPassive(msg.d || ''))) return super.send(msg);
    if (this.held) {
      this.held.push(msg);
      return true;
    }
    this.held = [msg];
    askToSend().then((yes) => {
      const held = this.held;
      this.held = null;
      if (yes) for (const m of held) super.send(m);
    });
    return true;
  }
}
export { RelaySocket };

// ---- browser glue -------------------------------------------------------------------------

const STORE = 'real.relay';

// { hostId, key, token, device, mac } once paired
export function loadPairing() {
  try {
    const p = JSON.parse(localStorage.getItem(STORE) || 'null');
    return p && p.hostId && p.key && p.token ? p : null;
  } catch {
    return null;
  }
}
export function savePairing(p) {
  try {
    localStorage.setItem(STORE, JSON.stringify(p));
  } catch {}
}
export function forgetPairing() {
  try {
    localStorage.removeItem(STORE);
  } catch {}
}

// The pairing offer from the QR link: #pair=v1.… (as scanned) or ?pair=v1.… (the address an iPhone Home Screen app
// starts from, see moveOfferToQuery).
export function readOffer() {
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const query = new URLSearchParams(location.search);
  return decodeOffer(hash.get('pair') || query.get('pair'));
}

// The public relay's two addresses (server/lib/relay.js DEFAULT_RELAY_URL and the one before it): one Worker, so a page
// opened from either reaches the computers of both.
const PUBLIC_RELAY = ['https://relay.real-agents.dev', 'https://real-relay.real-agents.workers.dev'];
const sameRelay = (a, b) => a === b || (PUBLIC_RELAY.includes(a) && PUBLIC_RELAY.includes(b));

// A pairing link as scanned or pasted on the pairing screen → its offer, null when it is not one, or { elsewhere: host }
// when it is of another relay (this page reaches only the relay it came from).
export function offerFromLink(text) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    return null;
  }
  const offer = decodeOffer(new URLSearchParams(url.hash.slice(1)).get('pair') || url.searchParams.get('pair'));
  return offer && !sameRelay(url.origin, location.origin) ? { elsewhere: url.host } : offer;
}

// Safari on iPhone: a Home Screen app has its own storage and starts from the address it was added from (the relay
// build's manifest has no start_url). So keep the offer in the address until it is added; the app pairs itself on
// its first start and the one-time secret is spent there.
export function moveOfferToQuery(offerText) {
  history.replaceState(null, '', `${location.pathname}?pair=${offerText}`);
}

export function clearOfferFromAddress() {
  const q = new URLSearchParams(location.search);
  q.delete('pair');
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  h.delete('pair');
  const qs = q.toString();
  const hs = h.toString();
  history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + (hs ? `#${hs}` : ''));
}

// An invitation from another person's Real (#join=…, server/lib/people.js), opened in a browser: Real itself takes it, so
// this page only hands it over. Taken out of the address at once, before anything else runs: what stays in the address
// bar, the history or a screenshot could be used by someone else.
export function takeInvite() {
  const m = /^#join=(v1\.[\w-]{22}\.[\w-]{43}\.[\w-]{22,64})$/.exec(location.hash);
  if (!m) return null;
  const link = `${location.origin}/#join=${m[1]}`;
  history.replaceState(null, '', location.pathname + location.search);
  return link;
}

export const offerText = (o) => `v1.${o.hostId}.${o.key}.${o.secret}`;

export const isIOSSafari = () =>
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
  navigator.standalone === false;

// The one-time secret of a link the user agreed to follow in place of the pairing they have: kept over the reload that
// starts with the other computer (state.js askSwitch), for this tab only, and once.
const SWITCH = 'real.relay.switch';
export const allowSwitch = (offer) => sessionStorage.setItem(SWITCH, offer.secret);
export function takeSwitch(offer) {
  const yes = !!offer && sessionStorage.getItem(SWITCH) === offer.secret;
  sessionStorage.removeItem(SWITCH);
  return yes;
}

// An iPhone's Home Screen app starts from the same ?pair=… every time: that offer is answered once, not at every start.
const ANSWERED = 'real.relay.answered';
export function startOfferAnswered(offer) {
  if (new URLSearchParams(location.search).get('pair') !== offerText(offer)) return false;
  if (localStorage.getItem(ANSWERED) === offer.secret) return true;
  localStorage.setItem(ANSWERED, offer.secret);
  return false;
}

let client = null;
export const relayClient = () => client;
// The computer this page is paired with (its relay id), null outside the relay's page: what is kept on this device for a
// computer (a note's draft, recordings) goes to that one only.
export const relayHost = () => client?.hostId || null;

export function startRelayClient(opts) {
  client?.stop();
  client = new RelayClient({ base: location.origin, ...opts });
  client.start();
  if (typeof document !== 'undefined' && !startRelayClient.hooked) {
    startRelayClient.hooked = true;
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && client?.kick());
    window.addEventListener('online', () => client?.kick());
  }
  return client;
}

// fetch()-like answer for api.js
export async function relayFetch(method, path, { ct, body } = {}) {
  const r = await client.request(method, path, { ct, body });
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    statusText: '',
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? r.ct : null) },
    text: async () => td.decode(r.body),
    json: async () => JSON.parse(td.decode(r.body)),
  };
}
