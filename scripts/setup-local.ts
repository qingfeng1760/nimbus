/**
 * 本机开发/测试数据库初始化：在 PGLITE_DIR 上应用 drizzle/*.sql。
 * 真实 PostgreSQL 环境请用 pnpm db:migrate（drizzle-kit）或 pnpm db:migrate:prod。
 */
import './lib/env'
import { applyPgliteMigrations, openLocalClient, requirePgliteDir } from './lib/pglite-local'

async function main() {
  const dir = requirePgliteDir()
  const client = await openLocalClient(dir)
  const applied = await applyPgliteMigrations(client)
  await client.close()
  console.log(applied.length > 0 ? `✓ 已应用迁移：${applied.join(', ')}` : '✓ 数据库已是最新（无待应用迁移）')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
