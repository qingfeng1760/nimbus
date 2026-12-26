import type { NextRequest } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getDb } from '@/lib/db'
import { favorites } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { assertSameOrigin, favoriteAddSchema, parseJsonBody } from '@/lib/validation'
import { isKnownSlug } from '@/lib/content'

export const runtime = 'nodejs'

export const POST = withRoute(async (request: NextRequest) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const data = await parseJsonBody(request, favoriteAddSchema)

  if (!isKnownSlug(data.slug)) {
    throw new AppError('NOT_FOUND', 404, 'Showcase item not found')
  }

  const db = await getDb()
  // 主键 (user_id, item_slug) 天然幂等；重复收藏不报错
  const existing = await db
    .select({ itemSlug: favorites.itemSlug })
    .from(favorites)
    .where(and(eq(favorites.userId, user.id), eq(favorites.itemSlug, data.slug)))
    .limit(1)
  if (existing.length > 0) {
    return json({ favorited: true, slug: data.slug, created: false }, { status: 200 })
  }
  const inserted = await db
    .insert(favorites)
    .values({ userId: user.id, itemSlug: data.slug })
    .onConflictDoNothing({ target: [favorites.userId, favorites.itemSlug] })
    .returning({ itemSlug: favorites.itemSlug })
  const status = inserted.length > 0 ? 201 : 200
  return json({ favorited: true, slug: data.slug, created: inserted.length > 0 }, { status })
})
