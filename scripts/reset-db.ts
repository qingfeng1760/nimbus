/**
 * 重置测试/开发数据库：truncate 全部业务表并重新 seed。
 * 禁止对生产库执行：仅当 PGLITE_DIR 已设置，或 DATABASE_URL 的库名以 _test / _dev 结尾。
 */
import { config } from 'dotenv'
config({ path: '.env.local' })
config()
import { sql } from 'drizzle-orm'
import { closeDb, getDb } from '../src/lib/db'
import { seedDatabase } from './lib/seed-data'
import { applyPgliteMigrations, openLocalClient } from './lib/pglite-local'

function guardOrExit(): void {
  if (process.env.PGLITE_DIR) return
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('✗ 需要 PGLITE_DIR 或 DATABASE_URL')
    process.exit(1)
  }
  let dbName = ''
  try {
    dbName = new URL(url).pathname.replace(/^\//, '')
  } catch {
    console.error('✗ DATABASE_URL 格式不合法')
    process.exit(1)
  }
  if (!/(_test|_dev)$/i.test(dbName)) {
    console.error(`✗ 拒绝对非测试库执行 reset（当前库：${dbName}）。库名需以 _test 或 _dev 结尾。`)
    process.exit(1)
  }
}

async function main() {
  guardOrExit()
  const pgliteDir = process.env.PGLITE_DIR
  if (pgliteDir) {
    const client = await openLocalClient(pgliteDir)
    await applyPgliteMigrations(client)
    await client.close()
  }
  const db = await getDb()
  await db.execute(sql`truncate table audit_logs, favorites, sessions, users restart identity cascade`)
  await seedDatabase()
  await closeDb()
  console.log('✓ 数据库已重置并重新 seed（qa_alice / qa_bob / qa_locked）')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
