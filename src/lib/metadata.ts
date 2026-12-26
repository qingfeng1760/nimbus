import type { Metadata } from 'next'
import { t, type DictKey } from '@/i18n'

type PageMetaOptions = {
  titleKey: DictKey
  descriptionKey: DictKey
  path: string
  og: 'home' | 'works' | 'about' | 'contact' | 'terms' | 'login' | 'me'
  /** 首页标题已是完整站名，不再套 layout 的 title template */
  absoluteTitle?: boolean
  noindex?: boolean
}

/** 每页独立的 title / description / canonical / OG / Twitter Card。 */
export function buildMetadata({
  titleKey,
  descriptionKey,
  path,
  og,
  absoluteTitle = false,
  noindex = false,
}: PageMetaOptions): Metadata {
  const title = t(titleKey)
  const description = t(descriptionKey)
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: 'website',
      locale: 'zh_CN',
      siteName: t('common.brand'),
      title,
      description,
      url: path,
      images: [{ url: `/og/${og}.png`, width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [`/og/${og}.png`],
    },
    ...(noindex ? { robots: { index: false, follow: false } } : {}),
  }
}
