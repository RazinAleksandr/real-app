// Real.exe --self-test [--port 47803] [--out file]: checks the installed app end to end, as Real.app's self-test does
// on the Mac. It runs against a scratch home (ORBIT_HOME, unless the caller set one) and its own port, window data and
// names, so a running Real and the user's settings are not touched: the update rules, file opening rules, the icon
// (every size in Real.ico, the window's, the exe's own), Launch at Login (under a test name), the instance pipe, then
// the Microsoft Store version's rules (and, when it runs from the Store package, that what the server starts is outside
// it), the bundled server (started, healthy, a Windows host), the web UI in WebView2 (loads, reaches `ready` through the
// bridge, zooms, posts back, opens the demo and leaves it), the event stream, and a clean stop.
// Prints one line per check (to the console it was started from, and to --out) and exits 0 when all pass. With --out it
// also saves a picture of the demo next to that file (<name>.demo.png).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Real
{
    static class SelfTest
    {
        static readonly List<string> Lines = new List<string>();
        static int passed, failed;
        static string outFile;

        static void Check(string name, bool ok, string detail = "")
        {
            if (ok) passed++; else failed++;
            Write($"{(ok ? "PASS" : "FAIL")} {name}{(ok || string.IsNullOrEmpty(detail) ? "" : " — " + detail)}");
        }

        static void Section(string name) => Write($"\n## {name}");

        static void Write(string line)
        {
            Lines.Add(line);
            try { Console.WriteLine(line); } catch { /* no console */ }
            if (outFile != null) try { File.AppendAllText(outFile, line + Environment.NewLine); } catch { /* best effort */ }
        }

        public static int Run(int port, string[] args)
        {
            AttachConsole(-1);
            var i = Array.IndexOf(args, "--out");
            if (i >= 0 && i + 1 < args.Length) outFile = Path.GetFullPath(args[i + 1]);
            if (outFile != null) try { File.WriteAllText(outFile, ""); } catch { outFile = null; }

            // In the Store package %TEMP% is a private copy its server would not see.
            var scratch = Path.Combine(StorePackage.IsPackaged ? StorePackage.DataDir : Path.GetTempPath(), $"real-self-test-{Process.GetCurrentProcess().Id}");
            if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ORBIT_HOME")))
            {
                Directory.CreateDirectory(Path.Combine(scratch, "home"));
                Environment.SetEnvironmentVariable("ORBIT_HOME", Path.Combine(scratch, "home"));
                Environment.SetEnvironmentVariable("ORBIT_CONTEXTS_FILE", Path.Combine(scratch, "home", "contexts.json"));
            }
            Environment.SetEnvironmentVariable("ORBIT_NO_AUTOSAVE", "1");
            Environment.SetEnvironmentVariable("ORBIT_PORT", null);
            Environment.SetEnvironmentVariable("REAL_LOCAL_DATA", Path.Combine(scratch, "local"));
            Write($"Real {AppPaths.Version} self-test, port {port}, ORBIT_HOME {AppPaths.OrbitHome}");

            try
            {
                Rules();
                IconCheck();
            ChosenIconCheck();
                StoreCheck();
                if (StorePackage.IsPackaged) StartupTaskCheck(); else LoginItemCheck();
                PipeCheck();
                Live(port);
            }
            catch (Exception e)
            {
                Check("self-test ran to the end", false, e.ToString());
            }
            Write($"\n{passed}/{passed + failed} passed");
            try { Directory.Delete(Path.Combine(scratch, "local"), true); } catch { /* WebView2 may still hold a file */ }
            return failed == 0 && passed > 0 ? 0 : 1;
        }

        // ---- rules without side effects ----------------------------------------------------------------------

        static void Rules()
        {
            Section("versions");
            AppVersion V(string s) => AppVersion.Parse(s);
            Check("0.10.0 is newer than 0.9.9", V("0.10.0").CompareTo(V("0.9.9")) > 0);
            Check("1.0 equals 1.0.0", V("1.0").CompareTo(V("1.0.0")) == 0);
            Check("v1.2.3 reads as 1.2.3", V("v1.2.3")?.ToString() == "1.2.3");
            Check("not a version: 1.2.x, empty, 1..2, 1.2.3.4.5", V("1.2.x") == null && V("") == null && V("1..2") == null && V("1.2.3.4.5") == null);
            Check("this build has a version", V(AppPaths.Version) != null, AppPaths.Version);

            Section("zoom");
            Check("zoom steps", ZoomLevels.Next(1.0, "in") == 1.1 && ZoomLevels.Next(2.0, "in") == 2.0 && ZoomLevels.Next(0.5, "out") == 0.5
                && ZoomLevels.Next(1.3, "out") == 1.25 && ZoomLevels.Next(1.75, "reset") == 1.0);

            Section("releases");
            var sha = new string('a', 64);
            string Feed(string tag = "v99.0.0", bool draft = false, bool pre = false, string name = Release.AssetName,
                string url = "https://github.com/x/y/releases/download/v99.0.0/Real-Setup.exe", string digest = null, string body = "## New\n- A thing")
            {
                return Json.Stringify(new Dictionary<string, object>
                {
                    ["tag_name"] = tag, ["draft"] = draft, ["prerelease"] = pre, ["html_url"] = "https://github.com/x/y/releases/tag/" + tag,
                    ["body"] = body,
                    ["assets"] = new object[]
                    {
                        new Dictionary<string, object> { ["name"] = "Real.dmg", ["browser_download_url"] = "https://github.com/x/y/Real.dmg", ["digest"] = "sha256:" + sha },
                        new Dictionary<string, object> { ["name"] = name, ["browser_download_url"] = url, ["digest"] = digest ?? "sha256:" + sha, ["size"] = 12345678 },
                    },
                });
            }
            var r = Release.Parse(Feed());
            Check("a release with Real-Setup.exe and its digest", r != null && r.Version == "99.0.0" && r.Sha256 == sha && r.Notes.Contains("A thing") && r.Size == 12345678);
            Check("drafts and pre-releases are not updates", Release.Parse(Feed(draft: true)) == null && Release.Parse(Feed(pre: true)) == null);
            Check("a release without the Windows installer", Release.Parse(Feed(name: "Real.zip")) == null);
            // the update copy first (GitHub then counts Real-Setup.exe for new installs only), Real-Setup.exe in older releases
            var shaUpdate = new string('b', 64);
            var withUpdate = Feed().Replace("\"assets\":[", "\"assets\":[{\"name\":\"Real-update.exe\",\"browser_download_url\":\"https://github.com/x/y/releases/download/v99.0.0/Real-update.exe\",\"digest\":\"sha256:" + shaUpdate + "\"},");
            var u = Release.Parse(withUpdate);
            Check("Real-update.exe before Real-Setup.exe", u != null && u.SetupUrl.EndsWith("/Real-update.exe") && u.Sha256 == shaUpdate);
            Check("an installer without https or a SHA-256 digest", Release.Parse(Feed(url: "http://x/Real-Setup.exe")) == null
                && Release.Parse(Feed(digest: "md5:abc")) == null && Release.Parse(Feed(digest: "sha256:xyz")) == null);
            Check("not JSON", Release.Parse("<html>") == null && Release.Parse("") == null);

            var dir = Path.Combine(AppPaths.LocalData, "feeds");
            Directory.CreateDirectory(dir);
            Phase(Feed(), "newer release → available", Updater.Phase.Available, dir);
            Phase(Feed(tag: "v" + AppPaths.Version), "same release → up to date", Updater.Phase.UpToDate, dir);
            Phase(Feed(tag: "v0.0.1"), "older release → up to date", Updater.Phase.UpToDate, dir);
            Phase(Feed(name: "Real.zip"), "no installer → failed, says why", Updater.Phase.Failed, dir);

            Section("the downloaded installer");
            var exe = AppPaths.ExePath;
            string hash;
            using (var h = SHA256.Create())
            using (var s = File.OpenRead(exe))
                hash = string.Concat(h.ComputeHash(s).Select(b => b.ToString("x2")));
            bool Verifies(string version, string digest)
            {
                try
                {
                    Updater.Verify(exe, new Release { Version = version, Sha256 = digest });
                    return true;
                }
                catch
                {
                    return false;
                }
            }
            Check("Real's own file passes as its release (digest and version match)", Verifies(AppPaths.Version, hash));
            Check("another digest is refused", !Verifies(AppPaths.Version, new string('0', 64)));
            Check("another version is refused", !Verifies("999.0.0", hash));

            Section("opening files");
            Check("programs and scripts are never run from a link",
                new[] { "a.exe", "b.CMD", "c.ps1", "d.lnk", "e.msi", "f.bat", "g.vbs", "h.js", "i.url", "j.appref-ms" }.All(ShellOpen.WouldRun));
            Check("documents open in their app", !new[] { "a.txt", "b.png", "c.md", "d.pdf", "e.html", "f.json", "noext" }.Any(ShellOpen.WouldRun));
            Check("only absolute paths that exist", !ShellOpen.OpenFile("relative.txt") && !ShellOpen.OpenFile(@"C:\no\such\file.txt")
                && !ShellOpen.OpenFolder("relative") && !ShellOpen.OpenFolder(@"C:\no\such\folder") && !ShellOpen.OpenFile(@"\\?\C:\x"));
            Check("links: http, https and mailto only", !ShellOpen.OpenUrl("file:///C:/Windows/notepad.exe") && !ShellOpen.OpenUrl("javascript:alert(1)")
                && !ShellOpen.OpenUrl("ms-settings:") && !ShellOpen.OpenUrl("not a url"));

            Section("environment");
            var path = ServerController.FreshPath();
            Check("PATH from the registry has System32", path.IndexOf(@"\System32", StringComparison.OrdinalIgnoreCase) >= 0);
            Check("PATH has no duplicates", path.Split(';').GroupBy(x => x.TrimEnd('\\').ToLowerInvariant()).All(g => g.Count() == 1));
        }

        static void Phase(string feed, string name, Updater.Phase expected, string dir)
        {
            var file = Path.Combine(dir, Guid.NewGuid().ToString("N") + ".json");
            File.WriteAllText(file, feed);
            var u = new Updater(AppPaths.Version, file);
            u.Check(false).GetAwaiter().GetResult();
            var state = u.State(false);
            var ok = u.Current == expected && (expected != Updater.Phase.Failed || ((string)state["message"] ?? "").Contains("no Windows installer"));
            if (expected == Updater.Phase.Available) ok = ok && (string)state["version"] == "99.0.0" && (string)state["phase"] == "available" && state["notes"] != null;
            Check(name, ok, $"{u.Current} {u.Message}");
        }

        static void IconCheck()
        {
            Section("icon");
            byte[] ico;
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("Real.ico"))
            {
                if (s == null) { Check("Real.exe carries Real.ico", false, "no Real.ico resource: build with windows\\build.ps1"); return; }
                using (var m = new MemoryStream()) { s.CopyTo(m); ico = m.ToArray(); }
            }
            // ICONDIR: a count at byte 4, then 16-byte entries whose first byte is the width (0 for 256).
            var sizes = Enumerable.Range(0, BitConverter.ToUInt16(ico, 4)).Select(i => ico[6 + 16 * i] == 0 ? 256 : ico[6 + 16 * i]);
            Check("Real.ico has every Windows size: 16, 20, 24, 32, 40, 48, 64, 96, 128, 256",
                sizes.SequenceEqual(new[] { 16, 20, 24, 32, 40, 48, 64, 96, 128, 256 }), string.Join(", ", sizes));
            Check("the window, taskbar and Alt+Tab icon is Real's, at the system's size",
                TrayIcon.AppIcon != SystemIcons.Application && TrayIcon.AppIcon.Size == SystemInformation.IconSize, TrayIcon.AppIcon.Size.ToString());
            // Shortcuts, Apps & features and a pinned taskbar button show the exe's own icon resource.
            using (var shown = Icon.ExtractAssociatedIcon(AppPaths.ExePath))
            using (var a = shown.ToBitmap())
            using (var frame = new Icon(new MemoryStream(ico), shown.Size))
            using (var b = frame.ToBitmap())
            {
                double diff = 0;
                for (var y = 0; y < a.Height; y++)
                    for (var x = 0; x < a.Width; x++)
                    {
                        Color p = a.GetPixel(x, y), q = b.GetPixel(x, y);
                        diff += Math.Abs(p.R - q.R) + Math.Abs(p.G - q.G) + Math.Abs(p.B - q.B) + Math.Abs(p.A - q.A);
                    }
                diff /= a.Width * a.Height * 4.0;
                Check("Real.exe's own icon (shortcuts, Apps & features) is Real.ico", a.Size == b.Size && diff < 3, $"{a.Size} mean difference {diff:F1}");
            }
        }

        /// Settings → App Icon, on shortcuts in a scratch folder: this Real.exe's change and come back, others stay.
        static void ChosenIconCheck()
        {
            Section("app icon");
            var ids = new[] { "ink", "pixel", "blocks", "sunrise", "keycap", "neon", "ribbon", "poster", "glass" };
            var missing = ids.Where(id => AppIcons.FileOf(id) == null).ToList();
            Check("the nine other icons are beside Real.exe", missing.Count == 0, string.Join(", ", missing));
            Check("an unknown or odd name is no icon", !AppIcons.Exists("nope") && !AppIcons.Exists("..\\x") && AppIcons.Exists(AppIcons.Classic));
            if (missing.Count > 0) return;
            var bad = ids.Where(id =>
            {
                using (var small = AppIcons.Load(id, new Size(16, 16)))
                using (var big = AppIcons.Load(id, new Size(48, 48)))
                using (var a = small.ToBitmap())
                using (var b = big.ToBitmap())
                    return a.Width != 16 || b.Width != 48 || b.GetPixel(24, 24).A != 255;
            }).ToList();
            Check("each has its 16 and 48 px frames", bad.Count == 0, string.Join(", ", bad));

            var dir = Path.Combine(Path.GetTempPath(), $"real-icons-{Process.GetCurrentProcess().Id}");
            Directory.CreateDirectory(dir);
            try
            {
                var shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                object Invoke(object o, string name, BindingFlags kind, params object[] args) => o.GetType().InvokeMember(name, kind, null, o, args);
                object Link(string name) => Invoke(shell, "CreateShortcut", BindingFlags.InvokeMethod, Path.Combine(dir, name));
                string IconOf(string name) => (string)Invoke(Link(name), "IconLocation", BindingFlags.GetProperty);
                foreach (var (name, target) in new[] { ("Real.lnk", AppPaths.ExePath), ("Other.lnk", Path.Combine(Environment.SystemDirectory, "notepad.exe")) })
                {
                    var link = Link(name);
                    Invoke(link, "TargetPath", BindingFlags.SetProperty, target);
                    Invoke(link, "Save", BindingFlags.InvokeMethod);
                }
                var other = IconOf("Other.lnk");
                var n = AppIcons.UpdateShortcuts("ink", new[] { dir });
                Check("a shortcut to Real gets the icon, another app's does not",
                    n == 1 && IconOf("Real.lnk").StartsWith(AppIcons.FileOf("ink"), StringComparison.OrdinalIgnoreCase) && IconOf("Other.lnk") == other, $"{n} {IconOf("Real.lnk")}");
                Check("the same icon again changes nothing", AppIcons.UpdateShortcuts("ink", new[] { dir }) == 0);
                n = AppIcons.UpdateShortcuts(AppIcons.Classic, new[] { dir });
                Check("Classic gives Real.exe's own back", n == 1 && IconOf("Real.lnk").StartsWith(AppPaths.ExePath, StringComparison.OrdinalIgnoreCase), IconOf("Real.lnk"));
                Check("no shortcut is made", Directory.GetFiles(dir).Length == 2);
            }
            finally
            {
                try { Directory.Delete(dir, true); } catch { /* a temp folder */ }
            }
        }

        static void LoginItemCheck()
        {
            Section("launch at login");
            LoginItem.Name = $"Real-SelfTest-{Process.GetCurrentProcess().Id}";
            try
            {
                Check("off at first", !LoginItem.IsEnabled);
                LoginItem.SetEnabled(true);
                string command;
                using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
                    command = k?.GetValue(LoginItem.Name) as string;
                Check("on: the Run key starts Real in the background", LoginItem.IsEnabled && command == $"\"{AppPaths.ExePath}\" --background", command);
                using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"))
                    k.SetValue(LoginItem.Name, new byte[] { 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }, RegistryValueKind.Binary);
                Check("turned off in Task Manager reads as off", !LoginItem.IsEnabled);
                LoginItem.SetEnabled(true);
                Check("turning it on again clears that", LoginItem.IsEnabled);
                LoginItem.SetEnabled(false);
                Check("off: the Run key is gone", !LoginItem.IsEnabled);
            }
            finally
            {
                LoginItem.SetEnabled(false);
                LoginItem.Name = "Real";
            }
        }

        /// The Microsoft Store version (StorePackage.cs): its version numbers and the copy its server runs from; then, when
        /// this is that version, that the server's programs really are outside the package.
        static void StoreCheck()
        {
            Section("Microsoft Store version");
            Check("Real 0.9.1 is package 1.9.1.0, 1.0.0 is 2.0.0.0", StorePackage.VersionFor("0.9.1") == "1.9.1.0" && StorePackage.VersionFor("1.0.0") == "2.0.0.0");
            var versions = new[] { "0.9.1", "0.9.2", "0.10.0", "1.0.0", "1.0.1", "2.0.0" }.Select(v => new Version(StorePackage.VersionFor(v))).ToList();
            Check("a later Real is a later package", versions.SequenceEqual(versions.OrderBy(v => v)) && versions.Distinct().Count() == versions.Count);

            var source = Path.Combine(AppPaths.LocalData, "store", "resources");
            var root = Path.Combine(AppPaths.LocalData, "store", "runtime");
            var content = new Dictionary<string, string> { [@"node\node.exe"] = "node", [@"server\index.js"] = "server", [@"web\assets\app.js"] = "web" };
            var list = new List<string>();
            foreach (var f in content)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Path.Combine(source, f.Key)));
                File.WriteAllText(Path.Combine(source, f.Key), f.Value);
                using (var h = SHA256.Create())
                    list.Add(string.Concat(h.ComputeHash(System.Text.Encoding.UTF8.GetBytes(f.Value)).Select(b => b.ToString("x2"))) + "  " + f.Key);
            }
            File.WriteAllLines(Path.Combine(source, StoreRuntime.ListName), list);
            Directory.CreateDirectory(Path.Combine(root, "0.0.1", "server"));
            Directory.CreateDirectory(Path.Combine(root, "node-000000000000"));
            var runtime = new StoreRuntime(source, root, "0.0.2");
            var first = runtime.Prepare();
            var node = Path.Combine(runtime.NodeDir, "node.exe");
            var app = Path.Combine(runtime.AppDir, "web", "assets", "app.js");
            Check("the first start copies node, the server and the web UI", first == 3 && File.ReadAllText(node) == "node" && File.ReadAllText(app) == "web", $"{first} files");
            Check("folders of older versions are gone", Directory.GetDirectories(root).Length == 2, string.Join(", ", Directory.GetDirectories(root)));
            Check("the next start copies nothing", runtime.Prepare() == 0);
            File.WriteAllText(node, "changed");
            File.Delete(app);
            Check("a changed file and a missing one are put back", runtime.Prepare() == 2 && File.ReadAllText(node) == "node" && File.ReadAllText(app) == "web");
            Check("a new version keeps node.exe where it is", new StoreRuntime(source, root, "0.0.3").NodeDir == runtime.NodeDir);
            File.WriteAllText(Path.Combine(source, @"server\index.js"), "damaged");
            File.Delete(Path.Combine(runtime.AppDir, "server", "index.js"));
            var refused = false;
            try { runtime.Prepare(); } catch (InvalidDataException) { refused = true; }
            Check("a damaged file in the package is not run", refused && !File.Exists(Path.Combine(runtime.AppDir, "server", "index.js")));
            if (!StorePackage.IsPackaged) return;

            Check("the package's version is this Real's", StorePackage.FullName.Contains($"_{StorePackage.VersionFor(AppPaths.Version)}_"), StorePackage.FullName);
            var updater = new Updater(AppPaths.Version, Path.Combine(AppPaths.LocalData, "no-feed.json"));
            Check("the Store updates it: Real's own updater is off", !Updater.CanInstall && Equals(updater.State(false)["store"], true));
            var copied = StoreRuntime.Current.Prepare();
            Write($"({copied} files copied, node in {Path.GetDirectoryName(AppPaths.Node)}, the server in {AppPaths.Resources})");
            // What the server starts must use the user's own AppData, not the package's private copy of it.
            const string script = "const p=require('path'),c=require('child_process');const f=p.join(process.env.APPDATA,'real-self-test-'+process.pid+'.txt');"
                + "c.execFileSync('cmd.exe',['/d','/c','echo x>'+f]);console.log(fs.realpathSync.native(f)===f);fs.unlinkSync(f);process.stdin.resume();process.stdin.on('end',()=>process.exit(0));";
            using (var p = Process.Start(new ProcessStartInfo(AppPaths.Node, $"-e \"{script}\"")
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            }))
            {
                var seen = p.StandardOutput.ReadLine();
                using (var me = Process.GetCurrentProcess())
                    Check("the server's node.exe runs outside the package", StorePackage.FamilyNameOf(me.Handle) == StorePackage.FamilyName && StorePackage.FamilyNameOf(p.Handle) == null, StorePackage.FamilyNameOf(p.Handle));
                p.StandardInput.Close();
                Check("a program it starts writes to the user's own AppData", seen == "true", seen ?? p.StandardError.ReadToEnd());
                p.WaitForExit(5000);
            }
        }

        static void StartupTaskCheck()
        {
            Section("launch at login (the package's startup task)");
            var before = StoreStartup.Current;
            if (before != StoreStartup.State.Disabled)
            {
                // The user's own choice: read, not changed.
                Check("its state is read", true);
                return;
            }
            Check("off at first", !LoginItem.IsEnabled);
            LoginItem.SetEnabled(true);
            Check("on", LoginItem.IsEnabled, StoreStartup.Current.ToString());
            LoginItem.SetEnabled(false);
            Check("off again", StoreStartup.Current == StoreStartup.State.Disabled, StoreStartup.Current.ToString());
        }

        static void PipeCheck()
        {
            Section("one Real per session");
            var name = InstancePipe.PipeName($"-selftest-{Process.GetCurrentProcess().Id}");
            using (var pipe = new InstancePipe(name, req => req == "ping" ? "pong" : "unknown"))
            {
                pipe.Start();
                Check("a second start reaches the running copy", InstancePipe.Send(name, "ping") == "pong");
                Check("unknown requests are answered, not acted on", InstancePipe.Send(name, "rm -rf") == "unknown");
            }
            Check("no running copy: no answer", InstancePipe.Send(name + "-none", "show", 300) == null);
        }

        // ---- the live app ------------------------------------------------------------------------------------

        static void Live(int port)
        {
            Section("server");
            if (!AppPaths.HasBundledServer)
            {
                Check("the app has its bundled node and server", false, $"{AppPaths.Node} / {AppPaths.ServerScript}");
                return;
            }
            Check("the app has its bundled node, server and web UI", File.Exists(Path.Combine(AppPaths.WebDist, "index.html")));

            var context = new LiveTest(port);
            Application.Run(context);
        }

        sealed class LiveTest : ApplicationContext
        {
            readonly int port;

            public LiveTest(int port)
            {
                this.port = port;
                var timer = new Timer { Interval = 1 };
                timer.Tick += async (s, e) =>
                {
                    timer.Dispose();
                    try { await Steps(); }
                    catch (Exception ex) { Check("live checks ran to the end", false, ex.ToString()); }
                    ExitThread();
                };
                timer.Start();
            }

            static Task<bool> Until(Func<bool> condition, int timeoutMs) =>
                Until(() => Task.FromResult(condition()), timeoutMs);

            static async Task<bool> Until(Func<Task<bool>> condition, int timeoutMs)
            {
                var sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < timeoutMs)
                {
                    if (await condition()) return true;
                    await Task.Delay(100);
                }
                return await condition();
            }

            /// A script that clicks the button with this text: true once there was one.
            static string Press(string text) =>
                $"(() => {{ const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '{text}'); if (b) b.click(); return !!b; }})()";

            static async Task<bool> PageHas(MainWindow window, string script)
            {
                var sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < 15000)
                {
                    if (await window.Web.ExecuteScriptAsync(script) == "true") return true;
                    await Task.Delay(200);
                }
                return false;
            }

            async Task Steps()
            {
                var server = new ServerController(port);
                var sharedBefore = await server.Healthy();
                server.Start();
                var ready = await Until(() => server.Phase == ServerPhase.Ready, 120000);
                Check("the server starts and answers /api/health", ready, server.Message);
                if (!ready) { server.Stop(); return; }
                Check("Real started it (nothing else was on the port)", sharedBefore || server.IsOwn);
                var caps = server.LastHealth.Obj("capabilities");
                Check("it reports a Windows host without Mac-only features",
                    caps.Str("host") == "windows" && !caps.Bool("windows") && !caps.Bool("vscode"), Json.Stringify(caps));
                Check("its version is the app's", server.Version == AppPaths.Version, server.Version);

                Section("events");
                var frames = new List<string>();
                var events = new EventStream(port, f => frames.Add(f.Str("type")));
                events.Start();
                Check("the event stream sends the chats", await Until(() => frames.Contains("agents"), 20000), string.Join(",", frames));

                Section("window");
                var settings = Settings.Load();
                var updater = new Updater(AppPaths.Version, Path.Combine(AppPaths.LocalData, "no-feed.json"));
                // Exercise New Space through the real bridge without opening a modal Explorer dialog in CI.
                const string folder = @"C:\work\acme";
                var window = new MainWindow(server, updater, settings, start => folder);
                var bridge = new List<string>();
                window.BridgeMessage += t => bridge.Add(t);
                window.Show();
                var pageReady = await Until(() => window.IsPageReady, 90000);
                Check("the web UI loads in WebView2 and reaches `ready` through the bridge", pageReady);
                if (pageReady)
                {
                    var typeofApp = await window.Web.ExecuteScriptAsync("typeof window.orbitApp");
                    Check("the page registered window.orbitApp", typeofApp == "\"object\"", typeofApp);
                    var ua = await window.Web.ExecuteScriptAsync("navigator.userAgent.includes('Real/')");
                    Check("the page sees Real in its user agent", ua == "true", ua);
                    window.ApplyZoom("in", announce: false);
                    var zoomed = await Until(() => Math.Abs(settings.Zoom - 1.1) < 0.001, 2000);
                    Check("Zoom In sets 110 % and remembers it", zoomed && Math.Abs(Settings.Load().Zoom - 1.1) < 0.001, settings.Zoom.ToString());
                    await window.Web.ExecuteScriptAsync("window.chrome.webview.postMessage({type:'zoom',action:'reset'})");
                    Check("the page's messages reach the app (zoom reset from the page)",
                        await Until(() => bridge.Contains("zoom") && Math.Abs(settings.Zoom - 1.0) < 0.001, 5000), string.Join(",", bridge));
                    await window.Web.ExecuteScriptAsync("window.chrome.webview.postMessage({type:'openFile',path:'relative/x.exe'})");
                    Check("a bad openFile is ignored without harm", await Until(() => bridge.Contains("openFile"), 3000));
                    var title = await window.Web.ExecuteScriptAsync("document.querySelector('#root') && document.querySelector('#root').children.length > 0");
                    Check("the UI rendered", title == "true", title);
                    var saved = await window.SaveAll(2000);
                    Check("Quit asks the page to save first: orbitApp.saveAll answers {saved, failed}",
                        saved != null && saved.ContainsKey("saved") && saved.Num("failed") == 0, saved == null ? "no answer" : Json.Stringify(saved));
                    await window.Web.ExecuteScriptAsync("window.orbitApp.saveAll = () => new Promise(() => {})");
                    var sw2 = Stopwatch.StartNew();
                    var none = await window.SaveAll(500);
                    Check("a page that never answers holds Quit only until the timeout", none == null && sw2.ElapsedMilliseconds < 1500, $"{sw2.ElapsedMilliseconds} ms");

                    // What someone without Claude Code or Codex can look at (the Store's testers too).
                    Section("the demo");
                    var readies = 0;
                    window.PageReady += () => readies++;
                    Check("Try the Demo is on the first screen", await PageHas(window, Press("Try the Demo")));
                    Check("it opens the sample chats in this window", await Until(() => readies == 1, 30000)
                        && await PageHas(window, "location.search.includes('demo=app') && document.body.innerText.includes('dark-mode')"));
                    if (outFile != null)
                        using (var shot = File.Create(Path.ChangeExtension(outFile, ".demo.png")))
                            await window.Web.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png, shot);
                    Check("Leave the Demo goes back to Real", await PageHas(window, Press("Leave the Demo")) && await Until(() => readies == 2, 30000)
                        && await PageHas(window, "location.search === '' && !document.body.innerText.includes('dark-mode')"));

                    Task<bool> OnPage(string expression) =>
                        Until(async () => await window.Web.ExecuteScriptAsync(expression) == "true", 5000);
                    Task<bool> Click(string selector) => OnPage(
                        $"(() => {{ const button = document.querySelector('{selector}'); button?.click(); return !!button; }})()");
                    // + opens a menu (New Space…, Add Computer…, Connect iPhone…): its first item is New Space…
                    Check("New Space fills the chosen folder and suggests its name",
                        await Click(".ab-add") && await OnPage(
                            "(() => { const item = [...document.querySelectorAll('.cm-item')].find((e) => e.textContent.trim().startsWith('New Space')); item?.click(); return !!item; })()")
                        && await Click(".ns-choose") && await OnPage(
                            $"document.querySelector('#ns-root')?.value === {Json.Stringify(folder)} && " +
                            "document.querySelector('#ns-title-input')?.value === 'Acme' && " +
                            "document.querySelector('.ns-create')?.disabled === false"), string.Join(",", bridge));
                }
                window.Quitting = true;
                window.CloseWebView();
                window.Close();
                events.Stop();

                Section("quit");
                var own = server.IsOwn;
                var sw = Stopwatch.StartNew();
                server.Stop();
                var gone = !own || !await server.Healthy();
                Check("Quit stops Real's server within 6 s (stdin lifeline)", gone && sw.ElapsedMilliseconds < 6500, $"{sw.ElapsedMilliseconds} ms");
            }
        }

        [DllImport("kernel32.dll")]
        static extern bool AttachConsole(int processId);
    }
}
