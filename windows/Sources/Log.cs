// The shell's log (%USERPROFILE%\.config\orbit\windows-app.log, next to the server's server.log): one line per
// event, kept under 1 MB (the previous one as .1). Writing never throws.
using System;
using System.IO;

namespace Real
{
    static class Log
    {
        const long MaxBytes = 1024 * 1024;
        static readonly object Gate = new object();
        static bool rotated;

        public static void Info(string message) => Write("info", message);
        public static void Error(string message) => Write("error", message);
        public static void Error(string what, Exception e) => Write("error", $"{what}: {e}");

        static void Write(string level, string message)
        {
            try
            {
                lock (Gate)
                {
                    var file = AppPaths.AppLog;
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    if (!rotated)
                    {
                        rotated = true;
                        var info = new FileInfo(file);
                        if (info.Exists && info.Length > MaxBytes)
                        {
                            File.Delete(file + ".1");
                            File.Move(file, file + ".1");
                        }
                    }
                    File.AppendAllText(file, $"{DateTime.UtcNow:yyyy-MM-ddTHH:mm:ss.fffZ} {level} {message}{Environment.NewLine}");
                }
            }
            catch
            {
                // A log that cannot be written must never stop the app.
            }
        }
    }
}
