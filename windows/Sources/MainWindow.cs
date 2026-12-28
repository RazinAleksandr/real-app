// The main window: Real's web UI in WebView2 (the Edge engine Windows ships), talking to the shell through
// window.chrome.webview (APP.md, "Native ↔ web bridge"). Until the server answers it shows a plain status page.
// Closing the window keeps Real in the notification area; the window's place, size and zoom are remembered.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Real
{
    sealed class MainWindow : Form
    {
        readonly ServerController server;
        readonly Updater updater;
        readonly Settings settings;
        readonly Func<string, string> pickFolder;
        CoreWebView2Environment environment;
        CoreWebView2Controller controller;
        CoreWebView2 web;
        bool initializing;
        bool showingApp;     // the web UI is loaded (not the status page)
        bool pageReady;      // the web UI posted `ready`
        bool dark;
        readonly List<string> queued = new List<string>(); // orbitApp calls waiting for `ready`

        /// The user closed the window for good (Quit), so closing must not just hide it.
        public bool Quitting;
        /// Windows is shutting down or signing out: Quit does not wait for the page then.
        public bool ShuttingDown;
        public event Action QuitRequested;
        /// The page posted `ready` (the self-test waits for it).
        public event Action PageReady;
        /// A bridge message was handled: (type).
        public event Action<string> BridgeMessage;

        /// Settings → App Icon changed it: the notification-area icon and the shortcuts follow (RealApp).
        public event Action<string> IconChanged;
        string WornIcon => AppIcons.Exists(settings.AppIcon ?? AppIcons.Classic) ? settings.AppIcon ?? AppIcons.Classic : AppIcons.Classic;

        void WearIcon(string id)
        {
            if (StorePackage.IsPackaged) return;
            if (id != null && AppIcons.Exists(id) && id != WornIcon)
            {
                settings.AppIcon = id == AppIcons.Classic ? null : id;
                settings.Save();
                Icon = AppIcons.Load(id, SystemInformation.IconSize);
                IconChanged?.Invoke(id);
                if (Visible && ShowInTaskbar) AppIcons.RefreshTaskbarButton(Handle);
            }
            CallPageNow("appIcon", Json.Stringify(WornIcon));
        }

        public bool IsPageReady => pageReady;
        public double Zoom => settings.Zoom;
        public CoreWebView2 Web => web;

        public MainWindow(ServerController server, Updater updater, Settings settings, Func<string, string> pickFolder = null)
        {
            this.server = server;
            this.updater = updater;
            this.settings = settings;
            this.pickFolder = pickFolder ?? (start => FolderPicker.Pick(Handle, start));
            Text = "Real";
            Icon = AppIcons.Load(settings.AppIcon, SystemInformation.IconSize);
            MinimumSize = new Size(640, 420);
            StartPosition = FormStartPosition.Manual;
            dark = Theme.SystemIsDark();
            BackColor = dark ? Theme.DarkBackground : Theme.LightBackground;
            AutoScaleMode = AutoScaleMode.Dpi;
            RestoreBounds_();
            KeyPreview = false;

            server.PhaseChanged += OnServerPhase;
            updater.Changed += announce => CallPage("updateState", Json.Stringify(updater.State(announce)));
        }

        // ---- window place -------------------------------------------------------------------------------------

        void RestoreBounds_()
        {
            var b = settings.WindowBounds;
            var area = Screen.PrimaryScreen.WorkingArea;
            var size = new Size(Math.Min(1360, area.Width - 80), Math.Min(880, area.Height - 60));
            var rect = new Rectangle(area.Left + (area.Width - size.Width) / 2, area.Top + (area.Height - size.Height) / 2, size.Width, size.Height);
            if (b != null)
            {
                var saved = new Rectangle(b[0], b[1], b[2], b[3]);
                // Only on a screen that is still there (a monitor may have been unplugged), at least partly visible.
                if (Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(new Rectangle(saved.X + 40, saved.Y, Math.Max(1, saved.Width - 80), 40))))
                    rect = saved;
            }
            Bounds = rect;
            if (settings.WindowMaximized) WindowState = FormWindowState.Maximized;
        }

        public void SaveBounds()
        {
            if (WindowState == FormWindowState.Minimized) return;
            var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            settings.WindowBounds = new[] { r.X, r.Y, r.Width, r.Height };
            settings.WindowMaximized = WindowState == FormWindowState.Maximized;
            settings.Save();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Theme.ApplyTitleBar(Handle, dark);
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            _ = EnsureWebView();
        }

        /// Shows the window in front (the notification-area icon, a second start, a notification).
        public void ShowInFront()
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = settings.WindowMaximized ? FormWindowState.Maximized : FormWindowState.Normal;
            Activate();
            SetForegroundWindow(Handle);
            controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        }

        /// The window is the one the user works in (notifications stay quiet then).
        public bool InFront => Visible && WindowState != FormWindowState.Minimized && GetForegroundWindow() == Handle;

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            SaveBounds();
            if (!Quitting && e.CloseReason == CloseReason.UserClosing)
            {
                // As on the Mac: the chats keep running and Real keeps watching them from the notification area.
                e.Cancel = true;
                Hide();
                HiddenToTray?.Invoke();
                return;
            }
            if (!Quitting)
            {
                // Windows is shutting down or signing out: quit properly, so the server stops cleanly. The page is
                // asked to save first, without waiting: Windows does not wait for an app that holds the shutdown.
                SaveAllNow();
                ShuttingDown = true;
                Quitting = true;
                QuitRequested?.Invoke();
            }
            base.OnFormClosing(e);
        }

        /// Raised when the close button hid the window.
        public event Action HiddenToTray;

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (controller == null) return;
            controller.IsVisible = WindowState != FormWindowState.Minimized && Visible;
            controller.Bounds = ClientRectangle;
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (controller != null) controller.IsVisible = Visible && WindowState != FormWindowState.Minimized;
        }

        protected override void OnMove(EventArgs e)
        {
            base.OnMove(e);
            controller?.NotifyParentWindowPositionChanged();
        }

        protected override void OnActivated(EventArgs e)
        {
            base.OnActivated(e);
            controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        }

        // ---- WebView2 -----------------------------------------------------------------------------------------

        async Task EnsureWebView()
        {
            if (controller != null || initializing) return;
            initializing = true;
            try
            {
                if (environment == null)
                {
                    Directory.CreateDirectory(AppPaths.WebViewData);
                    var options = new CoreWebView2EnvironmentOptions { AllowSingleSignOnUsingOSPrimaryAccount = false };
                    environment = await CoreWebView2Environment.CreateAsync(null, AppPaths.WebViewData, options);
                }
                controller = await environment.CreateCoreWebView2ControllerAsync(Handle);
                controller.DefaultBackgroundColor = dark ? Theme.DarkBackground : Theme.LightBackground;
                controller.Bounds = ClientRectangle;
                controller.ZoomFactor = settings.Zoom;
                controller.IsVisible = Visible && WindowState != FormWindowState.Minimized;
                controller.AcceleratorKeyPressed += OnAcceleratorKey;
                controller.MoveFocusRequested += (s, e) =>
                {
                    // Tab past the last control comes back to the first: there is nothing else in this window.
                    e.Handled = true;
                    var reason = e.Reason == CoreWebView2MoveFocusReason.Previous ? CoreWebView2MoveFocusReason.Previous : CoreWebView2MoveFocusReason.Next;
                    BeginInvoke(new Action(() => controller?.MoveFocus(reason)));
                };
                controller.ZoomFactorChanged += (s, e) =>
                {
                    // Navigations reset WebView2's zoom per origin; the app's own level wins.
                    if (Math.Abs(controller.ZoomFactor - settings.Zoom) > 0.001) controller.ZoomFactor = settings.Zoom;
                };

                web = controller.CoreWebView2;
                var s = web.Settings;
                s.AreDevToolsEnabled = Environment.GetEnvironmentVariable("REAL_DEVTOOLS") == "1";
                s.AreBrowserAcceleratorKeysEnabled = false; // no F5, Ctrl+P, Ctrl+F of the browser: the page has its own keys
                s.IsZoomControlEnabled = false;             // Ctrl+wheel and Ctrl+± go through the app's zoom
                s.IsStatusBarEnabled = false;
                s.IsPasswordAutosaveEnabled = false;
                s.IsGeneralAutofillEnabled = false;
                s.IsPinchZoomEnabled = false;
                s.IsSwipeNavigationEnabled = false;
                s.IsBuiltInErrorPageEnabled = false;
                s.UserAgent = s.UserAgent + $" Real/{AppPaths.Version}";

                web.WebMessageReceived += OnWebMessage;
                web.NavigationStarting += OnNavigationStarting;
                web.NavigationCompleted += OnNavigationCompleted;
                web.NewWindowRequested += (sender, e) =>
                {
                    e.Handled = true;
                    ShellOpen.OpenUrl(e.Uri);
                };
                web.PermissionRequested += OnPermission;
                web.ContextMenuRequested += OnContextMenu;
                web.ProcessFailed += OnProcessFailed;
                web.DocumentTitleChanged += (sender, e) => { /* the window keeps the name "Real" */ };

                LoadForPhase();
            }
            catch (WebView2RuntimeNotFoundException)
            {
                Log.Error("WebView2 runtime not found");
                var answer = MessageBox.Show(this,
                    "Real needs the Microsoft Edge WebView2 Runtime, which Windows usually has. Install it, then start Real again.\n\nOpen the download page?",
                    "Real", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (answer == DialogResult.Yes) ShellOpen.OpenUrl("https://developer.microsoft.com/microsoft-edge/webview2/");
                Quitting = true;
                QuitRequested?.Invoke();
            }
            catch (Exception e)
            {
                Log.Error("WebView2", e);
                controller = null;
                web = null;
                BeginInvoke(new Action(async () =>
                {
                    await Task.Delay(2000);
                    _ = EnsureWebView();
                }));
            }
            finally
            {
                initializing = false;
            }
        }

        void OnServerPhase()
        {
            if (web == null) return;
            if (server.Phase == ServerPhase.Ready && !showingApp) LoadApp();
            else if (server.Phase != ServerPhase.Ready && !showingApp) ShowStatus();
        }

        void LoadForPhase()
        {
            if (server.Phase == ServerPhase.Ready) LoadApp();
            else ShowStatus();
        }

        void LoadApp()
        {
            showingApp = true;
            pageReady = false;
            web.Navigate(server.Url);
        }

        public void Reload()
        {
            if (web == null) return;
            if (server.Phase == ServerPhase.Ready) LoadApp();
            else ShowStatus();
        }

        void ShowStatus()
        {
            showingApp = false;
            pageReady = false;
            var failed = server.Phase == ServerPhase.Failed;
            var message = string.IsNullOrEmpty(server.Message) ? "Starting Real…" : server.Message;
            web.NavigateToString(StatusPage.Html(message, failed, dark));
        }

        bool IsOwnOrigin(string uri)
        {
            if (!Uri.TryCreate(uri, UriKind.Absolute, out var u)) return false;
            return u.Scheme == "http" && u.Host == "127.0.0.1" && u.Port == server.Port;
        }

        static bool IsStatusPage(string uri) => uri != null && (uri.StartsWith("about:") || uri.StartsWith("data:"));

        void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (IsOwnOrigin(e.Uri) || IsStatusPage(e.Uri)) return;
            // A link that leaves Real opens in the browser.
            e.Cancel = true;
            if (e.IsUserInitiated) ShellOpen.OpenUrl(e.Uri);
        }

        void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!showingApp || e.IsSuccess) return;
            // The server went away while the page loaded; the status page shows until it is back.
            Log.Error($"page did not load: {e.WebErrorStatus}");
            ShowStatus();
            BeginInvoke(new Action(async () =>
            {
                await Task.Delay(1500);
                if (!showingApp && server.Phase == ServerPhase.Ready) LoadApp();
            }));
        }

        void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            Log.Error($"WebView2 process failed: {e.ProcessFailedKind} ({e.Reason})");
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                // The whole engine is gone: make a new one.
                try { controller?.Close(); } catch { /* already gone */ }
                controller = null;
                web = null;
                environment = null;
                showingApp = false;
                pageReady = false;
                BeginInvoke(new Action(() => _ = EnsureWebView()));
            }
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited
                || e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
            {
                BeginInvoke(new Action(Reload));
            }
        }

        void OnPermission(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            var own = IsOwnOrigin(e.Uri);
            switch (e.PermissionKind)
            {
                case CoreWebView2PermissionKind.ClipboardRead:
                case CoreWebView2PermissionKind.Microphone:
                    e.State = own ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
                    break;
                default:
                    e.State = CoreWebView2PermissionState.Deny; // notifications come from the app itself
                    break;
            }
        }

        static readonly HashSet<string> BrowserMenuItems = new HashSet<string>
        {
            "back", "forward", "reload", "saveAs", "print", "createQrCode", "inspectElement", "openLinkInNewWindow",
            "saveLinkAs", "saveImageAs", "saveMediaAs", "share", "webCapture", "openLinkInNewTab", "copyLinkToHighlight",
            "readAloud", "translate", "openInImmersiveReader", "addToCollections", "searchWebFor", "visualSearch",
        };

        void OnContextMenu(object sender, CoreWebView2ContextMenuRequestedEventArgs e)
        {
            // Edit commands (cut, copy, paste, spelling) stay; the browser's own ones (back, print, inspect) go.
            var items = e.MenuItems;
            for (var i = items.Count - 1; i >= 0; i--)
                if (BrowserMenuItems.Contains(items[i].Name)) items.RemoveAt(i);
            // Separators left at the ends or doubled look broken.
            for (var i = items.Count - 1; i >= 0; i--)
            {
                var sep = items[i].Kind == CoreWebView2ContextMenuItemKind.Separator;
                if (sep && (i == 0 || i == items.Count - 1 || items[i - 1].Kind == CoreWebView2ContextMenuItemKind.Separator)) items.RemoveAt(i);
            }
            if (items.Count == 0) e.Handled = true;
        }

        void OnAcceleratorKey(object sender, CoreWebView2AcceleratorKeyPressedEventArgs e)
        {
            if (e.KeyEventKind != CoreWebView2KeyEventKind.KeyDown) return;
            var ctrl = (ModifierKeys & Keys.Control) != 0;
            var alt = (ModifierKeys & Keys.Alt) != 0;
            if (!ctrl || alt) return;
            var key = (Keys)e.VirtualKey;
            string action = null;
            if (key == Keys.Oemplus || key == Keys.Add) action = "in";
            else if (key == Keys.OemMinus || key == Keys.Subtract) action = "out";
            else if (key == Keys.D0 || key == Keys.NumPad0) action = "reset";
            if (action == null) return;
            e.Handled = true;
            ApplyZoom(action, announce: true);
        }

        public void ApplyZoom(string action, bool announce)
        {
            var next = ZoomLevels.Next(settings.Zoom, action);
            settings.Zoom = next;
            settings.Save();
            if (controller != null) controller.ZoomFactor = next;
            CallPage("zoomChanged", Json.Invariant(next), announce ? "{announce:true}" : "{}");
        }

        // ---- bridge -------------------------------------------------------------------------------------------

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> msg;
            try { msg = Json.ParseObject(e.WebMessageAsJson); }
            catch { return; }
            var type = msg.Str("type");
            if (type == null) return;

            if (!IsOwnOrigin(e.Source))
            {
                // The status page may only ask to open the log.
                if (IsStatusPage(e.Source) && type == "openLog") ShellOpen.OpenFile(AppPaths.ServerLog);
                else Log.Error($"bridge: ignored {type} from {e.Source}");
                return;
            }
            try
            {
                HandleMessage(type, msg);
                BridgeMessage?.Invoke(type);
            }
            catch (Exception ex)
            {
                Log.Error($"bridge {type}", ex);
            }
        }

        void HandleMessage(string type, Dictionary<string, object> msg)
        {
            switch (type)
            {
                case "ready":
                    if (msg.Str("page") == "palette") return;
                    pageReady = true;
                    CallPageNow("zoomChanged", Json.Invariant(settings.Zoom), "{}");
                    CallPageNow("updateState", Json.Stringify(updater.State(false)));
                    if (!StorePackage.IsPackaged) CallPageNow("appIcon", Json.Stringify(WornIcon));
                    foreach (var script in queued) _ = web.ExecuteScriptAsync(script);
                    queued.Clear();
                    PageReady?.Invoke();
                    break;
                case "zoom":
                    ApplyZoom(msg.Str("action"), announce: true);
                    break;
                case "appIcon":
                    WearIcon(msg.Str("id"));
                    break;
                case "theme":
                    SetDark(msg.Bool("dark"));
                    break;
                case "pickFolder":
                {
                    var requestId = msg.Str("requestId");
                    if (string.IsNullOrEmpty(requestId)) return;
                    var start = msg.Str("start");
                    // Not inside the WebView2 event: a modal dialog there would nest its message loop.
                    BeginInvoke(new Action(() =>
                    {
                        var path = pickFolder(start);
                        CallPage("folderPicked", Json.Stringify(new Dictionary<string, object> { ["requestId"] = requestId, ["path"] = path }));
                    }));
                    break;
                }
                case "previewFile":
                case "openFile":
                    ShellOpen.OpenFile(msg.Str("path"));
                    break;
                case "openFolder":
                    ShellOpen.OpenFolder(msg.Str("path"));
                    break;
                case "update":
                    if (StorePackage.IsPackaged)
                    {
                        if (msg.Str("action") == "store") ShellOpen.OpenStorePage();
                        break;
                    }
                    switch (msg.Str("action"))
                    {
                        case "check": _ = updater.Check(true); break;
                        case "download": _ = updater.Download(); break;
                        case "install":
                            if (updater.Install()) { Quitting = true; QuitRequested?.Invoke(); }
                            break;
                        case "notes":
                            ShellOpen.OpenUrl(updater.Release?.PageUrl ?? "https://github.com/RazinAleksandr/real-app/releases");
                            break;
                    }
                    break;
                case "openAgent":
                    ShowInFront();
                    OpenAgent(msg.Str("agentId"), msg.Str("draft"));
                    break;
                case "enterSpace":
                case "closeSpace":
                {
                    // Space windows (Chrome, VS Code desktops) are a Mac feature; the page hides them, this is a fallback.
                    var spaceId = msg.Str("spaceId");
                    CallPage("spaceEvent", Json.Stringify(new Dictionary<string, object>
                    {
                        ["spaceId"] = spaceId,
                        ["phase"] = "failed",
                        ["message"] = "Space windows need Real on a Mac.",
                    }));
                    break;
                }
            }
        }

        void SetDark(bool value)
        {
            if (dark == value) return;
            dark = value;
            BackColor = dark ? Theme.DarkBackground : Theme.LightBackground;
            if (controller != null) controller.DefaultBackgroundColor = BackColor;
            Theme.ApplyTitleBar(Handle, dark);
        }

        /// Opens a chat in the page (after it is ready).
        public void OpenAgent(string agentId, string draft = null)
        {
            if (string.IsNullOrEmpty(agentId)) return;
            var opts = draft == null ? "{}" : Json.Stringify(new Dictionary<string, object> { ["draft"] = draft });
            CallPage("openAgent", Json.Stringify(agentId), opts);
        }

        /// window.orbitApp.method(args…), now when the page is ready, else once it is.
        public void CallPage(string method, params string[] args)
        {
            var script = Script(method, args);
            if (pageReady && web != null) _ = web.ExecuteScriptAsync(script);
            else if (method != "zoomChanged" && method != "updateState") queued.Add(script); // those two are sent on ready anyway
        }

        void CallPageNow(string method, params string[] args)
        {
            if (web != null) _ = web.ExecuteScriptAsync(Script(method, args));
        }

        /// Real is quitting: asks the page to save what it has not saved yet (orbitApp.saveAll(), a Promise; the page
        /// gets no pagehide when the app quits) and waits for its answer {saved, failed}, at most `timeoutMs`. Null
        /// when the page is not ready, has no saveAll, fails or is too slow: Quit goes on either way. ExecuteScriptAsync
        /// does not wait for a Promise; the DevTools protocol's Runtime.evaluate does (awaitPromise).
        public async Task<Dictionary<string, object>> SaveAll(int timeoutMs)
        {
            if (!pageReady || web == null) return null;
            var expression = "window.orbitApp && window.orbitApp.saveAll ? window.orbitApp.saveAll() : null";
            try
            {
                var call = web.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
                    Json.Stringify(new Dictionary<string, object> { ["expression"] = expression, ["awaitPromise"] = true, ["returnByValue"] = true }));
                if (await Task.WhenAny(call, Task.Delay(timeoutMs)) != call) return null;
                var reply = Json.ParseObject(await call);
                return reply?.Obj("result")?.Obj("value");
            }
            catch (Exception e)
            {
                Log.Error("saveAll", e);
                return null;
            }
        }

        /// The same call without waiting, when Windows is shutting down and gives no time for an answer.
        public void SaveAllNow() => CallPageNow("saveAll");

        static string Script(string method, string[] args) =>
            $"window.orbitApp && window.orbitApp.{method} && window.orbitApp.{method}({string.Join(",", args)})";

        public void CloseWebView()
        {
            try { controller?.Close(); } catch { /* the engine is gone */ }
            controller = null;
            web = null;
        }

        [DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        static extern IntPtr GetForegroundWindow();
    }

    /// The page shown until the server answers: what is happening, and the log when it failed.
    static class StatusPage
    {
        public static string Html(string message, bool failed, bool dark)
        {
            var bg = dark ? "#181818" : "#eee8d5";
            var fg = dark ? "#cccccc" : "#586e75";
            var faint = dark ? "#8b8b8b" : "#93a1a1";
            var link = dark ? "#3794ff" : "#268bd2";
            var text = System.Net.WebUtility.HtmlEncode(message);
            var log = failed
                ? $"<p class=\"hint\">Real keeps trying. <a href=\"#\" onclick=\"chrome.webview.postMessage({{type:'openLog'}});return false\">Open the server log</a></p>"
                : "";
            return "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>"
                + $"html,body{{margin:0;height:100%;background:{bg};color:{fg};font:13px 'Segoe UI Variable Text','Segoe UI',sans-serif;}}"
                + "body{display:flex;align-items:center;justify-content:center;user-select:none;cursor:default}"
                + "main{max-width:520px;padding:24px;text-align:center}p{margin:8px 0;line-height:1.5}"
                + $".hint{{color:{faint}}}a{{color:{link};text-decoration:none}}a:hover{{text-decoration:underline}}"
                + $".spin{{width:18px;height:18px;margin:0 auto 14px;border:2px solid {faint};border-top-color:transparent;border-radius:50%;animation:r 0.9s linear infinite}}"
                + "@keyframes r{to{transform:rotate(360deg)}}"
                + "</style></head><body><main>"
                + (failed ? "" : "<div class=\"spin\"></div>")
                + $"<p>{text}</p>{log}</main></body></html>";
        }
    }
}
