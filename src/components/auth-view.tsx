'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { errorMessage, t, tf } from '@/i18n'
import { useApp } from './providers'
import { ThemeToggle } from './theme-toggle'
import { AppearanceDialog } from './appearance-panel'
import { IconEye } from './icons'

type Mode = 'login' | 'register'
type ApiFieldError = { path?: string; message?: string }
type ApiErrorBody = { error?: { code?: string; retryAfter?: number; fields?: ApiFieldError[] } }

const THUMBS = [
  { slug: 'wudao-blog', className: 'auth-thumb auth-thumb--a' },
  { slug: 'aurora-ui', className: 'auth-thumb auth-thumb--b' },
  { slug: 'lumen-player', className: 'auth-thumb auth-thumb--c' },
] as const

function safeNext(value: string | null): string {
  if (!value) return ''
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\') || value.includes(':')) return ''
  return value
}

const ACCOUNT_RE = /^[A-Za-z0-9_]{3,20}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** 登录 / 注册页（静态外壳 + 客户端表单；双面板 grid 叠放、200ms 横向平移）。 */
export function AuthView() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, authLoaded, refreshSession, toast } = useApp()

  const nextTarget = safeNext(searchParams.get('next'))
  const [mode, setMode] = useState<Mode>(() =>
    searchParams.get('mode') === 'register' ? 'register' : 'login',
  )
  const [account, setAccount] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [registerEmail, setRegisterEmail] = useState('')
  const [registerPassword, setRegisterPassword] = useState('')
  const [registerConfirm, setRegisterConfirm] = useState('')
  /** 已发出验证邮件时为该邮箱；非空即切换到“查收邮件”面板 */
  const [pendingEmail, setPendingEmail] = useState<string | null>(null)
  const [resendLeft, setResendLeft] = useState(0)
  const [resending, setResending] = useState(false)
  const [remember, setRemember] = useState(false)
  const [agree, setAgree] = useState(false)
  const [honeypot, setHoneypot] = useState('')
  const [showLoginPassword, setShowLoginPassword] = useState(false)
  const [showRegisterPassword, setShowRegisterPassword] = useState(false)
  const [showRegisterConfirm, setShowRegisterConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState<Mode | null>(null)
  const handlingSubmit = useRef(false)
  const startedAt = useRef(0)

  useEffect(() => {
    startedAt.current = Date.now()
  }, [])

  // 已登录访问 /login → /me（刚提交登录时由提交逻辑负责跳转）
  useEffect(() => {
    if (authLoaded && user && !handlingSubmit.current) {
      router.replace('/me')
    }
  }, [authLoaded, user, router])

  // 浏览器前进/后退时同步 ?mode=
  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search)
      setMode(params.get('mode') === 'register' ? 'register' : 'login')
      setError(null)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  function switchMode(next: Mode) {
    if (next === mode || submitting) return
    setMode(next)
    setError(null)
    setLoginPassword('')
    setRegisterPassword('')
    setRegisterConfirm('')
    const params = new URLSearchParams()
    if (next === 'register') params.set('mode', 'register')
    if (nextTarget) params.set('next', nextTarget)
    const query = params.toString()
    window.history.replaceState(null, '', `/login${query ? `?${query}` : ''}`)
  }

  function readErrorCode(data: ApiErrorBody | null): { code?: string; retryAfter?: number; fieldMessage?: string } {
    return {
      code: data?.error?.code,
      retryAfter: data?.error?.retryAfter,
      fieldMessage: data?.error?.fields?.find((field) => field.message)?.message,
    }
  }

  // 重发冷却：60s 倒数
  useEffect(() => {
    if (resendLeft <= 0) return
    const timer = setTimeout(() => setResendLeft((value) => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [resendLeft])

  async function onLoginSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const username = account.trim()
    if (!username || !loginPassword) {
      setError(t('login.error.required'))
      return
    }
    setError(null)
    setSubmitting('login')
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: loginPassword, remember }),
      })
      const data = (await response.json().catch(() => null)) as ApiErrorBody | null
      if (!response.ok) {
        const { code, retryAfter, fieldMessage } = readErrorCode(data)
        if (code === 'ACCOUNT_LOCKED') {
          setError(tf('login.error.locked', { seconds: retryAfter ?? 60 }))
        } else {
          setError(fieldMessage || errorMessage(code))
        }
        return
      }
      handlingSubmit.current = true
      await refreshSession()
      toast(t('login.success'), { tone: 'success' })
      router.replace(nextTarget || '/')
      router.refresh()
    } catch {
      setError(t('common.error.network'))
    } finally {
      setSubmitting(null)
    }
  }

  async function onRegisterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const username = account.trim()
    if (!ACCOUNT_RE.test(username)) {
      setError(t('register.error.accountRule'))
      return
    }
    const email = registerEmail.trim().toLowerCase()
    if (!EMAIL_RE.test(email) || email.length > 254) {
      setError(t('register.error.emailRule'))
      return
    }
    if (
      registerPassword.length < 8 ||
      registerPassword.length > 64 ||
      !/[A-Za-z]/.test(registerPassword) ||
      !/[0-9]/.test(registerPassword)
    ) {
      setError(t('register.error.passwordRule'))
      return
    }
    if (registerPassword !== registerConfirm) {
      setError(t('register.error.mismatch'))
      return
    }
    if (!agree) {
      setError(t('register.error.agree'))
      return
    }
    setError(null)
    setSubmitting('register')
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          email,
          password: registerPassword,
          confirm: registerConfirm,
          website: honeypot,
          startedAt: startedAt.current > 0 ? startedAt.current : undefined,
        }),
      })
      const data = (await response.json().catch(() => null)) as ApiErrorBody | null
      if (!response.ok) {
        const { code, fieldMessage } = readErrorCode(data)
        setError(fieldMessage || errorMessage(code))
        return
      }
      const pending = (data as { email?: string } | null)?.email ?? email
      setPendingEmail(pending)
      setResendLeft(0)
      setRegisterPassword('')
      setRegisterConfirm('')
    } catch {
      setError(t('common.error.network'))
    } finally {
      setSubmitting(null)
    }
  }

  async function onResend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pendingEmail || resending || resendLeft > 0) return
    setError(null)
    setResending(true)
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingEmail }),
      })
      const data = (await response.json().catch(() => null)) as ApiErrorBody | null
      if (!response.ok) {
        const { code, retryAfter, fieldMessage } = readErrorCode(data)
        if (code === 'RATE_LIMITED') {
          setError(tf('login.error.locked', { seconds: retryAfter ?? 60 }))
          setResendLeft(retryAfter ?? 60)
        } else {
          setError(fieldMessage || errorMessage(code))
        }
        return
      }
      setResendLeft(60)
      toast(t('register.pendingResent'), { tone: 'success' })
    } catch {
      setError(t('common.error.network'))
    } finally {
      setResending(false)
    }
  }

  function resetPending() {
    setPendingEmail(null)
    setError(null)
    setResendLeft(0)
  }

  const errorElement = error ? (
    <p className="form-error" id="authError" role="alert">
      {error}
    </p>
  ) : null

  return (
    <main id="main" className="auth-page" data-mode={mode}>
      <div className="auth-shell">
        <header className="auth-top">
          <Link className="brand" href="/">
            <span className="brand-mark" aria-hidden="true">
              N
            </span>
            {t('common.brand')}
          </Link>
          <div className="auth-top-actions">
            <AppearanceDialog />
            <ThemeToggle />
          </div>
        </header>

        <div className="auth-grid">
          <aside className="auth-left">
            <div className="auth-left-copy">
              <p className="eyebrow">
                <span className="eyebrow-dot" aria-hidden="true" />
                {t('login.eyebrow')}
              </p>
              <div className="slogan-stack">
                <div className="slogan-set slogan-set--login">
                  <h2>{t('login.sloganLogin')}</h2>
                  <p>{t('login.sloganLoginSub')}</p>
                </div>
                <div className="slogan-set slogan-set--register">
                  <h2>{t('login.sloganRegister')}</h2>
                  <p>{t('login.sloganRegisterSub')}</p>
                </div>
              </div>
            </div>
            <div className="auth-thumbs" aria-hidden="true">
              {THUMBS.map((thumb) => (
                <span key={thumb.slug} className={thumb.className}>
                  <picture>
                    <source type="image/avif" srcSet={`/showcase/${thumb.slug}/cover-480.avif`} />
                    <source type="image/webp" srcSet={`/showcase/${thumb.slug}/cover-480.webp`} />
                    <img src={`/showcase/${thumb.slug}/cover-480.webp`} width={480} height={300} alt="" loading="lazy" decoding="async" />
                  </picture>
                </span>
              ))}
            </div>
          </aside>

          <div className="auth-right">
            <div className="auth-mobile-head">
              <h2 className="m-title m-title--login">{t('login.sloganLogin')}</h2>
              <h2 className="m-title m-title--register">{t('login.mobileRegisterTitle')}</h2>
            </div>

            <div className="auth-card" data-mode={mode} data-pending={pendingEmail ? '1' : undefined}>
              <div className="auth-panels">
                <form
                  className="auth-panel auth-panel--login"
                  onSubmit={onLoginSubmit}
                  aria-hidden={mode !== 'login'}
                  noValidate
                >
                  <h2 className="auth-title">{t('login.title')}</h2>
                  <p className="auth-sub">{t('login.subtitle')}</p>
                  <div className="field">
                    <label htmlFor="loginAccount">{t('login.accountLabel')}</label>
                    <input
                      className="input"
                      id="loginAccount"
                      name="account"
                      type="text"
                      autoComplete="username"
                      placeholder={t('login.accountPlaceholder')}
                      value={account}
                      onChange={(event) => setAccount(event.target.value)}
                      aria-invalid={mode === 'login' && Boolean(error)}
                      aria-describedby={mode === 'login' && error ? 'authError' : undefined}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="loginPassword">{t('login.passwordLabel')}</label>
                    <div className="input-wrap">
                      <input
                        className="input"
                        id="loginPassword"
                        name="password"
                        type={showLoginPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        placeholder={t('login.passwordPlaceholder')}
                        value={loginPassword}
                        onChange={(event) => setLoginPassword(event.target.value)}
                        aria-invalid={mode === 'login' && Boolean(error)}
                        aria-describedby={mode === 'login' && error ? 'authError' : undefined}
                      />
                      <button
                        className="input-icon"
                        type="button"
                        aria-label={showLoginPassword ? t('login.hidePassword') : t('login.showPassword')}
                        aria-pressed={showLoginPassword}
                        onClick={() => setShowLoginPassword((visible) => !visible)}
                      >
                        <IconEye />
                      </button>
                    </div>
                    <p className="field-hint">{t('login.passwordHint')}</p>
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      id="loginRemember"
                      name="remember"
                      checked={remember}
                      onChange={(event) => setRemember(event.target.checked)}
                    />
                    <span>{t('login.remember')}</span>
                  </label>
                  {mode === 'login' ? errorElement : null}
                  <button
                    className="btn btn-primary btn-lg btn-block"
                    type="submit"
                    disabled={submitting !== null}
                  >
                    {submitting === 'login' ? (
                      <>
                        <span className="spinner" aria-hidden="true" />
                        {t('login.submitting')}
                      </>
                    ) : (
                      t('login.submit')
                    )}
                  </button>
                  <p className="auth-switch">
                    {t('login.switchRegisterPrefix')}
                    <button className="link-btn" type="button" data-auth-switch="register" onClick={() => switchMode('register')}>
                      {t('login.switchRegister')}
                    </button>
                  </p>
                  <p className="auth-note">
                    {t('login.forgot')}
                    <Link className="link" href="/forgot-password">
                      {t('login.forgotFind')}
                    </Link>
                  </p>
                </form>

                <form
                  className="auth-panel auth-panel--register"
                  onSubmit={pendingEmail ? onResend : onRegisterSubmit}
                  aria-hidden={mode !== 'register'}
                  noValidate
                >
                  {pendingEmail ? (
                    <>
                      <h2 className="auth-title">{t('register.pendingTitle')}</h2>
                      <p className="auth-sub">{tf('register.pendingBody', { email: pendingEmail })}</p>
                      <p className="field-hint pending-hint">{t('register.pendingHint')}</p>
                      {errorElement}
                      <button
                        className="btn btn-primary btn-lg btn-block"
                        type="submit"
                        disabled={resending || resendLeft > 0}
                      >
                        {resending ? (
                          <>
                            <span className="spinner" aria-hidden="true" />
                            {t('register.pendingResend')}
                          </>
                        ) : resendLeft > 0 ? (
                          tf('register.pendingResendWait', { seconds: resendLeft })
                        ) : (
                          t('register.pendingResend')
                        )}
                      </button>
                      <p className="auth-switch">
                        <button className="link-btn" type="button" onClick={resetPending}>
                          {t('register.pendingChangeEmail')}
                        </button>
                      </p>
                    </>
                  ) : (
                    <>
                  <h2 className="auth-title">{t('register.title')}</h2>
                  <p className="auth-sub">{t('register.subtitle')}</p>
                  <div className="field">
                    <label htmlFor="registerAccount">{t('login.accountLabel')}</label>
                    <input
                      className="input"
                      id="registerAccount"
                      name="account"
                      type="text"
                      autoComplete="username"
                      placeholder={t('login.accountPlaceholder')}
                      value={account}
                      onChange={(event) => setAccount(event.target.value)}
                      aria-invalid={mode === 'register' && Boolean(error)}
                      aria-describedby={mode === 'register' && error ? 'authError' : undefined}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="registerEmail">{t('register.emailLabel')}</label>
                    <input
                      className="input"
                      id="registerEmail"
                      name="email"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      placeholder={t('register.emailPlaceholder')}
                      value={registerEmail}
                      onChange={(event) => setRegisterEmail(event.target.value)}
                      aria-invalid={mode === 'register' && Boolean(error)}
                      aria-describedby={mode === 'register' && error ? 'authError' : undefined}
                    />
                    <p className="field-hint">{t('register.emailHint')}</p>
                  </div>
                  <div className="field">
                    <label htmlFor="registerPassword">{t('login.passwordLabel')}</label>
                    <div className="input-wrap">
                      <input
                        className="input"
                        id="registerPassword"
                        name="password"
                        type={showRegisterPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder={t('register.passwordPlaceholder')}
                        value={registerPassword}
                        onChange={(event) => setRegisterPassword(event.target.value)}
                        aria-invalid={mode === 'register' && Boolean(error)}
                        aria-describedby={mode === 'register' && error ? 'authError' : undefined}
                      />
                      <button
                        className="input-icon"
                        type="button"
                        aria-label={showRegisterPassword ? t('login.hidePassword') : t('login.showPassword')}
                        aria-pressed={showRegisterPassword}
                        onClick={() => setShowRegisterPassword((visible) => !visible)}
                      >
                        <IconEye />
                      </button>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="registerConfirm">{t('register.confirmLabel')}</label>
                    <div className="input-wrap">
                      <input
                        className="input"
                        id="registerConfirm"
                        name="confirm"
                        type={showRegisterConfirm ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder={t('register.confirmPlaceholder')}
                        value={registerConfirm}
                        onChange={(event) => setRegisterConfirm(event.target.value)}
                        aria-invalid={mode === 'register' && Boolean(error)}
                        aria-describedby={mode === 'register' && error ? 'authError' : undefined}
                      />
                      <button
                        className="input-icon"
                        type="button"
                        aria-label={(showRegisterConfirm ? t('login.hidePassword') : t('login.showPassword')) + '：' + t('register.confirmLabel')}
                        aria-pressed={showRegisterConfirm}
                        onClick={() => setShowRegisterConfirm((visible) => !visible)}
                      >
                        <IconEye />
                      </button>
                    </div>
                  </div>
                  <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}>
                    <label htmlFor="website">website</label>
                    <input
                      id="website"
                      name="website"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={honeypot}
                      onChange={(event) => setHoneypot(event.target.value)}
                    />
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      id="registerAgree"
                      checked={agree}
                      onChange={(event) => setAgree(event.target.checked)}
                    />
                    <span>
                      {t('register.agreePrefix')}
                      <Link className="link" href="/terms">
                        {t('register.agreeTerms')}
                      </Link>
                    </span>
                  </label>
                  {mode === 'register' ? errorElement : null}
                  <button
                    className="btn btn-primary btn-lg btn-block"
                    type="submit"
                    disabled={!agree || submitting !== null}
                  >
                    {submitting === 'register' ? (
                      <>
                        <span className="spinner" aria-hidden="true" />
                        {t('register.submitting')}
                      </>
                    ) : (
                      t('register.submit')
                    )}
                  </button>
                  <p className="auth-switch">
                    {t('register.switchLoginPrefix')}
                    <button className="link-btn" type="button" data-auth-switch="login" onClick={() => switchMode('login')}>
                      {t('register.switchLogin')}
                    </button>
                  </p>
                    </>
                  )}
                </form>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
