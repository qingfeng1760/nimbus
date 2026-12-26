import type { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { withRoute, noContent } from '@/lib/http'
import { getDb } from '@/lib/db'
import { favorites } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, favoriteSlugSchema } from '@/lib/validation'
import { isKnownSlug } from '@/lib/content'

export const runtime = 'nodejs'

type Context = { params: Promise<{ slug: string }> }

export const DELETE = withRoute<Context>(async (request: NextRequest, context: Context) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const { slug } = await context.params
  // 不存在 / 不合规的 slug 也返回 204（幂等），但不会写入任何数据
  if (favoriteSlugSchema.safeParse(slug).success && isKnownSlug(slug)) {
    const db = await getDb()
    await db
      .delete(favorites)
      .where(and(eq(favorites.userId, user.id), eq(favorites.itemSlug, slug)))
  }
  return noContent()
})
