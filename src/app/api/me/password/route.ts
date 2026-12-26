import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { hashPassword, verifyPassword } from '@/lib/auth/password'
import { revokeOtherSessions } from '@/lib/auth/session'
import { assertSameOrigin, parseJsonBody, passwordChangeSchema } from '@/lib/validation'
import { getClientIp } from '@/lib/ip'
import { recordAudit } from '@/lib/audit'

export const runtime = 'nodejs'

export const PATCH = withRoute(async (request: NextRequest) => {
  const auth = await requireUser()
  assertSameOrigin(request)
  const data = await parseJsonBody(request, passwordChangeSchema)

  const valid = await verifyPassword(auth.user.passwordHash, data.oldPassword)
  if (!valid) {
    throw new AppError('INVALID_PASSWORD', 400, 'Old password is incorrect')
  }

  const db = await getDb()
  const newHash = await hashPassword(data.newPassword)
  await db
    .update(users)
    .set({ passwordHash: newHash, updatedAt: new Date() })
    .where(eq(users.id, auth.user.id))
  // 撤销该用户的其他会话，保留当前会话（成功后当前浏览器仍在线）
  await revokeOtherSessions(auth.user.id, auth.tokenHash)

  await recordAudit({
    userId: auth.user.id,
    action: 'password_change',
    ip: getClientIp(request),
    ua: request.headers.get('user-agent'),
  })
  return json({ ok: true })
})
