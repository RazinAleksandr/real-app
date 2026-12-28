// The keys and records of shared lists (lib/shared-list.js, docs/shared-lists.md). Nothing of its own: Ed25519
// signatures, SHA-256 and HKDF from node:crypto; ChaCha20-Poly1305 and the Noise NK first message (a payload only the
// owner of a static key can open) from what the relay already uses (lib/noise.js).
//
// A record is { b, s }: the exact text that was signed and its signature, so nothing depends on how JSON is written.
import crypto from 'node:crypto';
import { noise, nodePrims } from './noise-node.js';

const SIGN_PRIV = Buffer.from('302e020100300506032b657004220420', 'hex'); // PKCS8 of an Ed25519 key, then 32 raw bytes
const SIGN_PUB = Buffer.from('302a300506032b6570032100', 'hex'); // SPKI, then 32 raw bytes
const KEY = /^[A-Za-z0-9_-]{43}$/; // 32 bytes
export const ID = /^[A-Za-z0-9_-]{22}$/;

const b64 = (b) => Buffer.from(b).toString('base64url');
const raw = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const u8 = (s) => new Uint8Array(Buffer.from(s, 'utf8'));
const random = (n) => b64(crypto.randomBytes(n));

export const newId = () => random(16);
export const newKey = () => random(32);
export const isKey = (s) => typeof s === 'string' && KEY.test(s);
export const sha = (s) => crypto.createHash('sha256').update(s).digest('base64url');

const privateKey = (seed) => crypto.createPrivateKey({ key: Buffer.concat([SIGN_PRIV, raw(seed)]), format: 'der', type: 'pkcs8' });
const signPub = (seed) => b64(crypto.createPublicKey(privateKey(seed)).export({ format: 'der', type: 'spki' }).subarray(SIGN_PUB.length));

// Who someone is in one list. Made anew for every list, so two lists do not show that they have a person in common.
// access: what the relay lets them in by (it keeps only its hash).
export function newIdentity() {
  return identity({ id: newId(), sign: newKey(), dh: newKey(), access: newKey() });
}
const identity = (k) => ({ ...k, signPub: signPub(k.sign), dhPub: b64(nodePrims.pub(raw(k.dh))) });

// Who the holder of an invitation is until they join: all of it comes from the link's one secret.
export function inviteIdentity(seed) {
  const part = (label, n = 32) => b64(crypto.hkdfSync('sha256', raw(seed), new Uint8Array(0), `real-list/1/invite/${label}`, n));
  return identity({ id: part('id', 16), sign: part('sign'), dh: part('dh'), access: part('access') });
}

// A list's id is the hash of its owner's signing key: whoever has the id can tell the owner's records from others.
export const listIdOf = (ownerPub) => sha(raw(ownerPub)).slice(0, 22);

// what: the kind of record, so that a signature of one is never good for another.
const signed = (what, list, body) => u8(`real-list/1/${what}\0${list}\0${body}`);
export function sign(what, list, seed, body) {
  const b = typeof body === 'string' ? body : JSON.stringify(body);
  return { b, s: b64(crypto.sign(null, signed(what, list, b), privateKey(seed))) };
}
// → the record's body, or null when it is not this key's.
export function open(what, list, pub, rec) {
  try {
    if (typeof rec?.b !== 'string' || typeof rec.s !== 'string' || !isKey(pub)) return null;
    const key = crypto.createPublicKey({ key: Buffer.concat([SIGN_PUB, raw(pub)]), format: 'der', type: 'spki' });
    return crypto.verify(null, signed(what, list, rec.b), key, raw(rec.s)) ? JSON.parse(rec.b) : null;
  } catch {
    return null;
  }
}

// The list's key for one person: only they can open it. Who sent it is told by the signed key ring it stands in.
const wrapFor = (list, epoch, id) => u8(`real-list/1/key\0${list}\0${epoch}\0${id}`);
export const wrapKey = (list, epoch, id, dhPub, key) =>
  b64(noise.initiator({ remoteStatic: raw(dhPub), prologue: wrapFor(list, epoch, id) }).writeMessage1(raw(key)));
export function unwrapKey(list, epoch, id, dh, wrapped) {
  try {
    return b64(noise.responder({ staticPriv: raw(dh), prologue: wrapFor(list, epoch, id) }).readMessage1(raw(wrapped)));
  } catch {
    return null;
  }
}

// ad: everything about the event that is not secret, so its content cannot be moved into another one.
export function seal(key, ad, body) {
  const n = crypto.randomBytes(12);
  return { n: b64(n), c: b64(nodePrims.aeadEncrypt(raw(key), new Uint8Array(n), u8(ad), u8(JSON.stringify(body)))) };
}
export function unseal(key, ad, { n, c }) {
  try {
    return JSON.parse(Buffer.from(nodePrims.aeadDecrypt(raw(key), raw(n), u8(ad), raw(c))).toString('utf8'));
  } catch {
    return null;
  }
}

// The link: <relay>/#list=v1.<list>.<secret>.<event>.<its hash>. The part after # is not sent to any server. The last
// two say how far the list had come when the link was made: a relay cannot show the new person an older copy.
export const encodeInvite = (relay, { list, seed, q, h }) => `${relay}/#list=v1.${list}.${seed}.${q}.${h}`;
export function decodeInvite(link) {
  const m = /^(https?:\/\/[^/#\s]+)\/?#list=v1\.([\w-]{22})\.([\w-]{43})\.(\d{1,12})\.([\w-]{43})$/.exec(String(link || '').trim());
  return m && { relay: m[1], list: m[2], seed: m[3], q: Number(m[4]), h: m[5] };
}
