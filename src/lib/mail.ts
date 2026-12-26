import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { AppError } from './errors'

export type MailMessage = {
  to: string
  subject: string
  text: string
  html?: string
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const SEND_TIMEOUT_MS = 10_000

/** 日志里只出现 a***@example.com，不写完整地址。 */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!local || !domain) return '***'
  return `${local.slice(0, 1)}***@${domain}`
}

/**
 * 发信。三档行为，按环境自动选：
 * 1. `MAIL_CAPTURE_DIR`：只把信件写成 JSON 文件（本地/接口测试用，不发真信）。
 * 2. 没有 `MAIL_API_KEY`：开发环境把正文打到控制台；生产环境直接报错，不发假信。
 * 3. 有 key：POST Resend API，失败抛 UPSTREAM_ERROR（不把响应体写进日志，里面可能含 token）。
 */
export async function sendMail(message: MailMessage): Promise<void> {
  const captureDir = process.env.MAIL_CAPTURE_DIR
  if (captureDir) {
    await mkdir(captureDir, { recursive: true })
    const name = `${Date.now()}-${randomBytes(4).toString('hex')}.json`
    await writeFile(join(captureDir, name), JSON.stringify({ ...message, at: new Date().toISOString() }), 'utf8')
    return
  }

  const apiKey = process.env.MAIL_API_KEY
  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError('MAIL_NOT_CONFIGURED', 503, 'Mail service is not configured')
    }
    console.info(`[mail:dev] ${message.subject} → ${maskEmail(message.to)}\n${message.text}`)
    return
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS)
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.MAIL_FROM ?? 'Nimbus <no-reply@nimbus.icu>',
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(process.env.MAIL_REPLY_TO ? { reply_to: process.env.MAIL_REPLY_TO } : {}),
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      // 只记状态码：响应体可能回显收件人与正文
      console.error(`[mail] resend failed: ${response.status}`)
      throw new AppError('UPSTREAM_ERROR', 502, 'Mail delivery failed')
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    console.error('[mail] resend request error')
    throw new AppError('UPSTREAM_ERROR', 502, 'Mail delivery failed')
  } finally {
    clearTimeout(timer)
  }
}
