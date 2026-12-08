# What's new in Real

One section per release, newest first. A version's section is its GitHub release text, and Real shows its New,
Improved and Fixed lists in What's New before the user updates (`app/release.sh` does not release a version without
one). How to write it: `.claude/skills/release/SKILL.md`. Releases before 0.5.0 are on the
[releases page](https://github.com/RazinAleksandr/real-app/releases).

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
