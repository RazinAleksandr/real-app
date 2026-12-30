#!/usr/bin/env node
// A stand-in `claude` for scripts/e2e.mjs --serve: it starts, resumes, branches, stops and shows chats as Claude Code
// does, asks to trust a folder, and answers every message with "Heard: …". After "Ask me" it works 4 seconds, then waits for
// an answer. Its chats live in the folder it is copied to.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const HOME = path.dirname(fs.realpathSync(process.argv[1]));
const LIST = path.join(HOME, 'sessions.json');
const TRUST = path.join(HOME, '.claude.json');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const write = (f, v) => { fs.writeFileSync(f + '.new', JSON.stringify(v)); fs.renameSync(f + '.new', f); };
const transcript = (cwd, id) => path.join(HOME, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl');
const say = (cwd, id, type, content) => {
  const f = transcript(cwd, id);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify({ type, uuid: randomUUID(), cwd, sessionId: id, timestamp: new Date().toISOString(), message: { role: type, content } }) + '\n');
};
const turn = (cwd, id, text) => { say(cwd, id, 'user', text); say(cwd, id, 'assistant', [{ type: 'text', text: 'Heard: ' + text }]); };
// Real asks for the list again when a job's file changes
const JOB = path.join(HOME, '.claude', 'jobs', 'list', 'state.json');
const update = (f) => { write(LIST, f(read(LIST, []))); fs.mkdirSync(path.dirname(JOB), { recursive: true }); write(JOB, { at: Date.now() }); };

const args = process.argv.slice(2);
const value = (...names) => { const i = args.findIndex((a) => names.includes(a)); return i < 0 ? null : args[i + 1]; };
const cwd = process.cwd();

if (args[0] === 'agents') console.log(JSON.stringify(read(LIST, []).map((s) => ({ kind: 'background', status: 'idle', ...s, pid: process.ppid }))));
else if (args[0] === 'stop' || args[0] === 'rm') update((l) => l.filter((s) => s.id !== args[1]));
else if (args[0] === 'attach') attach(read(LIST, []).find((s) => s.id === args[1]));
else if (args.includes('--bg')) {
  if (!read(TRUST, {}).projects?.[cwd]?.hasTrustDialogAccepted) { console.error(`Error: Workspace not trusted: ${cwd}`); process.exit(1); }
  const from = value('--resume');
  const id = from && !args.includes('--fork-session') ? from : randomUUID();
  // Real gives the options and their values first; what is left is the message
  const last = args.at(-1);
  const prompt = !from && args.length > 1 && !last.startsWith('--') && !['-n', '--name', '--append-system-prompt-file', '--permission-mode', '--add-dir', '--settings'].includes(args.at(-2)) ? last : '';
  const name = value('-n', '--name') || (from ? read(LIST, []).find((s) => s.sessionId === from)?.name : null) || id.slice(0, 8);
  if (from && id !== from) fs.copyFileSync(transcript(cwd, from), (fs.mkdirSync(path.dirname(transcript(cwd, id)), { recursive: true }), transcript(cwd, id)));
  if (prompt) turn(cwd, id, prompt);
  update((l) => [...l.filter((s) => s.sessionId !== id), { sessionId: id, id: id.slice(0, 8), cwd, name, startedAt: Date.now() }]);
  console.log(`backgrounded · ${id.slice(0, 8)}`);
} else if (!args.length && process.stdin.isTTY) trust();
else process.exit(1);

function trust() {
  let yes = false;
  const draw = () => process.stdout.write(`\x1b[2J\x1b[HTrust this folder?\r\n\r\n${cwd}\r\n\r\n${yes ? ' ' : '❯'} No, exit\r\n${yes ? '❯' : ' '} Yes, I trust this folder\r\n`);
  draw();
  process.stdin.setRawMode(true);
  process.stdin.on('data', (d) => {
    const s = String(d);
    if (s === '\x1b[B') yes = true;
    if (s === '\x1b[A') yes = false;
    if (s === '\x03') process.exit(0);
    if (s === '\r') {
      if (!yes) process.exit(1);
      const c = read(TRUST, {});
      write(TRUST, { ...c, projects: { ...c.projects, [cwd]: { hasTrustDialogAccepted: true } } });
      process.stdout.write('\x1b[2J\x1b[H? for shortcuts\r\n');
      return;
    }
    draw();
  });
}

// A full-screen program with a message field; the mouse wheel scrolls its text.
function attach(session) {
  if (!session) process.exit(1);
  const out = [];
  const show = (type, text) => out.push(...(type === 'user' ? [`\x1b[90m> ${text}\x1b[0m`] : text.split('\n').map((l, i) => (i ? '  ' : '\x1b[1m⏺\x1b[0m ') + l)), '');
  try {
    for (const l of fs.readFileSync(transcript(session.cwd, session.sessionId), 'utf8').trim().split('\n')) {
      const { type, message } = JSON.parse(l);
      show(type, typeof message.content === 'string' ? message.content : message.content.map((c) => c.text).join('\n'));
    }
  } catch {}
  if (session.name === 'e2e-term') { for (let i = 1; i <= 60; i++) out.push(`\x1b[32m⏺\x1b[0m \x1b[1mRead\x1b[0m(src/page-${i}.ts)`); out.push('', 'https://real-agents.dev is the site.', ''); }
  let draft = '', up = 0;
  const draw = () => {
    const [w, h] = [process.stdout.columns, process.stdout.rows - 4];
    up = Math.max(0, Math.min(up, out.length - h));
    const rows = out.slice(Math.max(0, out.length - h - up), out.length - up);
    while (rows.length < h) rows.push('');
    process.stdout.write('\x1b[H' + rows.map((r) => r + '\x1b[K').join('\r\n') + '\r\n\x1b[90m' + '─'.repeat(w) + '\x1b[0m\r\n❯ ' + draft.replace(/\n/g, ' ').slice(-(w - 4)) + '\x1b[K\x1b7\r\n\x1b[90m' + '─'.repeat(w) + '\r\n  ? for shortcuts  ' + process.stdout.columns + 'x' + process.stdout.rows + '\x1b[0m\x1b[K\x1b8');
  };
  process.stdout.write('\x1b[?1049h\x1b[?1000h\x1b[?1006h');
  draw();
  process.on('SIGWINCH', () => { process.stdout.write('\x1b[2J'); draw(); });
  process.on('SIGHUP', () => process.exit(0));
  process.stdin.setRawMode(true);
  let images = 0;
  process.stdin.on('data', (d) => {
    const s = String(d).replace(/\x1b\[<(\d+);\d+;\d+[Mm]/g, (_, b) => { if (b === '64') up += 3; if (b === '65') up -= 3; return ''; })
      // a pasted picture's path becomes [Image #n], as in Claude Code
      .replace(/\x1b\[200~([\s\S]*?)\x1b\[201~/g, (_, t) => (/^\S+\.(png|jpe?g)$/i.test(t) ? `[Image #${++images}]` : t));
    for (const c of s.startsWith('\x1b') ? '' : s) {
      if (c === '\x7f') draft = draft.slice(0, -1);
      else if (c !== '\r') draft += c;
      else if (draft.trim()) {
        const text = draft.trim();
        draft = ''; up = 0;
        const status = (v) => update((l) => l.map((x) => (x.sessionId === session.sessionId ? { ...x, status: v } : x)));
        if (/^ask me/i.test(text)) { status('busy'); setTimeout(status, 4000, 'waiting'); } else status('idle');
        turn(session.cwd, session.sessionId, text);
        show('user', text); show('assistant', 'Heard: ' + text);
      }
    }
    draw();
  });
  setInterval(() => {}, 1000);
}
