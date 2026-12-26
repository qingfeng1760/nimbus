/**
 * 运维定时任务：清理过期会话与 90 天前的审计日志。
 * 用法：pnpm cleanup（systemd timer 每日 03:00 执行，见 deploy/nimbus-cleanup.*）
 */
import { config } from 'dotenv'
config({ path: '.env.local' })
config()
import { sql } from 'drizzle-orm'
import { closeDb, getDb } from '../src/lib/db'

async function main() {
  const db = await getDb()
  const sessions = await db.execute(sql`delete from sessions where expires_at < now()`)
  const signups = await db.execute(sql`delete from pending_signups where expires_at < now()`)
  const resets = await db.execute(sql`delete from password_reset_tokens where expires_at < now()`)
  const changes = await db.execute(sql`delete from email_change_requests where expires_at < now()`)
  const limits = await db.execute(sql`delete from rate_limit_hits where ts < now() - interval '24 hours'`)
  const audits = await db.execute(sql`delete from audit_logs where created_at < now() - interval '90 days'`)
  console.log(
    `✓ 清理完成：会话 ${sessions.count ?? 0} 行，过期待验证注册 ${signups.count ?? 0} 行，过期重置令牌 ${resets.count ?? 0} 行，过期邮箱修改申请 ${changes.count ?? 0} 行，限流记录 ${limits.count ?? 0} 行，审计 ${audits.count ?? 0} 行`,
  )
  await closeDb()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
