import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

export const MIGRATIONS_DIR = 'drizzle'

export async function openLocalClient(dir: string): Promise<PGlite> {
  fs.mkdirSync(dir, { recursive: true })
  const client = new PGlite(dir)
  await client.waitReady
  return client
}

/** 仅用于本机/测试的 PGlite：按文件名顺序应用 drizzle/*.sql，并记入 _migrations。 */
export async function applyPgliteMigrations(client: PGlite): Promise<string[]> {
  await client.exec(
    `create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())`,
  )
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort()
  const result = await client.query<{ name: string }>('select name from _migrations')
  const applied = new Set(result.rows.map((row) => row.name))
  const newlyApplied: string[] = []
  for (const file of files) {
    if (applied.has(file)) continue
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
    await client.exec('begin')
    try {
      await client.exec(sqlText)
      await client.query('insert into _migrations (name) values ($1)', [file])
      await client.exec('commit')
    } catch (error) {
      await client.exec('rollback')
      throw error
    }
    newlyApplied.push(file)
  }
  return newlyApplied
}

export function requirePgliteDir(): string {
  const dir = process.env.PGLITE_DIR
  if (!dir) {
    console.error('PGLITE_DIR 未设置。生产/真实 PostgreSQL 请使用 pnpm db:migrate 或 pnpm db:migrate:prod。')
    process.exit(1)
  }
  return dir
}
