import Link from 'next/link'
import { getFeaturedShowcases } from '@/lib/content'
import { t } from '@/i18n'
import { Topbar } from '@/components/topbar'
import { SiteFooter } from '@/components/site-footer'
import { ShowcaseCard } from '@/components/showcase-card'

export default function NotFound() {
  const recommended = getFeaturedShowcases().slice(0, 3)
  return (
    <>
      <Topbar />
      <main id="main" className="container page-wrap">
        <div className="error-page">
          <p className="eyebrow">
            <span className="eyebrow-dot" aria-hidden="true" />
            404
          </p>
          <h1>{t('notFound.title')}</h1>
          <p>{t('notFound.desc')}</p>
          <div className="error-actions">
            <Link className="btn btn-primary btn-lg" href="/">
              {t('common.backHome')}
            </Link>
          </div>
        </div>
        {recommended.length > 0 ? (
          <section className="recommend" aria-labelledby="recommend-title">
            <h2 id="recommend-title">{t('notFound.recommend')}</h2>
            <div className="works-grid">
              {recommended.map((item) => (
                <ShowcaseCard key={item.slug} item={item} />
              ))}
            </div>
          </section>
        ) : null}
      </main>
      <SiteFooter />
    </>
  )
}
