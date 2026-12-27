# Real for Android

The phone web app that the Real relay serves (`relay/`, `web/` in relay mode), opened full screen in the phone's
Chrome as a Trusted Web Activity. It is the same page a phone's browser gets from the pairing QR code: your Mac's
Spaces, chats (Chat and Terminal, the key row, "/", files and Notes in a message), Map, AJournal, Go to Chat, New
chat, Space and project, and notifications. End to end encrypted like the iPhone app: the relay sees only ciphertext.
Android 8 or later, with Chrome (or another browser that can host a Trusted Web Activity); without one it opens as a
Chrome Custom Tab.

The app has no code of its own: `app/src/main/AndroidManifest.xml` tells
[androidbrowserhelper](https://github.com/GoogleChrome/android-browser-helper) which address to open, with which
colours, icon and splash, and which links are its own. So it needs nothing kept in step with the iPhone app or the
web app: a change to the phone page reaches Android with the next relay deploy.

- **Pair**: on the Mac, **+** under the Spaces → **Connect iPhone…**; then **Scan QR Code** or **Paste Link** in the app,
  or the phone's camera app. The link opens in Real for Android (once the relay's `assetlinks.json` names the app,
  below) or in Chrome, which keeps the same storage as the app, so the app is paired either way. It
  works with the app closed, open or in the background; a link of another computer asks before it replaces the pairing.
- **Without a computer**: **Try the Demo** on the first screen.
- **Before the first message** it asks *Send to AI Services?*, as the iPhone app does (`web/src/consent.js`).
- **Back** (the gesture or the button) goes back a screen or closes a sheet, as Back on the screen does
  (`web/src/back.js`); on Home it leaves Real. It never discards typed text.
- **Notifications**: Home → This device → Notifications → **Turn on** (Android 13 and later ask once). They are Web
  Push, encrypted for this phone's Chrome, and show as Real's own notifications; a tap opens the chat.
- **Without a network** the page opens from the phone and says so.
- **Remove** in the Mac's Remote panel cuts the phone off, as for any paired phone.

Compared with Real for iPhone it lacks: several machines at once, notes written while the Mac is offline, swipe to pin
or archive (touch and hold a chat instead), and a native terminal (xterm.js, as in the browser).

## Build

Needs JDK 17 or later and the Android SDK with platform 37 (`platforms;android-37.0`). Android Studio has both, and so do
the command-line tools.

```sh
cd android
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties   # ignored by git
./gradlew assembleDebug                                      # app/build/outputs/apk/debug/app-debug.apk
adb install app/build/outputs/apk/debug/app-debug.apk        # or copy the .apk to the phone and open it
```

`local.properties` also takes your own settings (`gradle.properties` has the defaults):

| Key | Default | What |
|---|---|---|
| `real.applicationId` | `local.real.phone` | the app's id (the package name on Google Play) |
| `real.relayHost` | `real-relay.real-agents.workers.dev` | the relay whose phone web app it opens |
| `real.versionName`, `real.versionCode` | `1.0.0`, `1` | the version on Google Play; a new code for every upload |
| `real.keystore`, `real.keystorePassword`, `real.keyAlias`, `real.keyPassword` | none | the key a release build is signed with (Google Play's upload key) |

## The relay names the app

Chrome shows the page without its address bar, and Android opens the pairing link in the app, only when the relay
lists the app and the SHA-256 of the key it is signed with in `https://<relay>/.well-known/assetlinks.json`. The
relay reads them from its `ANDROID_APPS` secret: `<application id>=<SHA-256>`, comma-separated, one entry per key
(Google Play's app signing keys from Play Console → Test and release → App integrity, the upload key, and a debug key
from `./gradlew signingReport` for builds from source).

```sh
cd relay
npx wrangler secret put ANDROID_APPS     # e.g. com.example.real=14:6D:…:5B,com.example.real=AA:1F:…:09
```

Without it the app works the same, with Chrome's address bar on top, and the QR link opens in Chrome.

## A release

```sh
cd android
./release.sh init com.example.real   # once: the upload key and its settings, in ~/.config/real/android
./release.sh                         # lint, then the signed .aab and .apk, in ~/.config/real/android/builds
```

- **The key stays outside the repository** (`REAL_ANDROID_DIR` for another folder), readable only by you. Keep a copy
  of the folder in a safe place. The application id can never change after the first upload.
- **The version** is `real.versionName` in `gradle.properties`; `real.versionCode` goes up by one for every upload.
  The app opens the relay's page, so most changes need a relay deploy and no new version of the app.
- The script prints the `ANDROID_APPS` entry for its key. Google Play signs the app again with its own keys, and a new
  app has three: add an entry for each (Play Console → Test and release → App integrity).
- The `.apk` installs by hand (`adb install`, or open it on the phone). It is signed with the upload key, so it cannot
  be updated by the one from Google Play: uninstall it first.
- What Google Play asks for (texts, forms, pictures, steps): [play/README.md](play/README.md).

## Checks

```sh
cd android && ./gradlew assembleDebug lint
node android/play/check.mjs                     # the Google Play texts
cd web && npm run build && npm run smoke       # Android's Back on the phone page (an emulated Pixel 7)
cd web && npm run relay-smoke                  # on Android: pairing, permission to send, demo, offline, notifications, assetlinks.json
```
