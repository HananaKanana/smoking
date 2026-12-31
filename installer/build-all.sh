#!/bin/bash
# 一次打出全部安装包：Mac 的 arm64、x64（.pkg）和 Windows 的 x64（.exe），都在这台 Mac 上打。
# 用法：pnpm run dist
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm run build
bash installer/mac.sh arm64
bash installer/mac.sh x64
bash installer/win.sh
bash installer/checksums.sh
