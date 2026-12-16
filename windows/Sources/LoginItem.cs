// Launch at Login: the per-user Run key starts Real in the notification area when the user signs in (off by default,
// as on the Mac). Windows' own Settings → Apps → Startup can turn it off too; that is respected as off. The Microsoft
// Store version has a startup task instead (StoreStartup.cs).
using System;
using Microsoft.Win32;

namespace Real
{
    static class LoginItem
    {
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        const string ApprovedKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

        /// The value name; the self-test uses its own.
        public static string Name = "Real";

        static string Command => $"\"{AppPaths.ExePath}\" --background";

        public static bool IsEnabled
        {
            get
            {
                try
                {
                    if (StorePackage.IsPackaged) return StoreStartup.IsEnabled;
                    using (var run = Registry.CurrentUser.OpenSubKey(RunKey))
                    {
                        if (!(run?.GetValue(Name) is string)) return false;
                    }
                    // StartupApproved: the first byte is 2 (or 6) while enabled, 3 (or 7) when the user turned it off.
                    using (var approved = Registry.CurrentUser.OpenSubKey(ApprovedKey))
                    {
                        if (approved?.GetValue(Name) is byte[] b && b.Length > 0 && (b[0] & 1) == 1) return false;
                    }
                    return true;
                }
                catch
                {
                    return false;
                }
            }
        }

        public static void SetEnabled(bool on)
        {
            try
            {
                if (StorePackage.IsPackaged)
                {
                    StoreStartup.SetEnabled(on);
                    return;
                }
                using (var run = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (on) run.SetValue(Name, Command, RegistryValueKind.String);
                    else run.DeleteValue(Name, false);
                }
                // Clear a "disabled" mark from Task Manager, so turning it on here works.
                using (var approved = Registry.CurrentUser.OpenSubKey(ApprovedKey, true))
                {
                    approved?.DeleteValue(Name, false);
                }
            }
            catch (Exception e)
            {
                Log.Error("launch at login", e);
            }
        }
    }
}
