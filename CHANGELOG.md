# What's new in Real

One section per release, newest first. A version's section is its GitHub release text, and Real shows its New,
Improved and Fixed lists in What's New before the user updates (`app/release.sh` does not release a version without
one). How to write it: `.claude/skills/release/SKILL.md`. Releases before 0.5.0 are on the
[releases page](https://github.com/RazinAleksandr/real-app/releases).

## 0.13.0 — 2026-12-26

### New

- **Choose what an agent may do without asking.** New chat has **Permissions**: Ask (it asks before edits and commands),
  Auto (it does routine actions itself and asks about risky ones) or Full Access (it never asks). Settings → Chats sets
  the default. A new Real starts with Auto; if you used Real before, your chats start as they did. OpenCode has no such
  choice at its start.
- **A tour of your first task.** It starts a chat with you, then shows it on the Map, in Inbox and in search. If you have
  used Real already, open it with **?** → Take the Tour.
- **Report a Problem…** in Help, in ⌘K and in Settings → About opens the bug form on GitHub with Real's version, your
  system and your agents filled in. You read it and send it yourself. **Report by Email…** is there if you have no GitHub
  account.

### Improved

- **Real uses much less processor time while nothing happens,** most of all with several Claude accounts.
- **Claude Code's warning about Full Access opens in Real.** Before, your first chat did not start until you had
  accepted it in a terminal. Read it, answer it, and the chat starts with what you typed.

### Fixed

- **A newly installed agent appears without a restart.** Real now also finds OpenCode and Kimi Code, and on Windows
  Codex and Antigravity, where their own installers put them.
- **Trusting a folder no longer goes in circles.** When Claude Code has a question of its own first, Real says what to
  run and keeps your message.
- **A slow start no longer shows sample chats** in place of yours. Real waits for its server.
- **A Space on a linked folder keeps its chats.** Before, they went to the hidden Other.
- **Dictated text and emoji reach the terminal** after you leave it with a shortcut and come back.

## 0.12.0 — 2026-12-21

### New

- **Qwen Code, Kimi Code and OpenCode.** Pick them in the New chat form, next to Claude Code, Codex and Antigravity.
  Install the agent's CLI on the computer, then sign in or add a provider in its own chat: `/auth` in Qwen Code,
  `/login` in Kimi Code, `/connect` in OpenCode (which also works without signing in, on its free models). Real lists
  their chats, shows them in Chat view and finds them in search.
- **Claude on another provider.** Settings → Accounts → Add Account… → Claude → Another provider adds a Claude Code
  account that runs on DeepSeek, Kimi, GLM, Qwen or another service, with its address and an API key. Choose it for a
  Space or for one chat. Usage counts its tokens; its limits and prices are the provider's.
- **A chat can hand work to another chat.** Ask a chat to pass something on to a chat in any Space, and it sends it with
  `orbit send`: a stopped chat starts, a working one gets it after the step it is on. New chats know how to do it;
  chats started before this update do not.

### Improved

- **Proactive sends on Yes.** Yes, send puts the suggested message in the chat right away, as if you had sent it: a
  stopped chat wakes up, and a working one takes it the way it takes a message you send while it works. A draft that
  needs your words, such as an answer to the chat's own question, is still only typed in.
- **A violet ring on a chat Proactive sent to.** Its row, tab, pane and dot on the Map wear it, in every window and on
  the phone page, until you look at the chat after it finished. The iPhone app gets the ring and the new agents' marks
  separately, through TestFlight.

### Fixed

- **A first message that starts with "-" reaches a new Antigravity chat** as the message; before, it could be taken
  for one of Antigravity's options and lost.

## 0.11.0 — 2026-12-20

### New

- **Spaces on your other computers.** New Space → **Where** lists This Mac (This PC on Windows), the computers you
  added and the hosts in your `~/.ssh/config`. Pick one, and Real connects to it over SSH with your keys; Choose… then
  browses that computer's folders. Its Spaces and chats show next to your own, with the computer's name in grey.
  Settings → Computers renames and removes them.
- **Real on a server.** Real runs on a Linux machine without a screen, also in Docker or a Coder workspace, and you use
  it from a browser, from Real on your Mac and from the phone. Add it with **Add Computer…**, or run `orbit pair` there
  and paste the link it prints.
- **Connect iPhone… in one place.** **+** → Connect iPhone… shows the code to pair your iPhone. The iPhone app that
  lists several computers in one list comes separately, through TestFlight.

### Improved

- **Change or turn off ⌥Space.** In Settings → Keyboard Shortcuts → Palette from any app, click the keys and type new
  ones, or choose Turn Off. If another app already uses the keys, Real says so and keeps the old ones.

### Fixed

- **Trust and Start works with Claude Code 2.1.353,** which now asks "Trust this repository?" in a new folder.
- **A long chat name in a Home card ends in "…"** on macOS 15 instead of running past the card.

## 0.10.1 — 2026-12-17

### Improved

- **Pictures and files stand over a note's title,** as tiles, the way Apple's Journal shows them. A file tile shows its
  type and size and opens with a click, the way a file in a chat does.

### Fixed

- **Move Here keeps the chat.** A chat that ran in another terminal, such as tmux, and was started with one prompt no
  longer disappears when Move Here takes it over; it continues in Real.

## 0.10.0 — 2026-12-17

### New

- **Proactive.** The orb at the top right finds work left halfway in your chats: a question you owe, broken work, a next
  step. Each suggestion shows in its chat, and you answer Yes, Later or No; nothing is sent without your Yes. Every
  Space starts at Off, and you pick its level.
- **Board.** A whiteboard in a tab next to the chat, under the Map in the left bar. Draw, add the board to a chat, and
  the agent can answer with sticky notes on it.
- **Wall.** ⌘E (Ctrl+Shift+E on Windows) shows up to 12 chats side by side, each with its live terminal. Fill adds
  every chat that waits for you.
- **Google Antigravity.** Run Antigravity chats next to Claude Code and Codex. Install its command line tool, `agy`, then
  pick Antigravity in New Chat.
- **Mobile layout on a computer.** A simpler Real in the same window, with a switch in the top bar. A narrow window uses
  it by itself.

### Improved

- **AJournal opens on your Spaces and their projects,** the same on the Mac, Windows and the iPhone. Name a file in a
  voice note, and Real finds it and attaches it.
- **Agents can write in your notes.** Add a note to a chat, and the agent knows how to put text and files in it. A file
  in a note opens the way a file in a chat does.
- **One top bar on the Mac.** The window's buttons stand in Real's own bar, and the empty title bar above it is gone.
- **Getting started is clearer.** Real says when Claude Code is not installed or waits for you to accept its warning,
  and gives the command to run. Try the Demo shows sample chats before you install anything.
- **Nothing is lost on a restart.** A note you are writing is saved when Real quits, and chats connect again by
  themselves.

### Fixed

- **Codex on Windows asks to trust a new folder** instead of showing a network error.
- **New Space on Windows fills in the folder you choose** and suggests its name.
- **⌘K keeps the row you selected** when more results come in above it.
- **Codex chats stay in their projects,** and their branches show on the Map.
- **Usage shows each account's own limits** when several accounts are signed in.

## 0.9.1 — 2026-12-14

### Fixed

- **Voice notes work on Windows.** Recording into a note now transcribes through Codex there too; in 0.9.0 the
  transcription did not start on Windows.
- **Real's icon on Windows is sharp at every size.** The taskbar, Explorer, Start, the installer and Apps & features
  show a clear R. at small sizes, and the installer's last page shows Real's icon.

## 0.9.0 — 2026-12-14

### New

- **Real for Windows.** Download Real-Setup.exe from the release and run it: it installs Real for your user, without
  administrator rights, and Real updates itself. Chats with Claude Code and Codex, notifications and Launch at Login
  work as on the Mac; Space windows, Open in VS Code and the ⌥Space panel are Mac only for now.
- **Search your chats from ⌘K.** Type, and Real finds chats by name and by what was said in them, older chats too,
  with the matching line. It understands Russian and English word endings.
- **AJournal notes, one pane by project.** A note holds its text, pictures, files and voice recordings. Remind Me
  brings it back in Needs you at the time you pick, and Add to Chat puts it into a chat's message as an attachment.
  Remember This… (⇧⌘J) saves words from a chat as a quote.
- **A first-run tour.** A new Real shows each step on the real controls (Space, Project, Chat, Map), then a checklist.

### Improved

- **Chats know how their Space is laid out,** so the agent keeps a project's copies, branches and notes inside that
  project's folder.
- **Copies of one repository show as one project,** and New chat can run in any copy (a worktree) or in the project.
- **A working chat shows what it is doing now,** such as "Running npm test", next to the typing dots.
- **Projects sort by recent activity, name or chats** from the ↑↓ menu, and folders you add to a Space outside Real
  show up as projects by themselves.
- **A branch shows where it came from:** ⑂ before its name and a line in its chat that opens the first chat.

### Fixed

- **Codex chats no longer look finished while a long answer is still running,** and a new empty Codex chat stays open
  after its first message. Real now needs Codex 0.172.0 or later.
- **The narrow layout works at any zoom,** down to 50 %.

## 0.8.0 — 2026-12-12

### New

- **Branch a chat.** Right-click a chat, Branch…: a new chat with the same history opens next to it, and the original
  keeps going. The name is optional; without one, Claude Code or Codex names it as usual.
- **Every Claude account, side by side.** Usage lists each signed-in account, including one login in several
  organizations, with its own limits. Add Account… signs in a new one without tying it to a Space.
- **Drag a chat onto another project** in the sidebar, or onto General.

### Improved

- **A new chat needs no name.** The agent names it from your first message; rename it later from its menu.
- **More paths open from a chat:** paths with spaces or non-Latin letters in code spans, and `file://` links.
- **Real tells you when an account's login changes,** for example after /login in a chat, with Sign in again and Keep.

### Fixed

- **Claude's lock folders no longer show up as accounts** in Usage.

## 0.7.0 — 2026-12-11

### New

- **A narrow window works like a phone app.** The home screen lists every live chat by what it needs from you (Needs
  you, Working, Open, Recent), with a chip per Space. Projects fold, a tap on the chat title opens Go to Chat (the
  project's other chats, recent ones and search), and Next jumps to the chat waiting longest.
- **New Space, New project and Rename Space everywhere.** The "+" by Spaces and by Projects works in the narrow window
  too, and Rename Space… is in the Space menu. Two Spaces can no longer share a name.
- **New chat without a first message.** Claude Code and Codex chats both start empty and wait for you.
- **Rename a chat** from its menu, **HTML files open in a preview** inside Real, and chat information shows Markdown.

### Improved

- **Folders and relative paths in a chat open.** A folder opens in Finder; a relative path is found from the chat's
  folder, its project or its Space, and a bare file name from the folder named in the same message.
- **Pin keeps a chat at the top of its project**, not of the whole Space.
- **AJournal home is simpler:** Insights and the journals, without Places.
- **Open to the Side moves a chat that is already open** to the other pane.

### Fixed

- **Opening a chat that runs in tmux or another terminal leaves it there.** Move here takes it over only when you
  choose it and confirm.
- **The original chat opens again after /branch.** Resume asks first, then runs the original and its branch side by
  side under their own names, without copies.
- **Chats keep their place when you open them**, and a chat made in General stays in General.
- **A screenshot dragged from its thumbnail attaches to the chat**, and a link in the terminal opens once.

## 0.6.0 — 2026-12-09

### New

- **File paths in a chat are links.** A path in the terminal or the Chat view opens in Quick Look on click; ⌘-click
  opens it in its app, and right-click adds Open in VS Code and Copy Path. On the phone the file opens read-only.

### Fixed

- **Codex chats start where an admin policy forbids full access.** Real used to ask Codex for full access, and where
  a policy allows only read-only and workspace-write, Codex refused and Resume failed. Real now starts Codex with its
  own settings there.
- **Links in the terminal open in the browser.** A click no longer shows a warning and then an error.

## 0.5.1 — 2026-12-08

### Improved

- **Notarized by Apple.** macOS opens a downloaded Real without the "could not verify" warning. After this update
  macOS asks once more for what you allowed Real before, such as Accessibility and the microphone. If Real is
  already on the Accessibility list, turn it off and on again.

### Fixed

- **Copy resume command in a Codex chat** now copies `codex resume`, not the Claude Code command.

## 0.5.0 — 2026-12-08

### New

- **Home shows what needs you.** The main screen lists the chats waiting for you, then a card for each Space in its
  colour, with its counts and latest chat.
- **What's new, before you update.** When a new version is out, the update message shows what it adds and fixes.
  You will see it from the next update on.
- **Real for iPhone, early.** A native app for your phone that connects through the relay: Spaces, chats with their
  terminal and the "/" list, the Journal and the Map. For now you build it yourself with Xcode: see `ios/README.md`.

### Improved

- **The Journal matches the iPhone app.** Insights fit in one card (streak, this year, journaled). Places shows one
  ball per Space, in its colour.
- **Each Space has its colour in the left bar**, the same as on its Home card and in the Journal.

### Fixed

- **A finished chat no longer shows as working** when it left something running, such as a dev server or a watcher.
- **A Space with its own account can sign in to a different login**, with Sign In Again… in its Accounts… dialog.
