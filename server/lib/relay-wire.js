// What travels inside a relay session (after the Noise handshake): JSON messages, each split into chunks that fit
// one Noise message (65535 bytes at most). A chunk is one flag byte (1 = more chunks of this message follow) and a
// slice of the JSON text. Binary bodies and terminal output ride inside the JSON as base64.
//
// No imports: shared by the server (lib/relay.js) and the web app (web/src/relay.js).
//
// Messages, phone → Mac:
//   {t:'auth', token}                       a paired phone
//   {t:'pair', secret, label}               a first-time phone with the one-time secret from the QR code
//   {t:'req', id, m, p, ct?, b? | b64?}     an HTTP request to /api/... (body as text or base64)
//   {t:'wso', id, p}                        open a WebSocket to /ws/events or /ws/term
//   {t:'wsm', id, d? | b64?}                a WebSocket message (text or binary)
//   {t:'wsc', id}                           close it
// Mac → phone:
//   {t:'auth-ok', device, token?, mac}      (token only after pairing)
//   {t:'auth-fail', error}                  then the Mac closes the session
//   {t:'res', id, s, ct, b? | b64?}         the response
//   {t:'wsopen', id} / {t:'wsm', ...} / {t:'wsclose', id, code}

export const CHUNK = 60000;
export const MAX_MESSAGE = 32 * 1024 * 1024;

const te = new TextEncoder();
const td = new TextDecoder();

export function encodeMessage(obj) {
  const bytes = te.encode(JSON.stringify(obj));
  const out = [];
  for (let o = 0; o === 0 || o < bytes.length; o += CHUNK) {
    const part = bytes.subarray(o, o + CHUNK);
    const more = o + CHUNK < bytes.length;
    const chunk = new Uint8Array(part.length + 1);
    chunk[0] = more ? 1 : 0;
    chunk.set(part, 1);
    out.push(chunk);
  }
  return out;
}

// Feed decrypted chunks in order; returns the message when its last chunk arrives, otherwise null.
export class Reassembler {
  constructor(max = MAX_MESSAGE) {
    this.max = max;
    this.parts = [];
    this.size = 0;
  }
  push(chunk) {
    if (!chunk.length || chunk[0] > 1) throw new Error('wire: bad chunk');
    this.size += chunk.length - 1;
    if (this.size > this.max) throw new Error('wire: message too large');
    this.parts.push(chunk.subarray(1));
    if (chunk[0] === 1) return null;
    let bytes;
    if (this.parts.length === 1) bytes = this.parts[0];
    else {
      bytes = new Uint8Array(this.size);
      let o = 0;
      for (const p of this.parts) {
        bytes.set(p, o);
        o += p.length;
      }
    }
    this.parts = [];
    this.size = 0;
    const msg = JSON.parse(td.decode(bytes));
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') throw new Error('wire: bad message');
    return msg;
  }
}

// base64url without padding (keys and ids in the QR link) and plain base64 (bodies), in browsers and Node alike.
export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const toB64url = (bytes) => toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const fromB64url = (s) => fromB64(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));

// The pairing link's fragment: v1.<hostId>.<Mac public key>.<one-time secret>
export function encodeOffer({ hostId, key, secret }) {
  return `v1.${hostId}.${key}.${secret}`;
}
export function decodeOffer(s) {
  const m = /^v1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{22,64})$/.exec(String(s || '').trim());
  return m ? { hostId: m[1], key: m[2], secret: m[3] } : null;
}

// Bound into every handshake, so a session for one Mac never verifies as another's.
export const prologue = (hostId) => te.encode(`real-relay/1 ${hostId}`);
