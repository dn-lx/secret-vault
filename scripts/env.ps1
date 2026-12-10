# Prepares the build environment. With Visual Studio Build Tools installed (as on GitHub Actions)
# nothing needs to change. Otherwise a portable LLVM + Windows SDK under %LOCALAPPDATA%\orch-tools is used.
$tools = Join-Path $env:LOCALAPPDATA 'orch-tools'
$sdk = Join-Path $tools 'widget-xwin\sdk'
if (Test-Path -LiteralPath $sdk) {
    $llvm = Join-Path $tools 'widget-llvm\bin'
    $env:CARGO_HOME = Join-Path $tools 'widget-rust\cargo'
    $env:RUSTUP_HOME = Join-Path $tools 'widget-rust\rustup'
    $env:PATH = "$env:CARGO_HOME\bin;$llvm;$env:PATH"
    $env:LIB = "$sdk\crt\lib\x86_64;$sdk\sdk\lib\um\x86_64;$sdk\sdk\lib\ucrt\x86_64"
    $env:INCLUDE = "$sdk\crt\include;$sdk\sdk\include\um;$sdk\sdk\include\shared;$sdk\sdk\include\ucrt"
    $env:RC = "$llvm\llvm-rc.exe"
    $env:CC = "$llvm\clang.exe --driver-mode=cl --target=x86_64-pc-windows-msvc"
    $env:CXX = $env:CC
    $env:AR = "$llvm\llvm-lib.exe"
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = "$llvm\lld-link.exe"
}
