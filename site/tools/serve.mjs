// Local preview of site/dist under the same path as on GitHub Pages: node site/tools/serve.mjs [port]
// (run node site/build.mjs first). Serves 404.html for missing pages, like Pages does.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(site, 'dist');
const cfg = JSON.parse(await readFile(path.join(site, 'site.config.json'), 'utf8'));
const base = new URL(cfg.siteUrl).pathname; // /real-app/
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.ico': 'image/x-icon', '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
};
const port = Number(process.argv[2] || 47830);
createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  if (!p.startsWith(base)) {
    // like the account root on Pages: / leads to the site, anything else (/robots.txt) is not ours
    if (p === '/') res.writeHead(302, { location: base });
    else res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end();
  }
  let file = path.join(root, path.normalize(p.slice(base.length - 1)));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    const data = await readFile(file);
    const range = req.headers.range;
    if (range && file.endsWith('.mp4')) {
      const [a, b] = range.replace('bytes=', '').split('-').map(Number);
      const end = b || data.length - 1;
      res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': `bytes ${a}-${end}/${data.length}`, 'accept-ranges': 'bytes', 'content-length': end - a + 1 });
      return res.end(data.subarray(a, end + 1));
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': MIME['.html'] });
    res.end(await readFile(path.join(root, '404.html')));
  }
}).listen(port, '127.0.0.1', () => console.log(`[site] http://127.0.0.1:${port}${base}`));
