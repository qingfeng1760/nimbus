import { config } from 'dotenv'
config({ path: '.env.local' })
config()
import { seedDatabase, QA_PASSWORD } from './lib/seed-data'
import { closeDb } from '../src/lib/db'

async function main() {
  await seedDatabase()
  console.log('✓ 测试账号已就绪：qa_alice / qa_bob / qa_locked')
  if (process.env.NODE_ENV !== 'production') console.log(`  默认密码：${QA_PASSWORD}`)
  await closeDb()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
