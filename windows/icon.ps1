# Real's icon for Windows and the installer's pictures, made from the Mac app's icon (APP.md, "Windows"):
#   Real.ico                      16, 20, 24, 32, 40, 48, 64, 96, 128 and 256 px: Real.exe, its window, the taskbar,
#                                 Alt+Tab, shortcuts, Apps & features, Real-Setup.exe and the uninstaller
#   wizard-<w>x<h>.bmp            the installer's large picture (Welcome and Finished pages), 100 % to 200 %
#   wizard-small-<n>.bmp          its small picture (top right of the other pages), 100 %, 150 %, 200 %
# 40 px and up are app/Resources/AppIcon.png scaled down. 16 to 32 px are drawn again from the R. in
# web/public/icon.svg, flat and a little larger, with the letter on whole pixels, so it stays readable.
#
#   .\windows\icon.ps1 -Out windows\obj [-Preview <folder>]     -Preview also writes every frame and picture as PNG
#   .\windows\icon.ps1 -Out windows\obj -Tiles <folder>         and the PNGs the Microsoft Store package needs (msix.ps1)
param(
  [Parameter(Mandatory = $true)] [string]$Out,
  [string]$Preview,
  [string]$Tiles
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$Root = Split-Path $PSScriptRoot -Parent
New-Item -ItemType Directory -Force -Path $Out | Out-Null
if ($Preview) { New-Item -ItemType Directory -Force -Path $Preview | Out-Null }
if ($Tiles) { New-Item -ItemType Directory -Force -Path $Tiles | Out-Null }

$Sizes = 16, 20, 24, 32, 40, 48, 64, 96, 128, 256
$Background = [System.Drawing.Color]::FromArgb(255, 0x1B, 0x1E, 0x25)
$Letter = [System.Drawing.Color]::FromArgb(255, 0xF5, 0xF7, 0xFC)
$Dot = [System.Drawing.Color]::FromArgb(255, 0x3B, 0x9B, 0xFF)

function New-Canvas($w, $h, $format = [System.Drawing.Imaging.PixelFormat]::Format32bppArgb) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h, $format
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality  # whole numbers are pixel edges
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  return $bmp, $g
}

# ---- the Mac icon, cropped to its rounded square --------------------------------------------------------------------

$src = [System.Drawing.Bitmap]::FromFile((Join-Path $Root 'app\Resources\AppIcon.png'))
# The Mac icon has a margin (and a shadow) around its rounded square; a Windows icon fills its square.
$minX = $src.Width; $minY = $src.Height; $maxX = 0; $maxY = 0
for ($y = 0; $y -lt $src.Height; $y += 4) {
  for ($x = 0; $x -lt $src.Width; $x += 4) {
    if ($src.GetPixel($x, $y).A -gt 160) {
      if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
$side = [Math]::Max($maxX - $minX, $maxY - $minY) + 8
$crop = New-Object System.Drawing.Rectangle ([int](($minX + $maxX - $side) / 2)), ([int](($minY + $maxY - $side) / 2)), $side, $side

function Draw-Mac($size) {
  $bmp, $g = New-Canvas $size $size
  $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $size, $size), $crop, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  return $bmp
}

# ---- the R. for small sizes -----------------------------------------------------------------------------------------

# icon.svg is 64 units square: the R is the path filled with url(#r) (x 13.30 to 42.46, y 14.21 to 50.72, its leg ends
# at x 42.25) and the dot is a circle at (48.06, 47.15), radius 3.57.
$svg = Get-Content (Join-Path $Root 'web\public\icon.svg') -Raw
$rPath = [regex]::Match($svg, '<path d="([^"]+)" fill="url\(#r\)"').Groups[1].Value
if (-not $rPath) { throw 'web/public/icon.svg has no path filled with url(#r) (the R)' }
$rCommands = foreach ($m in [regex]::Matches($rPath, '([MLQZ])([^MLQZ]*)')) {
  , @($m.Groups[1].Value, @($m.Groups[2].Value.Trim() -split '[ ,]+' | Where-Object { $_ } | ForEach-Object { [double]$_ }))
}

function Draw-Small($size) {
  # The letter a little larger as the icon gets smaller, and thinner at 16 and 20 px so its counter stays open.
  $grow = if ($size -le 24) { 1.12 } else { 1.08 }
  $thin = if ($size -le 16) { 0.12 } elseif ($size -le 20) { 0.18 } else { 0 }
  $dotRadius = $(if ($size -le 20) { 5.0 } else { 4.4 }) * $size / 64
  $px = $size / 64
  $round = { param($v) [Math]::Floor($v + 0.5) }
  # The R's height a whole number of pixels; its top and its stem's left edge on pixel edges.
  $k = (& $round ((50.72 - 14.21) * $px * $grow)) / ((50.72 - 14.21) * $px)
  $tx = { param($x) (32.4 + ($x - 32.4) * $k) * $px }
  $ty = { param($y) (32.5 + ($y - 32.5) * $k) * $px }
  $dx = (& $round (& $tx 13.30)) - (& $tx 13.30)
  $dy = (& $round (& $ty 14.21)) - (& $ty 14.21)
  $pt = { param($x, $y) New-Object System.Drawing.PointF ([single]((& $tx $x) + $dx)), ([single]((& $ty $y) + $dy)) }

  $bmp, $g = New-Canvas $size $size
  $square = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = [single](0.44 * $size)
  $s = [single]$size
  $square.AddArc(0, 0, $d, $d, 180, 90); $square.AddArc($s - $d, 0, $d, $d, 270, 90)
  $square.AddArc($s - $d, $s - $d, $d, $d, 0, 90); $square.AddArc(0, $s - $d, $d, $d, 90, 90); $square.CloseFigure()
  $bg = New-Object System.Drawing.SolidBrush $Background
  $g.FillPath($bg, $square)
  # A thin light edge, so the dark square is seen on a dark taskbar.
  $rim = New-Object System.Drawing.Drawing2D.GraphicsPath
  $in = $s - 0.5; $e = $d - 1
  $rim.AddArc(0.5, 0.5, $e, $e, 180, 90); $rim.AddArc($in - $e, 0.5, $e, $e, 270, 90)
  $rim.AddArc($in - $e, $in - $e, $e, $e, 0, 90); $rim.AddArc(0.5, $in - $e, $e, $e, 90, 90); $rim.CloseFigure()
  $g.DrawPath((New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(77, 255, 255, 255)), 1), $rim)

  $r = New-Object System.Drawing.Drawing2D.GraphicsPath ([System.Drawing.Drawing2D.FillMode]::Alternate)
  $cur = $null
  foreach ($c in $rCommands) {
    $n = $c[1]
    switch ($c[0]) {
      'M' { $r.StartFigure(); $cur = & $pt $n[0] $n[1] }
      'L' { $p = & $pt $n[0] $n[1]; $r.AddLine($cur, $p); $cur = $p }
      'Q' {
        # A quadratic curve as the cubic GDI+ draws: its controls two thirds of the way to the SVG's one.
        $q = & $pt $n[0] $n[1]; $p = & $pt $n[2] $n[3]
        $c1 = New-Object System.Drawing.PointF ($cur.X + 2 / 3 * ($q.X - $cur.X)), ($cur.Y + 2 / 3 * ($q.Y - $cur.Y))
        $c2 = New-Object System.Drawing.PointF ($p.X + 2 / 3 * ($q.X - $p.X)), ($p.Y + 2 / 3 * ($q.Y - $p.Y))
        $r.AddBezier($cur, $c1, $c2, $p); $cur = $p
      }
      'Z' { $r.CloseFigure() }
    }
  }
  $g.FillPath((New-Object System.Drawing.SolidBrush $Letter), $r)
  if ($thin -gt 0) {
    $pen = New-Object System.Drawing.Pen $Background, ([single](2 * $thin))
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $g.DrawPath($pen, $r)
  }

  # The dot: at least a pixel clear of the R's leg, its centre on a pixel centre.
  $dotX = [Math]::Max((& $tx 48.06) + $dx, (& $tx 42.25) + $dx + 1 + $dotRadius)
  $dotX = (& $round ($dotX - 0.5)) + 0.5
  $dotY = (& $round ((& $ty 47.15) + $dy - 0.5)) + 0.5
  $g.FillEllipse((New-Object System.Drawing.SolidBrush $Dot), [single]($dotX - $dotRadius), [single]($dotY - $dotRadius),
    [single](2 * $dotRadius), [single](2 * $dotRadius))
  $g.Dispose()
  return $bmp
}

function Save-Preview($bmp, $name) {
  if ($Preview) { $bmp.Save((Join-Path $Preview $name), [System.Drawing.Imaging.ImageFormat]::Png) }
}

try {
  # ---- Real.ico ---------------------------------------------------------------------------------------------------

  $frames = @()
  foreach ($size in $Sizes) {
    $bmp = [System.Drawing.Bitmap]$(if ($size -le 32) { Draw-Small $size } else { Draw-Mac $size })
    Save-Preview $bmp "icon-$size.png"
    $ms = New-Object System.IO.MemoryStream
    if ($size -ge 256) {
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    } else {
      # Smaller frames as 32-bit bitmaps (BITMAPINFOHEADER, rows bottom-up, then an empty AND mask): .NET Framework's
      # Icon class, which draws the window and notification-area icons, reads those everywhere.
      $bw = New-Object System.IO.BinaryWriter $ms
      $maskRow = [int][Math]::Ceiling($size / 32) * 4
      $bw.Write([UInt32]40); $bw.Write([Int32]$size); $bw.Write([Int32]($size * 2)); $bw.Write([UInt16]1); $bw.Write([UInt16]32)
      $bw.Write([UInt32]0); $bw.Write([UInt32]($size * $size * 4 + $maskRow * $size)); $bw.Write([Int32]0); $bw.Write([Int32]0)
      $bw.Write([UInt32]0); $bw.Write([UInt32]0)
      for ($y = $size - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $size; $x++) {
          $c = $bmp.GetPixel($x, $y)
          $bw.Write([Byte]$c.B); $bw.Write([Byte]$c.G); $bw.Write([Byte]$c.R); $bw.Write([Byte]$c.A)
        }
      }
      $bw.Write((New-Object byte[] ($maskRow * $size)))
      $bw.Flush()
    }
    $bmp.Dispose()
    $frames += , @($size, $ms.ToArray())
  }
  # ICONDIR, one ICONDIRENTRY per frame, then the frames.
  $fs = [System.IO.File]::Create((Join-Path $Out 'Real.ico'))
  $w = New-Object System.IO.BinaryWriter $fs
  $w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$frames.Count)
  $offset = 6 + 16 * $frames.Count
  foreach ($f in $frames) {
    $s = $f[0]; if ($s -ge 256) { $s = 0 }
    $w.Write([Byte]$s); $w.Write([Byte]$s); $w.Write([Byte]0); $w.Write([Byte]0)
    $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$f[1].Length); $w.Write([UInt32]$offset)
    $offset += $f[1].Length
  }
  foreach ($f in $frames) { $w.Write([byte[]]$f[1]) }
  $w.Dispose()

  # ---- the installer's pictures -----------------------------------------------------------------------------------

  # Large: Real's icon on the dark of its own square, a little above the middle (Inno Setup's sizes for 100 % to 200 %).
  foreach ($wh in @(164, 314), @(192, 386), @(246, 459), @(273, 556), @(328, 628)) {
    $bmp, $g = New-Canvas $wh[0] $wh[1] ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $fill = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Rectangle 0, 0, $wh[0], $wh[1]),
      ([System.Drawing.Color]::FromArgb(255, 0x23, 0x26, 0x2E)), ([System.Drawing.Color]::FromArgb(255, 0x10, 0x12, 0x16)), ([single]90)
    $g.FillRectangle($fill, 0, 0, $wh[0], $wh[1])
    $iconSide = [int]($wh[0] * 0.56)
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle ([int](($wh[0] - $iconSide) / 2)), ([int]($wh[1] * 0.36 - $iconSide / 2)), $iconSide, $iconSide),
      $crop, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $bmp.Save((Join-Path $Out "wizard-$($wh[0])x$($wh[1]).bmp"), [System.Drawing.Imaging.ImageFormat]::Bmp)
    Save-Preview $bmp "wizard-$($wh[0])x$($wh[1]).png"
    $bmp.Dispose()
  }
  # Small: the icon on white, as the wizard's header draws it.
  foreach ($size in 55, 83, 110) {
    $bmp, $g = New-Canvas $size $size ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g.Clear([System.Drawing.Color]::White)
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $size, $size), $crop, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $bmp.Save((Join-Path $Out "wizard-small-$size.bmp"), [System.Drawing.Imaging.ImageFormat]::Bmp)
    Save-Preview $bmp "wizard-small-$size.png"
    $bmp.Dispose()
  }

  # ---- the Microsoft Store package's pictures ----------------------------------------------------------------------

  if ($Tiles) {
    function Save-Tile($bmp, $name) {
      $bmp.Save((Join-Path $Tiles "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    }
    # The taskbar, Start and Alt+Tab: one picture per size, the same with and without a plate under it.
    foreach ($size in 16, 20, 24, 30, 32, 36, 40, 44, 48, 60, 64, 72, 80, 96, 256) {
      $bmp = [System.Drawing.Bitmap]$(if ($size -le 32) { Draw-Small $size } else { Draw-Mac $size })
      foreach ($form in '', '_altform-unplated', '_altform-lightunplated') { Save-Tile $bmp "Square44x44Logo.targetsize-$size$form" }
      $bmp.Dispose()
    }
    foreach ($scale in 100, 125, 150, 200, 400) {
      foreach ($logo in @('Square44x44Logo', 44), @('StoreLogo', 50)) {
        $bmp = [System.Drawing.Bitmap](Draw-Mac ([int][Math]::Floor($logo[1] * $scale / 100 + 0.5)))
        Save-Tile $bmp "$($logo[0]).scale-$scale"
        $bmp.Dispose()
      }
      # The medium tile: the icon in the middle with air around it.
      $size = [int][Math]::Floor(150 * $scale / 100 + 0.5)
      $icon = [int]($size * 0.6)
      $bmp, $g = New-Canvas $size $size
      $g.DrawImage($src, (New-Object System.Drawing.Rectangle ([int](($size - $icon) / 2)), ([int](($size - $icon) / 2)), $icon, $icon),
        $crop, [System.Drawing.GraphicsUnit]::Pixel)
      $g.Dispose()
      Save-Tile $bmp "Square150x150Logo.scale-$scale"
      $bmp.Dispose()
    }
  }
} finally {
  $src.Dispose()
}
