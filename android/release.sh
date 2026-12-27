#!/bin/bash
# The signed release of Real for Android: the .aab for Google Play and the same app as an .apk to install by hand.
#   ./release.sh init <application id>   once: makes the upload key and its settings in ~/.config/real/android
#   ./release.sh                         builds, checks the signature, says what the relay's ANDROID_APPS needs
# The key never enters the repository and its password is never printed. Back the folder up: Google Play accepts updates
# only with this key (a lost upload key can be replaced through Play Console, which takes days).
# The version is in gradle.properties; every upload to Google Play needs a higher real.versionCode.
set -euo pipefail
cd "$(dirname "$0")"
DIR="${REAL_ANDROID_DIR:-$HOME/.config/real/android}"
PROPS="$DIR/release.properties"
OUT="${REAL_ANDROID_OUT:-$DIR/builds}"

if [ "${1:-}" = init ]; then
  id="${2:?application id, e.g. com.example.real (it can never change after the first upload)}"
  [ -e "$DIR/upload.jks" ] && { echo "There is a key in $DIR already; nothing changed." >&2; exit 1; }
  umask 077
  mkdir -p "$DIR" && chmod 700 "$DIR"
  pass="$(openssl rand -hex 24)"
  STOREPASS="$pass" keytool -genkeypair -keystore "$DIR/upload.jks" -storetype PKCS12 -storepass:env STOREPASS -alias upload \
    -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Real for Android" 2>/dev/null
  printf 'real.applicationId=%s\nreal.keystore=%s\nreal.keystorePassword=%s\nreal.keyAlias=upload\nreal.keyPassword=%s\n' \
    "$id" "$DIR/upload.jks" "$pass" "$pass" > "$PROPS"
  chmod 600 "$DIR/upload.jks" "$PROPS"
  echo "Made $DIR/upload.jks and release.properties. Keep a copy of the folder in a safe place."
  exit 0
fi

[ -e "$PROPS" ] || { echo "No $PROPS: run ./release.sh init <application id> first." >&2; exit 1; }
prop() { sed -n "s/^$2=//p" "$1"; }
sdk="${ANDROID_HOME:-$(prop local.properties sdk.dir 2>/dev/null || true)}"
[ -n "$sdk" ] || sdk="$HOME/Library/Android/sdk"
export ANDROID_HOME="$sdk" REAL_ANDROID_RELEASE="$PROPS"
id="$(prop "$PROPS" real.applicationId)"
version="$(prop gradle.properties real.versionName)" code="$(prop gradle.properties real.versionCode)"

./gradlew -q lintRelease bundleRelease assembleRelease
mkdir -p "$OUT"
name="Real-Android-$version-$code"
cp app/build/outputs/bundle/release/app-release.aab "$OUT/$name.aab"
cp app/build/outputs/apk/release/app-release.apk "$OUT/$name.apk"

apksigner="$(ls -d "$sdk"/build-tools/*/apksigner | sort -V | tail -1)"
sha="$("$apksigner" verify --print-certs "$OUT/$name.apk" | sed -n 's/^.*certificate SHA-256 digest: //p' | head -1)"
want="$(STOREPASS="$(prop "$PROPS" real.keystorePassword)" keytool -list -v -keystore "$(prop "$PROPS" real.keystore)" -storepass:env STOREPASS -alias upload | sed -n 's/^.*SHA256: //p' | head -1)"
colons="$(echo "$sha" | tr a-f A-F | sed 's/../&:/g; s/:$//')"
[ "$colons" = "$want" ] || { echo "The .apk is not signed with the upload key." >&2; exit 1; }
if unzip -l "$OUT/$name.aab" | grep -q '\.so$'; then echo "The .aab has native code: check its 16 KB pages." >&2; exit 1; fi

echo "$OUT/$name.aab   for Google Play"
echo "$OUT/$name.apk   to install by hand"
echo
echo "$id $version ($code), signed with the upload key. The relay names the app (no address bar, links open in it) with:"
echo "  ANDROID_APPS = $id=$colons"
echo "plus one entry for each of the app signing keys in Play Console → Test and release → App integrity."
