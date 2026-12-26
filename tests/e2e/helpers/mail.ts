import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** e2e 服务端用 MAIL_CAPTURE_DIR 把信件写成 JSON，这里读回验证链接。 */
const MAIL_DIR = process.env.MAIL_CAPTURE_DIR ?? '.data/e2e-mail'

export async function waitForVerificationPath(to: string, timeoutMs = 15_000): Promise<{ path: string }> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const files = (await readdir(MAIL_DIR).catch(() => []))
      .filter((file) => file.endsWith('.json'))
      .sort()
      .reverse()
    for (const file of files) {
      const mail = JSON.parse(await readFile(join(MAIL_DIR, file), 'utf8')) as { to?: string; text?: string }
      if (mail.to !== to) continue
      const link = mail.text?.match(/https?:\/\/\S+?\/verify\?token=[A-Za-z0-9_-]+/)?.[0]
      if (!link) continue
      const url = new URL(link)
      return { path: `${url.pathname}${url.search}` }
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`验证邮件未出现：${to}（MAIL_CAPTURE_DIR=${MAIL_DIR}）`)
}
