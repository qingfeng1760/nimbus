#!/usr/bin/env bash
# 回滚到上一版（30 秒内）。用法：sudo /srv/nimbus/deploy/rollback.sh [release-dir-name]
# 只自动选择带 .release-ok 标记（发布时通过探活）的版本；显式指定未验证版本需 FORCE=1。
set -euo pipefail
BASE="/srv/nimbus"
RELEASES="$BASE/releases"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/healthz}"
MARKER=".release-ok"
FORCE="${FORCE:-0}"

PREV_CURRENT="$(readlink -f "$BASE/current" 2>/dev/null || true)"
CURRENT="$(basename "$PREV_CURRENT")"

if [ $# -ge 1 ]; then
  TARGET="$RELEASES/$1"
else
  TARGET=""
  for d in $(ls -1dt "$RELEASES"/*/ 2>/dev/null); do
    d="${d%/}"
    [ "$(basename "$d")" = "$CURRENT" ] && continue
    if [ -f "$d/$MARKER" ]; then
      TARGET="$d"
      break
    fi
  done
  [ -n "$TARGET" ] || { echo "✗ 没有其他带 $MARKER 标记的已验证版本可回滚；当前版本保持不变。"; exit 1; }
fi

[ -d "$TARGET" ] || { echo "✗ target release not found: ${TARGET:-<none>}"; exit 1; }
if [ ! -f "$TARGET/$MARKER" ] && [ "$FORCE" != "1" ]; then
  echo "✗ 拒绝回滚到未验证版本：$TARGET"
  echo "  该版本没有 $MARKER 标记，可能是残缺/旧版构建。确实要回滚请显式执行：FORCE=1 $0 $(basename "$TARGET")"
  exit 1
fi

ln -sfn "$TARGET" "$BASE/current"
systemctl restart nimbus
healthy=0
for i in $(seq 1 20); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then healthy=1; break; fi
  sleep 1
done
if [ "$healthy" = 1 ]; then
  curl -fsS "$HEALTH_URL" && echo "" && echo "✓ rolled back to $TARGET"
  exit 0
fi

echo "✗ 回滚后探活失败，恢复原版本 $PREV_CURRENT" >&2
if [ -n "$PREV_CURRENT" ] && [ -d "$PREV_CURRENT" ]; then
  ln -sfn "$PREV_CURRENT" "$BASE/current"
  systemctl restart nimbus || true
fi
exit 1
