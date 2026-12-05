param(
    [string]$Configuration = "Release"
)

$ErrorActionPreference = "Stop"
$ProjectDir = $PSScriptRoot
$BespokeDir = Split-Path -Parent $ProjectDir
$ModInfo = Get-Content (Join-Path $ProjectDir "modinfo.json") | ConvertFrom-Json
$Version = $ModInfo.version
$ZipName = "VintageLoadingScreen_v$Version.zip"
$ZipPath = Join-Path $BespokeDir $ZipName

Write-Host "Building VintageLoadingScreen ($Configuration)..."
dotnet build (Join-Path $ProjectDir "VintageLoadingScreen.csproj") -c $Configuration
if ($LASTEXITCODE -ne 0) { throw "Build failed." }

$OutDir = Join-Path $ProjectDir "bin\$Configuration"
$StageDir = Join-Path $ProjectDir "bin\package_stage"
if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
New-Item -ItemType Directory -Path $StageDir | Out-Null

Copy-Item (Join-Path $OutDir "VintageLoadingScreen.dll") $StageDir
Copy-Item (Join-Path $OutDir "modinfo.json") $StageDir
Copy-Item (Join-Path $OutDir "assets") $StageDir -Recurse

if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    $stageFull = (Resolve-Path $StageDir).Path
    foreach ($file in Get-ChildItem -Path $stageFull -Recurse -File) {
        $rel = $file.FullName.Substring($stageFull.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
}
finally {
    $zip.Dispose()
}

Remove-Item $StageDir -Recurse -Force

Write-Host "Packaged mod: $ZipPath"
