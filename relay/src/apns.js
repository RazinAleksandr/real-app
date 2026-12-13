// Push to the Real iPhone app through Apple (APNs), for the relay: a Mac asks POST /relay/push, the relay signs with
// the APNs key it holds (the Mac never has it) and sends. The Mac encrypts the notification for the phone first
// (field `e`, a key only the phone and the Mac know), so the relay and Apple see a generic alert and ciphertext; the
// app's Notification Service Extension decrypts it on the phone. Shared by worker.js and server/test/dev-relay.mjs.
//
// env: APNS_KEY (the .p8 file's text), APNS_KEY_ID, APNS_TEAM_ID, APNS_TOPICS (the app's bundle ids, comma-separated).

export const APNS_HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
// What Apple and the lock screen show if the phone cannot decrypt (the extension replaces it).
export const GENERIC_ALERT = { title: 'Real', body: 'A chat is waiting for you' };

const TOKEN = /^[0-9a-f]{64,200}$/i;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_E = 3000;
const JWT_AGE = 50 * 60 * 1000; // Apple takes a token for an hour and refuses new ones more often than every 20 minutes

let signer = null; // { keyId, teamId, iat, jwt } for this isolate

const b64url = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const text = (s) => b64url(new TextEncoder().encode(s));

async function providerToken(env, now) {
  if (signer && signer.keyId === env.APNS_KEY_ID && now - signer.iat * 1000 < JWT_AGE) return signer.jwt;
  const der = Uint8Array.from(atob(String(env.APNS_KEY).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000);
  const head = `${text(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID }))}.${text(JSON.stringify({ iss: env.APNS_TEAM_ID, iat }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head)));
  signer = { keyId: env.APNS_KEY_ID, iat, jwt: `${head}.${b64url(sig)}` };
  return signer.jwt;
}

export function apnsConfigured(env) {
  return !!(env?.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_TOPICS);
}

// One push. msg: { token, topic, sandbox, e } from the Mac. → { status, body } for the relay's answer to the Mac:
// 200 sent, 410 the token is gone (the Mac forgets it), 400 a bad request, 501 no APNs key here, 502 Apple refused.
export async function sendApns(env, msg, { hosts = APNS_HOSTS, now = Date.now() } = {}) {
  if (!apnsConfigured(env)) return { status: 501, body: { error: 'push_not_configured' } };
  const { token, topic, sandbox, e } = msg || {};
  const topics = String(env.APNS_TOPICS).split(',').map((t) => t.trim()).filter(Boolean);
  if (typeof token !== 'string' || !TOKEN.test(token)) return { status: 400, body: { error: 'bad_token' } };
  if (!topics.includes(topic)) return { status: 400, body: { error: 'bad_topic' } };
  if (typeof e !== 'string' || e.length > MAX_E || !B64.test(e)) return { status: 400, body: { error: 'bad_payload' } };
  const res = await fetch(`${sandbox ? hosts.sandbox : hosts.production}/3/device/${token}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${await providerToken(env, now)}`,
      'apns-topic': topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(now / 1000) + 3600),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ aps: { alert: GENERIC_ALERT, sound: 'default', 'mutable-content': 1 }, e }),
  });
  if (res.ok) return { status: 200, body: { ok: true } };
  let reason = '';
  try {
    reason = (await res.json()).reason || '';
  } catch {}
  if (res.status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic') return { status: 410, body: { error: 'gone', reason } };
  if (res.status === 403 && reason === 'ExpiredProviderToken') signer = null;
  return { status: 502, body: { error: 'apns_failed', status: res.status, reason } };
}
