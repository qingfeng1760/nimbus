'use client'

import {
  ACCENT_COOKIE,
  DEFAULT_ACCENT,
  GUEST_ACCENT_KEY,
  GUEST_THEME_KEY,
  THEME_COOKIE,
  deriveAccentVars,
  normalizeAccent,
  type ThemeChoice,
  type ThemeMode,
} from './accent'

export type { ThemeChoice, ThemeMode }

export const THEME_EVENT = 'nimbus:theme-changed'
/** accent / 主题 任一变化后派发，供 AppearancePanel / providers 同步 UI。 */
export const APPEARANCE_EVENT = 'nimbus:appearance-changed'

const YEAR = 31_536_000

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`))
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

function writeCookie(name: string, value: string, maxAge = YEAR): void {
  document.cookie = `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax`
}

function removeCookie(name: string): void {
  document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`
}

export function readThemeCookie(): ThemeMode | null {
  const match = document.cookie.match(/(?:^|;\s*)theme=(light|dark)/)
  return match ? (match[1] as ThemeMode) : null
}

export function readThemeChoice(): ThemeChoice {
  return readThemeCookie() ?? 'system'
}

export function currentMode(): ThemeMode {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

function systemTheme(): ThemeMode {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/** 游客本机主题备份：登录期间不写，退出登录后用它恢复。 */
export function readGuestTheme(): ThemeChoice | null {
  try {
    const raw = window.localStorage.getItem(GUEST_THEME_KEY)
    return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : null
  } catch {
    return null
  }
}

function writeGuestTheme(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(GUEST_THEME_KEY, choice)
  } catch {
    /* 隐私模式写失败：仅影响退出后的恢复，不影响当前状态 */
  }
}

/** accent：Cookie（登录用户）优先，其次游客 localStorage。 */
export function readAccent(): string | null {
  const fromCookie = normalizeAccent(readCookie(ACCENT_COOKIE))
  if (fromCookie) return fromCookie
  return readGuestAccent()
}

export function readGuestAccent(): string | null {
  try {
    return normalizeAccent(window.localStorage.getItem(GUEST_ACCENT_KEY))
  } catch {
    return null
  }
}

export function writeGuestAccent(accent: string): void {
  const value = normalizeAccent(accent)
  if (!value) return
  try {
    window.localStorage.setItem(GUEST_ACCENT_KEY, value)
  } catch {
    /* 写失败时让内存态继续生效，不抛错 */
  }
}

export function setAccentCookie(accent: string): void {
  const value = normalizeAccent(accent)
  if (!value) return
  writeCookie(ACCENT_COOKIE, value)
}

export function clearAccentCookie(): void {
  removeCookie(ACCENT_COOKIE)
}

/** 把 accent 派生出的 CSS 变量写到 <html> 内联 style（与首屏脚本同一算法）。 */
export function applyAccent(accent: string | null | undefined): void {
  const vars = deriveAccentVars(normalizeAccent(accent) ?? DEFAULT_ACCENT, currentMode())
  const root = document.documentElement
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)
}

function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement
  root.dataset.theme = mode
  root.style.colorScheme = mode
  // accent 的明暗派生依赖模式，切主题必须重算，否则 dark 会沿用 light 的色
  applyAccent(readAccent())
  root.classList.add('theme-transition')
  window.setTimeout(() => root.classList.remove('theme-transition'), 200)
  window.dispatchEvent(new Event(APPEARANCE_EVENT))
}

/** 顶栏按钮：在 light / dark 间强制切换（写入 cookie 固定选择）。 */
export function toggleThemeMode(): ThemeMode {
  const next: ThemeMode = currentMode() === 'dark' ? 'light' : 'dark'
  writeCookie(THEME_COOKIE, next)
  applyTheme(next)
  window.dispatchEvent(new Event(THEME_EVENT))
  return next
}

/**
 * 外观面板三选。
 * @param options.persistGuest 未登录时把选择备份到 localStorage（登录状态不要传 true，
 *   否则会把账号的选择写成游客备份，退出后没法恢复游客自己的主题）。
 */
export function setThemeChoice(choice: ThemeChoice, options: { persistGuest?: boolean } = {}): void {
  let mode: ThemeMode
  if (choice === 'system') {
    removeCookie(THEME_COOKIE)
    mode = systemTheme()
  } else {
    writeCookie(THEME_COOKIE, choice)
    mode = choice
  }
  if (options.persistGuest) writeGuestTheme(choice)
  applyTheme(mode)
  window.dispatchEvent(new Event(THEME_EVENT))
}

/** 退出登录后恢复游客本机外观（accent + theme）。 */
export function restoreGuestAppearance(): void {
  clearAccentCookie()
  const theme = readGuestTheme()
  setThemeChoice(theme ?? 'system', { persistGuest: false })
  applyAccent(readGuestAccent())
  window.dispatchEvent(new Event(APPEARANCE_EVENT))
}