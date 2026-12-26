'use client'

import { useEffect, useState } from 'react'
import { t } from '@/i18n'
import { IconMoon, IconSun } from './icons'
import { THEME_EVENT, toggleThemeMode } from '@/lib/theme-client'

export function ThemeToggle({ className }: { className?: string }) {
  const [isDark, setIsDark] = useState(false)

  useEffect(() => {
    const sync = () => setIsDark(document.documentElement.dataset.theme === 'dark')
    sync()
    const listener = () => sync()
    window.addEventListener(THEME_EVENT, listener)
    return () => window.removeEventListener(THEME_EVENT, listener)
  }, [])

  return (
    <button
      type="button"
      className={className ?? 'icon-btn theme-toggle'}
      onClick={() => {
        const next = toggleThemeMode()
        setIsDark(next === 'dark')
      }}
      aria-label={isDark ? t('theme.toggleToLight') : t('theme.toggleToDark')}
      aria-pressed={isDark}
    >
      <IconSun className="icon i-sun" />
      <IconMoon className="icon i-moon" />
    </button>
  )
}
