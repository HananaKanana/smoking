#!/bin/bash
# 打 Windows 安装包：bash installer/win.sh（先要有 pnpm run build 的结果）
set -euo pipefail
cd "$(dirname "$0")/.."
source installer/mirror.sh

VERSION="$(node -p "require('./package.json').version")"
EXE="last-cigarette-${VERSION}-win-x64.exe"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

pnpm exec electron-builder --win nsis --x64 "-c.directories.output=$WORK"
file -b "$WORK/win-unpacked/LastCigarette.exe" | grep -q 'x86-64' || { echo "Windows 程序架构不对" >&2; exit 1; }
[ -f "$WORK/win-unpacked/resources/app.asar" ] || { echo "Windows 包缺少程序代码" >&2; exit 1; }
mkdir -p dist
mv -f "$WORK/${EXE}" "dist/${EXE}"
echo "✓ dist/${EXE}：架构、内容核对通过"
