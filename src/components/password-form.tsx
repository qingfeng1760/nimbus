'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { errorMessage, t } from '@/i18n'
import { useApp } from './providers'
import { IconEye } from './icons'

type ApiFieldError = { path?: string; message?: string }
type ApiErrorBody = { error?: { code?: string; fields?: ApiFieldError[] } }

/** 账号安全：修改密码（成功后服务端撤销其他会话）。 */
export function PasswordForm() {
  const router = useRouter()
  const { toast } = useApp()
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showOldPassword, setShowOldPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    if (!oldPassword || !newPassword) {
      setError(t('me.passwordRequired'))
      return
    }
    if (newPassword !== confirmPassword) {
      setError(t('me.passwordMismatch'))
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const response = await fetch('/api/me/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPassword, newPassword }),
      })
      const data = (await response.json().catch(() => null)) as ApiErrorBody | null
      if (!response.ok) {
        if (data?.error?.code === 'UNAUTHORIZED') {
          router.replace('/login?next=%2Fme')
          return
        }
        const fieldMessage = data?.error?.fields?.find((field) => field.message)?.message
        setError(fieldMessage || errorMessage(data?.error?.code))
        return
      }
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
      toast(t('me.passwordUpdated'), { tone: 'success' })
      router.refresh()
    } catch {
      setError(t('common.error.network'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <div className="field">
        <label htmlFor="oldPassword">{t('me.oldPassword')}</label>
        <div className="input-wrap">
          <input
            className="input"
            id="oldPassword"
            type={showOldPassword ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder={t('me.oldPasswordPlaceholder')}
            value={oldPassword}
            onChange={(event) => setOldPassword(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'pwdError' : undefined}
          />
          <button
            className="input-icon"
            type="button"
            aria-label={(showOldPassword ? t('login.hidePassword') : t('login.showPassword')) + '：' + t('me.oldPassword')}
            aria-pressed={showOldPassword}
            onClick={() => setShowOldPassword((visible) => !visible)}
          >
            <IconEye />
          </button>
        </div>
      </div>
      <div className="field">
        <label htmlFor="newPassword">{t('me.newPassword')}</label>
        <div className="input-wrap">
          <input
            className="input"
            id="newPassword"
            type={showNewPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder={t('me.newPasswordPlaceholder')}
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'pwdError' : undefined}
          />
          <button
            className="input-icon"
            type="button"
            aria-label={(showNewPassword ? t('login.hidePassword') : t('login.showPassword')) + '：' + t('me.newPassword')}
            aria-pressed={showNewPassword}
            onClick={() => setShowNewPassword((visible) => !visible)}
          >
            <IconEye />
          </button>
        </div>
        <p className="field-hint">{t('me.newPasswordHint')}</p>
      </div>
      <div className="field">
        <label htmlFor="confirmPassword">{t('me.confirmPassword')}</label>
        <div className="input-wrap">
          <input
            className="input"
            id="confirmPassword"
            type={showConfirmPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder={t('me.confirmPasswordPlaceholder')}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'pwdError' : undefined}
          />
          <button
            className="input-icon"
            type="button"
            aria-label={(showConfirmPassword ? t('login.hidePassword') : t('login.showPassword')) + '：' + t('me.confirmPassword')}
            aria-pressed={showConfirmPassword}
            onClick={() => setShowConfirmPassword((visible) => !visible)}
          >
            <IconEye />
          </button>
        </div>
      </div>
      {error ? (
        <p className="form-error" id="pwdError" role="alert">
          {error}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={submitting}>
        {submitting ? (
          <>
            <span className="spinner" aria-hidden="true" />
            {t('me.updatingPassword')}
          </>
        ) : (
          t('me.updatePassword')
        )}
      </button>
    </form>
  )
}
