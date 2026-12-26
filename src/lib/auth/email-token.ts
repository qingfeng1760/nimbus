import { createHash, randomBytes } from 'node:crypto'

/** 邮箱验证链接的有效期：24 小时。 */
export const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
/** 找回密码链接的有效期：30 分钟（比验证更短，链接可直接改密）。 */
export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000

/** 库里只存哈希，明文 token 只出现在邮件链接里。 */
export function hashEmailToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newEmailToken(): { token: string; tokenHash: string; expiresAt: Date } {
  return newToken(EMAIL_TOKEN_TTL_MS)
}

export function newPasswordResetToken(): { token: string; tokenHash: string; expiresAt: Date } {
  return newToken(PASSWORD_RESET_TTL_MS)
}

function newToken(ttlMs: number): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(32).toString('base64url')
  return {
    token,
    tokenHash: hashEmailToken(token),
    expiresAt: new Date(Date.now() + ttlMs),
  }
}
