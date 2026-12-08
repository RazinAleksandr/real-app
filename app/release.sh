#!/bin/zsh
# Publishes a release: builds Real.dmg from `main` and attaches it to a GitHub release v<version>, where
# https://github.com/<owner>/<repo>/releases/latest/download/Real.dmg (the website's download link) finds it.
#
#   ./release.sh              from the real-main worktree, with main pushed and clean
#
# The version is server/package.json's; bump it (on a branch, through deploy, like any change) before the next release,
# with its section in CHANGELOG.md: that is the release text, and the app's What's New shows it before an update.
# Real is not notarized (no Apple Developer ID yet), so the notes also say how to open it the first time.
set -euo pipefail

APP_DIR=${0:A:h}
ROOT=${APP_DIR:h}
DMG=$APP_DIR/build/Real.dmg
PATTERNS=${REAL_PRIVATE_PATTERNS:-$HOME/.config/real/private-patterns.txt}

step() { print -P "%F{cyan}==>%f $*" }
die()  { print -u2 -P "%F{red}error:%f $*"; exit 1 }

cd "$ROOT"
[[ $(git branch --show-current) == main ]] || die "releases are built from main (this is $(git branch --show-current))"
[[ -z $(git status --porcelain) ]] || die "the worktree has changes"
git fetch -q origin main
[[ $(git rev-parse HEAD) == $(git rev-parse origin/main) ]] || die "main is not the same as origin/main"
VERSION=$(node -p "require('./server/package.json').version")
TAG=v$VERSION
[[ -z $(git ls-remote --tags origin "refs/tags/$TAG") ]] || die "$TAG is already released: bump the version in server/package.json"
gh auth status >/dev/null 2>&1 || die "gh is not signed in"
# "## 0.5.0 — <date>" up to the next "## ": its New / Improved / Fixed lists.
CHANGES=$(awk -v v="$VERSION" '/^## /{ if (on) exit; on = ($2 == v); next } on' CHANGELOG.md)
[[ -n ${CHANGES//[[:space:]]/} ]] || die "CHANGELOG.md has no section for $VERSION: write what is new in it first"
PREV=$(git describe --tags --abbrev=0 2>/dev/null || true)

step "Installing server and web dependencies from the lockfiles, building the web UI"
for d in server web; do
  [[ ! -L $d/node_modules ]] || die "$d/node_modules is a link (npm ci would empty its target): release from a worktree with its own"
done
(cd server && npm ci --no-audit --no-fund --loglevel=error)
(cd web && npm ci --no-audit --no-fund --loglevel=error && npm run build >/dev/null)

"$APP_DIR/build.sh" dmg

step "Checking what is inside $DMG"
mnt=$(mktemp -d)
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mnt" "$DMG"
{
  [[ -d $mnt/Real.app && -L $mnt/Applications ]] || die "the image does not hold Real.app and the Applications link"
  codesign --verify --strict --deep "$mnt/Real.app" || die "the app's signature does not verify"
  # The image is public: no home paths, and none of the private patterns (employer, client and project names).
  ! grep -rqa "/Users/${USER}/" "$mnt/Real.app" || die "the app contains /Users/$USER paths"
  if [[ -f $PATTERNS ]]; then
    hits=$(grep -rIl -i -E -f <(grep -v '^[[:space:]]*#' "$PATTERNS" | grep -v '^[[:space:]]*$') "$mnt/Real.app" || true)
    [[ -z $hits ]] || die "private patterns found in:\n$hits"
  else
    print -u2 "note: no $PATTERNS, so only home paths were checked"
  fi
} always {
  hdiutil detach -quiet "$mnt" || true
  rmdir "$mnt" 2>/dev/null || true
}

notes=$(mktemp)
cat > "$notes" <<NOTES
$CHANGES

---

## Install

**Install:** open Real.dmg and drag Real to Applications.

**First launch:** Real is not notarized by Apple yet, so macOS stops it the first time ("Apple could not verify…").
Open System Settings → Privacy & Security, scroll down and click **Open Anyway**. You only do this once.
Or, in Terminal: \`xattr -dr com.apple.quarantine /Applications/Real.app\`

Needs a Mac with Apple silicon, macOS 13.3 or later, and a coding agent (today,
[Claude Code](https://claude.com/claude-code)) installed and signed in.
${PREV:+
**Every change:** $(gh repo view --json url -q .url)/compare/$PREV...$TAG}
NOTES
step "Publishing $TAG"
gh release create "$TAG" "$DMG" --target "$(git rev-parse HEAD)" --title "Real $VERSION" --notes-file "$notes"
rm -f "$notes"
step "Released: $(gh release view "$TAG" --json url -q .url)"
