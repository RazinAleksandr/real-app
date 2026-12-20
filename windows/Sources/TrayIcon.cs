// Real in the notification area, as the menu-bar item on the Mac: Open Real, the chats that need input or just
// finished, Launch at Login, Check for Updates… and Quit Real. Closing the window keeps Real (and the chats it watches)
// running here. Notifications come from the server's `notify` frames, by the Mac's rules: a chat that needs input
// always, a finished one only after 20 s of work; none while Real's window is in front. Clicking one opens the chat.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

namespace Real
{
    sealed class TrayIcon : IDisposable
    {
        const int RecentlyFinishedLimit = 5;
        const double DoneNoticeMinimumWorkSeconds = 20;
        static readonly TimeSpan RecentlyFinishedFor = TimeSpan.FromMinutes(30);

        sealed class AgentRow { public string Id, Name, Status; }
        sealed class Finished { public string Id, Name; public DateTime At; }

        readonly NotifyIcon icon;
        readonly ContextMenuStrip menu;
        readonly Func<bool> windowInFront;
        List<AgentRow> agents = new List<AgentRow>();
        readonly Dictionary<string, string> lastStatus = new Dictionary<string, string>();
        readonly Dictionary<string, DateTime> workingSince = new Dictionary<string, DateTime>();
        readonly List<Finished> finished = new List<Finished>();
        string balloonAgent;

        public event Action OpenRequested;
        public event Action<string> AgentRequested;
        public event Action UpdateCheckRequested;
        public event Action QuitRequested;

        /// Real's icon (windows/icon.ps1) at the size of a window's big icon, which the taskbar and Alt+Tab show: 32 px
        /// at 100 %, 48 at 150 %. The window and the notification area take their small icon from the same frames.
        public static Icon AppIcon { get; } = LoadIcon();

        static Icon LoadIcon()
        {
            try
            {
                using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("Real.ico"))
                    if (s != null) return new Icon(s, SystemInformation.IconSize);
            }
            catch
            {
                // a build without the icon (it is made by build.ps1)
            }
            return SystemIcons.Application;
        }

        public TrayIcon(Func<bool> windowInFront)
        {
            this.windowInFront = windowInFront;
            menu = new ContextMenuStrip { ShowImageMargin = false, ShowCheckMargin = true };
            menu.Opening += (s, e) => Rebuild();
            icon = new NotifyIcon
            {
                Icon = SmallIcon(),
                Text = "Real",
                ContextMenuStrip = menu,
                Visible = true,
            };
            icon.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) OpenRequested?.Invoke(); };
            icon.BalloonTipClicked += (s, e) =>
            {
                var id = balloonAgent;
                balloonAgent = null;
                if (id != null) AgentRequested?.Invoke(id);
                else OpenRequested?.Invoke();
            };
            icon.BalloonTipClosed += (s, e) => balloonAgent = null;
        }

        static Icon SmallIcon()
        {
            var size = SystemInformation.SmallIconSize;
            try { return new Icon(AppIcon, size); } catch { return AppIcon; }
        }

        void Rebuild()
        {
            menu.Items.Clear();
            var open = new ToolStripMenuItem("Open Real", null, (s, e) => OpenRequested?.Invoke()) { Font = new Font(menu.Font, FontStyle.Bold) };
            menu.Items.Add(open);

            var waiting = agents.Where(a => a.Status == "needs_input").ToList();
            PruneFinished();
            if (waiting.Count > 0 || finished.Count > 0)
            {
                menu.Items.Add(new ToolStripSeparator());
                foreach (var a in waiting.Take(10))
                    menu.Items.Add(AgentItem($"{a.Name} — needs input", a.Id));
                foreach (var f in finished)
                    menu.Items.Add(AgentItem($"{f.Name} — finished", f.Id));
            }

            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem("Launch at Login", null, (s, e) => LoginItem.SetEnabled(!LoginItem.IsEnabled)) { Checked = LoginItem.IsEnabled });
            if (!StorePackage.IsPackaged) menu.Items.Add(new ToolStripMenuItem("Check for Updates…", null, (s, e) => UpdateCheckRequested?.Invoke()));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem("Quit Real", null, (s, e) => QuitRequested?.Invoke()));
        }

        ToolStripMenuItem AgentItem(string text, string id) =>
            new ToolStripMenuItem(Clip(text, 60), null, (s, e) => AgentRequested?.Invoke(id));

        void PruneFinished()
        {
            var now = DateTime.UtcNow;
            finished.RemoveAll(f => now - f.At > RecentlyFinishedFor);
        }

        /// A frame from /ws/events.
        public void OnFrame(Dictionary<string, object> frame)
        {
            switch (frame.Str("type"))
            {
                case "agents":
                    SetAgents(frame.Objects("agents").Select(a => new AgentRow
                    {
                        Id = a.Str("id"),
                        Name = a.Str("name") ?? Short(a.Str("id")),
                        Status = a.Str("status") ?? "",
                    }).Where(a => a.Id != null).ToList());
                    break;
                case "notify":
                    OnNotice(frame);
                    break;
            }
        }

        void SetAgents(List<AgentRow> list)
        {
            var now = DateTime.UtcNow;
            foreach (var a in list)
            {
                lastStatus.TryGetValue(a.Id, out var before);
                if (a.Status == "working" && before != "working") workingSince[a.Id] = now;
                lastStatus[a.Id] = a.Status;
            }
            var active = new HashSet<string>(list.Where(a => a.Status == "working" || a.Status == "needs_input").Select(a => a.Id));
            finished.RemoveAll(f => active.Contains(f.Id));
            agents = list;
            var waiting = list.Count(a => a.Status == "needs_input");
            icon.Text = waiting == 0 ? "Real" : Clip(waiting == 1 ? "Real — 1 chat needs input" : $"Real — {waiting} chats need input", 63);
        }

        void OnNotice(Dictionary<string, object> n)
        {
            var id = n.Str("agentId");
            var kind = n.Str("kind");
            if (id == null || (kind != "needs_input" && kind != "done")) return;
            var name = n.Str("name") ?? Short(id);
            var body = Clip(n.Str("reply") ?? n.Str("prompt") ?? "", 180);
            bool show;
            if (kind == "needs_input")
            {
                show = true;
            }
            else
            {
                finished.RemoveAll(f => f.Id == id);
                finished.Insert(0, new Finished { Id = id, Name = name, At = DateTime.UtcNow });
                if (finished.Count > RecentlyFinishedLimit) finished.RemoveRange(RecentlyFinishedLimit, finished.Count - RecentlyFinishedLimit);
                var had = workingSince.TryGetValue(id, out var started);
                workingSince.Remove(id);
                var worked = n.Num("workedMs");
                if (worked.HasValue) show = worked.Value / 1000 >= DoneNoticeMinimumWorkSeconds; // exact, from the server
                else show = !had || (DateTime.UtcNow - started).TotalSeconds >= DoneNoticeMinimumWorkSeconds;
            }
            if (!show || windowInFront()) return;
            Notify(kind == "needs_input" ? $"{name} needs input" : $"{name} finished", body, id,
                kind == "needs_input" ? ToolTipIcon.Warning : ToolTipIcon.Info);
        }

        /// A notification (a Windows toast from the notification-area icon); clicking it opens `agentId`.
        public void Notify(string title, string body, string agentId, ToolTipIcon kind = ToolTipIcon.Info)
        {
            balloonAgent = agentId;
            icon.ShowBalloonTip(10000, Clip(title, 63), string.IsNullOrEmpty(body) ? " " : body, kind);
        }

        static string Short(string id) => id == null ? "Chat" : id.Length > 8 ? id.Substring(0, 8) : id;

        static string Clip(string s, int max)
        {
            s = (s ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
            return s.Length <= max ? s : s.Substring(0, max - 1) + "…";
        }

        public void Dispose()
        {
            icon.Visible = false;
            icon.Dispose();
            menu.Dispose();
        }
    }
}
