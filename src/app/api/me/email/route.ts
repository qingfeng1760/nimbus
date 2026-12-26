import type { NextRequest } from 'next/server'
import { and, eq, ne, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { emailChangeRequests, users } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { verifyPassword } from '@/lib/auth/password'
import { newEmailToken } from '@/lib/auth/email-token'
import { assertSameOrigin, parseJsonBody, emailChangeSchema } from '@/lib/validation'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { sendMail } from '@/lib/mail'
import { emailChangeMail } from '@/lib/mail-templates'
import { resolveSiteOrigin } from '@/lib/site-url'

export const runtime = 'nodejs'

/**
 * 修改绑定邮箱第一步：校验当前密码 → 发一封确认信到新地址。
 * 只有点开新邮箱里的链接（POST /api/auth/confirm-email-change）才会真正换绑，
 * 这样即使会话被盗，也改不走找回密码的地址。
 */
export const POST = withRoute(async (request: NextRequest) => {
  const auth = await requireUser()
  assertSameOrigin(request)

  const ip = getClientIp(request)
  const ipLimit = await consumeRateLimit(`email-change:ip:${ip}`, LIMITS.emailChangeIp)
  if (!ipLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many email change attempts', { retryAfter: ipLimit.retryAfter })
  }
  const userLimit = await consumeRateLimit(`email-change:user:${auth.user.id}`, LIMITS.emailChangeUser)
  if (!userLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many email change attempts', { retryAfter: userLimit.retryAfter })
  }

  const data = await parseJsonBody(request, emailChangeSchema)
  const valid = await verifyPassword(auth.user.passwordHash, data.password)
  if (!valid) {
    throw new AppError('INVALID_PASSWORD', 400, 'Password is incorrect')
  }

  const email = data.email
  const db = await getDb()

  // 与当前邮箱相同、或已被别的账号占用：统一用同一个错误码，不确认“某个邮箱存在”
  if (auth.user.email === email) {
    throw new AppError('EMAIL_UNAVAILABLE', 409, 'Email is unchanged')
  }
  const taken = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email), ne(users.id, auth.user.id)))
    .limit(1)
  if (taken.length > 0) {
    throw new AppError('EMAIL_UNAVAILABLE', 409, 'Email is not available')
  }

  const { token, tokenHash, expiresAt } = newEmailToken()
  await db
    .insert(emailChangeRequests)
    .values({ userId: auth.user.id, newEmail: email, tokenHash, expiresAt })
    .onConflictDoUpdate({
      target: emailChangeRequests.userId,
      set: { newEmail: email, tokenHash, expiresAt, createdAt: sql`now()` },
    })

  await sendMail(
    emailChangeMail({
      to: email,
      username: auth.user.username,
      link: `${resolveSiteOrigin()}/verify-email?token=${token}`,
      currentEmail: auth.user.email,
    }),
  )

  await recordAudit({
    userId: auth.user.id,
    action: 'email_change_requested',
    ip,
    ua: request.headers.get('user-agent'),
    meta: { fromBound: Boolean(auth.user.email) },
  })

  return json({ pending: true, email, expiresAt: expiresAt.toISOString() }, { status: 202 })
})