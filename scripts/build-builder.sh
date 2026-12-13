#!/usr/bin/env bash
# 构建 StartEditor 便携版构建器。
# 在 StartEditor/builder/ 下产出 dist/StartEditorBuilder.exe
set -euo pipefail

cd "$(dirname "$0")/.."

# 大陆网络下的镜像兜底；已有全局配置的话可以删掉这三行
export npm_config_registry="${npm_config_registry:-https://registry.npmmirror.com}"
export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}"
export ELECTRON_BUILDER_BINARIES_MIRROR="${ELECTRON_BUILDER_BINARIES_MIRROR:-https://npmmirror.com/mirrors/electron-builder-binaries/}"

if [ ! -d builder/node_modules ]; then
  echo "==> 安装构建器依赖"
  (cd builder && npm install --no-audit --no-fund)
fi

echo "==> 语法检查"
node --check builder/main.js
node --check builder/preload.js
node --check builder/renderer/app.js

echo "==> 打包便携 exe"
cd builder
rm -rf dist 2>/dev/null || mv dist "dist-old-$(date +%s)"
npx electron-builder --win portable

echo
echo "完成：builder/dist/StartEditorBuilder.exe"
