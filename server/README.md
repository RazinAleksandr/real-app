# Orbit server

A small Node daemon that lists and drives Claude Code, Codex and Antigravity sessions organised as
Space → Project → Agent. The contract with the UI is [`../SPEC.md`](../SPEC.md).

Plain Node ESM, no build step. Dependencies: `ws`, `node-pty`, `qrcode`.

## Run

```sh
cd server
npm install          # postinstall fixes node-pty's spawn-helper permissions
node index.js        # http://127.0.0.1:47800 (port from ~/.config/orbit/config.json)
```

The server serves `../web/dist` (SPA fallback to `index.html`) or a placeholder page when the UI is not built.

CLI (the server writes it as `~/.config/orbit/bin/orbit` at start, with its own Node and port, and puts that folder on
the PATH of what it starts; from source you can also link it as `~/.local/bin/orbit`):

```sh
orbit agents [--space S] [--all] [--json]
orbit new --space S [--project P] --name N [--prompt T] [--parent NAME|ID] [--agent claude|codex|antigravity|qwen|kimi|opencode]
orbit send <name|id> "text" [--space S]   # types and submits, in any Space; starts a stopped chat first
orbit tail <name|id> [--limit N] [--space S] [--json]  # last messages of a chat, oldest first
orbit spaces [--json]
orbit notes [--space S] [--project P|general] [--chat NAME|ID] [--all] [--search T] [--json]   # Journal notes here
orbit note "text" [--space S] [--project P] [--chat NAME|ID] [--attach FILE]...                 # a new note (Auto), with files
orbit note --to ID ["text"] [--attach FILE]...                                                   # text or files into a note
orbit boards [--space S] [--project P|general] [--all] [--json]                                 # boards here
orbit board <id|title> [--json]                                                                 # its words, arrows, picture
orbit sticky <id|title> "text" ["text"…] [--to LABEL]                                           # sticky notes onto it
```

Inside a Claude session `orbit send`/`orbit new` pass `CLAUDE_CODE_SESSION_ID` as the sender, so the graph shows who
delegated to whom. Names resolve in every Space (`--space` by id or title narrows it, for `send` and `tail`) as: exact
name, then id/id8 prefix, then case-insensitive substring; ambiguity is an error that lists the matches with their Space ·
project and status. `send` says what happened: `Sent to «X» (Personal · site); it was stopped, now running.`
`--parent` (or `$ORBIT_AGENT_ID`) accepts a name or an id and is stored as the parent's sessionId.

## Files

| Path | What |
|---|---|
| `~/.config/contexts/contexts.json` | Spaces (shared with `ctx`). Read only. |
| `~/.config/orbit/config.json` | `{port, permissions, claudeArgs, codexArgs, activeDays, remote:{enabled, token}}`, all optional |
| `~/.config/orbit/state.json` | per-agent flags (`pinned`, `archived`, `parent`), router examples |
| `~/.config/orbit/cache/transcripts.json` | transcript scan cache (path + mtime + size) |
| `~/.config/orbit/router/` | cwd of the router's `claude -p` calls |

Env overrides (for tests): `ORBIT_HOME`, `ORBIT_CONTEXTS_FILE`, `ORBIT_PORT`, `ORBIT_NO_OSNOTIFY=1`; CLI: `ORBIT_URL`.

## Projects of Space-root chats

Each agent has `projectId` (logical project), `runsIn` (`project` when its cwd is inside the project folder, `root`
otherwise) and `projectSource`:
- `manual`: set with PATCH, or created with `runIn:"root"`.
- `folder`: the chat runs in the project folder.
- `inferred`: the chat name mentions exactly one project, or the transcript mostly references
  `<space root>/<project>/` paths (at least 10 references, at least 2× the next project).
- `null`: no project, shown under General.

The counts are read incrementally and cached in `~/.config/orbit/cache/topics.json`.

## API

All JSON. Loopback requests need no token (but their `Host` must be local, and a browser `Origin` must be local
or same-origin). Other requests need the token: header `x-orbit-token`, `?token=` (also sets cookie
`orbit_token`), or that cookie. Static UI files are served without a token; `/api/*` and `/ws/*` need it.

| Method | Path | Body / query | Result |
|---|---|---|---|
| GET | `/api/health` | | `{ok, version, scanMs, authed}` (no auth needed) |
| GET | `/api/spaces` | | `Space[]` (+ a last virtual `{id:"other", virtual:true}`) |
| GET | `/api/accounts` | | Sign-in state for Claude Code, Codex and the shared Google account if `agy` is installed |
| POST | `/api/accounts/:id/login` | `{}` | Starts a browser sign-in. Use `antigravity` for the computer's Google account |
| GET | `/api/usage` | `?refresh=1` | Limits by account, including model group quotas from `agy usage --json` |
| GET | `/api/agents` | `?space=&all=1` | `Agent[]`, most recent first; archived ones included with `archived:true` |
| GET | `/api/agents/:id` | | `Agent` (id = sessionId or unique prefix) |
| GET | `/api/graph` | `?space=` | `{nodes, edges}`; Space `other` only with `?space=other` |
| POST | `/api/agents` | `{spaceId, projectId\|null, agentKind?: "claude"\|"codex"\|"antigravity"\|"qwen"\|"kimi", runIn?: "root"\|"project", name, prompt?, parent?}` | `Agent`; `runIn:"root"` runs in the Space root but belongs to the project |
| POST | `/api/agents/:id/resume` | | `Agent` |
| POST | `/api/agents/:id/stop` | | `{ok, output}` |
| POST | `/api/agents/:id/send` | `{text, submit, from?}` | `{ok}`; `from` (sender sessionId) adds a `delegates` edge |
| POST | `/api/agents/:id/vscode` | | `{ok, output}`: shows the agent in a terminal of its Space's VS Code window (`ctx attach`) |
| PATCH | `/api/agents/:id` | `{pinned?, archived?, parent?, projectId?}` | `Agent`; `projectId`: id, `null` (General) or `"auto"` |
| POST | `/api/route` | `{text, spaceId?, agentId?}` | `{target, alternatives, confidence, reason}` |
| POST | `/api/route/feedback` | `{text, chosenId}` | `{ok}` |
| POST | `/api/spaces/:id/windows/:action` | `open`/`close`/`save` | `{ok, output}` (runs `ctx <action> <id>`) |
| GET/POST | `/api/remote` | `{enabled}` | `{enabled, urls, token, qrSvg}` |
| POST | `/api/trust` | `{path}` | `{ok, alreadyTrusted, message?}` (`message`: what to do when `ok` is false): accepts Claude Code's workspace trust prompt for that folder |

Errors are `{error, message, ...}` with a 4xx/5xx status. Notable ones:

- `409 {error:"untrusted", path, message}` from create/resume when Claude Code has not trusted the folder's git
  repository yet. Ask the user, then `POST /api/trust {path}` (never called automatically: it runs interactive
  `claude` in a PTY in that folder, picks "Yes, I trust this folder", and exits; the folder must be inside a Space).
- `409 {error:"name_taken"}` when a non-archived agent with that name already exists in the Space.
- `409 {error:"live_elsewhere"}` for stop/resume/send/attach on an interactive session running in a terminal.

Route targets: `{kind:"agent", id}`, `{kind:"new", spaceId, projectId, name}`. On a router timeout (25 s) or
failure the answer falls back to the current/most recent agent with `confidence: 0`.

### WebSockets

- `/ws/term?agent=<sessionId>&cols=&rows=[&token=]`: PTY running `claude attach <id8>`. Text frames in = raw
  input; `{"type":"resize","cols":N,"rows":N}` resizes. Frames out = raw output. Plain transcripts and failed
  sessions are resumed first; stopped background sessions are woken by `claude attach` itself. On error the
  server writes a red `[orbit] ...` line and closes with 4404 (unknown agent), 4409 (live elsewhere / untrusted),
  4400, 4504 or 4500.
- `/ws/events[?token=]`: `{"type":"agents","agents":Agent[]}` on connect and on every change (2 s poll),
  `{"type":"notify","agentId","kind":"needs_input"|"done","name"}` on working→needs_input and
  working→idle/dormant. macOS notifications fire for needs_input, and for done after ≥ 20 s of work.

## Status mapping

| Source | status | attachable |
|---|---|---|
| background, process alive | `busy`→working, `waiting` or `state:blocked` (not idle)→needs_input, `state:failed`→failed, else idle | true |
| background, no process (`state` stopped/done/…) | dormant (`failed` if `state:failed`) | false |
| interactive, process alive | live_elsewhere | false |
| transcript only | dormant | false |

Listed by default: running, pinned, and anything active within `activeDays`. Transcripts with
fewer than 2 user messages (non-meta `user` lines: prompts and tool results, counted in the head and tail of the
file, or typed prompts in `~/.claude/history.jsonl`) and sessions under `~/.config/orbit` are skipped. Names: last
`custom-title`/`agent-name`, else the live session name, else Claude's `ai-title`, else `<dir>-<id8>`.

Resume: a session the background supervisor still knows (listed by `claude agents --all`, e.g. stopped) is resumed
with plain `claude --resume <id> --bg`, because it keeps its saved options and extra flags would start a copy under a
new id. Plain transcripts get `-n <name>` and, for a chat with Full Access, its flag (or
`config.claudeArgs`). If
Claude still starts a copy (right after a stop), the copy is stopped and removed and the resume is retried.

## Test

```sh
node test/smoke.mjs
```

Starts a server on port 47801 with a throwaway `ORBIT_HOME` (`../.sandbox/home`), adds sandbox Spaces under
`../.sandbox/` to a copy of the real contexts file, creates haiku agents only there, checks the API, CLI,
attach, send (PONG), route, events, stop/resume, trust and remote auth, then stops and removes every session it made.
