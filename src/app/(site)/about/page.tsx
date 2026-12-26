import Link from 'next/link'
import { buildMetadata } from '@/lib/metadata'
import { t, type DictKey } from '@/i18n'
import { SITE } from '@/lib/site'
import { IconGithub, IconMail } from '@/components/icons'

export const metadata = buildMetadata({
  titleKey: 'meta.about.title',
  descriptionKey: 'meta.about.description',
  path: '/about',
  og: 'about',
})

const SKILLS: DictKey[] = ['about.skill1', 'about.skill2', 'about.skill3', 'about.skill4', 'about.skill5']

const TIMELINE: { year: DictKey; title: DictKey; desc: DictKey }[] = [
  { year: 'about.t1year', title: 'about.t1title', desc: 'about.t1desc' },
  { year: 'about.t2year', title: 'about.t2title', desc: 'about.t2desc' },
  { year: 'about.t3year', title: 'about.t3title', desc: 'about.t3desc' },
  { year: 'about.t4year', title: 'about.t4title', desc: 'about.t4desc' },
  { year: 'about.t5year', title: 'about.t5title', desc: 'about.t5desc' },
]

export default function AboutPage() {
  return (
    <div className="container page-wrap">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-dot" aria-hidden="true" />
            {t('about.eyebrow')}
          </p>
          <h1>{t('about.title')}</h1>
        </div>
      </header>

      <div className="about-top">
        <span className="avatar avatar--xl" aria-hidden="true">
          {t('about.name').slice(0, 1)}
        </span>
        <div>
          <h2 className="about-name">{t('about.name')}</h2>
          <p className="about-role">{t('about.role')}</p>
          <div className="social-links">
            <a className="btn btn-ghost btn-sm" href={SITE.githubUrl} target="_blank" rel="noopener noreferrer">
              <IconGithub />
              {t('footer.github')}
            </a>
            <a className="btn btn-ghost btn-sm" href={`mailto:${SITE.email}`}>
              <IconMail />
              {t('footer.email')}
            </a>
          </div>
        </div>
      </div>

      <div className="about-block">
        <h2>{t('about.introTitle')}</h2>
        <p>{t('about.introP1')}</p>
        <p>{t('about.introP2')}</p>
        <p>
          {t('about.introP3a')}
          <Link className="link" href="/contact">
            {t('about.introP3b')}
          </Link>
          {t('about.introP3c')}
        </p>
      </div>

      <div className="about-block">
        <h2>{t('about.skillsTitle')}</h2>
        <div className="skills">
          {SKILLS.map((key) => (
            <span className="tag" key={key}>
              {t(key)}
            </span>
          ))}
        </div>
      </div>

      <div className="about-block">
        <h2>{t('about.timelineTitle')}</h2>
        <ol className="timeline">
          {TIMELINE.map((entry) => (
            <li key={entry.year} data-reveal>
              <span className="year">{t(entry.year)}</span>
              <div>
                <strong>{t(entry.title)}</strong>
                <p>{t(entry.desc)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
