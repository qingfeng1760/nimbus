import type { NextRequest } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { pendingSignups, users } from '@/lib/db/schema'
import { assertSameOrigin, parseJsonBody, registerSchema, usernameKey } from '@/lib/validation'
import { hashPassword } from '@/lib/auth/password'
import { newEmailToken } from '@/lib/auth/email-token'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { sendMail } from '@/lib/mail'
import { alreadyRegisteredMail, verificationMail } from '@/lib/mail-templates'
import { resolveSiteOrigin } from '@/lib/site-url'

export const runtime = 'nodejs'

/**
 * 注册第一步：只落 pending_signups 并发验证邮件，不建 users 行。
 * 点邮件里的链接（POST /api/auth/verify）才真正建号并自动登录。
 */
export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  if (process.env.REGISTRATION_OPEN === '0') {
    throw new AppError('REGISTRATION_CLOSED', 403, 'Registration is closed')
  }

  const ip = getClientIp(request)
  const ipLimit = consumeRateLimit(`register:ip:${ip}`, LIMITS.registerIp)
  if (!ipLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many registration attempts', { retryAfter: ipLimit.retryAfter })
  }

  const data = await parseJsonBody(request, registerSchema)

  // 蜜罐字段有值：直接拒绝且不落表
  if (data.website && data.website.trim() !== '') {
    throw new AppError('VALIDATION_ERROR', 400, 'Registration rejected')
  }

  const email = data.email
  // 同一邮箱 3 次/时、6 次/天：防止拿别人的邮箱刷信
  const emailLimit = consumeRateLimit(`register:email:${email}`, LIMITS.registerEmail)
  if (!emailLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many registration attempts', { retryAfter: emailLimit.retryAfter })
  }

  const usernameLower = usernameKey(data.username)
  const origin = resolveSiteOrigin()
  const ua = request.headers.get('user-agent')
  const db = await getDb()

  const takenName = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.usernameLower, usernameLower))
    .limit(1)
  if (takenName.length > 0) {
    throw new AppError('USERNAME_TAKEN', 409, 'Username is already taken')
  }

  // 邮箱已注册：不发验证链，改发提示信；响应与正常情况一致，避免账号枚举
  const existingEmail = await db
    .select({ username: users.username })
    .from(users)
    .where(eq(users.email, email))
    .limit(1)
  if (existingEmail.length > 0) {
    await sendMail(
      alreadyRegisteredMail({
        to: email,
        username: existingEmail[0]!.username,
        loginUrl: `${origin}/login`,
      }),
    )
    await recordAudit({ action: 'register_pending', ip, ua, meta: { existingEmail: true } })
    return json({ pending: true, email }, { status: 202 })
  }

  const passwordHash = await hashPassword(data.password)
  const { token, tokenHash, expiresAt } = newEmailToken()

  await db
    .insert(pendingSignups)
    .values({ email, username: data.username, usernameLower, passwordHash, tokenHash, expiresAt })
    .onConflictDoUpdate({
      target: pendingSignups.email,
      set: { username: data.username, usernameLower, passwordHash, tokenHash, expiresAt, createdAt: sql`now()` },
    })

  await sendMail(
    verificationMail({ to: email, username: data.username, link: `${origin}/verify?token=${token}` }),
  )

  await recordAudit({
    action: 'register_pending',
    ip,
    ua,
    meta: { fastForm: data.startedAt != null && Date.now() - data.startedAt < 500 },
  })

  return json({ pending: true, email }, { status: 202 })
})
