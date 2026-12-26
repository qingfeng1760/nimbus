'use client'

import { t } from '@/i18n'
import { useApp } from './providers'
import { IconCopy } from './icons'

export function CopyEmailButton({ value }: { value: string }) {
  const { toast } = useApp()

  const fallbackCopy = () => {
    try {
      const area = document.createElement('textarea')
      area.value = value
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(area)
      toast(ok ? t('contact.copySuccess') : t('contact.copyFail'), { tone: ok ? 'success' : 'error' })
    } catch {
      toast(t('contact.copyFail'), { tone: 'error' })
    }
  }

  const onCopy = () => {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(value).then(
        () => toast(t('contact.copySuccess'), { tone: 'success' }),
        fallbackCopy,
      )
    } else {
      fallbackCopy()
    }
  }

  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={onCopy}>
      <IconCopy />
      {t('contact.copy')}
    </button>
  )
}
