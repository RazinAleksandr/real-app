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
  separated; `android/README.md`), so Chrome drops its address bar there and the pairing link opens in the app.
  Without the secret the list is empty and the app shows Chrome's address bar.
- **The iPhone needs one extra step.** A Home Screen web app does not share storage with Safari. The relay build's
  manifest has no `start_url`, so the app starts from the address it was added from. That address carries the offer
  (`?pair=…`), and the app pairs by itself on its first start.

**Trust note.** The relay also serves the web app's code. Whoever controls the relay's Cloudflare account could serve
different code, which is true of any hosted web app. Self-host the relay if that matters to you.

## Files

- `src/worker.js` is the Worker plus one Durable Object per Mac. It uses WebSocket hibernation, so an idle connection
  costs nothing, and `ping` gets `pong` without waking the object.
- `wrangler.jsonc` holds the config: static assets from `./public` and the Durable Object.
- `build.mjs` builds the phone web app (`web` in `relay` mode) into `./public`.
- `../server/test/dev-relay.mjs` is the same protocol on Node, for tests. Keep the two in step.

Real uses `https://real-relay.real-agents.workers.dev` unless told otherwise.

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

## Test

```sh
cd server && node test/noise.mjs                                # handshake vs the cacophony vectors, tampering
cd server && node test/relay.mjs                                # Mac ↔ local relay ↔ phone client, end to end
cd web && npm run relay-smoke                                   # the phone web app in an emulated iPhone
cd relay && npx wrangler dev --port 47831 --local               # the real Worker locally, then:
cd server && RELAY_TEST_URL=http://127.0.0.1:47831 RELAY_TEST_PORT=47808 node test/relay.mjs
```
