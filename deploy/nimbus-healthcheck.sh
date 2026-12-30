#!/usr/bin/env bash
# 本机健康检查：/healthz 失败时通过 Resend 发一封告警邮件（默认 30 分钟内只发一次）。
#
# 由 deploy/nimbus-healthcheck.timer 每 2 分钟调用一次。
# 只覆盖“应用/数据库挂了或健康检查不通过”，不覆盖整机或网络中断——
# 那类故障由仓库里的 GitHub Actions 定时探针（.github/workflows/uptime.yml）从外部发现。
#
# 环境变量（systemd 从 /srv/nimbus/.env 注入）：
#   MAIL_API_KEY / MAIL_FROM / MAIL_REPLY_TO — 复用 Resend 配置
#   ALERT_TO — 告警收件人，缺省用 MAIL_REPLY_TO
#   HEALTH_URL — 默认 http://127.0.0.1:3000/healthz
set -uo pipefail

HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/healthz}"
STATE_DIR="${STATE_DIRECTORY:-/var/lib/nimbus-healthcheck}"
STATE_FILE="$STATE_DIR/last-alert"
THROTTLE_SECONDS=1800
ALERT_TO="${ALERT_TO:-${MAIL_REPLY_TO:-}}"

mkdir -p "$STATE_DIR" 2>/dev/null || true

body="$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null || true)"
if [[ -n "$body" ]] && printf '%s' "$body" | grep -q '"status":"ok"'; then
  echo "ok: $body"
  exit 0
fi

now="$(date +%s)"
last=0
[[ -f "$STATE_FILE" ]] && last="$(cat "$STATE_FILE" 2>/dev/null || echo 0)"
if (( now - last < THROTTLE_SECONDS )); then
  echo "unhealthy (alert throttled, last sent $(((now - last) / 60)) min ago): ${body:-<no response>}"
  exit 1
fi

echo "unhealthy: ${body:-<no response>}"

if [[ -n "${MAIL_API_KEY:-}" && -n "$ALERT_TO" ]]; then
  NIMBUS_ALERT_TO="$ALERT_TO" NIMBUS_ALERT_BODY="${body:-<no response>}" node -e '
    const key = process.env.MAIL_API_KEY
    const from = process.env.MAIL_FROM || "Nimbus <no-reply@nimbus.icu>"
    const to = process.env.NIMBUS_ALERT_TO
    const body = process.env.NIMBUS_ALERT_BODY
    const at = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
    const payload = {
      from,
      to: [to],
      subject: "[Nimbus] 健康检查失败",
      text: `时间：${at}\n地址：https://nimbus.icu\n/healthz 返回：${body}\n\n本机每 2 分钟检查一次，30 分钟内只发一封。\n处理：ssh 到服务器看 journalctl -u nimbus -n 50 与 systemctl status nimbus postgresql；\n恢复后访问 https://nimbus.icu/healthz 应返回 {"status":"ok","db":"ok"}。`,
    }
    fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((r) => {
        if (!r.ok) { console.error("resend failed", r.status); process.exit(1) }
        console.log("alert mail sent")
      })
      .catch((e) => { console.error("alert mail error", e.message); process.exit(1) })
  ' || echo "warn: alert mail failed to send"
  echo "$now" > "$STATE_FILE"
else
  echo "warn: MAIL_API_KEY 或 ALERT_TO 未配置，只记录日志"
fi

exit 1