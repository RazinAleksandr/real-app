// Real relay: a Cloudflare Worker + one Durable Object per Mac. It lets a phone reach Real on a Mac from any network
// without Tailscale, port forwarding or an account. It serves the phone web app and passes WebSocket frames
// between the Mac and its phones. Every frame is end-to-end encrypted (Noise NK, keys from the QR code), so the relay
// sees only ciphertext, sizes and timing. See relay/README.md.
//
//   /relay/host?id=<hostId>    the Mac (outbound). Header x-real-host-secret: the secret whose SHA-256 gives the id,
//                              so nobody else can take over a Mac's slot.
//   /relay/client?id=<hostId>  a phone.
//   /.well-known/assetlinks.json  the Android apps that may open this site (ANDROID_APPS, see assetLinks).
//   POST /relay/push?id=<hostId>  the Mac (same secret header) sends a notification to a Real iPhone app through
//                              Apple: the payload is already encrypted for the phone (src/apns.js).
//   /relay/list/…              shared lists, kept sealed (src/lists.js, docs/shared-lists.md)
//   anything else              the web app (static assets, ./public).
//
// Frames. Mac → relay: binary [4-byte connection id][payload], text {"t":"close","c":id}.
//         Relay → Mac: binary [id][payload], text {"t":"open","c":id} / {"t":"close","c":id}.
//         Phone ↔ relay: binary payload; relay → phone text {"t":"host","online":bool}.
//         Text "ping" gets "pong" from either side without waking the object.
// Keep server/test/dev-relay.mjs (the local copy the tests use) in step with this file.
import { DurableObject } from 'cloudflare:workers';
import { sendApns } from './apns.js';
import { lists } from './lists.js';
export { SharedListRoom, ListRegistry } from './lists.js';

const ID = /^[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const MAX_CLIENTS = 10;
const OPEN = 1;

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hostSecretOk(id, secret) {
  if (!SECRET.test(secret)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  return b64url(digest).slice(0, 22) === id;
}

// Digital Asset Links for Real for Android (android/): ANDROID_APPS = "<package>=<SHA-256 of its signing key>, …"
// (a package once per key: Play's app signing key, the upload key, a local debug key). Chrome then shows this site in
// that app without an address bar, and Android opens the pairing link (/#pair=…) there.
function assetLinks(spec) {
  const apps = [];
  for (const item of String(spec || '').split(/[\s,]+/).filter(Boolean)) {
    const [pkg, fp] = item.split('=');
    if (!pkg || !fp) continue;
    let app = apps.find((a) => a.target.package_name === pkg);
    if (!app) {
      app = { relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: [] } };
      apps.push(app);
    }
    app.target.sha256_cert_fingerprints.push(fp.toUpperCase());
  }
  return apps;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/relay/health') return Response.json({ ok: true, relay: 'real', version: 1, ...(env.LISTS && { lists: 1 }) });
    if (url.pathname === '/.well-known/assetlinks.json') return Response.json(assetLinks(env.ANDROID_APPS));
    if (url.pathname === '/relay/push') return push(req, env, url);
    if (url.pathname.startsWith('/relay/list/')) return lists(req, env, url, hostSecretOk);
    const m = /^\/relay\/(host|client)$/.exec(url.pathname);
    if (!m) return env.ASSETS.fetch(req);
    if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
    const id = url.searchParams.get('id') || '';
    if (!ID.test(id)) return new Response('bad id', { status: 400 });
    if (m[1] === 'host' && !(await hostSecretOk(id, req.headers.get('x-real-host-secret') || ''))) {
      return new Response('forbidden', { status: 403 });
    }
    return env.HOSTS.get(env.HOSTS.idFromName(id)).fetch(req);
  },
};

async function push(req, env, url) {
  if (req.method !== 'POST') return new Response('expected POST', { status: 405 });
  const id = url.searchParams.get('id') || '';
  if (!ID.test(id) || !(await hostSecretOk(id, req.headers.get('x-real-host-secret') || ''))) return new Response('forbidden', { status: 403 });
  const raw = await req.text();
  if (raw.length > 8192) return Response.json({ error: 'too_large' }, { status: 413 });
  let msg = null;
  try {
    msg = JSON.parse(raw);
  } catch {}
  try {
    const r = await sendApns(env, msg);
    return Response.json(r.body, { status: r.status });
  } catch (e) {
    return Response.json({ error: 'apns_failed', reason: String(e.message || e) }, { status: 502 });
  }
}

export class RelayHost extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  open(tag) {
    return this.ctx.getWebSockets(tag).filter((w) => w.readyState === OPEN);
  }
  host() {
    return this.open('host')[0] || null;
  }
  client(c) {
    return this.open('c' + c)[0] || null;
  }

  async fetch(req) {
    const role = new URL(req.url).pathname.endsWith('/host') ? 'host' : 'client';
    const [outside, inside] = Object.values(new WebSocketPair());
    if (role === 'host') {
      const old = this.open('host');
      if (old.length) {
        // A new connection from the same Mac (a restart): sessions belonged to the old one.
        for (const w of old) w.close(4001, 'replaced');
        for (const w of this.open('client')) w.close(4002, 'host changed');
      }
      this.ctx.acceptWebSocket(inside, ['host']);
      inside.serializeAttachment({ role: 'host' });
      if (!old.length) {
        for (const w of this.open('client')) {
          const { c } = w.deserializeAttachment();
          w.send(JSON.stringify({ t: 'host', online: true }));
          inside.send(JSON.stringify({ t: 'open', c }));
        }
      }
    } else {
      if (this.open('client').length >= MAX_CLIENTS) return new Response('too many devices', { status: 429 });
      let c;
      do c = crypto.getRandomValues(new Uint32Array(1))[0];
      while (this.client(c));
      this.ctx.acceptWebSocket(inside, ['client', 'c' + c]);
      inside.serializeAttachment({ role: 'client', c });
      const host = this.host();
      inside.send(JSON.stringify({ t: 'host', online: !!host }));
      if (host) host.send(JSON.stringify({ t: 'open', c }));
    }
    return new Response(null, { status: 101, webSocket: outside });
  }

  webSocketMessage(ws, msg) {
    const att = ws.deserializeAttachment() || {};
    if (att.role === 'host') {
      if (typeof msg === 'string') {
        let m = null;
        try {
          m = JSON.parse(msg);
        } catch {}
        if (m?.t === 'close') this.client(m.c >>> 0)?.close(4004, 'closed by host');
        return;
      }
      const buf = new Uint8Array(msg);
      if (buf.length < 4) return;
      const c = new DataView(buf.buffer, buf.byteOffset, 4).getUint32(0);
      const to = this.client(c);
      if (to) to.send(buf.subarray(4));
      else ws.send(JSON.stringify({ t: 'close', c }));
      return;
    }
    if (typeof msg === 'string') return;
    const host = this.host();
    if (!host) return;
    const body = new Uint8Array(msg);
    const out = new Uint8Array(body.length + 4);
    new DataView(out.buffer).setUint32(0, att.c);
    out.set(body, 4);
    host.send(out);
  }

  webSocketClose(ws, code) {
    this.gone(ws);
    try {
      ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000, 'closed');
    } catch {}
  }

  webSocketError(ws) {
    this.gone(ws);
  }

  gone(ws) {
    const att = ws.deserializeAttachment() || {};
    if (att.role === 'host') {
      if (!this.open('host').some((w) => w !== ws)) for (const w of this.open('client')) w.close(4003, 'host offline');
    } else if (att.role === 'client') {
      this.host()?.send(JSON.stringify({ t: 'close', c: att.c }));
    }
  }
}
