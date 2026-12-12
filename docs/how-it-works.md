# How Real works

The parts of Real, the agents it is checked with, what goes over the network, and common questions. Every screen
and shortcut is in [the guide](guide.md); the server API and data model are in [SPEC.md](../SPEC.md).

## The parts

```mermaid
flowchart LR
  subgraph mac [Your Mac]
    app["Real.app<br/>native window"] --> server["Local server<br/>127.0.0.1:47800"]
    server --> s1["claude --bg"]
    server --> s2["claude --bg"]
    server --> s3["codex"]
    term["Terminal or VS Code"] -.->|"claude attach"| s1
  end
  phone["Real for iPhone<br/>or the phone's browser"] -.->|"any network: relay, end-to-end encrypted<br/>or Wi-Fi / Tailscale"| server
```

- **App**: a native Swift window around the web UI, with the menu bar item, the <kbd>⌥</kbd> <kbd>Space</kbd>
  palette and a macOS desktop per Space ([APP.md](../APP.md)).
- **Server**: Node, on your Mac only. It reads the agents' own session lists and transcripts and attaches a terminal
  when you open a chat.
- **Sessions**: regular Claude Code background sessions and Codex sessions. Real starts, lists and attaches to them;
  it never runs its own agent loop, so every chat also opens without Real.

## Verified agents

An agent is listed once chats, the map, the phone and the terminal all work with it.

| Agent | Status |
|---|---|
| Claude Code | Verified |
| Codex | Verified: chats, the map and the terminal (not in VS Code yet) |
| Others | Not tested yet |

## Privacy and network

- Real has no account and no analytics. Your sessions talk to Anthropic and OpenAI exactly as Claude Code and Codex
  do on their own.
- The server listens on `127.0.0.1` only. When you turn on Remote, it also listens on your local network, and every
  device needs the token it gets by pairing. Remote is off by default.
- **Use from anywhere** (off by default) goes through the Real relay, a small Cloudflare Worker. The phone and the
  Mac encrypt end to end with keys from the QR code (Noise NK), so the relay sees only ciphertext. You can host your
  own: [relay/README.md](../relay/README.md).
- Real for iPhone has no account and collects no data (App Store label: Data Not Collected). It keeps its pairing in
  the Keychain and talks only to your Mac. Details: the [privacy policy](https://real-agents.dev/privacy/).
- Push notifications in a phone's browser go through that browser's push service, only after you turn them on.
  Real for iPhone's notifications go through the relay and Apple's push service, encrypted on the Mac for that
  iPhone: both see only "A chat is waiting for you", never a chat's name or text.
- AJournal notes stay in `~/.config/orbit/journal`. A note left on Auto is read once by Claude haiku on your default
  account to pick its place; `"classifyNotes": false` in `~/.config/orbit/config.json` turns that off.

## FAQ

**Does Real replace my coding agent?**\
No. Real runs on top of the Claude Code or Codex you have installed. Every chat stays a regular session you can
attach to without Real.

**Which account does it use?**\
Your own Claude and Codex logins. Each Space can use its own account for each agent, say one for work and one for
research, without signing out of the other. Usage lists every signed-in account with its limits.

**Why does Homebrew not update Real?**\
Real updates itself, so the cask says `auto_updates true` and `brew upgrade` skips it unless you pass `--greedy`.

**Is Real free?**\
Yes. Real is free and open source under the [MIT license](../LICENSE).

**Is Real made by Anthropic or OpenAI?**\
No. Real is an independent open-source app. Claude and Claude Code are trademarks of Anthropic; Codex and ChatGPT
are trademarks of OpenAI.
