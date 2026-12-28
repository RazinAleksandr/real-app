<p><a href="https://real-agents.dev/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/hero-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/hero.svg" alt="Real. Stop reading code. Talk to your agents. The place you share with Claude Code, Codex and other coding agents: a map of who is on what, and a journal you both read. For people who run many sessions at once. In the picture: the Map with the Spaces Acme and Side project; a blue thread runs from the headline through the chat fix-login-bug and on down the page."></picture></a></p>

<p><a href="https://real-agents.dev/media/clip.mp4"><img width="100%" src="demo/assets/readme/demo.gif" alt="Real in 15 seconds, with sample data: answer a chat from the phone while the Map shows every Space; the agent explains a bug with sticky notes on the board; AJournal on the Mac and the phone; Proactive suggests the next step and the chat starts working. Click for the video."></a></p>

**Real** is a free, open-source app for Mac and Windows where you work with coding agents through chats instead of code.
It is for people who run several projects at once: chats are grouped by client or company, and you share a journal and
a drawing board with the agents. Real runs Claude Code, Codex, Google Antigravity, Qwen Code, Kimi Code and OpenCode,
and every chat stays a normal session that your terminal can open too.

[Website](https://real-agents.dev/) · [Guide](docs/guide.md) · [Releases](https://github.com/RazinAleksandr/real-app/releases) · **English** · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

The orb at the top of the window is Real's proactive layer, off until you turn it on for a Space. It points out work that looks forgotten or half-done (a question you owe, broken work, the next step, an idea) right in the chat it is about, and you answer **Yes**, **Later** or **No**. A slider sets how much it says; nothing is sent without your Yes.

## How Real differs from Orca and T3 Code

All three are open source, run several coding agents side by side and can be used from a phone. The daily work in them
is different:

- **Checking what the agent did.** In Orca each task gets its own copy of the repository (a Git worktree), so
  parallel tasks don't touch each other's files. You read the diff, comment on lines and open a pull request. T3 Code also
  has diffs, line comments and pull requests; a separate copy is optional there. Real has no diff view and no pull
  request screen. You ask the agent about its work and try the result, and when you want to read the code, you open it in
  VS Code. A chat runs in the folder you pick, and two chats in one folder change the same files. Real shows your
  worktrees but does not make them.
- **Working for several clients.** In Real each client or company is a Space with its own folder, chats, and Claude and
  Codex accounts. A new chat starts on the account of its Space. In Orca you switch the active account, and new
  sessions use it. In T3 Code you add each account as a provider and pick one for the thread.
- **Notes and sketches.** Real has a journal (text, pictures, voice recordings) and a drawing board. Agents can read
  both and add to them. Orca has a Markdown editor for files in the workspace and an Excalidraw plugin. We found no
  journal or board in the T3 Code guide (December 2026).

Take Orca or T3 Code if you review changes line by line and open pull requests in the app, if you need a desktop app for
Linux, or if your agent is not one of the six above. T3 Code can also change the agent in the middle of a thread. Take
Real if you run projects for several clients and checking the result is enough for you more often than reading the diff.
[The full table](https://real-agents.dev/compare/) compares Real with ten apps.

## Install

**Mac** (Apple silicon, macOS 13.3 or later)

```sh
brew install --cask razinaleksandr/real/real
```

Or download [Real.dmg](https://dl.real-agents.dev/mac?src=readme) and drag Real to Applications. Signed and notarized by
Apple; updates itself.

**Windows** (10 version 1903 or later, or 11; x64). Download
[Real-Setup.exe](https://dl.real-agents.dev/windows?src=readme) and run it. No administrator rights needed; updates
itself. The installer isn't code-signed yet: if Windows says "Windows protected your PC", choose **More info**, then
**Run anyway**.

**iPhone.** Beta on TestFlight: [join the beta](https://testflight.apple.com/join/J3vRyPaR). Soon in the App Store. You can also
[build it from source](ios/README.md), or scan the Mac's QR code and open Real in the phone's browser.

No Mac at hand? Real also runs on a Linux server (Docker, a homelab, a Coder workspace) and you use it from a browser
and the phone: [docs/self-hosting.md](docs/self-hosting.md).

You need at least one agent installed: [Claude Code](https://docs.anthropic.com/en/docs/claude-code),
[Codex](https://github.com/openai/codex), [Google Antigravity](https://antigravity.google/docs/cli/),
[Qwen Code](https://github.com/QwenLM/qwen-code), [Kimi Code](https://github.com/MoonshotAI/kimi-code) or
[OpenCode](https://github.com/sst/opencode) 2. On first launch press **+** in the left bar and pick a folder
you work in, such as `~/work/acme`: it becomes a Space, its folders become projects, and the chats that ran there show
up in them.

<p>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/task-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/task.svg" alt="09:20. Type a task. Real knows which agent to ask. The ⌘K panel with “people get logged out” typed in; the thread goes round the chat Real picked, fix-login-bug in Acme / website."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/two-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/two.svg" alt="11:30. Two clients. Two Claude accounts. One computer. The Spaces Acme and Side project side by side, each with its own Claude and Codex sign-in; the thread goes through both."></picture></a>
<a href="https://real-agents.dev/iphone/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/answer-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/answer.svg" alt="13:10. Answer on your phone. Your terminal already has it. The chat dark-mode asks “Should dark mode follow the system setting?” on an iPhone and in the Mac’s terminal; one thread goes round “Yes, follow the system” in both."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/say-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/say.svg" alt="18:40. Say it once. You and your agents both have it. A note with a 13-second recording: the thread goes in at the recording, splits into its three ideas and comes out as one."></picture></a>
<a href="#install"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/end-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/end.svg" alt="That was one day. Yours can start now."></picture></a>
</p>

<sub>The windows are Real's own, on sample data. They are live, and there is a short video, on [real-agents.dev](https://real-agents.dev/).</sub>

## The same day, in words

**Who is on what.** <kbd>⌘</kbd> <kbd>G</kbd> opens the Map: a Space is a region, a project a block, a chat a chip.
Blue is working, amber is waiting for your answer, green is open. The sidebar and the inbox show the same.

**09:20, a task.** <kbd>⌘</kbd> <kbd>K</kbd>, or <kbd>⌥</kbd> <kbd>Space</kbd> over any app on a Mac: type the task,
and Real suggests the chat that already has the context. The same field finds a chat by its name or by anything said
in it, older chats too, and shows the line that matched.

**11:30, two clients.** A Space is a part of your work with its own root folder, its own Claude Code and Codex
accounts, and on a Mac its own desktop, with the browser tabs and the editor you left there. Every folder in it is a
project, and a chat lands in the project it runs in. A clone and its worktrees are one project. A Claude account can
also run on another provider with an Anthropic-compatible API, such as DeepSeek, Kimi, GLM or Qwen: add it with its
address and key.

**13:10, an answer.** Real doesn't wrap the agent in another chat. A chat opens at the question it asks, in the agent's
own session; a Claude Code chat can be open in your terminal and VS Code at the same time. Branch a Claude Code or Codex
chat to try another way without losing the first. On the phone it is the
same session again, on any network and with no account: the phone and the Mac encrypt end to end, and the relay between
them sees only ciphertext.

**18:40, a thought.** AJournal keeps notes by project. Record your voice in a note: Real transcribes it, offers to
split several ideas into notes of their own, and attaches a project file you name; you check it all before it is saved.
**Remind Me** brings a note back in Needs you, **Remember This** keeps a chat's words, and **Add to &lt;chat&gt;** puts
a note into the chat you are in.

**Many at once.** <kbd>⌘</kbd> <kbd>E</kbd> opens the Wall: up to 12 chats side by side, each its live terminal.
Ask a Claude Code or Codex chat to pass work on, and it sends it to another chat, in any Space.

**A drawing.** A Board is a whiteboard next to the chat: draw on it, add it to the chat, and the agent answers with a
sticky note on it.

**Work left halfway.** Proactive, off until you turn it on for a Space, points at a question you owe or a step left undone,
right in its chat. You answer **Yes**, **Later** or **No**; nothing is sent without your Yes.

More: [the guide](docs/guide.md) (every screen and shortcut), [how Real works](docs/how-it-works.md) (the parts,
privacy and network, FAQ), [use cases](https://real-agents.dev/use-cases/), and
[how I run ten agents at once](https://real-agents.dev/blog/many-coding-agents/).

<details>
<summary><b>Limits</b>: what Real doesn't do yet</summary>

- On Windows there are no Space windows (Enter and Close), no VS Code integration and no global ⌘K panel.
- On a Linux server Real runs without the Mac's windows and VS Code features
  ([docs/self-hosting.md](docs/self-hosting.md)).
- Not everything works with every agent. Only Claude Code chats open in VS Code. They also keep running when Real
  quits; the others resume when you open them. Branch and an account per Space are for Claude Code and Codex.
- Claude Code sessions started interactively in another terminal are read-only in Real until you hand them over with `/bg`.
- Idle Claude Code background sessions stop after about an hour without a client. They show as asleep and resume when
  you open or message them.
- Real for Android (the phone page in Chrome, with notifications) isn't on Google Play yet; build it from source
  ([android/README.md](android/README.md)) or open Real in Chrome on the phone from the same QR code.

</details>

<details>
<summary><b>Build it, change it</b>: source, checks, where to ask</summary>

Real is a Node server (four dependencies, no framework), a React UI and a Swift shell. [CONTRIBUTING.md](CONTRIBUTING.md)
has the code map and how to run it from source; [AGENTS.md](AGENTS.md) has the branch flow and the checks, for people
and coding agents alike. Good places to start are the [good first issues](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue). Questions
and ideas go to [Discussions](https://github.com/RazinAleksandr/real-app/discussions); security problems, privately, as [SECURITY.md](SECURITY.md) describes.

</details>

[MIT](LICENSE). Real is an independent project, not made by the companies whose agents it runs. Made by **Aleksandr Razin**
([LinkedIn](https://www.linkedin.com/in/a-razin)). If it saves you time, a star helps others find it.
