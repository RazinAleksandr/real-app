// The server's /ws/events stream, for the notification-area icon and notifications: `agents` frames (every chat and
// its status) and `notify` frames (a chat needs input or finished). Reconnects every 2 s while the server is away.
// Frames are handed over on the UI thread.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Real
{
    sealed class EventStream
    {
        readonly Uri uri;
        readonly Action<Dictionary<string, object>> onFrame;
        SynchronizationContext ui;
        CancellationTokenSource cts;

        public EventStream(int port, Action<Dictionary<string, object>> onFrame)
        {
            uri = new Uri($"ws://127.0.0.1:{port}/ws/events");
            this.onFrame = onFrame;
        }

        public void Start()
        {
            ui = SynchronizationContext.Current;
            cts = new CancellationTokenSource();
            var token = cts.Token;
            Task.Run(() => Loop(token));
        }

        public void Stop() => cts?.Cancel();

        async Task Loop(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    using (var ws = new ClientWebSocket())
                    {
                        ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(20);
                        await ws.ConnectAsync(uri, ct).ConfigureAwait(false);
                        var buffer = new byte[64 * 1024];
                        using (var message = new MemoryStream())
                        {
                            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
                            {
                                var r = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), ct).ConfigureAwait(false);
                                if (r.MessageType == WebSocketMessageType.Close) break;
                                message.Write(buffer, 0, r.Count);
                                if (message.Length > 32 * 1024 * 1024) message.SetLength(0); // never hold a runaway frame
                                if (!r.EndOfMessage) continue;
                                if (r.MessageType == WebSocketMessageType.Text)
                                {
                                    var frame = Json.ParseObject(Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length));
                                    if (frame != null) Post(frame);
                                }
                                message.SetLength(0);
                            }
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch
                {
                    // the server is restarting or not there yet
                }
                try { await Task.Delay(2000, ct).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
            }
        }

        void Post(Dictionary<string, object> frame)
        {
            if (ui != null) ui.Post(_ => Safe(frame), null);
            else Safe(frame);
        }

        void Safe(Dictionary<string, object> frame)
        {
            try { onFrame(frame); }
            catch (Exception e) { Log.Error("event frame", e); }
        }
    }
}
