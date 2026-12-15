// The Microsoft Store version of Real (APP.md, "Microsoft Store"): the same Real.exe in an MSIX package. This file says
// whether Real runs from one and keeps the part of it that must run outside the package.
//
// Windows gives a package's processes a private copy of AppData and of HKCU\Software: what node.exe and everything it
// starts (Claude Code, Codex, npm, terminals) wrote there would exist for Real only. And only the package's own
// processes may run its files. So the server does not run from the package: Real copies resources\ to the package's data
// folder, %LOCALAPPDATA%\Packages\<family>\LocalCache\runtime, and starts node.exe there. Windows starts a program from
// outside the package as an ordinary one, with the user's own files, settings and registry, and removes the copy with
// the app.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace Real
{
    static class StorePackage
    {
        /// "<name>_<publisher hash>", or null for the version Real-Setup.exe installs.
        public static readonly string FamilyName = Ask(GetCurrentPackageFamilyName);
        /// "<name>_<version>_x64__<publisher hash>", or null.
        public static readonly string FullName = Ask(GetCurrentPackageFullName);

        public static bool IsPackaged => FamilyName != null;

        /// The package's own data folder; Windows deletes it with the app.
        public static string DataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Packages", FamilyName, "LocalCache");

        /// A package's first number may not be 0 in the Store and its fourth belongs to the Store: Real 0.9.1 is package
        /// 1.9.1.0, Real 1.0.0 is 2.0.0.0 (msix.ps1 does the same).
        public static string VersionFor(string realVersion)
        {
            var v = AppVersion.Parse(realVersion).Parts;
            return $"{v[0] + 1}.{v.ElementAtOrDefault(1)}.{v.ElementAtOrDefault(2)}.0";
        }

        delegate int Query(ref int length, StringBuilder text);

        static string Ask(Query query)
        {
            var length = 1024;
            var text = new StringBuilder(length);
            return query(ref length, text) == 0 ? text.ToString() : null;
        }

        /// The package a running process belongs to, or null.
        public static string FamilyNameOf(IntPtr process)
        {
            var length = 1024;
            var text = new StringBuilder(length);
            return GetPackageFamilyName(process, ref length, text) == 0 ? text.ToString() : null;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern int GetCurrentPackageFamilyName(ref int length, StringBuilder name);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern int GetCurrentPackageFullName(ref int length, StringBuilder name);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern int GetPackageFamilyName(IntPtr process, ref int length, StringBuilder name);
    }

    /// The copy of resources\ the Store version runs its server from:
    ///   runtime\node-<start of its SHA-256>\node.exe   its path stays the same until Node itself changes: Windows
    ///                                                  Firewall remembers its answer by path (remote access)
    ///   runtime\<Real's version>\server, \web
    /// Every file is checked against the package's list (resources\files.sha256, written by msix.ps1) at each start of the
    /// server and copied again when it is missing or differs. Folders of older versions go at the same time; one still in
    /// use (a Codex chat runs on its node.exe) goes at a later start.
    sealed class StoreRuntime
    {
        public const string ListName = "files.sha256";

        static readonly Lazy<StoreRuntime> current = new Lazy<StoreRuntime>(() =>
            new StoreRuntime(AppPaths.Bundled, Path.Combine(StorePackage.DataDir, "runtime"), AppPaths.Version));

        /// The running package's.
        public static StoreRuntime Current => current.Value;

        readonly string source;
        readonly string root;
        readonly List<KeyValuePair<string, string>> files = new List<KeyValuePair<string, string>>(); // path in resources\ → SHA-256

        public readonly string NodeDir;
        public readonly string AppDir;

        public StoreRuntime(string source, string root, string version)
        {
            this.source = source;
            this.root = root;
            foreach (var line in File.ReadAllLines(Path.Combine(source, ListName)))
            {
                // "<64 hex digits>  <path>", as sha256sum writes it.
                if (line.Length > 66) files.Add(new KeyValuePair<string, string>(line.Substring(66), line.Substring(0, 64)));
            }
            var node = files.First(f => f.Key == @"node\node.exe").Value;
            NodeDir = Path.Combine(root, "node-" + node.Substring(0, 12));
            AppDir = Path.Combine(root, version);
        }

        string Target(string file) => file.StartsWith(@"node\") ? Path.Combine(NodeDir, file.Substring(5)) : Path.Combine(AppDir, file);

        /// Makes the copy complete and right → how many files it had to copy.
        public int Prepare()
        {
            var copied = 0;
            foreach (var f in files)
            {
                var target = Target(f.Key);
                if (Hash(target) == f.Value) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                var part = target + ".part";
                File.Copy(Path.Combine(source, f.Key), part, true);
                if (Hash(part) != f.Value) throw new InvalidDataException($"{f.Key} is damaged. Repair Real in Windows Settings → Apps → Installed apps → Real → Advanced options.");
                File.Delete(target);
                File.Move(part, target);
                copied++;
            }
            foreach (var dir in Directory.GetDirectories(root))
            {
                if (dir == NodeDir || dir == AppDir) continue;
                try { Directory.Delete(dir, true); } catch { /* in use: at a later start */ }
            }
            return copied;
        }

        static string Hash(string file)
        {
            if (!File.Exists(file)) return null;
            using (var sha = new SHA256Cng())
            using (var s = File.OpenRead(file))
                return string.Concat(sha.ComputeHash(s).Select(b => b.ToString("x2")));
        }
    }
}
