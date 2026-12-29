// What each API route touches, so that a chat of another Space does not reach a closed one (lib/closed-spaces.js). A
// route that is not here is refused to such a chat, and test/closed-spaces.mjs fails until it is: decide when you add it.
//
//   open      nothing of a Space in it (ids and paths in its query and body are checked for every route)
//   filtered  the route itself leaves out what the caller does not see
//   person    for the person only while a Space is closed: it is about every Space at once, and agents do not need it
//   agent, space, note, board   the id in its path says whose it is
import { HttpError } from './util.js';
import { getSpace, locate } from './spaces.js';
import { closedError } from './closed-spaces.js';

export const ROUTES = [
  ['GET', /^\/api\/health$/, 'open'],
  ['POST', /^\/api\/pair$/, 'open'],
  ['POST', /^\/api\/uploads$/, 'open'],
  ['GET', /^\/api\/about$/, 'open'],
  ['GET POST', /^\/api\/star$/, 'open'],
  ['GET', /^\/api\/usage$/, 'person'],
  ['POST', /^\/api\/feedback$/, 'person'],
  ['POST', /^\/api\/codex\/update$/, 'person'],
  // whole chats out of Real and into it, and the people who see them
  ['GET', /^\/api\/shares\/(destination|turns)$/, 'person'],
  ['POST', /^\/api\/shares\/(publish|open-link|prepare|export|inspect|import)$/, 'person'],
  ['GET POST DELETE', /^\/api\/people(\/[^/]+)?$/, 'person'],
  ['GET POST DELETE', /^\/api\/agents\/([^/]+)\/share(\/[^/]+)?$/, 'person'],
  ['GET', /^\/api\/(shared|chat-shares)$/, 'person'],
  ['GET POST PATCH', /^\/api\/shared\/([^/]+)(\/(messages|leave))?$/, 'person'],
  ['GET PUT', /^\/api\/share-policy\/([^/]+)$/, 'person'],
  // the archive and Tidy Up list and change the chats of every Space
  ['GET', /^\/api\/archive$/, 'person'],
  ['POST', /^\/api\/archive\/(restore|delete)$/, 'person'],
  ['GET PUT', /^\/api\/tidy$/, 'person'],
  ['PUT', /^\/api\/tidy\/held$/, 'person'],
  ['POST', /^\/api\/tidy\/(snooze|archive|undo)$/, 'person'],
  ['GET', /^\/api\/spaces$/, 'filtered'],
  ['POST', /^\/api\/spaces$/, 'open'],
  ['PATCH DELETE', /^\/api\/spaces\/([^/]+)$/, 'space'],
  ['POST', /^\/api\/spaces\/([^/]+)\/projects$/, 'space'],
  ['POST', /^\/api\/spaces\/([^/]+)\/windows\/(open|close|save|focus|autosave|edit)$/, 'space'],
  ['POST', /^\/api\/spaces\/([^/]+)\/windows\/window\/(show|close)$/, 'space'],
  ['PUT', /^\/api\/spaces\/([^/]+)\/account$/, 'space'],
  ['GET POST', /^\/api\/machines$/, 'open'],
  ['GET POST PATCH DELETE', /^\/api\/machines\/([^/]+)$/, 'open'],
  ['GET', /^\/api\/m\/([^/]+)\/files$/, 'person'],
  ['GET', /^\/api\/(folder|dirs|files)$/, 'open'],
  ['POST', /^\/api\/files\/vscode$/, 'open'],
  ['GET POST', /^\/api\/agents$/, 'filtered'],
  ['POST', /^\/api\/agents\/search$/, 'filtered'],
  ['GET PATCH', /^\/api\/agents\/([^/]+)$/, 'agent'],
  ['GET', /^\/api\/agents\/([^/]+)\/(commands|messages)$/, 'agent'],
  ['POST', /^\/api\/agents\/([^/]+)\/(paths|branch|resume|stop|send|vscode|take-over|seen)$/, 'agent'],
  ['GET', /^\/api\/graph$/, 'filtered'],
  ['GET POST', /^\/api\/notes$/, 'filtered'],
  ['GET PATCH DELETE', /^\/api\/notes\/([^/]+)$/, 'note'],
  ['GET POST', /^\/api\/notes\/([^/]+)\/work$/, 'note'],
  ['POST DELETE', /^\/api\/notes\/([^/]+)\/voice$/, 'note'],
  ['POST', /^\/api\/notes\/([^/]+)\/(for-chat|suggested-files|place|files|files\/import)$/, 'note'],
  ['POST', /^\/api\/notes\/([^/]+)\/file-requests\/([^/]+)$/, 'note'],
  ['GET DELETE', /^\/api\/notes\/([^/]+)\/files\/([^/]+)$/, 'note'],
  ['GET POST', /^\/api\/boards$/, 'filtered'],
  ['GET PATCH DELETE', /^\/api\/boards\/([^/]+)$/, 'board'],
  ['GET PUT', /^\/api\/boards\/([^/]+)\/image$/, 'board'],
  ['POST', /^\/api\/boards\/([^/]+)\/(files|notes)$/, 'board'],
  ['GET PUT POST', /^\/api\/proactive(\/.*)?$/, 'person'],
  ['POST', /^\/api\/route(\/feedback)?$/, 'person'],
  ['GET PUT', /^\/api\/permissions$/, 'open'],
  ['GET', /^\/api\/accounts$/, 'person'],
  ['POST', /^\/api\/accounts\/provider$/, 'open'],
  ['POST', /^\/api\/accounts\/([^/]+)\/login$/, 'open'],
  ['POST', /^\/api\/accounts\/login-changes\/([^/]+)\/keep$/, 'open'],
  ['GET DELETE', /^\/api\/logins\/([^/]+)$/, 'open'],
  ['POST', /^\/api\/logins\/([^/]+)\/code$/, 'open'],
  // the token and the pairing link make whoever has them a person
  ['GET POST', /^\/api\/remote$/, 'person'],
  ['GET POST', /^\/api\/relay$/, 'person'],
  ['POST', /^\/api\/relay\/pair$/, 'person'],
  ['DELETE', /^\/api\/relay\/devices\/([^/]+)$/, 'open'],
  ['GET', /^\/api\/push$/, 'open'],
  ['POST', /^\/api\/push\/(subscribe|unsubscribe|test)$/, 'open'],
  ['POST DELETE', /^\/api\/push\/apns$/, 'open'],
  ['POST', /^\/api\/trust$/, 'open'],
  ['GET', /^\/ws\/term$/, 'filtered'],
  ['GET', /^\/ws\/events$/, 'person'],
];

export function routeOf(method, path) {
  const m = method === 'HEAD' ? 'GET' : method;
  for (const [methods, re, touches] of ROUTES) {
    const hit = methods.split(' ').includes(m) && re.exec(path);
    if (hit) return { touches, id: hit[1] };
  }
  return null;
}

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// Checks one request of an agent against its view (ClosedSpaces.view). Throws closedError() or lets it through.
export class Gate {
  constructor({ registry, journal, boards, machines }) {
    Object.assign(this, { registry, journal, boards, machines });
  }

  chat(id) {
    return this.registry.get(id) || this.machines.agents().find((a) => a.id === id) || null;
  }

  request(view, method, url) {
    const r = routeOf(method, url.pathname.replace(/\/+$/, ''));
    if (!r) throw closedError();
    if (r.touches === 'person') throw new HttpError(403, { error: 'person_only', message: 'A Space is closed to chats of other Spaces, so this is only for the person using Real.' });
    if (r.id && ['agent', 'space', 'note', 'board'].includes(r.touches)) this[r.touches](view, decode(r.id));
    const q = url.searchParams;
    if (q.get('space')) this.space(view, q.get('space'));
    for (const k of ['chat', 'agent']) if (q.get(k)) this.agent(view, q.get(k));
    if (q.get('machine')) this.machine(q.get('machine'));
    else for (const k of ['cwd', 'path']) if (q.get(k)) this.path(view, q.get(k));
  }

  // The body, after it is read: the same for every route. A parent is given by name, so only the chats it sees count.
  body(view, b) {
    if (!b || typeof b !== 'object') return;
    if (typeof b.id === 'string') this.note(view, b.id); // a note made again under its id is given back
    if (b.from && view.agentId) b.from = view.agentId;
    for (const x of [b, b.context, b.source]) {
      if (!x || typeof x !== 'object') continue;
      for (const k of ['spaceId', 'within']) if (typeof x[k] === 'string' && x[k]) this.space(view, x[k]);
      for (const k of ['agentId', 'from', 'chosenId']) if (typeof x[k] === 'string' && x[k]) this.agent(view, x[k]);
    }
    if (typeof b.parent === 'string' && b.parent) {
      const { agent } = this.registry.resolve(b.parent, view.thing);
      if (!agent) throw new HttpError(400, { error: 'bad_parent', message: `parent ${b.parent} is not found or is ambiguous` });
      b.parent = agent.id;
    }
    if (b.machine) this.machine(String(b.machine));
    else for (const k of ['path', 'root', 'checkout']) if (typeof b[k] === 'string' && b[k]) this.path(view, b[k]);
  }

  // A chat moved into a closed Space or out of it: the person's to do.
  move(view, a, spaceId) {
    const to = !spaceId || spaceId === 'auto' ? locate(a.cwd).spaceId : getSpace(spaceId)?.id;
    if (view.spaces.keyOf({ spaceId: to, cwd: a.cwd }) !== view.spaces.keyOf(a)) throw closedError();
  }

  agent(view, id) {
    const a = this.chat(id);
    if (a) return this.thing(view, a);
    // an older chat of another computer, not in its list here: unknown, so no if that computer has a closed Space
    const r = this.machines.route(id);
    if (r) this.machine(r.machine.m);
  }

  // Folders and chats of another computer that cannot be told from here: no, if it has a closed Space.
  machine(m) {
    if (this.machines.spaces().some((s) => s.closed && s.machine === m)) throw closedError();
  }

  space(view, id) {
    if (!view.space(getSpace(id)?.id || id)) throw closedError();
  }

  note(view, id) {
    this.thing(view, this.journal.notes.get(id));
  }

  board(view, id) {
    this.thing(view, this.boards.boards.get(id) || this.boards.find(id, view.thing));
  }

  path(view, p) {
    if (!view.path(p)) throw closedError();
  }

  thing(view, x) {
    if (x && !view.thing(x)) throw closedError();
  }
}
