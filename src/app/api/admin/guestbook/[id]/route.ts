import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { guestbookMessages } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, adminGuestbookUpdateSchema, parseJsonBody } from '@/lib/validation'
import { recordAudit, type AuditAction } from '@/lib/audit'
import { getClientIp } from '@/lib/ip'

export const runtime = 'nodejs'

type Context = { params: Promise<{ id: string }> }

/** 管理端按 id 操作：不区分「不存在」与「无权」，一律 404，避免枚举。 */
function parseMessageId(raw: string): number {
  if (!/^\d{1,15}$/.test(raw)) throw new AppError('NOT_FOUND', 404, 'Message not found')
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError('NOT_FOUND', 404, 'Message not found')
  return id
}

function statusAuditAction(status: 'visible' | 'pending' | 'hidden'): AuditAction {
  // 放行 = approve；隐藏或退回待审都按 hide 记录，审计里仍保留目标状态
  return status === 'visible' ? 'guestbook_approve' : 'guestbook_hide'
}

export const PATCH = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  if (user.role !== 'admin') throw new AppError('FORBIDDEN', 403, 'Administrator access required')
  assertSameOrigin(request)
  const { id: rawId } = await context.params
  const messageId = parseMessageId(rawId)
  const data = await parseJsonBody(request, adminGuestbookUpdateSchema)

  const db = await getDb()
  const updated = await db
    .update(guestbookMessages)
    .set({ status: data.status, updatedAt: new Date() })
    .where(eq(guestbookMessages.id, messageId))
    .returning({ id: guestbookMessages.id, status: guestbookMessages.status })
  const message = updated[0]
  if (!message) throw new AppError('NOT_FOUND', 404, 'Message not found')

  await recordAudit({
    userId: user.id,
    action: statusAuditAction(data.status),
    ip: getClientIp(request),
    ua: request.headers.get('user-agent'),
    meta: { messageId: message.id, status: message.status },
  })

  return json({ ok: true, id: message.id, status: message.status })
})

export const DELETE = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  if (user.role !== 'admin') throw new AppError('FORBIDDEN', 403, 'Administrator access required')
  assertSameOrigin(request)
  const { id: rawId } = await context.params
  const messageId = parseMessageId(rawId)

  const db = await getDb()
  const deleted = await db
    .delete(guestbookMessages)
    .where(eq(guestbookMessages.id, messageId))
    .returning({ id: guestbookMessages.id })
  if (deleted.length === 0) throw new AppError('NOT_FOUND', 404, 'Message not found')

  await recordAudit({
    userId: user.id,
    action: 'guestbook_delete',
    ip: getClientIp(request),
    ua: request.headers.get('user-agent'),
    meta: { messageId },
  })

  return json({ ok: true })
})