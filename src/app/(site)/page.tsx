import Link from 'next/link'
import { preload } from 'react-dom'
import { COVER_SIZES, getAllShowcases, getFeaturedShowcases, showcaseSrcSet } from '@/lib/content'
import { buildMetadata } from '@/lib/metadata'
import { t, tf } from '@/i18n'
import { SITE } from '@/lib/site'
import { resolveSiteOrigin } from '@/lib/site-url'
import { ShowcaseCard } from '@/components/showcase-card'
import { HeroFactCard, type HeroFact } from '@/components/hero-fact-card'
import { IconArrowRight } from '@/components/icons'

export const metadata = buildMetadata({
  titleKey: 'meta.home.title',
  descriptionKey: 'meta.home.description',
  path: '/',
  og: 'home',
  absoluteTitle: true,
})

const siteUrl = resolveSiteOrigin()

export default function HomePage() {
  const featured = getFeaturedShowcases()
  const all = getAllShowcases()
  const artItem = featured.find((item) => item.slug === 'aurora-ui') ?? featured[0]
  const first = featured[0]

  // 首屏插画的“本站事实卡”：只放对得上的事实（数字来自仓库与部署配置），
  // 不再写未实测的分数。每次刷新随机换一条，见 hero-fact-card.tsx。
  const heroFacts: HeroFact[] = [
    { kicker: t('home.factStackKicker'), value: t('home.factStackValue'), caption: t('home.factStackCaption') },
    { kicker: t('home.factDeployKicker'), value: t('home.factDeployValue'), caption: t('home.factDeployCaption') },
    { kicker: t('home.factImageKicker'), value: t('home.factImageValue'), caption: t('home.factImageCaption') },
    { kicker: t('home.factDataKicker'), value: t('home.factDataValue'), caption: t('home.factDataCaption') },
  ]

  if (first) {
    // 首屏首图：preload AVIF srcset + 与 <img fetchpriority="high"> 配对，降低 LCP
    preload(`${first.coverBase}-960.avif`, {
      as: 'image',
      type: 'image/avif',
      imageSrcSet: showcaseSrcSet(first.coverBase, 'avif'),
      imageSizes: COVER_SIZES,
      fetchPriority: 'high',
    })
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${siteUrl}/#website`,
        url: siteUrl,
        name: t('common.brand'),
        description: t('meta.home.description'),
        inLanguage: 'zh-CN',
      },
      {
        '@type': 'Person',
        '@id': `${siteUrl}/#person`,
        name: t('about.name'),
        jobTitle: t('about.role'),
        url: siteUrl,
        sameAs: [SITE.githubUrl],
      },
    ],
  }

  return (
    <>
      {/* 静态 JSON-LD（固定内容，经 JSON.stringify 且转义 <，无用户输入） */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />

      <div className="container hero">
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="eyebrow-dot" aria-hidden="true" />
            {t('home.eyebrow')}
          </p>
          <h1>
            {t('home.titleLine1')}
            <br />
            {t('home.titleLine2')}
          </h1>
          <p className="lede">{t('home.subtitle')}</p>
          <div className="hero-cta">
            <Link className="btn btn-primary btn-lg" href="/works">
              {t('home.ctaWorks')}
              <IconArrowRight />
            </Link>
            <Link className="btn btn-ghost btn-lg" href="/about">
              {t('home.ctaAbout')}
            </Link>
          </div>
        </div>

        <div className="hero-art" aria-hidden="true">
          <HeroFactCard facts={heroFacts} />
          <div className="hv-chip">
            <span className="dot-ok" />
            {tf('home.artOnline', { count: all.length })}
          </div>
          {artItem ? (
            <div className="hv-card hv-card--work">
              <span className="hv-thumb">
                <picture>
                  <source type="image/avif" srcSet={showcaseSrcSet(artItem.coverBase, 'avif')} sizes="260px" />
                  <source type="image/webp" srcSet={showcaseSrcSet(artItem.coverBase, 'webp')} sizes="260px" />
                  <img
                    src={`${artItem.coverBase}-480.webp`}
                    width={artItem.width}
                    height={artItem.height}
                    alt=""
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                  />
                </picture>
              </span>
              <div className="hv-meta">
                <strong>{artItem.title}</strong>
                <span>{artItem.tags.join(' · ')}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <section className="section container" aria-labelledby="featured-title">
        <header className="section-head">
          <div>
            <h2 id="featured-title">{t('home.featuredTitle')}</h2>
            <p className="section-sub">{t('home.featuredSubtitle')}</p>
          </div>
          <Link className="more-link" href="/works">
            {tf('home.featuredCount', { count: all.length })}
            <span className="more-go">
              {t('home.featuredAll')}
              <IconArrowRight />
            </span>
          </Link>
        </header>
        <div className="works-grid">
          {featured.map((item, index) => (
            <ShowcaseCard key={item.slug} item={item} priority={index === 0} />
          ))}
        </div>
      </section>
    </>
  )
}
