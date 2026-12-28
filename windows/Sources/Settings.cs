// The shell's own settings (%LOCALAPPDATA%\Real\settings.json): the window's place and size, the interface zoom and
// whether the "still running in the notification area" hint was shown. Written atomically; a broken file reads as
// the defaults.
using System;
using System.Collections.Generic;
using System.IO;

namespace Real
{
    sealed class Settings
    {
        public double Zoom = 1.0;
        public int[] WindowBounds; // x, y, width, height in screen pixels, or null for the default place
        public bool WindowMaximized;
        public bool TrayHintShown;
        public string AppIcon; // AppIcons.cs; null: Classic

        public static Settings Load()
        {
            var s = new Settings();
            try
            {
                var o = Json.ParseObject(File.ReadAllText(AppPaths.SettingsFile));
                if (o == null) return s;
                var zoom = o.Num("zoom");
                if (zoom.HasValue && zoom.Value >= ZoomLevels.Min && zoom.Value <= ZoomLevels.Max) s.Zoom = zoom.Value;
                if (o.TryGetValue("window", out var w) && w is object[] arr && arr.Length == 4)
                {
                    var b = new int[4];
                    for (var i = 0; i < 4; i++) b[i] = Convert.ToInt32(arr[i]);
                    if (b[2] >= 200 && b[3] >= 150) s.WindowBounds = b;
                }
                s.WindowMaximized = o.Bool("maximized");
                s.TrayHintShown = o.Bool("trayHintShown");
                s.AppIcon = o.Str("appIcon");
            }
            catch
            {
                // first run, or a file that is not ours: the defaults
            }
            return s;
        }

        public void Save()
        {
            try
            {
                var o = new Dictionary<string, object>
                {
                    ["zoom"] = Zoom,
                    ["maximized"] = WindowMaximized,
                    ["trayHintShown"] = TrayHintShown,
                };
                if (AppIcon != null) o["appIcon"] = AppIcon;
                if (WindowBounds != null) o["window"] = WindowBounds;
                Directory.CreateDirectory(AppPaths.LocalData);
                var tmp = AppPaths.SettingsFile + ".tmp";
                File.WriteAllText(tmp, Json.Stringify(o));
                if (File.Exists(AppPaths.SettingsFile)) File.Replace(tmp, AppPaths.SettingsFile, null);
                else File.Move(tmp, AppPaths.SettingsFile);
            }
            catch (Exception e)
            {
                Log.Error("settings not saved", e);
            }
        }
    }

    /// Browser-like zoom steps, 50–200 %, as in Real.app.
    static class ZoomLevels
    {
        public const double Min = 0.5;
        public const double Max = 2.0;
        static readonly double[] Steps = { 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0 };

        public static double Next(double current, string action)
        {
            if (action == "reset") return 1.0;
            if (action == "in")
            {
                foreach (var s in Steps) if (s > current + 0.001) return s;
                return Max;
            }
            if (action == "out")
            {
                for (var i = Steps.Length - 1; i >= 0; i--) if (Steps[i] < current - 0.001) return Steps[i];
                return Min;
            }
            return current;
        }
    }
}
