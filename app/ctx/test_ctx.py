"""Checks of Enter (open) and of editing the saved windows, with fake windows: nothing on the Mac is opened or asked.

    python3 test_ctx.py
"""
import atexit
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

TMP = tempfile.mkdtemp(prefix="ctx-test-")
atexit.register(shutil.rmtree, TMP, ignore_errors=True)
os.environ["CONTEXTS_HOME"] = TMP
sys.path.insert(0, str(Path(__file__).parent))
import ctx  # noqa: E402

API = Path(TMP) / "work" / "api"
WEB = Path(TMP) / "work" / "web"
DOCS = Path(TMP) / "work" / "docs"


class Mac:
    """Chrome, VS Code and Finder as ctx sees them."""

    def __init__(self):
        self.chrome, self.code, self.finder, self.log, self.next = [], set(), [], [], 500

    def install(self):
        def no_program(*args, **_):
            raise AssertionError(f"a test must not run AppleScript or another program: {args}")
        ctx.osascript = no_program
        ctx.subprocess.run = no_program
        ctx.time.sleep = lambda _: None
        ctx.chrome_live_windows = lambda: [dict(w) for w in self.chrome]
        ctx.chrome_window_profiles = lambda live: {}
        ctx.chrome_profile_windows = lambda p: [{"live_id": w["id"], "tabs": [{"url": u, "title": ""} for u in w["urls"]], "selected": 0}
                                                for w in self.chrome if w["profile"] == p]
        ctx.chrome_open_window = self.open_chrome
        ctx.chrome_focus_windows = lambda ids: self.log.append(f"front:{len(ids)}")
        ctx.chrome_close_windows = lambda ids: self.chrome.__setitem__(slice(None), [w for w in self.chrome if w["id"] not in ids])
        ctx.vscode_window_open = lambda f: f in self.code
        ctx.vscode_request = lambda *a, **k: {"id": 1}
        ctx.vscode_window_frame = lambda *a, **k: None
        ctx.vscode_open_folder = self.open_code
        ctx.vscode_close = lambda f, save=False: self.code.discard(f)
        ctx.finder_windows = lambda: [dict(f) for f in self.finder]
        ctx.finder_open = self.open_finder
        ctx.finder_focus = lambda ids: None
        ctx.finder_close = lambda ids: None
        ctx.live_claude_ids = lambda: set()
        ctx.EDITORS["code"]["cli"] = ctx.EDITORS["cursor"]["cli"] = sys.executable

    def open_chrome(self, profile, urls, selected=0, bounds=None):
        self.next += 1
        self.chrome.append({"id": self.next, "profile": profile, "urls": list(urls), "bounds": None, "title": ""})
        self.log.append("chrome:" + ",".join(urls))
        return self.next

    def open_code(self, folder, kind="code"):
        self.log.append(("front:" if folder in self.code else "open:") + Path(folder).name)
        self.code.add(folder)

    def open_finder(self, path, frame):
        self.finder.append({"id": 900 + len(self.finder), "path": path, "bounds": None})
        self.log.append("finder:" + Path(path).name)


def run(*args):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = ctx.main(list(args))
    if code:
        raise ctx.CtxError(err.getvalue())
    lines = out.getvalue().strip().splitlines()
    return json.loads(lines[-1]) if lines and lines[-1].startswith("{") else None


def edit(**op):
    return run("edit", "acme", json.dumps(op))


def listed():
    c = run("list", "--json")["contexts"][0]
    return c["windows"], c["desktops"]


def shape():
    """What the list says, without keys: [(desktop, kind, title or tab addresses)]."""
    return [(w["desktop"], w["kind"], [t["url"] for t in w["tabs"]] if w["kind"] == "chrome" else w["title"]) for w in listed()[0]]


def tab(url):
    return {"url": url, "title": url, "pinned": False}


class CtxTest(unittest.TestCase):
    def setUp(self):
        for f in Path(TMP).rglob("*.json"):
            f.unlink()
        for d in (API, WEB, DOCS):
            d.mkdir(parents=True, exist_ok=True)
        self.mac = Mac()
        self.mac.install()
        ctx.write_json(ctx.CONFIG, {"contexts": {"acme": {"title": "Acme", "chrome_profile": "Profile 1", "folders": [str(API)]}}})

    def save(self, snap):
        ctx.write_json(ctx.snapshot_path("acme"), {"name": "acme", "saved_at": "t", **snap})

    def v1(self, *windows):
        self.save({"chrome": {"profile": "Profile 1", "windows": [{"tabs": [tab(u) for u in w], "selected": 0} for w in windows]},
                   "vscode": [{"folder": str(API), "terminals": []}]})

    def v2(self):
        self.save({"version": 2, "chrome": {"profile": "Profile 1", "windows": [
            {"profile": "Profile 1", "tabs": [tab("https://a.example/1"), tab("https://a.example/2")], "selected": 0, "desktop": 1},
            {"profile": "Profile 1", "tabs": [tab("https://b.example/")], "selected": 0, "desktop": 2}]},
            "vscode": [{"folder": str(API), "app": "code", "desktop": 1}, {"folder": str(WEB), "app": "cursor", "desktop": 2}],
            "finder": [{"path": str(DOCS), "desktop": 2}]})

    # 1. Enter on a partly open Space
    def test_open_v1_opens_what_is_missing(self):
        self.v1(["https://a.example/1"])
        self.mac.open_chrome("Profile 1", ["https://elsewhere.example/"])  # the same window, after browsing on
        self.mac.log.clear()
        r = run("open", "acme", "--json")
        self.assertEqual(self.mac.log, ["front:1", "open:api"])
        self.assertEqual(r["summary"], "Opened VS Code api. Already open, now in front: Chrome.")
        self.mac.log.clear()
        r = run("open", "acme", "--json")
        self.assertEqual(self.mac.log, ["front:1", "front:api"])
        self.assertEqual(r["summary"], "Nothing new to open: Chrome and VS Code api were open already, now in front.")

    def test_open_v2_opens_what_is_missing(self):
        self.v2()
        self.mac.open_chrome("Profile 1", ["https://a.example/1", "https://a.example/2"])
        self.mac.code.add(str(WEB))
        self.mac.log.clear()
        run("open", "acme", "--json")
        self.assertEqual(self.mac.log, ["front:1", "chrome:https://b.example/", "open:api", "front:web", "finder:docs"])
        # A page that redirected is still the same window.
        self.mac.chrome[-1]["urls"] = ["https://login.example/"]
        self.mac.log.clear()
        run("open", "acme", "--json")
        self.assertEqual(self.mac.log, ["front:2", "front:api", "front:web"])
        self.assertEqual(len(self.mac.chrome), 2)

    def test_open_one_desktop(self):
        self.v2()
        run("open", "acme", "--desktop", "2", "--json")
        self.assertEqual(self.mac.log, ["chrome:https://b.example/", "open:web", "finder:docs"])

    # 5. Editing the saved windows
    def test_edit_each_action_and_undo(self):
        self.v2()
        start = shape()
        keys = {(w["kind"], w["desktop"]): w["key"] for w in listed()[0]}
        page = keys[("chrome", 1)]
        ops = [
            (dict(op="remove", key=page), lambda s: s[0] == (1, "code", "api")),
            (dict(op="remove-tab", key=page, tab=0, url="https://a.example/1"), lambda s: s[0] == (1, "chrome", ["https://a.example/2"])),
            (dict(op="remove-tab", key=keys[("chrome", 2)], tab=0, url="https://b.example/"), lambda s: len(s) == 4),
            (dict(op="add-tab", key=page, url="c.example/x"), lambda s: s[0][2][-1] == "https://c.example/x"),
            (dict(op="add", kind="chrome", url="d.example", desktop=2), lambda s: (2, "chrome", ["https://d.example"]) in s),
            (dict(op="add", kind="code", folder=str(DOCS), desktop=1), lambda s: (1, "code", "docs") in s),
            (dict(op="add", kind="cursor", folder=str(DOCS), desktop=1), lambda s: (1, "cursor", "docs") in s),
            (dict(op="add", kind="finder", folder=str(API), desktop=2), lambda s: (2, "finder", "api") in s),
            (dict(op="move", key=page, desktop=2), lambda s: (2, "chrome", ["https://a.example/1", "https://a.example/2"]) in s),
            (dict(op="move", key=page, desktop=3), lambda s: s[-1][0] == 3),
            (dict(op="add-desktop"), lambda s: listed()[1] == [1, 2, 3]),
        ]
        for op, ok in ops:
            r = edit(**op)
            self.assertTrue(ok(shape()), (op, shape()))
            edit(**r["undo"])
            self.assertEqual(shape(), start, op)
            self.assertEqual(listed()[1], [1, 2], op)
        # Undo in another order than the edits.
        a, b = edit(op="remove", key=page), edit(op="remove", key=f"code:{API}")
        edit(**a["undo"])
        edit(**b["undo"])
        self.assertEqual(sorted(map(str, shape())), sorted(map(str, start)))

    def test_edit_survives_autosave_and_opens_exactly_that(self):
        self.v1(["https://a.example/1"])
        edit(op="add-desktop")
        edit(op="add", kind="finder", folder=str(DOCS), desktop=2)
        edit(op="add", kind="chrome", url="https://new.example/", desktop=2)
        edit(op="remove", key=f"code:{API}")
        want = [(1, "chrome", ["https://a.example/1"]), (2, "chrome", ["https://new.example/"]), (2, "finder", "docs")]
        self.assertEqual(shape(), want)
        self.mac.open_chrome("Profile 1", ["https://unrelated.example/"])  # open meanwhile: autosave must not save over the edit
        self.mac.code.add(str(API))
        run("autosave", "--quiet")
        self.assertEqual(shape(), want)
        self.mac.chrome.clear(), self.mac.code.clear(), self.mac.log.clear()
        run("open", "acme", "--desktop", "1")
        run("open", "acme", "--desktop", "2")
        self.assertEqual(self.mac.log, ["chrome:https://a.example/1", "chrome:https://new.example/", "finder:docs"])
        # The tabs of a window the Space opened are followed; what it shows is what is saved.
        self.mac.chrome[0]["urls"].append("https://a.example/more")
        run("autosave", "--quiet")
        self.assertEqual(shape()[0], (1, "chrome", ["https://a.example/1", "https://a.example/more"]))

    def test_desktops_added_by_hand_stay_once_the_space_is_open(self):
        self.v2()
        edit(op="add-desktop")
        self.mac.finder = [{"id": 70, "path": str(DOCS), "bounds": None}]
        ctx.write_json(ctx.DESKTOP_MAP, {"pid": os.getpid(), "spaces": {"acme": {"desktops": [11, 12, 13], "here": 2}},
                                         "windows": [{"wid": 70, "app": "com.apple.finder", "desktop": 12, "bounds": [0, 0, 9, 9]}]})
        run("autosave", "--quiet")
        self.assertEqual((shape(), listed()[1]), ([(2, "finder", "docs")], [1, 2, 3]))
        with self.assertRaises(ctx.CtxError):  # open on its desktops: its windows are the list
            edit(op="add-desktop")

    def test_edit_of_a_space_never_saved(self):
        self.assertEqual(shape(), [(1, "chrome", []), (1, "code", "api")])  # what Enter opens for it
        r = edit(op="add", kind="chrome", url="new.example")
        self.assertEqual(shape()[-2:], [(1, "chrome", ["https://new.example"]), (1, "code", "api")])
        edit(**r["undo"])
        self.assertEqual(shape(), [(1, "chrome", []), (1, "code", "api")])

    def test_autosave_that_started_before_an_edit_does_not_undo_it(self):
        self.v1(["https://a.example/1"])
        old = ctx.read_json(ctx.snapshot_path("acme"))
        edit(op="remove", key=f"code:{API}")
        self.assertFalse(ctx.replace_snapshot("acme", old, {**old, "saved_at": "later"}))

    def test_bad_edits(self):
        self.v2()
        for op in (dict(op="add", kind="chrome", url="javascript:alert(1)"), dict(op="add", kind="chrome", url="--kiosk"),
                   dict(op="add", kind="code", folder="relative"), dict(op="add", kind="code", folder=str(API)),
                   dict(op="move", key="chrome:gone", desktop=1), dict(op="remove-desktop", desktop=1), dict(op="restore", token="x"), dict(op="?")):
            with self.assertRaises(ctx.CtxError, msg=str(op)):
                edit(**op)


if __name__ == "__main__":
    unittest.main()
