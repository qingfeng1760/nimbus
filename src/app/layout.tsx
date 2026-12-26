import type { Metadata, Viewport } from 'next'
import './globals.css'
import { t } from '@/i18n'
import { THEME_SCRIPT } from '@/lib/theme-constants'
import { AppProviders } from '@/components/providers'
import { resolveSiteOrigin } from '@/lib/site-url'

const siteUrl = resolveSiteOrigin()

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: t('meta.home.title'),
    template: `%s · ${t('common.brand')}`,
  },
  description: t('meta.home.description'),
  applicationName: t('common.brand'),
  authors: [{ name: t('about.name') }],
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    siteName: t('common.brand'),
    title: t('meta.home.title'),
    description: t('meta.home.description'),
    url: '/',
  },
  twitter: {
    card: 'summary_large_image',
    title: t('meta.home.title'),
    description: t('meta.home.description'),
  },
  robots: { index: true, follow: true },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F6FAFF' },
    { media: '(prefers-color-scheme: dark)', color: '#171A1F' },
  ],
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 全站唯一主题内联脚本（固定常量，CSP 用 sha256 哈希放行），必须在样式之前执行 */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a className="skip-link" href="#main">
          {t('common.skipToContent')}
        </a>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  )
}
