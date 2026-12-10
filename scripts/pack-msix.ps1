# Creates an .msix with the packaging API built into Windows (the same one makeappx.exe uses),
# so the Windows SDK is not required. Closing the package validates the manifest.
param(
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][hashtable]$Files,
    [Parameter(Mandatory)][string]$Manifest
)
$ErrorActionPreference = 'Stop'

if (-not ('MsixPacker' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

public static class MsixPacker
{
    [StructLayout(LayoutKind.Sequential)]
    private struct PackageSettings
    {
        public int ForceZip32;
        [MarshalAs(UnmanagedType.IUnknown)] public object HashMethod;
    }

    [ComImport, Guid("beb94909-e451-438b-b5a7-d79e767b75d8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAppxFactory
    {
        IAppxPackageWriter CreatePackageWriter(IStream outputStream, ref PackageSettings settings);
    }

    [ComImport, Guid("9099e33b-246f-41e4-881a-008eb613f858"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAppxPackageWriter
    {
        void AddPayloadFile([MarshalAs(UnmanagedType.LPWStr)] string fileName,
                            [MarshalAs(UnmanagedType.LPWStr)] string contentType,
                            int compressionOption, IStream inputStream);
        void Close(IStream manifest);
    }

    [ComImport, Guid("5842a140-ff9f-4166-8f5c-62f5b7b0c781")]
    private class AppxFactory { }

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern IStream SHCreateStreamOnFileEx(string file, uint mode, uint attributes, bool create, IStream template);

    [DllImport("urlmon.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    [return: MarshalAs(UnmanagedType.IUnknown)]
    private static extern object CreateUri(string uri, uint flags, IntPtr reserved);

    private static IStream Read(string path) { return SHCreateStreamOnFileEx(path, 0x20, 0, false, null); }

    public static void Pack(string output, Hashtable files, string manifest)
    {
        IStream target = SHCreateStreamOnFileEx(output, 0x1001, 0x80, true, null);
        var settings = new PackageSettings { HashMethod = CreateUri("http://www.w3.org/2001/04/xmlenc#sha256", 1, IntPtr.Zero) };
        IAppxPackageWriter writer = ((IAppxFactory)new AppxFactory()).CreatePackageWriter(target, ref settings);
        foreach (DictionaryEntry file in files)
        {
            string name = (string)file.Key;
            string type = name.EndsWith(".png") ? "image/png" : "application/x-msdownload";
            IStream input = Read((string)file.Value);
            writer.AddPayloadFile(name, type, 1 /* normal compression */, input);
            Marshal.ReleaseComObject(input);
        }
        IStream manifestStream = Read(manifest);
        writer.Close(manifestStream);
        Marshal.ReleaseComObject(manifestStream);
        Marshal.ReleaseComObject(writer);
        Marshal.ReleaseComObject(target);
    }
}
'@
}

if (Test-Path $Output) { Remove-Item -Force $Output }
try {
    [MsixPacker]::Pack($Output, $Files, $Manifest)
} catch {
    if (Test-Path $Output) { Remove-Item -Force $Output -ErrorAction SilentlyContinue }
    throw
}
Write-Host "Created $Output"
