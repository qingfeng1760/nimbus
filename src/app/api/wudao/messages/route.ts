import type { NextRequest } from 'next/server'
import { and, desc, eq, lt } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { guestbookMessages, users } from '@/lib/db/schema'
import { getSessionAuth } from '@/lib/auth/session'
import { requireUser } from '@/lib/auth/guard'
import {
  assertSameOrigin,
  guestbookListQuerySchema,
  guestbookMessageSchema,
  parseJsonBody,
  parseSearchParams,
} from '@/lib/validation'
import { classifyGuestbookBody } from '@/lib/moderation'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { getClientIp } from '@/lib/ip'

export const runtime = 'nodejs'

/** 新注册账号的冷却时间：注册不足 10 分钟的留言一律进待审。 */
const NEW_ACCOUNT_COOLDOWN_MS = 10 * 60_000

/** 公开列表：只返回 visible，按 id desc 游标分页；作者只暴露展示名或用户名。 */
export const GET = withRoute(async (request: NextRequest) => {
  const query = parseSearchParams(request.nextUrl.searchParams, guestbookListQuerySchema)
  const db = await getDb()
  const auth = await getSessionAuth()
  const rows = await db
    .select({
      id: guestbookMessages.id,
      body: guestbookMessages.body,
      createdAt: guestbookMessages.createdAt,
      userId: guestbookMessages.userId,
      displayName: users.displayName,
      username: users.username,
    })
    .from(guestbookMessages)
    .innerJoin(users, eq(guestbookMessages.userId, users.id))
    .where(
      query.beforeId === undefined
        ? eq(guestbookMessages.status, 'visible')
        : and(eq(guestbookMessages.status, 'visible'), lt(guestbookMessages.id, query.beforeId)),
    )
    .orderBy(desc(guestbookMessages.id))
    .limit(query.limit)

  const currentUserId = auth?.user.id ?? null
  return json({
    items: rows.map((row) => ({
      id: row.id,
      body: row.body,
      author: row.displayName || row.username,
      mine: currentUserId !== null && row.userId === currentUserId,
      createdAt: row.createdAt.toISOString(),
    })),
  })
})

/**
 * 发布留言：登录 + 同源 + JSON。
 * 顺序：requireUser → 限流 → assertSameOrigin → parseJsonBody（与现有写接口一致）。
 */
export const POST = withRoute(async (request: NextRequest) => {
  const { user } = await requireUser()
  const ip = getClientIp(request)
  const userLimit = await consumeRateLimit(`guestbook:user:${user.id}`, LIMITS.guestbookUser)
  if (!userLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many guestbook posts', { retryAfter: userLimit.retryAfter })
  }
  const ipLimit = await consumeRateLimit(`guestbook:ip:${ip}`, LIMITS.guestbookIp)
  if (!ipLimit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many guestbook posts', { retryAfter: ipLimit.retryAfter })
  }
  assertSameOrigin(request)
  const data = await parseJsonBody(request, guestbookMessageSchema)

  const moderation = classifyGuestbookBody(data.body)
  const newAccount = Date.now() - user.createdAt.getTime() < NEW_ACCOUNT_COOLDOWN_MS
  const pending = moderation.pending || newAccount
  const status = pending ? 'pending' : 'visible'

  const db = await getDb()
  const inserted = await db
    .insert(guestbookMessages)
    .values({ userId: user.id, body: data.body, status })
    .returning({
      id: guestbookMessages.id,
      body: guestbookMessages.body,
      status: guestbookMessages.status,
      createdAt: guestbookMessages.createdAt,
    })
  const message = inserted[0]
  if (!message) throw new AppError('INTERNAL', 500, 'Failed to create message')

  return json(
    {
      message: {
        id: message.id,
        body: message.body,
        author: user.displayName || user.username,
        mine: true,
        status: message.status,
        createdAt: message.createdAt.toISOString(),
      },
      pending,
    },
    { status: 201 },
  )
})