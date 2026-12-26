import { beforeEach, describe, expect, it } from 'vitest'
import { consumeRateLimit, resetRateLimits, type LimitRule } from '@/lib/rate-limit'

const rules: LimitRule[] = [
  { limit: 3, windowMs: 60_000 },
  { limit: 5, windowMs: 3_600_000 },
]

describe('consumeRateLimit', () => {
  beforeEach(() => resetRateLimits())

  it('前 3 次通过，第 4 次被拒并给出 retryAfter 秒数', () => {
    const t0 = 1_000_000
    expect(consumeRateLimit('login:ip:1.1.1.1', rules, t0).allowed).toBe(true)
    expect(consumeRateLimit('login:ip:1.1.1.1', rules, t0 + 1000).allowed).toBe(true)
    expect(consumeRateLimit('login:ip:1.1.1.1', rules, t0 + 2000).allowed).toBe(true)
    const blocked = consumeRateLimit('login:ip:1.1.1.1', rules, t0 + 10_000)
    expect(blocked.allowed).toBe(false)
    if (!blocked.allowed) expect(blocked.retryAfter).toBe(50) // 60s 窗口，最老一次在 t0
  })

  it('窗口滑动后可再次通过', () => {
    const t0 = 2_000_000
    for (let i = 0; i < 3; i += 1) consumeRateLimit('k', rules, t0 + i)
    expect(consumeRateLimit('k', rules, t0 + 30_000).allowed).toBe(false)
    expect(consumeRateLimit('k', rules, t0 + 60_001).allowed).toBe(true)
  })

  it('不同 key 互不影响', () => {
    const t0 = 3_000_000
    for (let i = 0; i < 3; i += 1) consumeRateLimit('a', rules, t0)
    expect(consumeRateLimit('b', rules, t0).allowed).toBe(true)
  })

  it('更长的第二条规则会兜底限住更多请求', () => {
    const t0 = 4_000_000
    const oneMinuteOnly: LimitRule[] = [{ limit: 100, windowMs: 60_000 }, { limit: 2, windowMs: 3600_000 }]
    expect(consumeRateLimit('c', oneMinuteOnly, t0).allowed).toBe(true)
    expect(consumeRateLimit('c', oneMinuteOnly, t0 + 70_000).allowed).toBe(true)
    const blocked = consumeRateLimit('c', oneMinuteOnly, t0 + 120_000)
    expect(blocked.allowed).toBe(false)
  })
})
