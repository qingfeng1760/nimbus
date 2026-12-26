import { getAllShowcases } from '@/lib/content'
import { buildMetadata } from '@/lib/metadata'
import { t, tf } from '@/i18n'
import { ShowcaseCard } from '@/components/showcase-card'
import { WorksFavoritesFilter } from '@/components/works-favorites-filter'

export const metadata = buildMetadata({
  titleKey: 'meta.works.title',
  descriptionKey: 'meta.works.description',
  path: '/works',
  og: 'works',
})

export default function WorksPage() {
  const items = getAllShowcases()
  return (
    <div className="container page-wrap">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-dot" aria-hidden="true" />
            {t('works.eyebrow')}
          </p>
          <h1>{t('works.title')}</h1>
          <p className="lede lede--sm">{t('works.subtitle')}</p>
        </div>
        <p className="page-meta">{tf('works.count', { count: items.length })}</p>
      </header>
      <WorksFavoritesFilter slugs={items.map((item) => item.slug)}>
        <div className="works-grid">
          {items.map((item, index) => (
            <ShowcaseCard key={item.slug} item={item} priority={index === 0} />
          ))}
        </div>
      </WorksFavoritesFilter>
    </div>
  )
}
