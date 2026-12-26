'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { errorMessage, t } from '@/i18n'
import { IconEye } from './icons'

type ApiErrorBody = { error?: { code?: string; fields?: { path?: string; message?: string }[] } }

/** 找回密码第二步：用邮件里的 token 设置新密码。成功后不自动登录，回登录页。 */
export function ResetPasswordView() {
  const params = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    if (password.length < 8 || password.length > 64 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError(t('register.error.passwordRule'))
      return
    }
    if (password !== confirm) {
      setError(t('register.error.mismatch'))
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password, confirm }),
      })
      const data = (await response.json().catch(() => null)) as ApiErrorBody | null
      if (!response.ok) {
        const field = data?.error?.fields?.[0]?.message
        setError(field || errorMessage(data?.error?.code))
        return
      }
      setPassword('')
      setConfirm('')
      setDone(true)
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
          {t('reset.eyebrow')}
        </p>
        <h1 className="verify-title">{t('reset.title')}</h1>

        {!token ? (
          <>
            <p className="form-error" role="alert">{t('reset.error.missing')}</p>
            <div className="verify-actions">
              <Link className="btn btn-primary" href="/forgot-password">{t('reset.requestNew')}</Link>
              <Link className="btn btn-ghost" href="/login">{t('reset.goLogin')}</Link>
            </div>
          </>
        ) : done ? (
          <>
            <h2 className="verify-subtitle">{t('reset.successTitle')}</h2>
            <p className="verify-text" role="status">{t('reset.successBody')}</p>
            <div className="verify-actions">
              <Link className="btn btn-primary" href="/login">{t('reset.goLogin')}</Link>
            </div>
          </>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <p className="verify-text">{t('reset.subtitle')}</p>
            <div className="field verify-field">
              <label htmlFor="resetPassword">{t('reset.passwordLabel')}</label>
              <div className="input-wrap">
                <input
                  className="input"
                  id="resetPassword"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={t('reset.passwordPlaceholder')}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'resetError' : undefined}
                />
                <button
                  className="input-icon"
                  type="button"
                  aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  <IconEye />
                </button>
              </div>
            </div>
            <div className="field verify-field">
              <label htmlFor="resetConfirm">{t('reset.confirmLabel')}</label>
              <input
                className="input"
                id="resetConfirm"
                name="confirm"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder={t('reset.confirmPlaceholder')}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'resetError' : undefined}
              />
            </div>
            {error ? (
              <p className="form-error" id="resetError" role="alert">
                {error}
                {error === errorMessage('TOKEN_INVALID') ? (
                  <>
                    {' '}
                    <Link className="link" href="/forgot-password">{t('reset.requestNew')}</Link>
                  </>
                ) : null}
              </p>
            ) : null}
            <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  {t('reset.submitting')}
                </>
              ) : (
                t('reset.submit')
              )}
            </button>
            <p className="auth-switch">
              <Link className="link" href="/login">{t('reset.goLogin')}</Link>
            </p>
          </form>
        )}
      </div>
    </main>
  )
}
