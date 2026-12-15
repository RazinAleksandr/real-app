#!/usr/bin/env node
// Boards (lib/boards.js): the outline agents read, then a server of its own on SMOKE_BOARDS_PORT (create, save, the
// picture, events, sticky notes from an agent, the orbit CLI). Everything lives in .sandbox/boards; the user's boards
// and sessions are never touched.
//
//   node test/boards.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = path.dirname(SERVER_DIR);
const SANDBOX = path.join(REPO, '.sandbox', 'boards');
const WORK = path.join(SANDBOX, 'work');
const SERVER_HOME = path.join(SANDBOX, 'server-home');
const CTX_FILE = path.join(SANDBOX, 'contexts.json');
const PORT = Number(process.env.SMOKE_BOARDS_PORT || 47807);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
}
async function waitFor(fn, ms, step = 100) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

fs.rmSync(SANDBOX, { recursive: true, force: true });
for (const d of ['alpha', 'beta']) fs.mkdirSync(path.join(WORK, d), { recursive: true });
fs.mkdirSync(SERVER_HOME, { recursive: true });
fs.writeFileSync(CTX_FILE, JSON.stringify({ contexts: { bdemo: { title: 'Board demo (sandbox)', folders: [WORK] } } }, null, 2));

// A small research board: two stickies, a box with a label, a loose text and an arrow from the box to a sticky.
const el = (over) => ({ angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', isDeleted: false, boundElements: [], ...over });
const SCENE = {
  type: 'excalidraw', version: 2, source: 'test',
  elements: [
    el({ id: 'title', type: 'text', x: 0, y: 0, width: 300, height: 30, text: 'Why do trials end?', originalText: 'Why do trials end?' }),
    el({ id: 'box', type: 'rectangle', x: 0, y: 100, width: 200, height: 100, boundElements: [{ type: 'text', id: 'boxText' }, { type: 'arrow', id: 'a1' }] }),
    el({ id: 'boxText', type: 'text', x: 10, y: 130, width: 180, height: 25, text: 'Onboarding', originalText: 'Onboarding', containerId: 'box' }),
    el({ id: 's1', type: 'rectangle', x: 400, y: 100, width: 200, height: 120, backgroundColor: '#ffec99', customData: { real: 'sticky' }, boundElements: [{ type: 'text', id: 's1t' }, { type: 'arrow', id: 'a1' }] }),
    el({ id: 's1t', type: 'text', x: 410, y: 110, width: 180, height: 50, text: 'Setup takes\ntoo long', originalText: 'Setup takes too long', containerId: 's1' }),
    el({ id: 'a1', type: 'arrow', x: 200, y: 150, width: 200, height: 0, points: [[0, 0], [200, 0]], startBinding: { elementId: 'box', focus: 0, gap: 6 }, endBinding: { elementId: 's1', focus: 0, gap: 6 } }),
    el({ id: 'gone', type: 'text', x: 0, y: 400, width: 100, height: 25, text: 'deleted words', isDeleted: true }),
    el({ id: 'pen', type: 'freedraw', x: 0, y: 500, width: 50, height: 50, points: [[0, 0], [50, 50]] }),
  ],
  appState: { viewBackgroundColor: '#ffffff' },
  files: {},
};

async function unitChecks() {
  process.env.ORBIT_HOME = path.join(SANDBOX, 'unit-home');
  const { outline } = await import('../lib/boards.js');
  const { lines, links } = outline(SCENE);
  check('outline: words in reading order, kinds marked, labels with their boxes', lines.join('|') === '- Why do trials end?|- [box] Onboarding|- [sticky] Setup takes too long', lines.join(' | '));
  check('outline: arrows as "from → to"; deleted elements and bare drawings left out', links.join() === '- "Onboarding" → "Setup takes too long"' && !lines.join().includes('deleted') && !lines.join().includes('drawing'), links.join(' | '));
}

let server;
async function api(method, p, body, headers = {}) {
  const res = await fetch(BASE + p, { method, headers: body && !(body instanceof Buffer) ? { 'content-type': 'application/json', ...headers } : headers, body: body instanceof Buffer ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function serverChecks() {
  fs.writeFileSync(path.join(SERVER_HOME, 'config.json'), JSON.stringify({ port: PORT, remote: { enabled: false } }));
  const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'w');
  const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_HOME: SERVER_HOME, ORBIT_CONTEXTS_FILE: CTX_FILE, ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false' },
    stdio: ['ignore', log, log],
  });
  if (!(await waitFor(async () => (await api('GET', '/api/health').catch(() => ({}))).status === 200, 10000, 200))) throw new Error('server did not start');
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/events`);
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(d.toString())); } catch {} });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });

  const made = await api('POST', '/api/boards', { title: '  Trial research ', spaceId: 'bdemo', projectId: 'alpha' });
  const id = made.data.id;
  check('POST /api/boards → a board with an empty Excalidraw scene, placed', made.status === 200 && made.data.title === 'Trial research' && made.data.scene?.type === 'excalidraw' && made.data.scene.elements.length === 0 && made.data.projectId === 'alpha', JSON.stringify(made.data).slice(0, 160));
  const dir = path.join(SERVER_HOME, 'boards', id);
  check('…its folder: meta.json, board.excalidraw, board.md', ['meta.json', 'board.excalidraw', 'board.md'].every((f) => fs.existsSync(path.join(dir, f))), fs.readdirSync(dir).join(' '));

  const saved = await api('PATCH', `/api/boards/${id}`, { scene: SCENE });
  const ev = await waitFor(() => frames.find((f) => f.type === 'board' && f.board?.id === id && f.board.rev === saved.data.rev), 3000);
  check('PATCH the scene → rev up, element count, an event for the other pages', saved.status === 200 && saved.data.rev === 2 && saved.data.count === 7 && ev?.board.sceneChanged === true, JSON.stringify(saved.data).slice(0, 120));
  const md = fs.readFileSync(path.join(dir, 'board.md'), 'utf8');
  check('board.md: place, the words, the arrows, no picture yet', md.includes('Place: Board demo (sandbox) › alpha') && md.includes('- [sticky] Setup takes too long') && md.includes('"Onboarding" → "Setup takes too long"') && md.includes('not drawn yet'), md.split('\n').slice(0, 4).join(' / '));
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'board.excalidraw'), 'utf8'));
  check('board.excalidraw is the scene as Excalidraw reads it', onDisk.type === 'excalidraw' && onDisk.version === 2 && onDisk.elements.length === SCENE.elements.length, onDisk.elements.length);

  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const pic = await api('PUT', `/api/boards/${id}/image`, png, { 'content-type': 'image/png' });
  const got = await fetch(`${BASE}/api/boards/${id}/image`);
  check('PUT …/image keeps the picture; GET serves it; rev unchanged', pic.status === 200 && pic.data.hasImage && pic.data.rev === 2 && got.status === 200 && Buffer.from(await got.arrayBuffer()).equals(png), pic.status);
  check('board.md names the picture', fs.readFileSync(path.join(dir, 'board.md'), 'utf8').includes(`Picture: ${path.join(dir, 'board.png')}`), '');

  // Pictures go once (POST …/files); a save with only the elements keeps them; one it uses that the server lacks is named.
  const dataURL = `data:image/png;base64,${png.toString('base64')}`;
  const pic1 = { type: 'image', id: 'pic1', x: 900, y: 0, width: 40, height: 40, fileId: 'f1' };
  const sent = await api('POST', `/api/boards/${id}/files`, { files: { f1: { mimeType: 'image/png', dataURL, created: Date.now() }, junk: { dataURL: 'javascript:1' } } });
  const withPic = await api('PATCH', `/api/boards/${id}`, { scene: { elements: [...SCENE.elements, pic1] } });
  const keptFile = JSON.parse(fs.readFileSync(path.join(dir, 'board.excalidraw'), 'utf8')).files;
  check('POST …/files keeps a picture (only a data: URL); a save without files keeps it; rev unchanged by the upload',
    sent.status === 200 && sent.data.files.join() === 'f1' && withPic.data.rev === 3 && keptFile.f1?.dataURL === dataURL && !keptFile.junk && !withPic.data.missingFiles, `${sent.status} ${JSON.stringify(sent.data)} ${Object.keys(keptFile)}`);
  const pic2 = { ...pic1, id: 'pic2', fileId: 'f2' };
  const lacks = await api('PATCH', `/api/boards/${id}`, { scene: { elements: [...SCENE.elements, pic1, pic2] } });
  check('a save that uses a picture the server lacks → missingFiles names it', lacks.data.missingFiles?.join() === 'f2', JSON.stringify(lacks.data.missingFiles));
  const old = await api('PATCH', `/api/boards/${id}`, { scene: { elements: [...SCENE.elements, pic1, pic2], files: { f2: { id: 'f2', mimeType: 'image/png', dataURL, created: 1 } } } });
  const both = JSON.parse(fs.readFileSync(path.join(dir, 'board.excalidraw'), 'utf8')).files;
  check('a save that brings its pictures (an older page) adds them to the ones kept', !old.data.missingFiles && both.f1 && both.f2, Object.keys(both).join());
  await api('PATCH', `/api/boards/${id}`, { scene: { elements: [...SCENE.elements, pic1] } });
  const pruned = JSON.parse(fs.readFileSync(path.join(dir, 'board.excalidraw'), 'utf8')).files;
  check('a picture nothing uses goes once it is old; a recent one stays (an undo may bring it back)', !pruned.f2 && pruned.f1, Object.keys(pruned).join());
  await api('PATCH', `/api/boards/${id}`, { scene: SCENE });

  const bad = await api('PATCH', `/api/boards/${id}`, { scene: { nope: 1 } });
  check('a scene without elements → 400 bad_scene', bad.status === 400 && bad.data.error === 'bad_scene', bad.status);
  const badPlace = await api('POST', '/api/boards', { spaceId: 'nowhere' });
  check('an unknown Space → 400 bad_place', badPlace.status === 400 && badPlace.data.error === 'bad_place', badPlace.status);
  const other = await api('POST', '/api/boards', { title: 'Beta ideas', spaceId: 'bdemo', projectId: 'beta' });
  const listA = await api('GET', '/api/boards?space=bdemo&project=alpha');
  check('GET /api/boards by place, newest first', listA.data.boards.length === 1 && listA.data.boards[0].id === id && (await api('GET', '/api/boards')).data.boards[0].id === other.data.id, listA.data.boards.length);

  const added = await api('POST', `/api/boards/${id}/notes`, { texts: ['Ask about pricing', 'Shorter setup'], to: 'onboarding' });
  const scene = (await api('GET', `/api/boards/${id}`)).data.scene;
  const stickies = scene.elements.filter((e) => e.customData?.by === 'agent');
  const arrows = scene.elements.filter((e) => e.type === 'arrow' && e.startBinding?.elementId === 'box');
  check('stickies from an agent: right of the drawing, each with an arrow from "Onboarding"', added.status === 200 && added.data.added.length === 2 && stickies.length === 2 && stickies.every((s) => s.x > 600) && arrows.length === 3 && scene.elements.find((e) => e.id === 'box').boundElements.length === 4, `${added.status} ${stickies.length} ${arrows.length}`);
  const miss = await api('POST', `/api/boards/${id}/notes`, { texts: ['x'], to: 'no such label' });
  check('--to a label nobody wrote → 404', miss.status === 404, miss.status);

  const cli = (args, cwd = WORK) => execFileSync('node', [path.join(SERVER_DIR, 'bin', 'orbit.js'), ...args], { cwd, env: { ...process.env, ORBIT_URL: BASE }, encoding: 'utf8' });
  const here = cli(['boards'], path.join(WORK, 'alpha'));
  check('orbit boards in a project folder → that project\'s boards', here.includes('Trial research') && !here.includes('Beta ideas'), here.trim());
  const shown = cli(['board', 'Trial research']);
  check('orbit board <title> → the words and arrows, with the agent\'s stickies', shown.startsWith('# Board: Trial research') && shown.includes('- [sticky] Ask about pricing') && shown.includes('"Onboarding" → "Shorter setup"'), shown.split('\n')[0]);
  const stick = cli(['sticky', id, 'Interview five churned users']);
  check('orbit sticky <id> "…"', stick.trim() === 'added 1 sticky note to "Trial research"', stick.trim());

  const del = await api('DELETE', `/api/boards/${id}`);
  const gone = await waitFor(() => frames.find((f) => f.type === 'board' && f.id === id && f.deleted), 3000);
  check('DELETE → its folder removed, an event tells the pages', del.status === 200 && gone && !fs.existsSync(dir), del.status);
  ws.close();
}

try {
  await unitChecks();
  await serverChecks();
} catch (e) {
  check('boards test run completed', false, e.stack || e.message);
} finally {
  if (server) {
    server.kill('SIGTERM');
    await sleep(400);
  }
  fs.rmSync(SANDBOX, { recursive: true, force: true });
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
