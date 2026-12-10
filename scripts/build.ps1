# Tests, builds and packages Key Vault. Needs nothing beyond what ships with Windows 10/11.
#
#   powershell -ExecutionPolicy Bypass -File scripts\build.ps1
#
# For a Microsoft Store upload, pass the values from Partner Center (see docs\STORE-SUBMISSION.md).
param(
    [string]$Version = '1.0.0',
    [string]$DisplayName = 'Key Vault',
    [string]$IdentityName = 'KeyVaultLocal.Preview',
    [string]$Publisher = 'CN=PublisherPlaceholder',
    [string]$PublisherDisplayName = 'Publisher placeholder'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fx = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$build = Join-Path $root 'build'
$dist = Join-Path $root 'dist'
$assets = Join-Path $root 'packaging\Assets'

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Version must look like 1.0.0' }

Write-Host '== Tests'
& (Join-Path $PSScriptRoot 'test.ps1')

Write-Host '== App'
if (-not (Test-Path "$assets\app.ico")) { & (Join-Path $PSScriptRoot 'make-icons.ps1') }
New-Item -ItemType Directory -Force $build, $dist | Out-Null

$info = @"
using System.Reflection;
[assembly: AssemblyTitle("Key Vault")]
[assembly: AssemblyProduct("Key Vault")]
[assembly: AssemblyDescription("Local, encrypted storage for API keys and passwords")]
[assembly: AssemblyVersion("$Version.0")]
[assembly: AssemblyFileVersion("$Version.0")]
"@
Set-Content -Path "$build\AssemblyInfo.cs" -Value $info -Encoding utf8

$runtime = (Get-ChildItem "$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\System.Runtime" -Recurse -Filter System.Runtime.dll | Select-Object -First 1).FullName
$references = @(
    "$fx\WPF\PresentationFramework.dll", "$fx\WPF\PresentationCore.dll", "$fx\WPF\WindowsBase.dll",
    "$fx\System.Xaml.dll", "$fx\System.Security.dll", "$fx\System.Runtime.Serialization.dll", "$fx\System.Xml.dll",
    $runtime, "$fx\System.Runtime.WindowsRuntime.dll",
    "$env:WINDIR\System32\WinMetadata\Windows.Foundation.winmd", "$env:WINDIR\System32\WinMetadata\Windows.Security.winmd"
) | ForEach-Object { "/r:$_" }
$sources = @(Get-ChildItem "$root\src\Core\*.cs", "$root\src\App\*.cs" | ForEach-Object FullName) + "$build\AssemblyInfo.cs"

& "$fx\csc.exe" /nologo /warnaserror /utf8output /codepage:65001 /target:winexe /optimize+ "/out:$build\KeyVault.exe" `
    "/win32manifest:$root\src\App\app.manifest" "/win32icon:$assets\app.ico" `
    "/resource:$root\src\App\MainWindow.xaml,MainWindow.xaml" `
    "/resource:$root\src\App\PasswordDialog.xaml,PasswordDialog.xaml" `
    $references $sources
if ($LASTEXITCODE -ne 0) { throw 'App build failed.' }

Write-Host '== Portable download'
$portable = "$dist\KeyVault-$Version-portable"
if (Test-Path $portable) { Remove-Item -Recurse -Force $portable }
New-Item -ItemType Directory -Force $portable | Out-Null
Copy-Item "$build\KeyVault.exe" $portable
Copy-Item "$root\docs\TESTER-README.txt" "$portable\READ ME FIRST.txt"
Copy-Item "$build\KeyVault.exe" "$dist\KeyVault.exe" -Force
$zip = "$portable.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path "$portable\*" -DestinationPath $zip
Remove-Item -Recurse -Force $portable

Write-Host '== MSIX'
$manifest = Get-Content "$root\packaging\AppxManifest.xml" -Raw -Encoding UTF8
$escape = { param($s) [System.Security.SecurityElement]::Escape($s) }
$manifest = $manifest.Replace('{DisplayName}', (& $escape $DisplayName)).Replace('{IdentityName}', (& $escape $IdentityName)).Replace('{Publisher}', (& $escape $Publisher)).Replace('{PublisherDisplayName}', (& $escape $PublisherDisplayName)).Replace('{Version}', "$Version.0")
Set-Content -Path "$build\AppxManifest.xml" -Value $manifest -Encoding utf8
$msix = "$dist\KeyVault-$Version-unsigned.msix"
& (Join-Path $PSScriptRoot 'pack-msix.ps1') -Output $msix -Files @{
    'KeyVault.exe'                      = "$build\KeyVault.exe"
    'Assets\StoreLogo.png'              = "$assets\StoreLogo.png"
    'Assets\Square44x44Logo.png'        = "$assets\Square44x44Logo.png"
    'Assets\Square150x150Logo.png'      = "$assets\Square150x150Logo.png"
} -Manifest "$build\AppxManifest.xml"

Write-Host ''
Write-Host '== Done'
Get-ChildItem $dist | ForEach-Object { '{0,10:N0} KB  {1}' -f [math]::Ceiling($_.Length / 1KB), $_.FullName }
