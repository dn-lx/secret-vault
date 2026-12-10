# Tests, builds and packages Secret Vault into dist\.
#
#   powershell -ExecutionPolicy Bypass -File scripts\build.ps1
#
# Needs Node.js, Rust and the Visual Studio C++ Build Tools.
# For a Microsoft Store upload, pass the values from Partner Center (see docs\STORE-SUBMISSION.md).
param(
    # Package what was already built, without testing and compiling again.
    [switch]$SkipBuild,
    [string]$DisplayName = 'Secret Vault',
    [string]$IdentityName = 'SecretVault.Preview',
    [string]$Publisher = 'CN=PublisherPlaceholder',
    [string]$PublisherDisplayName = 'Publisher placeholder'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'env.ps1')
Set-Location $root

function Invoke-Step([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Failed: $Command" }
}

$version = (Get-Content src-tauri\tauri.conf.json -Raw | ConvertFrom-Json).version

if (-not $SkipBuild) {
    Write-Host '== Packages'
    Invoke-Step { npm.cmd ci --no-audit --no-fund }
    Write-Host '== Tests'
    Invoke-Step { cargo test --manifest-path src-tauri/Cargo.toml --release --locked }
    Write-Host '== App and installer'
    Invoke-Step { npx.cmd tauri build -- --locked }
}

$release = Join-Path $root 'src-tauri\target\release'
$dist = Join-Path $root 'dist'
$stage = Join-Path $root 'build'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $dist, $stage | Out-Null
Get-ChildItem $dist -File | Where-Object { $_.Name -like 'SecretVault-*' -or $_.Name -eq 'SHA256SUMS.txt' } | Remove-Item -Force

$setup = Get-ChildItem "$release\bundle\nsis\*_$($version)_x64-setup.exe" | Select-Object -First 1
if (-not $setup) { throw 'Installer not found.' }
Copy-Item $setup.FullName "$dist\SecretVault-$version-setup.exe"

Write-Host '== Portable zip'
Copy-Item "$release\secret-vault.exe" $stage
Copy-Item docs\TESTER-README.txt "$stage\READ ME FIRST.txt"
Compress-Archive -Path "$stage\secret-vault.exe", "$stage\READ ME FIRST.txt" -DestinationPath "$dist\SecretVault-$version-portable.zip"

Write-Host '== MSIX (for the Microsoft Store)'
$manifest = Get-Content packaging\AppxManifest.xml -Raw -Encoding UTF8
$values = @{ DisplayName = $DisplayName; IdentityName = $IdentityName; Publisher = $Publisher; PublisherDisplayName = $PublisherDisplayName; Version = "$version.0" }
foreach ($key in $values.Keys) { $manifest = $manifest.Replace("{$key}", [System.Security.SecurityElement]::Escape($values[$key])) }
Set-Content -Path "$stage\AppxManifest.xml" -Value $manifest -Encoding utf8
$icons = Join-Path $root 'src-tauri\icons'
& (Join-Path $PSScriptRoot 'pack-msix.ps1') -Output "$dist\SecretVault-$version-unsigned.msix" -Manifest "$stage\AppxManifest.xml" -Files @{
    'secret-vault.exe'             = "$release\secret-vault.exe"
    'Assets\StoreLogo.png'         = "$icons\StoreLogo.png"
    'Assets\Square44x44Logo.png'   = "$icons\Square44x44Logo.png"
    'Assets\Square150x150Logo.png' = "$icons\Square150x150Logo.png"
}

$sums = Get-ChildItem $dist -File -Filter SecretVault-* | ForEach-Object { '{0}  {1}' -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Name }
Set-Content -Path "$dist\SHA256SUMS.txt" -Value $sums -Encoding ascii

Write-Host '== Done'
Get-ChildItem $dist | ForEach-Object { '{0,10:N0} KB  {1}' -f [math]::Ceiling($_.Length / 1KB), $_.Name }
