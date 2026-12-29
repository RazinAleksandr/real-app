# Real for Android

Your Mac's or server's Real on an Android phone: the Spaces and projects, every chat with its transcript and its
terminal, answers with one tap. A native app in Kotlin and Jetpack Compose, with the iPhone app's structure, words and
colours and Android's own behaviour (Back, edge to edge, TalkBack, the system's font size). Android 8 or later.

It talks to your computer through the relay, end to end encrypted: the relay sees only ciphertext. Notifications
need Google Play services on the phone (Web Push, sealed by the computer for this phone; no Firebase and no Google
library); everything else works without them.

What it has and what the iPhone app has is one list, [docs/phone-parity.json](../docs/phone-parity.json);
`node scripts/phone-parity.mjs` checks it.

At the end of a Space, **Closed to other Spaces** is the switch of the computer's Space Settings (`PATCH
/api/spaces/:id`): chats of other Spaces do not see this one. A computer without it (an older Real) shows none.

## How it is made

| Part | What |
|---|---|
| `core/` | the phone's logic without Android, the same as `ios/RealKit`: the encrypted relay session, the API, the order of the lists, the permission to send, the transcript, Markdown. Runs and is tested on a computer |
| `app/` | the screens. `AppModel.kt` is the state (paired computers, chats, the demo), `MainActivity.kt` the tabs and their stacks, then one file per screen |
| `app/…/Icons.kt`, `app/src/main/assets/demo.json` | written by `scripts/generate.mjs` from the web app's icons and the iPhone app's fixtures: change them there |
| `assets/licenses` | the licences About Real shows: a new library adds its own |
| `app/src/debug/assets`, `core/src/test/resources/map-layout.json` | also from `generate.mjs`: larger teams for screenshots of debug builds (`--es teams fleet` or `many`), and the web's Map layout that `MapTest` compares with |

- **Libraries**: Compose, Navigation 3 and CameraX from AndroidX; kotlinx coroutines and serialization; OkHttp (the
  WebSocket); Bouncy Castle (X25519 and ChaCha20-Poly1305, which Android 8 lacks); ZXing (the QR code); ConnectBot's
  [termlib](https://github.com/connectbot/termlib) with libvterm (the terminal). All Apache-2.0 or MIT.
- **Pairing** is a key and a token, encrypted with a key in the Android Keystore; they are in no backup. A pairing link
  (`https://<relay>/#pair=…`) opens in the app once the relay names it (below) and always asks first.
- **The web version** of this app (1.0.0, a page in Chrome) kept its pairing in Chrome, where no other app can read it:
  the first start after the update says so and opens the scanner. Remove the old phone in the computer's Remote panel.

## Build

Needs JDK 17 or later and the Android SDK (Gradle downloads platform 37.1 when the licences are accepted). Android Studio has both, and so
do the command-line tools.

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
| `real.relayHost` | `real-relay.real-agents.workers.dev` | the relay whose pairing links open in the app |
| `real.versionName`, `real.versionCode` | see the file | the version on Google Play; a new code for every upload |
| `real.keystore`, `real.keystorePassword`, `real.keyAlias`, `real.keyPassword` | none | the key a release build is signed with (Google Play's upload key) |

## The relay names the app

Android opens the pairing link in the app only when the relay lists the app and the SHA-256 of the key it is signed
with in `https://<relay>/.well-known/assetlinks.json`. The relay reads them from its `ANDROID_APPS` secret:
`<application id>=<SHA-256>`, comma-separated, one entry per key (Google Play's app signing keys from Play Console →
Test and release → App integrity, the upload key, and a debug key from `./gradlew signingReport` for builds from source).

```sh
cd relay
npx wrangler secret put ANDROID_APPS     # e.g. com.example.real=14:6D:…:5B,com.example.real=AA:1F:…:09
```

Without it the link opens in the browser; **Scan QR Code** and **Paste Link** in the app work the same.

## A release

```sh
cd android
./release.sh init com.example.real   # once: the upload key and its settings, in ~/.config/real/android
./release.sh                         # tests, lint, then the signed .aab and .apk, in ~/.config/real/android/builds
```

- **The key stays outside the repository** (`REAL_ANDROID_DIR` for another folder), readable only by you. Keep a copy
  of the folder in a safe place. The application id can never change after the first upload.
- **The version** is `real.versionName` in `gradle.properties`; `real.versionCode` goes up by one for every upload.
- The script checks the signature and that the native libraries load with 16 KB memory pages, which Google Play asks
  for, and prints the `ANDROID_APPS` entry for its key. Google Play signs the app again with its own keys: add an entry
  for each.
- The `.apk` installs by hand (`adb install`, or open it on the phone). It is signed with the upload key, so it cannot
  be updated by the one from Google Play: uninstall it first.
- What Google Play asks for (texts, forms, pictures, steps): [play/README.md](play/README.md).

## Checks

```sh
cd android
./gradlew :core:test assembleDebug lint       # the protocol runs on the vectors the server and the iPhone app use
node scripts/e2e.mjs                          # pairs with a scratch server through a local relay: lists, chat, terminal
node scripts/e2e.mjs --serve                  # a computer for the app in an emulator: it prints a pairing link. Its stand-in claude
                                              # starts, resumes and branches chats, and asks to trust a folder;
                                              # "Ask me" in a chat: it waits for an answer 4 s later (a notification)
node ../scripts/phone-parity.mjs              # the list of screens and actions
node play/check.mjs                           # the Google Play texts
```

Debug builds open a screen of the demo for screenshots:
`adb shell am start -n local.real.phone/.MainActivity --ez demo true --es open a1 --es mode chat --es theme DARK`.
`--ez deadpush true` makes the push service forget this phone, and the app must get a new address by itself.
The Map: `--es tab MAP --es teams many`; `--ez reader true` shows it as TalkBack gets it.
Settings: `--es page Settings` (or `Computers`, `Ai`, `About`); the demo with three computers: `--ez computers true`;
what comes by itself: `--es tour tour` (or `map`, `list`), else the demo of these commands shows none of it.
