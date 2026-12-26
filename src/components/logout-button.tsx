'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { t } from '@/i18n'
import { useApp } from './providers'

/** 退出登录：按钮 + 二次确认 Dialog（Esc / 取消 / 点遮罩关闭）。 */
export function LogoutButton() {
  const router = useRouter()
  const { toast, refreshSession } = useApp()
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    document.body.classList.add('dialog-open')
    confirmRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('dialog-open')
      document.removeEventListener('keydown', onKey)
    }
  }, [open, submitting])

  async function confirmLogout() {
    if (submitting) return
    setSubmitting(true)
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' })
      if (!response.ok) {
        toast(t('common.error.generic'), { tone: 'error' })
        return
      }
      await refreshSession()
      setOpen(false)
      toast(t('me.logoutSuccess'), { tone: 'success' })
      router.replace('/')
      router.refresh()
    } catch {
      toast(t('common.error.network'), { tone: 'error' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <button className="btn btn-ghost" type="button" onClick={() => setOpen(true)}>
        {t('me.logout')}
      </button>
      {open ? (
        <div
          className="dialog-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !submitting) setOpen(false)
          }}
        >
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="logout-title">
            <h2 id="logout-title">{t('me.logoutDialogTitle')}</h2>
            <p>{t('me.logoutDialogBody')}</p>
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)} disabled={submitting}>
                {t('me.logoutDialogCancel')}
              </button>
              <button
                className="btn btn-danger"
                type="button"
                ref={confirmRef}
                onClick={() => void confirmLogout()}
                disabled={submitting}
              >
                {t('me.logoutDialogConfirm')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
