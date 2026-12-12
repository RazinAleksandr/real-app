# Security

Real runs a local server on your Mac that can type into your coding-agent sessions, and a relay that carries your
phone's traffic. A hole in either matters, so thank you for looking.

## Reporting a vulnerability

Report it privately through GitHub: **Security → Report a vulnerability** on this repository
([direct link](https://github.com/RazinAleksandr/real-app/security/advisories/new)). Please don't open a public issue
or discussion for it.

Say what an attacker can do, what they need for it (the same Mac, the same network, a paired phone, the relay), and
the steps or code to show it. You'll get an answer within a few days; a fix ships in a release, and the advisory is
published with it, crediting you unless you'd rather not be named.

## What is in scope

- The server (`server/`): the API on `127.0.0.1:47800`, pairing and tokens when Remote is on, the session and file
  endpoints.
- The relay (`relay/`) and its end-to-end encryption (`server/lib/noise*.js`, `web/src/relay.js`, `ios/RealKit`).
- The Mac app (`app/`): the native bridge between the page and the shell, updates and their signature check.
- Real for iPhone (`ios/`): pairing and what it keeps in the Keychain.

Claude Code and Codex themselves are out of scope: report those to Anthropic and OpenAI.

## Supported versions

Only the latest release gets fixes. Real updates itself, so most people are on it within a day of a release.

## How the pieces are protected

The server listens on `127.0.0.1` only unless you turn on Remote; then every device needs the token it got by
pairing. Use from anywhere (off by default) goes through the relay, which sees only ciphertext: the phone and the Mac
encrypt end to end with keys from the QR code (Noise NK). Updates are accepted only when signed with Real's Developer
ID. More in [docs/how-it-works.md](docs/how-it-works.md#privacy-and-network) and [APP.md](APP.md).
