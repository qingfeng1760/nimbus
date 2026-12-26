/**
 * 站长 CLI：禁用 / 启用账号。
 * 用法：pnpm user:disable <username> | pnpm user:enable <username>
 */
import { config } from 'dotenv'
config({ path: '.env.local' })
config()
import { eq } from 'drizzle-orm'
import { closeDb, getDb } from '../src/lib/db'
import { auditLogs, sessions, users } from '../src/lib/db/schema'

async function main() {
  const action = process.argv[2]
  const username = process.argv[3]?.trim().toLowerCase()
  if ((action !== 'disable' && action !== 'enable') || !username) {
    console.error('用法：pnpm tsx scripts/user-toggle.ts <enable|disable> <username>')
    process.exit(1)
  }
  const db = await getDb()
  const rows = await db.select().from(users).where(eq(users.usernameLower, username)).limit(1)
  const user = rows[0]
  if (!user) {
    console.error(`✗ 用户不存在：${username}`)
    process.exit(1)
  }
  const status = action === 'disable' ? 'disabled' : 'active'
  await db
    .update(users)
    .set({ status, failedCount: 0, lockedUntil: null, updatedAt: new Date() })
    .where(eq(users.id, user.id))
  if (action === 'disable') {
    await db.delete(sessions).where(eq(sessions.userId, user.id))
  }
  await db.insert(auditLogs).values({
    userId: user.id,
    action: action === 'disable' ? 'user_disabled' : 'user_enabled',
    meta: {},
  })
  console.log(`✓ ${user.username} 已${action === 'disable' ? '禁用' : '启用'}`)
  await closeDb()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
