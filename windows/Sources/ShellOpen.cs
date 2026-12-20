// Files and folders a chat links to, opened the way Explorer would: a file in its own app, a folder in Explorer. Only
// absolute paths to things that exist. A file Windows would run rather than open (a program, a script, a shortcut,
// an installer) is never started from a link: Explorer shows it selected in its folder instead, as Real.app does with
// an .app on the Mac.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;

namespace Real
{
    static class ShellOpen
    {
        static readonly HashSet<string> Runnable = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".hta",
            ".msi", ".msp", ".msc", ".scr", ".cpl", ".pif", ".lnk", ".url", ".appref-ms", ".application", ".jar",
            ".reg", ".inf", ".scf", ".gadget", ".diagcab", ".appx", ".appxbundle", ".msix", ".msixbundle", ".library-ms",
            ".settingcontent-ms", ".search-ms", ".xll", ".chm", ".ocx", ".wsc", ".sct", ".ws", ".psc1", ".psd1", ".ps1xml",
            // Scripts an installed interpreter may run on a double-click (Python's launcher, Git Bash, AutoHotkey…).
            ".py", ".pyw", ".pyc", ".pyo", ".pyz", ".pyzw", ".rb", ".rbw", ".pl", ".sh", ".bash", ".ahk", ".au3",
        };

        /// True when opening `path` would run it: its extension is a program or script by default, or is in PATHEXT.
        public static bool WouldRun(string path)
        {
            var ext = Path.GetExtension(path ?? "");
            if (string.IsNullOrEmpty(ext)) return false;
            if (Runnable.Contains(ext)) return true;
            var pathExt = (Environment.GetEnvironmentVariable("PATHEXT") ?? "").Split(';');
            return pathExt.Any(e => string.Equals(e.Trim(), ext, StringComparison.OrdinalIgnoreCase));
        }

        static bool IsAbsolute(string path) =>
            !string.IsNullOrEmpty(path) && Path.IsPathRooted(path) && (path.Length > 2 && path[1] == ':' && (path[2] == '\\' || path[2] == '/') || path.StartsWith(@"\\"));

        /// openFile / previewFile: the file in its own app, or selected in Explorer when it would run.
        public static bool OpenFile(string path)
        {
            if (!IsAbsolute(path) || !File.Exists(path)) return false;
            if (WouldRun(path)) return Reveal(path);
            // The default verb: a type with no app gets Windows' "How do you want to open this file?".
            return Start(new ProcessStartInfo(path) { UseShellExecute = true });
        }

        /// openFolder: the folder in Explorer.
        public static bool OpenFolder(string path)
        {
            if (!IsAbsolute(path) || !Directory.Exists(path)) return false;
            // The shell opens a folder in File Explorer (whatever its name looks like), with no command line to quote.
            return Start(new ProcessStartInfo(path) { UseShellExecute = true });
        }

        /// The file selected in its folder in Explorer.
        public static bool Reveal(string path) =>
            Start(new ProcessStartInfo("explorer.exe", "/select,\"" + path + "\"") { UseShellExecute = false });

        /// A web page in the default browser: http(s) and mailto only.
        public static bool OpenUrl(string url)
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var u)) return false;
            if (u.Scheme != Uri.UriSchemeHttp && u.Scheme != Uri.UriSchemeHttps && u.Scheme != Uri.UriSchemeMailto) return false;
            return Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
        }

        /// Real's page in the Microsoft Store app, where its Update button is (the Store version only).
        public static bool OpenStorePage() =>
            StorePackage.IsPackaged && Start(new ProcessStartInfo("ms-windows-store://pdp/?PFN=" + StorePackage.FamilyName) { UseShellExecute = true });

        static bool Start(ProcessStartInfo psi)
        {
            try
            {
                using (Process.Start(psi)) { }
                return true;
            }
            catch (Exception e)
            {
                Log.Error($"open {psi.FileName}", e);
                return false;
            }
        }
    }
}
