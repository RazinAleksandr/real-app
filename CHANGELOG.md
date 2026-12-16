# What's new in Real

One section per release, newest first. A version's section is its GitHub release text, and Real shows its New,
Improved and Fixed lists in What's New before the user updates (`app/release.sh` does not release a version without
one). How to write it: `.claude/skills/release/SKILL.md`. Releases before 0.5.0 are on the
[releases page](https://github.com/RazinAleksandr/real-app/releases).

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
