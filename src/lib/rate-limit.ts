/**
 * 跨进程共享的滑动窗口限流（Postgres 表 rate_limit_hits）。
 *
 * 为什么不用进程内计数：Next 以 2 个 worker 运行时，进程内实现的实际额度约为配置的 2 倍，
 * 且重启即清零（验收时出现过注册额度被重启“重置”的情况）。
 *
 * 语义与旧实现一致：一次请求同时检查多条规则，**全部通过才记一次命中**；
 * 被拒的请求不计数，避免刷失败把同一 IP 上的正常用户一起锁死。
 * 每个命中一行（key + 时间戳），清理任务删除 24 小时前的行。
 */

import { and, eq, gt, sql } from 'drizzle-orm'
import { getDb } from './db'
import { rateLimitHits } from './db/schema'

export type LimitRule = { limit: number; windowMs: number }

export type LimitResult = { allowed: true } | { allowed: false; retryAfter: number }

type Entry = { key: string; limit: number; windowMs: number }

type StoreResult = { allowed: true } | { allowed: false; retryAfterMs: number }

/** 存储层：在一个事务里完成“统计 + 记命中”，避免并发下超额放行。 */
export interface RateLimitStore {
  consume(entries: Entry[], now: number): Promise<StoreResult>
}

const ROLLBACK = Symbol('rate-limit-rollback')

const dbStore: RateLimitStore = {
  async consume(entries, now) {
    const db = await getDb()
    let retryAfterMs = 0
    try {
      await db.transaction(async (tx) => {
        for (const entry of entries) {
          const since = new Date(now - entry.windowMs)
          const rows = await tx
            .select({
              n: sql<number>`count(*)::int`,
              oldest: sql<string | null>`min(${rateLimitHits.ts})`,
            })
            .from(rateLimitHits)
            .where(and(eq(rateLimitHits.key, entry.key), gt(rateLimitHits.ts, since)))
          const hits = Number(rows[0]?.n ?? 0)
          if (hits >= entry.limit) {
            const oldestRaw = rows[0]?.oldest
            const oldest = oldestRaw ? new Date(oldestRaw).getTime() : now
            retryAfterMs = Math.max(retryAfterMs, oldest + entry.windowMs - now)
            throw ROLLBACK
          }
        }
        // 全部规则通过才一起记账
        await tx
          .insert(rateLimitHits)
          .values(entries.map((entry) => ({ key: entry.key, ts: new Date(now) })))
      })
    } catch (error) {
      if (error !== ROLLBACK) throw error
    }
    return retryAfterMs > 0 ? { allowed: false, retryAfterMs } : { allowed: true }
  },
}

/** 供单测使用：与数据库实现同一套滑动窗口语义，但不依赖数据库。 */
export function createMemoryStore(): RateLimitStore {
  const hits = new Map<string, number[]>()
  return {
    async consume(entries, now) {
      let retryAfterMs = 0
      for (const entry of entries) {
        const cutoff = now - entry.windowMs
        const list = (hits.get(entry.key) ?? []).filter((t) => t > cutoff)
        hits.set(entry.key, list)
        if (list.length >= entry.limit) {
          const oldest = list[Math.max(0, list.length - entry.limit)] ?? now
          retryAfterMs = Math.max(retryAfterMs, oldest + entry.windowMs - now)
        }
      }
      if (retryAfterMs > 0) return { allowed: false, retryAfterMs }
      for (const entry of entries) {
        const list = hits.get(entry.key) ?? []
        list.push(now)
        hits.set(entry.key, list)
      }
      return { allowed: true }
    },
  }
}

export function createLimiter(store: RateLimitStore) {
  return async function consume(
    keyPrefix: string,
    rules: LimitRule[],
    now: number = Date.now(),
  ): Promise<LimitResult> {
    const entries: Entry[] = rules.map((rule) => ({
      key: `${keyPrefix}:${rule.limit}/${rule.windowMs}`,
      limit: rule.limit,
      windowMs: rule.windowMs,
    }))
    const result = await store.consume(entries, now)
    if (result.allowed) return { allowed: true }
    return { allowed: false, retryAfter: Math.max(1, Math.ceil(result.retryAfterMs / 1000)) }
  }
}

/**
 * 生产入口：命中写进数据库，多 worker / 重启后依然有效。
 * keyPrefix 例子：`login:ip:127.0.0.1`、`register:email:x@y.z`。
 */
export const consumeRateLimit = createLimiter(dbStore)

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
  /** 修改绑定邮箱：需要登录 + 原密码，仍按用户与 IP 各限一次额度 */
  emailChangeUser: [{ limit: 3, windowMs: 3600_000 }, { limit: 5, windowMs: 24 * 3600_000 }],
  emailChangeIp: [{ limit: 10, windowMs: 3600_000 }, { limit: 20, windowMs: 24 * 3600_000 }],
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

/** 仅测试/运维使用：清空全部限流记录。 */
export async function resetRateLimits(): Promise<void> {
  const db = await getDb()
  await db.delete(rateLimitHits)
}