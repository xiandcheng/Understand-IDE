#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CODEX_HOME="${CODEX_HOME:-$HOME/.codex}"
TARGET_SKILL_DIR="$CODEX_HOME/skills/understand-ide"

echo "Installing Understand-IDE skill for Codex..."
mkdir -p "$TARGET_SKILL_DIR/prompts"

sed "s|<UNDERSTAND_IDE_ROOT>|$REPO_ROOT|g" \
  "$REPO_ROOT/.codex/skills/understand-ide/SKILL.md" \
  > "$TARGET_SKILL_DIR/SKILL.md"

cp -f "$REPO_ROOT/prompts/"*.md "$TARGET_SKILL_DIR/prompts/"

if [ ! -f "$REPO_ROOT/dist/web/index.html" ]; then
  echo "Building Understand-IDE..."
  (cd "$REPO_ROOT" && pnpm install --config.strict-dep-builds=false && pnpm build)
fi

echo "✓ Codex skill installed at $TARGET_SKILL_DIR/SKILL.md"
echo "Run on any project: node \"$REPO_ROOT/bin/understand-ide.mjs\" \"<PROJECT_DIR>\""
