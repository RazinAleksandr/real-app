#!/usr/bin/env bash
# Installs (or updates) Real in the workspace and starts it headless on 127.0.0.1:${PORT}. Run by the coder_script in
# main.tf on every workspace start; its log is in /tmp/real.log. Sign a browser in with `orbit access`.
set -euo pipefail

DIR="${INSTALL_DIR}"
PORT="${PORT}"
LOG=/tmp/real.log

for tool in node npm git make g++ python3; do
  command -v "$tool" >/dev/null || { echo "Real: $tool is missing in the workspace image" >&2; exit 1; }
done
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 22 ] || { echo "Real: Node.js 22 or newer is needed (found $(node -v))" >&2; exit 1; }

if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --quiet --depth 1 origin "${REF}"
  git -C "$DIR" checkout --quiet --force FETCH_HEAD
else
  mkdir -p "$(dirname "$DIR")"
  git clone --quiet --depth 1 --branch "${REF}" "${REPO}" "$DIR"
fi

# Dependencies and the web UI only when the checkout changed.
rev=$(git -C "$DIR" rev-parse HEAD)
if [ "$(cat "$DIR/.installed" 2>/dev/null || true)" != "$rev" ]; then
  (cd "$DIR/server" && npm ci --omit=dev --no-audit --no-fund)
  (cd "$DIR/web" && npm ci --no-audit --no-fund && npm run build)
  echo "$rev" > "$DIR/.installed"
fi

mkdir -p "$HOME/.local/bin"
ln -sf "$DIR/server/bin/orbit.js" "$HOME/.local/bin/orbit"

# One server per workspace: a restart of the script replaces the old one.
pkill -f "$DIR/server/index.js" 2>/dev/null || true
ORBIT_HEADLESS=1 ORBIT_HOST=127.0.0.1 ORBIT_PORT="$PORT" DISABLE_AUTOUPDATER=1 \
  nohup node "$DIR/server/index.js" >>"$LOG" 2>&1 &
echo "Real is starting on 127.0.0.1:$PORT (log: $LOG). Sign in: run \`orbit access\` in a workspace terminal."
