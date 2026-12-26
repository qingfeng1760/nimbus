import { desc, eq } from 'drizzle-orm'
import { getDb } from '@/lib/db'
import { favorites } from '@/lib/db/schema'
import { getAllShowcases } from '@/lib/content'
import type { ShowcaseCardItem } from '@/types/showcase'

/** 当前用户收藏（与内容清单求交集、按收藏时间倒序）。离线 slug 自动忽略。 */
export async function getUserFavoriteCards(userId: number): Promise<ShowcaseCardItem[]> {
  const db = await getDb()
  const rows = await db
    .select({ slug: favorites.itemSlug })
    .from(favorites)
    .where(eq(favorites.userId, userId))
    .orderBy(desc(favorites.createdAt))
    .limit(60)
  const bySlug = new Map(getAllShowcases().map((item) => [item.slug, item]))
  return rows.flatMap((row) => {
    const item = bySlug.get(row.slug)
    return item ? [item] : []
  })
}
