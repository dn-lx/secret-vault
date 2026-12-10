# Draws the app icon (a key on a rounded square) into packaging\Assets. Run only when changing the icon.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assets = Join-Path (Split-Path -Parent $PSScriptRoot) 'packaging\Assets'
New-Item -ItemType Directory -Force $assets | Out-Null

function New-IconPng([int]$size) {
    $bitmap = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = 'AntiAlias'
    $s = $size / 100.0

    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $r = 22 * $s; $max = 96 * $s; $min = 4 * $s
    $path.AddArc($min, $min, $r * 2, $r * 2, 180, 90)
    $path.AddArc($max - $r * 2, $min, $r * 2, $r * 2, 270, 90)
    $path.AddArc($max - $r * 2, $max - $r * 2, $r * 2, $r * 2, 0, 90)
    $path.AddArc($min, $max - $r * 2, $r * 2, $r * 2, 90, 90)
    $path.CloseFigure()
    $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(20, 102, 92))), $path)

    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), (9 * $s)
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
    $g.DrawEllipse($pen, 20 * $s, 33 * $s, 30 * $s, 30 * $s)
    $g.DrawLine($pen, 50 * $s, 48 * $s, 80 * $s, 48 * $s)
    $g.DrawLine($pen, 77 * $s, 48 * $s, 77 * $s, 63 * $s)
    $g.DrawLine($pen, 63 * $s, 48 * $s, 63 * $s, 59 * $s)
    $g.Dispose()

    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    return , $stream.ToArray()
}

foreach ($pair in @(@('StoreLogo.png', 50), @('Square44x44Logo.png', 44), @('Square150x150Logo.png', 150), @('StoreListing300.png', 300))) {
    [System.IO.File]::WriteAllBytes((Join-Path $assets $pair[0]), (New-IconPng $pair[1]))
}

# .ico with PNG images inside.
$sizes = 16, 24, 32, 48, 256
$images = foreach ($size in $sizes) { , (New-IconPng $size) }
$ico = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $dim = [byte]($sizes[$i] % 256)
    $w.Write($dim); $w.Write($dim); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]$images[$i].Length); $w.Write([uint32]$offset)
    $offset += $images[$i].Length
}
foreach ($image in $images) { $w.Write([byte[]]$image) }
$w.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $assets 'app.ico'), $ico.ToArray())
Write-Host "Icons written to $assets"
