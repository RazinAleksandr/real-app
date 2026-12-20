#!/bin/zsh
# Publishes a release: builds Real.dmg from `main` and attaches it, with the Windows installer the `windows` workflow
# built from the same commit (Real-Setup.exe), to a GitHub release v<version>, where
# https://github.com/<owner>/<repo>/releases/latest/download/Real.dmg (the website's download link) finds it.
# Each file goes up twice: Real.dmg and Real-Setup.exe for new installs (the website and the READMEs link to them, through
# dl.real-agents.dev, dl/), and the same bytes as Real-update.dmg and Real-update.exe, which the apps' updaters download,
# so GitHub's download count of the first two is new installs only. Same bytes, so the same signature, notarization
# ticket and SHA-256 digest the updaters check.
#
#   ./release.sh              from the real-main worktree, with main pushed and clean
#
# The version is server/package.json's; bump it (on a branch, through deploy, like any change) before the next release,
# with its section in CHANGELOG.md: that is the release text, and the app's What's New shows it before an update.
# The image is signed with the Developer ID in Real's signing keychain (app/build.sh) and notarized by Apple with the
# notarytool profile "real-notary" stored in the same keychain (APP.md "Signing"), so macOS opens it without a warning.
set -euo pipefail

APP_DIR=${0:A:h}
ROOT=${APP_DIR:h}
DMG=$APP_DIR/build/Real.dmg
PATTERNS=${REAL_PRIVATE_PATTERNS:-$HOME/.config/real/private-patterns.txt}
SIGN_DIR=$HOME/.config/orbit/signing
KEYCHAIN=$SIGN_DIR/orbit-signing.keychain-db
NOTARY=(--keychain-profile real-notary --keychain "$KEYCHAIN")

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
security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null | grep -q '"Developer ID Application: ' \
  || die "no Developer ID Application identity in $KEYCHAIN (APP.md \"Signing\")"
security unlock-keychain -p "$(<"$SIGN_DIR/keychain-password")" "$KEYCHAIN"
xcrun notarytool history "${NOTARY[@]}" >/dev/null 2>&1 \
  || die "notarytool cannot sign in with the profile real-notary in $KEYCHAIN (APP.md \"Signing\")"
# "## 0.5.0 — <date>" up to the next "## ": its New / Improved / Fixed lists.
CHANGES=$(awk -v v="$VERSION" '/^## /{ if (on) exit; on = ($2 == v); next } on' CHANGELOG.md)
[[ -n ${CHANGES//[[:space:]]/} ]] || die "CHANGELOG.md has no section for $VERSION: write what is new in it first"
PREV=$(git describe --tags --abbrev=0 2>/dev/null || true)

# Real for Windows: the installer the `windows` workflow built and tested (installed, self-test, update, uninstall)
# from this very commit. Fetched first, so a missing one stops the release before anything is built.
step "Fetching Real-Setup.exe built by the windows workflow for $(git rev-parse --short HEAD)"
WIN_DIR=$(mktemp -d)
run_id=$(gh run list --workflow windows.yml --commit "$(git rev-parse HEAD)" --status success --limit 1 --json databaseId -q '.[0].databaseId')
[[ -n $run_id ]] || die "no successful 'windows' run for $(git rev-parse --short HEAD) yet: wait for it (gh run list --workflow windows.yml --branch main) and run release.sh again"
gh run download "$run_id" -n Real-Setup -D "$WIN_DIR" || die "could not download the Real-Setup artifact of run $run_id"
SETUP=$WIN_DIR/Real-Setup.exe
# version.txt is written on Windows: a CR before the end of the line is not part of the version.
[[ -f $SETUP && $(tr -d '\r\n' <"$WIN_DIR/version.txt") == "$VERSION" ]] || die "the Windows installer of run $run_id is not version $VERSION"
[[ $(shasum -a 256 "$SETUP" | cut -d' ' -f1) == $(cut -d' ' -f1 <"$SETUP.sha256") ]] || die "Real-Setup.exe does not match its SHA-256"

step "Installing server and web dependencies from the lockfiles, building the web UI"
for d in server web; do
  [[ ! -L $d/node_modules ]] || die "$d/node_modules is a link (npm ci would empty its target): release from a worktree with its own"
done
(cd server && npm ci --no-audit --no-fund --loglevel=error)
(cd web && npm ci --no-audit --no-fund --loglevel=error && npm run build >/dev/null)

"$APP_DIR/build.sh" dmg

step "Notarizing $DMG (Apple checks it, usually a few minutes)"
result=$(xcrun notarytool submit "$DMG" "${NOTARY[@]}" --wait --output-format json) || die "notarytool failed: $result"
nstatus=$(node -pe 'JSON.parse(process.argv[1]).status' "$result")
if [[ $nstatus != Accepted ]]; then
  xcrun notarytool log "$(node -pe 'JSON.parse(process.argv[1]).id' "$result")" "${NOTARY[@]}" >&2 || true
  die "Apple did not accept the image: $nstatus (its log is above)"
fi
xcrun stapler staple -q "$DMG" || die "could not staple the notarization ticket to $DMG"
spctl -a -t open --context context:primary-signature "$DMG" 2>/dev/null || die "Gatekeeper refuses $DMG"

step "Checking what is inside $DMG"
mnt=$(mktemp -d)
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mnt" "$DMG"
{
  [[ -d $mnt/Real.app && -L $mnt/Applications ]] || die "the image does not hold Real.app and the Applications link"
  codesign --verify --strict --deep "$mnt/Real.app" || die "the app's signature does not verify"
  spctl -a -t exec "$mnt/Real.app" 2>/dev/null || die "Gatekeeper refuses Real.app: it is not notarized"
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

Open Real.dmg and drag Real to Applications. Real is notarized by Apple and updates itself.

Needs a Mac with Apple silicon, macOS 13.3 or later, and a coding agent (today,
[Claude Code](https://claude.com/claude-code)) installed and signed in.

**Windows** 10 (1903 or later) or 11, x64: run Real-Setup.exe. It installs Real for your user without administrator
rights, and Real updates itself. The installer is not code-signed yet: if Windows says it protected your PC, choose
More info, then Run anyway.
${PREV:+
**Every change:** $(gh repo view --json url -q .url)/compare/$PREV...$TAG}
NOTES
step "Publishing $TAG"
UPDATE_DMG=$APP_DIR/build/Real-update.dmg
UPDATE_SETUP=$WIN_DIR/Real-update.exe
cp -f "$DMG" "$UPDATE_DMG" && cp -f "$SETUP" "$UPDATE_SETUP"
cmp -s "$DMG" "$UPDATE_DMG" && cmp -s "$SETUP" "$UPDATE_SETUP" || die "the update copies differ from Real.dmg and Real-Setup.exe"
gh release create "$TAG" "$DMG" "$SETUP" "$UPDATE_DMG" "$UPDATE_SETUP" --target "$(git rev-parse HEAD)" --title "Real $VERSION" --notes-file "$notes"
rm -f "$notes"
step "Released: $(gh release view "$TAG" --json url -q .url)"
# Homebrew: brew install --cask razinaleksandr/real/real installs the release the cask names. The release is out
# whatever happens here, so a failure only warns.
step "Pointing the Homebrew cask at $VERSION"
"$APP_DIR/tools/update-cask.sh" "$VERSION" "$DMG" \
  || print -u2 -P "%F{yellow}warning:%f the cask is not updated: run app/tools/update-cask.sh $VERSION"
