// Starts a Real server for a test on a port nobody uses. A fixed port, or one that was free a moment ago, can be taken
// by any program meanwhile (on Linux such ports also go to outgoing connections), so a taken one is tried again on another.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const INDEX = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'index.js');

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// port: the one it had before a restart, to keep it when it can. log: a file the server's output is added to.
// Resolves to { child, port } once this very server listens (an answer on the port could be another program's).
export async function startServer({ env, log, port = 0, ms = 15000 }) {
  for (let left = 5; ; left--, port = 0) {
    port ||= await freePort();
    const from = fs.existsSync(log) ? fs.statSync(log).size : 0;
    const said = () => fs.readFileSync(log).subarray(from).toString();
    const fd = fs.openSync(log, 'a');
    const child = spawn(process.execPath, [INDEX], { env: { ORBIT_FEEDBACK_URL: 'off', ...env, ORBIT_PORT: String(port) }, stdio: ['ignore', fd, fd] });
    fs.closeSync(fd);
    let over = false;
    const closed = new Promise((r) => child.once('close', () => { over = true; r(); }));
    for (const end = Date.now() + ms; !over && Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      if (/listening on http/.test(said())) return { child, port };
    }
    child.kill('SIGKILL');
    await closed;
    if (!left || !/EADDRINUSE/.test(said())) throw new Error(`the server did not start: ${said().slice(-600)}`);
  }
}
