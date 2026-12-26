'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { errorMessage, t, tf } from '@/i18n'

type ApiErrorBody = { error?: { code?: string; retryAfter?: number } }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** 找回密码第一步：填邮箱，服务端统一回 202（不暴露邮箱是否注册）。 */
export function ForgotPasswordView() {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const value = email.trim().toLowerCase()
    if (!EMAIL_RE.test(value) || value.length > 254) {
      setError(t('forgot.error.emailRule'))
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: value }),
      })
      const data = (await response.json().catch(() => null)) as ApiErrorBody | null
      if (!response.ok) {
        const code = data?.error?.code
        if (code === 'RATE_LIMITED') setError(tf('login.error.locked', { seconds: data?.error?.retryAfter ?? 60 }))
        else setError(errorMessage(code))
        return
      }
      setSentTo(value)
    } catch {
      setError(t('common.error.network'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main id="main" className="verify-page">
      <div className="verify-card">
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          {t('forgot.eyebrow')}
        </p>
        <h1 className="verify-title">{t('forgot.title')}</h1>

        {sentTo ? (
          <>
            <h2 className="verify-subtitle">{t('forgot.successTitle')}</h2>
            <p className="verify-text" role="status">{tf('forgot.successBody', { email: sentTo })}</p>
            <p className="field-hint">{t('forgot.successHint')}</p>
            <div className="verify-actions">
              <Link className="btn btn-primary" href="/login">{t('forgot.backLogin')}</Link>
              <button className="btn btn-ghost" type="button" onClick={() => setSentTo(null)}>
                {t('forgot.tryAgain')}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <p className="verify-text">{t('forgot.subtitle')}</p>
            <div className="field verify-field">
              <label htmlFor="forgotEmail">{t('forgot.emailLabel')}</label>
              <input
                className="input"
                id="forgotEmail"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder={t('forgot.emailPlaceholder')}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'forgotError' : undefined}
              />
            </div>
            {error ? (
              <p className="form-error" id="forgotError" role="alert">{error}</p>
            ) : null}
            <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  {t('forgot.submitting')}
                </>
              ) : (
                t('forgot.submit')
              )}
            </button>
            <p className="auth-switch">
              <Link className="link" href="/login">{t('forgot.backLogin')}</Link>
            </p>
          </form>
        )}
      </div>
    </main>
  )
}
