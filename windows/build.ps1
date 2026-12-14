# Builds Real for Windows (APP.md, "Windows"): Real.exe (the WebView2 shell in windows/), the bundled Node runtime,
# server and web UI, and the installer windows/build/Real-Setup.exe.
#
#   cd web; npm ci; npm run build; cd ..     the web UI first (the build packs the web/dist that exists)
#   powershell -ExecutionPolicy Bypass -File windows\build.ps1 [-SkipInstaller]
#
# Needs: Windows 10 or 11 (x64), Node 22 and npm on PATH (to install the server's packages), the .NET SDK (8 or later,
# it builds the .NET Framework 4.8 app), Inno Setup 6 (ISCC.exe) unless -SkipInstaller, and the network (Node's zip,
# NuGet packages, the WebView2 bootstrapper; each is checked: a pinned SHA-256, NuGet's own signatures, Microsoft's
# Authenticode signature).
[CmdletBinding()]
param(
  [switch]$SkipInstaller,
  [string]$Version = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$ProgressPreference = 'SilentlyContinue' # Invoke-WebRequest is many times slower with its progress bar

# The bundled Node: the same major as on the Mac. Bump both lines together (nodejs.org/dist/vX/SHASUMS256.txt).
$NodeVersion = '22.24.0'
$NodeSha256 = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$WebView2Bootstrapper = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703'

$Win = $PSScriptRoot
$Root = Split-Path $Win -Parent
$Build = Join-Path $Win 'build'
$Stage = Join-Path $Build 'Real'
$Cache = Join-Path $Build 'cache'
$Res = Join-Path $Stage 'resources'

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Die($text) { Write-Host "error: $text" -ForegroundColor Red; exit 1 }
function Run($file, [string[]]$arguments, $where = $null) {
  if ($where) { Push-Location $where }
  try {
    & $file @arguments
    if ($LASTEXITCODE -ne 0) { Die "$file $($arguments -join ' ') failed with exit code $LASTEXITCODE" }
  } finally {
    if ($where) { Pop-Location }
  }
}

# ---- checks -------------------------------------------------------------------------------------------------------

if ($env:OS -ne 'Windows_NT') { Die 'build.ps1 runs on Windows' }
foreach ($tool in 'node', 'npm', 'dotnet') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Die "$tool is not on PATH" }
}
$nodeMajor = (& node -p 'process.versions.node.split(".")[0]')
if ($nodeMajor -ne '22') { Die "node 22 is needed to install the server's packages (this is $(& node -v))" }
if (-not (Test-Path (Join-Path $Root 'server\package-lock.json'))) { Die 'server/ is incomplete' }
if (-not (Test-Path (Join-Path $Root 'web\dist\index.html'))) { Die "web/dist is missing: run 'npm ci; npm run build' in web/" }
$iscc = $null
if (-not $SkipInstaller) {
  $iscc = (Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
  if (-not $iscc) {
    foreach ($dir in "${env:ProgramFiles(x86)}\Inno Setup 6", "$env:ProgramFiles\Inno Setup 6", "$env:LOCALAPPDATA\Programs\Inno Setup 6") {
      if (Test-Path "$dir\ISCC.exe") { $iscc = "$dir\ISCC.exe"; break }
    }
  }
  if (-not $iscc) { Die 'Inno Setup 6 is not installed (https://jrsoftware.org/isdl.php), or pass -SkipInstaller' }
}
if (-not $Version) { $Version = (& node -p "require('$($Root -replace '\\','/')/server/package.json').version") }
if ($Version -notmatch '^\d+\.\d+\.\d+$') { Die "bad version '$Version'" }
Step "Real $Version for Windows"

if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Res, $Cache | Out-Null

# ---- Node runtime ---------------------------------------------------------------------------------------------------

Step "Node $NodeVersion (win-x64)"
$zip = Join-Path $Cache "node-v$NodeVersion-win-x64.zip"
if (-not (Test-Path $zip) -or (Get-FileHash $zip -Algorithm SHA256).Hash -ne $NodeSha256) {
  Invoke-WebRequest "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-x64.zip" -OutFile "$zip.part" -UseBasicParsing
  Move-Item "$zip.part" $zip -Force
}
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash
if ($hash -ne $NodeSha256) { Remove-Item $zip -Force; Die "node-v$NodeVersion-win-x64.zip has SHA-256 $hash, expected $NodeSha256" }
$unzipped = Join-Path $Cache "node-v$NodeVersion-win-x64"
if (-not (Test-Path "$unzipped\node.exe")) {
  if (Test-Path $unzipped) { Remove-Item $unzipped -Recurse -Force }
  Expand-Archive $zip -DestinationPath $Cache -Force
}
New-Item -ItemType Directory -Force -Path "$Res\node" | Out-Null
Copy-Item "$unzipped\node.exe", "$unzipped\LICENSE" "$Res\node\"
$bundledNode = "$Res\node\node.exe"
if ((& $bundledNode -v) -ne "v$NodeVersion") { Die 'the bundled node does not run' }

# ---- server -------------------------------------------------------------------------------------------------------

Step 'Bundling the server'
$serverOut = "$Res\server"
New-Item -ItemType Directory -Force -Path $serverOut | Out-Null
Get-ChildItem (Join-Path $Root 'server') -Force | Where-Object { $_.Name -notin 'node_modules', 'test', '.sandbox', '.DS_Store' } |
  ForEach-Object { Copy-Item $_.FullName $serverOut -Recurse -Force }
Run 'npm' @('ci', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error') $serverOut
$pty = "$serverOut\node_modules\node-pty"
# Other platforms' prebuilt addons are dead weight here.
Get-ChildItem "$pty\prebuilds" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'win32-x64' } |
  Remove-Item -Recurse -Force
# node-pty must load in the bundled node and run a program in a ConPTY.
$probe = @'
const pty = require(process.argv[1]);
const p = pty.spawn(process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', ['/d', '/c', 'echo pty-ok'], {});
let s = ''; p.onData((d) => { s += d; }); p.onExit(() => { console.log(s.includes('pty-ok') ? 'pty-ok' : 'no output: ' + JSON.stringify(s)); process.exit(0); });
setTimeout(() => { console.log('timeout'); process.exit(1); }, 10000);
'@
$out = (& $bundledNode -e $probe $pty 2>&1 | Out-String)
if ($out -notmatch 'pty-ok') { Die "node-pty does not work with the bundled node: $out" }

# ---- web UI ---------------------------------------------------------------------------------------------------------

Step 'Bundling the web UI'
Copy-Item (Join-Path $Root 'web\dist') "$Res\web" -Recurse -Force

# ---- the app --------------------------------------------------------------------------------------------------------

Step 'Making the icon'
Add-Type -AssemblyName System.Drawing
$ico = Join-Path $Win 'obj\Real.ico'
New-Item -ItemType Directory -Force -Path (Split-Path $ico) | Out-Null
$src = [System.Drawing.Bitmap]::FromFile((Join-Path $Root 'web\public\icon-512.png'))
try {
  # The Mac icon has a margin around its rounded square; Windows icons fill their square, so crop to it.
  $minX = $src.Width; $minY = $src.Height; $maxX = 0; $maxY = 0
  for ($y = 0; $y -lt $src.Height; $y += 2) {
    for ($x = 0; $x -lt $src.Width; $x += 2) {
      if ($src.GetPixel($x, $y).A -gt 24) {
        if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y }
      }
    }
  }
  $side = [Math]::Max($maxX - $minX, $maxY - $minY) + 4
  $crop = New-Object System.Drawing.Rectangle ([int](($minX + $maxX - $side) / 2)), ([int](($minY + $maxY - $side) / 2)), $side, $side
  $frames = @()
  foreach ($size in 16, 20, 24, 32, 40, 48, 64, 128, 256) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $size, $size), $crop, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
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
  # The .ico: ICONDIR, one ICONDIRENTRY per frame, then the frames.
  $fs = [System.IO.File]::Create($ico)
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
  # The installer's small wizard image (100 %, 150 %, 200 %), on white as the wizard draws it.
  foreach ($size in 55, 83, 110) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::White)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $size, $size), $crop, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $bmp.Save((Join-Path $Win "obj\wizard-small-$size.bmp"), [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp.Dispose()
  }
} finally {
  $src.Dispose()
}

Step 'Building Real.exe'
$appOut = Join-Path $Build 'app'
if (Test-Path $appOut) { Remove-Item $appOut -Recurse -Force }
Run 'dotnet' @('build', (Join-Path $Win 'Real.csproj'), '-c', 'Release', '-o', $appOut, "-p:RealVersion=$Version", '-nologo', '-v:minimal')
Copy-Item "$appOut\Real.exe", "$appOut\Real.exe.config", "$appOut\Microsoft.Web.WebView2.Core.dll" $Stage
New-Item -ItemType Directory -Force -Path "$Stage\runtimes\win-x64\native" | Out-Null
Copy-Item "$appOut\runtimes\win-x64\native\WebView2Loader.dll" "$Stage\runtimes\win-x64\native\"
Copy-Item (Join-Path $Root 'LICENSE') "$Stage\LICENSE.txt"
$stamped = (Get-Item "$Stage\Real.exe").VersionInfo.ProductVersion
if ($stamped -ne $Version) { Die "Real.exe says version '$stamped', expected $Version" }

# ---- public build: no paths of this machine -------------------------------------------------------------------------

Step 'Checking the bundle for this machine''s paths'
$homePath = [Regex]::Escape($env:USERPROFILE)
$hits = Get-ChildItem $Stage -Recurse -File -Include *.js, *.mjs, *.cjs, *.json, *.html, *.css, *.md, *.txt, *.config |
  Select-String -Pattern $homePath -List -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path
if ($hits) { Die "the bundle contains $env:USERPROFILE in:`n$($hits -join "`n")" }

if ($SkipInstaller) { Step "Built $Stage (no installer)"; exit 0 }

# ---- installer ------------------------------------------------------------------------------------------------------

Step 'WebView2 bootstrapper'
$wv2 = Join-Path $Cache 'MicrosoftEdgeWebview2Setup.exe'
if (-not (Test-Path $wv2)) { Invoke-WebRequest $WebView2Bootstrapper -OutFile $wv2 -UseBasicParsing }
$sig = Get-AuthenticodeSignature $wv2
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
  Remove-Item $wv2 -Force
  Die "the WebView2 bootstrapper is not signed by Microsoft ($($sig.Status))"
}

Step 'Building the installer'
Run $iscc @('/Qp', "/DAppVersion=$Version", "/DStageDir=$Stage", "/DOutputDir=$Build", "/DWebView2Setup=$wv2",
  "/DIconFile=$ico", "/DSmallImages=$Win\obj\wizard-small-55.bmp,$Win\obj\wizard-small-83.bmp,$Win\obj\wizard-small-110.bmp",
  (Join-Path $Win 'installer\Real.iss'))
$setup = Join-Path $Build 'Real-Setup.exe'
$info = (Get-Item $setup).VersionInfo
# Inno Setup pads its version strings with spaces.
if ("$($info.ProductVersion)".Trim() -ne $Version -or "$($info.ProductName)".Trim() -ne 'Real') { Die "Real-Setup.exe says '$($info.ProductName) $($info.ProductVersion)'" }
$sha = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -Path "$setup.sha256" -Value "$sha  Real-Setup.exe" -Encoding ascii
# The version alone, without a line break: release.sh compares it with server/package.json's as it is.
Set-Content -Path (Join-Path $Build 'version.txt') -Value $Version -Encoding ascii -NoNewline
Step "Built $setup ($([Math]::Round((Get-Item $setup).Length / 1MB, 1)) MB, SHA-256 $sha)"
