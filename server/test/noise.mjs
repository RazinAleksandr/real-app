#!/usr/bin/env node
// lib/noise.js (Noise NK) and lib/relay-wire.js: the cacophony test vector with both primitive sets (Node crypto for
// the Mac, @noble for the phone), interop between them, and tampering. No server, no network.
import { createNoise } from '../lib/noise.js';
import { nodePrims } from '../lib/noise-node.js';
import { encodeMessage, Reassembler, CHUNK, encodeOffer, decodeOffer, toB64url, fromB64url } from '../lib/relay-wire.js';

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}
const hex = (s) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b) => Buffer.from(b).toString('hex');

// web/src/noise-web.js imports @noble from web/node_modules; skip that half when the web app is not installed.
let webPrims = null;
try {
  ({ webPrims } = await import('../../web/src/noise-web.js'));
} catch (e) {
  console.log(`(web primitives not loaded: ${e.message.split('\n')[0]})`);
}

// Noise_NK_25519_ChaChaPoly_SHA256 from github.com/haskell-cryptography/cacophony vectors/cacophony.txt
const V = {
  prologue: '4a6f686e2047616c74',
  initEphemeral: '893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a',
  initRemoteStatic: '31e0303fd6418d2f8c0e78b91f22e8caed0fbe48656dcf4767e4834f701b8f62',
  respStatic: '4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893',
  respEphemeral: 'bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b',
  handshakeHash: '2efa38a9c7c93ac98f3a097af25c2f58b9e7673787717bc27e98827118c2c1a5',
  messages: [
    ['4c756477696720766f6e204d69736573', 'ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79448134d00711fdb390a0d178fa008f6d47d2891e5ea18ae136c3b4c23ac384efb0'],
    ['4d757272617920526f746862617264', '95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f1448088438ea16e3701bc0d77744f117bee22451c9afa7f4cdbbcff00c04a8ee0913c88'],
    ['462e20412e20486179656b', 'a62de29ce27cb80245d440d986ed816c156e9d757d7008df2198b0'],
    ['4361726c204d656e676572', '174a35f11c689f4530d7208618e0564ae12f2f50ba8eb4df5382ff'],
  ],
};

function runVector(initPrims, respPrims) {
  const ni = createNoise(initPrims);
  const nr = createNoise(respPrims);
  const ini = ni.initiator({ remoteStatic: hex(V.initRemoteStatic), prologue: hex(V.prologue), ephemeral: hex(V.initEphemeral) });
  const res = nr.responder({ staticPriv: hex(V.respStatic), prologue: hex(V.prologue), ephemeral: hex(V.respEphemeral) });
  const out = [];
  const m1 = ini.writeMessage1(hex(V.messages[0][0]));
  out.push(toHex(m1) === V.messages[0][1]);
  out.push(toHex(res.readMessage1(m1)) === V.messages[0][0]);
  const r2 = res.writeMessage2(hex(V.messages[1][0]));
  out.push(toHex(r2.message) === V.messages[1][1]);
  const i2 = ini.readMessage2(r2.message);
  out.push(toHex(i2.payload) === V.messages[1][0]);
  out.push(toHex(i2.hash) === V.handshakeHash && toHex(r2.hash) === V.handshakeHash);
  const t1 = i2.send.encrypt(new Uint8Array(0), hex(V.messages[2][0]));
  out.push(toHex(t1) === V.messages[2][1]);
  out.push(toHex(r2.recv.decrypt(new Uint8Array(0), t1)) === V.messages[2][0]);
  const t2 = r2.send.encrypt(new Uint8Array(0), hex(V.messages[3][0]));
  out.push(toHex(t2) === V.messages[3][1]);
  out.push(toHex(i2.recv.decrypt(new Uint8Array(0), t2)) === V.messages[3][0]);
  return out;
}

const nodeRun = runVector(nodePrims, nodePrims);
check('test vector, Node crypto (the Mac): handshake, hash, transport', nodeRun.every(Boolean), nodeRun.map(Number).join(''));
if (webPrims) {
  const webRun = runVector(webPrims, webPrims);
  check('test vector, @noble (the phone): handshake, hash, transport', webRun.every(Boolean), webRun.map(Number).join(''));
  const mixed = runVector(webPrims, nodePrims);
  check('phone (@noble) ↔ Mac (Node) give the same bytes', mixed.every(Boolean), mixed.map(Number).join(''));
}

// Fresh keys, the real prologue shape, and the failure cases.
const n = createNoise(nodePrims);
const phoneNoise = createNoise(webPrims || nodePrims);
const macPriv = nodePrims.randomPriv();
const macPub = nodePrims.pub(macPriv);
const pro = new TextEncoder().encode('real-relay/1 test');
function handshake(remoteStatic = macPub, prologueIni = pro) {
  const ini = phoneNoise.initiator({ remoteStatic, prologue: prologueIni });
  const res = n.responder({ staticPriv: macPriv, prologue: pro });
  const m1 = ini.writeMessage1(new TextEncoder().encode('hi'));
  res.readMessage1(m1);
  const r2 = res.writeMessage2();
  const i2 = ini.readMessage2(r2.message);
  return { phone: i2, mac: r2 };
}
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

{
  const { phone, mac } = handshake();
  const ad = new Uint8Array(0);
  const a = phone.send.encrypt(ad, new TextEncoder().encode('one'));
  const b = phone.send.encrypt(ad, new TextEncoder().encode('two'));
  const flipped = a.slice();
  flipped[3] ^= 1;
  check('an altered byte is rejected', throws(() => mac.recv.decrypt(ad, flipped)));
  const { phone: p2, mac: m2 } = handshake();
  const a2 = p2.send.encrypt(ad, new TextEncoder().encode('one'));
  const b2 = p2.send.encrypt(ad, new TextEncoder().encode('two'));
  check('reordered messages are rejected', throws(() => m2.recv.decrypt(ad, b2)));
  m2.recv.n = 0n;
  const okA = new TextDecoder().decode(m2.recv.decrypt(ad, a2));
  check('a replayed message is rejected', okA === 'one' && throws(() => m2.recv.decrypt(ad, a2)), okA);
  check('a message from another session is rejected', throws(() => mac.recv.decrypt(ad, b2)) && !!b);
}
{
  const wrongMac = nodePrims.pub(nodePrims.randomPriv());
  check('a phone with the wrong Mac key cannot finish the handshake', throws(() => handshake(wrongMac)));
  check('a different prologue (another Mac id) fails too', throws(() => handshake(macPub, new TextEncoder().encode('real-relay/1 other'))));
  const ini = phoneNoise.initiator({ remoteStatic: macPub, prologue: pro });
  const res = n.responder({ staticPriv: macPriv, prologue: pro });
  const m1 = ini.writeMessage1();
  const forged = m1.slice();
  forged[40] ^= 1;
  check('a forged first message is refused by the Mac', throws(() => res.readMessage1(forged)));
  const low = new Uint8Array(48); // all-zero e: a low-order point
  check('a low-order ephemeral key is refused', throws(() => n.responder({ staticPriv: macPriv, prologue: pro }).readMessage1(low)));
}

// Wire: chunks, reassembly, limits, offers.
{
  const big = { t: 'res', id: 7, b64: 'x'.repeat(CHUNK * 2 + 123) };
  const chunks = encodeMessage(big);
  const r = new Reassembler();
  let got = null;
  for (const c of chunks) got = r.push(c) || got;
  check('a message bigger than one Noise message goes in chunks and comes back whole', chunks.length === 3 && chunks.every((c) => c.length <= CHUNK + 1) && got?.b64?.length === big.b64.length, `${chunks.length} chunks`);
  const small = encodeMessage({ t: 'auth', token: 'abc' });
  check('a small message is one chunk', small.length === 1 && new Reassembler().push(small[0]).token === 'abc');
  const tiny = new Reassembler(100);
  check('a message over the size limit is refused', throws(() => encodeMessage({ t: 'x', d: 'y'.repeat(500) }).forEach((c) => tiny.push(c))));
  const key = toB64url(macPub);
  const offer = { hostId: 'A'.repeat(22), key, secret: toB64url(nodePrims.randomPriv().slice(0, 16)) };
  const back = decodeOffer(encodeOffer(offer));
  check('the pairing link fragment round-trips', back && back.key === key && back.secret === offer.secret && toHex(fromB64url(back.key)) === toHex(macPub));
  check('a malformed fragment is not an offer', decodeOffer('v1.short.key.secret') === null && decodeOffer('') === null);
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
