import type { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { pendingSignups, users } from '@/lib/db/schema'
import { assertSameOrigin, parseJsonBody, resendVerificationSchema } from '@/lib/validation'
import { newEmailToken } from '@/lib/auth/email-token'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { sendMail } from '@/lib/mail'
import { verificationMail } from '@/lib/mail-templates'
import { resolveSiteOrigin } from '@/lib/site-url'

export const runtime = 'nodejs'

/**
 * 重发验证邮件。响应统一 202，不区分“没有待验证记录”与“已发送”，避免邮箱枚举。
 */
export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  const ip = getClientIp(request)
  const ipLimit = await consumeRateLimit(`resend:ip:${ip}`, LIMITS.resendIp)
  if (!ipLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many resend attempts', { retryAfter: ipLimit.retryAfter })
  }

  const data = await parseJsonBody(request, resendVerificationSchema)
  const email = data.email

  const emailLimit = await consumeRateLimit(`resend:email:${email}`, LIMITS.registerEmail)
  if (!emailLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many resend attempts', { retryAfter: emailLimit.retryAfter })
  }

  const db = await getDb()
  const pending = await db
    .select({ id: pendingSignups.id, username: pendingSignups.username })
    .from(pendingSignups)
    .where(eq(pendingSignups.email, email))
    .limit(1)

  if (pending.length === 0) {
    // 已注册或从未注册：都不发信、都回同样的响应
    return json({ pending: true }, { status: 202 })
  }

  const verified = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)
  if (verified.length > 0) {
    return json({ pending: true }, { status: 202 })
  }

  const { token, tokenHash, expiresAt } = newEmailToken()
  await db
    .update(pendingSignups)
    .set({ tokenHash, expiresAt, createdAt: sql`now()` })
    .where(eq(pendingSignups.email, email))

  await sendMail(
    verificationMail({
      to: email,
      username: pending[0]!.username,
      link: `${resolveSiteOrigin()}/verify?token=${token}`,
    }),
  )

  return json({ pending: true }, { status: 202 })
})
