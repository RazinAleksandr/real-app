#!/bin/zsh
# Builds Real for iPhone for the App Store and uploads it (TestFlight first).
#
#   ios/release.sh                 archive + an .ipa for App Store Connect (upload it with Xcode's Organizer or Transporter)
#   ios/release.sh --upload        archive + upload to App Store Connect
#   ios/release.sh --check         only the checks before a build (versions, signing settings)
#
# The version is MARKETING_VERSION in ios/Real.xcconfig. The build number is new for every upload: the UTC time,
# YYYYMMDD.HHMM, so it always grows. App Store submissions are built from a clean `main`; a TestFlight beta may come
# from `deploy` (REAL_IOS_ANY_BRANCH=1). The steps around it: .claude/skills/ios-release/SKILL.md.
#
# Signing, outside the repository:
#   ios/Local.xcconfig (ignored by git), or ~/.config/real/ios/Local.xcconfig, which is copied in:
#     DEVELOPMENT_TEAM = <team id>
#     PRODUCT_BUNDLE_IDENTIFIER = <the bundle id of the App Store Connect app>
#   The team's account signed in to Xcode (Settings → Accounts): xcodebuild signs with Apple's cloud signing and
#   uploads through it. An App Store Connect API key signs instead with REAL_IOS_SIGN_WITH_KEY=1, but only a key with
#   Admin access may use cloud signing; the App Manager key in ~/.config/real/asc (AuthKey_<id>.p8, key.env with
#   ASC_KEY_ID and ASC_ISSUER_ID) is for ios/AppStore/asc.mjs, which fills the App Store page.
# Builds go to ~/.config/real/ios-builds/<version>-<build>/, never into the repository.
set -euo pipefail

IOS=${0:A:h}
ROOT=${IOS:h}
ASC=${REAL_ASC_DIR:-$HOME/.config/real/asc}
OUT_ROOT=${REAL_IOS_BUILDS:-$HOME/.config/real/ios-builds}
UPLOAD=0 CHECK=0
for a in "$@"; do
  case $a in
    --upload) UPLOAD=1 ;;
    --check) CHECK=1 ;;
    *) print -u2 "usage: ios/release.sh [--upload | --check]"; exit 2 ;;
  esac
done

step() { print -P "%F{cyan}==>%f $*" }
die()  { print -u2 -P "%F{red}error:%f $*"; exit 1 }
setting() { awk -F' *= *' -v k="$1" '$1 == k { v = $2 } END { print v }' "$2" }

cd "$ROOT"
BRANCH=$(git branch --show-current)
[[ -z $(git status --porcelain -- . ':!ios/Local.xcconfig') ]] || die "the worktree has changes: build from a clean checkout"
if [[ $BRANCH != main && -z ${REAL_IOS_ANY_BRANCH:-} ]]; then
  die "App Store builds come from main (this is ${BRANCH:-a detached HEAD}); for a TestFlight beta from it: REAL_IOS_ANY_BRANCH=1"
fi

# signing settings
if [[ ! -f $IOS/Local.xcconfig && -f $HOME/.config/real/ios/Local.xcconfig ]]; then
  cp "$HOME/.config/real/ios/Local.xcconfig" "$IOS/Local.xcconfig"
fi
[[ -f $IOS/Local.xcconfig ]] || die "no ios/Local.xcconfig with DEVELOPMENT_TEAM and PRODUCT_BUNDLE_IDENTIFIER (see the top of this script)"
TEAM=$(setting DEVELOPMENT_TEAM "$IOS/Local.xcconfig")
BUNDLE=$(setting PRODUCT_BUNDLE_IDENTIFIER "$IOS/Local.xcconfig")
[[ -n $TEAM ]] || die "ios/Local.xcconfig has no DEVELOPMENT_TEAM"
[[ -n $BUNDLE && $BUNDLE != local.real.phone ]] || die "ios/Local.xcconfig needs the App Store Connect app's PRODUCT_BUNDLE_IDENTIFIER"

VERSION=$(setting MARKETING_VERSION "$IOS/Real.xcconfig")
[[ $VERSION =~ '^[0-9]+\.[0-9]+(\.[0-9]+)?$' ]] || die "MARKETING_VERSION in ios/Real.xcconfig is not a version: '$VERSION'"
BUILD=$(date -u +%Y%m%d.%H%M)
NOTES=$IOS/AppStore/metadata/en-US/release_notes.txt
[[ -s $NOTES ]] || die "ios/AppStore/metadata/en-US/release_notes.txt is empty: write What's New first"
node "$IOS/AppStore/check.mjs" >/dev/null || die "ios/AppStore/check.mjs fails: fix the listing texts first"

# signing: Xcode's signed-in account, or the API key when asked for (it needs Admin access for cloud signing)
AUTH=(-allowProvisioningUpdates)
if [[ -n ${REAL_IOS_SIGN_WITH_KEY:-} ]]; then
  [[ -f $ASC/key.env ]] || die "REAL_IOS_SIGN_WITH_KEY needs the App Store Connect API key in $ASC (see the top of this script)"
  source "$ASC/key.env"
  KEY=$ASC/AuthKey_${ASC_KEY_ID:-}.p8
  [[ -n ${ASC_KEY_ID:-} && -n ${ASC_ISSUER_ID:-} && -f $KEY ]] || die "$ASC/key.env needs ASC_KEY_ID and ASC_ISSUER_ID, next to AuthKey_<ASC_KEY_ID>.p8"
  AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
fi

step "Real for iPhone $VERSION ($BUILD) from ${BRANCH:-HEAD} $(git rev-parse --short HEAD)${AUTH[2]:+, API key $ASC_KEY_ID}"
(( CHECK )) && { step "checks passed"; exit 0 }

OUT=$OUT_ROOT/$VERSION-$BUILD
ARCHIVE=$OUT/Real.xcarchive
mkdir -p "$OUT"
step "xcodegen"
(cd "$IOS" && xcodegen -q)

step "archive (Release, generic iOS device)"
xcodebuild -project "$IOS/Real.xcodeproj" -scheme Real -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$ARCHIVE" CURRENT_PROJECT_VERSION="$BUILD" "${AUTH[@]}" -quiet archive

# what App Review checks first: the versions, the encryption answer, the privacy manifest
PLIST=$ARCHIVE/Products/Applications/Real.app/Info.plist
pb() { /usr/libexec/PlistBuddy -c "Print :$1" "$PLIST" }
[[ $(pb CFBundleShortVersionString) == $VERSION && $(pb CFBundleVersion) == $BUILD ]] || die "the archive has version $(pb CFBundleShortVersionString) ($(pb CFBundleVersion))"
[[ $(pb ITSAppUsesNonExemptEncryption) == false ]] || die "ITSAppUsesNonExemptEncryption is not false in the archive"
[[ $(pb CFBundleIdentifier) == $BUNDLE ]] || die "the archive's bundle id is $(pb CFBundleIdentifier), not $BUNDLE"
[[ -f $ARCHIVE/Products/Applications/Real.app/PrivacyInfo.xcprivacy ]] || die "PrivacyInfo.xcprivacy is not in the app"

# export (an .ipa) or upload straight to App Store Connect
OPTS=$OUT/ExportOptions.plist
cat > "$OPTS" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$( (( UPLOAD )) && print upload || print export )</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
EOF
step "$( (( UPLOAD )) && print 'upload to App Store Connect' || print 'export the .ipa' )"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT/export" -exportOptionsPlist "$OPTS" "${AUTH[@]}" -quiet

if (( UPLOAD )); then
  step "uploaded $VERSION ($BUILD). App Store Connect processes it (5–30 min), then TestFlight shows it."
else
  step "built $OUT/export/Real.ipa"
  print "  Upload it: open \"$ARCHIVE\" (Xcode Organizer) → Distribute App → App Store Connect → Upload,"
  print "  or drag the .ipa into the Transporter app."
fi
print "$VERSION $BUILD $(git rev-parse HEAD)" >> "$OUT_ROOT/builds.log"
