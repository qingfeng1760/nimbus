import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { passwordResetTokens, users } from '@/lib/db/schema'
import { assertSameOrigin, parseJsonBody, forgotPasswordSchema } from '@/lib/validation'
import { newPasswordResetToken } from '@/lib/auth/email-token'
import { getClientIp } from '@/lib/ip'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { recordAudit } from '@/lib/audit'
import { sendMail } from '@/lib/mail'
import { passwordResetMail } from '@/lib/mail-templates'
import { resolveSiteOrigin } from '@/lib/site-url'
import { logError } from '@/lib/logger'

export const runtime = 'nodejs'

/**
 * 申请找回密码。响应统一 202，不区分邮箱是否存在。
 * 发信失败时也返回 202（只记日志）：否则可以从 502 反推“这个邮箱注册过”。
 */
export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)

  const ip = getClientIp(request)
  const ipLimit = await consumeRateLimit(`forgot:ip:${ip}`, LIMITS.forgotIp)
  if (!ipLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many password reset requests', { retryAfter: ipLimit.retryAfter })
  }

  const data = await parseJsonBody(request, forgotPasswordSchema)
  const email = data.email
  const emailLimit = await consumeRateLimit(`forgot:email:${email}`, LIMITS.forgotEmail)
  if (!emailLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many password reset requests', { retryAfter: emailLimit.retryAfter })
  }

  const db = await getDb()
  const rows = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.email, email))
    .limit(1)
  const user = rows[0]
  if (!user) return json({ ok: true }, { status: 202 })

  const { token, tokenHash, expiresAt } = newPasswordResetToken()
  await db.transaction(async (tx) => {
    // 同一用户只保留最新一条链接
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, user.id))
    await tx.insert(passwordResetTokens).values({ userId: user.id, tokenHash, expiresAt })
  })

  try {
    await sendMail(
      passwordResetMail({
        to: email,
        username: user.username,
        link: `${resolveSiteOrigin()}/reset-password?token=${token}`,
      }),
    )
  } catch (error) {
    // 不把异常抛给调用方：发信失败不能成为“邮箱存在”的探针
    logError({
      event: 'password_reset_mail_failed',
      message: error instanceof Error ? error.message : 'unknown error',
    })
  }

  await recordAudit({
    userId: user.id,
    action: 'password_reset_requested',
    ip,
    ua: request.headers.get('user-agent'),
  })

  return json({ ok: true }, { status: 202 })
})
