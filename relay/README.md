# Real relay

Lets the phone reach Real on your Mac from any network, with no Tailscale, no port forwarding and no account.
You scan one QR code, and you are done.

```
phone (web app from the relay) ──wss──▶ relay (Cloudflare Worker) ◀──wss── Real on the Mac (outbound)
              └──────────── Noise NK, end-to-end encrypted ────────────┘
```

- **The Mac connects out.** Real on the Mac (`server/lib/relay.js`) keeps one outbound WebSocket to the relay, so no
  ports are opened. Each phone that connects gets its own session.
- **Encryption is end to end.** The phone and the Mac run a Noise NK handshake (`Noise_NK_25519_ChaChaPoly_SHA256`,
  `server/lib/noise.js`) against the Mac's static key from the QR code. Every frame after that is ChaCha20-Poly1305
  with a counter. The relay sees IP addresses, timing, sizes and opaque bytes. It cannot read or change traffic, and
  it cannot pose as the Mac.
- **Pairing uses a one-time secret.** The QR link is `https://<relay>/#pair=v1.<hostId>.<Mac key>.<secret>`. The
  part after `#` never reaches the server. The secret works once, within 10 minutes. It buys the phone its own device
  token. Real keeps only the token's hash, and **Remove** in the Remote panel cuts that phone off.
- **The Mac's slot is protected.** The Mac's id is the SHA-256 of a secret only the Mac holds. The Worker refuses a
  host connection without that secret, so nobody else can take over a Mac's slot.
- **Android opens it in Real for Android.** The app (`android/`) is this web app in Chrome, full screen. The Worker
  answers `/.well-known/assetlinks.json` from its `ANDROID_APPS` secret (`<app id>=<SHA-256 of its key>`, comma
  separated, one entry per key: Google Play has three for a new app; `android/README.md`), so Chrome drops its address bar there and the pairing link opens in the app.
  Without the secret the list is empty and the app shows Chrome's address bar.
- **The page opens without a network.** The build adds `src/offline-sw.js` to the service worker: it keeps the page's
  own files and nothing of the user's.
- **The iPhone needs one extra step.** A Home Screen web app does not share storage with Safari. The relay build's
  manifest has no `start_url`, so the app starts from the address it was added from. That address carries the offer
  (`?pair=…`), and the app pairs by itself on its first start.

- **Notifications to the Real iPhone app go through it too, sealed.** The Mac posts `POST /relay/push?id=<hostId>`
  with its host secret. The body holds the phone's APNs token, the app id and `e`: the notification sealed with a key
  only that phone and the Mac have. The relay signs with the APNs key it holds and sends Apple the alert "A chat is
  waiting for you" plus `e`; the app's Notification Service Extension opens `e` on the phone. The relay and Apple never
  see a chat's name or text.

**Trust note.** The relay also serves the web app's code. Whoever controls the relay's Cloudflare account could serve
different code, which is true of any hosted web app. Self-host the relay if that matters to you.

## Files

- `src/worker.js` is the Worker plus one Durable Object per Mac. It uses WebSocket hibernation, so an idle connection
  costs nothing, and `ping` gets `pong` without waking the object.
- `src/apns.js` sends to Apple (APNs): the ES256 token from the `.p8` key, the generic alert, the answers. The local
  relay of the tests uses the same file.
- `wrangler.jsonc` holds the config: static assets from `./public` and the Durable Object.
- `build.mjs` builds the phone web app (`web` in `relay` mode) into `./public`.
- `../server/test/dev-relay.mjs` is the same protocol on Node, for tests. Keep the two in step.

Real uses `https://relay.real-agents.dev` unless told otherwise. It was `https://real-relay.real-agents.workers.dev`
before, an address that does not open in mainland China. Both lead to the same Worker and the same Durable Objects, so
a phone paired at the old one reaches a computer that connects through the new one. **The old address stays for good**:
paired phones keep the address of their QR code, and a browser keeps its pairing per address.

## Deploy (your own Cloudflare account; the free plan is enough)

```sh
cd relay
npm install
npx wrangler login        # once
npm run deploy            # builds the web app, deploys → https://real-relay.<your-subdomain>.workers.dev
```

On the first deploy, Wrangler may ask you to pick a `workers.dev` subdomain. To make Real use your relay, either set
`DEFAULT_RELAY_URL` in `server/lib/relay.js`, or point one Mac at it with `ORBIT_RELAY_URL` or
`{"url": "https://…"}` in `~/.config/orbit/relay.json`.

### iPhone notifications (APNs)

Without these secrets the relay answers `/relay/push` with 501 and the Mac sends no iPhone notifications (Web Push is
not affected). With an Apple Developer account that has the app:

1. In [Certificates, Identifiers & Profiles → Keys](https://developer.apple.com/account/resources/authkeys/list), make
   a key with **Apple Push Notifications service (APNs)** (Sandbox & Production). Download the `.p8` (only once) and
   note its **Key ID**. The **Team ID** is at the top right of the page (Membership).
2. Give them to the Worker as secrets, never in the repository:

   ```sh
   cd relay
   npx wrangler secret put APNS_KEY        # paste the whole .p8 file, BEGIN/END lines included
   npx wrangler secret put APNS_KEY_ID     # 10 characters
   npx wrangler secret put APNS_TEAM_ID    # 10 characters
   npx wrangler secret put APNS_TOPICS     # the app's bundle ids, comma-separated (App Store build, your Xcode build)
   ```

   Secrets apply at once; no deploy is needed for them, but the Worker must have `/relay/push` (deploy once after
   this change).
3. The app id needs the Push Notifications capability (Xcode's automatic signing adds it from `ios/Real.entitlements`),
   and the extension `<bundle id>.notify` its own app id.

A build from Xcode gets tokens from Apple's sandbox and says so to the Mac; a TestFlight or App Store build uses
production. The same key works for both.

## Test

```sh
cd server && node test/noise.mjs                                # handshake vs the cacophony vectors, tampering
cd server && node test/relay.mjs                                # Mac ↔ local relay ↔ phone client, end to end;
                                                                # iPhone notifications against a stand-in Apple
cd web && npm run relay-smoke                                   # the phone web app in an emulated iPhone
cd relay && npx wrangler dev --port 47831 --local               # the real Worker locally, then:
cd server && RELAY_TEST_URL=http://127.0.0.1:47831 RELAY_TEST_PORT=47808 node test/relay.mjs
```
