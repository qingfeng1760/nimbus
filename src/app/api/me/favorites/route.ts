import { desc, eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { getDb } from '@/lib/db'
import { favorites } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { getAllShowcases } from '@/lib/content'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withRoute(async () => {
  const { user } = await requireUser()
  const db = await getDb()
  const rows = await db
    .select({ itemSlug: favorites.itemSlug, createdAt: favorites.createdAt })
    .from(favorites)
    .where(eq(favorites.userId, user.id))
    .orderBy(desc(favorites.createdAt))
    .limit(60)

  const bySlug = new Map(getAllShowcases().map((item) => [item.slug, item]))
  // 与当前内容清单求交集：已下线作品自动忽略
  const items = rows.flatMap((row) => {
    const item = bySlug.get(row.itemSlug)
    if (!item) return []
    return [
      {
        slug: item.slug,
        title: item.title,
        summary: item.summary,
        cover: item.cover,
        blur: item.blur,
        targetUrl: item.targetUrl,
        tags: item.tags,
        createdAt: row.createdAt.toISOString(),
      },
    ]
  })
  return json({ items })
})
