---
name: release
description: Ship a new version of Real (the Mac app). Write what is new in it (CHANGELOG.md, which the app shows in What's New before an update), merge the ready pull requests into main, bump the version, publish the GitHub release and install it on the owner's Mac. Use when the owner asks for a release, a new version, to ship or roll out ("релиз", "выкатить", "катить в прод").
---

# Releasing Real

Releases are the owner's (AGENTS.md). Run this only when the owner asked for a release in this conversation. That
request is also their go to merge the `ready-for-main` pull requests into `main` (AGENTS.md: one pull request into
`main` per change; `deploy` is never merged into `main`). Work from `~/work/projects/real-app` (paths below are relative to it);
other sessions merge into `deploy` and rebuild `real-deploy` at the same time, so never build or test inside
`real-deploy` itself.

## 1. What goes in

The `ready-for-main` pull requests into `main` (the owner sets the label after testing on `deploy`). `hold` ones stay out.

```sh
gh pr list --base main --state open --label ready-for-main --json number,title,headRefName
gh pr list --base main --state open --label hold --json number,title      # say these are not in
# merge each ready one (CI green against the current main; a conflict: merge origin/main into its branch, not deploy)
gh pr merge <n> --merge --admin --match-head-commit <full sha>
git -C real-deploy fetch -q origin --tags
PREV=$(git -C real-deploy describe --tags --abbrev=0 origin/main)          # the last release
git -C real-deploy log --first-parent --merges --format='%h %s' $PREV..origin/main   # what the release holds
```

## 2. Write what is new (CHANGELOG.md)

Add the version's section at the top of `CHANGELOG.md`, under the intro:

```md
## 0.6.0 — 2027-01-15

### New

- **Lead in a few words.** One or two plain sentences: where it is and what it does for the user.

### Improved

- ...

### Fixed

- **A finished chat no longer shows as working** when it left something running, such as a dev server.
```

The app (`parseReleaseNotes` in `web/src/lib.js`) shows only the `### New`, `### Improved` and `### Fixed` lists, in
that order, and counts their items in the update toast ("3 new, 2 fixed"). So:

- **For the user, not for us.** What they can do now, or what stopped going wrong. Leave out CI, tests, refactors,
  docs, AGENTS.md and repository settings.
- **Each item is `- **Lead.** Sentence.`** The bold lead names the change; the rest says where and how. Use the UI's
  own names (Space, chat, Journal, Accounts…, Sign In Again…), and never put a period right after "…".
- **2–5 items a section**, the most noticeable first; fold small related changes into one item. Leave out a section
  with nothing in it.
- **English, plain, no marketing**, no emoji. The repository is public: no real names of people, companies or
  projects (the privacy hook checks).
- **Say when something is not in the Mac app yet**: the iPhone app, for example, is built from source ("early", "build
  it yourself with Xcode").
- Wrap at 120 columns; a continuation line starts with two spaces (the parser joins it to its item).

**Version**: the next minor (`0.5.0` → `0.6.0`) when there is anything under New, else the next patch (`0.5.1`).

## 3. Bump on a release branch

```sh
git -C real-deploy worktree add ../real-release-X.Y.Z -b chore/release-X.Y.Z origin/main
cd real-release-X.Y.Z
(cd server && npm version X.Y.Z --no-git-tag-version) && (cd web && npm version X.Y.Z --no-git-tag-version)
# + the CHANGELOG.md section from step 2
git add -A && git commit    # "Release X.Y.Z: version and what's new", with the agent's Co-Authored-By trailer
git push -u origin chore/release-X.Y.Z
cd ../real-deploy && git pull -q --ff-only && git merge --no-ff -q chore/release-X.Y.Z -m "Merge branch 'chore/release-X.Y.Z' into deploy" && git push -q origin deploy
```

`npm version` changes `package.json` and the lockfile together. It does not need `node_modules`.

## 4. Check the release branch on the Mac

CI runs on its pull request (`checks` and `scan` must pass). The checks CI cannot run go on this Mac, in a
detached copy of `chore/release-X.Y.Z` (= `main` + the bump) in a temporary folder (with `node_modules` linked from `real-deploy`):

- `cd server && SMOKE_PORT=<free port> node test/smoke.mjs && node test/usage.mjs`
- `cd web && npm run build`, then `cd app && ./build.sh` and the self-test against a scratch home on port 47803
  (the command is in AGENTS.md). Never against the installed Real.

Keep the counts: they go in the pull request.

## 5. The release pull request into main

```sh
gh pr create --base main --head chore/release-X.Y.Z --title "Release X.Y.Z" --body-file <file>
```

The body: the CHANGELOG section, the pull requests that are in it (and the `hold` ones that are not), and the checks
with their counts (CI and the Mac ones). Wait for `checks` and `scan` on it. `main` needs the owner's approval; the
owner asked for this release, so merge it as the owner with a merge commit:
`gh pr merge <n> --merge --admin --match-head-commit <full sha>`. Never squash or rebase. Remove the worktree after.

## 6. Publish

The `windows` workflow builds and tests the Windows installer for the merge commit on `main`; wait for it to pass
(`gh run list --workflow windows.yml --branch main --limit 1`): `release.sh` attaches its `Real-Setup.exe` and stops
when there is none for this commit.

```sh
cd real-main && git pull -q --ff-only && ./app/release.sh
```

`release.sh` runs `npm ci` in `real-main` (its own `node_modules`, never a link), builds `Real.dmg` signed with
Developer ID, has Apple notarize it (a few minutes; run it in the background), staples the ticket, checks it with
Gatekeeper, and publishes `vX.Y.Z` (assets `Real.dmg` and `Real-Setup.exe` for new installs, and the same bytes as
`Real-update.dmg` and `Real-update.exe`, which the apps' updaters download, so GitHub counts installs and updates
apart) with the CHANGELOG section on top, then the install steps and a link to every
change. It refuses a version without a CHANGELOG section, and stops before building when the Developer ID identity or
the `real-notary` profile is missing from the signing keychain (app/README.md "Release"). Last, it points the Homebrew cask (`Casks/real.rb` in RazinAleksandr/homebrew-real) at the new version and the image's sha256 with `app/tools/update-cask.sh`; if that fails it only warns, and the same command by hand (`app/tools/update-cask.sh X.Y.Z`) finishes it. Releases are immutable once published, so the section must be right before this
step.

Then check:

```sh
gh release view vX.Y.Z --json body,assets -q '.body[:400], [.assets[].name]'   # Real.dmg, Real-Setup.exe, Real-update.dmg, Real-update.exe
curl -s https://api.github.com/repos/RazinAleksandr/real-app/releases/latest | node -pe 'JSON.parse(require("fs").readFileSync(0)).tag_name'
curl -sI https://github.com/RazinAleksandr/real-app/releases/latest/download/Real.dmg | grep -i '^location'
curl -sI https://github.com/RazinAleksandr/real-app/releases/latest/download/Real-Setup.exe | grep -i '^location'
curl -sI https://github.com/RazinAleksandr/real-app/releases/latest/download/Real-update.dmg | grep -i '^location'
brew update -q && brew info --cask razinaleksandr/real/real | head -1     # real (...): X.Y.Z
```

## 7. Android and the phone page (the relay)

Real for Android opens the page the relay serves, so it stays on the old version until the relay is deployed. Do it with
every release, from the release commit; the owner's request for the release covers it. Never from `deploy`.

```sh
cd real-main/relay && npm ci && npm run deploy                              # real-main is at the release commit
curl -s https://real-relay.real-agents.workers.dev/ | grep -o 'assets/index-[^"]*'   # the same names as in relay/public/index.html
```

Phones get the new page the next time Real opens. When something under `android/` changed (icon, colours, manifest), the
app itself needs a new version too (`android/README.md`, "A release").

## 8. The owner's copy

```sh
cd real-main && ./app/build.sh install
defaults read /Applications/Real.app/Contents/Info.plist CFBundleShortVersionString     # X.Y.Z
```

## 9. Report

In the owner's language, short: the version and its link; what is in it (the CHANGELOG section, as it reads in What's
New); what is not in it yet (branches still in progress); the checks with counts; how users get it. Real 0.4.0 and
later shows a toast and updates itself. From 0.5.0 on, the toast also has What's New with these lists.
