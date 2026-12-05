// Remote access: token auth for non-loopback requests, LAN/Tailscale URLs, QR pairing code.
import os from 'node:os';
import QRCode from 'qrcode';

export function isLoopback(addr) {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1' || addr.startsWith('127.');
}

function isTailscale(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

// Tailscale (100.64/10) first, then other non-internal IPv4 addresses.
export function localIPv4() {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) ips.push(i.address);
    }
  }
  return [...new Set(ips)].sort((x, y) => Number(isTailscale(y)) - Number(isTailscale(x)));
}

export function requestToken(req, url) {
  const h = req.headers['x-orbit-token'];
  if (h) return String(h);
  const q = url.searchParams.get('token');
  if (q) return q;
  const m = /(?:^|;\s*)orbit_token=([^;]+)/.exec(req.headers.cookie || '');
  return m ? decodeURIComponent(m[1]) : null;
}

export async function remoteInfo(config) {
  const { enabled, token } = config.remote;
  if (!enabled || !token) return { enabled: !!enabled, urls: [], token: token || null, qrSvg: null };
  const urls = localIPv4().map((ip) => `http://${ip}:${config.port}/#token=${token}`);
  const qrSvg = urls.length ? await QRCode.toString(urls[0], { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : null;
  return { enabled: true, urls, token, qrSvg };
}
