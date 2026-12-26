'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { errorMessage, t } from '@/i18n'
import { useApp } from './providers'

type State = { status: 'verifying' } | { status: 'success' } | { status: 'error'; message: string }

type ApiErrorBody = { error?: { code?: string } }

/** 邮箱验证落地页：拿到 token 后 POST 一次，成功后自动登录并跳转。 */
export function VerifyView() {
  const router = useRouter()
  const params = useSearchParams()
  const { refreshSession } = useApp()
  const [state, setState] = useState<State>({ status: 'verifying' })
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true

    const token = params.get('token')
    if (!token) {
      setState({ status: 'error', message: t('verify.missingToken') })
      return
    }

    let cancelled = false
    let redirectTimer: ReturnType<typeof setTimeout> | undefined

    void (async () => {
      try {
        const response = await fetch('/api/auth/verify', {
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
        await refreshSession().catch(() => undefined)
        if (cancelled) return
        redirectTimer = setTimeout(() => {
          router.replace('/me')
          router.refresh()
        }, 700)
      } catch {
        if (!cancelled) setState({ status: 'error', message: t('common.error.network') })
      }
    })()

    return () => {
      cancelled = true
      if (redirectTimer) clearTimeout(redirectTimer)
    }
  }, [params, refreshSession, router])

  return (
    <main id="main" className="verify-page">
      <div className="verify-card" data-state={state.status}>
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          {t('verify.eyebrow')}
        </p>
        <h1 className="verify-title">{t('verify.title')}</h1>

        {state.status === 'verifying' ? (
          <p className="verify-text" role="status">{t('verify.verifying')}</p>
        ) : null}

        {state.status === 'success' ? (
          <>
            <p className="verify-text" role="status">{t('verify.success')}</p>
            <Link className="btn btn-primary" href="/me">{t('meta.me.title')}</Link>
          </>
        ) : null}

        {state.status === 'error' ? (
          <>
            <h2 className="verify-subtitle">{t('verify.failedTitle')}</h2>
            <p className="form-error" role="alert">{state.message}</p>
            <div className="verify-actions">
              <Link className="btn btn-primary" href="/login?mode=register">{t('verify.goRegister')}</Link>
              <Link className="btn btn-ghost" href="/login">{t('verify.goLogin')}</Link>
            </div>
          </>
        ) : null}
      </div>
    </main>
  )
}
