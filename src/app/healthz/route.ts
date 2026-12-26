import { sql } from 'drizzle-orm'
import { withRoute, json } from '@/lib/http'
import { getDb } from '@/lib/db'
import { logError } from '@/lib/logger'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const APP_VERSION = process.env.APP_VERSION ?? '0.1.0'

export const GET = withRoute(async () => {
  try {
    const db = await getDb()
    await db.execute(sql`select 1`)
    return json(
      { status: 'ok', db: 'ok', uptime: Math.round(process.uptime()), version: APP_VERSION },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    logError({
      event: 'healthz_failed',
      message: error instanceof Error ? error.message : 'unknown error',
    })
    return json(
      { status: 'error', db: 'error', uptime: Math.round(process.uptime()), version: APP_VERSION },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
})
