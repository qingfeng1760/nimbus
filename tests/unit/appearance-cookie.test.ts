import { afterEach, describe, expect, it } from 'vitest'
import type { NextResponse } from 'next/server'
import {
  clearAppearanceCookies,
  requestIsHttps,
  setAppearanceCookies,
} from '@/lib/appearance-cookie'

type CookieCall = { name: string; value: string; options: Record<string, unknown> }

/** 不依赖 next/server 运行时：appearance-cookie 只用 response.cookies.set 接口。 */
function fakeResponse() {
  const calls: CookieCall[] = []
  const response = {
    cookies: {
      set: (name: string, value: string, options: Record<string, unknown>) => {
        calls.push({ name, value, options })
      },
    },
  } as unknown as NextResponse
  const get = (name: string) => calls.find((call) => call.name === name)
  return { response, calls, get }
}

const YEAR = 31_536_000
const HTTP_REQUEST = new Request('http://203.0.113.10/api/auth/login', { method: 'POST' })

describe('setAppearanceCookies', () => {
  const originalSiteUrl = process.env.SITE_URL
  afterEach(() => {
    if (originalSiteUrl === undefined) delete process.env.SITE_URL
    else process.env.SITE_URL = originalSiteUrl
  })

  it('light/dark 写入 theme 与规范化大写 accent，一年有效且非 HttpOnly', () => {
    const { response, get } = fakeResponse()
    setAppearanceCookies(response, HTTP_REQUEST, { theme: 'dark', accent: '#be123c' })
    expect(get('theme')?.value).toBe('dark')
    expect(get('theme')?.options).toEqual({
      httpOnly: false,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: YEAR,
    })
    expect(get('nimbus_accent')?.value).toBe('#BE123C')
    expect(get('nimbus_accent')?.options).toEqual({
      httpOnly: false,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: YEAR,
    })
  })

  it('system：theme 用 maxAge 0 清除；默认 accent 也照写（防旧账号残留）', () => {
    const { response, get } = fakeResponse()
    setAppearanceCookies(response, HTTP_REQUEST, { theme: 'system', accent: '#2563EB' })
    expect(get('theme')?.value).toBe('')
    expect(get('theme')?.options.maxAge).toBe(0)
    expect(get('nimbus_accent')?.value).toBe('#2563EB')
    expect(get('nimbus_accent')?.options.maxAge).toBe(YEAR)
  })

  it('非法 theme 按 system 清除；非法 accent 回退默认色', () => {
    const { response, get } = fakeResponse()
    setAppearanceCookies(response, HTTP_REQUEST, { theme: 'sepia', accent: 'teal' })
    expect(get('theme')?.value).toBe('')
    expect(get('theme')?.options.maxAge).toBe(0)
    expect(get('nimbus_accent')?.value).toBe('#2563EB')
  })

  it('HTTPS 请求加 Secure；HTTP 请求不加（即使 SITE_URL 是 https）', () => {
    process.env.SITE_URL = 'https://nimbus.icu'

    const http = fakeResponse()
    setAppearanceCookies(http.response, HTTP_REQUEST, { theme: 'light', accent: '#2563EB' })
    expect(http.get('theme')?.options.secure).toBe(false)
    expect(http.get('nimbus_accent')?.options.secure).toBe(false)

    const https = fakeResponse()
    setAppearanceCookies(https.response, new Request('https://nimbus.icu/api/auth/login'), {
      theme: 'light',
      accent: '#2563EB',
    })
    expect(https.get('theme')?.options.secure).toBe(true)
    expect(https.get('nimbus_accent')?.options.secure).toBe(true)

    const forwarded = fakeResponse()
    const forwardedRequest = new Request('http://203.0.113.10/api/auth/login', {
      headers: { 'x-forwarded-proto': 'https' },
    })
    setAppearanceCookies(forwarded.response, forwardedRequest, { theme: 'dark', accent: '#2563EB' })
    expect(forwarded.get('theme')?.options.secure).toBe(true)
    expect(forwarded.get('nimbus_accent')?.options.secure).toBe(true)
  })
})

describe('requestIsHttps', () => {
  it('按本次请求协议判断，x-forwarded-proto 优先', () => {
    expect(requestIsHttps(HTTP_REQUEST)).toBe(false)
    expect(requestIsHttps(new Request('https://nimbus.icu/api/auth/login'))).toBe(true)
    expect(
      requestIsHttps(
        new Request('http://203.0.113.10/api/auth/login', { headers: { 'x-forwarded-proto': 'https' } }),
      ),
    ).toBe(true)
    expect(
      requestIsHttps(
        new Request('https://nimbus.icu/api/auth/login', { headers: { 'x-forwarded-proto': 'http' } }),
      ),
    ).toBe(false)
  })
})

describe('clearAppearanceCookies', () => {
  it('同时清除 theme 与 nimbus_accent（maxAge 0，非 HttpOnly）', () => {
    const { response, calls, get } = fakeResponse()
    clearAppearanceCookies(response, HTTP_REQUEST)
    expect(calls.map((call) => call.name).sort()).toEqual(['nimbus_accent', 'theme'])
    for (const name of ['theme', 'nimbus_accent']) {
      expect(get(name)?.value).toBe('')
      expect(get(name)?.options).toEqual({
        httpOnly: false,
        secure: false,
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
      })
    }
  })

  it('HTTPS 下清除 Cookie 带 Secure', () => {
    const { response, get } = fakeResponse()
    clearAppearanceCookies(response, new Request('https://nimbus.icu/api/auth/logout'))
    expect(get('theme')?.options.secure).toBe(true)
    expect(get('nimbus_accent')?.options.secure).toBe(true)
  })
})
