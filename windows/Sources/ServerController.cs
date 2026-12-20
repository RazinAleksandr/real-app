// Starts and supervises Real's server, as Real.app does on the Mac. A healthy server already on the port (another copy
// of Real, or one run from the repository) is shared; otherwise the bundled node runs resources\server\index.js. Ours is
// restarted with backoff (1, 2, 4 … 30 s) when it exits and replaced when it stops answering for 30 s. On quit its
// stdin is closed (ORBIT_STDIN_LIFELINE: Windows has no SIGTERM), and it is killed if it is still there after 3 s.
// Its output goes to server.log (5 MB, then the previous one is kept as server.log.1).
//
// The server is never put in a job object that ends its children with it: Claude Code's background sessions, which the
// server starts, keep running after Real quits, as on the Mac.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

namespace Real
{
    enum ServerPhase { Starting, Ready, Failed }

    sealed class ServerController
    {
        const long LogMaxBytes = 5 * 1024 * 1024;
        static readonly TimeSpan StartupGrace = TimeSpan.FromSeconds(90);
        static readonly TimeSpan HungAfter = TimeSpan.FromSeconds(30);
        static readonly TimeSpan SharedGrace = TimeSpan.FromSeconds(15);

        public readonly int Port;
        public string Url => $"http://127.0.0.1:{Port}/";
        public ServerPhase Phase { get; private set; } = ServerPhase.Starting;
        public string Message { get; private set; } = "";
        /// True while the server answering is the one this app started.
        public bool IsOwn => own != null;
        public string Version { get; private set; }
        public System.Collections.Generic.Dictionary<string, object> LastHealth { get; private set; }

        /// Raised on the UI thread.
        public event Action PhaseChanged;

        readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
        readonly object logGate = new object();
        SynchronizationContext ui;
        CancellationTokenSource cts;
        Process own;
        DateTime ownStartedAt;
        StreamWriter log;
        long logBytes;
        volatile bool stopping;

        public ServerController(int port)
        {
            Port = port;
        }

        /// The port Real uses: --port, else ORBIT_PORT, else config.json's "port" (as the server reads it), else 47800.
        public static int ChoosePort(int? fromArgs)
        {
            if (fromArgs.HasValue) return fromArgs.Value;
            if (int.TryParse(Environment.GetEnvironmentVariable("ORBIT_PORT"), out var envPort) && envPort > 0 && envPort < 65536) return envPort;
            try
            {
                var o = Json.ParseObject(File.ReadAllText(Path.Combine(AppPaths.OrbitHome, "config.json")));
                var p = o.Num("port");
                if (p.HasValue && p.Value >= 1024 && p.Value <= 65535) return (int)p.Value;
            }
            catch
            {
                // no config yet
            }
            return 47800;
        }

        public void Start()
        {
            ui = SynchronizationContext.Current;
            cts = new CancellationTokenSource();
            var token = cts.Token;
            Task.Run(() => Supervise(token));
        }

        async Task Supervise(CancellationToken ct)
        {
            var failures = 0;
            DateTime? unhealthySince = null;
            DateTime? sharedLostAt = null;
            var healthySinceStart = false;
            var nextStart = DateTime.MinValue;

            while (!ct.IsCancellationRequested)
            {
                try
                {
                    if (await Healthy())
                    {
                        if (Phase != ServerPhase.Ready) Log.Info($"server ready on {Port} ({(own != null ? "started by Real" : "shared")}, {Version})");
                        unhealthySince = null;
                        sharedLostAt = null;
                        if (own != null) healthySinceStart = true;
                        failures = 0;
                        SetPhase(ServerPhase.Ready, "");
                        await Task.Delay(5000, ct);
                        continue;
                    }

                    var now = DateTime.UtcNow;
                    if (own != null && own.HasExited)
                    {
                        Log.Error($"server exited with code {SafeExitCode(own)}");
                        own.Dispose();
                        own = null;
                        failures++;
                        nextStart = now + Backoff(failures);
                        SetPhase(ServerPhase.Starting, "Real's server stopped. Starting it again…");
                    }

                    if (own != null)
                    {
                        // Ours is starting (the first scan of chats can take a while) or has stopped answering.
                        if (!healthySinceStart && now - ownStartedAt < StartupGrace)
                        {
                            await Task.Delay(500, ct);
                            continue;
                        }
                        unhealthySince ??= now;
                        if (now - unhealthySince < HungAfter)
                        {
                            await Task.Delay(1000, ct);
                            continue;
                        }
                        Log.Error("server stopped answering; replacing it");
                        KillOwn();
                        failures++;
                        nextStart = now + Backoff(failures);
                        continue;
                    }

                    // No server of ours. A shared one that went away gets a moment to come back (its Real restarts it).
                    if (Phase == ServerPhase.Ready)
                    {
                        sharedLostAt ??= now;
                        if (now - sharedLostAt < SharedGrace)
                        {
                            await Task.Delay(1000, ct);
                            continue;
                        }
                    }
                    if (now < nextStart)
                    {
                        await Task.Delay(nextStart - now, ct);
                        continue;
                    }
                    if (!AppPaths.HasBundledServer)
                    {
                        SetPhase(ServerPhase.Failed, $"This build of Real has no server of its own, and none answers on port {Port}. Start one with: node server/index.js");
                        await Task.Delay(3000, ct);
                        continue;
                    }
                    if (await PortTaken())
                    {
                        SetPhase(ServerPhase.Failed, $"Another program uses port {Port}. Quit it, or set another \"port\" in {Path.Combine(AppPaths.OrbitHome, "config.json")}.");
                        await Task.Delay(5000, ct);
                        continue;
                    }
                    StartOwn();
                    healthySinceStart = false;
                    unhealthySince = null;
                    SetPhase(ServerPhase.Starting, failures > 0 ? "Starting Real's server again…" : "Starting Real…");
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch (Exception e)
                {
                    Log.Error("server supervisor", e);
                    failures++;
                    nextStart = DateTime.UtcNow + Backoff(failures);
                    SetPhase(ServerPhase.Failed, $"Real's server could not start: {e.Message}");
                    try { await Task.Delay(1000, ct); } catch (OperationCanceledException) { return; }
                }
            }
        }

        static TimeSpan Backoff(int failures) => TimeSpan.FromSeconds(Math.Min(30, Math.Pow(2, Math.Max(0, failures - 1))));

        static string SafeExitCode(Process p)
        {
            try { return p.ExitCode.ToString(); } catch { return "?"; }
        }

        /// GET /api/health answers {ok: true}.
        public async Task<bool> Healthy()
        {
            try
            {
                using (var res = await http.GetAsync($"{Url}api/health").ConfigureAwait(false))
                {
                    if (!res.IsSuccessStatusCode) return false;
                    var o = Json.ParseObject(await res.Content.ReadAsStringAsync().ConfigureAwait(false));
                    if (o == null || !o.Bool("ok")) return false;
                    Version = o.Str("version") ?? "";
                    LastHealth = o;
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        /// Something listens on the port but is not a Real server.
        async Task<bool> PortTaken()
        {
            try
            {
                using (var c = new TcpClient())
                {
                    var connect = c.ConnectAsync("127.0.0.1", Port);
                    var done = await Task.WhenAny(connect, Task.Delay(700)).ConfigureAwait(false);
                    return done == connect && c.Connected;
                }
            }
            catch
            {
                return false;
            }
        }

        void StartOwn()
        {
            if (StorePackage.IsPackaged)
            {
                var copied = StoreRuntime.Current.Prepare();
                if (copied > 0) Log.Info($"{copied} files copied to {AppPaths.Resources} and {Path.GetDirectoryName(AppPaths.Node)}");
            }
            var psi = new ProcessStartInfo(AppPaths.Node)
            {
                Arguments = Quote(AppPaths.ServerScript),
                WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = System.Text.Encoding.UTF8,
                StandardErrorEncoding = System.Text.Encoding.UTF8,
            };
            var env = psi.EnvironmentVariables;
            env["PATH"] = FreshPath();
            env["ORBIT_WEB_DIST"] = AppPaths.WebDist;
            env["ORBIT_NO_OSNOTIFY"] = "1"; // the app posts notifications itself
            env["ORBIT_APP"] = "1";
            env["ORBIT_PORT"] = Port.ToString();
            env["ORBIT_PARENT_PID"] = Process.GetCurrentProcess().Id.ToString();
            env["ORBIT_STDIN_LIFELINE"] = "1";
            // Each Space picks its own Claude account; a NODE_OPTIONS meant for the user's own scripts is not the server's.
            env.Remove("CLAUDE_CONFIG_DIR");
            env.Remove("NODE_OPTIONS");

            OpenLog();
            var p = new Process { StartInfo = psi, EnableRaisingEvents = false };
            p.OutputDataReceived += (s, e) => { if (e.Data != null) WriteLog(e.Data); };
            p.ErrorDataReceived += (s, e) => { if (e.Data != null) WriteLog(e.Data); };
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            own = p;
            ownStartedAt = DateTime.UtcNow;
            Log.Info($"server started: pid {p.Id}, port {Port}");
        }

        /// PATH as a new sign-in would have it (the system's, then the user's, from the registry), then whatever this
        /// process had that those lack: a CLI installed after Real started (Claude Code, Codex) is found.
        public static string FreshPath()
        {
            var parts = new System.Collections.Generic.List<string>();
            void Add(string list)
            {
                if (string.IsNullOrEmpty(list)) return;
                foreach (var raw in list.Split(';'))
                {
                    var p = raw.Trim().Trim('"');
                    if (p.Length == 0) continue;
                    if (!parts.Any(x => string.Equals(x.TrimEnd('\\'), p.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))) parts.Add(p);
                }
            }
            string Read(RegistryKey root, string key)
            {
                try
                {
                    using (var k = root.OpenSubKey(key))
                    {
                        var v = k?.GetValue("Path", null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
                        return v == null ? null : Environment.ExpandEnvironmentVariables(v);
                    }
                }
                catch
                {
                    return null;
                }
            }
            Add(Read(Registry.LocalMachine, @"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"));
            Add(Read(Registry.CurrentUser, "Environment"));
            Add(Environment.GetEnvironmentVariable("PATH"));
            return string.Join(";", parts);
        }

        static string Quote(string arg) => "\"" + arg.Replace("\"", "\\\"") + "\"";

        void OpenLog()
        {
            lock (logGate)
            {
                try
                {
                    log?.Dispose();
                    Directory.CreateDirectory(Path.GetDirectoryName(AppPaths.ServerLog));
                    var info = new FileInfo(AppPaths.ServerLog);
                    if (info.Exists && info.Length > LogMaxBytes) Rotate();
                    var fs = new FileStream(AppPaths.ServerLog, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                    logBytes = fs.Length;
                    log = new StreamWriter(fs, new System.Text.UTF8Encoding(false)) { AutoFlush = true };
                }
                catch (Exception e)
                {
                    log = null;
                    Log.Error("server.log", e);
                }
            }
        }

        static void Rotate()
        {
            try
            {
                var old = AppPaths.ServerLog + ".1";
                if (File.Exists(old)) File.Delete(old);
                File.Move(AppPaths.ServerLog, old);
            }
            catch
            {
                // someone has it open: keep appending
            }
        }

        void WriteLog(string line)
        {
            lock (logGate)
            {
                if (log == null) return;
                try
                {
                    log.WriteLine(line);
                    logBytes += line.Length + 2;
                    if (logBytes > LogMaxBytes)
                    {
                        log.Dispose();
                        log = null;
                        Rotate();
                        var fs = new FileStream(AppPaths.ServerLog, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                        logBytes = fs.Length;
                        log = new StreamWriter(fs, new System.Text.UTF8Encoding(false)) { AutoFlush = true };
                    }
                }
                catch
                {
                    // a full disk must not take the server down with it
                }
            }
        }

        void SetPhase(ServerPhase phase, string message)
        {
            if (Phase == phase && Message == message) return;
            Phase = phase;
            Message = message;
            if (ui != null) ui.Post(_ => PhaseChanged?.Invoke(), null);
            else PhaseChanged?.Invoke();
        }

        void KillOwn()
        {
            var p = own;
            own = null;
            if (p == null) return;
            try
            {
                if (!p.HasExited) p.Kill();
                p.WaitForExit(3000);
            }
            catch (Exception e)
            {
                Log.Error("server kill", e);
            }
            finally
            {
                p.Dispose();
            }
        }

        /// Stops the server this app started (closing its lifeline, then killing it after 3 s); a shared one is left
        /// alone. Returns when it is gone.
        public void Stop()
        {
            if (stopping) return;
            stopping = true;
            cts?.Cancel();
            var p = own;
            own = null;
            if (p != null)
            {
                try
                {
                    if (!p.HasExited)
                    {
                        try { p.StandardInput.Close(); } catch { /* already closed */ }
                        if (!p.WaitForExit(3000))
                        {
                            Log.Error("server did not stop within 3 s; killing it");
                            p.Kill();
                            p.WaitForExit(3000);
                        }
                    }
                    Log.Info("server stopped");
                }
                catch (Exception e)
                {
                    Log.Error("server stop", e);
                }
                finally
                {
                    p.Dispose();
                }
            }
            lock (logGate)
            {
                log?.Dispose();
                log = null;
            }
        }
    }
}
