import { afterEach, describe, expect, it } from 'vitest'
import {
  adminGuestbookQuerySchema,
  adminGuestbookUpdateSchema,
  appearanceSchema,
  confirmEmailChangeSchema,
  emailChangeSchema,
  assertSameOrigin,
  favoriteSlugSchema,
  guestbookListQuerySchema,
  guestbookMessageSchema,
  loginSchema,
  mintTaskCreateSchema,
  mintTaskUpdateSchema,
  parseSearchParams,
  parseWeatherQuery,
  passwordChangeSchema,
  passwordSchema,
  registerSchema,
  resetPasswordSchema,
  tideNoteCreateSchema,
  tideNoteUpdateSchema,
  usernameKey,
  usernameSchema,
  weatherQuerySchema,
} from '@/lib/validation'
import { AppError } from '@/lib/errors'

describe('emailChangeSchema', () => {
  it('接受“当前密码 + 合法新邮箱”', () => {
    const ok = emailChangeSchema.safeParse({ password: 'QaPassw0rd!', email: 'New.Mail@Example.COM' })
    expect(ok.success).toBe(true)
    if (ok.success) expect(ok.data.email).toBe('new.mail@example.com')
  })

  it('拒绝空密码、非法邮箱与超长邮箱', () => {
    expect(emailChangeSchema.safeParse({ password: '', email: 'a@b.co' }).success).toBe(false)
    expect(emailChangeSchema.safeParse({ password: 'x', email: 'not-an-email' }).success).toBe(false)
    expect(
      emailChangeSchema.safeParse({ password: 'x', email: `${'a'.repeat(250)}@example.com` }).success,
    ).toBe(false)
  })

  it('确认链接 token 与注册验证同一格式', () => {
    expect(confirmEmailChangeSchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true)
    expect(confirmEmailChangeSchema.safeParse({ token: 'short' }).success).toBe(false)
    expect(confirmEmailChangeSchema.safeParse({ token: 'a b'.repeat(10) }).success).toBe(false)
  })
})

describe('usernameSchema', () => {
  it('接受 3 / 20 位合法账号', () => {
    expect(usernameSchema.safeParse('abc').success).toBe(true)
    expect(usernameSchema.safeParse('a'.repeat(20)).success).toBe(true)
  })
  it('拒绝 2 位 / 21 位 / 中文 / 空格 / 特殊字符', () => {
    for (const value of ['ab', 'a'.repeat(21), '中文名', 'a b', "a'b", 'a-b']) {
      expect(usernameSchema.safeParse(value).success).toBe(false)
    }
  })
  it('拒绝保留字，大小写不敏感', () => {
    expect(usernameSchema.safeParse('admin').success).toBe(false)
    expect(usernameSchema.safeParse('Admin').success).toBe(false)
    expect(usernameSchema.safeParse('nimbus').success).toBe(false)
  })
  it('去除首尾空格后通过', () => {
    expect(usernameSchema.safeParse('  nova_1  ').data).toBe('nova_1')
  })
  it('usernameKey 不区分大小写', () => {
    expect(usernameKey('  NoVa_1 ')).toBe('nova_1')
  })
})

describe('passwordSchema', () => {
  it('接受 8–64 位且同时含字母与数字的密码（含空格与特殊字符）', () => {
    expect(passwordSchema.safeParse('Str0ngPass!').success).toBe(true)
    expect(passwordSchema.safeParse('p a s s 0 r d!').success).toBe(true)
    expect(passwordSchema.safeParse('A1' + 'x'.repeat(62)).success).toBe(true)
  })
  it('拒绝过短 / 过长 / 纯数字 / 纯字母', () => {
    for (const value of ['Pass0rd', 'A1' + 'x'.repeat(63), '12345678', 'abcdefgh']) {
      expect(passwordSchema.safeParse(value).success).toBe(false)
    }
  })
  it('拒绝常见弱口令（字母+数字）', () => {
    for (const value of ['Password1', 'qwerty123', 'welcome1', 'abc12345', 'letmein1']) {
      expect(passwordSchema.safeParse(value).success).toBe(false)
    }
  })
  it('新密码复用同一规则', () => {
    expect(passwordChangeSchema.safeParse({ oldPassword: 'x', newPassword: '12345678' }).success).toBe(false)
    expect(passwordChangeSchema.safeParse({ oldPassword: 'x', newPassword: 'NewPassw0rd' }).success).toBe(true)
  })
})

describe('registerSchema / loginSchema', () => {
  it('密码与确认不一致时拒绝', () => {
    const result = registerSchema.safeParse({
      username: 'nova',
      email: 'nova@example.com',
      password: 'GoodPassw0rd',
      confirm: 'GoodPassw0rd2',
    })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.join('.') === 'confirm')).toBe(true)
    }
  })
  it('允许省略蜜罐与 startedAt', () => {
    expect(
      registerSchema.safeParse({ username: 'nova', email: 'nova@example.com', password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' }).success,
    ).toBe(true)
  })
  it('邮箱统一小写并做基本格式校验', () => {
    const ok = registerSchema.safeParse({
      username: 'nova',
      email: '  Nova@Example.COM ',
      password: 'GoodPassw0rd',
      confirm: 'GoodPassw0rd',
    })
    expect(ok.success).toBe(true)
    if (ok.success) expect(ok.data.email).toBe('nova@example.com')
    for (const bad of ['not-an-email', 'a@b', 'a b@example.com', 'a@example.com\r\nBcc:x@y.com']) {
      expect(
        registerSchema.safeParse({ username: 'nova', email: bad, password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' }).success,
      ).toBe(false)
    }
  })
  it('resetPasswordSchema 校验 token 格式、新密码强度与确认一致', () => {
    const token = 'A'.repeat(43)
    expect(resetPasswordSchema.safeParse({ token, password: 'NewPassw0rd', confirm: 'NewPassw0rd' }).success).toBe(true)
    expect(resetPasswordSchema.safeParse({ token: 'short', password: 'NewPassw0rd', confirm: 'NewPassw0rd' }).success).toBe(false)
    expect(resetPasswordSchema.safeParse({ token: token + '!', password: 'NewPassw0rd', confirm: 'NewPassw0rd' }).success).toBe(false)
    expect(resetPasswordSchema.safeParse({ token, password: '12345678', confirm: '12345678' }).success).toBe(false)
    expect(resetPasswordSchema.safeParse({ token, password: 'NewPassw0rd', confirm: 'NewPassw0rd2' }).success).toBe(false)
  })
  it('登录账号超长直接校验失败', () => {
    expect(loginSchema.safeParse({ username: 'a'.repeat(200), password: 'x' }).success).toBe(false)
    expect(loginSchema.safeParse({ username: 'nova', password: 'x'.repeat(500) }).success).toBe(false)
  })
  it('收藏 slug 规则', () => {
    expect(favoriteSlugSchema.safeParse('wudao-blog').success).toBe(true)
    expect(favoriteSlugSchema.safeParse('../etc').success).toBe(false)
    expect(favoriteSlugSchema.safeParse('a/b').success).toBe(false)
  })
})

describe('assertSameOrigin', () => {
  const original = process.env.SITE_URL
  afterEach(() => {
    process.env.SITE_URL = original
  })
  it('同源请求通过', () => {
    process.env.SITE_URL = 'http://localhost:3000'
    const request = new Request('http://localhost:3000/api/favorites', {
      method: 'POST',
      headers: { origin: 'http://localhost:3000' },
    })
    expect(() => assertSameOrigin(request)).not.toThrow()
  })
  it('域名生效前通过服务器 IP 访问也接受同源请求', () => {
    process.env.SITE_URL = 'https://nimbus.icu'
    const request = new Request('http://47.239.50.95/api/auth/login', {
      method: 'POST',
      headers: {
        origin: 'http://47.239.50.95',
        host: '47.239.50.95',
        'x-forwarded-proto': 'http',
      },
    })
    expect(() => assertSameOrigin(request)).not.toThrow()
  })
  it('跨站 Origin 与缺失 Origin 都抛 BAD_ORIGIN', () => {
    process.env.SITE_URL = 'http://localhost:3000'
    for (const headers of [new Headers({ origin: 'https://evil.example' }), new Headers()]) {
      const request = new Request('http://localhost:3000/api/favorites', { method: 'POST', headers })
      try {
        assertSameOrigin(request)
        throw new Error('should throw')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('BAD_ORIGIN')
        expect((error as AppError).status).toBe(403)
      }
    }
  })
})

describe('v2 新增 schema：雾岛留言', () => {
  it('trim 后 1–500 字符，超长/空/类型错都拒绝', () => {
    expect(guestbookMessageSchema.safeParse({ body: '你好' }).success).toBe(true)
    expect(guestbookMessageSchema.safeParse({ body: '' }).success).toBe(false)
    expect(guestbookMessageSchema.safeParse({ body: '   ' }).success).toBe(false)
    expect(guestbookMessageSchema.safeParse({ body: 'a'.repeat(500) }).success).toBe(true)
    expect(guestbookMessageSchema.safeParse({ body: 'a'.repeat(501) }).success).toBe(false)
    expect(guestbookMessageSchema.safeParse({ body: 42 }).success).toBe(false)
    expect(guestbookMessageSchema.safeParse({}).success).toBe(false)
  })

  it('标准化换行与控制字符后再判定长度', () => {
    const parsed = guestbookMessageSchema.safeParse({ body: '  第一行\r\n\u0000第二行  ' })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.body).toBe('第一行\n第二行')
  })

  it('校验失败时 fields 指向 body', () => {
    const parsed = guestbookMessageSchema.safeParse({ body: '' })
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['body'])
  })

  it('列表分页参数：默认 30、上限 50、beforeId 必须是正整数', () => {
    expect(parseSearchParams(new URLSearchParams(''), guestbookListQuerySchema)).toEqual({ limit: 30 })
    expect(parseSearchParams(new URLSearchParams('limit=50&beforeId=7'), guestbookListQuerySchema)).toEqual({
      limit: 50,
      beforeId: 7,
    })
    expect(() => parseSearchParams(new URLSearchParams('limit=51'), guestbookListQuerySchema)).toThrow(AppError)
    expect(() => parseSearchParams(new URLSearchParams('limit=0'), guestbookListQuerySchema)).toThrow(AppError)
    expect(() => parseSearchParams(new URLSearchParams('beforeId=abc'), guestbookListQuerySchema)).toThrow(AppError)
  })

  it('管理端状态只接受 visible/pending/hidden', () => {
    for (const status of ['visible', 'pending', 'hidden']) {
      expect(adminGuestbookUpdateSchema.safeParse({ status }).success).toBe(true)
    }
    expect(adminGuestbookUpdateSchema.safeParse({ status: 'deleted' }).success).toBe(false)
    expect(adminGuestbookUpdateSchema.safeParse({}).success).toBe(false)
  })
})

describe('v2 新增 schema：Tide 笔记', () => {
  it('缺省字段补空字符串，title ≤200、body ≤20000', () => {
    const created = tideNoteCreateSchema.safeParse({})
    expect(created.success).toBe(true)
    if (created.success) expect(created.data).toEqual({ title: '', body: '' })
    expect(tideNoteCreateSchema.safeParse({ title: 'a'.repeat(200) }).success).toBe(true)
    expect(tideNoteCreateSchema.safeParse({ title: 'a'.repeat(201) }).success).toBe(false)
    expect(tideNoteCreateSchema.safeParse({ body: 'a'.repeat(20000) }).success).toBe(true)
    expect(tideNoteCreateSchema.safeParse({ body: 'a'.repeat(20001) }).success).toBe(false)
  })

  it('更新至少一项，允许清空正文', () => {
    expect(tideNoteUpdateSchema.safeParse({}).success).toBe(false)
    expect(tideNoteUpdateSchema.safeParse({ title: '新标题' }).success).toBe(true)
    expect(tideNoteUpdateSchema.safeParse({ body: '' }).success).toBe(true)
  })
})

describe('v2 新增 schema：Mint 看板', () => {
  it('title 必填 1–200，枚举与长度上限', () => {
    const created = mintTaskCreateSchema.safeParse({ title: '写文档' })
    expect(created.success).toBe(true)
    if (created.success) {
      expect(created.data).toMatchObject({ status: 'todo', priority: 'normal', tag: '', notes: '' })
    }
    expect(mintTaskCreateSchema.safeParse({}).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: '   ' }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'a'.repeat(200) }).success).toBe(true)
    expect(mintTaskCreateSchema.safeParse({ title: 'a'.repeat(201) }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', status: 'archived' }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', priority: 'urgent' }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', tag: 'a'.repeat(32) }).success).toBe(true)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', tag: 'a'.repeat(33) }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', notes: 'a'.repeat(5000) }).success).toBe(true)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', notes: 'a'.repeat(5001) }).success).toBe(false)
  })

  it('position 必须是有限数字', () => {
    expect(mintTaskCreateSchema.safeParse({ title: 'x', position: 1.5 }).success).toBe(true)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', position: Number.NaN }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', position: Number.POSITIVE_INFINITY }).success).toBe(false)
    expect(mintTaskCreateSchema.safeParse({ title: 'x', position: '3' }).success).toBe(false)
    expect(mintTaskUpdateSchema.safeParse({}).success).toBe(false)
    expect(mintTaskUpdateSchema.safeParse({ status: 'done' }).success).toBe(true)
    expect(mintTaskUpdateSchema.safeParse({ position: 2.5 }).success).toBe(true)
  })
})

describe('v2 新增 schema：账号外观', () => {
  it('theme 枚举 + accent #RRGGBB，统一存大写', () => {
    const parsed = appearanceSchema.safeParse({ theme: 'dark', accent: '#abcdef' })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.accent).toBe('#ABCDEF')
    for (const accent of ['red', '#12345', '#1234567', '#GGGGGG', '', '#2563EB ']) {
      expect(appearanceSchema.safeParse({ theme: 'system', accent }).success).toBe(false)
    }
    expect(appearanceSchema.safeParse({ theme: 'auto', accent: '#2563EB' }).success).toBe(false)
    expect(appearanceSchema.safeParse({ accent: '#2563EB' }).success).toBe(false)
  })
})

describe('v2 新增 schema：天气查询', () => {
  it('坐标范围与类型', () => {
    expect(weatherQuerySchema.safeParse({ lat: 30.27, lon: 120.16 }).success).toBe(true)
    expect(weatherQuerySchema.safeParse({ lat: -90, lon: -180 }).success).toBe(true)
    expect(weatherQuerySchema.safeParse({ lat: 91, lon: 0 }).success).toBe(false)
    expect(weatherQuerySchema.safeParse({ lat: 0, lon: 181 }).success).toBe(false)
    expect(weatherQuerySchema.safeParse({ lat: '30', lon: '120' }).success).toBe(false)
    expect(weatherQuerySchema.safeParse({ city: '杭州' }).success).toBe(true)
    expect(weatherQuerySchema.safeParse({ city: '' }).success).toBe(false)
    expect(weatherQuerySchema.safeParse({ city: 'a'.repeat(41) }).success).toBe(false)
  })

  it('parseWeatherQuery 分支与非法参数', () => {
    expect(parseWeatherQuery(new URLSearchParams('lat=30.2741&lon=120.1551'))).toEqual({
      lat: 30.2741,
      lon: 120.1551,
    })
    expect(parseWeatherQuery(new URLSearchParams('city=杭州'))).toEqual({ city: '杭州' })
    expect(() => parseWeatherQuery(new URLSearchParams('lat=&lon='))).toThrow(AppError)
    expect(() => parseWeatherQuery(new URLSearchParams('lat=30'))).toThrow(AppError)
    expect(() => parseWeatherQuery(new URLSearchParams('lat=abc&lon=120'))).toThrow(AppError)
    expect(() => parseWeatherQuery(new URLSearchParams('lat=100&lon=120'))).toThrow(AppError)
    expect(() => parseWeatherQuery(new URLSearchParams('city='))).toThrow(AppError)
  })
})

describe('v3 新增 schema：管理端留言查询（搜索 / 翻页 / 状态）', () => {
  const parse = (query: string) => parseSearchParams(new URLSearchParams(query), adminGuestbookQuerySchema)

  it('默认 status=all、limit=50；q 未给或为空/全空白时忽略', () => {
    expect(parse('')).toMatchObject({ status: 'all', limit: 50 })
    expect(parse('').q).toBeUndefined()
    expect(parse('q=').q).toBeUndefined()
    expect(parse('q=%20%20').q).toBeUndefined()
    expect(parse('q=&limit=1')).toMatchObject({ status: 'all', limit: 1 })
  })

  it('status 只接受 all|visible|pending|hidden', () => {
    for (const status of ['all', 'visible', 'pending', 'hidden']) {
      expect(parse(`status=${status}`).status).toBe(status)
    }
    expect(() => parse('status=deleted')).toThrow(AppError)
  })

  it('limit 1–50（coerce 数字），beforeId 必须正整数', () => {
    expect(parse('limit=1').limit).toBe(1)
    expect(parse('limit=50').limit).toBe(50)
    expect(parse('beforeId=7')).toMatchObject({ beforeId: 7 })
    for (const query of ['limit=0', 'limit=51', 'limit=abc', 'limit=1.5', 'limit=-1']) {
      expect(() => parse(query)).toThrow(AppError)
    }
    for (const query of ['beforeId=0', 'beforeId=-1', 'beforeId=abc', 'beforeId=1.5']) {
      expect(() => parse(query)).toThrow(AppError)
    }
  })

  it('q trim 后 1–40 字符；超长或类型错返回字段错误', () => {
    expect(parse('q=%20杭州%20')).toMatchObject({ q: '杭州' })
    expect(parse(`q=${'x'.repeat(40)}`).q).toBe('x'.repeat(40))
    expect(() => parse(`q=${'x'.repeat(41)}`)).toThrow(AppError)

    const tooLong = adminGuestbookQuerySchema.safeParse({ q: 'x'.repeat(41) })
    expect(tooLong.success).toBe(false)
    if (!tooLong.success) {
      expect(tooLong.error.issues.some((issue) => issue.path.join('.') === 'q')).toBe(true)
    }
    expect(adminGuestbookQuerySchema.safeParse({ q: 42 }).success).toBe(false)
    expect(adminGuestbookQuerySchema.safeParse({ q: ['杭州'] }).success).toBe(false)

    try {
      parse(`q=${'x'.repeat(41)}`)
      throw new Error('should throw')
    } catch (error) {
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('VALIDATION_ERROR')
      expect((error as AppError).status).toBe(400)
      expect((error as AppError).details?.fields).toContainEqual(expect.objectContaining({ path: 'q' }))
    }
  })
})
