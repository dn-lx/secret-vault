# Drives the built app through its main flows with made-up entries, in a throwaway data folder.
# Needs an unlocked desktop; it overwrites the clipboard and takes about a minute.
#   powershell -ExecutionPolicy Bypass -File tests\ui-smoke.ps1 -WorkDir <empty folder>
param([Parameter(Mandatory)][string]$WorkDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Native {
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)] public static extern IntPtr SendText(IntPtr h, uint msg, IntPtr w, string l);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
}
'@
[Native]::SetProcessDPIAware() | Out-Null

$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'dist\KeyVault.exe'
$data = Join-Path $WorkDir 'data'
$shots = Join-Path $WorkDir 'shots'
New-Item -ItemType Directory -Force $WorkDir, $shots | Out-Null
if (Test-Path $data) { throw "Use an empty work folder: $data already exists." }

$script:failures = 0
function Assert-That([bool]$ok, [string]$what) {
    if ($ok) { Write-Host "  ok    $what" } else { Write-Host "  FAIL  $what"; $script:failures++ }
}

function Find-Element($scope, [string]$id, [string]$name, [int]$seconds = 10) {
    $property = [System.Windows.Automation.AutomationElement]::AutomationIdProperty
    $value = $id
    if ($name) { $property = [System.Windows.Automation.AutomationElement]::NameProperty; $value = $name }
    $condition = New-Object System.Windows.Automation.PropertyCondition $property, $value
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        $found = $scope.FindFirst('Descendants', $condition)
        if ($found) { return $found }
        Start-Sleep -Milliseconds 150
    } while ((Get-Date) -lt $deadline)
    return $null
}
function Get-Element([string]$id) {
    $e = Find-Element $script:window $id
    if (-not $e) { throw "Element '$id' not found" }
    return $e
}
function Invoke-Element($e) { $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 500 }
function Push-Button([string]$id) { Invoke-Element (Get-Element $id) }
function Set-Text([string]$id, [string]$text) { (Get-Element $id).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($text) }
function Get-Text([string]$id) { (Get-Element $id).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value }
function Get-Label([string]$id) { (Get-Element $id).Current.Name }
function Get-Items {
    $condition = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty), ([System.Windows.Automation.ControlType]::ListItem)
    @((Get-Element 'EntryList').FindAll('Children', $condition))
}
function Select-Item([string]$name) {
    $item = Get-Items | Where-Object { $_.Current.Name -eq $name } | Select-Object -First 1
    if (-not $item) { throw "No list entry '$name'" }
    $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    Start-Sleep -Milliseconds 400
}
function Save-Shot([string]$file) {
    Start-Sleep -Milliseconds 400
    $handle = [IntPtr]$script:window.Current.NativeWindowHandle
    $r = New-Object Native+RECT
    [Native]::GetWindowRect($handle, [ref]$r) | Out-Null
    $bitmap = New-Object System.Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    $dc = $g.GetHdc()
    [Native]::PrintWindow($handle, $dc, 2) | Out-Null
    $g.ReleaseHdc($dc); $g.Dispose()
    $bitmap.Save((Join-Path $shots $file)); $bitmap.Dispose()
}
function Start-App([string]$folder) {
    $script:process = Start-Process $exe -ArgumentList '--data', "`"$folder`"" -PassThru
    $condition = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ProcessIdProperty), $script:process.Id
    $deadline = (Get-Date).AddSeconds(20)
    do {
        Start-Sleep -Milliseconds 300
        $script:window = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst('Children', $condition)
    } while (-not $script:window -and (Get-Date) -lt $deadline)
    if (-not $script:window) { throw 'The app window did not appear.' }
    Start-Sleep -Milliseconds 800
}
function Stop-App {
    $script:process.CloseMainWindow() | Out-Null
    if (-not $script:process.WaitForExit(8000)) { $script:process.Kill(); throw 'The app did not close.' }
}
function Add-TestEntry($name, [int]$type, $user, $secret, $notes) {
    Push-Button 'AddButton'
    Set-Text 'EditName' $name
    if ($type -eq 1) {
        $combo = Get-Element 'EditType'
        $expand = $combo.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
        $expand.Expand(); Start-Sleep -Milliseconds 300
        (Find-Element $combo $null 'Password').GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
        $expand.Collapse(); Start-Sleep -Milliseconds 200
    }
    Set-Text 'EditUsername' $user
    Set-Text 'EditSecretHidden' $secret
    Set-Text 'EditNotes' $notes
    Push-Button 'SaveButton'
}
function Confirm-Box([string]$button) {
    $b = Find-Element $script:window $null $button
    if (-not $b) { throw "No '$button' button" }
    Invoke-Element $b
}
function Complete-FileDialog([string]$fileNameId, [string]$path) {
    $box = $null
    $deadline = (Get-Date).AddSeconds(10)
    $isEdit = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty), ([System.Windows.Automation.ControlType]::Edit)
    $byId = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::AutomationIdProperty), $fileNameId
    do {
        Start-Sleep -Milliseconds 300
        $box = $script:window.FindFirst('Descendants', (New-Object System.Windows.Automation.AndCondition $isEdit, $byId))
    } while (-not $box -and (Get-Date) -lt $deadline)
    if (-not $box) { throw 'File dialog did not appear.' }
    # Select all, then replace: unlike UI Automation's SetValue, the dialog notices this.
    $edit = [IntPtr]$box.Current.NativeWindowHandle
    [Native]::SendMessage($edit, 0x00B1, [IntPtr]::Zero, [IntPtr](-1)) | Out-Null
    [Native]::SendText($edit, 0x00C2, [IntPtr]1, $path) | Out-Null
    Start-Sleep -Milliseconds 300
    if ($box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -ne $path) {
        throw 'Could not enter the file name; not pressing Save.'
    }
    # Click the dialog's own Save/Open button; keystrokes would need the window to have focus.
    $isDialog = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ClassNameProperty), '#32770'
    $dialog = $script:window.FindFirst('Descendants', $isDialog)
    $isOk = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::AutomationIdProperty), '1'
    $ok = $dialog.FindAll('Children', $isOk) | Where-Object { $_.Current.NativeWindowHandle } | Select-Object -First 1
    [Native]::PostMessage([IntPtr]$ok.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Start-Sleep -Milliseconds 1000
}

$fakeKey = 'sk-test-FAKE-0000111122223333'
$fakePassword = 'Fake!Passw0rd-not-real'
$backupPassword = 'made-up backup password'

try {
    Write-Host '== first start'
    Start-App $data
    Assert-That ((Get-Label 'EmptyTitle') -eq 'Your vault is empty') 'shows the empty state'
    Save-Shot '1-empty.png'

    Write-Host '== add'
    Add-TestEntry 'Demo API key' 0 '' $fakeKey 'Made-up key for testing'
    Add-TestEntry 'Example mail' 1 'tester@example.test' $fakePassword ''
    Assert-That ((Get-Items).Count -eq 2) 'two entries listed'

    Write-Host '== reveal and copy'
    Select-Item 'Demo API key'
    Assert-That ((Get-Text 'ViewSecret') -notmatch 'FAKE') 'secret hidden by default'
    Save-Shot '2-hidden.png'
    Push-Button 'RevealButton'
    Assert-That ((Get-Text 'ViewSecret') -eq $fakeKey) 'Show reveals the secret'
    Save-Shot '3-revealed.png'
    Select-Item 'Example mail'
    Select-Item 'Demo API key'
    Assert-That ((Get-Text 'ViewSecret') -ne $fakeKey) 'hidden again after switching entries'
    Push-Button 'CopySecretButton'
    Assert-That ([System.Windows.Forms.Clipboard]::GetText() -eq $fakeKey) 'Copy puts the secret on the clipboard'
    $formats = [System.Windows.Forms.Clipboard]::GetDataObject().GetFormats()
    Assert-That ($formats -contains 'CanIncludeInClipboardHistory') 'copy is marked to stay out of clipboard history'
    Start-Sleep -Seconds 32
    Assert-That ([System.Windows.Forms.Clipboard]::GetText() -ne $fakeKey) 'clipboard cleared after 30 seconds'

    Write-Host '== search'
    Set-Text 'SearchBox' 'mail'; Start-Sleep -Milliseconds 400
    Assert-That ((Get-Items).Count -eq 1) 'search narrows the list'
    Set-Text 'SearchBox' 'zzzz'; Start-Sleep -Milliseconds 400
    Assert-That ((Get-Items).Count -eq 0 -and (Get-Label 'EmptyTitle') -eq 'No matches') 'no-match message'
    Set-Text 'SearchBox' ''; Start-Sleep -Milliseconds 400

    Write-Host '== edit'
    Select-Item 'Example mail'
    Push-Button 'EditButton'
    Set-Text 'EditName' 'Example mail (edited)'
    (Get-Element 'EditShowSecret').GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
    Start-Sleep -Milliseconds 400
    Assert-That ((Get-Text 'EditSecretPlain') -eq $fakePassword) 'edit form can show the secret'
    Set-Text 'EditSecretPlain' "$fakePassword-v2"
    Save-Shot '4-editing.png'
    Push-Button 'SaveButton'
    Push-Button 'RevealButton'
    Assert-That ((Get-Text 'ViewSecret') -eq "$fakePassword-v2") 'edit saved'
    Push-Button 'EditButton'
    Push-Button 'SaveButton'
    Push-Button 'RevealButton'
    Assert-That ((Get-Text 'ViewSecret') -eq "$fakePassword-v2") 'saving without changes keeps the secret'

    Write-Host '== persistence'
    Stop-App
    Start-App $data
    Assert-That ((Get-Items).Count -eq 2) 'entries still there after restart'
    $bytes = [System.Text.Encoding]::GetEncoding(28591).GetString([System.IO.File]::ReadAllBytes("$data\vault.dat"))
    Assert-That (-not ($bytes.Contains('sk-test-FAKE') -or $bytes.Contains('Demo API key'))) 'vault file is not readable'

    Write-Host '== backup'
    $backup = Join-Path $WorkDir 'test.kvbackup'
    Push-Button 'BackupButton'
    Set-Text 'First' $backupPassword
    Set-Text 'Second' $backupPassword
    Push-Button 'Ok'
    Complete-FileDialog '1001' $backup
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    while (-not (Test-Path $backup) -and $watch.Elapsed.TotalSeconds -lt 15) { Start-Sleep -Milliseconds 200 }
    Assert-That (Test-Path $backup) 'backup file written'
    Start-Sleep -Milliseconds 500

    Write-Host '== export .env'
    $envFile = Join-Path $WorkDir 'test.env'
    Push-Button 'ExportButton'
    Save-Shot '5-export-warning.png'
    Confirm-Box 'Yes'
    Complete-FileDialog '1001' $envFile
    $envText = if (Test-Path $envFile) { Get-Content $envFile -Raw } else { '' }
    Assert-That ($envText.Contains("DEMO_API_KEY='$fakeKey'")) '.env contains the API key'
    Assert-That (-not $envText.Contains($fakePassword)) '.env leaves passwords out'

    Write-Host '== delete'
    Select-Item 'Demo API key'
    Push-Button 'DeleteButton'
    Confirm-Box 'No'
    Assert-That ((Get-Items).Count -eq 2) 'answering No keeps the entry'
    Push-Button 'DeleteButton'
    Confirm-Box 'Yes'
    Assert-That ((Get-Items).Count -eq 1) 'answering Yes deletes it'
    Stop-App

    Write-Host '== restore into a fresh vault'
    $second = Join-Path $WorkDir 'data-restored'
    Start-App $second
    Push-Button 'RestoreButton'
    Complete-FileDialog '1148' $backup
    Set-Text 'First' $backupPassword
    Push-Button 'Ok'
    Start-Sleep -Seconds 4
    Assert-That ((Get-Items).Count -eq 2) 'both entries restored'
    Save-Shot '6-restored.png'
    Stop-App
}
finally {
    if ($script:process -and -not $script:process.HasExited) {
        try { Save-Shot 'failure.png' } catch {}
        $script:process.Kill()
    }
    if (Test-Path (Join-Path $WorkDir 'test.env')) { Remove-Item (Join-Path $WorkDir 'test.env') }
}

Write-Host ''
if ($script:failures) { Write-Host "$($script:failures) check(s) failed"; exit 1 }
Write-Host 'All UI checks passed'
