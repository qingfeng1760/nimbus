import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { users, userPreferences } from '@/lib/db/schema'
import { assertSameOrigin, loginSchema, parseJsonBody, usernameKey } from '@/lib/validation'
import { burnPasswordCheck, verifyPassword } from '@/lib/auth/password'
import {
  createSession,
  destroyCurrentSession,
  setSessionCookie,
  toPublicUser,
  SESSION_DAYS_DEFAULT,
  SESSION_DAYS_REMEMBER,
} from '@/lib/auth/session'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { setAppearanceCookies } from '@/lib/appearance-cookie'

export const runtime = 'nodejs'

const MAX_LOCK_MS = 15 * 60_000

function lockDurationMs(failedCount: number): number {
  // ≥5 次：30s * 2^(n-5)，上限 15 分钟
  return Math.min(30_000 * 2 ** Math.max(0, failedCount - 5), MAX_LOCK_MS)
}

export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)
  const ip = getClientIp(request)
  const limit = await consumeRateLimit(`login:ip:${ip}`, LIMITS.loginIp)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many login attempts', { retryAfter: limit.retryAfter })
  }

  const data = await parseJsonBody(request, loginSchema)
  const ua = request.headers.get('user-agent')
  const db = await getDb()
  const usernameLower = usernameKey(data.username)

  const rows = await db.select().from(users).where(eq(users.usernameLower, usernameLower)).limit(1)
  const user = rows[0]

  // 账号不存在：跑一次等时代的 verify，响应与密码错误完全一致
  if (!user || user.deletedAt || user.status !== 'active') {
    await burnPasswordCheck(data.password)
    await recordAudit({ action: 'login_fail', ip, ua, meta: { reason: 'no_user' } })
    throw new AppError('INVALID_CREDENTIALS', 401, 'Invalid username or password')
  }

  const now = Date.now()
  if (user.lockedUntil && user.lockedUntil.getTime() > now) {
    const retryAfter = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now) / 1000))
    await burnPasswordCheck(data.password)
    throw new AppError('ACCOUNT_LOCKED', 423, 'Account temporarily locked', { retryAfter })
  }

  const valid = await verifyPassword(user.passwordHash, data.password)
  if (!valid) {
    const failedCount = user.failedCount + 1
    const lockedUntil = failedCount >= 5 ? new Date(now + lockDurationMs(failedCount)) : null
    await db
      .update(users)
      .set({ failedCount, lockedUntil, updatedAt: new Date(now) })
      .where(eq(users.id, user.id))
    await recordAudit({
      userId: user.id,
      action: 'login_fail',
      ip,
      ua,
      meta: { reason: 'bad_password', failedCount },
    })
    throw new AppError('INVALID_CREDENTIALS', 401, 'Invalid username or password')
  }

  // 成功：清空失败计数、记录登录信息、轮换会话 ID（防会话固定）
  await db
    .update(users)
    .set({
      failedCount: 0,
      lockedUntil: null,
      lastLoginAt: new Date(now),
      lastLoginIp: ip,
      updatedAt: new Date(now),
    })
    .where(eq(users.id, user.id))

  await destroyCurrentSession()
  const ttlDays = data.remember ? SESSION_DAYS_REMEMBER : SESSION_DAYS_DEFAULT
  const session = await createSession(user.id, { ttlSeconds: ttlDays * 24 * 3600, ip, userAgent: ua })

  await recordAudit({ userId: user.id, action: 'login_success', ip, ua })

  // 密码通过并创建会话后查询一次账号外观；没有偏好时用默认值。
  const preferenceRows = await db
    .select({ theme: userPreferences.theme, accent: userPreferences.accent })
    .from(userPreferences)
    .where(eq(userPreferences.userId, user.id))
    .limit(1)
  const appearance = preferenceRows[0] ?? { theme: 'system', accent: '#2563EB' }

  const response = json({
    user: toPublicUser({ ...user, failedCount: 0, lockedUntil: null }),
  })
  setSessionCookie(response, session.token, session.ttlSeconds, request)
  setAppearanceCookies(response, request, appearance)
  return response
})
