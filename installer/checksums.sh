#!/bin/bash
# 给当前版本的三个安装包生成 .sha256
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(node -p "require('./package.json').version")"
cd dist
for f in "last-cigarette-${VERSION}-mac-arm64.pkg" "last-cigarette-${VERSION}-mac-x64.pkg" "last-cigarette-${VERSION}-win-x64.exe"; do
    shasum -a 256 "$f" > "$f.sha256"
done
ls -lh last-cigarette-*
