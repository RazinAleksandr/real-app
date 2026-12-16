// Launch at Login for the Microsoft Store version: the package's startup task (store/AppxManifest.xml), because a package's Run
// key is private to it and Windows would not see it. Windows' own switch (Settings → Apps → Startup, Task Manager) has
// the last word: an app cannot turn its task back on once the user turned it off there.
using System;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;

namespace Real
{
    static class StoreStartup
    {
        public const string TaskId = "RealAtLogin"; // as in store/AppxManifest.xml

        /// Windows.ApplicationModel.StartupTaskState
        public enum State { Disabled = 0, DisabledByUser = 1, Enabled = 2, DisabledByPolicy = 3, EnabledByPolicy = 4 }

        // Windows' own class (WinRT), reached by name: a reference to it would need one more package to build Real.
        static readonly Type TaskType = Type.GetType("Windows.ApplicationModel.StartupTask, Windows.ApplicationModel, ContentType=WindowsRuntime", true);

        static object Find() => Wait(TaskType.GetMethod("GetAsync").Invoke(null, new object[] { TaskId }), TaskType);

        public static State Current => Read(Find());

        static State Read(object task) => (State)Convert.ToInt32(TaskType.GetProperty("State").GetValue(task));

        public static bool IsEnabled => Current == State.Enabled || Current == State.EnabledByPolicy;

        public static void SetEnabled(bool on)
        {
            var task = Find();
            if (!on)
            {
                TaskType.GetMethod("Disable").Invoke(task, null);
                return;
            }
            var request = TaskType.GetMethod("RequestEnableAsync");
            var state = (State)Convert.ToInt32(Wait(request.Invoke(task, null), request.ReturnType.GetGenericArguments()[0]));
            Log.Info($"launch at login: {state}");
            // Turned off in Windows' own list: only the user can turn it on again, there.
            if (state == State.DisabledByUser) using (Process.Start(new ProcessStartInfo("ms-settings:startupapps") { UseShellExecute = true })) { }
        }

        /// The result of an IAsyncOperation<result>.
        static object Wait(object operation, Type result)
        {
            var extensions = Type.GetType("System.WindowsRuntimeSystemExtensions, System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089", true);
            var asTask = extensions.GetMethods().First(m => m.Name == "AsTask" && m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1");
            var task = (Task)asTask.MakeGenericMethod(result).Invoke(null, new[] { operation });
            if (!task.Wait(10000)) throw new TimeoutException("Windows did not answer about the startup task");
            return task.GetType().GetProperty("Result").GetValue(task);
        }
    }
}
