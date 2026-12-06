# dmgbuild settings for Real.dmg: Real.app and a link to /Applications side by side over an arrow. build.sh passes
# the paths with -D app=… -D background=… -D icon=…. The icon centres match app/tools/make-dmg-background.swift.
import os.path

import mac_alias

# dmgbuild records the background twice, as an alias and as a bookmark (pBBk). With the bookmark Finder on macOS 15
# shows no background at all; with the alias alone, as in older DMGs, it does (checked on 15.7). So no bookmark.
mac_alias.Bookmark.for_file = classmethod(lambda cls, path: None)

app = defines["app"]  # noqa: F821 (dmgbuild provides `defines`)
name = os.path.basename(app)

format = "ULMO"  # LZMA: the smallest, opens on macOS 10.15+
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
icon = defines["icon"]  # noqa: F821

background = defines["background"]  # noqa: F821 (the @2x file next to it is picked up too)
window_rect = ((200, 160), (660, 400))
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
icon_size = 128
text_size = 13
icon_locations = {name: (170, 185), "Applications": (490, 185)}
