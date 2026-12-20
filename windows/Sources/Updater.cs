// Real updates itself from its GitHub releases, as on the Mac, with Real-update.exe: a copy of the installer the website
// links to (releases/latest/download/Real-Setup.exe), the same bytes under another name, so GitHub's count of
// Real-Setup.exe is new installs only. A release without it gives Real-Setup.exe.
//   check:    the latest release, 30 s after launch and every 6 hours, for a copy the installer put in place (it has
//             its uninstaller); also Check for Updates… in the notification-area menu and Settings → About.
//   download: only after the user chose Update. The installer goes to %LOCALAPPDATA%\Real\Update; its SHA-256 must be
//             the digest GitHub lists for the release asset, and its version resource must be the release's version.
//   install:  Restart to update starts the installer silently (/SILENT /RELAUNCH) and quits Real; the installer waits
//             for Real to exit, replaces it and starts the new version. Settings and chats are not touched.
// The Microsoft Store updates the version installed from it: there Real neither checks nor downloads, and the page's
// Settings → About says so (`store`).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace Real
{
    /// A release version, compared part by part ("0.10.0" > "0.9.9", "1.0" == "1.0.0").
    sealed class AppVersion : IComparable<AppVersion>
    {
        public readonly int[] Parts;

        AppVersion(int[] parts) { Parts = parts; }

        public static AppVersion Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            var raw = text.StartsWith("v") ? text.Substring(1) : text;
            var pieces = raw.Split('.');
            if (pieces.Length == 0 || pieces.Length > 4) return null;
            var parts = new int[pieces.Length];
            for (var i = 0; i < pieces.Length; i++)
            {
                if (pieces[i].Length == 0 || !pieces[i].All(char.IsDigit) || !int.TryParse(pieces[i], out parts[i])) return null;
            }
            return new AppVersion(parts);
        }

        int Part(int i) => i < Parts.Length ? Parts[i] : 0;

        public int CompareTo(AppVersion other)
        {
            for (var i = 0; i < Math.Max(Parts.Length, other.Parts.Length); i++)
                if (Part(i) != other.Part(i)) return Part(i).CompareTo(other.Part(i));
            return 0;
        }

        public override string ToString() => string.Join(".", Parts);
    }

    /// The latest release, as the GitHub API describes it.
    sealed class Release
    {
        public const string AssetName = "Real-Setup.exe";
        /// The installer the updater downloads, first found first: the update copy, then the one older releases have.
        public static readonly string[] AssetNames = { "Real-update.exe", AssetName };
        public string Version;
        public string PageUrl;
        public string SetupUrl;
        public string Sha256; // lowercase hex, from the asset's digest
        public long Size;
        public string Notes = "";

        /// `GET /repos/<owner>/<repo>/releases/latest` → the release, if it is final and has an https Real-update.exe or
        /// Real-Setup.exe with a SHA-256 digest.
        public static Release Parse(string json)
        {
            var o = Json.ParseObject(json);
            var version = AppVersion.Parse(o.Str("tag_name"));
            if (version == null || o.Bool("draft") || o.Bool("prerelease")) return null;
            var page = o.Str("html_url");
            if (page == null || !page.StartsWith("https://")) return null;
            var assets = o.Objects("assets").ToList();
            var asset = AssetNames.Select(n => assets.FirstOrDefault(a => a.Str("name") == n)).FirstOrDefault(a => a != null);
            var url = asset.Str("browser_download_url");
            if (url == null || !url.StartsWith("https://")) return null;
            var digest = asset.Str("digest") ?? "";
            if (!digest.StartsWith("sha256:")) return null;
            var hex = digest.Substring(7).ToLowerInvariant();
            if (hex.Length != 64 || !hex.All(Uri.IsHexDigit)) return null;
            var notes = o.Str("body") ?? "";
            return new Release
            {
                Version = version.ToString(),
                PageUrl = page,
                SetupUrl = url,
                Sha256 = hex,
                Size = (long)(asset.Num("size") ?? 0),
                Notes = notes.Length > 20000 ? notes.Substring(0, 20000) : notes,
            };
        }
    }

    sealed class Updater
    {
        public const string DefaultFeed = "https://api.github.com/repos/RazinAleksandr/real-app/releases/latest";
        static readonly TimeSpan Interval = TimeSpan.FromHours(6);

        public enum Phase { Idle, Checking, UpToDate, Available, Downloading, Ready, Failed }

        public Phase Current { get; private set; } = Phase.Idle;
        public Release Release { get; private set; }
        public string Message { get; private set; }
        public string ReadyFile { get; private set; }

        /// The phase changed: (announce) — the user asked, so the page also says "up to date" or why not.
        public event Action<bool> Changed;

        readonly string feed;
        readonly string currentVersion;
        readonly HttpClient http;
        SynchronizationContext ui;

        public Updater(string currentVersion, string feed = null)
        {
            this.currentVersion = currentVersion;
            this.feed = feed ?? Environment.GetEnvironmentVariable("REAL_UPDATE_FEED") ?? DefaultFeed;
            http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            // A generic name, as on the Mac: nothing about the user goes to GitHub.
            http.DefaultRequestHeaders.UserAgent.ParseAdd($"Real/{currentVersion}");
        }

        /// The installer put this copy in place (its uninstaller is next to Real.exe), and it can write there.
        public static bool CanInstall
        {
            get
            {
                if (StorePackage.IsPackaged || !File.Exists(Path.Combine(AppPaths.AppDir, "unins000.exe"))) return false;
                try
                {
                    var probe = Path.Combine(AppPaths.AppDir, ".write-test-" + Process.GetCurrentProcess().Id);
                    File.WriteAllText(probe, "");
                    File.Delete(probe);
                    return true;
                }
                catch
                {
                    return false;
                }
            }
        }

        public void StartSchedule()
        {
            ui = SynchronizationContext.Current;
            if (!CanInstall) return; // a build run from the repository does not look for updates on its own
            Task.Run(async () =>
            {
                await Task.Delay(TimeSpan.FromSeconds(30));
                while (true)
                {
                    await Check(false);
                    await Task.Delay(Interval);
                }
            });
        }

        void Set(Phase phase, bool announce, string message = null)
        {
            Current = phase;
            Message = message;
            void Raise() { try { Changed?.Invoke(announce); } catch (Exception e) { Log.Error("update state", e); } }
            if (ui != null && SynchronizationContext.Current != ui) ui.Post(_ => Raise(), null);
            else Raise();
        }

        public async Task Check(bool announce)
        {
            if (Current == Phase.Checking || Current == Phase.Downloading || Current == Phase.Ready)
            {
                Set(Current, announce, Message);
                return;
            }
            Set(Phase.Checking, announce);
            try
            {
                string text;
                if (feed.StartsWith("https://")) text = await http.GetStringAsync(feed).ConfigureAwait(false);
                else text = File.ReadAllText(feed.StartsWith("file:") ? new Uri(feed).LocalPath : feed); // the self-test's feed
                var release = Release.Parse(text);
                if (release == null) throw new InvalidOperationException("the latest release has no Windows installer yet");
                var mine = AppVersion.Parse(currentVersion);
                var latest = AppVersion.Parse(release.Version);
                Release = release;
                if (mine != null && latest != null && mine.CompareTo(latest) < 0) Set(Phase.Available, announce);
                else Set(Phase.UpToDate, announce);
            }
            catch (Exception e)
            {
                Log.Error("update check", e);
                Set(Phase.Failed, announce, $"Could not check for updates: {Plain(e)}");
            }
        }

        public async Task Download()
        {
            var release = Release;
            if (Current != Phase.Available || release == null) return;
            if (!CanInstall)
            {
                Set(Phase.Failed, true, $"This copy of Real was not installed with Real-Setup.exe, so it does not update itself. Download it from {release.PageUrl}.");
                return;
            }
            Set(Phase.Downloading, true);
            try
            {
                Directory.CreateDirectory(AppPaths.UpdateDir);
                foreach (var old in Directory.GetFiles(AppPaths.UpdateDir)) TryDelete(old);
                var target = Path.Combine(AppPaths.UpdateDir, $"Real-Setup-{release.Version}.exe");
                var part = target + ".part";
                using (var res = await http.GetAsync(release.SetupUrl, HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false))
                {
                    res.EnsureSuccessStatusCode();
                    using (var input = await res.Content.ReadAsStreamAsync().ConfigureAwait(false))
                    using (var output = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
                        await input.CopyToAsync(output, 81920).ConfigureAwait(false);
                }
                Verify(part, release);
                File.Move(part, target);
                ReadyFile = target;
                Set(Phase.Ready, true);
            }
            catch (Exception e)
            {
                Log.Error("update download", e);
                Set(Phase.Failed, true, $"The update failed: {Plain(e)}");
            }
        }

        /// The downloaded installer is the release's: its SHA-256 is the asset's digest and its version is the release's.
        public static void Verify(string file, Release release)
        {
            string hash;
            using (var sha = SHA256.Create())
            using (var s = File.OpenRead(file))
                hash = string.Concat(sha.ComputeHash(s).Select(b => b.ToString("x2")));
            if (hash != release.Sha256) throw new InvalidOperationException("the downloaded installer is not the one GitHub lists for the release (SHA-256 differs)");
            var info = FileVersionInfo.GetVersionInfo(file);
            // Inno Setup pads its version strings with spaces.
            var stamped = AppVersion.Parse((info.ProductVersion ?? "").Trim().Split(' ', '+')[0]);
            var expected = AppVersion.Parse(release.Version);
            if (stamped == null || expected == null || stamped.CompareTo(expected) != 0)
                throw new InvalidOperationException($"the downloaded installer is version {info.ProductVersion}, not {release.Version}");
            if (!string.Equals((info.ProductName ?? "").Trim(), "Real", StringComparison.Ordinal))
                throw new InvalidOperationException("the downloaded file is not Real's installer");
        }

        /// Starts the downloaded installer; the caller quits Real right after.
        public bool Install()
        {
            if (Current != Phase.Ready || ReadyFile == null || !File.Exists(ReadyFile)) return false;
            try
            {
                Verify(ReadyFile, Release); // again: the file sat in a folder for a while
                var log = Path.Combine(AppPaths.UpdateDir, "install.log");
                using (Process.Start(new ProcessStartInfo(ReadyFile, $"/SILENT /SUPPRESSMSGBOXES /NORESTART /RELAUNCH /LOG=\"{log}\"")
                {
                    UseShellExecute = false,
                    WorkingDirectory = AppPaths.UpdateDir,
                })) { }
                Log.Info($"update {Release.Version}: installer started");
                return true;
            }
            catch (Exception e)
            {
                Log.Error("update install", e);
                Set(Phase.Failed, true, $"Could not start the update: {Plain(e)}");
                return false;
            }
        }

        /// The state the page gets with orbitApp.updateState.
        public Dictionary<string, object> State(bool announce)
        {
            var phase = Current switch
            {
                Phase.Checking => "checking",
                Phase.UpToDate => "upToDate",
                Phase.Available => "available",
                Phase.Downloading => "downloading",
                Phase.Ready => "ready",
                Phase.Failed => "failed",
                _ => "idle",
            };
            var withRelease = Current == Phase.Available || Current == Phase.Downloading || Current == Phase.Ready;
            return new Dictionary<string, object>
            {
                ["phase"] = phase,
                ["current"] = currentVersion,
                ["version"] = withRelease ? Release?.Version : null,
                ["notesUrl"] = withRelease ? Release?.PageUrl : null,
                ["notes"] = withRelease && !string.IsNullOrEmpty(Release?.Notes) ? Release.Notes : null,
                ["message"] = Current == Phase.Failed ? Message : null,
                ["canInstall"] = CanInstall,
                ["store"] = StorePackage.IsPackaged,
                ["announce"] = announce,
            };
        }

        static string Plain(Exception e)
        {
            while (e is AggregateException && e.InnerException != null) e = e.InnerException;
            if (e is HttpRequestException && e.InnerException != null) return e.InnerException.Message;
            return e.Message;
        }

        static void TryDelete(string file)
        {
            try { File.Delete(file); } catch { /* still open: overwritten later */ }
        }
    }
}
