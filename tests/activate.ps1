# Starts an installed package the way the Start menu does and prints its process id.
# ACTIVATE_ARGUMENTS holds the command line.
param([Parameter(Mandatory)][string]$App)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Activator2
{
    [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IApplicationActivationManager
    {
        void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint processId);
    }
    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
    private class ApplicationActivationManager { }
    public static uint Start(string app, string arguments)
    {
        uint id;
        ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication(app, arguments, 0, out id);
        return id;
    }
}
'@
[Activator2]::Start($App, $env:ACTIVATE_ARGUMENTS)
