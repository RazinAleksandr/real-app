#!/usr/bin/env node
// A local stand-in for the Real relay (relay/src/worker.js) on Node, for tests and the web smoke: the same paths,
// frames and close codes, plus static files (the relay build of the web app). Keep the two in step.
//   node test/dev-relay.mjs [--port 47830] [--static ../relay/public]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { sendApns } from '../../relay/src/apns.js';

const ID = /^[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const MAX_CLIENTS = 10;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2' };

const hostIdOf = (secret) => crypto.createHash('sha256').update(secret).digest('base64url').slice(0, 22);

// Digital Asset Links for Real for Android, as the Worker's assetLinks (ANDROID_APPS there, androidApps here).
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

// apns: { env, hosts } turns on POST /relay/push with that APNs key and a stand-in Apple (tests); else it answers 501.
export function startDevRelay({ port = 0, staticDir = null, apns = null, androidApps = '' } = {}) {
  const rooms = new Map(); // hostId → { host, clients: Map(c → ws) }
  const room = (id) => {
    if (!rooms.has(id)) rooms.set(id, { host: null, clients: new Map() });
    return rooms.get(id);
  };
  const stats = { hostFrames: 0, clientFrames: 0, bytes: 0, seen: [], pushes: [] }; // what the relay saw (tests check it is ciphertext)
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://relay.local');
    if (url.pathname === '/relay/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, relay: 'real', version: 1 }));
    }
    if (url.pathname === '/.well-known/assetlinks.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(assetLinks(androidApps)));
    }
    if (url.pathname === '/relay/push') return push(req, res, url);
    if (!staticDir) {
      res.writeHead(404);
      return res.end();
    }
    let file = path.join(staticDir, path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(staticDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(staticDir, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'referrer-policy': 'no-referrer' });
    fs.createReadStream(file).pipe(res);
  });

  async function push(req, res, url) {
    const answer = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const id = url.searchParams.get('id') || '';
    const secret = String(req.headers['x-real-host-secret'] || '');
    if (req.method !== 'POST') return answer(405, { error: 'expected POST' });
    if (!ID.test(id) || !SECRET.test(secret) || hostIdOf(secret) !== id) return answer(403, { error: 'forbidden' });
    let raw = '';
    for await (const c of req) raw += c;
    stats.pushes.push(raw);
    if (raw.length > 8192) return answer(413, { error: 'too_large' });
    let msg = null;
    try {
      msg = JSON.parse(raw);
    } catch {}
    try {
      const r = await sendApns(apns?.env || {}, msg, apns?.hosts ? { hosts: apns.hosts } : {});
      answer(r.status, r.body);
    } catch (e) {
      answer(502, { error: 'apns_failed', reason: e.message });
    }
  }

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://relay.local');
    const m = /^\/relay\/(host|client)$/.exec(url.pathname);
    const deny = (code) => {
      socket.write(`HTTP/1.1 ${code} No\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    const id = url.searchParams.get('id') || '';
    if (!m || !ID.test(id)) return deny(400);
    if (m[1] === 'host') {
      const secret = String(req.headers['x-real-host-secret'] || '');
      if (!SECRET.test(secret) || hostIdOf(secret) !== id) return deny(403);
    }
    const r = room(id);
    if (m[1] === 'client' && r.clients.size >= MAX_CLIENTS) return deny(429);
    wss.handleUpgrade(req, socket, head, (ws) => (m[1] === 'host' ? onHost(r, ws) : onClient(r, ws)));
  });

  function pingPong(ws, data, isBinary) {
    if (!isBinary && data.toString() === 'ping') {
      ws.send('pong');
      return true;
    }
    return false;
  }

  function onHost(r, ws) {
    const old = r.host;
    if (old) {
      old.close(4001, 'replaced');
      for (const c of r.clients.values()) c.close(4002, 'host changed');
    }
    r.host = ws;
    if (!old) {
      for (const [c, cl] of r.clients) {
        cl.send(JSON.stringify({ t: 'host', online: true }));
        ws.send(JSON.stringify({ t: 'open', c }));
      }
    }
    ws.on('message', (data, isBinary) => {
      if (pingPong(ws, data, isBinary)) return;
      if (!isBinary) {
        let m = null;
        try {
          m = JSON.parse(data.toString());
        } catch {}
        if (m?.t === 'close') r.clients.get(m.c >>> 0)?.close(4004, 'closed by host');
        return;
      }
      if (data.length < 4) return;
      stats.hostFrames++;
      stats.bytes += data.length;
      if (stats.seen.length < 200) stats.seen.push(Buffer.from(data.subarray(4)));
      const c = data.readUInt32BE(0);
      const to = r.clients.get(c);
      if (to) to.send(data.subarray(4));
      else ws.send(JSON.stringify({ t: 'close', c }));
    });
    ws.on('close', () => {
      if (r.host !== ws) return;
      r.host = null;
      for (const c of r.clients.values()) c.close(4003, 'host offline');
    });
    ws.on('error', () => {});
  }

  function onClient(r, ws) {
    let c;
    do c = crypto.randomBytes(4).readUInt32BE(0);
    while (r.clients.has(c));
    r.clients.set(c, ws);
    ws.send(JSON.stringify({ t: 'host', online: !!r.host }));
    if (r.host) r.host.send(JSON.stringify({ t: 'open', c }));
    ws.on('message', (data, isBinary) => {
      if (pingPong(ws, data, isBinary) || !isBinary || !r.host) return;
      stats.clientFrames++;
      stats.bytes += data.length;
      if (stats.seen.length < 200) stats.seen.push(Buffer.from(data));
      const out = Buffer.allocUnsafe(data.length + 4);
      out.writeUInt32BE(c, 0);
      data.copy(out, 4);
      r.host.send(out);
    });
    ws.on('close', () => {
      if (r.clients.get(c) !== ws) return;
      r.clients.delete(c);
      r.host?.send(JSON.stringify({ t: 'close', c }));
    });
    ws.on('error', () => {});
  }

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      resolve({
        port: p,
        url: `http://127.0.0.1:${p}`,
        stats,
        rooms,
        // Drop the Mac's connection, as when the network goes away.
        kickHost: (id) => rooms.get(id)?.host?.terminate(),
        close: () =>
          new Promise((done) => {
            for (const ws of wss.clients) ws.terminate();
            server.close(() => done());
          }),
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const staticDir = arg('--static', null);
  const r = await startDevRelay({ port: Number(arg('--port', 47830)), staticDir: staticDir && path.resolve(staticDir) });
  console.log(`[dev-relay] ${r.url}${staticDir ? ` (static ${staticDir})` : ''}`);
}
