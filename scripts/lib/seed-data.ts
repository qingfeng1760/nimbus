import { getDb } from '../../src/lib/db'
import { users } from '../../src/lib/db/schema'
import { hashPassword } from '../../src/lib/auth/password'

export const QA_PASSWORD = 'QaPassw0rd!'

export const QA_ACCOUNTS = [
  { username: 'qa_alice', failedCount: 0, lockedUntil: null as Date | null },
  { username: 'qa_bob', failedCount: 0, lockedUntil: null as Date | null },
  { username: 'qa_locked', failedCount: 5, lockedUntil: null as Date | null },
] as const

/** 测试/初始账号：qa_alice、qa_bob、qa_locked（密码 QaPassw0rd!）。幂等 upsert。 */
export async function seedDatabase(): Promise<void> {
  const db = await getDb()
  const passwordHash = await hashPassword(QA_PASSWORD)
  const now = new Date()
  for (const account of QA_ACCOUNTS) {
    const lockedUntil =
      account.username === 'qa_locked' ? new Date(now.getTime() + 3600_000) : account.lockedUntil
    await db
      .insert(users)
      .values({
        username: account.username,
        usernameLower: account.username,
        passwordHash,
        displayName: account.username,
        status: 'active',
        failedCount: account.failedCount,
        lockedUntil,
      })
      .onConflictDoUpdate({
        target: users.usernameLower,
        set: {
          passwordHash,
          status: 'active',
          failedCount: account.failedCount,
          lockedUntil,
          deletedAt: null,
          updatedAt: now,
        },
      })
  }
}
