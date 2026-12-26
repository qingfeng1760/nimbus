import { beforeEach, describe, expect, it } from 'vitest'
import { createLimiter, createMemoryStore, type LimitRule } from '@/lib/rate-limit'

const rules: LimitRule[] = [
  { limit: 3, windowMs: 60_000 },
  { limit: 5, windowMs: 3_600_000 },
]

/**
 * 决策逻辑单测用内存 store（与数据库实现同一套滑动窗口语义）；
 * 真实数据库路径由 tests/api.mjs 的限流用例覆盖。
 */
let consume: ReturnType<typeof createLimiter>

describe('consumeRateLimit（滑动窗口语义）', () => {
  beforeEach(() => {
    consume = createLimiter(createMemoryStore())
  })

  it('前 3 次通过，第 4 次被拒并给出 retryAfter 秒数', async () => {
    const t0 = 1_000_000
    expect((await consume('login:ip:1.1.1.1', rules, t0)).allowed).toBe(true)
    expect((await consume('login:ip:1.1.1.1', rules, t0 + 1000)).allowed).toBe(true)
    expect((await consume('login:ip:1.1.1.1', rules, t0 + 2000)).allowed).toBe(true)
    const blocked = await consume('login:ip:1.1.1.1', rules, t0 + 10_000)
    expect(blocked.allowed).toBe(false)
    if (!blocked.allowed) expect(blocked.retryAfter).toBe(50) // 60s 窗口，最老一次在 t0
  })

  it('窗口滑动后可再次通过', async () => {
    const t0 = 2_000_000
    for (let i = 0; i < 3; i += 1) await consume('k', rules, t0 + i)
    expect((await consume('k', rules, t0 + 30_000)).allowed).toBe(false)
    expect((await consume('k', rules, t0 + 60_001)).allowed).toBe(true)
  })

  it('不同 key 互不影响', async () => {
    const t0 = 3_000_000
    for (let i = 0; i < 3; i += 1) await consume('a', rules, t0)
    expect((await consume('b', rules, t0)).allowed).toBe(true)
  })

  it('更长的第二条规则会兜底限住更多请求', async () => {
    const t0 = 4_000_000
    const oneMinuteOnly: LimitRule[] = [{ limit: 100, windowMs: 60_000 }, { limit: 2, windowMs: 3600_000 }]
    expect((await consume('c', oneMinuteOnly, t0)).allowed).toBe(true)
    expect((await consume('c', oneMinuteOnly, t0 + 70_000)).allowed).toBe(true)
    const blocked = await consume('c', oneMinuteOnly, t0 + 120_000)
    expect(blocked.allowed).toBe(false)
  })

  it('被拒的请求不计数：放开后额度不会被失败尝试吃掉', async () => {
    const t0 = 5_000_000
    const only: LimitRule[] = [{ limit: 2, windowMs: 60_000 }]
    expect((await consume('d', only, t0)).allowed).toBe(true)
    expect((await consume('d', only, t0 + 1)).allowed).toBe(true)
    expect((await consume('d', only, t0 + 2)).allowed).toBe(false)
    expect((await consume('d', only, t0 + 3)).allowed).toBe(false)
    // 窗口滑过后仍然只有 2 次有效命中，第一次即通过
    expect((await consume('d', only, t0 + 60_002)).allowed).toBe(true)
  })
})