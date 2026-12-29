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
  await mergeChecks();
}

// Two editors (web/src/board-sync.js) and an agent on one board at random: shapes made, changed and deleted, saves that
// cross, events and answers that come late or never. In the end everyone has the same drawing, and nothing that was made
// and not deleted is missing.
async function mergeChecks() {
  const { createSync } = await import('../../web/src/board-sync.js');
  const { mergeElements, indexed } = await import('../lib/board-merge.js');
  const wire = (x) => JSON.parse(JSON.stringify(x));
  const say = (l) => JSON.stringify(l.filter((e) => !e.isDeleted).map((e) => [e.id, e.index, e.x, e.y, e.color]).sort());
  let seed = 1;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const one = (list) => list[Math.floor(rnd() * list.length)];
  const bad = [];
  const RUNS = 600;
  for (let run = 1; run <= RUNS; run++) {
    seed = run;
    let n = 0;
    const shape = (who) => ({ id: `${who}${++n}`, type: 'rectangle', x: rnd(), y: rnd(), color: 'black', version: 1, versionNonce: n });
    let stored = indexed([shape('s'), shape('s'), shape('s')]);
    const made = [];
    const deleted = new Set();
    const editors = ['A', 'B'].map((name) => ({ name, sync: createSync(stored), els: stored, events: [], save: null }));
    const put = (changes, by) => {
      const r = mergeElements(stored, wire(changes));
      stored = r.elements;
      if (r.changed.length) editors.filter((e) => e.name !== by).forEach((e) => e.events.push(wire(r.changed)));
      return wire(r.refused);
    };
    const take = (e, list, how) => { e.els = indexed(e.sync.take(e.els, list, how)); };
    const send = (e) => {
      const sent = e.sync.pending(e.els).map((c) => c.el);
      if (sent.length) e.save = { sent, refused: put(sent, e.name) };
    };
    const answer = (e) => {
      const { sent, refused } = e.save;
      e.save = null;
      take(e, [...sent.filter((x) => !refused.some((r) => r.id === x.id)), ...refused]);
    };
    const reload = (e) => take(e, wire(stored.filter((x) => !x.isDeleted)), { full: true });
    const make = (who) => { const s = shape(who); made.push(s.id); return s; };
    for (let i = 0; i < 60; i++) {
      const e = one(editors);
      const k = rnd();
      const t = e.els.length ? one(e.els) : null;
      if (k < 0.2) e.els = indexed([...e.els, make(e.name)]);
      else if (k < 0.5 && t) e.els = e.els.map((x) => (x === t ? { ...x, [one(['x', 'y', 'color'])]: rnd() } : x));
      else if (k < 0.57 && t) { deleted.add(t.id); e.els = e.els.filter((x) => x !== t); }
      else if (k < 0.75 && !e.save) send(e);
      else if (k < 0.85 && e.save) { if (rnd() < 0.1) e.save = null; else answer(e); } // now and then no answer
      else if (k < 0.97 && e.events.length) { const ev = e.events.shift(); if (rnd() < 0.9) take(e, ev); } // …or no event
      else if (k < 0.99 && !e.save && !e.events.length) reload(e);
      else put([make('agent')], 'agent');
    }
    for (let i = 0; i < 8; i++) {
      for (const e of editors) {
        if (e.save) answer(e);
        while (e.events.length) take(e, e.events.shift());
        reload(e);
        send(e);
        if (e.save) answer(e);
      }
    }
    const lost = made.filter((id) => !deleted.has(id) && !stored.some((x) => x.id === id && !x.isDeleted));
    if (lost.length || editors.some((e) => say(e.els) !== say(stored) || e.sync.pending(e.els).length)) bad.push(`run ${run}: lost ${lost.length}`);
  }
  check(`two editors and an agent change one board at random, ${RUNS} times: all end with the same drawing, nothing lost`, !bad.length, bad.slice(0, 3).join('; '));

  // One element changed on both sides: each side's field stays.
  const start = indexed([{ id: 'x', type: 'rectangle', x: 0, y: 0, color: 'black', version: 1, versionNonce: 1 }]);
  const sync = createSync(start);
  const mine = start.map((e) => ({ ...e, x: 50 }));
  const met = sync.take(mine, [{ ...start[0], color: 'red', version: 2, versionNonce: 2 }]);
  const next = sync.pending(met);
  check('one window moves a shape while the other colours it: both changes stay, and the move is saved on top', met[0].x === 50 && met[0].color === 'red' && next.length === 1 && next[0].el.version === 3, JSON.stringify(met[0]));
  const kept = createSync(start).take(mine, [{ ...start[0], isDeleted: true, version: 2, versionNonce: 2 }]);
  check('a shape deleted in the other window goes here too', kept.length === 0, kept.length);
  // a page left with unsaved changes, opened again after someone else had changed the board
  const draft = wire(createSync(start).pending([...mine, { id: 'new', type: 'ellipse', x: 1, y: 1, version: 1, versionNonce: 9, index: 'a1' }]));
  const after = [{ ...start[0], color: 'red', version: 5, versionNonce: 5 }, { id: 'theirs', type: 'text', x: 2, y: 2, version: 1, versionNonce: 3, index: 'a1' }];
  const back = createSync(after).restore(after, draft);
  check('a copy of unsaved changes goes onto the board as it is now: nothing of the others is undone', back.length === 3 && back.find((e) => e.id === 'x').x === 50 && back.find((e) => e.id === 'x').color === 'red', back.map((e) => e.id).join());
}

let server;
const cliSticky = (id, text) => execFileSync('node', [path.join(SERVER_DIR, 'bin', 'orbit.js'), 'sticky', id, text], { cwd: WORK, env: { ...process.env, ORBIT_URL: BASE }, encoding: 'utf8' });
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
    env: { ...env, ORBIT_HOME: SERVER_HOME, ORBIT_CONTEXTS_FILE: CTX_FILE, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false' },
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

  // Two windows on one board: each saves only what it changed, on top of what the board has.
  const window1 = (await api('GET', `/api/boards/${id}`)).data;
  const window2 = (await api('GET', `/api/boards/${id}`)).data;
  const of = (b, eid) => b.scene.elements.find((e) => e.id === eid);
  const next = (e, over) => ({ ...e, ...over, version: (e.version || 0) + 1, versionNonce: Math.floor(Math.random() * 1e9) });
  const shape = (sid, x) => el({ id: sid, type: 'ellipse', x, y: 700, width: 80, height: 80, version: 1, versionNonce: x });
  const [one, two] = await Promise.all([
    api('PATCH', `/api/boards/${id}`, { by: 'window1', elements: [shape('w1', 10)] }),
    api('PATCH', `/api/boards/${id}`, { by: 'window2', elements: [shape('w2', 200)] }),
  ]);
  const now = async () => (await api('GET', `/api/boards/${id}`)).data;
  let all = await now();
  check('two windows draw at the same time: the board has both shapes and all it had', one.status === 200 && two.status === 200 && of(all, 'w1') && of(all, 'w2') && all.count === window1.count + 2, `${window1.count} → ${all.count}`);
  const heard = await waitFor(() => frames.find((f) => f.type === 'board' && f.board?.by === 'window2' && f.board.elements), 3000);
  check('…the event brings the changed elements to the other window, and only those', heard?.board.elements.map((e) => e.id).join() === 'w2' && heard.board.sceneChanged === true, heard?.board.elements?.map((e) => e.id).join());

  const moved = await api('PATCH', `/api/boards/${id}`, { by: 'window1', elements: [next(of(window1, 'pen'), { x: 99 })] });
  const late = await api('PATCH', `/api/boards/${id}`, { by: 'window2', elements: [next(of(window2, 'pen'), { strokeColor: '#e03131' }), shape('w3', 400)] });
  all = await now();
  check('one element changed in both: the second save gets the board\'s copy back, its other elements are taken', !moved.data.elements && late.data.elements?.length === 1 && late.data.elements[0].x === 99 && of(all, 'pen').x === 99 && of(all, 'w3'), JSON.stringify(late.data.elements?.map((e) => [e.id, e.x])));
  const again = next(late.data.elements[0], { strokeColor: '#e03131' });
  const fixed = await api('PATCH', `/api/boards/${id}`, { by: 'window2', elements: [again] });
  all = await now();
  check('…and saved on top of it: both changes are there', !fixed.data.elements && of(all, 'pen').x === 99 && of(all, 'pen').strokeColor === '#e03131', JSON.stringify(of(all, 'pen')).slice(0, 80));
  const twice = await api('PATCH', `/api/boards/${id}`, { by: 'window2', elements: [again] });
  check('the same save sent twice counts once', twice.status === 200 && twice.data.rev === fixed.data.rev && !twice.data.elements, `${fixed.data.rev} → ${twice.data.rev}`);

  // An agent's sticky between a window's load and its save.
  const open = await now();
  cliSticky(id, 'From the agent');
  const drew = await api('PATCH', `/api/boards/${id}`, { by: 'window1', elements: [shape('w4', 600), next(of(open, 'w1'), { isDeleted: true })] });
  all = await now();
  const note = all.scene.elements.find((e) => e.originalText === 'From the agent');
  const told = await waitFor(() => frames.find((f) => f.type === 'board' && f.board?.by === 'agent' && f.board.elements?.some((e) => e.originalText === 'From the agent')), 3000);
  check('orbit sticky while a person draws: the sticky and the drawing are both there, and the window hears of the sticky', drew.status === 200 && note && of(all, 'w4') && told && told.board.elements.length === 2, `${!!note} ${!!of(all, 'w4')} ${told?.board.elements.length}`);
  const bare = await api('PATCH', `/api/boards/${id}`, { by: 'window2', elements: [next(of(open, 'w1'), { x: 11 })] });
  check('a deleted element is kept marked isDeleted: a late change of it does not bring it back', of(all, 'w1')?.isDeleted === true && bare.data.elements?.[0]?.isDeleted === true && of(await now(), 'w1').isDeleted === true, JSON.stringify(bare.data.elements?.[0]?.isDeleted));
  await api('PATCH', `/api/boards/${id}`, { scene: SCENE });
  all = await now();
  check('PATCH { scene } still puts a whole drawing in place of the board\'s', all.count === 7 && all.scene.elements.filter((e) => !e.isDeleted).map((e) => e.id).sort().join() === SCENE.elements.filter((e) => !e.isDeleted).map((e) => e.id).sort().join(), all.count);

  const bad = await api('PATCH', `/api/boards/${id}`, { scene: { nope: 1 } });
  check('a scene without elements → 400 bad_scene', bad.status === 400 && bad.data.error === 'bad_scene', bad.status);
  const badPlace = await api('POST', '/api/boards', { spaceId: 'nowhere' });
  check('an unknown Space → 400 bad_place', badPlace.status === 400 && badPlace.data.error === 'bad_place', badPlace.status);
  const other = await api('POST', '/api/boards', { title: 'Beta ideas', spaceId: 'bdemo', projectId: 'beta' });
  const listA = await api('GET', '/api/boards?space=bdemo&project=alpha');
  check('GET /api/boards by place, newest first', listA.data.boards.length === 1 && listA.data.boards[0].id === id && (await api('GET', '/api/boards')).data.boards[0].id === other.data.id, listA.data.boards.length);

  const added = await api('POST', `/api/boards/${id}/notes`, { texts: ['Ask about pricing', 'Shorter setup'], to: 'onboarding' });
  const scene = (await api('GET', `/api/boards/${id}`)).data.scene;
  const stickies = scene.elements.filter((e) => e.customData?.by === 'agent' && !e.isDeleted);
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
