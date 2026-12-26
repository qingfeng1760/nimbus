import { hash, verify, type Algorithm } from '@node-rs/argon2'

/** OWASP 基线：Argon2id, m=19456 KiB, t=2, p=1。参数写入哈希串，便于以后升级。 */
export const ARGON2_OPTIONS = {
  // Algorithm.Argon2id === 2；const enum 在 isolatedModules 下不能取成员，这里用数值并保持类型
  algorithm: 2 as Algorithm,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const

/** 账号不存在时用它跑一次等时的 verify，避免通过响应耗时枚举账号。 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$6md1m3hXjN62zgV8KLFbAQ$LY3PUYmfGeGMrJH1i1Ug7Tr74APwnIy41LRI6hQVG0A'

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS)
}

export async function verifyPassword(encodedHash: string, password: string): Promise<boolean> {
  try {
    return await verify(encodedHash, password)
  } catch {
    return false
  }
}

/** 用于计时侧信道防护：无论账号是否存在，都执行一次同等代价的校验。 */
export async function burnPasswordCheck(password: string): Promise<void> {
  await verifyPassword(DUMMY_PASSWORD_HASH, password)
}
