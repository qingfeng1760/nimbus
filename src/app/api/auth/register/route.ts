import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { assertSameOrigin, parseJsonBody, registerSchema, usernameKey } from '@/lib/validation'
import { hashPassword } from '@/lib/auth/password'
import { createSession, setSessionCookie, toPublicUser, SESSION_DAYS_DEFAULT } from '@/lib/auth/session'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { setAppearanceCookies } from '@/lib/appearance-cookie'

export const runtime = 'nodejs'

export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  if (process.env.REGISTRATION_OPEN === '0') {
    throw new AppError('REGISTRATION_CLOSED', 403, 'Registration is closed')
  }

  const ip = getClientIp(request)
  const limit = consumeRateLimit(`register:ip:${ip}`, LIMITS.registerIp)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many registration attempts', { retryAfter: limit.retryAfter })
  }

  const data = await parseJsonBody(request, registerSchema)

  // 蜜罐字段有值：直接拒绝且不建号
  if (data.website && data.website.trim() !== '') {
    throw new AppError('VALIDATION_ERROR', 400, 'Registration rejected')
  }

  const usernameLower = usernameKey(data.username)
  const db = await getDb()

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.usernameLower, usernameLower))
    .limit(1)
  if (existing.length > 0) {
    throw new AppError('USERNAME_TAKEN', 409, 'Username is already taken')
  }

  const passwordHash = await hashPassword(data.password)
  const inserted = await db
    .insert(users)
    .values({
      username: data.username,
      usernameLower,
      passwordHash,
      displayName: data.username,
    })
    .onConflictDoNothing({ target: users.usernameLower })
    .returning()
  const user = inserted[0]
  if (!user) {
    throw new AppError('USERNAME_TAKEN', 409, 'Username is already taken')
  }

  let session: { token: string; ttlSeconds: number }
  try {
    session = await createSession(user.id, {
      ttlSeconds: SESSION_DAYS_DEFAULT * 24 * 3600,
      ip,
      userAgent: request.headers.get('user-agent'),
    })
  } catch (error) {
    // 会话创建失败时回滚刚创建的用户，避免留下无法登录的孤儿账号
    await db.delete(users).where(eq(users.id, user.id))
    throw error
  }

  await recordAudit({
    userId: user.id,
    action: 'register',
    ip,
    ua: request.headers.get('user-agent'),
    meta: { fastForm: data.startedAt != null && Date.now() - data.startedAt < 500 },
  })

  const response = json({ user: toPublicUser(user) }, { status: 201 })
  setSessionCookie(response, session.token, session.ttlSeconds, request)
  // 新用户默认外观：写默认 accent，并清掉浏览器里可能残留的旧账号 theme。
  setAppearanceCookies(response, request, { theme: 'system', accent: '#2563EB' })
  return response
})
