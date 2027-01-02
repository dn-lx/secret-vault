# Closes the window of a process as a user would, and keeps the clipboard busy until that window is gone.
param([Parameter(Mandatory)][int]$Id)
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Native -Name User32 -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool OpenClipboard(IntPtr owner);
[DllImport("user32.dll")] public static extern bool CloseClipboard();
[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowExW(IntPtr parent, IntPtr after, string type, string title);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
'@
$app = Get-Process -Id $Id
# Not MainWindowHandle: on the desktop of isolated.py no window counts as visible.
$window = [IntPtr]::Zero
do {
  $window = [Native.User32]::FindWindowExW([IntPtr]::Zero, $window, 'Tauri Window', [NullString]::Value)
  if ($window -eq [IntPtr]::Zero) { throw 'The app has no window.' }
  $owner = 0
  [void][Native.User32]::GetWindowThreadProcessId($window, [ref]$owner)
} while ($owner -ne $Id)
for ($i = 0; -not [Native.User32]::OpenClipboard([IntPtr]::Zero); $i++) {
  if ($i -ge 50) { throw 'The clipboard is busy.' }
  Start-Sleep -Milliseconds 20
}
try {
  [void][Native.User32]::PostMessageW($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
  for ($i = 0; [Native.User32]::IsWindow($window); $i++) {
    if ($i -ge 1000) { throw 'The window did not close.' }
    Start-Sleep -Milliseconds 5
  }
} finally { [void][Native.User32]::CloseClipboard() }
# Time to clear the clipboard. WebView2 keeps the process alive on the desktop of isolated.py, so that is no error.
[void]$app.WaitForExit(3000)
