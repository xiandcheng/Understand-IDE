# Install Understand-IDE skill & prompts for OpenAI Codex on Windows
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$CodexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE ".codex" }
$TargetSkillDir = Join-Path $CodexHome "skills\understand-ide"

Write-Host "Installing Understand-IDE skill for Codex..." -ForegroundColor Cyan
Write-Host "Source: $RepoRoot"
Write-Host "Target: $TargetSkillDir"

New-Item -ItemType Directory -Force -Path $TargetSkillDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetSkillDir "prompts") | Out-Null

# Copy SKILL.md and rewrite placeholder <UNDERSTAND_IDE_ROOT> to actual repo path
$SkillSrc = Join-Path $RepoRoot ".codex\skills\understand-ide\SKILL.md"
$SkillContent = (Get-Content -Raw -Encoding UTF8 $SkillSrc).Replace("<UNDERSTAND_IDE_ROOT>", $RepoRoot)
$PortableNode = Join-Path $RepoRoot "runtime\node.exe"
if (Test-Path -LiteralPath $PortableNode) {
  $Command = 'node "' + $RepoRoot + '/bin/understand-ide.mjs"'
  $SkillContent = $SkillContent.Replace($Command, ('& "' + $PortableNode + '" "' + $RepoRoot + '/bin/understand-ide.mjs"'))
}
Set-Content -Path (Join-Path $TargetSkillDir "SKILL.md") -Value $SkillContent -Encoding UTF8

# Copy prompt templates so Codex can always read them directly
Copy-Item -Force (Join-Path $RepoRoot "prompts\*.md") (Join-Path $TargetSkillDir "prompts\")

# Ensure dependencies and production build exist
Push-Location $RepoRoot
if (-not (Test-Path (Join-Path $RepoRoot "dist\web\index.html"))) {
  Write-Host "Building Understand-IDE production bundle..." -ForegroundColor Yellow
  pnpm install --config.strict-dep-builds=false
  pnpm build
}
Pop-Location

Write-Host ""
Write-Host "✓ Codex skill installed successfully!" -ForegroundColor Green
Write-Host "  1. Skill location: $TargetSkillDir\SKILL.md"
Write-Host "  2. Invoke the understand-ide skill in your project."
