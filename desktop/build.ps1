# Builds dist\ServerController.exe. Needs the three WebView2 SDK files in desktop\lib
# (from the Microsoft.Web.WebView2 NuGet package). No .NET SDK required.
param([switch]$Shortcuts)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$lib = Join-Path $PSScriptRoot 'lib'
$dist = Join-Path $root 'dist'
$need = 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll'
foreach ($f in $need) { if (-not (Test-Path (Join-Path $lib $f))) { throw "Missing desktop\lib\$f" } }
New-Item -ItemType Directory -Force $dist | Out-Null

# Icon: blue disc with three server bars, stored as a PNG inside an .ico
Add-Type -AssemblyName System.Drawing
$bmp = New-Object Drawing.Bitmap 256, 256
$g = [Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'
$g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(69, 92, 233))), 8, 8, 240, 240)
foreach ($y in 74, 114, 154) {
  $g.FillRectangle([Drawing.Brushes]::White, 64, $y, 128, 28)
  $g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(69, 92, 233))), 76, ($y + 8), 12, 12)
}
$png = New-Object IO.MemoryStream; $bmp.Save($png, [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
$ico = Join-Path $dist 'app.ico'
$w = New-Object IO.BinaryWriter ([IO.File]::Create($ico))
$w.Write([int16]0); $w.Write([int16]1); $w.Write([int16]1)
$w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([int16]1); $w.Write([int16]32)
$w.Write([int]$png.Length); $w.Write([int]22); $w.Write($png.ToArray()); $w.Close()

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:exe /platform:x64 /optimize+ "/out:$(Join-Path $dist 'scan.exe')" /r:System.dll (Join-Path $PSScriptRoot 'Scan.cs')
if ($LASTEXITCODE -ne 0) { throw 'Compiling the scanner failed (is the app still open?)' }

$exe = Join-Path $dist 'ServerController.exe'
& $csc /nologo /optimize+ /target:winexe /platform:x64 "/out:$exe" "/win32icon:$ico" `
  /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "/r:$lib\Microsoft.Web.WebView2.Core.dll" "/r:$lib\Microsoft.Web.WebView2.WinForms.dll" `
  (Join-Path $PSScriptRoot 'App.cs')
if ($LASTEXITCODE -ne 0) { throw 'Compile failed (is the app still open?)' }
foreach ($f in $need) { Copy-Item (Join-Path $lib $f) $dist -Force }
Copy-Item (Join-Path $root 'LICENSE'), (Join-Path $root 'THIRD-PARTY-NOTICES.md') $dist -Force
"Built $exe"

if ($Shortcuts) {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($dir in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
    $s = $shell.CreateShortcut((Join-Path $dir 'Server Controller.lnk'))
    $s.TargetPath = $exe; $s.WorkingDirectory = $dist; $s.Save()
    "Shortcut: $($s.FullName)"
  }
}
