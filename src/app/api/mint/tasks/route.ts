import type { NextRequest } from 'next/server'
import { and, asc, eq, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { mintTasks } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, mintTaskCreateSchema, parseJsonBody } from '@/lib/validation'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'

export const runtime = 'nodejs'

const MAX_TASKS_PER_USER = 500

export const GET = withRoute(async () => {
  const { user } = await requireUser()
  const db = await getDb()
  const rows = await db
    .select({
      id: mintTasks.id,
      title: mintTasks.title,
      notes: mintTasks.notes,
      status: mintTasks.status,
      tag: mintTasks.tag,
      priority: mintTasks.priority,
      position: mintTasks.position,
      createdAt: mintTasks.createdAt,
      updatedAt: mintTasks.updatedAt,
    })
    .from(mintTasks)
    .where(eq(mintTasks.userId, user.id))
    .orderBy(asc(mintTasks.status), asc(mintTasks.position), asc(mintTasks.id))

  return json({
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      notes: row.notes,
      status: row.status,
      tag: row.tag,
      priority: row.priority,
      position: row.position,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
  })
})

export const POST = withRoute(async (request: NextRequest) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const limit = await consumeRateLimit(`mint:user:${user.id}`, LIMITS.userWrite)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many task writes', { retryAfter: limit.retryAfter })
  }
  const data = await parseJsonBody(request, mintTaskCreateSchema)

  const db = await getDb()
  const counted = await db
    .select({ count: sql<number>`count(*)` })
    .from(mintTasks)
    .where(eq(mintTasks.userId, user.id))
  if (Number(counted[0]?.count ?? 0) >= MAX_TASKS_PER_USER) {
    throw new AppError('VALIDATION_ERROR', 400, 'Task limit reached', {
      details: { fields: [{ path: 'tasks', message: 'At most 500 tasks per account' }] },
    })
  }

  // 未给 position → 该列末尾（max + 1）；给了就用调用方算好的值（拖拽插到两卡之间）
  let position = data.position
  if (position === undefined) {
    const maxRows = await db
      .select({ maxPosition: sql<number>`coalesce(max(${mintTasks.position}), 0)` })
      .from(mintTasks)
      .where(and(eq(mintTasks.userId, user.id), eq(mintTasks.status, data.status)))
    position = Number(maxRows[0]?.maxPosition ?? 0) + 1
  }

  const inserted = await db
    .insert(mintTasks)
    .values({
      userId: user.id,
      title: data.title,
      notes: data.notes,
      status: data.status,
      tag: data.tag,
      priority: data.priority,
      position,
    })
    .returning({
      id: mintTasks.id,
      title: mintTasks.title,
      notes: mintTasks.notes,
      status: mintTasks.status,
      tag: mintTasks.tag,
      priority: mintTasks.priority,
      position: mintTasks.position,
      createdAt: mintTasks.createdAt,
      updatedAt: mintTasks.updatedAt,
    })
  const task = inserted[0]
  if (!task) throw new AppError('INTERNAL', 500, 'Failed to create task')

  return json(
    {
      task: {
        id: task.id,
        title: task.title,
        notes: task.notes,
        status: task.status,
        tag: task.tag,
        priority: task.priority,
        position: task.position,
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString(),
      },
    },
    { status: 201 },
  )
})