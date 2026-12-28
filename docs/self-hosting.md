# Real on a server

Real usually runs on your Mac, inside Real.app. It can also run on a Linux machine with no screen: a homelab box, a
VPS or a Coder workspace. You use it from a browser at your own address, and from your phone through the relay as
before. Claude Code and Codex run on that server.

What changes on a server:

- No Mac features: no Space desktops and windows, no Open in VS Code, no macOS notifications. The page hides them.
- Remote access is always on, with an access token. Every request needs it, including requests from the server
  itself, because a server may have other users or a proxy in front of it.
- Codex signs in with a one-time code (`codex login --device-auth`), because its usual sign-in finishes on
  `localhost` of the machine that runs it.

## Security first

A Real server runs coding agents, with Full Access if you choose it. Whoever can use its page can run any command on that
machine, whatever the default in Settings → Chats is.
So:

- **Real never listens on a public address by default.** The Docker setup publishes it on the host's `127.0.0.1`
  only. Reach it through one of the three ways below, never through an open port.
- **Two locks.** The way in (single sign-on at the proxy, your tailnet, or Coder) decides who reaches the page. Real's
  own access token decides who may use it. Each browser signs in once with a code from `orbit access`. A proxy that
  is misconfigured still does not open Real.
- The page and its WebSockets accept only their own origin (`ORBIT_PUBLIC_URL`). Another site open in the same
  browser cannot drive Real.
- The image holds no secrets. The token, the Claude and Codex sign-ins and the chats live in the `real-home` volume.
  Back it up like a password store.
- Keep the proxy's logs private: the token travels in the `X-Orbit-Token` header and the `orbit_token` cookie.

To change the access token (every browser signs in again; phones paired through the relay are not affected): stop
Real, remove `remote.token` from `~/.config/orbit/config.json` in the volume, start it again.

## Install with Docker (5 minutes)

You need Docker with Compose v2.24 or later, and a clone of this repository on the server.

```sh
git clone https://github.com/RazinAleksandr/real-app && cd real-app/contrib/self-host
cp example.env .env                         # fill in what your way in needs (below)
docker compose up -d --build                # Real on 127.0.0.1:47800 of this server
docker compose exec -it real claude         # once: sign in to Claude, /exit
docker compose exec real orbit access       # a code and a link to sign a browser in
docker compose logs real                    # the first start printed the QR code for Real for iPhone
```

The image (`Dockerfile` at the repository root) is Node 22 on Debian bookworm with the Claude Code and Codex CLIs,
`git`, `ripgrep`, `ssh` and `tini`, running as the user `real` (uid 1000). Pin the CLIs with `CLAUDE_CODE_VERSION`
and `CODEX_VERSION` in `.env`. Put your projects under `/home/real/work` (for example
`docker compose exec real git clone … work/acme`) and make a Space for that folder in Real.

### Choose the way in

**Tailscale (simplest for a homelab).** The page is on your tailnet only, at `https://real.<tailnet>.ts.net`, with a
certificate from Tailscale. Nothing is open to the internet. Put an auth key in `.env` (`TS_AUTHKEY`) and
`REAL_PUBLIC_URL=https://real.<tailnet>.ts.net`, then:

```sh
docker compose -f compose.yaml -f compose.tailscale.yaml up -d --build
```

Do not use `tailscale funnel` for Real: it publishes the page to the whole internet.

**A domain with single sign-on.** Caddy gets a certificate for your domain and asks oauth2-proxy whether the browser
is signed in with your identity provider (Google, GitHub, Authentik, Keycloak, any OIDC) before anything reaches Real.
Point the domain's DNS at the server, create an OIDC app with the redirect URL `https://<domain>/oauth2/callback`, fill
in `REAL_DOMAIN`, `REAL_PUBLIC_URL` and the `OAUTH2_PROXY_*` lines of `.env`, list the people allowed in
`emails.txt`, then:

```sh
docker compose -f compose.yaml -f compose.caddy.yaml up -d --build
```

Cloudflare Access with a Cloudflare Tunnel works the same way: the tunnel points at `http://real:47800`, and the Access
policy is the sign-on.

**An SSH tunnel, nothing else.** With only `compose.yaml`, run `ssh -L 47801:127.0.0.1:47800 server` on your laptop
and open `http://localhost:47801` (47800 on your Mac is Real's own).

Any other reverse proxy works if it passes WebSockets (`/ws/…`) and keeps the `Host` header, or if
`ORBIT_PUBLIC_URL` is the address people open.

### Sign in

- **The browser:** `docker compose exec real orbit access` prints a 6-digit code (10 minutes, one use) and a link
  with the token. Type the code on Real's sign-in page, or open the link in your own browser. The browser keeps the
  token.
- **Claude Code:** `claude` in the container, as above, signs in (it prints a URL; open it on your laptop and paste the
  code back). The first chat with Full Access shows Claude Code's warning in Real; accept it there once. Extra
  accounts per Space are added from Real's account dialog, the same way.
- **Codex:** from Real's account dialog (Sign in → it shows OpenAI's page and a one-time code), or
  `docker compose exec -it real codex login --device-auth`. Device code sign-in must be allowed in your ChatGPT
  security settings. An API key works too: `printenv OPENAI_API_KEY | codex login --with-api-key`.
- **The phone, no Mac needed:** the server's first start (nothing paired yet) turns the relay on and prints a QR
  code to its log, with the link under it and "Scan with Real on your iPhone: Add Computer → Scan"
  (`docker compose logs real`, `journalctl --user -u real`, or the terminal of `orbit serve`). Later, or when that
  code ran out (10 minutes, one use), `orbit pair` on the server (`docker compose exec real orbit pair`) prints a new
  one. In Real for iPhone: **Scan QR Code** on its first screen, or the computer menu → **Add Computer…** next to
  your Mac. In an SSH app on the iPhone itself you cannot scan your own screen: copy the link and tap **Paste Link**.
  Real's own page shows the same code under **+ → Connect iPhone…** (and Settings → Computers). The phone talks to
  the server through the relay, end-to-end encrypted; the way in above is not involved.
- **Real on your Mac:** **+** → **Add Computer…** in Real on the Mac, then pick this server from your SSH hosts:
  the Mac signs in with your SSH key, runs `orbit pair --json` here and connects, with nothing to copy. It needs
  `orbit` on this server (`~/.local/bin/orbit` of the account that runs Real; as root, Real uses that account). In
  Docker, paste the link of `docker compose exec real orbit pair` there instead. The server's Spaces and chats show
  on the Mac next to the Mac's, and New Space → **Where** makes new Spaces on it. The Mac connects as a device through
the relay, like the phone
  (the server lists it as "Real on <Mac>"; Remove there takes it off).

### Update

```sh
git pull && docker compose up -d --build
```

The CLIs inside never update themselves (`DISABLE_AUTOUPDATER`); a rebuild brings the versions you pin or the latest.
The volume keeps everything else. Running chats stop when the container restarts; Real lists them as not running and
resumes them when you open them, as after a restart of the Mac.

### Check it

`docker compose ps` shows the health check (`/api/health`). `docker compose logs -f real` is the server's log.
`node contrib/self-host/smoke.mjs` (on a machine with Docker and this repository's `web/node_modules`) builds the
image, starts it behind Caddy with a stand-in sign-on and a stand-in Codex, and checks sign-in, the page, a chat and
its terminal through the proxy, and a restart.

## Without Docker

On any Linux with Node.js 22, git, python3, make and g++ (to build node-pty), and `claude` and `codex` on `PATH`:

```sh
git clone https://github.com/RazinAleksandr/real-app ~/real-app
cd ~/real-app/server && npm ci --omit=dev && cd ../web && npm ci && npm run build
cp ~/real-app/contrib/self-host/real.service ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now real && loginctl enable-linger "$USER"
ln -s ~/real-app/server/bin/orbit.js ~/.local/bin/orbit && orbit access
journalctl --user -u real | tail -40   # the QR code for Real for iPhone (or: orbit pair)
```

To try it without a service, `orbit serve` runs Real in that terminal (`ORBIT_HEADLESS=1`, Ctrl-C stops it); its
first start prints the pairing QR there.

The unit sets `ORBIT_HEADLESS=1` and listens on `127.0.0.1:47800`. Put Caddy (the `Caddyfile` here, with
`reverse_proxy 127.0.0.1:47800`) or `tailscale serve --bg 47800` in front.

## Coder

`contrib/coder/real` is a Terraform module for a Coder template: a `coder_script` installs Real in the workspace
(clone, `npm ci`, web build, on every start only when the version changed) and starts it headless on the workspace's
`127.0.0.1:47800`; a `coder_app` opens it. Add it to the template (see `contrib/coder/template-example.tf`):

```hcl
module "real" {
  source   = "./real"
  agent_id = coder_agent.main.id
}
```

- The app is a **subdomain app**: Real's page calls `/api` and `/ws` from the root of its host, which path-based apps
  do not give it. Coder needs a wildcard access URL for this.
- `share` is `owner` by default and may only be `owner` or `authenticated`. Coder's sign-in is the first lock; Real's
  token is the second: run `orbit access` in a workspace terminal and type the code on the page.
- The workspace image needs Node.js 22, git, python3, make and g++, and `claude` and `codex` on `PATH` (Coder's
  claude-code module installs Claude Code). Sign in once in a workspace terminal, as above.
- Chats live in the workspace's home folder, so they survive a workspace restart if the home is a volume.

Coder's own AI features run their agent loop in Coder itself, or (AgentAPI, now archived) wrap one agent's terminal.
Real adds what they do not have: many Claude Code and Codex chats per workspace, organized in Spaces and projects, with
their terminals, the Map and the phone app.

## Settings

| Variable | Default | What it does |
|---|---|---|
| `ORBIT_HEADLESS` | off | `1`: server mode (token always, no Mac features). The image, the unit and the Coder module set it |
| `ORBIT_HOST` | `127.0.0.1` | the address Real listens on; the image sets `0.0.0.0` inside the container. Keep loopback in it (`127.0.0.1` or `0.0.0.0`): the phone relay and `orbit` talk to Real there |
| `ORBIT_PORT` | `47800` | the port |
| `ORBIT_PUBLIC_URL` | none | the address people open: the one browser origin Real accepts besides its own Host, and the base of `orbit access` links |
| `ORBIT_FEEDBACK_URL` | Real's author | where Send Feedback sends a message; `off`: Real offers GitHub and email instead |
| `ORBIT_HOME` | `~/.config/orbit` | Real's settings, token, journal and caches |
| `DISABLE_AUTOUPDATER` | `1` in the image | Claude Code does not update itself |

## Limits

- One person per server. Real has no user accounts of its own; everyone with the token is its owner.
- The relay pairing QR is shown to any page signed in with the token, as on the Mac it is shown to pages on that Mac.
- Taking over a Codex that runs in another terminal of the server (outside Real) is not checked on Linux yet.
- The image is about 1.7 GB, mostly the two agents' CLIs. No image is published yet: build it from the repository.
