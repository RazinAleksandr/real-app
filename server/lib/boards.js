// Boards: freehand whiteboards for thinking (shapes, arrows, sticky notes, text, pictures), kept on this Mac. A board
// is placed like a journal note, in Space → project (or the Space's General, or Unsorted), so the chats of that
// project can use it. The page draws and edits it; the server keeps three files per board, so a board stays useful
// outside Real:
//
//   ORBIT_HOME/boards/<id>/meta.json         title, place, times, rev (the source of truth for those)
//   ORBIT_HOME/boards/<id>/board.excalidraw  the drawing in Excalidraw's file format (opens in excalidraw.com)
//   ORBIT_HOME/boards/<id>/board.png         its latest picture, drawn by the page (the server cannot draw)
//   ORBIT_HOME/boards/<id>/board.md          for agents: the place, the picture's path, the words on the board and
//                                            the arrows between them, in reading order
//
// Agents read a board with `orbit boards show` and add sticky notes to it with `orbit boards add`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { HttpError, ORBIT_HOME, readJson, writeJsonAtomic } from './util.js';
import { OTHER_SPACE, discoverProjects, getSpace, locate } from './spaces.js';
import { writeBody } from './uploads.js';

export const BOARDS_DIR = path.join(ORBIT_HOME, 'boards');
export const MAX_SCENE = 20 * 1024 * 1024; // a board with pictures in it (they are kept inside, as in Excalidraw)
const MAX_TITLE = 200;
const MAX_ELEMENTS = 20000;
const MAX_ADD = 40;

const newId = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const validId = (id) => typeof id === 'string' && /^[a-z0-9]{8,24}$/.test(id);
const rand = () => Math.floor(Math.random() * 2 ** 31);
const elementId = () => crypto.randomBytes(10).toString('base64url');
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export const emptyScene = () => ({ type: 'excalidraw', version: 2, source: 'real', elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} });

// A scene from the page or an imported file, checked enough to store: Excalidraw's shape, nothing else assumed.
function cleanScene(scene) {
  if (!scene || typeof scene !== 'object' || !Array.isArray(scene.elements)) {
    throw new HttpError(400, { error: 'bad_scene', message: 'A board is an Excalidraw scene: { elements: [...] }.' });
  }
  if (scene.elements.length > MAX_ELEMENTS) throw new HttpError(413, { error: 'too_large', message: `A board holds at most ${MAX_ELEMENTS} elements.` });
  const elements = scene.elements.filter((e) => e && typeof e === 'object' && typeof e.id === 'string' && typeof e.type === 'string');
  const files = scene.files && typeof scene.files === 'object' ? scene.files : {};
  const appState = { viewBackgroundColor: scene.appState?.viewBackgroundColor || '#ffffff' };
  return { type: 'excalidraw', version: 2, source: 'real', elements, appState, files };
}

// The pictures of a board live in its scene (`files`, as in Excalidraw) but travel apart: the page sends each one once
// (POST …/files), and its saves carry only the elements. A save keeps the pictures its elements use, adds any it
// brings (an older page, an imported file), and names the ones it uses that the server lacks (`missingFiles`), so the
// page sends them again. A picture nothing uses goes after FILE_GRACE: an undo soon after a delete still finds it, and
// a save that left the page before the picture's element did not drop it on the way.
const FILE_GRACE = 10 * 60 * 1000;
const usedFiles = (elements) => new Set(elements.filter((e) => !e.isDeleted && e.type === 'image' && e.fileId).map((e) => e.fileId));
function withFiles(scene, had, now = Date.now()) {
  const used = usedFiles(scene.elements);
  const all = { ...had, ...scene.files };
  const files = Object.fromEntries(Object.entries(all).filter(([id, f]) => used.has(id) || now - (Number(f.created) || 0) < FILE_GRACE));
  return { scene: { ...scene, files }, missing: [...used].filter((id) => !files[id]) };
}
const goodFile = (f) => f && typeof f === 'object' && typeof f.dataURL === 'string' && f.dataURL.startsWith('data:') && typeof f.mimeType === 'string';

// ---- the words on a board, for agents ----------------------------------------------------------------------------

const live = (els) => els.filter((e) => !e.isDeleted);
const textOf = (e) => oneLine(e.originalText ?? e.text);

// What a reader calls an element: its label (the text bound to it) or its own text.
function labelOf(e, byId, labels) {
  if (e.type === 'text') return textOf(e);
  return labels.get(e.id) || '';
}

const KIND = { rectangle: 'box', ellipse: 'ellipse', diamond: 'diamond', image: 'picture', freedraw: 'drawing', line: 'line', frame: 'frame' };

// The board as Markdown lines: every word on it in reading order (top to bottom, left to right), then the arrows as
// "from → to". A sticky note is a box Real marks with customData.real = "sticky".
export function outline(scene) {
  const els = live(scene?.elements || []);
  const byId = new Map(els.map((e) => [e.id, e]));
  const labels = new Map();
  for (const e of els) if (e.type === 'text' && e.containerId && byId.has(e.containerId)) labels.set(e.containerId, textOf(e));
  const items = [];
  const arrows = [];
  for (const e of els) {
    if (e.type === 'text' && e.containerId && byId.has(e.containerId)) continue; // said with its container
    if (e.type === 'arrow' || (e.type === 'line' && (e.startBinding || e.endBinding))) {
      arrows.push(e);
      continue;
    }
    const label = labelOf(e, byId, labels);
    if (!label && ['freedraw', 'line'].includes(e.type)) continue;
    const kind = e.customData?.real === 'sticky' ? 'sticky' : e.type === 'text' ? 'text' : KIND[e.type] || e.type;
    items.push({ e, line: `- ${kind === 'text' ? '' : `[${kind}] `}${label || '(no text)'}` });
  }
  // Reading order: rows of about one sticky's height, then left to right.
  items.sort((a, b) => Math.round((a.e.y || 0) / 80) - Math.round((b.e.y || 0) / 80) || (a.e.x || 0) - (b.e.x || 0));
  const name = (id) => {
    const t = id && byId.get(id);
    if (!t) return '(nothing)';
    const l = labelOf(t, byId, labels);
    return l ? `"${l}"` : `(a ${KIND[t.type] || t.type})`;
  };
  const lines = items.map((i) => i.line);
  const links = arrows.map((a) => {
    const label = labels.get(a.id);
    return `- ${name(a.startBinding?.elementId)} → ${name(a.endBinding?.elementId)}${label ? `: ${label}` : ''}`;
  });
  return { lines, links };
}

export class Boards extends EventEmitter {
  constructor() {
    super();
    this.boards = new Map();
  }

  load() {
    fs.mkdirSync(BOARDS_DIR, { recursive: true, mode: 0o700 });
    for (const e of fs.readdirSync(BOARDS_DIR, { withFileTypes: true })) {
      if (!e.isDirectory() || !validId(e.name)) continue;
      const b = readJson(path.join(BOARDS_DIR, e.name, 'meta.json'), null);
      if (b && b.id === e.name) this.boards.set(b.id, b);
    }
    return this;
  }

  dir(id) {
    return path.join(BOARDS_DIR, id);
  }

  files(id) {
    const dir = this.dir(id);
    return { scenePath: path.join(dir, 'board.excalidraw'), imagePath: path.join(dir, 'board.png'), mdPath: path.join(dir, 'board.md') };
  }

  // The board as the API lists it, with the paths an agent needs; withScene adds the drawing itself.
  view(b, withScene = false) {
    const f = this.files(b.id);
    const out = { ...b, ...f, hasImage: !!b.imageAt };
    if (withScene) out.scene = this.scene(b.id);
    return out;
  }

  scene(id) {
    return readJson(this.files(id).scenePath, null) || emptyScene();
  }

  require(id) {
    const b = validId(id) && this.boards.get(id);
    if (!b) throw new HttpError(404, { error: 'not_found', message: 'No such board: it may have been deleted on another device.' });
    return b;
  }

  // A board by its id, or by its title (the CLI takes either).
  find(ref) {
    if (validId(ref) && this.boards.has(ref)) return this.boards.get(ref);
    const want = oneLine(ref).toLowerCase();
    const hits = [...this.boards.values()].filter((b) => b.title.toLowerCase() === want);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw new HttpError(409, { error: 'ambiguous', message: `${hits.length} boards are called "${ref}": use the id.` });
    throw new HttpError(404, { error: 'not_found', message: `No board "${ref}". orbit boards --all lists them.` });
  }

  // Newest first. space/project narrow it ("general": the Space's General); cwd stands for the Space and project of a
  // folder (`orbit boards` run in a project).
  list({ spaceId, projectId, cwd } = {}) {
    if (cwd && !spaceId) {
      const loc = locate(path.resolve(cwd));
      if (loc.spaceId !== OTHER_SPACE) ({ spaceId, projectId } = { spaceId: loc.spaceId, projectId: loc.projectId ?? 'general' });
    }
    let out = [...this.boards.values()];
    if (spaceId === 'unsorted') out = out.filter((b) => !b.spaceId);
    else if (spaceId) out = out.filter((b) => b.spaceId === spaceId);
    if (projectId === 'general' || projectId === '') out = out.filter((b) => !b.projectId);
    else if (projectId) out = out.filter((b) => b.projectId === projectId);
    out.sort((x, y) => y.updatedAt - x.updatedAt);
    return { boards: out.map((b) => this.view(b)) };
  }

  place({ spaceId, projectId } = {}) {
    if (!spaceId) return { spaceId: null, projectId: null };
    const sp = getSpace(spaceId);
    if (!sp || sp.id === OTHER_SPACE) throw new HttpError(400, { error: 'bad_place', message: `Unknown Space ${spaceId}.` });
    return { spaceId: sp.id, projectId: projectId || null };
  }

  title(t) {
    const s = oneLine(t);
    if (s.length > MAX_TITLE) throw new HttpError(413, { error: 'too_large', message: `A board's title is at most ${MAX_TITLE} characters.` });
    return s || 'Untitled board';
  }

  write(b, scene) {
    const dir = this.dir(b.id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (scene) writeJsonAtomic(this.files(b.id).scenePath, scene);
    writeJsonAtomic(path.join(dir, 'meta.json'), b);
    fs.writeFileSync(this.files(b.id).mdPath, this.markdown(b, scene || this.scene(b.id)), { mode: 0o600 });
    this.boards.set(b.id, b);
  }

  markdown(b, scene) {
    const f = this.files(b.id);
    const { lines, links } = outline(scene);
    const out = [`# Board: ${b.title}`, '', `Place: ${this.placeLabel(b)}`, `Changed: ${new Date(b.updatedAt).toISOString()}`];
    out.push(b.imageAt ? `Picture: ${f.imagePath} (drawn ${new Date(b.imageAt).toISOString()})` : 'Picture: not drawn yet (open the board in Real)');
    out.push(`Drawing (Excalidraw JSON): ${f.scenePath}`, '', '## On the board', '', ...(lines.length ? lines : ['(nothing written on it yet)']));
    if (links.length) out.push('', '## Arrows', '', ...links);
    return out.join('\n') + '\n';
  }

  placeLabel(b) {
    if (!b.spaceId) return 'Unsorted';
    const sp = getSpace(b.spaceId);
    const proj = b.projectId ? discoverProjects(sp || { id: b.spaceId, root: null, overrides: {}, ignore: new Set() }).find((p) => p.id === b.projectId)?.title || b.projectId : 'General';
    return `${sp?.title || b.spaceId} › ${proj}`;
  }

  create({ title, spaceId, projectId, scene } = {}) {
    const now = Date.now();
    const b = { id: newId(), title: this.title(title), ...this.place({ spaceId, projectId }), createdAt: now, updatedAt: now, rev: 1, imageAt: null, count: 0 };
    const s = scene ? cleanScene(scene) : emptyScene();
    b.count = live(s.elements).length;
    this.write(b, s);
    const v = this.view(b, true);
    this.emit('board', this.view(b));
    return v;
  }

  // title, place and/or the drawing. The page sends the elements after each change (the pictures go once, by
  // addFiles); rev counts the saves, so a window can tell its own save from another device's.
  update(id, patch = {}) {
    const b = this.require(id);
    const next = { ...b };
    if (typeof patch.title === 'string') next.title = this.title(patch.title);
    if ('spaceId' in patch) Object.assign(next, this.place(patch));
    let scene = null;
    let missing = [];
    if (patch.scene) {
      ({ scene, missing } = withFiles(cleanScene(patch.scene), this.scene(b.id).files || {}));
      next.count = live(scene.elements).length;
    }
    next.updatedAt = Date.now();
    next.rev = (b.rev || 0) + 1;
    this.write(next, scene);
    const v = this.view(next);
    this.emit('board', { ...v, by: patch.by || null, sceneChanged: !!scene });
    return missing.length ? { ...v, missingFiles: missing } : v;
  }

  // Pictures for the drawing, `{fileId: {mimeType, dataURL, created}}`, each sent once by the page. Not a change of
  // the drawing (its elements come with the next save): rev stays and no event goes out.
  addFiles(id, files) {
    const b = this.require(id);
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw new HttpError(400, { error: 'bad_files', message: 'Pictures come as { files: { <id>: { mimeType, dataURL } } }.' });
    const fresh = Object.fromEntries(Object.entries(files).filter(([, f]) => goodFile(f)).map(([fid, f]) => [fid, { ...f, id: fid, created: Number(f.created) || Date.now() }]));
    const scene = this.scene(b.id);
    scene.files = { ...(scene.files || {}), ...fresh };
    writeJsonAtomic(this.files(b.id).scenePath, scene);
    return { ok: true, files: Object.keys(fresh) };
  }

  remove(id) {
    const b = this.require(id);
    fs.rmSync(this.dir(b.id), { recursive: true, force: true });
    this.boards.delete(b.id);
    this.emit('removed', b.id);
    return { ok: true };
  }

  // The page's picture of the board (PNG in the body). Not a change of the drawing: rev stays.
  async setImage(id, req) {
    this.require(id);
    const { imagePath } = this.files(id);
    const tmp = `${imagePath}.${process.pid}.tmp`;
    await writeBody(req, tmp);
    fs.renameSync(tmp, imagePath);
    const b = { ...this.require(id), imageAt: Date.now() };
    this.write(b, null);
    return this.view(b);
  }

  imageFile(id) {
    const b = this.require(id);
    if (!b.imageAt) throw new HttpError(404, { error: 'not_found', message: 'This board has no picture yet.' });
    return this.files(b.id).imagePath;
  }

  // Sticky notes from an agent (`orbit boards add`): placed in a column right of what is on the board, each joined by
  // an arrow from the element labelled `to` when there is one. The open pages get the new drawing over /ws/events.
  add(id, { texts = [], to = null, color = null } = {}) {
    const b = this.require(id);
    const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t || '').trim()).filter(Boolean);
    if (!list.length) throw new HttpError(400, { error: 'empty', message: 'Give the text of at least one sticky note.' });
    if (list.length > MAX_ADD) throw new HttpError(413, { error: 'too_large', message: `At most ${MAX_ADD} sticky notes at once.` });
    const scene = this.scene(b.id);
    const els = live(scene.elements);
    let target = null;
    if (to) {
      const want = oneLine(to).toLowerCase();
      const containerOf = new Map(els.filter((e) => e.type === 'text' && e.containerId).map((e) => [e.containerId, textOf(e).toLowerCase()]));
      target = els.find((e) => e.type !== 'text' && e.type !== 'arrow' && containerOf.get(e.id) === want)
        || els.find((e) => e.type !== 'text' && e.type !== 'arrow' && (containerOf.get(e.id) || '').includes(want))
        || els.find((e) => e.type === 'text' && !e.containerId && textOf(e).toLowerCase().includes(want));
      if (!target) throw new HttpError(404, { error: 'not_found', message: `Nothing on the board says "${to}".` });
    }
    const W = 200;
    const H = 120;
    const right = els.length ? Math.max(...els.map((e) => (e.x || 0) + Math.abs(e.width || 0))) : 0;
    const top = target ? target.y : els.length ? Math.min(...els.map((e) => e.y || 0)) : 0;
    const x0 = Math.round(right + (els.length ? 120 : 0));
    const now = Date.now();
    const base = (over) => ({
      angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid',
      roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: rand(), version: 1, versionNonce: rand(),
      isDeleted: false, boundElements: [], updated: now, link: null, locked: false, ...over,
    });
    const added = [];
    list.forEach((text, i) => {
      const sid = elementId();
      const tid = elementId();
      const y = Math.round(top + i * (H + 24));
      const sticky = base({
        id: sid, type: 'rectangle', x: x0, y, width: W, height: H, strokeColor: 'transparent', backgroundColor: color || '#ffec99',
        roundness: { type: 3 }, boundElements: [{ type: 'text', id: tid }], customData: { real: 'sticky', by: 'agent' },
      });
      const label = base({
        id: tid, type: 'text', x: x0 + 10, y: y + 10, width: W - 20, height: H - 20, text, originalText: text, fontSize: 20, fontFamily: 2,
        textAlign: 'center', verticalAlign: 'middle', containerId: sid, lineHeight: 1.25, autoResize: true, baseline: 18,
      });
      added.push(sticky, label);
      if (target) {
        const aid = elementId();
        const sx = target.x + Math.abs(target.width || 0);
        const sy = target.y + Math.abs(target.height || 0) / 2;
        const ex = x0;
        const ey = y + H / 2;
        added.push(base({
          id: aid, type: 'arrow', x: sx, y: sy, width: ex - sx, height: ey - sy, points: [[0, 0], [ex - sx, ey - sy]],
          startBinding: { elementId: target.id, focus: 0, gap: 6 }, endBinding: { elementId: sid, focus: 0, gap: 6 },
          startArrowhead: null, endArrowhead: 'arrow', lastCommittedPoint: null,
        }));
        sticky.boundElements.push({ type: 'arrow', id: aid });
        target.boundElements = [...(target.boundElements || []), { type: 'arrow', id: aid }];
      }
    });
    scene.elements = [...scene.elements, ...added];
    const v = this.update(b.id, { scene, by: 'agent' });
    return { ...v, added: added.filter((e) => e.customData?.real === 'sticky').map((e) => e.id) };
  }
}
