#!/bin/bash
# 打一个 Mac 安装包：bash installer/mac.sh arm64|x64（先要有 pnpm run build 的结果）
# 变量后面紧跟中文时写 ${VAR}，免得 bash 把中文算进变量名。
set -euo pipefail
cd "$(dirname "$0")/.."
source installer/mirror.sh

ARCH="${1:-arm64}"
case "$ARCH" in
    arm64) MACHO=arm64; APP_DIR=mac-arm64; SILICON=true; WRONG="这是 Apple 芯片（M 系列）的安装包，这台 Mac 是 Intel 芯片，请下载 x64 的安装包。" ;;
    x64) MACHO=x86_64; APP_DIR=mac; SILICON=false; WRONG="这是 Intel 芯片的安装包，这台 Mac 是 Apple 芯片（M 系列），请下载 arm64 的安装包。" ;;
    *) echo "架构只能是 arm64 或 x64" >&2; exit 1 ;;
esac
die() { printf 'mac.sh: %s\n' "$*" >&2; exit 1; }

NAME="最后一支"
ID="com.lastcigarette.app"
VERSION="$(node -p "require('./package.json').version")"
OUT="dist/last-cigarette-${VERSION}-mac-${ARCH}.pkg"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# 不能在项目目录里打：桌面、文稿开了 iCloud 时系统会给 .app 加访达标记，签名会失败
pnpm exec electron-builder --mac dir "--${ARCH}" "-c.directories.output=$WORK/build"

mkdir -p "$WORK/root/Applications"
ditto "$WORK/build/${APP_DIR}/LastCigarette.app" "$WORK/root/Applications/${NAME}.app"

# 不许系统把程序装到别处已有的同名副本上
pkgbuild --analyze --root "$WORK/root" "$WORK/component.plist" >/dev/null
plutil -replace 0.BundleIsRelocatable -bool NO "$WORK/component.plist"
plutil -replace 0.BundleIsVersionChecked -bool NO "$WORK/component.plist"
pkgbuild --root "$WORK/root" --identifier "$ID" --version "$VERSION" --install-location / \
    --scripts installer/scripts --component-plist "$WORK/component.plist" "$WORK/component.pkg"

cat > "$WORK/distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="1">
    <title>${NAME} ${VERSION}</title>
    <domains enable_localSystem="true" enable_anywhere="false" enable_currentUserHome="false"/>
    <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
    <installation-check script="checkChip()"/>
    <script>
    function checkChip() {
        var silicon = false;
        try {
            var raw = system.sysctl('hw.optional.arm64');
            silicon = raw === 1 || raw === '1';
        } catch (err) {}
        if (silicon === ${SILICON}) { return true; }
        my.result.type = 'Fatal';
        my.result.title = '芯片类型不对';
        my.result.message = '${WRONG}';
        return false;
    }
    </script>
    <choices-outline><line choice="${ID}"/></choices-outline>
    <choice id="${ID}" visible="false"><pkg-ref id="${ID}"/></choice>
    <pkg-ref id="${ID}" version="${VERSION}" onConclusion="none">component.pkg</pkg-ref>
</installer-gui-script>
XML
mkdir -p dist
rm -f "$OUT"
productbuild --distribution "$WORK/distribution.xml" --package-path "$WORK" "$OUT"

# 展开核对
pkgutil --expand-full "$OUT" "$WORK/check"
APP="$(find "$WORK/check" -type d -name "${NAME}.app" | head -1)"
[ -n "$APP" ] || die "安装包里没有程序"
[ "$(lipo -archs "$APP/Contents/MacOS/LastCigarette")" = "$MACHO" ] || die "架构不对"
codesign --verify --deep --strict "$APP" || die "签名校验不过"
[ "$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")" = "$VERSION" ] || die "版本号不对"
plutil -extract NSMicrophoneUsageDescription raw "$APP/Contents/Info.plist" >/dev/null || die "缺少麦克风用途说明"
[ -f "$APP/Contents/Resources/app.asar" ] || die "缺少程序代码"
[ -n "$(find "$WORK/check" -name postinstall)" ] || die "缺少安装脚本"
echo "✓ ${OUT}：架构、签名、版本、内容核对通过"
