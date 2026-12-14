// Where Real for Windows finds its parts and keeps its data. The installer puts the app in
// %LOCALAPPDATA%\Programs\Real (Real.exe, resources\node, resources\server, resources\web); Real's settings, chats'
// metadata and logs live where the server keeps them on every platform (%USERPROFILE%\.config\orbit), and the shell's
// own state (window, zoom, WebView2 profile, downloaded updates) in %LOCALAPPDATA%\Real.
using System;
using System.IO;
using System.Reflection;

namespace Real
{
    static class AppPaths
    {
        public static readonly string AppDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        public static readonly string ExePath = Assembly.GetExecutingAssembly().Location;

        public static string Resources => Path.Combine(AppDir, "resources");
        public static string Node => Path.Combine(Resources, "node", "node.exe");
        public static string ServerScript => Path.Combine(Resources, "server", "index.js");
        public static string WebDist => Path.Combine(Resources, "web");

        static string Home => Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

        /// The server's folder (ORBIT_HOME): config.json, server.log. A test points it elsewhere.
        public static string OrbitHome
        {
            get
            {
                var env = Environment.GetEnvironmentVariable("ORBIT_HOME");
                return string.IsNullOrEmpty(env) ? Path.Combine(Home, ".config", "orbit") : Path.GetFullPath(env);
            }
        }

        public static string ServerLog => Path.Combine(OrbitHome, "server.log");
        public static string AppLog => Path.Combine(OrbitHome, "windows-app.log");

        /// The shell's own data. REAL_LOCAL_DATA moves it (the self-test uses a scratch folder).
        public static string LocalData
        {
            get
            {
                var env = Environment.GetEnvironmentVariable("REAL_LOCAL_DATA");
                if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Real");
            }
        }

        public static string WebViewData => Path.Combine(LocalData, "WebView2");
        public static string UpdateDir => Path.Combine(LocalData, "Update");
        public static string SettingsFile => Path.Combine(LocalData, "settings.json");

        /// The version the build stamped in (server/package.json's), e.g. "0.9.0".
        public static string Version
        {
            get
            {
                var info = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0.0.0";
                var plus = info.IndexOf('+');
                return plus >= 0 ? info.Substring(0, plus) : info;
            }
        }

        /// True for an app that came with the installer (it has its bundled server), false for a bare build.
        public static bool HasBundledServer => File.Exists(Node) && File.Exists(ServerScript);
    }
}
