import type { NextRequest } from 'next/server'
import { and, eq, ne, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { emailChangeRequests, users } from '@/lib/db/schema'
import { assertSameOrigin, confirmEmailChangeSchema, parseJsonBody } from '@/lib/validation'
import { hashEmailToken } from '@/lib/auth/email-token'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { sendMail } from '@/lib/mail'
import { emailChangedNoticeMail } from '@/lib/mail-templates'
import { resolveSiteOrigin } from '@/lib/site-url'
import { logWarn } from '@/lib/logger'

export const runtime = 'nodejs'

/**
 * 修改绑定邮箱第二步：校验新邮箱里的一次性链接，换绑并标记已验证。
 * token 用后即删；成功后给旧邮箱发一封安全提醒（失败不影响换绑结果）。
 */
export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  const ip = getClientIp(request)
  const limit = await consumeRateLimit(`email-change-confirm:ip:${ip}`, LIMITS.verifyIp)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many confirmation attempts', { retryAfter: limit.retryAfter })
  }

  const data = await parseJsonBody(request, confirmEmailChangeSchema)
  const tokenHash = hashEmailToken(data.token)
  const db = await getDb()

  const rows = await db
    .select()
    .from(emailChangeRequests)
    .where(eq(emailChangeRequests.tokenHash, tokenHash))
    .limit(1)
  const pending = rows[0]
  if (!pending) {
    throw new AppError('TOKEN_INVALID', 400, 'Confirmation link is invalid or already used')
  }

  const consumeRequest = async () => {
    await db.delete(emailChangeRequests).where(eq(emailChangeRequests.id, pending.id))
  }

  if (pending.expiresAt.getTime() <= Date.now()) {
    await consumeRequest()
    throw new AppError('TOKEN_INVALID', 400, 'Confirmation link has expired')
  }

  const userRows = await db.select().from(users).where(eq(users.id, pending.userId)).limit(1)
  const user = userRows[0]
  if (!user) {
    await consumeRequest()
    throw new AppError('TOKEN_INVALID', 400, 'Confirmation link is no longer valid')
  }

  // 期间被别的账号抢先绑定了同一邮箱：链接作废，避免撞唯一约束
  const taken = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, pending.newEmail), ne(users.id, user.id)))
    .limit(1)
  if (taken.length > 0) {
    await consumeRequest()
    throw new AppError('EMAIL_UNAVAILABLE', 409, 'Email is not available')
  }

  const oldEmail = user.email
  const newEmail = pending.newEmail
  try {
    await db
      .update(users)
      .set({ email: newEmail, emailVerifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id))
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      await consumeRequest()
      throw new AppError('EMAIL_UNAVAILABLE', 409, 'Email is not available')
    }
    throw error
  }
  await db.delete(emailChangeRequests).where(eq(emailChangeRequests.userId, user.id))

  if (oldEmail && oldEmail !== newEmail) {
    // 安全提醒是尽力而为：旧地址不可达或发信失败都不该让换绑失败
    try {
      await sendMail(
        emailChangedNoticeMail({
          to: oldEmail,
          username: user.username,
          newEmail,
          siteUrl: resolveSiteOrigin(),
        }),
      )
    } catch (error) {
      logWarn({
        event: 'email_change_notice_failed',
        userId: user.id,
        message: error instanceof Error ? error.message : 'unknown error',
      })
    }
  }

  await recordAudit({
    userId: user.id,
    action: 'email_changed',
    ip,
    ua: request.headers.get('user-agent'),
    meta: { hadBoundEmail: Boolean(oldEmail) },
  })

  return json({ ok: true, email: newEmail })
})