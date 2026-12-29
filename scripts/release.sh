#!/usr/bin/env bash
# Vox release helper — the rule of this repo: every change ships a release.
#
#   ./scripts/release.sh            # bump patch, commit, tag, push -> CI publishes
#   ./scripts/release.sh minor
#   ./scripts/release.sh 1.4.2
set -euo pipefail
cd "$(dirname "$0")/.."

bump="${1:-patch}"

# 1. make sure the tree is sane before shipping anything
npm run build >/dev/null

# 2. bump versions everywhere (package.json, tauri.conf.json, Cargo.toml)
version="$(node scripts/bump-version.mjs "$bump")"
echo "==> Vox v$version"

# 3. commit everything and tag it
git add -A
git commit -m "release: v$version" || echo "==> nothing to commit, tagging anyway"
git tag -a "v$version" -m "Vox v$version"

# 4. push the branch and the tag; .github/workflows/release.yml does the rest
branch="$(git rev-parse --abbrev-ref HEAD)"
git push origin "$branch"
git push origin "v$version"

echo "==> pushed tag v$version — watch the build with: gh run watch"
