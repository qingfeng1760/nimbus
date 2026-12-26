import { mkdirSync } from 'node:fs'
import postgres from 'postgres'
import { drizzle as drizzlePg, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { schema } from './schema'

export type Database = PostgresJsDatabase<typeof schema>

type Holder = { db?: Promise<Database>; close?: () => Promise<void> }
const globalForDb = globalThis as typeof globalThis & { __nimbusDbHolder?: Holder }
const holder: Holder = (globalForDb.__nimbusDbHolder ??= {})

async function connect(): Promise<Database> {
  const pgliteDir = process.env.PGLITE_DIR
  if (pgliteDir) {
    // 本机/测试回退：真实 PostgreSQL 内核编译成的 WASM 单用户实例（见 README 的环境说明）。
    const { PGlite } = await import('@electric-sql/pglite')
    const { drizzle } = await import('drizzle-orm/pglite')
    mkdirSync(pgliteDir, { recursive: true })
    const client = new PGlite(pgliteDir)
    await client.waitReady
    holder.close = async () => {
      await client.close()
    }
    return drizzle(client, { schema }) as unknown as Database
  }

  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL or PGLITE_DIR is required')
  const sql = postgres(url, {
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  })
  holder.close = async () => {
    await sql.end({ timeout: 5 })
  }
  return drizzlePg(sql, { schema })
}

/** 懒加载单例。PGlite 与 postgres-js 的 Drizzle 查询 API 相同，统一按 PG 类型对外。 */
export function getDb(): Promise<Database> {
  if (!holder.db) {
    holder.db = connect().catch((err) => {
      holder.db = undefined
      holder.close = undefined
      throw err
    })
  }
  return holder.db
}

/** 供脚本进程优雅退出使用（Next 运行时不需要调用）。 */
export async function closeDb(): Promise<void> {
  const close = holder.close
  holder.db = undefined
  holder.close = undefined
  if (close) await close()
}
