'use client'

import { t } from '@/i18n'

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#F6FAFF', color: '#0F172A' }}>
        <main
          id="main"
          style={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: 24,
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: 28, fontWeight: 600, margin: 0 }}>{t('errorPage.title')}</h1>
          <p style={{ color: '#64748B', margin: 0, lineHeight: 1.7 }}>{t('errorPage.desc')}</p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                height: 48,
                padding: '0 24px',
                borderRadius: 18,
                border: 0,
                background: '#2563EB',
                color: '#fff',
                fontSize: 16,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t('common.retry')}
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{
                height: 48,
                lineHeight: '46px',
                padding: '0 22px',
                borderRadius: 18,
                border: '1px solid #CBD5E1',
                color: '#0F172A',
                textDecoration: 'none',
                fontSize: 16,
                fontWeight: 600,
              }}
            >
              {t('errorPage.home')}
            </a>
          </div>
        </main>
      </body>
    </html>
  )
}
