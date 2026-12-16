# Builds the Microsoft Store package, windows/build/Real.msix, from what build.ps1 put in windows/build/Real (APP.md,
# "Microsoft Store"). The package is not signed: the Store signs it. To install it from a file, sign a copy with a
# certificate whose subject is the publisher (the `windows` workflow does, with a test one).
#
#   .\windows\build.ps1 [-SkipInstaller]
#   .\windows\msix.ps1
#
# The app's identity in the Store comes from the environment (Partner Center → the app → Product identity); without it
# the package gets test values and only installs, signed, on a test machine:
#   REAL_STORE_NAME               Package/Identity/Name
#   REAL_STORE_PUBLISHER          Package/Identity/Publisher, "CN=…"
#   REAL_STORE_PUBLISHER_NAME     Package/Properties/PublisherDisplayName
#   REAL_STORE_DISPLAY_NAME       the name reserved for the app
#
# Needs: the Windows SDK (makeappx, makepri).
[CmdletBinding()]
param([string]$Version = '', [string]$Out = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$Win = $PSScriptRoot
$Build = Join-Path $Win 'build'
$Stage = Join-Path $Build 'Real'
$Layout = Join-Path $Build 'msix'
if (-not $Out) { $Out = Join-Path $Build 'Real.msix' }
function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Die($text) { Write-Host "error: $text" -ForegroundColor Red; exit 1 }

if (-not (Test-Path "$Stage\Real.exe")) { Die 'windows\build\Real is missing: run windows\build.ps1 first' }
$kit = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
  Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1 -ExpandProperty DirectoryName
if (-not $kit) { Die 'the Windows SDK is not installed (https://developer.microsoft.com/windows/downloads/windows-sdk/)' }

function Setting($name, $test) { $v = [Environment]::GetEnvironmentVariable($name); if ($v) { $v.Trim() } else { $test } }
$name = Setting 'REAL_STORE_NAME' 'Example.RealTest'
$publisher = Setting 'REAL_STORE_PUBLISHER' 'CN=Real Test'
$publisherName = Setting 'REAL_STORE_PUBLISHER_NAME' 'Real Test'
$displayName = Setting 'REAL_STORE_DISPLAY_NAME' 'Real: Agent Spaces'
if ($name -notmatch '^[A-Za-z0-9.-]{3,50}$') { Die "REAL_STORE_NAME is not a package name: '$name'" }
if ($publisher -notmatch '^CN=') { Die "REAL_STORE_PUBLISHER must start with CN=: '$publisher'" }

# A package's first number may not be 0 in the Store and its fourth belongs to the Store: Real 0.9.1 is package 1.9.1.0,
# Real 1.0.0 is 2.0.0.0, so later stays later (StorePackage.VersionFor says the same; the self-test compares them).
if (-not $Version) { $Version = (Get-Item "$Stage\Real.exe").VersionInfo.ProductVersion }
if ($Version -notmatch '^(\d+)\.(\d+)\.(\d+)$') { Die "bad version '$Version'" }
$packageVersion = "$([int]$Matches[1] + 1).$($Matches[2]).$($Matches[3]).0"
Step "Real $Version as package $name $packageVersion"

if (Test-Path $Layout) { Remove-Item $Layout -Recurse -Force }
Copy-Item $Stage $Layout -Recurse

# Programs for other processors do not belong in an x64 package.
Get-ChildItem "$Layout\resources\server\node_modules" -Recurse -Directory | Where-Object { $_.Name -match '^(win(32|10)-)?(arm64|x86|ia32)$' } |
  ForEach-Object { if (Test-Path $_.FullName) { Remove-Item $_.FullName -Recurse -Force } }

# The list StoreRuntime (StorePackage.cs) copies and checks resources\ by.
$res = "$Layout\resources"
$list = Get-ChildItem $res -Recurse -File -Force | Sort-Object FullName | ForEach-Object {
  "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.FullName.Substring($res.Length + 1))"
}
[IO.File]::WriteAllLines("$res\files.sha256", [string[]]$list)
$longest = ($list | ForEach-Object { $_.Length - 66 } | Measure-Object -Maximum).Maximum
Step "$($list.Count) files in resources, the longest path $longest characters"
if ($longest -gt 130) { Die 'a path in resources is too long to copy under %LOCALAPPDATA%\Packages (260 characters in all)' }

$xml = Get-Content (Join-Path $Win 'store\AppxManifest.xml') -Raw
$values = @{ NAME = $name; PUBLISHER = $publisher; VERSION = $packageVersion; DISPLAY_NAME = $displayName; PUBLISHER_DISPLAY_NAME = $publisherName }
foreach ($key in $values.Keys) { $xml = $xml.Replace("{{$key}}", [Security.SecurityElement]::Escape($values[$key])) }
if ($xml -match '\{\{') { Die 'store\AppxManifest.xml has a value msix.ps1 does not fill in' }
[IO.File]::WriteAllText("$Layout\AppxManifest.xml", $xml)

Step 'Making the pictures and their index (resources.pri)'
& (Join-Path $Win 'icon.ps1') -Out (Join-Path $Win 'obj') -Tiles "$Layout\Assets"
# makepri reads the manifest and the pictures only: it would index every file of the server too.
$pri = Join-Path $Build 'pri'
if (Test-Path $pri) { Remove-Item $pri -Recurse -Force }
New-Item -ItemType Directory -Force -Path $pri | Out-Null
Copy-Item "$Layout\AppxManifest.xml", "$Layout\Assets" $pri -Recurse
$config = Join-Path $Build 'priconfig.xml'
& "$kit\makepri.exe" createconfig /cf $config /dq en-US /pv 10.0.0 /o | Out-Null
if ($LASTEXITCODE -ne 0) { Die 'makepri createconfig failed' }
# One package for every screen: without this the pictures for other scales would be split off.
$c = [xml](Get-Content $config -Raw)
foreach ($n in @($c.SelectNodes('/resources/packaging'))) { [void]$n.ParentNode.RemoveChild($n) }
$c.Save($config)
& "$kit\makepri.exe" new /pr $pri /cf $config /mn "$pri\AppxManifest.xml" /of "$Layout\resources.pri" /o | Out-Host
if ($LASTEXITCODE -ne 0) { Die 'makepri new failed' }

Step 'Packing'
$log = & "$kit\makeappx.exe" pack /o /h SHA256 /d $Layout /p $Out
if ($LASTEXITCODE -ne 0) { $log | Select-Object -Last 30 | Out-Host; Die 'makeappx failed' }
Step "Built $Out ($([Math]::Round((Get-Item $Out).Length / 1MB, 1)) MB)"
