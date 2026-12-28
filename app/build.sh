#!/bin/zsh
# Builds Orbit.app (APP.md "Bundle layout"): the Swift shell plus the bundled Node runtime, server, web UI and ctx,
# signed with a stable identity (APP.md "Signing"). Plain swiftc, no Xcode project.
#
#   ./build.sh            build app/build/Orbit.app
#   ./build.sh install    build, then replace /Applications/Orbit.app (quits a running Orbit first)
#   ./build.sh dmg        build, then package app/build/Real.dmg: the app and an Applications link to drag it onto
#                         (release.sh publishes it; the first run installs dmgbuild into app/build/.dmgbuild)
#
# Needs: node v22 on PATH, server/ (npm install done once), web/dist (npm run build in web/), and
# ~/work/projects/contexts/ctx (or ORBIT_CTX_SRC=<dir with ctx.py>).
set -euo pipefail

APP_DIR=${0:A:h}
ROOT=${APP_DIR:h}
BUILD=$APP_DIR/build
APP=$BUILD/Real.app
STAGE=$BUILD/Real.app.partial          # built here, moved into place only when everything succeeded
RES=$STAGE/Contents/Resources
CTX_SRC=${ORBIT_CTX_SRC:-$HOME/work/projects/contexts/ctx}
MIN_MACOS=13.3
BUNDLE_ID=local.orbit.app

SIGN_DIR=$HOME/.config/orbit/signing
KEYCHAIN=$SIGN_DIR/orbit-signing.keychain-db
KEYCHAIN_PASSWORD_FILE=$SIGN_DIR/keychain-password
IDENTITY="Orbit Local Signing"
# A "Developer ID Application" identity in the same keychain (the owner's Mac): the app is signed with it for
# Gatekeeper and notarization (APP.md "Signing"). Without one, the local identity above, as before.
DEVELOPER_ID=$(security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null \
  | awk -F'"' '/"Developer ID Application: /{ print $2; exit }')
OPENSSL=/usr/bin/openssl                # LibreSSL: its PKCS#12 files import with `security`
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
DMG=$BUILD/Real.dmg
DMGBUILD_VERSION=1.6.5

step() { print -P "%F{cyan}==>%f $*" }
warn() { print -u2 -P "%F{yellow}warning:%f $*" }
die()  { print -u2 -P "%F{red}error:%f $*"; exit 1 }

# ---------------------------------------------------------------------------------------------- inputs

check_inputs() {
  NODE=$(command -v node) || die "node is not on PATH (Node 22 is bundled into the app)"
  NODE=${NODE:A}                        # resolve symlinks: copy the real binary
  local version=$("$NODE" -v)
  [[ $version == v22.* ]] || die "node $version at $NODE: the app bundles Node 22 (node-pty is built for its ABI)"
  local foreign=$(otool -L "$NODE" | tail -n +2 | awk '{print $1}' | grep -vE '^(/usr/lib/|/System/Library/)' || true)
  [[ -z $foreign ]] || die "$NODE links libraries outside macOS, so it cannot be copied into the app:\n$foreign\nUse an official Node 22 build (nodejs.org tarball), not Homebrew's."
  [[ -f $ROOT/web/dist/index.html ]] || die "web/dist is missing: run 'npm run build' in $ROOT/web"
  [[ -f $ROOT/server/index.js && -f $ROOT/server/package-lock.json ]] || die "server/ is incomplete"
  [[ -d $ROOT/server/node_modules ]] || die "server/node_modules is missing: run 'npm install' in $ROOT/server"
  [[ -f $CTX_SRC/ctx.py && -f $CTX_SRC/chrome_snss.py ]] || die "ctx not found in $CTX_SRC (set ORBIT_CTX_SRC)"
  VERSION=$("$NODE" -p "require('$ROOT/server/package.json').version")
  step "Real $VERSION · node $version · $(swiftc --version 2>&1 | head -1 | sed 's/.*Apple Swift version \([0-9.]*\).*/Swift \1/')"
}

# ---------------------------------------------------------------------------------------------- build

compile() {
  step "Compiling the Swift shell"
  mkdir -p "$STAGE/Contents/MacOS" "$RES"
  # Swift 5 mode with complete concurrency checking (Swift 6 mode would reject Desktops.swift's SkyLight globals).
  swiftc -O -swift-version 5 -strict-concurrency=complete -parse-as-library \
    -target arm64-apple-macosx$MIN_MACOS \
    -o "$STAGE/Contents/MacOS/Real" \
    "$APP_DIR"/Sources/*.swift
}

# The Dock's side of Settings → App Icon (DockTile/RealDockTile.swift).
stage_dock_tile() {
  step "Compiling the Dock tile plugin"
  local plugin=$STAGE/Contents/PlugIns/RealDockTile.docktileplugin
  mkdir -p "$plugin/Contents/MacOS"
  swiftc -O -swift-version 5 -parse-as-library -emit-library -module-name RealDockTile \
    -target arm64-apple-macosx$MIN_MACOS -o "$plugin/Contents/MacOS/RealDockTile" "$APP_DIR/DockTile/RealDockTile.swift"
  cat > "$plugin/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Real</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID.docktile</string>
  <key>CFBundleExecutable</key><string>RealDockTile</string>
  <key>CFBundlePackageType</key><string>BNDL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>NSPrincipalClass</key><string>RealDockTile</string>
</dict></plist>
PLIST
  plutil -lint -s "$plugin/Contents/Info.plist"
}

stage_node() {
  step "Bundling node ($NODE)"
  cp -p "$NODE" "$RES/node"             # keeps its own Developer ID signature and entitlements
}

stage_server() {
  step "Bundling the server"
  rsync -a --exclude node_modules --exclude test --exclude .sandbox --exclude .DS_Store \
    "$ROOT/server/" "$RES/server/"
  # Production dependencies from the lockfile; offline, copy the ones already installed instead.
  if ! (cd "$RES/server" && PATH="${NODE:h}:$PATH" npm ci --omit=dev --prefer-offline --no-audit --no-fund \
          --loglevel=error >/dev/null 2>"$BUILD/npm.log"); then
    warn "npm ci failed (see $BUILD/npm.log); copying server/node_modules instead"
    rm -rf "$RES/server/node_modules"
    rsync -a "$ROOT/server/node_modules/" "$RES/server/node_modules/"
  fi
  local pty=$RES/server/node_modules/node-pty
  rm -rf "$pty"/prebuilds/win32-*(N) "$pty"/prebuilds/darwin-x64   # 58 MB of other platforms
  chmod +x "$pty"/prebuilds/darwin-arm64/spawn-helper
  # node-pty must load in the bundled node and spawn a PTY (spawn-helper executable, ABI matches).
  local out=$("$RES/node" -e "
    const pty = require('$pty');
    const p = pty.spawn('/bin/echo', ['pty-ok'], {});
    let s = ''; p.onData(d => s += d); p.onExit(() => { console.log(s.trim()); process.exit(0); });
    setTimeout(() => { console.log('timeout'); process.exit(1); }, 5000);" 2>&1 || true)
  [[ $out == *pty-ok* ]] || die "node-pty does not work with the bundled node: $out"
}

stage_web() {
  step "Bundling the web UI"
  rsync -a --delete "$ROOT/web/dist/" "$RES/web/"
}

stage_ctx() {
  step "Bundling ctx ($CTX_SRC)"
  mkdir -p "$RES/ctx"
  cp "$CTX_SRC/ctx.py" "$CTX_SRC/chrome_snss.py" "$RES/ctx/"
  cat > "$RES/ctx/ctx" <<'SH'
#!/bin/sh
# ctx, bundled with Orbit.app. Runs with the system Python (Command Line Tools) when it is installed, else with
# python3 from PATH. xcode-select is checked first because a bare /usr/bin/python3 shows an install dialog.
dir=$(cd "$(dirname "$0")" && pwd)
if /usr/bin/xcode-select -p >/dev/null 2>&1 && /usr/bin/python3 -c '' >/dev/null 2>&1; then
  exec /usr/bin/python3 "$dir/ctx.py" "$@"
fi
exec python3 "$dir/ctx.py" "$@"
SH
  chmod +x "$RES/ctx/ctx" "$RES/ctx/ctx.py"
}

# The app icon, with the standard macOS margin. Optional: skipped if a tool fails.
stage_icon() {
  # app/Resources/AppIcon.png (1024 px) and, for 16 and 32 px, small/icon-16.png and icon-32.png, drawn for their size
  # so the R stays readable; all made by tools/make-icon.mjs from AppIcon.svg.
  local png=$ROOT/app/Resources/AppIcon.png small=$ROOT/app/Resources/small
  [[ -f $png && -f $small/icon-16.png && -f $small/icon-32.png ]] || { warn "no app icon ($png)"; return 0; }
  local tmp=$(mktemp -d)
  mkdir -p "$tmp/Real.iconset"
  local size
  for size in 128 256 512; do
    sips -z $size $size "$png" --out "$tmp/Real.iconset/icon_${size}x${size}.png" >/dev/null
    sips -z $((size * 2)) $((size * 2)) "$png" --out "$tmp/Real.iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
  cp "$small/icon-16.png" "$tmp/Real.iconset/icon_16x16.png"
  cp "$small/icon-32.png" "$tmp/Real.iconset/icon_16x16@2x.png"
  cp "$small/icon-32.png" "$tmp/Real.iconset/icon_32x32.png"
  sips -z 64 64 "$png" --out "$tmp/Real.iconset/icon_32x32@2x.png" >/dev/null
  iconutil -c icns "$tmp/Real.iconset" -o "$RES/Real.icns" && ICON=Real
  rm -rf "$tmp"
  [[ -n ${ICON:-} ]] || warn "no app icon (iconutil failed)"
}

write_info_plist() {
  local icon_entry=""
  [[ -n ${ICON:-} ]] && icon_entry="<key>CFBundleIconFile</key><string>$ICON</string>"
  cat > "$STAGE/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Real</string>
  <key>CFBundleDisplayName</key><string>Real</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>Real chat handoff</string>
    <key>CFBundleURLSchemes</key><array><string>realhandoff</string></array>
    <key>CFBundleTypeRole</key><string>Viewer</string>
  </dict></array>
  <key>CFBundleExecutable</key><string>Real</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$(date +%Y%m%d.%H%M)</string>
  <key>OrbitVersion</key><string>$VERSION</string>
  $icon_entry
  <key>NSDockTilePlugIn</key><string>RealDockTile.docktileplugin</string>
  <key>LSMinimumSystemVersion</key><string>$MIN_MACOS</string>
  <key>LSUIElement</key><false/>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticTermination</key><false/>
  <key>NSSupportsSuddenTermination</key><false/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSAppleEventsUsageDescription</key>
  <string>Real saves and restores your Spaces' Chrome tabs and VS Code windows by asking those apps over AppleScript.</string>
  <key>NSMicrophoneUsageDescription</key>
  <string>Real records voice notes for your Journal when you tap the microphone.</string>
</dict></plist>
PLIST
  plutil -lint -s "$STAGE/Contents/Info.plist"
}

# ---------------------------------------------------------------------------------------------- signing
#
# Ad-hoc signatures change on every build and macOS then forgets the Accessibility permission. So the app is signed
# with a self-signed "Orbit Local Signing" certificate kept in its own keychain; the designated requirement then
# names that certificate instead of the build's hash. The keychain and its random password (0600 file) live in
# ~/.config/orbit/signing. The login keychain and trust settings are never touched.

ensure_signing_identity() {
  mkdir -p "$SIGN_DIR" && chmod 700 "$SIGN_DIR"
  if [[ ! -f $KEYCHAIN ]]; then
    step "Creating the signing keychain $KEYCHAIN (first build only)"
    (umask 077 && "$OPENSSL" rand -hex 24 > "$KEYCHAIN_PASSWORD_FILE")
    security create-keychain -p "$(<"$KEYCHAIN_PASSWORD_FILE")" "$KEYCHAIN"
    security set-keychain-settings "$KEYCHAIN"          # never auto-lock
  fi
  [[ -f $KEYCHAIN_PASSWORD_FILE ]] || { warn "missing $KEYCHAIN_PASSWORD_FILE (delete $SIGN_DIR to start over)"; return 1 }
  security unlock-keychain -p "$(<"$KEYCHAIN_PASSWORD_FILE")" "$KEYCHAIN" || return 1
  security find-certificate -c "$IDENTITY" "$KEYCHAIN" >/dev/null 2>&1 && return 0

  step "Creating the code-signing certificate \"$IDENTITY\""
  local tmp=$(mktemp -d)
  {
    cat > "$tmp/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $IDENTITY
[ext]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
CNF
    local p12_password=$("$OPENSSL" rand -hex 16)
    "$OPENSSL" req -x509 -newkey rsa:2048 -nodes -days 7300 -config "$tmp/cert.cnf" \
        -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null \
      && "$OPENSSL" pkcs12 -export -inkey "$tmp/key.pem" -in "$tmp/cert.pem" -name "$IDENTITY" \
        -out "$tmp/identity.p12" -passout "pass:$p12_password" \
      && security import "$tmp/identity.p12" -k "$KEYCHAIN" -P "$p12_password" -T /usr/bin/codesign >/dev/null \
      && security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$(<"$KEYCHAIN_PASSWORD_FILE")" \
        "$KEYCHAIN" >/dev/null    # lets codesign use the key without a password dialog
  } always {
    rm -rf "$tmp"
  }
}

# codesign finds identities only in keychains on the user's search list (--keychain alone is not enough). The
# signing keychain is added for the one codesign call and removed right after, even when it fails.
with_signing_keychain() {
  local -a list
  list=("${(@f)$(security list-keychains -d user | sed -e 's/^[[:space:]]*"//' -e 's/"$//')}")
  security list-keychains -d user -s "${list[@]}" "$KEYCHAIN"
  {
    "$@"
  } always {
    list=("${(@f)$(security list-keychains -d user | sed -e 's/^[[:space:]]*"//' -e 's/"$//')}")
    security list-keychains -d user -s "${(@)list:#$KEYCHAIN}"
  }
}

# Developer ID: inside out, each piece of code with the hardened runtime, as notarization asks. A secure timestamp
# (Apple's server, so the network) only for the image that gets notarized; test builds work offline.
# node-pty's addon and helper first, then node with the entitlements V8 needs (its own signature also allows
# debugging, which notarization refuses), then the app with the microphone (Journal voice notes) and Apple Events
# (ctx asks Chrome and VS Code for their windows).
sign_developer_id() {
  local ts=--timestamp=none
  [[ $MODE == dmg ]] && ts=--timestamp
  local -a opts=(--force --options runtime $ts --keychain "$KEYCHAIN" -s "$DEVELOPER_ID")
  local f
  for f in ${(f)"$(find "$RES" -type f \( -name '*.node' -o -name '*.dylib' -o -perm -u+x \) ! -path "$RES/node")"}; do
    [[ $(file -b "$f") == Mach-O* ]] || continue
    codesign "${opts[@]}" "$f" || return 1
  done
  codesign "${opts[@]}" --entitlements "$APP_DIR/node.entitlements" "$RES/node" || return 1
  codesign "${opts[@]}" "$STAGE/Contents/PlugIns/RealDockTile.docktileplugin" || return 1
  codesign "${opts[@]}" --entitlements "$APP_DIR/Real.entitlements" "$STAGE"
}

sign() {
  if [[ -n $DEVELOPER_ID ]]; then
    ensure_signing_identity && with_signing_keychain sign_developer_id 2>"$BUILD/codesign.log" \
      || die "signing with \"$DEVELOPER_ID\" failed: $(tail -1 "$BUILD/codesign.log" 2>/dev/null)"
    SIGNATURE=$DEVELOPER_ID
  elif ensure_signing_identity && with_signing_keychain \
       codesign --force --deep --timestamp=none --keychain "$KEYCHAIN" -s "$IDENTITY" "$STAGE" 2>"$BUILD/codesign.log"; then
    SIGNATURE="$IDENTITY"
  else
    warn "signing with \"$IDENTITY\" failed ($(tail -1 "$BUILD/codesign.log" 2>/dev/null)); signing ad-hoc." \
         "macOS will ask for Accessibility again after each build."
    codesign --force --deep -s - "$STAGE"
    SIGNATURE=ad-hoc
  fi
  codesign --verify --strict --deep "$STAGE" || die "the signature does not verify"
  local requirement=$(codesign -d -r- "$STAGE" 2>&1 | sed -n 's/^designated => //p')
  step "Signed ($SIGNATURE): designated requirement: $requirement"
  if [[ $SIGNATURE != ad-hoc && $requirement == *cdhash* ]]; then
    die "the designated requirement depends on the build hash"
  fi
}

# ---------------------------------------------------------------------------------------------- install

install_app() {
  local dest=/Applications/Real.app
  # Quit the installed copy, including one from before the rename (Orbit.app). Only /Applications: test runs of a
  # build/ copy (self-test, another checkout) are not the app being replaced.
  local pattern="^/Applications/(Real|Orbit)\.app/Contents/MacOS/(Real|Orbit)"
  if pgrep -qf "$pattern"; then
    step "Quitting the running app"
    osascript -e 'quit app id "local.orbit.app"' >/dev/null 2>&1 || true
    local i
    for i in {1..50}; do pgrep -qf "$pattern" || break; sleep 0.2; done
    pgrep -qf "$pattern" && die "Real is still running; quit it and run again"
  fi
  step "Installing $dest"
  rm -rf "$dest"
  ditto "$APP" "$dest"
  "$LSREGISTER" -f "$dest"
  if [[ -d /Applications/Orbit.app ]]; then
    # The same app under its old name (same bundle id): remove it so Launch Services and Spotlight show only Real.
    "$LSREGISTER" -u /Applications/Orbit.app 2>/dev/null || true
    rm -rf /Applications/Orbit.app
    step "Removed the old /Applications/Orbit.app"
  fi
  step "Installed. Start it with: open -a Real"
}

# ---------------------------------------------------------------------------------------------- dmg
#
# The usual Mac installer: a disk image whose window shows Real.app, an arrow and a link to /Applications. dmgbuild
# writes the window layout (.DS_Store) itself, without scripting Finder, so it also works headless.

package_dmg() {
  local venv=$BUILD/.dmgbuild
  if [[ ! -x $venv/bin/dmgbuild ]]; then
    step "Installing dmgbuild $DMGBUILD_VERSION into $venv (first time only)"
    rm -rf "$venv"
    /usr/bin/python3 -m venv "$venv" \
      && "$venv/bin/pip" install -q --disable-pip-version-check "dmgbuild==$DMGBUILD_VERSION" \
      || die "could not install dmgbuild (it needs the network once)"
  fi
  step "Packaging $DMG"
  rm -f "$DMG"
  "$venv/bin/dmgbuild" -s "$APP_DIR/dmg/settings.py" -D app="$APP" -D icon="$APP/Contents/Resources/Real.icns" \
      -D background="$APP_DIR/Resources/dmg-background.png" "Real" "$DMG" >"$BUILD/dmg.log" 2>&1 \
    || die "dmgbuild failed (see $BUILD/dmg.log)"
  hdiutil verify -quiet "$DMG" || die "$DMG does not verify"
  if [[ -n $DEVELOPER_ID ]]; then    # a signed image, so Gatekeeper can check it (and release.sh notarizes it)
    with_signing_keychain codesign --force --timestamp --keychain "$KEYCHAIN" -s "$DEVELOPER_ID" "$DMG" \
      || die "signing $DMG failed"
  fi
  step "Built $DMG ($(du -h "$DMG" | cut -f1))"
}

# ---------------------------------------------------------------------------------------------- main

main() {
  MODE=${1:-}
  check_inputs
  rm -rf "$STAGE"
  mkdir -p "$BUILD"
  compile
  stage_node
  stage_server
  stage_web
  stage_dock_tile
  stage_ctx
  stage_icon
  write_info_plist
  sign
  rm -rf "$APP"
  mv "$STAGE" "$APP"
  step "Built $APP ($(du -sh "$APP" | cut -f1))"
  [[ ${1:-} == install ]] && install_app
  [[ ${1:-} == dmg ]] && package_dmg
  return 0
}

main "$@"
