// Build the phone web app for the relay (web in "relay" mode → relay/public). The Home Screen manifest has no
// start_url, so an iPhone keeps the address it was added from, which carries the pairing offer (see web/src/relay.js).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.join(here, '..', 'web');
const out = path.join(here, 'public');
execFileSync('npx', ['vite', 'build', '--mode', 'relay', '--outDir', out, '--emptyOutDir'], { cwd: web, stdio: 'inherit' });

const mf = path.join(out, 'manifest.webmanifest');
const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
delete manifest.start_url;
fs.writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
fs.rmSync(path.join(out, 'demo'), { recursive: true, force: true }); // the video guide is for the Mac
fs.writeFileSync(
  path.join(out, '_headers'),
  [
    '/*',
    '  Referrer-Policy: no-referrer',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Permissions-Policy: camera=(), geolocation=()',
    '/index.html',
    '  Cache-Control: no-cache',
    '/sw.js',
    '  Cache-Control: no-cache',
    '',
  ].join('\n'),
);
console.log(`relay web app → ${path.relative(process.cwd(), out) || out}`);
