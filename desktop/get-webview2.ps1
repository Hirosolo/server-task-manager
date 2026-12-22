# Downloads Microsoft's WebView2 SDK from nuget.org and puts the three files the build needs in desktop\lib.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$version = '1.0.4402.50'
$lib = Join-Path $PSScriptRoot 'lib'
New-Item -ItemType Directory -Force $lib | Out-Null
$zip = Join-Path $lib 'webview2.zip'
Invoke-WebRequest -UseBasicParsing "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $zip
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
  foreach ($entry in 'lib/net462/Microsoft.Web.WebView2.Core.dll', 'lib/net462/Microsoft.Web.WebView2.WinForms.dll', 'runtimes/win-x64/native/WebView2Loader.dll') {
    $target = Join-Path $lib (Split-Path $entry -Leaf)
    [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($entry), $target, $true)
    $signature = Get-AuthenticodeSignature $target
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation') {
      Remove-Item $target; throw "$entry is not signed by Microsoft"
    }
  }
} finally { $archive.Dispose() }
Remove-Item $zip
"WebView2 files are in $lib"
