# Compiles and runs the automated tests with the C# compiler that ships with Windows.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fx = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$out = Join-Path $root 'build'
New-Item -ItemType Directory -Force $out | Out-Null

$sources = @(Get-ChildItem "$root\src\Core\*.cs", "$root\tests\*.cs" | ForEach-Object FullName)
& "$fx\csc.exe" /nologo /warnaserror /utf8output /codepage:65001 /target:exe "/out:$out\KeyVault.Tests.exe" `
    /r:System.Security.dll /r:System.Runtime.Serialization.dll /r:System.Xml.dll $sources
if ($LASTEXITCODE -ne 0) { throw 'Test build failed.' }

& "$out\KeyVault.Tests.exe"
if ($LASTEXITCODE -ne 0) { throw 'Tests failed.' }
