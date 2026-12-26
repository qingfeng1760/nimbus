import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { passwordResetTokens, users } from '@/lib/db/schema'
import { assertSameOrigin, parseJsonBody, resetPasswordSchema } from '@/lib/validation'
import { hashEmailToken } from '@/lib/auth/email-token'
import { hashPassword } from '@/lib/auth/password'
import { revokeAllSessions } from '@/lib/auth/session'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'

export const runtime = 'nodejs'

/**
 * 用邮件里的 token 设置新密码（一次性、30 分钟内）。
 * 成功后吊销该用户全部会话、解除锁定；不自动登录，回登录页用新密码登录。
 */
export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  const ip = getClientIp(request)
  const limit = await consumeRateLimit(`reset:ip:${ip}`, LIMITS.resetIp)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many reset attempts', { retryAfter: limit.retryAfter })
  }

  const data = await parseJsonBody(request, resetPasswordSchema)
  const tokenHash = hashEmailToken(data.token)
  const db = await getDb()

  const rows = await db
    .select({
      tokenId: passwordResetTokens.id,
      userId: passwordResetTokens.userId,
      expiresAt: passwordResetTokens.expiresAt,
      username: users.username,
    })
    .from(passwordResetTokens)
    .innerJoin(users, eq(passwordResetTokens.userId, users.id))
    .where(eq(passwordResetTokens.tokenHash, tokenHash))
    .limit(1)
  const row = rows[0]
  if (!row) {
    throw new AppError('TOKEN_INVALID', 400, 'Reset link is invalid or already used')
  }
  if (row.expiresAt.getTime() <= Date.now()) {
    await db.delete(passwordResetTokens).where(eq(passwordResetTokens.id, row.tokenId))
    throw new AppError('TOKEN_INVALID', 400, 'Reset link has expired')
  }

  const passwordHash = await hashPassword(data.password)

  // 先删 token 再改密（同一事务）：并发重放只有一个能成功
  const applied = await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(passwordResetTokens)
      .where(eq(passwordResetTokens.tokenHash, tokenHash))
      .returning({ userId: passwordResetTokens.userId })
    if (deleted.length === 0) return false
    await tx
      .update(users)
      .set({
        passwordHash,
        failedCount: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, row.userId))
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, row.userId))
    return true
  })
  if (!applied) {
    throw new AppError('TOKEN_INVALID', 400, 'Reset link is invalid or already used')
  }

  await revokeAllSessions(row.userId)
  await recordAudit({
    userId: row.userId,
    action: 'password_reset',
    ip,
    ua: request.headers.get('user-agent'),
    meta: { via: 'email' },
  })

  return json({ ok: true })
})
