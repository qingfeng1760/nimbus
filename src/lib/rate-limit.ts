/**
 * 进程内滑动窗口限流（不引 Redis）。
 * 注意：多 worker（2 个）时实际上限约为配置值的 2 倍，此偏差记录在技术设计文档中。
 */

export type LimitRule = { limit: number; windowMs: number }

type Bucket = { hits: number[] }
const store = new Map<string, Bucket>()
let lastSweep = 0

function bucketFor(key: string, now: number, windowMs: number): Bucket {
  const bucket = store.get(key) ?? { hits: [] }
  const cutoff = now - windowMs
  if (bucket.hits.length && bucket.hits[0] <= cutoff) {
    bucket.hits = bucket.hits.filter((t) => t > cutoff)
  }
  store.set(key, bucket)
  if (now - lastSweep > 5 * 60_000) sweep(now)
  return bucket
}

function sweep(now: number) {
  lastSweep = now
  for (const [key, bucket] of store) {
    if (!bucket.hits.length || bucket.hits[bucket.hits.length - 1] < now - 24 * 3600_000) {
      store.delete(key)
    }
  }
}

export type LimitResult = { allowed: true } | { allowed: false; retryAfter: number }

/**
 * 同时检查多条规则；全部通过才把这次请求记入所有窗口。
 * keyPrefix 例子：`login:ip:127.0.0.1`、`register:ip:...`。
 */
export function consumeRateLimit(keyPrefix: string, rules: LimitRule[], now: number = Date.now()): LimitResult {
  let retryAfterMs = 0
  for (const rule of rules) {
    const key = `${keyPrefix}:${rule.limit}/${rule.windowMs}`
    const bucket = bucketFor(key, now, rule.windowMs)
    if (bucket.hits.length >= rule.limit) {
      const oldest = bucket.hits[bucket.hits.length - rule.limit] ?? bucket.hits[0]
      retryAfterMs = Math.max(retryAfterMs, oldest + rule.windowMs - now)
    }
  }
  if (retryAfterMs > 0) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil(retryAfterMs / 1000)) }
  }
  for (const rule of rules) {
    const key = `${keyPrefix}:${rule.limit}/${rule.windowMs}`
    bucketFor(key, now, rule.windowMs).hits.push(now)
  }
  return { allowed: true }
}

export const LIMITS = {
  loginIp: [{ limit: 20, windowMs: 60_000 }, { limit: 100, windowMs: 3600_000 }],
  registerIp: [{ limit: 3, windowMs: 3600_000 }, { limit: 5, windowMs: 24 * 3600_000 }],
  /** 同一邮箱的注册/重发：防止拿别人邮箱刷信 */
  registerEmail: [{ limit: 3, windowMs: 3600_000 }, { limit: 6, windowMs: 24 * 3600_000 }],
  /** 验证/重发的 IP 维度 */
  verifyIp: [{ limit: 10, windowMs: 60_000 }, { limit: 60, windowMs: 3600_000 }],
  resendIp: [{ limit: 5, windowMs: 3600_000 }, { limit: 10, windowMs: 24 * 3600_000 }],
  /** 找回密码：IP 与目标邮箱双维度 */
  forgotIp: [{ limit: 5, windowMs: 3600_000 }, { limit: 10, windowMs: 24 * 3600_000 }],
  forgotEmail: [{ limit: 3, windowMs: 3600_000 }, { limit: 6, windowMs: 24 * 3600_000 }],
  resetIp: [{ limit: 10, windowMs: 60_000 }, { limit: 60, windowMs: 3600_000 }],
  /** 雾岛留言：同一用户 10s 1 条、60s 3 条、1h 20 条。 */
  guestbookUser: [
    { limit: 1, windowMs: 10_000 },
    { limit: 3, windowMs: 60_000 },
    { limit: 20, windowMs: 3600_000 },
  ],
  /** 雾岛留言：同一 IP 60s 最多 10 条（防批量小号）。 */
  guestbookIp: [{ limit: 10, windowMs: 60_000 }],
  /** Tide / Mint 写操作：自动保存场景，240 次/分钟/用户。 */
  userWrite: [{ limit: 240, windowMs: 60_000 }],
  /** 天气：30 次/分钟/IP。 */
  weatherIp: [{ limit: 30, windowMs: 60_000 }],
} satisfies Record<string, LimitRule[]>

/** 仅测试使用。 */
export function resetRateLimits(): void {
  store.clear()
  lastSweep = 0
}
