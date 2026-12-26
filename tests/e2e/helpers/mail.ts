import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** e2e 服务端用 MAIL_CAPTURE_DIR 把信件写成 JSON，这里读回验证链接。 */
const MAIL_DIR = process.env.MAIL_CAPTURE_DIR ?? '.data/e2e-mail'

async function waitForLink(
  to: string,
  kind: 'verify' | 'reset-password' | 'verify-email',
  timeoutMs: number,
): Promise<{ path: string }> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const files = (await readdir(MAIL_DIR).catch(() => []))
      .filter((file) => file.endsWith('.json'))
      .sort()
      .reverse()
    for (const file of files) {
      const mail = JSON.parse(await readFile(join(MAIL_DIR, file), 'utf8')) as { to?: string; text?: string }
      if (mail.to !== to) continue
      const link = mail.text?.match(new RegExp(`https?://\\S+?/${kind}\\?token=[A-Za-z0-9_-]+`))?.[0]
      if (!link) continue
      const url = new URL(link)
      return { path: `${url.pathname}${url.search}` }
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`邮件链接未出现：${to}（MAIL_CAPTURE_DIR=${MAIL_DIR}）`)
}

export function waitForVerificationPath(to: string, timeoutMs = 15_000): Promise<{ path: string }> {
  return waitForLink(to, 'verify', timeoutMs)
}

export function waitForResetPath(to: string, timeoutMs = 15_000): Promise<{ path: string }> {
  return waitForLink(to, 'reset-password', timeoutMs)
}

/** 修改绑定邮箱的确认链接（/verify-email?token=…）。 */
export function waitForConfirmEmailPath(to: string, timeoutMs = 15_000): Promise<{ path: string }> {
  return waitForLink(to, 'verify-email', timeoutMs)
}
