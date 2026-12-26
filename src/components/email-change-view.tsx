'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { errorMessage, t } from '@/i18n'

type State = { status: 'confirming' } | { status: 'success' } | { status: 'error'; message: string }

type ApiErrorBody = { error?: { code?: string } }

/** 修改绑定邮箱的落地页：从新邮箱里的链接拿 token，确认后换绑。 */
export function EmailChangeView() {
  const router = useRouter()
  const params = useSearchParams()
  const [state, setState] = useState<State>({ status: 'confirming' })
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true

    const token = params.get('token')
    if (!token) {
      setState({ status: 'error', message: t('confirmEmail.missingToken') })
      return
    }

    let cancelled = false
    let refreshTimer: ReturnType<typeof setTimeout> | undefined

    void (async () => {
      try {
        const response = await fetch('/api/auth/confirm-email-change', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        })
        const data = (await response.json().catch(() => null)) as ApiErrorBody | null
        if (cancelled) return
        if (!response.ok) {
          setState({ status: 'error', message: errorMessage(data?.error?.code) })
          return
        }
        setState({ status: 'success' })
        // 已登录的话让“我的”页面拿到新的邮箱
        refreshTimer = setTimeout(() => router.refresh(), 300)
      } catch {
        if (!cancelled) setState({ status: 'error', message: t('common.error.network') })
      }
    })()

    return () => {
      cancelled = true
      if (refreshTimer) clearTimeout(refreshTimer)
    }
  }, [params, router])

  return (
    <main id="main" className="verify-page">
      <div className="verify-card" data-state={state.status}>
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          {t('confirmEmail.eyebrow')}
        </p>
        <h1 className="verify-title">{t('confirmEmail.title')}</h1>

        {state.status === 'confirming' ? (
          <p className="verify-text" role="status">{t('confirmEmail.confirming')}</p>
        ) : null}

        {state.status === 'success' ? (
          <>
            <p className="verify-text" role="status">{t('confirmEmail.success')}</p>
            <Link className="btn btn-primary" href="/me">{t('confirmEmail.goMe')}</Link>
          </>
        ) : null}

        {state.status === 'error' ? (
          <>
            <h2 className="verify-subtitle">{t('confirmEmail.failedTitle')}</h2>
            <p className="form-error" role="alert">{state.message}</p>
            <div className="verify-actions">
              <Link className="btn btn-primary" href="/me">{t('confirmEmail.goMe')}</Link>
            </div>
          </>
        ) : null}
      </div>
    </main>
  )
}