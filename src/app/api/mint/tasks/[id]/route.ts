import type { NextRequest } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { mintTasks } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, mintTaskUpdateSchema, parseJsonBody } from '@/lib/validation'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'

export const runtime = 'nodejs'

type Context = { params: Promise<{ id: string }> }

function parseTaskId(raw: string): number {
  if (!/^\d{1,15}$/.test(raw)) throw new AppError('NOT_FOUND', 404, 'Task not found')
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError('NOT_FOUND', 404, 'Task not found')
  return id
}

export const PATCH = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const { id: rawId } = await context.params
  const taskId = parseTaskId(rawId)
  const limit = await consumeRateLimit(`mint:user:${user.id}`, LIMITS.userWrite)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many task writes', { retryAfter: limit.retryAfter })
  }
  const data = await parseJsonBody(request, mintTaskUpdateSchema)

  const db = await getDb()
  const existingRows = await db
    .select({ id: mintTasks.id, status: mintTasks.status })
    .from(mintTasks)
    .where(and(eq(mintTasks.id, taskId), eq(mintTasks.userId, user.id)))
    .limit(1)
  const existing = existingRows[0]
  if (!existing) throw new AppError('NOT_FOUND', 404, 'Task not found')

  // 换列且未显式给 position → 挪到目标列末尾（该列 max + 1）
  let position = data.position
  if (position === undefined && data.status !== undefined && data.status !== existing.status) {
    const maxRows = await db
      .select({ maxPosition: sql<number>`coalesce(max(${mintTasks.position}), 0)` })
      .from(mintTasks)
      .where(and(eq(mintTasks.userId, user.id), eq(mintTasks.status, data.status)))
    position = Number(maxRows[0]?.maxPosition ?? 0) + 1
  }

  const updated = await db
    .update(mintTasks)
    .set({
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.tag !== undefined ? { tag: data.tag } : {}),
      ...(data.priority !== undefined ? { priority: data.priority } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(position !== undefined ? { position } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(mintTasks.id, taskId), eq(mintTasks.userId, user.id)))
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
  const task = updated[0]
  if (!task) throw new AppError('NOT_FOUND', 404, 'Task not found')

  return json({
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
  })
})

export const DELETE = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const { id: rawId } = await context.params
  const taskId = parseTaskId(rawId)
  const limit = await consumeRateLimit(`mint:user:${user.id}`, LIMITS.userWrite)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many task writes', { retryAfter: limit.retryAfter })
  }

  const db = await getDb()
  const deleted = await db
    .delete(mintTasks)
    .where(and(eq(mintTasks.id, taskId), eq(mintTasks.userId, user.id)))
    .returning({ id: mintTasks.id })
  if (deleted.length === 0) throw new AppError('NOT_FOUND', 404, 'Task not found')

  return json({ ok: true })
})
