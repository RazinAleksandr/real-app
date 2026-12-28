#!/usr/bin/env node
// orbit: a thin HTTP client of the Real server (Orbit was its first name), for people and for the chats themselves.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const HOME = os.homedir();
const ORBIT_HOME = process.env.ORBIT_HOME || path.join(HOME, '.config', 'orbit');

function readConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(ORBIT_HOME, 'config.json'), 'utf8')); } catch { return {}; }
}

// The access token, for a headless server, which wants it from loopback too (the Mac ignores it there).
function token() {
  return process.env.ORBIT_TOKEN || readConfig().remote?.token || null;
}

function baseUrl() {
  if (process.env.ORBIT_URL) return process.env.ORBIT_URL.replace(/\/+$/, '');
  let port = Number(process.env.ORBIT_PORT) || 0;
  if (!port) {
    port = readConfig().port || 0;
  }
  return `http://127.0.0.1:${port || 47800}`;
}

const USAGE = `usage:
  orbit agents [--space S] [--all] [--json]
  orbit new --space S [--project P] --name N [--prompt T] [--parent NAME|ID] [--agent claude|codex|antigravity|qwen|kimi|opencode]
  orbit send <name|id> "text" [--space S] [--json]
      send a chat in any Space a message (submitted); a stopped chat is started, a working one queues it
  orbit tail <name|id> [--limit N] [--space S] [--json]
      print the last messages of a chat, oldest first
  orbit spaces [--json]
  orbit notes [--space S] [--project P|general] [--chat NAME|ID] [--all] [--search TEXT] [--json]
      journal notes, newest first; with no place given, those of the current folder's Space and project
      (--chat: those of the chat's project)
  orbit note "text" [--space S] [--project P] [--chat NAME|ID] [--attach FILE]...
      add a journal note; without a place Real places it (Space → project; --chat: the chat's project);
      --attach copies a file into it (repeat for more)
  orbit note --to ID ["text"] [--attach FILE]...
      add text (as its last paragraph) or files to a note (its id from orbit notes --json)
  orbit boards [--space S] [--project P|general] [--all] [--json]
      whiteboards, newest first; with no place given, those of the current folder's Space and project
  orbit board <id|title> [--json]
      a board: the words on it in reading order, its arrows and the path of its picture (PNG)
  orbit sticky <id|title> "text" ["text"…] [--to LABEL]
      add sticky notes to a board, right of its drawing; --to joins each with an arrow from the element saying LABEL
  orbit access [--url https://real.example.com]
      sign a browser in to a Real server: a 6-digit code (10 minutes, one use) and a link with the access token
      (--url, or ORBIT_PUBLIC_URL, is the address people open)
  orbit pair [--json]
      pair Real for iPhone (Add Computer… → Scan, or Paste Link) or a Mac with this Real through the relay: turns the
      relay on and prints a QR code and its link (10 minutes, one use). Real on a Mac does this itself over SSH:
      + → Add Computer… (--json: only the link, for a program)
  orbit serve
      run Real here as a server, in the foreground (ORBIT_HEADLESS=1); its first start prints the pairing QR`;

function die(msg, code = 1) {
  console.error(msg);
  process.exit(code);
}

function parseArgs(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      const value = v !== undefined ? v : ['json', 'all', 'help'].includes(k) ? true : argv[++i];
      // --attach repeats: every file goes in.
      if (k === 'attach') (flags.attach ||= []).push(value);
      else flags[k] = value;
    } else if (a === '-h') flags.help = true;
    else pos.push(a);
  }
  return { flags, pos };
}

async function call(method, p, body) {
  let res;
  try {
    res = await fetch(baseUrl() + p, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token() ? { 'x-orbit-token': token() } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    die(`orbit: cannot reach the Orbit server at ${baseUrl()} (${e.cause?.code || e.message}). Start it with: node ${path.join(path.dirname(path.dirname(fs.realpathSync(process.argv[1]))), 'index.js')}`);
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: text }; }
  if (!res.ok) die(`orbit: ${data.message || data.error || res.status}${data.path ? ` (${data.path})` : ''}`);
  return data;
}

function rel(ms) {
  if (!ms) return '-';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

// The Spaces, for their titles and for --space given by id or title.
let spacesList;
async function spaces() {
  return (spacesList ||= await call('GET', '/api/spaces'));
}
async function spaceOf(q) {
  const list = (await spaces()).filter((s) => !s.virtual);
  const s = list.find((x) => x.id === q) || list.find((x) => x.title.toLowerCase() === String(q).toLowerCase());
  if (!s) die(`orbit: no Space "${q}"; the Spaces: ${list.map((x) => x.title).join(', ') || '(none)'}`);
  return s;
}
// Where a chat is, as the user sees it: "Personal · site".
async function placeOf(a) {
  const s = (await spaces()).find((x) => x.id === a.spaceId);
  const p = a.projectId && s?.projects?.find((x) => x.id === a.projectId);
  return [s?.title || a.spaceId || 'Other', p ? p.title : a.projectId].filter(Boolean).join(' · ');
}

// A chat by name or id in every Space (or in --space): exact name, then id/id8 prefix, then case-insensitive
// substring; ambiguity is an error that lists the matches and where they are.
async function resolveAgent(q, space) {
  const sp = space ? await spaceOf(space) : null;
  const list = (await call('GET', '/api/agents?all=1')).filter((a) => !sp || a.spaceId === sp.id);
  const ql = q.toLowerCase();
  const tiers = [
    list.filter((a) => a.name === q),
    /^[0-9a-f-]{4,}$/i.test(q) ? list.filter((a) => a.id.toLowerCase().startsWith(ql) || String(a.short || '').toLowerCase() === ql || String(a.short || '').toLowerCase().startsWith(ql)) : [],
    list.filter((a) => a.name.toLowerCase().includes(ql)),
  ];
  for (const t of tiers) {
    if (t.length === 1) return t[0];
    if (t.length > 1) {
      const live = t.filter((a) => !a.archived);
      if (live.length === 1) return live[0];
      const rows = await Promise.all(t.slice(0, 15).map(async (a) => `  ${a.short}  ${a.name}  (${await placeOf(a)}, ${a.status}${a.archived ? ', archived' : ''})`));
      die(`orbit: "${q}" matches ${t.length} chats${sp ? ` in ${sp.title}` : ''}; give its id, or --space:\n${rows.join('\n')}`);
    }
  }
  die(`orbit: no chat matches "${q}"${sp ? ` in ${sp.title}` : ''} (orbit agents --all lists them)`);
}

function oneLine(s, max = 140) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

function pad(s, n) {
  s = String(s ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { flags, pos } = parseArgs(rest);
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h' || flags.help) return console.log(USAGE);

  if (cmd === 'agents') {
    const qs = new URLSearchParams();
    if (flags.space) qs.set('space', flags.space);
    if (flags.all) qs.set('all', '1');
    const list = await call('GET', `/api/agents?${qs}`);
    if (flags.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('(no agents)');
    for (const a of list) {
      const flagsTxt = [a.agentKind !== 'claude' ? a.agentKind : '', a.pinned ? 'pinned' : '', a.archived ? 'archived' : ''].filter(Boolean).join(',');
      console.log(`${pad(a.status, 14)} ${pad(a.name, 36)} ${pad(`${a.spaceId}/${a.projectId || '-'}`, 30)} ${pad(rel(a.lastActive), 5)} ${a.short} ${flagsTxt}`);
    }
    return;
  }

  if (cmd === 'new') {
    if (!flags.space || !flags.name) die(`orbit new: --space and --name are required\n${USAGE}`);
    const parent = flags.parent || process.env.ORBIT_AGENT_ID || undefined;
    // Inside a Claude session the caller is known; the server uses it as the parent when it is an agent it lists.
    const from = process.env.CLAUDE_CODE_SESSION_ID || undefined;
    const a = await call('POST', '/api/agents', {
      spaceId: flags.space,
      projectId: flags.project || null,
      name: flags.name,
      prompt: flags.prompt,
      parent,
      from,
      agentKind: flags.agent || undefined,
    });
    if (flags.json) return console.log(JSON.stringify(a, null, 2));
    return console.log(`created ${a.name} (${a.short}) in ${a.spaceId}/${a.projectId || '-'}, status ${a.status}`);
  }

  if (cmd === 'send') {
    const [who, ...words] = pos;
    const text = words.join(' ');
    if (!who || !text) die('usage: orbit send <name|id> "text" [--space S]');
    const a = await resolveAgent(who, flags.space);
    const from = process.env.ORBIT_AGENT_ID || process.env.CLAUDE_CODE_SESSION_ID || undefined;
    // The composer's path: a stopped chat is started (via "resume"), a working one queues it as typed input does.
    const r = await call('POST', `/api/agents/${a.id}/send`, { text, submit: true, from });
    if (flags.json) return console.log(JSON.stringify({ ...r, agent: { id: a.id, name: a.name, spaceId: a.spaceId, projectId: a.projectId, status: a.status } }, null, 2));
    const how = r.via === 'resume' ? 'it was stopped, now running'
      : r.via === 'vscode' ? 'typed into its terminal in VS Code'
        : a.status === 'working' ? 'it is working, so the message waits in its queue until it can take it'
          : a.status === 'needs_input' ? 'it was waiting for input (a question or a permission), and the text went there'
            : '';
    return console.log(`Sent to «${a.name}» (${await placeOf(a)})${how ? `; ${how}` : ''}.`);
  }

  if (cmd === 'tail') {
    if (!pos[0]) die('usage: orbit tail <name|id> [--limit N] [--space S] [--json]');
    const a = await resolveAgent(pos[0], flags.space);
    const limit = Math.max(1, Math.min(500, Number(flags.limit) || 20));
    const page = await call('GET', `/api/agents/${encodeURIComponent(a.id)}/messages?limit=${limit}`);
    const messages = Array.isArray(page.messages) ? page.messages : [];
    if (flags.json) return console.log(JSON.stringify(messages, null, 2));
    if (!messages.length) return console.log('(no messages)');
    const label = { user: 'you', assistant: 'assistant', tool: 'tool', question: 'question' };
    for (const m of messages) {
      const head = `[${label[m.role] || m.role || 'message'}]`;
      if (m.role === 'tool' && m.tool) {
        const detail = [m.tool.title, m.tool.output].filter(Boolean).join(' — ');
        console.log(detail ? `${head} ${m.tool.name || 'tool'}: ${detail}` : `${head} ${m.tool.name || 'tool'}`);
      } else if (m.role === 'question' && m.question) {
        const opts = (m.question.options || []).map((o) => o.label).filter(Boolean).join(', ');
        const ans = m.question.answer ? ` (answer: ${m.question.answer})` : '';
        console.log(`${head} ${oneLine(m.question.text)}${opts ? ` [${opts}]` : ''}${ans}`);
      } else {
        console.log(`${head} ${m.text || ''}`);
      }
    }
    return;
  }

  if (cmd === 'spaces') {
    const spaces = await call('GET', '/api/spaces');
    if (flags.json) return console.log(JSON.stringify(spaces, null, 2));
    for (const s of spaces) {
      if (s.virtual) continue;
      console.log(`${s.id}  ${s.title}  ${s.root}`);
      for (const p of s.projects) console.log(`  ${pad(p.id, 32)} ${pad(`${p.agentCount} agents`, 10)} ${p.lastActive ? rel(p.lastActive) : ''}`);
    }
    return;
  }

  if (cmd === 'notes') {
    const qs = new URLSearchParams();
    if (flags.chat) qs.set('chat', (await resolveAgent(flags.chat)).id);
    if (flags.space) qs.set('space', flags.space);
    if (flags.project) qs.set('project', flags.project === 'general' ? '' : flags.project);
    if (flags.search) qs.set('q', flags.search);
    if (!flags.all && !flags.space && !flags.chat) qs.set('cwd', process.cwd());
    const { notes, total } = await call('GET', `/api/notes?${qs}`);
    if (flags.json) return console.log(JSON.stringify(notes, null, 2));
    if (!notes.length) return console.log(flags.all || flags.space || flags.chat ? '(no notes)' : '(no notes here; --all for every note)');
    for (const n of notes) {
      const place = n.spaceId ? `${n.spaceId} › ${n.projectId || 'General'}` : 'Unsorted';
      console.log(`── ${new Date(n.createdAt).toLocaleString()} · ${place} · ${n.id}`);
      if (n.title) console.log(n.title);
      console.log(n.text.trim() || (n.title ? '' : '(no text)'));
      for (const f of n.attachments) console.log(`  ${f.kind}: ${f.path}`);
      console.log('');
    }
    if (total > notes.length) console.log(`(${total - notes.length} more)`);
    return;
  }

  if (cmd === 'boards') {
    const qs = new URLSearchParams();
    if (flags.space) qs.set('space', flags.space);
    if (flags.project) qs.set('project', flags.project === 'general' ? '' : flags.project);
    if (!flags.all && !flags.space) qs.set('cwd', process.cwd());
    const { boards } = await call('GET', `/api/boards?${qs}`);
    if (flags.json) return console.log(JSON.stringify(boards, null, 2));
    if (!boards.length) return console.log(flags.all || flags.space ? '(no boards)' : '(no boards here; --all for every board)');
    for (const b of boards) {
      const place = b.spaceId ? `${b.spaceId} › ${b.projectId || 'General'}` : 'Unsorted';
      console.log(`${b.id}  ${b.title}  · ${place} · ${b.count} element${b.count === 1 ? '' : 's'} · ${rel(b.updatedAt)}`);
    }
    return;
  }

  if (cmd === 'board') {
    if (!pos[0]) die('usage: orbit board <id|title> [--json]');
    const b = await call('GET', `/api/boards/${encodeURIComponent(pos.join(' '))}`);
    if (flags.json) return console.log(JSON.stringify(b.scene, null, 2));
    try {
      return process.stdout.write(fs.readFileSync(b.mdPath, 'utf8'));
    } catch {
      return console.log(`# Board: ${b.title}\n\nDrawing: ${b.scenePath}`);
    }
  }

  if (cmd === 'sticky') {
    const [ref, ...texts] = pos;
    if (!ref || !texts.length) die('usage: orbit sticky <id|title> "text" ["text"…] [--to LABEL]');
    const b = await call('POST', `/api/boards/${encodeURIComponent(ref)}/notes`, { texts, to: flags.to });
    if (flags.json) return console.log(JSON.stringify(b, null, 2));
    return console.log(`added ${b.added.length} sticky note${b.added.length === 1 ? '' : 's'} to "${b.title}"`);
  }

  if (cmd === 'access') {
    const info = await call('GET', '/api/remote');
    if (!info.enabled || !info.token) die('orbit: remote access is off. A server runs with ORBIT_HEADLESS=1; on a Mac turn it on in Remote.');
    const base = (flags.url || process.env.ORBIT_PUBLIC_URL || baseUrl()).replace(/\/+$/, '');
    console.log(`Code: ${info.pair.code}  (type it on the sign-in page; valid 10 minutes, once)`);
    console.log(`Link: ${base}/#token=${info.token}`);
    console.log('The link holds the access token: open it only in your own browser, never share it.');
    return;
  }

  if (cmd === 'pair') {
    let info = await call('GET', '/api/relay');
    if (!info.enabled) info = await call('POST', '/api/relay', { enabled: true });
    if (!info.url) die('orbit: no relay is set for this Real (ORBIT_RELAY_URL).');
    info = await call('POST', '/api/relay/pair');
    if (!info.pair?.link) die('orbit: no pairing code: run this on the machine Real runs on (on a Mac: + → Connect iPhone…).');
    // --json: for Real on another computer, which runs this over SSH (Connect a Server…) and reads the link
    if (flags.json) return console.log(JSON.stringify({ link: info.pair.link, expiresAt: info.pair.expiresAt || null, relay: info.status }));
    const { pairingText } = await import('../lib/pair-text.js');
    return console.log(await pairingText(info.pair.link, { status: info.status, error: info.error }));
  }

  // Real as a server in this terminal (docs/self-hosting.md); a service manager runs index.js the same way.
  if (cmd === 'serve') {
    const index = path.join(path.dirname(path.dirname(fs.realpathSync(process.argv[1]))), 'index.js');
    const child = spawn(process.execPath, [index], { stdio: 'inherit', env: { ORBIT_HEADLESS: '1', ...process.env } });
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
    child.on('exit', (code) => process.exit(code ?? 0));
    return;
  }

  if (cmd === 'note') {
    const text = pos.join(' ').trim();
    const files = (flags.attach || []).filter((f) => typeof f === 'string').map((f) => path.resolve(f));
    if (flags.to ? !files.length && !text : !text) die('usage: orbit note "text" [--space S] [--project P] [--chat NAME|ID] [--attach FILE]...\n       orbit note --to ID ["text"] [--attach FILE]...');
    for (const f of files) if (!fs.existsSync(f) || !fs.statSync(f).isFile()) die(`orbit: no such file: ${f}`);
    const agentId = flags.chat ? (await resolveAgent(flags.chat)).id : undefined;
    let n = flags.to ? await call('GET', `/api/notes/${encodeURIComponent(flags.to)}`) : await call('POST', '/api/notes', { text, spaceId: flags.space, projectId: flags.project, agentId });
    if (flags.to && text) n = await call('PATCH', `/api/notes/${encodeURIComponent(n.id)}`, { text: [n.text.trimEnd(), text].filter(Boolean).join('\n\n') });
    // The files are copied by the server, from this Mac (the note keeps its own copy).
    for (const f of files) n = await call('POST', `/api/notes/${encodeURIComponent(n.id)}/files/import`, { path: f });
    if (flags.json) return console.log(JSON.stringify(n, null, 2));
    const with_ = files.length ? ` with ${files.length} ${files.length === 1 ? 'file' : 'files'}` : '';
    if (flags.to) return console.log(`added ${[text && 'text', files.length && `${files.length} ${files.length === 1 ? 'file' : 'files'}`].filter(Boolean).join(' and ')} to ${n.id}`);
    return console.log(n.placing ? `noted (${n.id})${with_}; Real is placing it` : `noted (${n.id})${with_} in ${n.spaceId ? `${n.spaceId}/${n.projectId || 'General'}` : 'Unsorted'}`);
  }

  die(`orbit: unknown command ${cmd}\n${USAGE}`);
}

main();
