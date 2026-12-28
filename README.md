<p><a href="https://real-agents.dev/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/hero-phone.svg"><img align="top" width="100%" src="demo/assets/readme/en/hero.svg" alt="Real. Stop reading code. Talk to your agents. The place you share with Claude Code, Codex and other coding agents: a map of who is on what, and a journal you both read. For people who run many sessions at once. In the picture: the Map with the Spaces Acme and Side project; a blue thread runs from the headline through the chat fix-login-bug and on down the page."></picture></a></p>

You have six agents running. One finished ten minutes ago. Another asked you a yes-or-no question before lunch and has
done nothing since, and to find it you go through the tabs one by one.

Real puts the chats that wait for you on its first screen, each with the agent's last message.
<kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>I</kbd> opens the one that has waited longest. When you are away from the computer, you get a
notification on your iPhone and answer there.

<p><a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/needs-you-phone.webp"><img width="100%" src="demo/assets/readme/needs-you.webp" alt="Home in Real, the block Needs you: chats that wait for an answer. Each card has the chat’s name, how long ago it stopped, the agent’s last message, and its client and project."></picture></a></p>

**Real** is a free, open-source app for Mac and Windows. It keeps the chats of your coding agents by project, next to a
journal and a whiteboard the agents can use too. It runs Claude Code, Codex, Google Antigravity, Qwen Code, Kimi Code and
OpenCode.

[Website](https://real-agents.dev/) · [Guide](docs/guide.md) · [Releases](https://github.com/RazinAleksandr/real-app/releases) · **English** · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

## Find a chat from two weeks ago

<kbd>⌘</kbd> <kbd>K</kbd> finds a chat by the words in it, whether you or the agent wrote them. Chats from before you installed Real are
included. Pick a folder you work in, and the chats that ran there show up.

## Separate accounts for work and personal projects

Each client or company gets a Space with its own folder and its own Claude and Codex accounts. A new chat starts on the
account of its Space, and two clients can be worked on at the same time.

An agent in one Space can still see the list of chats in the others and write to them. If a client doesn't allow that,
keep their work out of the same Real.

## Notes your agents can read

Record a note by voice on your phone. Real transcribes it, puts it in the journal and guesses the project; if it guessed
wrong, you move the note. The recording is transcribed by OpenAI through your Codex sign-in or API key, or by Whisper on
your computer if neither is available. If you talked about several things, it offers to split the recording. Any note can be added to a
chat, and agents read the project's notes when you ask them to. They can write in the journal too: the top note in the picture is what one of them found out about logins.

<p><a href="docs/guide.md#ajournal"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/journal-phone.webp"><img width="100%" src="demo/assets/readme/journal.webp" alt="A Claude Code chat with the journal open beside it. The project’s notes: one the agent wrote about how long a login lasts, a 13-second voice recording with three ideas, and a quote kept from a chat."></picture></a></p>

## A whiteboard next to the chat

Draw a page or a data flow and press **Add to Chat**. The agent gets the picture and a list of the words and arrows on it.
It can also answer on the board, with sticky notes joined to your boxes. The green one here is from Codex.

<p><a href="docs/guide.md#board"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/board-phone.webp"><img width="100%" src="demo/assets/readme/board.webp" alt="A board with the plan of a launch page: boxes, arrows and a yellow sticky note. Beside it a Codex chat got the board and built the page. It left a green sticky note next to the first box."></picture></a></p>

## Work that stopped halfway

Here an agent wrote "Login is next" and stopped, and nobody came back to it. Real can look for chats like this one and
suggest a message to continue. It sends nothing until you press Yes, and if the message needs an answer only you can give,
Yes just puts the draft in the chat for you to finish.

This is called Proactive, and it is off until you turn it on for a Space. To find such chats, Real sends parts
of the recent ones to Claude Haiku on your own account (or to Codex if Claude is signed out). You choose how often: up to
4, 8 or 16 times a day. One check costs about $0.002 to $0.004 at API prices, and Real shows the total.

<p><a href="docs/guide.md#proactive"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/proactive-phone.webp"><img width="100%" src="demo/assets/readme/proactive.webp" alt="A chat where the agent finished the signup and orders tests and wrote “Login is next”. Over it, a card: Write the login tests, the message to send, and the buttons Yes, send, Edit first, Later and No."></picture></a></p>

## Also

- A chat runs in the folder you pick, Git or not. Real doesn't make branches or worktrees, so when two agents
  will edit the same files, make a worktree yourself or ask an agent to.
- <kbd>⌘</kbd> <kbd>G</kbd> opens a map with every project and chat on one screen. <kbd>⌘</kbd> <kbd>E</kbd> puts up to 12 chats side by side.
  On Windows the map is Ctrl+G and the chats side by side are Ctrl+Shift+E.
- You can move a chat to another Space. It keeps its folder and account.
- Your phone shows the same chats, in the iPhone app (beta) or in the browser. It works with a Mac and with a
  Windows PC, and the computer has to be on.

<p><a href="https://real-agents.dev/media/clip.mp4"><img width="100%" src="demo/assets/readme/demo.gif" alt="Real in 15 seconds, with sample data: answer a chat from the phone while the Map shows every Space; the agent explains a bug with sticky notes on the board; the journal on the Mac and the phone; Proactive suggests the next step and the chat starts working. Click for the video."></a></p>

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
[build it from source](ios/README.md), or scan the QR code on your computer and open Real in the phone's browser.

Real also runs on a Linux server (Docker, a homelab, a Coder workspace) and you use it from a browser
and the phone: [docs/self-hosting.md](docs/self-hosting.md).

You need at least one agent installed: [Claude Code](https://docs.anthropic.com/en/docs/claude-code),
[Codex](https://github.com/openai/codex), [Google Antigravity](https://antigravity.google/docs/cli/),
[Qwen Code](https://github.com/QwenLM/qwen-code), [Kimi Code](https://github.com/MoonshotAI/kimi-code) or
[OpenCode 2](https://github.com/sst/opencode). On first launch press **+** in the left bar and pick a folder
you work in, such as `~/work/acme`: it becomes a Space, its folders become projects, and the chats that ran there show
up in them.

## Before you install

- The app has no sign-up and no telemetry. It checks GitHub for new versions. The download links on this page count
  downloads ([what is kept](https://real-agents.dev/privacy/)). A connected phone goes through our relay, end-to-end
  encrypted.
- In a new Real, agents start in their own Auto mode: routine work without asking, a question before what the agent finds
  risky. You can choose another mode for each new chat.
- A session already open in another terminal shows as "runs elsewhere", and Real can't tell when it waits. **Move here**
  closes it there and continues it in Real. For Claude Code you can also type `/bg` in that terminal, which hands the
  session over without closing it.
- Chats stay the agents' own sessions. `claude --resume`, for example, opens a Claude Code chat without Real.
- There is no diff view and no pull request screen. If you work through those, or want a worktree for every task,
  [Orca or T3 Code](https://real-agents.dev/compare/) will suit you better.

More: [the guide](docs/guide.md) (every screen and shortcut), [how Real works](docs/how-it-works.md) (the parts,
privacy and network, FAQ), [use cases](https://real-agents.dev/use-cases/), and
[how I run ten agents at once](https://real-agents.dev/blog/many-coding-agents/).

<details>
<summary><b>Limits</b>: what Real doesn't do yet</summary>

- On Windows there are no separate desktops for Spaces (the Enter and Close buttons), no VS Code integration and no global ⌘K panel.
- On a Linux server Real runs without the Mac's windows and VS Code features
  ([docs/self-hosting.md](docs/self-hosting.md)).
- Not everything works with every agent. Only Claude Code chats open in VS Code. They also keep running when Real
  quits; the others resume when you open them. Branching a chat and an account per Space are for Claude Code and Codex.
- Idle Claude Code background sessions stop after about an hour if nobody has them open. They show as asleep and resume when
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
