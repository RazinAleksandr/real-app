<p align="center">
  <img src="site/static/media/app-icon-512.png" width="112" alt="Real app icon">
</p>

<h1 align="center">Real</h1>

<p align="center">
  <b>Stop reading code. Talk to your agents.</b><br>
  All your coding agents in one place.
</p>

<p align="center">Real: Agent Spaces is a free, open-source Mac app for people who run many Claude Code and Codex
sessions at once. It groups them by Space, project and chat, shows which one is working and which one waits for you,
gives each Space its own account, and lets you answer from your iPhone.</p>

<p align="center">
  <a href="https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg"><b>Download for macOS</b></a> ·
  <a href="https://real-agents.dev/">Website</a> ·
  <a href="#see-it-in-40-seconds">40-second demo</a> ·
  <a href="docs/guide.md">Guide</a>
</p>

<p align="center"><sub><b>Free and open source</b> (<a href="LICENSE">MIT</a>) · macOS 13.3+ · Apple silicon · verified with Claude Code and Codex</sub></p>

<p align="center"><sub><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></sub></p>

<p align="center">
  <img src="site/static/media/hero-2880.webp" width="100%" alt="Real's main window: the Acme Space in the sidebar, and a map of three Spaces (Acme, Side project, Personal) with their projects and chats; one chat is working, one needs input">
  <br>
  <sub>Three Spaces, nine chats. One is working, one is waiting for you, and you see which in a second.</sub>
</p>

## Why Real

I run many Claude Code sessions at once: for work, for research, for my own projects. Terminal tabs and editor
windows stopped being enough. I kept losing track of which session was waiting for me and which one already had the
context for the next task. Real is the tool I built for that. It does not replace the agent or wrap it in another
chat. It gives every real session a place, shows you which one needs you, and takes you straight there.

- **Real sessions, not a chat wrapper.** Every chat is a Claude Code background session. Close the window and it
  keeps working; open the same session from a terminal or VS Code at any time.
- **See who needs you.** Blue is working, amber is waiting for an answer, green is open. The map and the inbox show
  it for every chat in every Space.
- **Your words go where the context is.** Press <kbd>⌥</kbd> <kbd>Space</kbd> over any app and type. Real suggests
  the chat that already knows the code and sends your text as typed. Nobody retells it.
- **A Space for every part of your work.** A company, a client, research, your own projects: each Space has its own
  folder, Claude and Codex accounts, its own screen of open chats in Real, and a macOS desktop with its browser tabs
  and editor.
- **AJournal: a journal your chats can read.** Notes with pictures and voice, on the Mac and the phone. Leave the place on Auto
  and Real files each note in the right Space, project or chat; one click puts it into a chat's input.
- **Real for iPhone.** A native app with your Spaces, their chats (as a chat or in the real terminal), the map and
  AJournal. Pair it with the Mac's QR code: no account, any network, end-to-end encrypted.

## See it in 40 seconds

<p align="center">
  <a href="https://real-agents.dev/media/guide-en.mp4"><img src="site/static/readme/demo-en.webp" width="100%" alt="Watch the 40-second demo of Real"></a>
</p>

## Use cases

- [Run many Claude Code and Codex sessions at once](https://real-agents.dev/use-cases/many-sessions/): see which session is working and
  which one waits for you, across all your projects, and jump straight to it.
- [Separate Claude Code accounts for work and personal projects](https://real-agents.dev/use-cases/separate-accounts/): one account per
  Space, side by side, without signing out of the other.
- [Desktop apps for Claude Code and Codex, compared](https://real-agents.dev/compare/): Real next to the other apps, dated and sourced.
- [How I run ten coding agents at once without losing track of who's waiting](https://real-agents.dev/blog/many-coding-agents/): a lead chat that writes briefs, one chat and one branch per task, and three failures that each became a check.

## Install

1. Download **[Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg)**, open it
   and drag Real to Applications.
2. Open Real. It starts its own local server; the Node runtime and everything else are inside the app.
3. Make your first Space: **+** in the left bar, then pick a folder you work in, such as `~/work/acme`. Real
   suggests the folders your earlier chats ran in. The folders inside it become its projects, and those chats show
   up in it.

You need a Mac with Apple silicon, macOS 13.3 or later, and [Claude Code](https://docs.anthropic.com/en/docs/claude-code)
installed and signed in.

Real is notarized by Apple, so macOS opens it without a warning, and it updates itself.

Building from source is described in [CONTRIBUTING.md](CONTRIBUTING.md).

## How it is organized

Real sorts your chats the way your work is already sorted: by folder.

<p align="center">
  <img src="site/static/readme/model-en.webp" width="100%" alt="Three columns: Spaces (Acme, Side project, Personal), the projects of Acme (website, api), and the chats of website (dark-mode needs you, fix-login-bug is open)">
</p>

- **Space**: a part of your work with its own root folder, accounts (one for Claude Code, one for Codex), screen of
  open chats in Real, and macOS desktop.
- **Project**: every folder inside the Space. A chat lands in the project it runs in.
- **Chat**: a real coding-agent session. It is working, waiting for you, or asleep until you write.

## A tour

### Every agent on one map

<kbd>⌘</kbd> <kbd>G</kbd> opens the map: each Space is a region, each project a block, each chat a chip with its
status and age. The chat that needs you is highlighted.

<p align="center"><img src="site/static/readme/map.webp" width="100%" alt="The map highlights the chat that is working, then the one waiting for an answer"></p>

### One click into the real session

Double-click a chat and its session opens right at the question it is asking. It is the same session your terminal
and VS Code see, so nothing gets lost between them.

<p align="center"><img src="site/static/readme/session.webp" width="100%" alt="Double-clicking the dark-mode chat opens its Claude Code session with the question it asks"></p>

### Type once, from any app

<kbd>⌥</kbd> <kbd>Space</kbd> over any app. Type the task; Real suggests the chat that already has the context.
<kbd>Enter</kbd> jumps in with the text typed, <kbd>⌘</kbd> <kbd>Enter</kbd> sends it in the background.

<p align="center"><img src="site/static/readme/palette.webp" width="100%" alt="'add tests for login', typed over Notes, goes to the write-tests chat with the text already in"></p>

### Enter a Space, your desk comes back

Each Space gets its own macOS desktop: browser tabs, editor and terminals, right where you left them, on that
Space's own Claude and Codex accounts. Close the Space and everything is saved for next time.

<p align="center"><img src="site/static/readme/space.webp" width="100%" alt="Entering Acme: a new desktop slides in with Acme's browser tabs and editor"></p>

### Real for iPhone

In Real → Remote on the Mac, turn on **Use from anywhere** and scan the QR code in Real for iPhone. It works on any
network, with no Tailscale, port forwarding or account, and the relay in between sees only ciphertext. The app opens
on what needs you, then your Spaces. A chat opens in its terminal with a key row for Esc, arrows and Tab, or as a
chat where you answer a question with a tap. The map and AJournal are there too; a note written while the Mac is
away waits on the iPhone. No Mac at hand? **Try the Demo** shows it with sample data.

Real for iPhone is free and is coming to the App Store; until then, build it from source ([ios/README.md](ios/README.md)).
Any other phone opens Real in its browser from the same QR code, or over Wi-Fi with a 6-digit code.

<p align="center">
  <img src="site/static/media/iphone-home-390.webp" width="250" alt="Real for iPhone: a chat that needs you, then the Spaces Northwind, Research and Personal">
  &nbsp;
  <img src="site/static/media/iphone-chat-390.webp" width="250" alt="Real for iPhone: a chat asks what to do when someone loses their only passkey, with three answers to tap">
  &nbsp;
  <img src="site/static/media/iphone-terminal-390.webp" width="250" alt="Real for iPhone: the same chat in its terminal, with the key row above the message field">
</p>
<p align="center"><sub>What needs you · a question answered with a tap · the same session in its terminal</sub></p>

## Verified agents

Real is built for coding agents. An agent appears here once chats, the map, the phone and the terminal all work with
it.

| Agent | Status |
|---|---|
| Claude Code | Verified |
| Codex | Verified: chats, the map and the terminal (not in VS Code yet) |
| Others | Not tested yet |

## How it works

```mermaid
flowchart LR
  subgraph mac [Your Mac]
    app["Real.app<br/>native window"] --> server["Local server<br/>127.0.0.1:47800"]
    server --> s1["claude --bg"]
    server --> s2["claude --bg"]
    server --> s3["claude --bg"]
    term["Terminal or VS Code"] -.->|"claude attach"| s1
  end
  phone["Real for iPhone<br/>or the phone's browser"] -.->|"any network: relay, end-to-end encrypted<br/>or Wi-Fi / Tailscale"| server
```

- **App**: a native Swift window around the web UI, with the menu bar item, the <kbd>⌥</kbd> <kbd>Space</kbd> palette
  and per-Space desktops.
- **Server**: Node, on your Mac only. It reads the agent's own session list and transcripts and attaches a terminal
  when you open a chat.
- **Sessions**: regular Claude Code background sessions. Real starts, lists and attaches to them; it never runs its
  own agent loop.

## Privacy and network

- Real has no account and no analytics. Your sessions talk to Anthropic exactly as Claude Code does on its own.
- **Use from anywhere** (off by default) goes through the Real relay, a small Cloudflare Worker. The phone and the
  Mac encrypt end to end with keys from the QR code (Noise NK), so the relay sees only ciphertext. You can host your
  own: [relay/README.md](relay/README.md).
- The server listens on `127.0.0.1` only. When you turn on Remote, it also listens on your local network, and every
  device needs the token it gets by pairing. Remote is off by default.
- Real for iPhone has no account and collects no data (App Store label: Data Not Collected). It keeps its pairing in
  the Keychain and talks only to your Mac. Details: the [privacy policy](https://real-agents.dev/privacy/).
- Push notifications go through your phone's browser push service, only after you turn them on. Real for iPhone's
  notifications go through the relay and Apple's push service, encrypted on the Mac for that iPhone: both see only
  "A chat is waiting for you", never a chat's name or text.
- AJournal notes stay in `~/.config/orbit/journal`. A note left on Auto is read once by Claude haiku on your default
  account to pick its place; `"classifyNotes": false` in `~/.config/orbit/config.json` turns that off.

## Limits

- Claude Code and Codex are verified. A Codex chat starts with a first prompt, stops when Real quits
  (it resumes when you open it), and does not open in VS Code.
- Apple silicon and macOS 13.3 or later only.
- Sessions started interactively in another terminal are read-only in Real. Type `/bg` there to hand one over.
- Idle background sessions stop after about an hour without a client. They show as asleep and resume when you open
  or message them.
- In a phone's browser on iPhone, push notifications need Real added to the Home Screen. Without Use from anywhere, the phone needs the same Wi-Fi or Tailscale.

## FAQ

**Does Real replace my coding agent?**\
No. Real runs on top of the Claude Code or Codex you have installed. Every chat stays a regular session you can attach to
without Real.

**Which account does it use?**\
Your own Claude and Codex logins. Each Space can use its own account for each agent, say one for work and one for
research, without signing out of the other. Pick the agent when you start a chat.

**Is Real free?**\
Yes. Real is free and open source under the [MIT license](LICENSE): use it, read the code, build it yourself, change
it and share it.

**Is Real made by Anthropic or OpenAI?**\
No. Real is an independent open-source app. Claude and Claude Code are trademarks of Anthropic; Codex and ChatGPT
are trademarks of OpenAI.

## Docs

- [The full guide](docs/guide.md): every screen, the shortcuts, the CLI
- [CONTRIBUTING.md](CONTRIBUTING.md): build from source, branches, checks
- [SPEC.md](SPEC.md) (server API and data model) · [APP.md](APP.md) (native app) · [ios/README.md](ios/README.md) (Real for iPhone)
- [Support](https://real-agents.dev/support/) · [Privacy Policy](https://real-agents.dev/privacy/)

## License

[MIT](LICENSE). Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Author

Made by **Aleksandr Razin**: [razin.x.aleks@gmail.com](mailto:razin.x.aleks@gmail.com) · <!-- privacy-check: allow -->
[LinkedIn](https://www.linkedin.com/in/a-razin) · [razinaleksandr.github.io](https://razinaleksandr.github.io/)
