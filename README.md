<p align="center">
  <img src="site/static/media/app-icon-512.png" width="112" alt="Real app icon">
</p>

<h1 align="center">Real</h1>

<p align="center">
  <b>Stop reading code. Talk to your agents.</b><br>
  Real: Agent Spaces, a free, open-source Mac app for people who run Claude Code, Codex and Antigravity sessions together.
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="https://real-agents.dev/">Website</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="https://github.com/RazinAleksandr/real-app/releases">Releases</a>
</p>

<p align="center"><sub><b>English</b> · <a href="README.ru.md">Русский</a> · <a href="README.zh-CN.md">简体中文</a></sub></p>

<p align="center">
  <a href="https://real-agents.dev/media/guide-en.mp4"><img src="demo/assets/readme-demo-en.gif" width="100%" alt="Real in 40 seconds: Spaces with their projects and chats, the map showing which chat waits for you, Option-Space opening the right chat from any app, answering from an iPhone, and entering a Space with its own desktop"></a>
  <br>
  <sub>40 seconds, sample data. Click for the version with sound.</sub>
</p>

Real puts every coding-agent session you have into one window, sorted the way your work already is: by Space (a
company, a client, research, your own projects), then by project folder, then by chat. You see which chat is working
and which one waits for you, and one click takes you into the real session. Each Space can sign in to its own Claude
and Codex accounts. Antigravity uses the computer's Google sign-in. Each chat stays a native terminal session.

AJournal keeps notes for your projects. Record your voice in a note: Real transcribes it, offers to split several ideas into notes of their own, and attaches a project file you name. **Remind Me** brings a note back in Needs you; **Remember This** keeps a chat's words; **Add to <chat>** puts a note into the chat you are in.

The orb at the top of the window is Real's proactive layer, off until you turn it on for a Space. It points out work that looks forgotten or half-done (a question you owe, broken work, the next step, an idea) right in the chat it is about, and you answer **Yes**, **Later** or **No**. A slider sets how much it says; nothing is sent without your Yes.

## Install

```sh
brew install --cask razinaleksandr/real/real
```

Or download **[Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg)**, open it and
drag Real to Applications. Real is signed and notarized by Apple and updates itself.

You need a Mac with Apple silicon, macOS 13.3 or later, and [Claude Code](https://docs.anthropic.com/en/docs/claude-code)
installed and signed in ([Codex](https://github.com/openai/codex) too, if you use it). On first launch, press **+** in the left bar and
pick a folder you work in, such as `~/work/acme`: it becomes a Space, its folders become projects, and the chats that
ran there show up in them.

**Windows** (10 version 1903 or later, or 11; x64): download **Real-Setup.exe** from the
[latest release](https://github.com/RazinAleksandr/real-app/releases/latest) and run it. It installs Real for your
user, without administrator rights, and Real updates itself. The installer is not code-signed yet, so Windows may show
"Windows protected your PC" the first time: choose **More info**, then **Run anyway**. You need
[Claude Code for Windows](https://docs.anthropic.com/en/docs/claude-code) installed and signed in (Codex too, if
you use it).

No Mac at hand? Real also runs on a Linux server (Docker, a homelab, a Coder workspace) and you use it from a browser
and the phone: [docs/self-hosting.md](docs/self-hosting.md).

## How it works

### Spaces, projects, chats

A Space is a part of your work with its own root folder, its own Claude Code and Codex accounts, and its own macOS
desktops with the browser, editor and Finder windows you left there; Close saves them, Enter brings them back. Every folder inside it is a project, and every chat lands
in the project it runs in. A clone and its worktrees are one project, and a new chat runs in one of its copies, so the
agent reads the repository's AGENTS.md and CLAUDE.md.

<p align="center"><img src="site/static/readme/model-en.webp" width="100%" alt="Three columns: Spaces (Acme, Side project, Personal), the projects of Acme (website, api), and the chats of website (dark-mode needs you, fix-login-bug is open)"></p>

### See who needs you

<kbd>⌘</kbd> <kbd>G</kbd> opens the map: each Space is a region, each project a block, each chat a chip with its
status. Blue is working, amber is waiting for an answer, green is open. The chat that needs you is highlighted, and
the sidebar and the inbox show the same.

<p align="center"><img src="site/static/readme/map.webp" width="100%" alt="The map highlights the chat that is working, then the one waiting for an answer"></p>

### One click into the real session

Double-click a chat and its session opens at the question it is asking. It is the same session your terminal and
VS Code see. Branch a chat to try another way without losing the first, or press <kbd>⌥</kbd> <kbd>Space</kbd> over
any app, type the task, and Real suggests the chat that already has the context. <kbd>⌘</kbd> <kbd>K</kbd> finds a
chat by its name or by anything said in it, older chats too, and shows the line that matched.

<p align="center"><img src="site/static/readme/session.webp" width="100%" alt="Double-clicking the dark-mode chat opens its Claude Code session with the question it asks"></p>

### Many chats at once

<kbd>⌘</kbd> <kbd>E</kbd> opens the Wall: up to 12 chats side by side, each with its live terminal. Fill it with every
chat that needs you or every one working in a Space, resize the tiles, zoom one to the whole window and back with
<kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>⏎</kbd>, and press <kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>I</kbd> to go to the chat that has waited
longest. Each Space keeps its own Wall.

### Real for iPhone

Scan the Mac's QR code and your Spaces, chats, the map and AJournal are on the phone, on any network, with no
account: the phone and the Mac encrypt end to end, and the relay between them sees only ciphertext. A chat opens in
its terminal with a key row, or as a chat where you answer a question with a tap.

<p align="center">
  <img src="site/static/media/iphone-home-390.webp" width="250" alt="Real for iPhone: a chat that needs you, then the Spaces Northwind, Research and Personal">
  &nbsp;
  <img src="site/static/media/iphone-chat-390.webp" width="250" alt="Real for iPhone: a chat asks what to do when someone loses their only passkey, with three answers to tap">
  &nbsp;
  <img src="site/static/media/iphone-terminal-390.webp" width="250" alt="Real for iPhone: the same chat in its terminal, with the key row above the message field">
</p>

More: [the guide](docs/guide.md) (every screen and shortcut), [how Real works](docs/how-it-works.md) (the parts,
privacy and network, FAQ), [use cases](https://real-agents.dev/use-cases/), and
[how I run ten agents at once](https://real-agents.dev/blog/many-coding-agents/).

## Limits

- Mac (Apple silicon, macOS 13.3 or later) and Windows (10 version 1903 or later, or 11; x64). On Windows there are
  no Space windows (Enter and Close), no VS Code integration and no global ⌘K panel. On a Linux server Real runs
  without the Mac's windows and VS Code features ([docs/self-hosting.md](docs/self-hosting.md)).
- Install the [Antigravity CLI](https://antigravity.google/docs/cli/) (`agy`) to choose **Antigravity** in **New Chat**.
  Real lists Antigravity chats started here. All Spaces share the CLI's Google account.
- Codex and Antigravity chats run in Real and stop when Real quits. You can resume them with their history.
- Sessions started interactively in another terminal are read-only in Real until you hand them over with `/bg`.
- Idle Claude Code background sessions stop after about an hour without a client. They show as asleep and resume
  when you open or message them.
- Real for iPhone isn't in the App Store yet; until it is, build it from source ([ios/README.md](ios/README.md)) or
  open Real in the phone's browser from the same QR code.
- Building the Mac app from source needs `ctx`, whose sources aren't public yet. The server and the web UI build
  without it ([CONTRIBUTING.md](CONTRIBUTING.md)).

## Development

Real is a Node server (four dependencies, no framework), a React UI and a Swift shell.
[CONTRIBUTING.md](CONTRIBUTING.md) has the code map and how to run it from source; [AGENTS.md](AGENTS.md) has the
branch flow and the checks, for people and coding agents alike. Good places to start are the
[good first issues](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue). Questions and ideas go
to [Discussions](https://github.com/RazinAleksandr/real-app/discussions); security problems, privately, as
[SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE). Real is an independent project, not made by Anthropic or OpenAI. Made by **Aleksandr Razin**
([LinkedIn](https://www.linkedin.com/in/a-razin)).

If Real saves you time, a star helps others find it. Questions and ideas: [Discussions](https://github.com/RazinAleksandr/real-app/discussions).

A voice recording can become several entries. Review the proposed headlines, topics, text and timed excerpts, and confirm any matching project files before saving.
