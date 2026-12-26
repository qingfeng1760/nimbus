import { describe, expect, it } from 'vitest'
import { EMAIL_TOKEN_TTL_MS, hashEmailToken, newEmailToken } from '@/lib/auth/email-token'

describe('email token', () => {
  it('token 是 32 字节 base64url，哈希固定且与明文不同', () => {
    const { token, tokenHash } = newEmailToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/)
    expect(tokenHash).not.toBe(token)
    expect(hashEmailToken(token)).toBe(tokenHash)
    expect(hashEmailToken(token)).toHaveLength(64)
  })

  it('两次生成的 token 不同（随机）', () => {
    const a = newEmailToken()
    const b = newEmailToken()
    expect(a.token).not.toBe(b.token)
    expect(a.tokenHash).not.toBe(b.tokenHash)
  })

  it('有效期约 24 小时', () => {
    const before = Date.now()
    const { expiresAt } = newEmailToken()
    const delta = expiresAt.getTime() - before
    expect(delta).toBeGreaterThanOrEqual(EMAIL_TOKEN_TTL_MS - 1000)
    expect(delta).toBeLessThanOrEqual(EMAIL_TOKEN_TTL_MS + 1000)
  })
})
