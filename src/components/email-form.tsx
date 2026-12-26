'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { errorMessage, t, tf } from '@/i18n'
import { useApp } from './providers'

type ApiFieldError = { path?: string; message?: string }
type ApiErrorBody = { error?: { code?: string; fields?: ApiFieldError[] } }

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

/** 账号安全：查看绑定邮箱并修改（改绑要先去新邮箱点确认链接）。 */
export function EmailForm({
  currentEmail,
  pendingEmail,
}: {
  currentEmail: string | null
  pendingEmail: string | null
}) {
  const router = useRouter()
  const { toast } = useApp()
  const [editing, setEditing] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [pending, setPending] = useState<string | null>(pendingEmail)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const next = email.trim().toLowerCase()
    if (!EMAIL_RE.test(next) || next.length > 254) {
      setError(t('me.emailRule'))
      return
    }
    if (next === currentEmail) {
      setError(t('me.emailSame'))
      return
    }
    if (!password) {
      setError(t('me.emailPasswordRequired'))
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const response = await fetch('/api/me/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: next, password }),
      })
      const data = (await response.json().catch(() => null)) as (ApiErrorBody & { email?: string }) | null
      if (!response.ok) {
        if (data?.error?.code === 'UNAUTHORIZED') {
          router.replace('/login?next=%2Fme')
          return
        }
        const fieldMessage = data?.error?.fields?.find((field) => field.message)?.message
        setError(fieldMessage || errorMessage(data?.error?.code))
        return
      }
      const sentTo = data?.email ?? next
      setPending(sentTo)
      setEmail('')
      setPassword('')
      setEditing(false)
      toast(tf('me.emailPending', { email: sentTo }), { tone: 'success' })
      router.refresh()
    } catch {
      setError(t('common.error.network'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="panel email-panel">
      <p className="panel-desc">{t('me.emailLabel')}</p>
      <p className="email-line">
        {currentEmail ? (
          <>
            <strong id="meCurrentEmail">{currentEmail}</strong>
            <span className="email-badge">{t('me.emailVerifiedTag')}</span>
          </>
        ) : (
          <span className="email-empty">{t('me.emailUnbound')}</span>
        )}
      </p>
      <p className="field-hint">
        {currentEmail ? t('me.emailBoundHint') : t('me.emailNoBoundHint')}
      </p>

      {pending ? (
        <p className="email-pending" role="status">
          {tf('me.emailPending', { email: pending })}
          <span className="email-pending-hint">{t('me.emailPendingHint')}</span>
        </p>
      ) : null}

      {editing ? (
        <form className="email-form" onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="meNewEmail">{t('me.emailNewLabel')}</label>
            <input
              className="input"
              id="meNewEmail"
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              placeholder={t('me.emailNewPlaceholder')}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'emailError' : undefined}
            />
          </div>
          <div className="field">
            <label htmlFor="meEmailPassword">{t('me.emailPasswordLabel')}</label>
            <input
              className="input"
              id="meEmailPassword"
              type="password"
              name="password"
              autoComplete="current-password"
              placeholder={t('me.emailPasswordPlaceholder')}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'emailError' : undefined}
            />
          </div>
          {error ? (
            <p className="form-error" id="emailError" role="alert">
              {error}
            </p>
          ) : null}
          <div className="email-actions">
            <button className="btn btn-primary" type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  {t('me.emailSubmitting')}
                </>
              ) : (
                t('me.emailSubmit')
              )}
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                setEditing(false)
                setError(null)
              }}
            >
              {t('me.emailCancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="email-actions">
          <button className="btn btn-ghost" type="button" onClick={() => setEditing(true)}>
            {t('me.emailSwitch')}
          </button>
        </div>
      )}
    </div>
  )
}