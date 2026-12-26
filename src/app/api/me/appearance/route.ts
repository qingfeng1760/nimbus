import type { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { getDb } from '@/lib/db'
import { userPreferences } from '@/lib/db/schema'
import { requireUser } from '@/lib/auth/guard'
import { appearanceSchema, assertSameOrigin, parseJsonBody } from '@/lib/validation'

export const runtime = 'nodejs'

/** 与 user_preferences 列的默认值一致（方案 3.9.1）。 */
const DEFAULT_THEME = 'system'
const DEFAULT_ACCENT = '#2563EB'

export const GET = withRoute(async () => {
  const { user } = await requireUser()
  const db = await getDb()
  const rows = await db
    .select({ theme: userPreferences.theme, accent: userPreferences.accent })
    .from(userPreferences)
    .where(eq(userPreferences.userId, user.id))
    .limit(1)
  const preference = rows[0]
  // 无记录只返回默认值，不建行（读接口无副作用）
  return json({
    theme: preference?.theme ?? DEFAULT_THEME,
    accent: preference?.accent ?? DEFAULT_ACCENT,
  })
})

/** PUT：upsert，颜色统一存大写 #RRGGBB。 */
export const PUT = withRoute(async (request: NextRequest) => {
  const { user } = await requireUser()
  assertSameOrigin(request)
  const data = await parseJsonBody(request, appearanceSchema)

  const db = await getDb()
  const now = new Date()
  const saved = await db
    .insert(userPreferences)
    .values({ userId: user.id, theme: data.theme, accent: data.accent, updatedAt: now })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: { theme: data.theme, accent: data.accent, updatedAt: now },
    })
    .returning({ theme: userPreferences.theme, accent: userPreferences.accent })

  const preference = saved[0]
  return json({ theme: preference?.theme ?? data.theme, accent: preference?.accent ?? data.accent })
})