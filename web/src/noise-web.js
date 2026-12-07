// server/lib/noise.js primitives in the browser (@noble: audited, pure JS; WebCrypto has no ChaCha20-Poly1305).
import { x25519 } from '@noble/curves/ed25519.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { createNoise } from '../../server/lib/noise.js';

export const webPrims = {
  randomPriv: () => x25519.utils.randomSecretKey(),
  pub: (priv) => x25519.getPublicKey(priv),
  dh: (priv, pub) => x25519.getSharedSecret(priv, pub),
  aeadEncrypt: (key, nonce, ad, pt) => chacha20poly1305(key, nonce, ad).encrypt(pt),
  aeadDecrypt: (key, nonce, ad, ct) => chacha20poly1305(key, nonce, ad).decrypt(ct),
  sha256: (data) => sha256(data),
  hmac: (key, data) => hmac(sha256, key, data),
};

export const noise = createNoise(webPrims);
