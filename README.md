<p><a href="https://real-agents.dev/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/hero-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/hero-light.svg#gh-light-mode-only" alt="Real. Stop reading code. Talk to your agents. The place you share with Claude Code and Codex: a map of who is on what, and a journal you both read. For people who run many sessions at once. In the picture: the Map with the Spaces Acme and Side project; a blue thread runs from the headline through the chat fix-login-bug and on down the page."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/hero-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/hero-dark.svg#gh-dark-mode-only" alt="Real. Stop reading code. Talk to your agents. The place you share with Claude Code and Codex: a map of who is on what, and a journal you both read. For people who run many sessions at once. In the picture: the Map with the Spaces Acme and Side project; a blue thread runs from the headline through the chat fix-login-bug and on down the page."></picture></a></p>

**Real** is a free, open-source app for Mac and Windows, for people who run many Claude Code and Codex sessions at
once. Every session you have is in one window, and every chat stays a normal session that your terminal can open too.

[Website](https://real-agents.dev/) · [Guide](docs/guide.md) · [Releases](https://github.com/RazinAleksandr/real-app/releases) · **English** · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

## Install

**Mac** (Apple silicon, macOS 13.3 or later)

```sh
brew install --cask razinaleksandr/real/real
```

Or download [Real.dmg](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg) and drag Real to Applications. Signed and notarized by
Apple; updates itself.

**Windows** (10 version 1903 or later, or 11; x64). Download
[Real-Setup.exe](https://github.com/RazinAleksandr/real-app/releases/latest/download/Real-Setup.exe) and run it. No administrator rights needed; updates
itself. The installer isn't code-signed yet: if Windows says "Windows protected your PC", choose **More info**, then
**Run anyway**.

**iPhone.** Soon in the App Store. Until then, [build it from source](ios/README.md), or scan the Mac's QR code and
open Real in the phone's browser.

You need [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installed and signed in, and
[Codex](https://github.com/openai/codex) if you use it. On first launch press **+** in the left bar and pick a folder
you work in, such as `~/work/acme`: it becomes a Space, its folders become projects, and the chats that ran there show
up in them.

<p>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/task-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/task-light.svg#gh-light-mode-only" alt="09:20. Type a task. Real knows which agent to ask. The ⌘K panel with “people get logged out” typed in; the thread goes round the chat Real picked, fix-login-bug in Acme / website."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/task-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/task-dark.svg#gh-dark-mode-only" alt="09:20. Type a task. Real knows which agent to ask. The ⌘K panel with “people get logged out” typed in; the thread goes round the chat Real picked, fix-login-bug in Acme / website."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/two-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/two-light.svg#gh-light-mode-only" alt="11:30. Two clients. Two Claude accounts. One computer. The Spaces Acme and Side project side by side, each with its own Claude and Codex sign-in; the thread goes through both."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/two-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/two-dark.svg#gh-dark-mode-only" alt="11:30. Two clients. Two Claude accounts. One computer. The Spaces Acme and Side project side by side, each with its own Claude and Codex sign-in; the thread goes through both."></picture></a>
<a href="https://real-agents.dev/iphone/"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/answer-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/answer-light.svg#gh-light-mode-only" alt="13:10. Answer on your phone. Your terminal already has it. The chat dark-mode asks “Should dark mode follow the system setting?” on an iPhone and in the Mac’s terminal; one thread goes round “Yes, follow the system” in both."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/answer-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/answer-dark.svg#gh-dark-mode-only" alt="13:10. Answer on your phone. Your terminal already has it. The chat dark-mode asks “Should dark mode follow the system setting?” on an iPhone and in the Mac’s terminal; one thread goes round “Yes, follow the system” in both."></picture></a>
<a href="docs/guide.md"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/say-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/say-light.svg#gh-light-mode-only" alt="18:40. Say it once. You and your agents both have it. A note with a 13-second recording: the thread goes in at the recording, splits into its three ideas and comes out as one."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/say-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/say-dark.svg#gh-dark-mode-only" alt="18:40. Say it once. You and your agents both have it. A note with a 13-second recording: the thread goes in at the recording, splits into its three ideas and comes out as one."></picture></a>
<a href="#install"><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/end-light-phone.svg#gh-light-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/end-light.svg#gh-light-mode-only" alt="That was one day. Yours can start now. In the next version: a board you both write on, and Proactive, which points at work left halfway."></picture><picture><source media="(max-width: 600px)" srcset="demo/assets/readme/en/end-dark-phone.svg#gh-dark-mode-only"><img align="top" width="100%" src="demo/assets/readme/en/end-dark.svg#gh-dark-mode-only" alt="That was one day. Yours can start now. In the next version: a board you both write on, and Proactive, which points at work left halfway."></picture></a>
</p>

<sub>The windows are Real 0.9.1 on sample data, dark or light like your GitHub. They are live, and there is a short video, on [real-agents.dev](https://real-agents.dev/).</sub>

## The same day, in words

**Who is on what.** <kbd>⌘</kbd> <kbd>G</kbd> opens the Map: a Space is a region, a project a block, a chat a chip.
Blue is working, amber is waiting for your answer, green is open. The sidebar and the inbox show the same.

**09:20, a task.** <kbd>⌘</kbd> <kbd>K</kbd>, or <kbd>⌥</kbd> <kbd>Space</kbd> over any app on a Mac: type the task,
and Real suggests the chat that already has the context. The same field finds a chat by its name or by anything said
in it, older chats too, and shows the line that matched.

**11:30, two clients.** A Space is a part of your work with its own root folder, its own Claude Code and Codex
accounts, and on a Mac its own desktop, with the browser tabs and the editor you left there. Every folder in it is a
project, and a chat lands in the project it runs in. A clone and its worktrees are one project.

**13:10, an answer.** Real doesn't wrap the agent in another chat. A chat opens at the question it asks, in the same
session your terminal and VS Code see. Branch it to try another way without losing the first. On the phone it is the
same session again, on any network and with no account: the phone and the Mac encrypt end to end, and the relay between
them sees only ciphertext.

**18:40, a thought.** AJournal keeps notes by project. Record your voice in a note: Real transcribes it, offers to
split several ideas into notes of their own, and attaches a project file you name; you check it all before it is saved.
**Remind Me** brings a note back in Needs you, **Remember This** keeps a chat's words, and **Add to &lt;chat&gt;** puts
a note into the chat you are in.

More: [the guide](docs/guide.md) (every screen and shortcut), [how Real works](docs/how-it-works.md) (the parts,
privacy and network, FAQ), [use cases](https://real-agents.dev/use-cases/), and
[how I run ten agents at once](https://real-agents.dev/blog/many-coding-agents/).

<details>
<summary><b>Limits</b>: what Real doesn't do yet</summary>

- On Windows there are no Space windows (Enter and Close), no VS Code integration and no global ⌘K panel.
- Claude Code and Codex are the agents it is checked with. Codex chats don't open in VS Code yet, and stop when Real
  quits (they resume when you open them).
- Sessions started interactively in another terminal are read-only in Real until you hand them over with `/bg`.
- Idle Claude Code background sessions stop after about an hour without a client. They show as asleep and resume when
  you open or message them.
- Building the Mac app from source needs `ctx`, whose sources aren't public yet. The server and the web UI build
  without it ([CONTRIBUTING.md](CONTRIBUTING.md)).

</details>

<details>
<summary><b>Build it, change it</b>: source, checks, where to ask</summary>

Real is a Node server (four dependencies, no framework), a React UI and a Swift shell. [CONTRIBUTING.md](CONTRIBUTING.md)
has the code map and how to run it from source; [AGENTS.md](AGENTS.md) has the branch flow and the checks, for people
and coding agents alike. Good places to start are the [good first issues](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue). Questions
and ideas go to [Discussions](https://github.com/RazinAleksandr/real-app/discussions); security problems, privately, as [SECURITY.md](SECURITY.md) describes.

</details>

[MIT](LICENSE). Real is an independent project, not made by Anthropic or OpenAI. Made by **Aleksandr Razin**
([LinkedIn](https://www.linkedin.com/in/a-razin)). If it saves you time, a star helps others find it.
