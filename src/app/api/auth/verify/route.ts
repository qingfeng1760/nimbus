import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { pendingSignups, users } from '@/lib/db/schema'
import { assertSameOrigin, parseJsonBody, verifyEmailSchema } from '@/lib/validation'
import { hashEmailToken } from '@/lib/auth/email-token'
import { createSession, setSessionCookie, toPublicUser, SESSION_DAYS_DEFAULT } from '@/lib/auth/session'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { setAppearanceCookies } from '@/lib/appearance-cookie'

export const runtime = 'nodejs'

/**
 * 注册第二步：校验邮件里的 token，建 users 行并自动登录。
 * token 一次性：无论成功失败都会消费掉对应的 pending 行。
 */
export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  const ip = getClientIp(request)
  const limit = await consumeRateLimit(`verify:ip:${ip}`, LIMITS.verifyIp)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many verification attempts', { retryAfter: limit.retryAfter })
  }

  const data = await parseJsonBody(request, verifyEmailSchema)
  const tokenHash = hashEmailToken(data.token)
  const db = await getDb()
  const ua = request.headers.get('user-agent')

  const rows = await db
    .select()
    .from(pendingSignups)
    .where(eq(pendingSignups.tokenHash, tokenHash))
    .limit(1)
  const pending = rows[0]
  if (!pending) {
    throw new AppError('TOKEN_INVALID', 400, 'Verification link is invalid or already used')
  }

  const consumed = async () => {
    await db.delete(pendingSignups).where(eq(pendingSignups.id, pending.id))
  }

  if (pending.expiresAt.getTime() <= Date.now()) {
    await consumed()
    throw new AppError('TOKEN_INVALID', 400, 'Verification link has expired')
  }

  const takenName = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.usernameLower, pending.usernameLower))
    .limit(1)
  if (takenName.length > 0) {
    await consumed()
    throw new AppError('USERNAME_TAKEN', 409, 'Username is already taken')
  }

  const inserted = await db
    .insert(users)
    .values({
      username: pending.username,
      usernameLower: pending.usernameLower,
      passwordHash: pending.passwordHash,
      displayName: pending.username,
      email: pending.email,
      emailVerifiedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning()
  const user = inserted[0]
  if (!user) {
    await consumed()
    // 并发下同一邮箱已被验证：链接本身仍有效，但账号已存在
    throw new AppError('TOKEN_INVALID', 409, 'This email has already been verified')
  }

  await consumed()

  const session = await createSession(user.id, {
    ttlSeconds: SESSION_DAYS_DEFAULT * 24 * 3600,
    ip,
    userAgent: ua,
  })

  await recordAudit({ userId: user.id, action: 'email_verified', ip, ua, meta: { slug: 'signup' } })

  const response = json({ user: toPublicUser(user) }, { status: 201 })
  setSessionCookie(response, session.token, session.ttlSeconds, request)
  setAppearanceCookies(response, request, { theme: 'system', accent: '#2563EB' })
  return response
})
