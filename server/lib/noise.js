// Noise_NK_25519_ChaChaPoly_SHA256 (https://noiseprotocol.org/noise.html): the handshake between a phone
// (initiator, which knows the Mac's static public key from the QR code) and the Mac (responder) through the relay.
// After it, both sides hold two cipher states; the relay in between sees only ciphertext.
//
// No imports: the server passes Node's crypto (lib/relay.js), the web app passes @noble (web/src/relay.js),
// and both run this same code. server/test/noise.mjs checks it against the cacophony test vectors.

const NAME = 'Noise_NK_25519_ChaChaPoly_SHA256'; // exactly 32 bytes, so it is the initial h without hashing
const EMPTY = new Uint8Array(0);
const MAX_NONCE = 2n ** 64n - 1n;

export function concat(...parts) {
  let n = 0;
  for (const x of parts) n += x.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

// prims: { dh(priv, pub), pub(priv), randomPriv(), aeadEncrypt(key, nonce, ad, pt), aeadDecrypt(key, nonce, ad, ct),
//          sha256(data), hmac(key, data) } over Uint8Array; aeadDecrypt throws on a bad tag.
export function createNoise(prims) {
  const p = prims;
  const dh = (priv, pub) => {
    const out = p.dh(priv, pub);
    if (out.every((b) => b === 0)) throw new Error('noise: low-order public key');
    return out;
  };
  const hkdf2 = (ck, ikm) => {
    const t = p.hmac(ck, ikm);
    const o1 = p.hmac(t, Uint8Array.of(1));
    const o2 = p.hmac(t, concat(o1, Uint8Array.of(2)));
    return [o1, o2];
  };

  class CipherState {
    constructor(k) {
      this.k = k || null;
      this.n = 0n;
    }
    nonce() {
      const b = new Uint8Array(12);
      new DataView(b.buffer).setBigUint64(4, this.n, true);
      return b;
    }
    encrypt(ad, pt) {
      if (!this.k) return pt;
      if (this.n >= MAX_NONCE) throw new Error('noise: nonce exhausted');
      const ct = p.aeadEncrypt(this.k, this.nonce(), ad, pt);
      this.n += 1n;
      return ct;
    }
    // Throws on a forged, altered, replayed or reordered message (the nonce would not match).
    decrypt(ad, ct) {
      if (!this.k) return ct;
      if (this.n >= MAX_NONCE) throw new Error('noise: nonce exhausted');
      const pt = p.aeadDecrypt(this.k, this.nonce(), ad, ct);
      this.n += 1n;
      return pt;
    }
  }

  class Symmetric {
    constructor(prologue) {
      this.h = new TextEncoder().encode(NAME);
      this.ck = this.h;
      this.cs = new CipherState();
      this.mixHash(prologue || EMPTY);
    }
    mixHash(d) {
      this.h = p.sha256(concat(this.h, d));
    }
    mixKey(ikm) {
      const [ck, k] = hkdf2(this.ck, ikm);
      this.ck = ck;
      this.cs = new CipherState(k);
    }
    encryptAndHash(pt) {
      const ct = this.cs.encrypt(this.h, pt);
      this.mixHash(ct);
      return ct;
    }
    decryptAndHash(ct) {
      const pt = this.cs.decrypt(this.h, ct);
      this.mixHash(ct);
      return pt;
    }
    split() {
      const [k1, k2] = hkdf2(this.ck, EMPTY);
      return [new CipherState(k1), new CipherState(k2)];
    }
  }

  const MIN = 32 + 16; // e + an empty payload's tag

  // The phone: -> e, es   <- e, ee. ephemeral is for test vectors only.
  function initiator({ remoteStatic, prologue, ephemeral }) {
    const ss = new Symmetric(prologue);
    ss.mixHash(remoteStatic);
    const e = ephemeral || p.randomPriv();
    let stage = 0;
    return {
      writeMessage1(payload = EMPTY) {
        if (stage++ !== 0) throw new Error('noise: out of order');
        const ePub = p.pub(e);
        ss.mixHash(ePub);
        ss.mixKey(dh(e, remoteStatic));
        return concat(ePub, ss.encryptAndHash(payload));
      },
      // → { payload, send, recv, hash }
      readMessage2(msg) {
        if (stage++ !== 1) throw new Error('noise: out of order');
        if (msg.length < MIN) throw new Error('noise: short message');
        const re = msg.slice(0, 32);
        ss.mixHash(re);
        ss.mixKey(dh(e, re));
        const payload = ss.decryptAndHash(msg.slice(32));
        const [c1, c2] = ss.split();
        return { payload, send: c1, recv: c2, hash: ss.h };
      },
    };
  }

  // The Mac.
  function responder({ staticPriv, prologue, ephemeral }) {
    const ss = new Symmetric(prologue);
    ss.mixHash(p.pub(staticPriv));
    let re = null;
    let stage = 0;
    return {
      readMessage1(msg) {
        if (stage++ !== 0) throw new Error('noise: out of order');
        if (msg.length < MIN) throw new Error('noise: short message');
        re = msg.slice(0, 32);
        ss.mixHash(re);
        ss.mixKey(dh(staticPriv, re));
        return ss.decryptAndHash(msg.slice(32));
      },
      // → { message, send, recv, hash }
      writeMessage2(payload = EMPTY) {
        if (stage++ !== 1) throw new Error('noise: out of order');
        const e = ephemeral || p.randomPriv();
        const ePub = p.pub(e);
        ss.mixHash(ePub);
        ss.mixKey(dh(e, re));
        const message = concat(ePub, ss.encryptAndHash(payload));
        const [c1, c2] = ss.split();
        return { message, send: c2, recv: c1, hash: ss.h };
      },
    };
  }

  return { initiator, responder, CipherState };
}
