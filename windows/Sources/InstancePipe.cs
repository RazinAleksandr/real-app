// One Real per Windows session. The first copy holds a named mutex (the installer waits on the same name before it
// replaces the app) and listens on a named pipe; a second copy hands its request to the first and exits: `show` (the
// Start menu or a second double-click), `quit` (Real.exe --quit, which the installer and uninstaller run).
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Real
{
    sealed class InstancePipe : IDisposable
    {
        public const string MutexName = "Real-App";

        public static string PipeName(string suffix = "")
        {
            var sid = WindowsIdentity.GetCurrent().User?.Value ?? Environment.UserName;
            return $"Real-App-{sid}-{Process.GetCurrentProcess().SessionId}{suffix}";
        }

        readonly string name;
        readonly Func<string, string> handle;
        readonly CancellationTokenSource cts = new CancellationTokenSource();
        SynchronizationContext ui;

        /// handle(request) runs on the UI thread and returns the answer.
        public InstancePipe(string name, Func<string, string> handle)
        {
            this.name = name;
            this.handle = handle;
        }

        public void Start()
        {
            ui = SynchronizationContext.Current;
            var token = cts.Token;
            Task.Run(() => Listen(token));
        }

        async Task Listen(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    using (var server = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous))
                    {
                        await server.WaitForConnectionAsync(ct).ConfigureAwait(false);
                        var request = await ReadLine(server, ct).ConfigureAwait(false);
                        var answer = "ok";
                        if (request != null)
                        {
                            var done = new TaskCompletionSource<string>();
                            void Run()
                            {
                                try { done.TrySetResult(handle(request) ?? "ok"); }
                                catch (Exception e) { done.TrySetResult("error: " + e.Message); }
                            }
                            if (ui != null) ui.Post(_ => Run(), null); else Run();
                            answer = await done.Task.ConfigureAwait(false);
                        }
                        var bytes = Encoding.UTF8.GetBytes(answer + "\n");
                        await server.WriteAsync(bytes, 0, bytes.Length, ct).ConfigureAwait(false);
                        server.WaitForPipeDrain();
                    }
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch (Exception e)
                {
                    Log.Error("instance pipe", e);
                    try { await Task.Delay(500, ct).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
                }
            }
        }

        static async Task<string> ReadLine(Stream s, CancellationToken ct)
        {
            var buf = new byte[1];
            var sb = new StringBuilder();
            while (sb.Length < 4096)
            {
                var n = await s.ReadAsync(buf, 0, 1, ct).ConfigureAwait(false);
                if (n == 0) break;
                if (buf[0] == (byte)'\n') break;
                sb.Append((char)buf[0]);
            }
            return sb.Length == 0 ? null : sb.ToString().Trim();
        }

        /// Sends a request to the running copy → its answer, or null when no copy listens.
        public static string Send(string name, string request, int timeoutMs = 5000)
        {
            try
            {
                using (var client = new NamedPipeClientStream(".", name, PipeDirection.InOut))
                {
                    client.Connect(timeoutMs);
                    var bytes = Encoding.UTF8.GetBytes(request + "\n");
                    client.Write(bytes, 0, bytes.Length);
                    client.Flush();
                    using (var reader = new StreamReader(client, Encoding.UTF8))
                        return reader.ReadLine();
                }
            }
            catch
            {
                return null;
            }
        }

        public void Dispose() => cts.Cancel();
    }
}
