import { buildMetadata } from '@/lib/metadata'
import { t, type DictKey } from '@/i18n'

export const metadata = buildMetadata({
  titleKey: 'meta.terms.title',
  descriptionKey: 'meta.terms.description',
  path: '/terms',
  og: 'terms',
})

const SECTIONS: { title: DictKey; body: DictKey }[] = [
  { title: 'terms.s1title', body: 'terms.s1body' },
  { title: 'terms.s2title', body: 'terms.s2body' },
  { title: 'terms.s3title', body: 'terms.s3body' },
]

export default function TermsPage() {
  return (
    <div className="container page-wrap">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-dot" aria-hidden="true" />
            {t('terms.eyebrow')}
          </p>
          <h1>{t('terms.title')}</h1>
          <p className="lede lede--sm">{t('terms.updated')}</p>
        </div>
      </header>
      <div className="prose">
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h2>{t(section.title)}</h2>
            <p>{t(section.body)}</p>
          </section>
        ))}
      </div>
    </div>
  )
}
