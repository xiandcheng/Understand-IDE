$ErrorActionPreference = 'Stop'
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$ReleaseFolder = Join-Path $ProjectRoot 'dist\standalone'
$ArchivePath = Join-Path $ProjectRoot 'dist\standalone.zip'
$TemporaryArchive = Join-Path $ProjectRoot 'dist\standalone.pending.zip'
if (-not (Test-Path -LiteralPath (Join-Path $ReleaseFolder 'dist\server\bundle.cjs'))) {
    throw 'Run pnpm build before packaging.'
}
if ($env:OS -eq 'Windows_NT') { & (Join-Path $PSScriptRoot 'build-windows.ps1') }
if (Test-Path -LiteralPath $TemporaryArchive) { Remove-Item -LiteralPath $TemporaryArchive }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($ReleaseFolder, $TemporaryArchive)
Move-Item -LiteralPath $TemporaryArchive -Destination $ArchivePath -Force
Write-Output "Release archive: $ArchivePath"
