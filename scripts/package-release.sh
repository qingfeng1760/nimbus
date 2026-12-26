#!/usr/bin/env bash
# 本地/CI 构建并打包可部署产物（不要在 4G 服务器上 build）。
# 产物：dist/nimbus-release-<ts>.tgz，根目录即 server.js + .next/static + public + drizzle + scripts/migrate.mjs + cleanup.mjs。
set -euo pipefail
cd "$(dirname "$0")/.."

# 生产构建必须带正式域名；.env.local 里的 localhost 只留给本机开发。
export SITE_URL="${SITE_URL:-https://nimbus.icu}"

pnpm build
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

cp -a .next/standalone/. "$STAGE/"
mkdir -p "$STAGE/.next"
cp -a .next/static "$STAGE/.next/static"
rm -rf "$STAGE/public"
cp -a public "$STAGE/public"
cp -a drizzle "$STAGE/drizzle"
# 归档来自不同 umask/FUSE 环境时可能带 660/770 权限；统一为可读，确保 Nginx 直出静态文件
chmod -R a+rX "$STAGE/public"
mkdir -p "$STAGE/scripts"
cp scripts/migrate.mjs scripts/cleanup.mjs "$STAGE/scripts/"

# 生产服务器是 x86_64，而打包通常在 ARM 开发机上完成。运行时唯一的原生依赖
# @node-rs/argon2 若只有 ARM 版本，登录/注册会因找不到原生绑定而 500，因此补齐 linux-x64 版。
ARGON2_VERSION="$(node -p "require('./node_modules/@node-rs/argon2/package.json').version")"
ARGON2_X64_DIR="$STAGE/node_modules/.pnpm/@node-rs+argon2-linux-x64-gnu@$ARGON2_VERSION/node_modules/@node-rs/argon2-linux-x64-gnu"
if [ ! -f "$ARGON2_X64_DIR/argon2.linux-x64-gnu.node" ]; then
  NATIVE_TMP="$(mktemp -d)"
  (cd "$NATIVE_TMP" && npm pack "@node-rs/argon2-linux-x64-gnu@$ARGON2_VERSION" --silent >/dev/null)
  mkdir -p "$ARGON2_X64_DIR"
  tar -xzf "$NATIVE_TMP"/*.tgz --strip-components=1 -C "$ARGON2_X64_DIR"
  ARGON2_LINK_DIR="$STAGE/node_modules/.pnpm/@node-rs+argon2@$ARGON2_VERSION/node_modules/@node-rs"
  if [ -d "$ARGON2_LINK_DIR" ]; then
    ln -sfn "../../../@node-rs+argon2-linux-x64-gnu@$ARGON2_VERSION/node_modules/@node-rs/argon2-linux-x64-gnu" "$ARGON2_LINK_DIR/argon2-linux-x64-gnu"
  fi
  rm -rf "$NATIVE_TMP"
fi

mkdir -p dist
OUT="dist/nimbus-release-$(date +%Y%m%d%H%M%S).tgz"
tar -czf "$OUT" -C "$STAGE" .
echo "✓ $OUT ($(du -h "$OUT" | cut -f1))"
