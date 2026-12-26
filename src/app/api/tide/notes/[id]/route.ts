import type { NextRequest } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { tideNotes } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, parseJsonBody, tideNoteUpdateSchema } from '@/lib/validation'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'

export const runtime = 'nodejs'

type Context = { params: Promise<{ id: string }> }

/** 任何不合法的 id 都按「不存在」处理（404），不区分他人资源。 */
function parseNoteId(raw: string): number {
  if (!/^\d{1,15}$/.test(raw)) throw new AppError('NOT_FOUND', 404, 'Note not found')
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError('NOT_FOUND', 404, 'Note not found')
  return id
}

export const PATCH = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const { id: rawId } = await context.params
  const noteId = parseNoteId(rawId)
  const limit = await consumeRateLimit(`tide:user:${user.id}`, LIMITS.userWrite)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many note writes', { retryAfter: limit.retryAfter })
  }
  const data = await parseJsonBody(request, tideNoteUpdateSchema)

  const db = await getDb()
  const updated = await db
    .update(tideNotes)
    .set({
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.body !== undefined ? { body: data.body } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(tideNotes.id, noteId), eq(tideNotes.userId, user.id), isNull(tideNotes.deletedAt)))
    .returning({
      id: tideNotes.id,
      title: tideNotes.title,
      body: tideNotes.body,
      createdAt: tideNotes.createdAt,
      updatedAt: tideNotes.updatedAt,
    })
  const note = updated[0]
  if (!note) throw new AppError('NOT_FOUND', 404, 'Note not found')

  return json({
    note: {
      id: note.id,
      title: note.title,
      body: note.body,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
    },
  })
})

/** 软删除：只写 deleted_at / updated_at，行保留（方案 3.8）。 */
export const DELETE = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const { id: rawId } = await context.params
  const noteId = parseNoteId(rawId)
  const limit = await consumeRateLimit(`tide:user:${user.id}`, LIMITS.userWrite)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many note writes', { retryAfter: limit.retryAfter })
  }

  const db = await getDb()
  const now = new Date()
  const deleted = await db
    .update(tideNotes)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(tideNotes.id, noteId), eq(tideNotes.userId, user.id), isNull(tideNotes.deletedAt)))
    .returning({ id: tideNotes.id })
  if (deleted.length === 0) throw new AppError('NOT_FOUND', 404, 'Note not found')

  return json({ ok: true })
})
