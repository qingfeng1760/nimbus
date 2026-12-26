/**
 * 站长 CLI：重置用户密码。
 * 用法：pnpm user:reset <username>
 * 生成 16 位随机密码（打印一次），写审计日志，并撤销该用户全部会话。
 */
import { config } from 'dotenv'
config({ path: '.env.local' })
config()
import { randomInt } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { closeDb, getDb } from '../src/lib/db'
import { auditLogs, sessions, users } from '../src/lib/db/schema'
import { hashPassword } from '../src/lib/auth/password'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'

function generatePassword(): string {
  for (;;) {
    let out = ''
    for (let i = 0; i < 16; i += 1) out += ALPHABET[randomInt(ALPHABET.length)]
    if (/[A-Za-z]/.test(out) && /[0-9]/.test(out)) return out
  }
}

async function main() {
  const username = process.argv[2]?.trim().toLowerCase()
  if (!username) {
    console.error('用法：pnpm user:reset <username>')
    process.exit(1)
  }
  const db = await getDb()
  const rows = await db.select().from(users).where(eq(users.usernameLower, username)).limit(1)
  const user = rows[0]
  if (!user) {
    console.error(`✗ 用户不存在：${username}`)
    process.exit(1)
  }
  const newPassword = generatePassword()
  const passwordHash = await hashPassword(newPassword)
  await db
    .update(users)
    .set({ passwordHash, failedCount: 0, lockedUntil: null, updatedAt: new Date() })
    .where(eq(users.id, user.id))
  await db.delete(sessions).where(eq(sessions.userId, user.id))
  await db.insert(auditLogs).values({
    userId: user.id,
    action: 'password_reset_cli',
    meta: {},
  })
  console.log(`✓ 已重置 ${user.username} 的密码（所有会话已撤销）。新密码（仅显示一次）：`)
  console.log(newPassword)
  await closeDb()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
