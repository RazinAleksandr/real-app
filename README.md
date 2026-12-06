# Real

<img src="app/Resources/AppIcon.png" width="96" alt="Real icon">

*Formerly Orbit.* The app is called Real (`/Applications/Real.app`, repo folder `~/work/projects/real`). Internal
names keep `orbit`: the `orbit` CLI, `~/.config/orbit`, the `ORBIT_*` variables and the bundle id `local.orbit.app`.
Keeping the bundle id keeps macOS permissions and settings.

One window for all your coding agents, grouped as Space → Project → Agent. Claude Code is the agent supported
today: every agent is a native Claude Code background session (`claude --bg`), so it keeps running when a window
closes, and you can attach to it from Orbit, from a VS Code terminal or from a phone.

Spaces are the same as the desktop contexts in `~/work/projects/contexts` (`~/.config/contexts/contexts.json`):
a Space has a root folder, a Chrome profile and a VS Code window. Projects are the folders under the root.

## Install

Download [Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg) (latest release),
open it and drag Real to Applications. Real is not notarized by Apple yet: the first time, macOS says it could not
verify the app. Open System Settings → Privacy & Security and click Open Anyway (once), or run
`xattr -dr com.apple.quarantine /Applications/Real.app`. Needs Apple silicon, macOS 13.3+, and a coding agent
(today, Claude Code) installed and signed in.

## Start

```sh
open -a Real                 # native window; starts the server if it is not running
# or: cd server && node index.js, then http://127.0.0.1:47800
```

First setup: `cd server && npm install`, `cd web && npm install && npm run build`, `app/build.sh install`.

## Branches

- `main` is the stable branch. Nothing is committed to it directly.
- `deploy` is the test branch. The app built from it (`app/build.sh install`) is the test build.
- Each change starts as its own branch from `main`, named `<type>/<short-description>` (`fix/…`, `feat/…`,
  `refactor/…`, `docs/…`). When it is done and the checks pass, it is merged into `deploy` (`--no-ff`) for testing.
- When a batch in `deploy` is tested (usually 3–5 branches), `deploy` is merged into `main` by pull request.
- The checks are listed in `CLAUDE.md`.

## Daily use

- **Main screen** (no tabs open, also at first launch): the start keys (⌘K, ⌘N, ⌘G, ⌘I) beside the guide "How Real
  works", always open, in English or Russian, with **Watch the demo** (the 30-second video). The **?** in the title
  bar opens the same guide from anywhere.
- **Settings** (⌘, or the gear at the bottom of the activity bar): a tab with search. It holds the theme, interface
  zoom, the chat font (family, size, weight, line height, letter spacing, cursor, scrollback, Option as Meta, with a
  live preview), the guide, chat lists, notifications and the list of keyboard shortcuts. Changes apply at once; a
  changed row can be reset alone.
- **Zoom**: ⌘+ / ⌘− / ⌘0 make the whole Real.app interface larger or smaller (in a browser: the browser's zoom).
- **Map** (⌘G): every Space as a region, its projects and General as blocks (an empty General is hidden). In each block the newest
  chats are labelled chips (name and age, newest first), older ones are dots (name on hover or zoom). Status:
  green with a halo = open (running, idle; outlined = open in VS Code), blue blinking = working, amber blinking
  faster = needs input, red = failed, grey ring = not running. A house on a chip = it runs in the Space root.
  Click a region to zoom, click a chat for its card (Open, Send, Move to project), double-click to open, Esc to
  step out. Drag a root chat onto a project to reassign it.
- **Left bar**: Spaces (TV, RE, PE), map, inbox, remote, settings.
- **Sidebar**: Pinned, Projects (every chat about the project; a house mark = it runs in the Space root),
  General (not about one project), Orchestrators (only when the Space has one; "…" → New Orchestrator).
  Right-click → *Move to Project…* reassigns a root chat (or back to Automatic).
- **New chat** (⌘N): pick the project and where it runs: the Space root or the project folder. The choice is
  remembered per Space.
- **Orchestrator**: ⌘K offers *Send to orchestrator* when the Space has one; it hands the task verbatim to the
  right agent (`orbit send`) or creates one (`orbit new`).
- **Tabs**: each agent is a live terminal (`claude attach`). Closing a tab only detaches.
  ⌘\ moves a tab to the second group.
- **⌘K**: type a request. The router suggests the agent that already has the context.
  - Enter jumps into that agent with the text typed in. You can edit it before pressing Enter.
  - ⌘Enter sends it without leaving the current tab.
- **⌘N** new chat, **⌘G** map, **⌘I** inbox (needs input / finished), **⌘B** sidebar.
- **Enter / Close a Space** (sidebar header, Map, menu bar, ⌥Space palette).
  - Enter brings back the Space's windows exactly as saved: the Chrome profile with its tabs and window bounds, the
    VS Code window at its saved frame and its Claude terminals.
  - In Orbit.app with the Accessibility permission, Enter first creates a new macOS desktop and switches to it. If the
    Space is already open, Enter just brings its windows forward, and macOS switches to their desktop.
  - Close saves, closes the windows and removes the desktop Orbit created for the Space.
  - In a plain browser, Enter and Close run `ctx open|focus|close` without desktops.

  While the server runs, every Space with open windows
  is saved automatically every 15 s (`autosaveSeconds` in `~/.config/orbit/config.json`, 0 = off).
  It is saved only when something changed, and never while closed or during Close/Open.
  A copy every 5 min is kept in `~/.config/contexts/snapshots/history/<space>/` (last 30).
  The header shows when the Space was last saved.
- **Open in VS Code** (right-click an agent): the same agent opens in a terminal of the Space's VS Code window,
  so you can keep working the old way. The Contexts extension (0.1.4+) remembers it across Close/Open.
- **Claude account per Space** (Space header → account chip, "…" → Claude account…).
  - Every Space can use its own Claude account: a separate `CLAUDE_CONFIG_DIR` made by `ctx account <space> --new`.
    Signing in or out in one Space does not touch the others.
  - Login, org policies and background sessions are per account. Settings, skills, plugins, memory and chat history
    are shared.
  - New chats start on the Space's account. Chats already running in the background keep the account they started
    with; Orbit lists every account's sessions together.
  - Sign in from the chip: the server runs `claude auth login` with that account and the browser opens.
  - The Space's VS Code window uses the same account (Contexts extension 0.1.5+).
- **Remote**: the remote panel turns on LAN access with a token and shows a QR code and a 6-digit pairing code (type
  it in Real on the phone; an iPhone Home Screen app does not see Safari's storage). The phone layout has a key row
  (Esc, Enter, ↑ ↓, Tab, ⇧Tab, ^C). Notifications on the phone need https (`tailscale serve --bg 47800`) and, on
  iPhone, Real added to the Home Screen: then Home → This device → Notifications → Turn on.

## CLI

`orbit agents|new|send|tail|spaces`, see `server/README.md`. Orchestrators use the same commands.

## How it is built

| Part | Path | Notes |
|---|---|---|
| Server | `server/` | Node, no build. Reads `claude agents --json`, `~/.claude/sessions`, transcripts. PTY per attached tab. |
| UI | `web/` | React + xterm + cytoscape, built into `web/dist`, served by the server. |
| App | `app/` | Swift WKWebView wrapper, `app/build.sh` → `app/build/Orbit.app`. |
| Contract | `SPEC.md` | API, data model, UI. |

Tests: `server/test/smoke.mjs` (real Claude, sandbox folders, haiku, cleans up), `web/scripts/smoke.mjs`
(fixtures).

## Limits

- A git repository needs Claude Code's workspace trust once. Orbit asks before it accepts the trust prompt.
- Interactive sessions in other terminals show as "runs elsewhere": Orbit can read them but not type into them.
  Use `/bg` there to hand one over.
- Idle background sessions stop after about an hour without an attached client. They show as dormant and resume
  on open or send.
- Remote access over the internet needs Tailscale or similar. Orbit itself only listens on the LAN when remote is on.

## Privacy

The repository is public, so personal data is kept out of it: `git config core.hooksPath .githooks` once per clone
turns on the pre-commit and pre-push checks (`scripts/privacy-check.mjs`: secrets, real e-mail addresses, home paths,
and your own private patterns from `~/.config/real/private-patterns.txt`). CI runs the same check and gitleaks.
