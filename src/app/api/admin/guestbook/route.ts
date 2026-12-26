import type { NextRequest } from 'next/server'
import { and, desc, eq, ilike, lt, or, sql, type SQL } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { guestbookMessages, users } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { adminGuestbookQuerySchema, parseSearchParams } from '@/lib/validation'

export const runtime = 'nodejs'

/** 转义 ILIKE 通配符，保证搜索词里的 \、%、_ 都按普通字符匹配。 */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

/**
 * 管理端留言列表：任何状态都能看，含 user_id 与真实 username（仅管理员）。
 * 支持 status 筛选、q 搜索（正文/用户名/显示名，忽略大小写）、beforeId 游标分页；
 * counts 只按当前 q 统计（不按 status），用于 tab 数量。
 */
export const GET = withRoute(async (request: NextRequest) => {
  const { user } = await requireUser()
  if (user.role !== 'admin') throw new AppError('FORBIDDEN', 403, 'Administrator access required')

  const query = parseSearchParams(request.nextUrl.searchParams, adminGuestbookQuerySchema)
  const db = await getDb()

  const conditions: SQL[] = []
  if (query.status !== 'all') conditions.push(eq(guestbookMessages.status, query.status))
  if (query.beforeId !== undefined) conditions.push(lt(guestbookMessages.id, query.beforeId))

  let searchCondition: SQL | undefined
  if (query.q) {
    // 参数绑定交给 Drizzle；PostgreSQL LIKE/ILIKE 默认转义符是反斜杠，先转义 q 里的 \ % _。
    const pattern = `%${escapeLikePattern(query.q)}%`
    searchCondition = or(
      ilike(guestbookMessages.body, pattern),
      ilike(users.username, pattern),
      ilike(users.displayName, pattern),
    )
  }

  const filters = searchCondition ? [...conditions, searchCondition] : conditions
  const where = filters.length > 0 ? and(...filters) : undefined

  // 列表查询与计数查询顺序执行（PGlite/单连接环境下不并发打同一连接）。
  const rows = await db
    .select({
      id: guestbookMessages.id,
      body: guestbookMessages.body,
      status: guestbookMessages.status,
      createdAt: guestbookMessages.createdAt,
      userId: guestbookMessages.userId,
      displayName: users.displayName,
      username: users.username,
    })
    .from(guestbookMessages)
    .innerJoin(users, eq(guestbookMessages.userId, users.id))
    .where(where)
    .orderBy(desc(guestbookMessages.id))
    .limit(query.limit + 1)
  // 计数不受 status/beforeId 影响，只看当前搜索词 q。
  const grouped = await db
    .select({ status: guestbookMessages.status, count: sql<number>`count(*)::int` })
    .from(guestbookMessages)
    .innerJoin(users, eq(guestbookMessages.userId, users.id))
    .where(searchCondition)
    .groupBy(guestbookMessages.status)

  const hasMore = rows.length > query.limit
  const page = hasMore ? rows.slice(0, query.limit) : rows
  const counts = { all: 0, visible: 0, pending: 0, hidden: 0 }
  for (const row of grouped) {
    const count = Number(row.count) || 0
    counts.all += count
    if (row.status === 'visible') counts.visible += count
    else if (row.status === 'pending') counts.pending += count
    else if (row.status === 'hidden') counts.hidden += count
  }
  const last = page[page.length - 1]

  return json({
    items: page.map((row) => ({
      id: row.id,
      body: row.body,
      author: row.displayName || row.username,
      username: row.username,
      userId: row.userId,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    })),
    hasMore,
    nextBeforeId: hasMore && last ? last.id : null,
    counts,
  })
})
