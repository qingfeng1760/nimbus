'use client'

import { useEffect, useState } from 'react'
import { t } from '@/i18n'
import { THEME_EVENT, readThemeChoice, setThemeChoice, type ThemeChoice } from '@/lib/theme-client'

const OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: t('theme.follow') },
  { value: 'light', label: t('theme.light') },
  { value: 'dark', label: t('theme.dark') },
]

/** /me 的外观三选（「跟随系统」的唯一恢复入口）。 */
export function AppearanceSegmented() {
  const [choice, setChoice] = useState<ThemeChoice>('system')

  useEffect(() => {
    const sync = () => setChoice(readThemeChoice())
    sync()
    window.addEventListener(THEME_EVENT, sync)
    return () => window.removeEventListener(THEME_EVENT, sync)
  }, [])

  return (
    <div className="segmented" role="group" aria-label={t('me.appearanceTitle')}>
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={choice === option.value}
          onClick={() => {
            setThemeChoice(option.value)
            setChoice(option.value)
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
