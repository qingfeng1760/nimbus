'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { t } from '@/i18n'

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // 只记录 digest，不把堆栈打到浏览器控制台
    if (error.digest) console.error('render error digest:', error.digest)
  }, [error])

  return (
    <main id="main" className="container page-wrap">
      <div className="error-page">
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          500
        </p>
        <h1>{t('errorPage.title')}</h1>
        <p>{t('errorPage.desc')}</p>
        <div className="error-actions">
          <button className="btn btn-primary btn-lg" type="button" onClick={() => reset()}>
            {t('common.retry')}
          </button>
          <Link className="btn btn-ghost btn-lg" href="/">
            {t('errorPage.home')}
          </Link>
        </div>
      </div>
    </main>
  )
}
