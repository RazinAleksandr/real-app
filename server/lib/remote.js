// Remote access: token auth for non-loopback requests, LAN/Tailscale URLs, QR, pairing codes.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import QRCode from 'qrcode';

export function isLoopback(addr) {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1' || addr.startsWith('127.');
}

function isTailscale(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

function interfaces() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) out.push({ name, ip: i.address });
    }
  }
  return out;
}

// Every non-internal IPv4 of this Mac (a Host header with one of these is still "this machine").
export function allIPv4() {
  return [...new Set(interfaces().map((i) => i.ip))];
}

// Addresses a phone can open: Tailscale (100.64/10) first, then Wi-Fi/Ethernet. Other tunnels (utun, ppp, ipsec)
// are corporate VPNs a phone cannot reach, so they are left out.
export function localIPv4() {
  const list = interfaces();
  const ts = list.filter((i) => isTailscale(i.ip));
  const lan = list.filter((i) => !isTailscale(i.ip) && !/^(utun|ppp|ipsec|gif|stf)/.test(i.name));
  lan.sort((x, y) => Number(y.name === 'en0') - Number(x.name === 'en0'));
  return [...new Set([...ts, ...lan].map((i) => i.ip))];
}

export function requestToken(req, url) {
  const h = req.headers['x-orbit-token'];
  if (h) return String(h);
  const q = url.searchParams.get('token');
  if (q) return q;
  const m = /(?:^|;\s*)orbit_token=([^;]+)/.exec(req.headers.cookie || '');
  return m ? decodeURIComponent(m[1]) : null;
}

// ---- Tailscale ------------------------------------------------------------------------------
// `tailscale serve --bg <port>` gives an https://<mac>.<tailnet>.ts.net address that proxies to Real;
// https is what lets the phone install the app and get push notifications.

const TS_CANDIDATES = [process.env.ORBIT_TAILSCALE_BIN, '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale',
  ...(process.platform === 'win32' ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe')] : [])].filter(Boolean);
let tsCache = { at: 0, value: null, pending: null };

function run(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 3000, encoding: 'utf8', windowsHide: true }, (err, stdout) => resolve(err ? null : stdout));
  });
}

function json(text) {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

async function probeTailscale(port) {
  const bin = TS_CANDIDATES.find((p) => fs.existsSync(p));
  if (!bin) return { installed: false, running: false, dnsName: null, httpsUrl: null };
  const status = json(await run(bin, ['status', '--json']));
  const running = status?.BackendState === 'Running';
  const dnsName = (status?.Self?.DNSName || '').replace(/\.$/, '') || null;
  let httpsUrl = null;
  if (running) {
    const serve = json(await run(bin, ['serve', 'status', '--json']));
    for (const [hostPort, web] of Object.entries(serve?.Web || {})) {
      const proxy = web?.Handlers?.['/']?.Proxy || '';
      if (new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost)?:?${port}/?$`).test(proxy) || proxy === String(port)) {
        const [host, p] = hostPort.split(':');
        httpsUrl = `https://${host}${p && p !== '443' ? ':' + p : ''}`;
        break;
      }
    }
  }
  return { installed: true, running, dnsName, httpsUrl };
}

export function tailscaleInfo(port) {
  if (Date.now() - tsCache.at < 30000 && tsCache.value) return Promise.resolve(tsCache.value);
  if (!tsCache.pending) {
    tsCache.pending = probeTailscale(port)
      .catch(() => ({ installed: false, running: false, dnsName: null, httpsUrl: null }))
      .then((value) => { tsCache = { at: Date.now(), value, pending: null }; return value; });
  }
  return tsCache.pending;
}

// ---- pairing code ---------------------------------------------------------------------------
// A Home Screen app on iPhone does not share storage with Safari, so the token from the QR code does not reach
// it. The Remote panel shows a 6-digit code instead; typing it in the app trades it for the token.
// A code lives 10 minutes, works once, and dies after 5 wrong tries.

const PAIR_TTL = 10 * 60 * 1000;
const PAIR_TRIES = 5;
let pair = null;

export function currentPairCode() {
  if (!pair || pair.expiresAt <= Date.now() || pair.tries >= PAIR_TRIES) {
    pair = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), expiresAt: Date.now() + PAIR_TTL, tries: 0 };
  }
  return { code: pair.code, expiresAt: pair.expiresAt };
}

// → 'ok' | 'bad_code' | 'code_expired'
export function redeemPairCode(code) {
  if (!pair || pair.expiresAt <= Date.now() || pair.tries >= PAIR_TRIES) return 'code_expired';
  const got = Buffer.from(String(code || '').replace(/\D/g, '').padEnd(6, 'x').slice(0, 6));
  if (crypto.timingSafeEqual(got, Buffer.from(pair.code))) {
    pair = null;
    return 'ok';
  }
  pair.tries += 1;
  return pair.tries >= PAIR_TRIES ? 'code_expired' : 'bad_code';
}

// access: with the ways to sign in (a paired device has its own, and gets the same answer without them).
export async function remoteInfo(config, { access = true } = {}) {
  const { enabled } = config.remote;
  const token = access ? config.remote.token : null;
  const tailscale = await tailscaleInfo(config.port);
  if (!enabled || !token) return { enabled: !!enabled, urls: [], token: token || null, qrSvg: null, pair: null, tailscale };
  const bases = localIPv4().map((ip) => `http://${ip}:${config.port}`);
  if (tailscale.httpsUrl) bases.unshift(tailscale.httpsUrl);
  const urls = bases.map((b) => `${b}/#token=${token}`);
  const qrSvg = urls.length ? await QRCode.toString(urls[0], { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;
  return { enabled: true, urls, token, qrSvg, pair: currentPairCode(), tailscale };
}
