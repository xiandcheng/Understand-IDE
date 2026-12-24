$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$release = Join-Path $root "dist\standalone"
if (!(Test-Path -LiteralPath (Join-Path $release 'bin\launch.mjs'))) { throw 'Run pnpm build first.' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework 4.x compiler required.' }
$runtime = Join-Path $release "runtime"
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
$node = (Get-Command node.exe).Source
$version = & $node -p "process.version"
if ($version -notmatch '^v\d+\.\d+\.\d+$') { throw "Expected stable Node.js" }
$license = Join-Path $root "dist\node-$version-LICENSE.txt"
if (!(Test-Path -LiteralPath $license)) {
  Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile $license -TimeoutSec 30 -UseBasicParsing
}
if ((Get-Content -LiteralPath $license -TotalCount 1) -notmatch '^Node.js is licensed') { throw 'Node license verification failed.' }
Copy-Item -LiteralPath $license -Destination (Join-Path $runtime "LICENSE.txt") -Force
Copy-Item -LiteralPath $node -Destination (Join-Path $runtime "node.exe") -Force
$exe = Join-Path $release 'Understand-IDE.exe'
& $compiler /nologo /codepage:65001 /optimize+ /target:winexe /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$exe" (Join-Path $root 'scripts\Launcher.cs')
if ($LASTEXITCODE) { throw 'Failed to build Windows launcher.' }
Write-Output "Windows launcher and Node.js $version ready"

