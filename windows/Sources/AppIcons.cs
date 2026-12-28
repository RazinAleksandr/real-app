// Settings → App Icon: the icon Real wears in its window, the taskbar, the notification area and its shortcuts. Kept in the shell's
// settings (Settings.AppIcon, null for Classic). The pictures are icons\<id>.ico beside Real.exe (app/tools/app-icons).
// Shortcuts are the user's own (Start menu, desktop, pinned to the taskbar), so no administrator is needed. Only the
// ones that start this Real.exe are changed, and none is made. The installer makes the first two again at every update, so each start
// puts the chosen icon back. Real.exe itself keeps Classic. The Store version has no choice: its shortcuts belong to
// Windows.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace Real
{
    static class AppIcons
    {
        public const string Classic = "classic";

        static string Folder => Path.Combine(Path.GetDirectoryName(AppPaths.ExePath), "icons");

        /// The .ico of an icon, or null: Classic, an unknown name, or a file this version does not have.
        public static string FileOf(string id)
        {
            if (string.IsNullOrEmpty(id) || id == Classic || !id.All(c => c >= 'a' && c <= 'z')) return null;
            var file = Path.Combine(Folder, id + ".ico");
            return File.Exists(file) ? file : null;
        }

        public static bool Exists(string id) => id == Classic || FileOf(id) != null;

        /// The icon at a size: the chosen one, or Real's own.
        public static Icon Load(string id, Size size)
        {
            var file = FileOf(id);
            if (file != null)
                try { return new Icon(file, size); } catch (Exception e) { Log.Error($"icon {id}", e); }
            try { return new Icon(TrayIcon.AppIcon, size); } catch { return TrayIcon.AppIcon; }
        }

        /// Where the user's shortcuts to Real can be. The self-test uses a scratch folder.
        public static IEnumerable<string> ShortcutFolders()
        {
            yield return Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            yield return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
        }

        /// Gives the shortcuts to this Real.exe the icon. Returns how many were changed.
        public static int UpdateShortcuts(string id, IEnumerable<string> folders)
        {
            var icon = FileOf(id) ?? AppPaths.ExePath;
            var changed = 0;
            foreach (var folder in folders.Where(Directory.Exists))
                foreach (var file in Directory.GetFiles(folder, "*.lnk"))
                    try
                    {
                        if (SetIcon(file, icon)) changed++;
                    }
                    catch (Exception e)
                    {
                        Log.Error($"shortcut {Path.GetFileName(file)}", e);
                    }
            if (changed > 0) SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0, IntPtr.Zero, IntPtr.Zero);
            return changed;
        }

        static bool SetIcon(string file, string icon)
        {
            var link = (IShellLinkW)new ShellLink();
            try
            {
                var stored = (IPersistFile)link;
                stored.Load(file, 2 /* STGM_READWRITE */);
                var text = new StringBuilder(1024);
                link.GetPath(text, text.Capacity, IntPtr.Zero, 0);
                if (!string.Equals(text.ToString(), AppPaths.ExePath, StringComparison.OrdinalIgnoreCase)) return false;
                text.Clear();
                link.GetIconLocation(text, text.Capacity, out var index);
                var now = text.Length == 0 ? AppPaths.ExePath : text.ToString();
                if (index == 0 && string.Equals(now, icon, StringComparison.OrdinalIgnoreCase)) return false;
                link.SetIconLocation(icon, 0);
                stored.Save(file, true);
            }
            finally
            {
                Marshal.FinalReleaseComObject(link);
            }
            var path = Marshal.StringToHGlobalUni(file);
            try { SHChangeNotify(0x00002000 /* SHCNE_UPDATEITEM */, 0x0005 /* SHCNF_PATHW */, path, IntPtr.Zero); }
            finally { Marshal.FreeHGlobal(path); }
            return true;
        }

        /// The taskbar draws a button's icon when it is made: make the window's again, so the change shows at once.
        public static void RefreshTaskbarButton(IntPtr window)
        {
            try
            {
                var bar = (ITaskbarList)new TaskbarList();
                bar.HrInit();
                bar.DeleteTab(window);
                bar.AddTab(window);
                bar.ActivateTab(window);
                Marshal.FinalReleaseComObject(bar);
            }
            catch (Exception e)
            {
                Log.Error("taskbar button", e);
            }
        }

        [DllImport("shell32.dll")]
        static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
        interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int max, IntPtr data, uint flags);
            void GetIDList(out IntPtr list);
            void SetIDList(IntPtr list);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder name, int max);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder dir, int max);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string dir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int max);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
            void GetHotkey(out short key);
            void SetHotkey(short key);
            void GetShowCmd(out int show);
            void SetShowCmd(int show);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int max, out int index);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
            void Resolve(IntPtr window, uint flags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
        }

        [ComImport, Guid("56FDF344-FD6D-11D0-958A-006097C9A090")]
        class TaskbarList { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("56FDF342-FD6D-11D0-958A-006097C9A090")]
        interface ITaskbarList
        {
            void HrInit();
            void AddTab(IntPtr window);
            void DeleteTab(IntPtr window);
            void ActivateTab(IntPtr window);
            void SetActiveAlt(IntPtr window);
        }
    }
}
