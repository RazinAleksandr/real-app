// lib/noise.js primitives on Node's own crypto (no dependencies): X25519, ChaCha20-Poly1305, SHA-256, HMAC.
import crypto from 'node:crypto';
import { createNoise } from './noise.js';

const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex'); // X25519 private key, then 32 raw bytes
const SPKI = Buffer.from('302a300506032b656e032100', 'hex'); // X25519 public key, then 32 raw bytes

const u8 = (b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
const privKey = (raw) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8, raw]), format: 'der', type: 'pkcs8' });
const pubKey = (raw) => crypto.createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });

export const nodePrims = {
  randomPriv: () => u8(crypto.randomBytes(32)),
  pub: (priv) => u8(crypto.createPublicKey(privKey(priv)).export({ format: 'der', type: 'spki' }).subarray(SPKI.length)),
  dh: (priv, pub) => u8(crypto.diffieHellman({ privateKey: privKey(priv), publicKey: pubKey(pub) })),
  aeadEncrypt(key, nonce, ad, pt) {
    const c = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    c.setAAD(ad, { plaintextLength: pt.length });
    return u8(Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]));
  },
  aeadDecrypt(key, nonce, ad, ct) {
    if (ct.length < 16) throw new Error('noise: short ciphertext');
    const d = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
    d.setAAD(ad, { plaintextLength: ct.length - 16 });
    d.setAuthTag(ct.subarray(ct.length - 16));
    return u8(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]));
  },
  sha256: (data) => u8(crypto.createHash('sha256').update(data).digest()),
  hmac: (key, data) => u8(crypto.createHmac('sha256', key).update(data).digest()),
};

export const noise = createNoise(nodePrims);
