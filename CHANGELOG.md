# What's new in Real

One section per release, newest first. A version's section is its GitHub release text, and Real shows its New,
Improved and Fixed lists in What's New before the user updates (`app/release.sh` does not release a version without
one). How to write it: `.claude/skills/release/SKILL.md`. Releases before 0.5.0 are on the
[releases page](https://github.com/RazinAleksandr/real-app/releases).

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
