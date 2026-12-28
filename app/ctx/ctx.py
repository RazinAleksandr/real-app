#!/usr/bin/env python3
"""ctx: save, close and reopen a work context on macOS.

A context is a Chrome profile with its windows and tabs, one or more VS Code
project folders, and the Claude Code sessions running in those VS Code windows
(tracked by the companion "Contexts" VS Code extension).

  ctx list [--json]       contexts, what is open now, when they were saved
  ctx status NAME         details of one context, live and saved
  ctx save NAME           snapshot Chrome tabs and Claude sessions
  ctx close NAME          save, then close its Chrome windows and VS Code windows
  ctx open NAME [--desktop N]
                          reopen Chrome windows and VS Code; Claude sessions resume
  ctx close-window NAME --folder F [--save]
                          close a VS Code window that close left open (unsaved files)
  ctx show-window NAME --folder F
                          bring that window forward

When Real.app manages the Space's macOS desktops (desktops.json), a context is the
Chrome, VS Code, Cursor and Finder windows on those desktops, saved per desktop.
  ctx init                write a starter config if there is none
  ctx account NAME [--new | --set DIR | --default]
                          which Claude account (CLAUDE_CONFIG_DIR) the context uses
  ctx accounts [--json]   Claude accounts and the contexts using them
  ctx account-for PATH    the CLAUDE_CONFIG_DIR for a folder (empty: default ~/.claude)
"""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import hashlib
import json
import os
import shlex
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(os.path.realpath(__file__)).parent))
import chrome_snss  # noqa: E402

HOME = Path.home()
BASE = Path(os.environ.get("CONTEXTS_HOME", HOME / ".config" / "contexts"))
CONFIG = BASE / "contexts.json"
SNAPSHOTS = BASE / "snapshots"
VSCODE_STATE = BASE / "vscode"
CODE_CLI = "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
CHROME_APP = "Google Chrome"

STARTER_CONFIG = {
    "contexts": {
        "work": {"title": "Work", "chrome_profile": "Default", "folders": ["~/work"]},
        "personal": {"title": "Personal", "chrome_profile": "Profile 1", "folders": ["~/projects"]},
    }
}


class CtxError(Exception):
    pass


# ---------------------------------------------------------------- config & files

def load_config() -> dict:
    if not CONFIG.exists():
        raise CtxError(f"no config at {CONFIG}; run `ctx init` first")
    try:
        return json.loads(CONFIG.read_text())["contexts"]
    except (ValueError, KeyError) as e:
        raise CtxError(f"bad config {CONFIG}: {e}") from e


def get_context(name: str) -> dict:
    contexts = load_config()
    if name not in contexts:
        raise CtxError(f"unknown context '{name}'; known: {', '.join(contexts)}")
    ctx = dict(contexts[name])
    ctx["name"] = name
    ctx.setdefault("title", name)
    ctx["folders"] = [os.path.abspath(os.path.expanduser(f)) for f in ctx.get("folders", [])]
    return ctx


# --- Claude accounts -------------------------------------------------------------------------------------------
# A context may use its own Claude account: a separate CLAUDE_CONFIG_DIR ("claude_config_dir" in contexts.json).
# The login, org policies and the background-session service are per account. Everything that is about the user
# rather than the account (settings, CLAUDE.md, skills, plugins, chat history and memory, IDE connections) is a
# symlink to the same item in ~/.claude, so all accounts share it.

DEFAULT_CLAUDE_DIR = HOME / ".claude"
ACCOUNTS_DIR = Path(os.environ.get("CLAUDE_ACCOUNTS_DIR", HOME / ".claude-accounts"))
SHARED_DIRS = ("projects", "skills", "plugins", "agents", "commands", "output-styles", "ide", "plans", "file-history")
SHARED_FILES = ("settings.json", "CLAUDE.md", "keybindings.json", "history.jsonl")
# Keys of ~/.claude.json that describe one login, or caches tied to it; everything else (MCP servers, trusted
# folders, onboarding) is copied into a new account so it starts set up.
ACCOUNT_KEYS = {"oauthAccount", "knownAccounts", "userID", "metricsStatusCacheByPrincipal",
                "modelAccessCache", "orgModelDefaultCache", "apiCreditLinkStatusCache", "cachedExtraUsageDisabledReason",
                "additionalModelCostsCache", "additionalModelOptionsCache", "managedSettingsNoticeSeenOrg"}


def claude_dir_of(ctx: dict) -> Path | None:
    d = ctx.get("claude_config_dir")
    return Path(os.path.expanduser(d)).resolve() if d else None


def claude_config_dirs() -> list[Path]:
    """The default config dir first, then every account a context uses."""
    dirs = [DEFAULT_CLAUDE_DIR]
    for name, c in load_config().items():
        d = claude_dir_of(c)
        if d and d not in dirs:
            dirs.append(d)
    return dirs


def account_for_path(path: str) -> Path | None:
    """The config dir of the context whose folder holds `path` (the deepest folder wins); None for the default."""
    path = os.path.abspath(os.path.expanduser(path))
    best, best_len = None, -1
    for name in load_config():
        ctx = get_context(name)
        for f in ctx["folders"]:
            if (path == f or path.startswith(f.rstrip("/") + "/")) and len(f) > best_len:
                best, best_len = ctx, len(f)
    return claude_dir_of(best) if best else None


def link_shared(account: Path) -> list[str]:
    """Point the account's shared items at ~/.claude. Items ~/.claude does not have yet are skipped (run again to
    link them later); existing real files in the account are left alone."""
    made = []
    account.mkdir(parents=True, exist_ok=True)
    for name in SHARED_DIRS + SHARED_FILES:
        src, dst = DEFAULT_CLAUDE_DIR / name, account / name
        if not src.exists() or dst.is_symlink() or dst.exists():
            continue
        dst.symlink_to(src)
        made.append(name)
    state = account / ".claude.json"
    if not state.exists():
        base = read_json(HOME / ".claude.json") or {}
        state.write_text(json.dumps({k: v for k, v in base.items() if k not in ACCOUNT_KEYS}, indent=2))
        state.chmod(0o600)
        made.append(".claude.json")
    return made


def set_account(name: str, config_dir: Path | None) -> None:
    raw = read_json(CONFIG) or {}
    if name not in raw.get("contexts", {}):
        raise CtxError(f"unknown context '{name}'")
    entry = raw["contexts"][name]
    if config_dir is None or config_dir == DEFAULT_CLAUDE_DIR:
        entry.pop("claude_config_dir", None)
    else:
        home = str(HOME)
        s = str(config_dir)
        entry["claude_config_dir"] = "~" + s[len(home):] if s.startswith(home + "/") else s
    write_json(CONFIG, raw)


def claude_auth_status(config_dir: Path | None) -> dict:
    env = dict(os.environ)
    env.pop("CLAUDE_CONFIG_DIR", None)
    if config_dir and config_dir != DEFAULT_CLAUDE_DIR:
        env["CLAUDE_CONFIG_DIR"] = str(config_dir)
    try:
        out = subprocess.run(["claude", "auth", "status", "--json"], env=env, capture_output=True, text=True, timeout=20)
        return json.loads(out.stdout or "{}")
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return {}


def do_account(name: str, new: bool, set_dir: str | None, default: bool) -> None:
    ctx = get_context(name)
    if new or set_dir:
        target = Path(os.path.expanduser(set_dir)).resolve() if set_dir else (ACCOUNTS_DIR / name)
        if target == DEFAULT_CLAUDE_DIR:
            set_account(name, None)
        else:
            made = link_shared(target)
            set_account(name, target)
            if made:
                print(f"{target}: linked {', '.join(made)}")
    elif default:
        set_account(name, None)
    ctx = get_context(name)
    d = claude_dir_of(ctx)
    st = claude_auth_status(d)
    who = st.get("email") or ("signed in" if st.get("loggedIn") else "not signed in")
    org = f" ({st['orgName']})" if st.get("orgName") else ""
    print(f"{ctx['title']}: Claude account {d or str(DEFAULT_CLAUDE_DIR) + ' (default)'}: {who}{org}")
    if not st.get("loggedIn"):
        prefix = f"CLAUDE_CONFIG_DIR={d} " if d else ""
        print(f"  sign in: {prefix}claude auth login")


def do_accounts(as_json: bool) -> None:
    contexts = load_config()
    out = []
    for d in claude_config_dirs():
        st = claude_auth_status(d)
        users = [n for n, c in contexts.items() if (claude_dir_of(c) or DEFAULT_CLAUDE_DIR) == d]
        out.append({"configDir": str(d), "isDefault": d == DEFAULT_CLAUDE_DIR, "contexts": users,
                    "loggedIn": bool(st.get("loggedIn")), "email": st.get("email"), "orgName": st.get("orgName"),
                    "authMethod": st.get("authMethod")})
    if as_json:
        print(json.dumps(out, indent=2))
        return
    for a in out:
        who = a["email"] or ("signed in" if a["loggedIn"] else "not signed in")
        org = f" ({a['orgName']})" if a["orgName"] else ""
        mark = " (default)" if a["isDefault"] else ""
        print(f"{a['configDir']}{mark}: {who}{org}; used by: {', '.join(a['contexts']) or '-'}")


def read_json(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False))
    tmp.replace(path)


@contextlib.contextmanager
def snapshot_lock():
    """Autosave (the server, Real.app) and edits write the same snapshots; each reads and writes under this lock."""
    BASE.mkdir(parents=True, exist_ok=True)
    with open(BASE / ".snapshots.lock", "w") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def replace_snapshot(name: str, old: dict | None, new: dict) -> bool:
    """Write `new` unless the snapshot changed since `old` was read (an edit made meanwhile wins)."""
    with snapshot_lock():
        if (read_json(snapshot_path(name)) or {}) != (old or {}):
            return False
        write_json(snapshot_path(name), new)
        return True


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def pid_alive(pid) -> bool:
    if not pid:
        return False
    try:
        os.kill(int(pid), 0)
        return True
    except PermissionError:
        return True
    except (OSError, ValueError):
        return False


# ---------------------------------------------------------------- Chrome

def chrome_running() -> bool:
    return subprocess.run(["pgrep", "-x", CHROME_APP], capture_output=True).returncode == 0


def osascript(script: str) -> str:
    r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        msg = r.stderr.strip()
        if "-1743" in msg or "Not authorized" in msg:
            app = script.split('tell application "', 1)[-1].split('"', 1)[0] if 'tell application "' in script else "the app"
            msg = f"macOS did not allow controlling {app}; allow it in System Settings > Privacy & Security > Automation"
        raise CtxError(msg)
    return r.stdout


_live_cache: list[dict] | None = None


def chrome_live_windows() -> list[dict]:
    """Normal Chrome windows from AppleScript: id, bounds [x1, y1, x2, y2] and tab URLs (no profile info)."""
    global _live_cache
    if _live_cache is not None:
        return _live_cache
    if not chrome_running():
        return []
    out = osascript(
        'tell application "Google Chrome"\n'
        '  set AppleScript\'s text item delimiters to (ASCII character 31)\n'
        '  set out to ""\n'
        '  repeat with w in windows\n'
        '    if mode of w is "normal" then\n'
        '      set out to out & (id of w as text) & (ASCII character 30) & ((bounds of w) as text) & (ASCII character 30) & (name of w) & (ASCII character 30) & ((URL of tabs of w) as text) & linefeed\n'
        '    end if\n'
        '  end repeat\n'
        '  return out\n'
        'end tell'
    )
    wins = []
    for line in out.split("\n"):  # not splitlines(): it also splits on \x1e
        if "\x1e" not in line:
            continue
        wid, bounds, title, urls = line.split("\x1e", 3)
        try:
            b = [int(float(x)) for x in bounds.split("\x1f")]
        except ValueError:
            b = []
        wins.append({"id": int(wid), "bounds": b if len(b) == 4 else None, "title": title,
                     "urls": [u for u in urls.split("\x1f") if u]})
    _live_cache = wins
    return wins


def match_profile_windows(profile: str, live: list[dict]) -> tuple[list[dict], list[dict]]:
    """Split live windows into those of `profile` and ambiguous ones.

    Each live window is compared with every profile's windows from the session
    files; it belongs to the profile whose window shares the most URLs.
    """
    candidates = []
    for prof in chrome_snss.profiles():
        for w in chrome_snss.read_windows(prof):
            candidates.append((prof, {t["url"] for t in w["tabs"]}))
    mine, ambiguous = [], []
    for lw in live:
        urls = set(lw["urls"])
        scored = sorted(
            ((len(urls & c) / len(urls | c) if urls | c else 0.0, prof) for prof, c in candidates),
            reverse=True,
        )
        if not scored or scored[0][0] < 0.5:
            continue
        best_score, best_prof = scored[0]
        tie = any(s == best_score and p != best_prof for s, p in scored[1:])
        if best_prof == profile:
            (ambiguous if tie else mine).append({**lw, "score": round(best_score, 2)})
    return mine, ambiguous


def _jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a | b else 0.0


def chrome_profile_windows(profile: str) -> list[dict]:
    """Windows of a profile that are really open, with their tabs.

    Chrome does not record that the last window of a profile was closed (it
    keeps it to restore later), so the session file alone can list a window
    that is gone. A window counts only if a live Chrome window matches it.
    """
    if not profile or not chrome_running():
        return []
    mine, _ = match_profile_windows(profile, chrome_live_windows())
    out = []
    for w in chrome_snss.read_windows(profile):
        urls = {t["url"] for t in w["tabs"]}
        best = max(mine, key=lambda lw: _jaccard(urls, set(lw["urls"])), default=None)
        if best is None or _jaccard(urls, set(best["urls"])) < 0.5:
            continue
        out.append({**w, "live_id": best["id"], "bounds": best.get("bounds")})
    return out


def chrome_open_window(profile: str, urls: list[str], selected: int = 0, bounds: list | None = None) -> int | None:
    """Open a window with these tabs; its Chrome window id, or None when it did not show up."""
    global _live_cache
    _live_cache = None
    before = {w["id"] for w in chrome_live_windows()}
    _live_cache = None
    args = ["open", "-na", CHROME_APP, "--args", f"--profile-directory={profile}", "--new-window", *urls]
    subprocess.run(args, check=True, capture_output=True)
    # Find the window Chrome just opened, then restore its tab and bounds (cosmetic: failures are ignored).
    new_id = None
    deadline = time.time() + 6
    while time.time() < deadline and new_id is None:
        time.sleep(0.4)
        _live_cache = None
        fresh = [w["id"] for w in chrome_live_windows() if w["id"] not in before]
        new_id = fresh[0] if fresh else None
    _live_cache = None
    if new_id is None:
        return None
    steps = []
    if selected:
        steps.append(f"set active tab index of window id {new_id} to {selected + 1}")
    if bounds and len(bounds) == 4:
        steps.append("set bounds of window id %d to {%d, %d, %d, %d}" % (new_id, *bounds))
    if steps:
        try:
            osascript('tell application "Google Chrome"\n  ' + "\n  ".join(steps) + "\nend tell")
        except CtxError:
            pass
    return new_id


def chrome_focus_windows(ids: list[int]) -> None:
    """Bring these windows to the front, the first one on top."""
    if ids:
        lines = [f"set index of window id {i} to 1" for i in reversed(ids)]
        osascript('tell application "Google Chrome"\n  ' + "\n  ".join(lines) + "\n  activate\nend tell")


def chrome_close_windows(ids: list[int]) -> None:
    global _live_cache
    _live_cache = None
    for wid in ids:
        osascript(f'tell application "Google Chrome" to close window id {wid}')


# ---------------------------------------------------------------- VS Code (via the extension)

def folder_key(folder: str) -> str:
    return hashlib.sha1(folder.encode()).hexdigest()[:16]


def vscode_state(folder: str) -> dict:
    return read_json(VSCODE_STATE / f"{folder_key(folder)}.json") or {}


def vscode_window_open(folder: str) -> bool:
    return pid_alive(vscode_state(folder).get("extHostPid"))


def vscode_request(folder: str, action: str, timeout: float = 6.0, **extra) -> dict | None:
    """Ask the extension in the folder's window to snapshot, restore or close; wait for its ack (None: no answer)."""
    key = folder_key(folder)
    cmd_id = uuid.uuid4().hex
    write_json(VSCODE_STATE / f"{key}.cmd.json", {"id": cmd_id, "action": action, "at": now_iso(), **extra})
    ack_path = VSCODE_STATE / f"{key}.ack.json"
    deadline = time.time() + timeout
    while time.time() < deadline:
        ack = read_json(ack_path)
        if ack and ack.get("id") == cmd_id:
            return ack
        time.sleep(0.2)
    try:
        (VSCODE_STATE / f"{key}.cmd.json").unlink()
    except OSError:
        pass
    return None


def live_claude_ids() -> set[str]:
    ids = set()
    try:
        dirs = claude_config_dirs()
    except CtxError:
        dirs = [DEFAULT_CLAUDE_DIR]
    for f in (p for d in dirs for p in (d / "sessions").glob("*.json")):
        s = read_json(f) or {}
        if s.get("sessionId") and pid_alive(s.get("pid")):
            ids.add(s["sessionId"])
    return ids


# VS Code and Cursor run the same extension; its state file says which app the window belongs to.
EDITORS = {
    "code": {"name": "VS Code", "process": "Code", "cli": CODE_CLI, "bundle": "com.microsoft.VSCode"},
    "cursor": {"name": "Cursor", "process": "Cursor", "cli": "/Applications/Cursor.app/Contents/Resources/app/bin/cursor",
               "bundle": "com.todesktop.230313mzl4w4u92"},
}


def editor_kind(app_name: str | None) -> str:
    return "cursor" if app_name and "cursor" in app_name.lower() else "code"


def vscode_open_folder(folder: str, kind: str = "code") -> None:
    cli = EDITORS[kind]["cli"]
    if not Path(cli).exists():
        raise CtxError(f"{EDITORS[kind]['name']} CLI not found at {cli}")
    # CONTEXTS_CODE_ARGS: extra CLI arguments, so a test can drive its own VS Code (--user-data-dir …).
    extra = shlex.split(os.environ.get("CONTEXTS_CODE_ARGS", ""))
    subprocess.run([cli, *extra, folder], check=True, capture_output=True)


def vscode_open_windows() -> list[dict]:
    """Every VS Code or Cursor window that runs the extension now: its state (folder, app, terminals, dirty files)."""
    out = []
    for f in VSCODE_STATE.glob("*.json"):
        if f.name.endswith((".cmd.json", ".ack.json")):
            continue
        st = read_json(f) or {}
        if st.get("folder") and pid_alive(st.get("extHostPid")):
            out.append(st)
    return out


def vscode_close(folder: str, save: bool = False) -> dict | None:
    """Close the folder's window unless it has unsaved files (save=True saves them first).

    Returns None when the window closed, else what stops it: {"files": [...]} (unsaved files) or {"files": []} when
    the window did not close for a reason the extension could not tell (an older extension, a dialog in VS Code).
    """
    ack = vscode_request(folder, "close", checkDirty=True, save=save, timeout=15.0 if save else 6.0)
    if ack is None:
        return {"files": [], "reason": "The window did not answer; is the Contexts extension installed?"}
    if ack.get("dirty"):
        return {"files": ack["dirty"]}
    deadline = time.time() + 10
    while time.time() < deadline and vscode_window_open(folder):
        time.sleep(0.3)
    return None if not vscode_window_open(folder) else {"files": [], "reason": "VS Code is asking about unsaved changes"}


# VS Code has no scripting API for its windows, so their frames go through System Events. That needs the
# Accessibility permission of the app that runs ctx (Orbit.app for its server); without it these return
# nothing and the windows keep the size VS Code picks.
def _vscode_window_script(folder: str, body: str, kind: str = "code") -> str:
    name = Path(folder).name.replace('"', '\\"')
    process = EDITORS[kind]["process"]
    return (
        'tell application "System Events"\n'
        f'  if not (exists process "{process}") then return ""\n'
        f'  tell process "{process}"\n'
        '    repeat with w in windows\n'
        f'      set t to name of w\n'
        f'      if t is "{name}" or t ends with " — {name}" or t contains " — {name} — " or t starts with "{name} — " then\n'
        f'        {body}\n'
        '      end if\n'
        '    end repeat\n'
        '  end tell\n'
        'end tell\n'
        'return ""'
    )


def vscode_window_frame(folder: str, kind: str = "code") -> list | None:
    """[x, y, width, height] of the folder's VS Code window, or None."""
    try:
        out = osascript(_vscode_window_script(folder, 'return ((position of w) as text) & "," & ((size of w) as text)', kind))
    except CtxError:
        return None
    try:
        nums = [int(float(x)) for x in out.replace(", ", ",").strip().split(",") if x.strip()]
    except ValueError:
        return None
    return nums if len(nums) == 4 else None


def vscode_set_window_frame(folder: str, frame: list, wait: float = 8.0, kind: str = "code") -> bool:
    """Move the folder's VS Code window to frame once it exists. False if it never showed up or not allowed."""
    x, y, w, h = frame
    script = _vscode_window_script(folder, f'set position of w to {{{x}, {y}}}\n        set size of w to {{{w}, {h}}}\n        return "ok"', kind)
    deadline = time.time() + wait
    while time.time() < deadline:
        try:
            if osascript(script).strip() == "ok":
                return True
        except CtxError:
            return False
        time.sleep(0.5)
    return False


def vscode_title_matches(title: str | None, folder: str) -> bool:
    """VS Code's window title: "file — folder", "folder", or with more parts after; the folder name decides."""
    if not title:
        return False
    name = Path(folder).name
    return title == name or title.endswith(f" — {name}") or f" — {name} — " in title or title.startswith(f"{name} — ")


# ---------------------------------------------------------------- Finder

def _as_string(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def finder_windows() -> list[dict]:
    """Finder windows that show a folder: id (the macOS window number), path, name, bounds [x1, y1, x2, y2]."""
    if subprocess.run(["pgrep", "-x", "Finder"], capture_output=True).returncode != 0:
        return []
    out = osascript(
        'tell application "Finder"\n'
        '  set AppleScript\'s text item delimiters to ","\n'
        '  set out to ""\n'
        '  repeat with i from 1 to (count of Finder windows)\n'
        '    set w to Finder window i\n'
        '    try\n'
        '      set p to POSIX path of ((target of w) as alias)\n'
        '      set out to out & (id of w as text) & (ASCII character 30) & p & (ASCII character 30) & (name of w) '
        '& (ASCII character 30) & ((bounds of w) as text) & linefeed\n'
        '    end try\n'
        '  end repeat\n'
        '  return out\n'
        'end tell'
    )
    wins = []
    for line in out.split("\n"):
        parts = line.split("\x1e")
        if len(parts) != 4:
            continue
        try:
            b = [int(float(x)) for x in parts[3].split(",")]
        except ValueError:
            b = []
        wins.append({"id": int(parts[0]), "path": parts[1].rstrip("/") or "/", "title": parts[2],
                     "bounds": b if len(b) == 4 else None})
    return wins


def finder_open(path: str, frame: list | None) -> None:
    """A Finder window on the folder, at frame [x, y, w, h]. Finder does not come forward, so it opens on this desktop."""
    if not Path(path).is_dir():
        raise CtxError(f"Finder: {path} is gone")
    lines = [f"set w to make new Finder window to (POSIX file {_as_string(path)} as alias)"]
    if frame and len(frame) == 4:
        x, y, w, h = frame
        lines.append("set bounds of w to {%d, %d, %d, %d}" % (x, y, x + w, y + h))
    osascript('tell application "Finder"\n  ' + "\n  ".join(lines) + "\nend tell")


def finder_focus(ids: list[int]) -> None:
    if ids:
        lines = [f"set index of (first Finder window whose id is {i}) to 1" for i in reversed(ids)]
        osascript('tell application "Finder"\n  ' + "\n  ".join(lines) + "\n  activate\nend tell")


def finder_close(ids: list[int]) -> None:
    for wid in ids:
        osascript(f'tell application "Finder" to close (first Finder window whose id is {wid})')


# ---------------------------------------------------------------- desktops (Real.app)
# Real.app gives each open Space its own macOS desktops and writes desktops.json: which desktops belong to which
# Space, and every window of Chrome, VS Code, Cursor and Finder with its desktop, frame and (when macOS lets it see
# it) title. A Space whose desktops are listed there is made of the windows on them; otherwise ctx falls back to the
# Space's Chrome profile and folders.

DESKTOP_MAP = BASE / "desktops.json"
PENDING_PREFIX = ".pending-close-"


def desktop_map() -> dict:
    m = read_json(DESKTOP_MAP) or {}
    return m if pid_alive(m.get("pid")) else {}


class Layout:
    """One Space's desktops (in order) and the windows Real.app sees."""

    def __init__(self, name: str, m: dict | None = None):
        m = desktop_map() if m is None else m
        sp = (m.get("spaces") or {}).get(name) or {}
        self.desktops = [int(d) for d in sp.get("desktops") or []]
        self.here = sp.get("here")
        self.excluded = {int(x) for x in sp.get("excluded") or []}
        # busy: Real.app is opening or closing the Space desktop by desktop; its windows are not all there yet.
        self.busy = bool(sp.get("busy"))
        self.windows = m.get("windows") or []

    @property
    def active(self) -> bool:
        return bool(self.desktops)

    def desktop_of(self, w: dict | None) -> int | None:
        """1-based number of the Space desktop the window is on, or None (another desktop, or removed from the Space)."""
        if not w or int(w.get("wid", 0)) in self.excluded:
            return None
        d = w.get("desktop")
        return self.desktops.index(d) + 1 if d in self.desktops else None

    def of_app(self, bundle: str) -> list[dict]:
        return [w for w in self.windows if w.get("app") == bundle]


def _xywh(b: list | None) -> list | None:
    """AppleScript bounds [x1, y1, x2, y2] → [x, y, w, h]."""
    return [b[0], b[1], b[2] - b[0], b[3] - b[1]] if b and len(b) == 4 else None


def _same_frame(a: list | None, b: list | None, tol: int = 4) -> bool:
    return bool(a and b and len(a) == 4 and len(b) == 4 and all(abs(x - y) <= tol for x, y in zip(a, b)))


PAIRS = BASE / ".window-pairs.json"


def pair_windows(kind: str, cands: list[dict], wins: list[dict], frame_of, title_match) -> dict[int, dict]:
    """Pair the windows ctx knows (AppleScript, the extension) with the windows Real.app sees, by frame and title.

    A pair found once is kept while both windows exist and their frames still agree (.window-pairs.json): a title
    is known only while a window is on screen. A new pair is taken only when it is clear: two maximized windows on
    different desktops with no title to tell them apart stay unpaired, so Close never closes the wrong one.
    Returns candidate index → Real.app window.
    """
    cache = read_json(PAIRS) or {}
    known = cache.get(kind, {})
    by_wid = {int(w["wid"]): w for w in wins}
    out, used = {}, set()
    for i, c in enumerate(cands):
        wid = known.get(str(c.get("id", c.get("folder"))))
        w = by_wid.get(wid) if wid is not None else None
        f = frame_of(c)
        if w and wid not in used and (f is None or _same_frame(f, w.get("bounds"))):
            out[i] = w
            used.add(wid)

    def score(c, w):
        s = 0
        if _same_frame(frame_of(c), w.get("bounds")):
            s += 2
        if title_match(c, w.get("title")):
            s += 3
        return s

    changed = True
    while changed:  # take the clearest pair, then look again without it
        changed = False
        best = None
        for i, c in enumerate(cands):
            if i in out:
                continue
            scores = sorted(((score(c, w), int(w["wid"])) for w in wins if int(w["wid"]) not in used), reverse=True)
            if not scores or scores[0][0] == 0 or (len(scores) > 1 and scores[1][0] == scores[0][0]):
                continue
            # the window must not fit another candidate just as well
            wid = scores[0][1]
            rivals = [k for k, o in enumerate(cands) if k != i and k not in out and score(o, by_wid[wid]) >= scores[0][0]]
            if rivals:
                continue
            if best is None or scores[0][0] > best[0]:
                best = (scores[0][0], i, wid)
        if best:
            _s, i, wid = best
            out[i] = by_wid[wid]
            used.add(wid)
            changed = True

    fresh = {str(c.get("id", c.get("folder"))): int(out[i]["wid"]) for i, c in enumerate(cands) if i in out}
    if fresh != known:
        write_json(PAIRS, {**cache, kind: fresh})
    return out


def chrome_window_profiles(live: list[dict]) -> dict[int, tuple[str, dict]]:
    """Live Chrome window id → (profile dir, its window in that profile's session file), by shared URLs."""
    candidates = [(prof, w) for prof in chrome_snss.profiles() for w in chrome_snss.read_windows(prof)]
    out = {}
    for lw in live:
        urls = set(lw["urls"])
        best = max(candidates, key=lambda c: _jaccard(urls, {t["url"] for t in c[1]["tabs"]}), default=None)
        if best and _jaccard(urls, {t["url"] for t in best[1]["tabs"]}) >= 0.5:
            out[lw["id"]] = best
    return out


def located_windows(layout: Layout, old: dict | None = None) -> dict:
    """The windows on the Space's desktops, with what ctx needs to bring each back."""
    old = old or {}
    res = {"chrome": [], "vscode": [], "finder": []}

    live = chrome_live_windows()
    if live:
        pairs = pair_windows("chrome", live, layout.of_app("com.google.Chrome"), lambda c: _xywh(c["bounds"]),
                             lambda c, t: bool(t and c.get("title") and t.startswith(c["title"])))
        profiles = None
        for i, c in enumerate(live):
            n = layout.desktop_of(pairs.get(i))
            if not n:
                continue
            if profiles is None:
                profiles = chrome_window_profiles(live)
            prof, sw = profiles.get(c["id"], (None, None))
            tabs = sw["tabs"] if sw else [{"url": u, "title": "", "pinned": False} for u in c["urls"]]
            res["chrome"].append({"profile": prof, "tabs": tabs, "selected": sw["selected"] if sw else 0,
                                  "bounds": c["bounds"], "desktop": n, "wid": pairs[i]["wid"], "cid": c["id"],
                                  "live_id": c["id"]})

    old_vscode = {v.get("folder"): v for v in old.get("vscode", [])}
    by_kind: dict[str, list[dict]] = {}
    for st in vscode_open_windows():
        by_kind.setdefault(editor_kind(st.get("app")), []).append(st)
    for kind, states in by_kind.items():
        wins = layout.of_app(EDITORS[kind]["bundle"])
        pairs = pair_windows(kind, states, wins, lambda c: None, lambda c, t: vscode_title_matches(t, c["folder"]))
        # A title macOS did not show (the window has not been on screen since Real started): if one window and one
        # folder are left over, they belong together.
        rest_c = [i for i in range(len(states)) if i not in pairs]
        rest_w = [w for w in wins if w not in pairs.values()]
        if len(rest_c) == 1 and len(rest_w) == 1:
            pairs[rest_c[0]] = rest_w[0]
        for i, st in enumerate(states):
            folder = st["folder"]
            w = pairs.get(i)
            n = layout.desktop_of(w)
            prev = old_vscode.get(folder)
            if not w and prev and prev.get("desktop"):
                n = prev["desktop"]  # not seen yet: it stays where it was saved
            if not n:
                continue
            entry = {"folder": folder, "app": kind, "desktop": n, "terminals": st.get("terminals", [])}
            if st.get("editors") is not None:
                entry["editors"] = st["editors"]
            frame = (w or {}).get("bounds") or (prev or {}).get("frame")
            if frame:
                entry["frame"] = frame
            if w:
                entry["wid"] = w["wid"]
            res["vscode"].append(entry)

    try:
        finder = finder_windows()
    except CtxError:
        finder = []
    if finder:
        # Finder's window id is the macOS window number, so its windows pair exactly.
        by_wid = {int(w["wid"]): w for w in layout.of_app("com.apple.finder")}
        for f in finder:
            w = by_wid.get(f["id"])
            n = layout.desktop_of(w)
            if n:
                res["finder"].append({"path": f["path"], "frame": _xywh(f["bounds"]), "desktop": n,
                                      "wid": f["id"], "live_id": f["id"]})
    return res


def desktop_view(ctx: dict, snap: dict | None) -> dict:
    """The saved Space by desktop, whatever version its snapshot is: what Enter opens and what the sidebar lists.

    Saved before desktops: everything is on desktop 1. Never saved: its folders in VS Code and a new window of its
    Chrome profile, which is what Enter opens for it.
    """
    if snap and snap.get("version") == 2:
        return snap
    old = snap or {}
    profile = ctx.get("chrome_profile")
    windows = [{**w, "profile": profile, "desktop": 1} for w in old.get("chrome", {}).get("windows", [])]
    if not windows and profile:
        windows = [{"profile": profile, "tabs": [], "selected": 0, "desktop": 1}]
    saved = {v.get("folder"): v for v in old.get("vscode", [])}
    vscode = [{**saved.get(f, {}), "folder": f, "app": editor_kind(vscode_state(f).get("app")), "desktop": 1}
              for f in ctx["folders"]]
    return {"name": ctx["name"], "version": 2, "saved_at": old.get("saved_at"),
            "chrome": {"profile": profile, "windows": windows}, "vscode": vscode, "finder": []}


def open_windows(view: dict, live: list[dict], profile: str | None = None, loose: bool = False) -> dict:
    """Which saved windows are open now: {"chrome": {index: Chrome window id}, "vscode": {folder}, "finder": {index: id}}.

    A Chrome window is known by the id it had when it was saved or opened, else by its tabs. `loose` (Enter, which must
    not open a second copy) also takes, for a Space saved by its Chrome profile, any other open window of that profile,
    and for a saved window without tabs any window of its profile. Close does not: it closes only what it knows.
    """
    saved = view.get("chrome", {}).get("windows", [])
    by_id = {w["id"]: w for w in live}
    chrome = {i: w["cid"] for i, w in enumerate(saved) if w.get("cid") in by_id}
    for i, w in enumerate(saved):
        if i in chrome:
            continue
        urls = {t["url"] for t in w.get("tabs", [])}
        best = max((lw for lw in live if lw["id"] not in chrome.values()), key=lambda lw: _jaccard(urls, set(lw["urls"])), default=None)
        if best and _jaccard(urls, set(best["urls"])) >= 0.5:
            chrome[i] = best["id"]
    if loose and live:
        for i, w in enumerate(saved):
            prof = w.get("profile") or profile
            if i in chrome or not prof or (w.get("tabs") and not profile):
                continue
            rest = [x["live_id"] for x in chrome_profile_windows(prof) if x["live_id"] not in chrome.values()]
            if rest:
                chrome[i] = rest[0]
    paths = [f["path"] for f in view.get("finder", [])]
    try:
        wins = finder_windows() if paths else []
    except CtxError:
        wins = []
    finder = {}
    for i, path in enumerate(paths):
        fid = next((w["id"] for w in wins if w["path"] == path and w["id"] not in finder.values()), None)
        if fid is not None:
            finder[i] = fid
    folders = {v["folder"] for v in view.get("vscode", []) if vscode_window_open(v["folder"])}
    return {"chrome": chrome, "finder": finder, "vscode": folders}


def loose_profile(ctx: dict, snap: dict | None) -> str | None:
    """The profile whose open windows all count as the Space's: only for a Space not saved by desktop."""
    return None if snap and snap.get("version") == 2 else ctx.get("chrome_profile")


def live_chrome() -> list[dict]:
    try:
        return chrome_live_windows()
    except CtxError:
        return []  # Chrome could not be asked


def pending_path(name: str) -> Path:
    return BASE / f"{PENDING_PREFIX}{name}.json"


def pending_close(name: str) -> list[dict]:
    """Windows a Close left open because of unsaved files, while they are still open."""
    p = read_json(pending_path(name)) or {}
    need = [n for n in p.get("need", []) if vscode_window_open(n.get("folder", ""))]
    if not need:
        pending_path(name).unlink(missing_ok=True)
    return need


# ---------------------------------------------------------------- commands

def snapshot_path(name: str) -> Path:
    return SNAPSHOTS / f"{name}.json"


def summarize(snap: dict | None) -> str:
    if not snap:
        return "not saved"
    wins = snap.get("chrome", {}).get("windows", [])
    tabs = sum(len(w["tabs"]) for w in wins)
    claude = sum(len(v.get("terminals", [])) for v in snap.get("vscode", []))
    parts = []
    if snap.get("version") == 2:
        n = len(wins) + len(snap.get("vscode", [])) + len(snap.get("finder", []))
        desks = len(desktop_numbers(snap))
        parts.append(f"{desks} desktop{'s' if desks != 1 else ''}, {n} window{'s' if n != 1 else ''}")
    if snap.get("chrome", {}).get("profile") or wins:
        parts.append(f"{len(wins)} Chrome window{'s' if len(wins) != 1 else ''}, {tabs} tabs")
    parts.append(f"{claude} Claude session{'s' if claude != 1 else ''}")
    return "; ".join(parts)


def desktop_numbers(snap: dict | None) -> list[int]:
    """The desktop numbers of a snapshot, in order: those with windows and those added by hand (a v1 snapshot is one)."""
    if not snap:
        return []
    entries = snap.get("chrome", {}).get("windows", []) + snap.get("vscode", []) + snap.get("finder", [])
    return sorted({e.get("desktop") or 1 for e in entries} | set(snap.get("desktops") or [])) or [1]


def build_desktop_snapshot(name: str, ctx: dict, layout: Layout, old: dict) -> tuple[dict, list]:
    loc = located_windows(layout, old)
    notes = []
    if not any(loc.values()):
        return {}, ["no windows on the Space's desktops, kept the saved state"]
    for v in loc["vscode"]:
        if "wid" in v and not vscode_request(v["folder"], "snapshot"):
            notes.append(f"{EDITORS[v['app']]['name']} {Path(v['folder']).name}: the window did not answer, used its last snapshot")
            continue
        fresh = read_json(VSCODE_STATE / f"{folder_key(v['folder'])}.json") or {}
        v["terminals"] = fresh.get("terminals", v["terminals"])
        if fresh.get("editors") is not None:
            v["editors"] = fresh["editors"]
    snap = {
        "name": name,
        "version": 2,
        "saved_at": now_iso(),
        "here": layout.here or old.get("here"),  # the desktop the user was on last
        "chrome": {"profile": ctx.get("chrome_profile"),
                   "windows": [{k: x for k, x in w.items() if k != "live_id"} for w in loc["chrome"]]},
        "vscode": loc["vscode"],
        "finder": [{k: x for k, x in f.items() if k != "live_id"} for f in loc["finder"]],
    }
    # Desktops the user keeps in the list, with windows or not.
    kept = [n for n in old.get("desktops") or [] if n <= len(layout.desktops)]
    if kept:
        snap["desktops"] = kept
    return snap, notes


def follow_chrome(snap: dict) -> dict:
    """A by-desktop snapshot without its desktops: the saved Chrome windows that are open now, with the tabs they show."""
    live = {w["id"]: w for w in live_chrome() if w["urls"]}
    mine = [live[w["cid"]] for w in snap.get("chrome", {}).get("windows", []) if w.get("cid") in live]
    if not mine:
        return {}
    profiles = chrome_window_profiles(mine)
    windows = []
    for w in snap["chrome"]["windows"]:
        c = live.get(w.get("cid"))
        if c:
            prof, sw = profiles.get(c["id"], (None, None))
            w = {**w, "profile": prof or w.get("profile"), "bounds": c["bounds"], "selected": sw["selected"] if sw else 0,
                 "tabs": sw["tabs"] if sw else [{"url": u, "title": "", "pinned": False} for u in c["urls"]]}
        windows.append(w)
    return {**snap, "saved_at": now_iso(), "chrome": {**snap["chrome"], "windows": windows}}


def build_snapshot(name: str, windows: list | None = None) -> tuple[dict, list]:
    ctx = get_context(name)
    old = read_json(snapshot_path(name)) or {}
    layout = Layout(name)
    if layout.active:
        return build_desktop_snapshot(name, ctx, layout, old)
    if old.get("version") == 2:
        # Saved by desktop while Real.app showed the Space on its desktops; without them ctx cannot tell which
        # windows are new in the Space, so the list stays as it is; only the tabs of its open Chrome windows follow.
        followed = follow_chrome(old)
        if followed:
            return followed, []
        return {}, ["the Space was saved by desktop; kept that state (Real.app does not show its desktops now)"]
    notes = []

    profile = ctx.get("chrome_profile")
    if windows is None:
        windows = chrome_profile_windows(profile)
    if profile and not windows:
        windows = old.get("chrome", {}).get("windows", [])
        notes.append("Chrome: no open windows, kept the tabs saved before")

    windows = [{**{k: v for k, v in w.items() if k != "live_id"}, **({"cid": w["live_id"]} if w.get("live_id") else {})}
               for w in windows]

    vscode = []
    old_vscode = {v.get("folder"): v for v in old.get("vscode", [])}
    for folder in ctx["folders"]:
        entry = {"folder": folder}
        if vscode_window_open(folder):
            if not vscode_request(folder, "snapshot"):
                notes.append(f"VS Code {Path(folder).name}: the window did not answer, used its last snapshot")
            frame = vscode_window_frame(folder)
        else:
            frame = None
        frame = frame or old_vscode.get(folder, {}).get("frame")
        entry["terminals"] = vscode_state(folder).get("terminals", [])
        if frame:
            entry["frame"] = frame
        vscode.append(entry)

    snap = {
        "name": name,
        "saved_at": now_iso(),
        "chrome": {"profile": profile, "windows": windows},
        "vscode": vscode,
    }
    return snap, notes


def do_save(name: str, quiet: bool = False) -> dict:
    ctx = get_context(name)
    if pending_close(name):
        if not quiet:
            print(f"{ctx['title']}: Close is waiting for windows with unsaved files; kept the saved state")
        return read_json(snapshot_path(name)) or {}
    old = read_json(snapshot_path(name))
    snap, notes = build_snapshot(name)
    if not snap:
        if not quiet:
            print(f"{ctx['title']}: " + "; ".join(notes))
        return read_json(snapshot_path(name)) or {}
    if not replace_snapshot(name, old, snap):
        return read_json(snapshot_path(name)) or {}
    if not quiet:
        print(f"Saved {ctx['title']}: {summarize(snap)}")
        for n in notes:
            print(f"  {n}")
    return snap


HISTORY_KEEP = 30
BUSY_TTL = 120  # seconds a close/open may hold the busy mark


def busy_path(name: str) -> Path:
    return BASE / f".busy-{name}"


def is_busy(name: str) -> bool:
    try:
        return time.time() - busy_path(name).stat().st_mtime < BUSY_TTL
    except OSError:
        return False


class busy:
    """Mark a context as busy (close/open in progress) so autosave leaves it alone."""

    def __init__(self, name: str):
        self.path = busy_path(name)

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(now_iso())

    def __exit__(self, *exc):
        try:
            self.path.unlink()
        except OSError:
            pass


VOLATILE_TERMINAL_KEYS = {"title"}  # Claude puts a status glyph in the terminal title
HISTORY_EVERY = 300  # seconds between history copies


def snapshot_body(snap: dict | None) -> str:
    body = {k: v for k, v in (snap or {}).items() if k not in ("saved_at", "here")}
    body["vscode"] = [
        {**v, "terminals": [{k: x for k, x in t.items() if k not in VOLATILE_TERMINAL_KEYS} for t in v.get("terminals", [])]}
        for v in body.get("vscode", [])
    ]
    return json.dumps(body, sort_keys=True, ensure_ascii=False)


def keep_history(name: str, snap: dict) -> None:
    d = SNAPSHOTS / "history" / name
    d.mkdir(parents=True, exist_ok=True)
    files = sorted(d.glob("*.json"))
    if files and time.time() - files[-1].stat().st_mtime < HISTORY_EVERY:
        return
    write_json(d / f"{datetime.now().strftime('%Y%m%d-%H%M%S')}.json", snap)
    for old in sorted(d.glob("*.json"))[:-HISTORY_KEEP]:
        old.unlink(missing_ok=True)


def do_autosave(quiet: bool = False, only: str | None = None) -> list[str]:
    """Save every context whose windows are open, only when something changed. Returns the saved names."""
    saved = []
    m = desktop_map()
    for name in load_config():
        if only and name != only:
            continue
        if is_busy(name) or pending_close(name):
            continue
        ctx = get_context(name)
        old = read_json(snapshot_path(name))
        layout = Layout(name, m)
        if layout.busy:
            continue
        if layout.active:
            snap, _ = build_snapshot(name)
            if not snap:
                continue  # nothing on its desktops: keep the last snapshot as it is
        elif (old or {}).get("version") == 2:
            snap, _ = build_snapshot(name)
            if not snap:
                continue
        else:
            windows = chrome_profile_windows(ctx.get("chrome_profile")) if ctx.get("chrome_profile") else []
            if not windows and not any(vscode_window_open(f) for f in ctx["folders"]):
                continue  # nothing open: keep the last snapshot as it is
            snap, _ = build_snapshot(name, windows)
            if not snap:
                continue
        if snapshot_body(snap) == snapshot_body(old):
            # Only the desktop the user is on changed: keep it without a history copy.
            if old and snap.get("here") != old.get("here"):
                replace_snapshot(name, old, {**old, "here": snap.get("here")})
            continue
        if is_busy(name):  # a close/open started while we looked
            continue
        if not replace_snapshot(name, old, snap):  # the user edited the list while we looked
            continue
        keep_history(name, snap)
        saved.append(name)
    if not quiet:
        print("autosaved: " + (", ".join(saved) if saved else "nothing changed"))
    return saved


def do_close(name: str, dry_run: bool = False, as_json: bool = False) -> None:
    if dry_run:
        return _do_close(name, dry_run, as_json)
    with busy(name):
        return _do_close(name, dry_run, as_json)


def _need_entry(kind: str, folder: str, why: dict) -> dict:
    entry = {"kind": kind, "app": EDITORS[kind]["name"], "folder": folder, "title": Path(folder).name,
             "files": why.get("files", [])}
    if why.get("reason"):
        entry["reason"] = why["reason"]
    return entry


def _do_close(name: str, dry_run: bool = False, as_json: bool = False) -> None:
    ctx = get_context(name)
    out = sys.stderr if as_json else sys.stdout
    if not dry_run:
        pending_path(name).unlink(missing_ok=True)
        do_save(name, quiet=as_json)
    closed, need = 0, []
    layout = Layout(name)
    if layout.active:
        loc = located_windows(layout, read_json(snapshot_path(name)))
        label = "would close" if dry_run else "closing"
        print(f"{label} {len(loc['chrome'])} Chrome, {len(loc['vscode'])} VS Code, {len(loc['finder'])} Finder window(s)", file=out)
        if not dry_run:
            chrome_close_windows([w["live_id"] for w in loc["chrome"]])
            finder_close([f["live_id"] for f in loc["finder"]])
            closed += len(loc["chrome"]) + len(loc["finder"])
        editors = [(v["app"], v["folder"]) for v in loc["vscode"] if vscode_window_open(v["folder"])]
    elif (read_json(snapshot_path(name)) or {}).get("version") == 2:
        # Saved by desktop, opened on one desktop (no desktops now): the saved windows are found by what they show.
        snap = read_json(snapshot_path(name))
        found = open_windows(snap, live_chrome())
        print(f"closing {len(found['chrome'])} Chrome and {len(found['finder'])} Finder window(s) saved for this Space", file=out)
        if not dry_run:
            chrome_close_windows(list(found["chrome"].values()))
            finder_close(list(found["finder"].values()))
            closed += len(found["chrome"]) + len(found["finder"])
        editors = [(v.get("app", "code"), v["folder"]) for v in snap.get("vscode", []) if vscode_window_open(v["folder"])]
    else:
        profile = ctx.get("chrome_profile")
        if profile:
            mine, ambiguous = match_profile_windows(profile, chrome_live_windows())
            label = "would close" if dry_run else "closing"
            print(f"Chrome ({profile}): {label} {len(mine)} window(s)", file=out)
            for w in mine:
                print(f"  window {w['id']}: {len(w['urls'])} tabs, match {w['score']}", file=out)
            for w in ambiguous:
                print(f"  left open, could belong to another profile: window {w['id']} ({len(w['urls'])} tabs)", file=out)
            if not dry_run:
                chrome_close_windows([w["id"] for w in mine])
                closed += len(mine)
        editors = []
        for folder in ctx["folders"]:
            if vscode_window_open(folder):
                editors.append((editor_kind(vscode_state(folder).get("app")), folder))
            else:
                print(f"VS Code {Path(folder).name}: not open", file=out)

    for kind, folder in editors:
        fname = f"{EDITORS[kind]['name']} {Path(folder).name}"
        if dry_run:
            print(f"{fname}: would close the window", file=out)
            continue
        why = vscode_close(folder)
        if why is None:
            closed += 1
            print(f"{fname}: closed", file=out)
        else:
            need.append(_need_entry(kind, folder, why))
            print(f"{fname}: left open, " + (f"{len(why['files'])} unsaved file(s)" if why["files"] else why.get("reason", "")), file=out)

    if need and not dry_run:
        write_json(pending_path(name), {"at": now_iso(), "need": need})
    summary = f"Closed {closed} window{'s' if closed != 1 else ''}"
    if need:
        summary += f"; {len(need)} need{'s' if len(need) == 1 else ''} you (unsaved changes)"
    print(summary, file=out)
    if as_json:
        print(json.dumps({"ok": True, "summary": summary, "closed": closed, "need": need}, ensure_ascii=False))


def do_close_window(name: str, folder: str, save: bool, as_json: bool = False) -> None:
    """Close one window that a Close left open (Save All and Close); the Close is done when none is left."""
    get_context(name)
    folder = os.path.abspath(os.path.expanduser(folder))
    kind = editor_kind(vscode_state(folder).get("app"))
    why = vscode_close(folder, save=save) if vscode_window_open(folder) else None
    p = read_json(pending_path(name)) or {}
    rest = [n for n in p.get("need", []) if n.get("folder") != folder]
    if why:
        rest.append(_need_entry(kind, folder, why))
    if rest:
        write_json(pending_path(name), {**p, "need": rest})
    else:
        pending_path(name).unlink(missing_ok=True)
    summary = f"{EDITORS[kind]['name']} {Path(folder).name}: " + ("closed" if why is None else "still open")
    if as_json:
        print(json.dumps({"ok": why is None, "summary": summary, "need": [n for n in rest if vscode_window_open(n["folder"])]},
                         ensure_ascii=False))
    else:
        print(summary)


def do_show_window(name: str, folder: str) -> None:
    """Bring one of the Space's VS Code windows forward; macOS switches to its desktop."""
    get_context(name)
    folder = os.path.abspath(os.path.expanduser(folder))
    if not vscode_window_open(folder):
        raise CtxError(f"{Path(folder).name} is not open")
    vscode_open_folder(folder, editor_kind(vscode_state(folder).get("app")))
    print(f"Showed {Path(folder).name}")


def do_open(name: str, desktop: int | None = None, as_json: bool = False) -> None:
    with busy(name):
        result = _do_open(name, desktop)
    if as_json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(result["summary"])


def _open_editor(entry: dict, live: set, bring_forward: bool) -> None:
    """Open the folder's window, or (already open) bring it forward; its Claude terminals resume."""
    folder, kind, frame = entry["folder"], entry.get("app", "code"), entry.get("frame")
    is_open = vscode_window_open(folder)
    if is_open and not bring_forward:
        return
    if not is_open and not Path(folder).is_dir():
        raise CtxError(f"{_home_short(folder)} is gone")
    state = vscode_state(folder)
    terms = state.get("terminals", [])
    from_snapshot = not terms and bool(entry.get("terminals"))
    if from_snapshot:
        terms = entry["terminals"]  # the window forgot them; the snapshot still has them
    if is_open:
        vscode_open_folder(folder, kind)
        if any(t.get("sessionId") not in live for t in terms):
            vscode_request(folder, "restore", terminals=terms)
        return
    if from_snapshot:
        write_json(VSCODE_STATE / f"{folder_key(folder)}.json",
                   {**state, "folder": folder, "extHostPid": None, "terminals": terms})
    vscode_open_folder(folder, kind)
    if frame:
        vscode_set_window_frame(folder, frame, kind=kind)


def _names(entries: list[str]) -> str:
    """"Chrome, VS Code api and Finder docs"; several Chrome windows are counted."""
    n = entries.count("Chrome")
    out = ([f"{n} Chrome windows" if n > 1 else "Chrome"] if n else []) + [e for e in entries if e != "Chrome"]
    return out[0] if len(out) == 1 else ", ".join(out[:-1]) + " and " + out[-1]


def _do_open(name: str, desktop: int | None = None) -> dict:
    """Bring the Space's open windows forward and open the saved ones that are missing. desktop=n (Real.app shows the
    Space's n-th desktop): only the missing ones of that desktop; a window that is open elsewhere stays there."""
    ctx = get_context(name)
    raw = read_json(snapshot_path(name))
    view = desktop_view(ctx, raw)
    pending_path(name).unlink(missing_ok=True)
    live = chrome_live_windows() if view["chrome"]["windows"] else []
    found = open_windows(view, live, loose_profile(ctx, raw), loose=True)
    opened, front, failed = [], [], []

    def here(entry: dict) -> bool:
        return desktop is None or (entry.get("desktop") or 1) == desktop

    def attempt(label: str, is_open: bool, action) -> None:
        try:
            action()
            (front if is_open else opened).append(label)
        except (CtxError, subprocess.CalledProcessError) as e:
            failed.append(f"{label}: {e}")

    if desktop is None:  # what is open first, so a window that opens now ends up on top
        if found["chrome"]:
            attempt("Chrome", True, lambda: chrome_focus_windows(list(found["chrome"].values())))
            if front:
                front += ["Chrome"] * (len(found["chrome"]) - 1)
        if found["finder"]:
            attempt("Finder", True, lambda: finder_focus(list(found["finder"].values())))

    new_ids = {}
    for i, w in enumerate(view["chrome"]["windows"]):
        if i in found["chrome"] or not here(w):
            continue
        prof = w.get("profile") or ctx.get("chrome_profile") or "Default"

        def open_one(i=i, w=w, prof=prof):
            new_ids[i] = chrome_open_window(prof, [t["url"] for t in w.get("tabs", [])], w.get("selected", 0), w.get("bounds"))
        attempt("Chrome", False, open_one)
        time.sleep(0.8)
    if raw and any(new_ids.values()) and len(raw.get("chrome", {}).get("windows", [])) == len(view["chrome"]["windows"]):
        # Remember which window it is: a page that redirects (a sign-in) must not make the next Enter open it again.
        windows = [{**w, "cid": new_ids[i]} if new_ids.get(i) else w for i, w in enumerate(raw["chrome"]["windows"])]
        replace_snapshot(name, raw, {**raw, "chrome": {**raw["chrome"], "windows": windows}})

    claude = live_claude_ids()
    for v in view["vscode"]:
        is_open = v["folder"] in found["vscode"]
        if here(v) and (desktop is None or not is_open):
            attempt(f"{EDITORS[v.get('app', 'code')]['name']} {Path(v['folder']).name}", is_open,
                    lambda v=v: _open_editor(v, claude, bring_forward=True))
    for i, f in enumerate(view.get("finder", [])):
        if i not in found["finder"] and here(f):
            attempt(f"Finder {Path(f['path']).name}", False, lambda f=f: finder_open(f["path"], f.get("frame")))

    if failed and not opened and not front:
        raise CtxError("; ".join(failed))
    parts = []
    if opened:
        parts.append(f"Opened {_names(opened)}.")
        if front:
            parts.append(f"Already open, now in front: {_names(front)}.")
    elif front:
        parts.append(f"Nothing new to open: {_names(front)} {'was' if len(front) == 1 else 'were'} open already, now in front.")
    elif desktop is None:
        parts.append("No saved windows. Add some with + next to Windows.")
    if failed:
        parts.append("Could not open " + "; ".join(failed) + ".")
    return {"ok": True, "summary": " ".join(parts), "opened": len(opened), "front": len(front), "failed": failed}


# ---------------------------------------------------------------- edit the saved windows

def keyed(view: dict) -> list[tuple[str, str, dict]]:
    """Every saved window with a key that names it while its tabs and desktop change: (key, list, entry)."""
    out, seen = [], set()
    for w in view.get("chrome", {}).get("windows", []):
        tabs = "\n".join(t["url"] for t in w.get("tabs", []))
        out.append((w.get("id") or (f"chrome:{w['cid']}" if w.get("cid") else "chrome:" + folder_key(tabs)), "chrome", w))
    out += [(f"{v.get('app', 'code')}:{v['folder']}", "vscode", v) for v in view.get("vscode", [])]
    out += [(f"finder:{f['path']}", "finder", f) for f in view.get("finder", [])]
    for i, (key, kind, entry) in enumerate(out):
        k, n = key, 2
        while k in seen:
            k, n = f"{key}#{n}", n + 1
        seen.add(k)
        out[i] = (k, kind, entry)
    return out


def web_url(text) -> str:
    """A web address as typed ("github.com/acme"), or an error. Only http and https: the text goes to Chrome."""
    url = str(text or "").strip()
    if url and "://" not in url:
        url = ("http://" if url.split("/")[0].split(":")[0] in ("localhost", "127.0.0.1") else "https://") + url
    try:
        parts = urlsplit(url)
        ok = parts.scheme in ("http", "https") and (parts.hostname or "-")[0].isalnum() and parts.port != 0 and url.isprintable() and " " not in url
    except ValueError:  # "javascript:…": not a port
        ok = False
    if not ok:
        raise CtxError("Type a web address, such as github.com")
    return url


REMOVED_KEEP = 20


def edit_snapshot(ctx: dict, snap: dict, op: dict) -> dict:
    """Change a by-desktop snapshot in place. Returns {"summary", "undo": the edit that takes it back}."""
    lists = {"chrome": snap["chrome"]["windows"], "vscode": snap["vscode"], "finder": snap["finder"]}
    count = len(snap["desktops"])
    act = op.get("op")

    def find(key):
        for k, kind, entry in keyed(snap):
            if k == key:
                return kind, entry
        raise CtxError("That window is not in the list any more")

    def title(kind, entry):
        return {"chrome": "Chrome window", "vscode": Path(entry.get("folder", "")).name, "finder": Path(entry.get("path", "")).name}[kind]

    def drop(record):
        token = uuid.uuid4().hex[:12]
        removed = snap.setdefault("removed", {})
        removed[token] = record
        while len(removed) > REMOVED_KEEP:
            removed.pop(next(iter(removed)))
        return {"op": "restore", "token": token}

    def number(value, most):
        n = value if isinstance(value, int) and not isinstance(value, bool) else 0
        if not 1 <= n <= most:
            raise CtxError("That desktop is not in the list any more")
        return n

    def is_empty(n):
        return not any(e.get("desktop", 1) == n for _, _, e in keyed(snap))

    def shift(start, by):
        for _, _, e in keyed(snap):
            if e.get("desktop", 1) >= start:
                e["desktop"] += by

    if act == "remove":
        kind, entry = find(op.get("key"))
        i = next(i for i, e in enumerate(lists[kind]) if e is entry)
        lists[kind].pop(i)
        return {"summary": f"Removed {title(kind, entry)}", "undo": drop({"list": kind, "index": i, "entry": entry})}

    if act == "restore":
        rec = (snap.get("removed") or {}).get(op.get("token"))
        if not rec:
            raise CtxError("Too late to undo: the Space was opened or saved since")
        if "tab" in rec:
            _, w = find(rec["window"])
            w["tabs"].insert(min(rec["index"], len(w["tabs"])), rec["tab"])
            w["selected"] = min(rec["selected"], len(w["tabs"]) - 1)
        else:
            entry = rec["entry"]
            if rec["list"] == "vscode" and any(v["folder"] == entry["folder"] for v in lists["vscode"]):
                raise CtxError(f"{title('vscode', entry)} is in the list already")
            entry["desktop"] = min(entry.get("desktop") or 1, count)
            lists[rec["list"]].insert(rec["index"], entry)
        snap["removed"].pop(op["token"])
        return {"summary": "Put back", "undo": None}

    if act == "remove-tab":
        kind, w = find(op.get("key"))
        tabs = w["tabs"] if kind == "chrome" else []
        i, url = op.get("tab"), op.get("url")
        if not (isinstance(i, int) and 0 <= i < len(tabs) and tabs[i]["url"] == url):
            i = next((j for j, t in enumerate(tabs) if t["url"] == url), None)
        if i is None:
            raise CtxError("That tab is not in the list any more")
        if len(tabs) == 1:
            return edit_snapshot(ctx, snap, {"op": "remove", "key": op["key"]})  # the last tab: the window goes
        rec = {"window": op["key"], "index": i, "tab": tabs[i], "selected": w.get("selected", 0)}
        tabs.pop(i)
        if w.get("selected", 0) > i or w.get("selected", 0) >= len(tabs):
            w["selected"] = max(0, w.get("selected", 0) - 1)
        return {"summary": "Removed the tab", "undo": drop(rec)}

    if act == "add-tab":
        kind, w = find(op.get("key"))
        if kind != "chrome":
            raise CtxError("Only a Chrome window has tabs")
        url = web_url(op.get("url"))
        w.setdefault("tabs", []).append({"url": url, "title": "", "pinned": False})
        return {"summary": "Added the tab", "undo": {"op": "remove-tab", "key": op["key"], "tab": len(w["tabs"]) - 1, "url": url}}

    if act == "add":
        n = number(op.get("desktop", count), count)
        kind = op.get("kind")
        if kind == "chrome":
            url = web_url(op.get("url"))
            key = "chrome:" + uuid.uuid4().hex[:12]
            lists["chrome"].append({"id": key, "profile": ctx.get("chrome_profile"), "selected": 0, "desktop": n,
                                    "tabs": [{"url": url, "title": "", "pinned": False}]})
            return {"summary": f"Added {urlsplit(url).hostname}", "undo": {"op": "remove", "key": key}}
        if kind not in ("code", "cursor", "finder"):
            raise CtxError("Unknown kind of window")
        folder = os.path.expanduser(str(op.get("folder") or "").strip())
        if not os.path.isabs(folder) or not os.path.isdir(folder):
            raise CtxError(f"{op.get('folder') or 'That'} is not a folder on this Mac")
        folder = os.path.normpath(folder)
        if kind == "finder":
            if any(f["path"] == folder for f in lists["finder"]):
                raise CtxError(f"{Path(folder).name} is in the list already")
            lists["finder"].append({"path": folder, "frame": None, "desktop": n})
        else:
            if not Path(EDITORS[kind]["cli"]).exists():
                raise CtxError(f"{EDITORS[kind]['name']} is not installed")
            if any(v["folder"] == folder for v in lists["vscode"]):
                raise CtxError(f"{Path(folder).name} is in the list already")
            lists["vscode"].append({"folder": folder, "app": kind, "desktop": n, "terminals": []})
        return {"summary": f"Added {Path(folder).name}", "undo": {"op": "remove", "key": f"{kind}:{folder}"}}

    if act == "move":
        kind, entry = find(op.get("key"))
        n = number(op.get("desktop"), count + 1)
        before = entry.get("desktop") or 1
        entry["desktop"] = n
        undo = {"op": "move", "key": op["key"], "desktop": before}
        if n > count:
            snap["desktops"].append(n)
            undo["drop"] = n
        if op.get("drop") == count and count > 1 and is_empty(count):
            snap["desktops"].pop()  # undo of a move to a new desktop
        return {"summary": f"Moved {title(kind, entry)} to Desktop {n}", "undo": undo}

    if act == "add-desktop":
        n = number(op.get("desktop", count + 1), count + 1)
        shift(n, 1)
        snap["desktops"].append(count + 1)
        return {"summary": f"Added Desktop {n}", "undo": {"op": "remove-desktop", "desktop": n}}

    if act == "remove-desktop":
        n = number(op.get("desktop"), count)
        if count == 1 or not is_empty(n):
            raise CtxError(f"Desktop {n} has windows: move or remove them first" if count > 1 else "A Space has at least one desktop")
        shift(n, -1)
        snap["desktops"].pop()
        return {"summary": f"Removed Desktop {n}", "undo": {"op": "add-desktop", "desktop": n}}

    raise CtxError("Unknown edit")


def do_edit(name: str, text: str) -> None:
    """Change what Enter opens, while the Space is not open on its own desktops (there the windows themselves are it)."""
    ctx = get_context(name)
    try:
        op = json.loads(text)
        assert isinstance(op, dict)
    except (ValueError, AssertionError) as e:
        raise CtxError("the edit must be a JSON object") from e
    layout = Layout(name)
    if is_busy(name) or layout.busy:
        raise CtxError("The Space is opening or closing: try again in a moment")
    if layout.active and any(located_windows(layout).values()):
        raise CtxError("The Space is open: move, open or close its windows instead")
    with snapshot_lock():
        raw = read_json(snapshot_path(name))
        snap = json.loads(json.dumps(desktop_view(ctx, raw)))
        for key, kind, entry in [k for k in keyed(snap) if k[1] == "chrome"]:
            entry["id"] = key  # stays while its tabs change
        if not raw or raw.get("version") != 2:
            # From now on the list decides, not the Chrome profile: remember which of its windows are open.
            found = open_windows(snap, live_chrome(), ctx.get("chrome_profile"), loose=True)
            for i, cid in found["chrome"].items():
                snap["chrome"]["windows"][i].setdefault("cid", cid)
        numbers = desktop_numbers(snap)
        for _, _, entry in keyed(snap):
            entry["desktop"] = numbers.index(entry.get("desktop") or 1) + 1
        snap["here"] = numbers.index(snap["here"]) + 1 if snap.get("here") in numbers else None
        snap["desktops"] = list(range(1, len(numbers) + 1))
        snap.setdefault("finder", [])
        result = edit_snapshot(ctx, snap, op)
        snap["saved_at"] = now_iso()
        if raw:
            keep_history(name, raw)
        write_json(snapshot_path(name), snap)
    print(json.dumps({"ok": True, **result}, ensure_ascii=False))


def do_focus(name: str) -> None:
    """Bring the context's open windows to the front; macOS switches to their desktop."""
    ctx = get_context(name)
    focused = []
    profile = ctx.get("chrome_profile")
    if profile:
        ids = [w["live_id"] for w in chrome_profile_windows(profile)]
        if ids:
            chrome_focus_windows(ids)
            focused.append(f"Chrome {len(ids)}")
    for folder in ctx["folders"]:
        if vscode_window_open(folder):
            vscode_open_folder(folder)  # focuses the existing window
            focused.append(f"VS Code {Path(folder).name}")
    if not focused:
        raise CtxError(f"{ctx['title']}: no open windows to focus")
    print(f"{ctx['title']}: focused " + ", ".join(focused))


def context_live(ctx: dict, layout: Layout | None = None) -> dict:
    layout = layout or Layout(ctx["name"])
    live = live_claude_ids()
    if layout.active:
        try:
            loc = located_windows(layout, read_json(snapshot_path(ctx["name"])))
        except CtxError:
            loc = {"chrome": [], "vscode": [], "finder": []}
        claude = sum(1 for v in loc["vscode"] for t in v.get("terminals", []) if t.get("sessionId") in live)
        return {"chrome_windows": len(loc["chrome"]), "vscode_open": bool(loc["vscode"]), "claude_sessions": claude,
                "window_count": sum(len(x) for x in loc.values())}
    snap = read_json(snapshot_path(ctx["name"])) or {}
    if snap.get("version") == 2:
        found = open_windows(snap, live_chrome())
        claude = sum(1 for f in found["vscode"] for t in vscode_state(f).get("terminals", []) if t.get("sessionId") in live)
        return {"chrome_windows": len(found["chrome"]), "vscode_open": bool(found["vscode"]), "claude_sessions": claude,
                "window_count": sum(len(x) for x in found.values())}
    profile = ctx.get("chrome_profile")
    open_folders = [f for f in ctx["folders"] if vscode_window_open(f)]
    claude = sum(
        1 for f in open_folders for t in vscode_state(f).get("terminals", []) if t.get("sessionId") in live
    )
    try:
        chrome_windows = len(chrome_profile_windows(profile)) if profile else 0
    except CtxError:
        chrome_windows = 0  # Chrome could not be asked; do not fail the whole list
    return {
        "chrome_windows": chrome_windows,
        "vscode_open": bool(open_folders),
        "claude_sessions": claude,
        "window_count": chrome_windows + len(open_folders),
    }


def _home_short(p: str) -> str:
    h = str(HOME)
    return "~" + p[len(h):] if p == h or p.startswith(h + "/") else p


TABS_LISTED = 100


def window_items(ctx: dict, snap: dict | None) -> list[dict]:
    """The Space's windows by desktop, as the sidebar lists them (from the last snapshot, kept current by autosave)."""
    view = desktop_view(ctx, snap)
    found = open_windows(view, live_chrome(), loose_profile(ctx, snap), loose=True)
    items = []
    at = {"chrome": 0, "vscode": 0, "finder": 0}
    for key, lst, e in keyed(view):
        i = at[lst]
        at[lst] += 1
        item = {"key": key, "desktop": e.get("desktop") or 1, "wid": e.get("wid")}
        if lst == "chrome":
            tabs = e.get("tabs", [])
            sel = tabs[min(e.get("selected", 0), len(tabs) - 1)] if tabs else None
            detail = f"{len(tabs)} tab{'s' if len(tabs) != 1 else ''}" if tabs else "new window"
            if sel and (sel.get("title") or len(tabs) == 1):
                detail += f" · {sel.get('title') or urlsplit(sel['url']).hostname or sel['url']}"
            item.update(kind="chrome", title="Chrome", detail=detail, open=i in found["chrome"],
                        tabs=[{"title": t.get("title") or "", "url": t["url"]} for t in tabs[:TABS_LISTED]])
        elif lst == "vscode":
            kind = e.get("app", "code")
            parts = [EDITORS[kind]["name"]]
            if e.get("editors"):
                parts.append(f"{e['editors']} file{'s' if e['editors'] != 1 else ''}")
            n = len(e.get("terminals", []))
            if n:
                parts.append(f"{n} Claude chat{'s' if n != 1 else ''}")
            item.update(kind=kind, title=Path(e["folder"]).name, detail=" · ".join(parts), folder=e["folder"],
                        open=e["folder"] in found["vscode"])
        else:
            item.update(kind="finder", title=Path(e["path"]).name or e["path"], detail=f"Finder · {_home_short(e['path'])}",
                        folder=e["path"], open=i in found["finder"])
        items.append(item)
    items.sort(key=lambda i: i["desktop"])
    return items


def do_list(as_json: bool) -> None:
    out = []
    m = desktop_map()
    for name in load_config():
        ctx = get_context(name)
        snap = read_json(snapshot_path(name))
        layout = Layout(name, m)
        out.append({
            "name": name,
            "title": ctx["title"],
            "live": context_live(ctx, layout),
            "saved_at": snap.get("saved_at") if snap else None,
            "saved_summary": summarize(snap),
            "mode": "desktops" if layout.active else "single",
            "desktops": desktop_numbers(desktop_view(ctx, snap)),
            "here": (layout.here if layout.active else None) or (snap or {}).get("here"),
            "windows": window_items(ctx, snap),
            "need": pending_close(name),
        })
    if as_json:
        print(json.dumps({"contexts": out}, ensure_ascii=False))
        return
    for c in out:
        live = c["live"]
        state = "open" if live["vscode_open"] or live["chrome_windows"] or live.get("window_count") else "closed"
        saved = c["saved_at"] or "never"
        print(f"{c['name']:<14} {state:<7} saved: {saved}  ({c['saved_summary']})")


def do_status(name: str) -> None:
    ctx = get_context(name)
    print(f"{ctx['title']} ({name})")
    live = context_live(ctx)
    print(f"  now: {live['chrome_windows']} Chrome window(s), VS Code {'open' if live['vscode_open'] else 'closed'}, "
          f"{live['claude_sessions']} Claude session(s) running")
    for folder in ctx["folders"]:
        for t in vscode_state(folder).get("terminals", []):
            print(f"    claude {t['sessionId'][:8]}  {t.get('name', '')}  [{t.get('location')}]  {' '.join(t.get('args', []))}")
    snap = read_json(snapshot_path(name))
    print(f"  saved: {snap['saved_at'] if snap else 'never'} ({summarize(snap)})")


def do_init() -> None:
    if CONFIG.exists():
        print(f"Config already exists: {CONFIG}")
        return
    write_json(CONFIG, STARTER_CONFIG)
    print(f"Wrote {CONFIG}")


def do_attach(name: str, session_id: str, agent_name: str | None, cwd: str | None,
              config_dir: str | None = None) -> None:
    """Show a background Claude session in a terminal of the context's VS Code window (claude attach)."""
    ctx = get_context(name)
    if not ctx["folders"]:
        raise CtxError(f"context {name} has no VS Code folder")
    cwd = os.path.abspath(os.path.expanduser(cwd)) if cwd else None
    inside = [f for f in ctx["folders"] if cwd and (cwd == f or cwd.startswith(f.rstrip("/") + "/"))]
    folder = max(inside, key=len) if inside else ctx["folders"][0]
    was_open = vscode_window_open(folder)
    vscode_open_folder(folder)  # opens the window, or brings it forward
    ok = vscode_request(folder, "attach", timeout=8.0 if was_open else 30.0,
                        sessionId=session_id, name=agent_name or session_id[:8], cwd=cwd or folder,
                        configDir=os.path.expanduser(config_dir) if config_dir else None)
    if not ok:
        raise CtxError(f"VS Code {Path(folder).name}: the Contexts extension did not answer")
    print(f"VS Code {Path(folder).name}: attached {agent_name or session_id[:8]}")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="ctx", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    pl = sub.add_parser("list")
    pl.add_argument("--json", action="store_true")
    for c in ("status", "save", "focus"):
        sub.add_parser(c).add_argument("name")
    po = sub.add_parser("open")
    po.add_argument("name")
    po.add_argument("--desktop", type=int, help="open only the windows saved on this desktop of the Space (1, 2, …)")
    po.add_argument("--json", action="store_true", help="print the result as JSON last (what opened, what was open)")
    pe = sub.add_parser("edit", help="change the saved windows of a context that is not open on its desktops")
    pe.add_argument("name")
    pe.add_argument("edit", help="JSON: {op: remove|restore|remove-tab|add-tab|add|move|add-desktop|remove-desktop, …}")
    pc = sub.add_parser("close")
    pc.add_argument("name")
    pc.add_argument("--dry-run", action="store_true", help="show what would be closed")
    pc.add_argument("--json", action="store_true", help="print the result as JSON (windows left open: need)")
    pcw = sub.add_parser("close-window", help="close one VS Code window that Close left open")
    pcw.add_argument("name")
    pcw.add_argument("--folder", required=True)
    pcw.add_argument("--save", action="store_true", help="save its files first")
    pcw.add_argument("--json", action="store_true")
    psw = sub.add_parser("show-window", help="bring one VS Code window of the context forward")
    psw.add_argument("name")
    psw.add_argument("--folder", required=True)
    sub.add_parser("init")
    pas = sub.add_parser("autosave", help="save every context with open windows, if something changed")
    pas.add_argument("--quiet", action="store_true")
    pas.add_argument("--space", help="only this context")
    pa = sub.add_parser("attach", help="show a background Claude session in the context's VS Code window")
    pa.add_argument("name")
    pa.add_argument("session_id")
    pa.add_argument("--agent-name")
    pa.add_argument("--cwd")
    pa.add_argument("--config-dir", help="CLAUDE_CONFIG_DIR of the account that runs the session (default: ~/.claude)")
    pac = sub.add_parser("account", help="which Claude account (CLAUDE_CONFIG_DIR) the context uses")
    pac.add_argument("name")
    g = pac.add_mutually_exclusive_group()
    g.add_argument("--new", action="store_true", help=f"use a separate account in {ACCOUNTS_DIR}/NAME")
    g.add_argument("--set", metavar="DIR", help="use this config dir (created and linked if needed)")
    g.add_argument("--default", action="store_true", help="use the default ~/.claude")
    pacs = sub.add_parser("accounts", help="Claude accounts and the contexts using them")
    pacs.add_argument("--json", action="store_true")
    paf = sub.add_parser("account-for", help="print the CLAUDE_CONFIG_DIR for a folder (empty: default)")
    paf.add_argument("path")
    a = p.parse_args(argv)
    try:
        if a.cmd == "list":
            do_list(a.json)
        elif a.cmd == "status":
            do_status(a.name)
        elif a.cmd == "save":
            do_save(a.name)
        elif a.cmd == "close":
            do_close(a.name, a.dry_run, a.json)
        elif a.cmd == "close-window":
            do_close_window(a.name, a.folder, a.save, a.json)
        elif a.cmd == "show-window":
            do_show_window(a.name, a.folder)
        elif a.cmd == "open":
            do_open(a.name, a.desktop, a.json)
        elif a.cmd == "edit":
            do_edit(a.name, a.edit)
        elif a.cmd == "focus":
            do_focus(a.name)
        elif a.cmd == "init":
            do_init()
        elif a.cmd == "autosave":
            do_autosave(a.quiet, a.space)
        elif a.cmd == "attach":
            do_attach(a.name, a.session_id, a.agent_name, a.cwd, a.config_dir)
        elif a.cmd == "account":
            do_account(a.name, a.new, a.set, a.default)
        elif a.cmd == "accounts":
            do_accounts(a.json)
        elif a.cmd == "account-for":
            d = account_for_path(a.path)
            print(d or "")
    except CtxError as e:
        print(f"ctx: {e}", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as e:
        print(f"ctx: command failed: {' '.join(map(str, e.cmd))}: {e.stderr or ''}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
