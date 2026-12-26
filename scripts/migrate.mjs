#!/usr/bin/env node
/**
 * 生产迁移执行器（只依赖 postgres 驱动，随 standalone 产物发布）。
 * 按文件名顺序应用 drizzle/*.sql，未应用的才执行，并写入 _migrations。
 * 不要在服务器上跑 drizzle-kit；迁移只增不删。
 */
import fs from 'node:fs'
import path from 'node:path'
import postgres from 'postgres'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL is required')
  process.exit(1)
}
const migrationsDir = process.env.MIGRATIONS_DIR || path.resolve(process.cwd(), 'drizzle')
const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} })

async function main() {
  await sql.unsafe(
    'create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())',
  )
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
  const appliedRows = await sql.unsafe('select name from _migrations')
  const applied = new Set(appliedRows.map((row) => row.name))
  let count = 0
  for (const file of files) {
    if (applied.has(file)) continue
    const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    const statements = content
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean)
    await sql.begin(async (tx) => {
      for (const statement of statements) {
        await tx.unsafe(statement)
      }
      await tx.unsafe('insert into _migrations (name) values ($1)', [file])
    })
    console.log(`✓ applied ${file}`)
    count += 1
  }
  console.log(count > 0 ? `✓ ${count} migration(s) applied` : '✓ database is up to date')
}

main()
  .catch((error) => {
    console.error('migration failed:', error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await sql.end({ timeout: 5 })
  })
