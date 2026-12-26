#!/usr/bin/env node
/**
 * 生产清理任务（仅依赖 postgres 驱动）：删除过期会话与 90 天前审计日志。
 * 由 deploy/nimbus-cleanup.timer 每日 03:00 执行；本地可用 pnpm cleanup（tsx 版）。
 */
import postgres from 'postgres'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(1)
}
const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} })

async function main() {
  const sessions = await sql`delete from sessions where expires_at < now()`
  const signups = await sql`delete from pending_signups where expires_at < now()`
  const resets = await sql`delete from password_reset_tokens where expires_at < now()`
  const audits = await sql`delete from audit_logs where created_at < now() - interval '90 days'`
  console.log(
    `✓ 清理完成：会话 ${sessions.count ?? 0} 行，过期待验证注册 ${signups.count ?? 0} 行，过期重置令牌 ${resets.count ?? 0} 行，审计 ${audits.count ?? 0} 行`,
  )
}

main()
  .catch((error) => {
    console.error('cleanup failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await sql.end({ timeout: 5 })
  })
