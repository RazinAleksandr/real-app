"""Read the open windows and tabs of one Chrome profile from its session file.

Chrome keeps a log of session commands in <profile>/Sessions/Session_<n> (SNSS
format). Replaying the log gives the current windows and tabs of that profile,
which AppleScript cannot give because it does not say which profile a window
belongs to.
"""

from __future__ import annotations

import os
import struct
from pathlib import Path

CHROME_DIR = Path.home() / "Library/Application Support/Google/Chrome"

# Command ids from components/sessions/core/session_service_commands.cc
SET_TAB_WINDOW = 0
SET_TAB_INDEX_IN_WINDOW = 2
NAV_PRUNED_FROM_BACK = 5
UPDATE_TAB_NAVIGATION = 6
SET_SELECTED_NAV_INDEX = 7
SET_SELECTED_TAB_IN_INDEX = 8
SET_WINDOW_TYPE = 9
NAV_PRUNED_FROM_FRONT = 11
SET_PINNED_STATE = 12
TAB_CLOSED = 16
WINDOW_CLOSED = 17
NAV_PATH_PRUNED = 24

WINDOW_TYPE_NORMAL = 0


class _Pickle:
    """Minimal reader for base::Pickle payloads (4-byte aligned fields)."""

    def __init__(self, data: bytes):
        self.data = data
        self.pos = 4  # skip the uint32 payload size header

    def _align(self) -> None:
        self.pos = (self.pos + 3) & ~3

    def int32(self) -> int:
        (v,) = struct.unpack_from("<i", self.data, self.pos)
        self.pos += 4
        return v

    def string(self) -> str:
        n = self.int32()
        raw = self.data[self.pos:self.pos + n]
        self.pos += n
        self._align()
        return raw.decode("utf-8", "replace")

    def string16(self) -> str:
        n = self.int32()
        raw = self.data[self.pos:self.pos + 2 * n]
        self.pos += 2 * n
        self._align()
        return raw.decode("utf-16-le", "replace")


def latest_session_file(profile_dir: str) -> Path | None:
    sessions = CHROME_DIR / profile_dir / "Sessions"
    files = sorted(sessions.glob("Session_*"), key=lambda p: p.stat().st_mtime)
    return files[-1] if files else None


def _commands(data: bytes):
    if data[:4] != b"SNSS":
        raise ValueError("not an SNSS file")
    pos = 8  # magic + int32 version
    while pos + 2 <= len(data):
        (size,) = struct.unpack_from("<H", data, pos)
        pos += 2
        if size == 0 or pos + size > len(data):
            break  # truncated tail while Chrome is writing
        yield data[pos], data[pos + 1:pos + size]
        pos += size


def read_windows(profile_dir: str) -> list[dict]:
    """Open normal windows of the profile, each a dict with an ordered tab list."""
    path = latest_session_file(profile_dir)
    if path is None:
        return []
    tabs: dict[int, dict] = {}
    windows: dict[int, dict] = {}

    def tab(tid: int) -> dict:
        return tabs.setdefault(tid, {"window": None, "index": 0, "navs": {}, "sel": 0, "pinned": False})

    def window(wid: int) -> dict:
        return windows.setdefault(wid, {"type": WINDOW_TYPE_NORMAL, "selected": 0})

    for cid, p in _commands(path.read_bytes()):
        try:
            if cid == SET_TAB_WINDOW:
                wid, tid = struct.unpack_from("<ii", p)
                tab(tid)["window"] = wid
                window(wid)
            elif cid == SET_TAB_INDEX_IN_WINDOW:
                tid, idx = struct.unpack_from("<ii", p)
                tab(tid)["index"] = idx
            elif cid == UPDATE_TAB_NAVIGATION:
                r = _Pickle(p)
                tid, idx = r.int32(), r.int32()
                url = r.string()
                title = r.string16()
                tab(tid)["navs"][idx] = (url, title)
            elif cid == SET_SELECTED_NAV_INDEX:
                tid, idx = struct.unpack_from("<ii", p)
                tab(tid)["sel"] = idx
            elif cid == SET_SELECTED_TAB_IN_INDEX:
                wid, idx = struct.unpack_from("<ii", p)
                window(wid)["selected"] = idx
            elif cid == SET_WINDOW_TYPE:
                wid, wtype = struct.unpack_from("<ii", p)
                window(wid)["type"] = wtype
            elif cid == SET_PINNED_STATE:
                tid = struct.unpack_from("<i", p)[0]
                tab(tid)["pinned"] = bool(p[4]) if len(p) > 4 else False
            elif cid == TAB_CLOSED:
                tabs.pop(struct.unpack_from("<i", p)[0], None)
            elif cid == WINDOW_CLOSED:
                windows.pop(struct.unpack_from("<i", p)[0], None)
            elif cid == NAV_PRUNED_FROM_BACK:
                tid, idx = struct.unpack_from("<ii", p)
                t = tab(tid)
                t["navs"] = {i: v for i, v in t["navs"].items() if i < idx}
            elif cid == NAV_PRUNED_FROM_FRONT:
                tid, count = struct.unpack_from("<ii", p)
                t = tab(tid)
                t["navs"] = {i - count: v for i, v in t["navs"].items() if i >= count}
                t["sel"] = max(0, t["sel"] - count)
            elif cid == NAV_PATH_PRUNED:
                tid, idx, count = struct.unpack_from("<iii", p)
                t = tab(tid)
                t["navs"] = {
                    (i if i < idx else i - count): v
                    for i, v in t["navs"].items()
                    if i < idx or i >= idx + count
                }
        except (struct.error, IndexError, UnicodeDecodeError):
            continue  # skip a malformed command rather than fail the whole read

    result = []
    for wid, w in windows.items():
        if w["type"] != WINDOW_TYPE_NORMAL:
            continue
        wtabs = []
        for t in sorted((t for t in tabs.values() if t["window"] == wid), key=lambda t: t["index"]):
            nav = t["navs"].get(t["sel"])
            if nav is None and t["navs"]:
                nav = t["navs"][max(t["navs"])]
            if nav is None:
                continue
            wtabs.append({"url": nav[0], "title": nav[1], "pinned": t["pinned"]})
        if wtabs:
            result.append({"tabs": wtabs, "selected": min(w["selected"], len(wtabs) - 1)})
    return result


def profiles() -> dict[str, str]:
    """Profile directory -> display name, from Chrome's Local State."""
    import json

    try:
        state = json.loads((CHROME_DIR / "Local State").read_text())
    except (OSError, ValueError):
        return {}
    return {d: info.get("name", d) for d, info in state.get("profile", {}).get("info_cache", {}).items()}


if __name__ == "__main__":
    import sys

    for prof in sys.argv[1:] or list(profiles()):
        wins = read_windows(prof)
        print(f"== {prof}: {len(wins)} windows")
        for i, w in enumerate(wins):
            print(f"  window {i}: {len(w['tabs'])} tabs")
            for t in w["tabs"][:5]:
                print(f"    {'pin' if t['pinned'] else '   '} {t['url'][:90]}")
