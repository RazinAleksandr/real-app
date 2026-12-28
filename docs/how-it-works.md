# How Real works

The parts of Real, the agents it runs, what goes over the network, and common questions. Every screen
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
- **Sessions**: regular Claude Code background sessions, and sessions of the other agents in their own terminals. Real
  starts, lists and attaches to them; it never runs its own agent loop, so every chat also opens without Real.

## Agents

| Agent | Branch | Account per Space | Open in VS Code |
|---|---|---|---|
| Claude Code | Yes | Yes, also on another provider | Yes |
| Codex 0.172.0 or later | Yes | Yes | No |
| Google Antigravity | No | No, one Google account | No |
| Qwen Code | No | No, one setup | No |
| Kimi Code | No | No, one setup | No |
| OpenCode 2 | No | No, one setup | No |
| Orbit (new) | No | No, one setup | No |

## Privacy and network

- Real has no account and no analytics. Your sessions talk to each agent's own service (Anthropic for Claude Code,
  OpenAI for Codex, or the provider you set) exactly as the agent does on its own.
- **Send Feedback** is the one thing that goes to Real's author, and only when you press Send: your text, your email if
  you give one, and Real's version with your system. The author gets all of it, the team's group
  in Telegram gets it without the email. How long it is kept: the [privacy policy](https://real-agents.dev/privacy/#feedback).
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
No. Real runs on top of the agents you have installed. Every chat stays a regular session you can
open without Real.

**Which account does it use?**\
Your own sign-ins in the agents. For Claude Code and Codex, each Space can use its own account, say one for work and one
for research, without signing out of the other. The other agents use one sign-in for all Spaces. Usage shows the limits
of your Claude, Codex and Antigravity accounts.

**Why does Homebrew not update Real?**\
Real updates itself, so the cask says `auto_updates true` and `brew upgrade` skips it unless you pass `--greedy`.

**Is Real free?**\
Yes. Real is free and open source under the [MIT license](../LICENSE).

**Is Real made by Anthropic or OpenAI?**\
No. Real is an independent open-source app. Claude and Claude Code are trademarks of Anthropic; Codex and ChatGPT
are trademarks of OpenAI; the other names belong to their owners.
