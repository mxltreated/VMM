param(
    [string]$Configuration = "Release"
)

$ErrorActionPreference = "Stop"
$ProjectDir = $PSScriptRoot
$BespokeDir = Split-Path -Parent $ProjectDir
$ModInfo = Get-Content (Join-Path $ProjectDir "modinfo.json") | ConvertFrom-Json
$Version = $ModInfo.version
$ZipName = "TrueBorderless_v$Version.zip"
$ZipPath = Join-Path $BespokeDir $ZipName

function Resolve-DotnetExe {
    $defaultDotnet = Get-Command dotnet -ErrorAction SilentlyContinue
    if ($defaultDotnet) {
        $sdks = & $defaultDotnet.Source --list-sdks 2>$null
        if ($LASTEXITCODE -eq 0 -and $sdks) {
            return $defaultDotnet.Source
        }
    }

    $userDotnet = Join-Path $env:USERPROFILE ".dotnet\dotnet.exe"
    if (Test-Path $userDotnet) {
        $sdks = & $userDotnet --list-sdks 2>$null
        if ($LASTEXITCODE -eq 0 -and $sdks) {
            return $userDotnet
        }
    }

    throw "No .NET SDK found on PATH or at $userDotnet."
}

$DotnetExe = Resolve-DotnetExe
Write-Host "Building TrueBorderless ($Configuration) with $DotnetExe..."
& $DotnetExe build (Join-Path $ProjectDir "TrueBorderless.csproj") -c $Configuration
if ($LASTEXITCODE -ne 0) { throw "Build failed." }

$OutDir = Join-Path $ProjectDir "bin\$Configuration"
$StageDir = Join-Path $ProjectDir "bin\package_stage"
if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
New-Item -ItemType Directory -Path $StageDir | Out-Null

Copy-Item (Join-Path $OutDir "TrueBorderless.dll") $StageDir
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
