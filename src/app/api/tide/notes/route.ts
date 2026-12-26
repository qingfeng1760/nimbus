import type { NextRequest } from 'next/server'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { tideNotes } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, parseJsonBody, tideNoteCreateSchema } from '@/lib/validation'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'

export const runtime = 'nodejs'

/** 每用户未删除笔记上限（方案 3.8）。 */
const MAX_NOTES_PER_USER = 200

export const GET = withRoute(async () => {
  const { user } = await requireUser()
  const db = await getDb()
  const rows = await db
    .select({
      id: tideNotes.id,
      title: tideNotes.title,
      body: tideNotes.body,
      createdAt: tideNotes.createdAt,
      updatedAt: tideNotes.updatedAt,
    })
    .from(tideNotes)
    .where(and(eq(tideNotes.userId, user.id), isNull(tideNotes.deletedAt)))
    .orderBy(desc(tideNotes.updatedAt))
    .limit(MAX_NOTES_PER_USER)

  return json({
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
  })
})

export const POST = withRoute(async (request: NextRequest) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const limit = await consumeRateLimit(`tide:user:${user.id}`, LIMITS.userWrite)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many note writes', { retryAfter: limit.retryAfter })
  }
  const data = await parseJsonBody(request, tideNoteCreateSchema)

  const db = await getDb()
  const counted = await db
    .select({ count: sql<number>`count(*)` })
    .from(tideNotes)
    .where(and(eq(tideNotes.userId, user.id), isNull(tideNotes.deletedAt)))
  if (Number(counted[0]?.count ?? 0) >= MAX_NOTES_PER_USER) {
    throw new AppError('VALIDATION_ERROR', 400, 'Note limit reached', {
      details: { fields: [{ path: 'notes', message: 'At most 200 notes per account' }] },
    })
  }

  const inserted = await db
    .insert(tideNotes)
    .values({ userId: user.id, title: data.title, body: data.body })
    .returning({
      id: tideNotes.id,
      title: tideNotes.title,
      body: tideNotes.body,
      createdAt: tideNotes.createdAt,
      updatedAt: tideNotes.updatedAt,
    })
  const note = inserted[0]
  if (!note) throw new AppError('INTERNAL', 500, 'Failed to create note')

  return json(
    {
      note: {
        id: note.id,
        title: note.title,
        body: note.body,
        createdAt: note.createdAt.toISOString(),
        updatedAt: note.updatedAt.toISOString(),
      },
    },
    { status: 201 },
  )
})
