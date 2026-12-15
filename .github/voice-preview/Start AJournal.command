#!/bin/zsh
# Start the pull request's web app and server with a separate Journal and sample project.
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v ffmpeg >/dev/null; then
  print "Install FFmpeg first (brew install ffmpeg), then open this file again."
  exit 1
fi
export ORBIT_HOME="$HOME/Library/Application Support/Real AJournal Voice Test"
export ORBIT_CONTEXTS_FILE="$ORBIT_HOME/contexts.json"
export ORBIT_WEB_DIST="$PWD/web"
export ORBIT_CTX_BIN=/usr/bin/false ORBIT_NO_AUTOSAVE=1 ORBIT_NO_OSNOTIFY=1 ORBIT_HEADLESS=0
export ORBIT_PARENT_PID=$$
mkdir -p "$ORBIT_HOME"
if [[ ! -e "$ORBIT_CONTEXTS_FILE" ]]; then
  ./node --input-type=module - <<'JS'
import fs from 'node:fs';
import path from 'node:path';
const space = path.join(process.env.ORBIT_HOME, 'Test Space');
const project = path.join(space, 'Voice ideas');
fs.mkdirSync(project, { recursive: true });
fs.writeFileSync(path.join(project, 'invoice.txt'), 'Sample invoice for testing AJournal.\n', { flag: 'a' });
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({contexts:{'Test Space':{folders:[space]}}}), {flag:'wx'});
JS
fi
ORBIT_PORT=$(./node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
export ORBIT_PORT
url="http://127.0.0.1:$ORBIT_PORT"
./node server/index.js &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for i in {1..100}; do
  kill -0 "$server"
  if curl -fsS --noproxy '*' "$url/api/health" >/dev/null 2>&1; then
    # AJournal lists a project after its first entry. Seed only this disposable test Journal.
    curl -fsS --noproxy '*' -H 'Content-Type: application/json' --data       '{"id":"c5749c19-3553-46ad-be08-ff59f3ad7a2c","spaceId":"Test Space","projectId":"Voice ideas","title":"Try voice in a note","text":"Click the mic in this note and record two topics. Ask to attach invoice.txt to the first one."}'       "$url/api/notes" >/dev/null
    open "$url"
    print "Open AJournal (book icon), open Try voice in a note and click the mic. Press Control-C here to stop."
    wait "$server"
    exit
  fi
  sleep 0.2
done
print "The test server did not start."
exit 1
