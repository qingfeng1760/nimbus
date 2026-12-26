'use client'

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { errorMessage, t, tf } from '@/i18n'
import { ACCENT_PRESETS, DEFAULT_ACCENT, accentAdjustment, normalizeAccent, type ThemeMode } from '@/lib/accent'
import {
  APPEARANCE_EVENT,
  THEME_EVENT,
  applyAccent,
  readAccent,
  readThemeChoice,
  setAccentCookie,
  setThemeChoice,
  writeGuestAccent,
  type ThemeChoice,
} from '@/lib/theme-client'
import { useApp } from './providers'
import { IconCheck, IconClose, IconPalette } from './icons'

type Status = { tone: 'idle' | 'saving' | 'ok' | 'error'; text: string }

const IMPORT_MAX_BYTES = 4 * 1024

type ImportedAppearance = { theme: ThemeChoice; accent: string }

/** 严格校验导入文件内容；任何一项不合法返回 null，调用方不得应用任何改动。 */
function parseImportedAppearance(raw: string): ImportedAppearance | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const record = data as Record<string, unknown>
  if (record.version !== 1) return null
  const theme = record.theme
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') return null
  if (typeof record.accent !== 'string') return null
  const accent = normalizeAccent(record.accent)
  if (!accent) return null
  return { theme, accent }
}

const THEME_OPTIONS: { value: ThemeChoice; labelKey: 'theme.follow' | 'theme.light' | 'theme.dark' }[] = [
  { value: 'system', labelKey: 'theme.follow' },
  { value: 'light', labelKey: 'theme.light' },
  { value: 'dark', labelKey: 'theme.dark' },
]

const PRESET_KEYS: Record<string, 'accent.preset.sea' | 'accent.preset.iris' | 'accent.preset.mint' | 'accent.preset.rose' | 'accent.preset.sunset' | 'accent.preset.graphite'> = {
  sea: 'accent.preset.sea',
  iris: 'accent.preset.iris',
  mint: 'accent.preset.mint',
  rose: 'accent.preset.rose',
  sunset: 'accent.preset.sunset',
  graphite: 'accent.preset.graphite',
}

/**
 * 外观面板：主题三选 + 6 个预设主色 + 取色盘 + HEX 输入 + 恢复默认。
 *
 * 写入口径（《方案》3.9.1）：
 * - 未登录：只写 localStorage（`nimbus:accent` / `nimbus:guest_theme`），不发任何账号请求；
 * - 已登录：PUT `/api/me/appearance`，成功后把 accent 写进 `nimbus_accent` Cookie 供首屏脚本使用，
 *   失败回滚 UI 并 toast。
 */
export function AppearancePanel({ variant = 'inline' }: { variant?: 'inline' | 'dialog' }) {
  const { user, toast } = useApp()
  const [theme, setTheme] = useState<ThemeChoice>('system')
  const [accent, setAccent] = useState(DEFAULT_ACCENT)
  const [hexDraft, setHexDraft] = useState(DEFAULT_ACCENT)
  const [hexError, setHexError] = useState('')
  const [status, setStatus] = useState<Status>({ tone: 'idle', text: '' })
  const [systemDark, setSystemDark] = useState(false)

  const themeRef = useRef(theme)
  const accentRef = useRef(accent)
  const userRef = useRef(user)
  const debounceRef = useRef<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  themeRef.current = theme
  accentRef.current = accent
  userRef.current = user

  const syncFromStorage = useCallback(() => {
    const nextTheme = readThemeChoice()
    const nextAccent = normalizeAccent(readAccent()) ?? DEFAULT_ACCENT
    themeRef.current = nextTheme
    accentRef.current = nextAccent
    setTheme(nextTheme)
    setAccent(nextAccent)
    setHexDraft(nextAccent)
  }, [])

  useEffect(() => {
    syncFromStorage()
    const onChange = () => syncFromStorage()
    window.addEventListener(APPEARANCE_EVENT, onChange)
    window.addEventListener(THEME_EVENT, onChange)
    return () => {
      window.removeEventListener(APPEARANCE_EVENT, onChange)
      window.removeEventListener(THEME_EVENT, onChange)
    }
  }, [syncFromStorage])

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current)
    }
  }, [])

  // “跟随系统”时按真实系统明暗判断对比度提示，并随系统切换重算。
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const persist = useCallback(
    async (next: { theme: ThemeChoice; accent: string }): Promise<boolean> => {
      if (!userRef.current) {
        writeGuestAccent(next.accent)
        setStatus({ tone: 'ok', text: t('accent.savedGuest') })
        return true
      }
      setStatus({ tone: 'saving', text: t('accent.saving') })
      try {
        const response = await fetch('/api/me/appearance', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ theme: next.theme, accent: next.accent }),
          cache: 'no-store',
        })
        if (!response.ok) {
          let code: string | undefined
          try {
            const data = (await response.json()) as { error?: { code?: string } }
            code = data.error?.code
          } catch {
            /* 非 JSON 错误体忽略 */
          }
          setStatus({ tone: 'error', text: t('accent.saveFailed') })
          toast(code ? errorMessage(code) : t('accent.saveFailed'), { tone: 'error' })
          return false
        }
        // 账号值同时落到 Cookie：下次首屏内联脚本据此直接出正确颜色，不闪
        setAccentCookie(next.accent)
        setStatus({ tone: 'ok', text: t('accent.savedAccount') })
        return true
      } catch {
        setStatus({ tone: 'error', text: t('accent.saveFailed') })
        toast(t('accent.saveFailed'), { tone: 'error' })
        return false
      }
    },
    [toast],
  )

  const chooseTheme = useCallback(
    (choice: ThemeChoice) => {
      const previous = themeRef.current
      setTheme(choice)
      themeRef.current = choice
      // 未登录才备份游客主题；登录状态写账号，避免退出后没法恢复游客自己的选择
      setThemeChoice(choice, { persistGuest: !userRef.current })
      void persist({ theme: choice, accent: accentRef.current }).then((ok) => {
        if (ok || !userRef.current) return
        setThemeChoice(previous)
        setTheme(previous)
        themeRef.current = previous
      })
    },
    [persist],
  )

  const applyAccentChoice = useCallback(
    (value: string) => {
      const next = normalizeAccent(value)
      if (!next) return
      const previous = accentRef.current
      if (next === previous) return
      accentRef.current = next
      setAccent(next)
      setHexDraft(next)
      setHexError('')
      applyAccent(next)
      void persist({ theme: themeRef.current, accent: next }).then((ok) => {
        if (ok || !userRef.current) return
        accentRef.current = previous
        setAccent(previous)
        setHexDraft(previous)
        applyAccent(previous)
      })
    },
    [persist],
  )

  /** 取色盘拖动时高频触发：先立即生效，落库防抖 450ms。 */
  const changeAccentLive = useCallback(
    (value: string) => {
      const next = normalizeAccent(value)
      if (!next) return
      accentRef.current = next
      setAccent(next)
      setHexDraft(next)
      setHexError('')
      applyAccent(next)
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current)
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null
        void persist({ theme: themeRef.current, accent: next })
      }, 450)
    },
    [persist],
  )

  /** 导出一份当前已生效的外观（用 ref，避免取到尚未提交的 HEX 半成品）。 */
  const exportAppearance = useCallback(() => {
    const payload = { version: 1, theme: themeRef.current, accent: accentRef.current }
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'nimbus-appearance.json'
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }, [])

  /** 应用一份已校验的导入外观：沿用 persist 的游客/账号保存与失败回滚口径。 */
  const applyImportedAppearance = useCallback(
    async (next: ImportedAppearance) => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current)
        debounceRef.current = null
      }
      const previousTheme = themeRef.current
      const previousAccent = accentRef.current
      const wasLoggedIn = Boolean(userRef.current)

      // 先走主题入口让明暗立即生效（游客同时备份 guest 主题，账号写 theme Cookie）。
      // 它会派发同步事件、用旧 accent 重算并覆盖 state，所以下面最后再写 ref/state，
      // 避免导入的颜色被旧值冲掉。
      setThemeChoice(next.theme, { persistGuest: !wasLoggedIn })

      themeRef.current = next.theme
      accentRef.current = next.accent
      setTheme(next.theme)
      setAccent(next.accent)
      setHexDraft(next.accent)
      setHexError('')
      applyAccent(next.accent)

      const ok = await persist({ theme: next.theme, accent: next.accent })
      if (ok) {
        setStatus({ tone: 'ok', text: t('accent.imported') })
        return
      }
      if (!wasLoggedIn) return

      // 已登录 PUT 失败：回到导入前的主题/颜色（账号端未变，旧 Cookie 仍在）。
      themeRef.current = previousTheme
      accentRef.current = previousAccent
      setTheme(previousTheme)
      setAccent(previousAccent)
      setHexDraft(previousAccent)
      setThemeChoice(previousTheme, { persistGuest: false })
      applyAccent(previousAccent)
    },
    [persist],
  )

  const handleImportFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget
      const file = input.files?.[0]
      input.value = ''
      if (!file) return
      let imported: ImportedAppearance | null = null
      try {
        if (file.size <= IMPORT_MAX_BYTES) imported = parseImportedAppearance(await file.text())
      } catch {
        imported = null
      }
      if (!imported) {
        setStatus({ tone: 'error', text: t('accent.importFailed') })
        return
      }
      await applyImportedAppearance(imported)
    },
    [applyImportedAppearance],
  )

  const commitHex = useCallback(() => {
    const parsed = normalizeAccent(hexDraft)
    if (!parsed) {
      setHexError(t('accent.hexInvalid'))
      return
    }
    setHexError('')
    applyAccentChoice(parsed)
  }, [hexDraft, applyAccentChoice])

  const isPreset = (value: string) => value.toUpperCase() === accent.toUpperCase()

  const actualMode: ThemeMode = theme === 'dark' || (theme === 'system' && systemDark) ? 'dark' : 'light'
  const adjustment = accentAdjustment(accent, actualMode)

  return (
    <div className="appearance">
      <div className="appearance-group">
        <span className="appearance-label" id={`appearance-theme-${variant}`}>
          {t('accent.themeLabel')}
        </span>
        <div className="segmented" role="group" aria-labelledby={`appearance-theme-${variant}`}>
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={theme === option.value}
              onClick={() => chooseTheme(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-group">
        <span className="appearance-label" id={`appearance-color-${variant}`}>
          {t('accent.colorLabel')}
        </span>
        <div className="accent-grid" role="group" aria-labelledby={`appearance-color-${variant}`}>
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="accent-swatch"
              aria-pressed={isPreset(preset.value)}
              onClick={() => applyAccentChoice(preset.value)}
            >
              <span className="accent-dot" style={{ background: preset.value }} aria-hidden="true" />
              {t(PRESET_KEYS[preset.id])}
            </button>
          ))}
        </div>
        <div className="accent-custom">
          <input
            type="color"
            className="accent-color"
            value={accent}
            aria-label={t('accent.custom')}
            onChange={(event) => changeAccentLive(event.target.value)}
          />
          <label className="sr-only" htmlFor={`appearance-hex-${variant}`}>
            {t('accent.hexLabel')}
          </label>
          <input
            id={`appearance-hex-${variant}`}
            className="input accent-hex"
            value={hexDraft}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={7}
            aria-invalid={hexError ? true : undefined}
            aria-describedby={hexError ? `appearance-hex-error-${variant}` : undefined}
            onChange={(event) => {
              setHexDraft(event.target.value)
              if (hexError) setHexError('')
            }}
            onBlur={commitHex}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitHex()
              }
            }}
          />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => applyAccentChoice(DEFAULT_ACCENT)}>
            {t('accent.reset')}
          </button>
        </div>
        {hexError ? (
          <p className="appearance-status" id={`appearance-hex-error-${variant}`} data-tone="error" role="alert">
            {hexError}
          </p>
        ) : null}
      </div>

      <div className="appearance-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportAppearance}>
          {t('accent.export')}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => fileInputRef.current?.click()}
        >
          {t('accent.import')}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label={t('accent.import')}
          onChange={handleImportFile}
        />
      </div>
      {adjustment.solidAdjusted ? (
        <p className="appearance-hint">{tf('accent.adjusted', { color: adjustment.solid })}</p>
      ) : adjustment.textAdjusted ? (
        <p className="appearance-hint">{tf('accent.adjustedText', { color: adjustment.text })}</p>
      ) : null}

      <p className="appearance-status" data-tone={status.tone} aria-live="polite">
        {status.tone === 'ok' ? (
          <span className="appearance-ok">
            <IconCheck /> {status.text}
          </span>
        ) : (
          status.text
        )}
      </p>
    </div>
  )
}

/** 登录/注册页右上角的外观入口：原生 <dialog>，焦点圈定 + Esc + 回焦由浏览器保证。 */
export function AppearanceDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null)

  return (
    <>
      <button
        type="button"
        className="auth-appearance-btn"
        onClick={() => dialogRef.current?.showModal()}
        aria-haspopup="dialog"
        aria-label={t('accent.open')}
      >
        <IconPalette />
        <span>{t('accent.open')}</span>
      </button>
      <dialog
        ref={dialogRef}
        className="appearance-dialog"
        aria-modal="true"
        aria-labelledby="appearance-dialog-title"
        onClick={(event) => {
          // 点遮罩关闭：<dialog> 的 ::backdrop 点击事件的 target 就是 dialog 本身
          if (event.target === dialogRef.current) dialogRef.current?.close()
        }}
      >
        <div className="appearance-dialog-head">
          <h2 id="appearance-dialog-title">{t('accent.dialogTitle')}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('accent.close')}
            onClick={() => dialogRef.current?.close()}
          >
            <IconClose />
          </button>
        </div>
        <p className="panel-desc">{t('accent.dialogDesc')}</p>
        <AppearancePanel variant="dialog" />
      </dialog>
    </>
  )
}
