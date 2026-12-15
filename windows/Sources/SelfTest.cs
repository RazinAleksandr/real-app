// Real.exe --self-test [--port 47803] [--out file]: checks the installed app end to end, as Real.app's self-test does
// on the Mac. It runs against a scratch home (ORBIT_HOME, unless the caller set one) and its own port, window data and
// names, so a running Real and the user's settings are not touched: the update rules, file opening rules, the icon
// (every size in Real.ico, the window's, the exe's own), Launch at Login (under a test name), the instance pipe, then
// the bundled server (started, healthy, a Windows host), the web UI in WebView2 (loads, reaches `ready` through the
// bridge, zooms, posts back), the event stream, and a clean stop.
// Prints one line per check (to the console it was started from, and to --out) and exits 0 when all pass.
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

            var scratch = Path.Combine(Path.GetTempPath(), $"real-self-test-{Process.GetCurrentProcess().Id}");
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
                LoginItemCheck();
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

                    Task<bool> OnPage(string expression) =>
                        Until(async () => await window.Web.ExecuteScriptAsync(expression) == "true", 5000);
                    Task<bool> Click(string selector) => OnPage(
                        $"(() => {{ const button = document.querySelector('{selector}'); button?.click(); return !!button; }})()");
                    Check("New Space fills the chosen folder and suggests its name",
                        await Click(".ab-add") && await Click(".cm-item") && await Click(".ns-choose") && await OnPage(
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
