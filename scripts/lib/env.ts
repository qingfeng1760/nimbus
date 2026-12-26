import { config } from 'dotenv'

/** 本地脚本加载 .env.local / .env；已存在的进程环境变量优先（dotenv 默认不覆盖）。 */
config({ path: '.env.local' })
config()
