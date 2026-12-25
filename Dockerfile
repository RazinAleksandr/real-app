# syntax=docker/dockerfile:1
# Real as a headless server (docs/self-hosting.md): the Node server, the web UI, and the Claude Code and Codex CLIs,
# running as the non-root user "real". Nothing secret is built in: sign-ins, the access token and the chats live in
# the /home/real volume. The server listens on 0.0.0.0 inside the container; publish the port on the host's loopback
# only and reach it through an authenticating proxy, Tailscale or Coder.
#
#   docker build -t real-server .
#   docker build --build-arg CLAUDE_CODE_VERSION=2.1.346 --build-arg CODEX_VERSION=0.177.3 -t real-server .
ARG NODE_VERSION=22

# ---- the web UI (web/dist) ----------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# The page shares the relay protocol, the merging of a board's changes and fixture history ranking with the server.
COPY server/lib/noise.js server/lib/relay-wire.js server/lib/history-rank.js server/lib/board-merge.js /src/server/lib/
RUN npm run build

# ---- the server's dependencies (node-pty is compiled for Linux here) ----------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS server
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /src/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- runtime ------------------------------------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim
ARG CLAUDE_CODE_VERSION=latest
ARG CODEX_VERSION=latest
# tini reaps the agents' processes; git, ssh, ripgrep and the rest are what coding agents call; ps and lsof are what
# Real uses to see who holds a session.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates tini git openssh-client procps lsof ripgrep less curl \
  && rm -rf /var/lib/apt/lists/*
# The agents' CLIs, outside the home volume so an image update brings new versions. They never update themselves
# here (DISABLE_AUTOUPDATER): a new version comes with a rebuilt image.
RUN npm install -g --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" "@openai/codex@${CODEX_VERSION}" \
  && npm cache clean --force
# The image's uid 1000 user becomes "real" (Claude Code refuses --dangerously-skip-permissions as root).
RUN groupmod -n real node && usermod -l real -d /home/real -m node

COPY --from=server /src/server/node_modules /opt/real/server/node_modules
COPY server/package.json server/index.js /opt/real/server/
COPY server/lib /opt/real/server/lib
COPY server/bin /opt/real/server/bin
COPY --from=web /src/web/dist /opt/real/web/dist
RUN ln -s /opt/real/server/bin/orbit.js /usr/local/bin/orbit

ENV ORBIT_HEADLESS=1 \
    ORBIT_HOST=0.0.0.0 \
    ORBIT_PORT=47800 \
    ORBIT_WEB_DIST=/opt/real/web/dist \
    DISABLE_AUTOUPDATER=1
USER real
WORKDIR /home/real
EXPOSE 47800
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.ORBIT_PORT||47800)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/opt/real/server/index.js"]
