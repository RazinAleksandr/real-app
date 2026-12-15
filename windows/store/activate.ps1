# Starts the installed Store package the way Start does, with arguments, and returns its process (the `windows` workflow).
#   . .\windows\store\activate.ps1; $p = Start-Real $package.PackageFamilyName '--self-test'
Add-Type @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager
{
    [PreserveSig]
    int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint pid);
}

[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
class ApplicationActivationManager { }

public static class RealActivation
{
    public static int Start(string app, string arguments)
    {
        uint pid;
        var hr = ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(app, arguments, 0, out pid);
        if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        return (int)pid;
    }
}
'@

function Start-Real($family, $arguments = '') {
  $id = [RealActivation]::Start("$family!Real", $arguments)
  # A second start hands over and ends at once: then there is no process to return.
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p) { [void]$p.Handle } # keeps its exit code readable
  return $p
}
