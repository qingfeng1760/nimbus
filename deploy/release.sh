#!/usr/bin/env bash
# 服务器端发布脚本：解包 → 完整性校验 → 迁移 → 切软链 → 重启 → 探活；失败自动回滚。
# 用法：sudo /srv/nimbus/deploy/release.sh /tmp/nimbus-release-<ts>.tgz
# 产物包由本仓库 scripts/package-release.sh 生成，包内根目录即含 server.js。
set -euo pipefail

TARBALL="${1:?usage: release.sh <bundle.tgz>}"
BASE="/srv/nimbus"
RELEASES="$BASE/releases"
QUARANTINE="$BASE/quarantine"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/healthz}"
MARKER=".release-ok"

# 这些都是 Nimbus v2+ 的必备文件。缺任何一项都说明拿错了包（例如从旧源码重建）。
# 校验失败会在切换软链之前退出，线上不会受影响。
REQUIRED_FILES=(
  "server.js"
  "public/projects/tide-notes/tide-notes.js"
  "public/projects/mint-board/mint-board.js"
  "public/projects/atlas-docs/app.js"
  "public/projects/weather-card/weather-card.js"
  ".next/server/app/api/weather/route.js"
  ".next/server/app/api/tide/notes/route.js"
  ".next/server/app/api/admin/guestbook/route.js"
)

mkdir -p "$RELEASES" "$QUARANTINE"
RELEASE="$RELEASES/$(date +%Y%m%d%H%M%S)"
mkdir -p "$RELEASE"
tar -xzf "$TARBALL" -C "$RELEASE"
# 包内不能自带通过标记，必须由本脚本在探活后写入
rm -f "$RELEASE/$MARKER"
# 防止包内文件权限过紧导致 Nginx（www-data）直出 /showcase/ 时返回 403
chmod -R a+rX "$RELEASE"

missing=()
for f in "${REQUIRED_FILES[@]}"; do
  [ -f "$RELEASE/$f" ] || missing+=("$f")
done
if ((${#missing[@]})); then
  echo "✗ 拒绝发布：包不完整，缺少以下文件：" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  mv "$RELEASE" "$QUARANTINE/$(basename "$RELEASE")-incomplete"
  echo "  已移入隔离区：$QUARANTINE/$(basename "$RELEASE")-incomplete" >&2
  exit 1
fi

# 生产迁移（只依赖 postgres 驱动，不需要 drizzle-kit）
if [ -f "$BASE/.env" ]; then
  set -a; . "$BASE/.env"; set +a
fi
[ -n "${DATABASE_URL:-}" ] || { echo "DATABASE_URL is not set"; exit 1; }
(cd "$RELEASE" && node scripts/migrate.mjs)

PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"
ln -sfn "$RELEASE" "$BASE/current"
chown -R nimbus:nimbus "$RELEASE" || true

systemctl restart nimbus

healthy=0
for i in $(seq 1 20); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 1
done

if [ "$healthy" = 1 ]; then
  asset_code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/projects/tide-notes/tide-notes.js || true)"
  weather_code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/weather || true)"
  if [ "$asset_code" = "200" ] && [ "$weather_code" != "404" ] && [ "$weather_code" != "000" ] && [ "$weather_code" != "500" ]; then
    touch "$RELEASE/$MARKER"
    echo "✓ healthy: $(curl -fsS "$HEALTH_URL")"
    echo "✓ released $RELEASE"
    exit 0
  fi
  echo "✗ 应用探活失败：子项目脚本 HTTP $asset_code，/api/weather HTTP $weather_code" >&2
fi

echo "✗ health check failed, rolling back..."
if [ -n "$PREV" ] && [ -d "$PREV" ]; then
  ln -sfn "$PREV" "$BASE/current"
  systemctl restart nimbus || true
fi
exit 1
