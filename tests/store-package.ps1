# Installs the Store package on a throwaway machine and tests it there.
# It trusts a temporary certificate and sets a WebView2 policy, so it does not run on a normal PC.
param(
    [string]$Msix = 'dist\SecretVault-unsigned.msix',
    [string]$Zip = 'dist\SecretVault-portable.zip'
)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'Run this only on a throwaway machine, such as a GitHub runner.' }
$work = Join-Path $env:RUNNER_TEMP 'store-package'
New-Item -ItemType Directory -Force $work | Out-Null
$sdk = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\10.*\x64\makeappx.exe' | Sort-Object FullName | Select-Object -Last 1 | Split-Path

function Invoke-Tool([scriptblock]$Command) {
    $out = & $Command
    if ($LASTEXITCODE -ne 0) { $out | Out-Host; throw "Failed: $Command" }
    $out
}

# The Store signs the real package. This certificate stands in for it.
[xml]$manifest = & { Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zipFile = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $Msix))
    $reader = New-Object IO.StreamReader($zipFile.GetEntry('AppxManifest.xml').Open())
    $reader.ReadToEnd(); $reader.Close(); $zipFile.Dispose() }
$identity = $manifest.Package.Identity
$cert = New-SelfSignedCertificate -Type Custom -KeyUsage DigitalSignature -Subject $identity.Publisher -CertStoreLocation Cert:\CurrentUser\My `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
Export-Certificate -Cert $cert -FilePath "$work\test.cer" | Out-Null
Import-Certificate -FilePath "$work\test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

$first = "$work\first.msix"
$second = "$work\second.msix"
Copy-Item $Msix $first
Invoke-Tool { & "$sdk\makeappx.exe" unpack /o /p $first /d "$work\unpacked" } | Out-Null
$version = [version]$identity.Version
$file = "$work\unpacked\AppxManifest.xml"
(Get-Content $file -Raw -Encoding UTF8).Replace("Version=`"$version`"", "Version=`"$($version.Major).$($version.Minor).$($version.Build + 1).0`"") | Set-Content $file -Encoding UTF8
Invoke-Tool { & "$sdk\makeappx.exe" pack /o /d "$work\unpacked" /p $second } | Out-Null
foreach ($package in $first, $second) { Invoke-Tool { & "$sdk\signtool.exe" sign /fd SHA256 /sha1 $cert.Thumbprint $package } | Out-Null }

# A package does not get this script's environment, so WebView2 takes the debugging port from its policy.
$policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'
New-Item -Force $policy | Out-Null
Set-ItemProperty $policy -Name 'secret-vault.exe' -Value '--remote-debugging-port=9347'
$env:E2E_DIR = $work   # outside AppData, which Windows redirects for packages

Write-Host '== Install'
Add-AppxPackage $first
$installed = Get-AppxPackage $identity.Name
$app = "$($installed.PackageFamilyName)!SecretVault"
Write-Host "$app $($installed.Version)"
$normal = "$env:APPDATA\SecretVault\vault.dat"
$private = "$env:LOCALAPPDATA\Packages\$($installed.PackageFamilyName)\LocalCache\Roaming\SecretVault\vault.dat"
Expand-Archive $Zip "$work\portable" -Force
$exe = "$work\portable\secret-vault.exe"

function Show-Files { Write-Host "   normal place: $(Test-Path $normal)  private place: $(Test-Path $private)" }
function Get-Names { $list = $args; Invoke-Tool { node tests\storage.mjs @list } }

Write-Host '== All window checks inside the package'
node tests\e2e.mjs --package $app
if ($LASTEXITCODE -ne 0) {
    # DIAG
    $id = & tests\activate.ps1 -App $app; Start-Sleep 8; "pid $id"
    Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'secret-vault|msedgewebview2' } | Select-Object ProcessId, Name, CommandLine | Format-List | Out-Host
    Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-5) } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'secret-vault' } | Select-Object -First 4 TimeCreated, Message | Format-List | Out-Host
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $b = [Windows.Forms.SystemInformation]::VirtualScreen; $m = New-Object Drawing.Bitmap $b.Width, $b.Height
    [Drawing.Graphics]::FromImage($m).CopyFromScreen(0, 0, 0, 0, $m.Size); $m.Save("$work\screen.png")
    throw 'Window checks failed.'
}

Write-Host '== New user'
Write-Host "add: $(Get-Names --package $app --add 'Store entry')"; Show-Files
Write-Host '== Update'
Add-AppxPackage $second
Write-Host "version $((Get-AppxPackage $identity.Name).Version): $(Get-Names --package $app)"; Show-Files
Write-Host '== Uninstall'
Get-AppxPackage $identity.Name | Remove-AppxPackage; Show-Files

Write-Host '== User of the setup version'
Write-Host "setup version adds: $(Get-Names $exe --add 'Desktop entry')"; Show-Files
Add-AppxPackage $first
Write-Host "Store version sees: $(Get-Names --package $app)"
Write-Host "Store version adds: $(Get-Names --package $app --add 'Later entry')"; Show-Files
Write-Host "setup version sees: $(Get-Names $exe)"
Get-AppxPackage $identity.Name | Remove-AppxPackage; Show-Files
Write-Host "setup version after uninstall of the Store version: $(Get-Names $exe)"
