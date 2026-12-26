/**
 * 外观 Cookie（theme / nimbus_accent）的服务端下发与清除。
 *
 * 登录/注册响应直接把账号外观写进 Cookie，浏览器首屏内联脚本就能读到正确值，
 * 不再等客户端 `syncAccountAppearance` 再改（避免一瞬闪色）。
 * 这些 Cookie 必须是非 HttpOnly（首屏脚本要读），Secure 按本次请求协议判断，
 * 不能按 SITE_URL 写死，否则域名生效前用 HTTP/IP 访问会写不进去。
 */

import type { NextResponse } from 'next/server'
import { ACCENT_COOKIE, DEFAULT_ACCENT, THEME_COOKIE, normalizeAccent } from './accent'

/** 1 年（秒）。主题/主色属于长期外观偏好。 */
const APPEARANCE_MAX_AGE = 31_536_000

export type AppearancePreference = { theme: string; accent: string }

/**
 * 会话 Cookie 与外观 Cookie 共用的单一判据：只有本次请求确实是 HTTPS
 * （含反向代理透传的 X-Forwarded-Proto）才加 Secure；IP HTTP 访问不能丢 Cookie。
 */
export function requestIsHttps(request?: Request): boolean {
  if (request) {
    const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
    if (forwarded === 'https') return true
    if (forwarded === 'http') return false
    try {
      return new URL(request.url).protocol === 'https:'
    } catch {
      // 回退到 SITE_URL 配置
    }
  }
  return (process.env.SITE_URL ?? '').startsWith('https://')
}

function cookieOptions(secure: boolean, maxAge: number) {
  return {
    httpOnly: false,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  }
}

/**
 * 写入账号外观：
 * - theme：system 时以 maxAge: 0 清除（跟随系统，避免残留上一个账号的 dark/light）；
 *   light/dark 时写入该值；其他非法值按 system 处理。
 * - nimbus_accent：规范化为大写 #RRGGBB；默认 #2563EB 也写，防旧账号颜色残留。
 * 两个 Cookie 都是 Path=/、SameSite=Lax、非 HttpOnly、最长 1 年。
 */
export function setAppearanceCookies(
  response: NextResponse,
  request: Request,
  prefs: AppearancePreference,
): void {
  const secure = requestIsHttps(request)
  const theme = prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : 'system'
  if (theme === 'system') {
    response.cookies.set(THEME_COOKIE, '', cookieOptions(secure, 0))
  } else {
    response.cookies.set(THEME_COOKIE, theme, cookieOptions(secure, APPEARANCE_MAX_AGE))
  }
  const accent = normalizeAccent(prefs.accent) ?? DEFAULT_ACCENT
  response.cookies.set(ACCENT_COOKIE, accent, cookieOptions(secure, APPEARANCE_MAX_AGE))
}

/** 登出时清除两个外观 Cookie（theme 与 nimbus_accent），避免游客残留上一账号的外观。 */
export function clearAppearanceCookies(response: NextResponse, request: Request): void {
  const secure = requestIsHttps(request)
  response.cookies.set(THEME_COOKIE, '', cookieOptions(secure, 0))
  response.cookies.set(ACCENT_COOKIE, '', cookieOptions(secure, 0))
}
