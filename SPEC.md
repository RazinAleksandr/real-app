# Orbit — spec (contract between server and UI)

Orbit is a VS Code-like desktop/web app for working through Claude Code agents, organised as
**Space → Project → Agent** (no orchestrator: a Space-wide chat is a General chat), a graph view, a router,
remote access from a phone, and a binding to the Space's open windows (Chrome profile + VS Code),
which the existing `ctx` tool already handles.

## Lessons from analogs (why it is built this way)

| Analog | Its mistake | Orbit's answer |
|---|---|---|
| Happy (Chief of Staff) | Its own chat UI replaces Claude Code's TUI (features lost), the orchestrator relays/summarizes, less professional than VS Code | The **real Claude Code TUI** in xterm.js (full fidelity: slash commands, permissions, plan mode). No orchestrator in between: you jump into any agent |
| Claude agent view (`claude agents`) | TUI-only flat list: no Spaces/projects, no graph, no windows | Same native runtime underneath (background sessions), plus structure, graph and windows |
| Paseo / AgentHub / Conductor | Remote panel or worktree-per-task focus; long-lived per-project conversations are second class | Long-lived named agents per project are the first-class unit; worktrees are not forced |
| Agents tied to terminals/windows (our own v1) | Closing a window kills the agent; resume races with shell init | Agents are **Claude Code background sessions** run by Claude's own supervisor. Orbit and VS Code only `claude attach` to them, and several clients can attach at once (verified) |
| Remote tools that expose daemons | Weak auth | Loopback by default, remote is opt-in, token auth, QR pairing |

## Runtime facts (verified on this machine, Claude Code 2.1.337)

- `claude --bg -n <name> [--append-system-prompt-file F] [prompt]` (run with cwd = the agent's folder) prints
  `backgrounded · <id8> · <name> (...)`. `<id8>` is the first 8 hex digits of the sessionId. Without `-n` Claude names
  it itself: from the first prompt (an `agent-name` like `fix-flaky-login`), or, with no prompt, nothing yet (`claude
  agents` lists the id8; Real shows `<folder>-<id8>` until a name comes).
- `claude --resume <sessionId> --fork-session --bg [-n <name>] [args]` (Branch… in Real) starts a copy of the stored
  conversation under a new session id and a new job (`backgrounded · <new id8>`); the first session and its job are
  untouched and can run beside it. The copy writes its transcript (the history, with its own `sessionId`, no
  `forkedFrom`) at its first message. Without `-n` it keeps the first chat's name. Observed with Claude Code 2.1.345
  (`server/test/branch-live.mjs` checks it). Claude's own `/branch` names a copy `<name> (Branch)`; Real does not.
- `claude attach <id8>` in a PTY shows the live TUI. Two attaches at once both work. Killing the attach
  process leaves the session running.
- `claude agents --json [--all]` is a JSON array; fields include `id`, `pid`, `cwd`, `kind` (`background`|`interactive`),
  `startedAt` (ms), `sessionId`, `name`, `status` (`busy`|`waiting`|`idle`, only while the process is alive),
  `state` (`working`|`blocked`|`done`|`failed`|`stopped`, background only), and `waitingFor`.
- `claude --resume <sessionId> --bg -n <name>` continues a stored session in the background under the same id.
- `/branch` inside a background session copies the conversation into a new session (each copied transcript line
  carries `forkedFrom: {sessionId, messageUuid}`) and switches the job to it: the job keeps its id (the first session's
  id8) and its listed `sessionId` and `name` become the branch's. Observed with Claude Code 2.1.341
  (`server/test/branch-live.mjs` checks it):
  - while the job runs the branch, `claude --resume <first> --bg` starts a copy under a new id, and an interactive
    `claude --resume <first>` runs the first session but names it after the job ("peer" name), writing the branch's
    name into its transcript (with `-n` too);
  - stopped, the job is listed under the first session again, but waking it (`claude attach`, `--resume <first> --bg`)
    continues `resumeSessionId` from `<config dir>/jobs/<id8>/state.json`: the branch once it has had a turn. Real
    lists a stopped job under that session (`listAgents`);
  - `claude rm <id8>` frees the id: then `claude --resume <first> --bg -n <name> …` continues the first session under
    its own id, and `claude --resume <branch> --bg -n <name> …` the branch under its own (passing options to a job that
    still exists only starts a copy: "keeps its own saved options").

  So the first chat cannot run while the job has its id. Real shows it as not running; resuming it answers 409
  `job_taken` until the user confirms, then Real stops the job if it runs, removes it and starts the first chat, and the
  branch if it was running, each under its own id with its own name and the job's options (`respawnFlags` without
  `-n`). It never starts a copy or runs Claude in a PTY of its own. A chat's name never comes from its branch: when the
  last name in its transcript is a branch's name, the one before it counts.
- `claude stop <id8>` stops it, `claude rm <id8>` removes it from the list (the transcript stays), `claude logs <id8>` prints recent output.
- Idle background sessions stop by themselves about an hour after nobody is attached. After a reboot they show as `failed`.
  In both cases the transcript stays and `--resume --bg` brings them back.
- Transcripts live in `~/.claude/projects/<slug>/<sessionId>.jsonl`, one JSON object per line. Useful line types:
  - `{"type":"custom-title","customTitle":...}` and `{"type":"agent-name","agentName":...}` give the session name; the last one wins.
  - `{"type":"last-prompt", ...}` holds the user's last prompt (inspect the field name).
  - `user`/`assistant` lines carry `cwd` and `timestamp`.
- `claude -p --model haiku --output-format json --json-schema '<schema>' --no-session-persistence "<prompt>"` gives structured output and writes no transcript.
- What a new chat may do without asking is its **permissions**: Ask, Auto or Full Access ([Permissions](#permissions-of-new-chats)).

## Files

- `~/.config/contexts/contexts.json` is the Spaces config, shared with `ctx`:
  ```json
  {"contexts": {"northwind": {"title": "Northwind", "chrome_profile": "Default", "folders": ["~/work/northwind"],
     "root": "~/work/northwind",            // optional, default folders[0]
     "projects": {"atlas": {"title": "Atlas"}}, // optional overrides/titles
     "ignore": ["aiops"]                       // optional
  }}}
  ```
  **Projects** are auto-discovered as the non-hidden immediate subdirectories of `root`, merged with `projects` overrides.
  The server rescans them every 2 seconds, independently of agent scans. Creating, cloning, renaming or removing a
  folder outside Real updates open clients through a `spaces` event; hidden and ignored folders stay excluded.
  Only changes to the discovered list (ids, titles or paths) or its Space send an event, not edits inside a project.
  An agent's project is the first path segment of its cwd under `root`. An agent whose cwd is the root itself is a
  Space-level agent (`projectId: null`). Agents outside every root go to a virtual Space `other` (hidden by default).
  A root or a project may be a link (`~/work` → `/Volumes/Disk/work`, a junction on Windows): agents record the resolved
  cwd, which counts as the folder the link stands for.

  **Copies of one repository are one project** (`spaces.js` `groupCopies`), read from Git's files, never by running
  `git` (the 2 s scan): a folder's `.git` folder is its repository; a worktree's `.git` file says `gitdir: X`, and
  `X/commondir` leads to the shared one. Root folders with one shared git folder are one project, named after the
  clone (the folder whose `.git` is that folder), else the copy on the repository's default branch (its `HEAD`), else
  the first by name; a root folder that holds a bare repository (`api/.git`, its worktrees inside) is itself the
  project. The project gets `checkouts: [{path, branch, main}]`: the main copy first (the clone, else the copy on the
  default branch), then the worktrees `<common>/worktrees/*/gitdir` lists that still exist, by path; copies in a
  hidden folder (`.claude/worktrees/`, `~/.codex/worktrees/`) are left out of it. The other folders' names become its
  `aliases`: a `projectSet` or override that names one means the project (`projectIdIn`), so a chat moved there before
  stays. A cwd outside every Space whose repository is a project's (a worktree of the Codex app or Conductor) belongs
  to that project, not to Other. Folders not in Git stay one project each.
- `~/.config/orbit/state.json` (server-owned):
  `{ agents: { [sessionId]: { pinned?, archived?, archivedAt?, archivedWhy?, archivedMark? /* the user's last message then */, keptAt? /* kept from Tidy Up */, parent?: sessionId, name? /* Codex */, permissions? /* what it was created with */ } }, links: {["from>to"]: {first, last, mark?, starts?}} /* one chat wrote to another: when, never what; mark: a digest of a request that is still open, starts: it began a turn ("No report") */, settings: {...}, routerExamples: [...], proactive: { spaces: {[spaceId]: level}, projects: {["space/project"]: level}, muted: {[spaceId]: [kind]}, quiet: {from, to} \| null }, tidy: { days?, auto?, snoozedUntil?, autoAt?, batch?: {id, at, auto, ids, open?}, undone?, windows: {["client/window"]: {at, ids}}, unseen: {[sessionId]: ms}, unsent: {[sessionId]: ms} } /* "Tidy Up" */ }`
- `~/.config/orbit/config.json` (optional): `{ port: 47800, permissions: "ask"|"auto"|"full", claudeArgs?: [...], codexArgs?: [...], activeDays: 21, remote: {enabled:false, token:"...", pushWhen:"away"|"always"}, features: {journalActions: true, sessionSearch: true, proactive: true} }`
- **Features with a switch** (`features` in config.json, `CONFIG_DEFAULTS.features` in `lib/util.js`): on by default;
  `false` turns one off (restart the server, or Real.app); `GET /api/health` tells the pages and the iPhone app which are on, and they show only those.
  - `journalActions`: AJournal captures from chats (⇧⌘J, Remember This…), the entry actions (Work on this, Open
    conversation, Original message) and reminders. Off: none of them in the UI, `/api/notes/:id/work` answers 404
    `feature_off`, Real.app schedules no reminder (`journalReminder` `set` answers an error; reminders set before stay,
    and their notifications still open the entry). Entries saved with a quotation open as ordinary notes.
  - `sessionSearch`: the chat search ("Chat search": ⌘K, Go to Chat, the iPhone) and the router's history matches.
    Off: ⌘K and Go to Chat match chat names (and last messages) only, the palette answers "the last chat about X" from
    the chat list (names, projects, last messages), `/api/agents/search` answers 404 `feature_off` (the iPhone keeps
    its own matches), and `/api/route` neither searches nor starts the search worker.
  - `proactive`: the proactive layer (below, "Proactive"). Off: it never starts, every `/api/proactive*` route answers
    404 `feature_off`, and the page shows no orb, no moment cards and no Proactive menu items.
- `~/.config/orbit/cache/chat-search.sqlite` (with `-wal`, `-shm`): the chat search index ("Chat search"); it can be
  deleted at any time and is built again on the next search.
- `~/.config/orbit/push.json` (0600): VAPID keys and the phones subscribed to Web Push.
- `~/.config/orbit/journal/<noteId>/` (the Journal): `meta.json` (the note), `note.md` (the note as Markdown for agents
  and `grep`: its title as the heading, then "Journal note · date", its place, its text and its attachments by path),
  `excerpts/<hash>.md` (parts of it attached to chats on their own: the words, where they come from and the whole
  note's path) and its attachments; `journal/examples.json`: the last 40 notes the user
  moved by hand (examples for the classifier). `config.classifyNotes: false` turns automatic placing off. A note's
  reminder (`remindAt`) is kept there too: when it comes the server marks it `reminded` and sends a `reminder` event
  (once; one that came while the server was off is sent when it starts).
- `~/.config/orbit/boards/<boardId>/` (Boards, `lib/boards.js`): `meta.json` (title, place, `createdAt`, `updatedAt`,
  `rev`, `imageAt`, `count`), `board.excalidraw` (the drawing in Excalidraw's file format, pictures inside as data URLs;
  excalidraw.com and Obsidian's Excalidraw open it; a deleted element stays 7 days, marked `isDeleted`), `board.png` (its latest picture, drawn by the page: the server
  cannot draw) and `board.md` (for agents: the place, the picture's path, every word on the board in reading order and
  the arrows as `"from" → "to"`).
- `~/.config/orbit/relay.json` (0600): the relay (Use from anywhere): `enabled`, optional `url`, the host secret (its
  SHA-256 is this Mac's id at the relay), this Mac's X25519 key, paired devices `{id, label, hash (SHA-256 of the
  token), created, lastSeen, push?: {token, topic, sandbox, key}}` (`push`: the Real iPhone app's notifications, see
  "iPhone app notifications").

## Data model (JSON over the API)

```ts
Space   = { id, title, closed: boolean /* to other Spaces */, root, chromeProfile, folders: string[], projects: Project[],
            windows: SpaceWindows | null,                    // from `ctx list --json`
            savedAt: ISO string | null,      // last snapshot (manual Save, Close or autosave)
            autosave: { everySec: number },  // 0 = autosave off
            account: SpaceAccount,                           // the Claude account (older clients read only this)
            accounts: { claude: SpaceAccount, codex: SpaceAccount, antigravity: SpaceAccount, qwen: SpaceAccount, kimi: SpaceAccount, opencode: SpaceAccount, orbit: SpaceAccount } }
SpaceWindows = { chromeWindows: number, vscodeOpen: boolean, savedAt,
            windowCount: number | null,      // the Space's open windows (null from an older ctx)
            mode: 'desktops' | 'single',     // desktops: Real.app shows the Space on its own desktops (desktops.json)
            desktops: number[],              // desktop numbers the saved windows are on, [1, 2, 3]; [] for an older snapshot
            here: number | null,             // the desktop the user is on (open) or was on last (closed), 1-based
            list: [{ desktop, kind: 'chrome'|'code'|'cursor'|'finder', title, detail, folder?, wid?,
                     key?, open?, tabs?: [{ title, url }] }],  // as saved; key names it in an edit, open: it is open now
            need: [{ kind, app, folder, title, files: string[], reason? }] }  // windows Close left open (unsaved changes)
SpaceAccount = { id, agent: "claude"|"codex"|"antigravity"|"qwen"|"kimi"|"opencode"|"orbit", configDir: string|null, path, label, loggedIn: boolean|null, email, orgId,
            orgName, plan, problem: null|"expired"|"not_installed"|"outdated"|"unavailable", signIn?: "terminal", provider?: {host, model} }
Account = { id: "default"|"codex"|"antigravity"|"qwen"|"kimi"|"opencode"|"orbit"|string, agent, configDir: string|null, isDefault, path, label, loggedIn: boolean|null,
            email, orgId, orgName, plan, problem, authMethod, signIn?, provider?, spaces: string[] }  // configDir null = agent's default
// signIn "terminal": the agent signs in inside its own chat (Qwen Code's /auth, Kimi Code's /login, OpenCode's /connect; Orbit uses Codex's sign-in or an API key); Real starts no sign-in for it.
// problem "outdated": the CLI is too old for Real (OpenCode 1).
// provider: a Claude account whose settings.json sets env.ANTHROPIC_BASE_URL (another provider with an
// Anthropic-compatible API): {host, model: env.ANTHROPIC_MODEL or null}; its label is "<model> · <host>". Usage asks it
// for no Anthropic limits (limits.source "provider") and prices none of its tokens.
// Accounts: the default, the config dirs Spaces name, and every folder in ~/.claude-accounts (CLAUDE_ACCOUNTS_DIR) and
// ~/.codex-accounts, used by a Space or not (spaces: []). Ids are folder names ("codex-<name>" for Codex). Not
// accounts, and never run claude/codex with: hidden entries, files and `*.lock` folders (Claude Code
// makes `<config dir>.lock` next to a config dir while it writes to it; claude run there would fill it and keep it).
// problem "not_installed": the agent's CLI (`claude`, `codex`) is not on PATH; loggedIn is false then, but a sign-in
// would not help. It is looked for again every 5 s.
// `{type:"spaces"}` is broadcast when a check finds another state of any account (loggedIn, email, org, plan or
// problem), the first check after a start included.
// Identity: agent + email + orgId (`claude auth status --json`: orgId; one login can be in several organizations, and
// organization names are not unique). label: Claude orgName || email, Codex email; different logins with the same label
// show their email, one login in two organizations of the same name adds "· org <first 8 of orgId>"
Project = { id, title, path, agentCount, lastActive: number|null }
Agent   = { id: sessionId, short: id8, name, spaceId, projectId: string|null, cwd,
            spaceSource: "folder"|"manual", folderSpaceId,  // manual = moved to another Space (Move to Space); folderSpaceId = its folder's
            agentKind: "claude"|"codex"|"antigravity"|"qwen"|"kimi"|"opencode"|"orbit", pending?: boolean,  // Codex: short = the id's last 8 hex digits (Codex ids share their head)
            parent: string|null,  // the chat that started it (`orbit new` from inside a chat)
            branchOf: string|null,  // a branch: the chat it was branched from (Branch… in Real: a flag; /branch: transcript
                                    // `forkedFrom`; Codex: rollout `forked_from_id`). Lists
                                    // show it as any chat (no nesting) with a neutral ⑂ before its name; its tooltip
                                    // (iPhone: long press) says "Branched from <name>", or "another chat" when that one
                                    // is not listed
            branchedAt: number|null,  // a branch: where it left that chat (ms). Branch… in Real: when it was made (the
                                    // copied lines keep their times, older; its own messages are newer); /branch: the
                                    // newest copied line; Codex's fork outside Real: the rollout's start. The Chat view
                                    // puts a thin line "⑂ Branched from <name> ›" (a click opens that chat) before the
                                    // first message newer than this, at the top when all are (a Codex branch shows only
                                    // its own) and nothing older is left to load, at the end when none is yet. A branch
                                    // of a branch names its own parent only
            account: string|null, configDir: string|null,  // the account whose background service knows it; null = plain history
            status: "working"|"needs_input"|"idle"|"failed"|"live_elsewhere"|"dormant"|"unknown",
            attachable: boolean,      // true when it is a running background session
            job: string|null,         // the id `claude attach`/`claude stop` take (the job's; stays when /clear,
                                      // compaction or /branch gives the job a new session); null unless attachable
            pid: number|null, lastActive: number /*ms*/, lastPrompt: string|null,
            pinned: boolean, archived: boolean,
            archivedAt?: number|null, archivedWhy?: "quiet"|"try"|"folder"|"you",  // archived chats only ("Tidy Up")
            expiresAt?: number,       // a pinned Claude chat: when Claude Code deletes it if nobody uses it
            proactiveAt: number|null }  // Proactive sent it a message (Yes on a moment), ms; null again once the user
                                        // looked at the chat after that turn (POST /api/agents/:id/seen); an older
                                        // client ignores it
```

`lastActive` is the time of the chat's last message (a prompt, a tool result or a reply; for Codex its response items
and events), never when its process started: opening (resuming) a chat does not move it up its project. A chat with no
messages yet counts from its start. A chat created without a project (New chat in General) is marked General by hand
(`projectSource: "manual"`), so Real never guesses a project for it. A saved project must still exist in the
chat's Space, including under an alias of a grouped checkout. While it is missing, Real uses the folder and
the usual project inference. The saved choice takes effect again if the project returns.

Status mapping:
- Background session: `status:"busy"` gives `working`, unless its session file (`~/.claude/sessions/<pid>.json`) says
  `status:"shell"` (the turn is over; only a shell it left, a dev server or a watcher, still runs): then `idle`. `status:"waiting"`, or `state:"blocked"` while not idle, gives `needs_input`.
  `state:"failed"` gives `failed`. Anything else gives `idle`. `attachable:true` for all of these.
- Interactive session running in some terminal (kind interactive) gives `live_elsewhere`, `attachable:false`.
- A session listed by two accounts' services counts where it runs: the live entry, then the one at work (busy, then
  waiting), then the newest start. (A chat resumed in a second account while the first still runs it.)
- A transcript with no running process gives `dormant`. By default only agents active within `activeDays` are listed,
  plus pinned agents; `?all=1` lists everything.
- Ignore transcripts with fewer than 2 user messages (empty sessions), and anything under `~/.config/orbit`.
  A smoke-test server includes the sessions in its own `workspaces/` directory under
  `~/.config/orbit/smoke-tests/<checkout>/`. The regular app excludes those sessions and the former
  `~/.cache/real/smoke/` directory from its registry and notifications.

## HTTP API (server on 127.0.0.1:47800; JSON)

Auth: requests from loopback with a local Host need no token. Any other request, including a loopback request with
a foreign Host (DNS rebinding, or `tailscale serve` proxying `https://<mac>.<tailnet>.ts.net`), needs remote to be on
and the token: header `x-orbit-token`, `?token=` (sets the `orbit_token` cookie) or that cookie. The cookie is
HttpOnly, SameSite=Strict, and Secure when the request came over https (`X-Forwarded-Proto: https`, or
`ORBIT_PUBLIC_URL` is https).

Headless server (`ORBIT_HEADLESS=1`, `server/lib/host.js`, [docs/self-hosting.md](docs/self-hosting.md)): Real on a
Linux machine, in Docker or in a Coder workspace, used only from browsers and the phone. One listener on `ORBIT_HOST`
(default 127.0.0.1; the Docker image sets 0.0.0.0 and publishes the port on the host's loopback only). Remote access is
always on: the token is made on first start (`config.json`) and every request needs it, loopback too (the `orbit` CLI
sends it from `config.json`); only the relay's own replays (`x-real-relay`) and `/api/health`, `/api/pair` go without
it. Browsers' `Origin` must equal the request's Host or `ORBIT_PUBLIC_URL` (no localhost exception). `orbit access`
prints a 6-digit code (the same one `/api/pair` takes) and the `#token=` link. Pages signed in with the token count as
the owner for the relay (pairing QR, new code); phones that come through the relay never do. Codex signs in with
`codex login --device-auth`. Without ctx (any server, or a Mac without it) Space windows and Open in VS Code answer
404 `not_available`, and Space accounts are written to contexts.json directly. Without `ORBIT_HEADLESS` Real behaves as
on the Mac on any OS.

Typing into a VS Code terminal: each VS Code window's Contexts extension (0.1.6+) keeps `/ws/events?client=vscode`
open (loopback only; it gets no agent frames). A send to a `live_elsewhere` chat goes to all of them as
`{type:'deliver', reqId, sessionId, chain: [claude pid, parent, …], text, submit}`; the window whose terminal is that
session (or whose shell pid is in the chain) calls `terminal.sendText` and answers `{type:'deliver-ack', reqId, ok}`
within 2.5 s.

Through the relay (Use from anywhere, `server/lib/relay.js`, `relay/README.md`): Real keeps an outbound WebSocket to
the relay; a phone's Noise NK session is authenticated by its device token, then its HTTP requests (`/api/...` only)
and WebSockets (`/ws/events`, `/ws/term`; `?client=` and `?token=` dropped) are replayed against 127.0.0.1 with the
header `x-real-relay: <per-process secret>`. Such requests count as remote (no pairing link, no VS Code channel) and
work whether or not LAN remote is on. The relay also answers `/.well-known/assetlinks.json` (Digital Asset Links) from
its `ANDROID_APPS` secret, `<app id>=<SHA-256>` pairs (empty list without it): Real for Android (`android/`) is a
Trusted Web Activity around the relay's phone web app, and Chrome shows it without an address bar, and Android opens
the pairing link in it, only for an app listed there.

Phone notifications: on a registry notify (needs input, or done after ≥ 20 s of work) the server sends Web Push to
every subscription, and the same notification to every Real iPhone app that registered for it (APNs through the
relay, "iPhone app notifications"). When a note's reminder comes (`{title: "Reminder: <note>", noteId, kind:
"reminder", url: "./?note=<id>"}`; a tap opens the note) it sends Web Push only: the iPhone app schedules reminders
itself. Both while remote or the relay is on, if nobody has touched the computer for 2 minutes (`lib/idle.js`: `ioreg`
HIDIdleTime on the Mac, `GetLastInputInfo` through PowerShell on Windows; when it cannot be read, on Linux and on a
server the push is sent);
`remote.pushWhen: "always"` sends regardless.

| Method | Path | Body / query | Result |
| GET | `/api/health` | | public: `{ok, version, scanMs, authed, capabilities: {host: "mac"\|"windows"\|"server", windows, vscode, lan, feedback}}`. `windows`/`vscode`: ctx is here (Space windows, Open in VS Code; never on Windows or a server); `lan`: the local network mode; `feedback`: the server knows where to send feedback (the author's Worker, or `ORBIT_FEEDBACK_URL`; `off` turns it off). The page hides what is false |
|---|---|---|---|
| GET | `/api/spaces` | | `Space[]` |
| GET | `/api/dirs?path=&hidden=1` | | `{path, home, parent, dirs, truncated}`: the folder picker of a page without Real.app. The names of the folders in `path` (empty: the home folder; `~/…` or a full path), never files; hidden ones only with `hidden=1`; at most 2000. Only the home folder of the user Real runs as and the Spaces' folders: the path is resolved to its real path first, so `..` and links cannot lead outside, and a link inside that points outside is left out. `parent` is null at the top of what may be shown. 400 `bad_path` (relative), `not_a_folder`; 403 `outside_home`, `unreadable`; 404 `not_found` With `&machine=<short>`: the same on that other computer, through it ([Machines](#machines)). |
| GET | `/api/agents` | `?space=&all=1` | `Agent[]` |
| GET | `/api/graph` | `?space=` | `{nodes:[{id,type:"space"|"project"|"agent",label,spaceId,projectId,status}], edges:[{source,target,type:"contains"|"delegates"|"branches",since?,at?}]}`. A `delegates` edge: the source made the target chat or wrote to it (`orbit new`, `orbit send`), so a helper's report is an edge back; `since` and `at` are the times of the first and the last message this way, null when not known. A `branches` edge points from `branchOf` to the new chat when both are in the result. |
| POST | `/api/agents` | `{spaceId, projectId|null, name?, prompt?, runIn?: "checkout"\|"project"\|"root", checkout?, agentKind?: "claude"\|"codex"\|"antigravity"\|"qwen"\|"kimi"\|"opencode"\|"orbit", account?, persistEmpty?, permissions?: "ask"\|"auto"\|"full"}` | `Agent`: creates a background session in the project folder. `runIn`: `checkout` runs in `checkout`, one of the project's `checkouts` (else 400 `bad_checkout`), the default for a project with copies (its main copy); `project` its folder; `root` the Space root (the chat still belongs to the project, `projectSet`). A Claude chat outside the copies (the Space root, the folder that holds them) starts with `--add-dir <main copy> --settings '{"env":{"CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD":"1"}}'`, so it loads the repository's CLAUDE.md (an environment variable on `claude --bg` does not reach the session; the flags stay in the job's `respawnFlags`, so resume and Branch… keep them; checked live with Claude Code 2.1.346); the prompt then follows `--` (`--add-dir` takes several folders). A copy Claude has not trusted ("Added folder not trusted") starts it without them. Codex has no such option. A chat from history resumed outside its project's copies gets the same flags. `agentKind:"codex"` starts `codex` in a PTY of the server with the Space's Codex account. `prompt` is optional for both agents. Codex 0.172.0+ uses a Real-owned app-server per account and the native remote TUI. A new chat receives its real ID before the first message, even without a rollout. Closing an empty chat drops it unless `persistEmpty:true` named and persisted it. `name` is optional: without one the agent names the chat (Claude Code from its first prompt, `claude --bg` without `-n`; Codex its thread name, else its first message, else `codex`), and only a given name is checked (409 `name_taken`). `persistEmpty` needs a name (400 `bad_name`). `account`: an account id of that agent (`GET /api/accounts`) to run this chat on instead of the Space's; unknown or another agent's → 400 `bad_account`. 409 `untrusted` is then answered with `POST /api/trust {path, account}`, which trusts the folder for that account |
| POST | `/api/agents/:id/branch` | `{name?}` | `Agent`: Branch…, a new running chat with this chat's conversation so far, in the same folder, Space, project and account; the first chat goes on as it was. Claude: `claude --resume <id> --fork-session --bg [-n name]` with the chat's options (a new session id and a new job). Codex: `thread/fork` (`codex app-server`), then `thread/name/set` when named, and the fork runs in a PTY like a resumed chat; Codex keeps the history in the first chat's rollout (`history_base`), so the branch's `/messages` start at the fork (its terminal shows all). No name: the agent's (both keep the first chat's name; a Codex chat without a thread name shows its first message). Its `branchOf` names the first chat. 409 `name_taken`, 409 `nothing_to_branch` (no message yet), 400 `bad_root` (its folder is gone), 409 `untrusted`, 401 `not_signed_in`, 500 `branch_failed` with the agent's own first line, 504 `create_timeout` |
| POST | `/api/agents/:id/resume` | `{free?: true}` | `Agent`: `claude --resume <id> --bg` (`-n <name>`, and the flag of Full Access for a chat that has it, when no background service knows it). 409 `job_taken` (`other`: the chat its job runs now, `running`) when its job runs another session after `/branch` or `/clear`; with `free: true` (the user confirmed) Real stops and removes that job and starts both under their own ids (SPEC above); 409 `job_not_removed` when Claude refuses to remove the job. 409 `live_elsewhere` (with `pid` for Codex) while it runs in another terminal; 500 `resume_failed` with Claude's own first line in `message` and its output in `output` |
| POST | `/api/agents/:id/take-over` | | `Agent`: "Move here", only when the user explicitly picks it and confirms. Opening a chat (list, Map, palette, notification) leaves it running in its other terminal. Ends the chat in the terminal it runs in (SIGHUP, then SIGTERM; never SIGKILL) and resumes it in Real under the same id. Claude: the pid in its session file, if its start time still matches (Claude Code records it in UTC). Codex: the `codex` process that holds its rollout open (`lsof`); Codex does not restore its terminal, so the server then writes a reset to that tty (keyboard protocol, focus events, synchronized output off; cursor on). 409 `not_found` (no process to end), `still_running` (it ignored both signals) |
| POST | `/api/agents/:id/stop` | | `{ok}` |
| POST | `/api/codex/update` | `{updateId}` | After confirmation, update the Codex CLI that refused the launch. Returns `{ok: true, version}` after verification or `{pending: true}` while it runs. Repeat with the same id to wait for the result. A stale offer returns 409 `codex_update_changed`. An unsuccessful update returns 502 `codex_update_failed`. |
| POST | `/api/agents/:id/seen` | | `{ok, proactiveAt}`: the user has the chat on screen. Its Proactive mark (`proactiveAt`) goes once its turn is over: not while it works, and not before it started working (a Yes sends while the user looks at the chat), unless it did not start within 2 minutes. 404 `not_found` |
| POST | `/api/agents/:id/send` | `{text, submit: boolean}` | `{ok, via}`: types the text into the agent; `submit` adds Enter; multi-line text goes in as a bracketed paste. `via`: `attach` (live background session, server-side attach PTY), `resume` (dormant: `claude --resume --bg` first), `vscode` (interactive in a VS Code terminal: the Contexts extension types it, see below). 409 `not_reachable` when no VS Code window owns that terminal |
| POST | `/api/agents/:id/paths` | `{paths: [text], bases?: [text]}` (≤ 200 paths, ≤ 20 bases) | `{links: [{text, path, line, col, space, code, dir}]}`: which of the texts the page found in the chat are files or folders that exist (`server/lib/files.js`). A text is a path, absolute, `~/…` or relative, with an optional `:line` or `:line:col` (a file only). A relative path is looked for in the chat's folder, then its project's folder, then its Space's root and other folders; the first hit wins, and a hit outside the chat's own folder counts only inside a Space. `bases`: folders named in the same message (or block of terminal lines), looked for the same way; a bare file name (no `/`) is also looked for in each of them that is a folder inside a Space. `dir`: a folder, only inside a Space. Missing files are left out. `space`: inside a Space's folders (its real path, so a symlink out of the Space does not count). `code`: a text file in a Space, and VS Code's `code` command is installed. 400 `bad_paths` when `paths` or `bases` is not a list |
| GET | `/api/files` | `path` · `token` off this Mac | the file, read-only, for a page without Real.app (a browser, the phone) and for the Markdown and HTML viewer. Only inside a Space's folders, except for Real's own page on this Mac (loopback and not `Sec-Fetch-Site: cross-site`/`same-site`), which may read any file Quick Look could show: 403 `outside_space`, 404 `not_found`, 413 `too_large` (over 30 MB). Images, PDF, audio and video go out as themselves, other text as `text/plain` (never HTML), anything else as a download; always `nosniff`, `no-store` and a sandboxing CSP, so nothing in a file runs on Real's origin |
| POST | `/api/files/vscode` | `{path, line?, col?}` | `{ok}`: `code --goto path:line:col` (VS Code opens it in the window that has its folder). Loopback only: 403 `local_only`; the same Space check as `/api/files`; 400 `no_vscode` |
| GET | `/api/agents/:id/commands` | | what "/" lists in the chat (`server/lib/commands.js`): `{commands: [{name, description, kind: builtin\|command\|skill\|prompt, source: builtin\|user\|project\|<plugin>\|claude.ai, args}]}`, `name` without the slash. Claude: custom commands (`.claude/commands` of the chat's folder up to its git root, then the account's `<config>/commands`; a subfolder only groups) and skills (`SKILL.md` folders, the same places; `user-invocable: false` left out), the commands and skills of the plugins enabled in `settings.json` (the account's or the project's) as `<plugin>:<name>`, skills synced from claude.ai as `anthropic-skills:<name>`, then the built-in commands. `<config>` is the chat's account. Codex: `<CODEX_HOME>/prompts/*.md` as `prompts:<name>`, then its built-in commands. `description` and `args` come from the front matter (`description`, `argument-hint`), else the first line. Read-only, cached 5 s |
| GET | `/api/shares/turns` | `id` | completed native turns, newest first, and the chat’s project repository or `null` |
| POST | `/api/shares/prepare` | `{id, turn, repository?}` | previews the selected cutoff. An omitted or null repository shares only the conversation. An explicit repository captures its current working copy in a short-lived review. There are no background turn snapshots |
| GET | `/api/shares/destination` | | the separate handoff remote last used on this Mac |
| POST | `/api/shares/publish` | `{token, selected, remote}` | publishes the reviewed snapshot on a new `real-handoffs/<uuid>` branch in the handoff repository. Returns a `realhandoff://` link identifying the commit with a decryption key in the fragment |
| POST | `/api/shares/open-link` | `{link, remote}` | fetches the matching branch through the recipient's configured Git transport, verifies the pinned commit, decrypts and inspects the native handoff. Import uses the same endpoint as file shares |
| POST | `/api/shares/export` | `{token, selected}` | saves a reviewed `.realshare` to Downloads. A file with a Git checkpoint uses format version 1. Version 2 with `workspace: null` contains only the native session and portable settings |
| POST | `/api/shares/inspect` | `{handoff}` | validates a local handoff and reports the harness and any repository requirement |
| POST | `/api/shares/import` | `{handoff, repository?, requestId, destination?: {spaceId, projectId?}}` | restores an independent native session in a private working folder. Placement uses the selected Space and project, or follows the folder when omitted. Codex restores inherited history in its original history mode under a new thread ID in the receiving account. A code handoff can use a local clone or its recorded project remote. Personal instructions and permission settings are excluded. Imported chats and their branches use the receiving account with explicit permission prompts. All sharing endpoints are local-only |
| GET | `/api/agents/:id/messages` | `limit` · `after=<cursor>` · `before=<msgId>` | the chat view: `{agentId, agentKind, sendVia, reason, live, messages, cursor, hasMore, reset?}` (Codex: from its rollout file). `live: {detail}` while a Claude Code chat works: the `detail` line of its background job's `jobs/<id>/state.json` ("Running npm test", at most 140 characters), else null; Claude Code writes a reply to the transcript only when a block of it is complete, so this is what shows in between. `Msg = {id, role: user\|assistant\|tool\|question, ts, text?, tool?: {name, title, status, output?}, question?: {header, text, multiSelect, options}}`. Message IDs are record byte offsets (`m<offset>[.<block>]`). Pass the opaque `cursor` back unchanged. `after` includes tool messages whose result just arrived. A rewind or a cursor past the end causes a `reset`. Older pages (`before`) return `cursor: null` |
| PATCH | `/api/agents/:id` | `{name?, pinned?, archived?, projectId?, parent?, spaceId?}` | `Agent`. `name` sets a persistent Real display name for Claude or Codex. Whitespace is trimmed. A blank name returns 400 `bad_name` and a name in use by another unarchived chat in this Space returns 409 `name_taken`. `spaceId`: Move to Space, any chat from any folder (it keeps its folder and account); `"auto"` or its folder's Space goes back; `other` or an unknown Space → 400. Moving clears its manual project. `archived:true` stops a running chat first (`claude stop`, or the Codex process Real started); if it can't be stopped → 502 `stop_failed` and nothing changes. `archived:false` starts nothing |
| POST | `/api/agents/search` | `{q, latest?, includeOther?, prefix?, limit?}` | Chat search: `{results: [{agent, nameRanges, snippet: {text, ranges, role: user\|assistant, at, msg} \| null}], indexing: {done, total} \| null}`, best first, up to `limit` (20, at most 50). On hold: 404 `feature_off` unless `features.sessionSearch`. `q` (up to 500 characters, else 400 `bad_query`) is matched against every chat's name, project and Space and against the prompts and replies of every local Claude and Codex chat, older ones included; the Other Space only with `includeOther`. `prefix`: the last word may be the start of a word (typing). `latest`: the newest chat that has every word first. `ranges` are `[start, end)` in UTF-16 units of `agent.name` and `snippet.text` (the passage that matched, about 180 characters, `…` where cut). `indexing` while the first pass over the history is still running: the answer covers what is read so far; ask again. An empty `q` only brings the index up to date (the palette does it when it opens). How it works: "Chat search" below |
| POST | `/api/route` | `{text, spaceId?, agentId?}` | `{target: {kind:"agent", id} | {kind:"new", spaceId, projectId, name}, alternatives: [agentId], confidence: 0..1, reason}`. A question about the whole Space goes to its most recent General chat. When Claude cannot choose (not installed, no answer), `confidence` is 0, the target is the best guess without it, and `reason` says so in plain words; what the call printed goes to the server's log |
| POST | `/api/route/feedback` | `{text, chosenId}` | `{ok}`: stored as a router example |
| GET | `/api/agents/:id/messages?at=<messageId>` | Exact transcript record | Returns the matching message in the normal page shape. A missing turn gives an empty page. |
| GET | `/api/notes` | `space` (`unsorted` = none) · `project` (`general` = none) · `chat` (id or id8) · `cwd` · `q` · `limit` | `{notes: Note[], total}`, newest first; `chat`: the notes of that chat's project (or its Space's General). `Note = {id, title, text, createdAt, updatedAt, spaceId, projectId, placedBy: "user"\|"auto"\|null, placing, reason, confidence, mdPath, attachments: [{name, kind: image\|audio\|file, mime, size, addedAt, path, voice?, excerpt?, projectPath?}], source?: {agentId, quote, messageId?, role?}, remindAt?, reminded?, work?: {agentId, at}, topic?, recording?, suggestedFiles?: {scope, paths}, fileRequests?: FileRequest[]}`, `FileRequest = {id, kind: file\|screenshot, said, status: attached\|choose\|missing\|dismissed, picked, attached, candidates: [{from: project\|desktop\|downloads\|documents\|screenshots, name, where, size, mtime, path?}]}` (`path` only for a project file; `attached`: the attachment's name). `q` also searches a note's quote and what its recordings said |
| POST | `/api/notes` | `{id?, source?, title?, text, spaceId?, projectId?, agentId?, within?, context?: {spaceId, agentId}, createdAt?, remindAt?, writing?}` | `Note`. An optional client UUID makes offline replays idempotent. `source`: words kept from a chat (Remember This), `{agentId, quote, messageId?, role?}` (a terminal selection has no message id); no quote → 400 `bad_source`, a bad id → 400 `bad_note_id`. `remindAt` (ms): Remind Me; not a time → 400 `bad_reminder`. `createdAt` (ms, in the past): when it was written, for a note the iPhone app kept while the Mac was away. No place and some words: `placing: true`, then haiku (`claude -p --model haiku`, JSON schema, no tools, like `/api/route`) picks the Space and project from the Spaces, their projects, the recent chats (as hints of what each project is about) and the user's own moves; on failure a word match, else the `context` Space, else none. The result comes as a `note` event. No place and no words (a recording to come): the note goes where the user was (`context`) and keeps `placeLater`, so it is placed by what the recording says. `writing: true` (the page saves a note while it is typed): no haiku yet, the note goes where the user was, and the page asks `POST /api/notes/:id/place` when it is done, so it is placed by its whole words. `within: spaceId` (written in that Space's journal): the note is in that Space at once and Auto picks only among its projects, else its General; an unknown Space or `other` → 400 `bad_place` |
| GET · PATCH · DELETE | `/api/notes/:id` | PATCH `{title?, text?, spaceId?, projectId?, agentId?, remindAt?}` | `Note`; a place set by hand is `placedBy: "user"` and teaches the classifier. A note belongs to a project, never to one chat: `agentId` stands for that chat's Space and project and is not kept. 400 `bad_place`. `remindAt`: a new time (Later) or `null` (Done, Remove Reminder); either clears `reminded`. 400 `bad_reminder` |
| GET | `/api/notes/:id/work` | | `{matches: [chat id]}`: Add to Chat…, the chats of the note's project that fit it best (the chat it quotes first; ties stay choices). With `features.journalActions` off, both `/work` routes and setting `remindAt` answer 404 `feature_off` (clearing one still works) |
| POST | `/api/notes/:id/work` | `{agentId}` | `Note` with `work: {agentId, at}`: the page attached the note to that chat's message (nothing is sent). An unknown chat → 400 `bad_chat` |
| POST | `/api/notes/:id/suggested-files` | `{path}` | `Note`: attaches one of the project files its recording mentions (`suggestedFiles`), copied. A repeat returns the existing attachment; a file not suggested → 400 `bad_voice_topic`, one that changed into a link → 409 `voice_file_changed` |
| POST | `/api/notes/:id/file-requests/:rid` | `{pick}` \| `{attachment}` \| `{dismiss: true}` | `Note`: answers a file the speaker asked for. `pick`: another of its `candidates`, copied in (the file attached for this request alone leaves the note); `attachment`: a file the user added to the note (Choose File…); `dismiss`: none. Removing the attached file dismisses it too. 404 `not_found`, 400 `bad_voice_topic`, 409 `voice_file_changed` (the file is gone) |
| POST · DELETE | `/api/notes/:id/voice` | POST `{name}` \| `{name, entries: [{id, title, topic, text, files, selectedProjectFiles?}]}` \| `{name, keep: true}` · DELETE `?name=` | `Note` (the one with the recording). `{name}`: transcribe the recording (again: one not transcribed, stopped or failed; the words heard are kept). `entries`: Split, each chosen idea a note with its part of the audio (`excerpt.m4a`, `recording`), the files the speaker asked for and the mentioned project files as `suggestedFiles`; the idea with the note's own id fills this note (offered only for a blank note); safe to retry. `keep`: Keep One Note; a blank note takes a headline and every idea's words. Both answer the offer (`voice.kept`). DELETE: Stop transcribing (`voice.status: "stopped"`). 400 `bad_voice_topic`, 409 `voice_busy` (a split being saved), 409 `voice_file_changed` |
| POST | `/api/notes/:id/place` | `{context?}` | `Note` with `placing: true`: place it again automatically |
| POST | `/api/notes/:id/for-chat` | `{text?}` | `{noteId, path, chatPath, excerpt}`: the note as a file to attach to a chat's message. Without `text`, `note.md` written again (so it is current); with `text` (words selected in the note), `excerpts/<sha256 of the words, 12 hex>.md`. `chatPath` is the path with `~` for the home folder. Empty `text` → 400 `empty_excerpt`; over 100,000 characters → 413 `too_large` |
| POST | `/api/notes/:id/files?name=&key=` | raw body (≤ 30 MB) | `Note`: adds an attachment (a taken name gets `-2`). `key` (optional, 8–64 letters, digits, `-`, `_`): the client's id for the file, kept with the attachment; one sent again with the same key is attached once |
| POST | `/api/notes/:id/files/import` | `{path, key?}` | `Note`: copies a file of the Mac in (Real.app's Finder drop, `orbit note --attach`). This computer only: 403 `local_only` |
| GET | `/api/notes/:id/files/:name` | `?token=` for `<img>`/`<audio>` | the file, with its type and Range support (Safari plays audio by ranges) |
| DELETE | `/api/notes/:id/files/:name` | | `Note` |
| GET | `/api/boards` | `space` (`unsorted` = none) · `project` (`general` = none) · `cwd` | `{boards: Board[]}`, newest change first. `Board = {id, title, spaceId, projectId, createdAt, updatedAt, rev, imageAt, count, hasImage, scenePath, imagePath, mdPath}` (no drawing) |
| POST | `/api/boards` | `{title?, spaceId?, projectId?, scene?}` (≤ 20 MB) | `Board` with `scene`. `scene` is an Excalidraw scene (`{elements: [...], files?}`; an imported `.excalidraw` file); none: an empty one. 400 `bad_scene`, `bad_place`; 413 `too_large` (over 20,000 elements, a title over 200 characters) |
| GET | `/api/boards/:ref` | `ref`: id or exact title | `Board` with `scene`; 404 `not_found`, 409 `ambiguous` (two boards of that title) |
| PATCH | `/api/boards/:id` | `{title?, spaceId?, projectId?, elements?, scene?, by?}` (≤ 20 MB) | `Board`, `rev` + 1 (unchanged when the save brought nothing new). `elements`: only the ones that changed (deleted ones with `isDeleted`), each with its `version` one above the board's copy it was made from and a random `versionNonce`. The server (`lib/board-merge.js`) puts each into the board, except one whose `version` is not above its own copy's: someone else changed that one first, and the answer has the board's copies in `elements`, for the page to put its change on and save again. The same save sent twice counts once. `scene`: a whole drawing in place of the board's (a script, an older page). `by`: the editor's random id, so it can tell its own saves from others' in the `board` events. The pictures go apart (below): the server keeps those the elements use, adds any `scene.files` brings, drops one nothing has used for 10 minutes, and answers `missingFiles: [fileId]` for pictures the elements use that it has not got (the page sends them again) |
| POST | `/api/boards/:id/files` | `{files: {fileId: {mimeType, dataURL, created}}}` (≤ 20 MB) | `{ok, files: [fileId]}`: pictures of the drawing, each sent once when it is pasted or dropped, kept in `board.excalidraw`'s `files` (only `data:` URLs). `rev` unchanged; a `board` event names them in `files`; 400 `bad_files` |
| DELETE | `/api/boards/:id` | | `{ok}`: the board's folder is removed |
| PUT · GET | `/api/boards/:id/image` | PUT: the PNG as the body (≤ 30 MB); GET: `?token=` | PUT: `Board` with `imageAt` (`rev` unchanged); GET: the PNG, 404 before the first one |
| POST | `/api/boards/:ref/notes` | `{texts: [string] \| text, to?, color?}` | `Board` with `added` (ids): sticky notes from an agent (`orbit sticky`), in a column right of the drawing; `to`: an arrow to each from the element whose label (or text) says it, 404 `not_found` when none does. At most 40 at once |
| POST | `/api/spaces` | `{title, root, machine?}` | `{space: Space, created}`: New Space. Writes `{title, folders: [root]}` to contexts.json (created if missing; never rewritten when it does not parse, 500 `bad_config`), id = slug of the title (else of the folder), unique. Creates the folder when missing (`created: true`). 400 `title_required`, `bad_title` (> 60), `bad_root` (not a full or `~` path), `too_broad` (`/`, the home folder or above), `not_a_folder`; 409 `exists` (already a Space's root, with `spaceId`), `title_exists` (name taken, with `spaceId`; trimmed, Unicode-normalized and case-insensitive; Other is reserved). Rescans, so the folder's chats leave Other; broadcasts `{type:"spaces"}` With `machine` (an other computer's short id, New Space's Where): made on that computer, `space.id` is `<id>~<m>`, its errors come back as they are; 404 `unknown_machine`, 503 `machine_offline`. |
| PATCH | `/api/spaces/:id` | `{title?, closed?}` | `{space: Space}`: Space Settings. `closed`: closed to other Spaces ([Closed Spaces](#closed-spaces)); from an agent 403 `person_only`. `title` changes only the title in contexts.json; id, folders, accounts, projects, chats and window snapshots stay. Same name validation as creation; the current Space is excluded from duplicate checks. 400 `title_required`, `bad_title`; 409 `title_exists`; 404 `not_found` (including Other). Refreshes and broadcasts `{type:"spaces"}` |
| DELETE | `/api/spaces/:id` | | `{ok}`: Remove Space: deletes the entry from contexts.json (Real and ctx forget it). The folder, files, chats and ctx snapshots stay; its chats go back to Other. 404 `not_found` |
| GET | `/api/folder` | `path`, `machine?` | `{path, exists, repository, holdsCopies, copies: [[name]]}`: what the folder would be as a Space's folder, for the New Space dialog. `repository`: it is a Git repository or inside one (its `src`, `docs` would be projects); `holdsCopies`: it holds a bare repository, or all its folders are copies of one (the Space would be one project); `copies`: groups of its folders that are copies of one repository, the project's first. Reads files only With `machine`: checked on that computer. |
| POST | `/api/spaces/:id/projects` | `{name}` | `{project: {id, title, path}}`: New Project, a new folder `<root>/<name>`. 400 `name_required`, `bad_name` (`/`, `\`, `:`, a leading dot, > 80), `no_root`; 409 `exists` |
| POST | `/api/spaces/:id/windows/:action` | action = `open`/`close`/`save`/`focus`/`autosave`; `open` takes `{desktop?}` | `{ok, output}`: runs `ctx <action> <id>`. `open` brings the Space's open windows forward and opens the saved ones that are missing (a Chrome window is known by its id, else by its tabs, so none opens twice); the output says what it did. With `desktop: n` it opens only the missing windows saved on the Space's desktop n (Real.app opens one desktop at a time). `close` runs `ctx close --json` and answers `{ok, output, need}` (falls back to plain `ctx close` with an older ctx); `autosave` saves only when something changed (Real.app sends it when the Space's windows change) Without `ctx` (Real for Windows): 404 `not_available`, as are the window routes below and `POST /api/agents/:id/vscode` |
| POST | `/api/spaces/:id/windows/edit` | `{op, …}`: `remove` `{key}`; `remove-tab` `{key, tab, url}` (the last tab: the window); `add-tab` `{key, url}`; `add` `{kind: chrome, url}` or `{kind: code\|cursor\|finder, folder}` with `desktop?`; `move` `{key, desktop}` (one past the last: a new desktop); `add-desktop`; `remove-desktop` `{desktop}` (an empty one); `restore` `{token}` | `{ok, summary, undo}`: changes the saved windows (`ctx edit`), which is what Enter opens next; `undo` is the edit that takes it back, or null. The Space is then saved by desktop: autosave keeps the list and follows only the tabs of its open Chrome windows. 400 `bad_edit` with the reason, also while the Space is open on its own desktops or is opening or closing |
| POST | `/api/spaces/:id/windows/window/:action` | action = `show`/`close`; `{folder, save?}` | `{ok, output, need?}`: one VS Code or Cursor window that Close left open (`ctx show-window` / `ctx close-window [--save]`). 400 `bad_folder`; 404 `not_available` without ctx |
| GET | `/api/usage` | `?refresh=1` | `{accounts: [{id, agent, label, plan, spaces, loggedIn, limits: {source: "claude"\|"last turn"\|"antigravity", asOf, available, signedOut?, notInstalled?, error?, fiveHour: {pct, resetsAt}\|null, week, more: [{label, pct, resetsAt}]}, today, week}], scannedAt, scanMs, priced}`. Claude: limits from Claude Code's `get_usage` control request (`claude -p --input-format stream-json`, no user settings, no MCP, no saved session; at most once a minute per account); `today`/`week` = `{cost (USD at API prices from Claude Code's price table), tokens, unpricedTokens, models}`. Codex: limits from the newest `token_count` event of its rollouts; `today`/`week` = `{input, cached, output, reasoning, tokens, models}`. Transcripts are read incrementally; totals per file and day in `ORBIT_HOME/usage-cache.json` (counts only). One card per signed-in account, for every account (used by a Space or not): config dirs logged in with the same email and organization id (say, two Spaces with their own login to one team) are one entry, another organization of the same login is a card of its own; its limits asked once, its totals added up, with `ids` and `parts: [{id, path, spaces, today: {cost, tokens}, week}]` (what each config dir used). A Claude entry's name, grouping and limits are of one login, also right after a `/login` in a chat: a config dir whose login changed is checked again first, limits are kept for the login they were asked for, and asked again when it changed meanwhile |
| GET | `/api/remote` | | `{enabled, urls: string[], token, qrSvg, pair: {code, expiresAt}\|null, tailscale: {installed, running, dnsName, httpsUrl}}`. URLs: the `tailscale serve` https address first, then Tailscale and Wi-Fi IPs; VPN tunnels (utun, ppp) are left out |
| POST | `/api/remote` | `{enabled}` | same: also listens on 0.0.0.0, with token auth. 409 `headless` on a server (always on) |
| POST | `/api/pair` | `{code}` | public, only while remote is on: the 6-digit code from the Remote panel → `{token}` + cookie. A code lives 10 min, works once, dies after 5 wrong tries (401 `bad_code`, 410 `code_expired`). Needed because an iPhone Home Screen app does not share storage with Safari |
| GET | `/api/relay` | | `{enabled, url, status: off\|unconfigured\|connecting\|online\|offline, error, devices: [{id, label, created, lastSeen, online, push}], pair: {link, qrSvg, expiresAt}\|null}`. `pair` (the one-time QR link, 10 min) only for pages on this Mac Connect Phone… shows it; opening that dialog turns the relay on first (`POST /api/relay`). |
| POST | `/api/relay` | `{enabled}` | same; on: a fresh pairing code and the link to the relay. Not from a paired device: 403 `local_only` |
| POST | `/api/relay/pair` | | a new pairing code (this Mac only, or a signed-in page on a headless server; else 403 `local_only`) |
| DELETE | `/api/relay/devices/:id` | | removes a paired phone and closes its sessions. A paired device removes only itself, else 403 `local_only` |
| GET | `/api/people` | | `{name, people: [{id, name, since, seen, online, here, invite: {until} \| null}]}`: the people this Real knows ([docs/people.md](docs/people.md)). All `/api/people` routes: off unless `people: true` in `config.json` (then `capabilities.people` in `/api/health`); this computer and paired phones only |
| POST | `/api/people/invite` | `{name?}` | `{id, link, until}`: a link for one person, once, 24 hours. `name`: what the others call you, needed the first time (409 `name_needed`) and kept; the computer's name is never sent |
| POST | `/api/people/look`, `/api/people/join` | `{link, name?}` | who invites and to what, using nothing up; then joins. This computer only; 400 `bad_link`, `own_link`; 410 `offer_expired`, `bad_secret`, `unknown_device`; 503 `person_offline`, `relay_offline` |
| DELETE | `/api/people/:id` | | disconnects a person on both sides, or cancels an invitation |
| GET | `/api/agents/:id/share` | | `{shared, allowed}` or `{shared, id, range: all\|now, paused, hide, found, people}`: who sees this chat live ([docs/shared-chats.md](docs/shared-chats.md)); the routes of shared chats are part of the people probe (`people: true`), for this computer and paired phones |
| POST | `/api/agents/:id/share` | `{person, range?}` | shows it to a person or an unused invitation; 403 `sharing_off`, 409 `empty_chat`, `other_range`, `too_many_guests` (5) |
| POST | `/api/agents/:id/share/keys` | `{hide?}` | `{count, list: [{who, part, step, ts, sample}]}`: what is hidden in its last 500 messages, with the words before it |
| POST | `/api/agents/:id/share/hide` | `{text}` | hides these words from everyone who sees it (`hide: [text]` with the first share) |
| GET | `/api/chat-shares` | | `[{chat, paused, people: [name]}]`: the chats this Real shows to others |
| DELETE | `/api/agents/:id/share`, `/api/agents/:id/share/:person` | | ends it for all, or for one |
| GET, PUT | `/api/share-policy/:space` | `{allowed}` | whether chats of a Space may be shared; changed on this computer only |
| GET | `/api/shared` | | `[{id, person, owner, title, status, paused, state: live\|owner_offline\|you_offline, until, spaceId, muted}]`: other people's chats shown here. They are not in `/api/agents` |
| GET | `/api/shared/:id/messages?feed=&rev=&older=1` | | `{…, feed, rev, more, items}`: what changed since `rev` |
| PATCH, POST | `/api/shared/:id`, `/api/shared/:id/leave` | `{spaceId?, muted?}` | its place here; leaving it |
| GET | `/api/machines` | | `[{id, short, name, ssh, status: connecting\|online\|offline\|failed, error, lastSeen, version, host}]`: the other machines in this Real ([Machines](#machines)); no tokens. `host`: what it runs on, its `/api/health` `capabilities.host` (null until it answered) |
| POST | `/api/machines` | `{link, name?}` | pairs with another Real from the link `orbit pair` printed there → the machine. This Mac only (403 `local_only`); 400 `bad_link`, `own_machine` (this Real's own link), `offer_expired`/`bad_secret` (a used or old link), `too_many_devices`; 504 `machine_unreachable`. The same machine again replaces its token |
| GET | `/api/machines/hosts` | | `[{host, hostName, user, machine}]`: the concrete `Host` names of `~/.ssh/config` (`ORBIT_SSH_CONFIG` names another file; its `Include`s in place, relative ones from its folder; no patterns, no `Match` blocks, no Git hosting such as github.com; the first block of a host wins), `machine` the id of the computer connected from it (or added by its link under that name). The files are read, ssh never runs for it. New Space's Where and Add Computer…. This Mac only |
| POST | `/api/machines/connect` | `{host, name?}` | Connect a Server: over SSH to `host` (an alias or `user@host`), runs `orbit pair --json` there and pairs from that link (as `POST /api/machines`, `ssh: host`). This Mac only; 400 `bad_host`, `ssh_unknown_host`, `ssh_host_key`; 401 `ssh_auth`; 404 `no_real` (with `docs`); 409 `several_users` (with `users`); 502 `ssh_failed`, `no_invite`; 504 `ssh_timeout`; then the errors of `POST /api/machines` |
| PATCH | `/api/machines/:id` | `{name}` | renames it here (400 `bad_name`); this Mac only |
| DELETE | `/api/machines/:id` | | forgets it here and, if it answers, removes this Real from its devices; its Spaces and chats leave the lists. This Mac only |
| GET | `/api/m/:short/files?path=` | | a file of that machine's chat, through it, as `/api/files` there (inside its Spaces only), with the same sandbox headers |
| GET | `/api/push` | | `{publicKey, subscriptions}` (VAPID) |
| POST | `/api/push/subscribe` | `{subscription, label}` | stores a `PushSubscription` (https endpoint + keys); from a phone through the relay it is tied to that phone and goes when the phone is removed |
| POST | `/api/push/unsubscribe` | `{endpoint}` | |
| POST | `/api/push/test` | `{endpoint?}` | `{sent, failed, removed}`; 404/410 from the push service drops the subscription. With `endpoint`: that Web Push subscription; from the iPhone app (through the relay): that phone; from the Mac: every subscription and every iPhone app |
| POST | `/api/push/apns` | `{token, topic, sandbox, key}` | the Real iPhone app turns on its notifications: its APNs device token (hex), its bundle id, `sandbox` for a development build, and a 32-byte key (base64) the notifications are sealed with. Only a phone through the relay (403 `relay_only`); 400 `bad_push_registration` |
| DELETE | `/api/push/apns` | | that phone turns them off (also when it forgets the Mac) |
| GET | `/api/health` | | `{ok, version, features: {journalActions, sessionSearch, proactive}}`: `features` says which features with a switch are on |
| GET | `/api/proactive` | | `{spaces, projects, muted, quiet, moments, today, looking, learned}`: the levels, the kinds muted per Space, quiet hours, the moments shown, back later or answered in the last 7 days (newest first), today's looks and their cost per Space, the Spaces being looked at now, what each Space's kinds have taught it. 404 `feature_off` when `features.proactive` is false |
| PUT | `/api/proactive/level` | `{spaceId, projectId?, level}` | `level` is `off` \| `light` \| `medium` \| `high`; a project's `null` follows its Space (400 `bad_level`). Kept in state.json; broadcasts `{type:'proactive', proactive}`. Returns the snapshot |
| PUT | `/api/proactive/quiet` | `{quiet: {from, to} \| null}` | Quiet hours, whole hours 0–23 (`from > to` spans midnight); `null` turns them off (400 `bad_quiet`) |
| POST | `/api/proactive/unmute` | `{spaceId, kind}` | Takes back a "No more like this": the kind is proposed in the Space again |
| POST | `/api/proactive/run` | `{spaceId}` | One judge call for that Space now (400 `bad_space`), past the 20-minute gap; the gate still decides what is shown. `{moments, costUsd, model, silentReason}` or `{skipped}` |
| POST | `/api/proactive/moments/:id/yes` | `{edit?, started?}` | The Yes. `{action: 'send'\|'draft'\|'new_chat', agentId, spaceId, projectId, draft, name, moment}`. `send`: the server sends the draft into the chat and submits it, as `/api/agents/:id/send` with `submit: true` does for the composer: a running chat gets it at once, a stopped one is woken first (Claude resumed, Codex started with it), a working one takes it the way it takes a message sent while it works (Claude Code and Codex queue it). The chat then gets `proactiveAt`. It becomes `draft` (nothing sent; the page types it into the chat's field) with `edit: true`, for a draft that ends on a blank (`…`, written by earlier judges for `owed`), or when the chat waits on its own question (needs input). `new_chat` (an idea) only answers the plan and the moment keeps waiting; the New chat form sends Yes again with `started` (the new chat's id) once it created the chat, which takes the idea and makes that chat the one that asks for its rating. (409 `chat_working` is no longer returned: a working chat gets the message), 409 `answering` while an earlier Yes is still being sent (a phone that lost its connection may ask twice; it is sent once), 409 `answered`, 404 `not_found` |
| POST | `/api/proactive/moments/:id/later` | `{until?}` | Back at `until` (ms, within 30 days; 400 `bad_time`), default in 3 hours, moved past quiet hours. A second Later on the same moment counts as a soft no |
| POST | `/api/proactive/moments/:id/no` | `{reason?, comment?}` | `reason`: `done` (already done), `not_useful` (default), `mute` (no more of this kind in this Space) (400 `bad_reason`). Not shown again for 14 days; the comment goes to the Space's profile the judge reads |
| POST | `/api/proactive/moments/:id/seen` | | The card was on screen (an unanswered seen moment is a weak no when it expires) |
| POST | `/api/proactive/moments/:id/closed` | | Its notification was closed unopened (a weak "not now") |
| POST | `/api/proactive/moments/:id/feedback` | `{rating?: 0–5, comment?}` | 400 `bad_rating`. Kept on the moment and in the log; a comment goes to the Space's profile |
| GET | `/api/tidy` | `look=1` | "Tidy Up": `{days: 0\|7\|14\|30, auto, snoozedUntil, items: [{id, reason: "folder"\|"try"\|"quiet"}], last: {id, at, count, auto}\|null}`. `items` is empty with `auto` on or `days: 0`, unless `look` (the user asked). `/ws/events` sends `{type:'tidy'}` when it changed |
| PUT | `/api/tidy` | `{days?, auto?}` | The view. 400 `bad_period`, `bad_setting` |
| POST | `/api/tidy/snooze` | | Not Now: the card stays away for 30 days. The view |
| PUT | `/api/tidy/held` | `{client, window, ids, viewing}` | What one window holds (tabs, Walls, unsent text, finished and not looked at) and shows. Kept in state.json; another computer's chats are passed on to it. 400 `bad_report` |
| POST | `/api/tidy/archive` | `{ids, keep?}` | Archives each chat the rules allow at that moment; `keep`: unticked in Review. `{agents, tidy, last, archived, skipped}`; `last` is null when nothing was archived |
| POST | `/api/tidy/undo` | `{id}` | Brings the batch back. `{agents, tidy}`; twice is fine; 409 `undo_gone` for an older batch |
| GET | `/api/archive` | | `{claudeDays, chats: [Agent & {canDelete, subs, why}]}`, also chats past the list's age. `subs`: its sub-agents' chats, which go with it; `why`: why it cannot be deleted now (null: its agent has no command) |
| POST | `/api/archive/restore` | `{ids}` | Unarchive several. `{agents, tidy}` |
| POST | `/api/archive/delete` | `{ids}` | Deletes archived chats with their agents' own commands. `{agents, tidy, deleted: [id], failed: [{id, name, message}]}` |
| GET | `/api/about` | | `{version, system: {os: "macos"\|"windows"\|"linux", version, arch, distro?}, agents: [{agent, version\|null}]}` for Send Feedback (version and system only) and Report a Problem: read from files (`lib/about.js`), no agent is started; an agent's version is null when its install does not show it |
| POST | `/api/feedback` | `{id, text, email: string\|null, about}` | `{ok}` once the author's Worker has stored it. Sends exactly these four fields to the author's Worker, `https://feedback.real-agents.dev/` (`lib/feedback.js`; `ORBIT_FEEDBACK_URL` names another or `off`), only on the person's Send. 404 `feedback_off` (no address), 400 `feedback_empty` / `feedback_too_long` (over 5,000 characters) / `feedback_refused`, 429 `feedback_too_many`, 502 `feedback_unreachable`. The same `id` twice is one message |
| GET | `/api/star` | | `{starred: true\|false\|null, url}`: `gh api user/starred/RazinAleksandr/real-app` with the user's own GitHub CLI (`ORBIT_GH_BIN`); null when gh is missing or signed out. The UI asks only right before it would show the "Enjoying Real?" card |
| POST | `/api/star` | | `{ok, url}`: `gh api -X PUT user/starred/…`, only on the user's click (the card, or Settings → About) |
| GET | `/api/accounts` | | `{accounts: Account[], loginChanges: LoginChange[]}`: Claude and Codex accounts plus the shared Google account when `agy` is installed. Claude and Codex use cached `claude auth status` / `codex login status` (refreshed in the background every 5 min, and as soon as the login named in a Claude folder's `.claude.json`, its `oauthAccount` e-mail and organization, is another one: a stat per folder, no `claude` run). `loginChanges`: Claude account folders now signed in to another login than the one Real knows (below) |
| POST | `/api/accounts/login-changes/:id/keep` | | `{ok}`: the new login is that folder's login from now on (`account_login_resolved`); settled already → 404 `not_found` |
| PUT | `/api/spaces/:id/account` | `{account: "default"\|"<accountId>"\|"new", agent?: "claude"\|"codex"}` | `{ok, account}`: Claude runs `ctx account` (without `ctx`, on Windows, the server writes `claude_config_dir` in contexts.json itself; `new`: `~/.claude-accounts/<space>` with the shared settings linked to `~/.claude`); Codex writes `codex_home` in contexts.json (`new`: `~/.codex-accounts/<space>`, with config.toml, AGENTS.md, skills, plugins, prompts and rules linked to `~/.codex`); broadcasts `{type:"spaces"}` |
| POST | `/api/accounts/provider` | `{baseUrl, token, model?, name?, id?}` | `{account}`: a Claude account on another provider. A new folder in `~/.claude-accounts` named after `name` or the address's domain (`deepseek`, `deepseek-2`, …; a name another account or an agent has, such as `codex`, gets the next number), with the shared items linked as for any account except `settings.json`: its own copy of `~/.claude/settings.json` (mode 0600) whose `env` gets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_MODEL` (left out when empty) and loses `ANTHROPIC_API_KEY`. `id` (as `/api/accounts` lists it) changes such an account; without `token` the key is kept. The key is never sent back. `{type:"spaces"}` is broadcast. 400 `bad_provider` (no http(s) address, no key, a key with spaces), 404 `not_found` |
| POST | `/api/accounts/:id/login` | `{email?, sso?, agent?}` | `{loginId, accountId, account}`: `agy login`, `claude auth login` (or `codex login`, one at a time: it listens on a fixed local port) in a PTY with that account. On an account that is already signed in (Sign In Again…) the login is done when the saved login changes or the CLI exits 0; a failed or cancelled one leaves the old login. `:id` = `new` adds an account (Add Account…): a new folder `account-<n>` in `~/.claude-accounts` (`agent:"codex"`: `~/.codex-accounts`), with the shared items linked like `ctx account --new`, signed in from scratch; no other folder or login is touched, and the browser's sign-in page picks the organization. If that sign-in fails or is cancelled the folder is removed again and `{type:"spaces"}` is broadcast. 400 `bad_agent`, `not_installed`, `sign_in_in_terminal` (Qwen Code, Kimi Code, OpenCode: they sign in inside their chat) |
| GET | `/api/logins/:loginId` | | `{state: starting\|waiting\|done\|failed\|cancelled, url, needsCode, deviceCode, output, account}`. `deviceCode`: the one-time code of `codex login --device-auth` (headless server), to type on `url` |
| POST | `/api/logins/:loginId/code` | `{code}` | `{ok}`: types the code into the login |
| DELETE | `/api/logins/:loginId` | | `{ok}`: cancels |

Claude Code and Codex create and resume requests return `401 {error:"not_signed_in", agent, account}` when the target account is signed out.
`codex login status` only says a login is saved: when a Codex session prints that its token can no longer be refreshed,
the account counts as signed out (`problem:"expired"`, `{type:"spaces"}` is broadcast) until auth.json is written again.
Without the agent's CLI they return `400 {error:"not_installed", agent, message}`; the message has the install command.
Claude Code refuses `--dangerously-skip-permissions` in the background until the user has accepted its warning in its own
window (`skipDangerousModePermissionPrompt` in the account's `settings.json`). A start, a branch and a resume then return `409
{error:"permissions_not_accepted", agent, where, command, accept, message}`: `accept` is the key of a terminal with the
warning, below; `command` shows the warning, with `CLAUDE_CONFIG_DIR`
for an account of its own, and `where` is "a terminal" or "PowerShell". Real never accepts it for the user.

### Permissions of new chats

`lib/permissions.js`. A chat starts with `ask`, `auto` or `full`: the one in `POST /api/agents`, else the default in
config.json (`permissions`), so ⌘K, ⌥Space, the `orbit` CLI, notes, the proactive layer, the iPhone app and other clients
that name none use the default of the computer the chat runs on. A mode the agent does not have here is 400
`bad_permissions`.

| Agent | `ask` | `auto` | `full` |
|---|---|---|---|
| Claude Code | `--permission-mode default` | `--permission-mode auto` | `--dangerously-skip-permissions` |
| Codex | `-s read-only -a on-request -c approvals_reviewer="user"` | `--approve-for-me` | `--dangerously-bypass-approvals-and-sandbox` |
| Antigravity | `--settings` `agentMode:""`, `toolPermission:"request-review"` | the same with `agentMode:"auto"` | `--dangerously-skip-permissions` |
| Qwen Code | `--approval-mode default` | `--approval-mode auto` | `--approval-mode yolo` |
| Kimi Code | none (not offered when its config.toml has another `default_permission_mode`) | `--yolo` | `--auto` |
| OpenCode | no choice at its start: nothing is passed | | |
| Orbit | `--mode ask` | `--mode auto` | `--mode full` |

- **Auto that is not available** (account, plan, model, policy): Claude Code and Antigravity start in their asking mode by
  themselves. Codex refuses; Real starts it again with `ask`.
- **First start of a version with this choice**, before the server writes anything: a Real that was used before (anything
  but logs in `ORBIT_HOME`, or a Space in contexts.json) gets `permissions: "kept"`: Claude Code and Codex start with
  Full Access as before, the other agents with nothing passed. Otherwise it is `"auto"`. Choosing a default replaces it.
- **`claudeArgs` and `codexArgs`** in config.json are used as they are instead, and that agent offers no choice.
- **Later starts.** A Claude job keeps its options (resume, Branch…). A Claude chat no job knows gets the flag of Full
  Access when it was created with it (or the default is Full Access and nothing is recorded); otherwise no flag, and
  Claude Code restores the mode from the transcript. A Codex thread and a Kimi session keep theirs. Qwen Code, Orbit
  and Antigravity get the recorded one again. Nothing in Real shows a chat's current mode: Shift+Tab changes it in the terminal.
- `GET /api/permissions` → `{mode, agents: {[kind]: {modes, mode, custom?}}}` (`?space=`: of that Space's computer).
  `modes` is empty for an agent without a choice; `mode: null`: it starts as it is set up itself; `custom`: config.json has
  its arguments. `PUT` `{mode}` sets the default and broadcasts `{type:"permissions"}`.
- **`/ws/term?accept=<key>&cols=&rows=`** (`&space=` for another computer): Claude Code's warning, `claude
  --dangerously-skip-permissions` for the refused chat's account in its folder (`lib/accept.js`). The user answers it; Real
  only watches the account's settings and then ends that Claude. Closes with 4200 when accepted, 1000 when not, 4404 for
  an unknown key. A key works until the warning is accepted, for an hour at most.

**Google Antigravity** uses the same server PTY and terminal WebSocket as Codex. The local `agy` executable
(`ORBIT_AGY_BIN` overrides it) reports sign-in through `agy login --status`. All Spaces use one Google account.
`POST /api/accounts/antigravity/login` starts `agy login` in the same browser sign-in flow as Codex. Separate
account folders and per-Space switching are available only for Claude Code and Codex. Usage shows quota by model
group from `agy usage --json`, with reset times and percentage used. The Google card omits daily and weekly
token totals. Setup, permissions and workspace trust stay in the Google terminal.
Missing CLI returns `not_installed`, an invalid agent returns `bad_agent`, and a failed
terminal launch returns `start_failed`. Branch, VS Code attach and programmatic trust return `not_supported`.

Real starts `agy` in the selected folder with an optional `--prompt-interactive=<text>` (one argument, so a prompt
that starts with a dash is not read as a flag). Its session-only title command
reports the native conversation ID, activity, pending tool confirmations, background tasks and running subagents.
Until the first message the ID is temporary (`pending: true`). The existing `agent_renamed` event moves the
tab, flags and journal links to the conversation ID. A stopped conversation resumes with
`agy --conversation <id>`. Real remembers the working folder and start time for conversations it opens. The
Chat view and history search read user requests and visible model replies from the CLI's JSONL logs. The Chat
view also includes tool calls. An idle report with running tasks, queued input or active subagents stays
`working`. An approval prompt takes priority as `needs_input`. An unrecognized state stays `unknown`.

**Qwen Code** (`lib/qwen.js`) uses the same server PTY and terminal WebSocket. The local `qwen` executable
(`ORBIT_QWEN_BIN` overrides it) has no sign-in command: it is set up inside its chat with `/auth`, which writes
`~/.qwen/settings.json` (`QWEN_HOME` moves the folder). The account `qwen` is signed in when that file names an auth type;
its label is the model it runs, and it has `signIn: "terminal"`, so `POST /api/accounts/qwen/login` returns 400
`sign_in_in_terminal`. Like Antigravity, all Spaces use it, and Usage shows no card for it (Qwen reports no limits).
Real starts a new chat with a session id of its own (`--session-id <uuid>`), so the chat has its id at once, and the first
message as `--prompt-interactive=<text>` (one argument, so a message that starts with a dash is not read as a flag); a stopped chat resumes with `qwen --resume <id>` in its folder. Qwen reports its
state through OSC 7501 (`PI_PROGRAM_STATUS=1`): `working`, `blocked` (`needs_input`), `done`/`idle` and `error`;
reports of a subagent (`id=`) are ignored. The first idle report and a quiet screen mean its prompt takes input, so a
message sent to a stopped chat is typed only then. Every chat in `~/.qwen/projects/*/chats/*.jsonl` is listed (the
folder is in each record; a title set with `/rename` is the name), shown in the Chat view with its tool calls and
indexed for search. A chat that a `qwen` outside Real holds (`~/.qwen/sessions/<pid>.json`) is `live_elsewhere`; Move
here ends that process and resumes the chat. A chat Real opened and closed before its first message is dropped.
Branch, VS Code attach and programmatic trust return `not_supported`.

**Kimi Code** (`lib/kimi.js`) runs the same way. The local `kimi` executable (`ORBIT_KIMI_BIN` overrides it) keeps its
setup, sessions and locks in `~/.kimi-code` (`KIMI_CODE_HOME` moves it). The account `kimi` is signed in when a `/login`
is saved in `credentials/` or `config.toml` gives a provider's `api_key`; its label is `default_model`, it has
`signIn: "terminal"`, and Usage shows no card for it. Real starts it with `PI_PROGRAM_STATUS=1` (OSC 7501, read as for
Qwen Code) and `KIMI_CODE_NO_AUTO_UPDATE=1`. Kimi makes a session only at its first message and takes no id from the
caller, so a new chat has a temporary id (`pending: true`) until then; Real types the first message once Kimi's prompt
takes input, after the folder trust question when Kimi asks it (the chat is `needs_input` meanwhile). The session's id
(`session_<uuid>`) comes from the lock Kimi holds for an open session, `locks/sessions/<id>.lock`, which names the PTY's
own pid; `agent_renamed` then moves the tab, flags and journal links to it, and again when `/new` or `/resume` in the
terminal switches the process to another session. A stopped chat resumes with `kimi --session <id>` in its folder. Every
session in `sessions/*/session_*/` that Kimi has not archived is listed (folder and a title the user set from
`state.json`, the conversation from `agents/main/wire.jsonl`: the user's prompts, visible replies and tool calls), shown in
the Chat view and indexed for search. A session whose lock another live process holds is `live_elsewhere`; Move here
ends that process and resumes it. Branch, VS Code attach and programmatic trust return `not_supported`.

**OpenCode** (`lib/opencode.js`) runs the same way, version 2 only (`--version` prints `opencode v2…`; a bare `1.x` gives
the account `problem: "outdated"`, and a new chat 400 `not_installed`). The local `opencode` executable
(`ORBIT_OPENCODE_BIN` overrides it) is a client of one OpenCode service per user, where the chats run and are stored, in
`$XDG_DATA_HOME/opencode/opencode.db` (default `~/.local/share/opencode`, `OPENCODE_DB` moves it). The account `opencode`
is always set up (OpenCode has free models; providers are connected with `/connect` in its chat); its label is `model`
from `opencode.json[c]` in `~/.config/opencode` (`XDG_CONFIG_HOME`, `OPENCODE_CONFIG_DIR`), it has `signIn: "terminal"`,
and Usage shows no card for it. Real starts it with `OPENCODE_DISABLE_AUTOUPDATE=1` and without its own `ORBIT_*`
variables (the first terminal starts the shared service with its environment). A new chat gets an id from Real shaped like
OpenCode's (`ses_` + 12 hex digits of descending time + 14 letters or digits) and starts with `--session <id>
--prompt=<text>`; OpenCode submits the prompt and makes the session under that id at the first message. A stopped chat
resumes with `opencode -s <id>`. Status comes from OpenCode's own OSC 7501 reports (the ones without a session id).
Closing a terminal does not end a turn in the service, so Stop on a working or waiting chat first asks the service to
interrupt it (`POST <url>/api/session/<id>/interrupt`, Basic `opencode:<password>`, both from
`$XDG_STATE_HOME/opencode/service.json`). Real reads `opencode.db` read-only: every session in `session_v2` that is not a
sub-agent's (`parent_id`) or archived is listed in its `directory`; its finished messages (the user's prompts, visible
replies and tool calls from `session_message` and `session_part`, not thinking or text OpenCode adds) are copied as JSONL
to `ORBIT_HOME/cache/opencode/<id>.jsonl`, which the Chat view, search and the rest read like any transcript. The copy
grows as the chat goes on, starts again when OpenCode takes messages back (`/undo`), and goes with the session. A chat may
be open in several OpenCode terminals at once, so there is no `live_elsewhere` for it. Branch, VS Code attach and
programmatic trust return `not_supported`.

**Orbit** (`lib/orbit-agent.js`; [its repository](https://github.com/RazinAleksandr/orbit-agent)) runs the same way. The local
`orbit-agent` executable (`ORBIT_AGENT_BIN` overrides it) keeps its settings and chats in `~/.orbit-agent`
(`ORBIT_AGENT_HOME` moves it). It is not Real's own `orbit` command or `~/.config/orbit`. The account `orbit` comes from
`orbit-agent status`, one JSON line `{signedIn, provider, model, effort, mode}`: its label is the model. Orbit has no
sign-in of its own (it uses the ChatGPT sign-in of Codex, or an API key in its `config.json`), so it has
`signIn: "terminal"`, `POST /api/accounts/orbit/login` returns 400 `sign_in_in_terminal` with what to do, and Usage shows
no card for it. Real starts it without its own `ORBIT_*` variables, except `ORBIT_AGENT_*` and `ORBIT_CODEX_BIN`. A new chat
starts with `--session-id <uuid>` and `--prompt-interactive=<text>`; a stopped one resumes with `--resume <uuid>`. Status
comes from OSC 7501. `blocked:kind=question` is `needs_input` too, but its prompt still takes a message: Orbit asks about
something it noticed while nothing was running. At an approval (`blocked:kind=approval`)
Orbit takes a sent `y`, `yes`, `ok` or `да` as a yes; any other text refuses, and words that are not a plain no then reach
it as a message. Every chat in `sessions/<uuid>.jsonl` is listed (the first line names its
folder), shown in the Chat view with its tool calls and indexed for search; of a user message only `shown`, what the
person typed, is chat text. A running Orbit names its chat in `open/<pid>.json`: a chat another process holds is
`live_elsewhere`, and Move here ends that process and resumes it. After `/new` or `/resume` in the terminal,
`agent_renamed` moves the tab to the chat the process has open at its next message. Branch, VS Code attach and
programmatic trust return `not_supported`.

Codex sessions: Codex has no background service, so the server runs each Codex chat it opens as a `codex` TUI in a PTY
of its own (`lib/codex.js`), with the chat's [permissions](#permissions-of-new-chats) and
`check_for_update_on_startup=false`. An admin policy for Codex may allow only read-only and workspace-write; Codex then
refuses full access and exits at once. Real then starts it once more without that flag (Codex's own settings apply) and,
when that works, keeps doing so for that Codex account until the server restarts. A new Codex chat that exits before it
writes its session fails with 500 `create_failed` (Codex's output in `output`). Viewers share that PTY (a new one gets the output so far, then sets the size);
closing every view leaves it running; it ends with the server, and opening or messaging it again runs
`codex resume <id> [prompt]`. Imported history comes from `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl`
and `session_index.jsonl` of every Codex account (sub-agent and `codex exec` sessions are left out). Status: working /
needs_input / idle from app-server events while Real runs it. Only a successful root `turn/completed` produces a
Finished notification, deduplicated by `turnId`. An early idle snapshot, child turn, interruption, failure, stale scan
or lost connection cannot produce Finished. Lost connections and imported external history have `unknown` activity.
Active metadata comes from protocol events. The Chat view and imported history read the latest rollout for each
thread. After a rewind, `<thread>_<segment>.jsonl` continues that thread. Its `history_base` retains only the bytes
up to `end_byte_offset` in a previous segment of the same thread and account. A fork starts its own Chat view.
Its direct parent comes from `forkedFromId` or `forked_from_id`, even when the history points to a segment.
Before sending input, Real waits for the Codex prompt and 700 ms of quiet text. Cursor redraws do not restart the wait.
The shared backend starts lazily and exits after its last Real session. Stopping a chat interrupts only that thread.
Real talks to it, and its native terminals talk to Real, over Unix sockets in a private temporary folder; on Windows,
where Node has no Unix sockets, over `ws://127.0.0.1:<port>` with a random token each (Codex's capability token for the
backend, a bearer token Real checks for each terminal); `ORBIT_CODEX_TCP=1` picks that elsewhere, for tests.
Real refuses to kill an external shared backend (`409 shared_codex_backend`); close that chat in its original terminal.
An old Codex returns `400 codex_update_required` with its `version`, the `minimum` and an opaque `updateId`.
If Real cannot read the version, it returns `400 codex_version_failed` and offers no update. Older servers
without an `updateId` keep their manual instructions. Move here checks the version before closing the original terminal.
On **Update and Continue**, Real sends the id back to its server (including the machine suffix for a paired computer).
The server checks the version again, runs `codex update` only if still needed and verifies the result with
`codex --version`. All windows share one update per offer. The server waits up to 15 seconds per request and
allows three minutes for the update. Only after success does the client retry the original action once.

Resume still checks the rollout owner (409
`live_elsewhere` with `pid`) while a `codex` process holds the rollout open, so a chat idle in another terminal is never
started twice; Move here takes it over. Open in VS Code: 400.
Every `claude` call runs with the account's environment: create and resume use the Space's account, while stop and
attach use the account that runs the session.

**The Space brief** (`spaceBrief` in `spaces.js`): every chat Real starts, resumes or branches in a Space with a folder
is told, at launch, how the Space is laid out: "You are working in a Real Space "<title>" (<root>): an area of the
user's work. Each first-level folder of the Space is a project. Keep everything that belongs to a project (copies of
its repository, branches, data, notes) inside that project's folder; do not create new folders at the Space level
unless the user asks. This chat belongs to project <title> (<folder>)." (General chats: without the last sentence.)
Then Real's command line (`chatBrief` in `agents.js`): "Real's command line is `orbit` (<ORBIT_HOME/bin/orbit> when it
is not on PATH): `orbit agents --all` lists the user's chats in every Space …; `orbit send <name|id> "text" [--space S]`
sends one a message and starts it if it is stopped. When the user asks to tell, ask or give something to another chat,
send it with these instead of asking the user to paste it. `orbit help` lists the rest." A job started before keeps
the brief it was started with (a known resume adds no flags).
Nothing is written to the user's folders. Claude gets it as `--append-system-prompt` (not saved in the conversation,
so a resume does not repeat it; the job keeps it in `respawnFlags`, so a known resume, which adds no flags, and
Branch… keep it; a chat from history gets it when it resumes). Codex gets `-c developer_instructions="…"` on start
and resume (Codex writes them into the rollout once, and again only when they change); its TUI on `--remote` does not
pass `-c` to the app-server, so the gateway sets `developerInstructions` in the TUI's `thread/start`, `thread/resume`
and `thread/fork` for the launch thread. Switching to another thread does not inject the first project's brief.
Left out when `claudeArgs`
set a system prompt (`--append-system-prompt[-file]`, `--system-prompt[-file]`) or the Codex account's `config.toml`
sets `developer_instructions` (an override would replace them). Checked live (Claude Code 2.1.346, codex-cli
0.155.1): asked from the Space root to clone a repository and set up `main` and `deploy`, both agents put the copies
at the Space level without it and in the project's folder with it.

WebSocket:
- `/ws/events` sends `{"type":"spaces"}` when Spaces, their discovered projects or an account's sign-in state change.
  Clients reload `GET /api/spaces` and `GET /api/accounts`; the discovery cache is already fresh when the event is sent.
  An event sent before the socket opened is gone, so the page also reloads both once when it first connects.
- `/ws/term?agent=<sessionId>&cols=&rows=[&token=]`: a PTY running `claude attach <id8>` (the server resumes the agent first if
  it is dormant). Client→server text frames are raw input; JSON `{"type":"resize","cols":N,"rows":N}` resizes.
  Server→client frames are raw output. Closing the socket kills only the attach PTY. The server closes it with 1000 when
  the attach or the chat ended, 4xxx for a chat it cannot attach, and 1001 when the server itself stops. After 1001 or a
  drop without a word (1006) the web UI attaches again by itself once `/ws/events` is back and the chats are read
  anew: the terminals on screen whose chat still runs, the one with the keyboard first, three at a time, up to five
  tries in a row. What was typed meanwhile is sent once the chat has drawn itself. After any other code it waits for
  **Reconnect**.
- When the page opens and `/api/health` does not answer, the UI stays on "Connecting to Real…" and asks again every
  second until it does. The sample world opens by itself only under `npm run dev` with no server; a built page shows it
  only with `?fixtures=1`.
- `/ws/events[?token=]` pushes `{"type":"agents","agents":Agent[]}` whenever anything changes (a scan every 2 s and
  diff; an account's `claude agents --json` runs again only when its `sessions/*.json` or `jobs/*/state.json` change, a
  process it listed ends, its list is 30 s old, or after the user's own action: each run costs a tenth of a CPU second), and `{"type":"notify","agentId","kind":"needs_input"|"done","name"}` on transitions working→needs_input and working→idle/done for Claude. Codex notifications follow protocol events and include `turnId`.
  `{"type":"talk","source","target","at"}` when one chat writes to another (never the text).
  `{"type":"note","note":Note}` when a note is made, changed or placed; `{"type":"note","id","deleted":true}` when one is deleted;
  `{"type":"reminder","note":Note}` when a note's reminder comes (the page shows a toast, Real.app a notification).
  `{"type":"board","board":Board & {by, sceneChanged, elements?, files?}}` when a board is made, renamed, moved or saved
  (`by`: the saving editor's id, `"agent"` for `orbit sticky`; `elements`: the changed ones, left out above 64 KB: then
  an open board asks for the whole); `files`: ids of pictures that came.
  `{"type":"board","id","deleted":true}` when one is deleted.
  `{"type":"agent_renamed","from","to","reuse"?:true}` when the native Codex terminal switches threads
  (`/new`, `/resume`, `/fork`). The open tab follows the terminal. With `reuse` the destination already has a
  terminal and the old socket closes. Each saved chat keeps its ID, name, pin, location and history. A new
  fork inherits the source's logical Space and project and records its direct parent. If Codex resolves a symlink
  on the fork, Real keeps the source's path after confirming both paths lead to the same folder.
  `{"type":"account_login_changed","change":LoginChange}` when a Claude account folder is signed in to another login
  outside Real (Claude's `/login` in a chat signs in the chat's folder, for every Space and chat on it).
  `LoginChange = {id, accountId, label, spaces: [spaceId], from: {email, orgId, orgName}, to: {…}}`. The server keeps
  the last login it saw or the user kept for each Claude folder in `account-logins.json` (no tokens) and compares on
  every status check. The first login seen in a folder is not a change, nor is a sign-in made in Real (it becomes the
  known login). `{"type":"account_login_resolved","id"}` when it is settled: Keep, or the old login back. The UI shows
  a change once (ids seen kept in localStorage) as a toast that stays until a button is used: "Sign in to <old> again"
  opens Sign In Again for that folder, Keep calls the endpoint above.
  `{"type":"machines"}` when another machine is added, removed, renamed, or goes online or offline: clients reload
  `GET /api/machines`.

### <a id="machines"></a>Machines: other computers' Real in this one (`server/lib/machines.js`)

Real on another computer (a server, a Coder workspace, another Mac) shows here next to this Real's Spaces. This server
pairs with it through the relay as an ordinary device, with the link `orbit pair` prints there: the same Noise NK session against the key in the link, then its device token, as a phone. So the
other machine trusts it as much as a phone: it cannot make pairing codes there, reads files only inside that
machine's Spaces, and is removed there like a phone ("Real on <this Mac>" in its devices). The relay sees only
ciphertext; nothing new is trusted. The tokens are in `ORBIT_HOME/machines.json` (mode 0600:
`{machines: [{id: hostId, name, relay, key, token, device, ssh, addedAt, lastSeen}]}`); the client is
`server/lib/relay-client.js`, the one the relay web app uses.

- **Add Computer (`server/lib/ssh.js`).** The usual way in: pick a host of `~/.ssh/config` or type `user@host`,
  and this server fetches the link itself. It runs `ssh -T -o BatchMode=yes -o ConnectTimeout=10 <host> sh -c '…'` as
  the user, with the user's keys and agent and known hosts: no password is asked for or kept, an unknown host key is
  refused (accept it once with `ssh <host>` in Terminal), and the host must be a plain name (no option, no shell). On
  the host the script runs `orbit pair --json` (on `PATH` or `~/.local/bin/orbit`); signed in as root, where Real runs
  as an ordinary user, it runs the one `/home/*/.local/bin/orbit` there as its owner (`su - <user>`), and several such
  accounts → 409 `several_users` (connect as one of them). An `orbit` older than `--json` prints `Link: …`, which works
  the same. No `orbit` → 404 `no_real`. The link is one-time, as with `orbit pair`, travels on SSH's stdout and is
  never logged or shown; the machine is named after the host and keeps it (`ssh`). Real in Docker or a Coder
  workspace without SSH: paste the link `orbit pair` printed there instead (`POST /api/machines`).
- **Ids.** A Space or chat of another machine is `<id>~<m>`, `m` the first 8 characters of its hostId, and has
  `machine: m`; this machine's ids never change. Rewritten: a Space's `id`; a chat's `id`, `spaceId`, `folderSpaceId`,
  `parent`, `branchOf`; `agentId` wherever it names a chat (a page of messages, `notify`), `agent_renamed.from/to`.
  Project ids, paths and accounts stay that machine's. Its chats outside every Space keep `spaceId: "other"` and show
  in this Real's Other; its own Other is not listed.
- **Lists.** `GET /api/spaces` and `GET /api/agents` add each machine's last lists (kept while it is offline);
  `?all=1` asks the online ones again. `/ws/events` sends one `agents` list for all machines. `/api/graph`,
  `/api/notes`, `/api/usage`, `/api/accounts`, search and the router stay this machine's for now.
- **Routing.** `/api/agents/<id>~<m>[/…]`, `/api/spaces/<id>~<m>[/…]`, `GET /api/agents?space=<id>~<m>`,
  `POST /api/agents {spaceId: "<id>~<m>"}`, and New Space's Where (`POST /api/spaces {machine: m}`,
  `GET /api/dirs?machine=m`, `GET /api/folder?machine=m`) go to machine m with the suffix taken off its ids (body included) and the
  answer's ids rewritten; its errors come back as they are. A chat cannot move to another machine's Space (400
  `other_machine`). A machine that is not online → 503 `machine_offline`; an unknown short id → 404
  `unknown_machine`. `/ws/term?agent=<id>~<m>` opens that machine's `/ws/term` through the session and passes frames
  both ways as they are; offline it closes at once with 4503.
- **Events.** One `/ws/events` per online machine: its `agents` replace its part of the list, `spaces` reloads its
  Spaces, `agent_renamed`, `talk` and `notify` pass on with rewritten ids. A `notify` shows in this Real's windows and as this
  Mac's notification; phones hear from that machine directly (pair them with it), not twice through this one.
- **States.** `online`; `connecting`; `offline` (its Real is not on the relay, or the relay is out of reach after two
  tries; `lastSeen` is when it was last online); `failed` (it removed this Real: pair again). The session reconnects
  with a backoff; once ready, the lists are read again and the events reopened.
- **UI.** The user-facing word is **Computer** (Add Computer…, Settings → Computers, "Where: This Mac / grace"); the
  code keeps `machine`. **Add Computer…** is next to New Space… and Connect Phone…: in the menu of the activity bar's +,
  New Space's Where, its Spaces' context menu, the start panel and home screen before the first Space, the home
  screen's New Space card and the palette (Computers: Add Computer…; not on the phone's web page). Its dialog lists the
  SSH hosts (a connected one says Connected), a `user@host` field, the error of the last try (no Real there: a link to
  the self-hosting docs) and "Paste a link instead" for hosts without SSH. Connected, the dialog closes: a computer
  with Spaces opens its first one; one without Spaces (or one added from Where) opens New Space with Where set to it.
  This dialog and Connect Phone take the keyboard as they open (the host field, Done), so nothing typed reaches the
  chat under them, and give it back when they close (`useFocusReturn`); a chat's terminal does not take it from them.
  Tab and Shift+Tab go around their own controls (`keepTabInside`, one listener for every window over the page), and
  the app's shortcuts (Cmd+1–9, K, N, W, …) do nothing under them (`windowOpen`). On the phone's page Cmd+K still
  opens Go to Chat over a note, a chat's notes and a file.
  **New Space → Where**: a list of This Mac (This PC on Windows, "This computer" on a server's page), then each computer by name (one that
  is not online is greyed with its state, "grace · offline", and cannot be picked), then the hosts of `~/.ssh/config`
  not added yet (`GET /api/machines/hosts`; one whose computer is added, by its `ssh` or under the same name, shows
  once, as the computer), by alias with `user@hostName` in grey; then Add Computer… for a host not in the config or a
  pairing link (Esc there comes back to New Space with its name). ↑ ↓ walk the list. Picking a host connects it in the
  dialog (`POST /api/machines/connect`, "Connecting to build-box…", the other rows wait) and picks it; its error stays
  under its row (with the docs link for `no_real`) and the host can be picked again. Not through the relay or on the
  phone. Picking a computer clears the folder; Choose… then opens the folder browser on that
  computer (`GET /api/dirs?machine=`, also in Real.app), the folder check asks it, and the suggestions are its chats'
  folders. Settings → Computers lists the computers (a status dot, the state, its Real version), with Rename… (in
  place), Remove (a second click confirms), Add Computer… and Connect Phone….
  A Space of another machine has a small globe on its activity bar tile, coloured by the machine's state (online
  green, connecting blue, offline grey), and its machine's name in grey after its title in the sidebar header, on its
  home card and in the activity bar's tooltip; offline, the activity bar dims it and the name reads "Homelab · Offline, last seen 5m ago". Its chats get no Open
  in VS Code; its Space's windows and account chips are that machine's (not opened or changed here); a file link
  opens read-only through `/api/m/<m>/files` (no Quick Look, Finder or VS Code: the file is not on this Mac). Fixtures:
  `?fixtures=1&machines=1` adds Homelab with the Space Lab; its SSH hosts are homelab (connected), build-box (connects
  with no Space, so New Space opens on it; its home has `~/projects/api`) and gpu (no Real); any pairing link adds
  the offline "Build box".
- **Connect Phone…** (`PhoneDialog.jsx`, in the + menu, Settings → Computers and the palette; also on a server's own
  page): the one place with the pairing QR of the phone apps (iPhone and Android). The palette finds it by
  "iPhone" and "Android" too: iPhone apps from before the rename say Connect iPhone…. Opening it turns the relay on if it is off (the
  Remote panel's Use from anywhere, the same switch), then shows the QR, its countdown, the copy-link button and the
  paired phones with Remove (the Remote panel's `RelaySection`). The iPhone and the phone web page name it: "On your
  Mac: + → Connect Phone…".
- **Federation is one step.** A machine's own machines are not listed here, and `/api/m/` is not passed on.

## <a id="closed-spaces"></a>Closed Spaces (`server/lib/closed-spaces.js`, `caller.js`, `routes.js`)

`Space.closed`: agents of other Spaces do not see the Space's chats, projects, notes and boards through Real and cannot
write there. Off at first; while no Space is closed nothing below runs. It guards against mistakes, not against a
hostile agent: every agent runs as the same user, reads the files on the disk and could act as the person.

- **Who asks.** Only loopback requests that did not come through the relay are looked at; a phone or another computer is
  a person (that computer's Real asked its own agents). The server finds the process at the other end of the connection
  (`lsof` on a Mac, `/proc` on Linux) and its ancestors. A chat's pid among them is that chat, whatever the request
  says. An agent whose chat cannot be told (Codex and OpenCode run many chats in one process) is the one named in
  `x-real-chat`, which `orbit` sends (`ORBIT_AGENT_ID`, `CODEX_THREAD_ID` or `CLAUDE_CODE_SESSION_ID`), else an unknown
  agent, in no Space. No agent among them and no name: a person (the page, a terminal). A process that cannot be found
  counts as an unknown agent unless the request is a page's. On Windows there is only the name.
- **What it reaches.** `routes.js` lists every route with what it touches; a route without a line is refused to a limited
  agent and fails `test/closed-spaces.mjs`. Ids and paths in the query and the body are checked the same way for every
  route. Lists leave the closed Space out, by name it is not found, by id or path it is 403 `space_closed`. Routes about
  all Spaces at once (`/ws/events`, usage, accounts, Codex updates, Proactive, the router, remote access and pairing) are 403
  `person_only` for every agent while a Space is closed.
- **Which Space.** The one a chat is shown in (`spaceId`); moving a chat across a closed border is the person's. The way
  out stays open: a closed Space's chats see the others and can write there.
- **Kept** in `ORBIT_HOME/closed-spaces.json` (`{closed: [{id, folders}]}`), so the rule outlives removing the Space: its
  chats in Other stay closed, and a Space made of the same folder is closed. A file that does not read closes every
  Space to agents of others.
- **Other computers.** Their Spaces carry `closed` too, and this Real applies it to its own agents. A Real older than this
  does not.

## Chat search (`server/lib/history-*.js`)

- **What is searched**: the name, project and Space of every chat the registry knows (older ones and the Other Space
  included), and the conversation text of its transcript: Claude prompts (`promptText`) and replies (`text` blocks,
  not side chains), Codex user and agent messages. Never thinking, tool calls or their output, or pasted images. A
  message keeps its first 60,000 characters, in parts of about 3,000 so a passage can be found in it. The records
  `/branch` copied (`forkedFrom`) belong to the chat they came from when that one is known; for Codex, the records
  from before the branch.
- **Index**: `ORBIT_HOME/cache/chat-search.sqlite`, SQLite FTS5 through `node:sqlite` (Node 22, no native module):
  per message its stems and, for words of four letters or more, a consonant key per alphabet (`lat`, `cyr`) so a
  loanword matches in the other alphabet (*скриншот* / *screenshot*, *деплой* / *deployed*). The key drops the
  endings of both languages (English plural, *-ed*, *-ing*; Russian case endings, *-ировать*, *-инг*: *тестирование* /
  *tested*, *мониторинг* / *monitoring*) and spells English the way Russian borrows it (*-tion* / *-ция*, a final
  *-ce* / *-с*, *dg* / *дж*: *интеграция*, *интерфейс*, *бюджет*); *ц* is a sound of its own, so *-ция* does not meet
  every *-к*. A transcript is read from
  the byte offset where the last pass stopped, through one 1 MB buffer; a record still being written waits for its
  newline; a file that was replaced or cut is read again; one that is gone leaves the index. A record over 4 MB is
  skipped, and images are cut out of a record before it is parsed. The format version is in `user_version`: another
  one builds the index again. 2.5 GB of transcripts (225 files, 13,000 messages) make a 27 MB index, built in
  3.4 s; a pass after that reads only what was added.
- **Worker** (`history-worker.js`): starts on the first search, with a 16 MB JavaScript heap, and stops after a minute
  without one (`ORBIT_SEARCH_IDLE_MS`). A search waits up to 1.5 s for the pass to finish, else answers from what is
  read so far with `indexing`. Counting and picking the best message are SQL (`GROUP BY`, a temporary table on disk),
  so memory does not follow the number of matches or the size of the history: `test/history-memory.mjs` checks it on
  a synthetic history four times larger.
- **Words** (`history-text.js`): case, *ё* and accents folded; light Russian and English stemming (endings, plurals;
  a stem of five letters or more also matches longer words); words that only say "search" (*where, chat, find, где,
  чат, найди*, …) are dropped; a short list of common work words in Russian and English stands for each other
  (*ссылка* / *link*, *файл* / *file*, *почта* / *mail*), with the words of software work a key cannot join: short
  loanwords (*лог* / *log*, *баг*, *кэш*, *пуш*, *фича*, *ревью*) and Russian terms (*выкатить* / *deploy*, *откат* /
  *rollback*, *окружение* / *environment*); a word of the list is found in its other forms too, either way
  (*деплоя*, *кэшировать*; *deployment*, *caching*). With `prefix`, the last word may be the start of a word (of a hyphenated one, its last part: *write-te* finds
  *write-tests*).
- **Ranking** (`history-rank.js`, the same code in the fixture world): the sum of two shares of the query, each from 0
  to 1, rarer words weighing more: what the chat is about (BM25F over the chat as one document: a word of its name
  counts in full; prompts count 1.5, replies 1, a word counted once per message, longer chats normalised), and its
  best message (the share of the query in one message, or in the name). A long coordinating chat that mentions
  everything now and then does not outrank the chat whose messages keep coming back to the words. Ties: newest first.
- **Router**: `/api/route` searches the request among its candidates (`ids`, waiting up to 0.8 s) and puts the chats
  whose history matches first in its prompt and its fallback.

## CLI for chats (`server/bin/orbit.js`; Orbit was the app's first name)

The server writes `ORBIT_HOME/bin/orbit` (`orbit.cmd` on Windows) at every start (`util.js writeCliCommand`): it runs
this server's `orbit.js` with the Node that runs the server (Real.app's bundled one) and sets `ORBIT_URL` (this
server's address) and `ORBIT_HOME` (its token, when headless) unless the caller set them. That folder is on the server's PATH, so the chats and terminals Real starts have
`orbit`; a Claude chat runs under Claude's background service, whose environment is that of whoever started it, so the
chat brief (below) also gives the full path. A source checkout can still link `~/.local/bin/orbit`.

`orbit agents [--space S] [--json]` · `orbit new --space S [--project P] --name N [--prompt T]` (records `parent` = `$ORBIT_AGENT_ID`) ·
`orbit send <name|id> "text" [--space S] [--json]` (submits, through `POST /api/agents/:id/send` as the composer does: a
stopped chat is started (`via: "resume"`), a working one gets it typed in and Claude queues it; it prints what
happened: `Sent to «X» (Personal · site); it was stopped, now running.`) · `orbit tail <name|id>` (= `claude logs`) · `orbit spaces`.
`orbit notes [--space S] [--project P|general] [--chat NAME|ID] [--all] [--search T] [--json]`: the Journal notes about
the place (by default the cwd's Space and project; `--chat`: that chat's project), with attachment paths ·
`orbit note "text" [--space] [--project] [--chat] [--attach FILE]...` (`--chat`: into that chat's project; `--attach`: copies files
into it) · `orbit note --to ID --attach FILE...` (files into a note). With them any chat is the journal's assistant: asked
"put the invoice files of project X in a note" or "collect this week's notes on real-app", it reads and writes notes ·
`orbit boards [--space S] [--project P|general] [--all] [--json]`: the boards of the place (by default the cwd's) ·
`orbit board <id|title> [--json]`: its `board.md` (words in reading order, arrows, the picture's path), `--json` the
Excalidraw scene · `orbit sticky <id|title> "text" ["text"…] [--to LABEL]`: sticky notes onto it. ·
`orbit access [--url U]`: a 6-digit sign-in code and the `#token=` link (`--url` or `ORBIT_PUBLIC_URL` as its base) ·
`orbit pair [--json]`: turns the relay on (`POST /api/relay`) and prints a fresh pairing link (`POST /api/relay/pair`): a
terminal QR code, the link under it (`Link: …`) and "Scan with Real on your iPhone: Add Computer → Scan." (in an SSH
app on the iPhone itself: copy the link, Add Computer → Paste Link), for a server without a Mac, or to paste in Add
Computer… in Real on a Mac; `--json` prints only `{link, expiresAt, relay}` (what Add Computer reads over SSH) ·
`orbit serve`: Real as a server in this terminal (`ORBIT_HEADLESS=1`). A server's first start with nothing paired
(headless, no device on the relay) turns the relay on and prints the same text to its log (`docker compose logs`,
`journalctl --user -u real`, `orbit serve`); later starts print nothing (`server/lib/pair-text.js`).
The CLI sends the token from `config.json` (or `ORBIT_TOKEN`) and the chat it runs in as `x-real-chat` ([Closed Spaces](#closed-spaces)); a headless server wants it from loopback too.
These are thin HTTP clients of the server. A chat is found by name or id in every Space (`--space` by id or title
narrows `send` and `tail`); an ambiguous name is an error listing the matches with Space · project and status. Any chat
can use them when asked ("start a chat in alpha for …", "give this to the chat site-chat").

**No report** (`lib/no-report.js`): a chat gave work to another (`orbit new` with a first message, `orbit send`) and that
one stopped without writing back. Real types one short message into the lead chat, as `orbit send` would: which chat, what
happened and the last line of its reply as a quotation. It says that it is automatic and that nothing needs doing.
- *When*: one minute after the chat failed or its process went away in the middle of a turn; 10 minutes after its turn
  ended, only if the request began that turn. Working again starts over. Chats of one lead that stopped before the first
  is due share its message; a failure does not wait for those that only finished.
- *Silent* when it reported, works, or waits for a person (needs input, Claude's `blocked`, a last reply that ends with
  `?`); when a person stopped or archived it, interrupted its turn (Claude, Codex) or wrote to it since (its last
  prompt is no longer the request); when Claude left a command, a subagent or a monitor running; when the lead is stopped,
  failed or archived (it is not woken, nor told later). A lead with an open question gets it after the answer.
- *Once*: only the lead hears of its helper, never the other way, and Real's message is no request or report. The
  request is closed in state.json before the send. After a restart only chats that Real then sees working count.

## UI (web/, served by the server from web/dist)

VS Code-like, dense, professional. Dark and light themes; light is close to Solarized Light, which the user uses in VS Code.
The phone's page, the narrow window and the mobile layout have the **phone look** in both themes: the iPhone app's
colours (iOS's grouped grounds, cards and separators, `ios/Real/Theme.swift`), as tokens of their own under
`:root[data-look='phone']` in `styles.css` (`applyLook()` in `state.js` sets it), so the computer's themes don't change.
The terminal keeps the computer's two themes there, as on the iPhone, and in the Terminal view the whole chat screen has
its ground. Words reach 4.5:1: a status or the accent as words is `--status-*-text`, `--m-tint-text`, darker in light than
its dot or icon. On the phone `theme-color` follows the screen.

- **Activity bar** (left, 48px): one badge per Space (initials tinted with the Space's colour, plus a counter of agents needing input), a dashed **+** (New Space),
  then AJournal, Map, Board, Inbox and Remote/Settings. Right-click a Space: Open, Open Beside, New Space…, Remove Space….
- **New Space dialog**: Folder (typed, or Choose…: in Real.app and Real for Windows the native picker over the bridge; in
  a browser a folder browser in the dialog, `FolderBrowser.jsx` over `GET /api/dirs`: the current folder, `..` up, a
  click opens a folder, Show hidden folders, Use This Folder; Esc closes only the browser), the folders where chats in
  Other ran as one-click suggestions (`suggestSpaceFolders`: a chat in `~/work/acme/api` suggests `~/work/acme`; never the
  home folder), and Name (from the folder until typed). Create → `POST /api/spaces`; the server's refusal shows in the dialog.
  Under the folder: "The folder that holds your projects." and, 250 ms after typing stops,
  `GET /api/folder`: a warning (amber) when it is a repository ("… is a Git repository: its folders (src, docs) would
  become projects. Pick the folder that holds it.") or holds copies ("The folders in … are copies of one repository.
  Pick the folder above it, …"), a grey note naming the copies that show as one project. The phone's New
  Space says the same. The intro (dialog, *Start with a Space*, phone) says what a Space and a project are and
  never mentions Git.
- **First start** (no Space): the sidebar shows *Start with a Space* (what a Space is, New Space…, the suggestions, "See all
  N chats first" → Other); the main screen's first row is New Space…; ⌘N opens New Space.
- **Getting started** (`tour.js`, `components/Tour.jsx`). The spotlight and the **Get started** checklist share one
  record. Real starts the tour once on a first load without a Space. Existing Spaces and dismissed or completed tours
  stay quiet. **How Real works** on Start, Home and in Help offers **Take the tour** (reset progress, keep an existing
  Space checked) and **Show checklist** (unfold the saved list even if it is complete).
  - The desktop and its mobile layout have six steps, seven when a chat needs an answer. The progress bar and count
    follow the same list. A narrow window hides the card over the New chat form and the open session.
    The phone page keeps three steps — create a Space, create a chat and open the Map.
  - **Space** checks off when a Space exists. **Project** highlights the project + even without hover, then Project
    and Run in when needed. Choose a project folder or copy, or General for work across the Space (a project's chat
    run in the Space root does not count).
    **Chat** follows the first prompt and Create. A blank session waits for its first message.
  - **Map** follows the highlighted chat as the canvas moves. A single click previews a chat and counts the step.
    If no chat is in view, the user can continue without a preview. **Reply** appears for a waiting chat and checks
    off on a successful send from its preview. **Inbox** checks off when visible, even when empty.
  - **Search** highlights the palette, query and matching result. Open the previewed chat from a search, or any
    matching chat if the previous one is unavailable. The Mac panel reports a result through local storage. The step uses the shortcut
    from Settings (⌥Space by default) and is left out when that shortcut is turned off.
    Reply and search can be skipped. The last card links to AJournal (including Remind Me), Board and Wall.
    A link opens that tool and ends the tour. **Done** closes the card.
  - The spotlight lets clicks through. A click outside, Esc when no field or dialog needs it, or **Skip Tour** hands
    unfinished work to the checklist. The list sits at the foot of the sidebar or mobile list, folds via its header
    and closes with ×. Each step can be completed outside the tour. **Show Me** resumes the spotlight.
    The checklist closes when its last required step is completed while it is open. An already complete list stays open.
  - `orbit.gettingStarted` stores the view, completed and skipped steps, fold state, and ids of the preview and empty chat.
    Fixtures have their own `orbit.gettingStartedFixtures`. Use `?fixtures=1&demo=tour&proactive=off` for the first-run
    sample with a waiting chat and example text buttons, or `?fixtures=1&demo=new` for the route with no waiting chat.
    Each example fills a field. Create and Send always require a separate user action.
  - **Try the Demo** (Real for Windows only: `canTryDemo()`), on the first screen while there are no Spaces and in Settings →
    About, loads `?fixtures=1&demo=app`: the sample world in the app's own window, with its own `localStorage` keys
    (`orbit.demo.*`). A bar above every layout says "Sample chats, not yours" and has
    **Leave the Demo**, as does Settings → About (APP.md, "The demo").
- **Sidebar** (resizable): the selected Space. A header carries **Enter** (primary), **Close** and a Save icon, plus a state line ("3 desktops · 7 windows · saved 12s ago"; "Open · Chrome 2 · VS Code" for a Space saved before desktops; "1 window needs you" in amber after a Close that left windows with unsaved changes open, which opens the need-you dialog: Show, Save All and Close, Done). Above Projects, a **Windows** section lists the Space's saved windows by desktop (*Desktop n*, *here* with the Space's accent dot on the current one; one desktop: no desktop rows), each with a line icon by kind and a grey detail ("14 tabs · Atlas roadmap", "VS Code · 9 files · 2 Claude chats", "Finder · ~/work/atlas"). A partly open Space says "Open · 1 of 3 windows" and its missing windows are dimmed. In Real.app a click shows the window; the context menu has Show Window, Go to Desktop n, Remove from Space. While the Space is not open on its own desktops the list can be changed (`windowsEditable`): **+** on the header adds a web page, a folder in VS Code, Cursor or Finder, or a desktop; a window's menu has Add Tab…, Move to Desktop n, Move to New Desktop and Remove from Space; a desktop's menu adds to it or removes it when it is empty; a Chrome window that is not open unfolds into its tabs (Remove Tab). Every change gives a toast with Undo. The narrow window and the phone have no such actions. A window the user moves onto a Space desktop gives the toast "X is now in Space" with Undo. In Orbit.app Enter/Close go through the native shell (desktops, see APP.md); in a browser they call the windows API. There is also a
  "…" menu (New Chat, New Project…, windows, Accounts…, Show on Map, Remove Space…). No "+" in the header:
  a chat starts where it lands. Sections:
  - Projects (A–Z, ignoring case, by default; the ↑↓ button by the section's "+" is a menu Recent activity / Name /
    Chats, kept on the device in `localStorage` `orbit.projectSort.sidebar`, `lib.js` `sortProjects`; projects without
    chats after the others A–Z either way; while the pointer is over the tree and 1 s after, projects keep their
    places; collapsible; every chat whose `projectId` is the project in the order of
    [Phone navigation](#phone-navigation) (pinned first, then most recent; old asleep ones behind "Show N older"), with a status dot, name, a pin mark when pinned, a grey
    agent mark (✻ Claude Code, `>_` Codex, or the Antigravity symbol) and relative time; a quiet house mark when `runsIn` is `root`, fainter when `projectSource` is `inferred`; "+" on hover = new chat in it).
    The section's own "+" is New Project: a name field at the top (Enter → `POST /api/spaces/:id/projects`, Esc cancels);
    the new project shows open. An empty project, an empty General and a Space without projects show a "+ New chat" /
    "+ New project" row instead of nothing;
  - General (chats with no project; ordered and trimmed like a project);
  - Archived (collapsed).

  Filter box. Context menu: Open, Branch… (a small dialog with an optional name; off before the chat's first message), Rename…, Pin, Move to Project… (root-run chats only: projects, General, Automatic → `PATCH projectId`; or drag the row onto a project row, one of its chats, or the General header of the same Space: the same `PATCH`, a target that cannot take it does not light up),
  Archive (stops the chat; one that is working or waiting for input asks first), Stop, Resume.
  Live updates remove chats that have disappeared from the registry, including when older dormant chats are shown.
  If Archive finds that the chat has already disappeared, the sidebar drops its row.
  "Open Archive" on the Archived section opens the archive ("Tidy Up").
- **New chat form**, an agent that is not installed: its button is off, the form picks one that is installed (also when that
  changes while it is open), and for Claude Code a line gives the official install command for the computer the
  Space is on (Real's, or another machine by its `host`). With no agent installed Create is off. Nothing else offers to sign in to it: no chip in the Space header, no tab in Accounts…
  and Add Account…, no Sign In in the tour or the checklist, and Usage says it is not installed.
- **New chat form**, **Permissions**: the modes the agent has, the default picked; hidden for an agent without a choice. "As
  set in Qwen Code" is first while nobody has chosen a default. Settings → Chats has the default.
- `permissions_not_accepted` (Create, Resume, Branch…, a message to a dormant chat): a window with Claude Code's warning in a
  terminal. Accepted, the request is sent again once; Cancel, Esc or No leaves the form as typed. In the palette panel, or
  from a server without `accept`, the form shows the command to run (a click copies it), elsewhere a notice that stays
  until closed has Copy Command.
- **New chat form**: name, project (or General), **Run in**: the Space root or the project folder, shown as real paths. Sends
  `runIn`. Default: the last choice in this Space, else where most of the Space's chats run. A project with
  `checkouts` lists them first (the folder from the project's folder, or the Space root's, else the full path; the
  branch as the hint), then *project folder* when that is not one of them, then *Space root*, and sends
  `runIn:"checkout", checkout`. Default: the choice last made in this project (`runInCopy` in localStorage) while it
  still exists, else the main copy. Codex outside the copies: a line "Codex won't read the repository's AGENTS.md
  here. Run it in a copy." With more than one
  account of the chosen agent, an **Account** list (the Space's first, marked "(<Space>'s)"; signed-out ones say so)
  runs this one chat on another account (`account`); otherwise a line names the account.
  The desktop form accepts an empty name and first prompt. Signed-in Claude, Codex and Antigravity open their regular terminals immediately. A signed-out Claude account saves its draft
  in the window until the first message starts the session. The phone's page has no tabs to keep a draft in: there
  Create asks for the account's sign-in at once (the server's 401 `not_signed_in`), then starts the chat and opens it. An unnamed chat gets a name from its first prompt when
  available, or “New chat”, with a numeric suffix when needed.
- **Home** (an empty editor group, or the Home tab from the Real mark in the title bar; in Real for Windows, whose own title bar has the icon and the name, a home icon): the start keys in one row, then
  **Needs you**, the Inbox as cards (newest first, up to six: status, name, Needs you / Finished, two lines of the last
  reply or prompt, Space · project; a click opens the chat), then **Spaces**, one card per Space (its initials on its
  colour, chats · projects, counts of need input / working / open, and its latest chat; the card selects the Space, the
  chat row opens the chat; the selected Space's card is framed in its colour) and New Space…. The guide stands beside
  the cards in a wide editor and under them in a narrow one. Before the first Space it is the welcome: the mark, the
  start keys and the guide.
- **AJournal** (`web/src/components/JournalHome.jsx`, the note and the pane in `Journal.jsx`; ⌘J or the activity bar's
  book; the phone's AJournal tab): one screen on every client, the iPhone's (`ios/Real/JournalHome.swift`,
  `NoteCard.swift`). On the computer it is a pane at the right of the editor, like the Inbox, from 320 px wide, the same
  in the desktop and the mobile layout. Opened, it takes the keyboard (the open note, else the first row); closed, the
  keyboard goes back where it was. It opens on the home the first time and then where it was closed, with the page, its
  scroll and the open note (until a reload). Toasts stand beside the pane, never over its Add to; on the phone they drop
  from the top, clear of the tab bar and the message field.
  - **The home**, from the top: the search (every note); Insights in one line (weeks in a row with a note, this year's
    notes and days; `lib.js` `journalInsights`, RealKit `JournalHome.insights`); the reminders that came on an amber card
    (the circle marks one done; from five on, three and Show N more); a row of journals: All, on the computer This Chat,
    every Space with its mark (dimmed without notes), Unsorted; then a card for each Space with notes: its head in its
    colour (how many notes and projects; the chevron folds it, kept on this device with the sidebar's folds,
    `collapsed`, key `notes:s:<space>`) and a row for each project: its last picture or what its notes are, its name,
    when and what the last note is, an amber mark when a recording asked for files Real could not settle, how many.
    Unsorted is the last card. The order never follows the notes or the chat in focus: Spaces as in the activity bar,
    projects as the Spaces list orders them (the ↑↓ menu, `projectSort.phone`), taken when AJournal opens, then the ones
    it does not have, by name, General last (`lib.js` `notePlaces`, RealKit `JournalHome.places`).
  - **A page**: a row opens its place (a Space: its projects first) with its notes as large cards by month: pictures,
    title, up to six lines, the quote, recordings to play, then the project (when the page holds more than one), the
    reminder, "3 ideas" when a recording waits to be split, the marks (files a recording asked for, added to a chat,
    files), when it was written and "…". A page's search looks in its notes. Back goes to the page before, scrolled as it
    was left. This Chat is what the chat in focus can use, its project's notes and its Space's General, and follows the
    focus; `toggleChatNotes(id)` opens it for one chat.
  - **The pane is sized for the computer**: a head of one line as the other panes' (Back, the title with how many notes
    under it, New Note in the place shown, Close; 28 px buttons), 13 px names, 28 px marks. Under the pointer, or with
    the keyboard in it, a card or a reminder has Add to <chat in focus>; it drags into a chat. A right click or "…" has
    the note's menu: Open, Add to <chat in focus>, Add to Another Chat… (Add to Chat… with no chat in focus), Mark Done /
    Remind Me…, Copy Text, Place Automatically (both read a note's quote too), Delete… (last, in red). A card's words are
    not selected, a press drags it; in the open note selected words have their own Add to.
  - **The phone's page** has a large title that shrinks into the bar, and a round + over the list (away during a search;
    the list's end clears it); a long press opens the menu. A chat's book button opens its project's notes, with Back to
    the chat and Which Notes.
  - Keys: Tab and ↑ ↓ go through the rows, Enter opens, Esc clears the search, then goes Back, then closes the pane.
- **A note** opens over the list (full screen on the phone): ‹ Back (Esc, ⌘↵: it is kept, like Notes). What is being
  written reaches the server as it is typed (0.6 s after typing stops, at least every 2 s while it goes on, and at
  once on `pagehide` or when the page hides, with `keepalive`; when Real quits, which tells the page nothing, the
  app's `orbitApp.saveAll()` saves the note before the server stops: `onBeforeQuit` in `web/src/app.js`), one save
  after another; a new note's first save makes it (`writing: true`), a new note set to Auto is placed when it is done,
  and More → Discard Note deletes a new note already saved. A file is sent as it is added (a picture alone makes the
  note), and an attachment taken out goes at once, so neither waits for Back; a new note left with nothing in it is
  deleted. A file that takes longer than a moment shows a spinner. One the server did not take is red, a line under
  the attachments says so (Try Again; it also goes again by itself every 10 s), and `saveAll` counts it as failed; one
  over 30 MB is refused before it is sent. Until the note has it, a file is also kept on the device, as a recording is
  (below; one from Finder stays where it was), and goes into its note at the next start or when the connection is back; its `key` makes sure it is
  there once. What is written is also kept on the device as it is typed (`orbit.noteDraft/<note id>`, through the relay
  `orbit.noteDraft@<hostId>/<note id>`: a copy per note, with every change, as a phone may end the page without a word;
  dropped once a save lands), for a server that does not answer or a phone that may not send yet. What waits goes, the
  oldest note first, then the recordings and files, at a start, when the connection is back and once sending is allowed
  (`sendKept()` in `state.js`), and a toast says so (Open; several notes: one toast with their number). A note open in
  an editor is that editor's to send: it holds the Web Lock `orbit-draft:<name>`. An edit that waits is in its note
  when that is opened again. Another layout (a phone turned on its side) makes the editor anew: it goes on with the same words, note id
  and saves (`writing` in `Journal.jsx`). A copy whose words the server has already (the page went before the answer came back) is dropped
  without a word; a new note set to Auto is placed then. Its menus, dialogs and toasts open above it (layers: note
  200, picture 300, Go to Chat 350, dialog 400, toasts 450, menu 500). The place menu (Auto, the Spaces, a Space's
  Auto, General and projects; keys: ↓ opens, ← → levels, Esc closes only the menu), then Remind Me, Attach, the mic
  and More. The body: when it was written and the reminder's chip; a due reminder's bar (Later, Done); the quote with
  its chat (Open Chat) when it keeps a chat's words; the chat it was added to; the title and the text; then its
  attachments in one list: pictures (a click shows them full size), recordings and files (the project files a
  recording mentions as dashed "+ name" chips: a click attaches one). Files are added with Attach (Picture…, File…,
  Voice Recording), dropped on the note or pasted. New Note → Discard Note in More. At the foot (the Mac), **Add to
  <chat in focus>** with ▾ for Add to Another Chat…; with no chat in focus, Add to Chat….
- **Voice** is recorded in the note: the mic (or Attach › Voice Recording) shows a bar at the foot (a blue dot, the
  time, the level, Cancel, Done; Esc cancels, after 30 s with a question). Only Cancel and Discard Note (and deleting the
  note from its menu) throw a recording away. When the note goes without Done (the pane closed, another note opened, the
  layout changed as the window got narrow), the recording stops and is saved in it, and a toast says so (Open); at Quit
  `saveAll` saves it. While it is made, its sound is also kept on the device (IndexedDB `orbit-takes`,
  `web/src/takes.js`, a piece every 0.25 s, dropped once the note has it): after a reload, a crash or a Quit the server
  did not answer, the next start, or the connection coming back, puts it in its note (`restoreTakes`; a note of its own when that one is gone). The page
  that records holds a Web Lock, so another window does not take it. A new note's id is chosen by the page (`id` of
  `POST /api/notes`), so its words and its recording restored apart are one note. A save that fails keeps the recording in
  the open note, to save again. An added file's copy is kept there the same way (`keepFile`), whole. Done saves the note with the recording, which
  is transcribed at once (Stop; Transcribe again). Its card plays it; Transcript folds out its timed passages (a click
  plays from there); Add Transcript to Note copies the words into the text. A recording with several ideas offers them
  in the card ("3 ideas in this recording": their headlines, editable, a check each, their times): Split into N Notes
  makes a note of each, Keep One Note leaves it whole. A blank note takes the first idea ("this note"), or all of them
  with Keep One Note; with one idea it is filled in at once. A note made from an idea says "Part of a longer
  recording" (Open It), and keeps when it was said (the recording's start plus the passage's place in it), not when it
  was split.
- **Remind Me** (the clock in the note, or a row's menu): In 1 Hour, Tonight (5 AM to 8 PM), Tomorrow (9 AM; before
  5 AM the night is still yesterday's, so this morning), Next Week, Pick a Date & Time… (a field in the note), Remove
  Reminder. When it comes the note is in Needs you (Inbox, Home, the phone's home) and at the top of AJournal until
  Done, all at once with the toast (the server's `reminded` counts as due); Later sets another time.
- **Remember This** (⇧⌘J on a terminal selection, Ctrl+Shift+J elsewhere; the Chat view's menu on a message): a new
  note in the chat's project with the words as its quote; you add a title or words, Remind Me, and close it to keep
  it (Discard Note in More drops it). Nothing is saved without a selection.
- **Add to <chat>**: the note goes into that chat's message as an attachment (nothing is sent), and the note records
  where it went. A note already in the message is not added again ("Already in the message to <chat>"): the Chat
  view's attachments, or in the terminal a reference pasted since the last Enter that is still on the input rows. Its
  chip is drawn again when the terminal reflows (a resize, the sidebar). On the Mac it is the note's main action for the chat in focus: the open note's button, the row's
  button on hover, the row's menu, or a row dragged into a chat's terminal or Chat view. **Add to Another Chat…**
  (**Add to Chat…** with no chat in focus, and on the phone) lists the chats: the ones of the note's project Real
  matches to it, the rest of its project's, New Chat in <project>…, its Space's, then the rest (not the chat in focus);
  a new chat gets the note in its first message. On the iPhone a note opened from a chat (Remember This, or touch and
  hold in the chat's Notes) has **Add to This Chat** first.
- **Menus** (every context menu): rounded and opaque (no words under it show through), a grey rounded highlight inset
  in the menu, an icon column when any item has one, keys on the right, a destructive item last in red. A selection in
  the terminal or the Chat view: Copy (⌘C) and Remember This… (⇧⌘J). A link in the terminal opens on the left button
  only, so a right-click's release over it does not open it under its menu. On the Map a chat's tooltip hides while
  its menu is open.
- Voice attachments carry `voice.status` (queued, processing, publishing, ready, stopped, error), timed `passages`, the
  recording's `title` and its ideas (`entries`, each with `spokenFiles`, `projectFiles` and `requests`). FFmpeg normalizes the
  recording on the Mac. Real first tries Codex Voice over WebRTC with an ephemeral thread and the signed-in ChatGPT
  account. It then tries a Codex model advertising audio input, the configured OpenAI file transcription API, and
  local Whisper. Hosted transcription sends audio clips and keeps their original time offsets. The default Codex
  account or Claude Code receives numbered passages and the names of the original attachments. A retry reuses the
  saved transcript. Queued and interrupted jobs resume after a server restart. Notes recorded with the earlier Record
  ideas button (`dictation`) load as ordinary notes.
- For each idea, the Mac matches spoken words to filenames in the note's project (mentions become `suggestedFiles`).
  What the speaker asks to attach becomes a request (`requestedFiles`, `requestedScreenshots` from the drafting
  agent; a name not said in the idea's passage is dropped), looked up by name only (`lib/voice-requests.js`): in the
  project, then the Desktop, Downloads and Documents (one folder level down), and a screenshot among the newest in
  the folder macOS saves them to (`com.apple.screencapture location`, else the Desktop). One file with the name in
  the project, else one in those folders, is attached (`attached`, the others found to swap to); two with the name
  or only near names wait for a pick (`choose`); nothing found is `missing`. A screenshot takes the newest one taken
  by the end of the recording (it may be transcribed later); the later ones are offered after the others. Files are
  read only when attached: a regular file inside one of those folders, no link out of it, 30 MB at most. The note
  shows the requests under its recording (**Asked for in the recording**: found ones grey with where they came from
  and **N more** to swap; **Pick** and **Choose File…** in amber; × for none), the split offer shows each idea's as
  chips, and a list row has an amber paperclip mark while one needs a pick or a file. A note made from an idea
  has a `topic` label, a `recording` reference (original note ID, filename, time range in seconds, quotation), its
  own AAC excerpt and its files. The transcript and topic labels are searchable.
- **With a switch** (`features.journalActions` in config.json, on by default): Remember This (⇧⌘J, a message's menu, the iPhone's), Remind
  Me and Add to Chat. Off, the page, the phone page and the iPhone app show none of them and no reminders in Needs
  you; notes saved with them stay ordinary notes.
- **Editor area**: tabs, one per open agent (an xterm.js terminal attached over `/ws/term`, fit addon, true colours), plus the Map.
  Within a single Space, **Open to the Side** moves an existing chat tab to the opposite group or focuses it there.
  Moving the last tab keeps both groups visible by swapping with the destination’s active tab, or showing the Map
  when a new group is created.
  **Notes into a chat** (`web/src/attachments.js`): a note goes into a chat's message as a file, the way a picture is
  dropped on a terminal: `POST /api/notes/:id/for-chat` writes it, and the reference is `@~/…/journal/<id>/note.md` in
  Claude Code (which reads the file into the message as it is sent, as `@file`) or the path in Codex (which reads it
  itself), followed by the note's pictures as paths (`[Image #1]`); voice notes and other files are listed in the
  file. Words selected in an entry (a button over them, or Add Selection to … in its menu; in the open entry, its ⋯)
  go in the same way as `excerpts/<hash>.md`. Nothing is sent. The terminal gets each reference as its own bracketed
  paste, with a space after a note's (it closes Claude Code's `@` file list). Where a note's reference shows in the
  terminal (the message being written or the conversation), an xterm decoration covers its cells with a chip: the
  journal icon and the note's title, or the selected words and the note's title; a reference broken over two rows
  gets a chip on each part; with the cursor inside it, or in the alternate screen, the path shows as it is. The text
  under the chip is unchanged, so editing, copying and sending see the path.
  **File links** (`web/src/filelinks.js`): a path on screen (the terminal, through an xterm link provider; the Chat
  view's messages, inline code and code blocks too) becomes a link once `POST /api/agents/:id/paths` says it is a file
  or a folder. Relative paths are looked for from the chat's folder, then its project's, then its Space's root, so
  `results/examples/` works whether the chat runs in the Space root or in a project. A bare file name
  (`clip_A.mp4`) is also looked for in the folders named next to it: the page sends them as `bases`, from the whole
  message in the Chat view and from the block of lines up to an empty one in the terminal. A path may have spaces and
  any letters when it is a whole inline code span or a one-line code block (Chat view), or in quotes or backticks
  (both views); where candidates overlap, the longest that exists wins. A Markdown link to `file://` (markdown-it
  drops that protocol by default; `markdown.js` lets it through) or to a path, absolute or relative, is checked the
  same way with its decoded target and, when it exists, opens as a file link (never a browser window; a `file:` link
  that does not exist opens nothing; in excerpts with no chat it shows its label only). The page asks in batches
  and remembers the answers per chat (and, for a bare name, per set of bases). In Real.app a click is Quick Look
  (`previewFile`), ⌘-click opens it in its app (`openFile`), and right-click gives Quick Look, Open, Open in VS Code
  (`code`) and Copy Path; a folder opens in Finder (`openFolder`), and its menu is Open in Finder and Copy Path.
  In Real for Windows a click opens the file in its app (`openFile`; there is no Quick Look, and Ctrl-click opens a
  previewable file instead of previewing it), the menu is Open and Copy Path, a folder opens in File Explorer
  ("Open in File Explorer"), and `C:\…` or `src\…` paths are links too. Folders are links only in Real.app and Real
  for Windows. Pasted paths are quoted for the agent's terminal: Mac paths in single quotes when needed, Windows paths
  in double quotes, as Windows Terminal pastes a dropped file. A browser or the phone page opens `GET /api/files` in a new tab (the iPhone app
  in its own viewer: "iPhone app file links"); through the relay
  the page fetches the bytes and shows them as an inert type (text, an image, a PDF). A Markdown file (`.md`,
  `.markdown`, `.mdx`) opens instead in Real's own read-only viewer (`components/FileViewer.jsx`, also *Preview* in
  the link's menu): **Preview** renders it (markdown-it without raw HTML; tables, task lists, heading anchors;
  relative images and `.md` links resolved from its folder) and **Raw** shows the text with line numbers (a `:line`
  link starts there). ⇧⌘V switches, the choice is remembered, Esc closes; Open and Open in VS Code hand it to the
  Mac. Real never edits or diffs a file.
  For a single Space, the name at the start of the tab strip is a label unless a group has inactive tabs to fold.
  With two Spaces side by side, either name can fold its half of the window.
  Local HTML paths and Markdown or terminal hyperlinks to them open as rendered pages in the same viewer. HTML opens
  in Preview, in a sandboxed frame with scripts, forms and network requests disabled. Close and Escape dismiss both a
  preview and a file-read error. An explicit Mac Open action still hands the file to its app.
  The tab shows a status dot and the name (its tooltip names the agent). Closing a tab only detaches. Split into 2 columns (drag a tab, or Cmd+\).
  A link the program marks (OSC 8) opens on click with `window.open` (in Real.app, the default browser), without xterm's confirm. A click on a terminal link is consumed by Real so a mouse-aware terminal program cannot open it a second time.
- **Board tab** (the easel in the activity bar; palette: Open Board, Boards: New Board): a whiteboard, a small
  Excalidraw drawn in SVG by `components/Board.jsx` over the model in `board.js` (no Excalidraw dependency: 18 kB
  gzipped, lazy-loaded). It shows the board last opened on this Space's screen (`boardBySpace` in localStorage), else
  the Space's newest; none: an empty page with New Board. It stays mounted while its tab is open (undo and the view
  survive tab switches). The head: the boards menu (New Board, this Space's boards, then the others with their place),
  the title (edited in place), the place (a quick pick of Spaces and projects), **Add to Chat**, **Save as Note**, ⋯
  (Copy as PNG; Show in Finder in Real.app, Save as .excalidraw / PNG / SVG in a browser; Open .excalidraw File… as a
  new board; Move to…; Delete Board…). Floating: the tools (Select V/1, Hand H or Space, Rectangle R/2, Diamond D/3,
  Ellipse O/4, Arrow A/5, Line L/6, Pen P/7, Text T/8, Sticky note S/9, Picture I, Eraser E/0), a properties panel
  for the selection or the tool (stroke colour, fill, width, solid or dashed, text size S/M/L/XL, font plain / hand /
  code, layer, duplicate, delete), and undo/redo with the zoom (−, %, +, fit ⇧1). The board in front has the keyboard
  as soon as it opens (a tool key works with no click first) and after a click on its buttons, but never takes it from
  a field someone types in or from a dialog. Keys and hints are named as on the computer Real runs on (`MOD`, Shift+,
  Delete and File Explorer on Windows).
  - Elements are Excalidraw's (rectangle, ellipse, diamond, arrow, line, freedraw, text, image), with a shape's label
    as a bound text and arrows bound to shapes at their ends; a sticky note is a filled rectangle with a label and
    `customData.real = "sticky"`. Drag draws; a click makes a shape of the usual size; Shift keeps squares and 15°
    angles; an arrow ending on a shape binds to it and follows it when it moves. Double-click: edit a text or a shape's
    label, or write on empty canvas; Enter edits the selection's text. Click, Shift-click, drag a marquee; ⌥-drag
    moves a copy; arrows nudge (Shift ×10); ⌘D duplicates; ⌘Z / ⇧⌘Z; Delete. The wheel pans, ⌘ or a pinch zooms.
    ⌘C/⌘X/⌘V use Excalidraw's clipboard format (they paste into excalidraw.com and back); a pasted picture or a file
    dropped (Finder in Real.app) is kept inside the board, at most 1600 px a side.
  - The ink keeps its light colours (they are what the PNG and the file hold); the dark theme shows it through
    `invert(93%) hue-rotate(180deg)`, as Excalidraw does, and turns pictures back with an SVG filter.
  - Several windows and agents on one board (`board-sync.js`, the same rules as the server's `lib/board-merge.js`): a
    save carries only the elements changed here, and other windows' and agents' changes come in with the `board` event
    at once, or at the end of a drag. Of an element changed in two places, each side's fields stay (one moved it, the
    other coloured it); of the same field the later save wins. A deleted element goes everywhere, except one whose text
    is being written at that moment. The order of the stack is Excalidraw's fractional `index`. Undo and redo hold this
    window's own steps, field by field, and leave what others did.
  - Saving: the changed elements 0.3 s after the last change and at most 1.2 s after the first (`PATCH`), one save at a
    time, the picture 2.5 s after (`PUT …/image`), and both when the tab closes. A pasted or dropped picture goes once, at once (`POST …/files`), so the saves stay small.
    Leaving the page (`pagehide`, `beforeunload`, `visibilitychange` to hidden: ⌘R, a closed window, another app in
    front) keeps a copy of the unsaved changes in `localStorage` (`orbit.boardDraft.<id>.<editor>`, with any picture not
    on the server yet when there is room for it) and sends them at once with `keepalive`. A save too big for `keepalive` (64 KB) is not sent while the page goes: the reload would cut it off (WebKit reports that
    as an access control error), and the copy covers it. The next load puts the copy's changes on
    the board as it is by then, saves them and drops the copy (one older than 7 days is only dropped). When Real quits (⌘Q, which gives the page no
    `pagehide`) the app calls `orbitApp.saveAll()` first (APP.md), and the board saves its elements, its pictures and
    then its picture for agents.
  - **Add to Chat**: the selection (with the arrows between its elements) or the whole board as a PNG (uploaded like a
    pasted picture), into the input of the chat on screen beside the board, else of a chat picked from the open tabs
    and the Space's recent chats. The chat opens beside the board; the text says the board's name and the path of its
    `board.md` (and `orbit board <id>`). Nothing is sent. **Save as Note**: an AJournal note in the board's place, its
    title the board's, its text the words and arrows, the PNG attached.
- **Map tab** (home, Cmd+G): cytoscape with a deterministic layout. Spaces are accent regions, projects and General are blocks.
  Each block lists its chats by `lastActive`, newest first in reading order: the newest ~6 (4 in General, fewer in small blocks)
  are labelled chips (name clipped to ~18 characters, age, a house when `runsIn` is `root`); older chats are dots (size =
  log(`userCount`), opacity = recency, name on hover or zoom). When activity changes, chats glide to their new place.
  Status: open (idle and attachable) = steady green with a halo, `live_elsewhere` = the same with an outline, working = blue
  blinking on a 1.2 s cycle, needs input = amber blinking faster, failed = red, not running = grey ring.
  **Teams** (`map/team.js`): a chat that made other chats or wrote to them first leads them (`parent`, else the older
  `since`, else the one that writes to more chats). Its chip has a mark with the number of its helpers and a bar of
  where they stand: reported (it wrote to the lead after the last request), working, idle, no report (asked, not
  working, has not written back), failed, needs you. At rest there are no lines. Pointing at a chat of a team or
  picking it shows the team's lines, steps everyone else back and marks who reported (✓) and who did not (?); the
  lead's tooltip sums the team up and stands clear of it, its card lists the team (a row picks that chat). The lines
  (`map/routes.js`, an SVG over the canvas) keep to the gaps between blocks, columns and rows and never cross a chat
  or a name at the zoom that fits the whole Map. On a `talk` event one spark runs along the line, once (with reduced
  motion the line only shows for a moment). A branch's arrow from its source shows the same way, on hover or pick.
  The tooltip names the source and the card opens it through *Branched from*.
  **Map | Team** (`map/TeamView.jsx`; the switch shows once some chat leads others): Team is one lead chat and its
  helpers as a list: needs you, failed, working, recent (reported or silent, active within the last day), then *Show N older*
  for the rest, failed and unreported ones too; what needs you or works is never folded, and a team with old chats only
  shows them. Newest first inside a group. While the view is open a row keeps its place until its chat changes group. A row has the
  chat, its project, its question or last reply, a time line from the request to now on a scale that gives the last hours
  the most room, and how long it waits, works or is silent; on the phone page and in a narrow window there is no time line. It opens on
  the picked chat's team, else the first: teams where someone waits or works, then by last activity; names above the list
  switch teams, and the team shown stays until the person picks another. The wheel, a trackpad and a finger scroll the list
  and the chat's card, never the map under them; a pinch there does nothing. Click = the chat's card, double-click or
  Enter opens the chat, arrows walk the rows, Esc closes the card, then goes back to the Map.
  **The iPhone app** (`RealKit/Teams.swift`, `RealKit/MapRoutes.swift`, `MapView.swift`, `TeamList.swift`) has the same
  leads and words from the same `/api/graph` (read when the Map shows and when chats come or go) and `talk`
  events. A lead's chip has the mark with its number (no bar). A tap on the mark shows the team: its lines, everyone else
  back; the Map moves only when a part of the team is off screen. The mark again, or a tap beside the chats, shows the
  whole Map where it was. A tap on the chat itself opens its card as before. **Map | Team** is at the top left; a row opens
  the chat's card. Team is in the order of the web's `groupOf` and `settle` (`map/team.js`): needs you, failed, working,
  recent (reported or silent, active within the last day), then *Show N older* for the rest; a team with old chats only
  shows them. Lead chats: teams where someone waits or works, then by last activity; the first one shows until the person
  picks another. Rows and lead chats keep their places until a chat changes group; leaving the screen makes a fresh order.
  A server whose `delegates` edges have no `at` field is from before teams: no marks, no Team.
  One shared clock drives every blinking dot (sidebar, tabs, status bar, mobile, Map); it runs only while
  some chat works or waits for input, and stops while the page is hidden and with reduced motion. Click a region to zoom (breadcrumb, Esc
  steps out), hover for a tooltip, click a chat for a card (Open, Open to the Side, Open in VS Code, Move to project, Pin,
  Send), double-click opens. Search and Today/Week/Month/All chips filter (the phone page and a narrow window: one
  menu, Today / 7 days / 30 days / All time, as on the iPhone; on the phone page it is only its icon while zoomed in with All time; no legend and no hints there). Dragging a root chat onto a project reassigns it.
  The last prompt and reply in chat details render Markdown, including lists, code blocks and links. Compact previews
  keep inline formatting and show link labels inside the row that opens the chat.
  Live updates move only what changed.
- **Wall tab** (`web/src/components/Wall.jsx`; Cmd+E, Ctrl+Shift+E off the Mac (Ctrl+E is the end of the line in
  a terminal), the activity bar's Wall under the Map, *Open Wall* in Cmd+K): up
  to 12 chats of any Space side by side, each tile its chat's live terminal, for watching and driving many at once. A
  tab of the Space's screen like the Map, kept mounted while open, one Wall per Space.
  - **Adding**: *Add to Wall* in a chat's menu (sidebar, Map, tab; *Show on Wall* when it is there), ⌥⏎ on a chat in
    Cmd+K, a chat dragged from the sidebar onto a tile (it goes before it), the empty Wall or the activity bar's Wall
    button, *Add Chat…* (a list of the chats not on it, the ones that need you first), or **Fill**: *Everything That
    Needs Me* (every Space), *Working in <Space>* (working and needs input), *Running in <Space>* (every running chat),
    *Chats Open as Tabs*; each list orders needs input, then working, then the rest, newest first, and takes the first
    12 (a toast says how many were left out). Fill replaces the tiles and has Undo. More than 12: a toast, nothing
    added.
  - **Layout**: an auto grid in reading order, 1 to 4 columns chosen to keep tiles as large and as close to a
    terminal's shape as the window allows (no tile narrower than 300 px; the last row's last tile takes what is left of
    it); Columns Auto/1–4 in the Wall's bar. The gaps between columns and rows drag to resize (double-click: equal);
    below 150 px a row stops shrinking and the Wall scrolls. A tile's title bar drags onto another tile to swap them.
    Tiles never move by themselves: a status change does not re-sort them.
  - **A tile**: a status stripe on top and a title bar with the status dot, name, `Space / project` (when the tile is
    wide enough), *Needs input* (amber; the tile is framed amber) or *Finished* (green outline: a turn ended since you
    last looked at it; focusing the tile clears it, as opening its tab does), Terminal | Chat, Zoom, "…" (the chat's
    menu) and ×. The view switch and buttons show on the focused tile and under the pointer. Chat view is the same
    Chat view as on the phone (transcript and message field; smaller in a tile under 300 px high, so messages stay in
    view). A chat that is not running shows its Resume panel.
  - **Focus and keys**: one tile has the focus and gets the keys, as a tab does. Its frame is the strongest grey
    (`--fg-strong`), a waiting tile's too: that one keeps its amber title bar and *Needs input*. A click, Cmd+1–9
    (tile N; 9 is the last; the numbers show while Cmd is held, the tabs then show none), Cmd+Alt+arrows (the next
    tile that way) move it. A command from the keyboard hands the keys over at once, not on a timer: the next letter must
    not reach the chat that had them. The framed tile always has the keys: after a menu or a dialog opened from the Wall, a
    click on a title bar or the Wall's bar, a swap, or Cmd+N of the tile already framed, they go back to it. In Chat
    view they go to its message field; a tile with nothing to type in takes them from the others. A field outside the
    Wall (the filter, a note) keeps its keys until a tile is chosen.
    Cmd+Shift+I goes to the chat that has waited longest for input, then the next (round, so a skipped one does not
    keep coming back); away from the Wall it opens that chat as a tab. Zoom (Cmd+Shift+Enter, the tile's button, or a
    double-click on its title bar): the tile fills the Wall and its terminal is resized like tmux's zoom; the bar
    shows every chat as a chip (amber when waiting; a click zooms that one; they wrap to more rows, so none is out of
    view) and *All Tiles*. Cmd+1–9, the arrows and
    Cmd+Shift+I walk the zoom. Text size A−/A+ (9–18 px, `wallFontSize` in Settings) applies to the Wall's terminals
    only.
  - **Terminal sharing**: a chat has one terminal (`TermSession`); a tile and its tab can both show the chat, the
    terminal in one at a time (the last one opened). The other says "<name> is on view in another place" with Show
    Here. The connection stays while a tab or an open Wall holds the chat; removing a tile or closing the Wall closes
    it when nothing else holds the chat. Hidden tiles (a zoom, the Wall's tab in the background) keep their
    connection and are not drawn (xterm pauses rendering off screen).
  - **Kept** per Space in `localStorage` `orbit.walls` (`{[spaceId]: {tiles, cols, colSizes, rowSizes, zoom, focus,
    views}}`), with the tabs. **Layouts** (the bar's Layouts menu): *Save Layout As…* (a name; the tiles, columns,
    sizes and views), the saved ones (open on any Space's Wall, keeping only chats that still exist), *Delete a
    Layout…* (with Undo); `orbit.wallLayouts`, at most 30. Clear (the trash button) empties the Wall with Undo; the
    chats keep running. No input goes to more than one chat at a time: there is no broadcast.
  - The tab shows *Wall* and, in amber, how many of its chats need input. Not in the narrow layout (the phone has its
    chat screen's **Next**, the next chat that needs input); Real for Windows has it through the same web UI.
- **Command bar** (Cmd+K, VS Code palette style): what is typed searches chats, projects, Spaces and commands.
  - **Chats** is one list from the chat search (`/api/agents/search` with `prefix`, 60 ms after a key): chat names and
    the conversations of every local chat, older ones too, best first, each with its Space / project, its age and,
    when the text matched, one line with the passage (`You:` before a prompt of yours); the matched words are bold in
    the name and the passage (`mark.match`, no colour). Names that only match loosely (letters in order, `bestScore`)
    follow. Until the first answer the names alone show, at once; while the next answer comes the last one stays if
    the text goes on from it. During the first pass over the history the section says *Indexing older chats… N%* and
    asks again. Opening the palette brings the index up to date (`q: ""`). Enter opens the chat, Cmd+Enter opens it to
    the side; a chat older than the chat list is added to it for the tab (`historyAgents`). Eight chats, five when the
    text goes to the router.
  - The selected row stays selected when the search's chats come in above it, and keeps its place in the list: the one
    chosen with the keys or the mouse, until you type on; otherwise the first one found by its name, when the name has
    every word typed (a command, for example). A name that only matches loosely gives way to the best answer, which is
    the first row. Text that goes to the router selects the first row too.
  - The whole name of a command (any case, with or without its "…") is that command: *Commands* comes first, the command
    is its first row and selected, and nothing goes to the router, however many words it has.
  - Free text of three words or more (or 24 characters) also goes to `/api/route`: **Send to** comes first with the
    top suggestion and 3 alternatives, the Chats list under it. A suggested new chat starts with the agent the New
    chat form would pick there (`newChatKind`: the one used last in the Space, unless only the other is installed).
  - Enter = **jump**: open the agent tab and type the text without submitting.
  - Cmd+Enter = send and submit in the background (toast plus notification later).
  - The chat search has a switch (`features.sessionSearch`, on by default): off, the Chats list matches names only and "the last chat
    about X" is answered from the chat list.
  - Choosing a non-top suggestion posts `/api/route/feedback`.
  - Closed without opening a chat (Esc, Cmd+K again, a click outside, a command), it gives the keyboard back to where it
    was: a field with its caret, or the chat. When that is gone or was nowhere, the active chat's terminal gets it.
    Every other window, menu and inline form gives it back too when it closes (`useFocusReturn` in `focus.js`), and so
    does the phone's Go to Chat opened with Cmd+K.
  - Questions are answered in place, never routed (`questions.js`, English and Russian): *who needs me?*, *what was
    done today?*, and *the last chat about X* / *chat where we …*, which searches X with `latest` (or by relevance for
    "chat where") and shows the same rows.
  - **Over any app** (Real.app on the Mac): the same palette in a floating panel on a global shortcut, ⌥Space unless
    changed. Settings → Keyboard Shortcuts → *Palette from any app* shows it as a button: a click records the next key
    combination (*Type a shortcut…*; a modifier alone waits for the key, Esc cancels, a click elsewhere too) and posts
    it to the app (`paletteShortcut`, APP.md), which checks it, registers it at once and answers with the shortcut as it
    now is. *Turn Off* removes it (the button then reads *Off*; a click records one again); a changed or turned-off
    shortcut has the row's mark and *Reset to ⌥Space*, and Restore defaults resets it too. The combination needs ⌘, ⌥
    or ⌃ (⇧ alone is not enough), not one macOS uses (⌘Space, ⌃Space, ⌃⌥Space, ⌥⌘Space, ⌃⌘Space, ⌃⌘Q, ⇧⌘3/4/5) and not
    ⌘ with a key alone (⌘Q, ⌘C: every app's own); keys: letters, digits, punctuation, Space, F1–F12. A refused one, or
    one another app holds, leaves the old shortcut working; the row says why in one line ("Another app uses ⌥⌘P. Pick
    another."), also while another app holds the shortcut chosen before. The menu-bar item's Palette and the tour's
    step show the current shortcut; with it off the tour leaves its step out. Cmd+K in the window does not change.
    Real for Windows has no panel over other apps, so no such row.
- **Windows over the page** (dialogs, questions, the guide, What's New, a picture, a file, the phone's screens)
  take the keyboard when they open and keep it: Tab and Shift+Tab go around the window's own controls, buttons too
  (WebKit's own Tab passes them over), and never reach the chat under it. One listener does it for all of them
  (`keepTabInside` in `focus.js`): it knows a window by its backdrop's class (`WINDOWS`), so a new dialog in a
  `.modal-backdrop` needs nothing more, and the highest one gets the key. An HTML file's page passes its Tab on to the
  viewer. The app's shortcuts (Cmd+1–9, K, N, W, …) do nothing under an open window, and a chat's terminal does not
  take the keyboard from it: both ask the same `windowOpen`. The palette is the exception, the shortcuts work in it.
  On the phone's page a note, a chat's notes and a file are screens, not windows: Cmd+K opens Go to Chat over them
  (layer 350). Esc goes back to them; a chat picked there closes the note, which saves its words.
- **Usage tab** (the gauge in the activity bar, *Open Usage* in Cmd+K): one card per signed-in account (`GET /api/usage`; none for Qwen Code, Kimi Code, OpenCode or Orbit),
  also accounts no Space uses ("No Space uses it"). **Add Account…** (also in Settings → General → Accounts and in Cmd+K)
  opens the sign-in dialog without a Space. Antigravity shows the computer’s Google login or starts
  `POST /api/accounts/antigravity/login`. Claude Code and Codex use `POST /api/accounts/new/login`. A hint says that
  one login in several organizations or teams gets an account for each, the organization chosen on the sign-in page. A
  signed-out card's *Sign in* opens the sign-in dialog for that account (its first Space's, or none). The page reloads
  when a sign-in closes or an account comes or goes.
- **Inbox**: agents with `needs_input` or just `done`, and notes whose reminder came (a clock, the tag "reminder", the
  note's place and when), sorted by time; click to jump (a note opens in AJournal). A toast appears on each `notify`
  event and each `reminder` (Open, Done). Home's **Needs you** and the phone's have the same reminders.
- **Status bar**: "N open · N working · N need input", remote on/off, current Space, Map. Remote is on when the local
  network or Use from anywhere (the relay) is; the activity bar's Remote icon says the same in its tooltip and dot.
- **Space header**: "Windows: … · saved 12s ago" from `savedAt` (nothing when the field is missing).
- **App Icon** (Settings → Appearance, `app-icons.js`; only in the Mac and Windows apps, once the app has said which icon
  it wears): ten pictures in a grid, a radio group: one stop for Tab, arrows move the choice. A click changes it at once.
  The iPhone has the same ten in Settings → App Icon, three in a row (two with the accessibility text sizes). What
  shows the icon on each system is in APP.md, "App icon".
- **New feature** (`intro.js`, `components/Intro.jsx`; iPhone: `ios/Real/Intros.swift`): one window for a large new
  feature: a picture, a title, a sentence, Try It (opens the feature's place) and Not Now; Esc and a click outside close
  it. The entries are one file for every client, `web/src/intros.json`: `id`, `version`, `title`, `text`, `image`
  (`web/public/intros/`; on the iPhone `Intro-<id>` in the asset catalog), `button`, `action`, `clients` (`mac`,
  `windows`, `web`, `phone`, `iphone`) and `needs` (what the server's capabilities or the app itself must have; `appIcon`: an app that can change its icon). Only the newest entry a client
  has is shown by itself, once per device (`orbit.introsSeen`; it counts when the window opens), at most one per launch,
  from 20 s after the start and after 4 s without keys and clicks, never over a window, a menu, the tour, a recording,
  text being written, a chat that waits for an answer, or Needs you on screen (Home, the Inbox, the phone's list). Someone new gets the tour, and all entries count as seen.
  What's New lists them with Show. **One window per launch**: the tour, What's New, the new feature, the star card;
  after one of them the later ones wait for another launch. Nothing is sent or counted.
- **GitHub star** (`star.js`): the "Enjoying Real?" card above the toasts, never on the phone. It shows when a chat just
  finished its reply, the window is visible, no dialog is open and no key was pressed for 1.5 s; first after 5 finished
  replies and at least an hour after the first one. Each showing (and Later or ×) sets the next one at 15 more finished
  replies and 2 days; at most 5 showings in all. Star on GitHub stars through the user's `gh` (POST `/api/star`), else
  opens the repository; "Don't ask again", a star, an opened repository, or `gh` saying it is starred end it for good.
  The counters are in localStorage `orbit.starAsk` (`{v: 2, turns, firstAt, next, until,
  asks, done, never}`); counters from before version 2 (`step`, doubled by each Later) move over: a Later pressed then
  counts as a showing and is followed by the new rhythm, `done` and `never` stay.
- **Send Feedback…** (`feedback.js`, `Feedback.jsx`): the one way to write to the author, in Settings → About, ⌘K,
  Help (**?**), Real.app's Help menu, the last row of What's New and the phone page, when `capabilities.feedback` is on.
  A window with the text, an optional email and a line that shows the rest of what is sent: "Also sent: Real 0.13.0,
  macOS 15.6, arm64. Nothing else." (from GET `/api/about`). Send is ⌘↩; the text stays in localStorage
  `orbit.feedbackDraft` until it is sent, with its `id` after a failed try, so Try again cannot make two. An error
  offers an email instead; "Report a bug on GitHub" is a link in the window. Nothing asks for feedback on its own. The
  message goes through Real's server to a Worker (`feedback/`), which passes it to the author's Telegram chat, and
  without the email to the team's group. When the
  capability is off (no address, an older server, the demo) the same places have Report a Problem… and Report by Email….
- **Report a Problem** (`report.js`): the link in Send Feedback, or the item in its place, opens GitHub's bug form
  (`.github/ISSUE_TEMPLATE/bug_report.yml`) in the browser, filled in through the address: `version` (Real's, and where
  the page runs: Mac app, Windows app, browser, phone browser, the demo; "on a server" for a headless one), `system` and
  `agents` of the computer the server runs on (GET `/api/about`, asked when Settings, ⌘K or Help opens). Real sends
  nothing. `report-url.js` puts only names from its own lists and numbers there, never a path, a name or a log, so the
  address stays under 1,000 characters. Without an answer the form opens with the version and system the page knows; the
  demo asks nothing and has them from its own address (`&version=`, `&host=`). The field ids are used by released
  apps and do not change. **Report by Email…** opens the support page, which has the email address.
- **Orbit.app**: one native window; Spaces switch in place (an earlier per-Space window mode was removed at the user's request).
- **Keys**: Cmd+K palette · Cmd+1..9 tabs (on the Wall: its tiles) · Cmd+W close tab · Cmd+N new chat in the current project · Cmd+G map · Cmd+E Wall · Cmd+Shift+I next chat that needs input · Cmd+I inbox.
- **Mobile** (a phone's browser: under 768 px with touch and no mouse; a computer and a tablet have *The mobile layout*
  below): one column laid out as the iPhone app (*Phone navigation* below): a tab bar, then Home → a
  Space → a project → the chat. A chat has a **Chat** view (`web/src/components/Chat.jsx`),
  built only from `GET /api/agents/:id/messages`, so it works for every chat (background, asleep, open in VS Code) and later
  for other agents: user bubbles; assistant markdown (markdown-it, no raw HTML, links in a new tab, code blocks scroll
  sideways); tool steps as one-line rows (icon, name, title, ✓/✗, tap for the output), consecutive ones folded into
  "N steps"; questions as a card whose options send "↓ × n, Enter" (`submit:false`), answered once a later user message exists.
  It opens at the bottom, follows new messages while the reader is there (else a "Latest" pill), loads older pages with
  `before`, and polls `after=<cursor>` every 1.5 s while visible, 0.7 s while the chat works (`reset` replaces the list; a known id
  replaces in place). A typing indicator shows while the chat works, with `live.detail` beside it, an amber banner while it needs input. The composer (a textarea: one line
  when empty, growing to 6 lines, only then scrolling — its height counts the border, so it never overflows by a few
  pixels; Enter = new line, Send submits) posts `/send {text, submit:true}` and shows the text as a dim pending bubble until
  the transcript has it (or 20 s); errors show under it (`live_elsewhere`/`not_reachable`: open it on the Mac; `not_signed_in`:
  the sign-in dialog). A key row behind ⌨︎ (Esc, ↑, ↓, Enter, Tab, Shift+Tab, Ctrl+C) sends raw keys (`submit:false`), because
  phone keyboards lack them. The header says status · project · where it runs (`sendVia`: background, asleep — will wake on
  send, open in VS Code, or read-only, which disables the composer with `reason`). A Terminal | Chat switch keeps the xterm
  (with its own key row and input) for attachable chats: a chat opens in Terminal, as on the iPhone, and the last pick
  is kept for the next chat (`localStorage` `orbit.chatMode`); a chat that is not attachable shows Chat. Finder files
  dropped on the chat view (Real.app, `data-path-drop`)
  and images or copied files pasted into its composer (saved with `POST /api/uploads`) are attachments, as are AJournal
  notes (the book button, or Add to chat in AJournal): cards in a row above the message (a picture's preview, else an
  icon, a name and a line such as "Note · 2 images"; × takes one off). Send puts their references before the words
  (after a leading `/command` or `$skill`, which must stay first): a file's path as a shell word, a note as described
  under "Notes into a chat"; Send works with attachments and no words. In the bubbles, references at the start of a
  user message (and a note's anywhere) show as small chips; `[Image #1]` too. A drop elsewhere on a narrow window's
  chat screen goes to its terminal, or to the Chat view's message when that view is open. A drop is taken by the chat
  under the point even when a toast lies over it (`elementsFromPoint`). What is typed and not sent is kept per chat
  (`localStorage` `orbit.chatDraft.<id>`, and the attachments in `orbit.chatAttach.<id>`) until it is sent. A user message keeps the text Claude Code wraps in
  `<pasted_content id="…">` tags without the tags (also for `lastPrompt`).
  Home ends with **This device → Notifications**: "Needs HTTPS" on plain http, "Share → Add to Home Screen" in iPhone
  Safari, Blocked, or Turn on (permission from the tap, then `pushManager.subscribe` with the VAPID key →
  `/api/push/subscribe`) / Send test / Turn off. `web/public/sw.js` only shows pushes (no fetch handler); a tap focuses
  Real and opens the agent (`open-agent` message), or opens `./?agent=<id>`. Registered only on a live server.
- <a id="phone-navigation"></a>**Phone navigation** (the web phone page, the list of the mobile layout on a computer, the iPhone app, and where
  said the desktop sidebar; one behaviour everywhere, decided 2026-12-09):
  - *Chat order in a project (and General)*, also in the sidebar: pinned first, in the order they were pinned
    (`pinnedAt` ascending; pins from before `pinnedAt` existed first, by name), then `lastActive` descending. A chat that
    is asleep (no process: `dormant`, or `idle` with `attachable:false`), not pinned and older than 2 days hides behind
    "Show N older"; if that would leave the project empty, its 3 newest chats stay. On the phone the tap opens them for
    this visit; the sidebar remembers it per project.
  - *Pin* puts the chat at the top of its own project, with a pin mark. There is no Pinned section anywhere. The server
    keeps the time of pinning (`pinnedAt`); pinning a pinned chat again keeps it.
  - *Projects* (`lib.js` `sortProjects`, RealKit `ChatOrder.spaceProjects`): the ones with chats by the ↑↓ menu by
    *Projects*: **Recent activity** (the project's newest `lastActive` first; the default on the phone, the iPhone app
    and in the mobile layout), **Name** (A–Z, ignoring case: `localeCompare`, base sensitivity; the sidebar's default) or
    **Chats** (the most live chats first); ties by name. Then the projects without chats A–Z, General last. Kept per
    device (`orbit.projectSort.phone` / `.sidebar`; the iPhone app's `UserDefaults` `projectSort`).
  - *A project's row* (phone, mobile layout, iPhone app): the name (semibold; dimmed without chats), under it the newest
    chat and its age ("atlas-main · 2m"); on the right an amber count of chats that need input and a blue one of chats
    that work (each only when > 0), the number of live chats in grey, and a chevron that turns when the project is open.
    Its chats follow it, indented. On the phone page and in the mobile layout it starts with a folder (a tray for
    General), and a tap opens the project's chats on a screen of its own (*A project's screen* below).
  - *Folding*: on the phone page and in the mobile layout a Space's sections (Now, Active, Older) fold by a tap on
    their header, kept on the device (`localStorage` `orbit.spaceFolds`: `<space>/<section>` tokens, listed = folded
    for Now and Active, = open for Older, which starts folded). In the sidebar a tap on a project's row folds it (the
    `collapsed` keys `p:<space>/<project>` and `sec:<space>:chats`). New activity does not unfold either.
  - *Tab bar* (the phone page, as the iPhone's): floating at the bottom, **Spaces** (badge: the
    chats that need input), **AJournal**, **Map**, and **Search** on its own (Go to Chat's lists on a screen of its own,
    without a chat: Needs you and Recent; typing searches the same way; a pick opens the chat and Back returns to
    Search with its query, results and place; picking the tab puts the cursor in its field); not shown in a chat. Spaces keeps where it
    was (a Space, a project) while another tab is open; a tap on the open tab goes back to its first screen. The screens
    have the iPhone's bar: round buttons, a large title that shrinks into the bar once the list scrolls under it
    (`MobileBars.jsx`), inset grouped cards, the system font; the colours are the app's dark and light themes.
  - <a id="mobile-layout"></a>*The mobile layout* on a computer and a tablet (the owner's request, 2026-12-15: "the UI
    is a little simpler, that is all, and it reads well on a wide screen and on a narrow one"): the same Real with less
    around it, not a page of its own (`state.simple`, `Simple.jsx`). No tabs, no status bar, no Spaces in the activity
    bar; one open chat in the middle and a list with large rows. `settings.layout` (`localStorage` `orbit.settings`, this
    device) is `auto` (the desktop; default) or `mobile`.
    - *The switch* in the title bar, right after Real (`role="switch"`, "Mobile layout"), in the same place in both
      layouts. The same setting: Settings → Appearance → **Layout**, View → **Mobile Layout** on the Mac, and one command
      in ⌘K (**Switch to Mobile Layout** / **Switch to Desktop Layout**). Under 768 px (`state.narrow`) the desktop does
      not fit: the switch is on and disabled, its tooltip says why, and ⌘K has no such command.
    - *Nothing is lost*: the editor, the chat's terminal and AJournal's pane are the same elements in both layouts
      (`App.jsx` keeps their places), so a switch or another width in the middle of typing, a recording or a drawing goes
      on where it was, with the keyboard in the same field.
    - *The activity bar* names its buttons: Chats, AJournal, Map, Board, Wall, Inbox, and Remote, Usage, Settings. In a
      narrow window it stands at the bottom with the last three under **More**, and is hidden while a chat is open.
    - *The list* (`SimpleList`) is the phone's Home, Space and project screens (below), with the open chat marked. The
      open chat is always in it: in Home past the group's limit, in its Space's Now, in its project; a chat opened from
      elsewhere takes the list to its Space or project and scrolls to its row (`useFollowOpenChat`). The Space chips
      stay on top as it scrolls and take two rows at most, then **+N** shows the rest (**Less** folds them). A Space's …
      and a right click on its card have the sidebar header's whole menu (`spaceMenuItems` in `menus.js`); its screen
      ends with **Windows** (the sidebar's, folded) and **Archived** (folded), and **Find a project or a chat** finds
      both. A row dragged onto a project moves the chat there, onto a Space's card or chip moves it to the Space, with
      the sidebar's rules (`components/drag.js`). Inbox and Remote open in the list's place.
    - *Room*: the list stands beside what is open while a chat keeps 480 px (`listBeside`); it is 340 px wide until it is
      dragged (280–520, `orbit.listWidth`). With less room it waits, and ⌘B or the button in the chat's bar (**Show
      List** / **Hide List**, **Chats** in a narrow window) brings it over the chat; a press beside it puts it away. A
      narrow window shows the list or the chat.
    - *The Wall and a board* need more: the list steps aside unless 640 px are left beside it (two columns of chats), ⌘B
      brings it over them, and it is back with a chat. In a narrow window the Wall has as many columns as can be read, at
      least one, its tiles are at least 12 lines high and the rest scrolls; a board takes the whole width. A row dragged
      onto the Wall or its button adds the chat to it.
    - *The chat's bar* (`SimpleBar`): the list's button, the dot and the name (a click lists what is open here, with
      Close and Close Others), its status, Space and project, **Next** while another chat needs input (in … in a narrow
      window), **Terminal** | **Chat**, AJournal and ….
    - *Terminal* is the desktop's: the whole height, the keyboard in it at once, nothing under it. The key row and the
      message line are for fingers only: the phone's page, and a tablet without a mouse or a trackpad (`state.touch`:
      `(hover: none) and (pointer: coarse)`). In **Chat** the message stays; what needs keys is answered by a button that
      goes to the Terminal. Text is at most 760 px wide.
    - *AJournal* is the desktop's pane on the right, beside a chat or the Map; in a narrow window it covers the window and
      × closes it. The chat bar's AJournal button opens the notes that chat can use (`toggleChatNotes`); again closes it.
    - *Nothing open*: at the start, and as the layout comes on, the chat you had last in the Space on screen opens
      (`openLastChat`; not in a narrow window, which starts with the list). After the last one is closed the middle says
      "No chat is open" with **New Chat** (⌘N) and **Find a chat** (⌘K). The Real button opens the Home page.
    - Every shortcut of the desktop works; ⌘K is the desktop's palette. Messages show at the bottom right, in a narrow
      window right above the activity bar, or under the open chat's bar.
  - *Home* (`MobileHome`): the large title **Real** with "N working · N waiting", a pencil (New chat in the chip's Space,
    else the first one). Chips All + `visibleSpaces` (badge: the Space's needs_input count; kept in `localStorage`
    `orbit.mobileSpace`) narrow the list in place. Then every chat that is not archived, by `liveGroup()`: **Needs you**
    (`lastActive` ascending: the longest waiting first, so it holds still), **Working**, **Open** (idle and attachable,
    live_elsewhere, failed) and **Recent** (the 5 newest asleep), newest first; each shows 8 rows, then "Show N more";
    an empty group is not shown. Rows: dot, name, Space › project (only the project, or General, while one Space's chip
    is on), the last reply or prompt (green "Finished ·" after a
    `done` notify, until the chat is opened), age. Then the Space cards (initials on the Space's colour, chats ·
    projects, the counts, its newest chat), then This device (push for a phone's browser; not in the mobile layout on a computer, where
    the chips wrap instead of scrolling sideways and rows highlight on hover).
  - *Rows hold still* (`web/src/components/stable.js`): while a list is touched or scrolled and 2 s after, every project
    and every chat
    keeps its group and place (a new one goes to the end of its group); its dot and text change in place. Then the new
    order slides in (FLIP, 220 ms; none with reduced motion).
  - *Android's Back* (`web/src/back.js`, only on Android: Chrome and Real for Android): it presses the Back, Close or
    Cancel on top of the page (the last visible control marked `data-back`: a screen's Back, Go to Chat's Cancel, a
    dialog's Cancel, the file and image viewers' Close, the AJournal's Back), or closes a menu or Quick Pick. While
    there is one, the page holds a `CloseWatcher`, which Chrome hands Back to before its history; its `close` presses
    the control, and a new watcher opens while there is still one. (History entries would not do: Chrome skips the ones
    a page pushes without a tap, so the second Back in a row would leave Real.) Esc on a keyboard closes the watcher
    too, after the page's own Esc handlers, so it does not step back twice. On Home there is none, so Back leaves Real;
    Chrome before 120 has no `CloseWatcher`, and there Back always leaves. A new chat, Space or
    project with something typed in it holds Back (its Cancel would discard the text); an empty one closes. A note is
    kept, so Back closes it as Done does. A window with no marked control gets Esc; AJournal, Map and Search go to the
    Spaces tab.
  - *The relay's page on Android* (Real for Android is this page). **Permission to send** (`web/src/consent.js`): the
    iPhone's rule ("iPhone app: permission to send", below) for this page: what carries the user's words, files or names
    waits in `RelayClient.request`, and typed terminal input in its sockets, until *Send to AI Services?* is answered;
    Not Now rejects with `cancelled`, which no screen shows as an error. The answer is `localStorage` `real.aiConsent`
    (a version: a new list of services asks again). Not asked in the demo. **Not paired** (`RelayScreens.jsx`): Scan QR
    Code (`BarcodeDetector`; hidden where the browser has none), Paste Link, Try the Demo, and ⓘ, About Real
    (`AboutReal.jsx`: version, tour, AI Services, privacy policy, support, Pair with Another Mac…), which is also a row
    of This device. **A pairing link in an open page** (`onPairLink()` in `state.js`): Android brings the running app to
    the front and only the address's hash changes, so the page listens for `hashchange`. Not paired (or in the demo): it
    pairs. The computer it is paired with: nothing changes. Another computer, here and at a start: *Pair with the other
    computer?* Cancel keeps everything. Pair reloads the page with that offer; the stored pairing is replaced only once
    the other computer has answered, and until then **Back to <the paired one>** returns to it. A note's draft
    (`orbit.noteDraft@<hostId>/<note id>`) and kept recordings and files carry their computer's id and are saved only there.
    **Offline**: the relay's `sw.js` keeps the page (`relay/src/offline-sw.js`), so it opens and says *No
    internet connection*. **Notifications**: at every start a phone that has them on tells the computer again
    (`renewPush()`), with a new subscription when the old one was made with another computer's key. **Terminal symbols**
    Android has no text font for (⏺ ✳ ⏵ ⏴ ⏸ ⏹) are drawn as ● ✱ ▶ ◀ ‖ ■ (`android-glyphs.js`).
  - *Go to Chat* (`web/src/components/Switcher.jsx`; the iPhone's is below in "iPhone app switcher"): a tap on a chat's
    title (its name with a chevron), the Search tab, or touch and hold on a chat's Back opens a full-screen sheet. Before typing: **Back to <the chat before>**
    (the one this chat was opened from, else the last one opened on this device), the chat's project's other chats as
    its project shows them, **Needs you** (the longest waiting first), **Recent** (the last 8 opened on this device,
    `localStorage` `orbit.recentChats`, without the ones in Needs you). Typing ("Search chats") matches every
    word against the Space, project and chat name (2), failing that also the prompt and reply (1) — `matchChat()`, the
    iPhone's `ChatOrder.match` — best first, then newest, at once; 120 ms later the chat search (`/api/agents/search`,
    as Cmd+K) puts its chats first, conversations and older chats included, each with the passage that matched in
    place of the last message; up to 50; Enter opens the first. A pick opens on top of the
    current chat (`mobile.trail`); one already on the way back is returned to, so Back walks back through the chats
    before, then to the screen the first one was opened from (`mobile.back`: its project, a Space or Home). Next to the
    Terminal | Chat switch a **Next** chip shows while another chat needs input
    and opens the longest waiting one the same way. No new tabs or screens.
  - *New Space* (decided 2026-12-10, simplified the same day to match the desktop): a **+** in the header of Home's
    Spaces section (with no Spaces, a New Space button in the empty Home) opens a sheet: **Name**, **Folder**. The
    folder follows the name as `<parent>/<slug of the name>` (the parent most Spaces' roots share, ties by name, else
    `~/work`; the slug as the server's: NFKD, lowercase, `[^a-z0-9]+` → "-", trimmed, 32 chars) until the user types
    in it; emptied, it follows again. Below, **Folders of chats outside your Spaces** (`suggestSpaceFolders`, the
    iPhone's `NewSpace.suggestions`): a tap puts the folder in, and its name when Name is empty. **Create** posts
    `POST /api/spaces {title, root}`; a refusal shows in the sheet in the server's words (with `exists`, also **Open
    <Space>**). On success the new Space opens, and nothing else.
  - *New project*: Active's header in a Space has ↑↓ and a **+** (when the Space has a root). The **+** puts a name
    field at the top of Active, as the sidebar's New Project: **Create** or Return posts `POST /api/spaces/:id/projects
    {name}`; ✕, Esc or an empty name puts it away; a refusal shows under the field in the server's words. On success
    the project stays in Active while the screen is open; nothing opens. A Space with a root and no projects also shows
    a **New project** row in Active.
  - *A Space's screen* (`MobileSpace`): the large title (the Space, its folder under it), a pencil (New chat in General),
    Show on Map, and … (Space Settings…). **Find a project** filters by name (every word, `matchChat`), over Active, Older
    and General ("No projects match" when none). Without a query: **Now** (its chats that need input, the longest
    waiting first, then the working ones, newest first; each names its project), **Active**, **Older** and **General**
    by `spaceRows()` in `lib.js` (the same cases as the iPhone's `ChatOrder.spaceRows`, checked in the web smoke test):
    Active holds the projects, in the order of *Projects* above, with a chat active in the last 14 days, and the ones
    made on this screen; when none has one, the three with the newest chats, titled **Recent**. Older holds the rest
    (the quiet ones, then the empty ones A–Z). General shows when it has chats. There is no "Show N empty projects".
  - *A project's screen* (`MobileProject`): the large title (the project or General, the Space under it), a pencil
    (the only button for a new chat there) and the chats in *Chat order*; Back returns to the Space.
  - *New chat in a project* (the web phone page and the mobile layout): a project's row in
    the Space (and General's) ends with a **+** (as in the sidebar), its screen has the pencil: one button each; a long
    press on the row (a right click with a mouse) opens its menu: **New Chat in <project>**, Show on Map, Copy
    Path. Each opens the New chat screen with that project (General: none) chosen. A Space's pencil starts a chat in
    its General, so a new Space's first chat can start there. Not in Other (`space.virtual`).
  - *New chat* there (`MobileNewChat.jsx`, over the sidebar form's `useNewChat`), as in the iPhone app: the message
    first, focused. The title is the place; under the message the agent with its account, the folder and Start (⌘Enter
    too). Each opens its list in the same sheet, Back or Esc leaves it. *Place*: the Spaces as chips, their projects in
    the ↑↓ order, General last; the search looks in every Space; what is typed comes along. *Agent*: one with several
    accounts lists them, one row per login (`chatAccounts` in `lib.js`, the sidebar's form too), the Space's own first; another is sent as `account`, for that chat only. *Folder*: Main copy,
    Project folder, Space folder, each with what it means; then the other `checkouts` as *Worktrees* (`worktreesOf`: the
    ones a chat last ran in first), with a search past six. **A worktree is never remembered or picked by itself**, also
    not one the sidebar form remembers in `runInCopy`: the next chat starts in the main copy. "…" has the name and the
    permissions; others than the default are said over the buttons, as are a missing sign-in (with Sign in) and an
    agent to install. On iOS the keyboard covers the page, so the sheet follows `visualViewport` and Start stays in
    view; Android's Chrome makes the page smaller by itself (`interactive-widget`).
  - On the web phone page and in the mobile layout the others are `MobileCreate.jsx` (`NewSpaceScreen`, `NewProjectField`)
    and `MobileSpace` / `MobileProject` in `Mobile.jsx`; the folder
    rule is `defaultSpaceFolder` / `folderSlug` in `lib.js`. The mobile layout has the desktop's New Space dialog instead of
    `NewSpaceScreen`. New Space on the phone shows no toast: the new Space's screen opens. While a list is held (`useStableGroups`), a new project's group still shows at once in its place.
  - *"/" in a chat's message* (`Chat.jsx` `SlashList`, the iPhone's `SlashList`): "/" (or "$" for a Codex skill)
    while the message is a bare name lists `GET /api/agents/:id/commands` (fetched once per chat view): Skills,
    Commands, Built-in under their titles; typing narrows to one list (name starts with it or a plugin's part does,
    then contains it, then from 3 letters its description). A tap, or ↑ ↓ and Enter / Tab, puts "/name " in the
    message; nothing is sent. Sending fixes a command's case ("/Compact" → "/compact").
- **Pairing screen** (any browser): when the API answers 401 `token_required` (or 403 `remote_disabled`), a full-screen
  "Pair with your Mac" asks for the 6-digit code (numeric, one-time-code autofill, submits at 6 digits) and keeps the
  token like `#token=`. Installable as a Home Screen app (manifest with PNG icons, apple-touch-icon).
- Remote panel: on top **Use from anywhere** (the relay): a toggle, the one-time QR with its countdown, the paired
  phones with Remove; a status line only when the relay is not reachable. Below, folded, **Local network and
  Tailscale** (open by itself when it is on and the relay is off): a toggle; when on, the QR with the token next to the
  6-digit code and its countdown (re-fetched when it expires), the addresses (https first, token masked, copy) and one
  hint line (use https / run `tailscale serve` / plain HTTP is readable on the Wi‑Fi). Last, once a phone gets
  notifications, one line with "Send a test".
- **iPhone app home** (`SpacesTab`): chips All + `visibleSpaces` (badge: its needs_input count; `UserDefaults`
  `homeSpace`) over Needs you (lastActive ascending), Working, Open (failed, live_elsewhere, idle and attachable) and
  Recent (5 asleep), newest first, each up to 8 rows then "Show N more"; rows: dot, name, Space › project (only the
  project while one Space's chip is on), the last
  reply or prompt (green "Finished ·" after a working → open change the phone saw, until opened), age. Then the Space
  cards, with room under the last one for the floating tab bar. The order is held while touched, as below.
- **iPhone app lists** (`ios/Real/SpacesView.swift`, rules in `ios/RealKit/Sources/RealKit/Navigation.swift`
  `ChatOrder`, the same as the web phone page, checked by `realkit-check`): a Space (`SpaceView`) shows **Now** first: its chats
  that need you (the longest waiting first), then the working ones (the newest first), each with its project after the
  name (under it at the accessibility text sizes); no such chats, no section. Then the projects in sections, as Slack
  and Linear group channels: **Active** (a chat in the last 14 days; when none moved lately, **Recent**: the 3 with
  the newest chats; a project made on this screen stays), **Older** (the rest and the empty ones; `ChatOrder.spaceRows`)
  and General last, on its own. Each section's header is a button: a chevron before the name, then how many rows; a
  tap folds or opens it, animated. Older starts folded, the others open; this iPhone remembers each change per Space
  (`UserDefaults` `spaceFolds`, one `<space>/<section>` per line for the sections that differ from their default).
  Active's header ends with the ↑↓ menu (`ChatOrder.ProjectSort`, Recent activity by default) and + (New project);
  at the accessibility text sizes they go under the name. A project's row, as Files lists folders: a folder icon (a
  tray for General), the name (bold while a chat in it needs you or works; long names cut in the middle), its newest
  chat and when; then an amber dot with how many need you, a blue one with how many work, and how many chats it has
  (under the name at the accessibility text sizes). Empty projects are dimmed. **Find a project**, always above the
  list, matches every word of the name (`ChatOrder.match`) in all sections, folded ones too, and shows the hits as one
  list without sections; none: "No projects match". Rows and headers are a whole number of points high, so the
  separators stay put (a fractional height left a hairline under a section's first row). A project's row opens its
  chats on a screen of its own (`ProjectView`, `Route.project`). Both lists leave room under the last row for the floating tab bar. In a project: pinned chats first (in the order pinned, by `pinnedAt`; pins without it first, by name), then by
  `lastActive`; asleep chats (dormant, or idle and not attachable: a grey dot) older than 2 days behind "Show N older"
  (a project left empty shows its 3 newest). While a list is touched or
  scrolled and 2 s after (`onScrollPhaseChange`), its order is held: rows show the live status in place, and the new
  order comes in animated. The Space's last row is **Archived** with the number of its archived chats (`ChatOrder.archived`;
  none: no row), folded each time the Space opens; its chats are listed newest first, each with its project. A long press
  on an archived chat, there or in the search, and its **…** menu have **Unarchive** (`PATCH` `archived:false`): the chat
  goes back to its project and nothing starts. Other stays on the home while it has only archived chats. Cleaning up and
  deleting are on the computer. New Space (`NewSpaceSheet` in `ios/Real/NewSpaceView.swift`, folder rules in `NewSpace`),
  New project (`NewProjectField`) and the projects' order (`ChatOrder.spaceProjects`) as in "Phone navigation"; in the demo they change only the
  demo, with the server's messages (`AppModel.demoCheck`). A project's row ends with **+** (its own
  button, at least 44 pt), a new chat in that project; on its page the pencil at the top is the only
  button for it. Other has neither.
  A refusal (`prompt_required` from a Mac without it) shows in its words. On `agent_renamed {from, to}` (a Codex or Antigravity chat
  started without a message gets its real id) the tabs move a screen on `from` to `to` (`followsRenames`), and Recent
  follows; the demo does the same with its own Codex chats.
- **iPhone app New chat** (`ios/Real/NewChatView.swift`, `NewChatPickers.swift`; rules in
  `ios/RealKit/Sources/RealKit/NewChat.swift`, checked by `realkit-check`): a sheet with the message's field, focused.
  The title is the place (project over Space, with the computer when there are several); over the keyboard stand the
  agent with its account, the folder, and Start, one under another at the accessibility text sizes. Each opens its list
  inside the same sheet; a tap picks and goes back.
  - *Place*: the Spaces as chips, General and the Space's projects in its own screen's order; the search looks in every
    Space. From the home the chat starts in the chip's Space, else the Space of the chat opened last.
  - *Folder* (`RunFolder`): *Main copy*, *Project folder* (when it is not a copy itself), *Space folder*, each with what
    it means; then *Worktrees*, the project's other `checkouts`, the ones a chat last ran in first (from the chats'
    `cwd`), then by name, with a search when there are more than six. The default is the folder picked last in this
    project (`UserDefaults` `newChatRunIn.<space>/<project>`: `main`, `project`, `root`), else the main copy; outside
    Git, where most chats of the Space run, as on the Mac. **A worktree is never remembered** (the Mac's form does
    remember it): it was picked for one chat, and the next one would start on that branch unseen. The Spaces are read
    again when the sheet opens; a worktree that is gone stops being the choice, and a 400 `bad_checkout` at Start puts
    the default back and says so instead of starting elsewhere.
  - *Agent and account*: the agents the computer has; one with several accounts (`GET /api/accounts`) lists them, the
    Space's own first. The route lists sign-in folders; the list has one row per login (agent, e-mail without case,
    `orgId`: `identityOf`): the Space's folder for its own login, else the first folder that works, an expired one last.
    A folder without an e-mail and another provider's key stay rows of their own. A draft that kept a folder without a
    row starts on its login's row (`Space.account(of:picked:known:)`). Another account goes as `account` of `POST /api/agents`, for that chat only; the Space keeps its
    own. The agent is remembered per Space (`newChatAgent.<space>`). A Mac without the route, or a Space passed on by a
    hub, offers the Space's account.
  - *Signed out*: said on the button, in the list, and over the buttons with what to do. Claude Code, Codex and
    Antigravity sign in on the computer: Start is off (the server would answer 401 `not_signed_in`, or open Google's
    sign-in in a terminal), and the accounts are read every 5 s until it can turn on. A login that expired since comes
    back as that 401; no chat is made. Qwen Code, Kimi Code and OpenCode sign in inside a chat: Start asks, then opens
    an empty one; the message is not sent and stays the draft.
  - *… → Permissions*: Ask, Auto, Full Access from `GET /api/permissions?space=`, the computer's default ticked; hidden
    for an agent without the choice and from a server without the route. Another one goes as `permissions` of `POST
    /api/agents`, for that chat only, and is said over the buttons. 409 `permissions_not_accepted` says to accept Claude
    Code's warning on the computer, or to pick Auto.
  - *… → Add a Name*. No message is needed; without a name the agent names the chat. An offline computer turns Start off
    and says so.
  - *Draft* (`NewChatDrafts`, `UserDefaults` `newChatDrafts`): message, name, place, agent, account, folder and
    permissions, kept at every change while something is written; one per computer (its hostId), so it never shows at
    another. The pencil on the home opens the one written last; + at a project keeps that project and takes the words.
    Words moved to another computer in the form become its draft. A chat about a note or an idea has a draft of its
    own. Start and *… → Discard Draft* clear it, removing the computer too. The demo keeps drafts in memory only.
- **iPhone app AJournal** (`ios/Real/JournalView.swift`, `JournalHome.swift`, `NoteCard.swift`; rules in `Navigation.swift`
  `JournalHome`, checked by `realkit-check`): the home is the notes by place. From the top: the search; Insights in one
  line (weeks in a row with a note, Monday first, up to this week or the last one; this year's notes and the days they
  were written on); *Waiting for your Mac* (the outbox); *Reminders* (the ones that came, amber, the circle is Done;
  three, then Show N more); a row of every journal (All, the Spaces in the Mac's order with their marks, dimmed without
  notes, Unsorted when it has some); then each Space **with notes** as a card: its head in its colour (mark, name,
  notes · projects; a tap opens all its notes, the chevron folds it, `UserDefaults` `journalFolded`) and its projects
  with notes as rows: the newest photo among the project's notes (else what they are: words or a recording), the name
  (two lines at most), how long ago the last note was written and its title, how many. A Space without notes has no
  card: the row keeps it in reach. Notes without a Space (one Auto is still placing too) are the last card, Unsorted.
  The projects stand in the Spaces tab's order (`ChatOrder.spaceProjects` with the
  same `projectSort`; General last), taken when the tab comes on screen: it follows chats, not notes, and holds while
  you look. A place opens as a page: a Space's projects first, then its notes as cards by month, newest first. A
  card: photos (four at most, then +N), title, six lines of words, the quote, the recording with its player; its place
  when the page holds several, the reminder, "3 ideas", files, when; "…" and a long press have the note's menu. The
  round + writes a note in the place on screen (the home: Auto); the last row always scrolls clear of it. Search
  (the home: every note, what recordings said included; a page: its own) lists cards.
- **iPhone app switcher** (`ChatSwitcher`, `SwitcherList` in `SpacesView.swift`): a tap on a chat's title (its
  name, status · project and a chevron; ⌘K with a keyboard) opens a sheet: Back to <the chat opened before>, the
  chat's project's other chats, Needs you, Recent (the last 8 opened on this iPhone, `UserDefaults` `recentChats`).
  Typing ("Search chats") matches every word against Space, project and chat name, then prompt and reply
  (`ChatOrder.match`), at once; 150 ms later the Mac's chat search (`RealAPI.searchChats`, `/api/agents/search`
  through the relay, with `includeOther`, as the phone lists those chats) puts its chats first, conversations and older
  chats included, each with the passage that matched
  (its words in bold, "You:" before a prompt) in place of the last prompt; an older chat it found is kept
  (`AppModel.remember`) so it opens like the others. The demo searches names and last messages only. Archived chats
  come after the others among the phone's own matches, and an archived row says so after its place. The Search tab
  is the same list. A pick opens on top of the current chat (`[Route].open`): one already on the way back
  is returned to instead, so Back, the edge swipe and touch-and-hold on Back lead through the chats before. Next to
  the Terminal | Chat switch a **Next** chip shows while another chat needs input (the longest waiting); a tap opens
  it the same way. Tabs stay as they are.
- **iPhone app chat** (`ios/Real/ChatView.swift`): a **Terminal | Chat** switch under the title; Terminal is the default,
  as chats open on the Mac, and the choice is remembered. Terminal is SwiftTerm over `/ws/term` through the relay (the web
  terminal's colours, 12 pt monospaced, resize messages as the view changes; ⏺ drawn as ●, which iOS fonts have). Tapping
  it types straight into the session with SwiftTerm's key bar, whose keyboard key puts the keyboard away (SwiftTerm
  would swap it for a panel of function keys); meanwhile the composer steps aside. It reconnects when the relay comes back. A finger
  scrolls it: when the app in the terminal asks for the mouse (Claude Code's full-screen mode draws on the alternate
  screen, which has no scrollback), a vertical swipe goes to it as mouse-wheel ticks at the finger's cell, one per row
  of travel plus a short coast after a flick (`RealKit/TerminalWheel`), as a trackpad sends them on the Mac; otherwise
  the view scrolls its own scrollback. A chat that isn't
  running shows **Resume** (opening `/ws/term` wakes it); one running interactively in another terminal shows why it
  can't be shown and **Show Chat**. The composer stays under both views, with the key row above it while raw keys reach the session (the open
  terminal, else `/send` with `submit:false` to a live one): Esc, ↑, ↓, Enter, Tab, ⇧Tab, ^C, one tap each, and while
  the keyboard is up a last key that puts it away. The field's glass is not interactive, so touch and hold places the
  caret. While the terminal is open the composer types into it
  (a paste, bracketed when multi-line, then Enter 60 ms later; while `claude attach` still wakes the session, through
  `/send` instead), otherwise `/send`. Typing "/" lists `GET /api/agents/:id/commands` above the composer, names that
  start with the text first; a tap fills in "/name ", nothing is sent until Send. Photos, files and AJournal notes
  (the book button: the notes of the chat's project and its Space's General) are cards above the field; Send puts
  them in first, each its own bracketed paste, as "Notes into a chat" describes: a note's file from
  `POST /api/notes/:id/for-chat` as `@~/…/note.md` (Codex: the path) with a space after it, then its pictures' paths
  (`ChatAttachment.steps`). A user message shows what it carries as chips (`RealKit/MessageAttachments`, as web
  `splitMessage`).
  The Chat view polls every 0.7 s while the chat works (else 1.5 s). Under the last message, the typing dots and
  `live.detail` ("Running npm test"). The agent's newest message, when it arrives alone while the view is open, comes
  out in whole words at 40 characters a second or faster, within 0.5 s, as Happy and Telegram show a reply arriving
  (`RealKit/ChatText`; not with Reduce Motion; history and several rows at once show whole), then whole with its file
  links. A long press on a message lifts it (your bubble as itself, the agent's text on a rounded card) with
  **Copy** (the Markdown), **Select Text** (a sheet with a read-only text view: any part can be selected; inline
  Markdown as fonts, code fences dropped) and **Share**.
- **iPhone app file links** (`ios/RealKit/Sources/RealKit/FileLinks.swift`, `ios/Real/FileViewer.swift`): in the Chat
  view the agent's messages get the links of web `filelinks.js`, by the same rules (`FileLinks.findPaths`, `pickHits`,
  `hrefPath`, `namedFolders`; the blocks split as `MarkdownText` draws them, `MarkdownBlock`): a path with a `/` or a
  file extension and an optional `:line:col`, a whole inline code span or one-line code block (spaces and all), a
  quoted path with spaces, a Markdown link to `file://` or to a path. A message asks `POST /api/agents/:id/paths`
  through the relay with the folders it names as `bases`; the messages on screen ask together, and the answers are
  remembered per chat (a bare name per set of bases, `FileLinkCache`). Files become links in the text (a
  `real-file:` URL the view opens itself); folders do not, and a `file:` link to nothing opens nothing. A tap opens
  the file read-only in a sheet from `GET /api/files` through the relay: Markdown rendered (**Preview**) or as text
  (**Raw**, remembered in `fileRaw`; a `:line` link starts in Raw), other text and code with line numbers, scrolled to
  a `:line` and that line marked, and the rest (images, PDF, audio, video, other files) in Quick Look, with markup
  off. A file outside every Space says to open it on the Mac; the Mac's refusals (`outside_space`, `not_found`,
  `too_large`) show in its words. The demo has its own files (`Fixtures.fileLinks`, `Fixtures.file`: the
  atlas-streaming chat).
- <a id="iphone-consent"></a>**iPhone app: permission to send** (`ios/RealKit/Sources/RealKit/Consent.swift`,
  `ios/Real/Consent.swift`): nothing the user writes, picks or records leaves the iPhone before they allow it once.
  `RelayClient.send`, which every request and socket message goes through, drops what `AISharing.needsConsent` names
  (`request` throws `RelayError.notAllowed`): any non-GET call that is not on its list of harmless ones, and any `/ws/term`
  text that is not a resize, a mouse-wheel tick or the terminal's own reply. Harmless: reading, chat search (the computer
  does it), pairing, `/api/push/*`, trust, seen, resume, paths, pin and archive, a chat or branch with neither message
  nor name, a note's reminder, place, hand-off and file for a chat, deletes, Proactive Off, quiet hours, unmute, Later,
  No, rating and Edit first. Held back though it carries no new words: Transcribe, Split, Keep One Note, Place
  Automatically, Look Now, a Proactive level and Yes, as the computer then calls an AI. Names (chat, project, Space) are
  held back too: the computer lists them to the model that files notes.
  The screens ask first (`AppModel.sending`, `maySend`, `JournalStore`, `TerminalSession`): *Send to AI Services?* with
  **Allow** and **Not Now**, in a window over whatever is open. Allow goes on with the action that asked, once; Not Now
  keeps the draft, and a new note stays in the outbox, which goes after Allow. Photos and files ask before their picker,
  as they upload when picked. One answer for all machines, in `UserDefaults` `aiConsentVersion`; it counts only while it
  equals `AIConsent.version`, raised when the text's services or data change. **About Real → AI Services** shows the same
  text and turns it on or off, in the demo too; the demo itself never asks.
- **iPhone app: Settings** (`ios/Real/SettingsView.swift`; the gear at the top right of Spaces, in the place of the
  computer menu): Theme (`UserDefaults` `theme`: system, light, dark; set on every window, the permission's too), Open
  Chats In (`chatMode`), Notifications (asks when iOS never did, else opens iOS Settings), Computers, AI Services, the
  privacy policy, Support, About Real (which keeps its own AI Services: the path the permission's text names) and, in the
  demo, Leave the Demo.
- <a id="iphone-machines"></a>**iPhone app: several machines** (`ios/Real/Machines.swift`, `MachinesView.swift`,
  `RealKit/Machines.swift`): the app keeps one pairing per machine (a Mac, Real on a server, a Coder workspace), each
  its own relay session, in the Keychain (`app.real.pairing`/`machines`: `[{pairing, nickname}]`; the single pairing
  of earlier versions moves there). Their Spaces and chats are one list: the first machine's ids stay as they are, the
  others' get `~` + the first 8 characters of their hostId (`research~HoMeLaB0`, the form a Mac hub will use), which
  the app strips before calling that machine; an item a hub passes on (`machine` set) is dropped when the phone is
  paired with that machine itself. With more than one machine a Space card and a chat row name the machine in grey,
  a machine that is offline dims its Spaces and chats, the Space's subtitle is "machine · folder", and the home's is
  "N computers" or "N of M computers online". The banner shows only when no machine answers. Settings → Computers
  lists the computers with their state, renames (a nickname on this iPhone) and removes them
  (unregisters its notifications there), **Add Computer…** is the pairing screen with **Scan QR Code** and **Paste
  Link** (the link `orbit pair` prints, for an SSH app on this iPhone that cannot scan its own screen; on a Mac:
  + → Connect Phone…). New Space asks Where; New chat names the Space's machine under the title and in its list. AJournal stays the first machine's. A machine that
  removed this iPhone stays listed with the reason while others remain; the only one goes back to pairing as before.
  Debug: `-RealFixtureMachines YES` puts Research on "homelab" and Personal on an offline "coder-ws"; `-RealRoute
  machines` opens Settings → Computers, `-RealRoute add-computer` Add Computer…; `-RealPair "<link> <link>"` pairs several.
- <a id="iphone-notifications"></a>**iPhone app notifications** (`ios/Real/Notifications.swift`, `ios/RealNotify/`,
  `RealKit/Push.swift`, `server/lib/relay.js`, `relay/src/apns.js`): the same notifications as Web Push (a chat needs
  input, or is done after ≥ 20 s of work; only while nobody is at the Mac unless `pushWhen: "always"`). Once paired and
  connected, the app asks iOS for permission (the first time only), registers with Apple and sends the Mac its device
  token and a key of its own (32 random bytes in the Keychain, shared with the extension, this device only):
  `POST /api/push/apns` (to every paired machine). The Mac seals `{t: title, b: text, a: chat id, k: kind, h: hostId}` with that key (ChaCha20-Poly1305,
  nonce ‖ ciphertext ‖ tag, base64) and posts `{token, topic, sandbox, e}` to the relay's `POST /relay/push` with its
  host secret. The relay holds the APNs key (secrets `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`; `APNS_TOPICS`: the
  bundle ids it sends for), signs an ES256 token and sends Apple the alert "Real: A chat is waiting for you" with
  `mutable-content` and `e`. So the relay and Apple see only that text, the token and the timing; the chat's name and
  text are opened on the phone by the Notification Service Extension (`RealNotify`), which also groups by chat. If it
  can't (no key), the generic alert shows. A tap opens the chat in the Spaces tab, on the machine `h` names. Apple's 410 (the app is gone, or the
  token is not for this app) makes the Mac forget the token. Forget Mac turns notifications off on the Mac and deletes
  the key (removing one of several machines unregisters only there). A relay without the APNs secrets answers 501 `push_not_configured` and the Mac logs it once.

### Shared chats (`web/src/share.js`, `Share.jsx`)

Only with `capabilities.people`. **Share…** (a chat's menu) opens one window for sharing and for who sees it: the name the first
time, the range, what looks like a key (`/share/keys`), people, a new invitation (its link goes to the clipboard, or shows
when it cannot), Stop Sharing when more than one sees it. The chat gets the people mark in the list and a chip by its tab.
Guests: **Open Invitation…** (the Space's menu, ⌘K), **Shared with me** first in Projects and on the phone's Home, a tab
`shared:<id>` with no field to write in, which asks for messages on the `shared` event and every 10 s while on screen.
A new chat goes to the Space on screen and is told in a toast, unless muted. **Sharing…** in the Space's menu closes it to sharing.
## Tidy Up and the archive

`server/lib/tidy.js`, `chat-delete.js`; `web/src/tidy.js`, `held.js`, `components/Tidy.jsx`. Two steps: old chats go to the
archive (one Undo brings them back), and only the user deletes. Plain rules, no model; it works with Proactive off.

- **What can go**: the folder is gone for 3 days since the last message (a drive that is not connected does not count);
  one message and 3 days; no message for `days` (14 by default). Only chats in the list, with a known last message.
- **What never goes**: pinned; working, needs input, running in another terminal (Codex: another process has its file
  open); in a tab or on a Wall of any window, with text not sent (in the Chat view, or typed in a terminal whose process
  still runs), finished and not looked at; named by a note with a reminder or by a live Proactive moment; the parent of a
  chat that runs. A chat the user kept (Undo, Unarchive, unticked in Review) comes up again only after a new message and
  the whole period. Another computer's chats are its own server's.
- **The windows' reports** (`PUT /api/tidy/held`) come a second after a change and every 5 minutes. The last one is kept, so
  a closed Real still holds its tabs; a window silent for 15 minutes while another of the same app reports is closed; a
  report older than 60 days is dropped.
- **Asking**: the card in the orb's panel (desktop layout) with Archive, Review and Not Now, and `Tidy Up Chats…` in ⌘K, which
  works at any time. After the first batch the card offers "Archive old chats by itself" (off until the user turns it on;
  also in Settings → Chats): once in 24 hours, from 10 minutes after the start, without a notification; the panel shows
  "Archived N chats · Undo" for a day. With `features.proactive` off there is no orb: the archive page says it at the
  top, while the batch can be undone (`last`, null once none of its chats is archived).
- **Review** lists them by Space → project → chat in the sidebar's order (General last, the longest unused chat first), with
  the reason in the chat's line. A tick at each level; a part of a group shows as "some". Unticking a group keeps the chats
  suggested in it now (`keep` has their ids; the server knows no groups). With one Space there is no Space level. From 60
  chats the projects start folded. The list is one stop for Tab: ↑ ↓ Home End go through the lines, → ← unfold and fold.
- **A batch** checks every chat again right before; running ones are stopped first, and one that started to work stays. Each
  write to state.json has the archived chats and the batch together, so an Undo after a restart brings back exactly what was
  archived; the daily run goes on in its batch. Changes run one at a time.
- **The flight**: up to 14 rows on screen go to the orb, 0.9 s together; with Reduce Motion they just go.
- **The archive** (tab `archive`): when and why, find, Unarchive (several), Delete…. Search finds archived chats and marks
  them. A new message in an archived chat, from any client or terminal, brings it back; opening one does not.
- **Delete** is by hand, after a question with the number of chats and of their sub-agents' chats. "Delete Older Than 30
  Days…" (archived that long ago) shows only when there is something to delete. Commands: `codex delete --force <id>`,
  `opencode session delete <id>`, `agy conversations clean <id> --yes` (1.5.19+). Claude Code, Qwen Code and Kimi Code have
  none for one chat, so theirs have no Delete. Refused, with the reason: a pinned or running chat, one with a pinned or
  running chat under it, a Codex chat another one was branched from (its file holds the branch's beginning), a Codex chat
  open in another terminal. Real removes no agent files itself, and never worktrees, code, notes or boards.
- **Claude Code's own cleanup**: it deletes a chat `cleanupPeriodDays` (30) after its file last changed, archived or pinned.
  Real does not change the setting. The archive says it once; a pinned chat with less than 5 days left has a line over it.

## Proactive

A background layer that, where the user turned it on, notices work worth coming back to (a question the user owes, work
left broken or half-done, the next step after finished work, an idea for new work) and proposes it as a **moment** in
the chat it is about. There is no assistant chat and no orchestrator chat: one entry point (the orb), and each moment
lives in its target chat, or opens the New chat form in its project. Nothing is sent without the user's Yes. Code:
`server/lib/brain.js` (detector, gate, learning, the Brain), `server/lib/brain-io.js` (the judge call, the Space's
digest), `web/src/components/Proactive.jsx` (the orb, its panel, the card), `ios/Real/Proactive*.swift` with
`RealKit/Proactive.swift` (the same on the iPhone). In `deploy` it sits behind `features.proactive`; the server answers
404 `feature_off` and the page and the iPhone app show no orb when it is off. The app takes a Mac without the route, or
with the first version's answer (`{levels, suggestions}`), the same way.

- **Levels**, per Space and per project (`state.proactive`; a project follows its Space unless it has its own; none is
  off). Set from the orb's panel (a slider per Space), the Space's menu (Proactive: …, opens the panel) and the
  project's menu (a quick pick with "Like the Space"), or `PUT /api/proactive/level`. A level decides which kinds can
  come up, how many a day, which of them may notify and how often the judge looks; it never lets anything be sent
  without the Yes.

  | Level | Kinds | Moments a day | Notifies | Looks a day |
  |---|---|---|---|---|
  | off | none | 0 | none | 0 |
  | light | `owed`, `unfinished` | 2 | none | 4 |
  | medium | + `next_step` | 4 | `owed`, 2 h apart | 8 |
  | high | + `idea`, a look every morning | 8 | all but `idea`, 45 min apart | 16 |

- **1. Detector** (no model), on every `agents` and `notify` event and once a minute: a chat in `needs_input` for an
  hour or more (`waiting`), a `failed` chat, a turn that ended after 2 minutes of work or more (`finished`), a reply
  that hit a usage limit (`limit`), a chat silent for 18 hours to 10 days whose last reply leaves something open
  (`quiet`). Each signal once. Signals of a Space wait 3 minutes for more (30 at most) and past quiet hours, then one
  judge call.
- **2. Judge**: one call per Space, at most one every 20 minutes and the level's looks a day, skipped when the Space's
  account is over 80 % of its 5-hour window. Claude haiku with the Space's account: `claude -p --model haiku
  --output-format json --json-schema … --no-session-persistence --strict-mcp-config --tools ''
  --settings '{"disableAllHooks":true}'`, in `ORBIT_HOME/brain/judge`; a Space whose Claude account is signed out uses
  its Codex account (`codex exec --ephemeral --sandbox read-only`, the cheapest model). It reads only: the signals in
  words, the last turns of the Space's chats active in the last 7 days (at most 20), their status, git facts per
  project (branch, uncommitted files, commits not pushed, commits of the week), up to 12 AJournal notes (reminders
  first, with their time), its recent moments and the answers, the Space's profile (the user's words). The prompt names
  the kinds the level allows. It answers 0–3 moments `{kind, chat, project, title, why, evidence, draft, confidence}`
  (one per chat) and why it kept quiet. About $0.002–0.004 a call.
- **3. Gate** (no model), for each moment, in order: the level (off, kind not in it), a kind the user muted in the
  Space, older than 3 days, the chat gone or archived, the chat moved on since the look (resolved), "no" to the same
  thing in the last 14 days, the same thing shown, snoozed or accepted in the last 3 days, a kind the answers taught is
  useless (6+ answers averaging under 0.15); then a working chat, quiet hours (default 22:00–9:00) and the daily cap
  make it wait. A delivered moment notifies only if its level lets that kind notify, the gap since the last
  notification passed, and the answers have not taught that the kind is not worth a notification (4+ under 0.35).
- **4. Delivery**: the moment shows in the orb (title bar; the phone's home top bar), as a card in its chat (over the
  top right of the terminal, which keeps its size; above the phone's chat) and as a mark on the chat's row. A moment
  that notifies goes as `{type:'suggestion', suggestion}` over `/ws/events` (Real.app posts a macOS notification; a
  browser tab with desktop notifications on shows one), Web Push and APNs to the phones (`url: ./?suggestion=<id>`). The
  click calls `orbitApp.openSuggestion(id)` / opens `?suggestion=<id>`: the moment's chat with its card, or the panel on
  an idea. The orb counts the moments of every Space; its panel shows one Space at a time (its chips count what waits
  in each and it opens on one where something waits). In a low window the card scrolls so the chat's input stays clear.
  Every change broadcasts `{type:'proactive', proactive}`.
- **The iPhone app**: the orb at the top left of the home, its sheet (what waits now, a level per Space, quiet hours,
  Later, Earlier), the card over the composer (folded to one line by hand or while the keyboard is up) and the mark on
  the chat's row. Over the terminal the card is an overlay and folds to the orb: the session on the Mac has the
  terminal view's size, so a card that comes, folds or goes never resizes it. The card takes at most the screen less
  290 points: its words scroll, the answers stay whole. Its notification (`k: 'moment'`) opens the chat with the card
  unfolded, or the sheet when the moment has no chat. While the Mac is away the last picture stays, dimmed, and nothing
  can be answered: an answer is never kept to be sent later. With several machines the orb and the sheet hold the moments of
  all that have the layer (their names at each Space and moment, quiet hours per machine), and an answer goes to the
  moment's own machine. One that got no reply is marked on the card, and the
  Mac's next picture says whether it went through.
- **5. The answer**: **Yes** (`send`: the server sends the draft into the chat and submits it, so the agent starts at
  once; a stopped chat wakes first, a working one takes it as it takes a message sent from the composer then; `draft`:
  typed into the chat's field for the user to finish, used for Edit First, a draft ending on a blank "…" and a chat
  waiting on its own question; on the phone page text the user typed there and did not send stays, the draft goes
  below it with a toast;
  `new_chat`: the New chat form with the first message; the idea counts as taken only when the user creates the chat,
  Cancel leaves it waiting), **Later** (in 1 hour, this evening, tomorrow morning; never inside quiet hours: it comes
  back when they end), **No** (already done, not useful, no more like this). After a Yes the chat shows "How useful?"
  0–5 with a comment. A moment unanswered for 3 days expires; a chat that moved on resolves it; one its level no longer
  allows (the Space or project turned off or down, its kind muted) is dropped at once, so the orb stops counting it.
- **A chat Proactive sent a message to** gets `proactiveAt` (kept in state.json with the chat's flags) and a thin
  violet ring (`--proactive`, the orb's violet: `#a274ff` dark, `#7d4fe0` light; 1 px with a soft glow, one fade-in,
  none with reduced motion) on its row in the sidebar, the Inbox and the phone's lists, its tab, its pane and its node
  on the Map; the iPhone app rings its row. The ring stays while the chat works on it and until the user looks at
  the chat after the turn: a window with the focus that shows it (a tab of either group, the Wall's focused tile, the
  phone's chat screen) calls `POST /api/agents/:id/seen`, and the server clears the mark for every window and phone.
- **6. Memory**, in `ORBIT_HOME/brain/`: `moments.json` (the last 500: `pending` → `shown` → `accepted` \| `dismissed` \|
  `snoozed` (back to `pending` at its time) \| `resolved` \| `expired` \| `dropped`; answer, rating, comment;
  `suggestions.json` of the first version is migrated), `learning.json` (a Beta(a, b) per Space and kind, prior 3/3,
  fading to it with a 3-week half-life: accepted 1, Later 0.5, a second Later 0.3, already done 0.3, closed unopened
  0.25, seen and unanswered 0.2, not useful or muted 0; a rating 4–5 1, 2–3 0.5, 0–1 0), `today.json` (looks and cost
  per Space), `profile-<space>.md` (the user's words, read by the judge) and `log.jsonl` (each decision: `level`,
  `skip`, `judge` with cost and why it kept quiet, `gate`, `outcome`, `feedback`).

## Non-goals for v1

Machines in a Mac's Real beyond the [MVP](#machines): Journal, Usage, Map and search across machines, a phone that
reaches an always-on machine without the Mac (the iPhone app pairs with each machine itself, [above](#iphone-machines)). The phone chat view reads transcripts and types into the real session, it is not a separate chat backend; Codex rollouts go through their own parser into the same message shape.

Claude folder trust (`POST /api/trust`) runs interactive `claude` in a PTY in the folder and answers its trust prompt: "Trust this folder?", or "Trust this repository?" (Claude Code 2.1.353+) for a folder inside a git repository, where the trust is recorded for the repository root. Real finds the option list by its text and moves to the "Yes, I trust this folder" / "Yes, I trust this repository" option wherever it stands (the default is "No, exit"), then checks the account's `.claude.json` (the folder as given, or the one a link leads to). `ok: false` comes with a `message`: Claude Code showed another question first (its first-run screens, an API key), which only the user can answer, so it says what to run and where. The web UI shows it once and does not ask for trust again; the New chat form stays as typed.

Codex folder trust uses the same explicit confirmation as Claude. A pre-thread trust prompt returns 409 `untrusted` with `agent:"codex"`; `POST /api/trust` with `agentKind:"codex"` writes trust through Codex config/value/write for the selected account.
