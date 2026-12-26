import { describe, expect, it } from 'vitest'
import {
  burnPasswordCheck,
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from '@/lib/auth/password'

describe('密码哈希 (Argon2id)', () => {
  it('输出 $argon2id$ 且参数为 m=19456,t=2,p=1', async () => {
    const encoded = await hashPassword('GoodPassw0rd')
    expect(encoded.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true)
  })

  it('同一密码两次哈希不同（随机盐）且都能验证', async () => {
    const a = await hashPassword('GoodPassw0rd')
    const b = await hashPassword('GoodPassw0rd')
    expect(a).not.toBe(b)
    expect(await verifyPassword(a, 'GoodPassw0rd')).toBe(true)
    expect(await verifyPassword(b, 'GoodPassw0rd')).toBe(true)
    expect(await verifyPassword(a, 'WrongPassw0rd')).toBe(false)
  })

  it('假哈希可跑等时校验且不会被任何密码通过', async () => {
    expect(DUMMY_PASSWORD_HASH.startsWith('$argon2id$')).toBe(true)
    await expect(burnPasswordCheck('anything')).resolves.toBeUndefined()
    // 假哈希的校验结果在登录流程中会被丢弃；这里只确认其他密码不会通过
    expect(await verifyPassword(DUMMY_PASSWORD_HASH, 'some-other-password')).toBe(false)
  })

  it('非法哈希串安全返回 false 而不是抛错', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false)
  })
})
