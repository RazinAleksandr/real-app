// Real.exe: starts Real (one per Windows session), or talks to the copy that runs.
//   Real.exe                 open Real (a second start shows the running copy's window)
//   Real.exe --background    start in the notification area without a window (Launch at Login)
//   Real.exe --quit          ask the running copy to quit and wait until it has (the installer runs this)
//   Real.exe --port N        use port N for the server (else ORBIT_PORT, config.json's "port", 47800)
//   Real.exe --self-test     check the app against a scratch home and port (SelfTest.cs)
using System;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Real
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            int? port = null;
            var i = Array.IndexOf(args, "--port");
            if (i >= 0 && i + 1 < args.Length && int.TryParse(args[i + 1], out var p) && p > 0 && p < 65536) port = p;

            if (args.Contains("--quit")) return QuitRunning();
            if (args.Contains("--version"))
            {
                Console.WriteLine(AppPaths.Version);
                return 0;
            }

            // The same id as the Start menu shortcut: the taskbar groups Real's window with its pinned icon. A package has
            // its own.
            if (!StorePackage.IsPackaged) SetCurrentProcessExplicitAppUserModelID("Real.App");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) => Log.Error("unhandled (UI)", e.Exception);
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Log.Error("unhandled", e.ExceptionObject as Exception ?? new Exception(e.ExceptionObject?.ToString()));
            TaskScheduler.UnobservedTaskException += (s, e) => { Log.Error("unobserved task", e.Exception); e.SetObserved(); };

            if (args.Contains("--self-test")) return SelfTest.Run(port ?? 47803, args);

            using (var mutex = new Mutex(true, InstancePipe.MutexName, out var first))
            {
                if (!first) return HandOver(args.Contains("--background") ? "noop" : "show");
                try
                {
                    var app = new RealApp(port, background: args.Contains("--background"));
                    Application.Run(app);
                    return 0;
                }
                catch (Exception e)
                {
                    Log.Error("Real stopped", e);
                    MessageBox.Show($"Real stopped: {e.Message}\n\nThe log is in {AppPaths.AppLog}.", "Real", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
                finally
                {
                    try { mutex.ReleaseMutex(); } catch { /* not ours anymore */ }
                }
            }
        }

        /// A second start: the running copy shows its window (it may take the foreground: this process has it now).
        static int HandOver(string request)
        {
            AllowSetForegroundWindow(-1);
            for (var attempt = 0; attempt < 20; attempt++)
            {
                if (InstancePipe.Send(InstancePipe.PipeName(), request, 1000) != null) return 0;
                Thread.Sleep(250); // the first copy is still starting
            }
            Log.Error("a running Real did not answer");
            return 1;
        }

        /// --quit: the running copy quits; returns once it is gone (0), or 1 after 30 s.
        static int QuitRunning()
        {
            if (!MutexExists()) return 0;
            InstancePipe.Send(InstancePipe.PipeName(), "quit", 3000);
            for (var waited = 0; waited < 30000; waited += 200)
            {
                if (!MutexExists()) return 0;
                Thread.Sleep(200);
            }
            return 1;
        }

        static bool MutexExists()
        {
            try
            {
                using (Mutex.OpenExisting(InstancePipe.MutexName)) return true;
            }
            catch (WaitHandleCannotBeOpenedException)
            {
                return false;
            }
            catch (UnauthorizedAccessException)
            {
                return true;
            }
        }

        [DllImport("user32.dll")]
        static extern bool AllowSetForegroundWindow(int processId);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
        static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
    }

    /// The running app: the server, the window, the notification-area icon, events, updates.
    sealed class RealApp : ApplicationContext
    {
        readonly Settings settings = Settings.Load();
        readonly ServerController server;
        readonly Updater updater;
        readonly MainWindow window;
        readonly TrayIcon tray;
        readonly EventStream events;
        readonly InstancePipe pipe;
        bool quitting;

        public RealApp(int? port, bool background)
        {
            Log.Info($"Real {AppPaths.Version} starting{(background ? " in the background" : "")}{(StorePackage.IsPackaged ? $" ({StorePackage.FullName})" : "")}");
            server = new ServerController(ServerController.ChoosePort(port));
            updater = new Updater(AppPaths.Version);
            window = new MainWindow(server, updater, settings);
            tray = new TrayIcon(() => window.InFront, settings.AppIcon);
            events = new EventStream(server.Port, tray.OnFrame);
            pipe = new InstancePipe(InstancePipe.PipeName(), OnRequest);

            tray.OpenRequested += () => window.ShowInFront();
            tray.AgentRequested += id => { window.ShowInFront(); window.OpenAgent(id); };
            tray.UpdateCheckRequested += () => { window.ShowInFront(); _ = updater.Check(true); };
            tray.QuitRequested += Quit;
            window.QuitRequested += Quit;
            window.IconChanged += id => { tray.Wear(id); AppIcons.UpdateShortcuts(id, AppIcons.ShortcutFolders()); };
            window.HiddenToTray += () =>
            {
                if (settings.TrayHintShown) return;
                settings.TrayHintShown = true;
                settings.Save();
                tray.Notify("Real is still running", "Your chats keep running. Open Real or quit it from the icon in the notification area.", null);
            };

            // The handle exists before anything posts to the UI thread.
            _ = window.Handle;
            // An update made the shortcuts again, with Real.exe's own icon.
            if (settings.AppIcon != null && !StorePackage.IsPackaged) AppIcons.UpdateShortcuts(settings.AppIcon, AppIcons.ShortcutFolders());
            server.Start();
            events.Start();
            pipe.Start();
            updater.StartSchedule();
            if (!background) window.Show();
        }

        string OnRequest(string request)
        {
            switch (request)
            {
                case "show":
                    window.ShowInFront();
                    return "ok";
                case "quit":
                    window.BeginInvoke(new Action(Quit));
                    return "ok";
                case "noop":
                    return "ok";
                default:
                    return "unknown";
            }
        }

        async void Quit()
        {
            if (quitting) return;
            quitting = true;
            Log.Info("Real quitting");
            window.Quitting = true;
            window.SaveBounds();
            pipe.Dispose();
            events.Stop();
            window.Hide();
            tray.Dispose();
            // First the page saves what it has not saved yet (a board's last strokes, the note being written): it gets
            // no pagehide when the app quits, and the server it saves to stops next. Shutdown does not wait for this
            // (MainWindow.OnFormClosing); everything else waits at most 2 s.
            if (!window.ShuttingDown)
            {
                var answer = await window.SaveAll(2000);
                Log.Info($"quit: saveAll answered {(answer == null ? "nothing" : Json.Stringify(answer))}");
            }
            server.Stop();
            window.CloseWebView();
            ExitThread();
        }
    }
}
