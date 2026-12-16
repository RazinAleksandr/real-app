// The window's title bar in the page's colours: dark (#181818) or light (#eee8d5, Solarized), so the frame and the
// page read as one window. Windows 11 takes the exact caption colour; Windows 10 gets its dark or light frame.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace Real
{
    static class Theme
    {
        public static readonly Color DarkBackground = Color.FromArgb(0x18, 0x18, 0x18);
        public static readonly Color LightBackground = Color.FromArgb(0xee, 0xe8, 0xd5);
        static readonly Color DarkText = Color.FromArgb(0xcc, 0xcc, 0xcc);
        static readonly Color LightText = Color.FromArgb(0x58, 0x6e, 0x75);

        /// Windows' app mode (Settings → Personalization → Colors), which the page follows unless the user picked one.
        public static bool SystemIsDark()
        {
            try
            {
                using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                    return k?.GetValue("AppsUseLightTheme") is int v && v == 0;
            }
            catch
            {
                return false;
            }
        }

        public static void ApplyTitleBar(IntPtr hwnd, bool dark)
        {
            if (hwnd == IntPtr.Zero) return;
            var on = dark ? 1 : 0;
            // 20 since Windows 10 20H1; 19 on the builds before it.
            if (DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref on, sizeof(int)) != 0)
                DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_OLD, ref on, sizeof(int));
            var caption = ColorRef(dark ? DarkBackground : LightBackground);
            var text = ColorRef(dark ? DarkText : LightText);
            DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, ref caption, sizeof(int)); // Windows 11; ignored before
            DwmSetWindowAttribute(hwnd, DWMWA_TEXT_COLOR, ref text, sizeof(int));
        }

        static int ColorRef(Color c) => c.R | (c.G << 8) | (c.B << 16);

        const int DWMWA_USE_IMMERSIVE_DARK_MODE_OLD = 19;
        const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        const int DWMWA_CAPTION_COLOR = 35;
        const int DWMWA_TEXT_COLOR = 36;

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    }
}
