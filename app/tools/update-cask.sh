#!/bin/zsh
# Points the Homebrew cask (Casks/real.rb in the tap RazinAleksandr/homebrew-real) at a published release: its version
# and the sha256 of its Real.dmg. `brew install --cask razinaleksandr/real/real` then installs that release.
# release.sh runs it right after publishing, with the image it uploaded; by hand, it downloads the release's image:
#   app/tools/update-cask.sh 0.8.0 [path/to/Real.dmg]
set -euo pipefail

VERSION=${1:?usage: update-cask.sh <version> [Real.dmg]}
TAP=${REAL_CASK_TAP:-RazinAleksandr/homebrew-real}
ROOT=${0:A:h:h:h}
REPO=$(gh repo view "$(git -C "$ROOT" remote get-url origin)" --json nameWithOwner -q .nameWithOwner)
# The tap's commits carry the same (noreply) address as this repository's, never the machine's global one
EMAIL=$(git -C "$ROOT" config user.email)
NAME=$(git -C "$ROOT" config user.name)

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dmg=${2:-}
if [[ -z $dmg ]]; then
  dmg=$work/Real.dmg
  curl -fsSL -o "$dmg" "https://github.com/$REPO/releases/download/v$VERSION/Real.dmg"
fi
sha=$(shasum -a 256 "$dmg" | cut -d' ' -f1)

gh repo clone "$TAP" "$work/tap" -- -q
cask=$work/tap/Casks/real.rb
sed -i '' -E "s/^  version \".*\"/  version \"$VERSION\"/; s/^  sha256 \".*\"/  sha256 \"$sha\"/" "$cask"
grep -q "^  version \"$VERSION\"" "$cask" && grep -q "^  sha256 \"$sha\"" "$cask" \
  || { print -u2 "update-cask: could not set version and sha256 in Casks/real.rb"; exit 1 }
if git -C "$work/tap" diff --quiet; then
  print "The cask is already at $VERSION"
  exit 0
fi
git -C "$work/tap" -c user.email="$EMAIL" -c user.name="$NAME" commit -q -am "real $VERSION"
git -C "$work/tap" push -q origin HEAD
print "The cask now installs Real $VERSION (sha256 $sha)"
