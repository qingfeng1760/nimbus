import { buildMetadata } from '@/lib/metadata'
import { t } from '@/i18n'
import { SITE } from '@/lib/site'
import { CopyEmailButton } from '@/components/copy-email-button'
import { IconArrowUpRight, IconMail } from '@/components/icons'

export const metadata = buildMetadata({
  titleKey: 'meta.contact.title',
  descriptionKey: 'meta.contact.description',
  path: '/contact',
  og: 'contact',
})

export default function ContactPage() {
  const email = t('contact.email')
  return (
    <div className="container page-wrap">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-dot" aria-hidden="true" />
            {t('contact.eyebrow')}
          </p>
          <h1>{t('contact.title')}</h1>
          <p className="lede lede--sm">{t('contact.subtitle')}</p>
        </div>
      </header>

      <div className="contact-panel">
        <div className="contact-cta">
          <a className="btn btn-primary btn-lg" href={`mailto:${email}`}>
            <IconMail />
            {t('contact.mail')}
          </a>
        </div>
        <div className="info-rows">
          <div className="info-row">
            <span className="info-label">{t('contact.emailLabel')}</span>
            <span className="info-value">{email}</span>
            <CopyEmailButton value={email} />
          </div>
          <div className="info-row">
            <span className="info-label">{t('contact.githubLabel')}</span>
            <a className="info-value" href={SITE.githubUrl} target="_blank" rel="noopener noreferrer">
              {t('contact.githubValue')}
            </a>
            <a className="btn btn-ghost btn-sm" href={SITE.githubUrl} target="_blank" rel="noopener noreferrer">
              {t('contact.go')}
              <IconArrowUpRight />
            </a>
          </div>
        </div>
        <p className="contact-note">{t('contact.note')}</p>
      </div>
    </div>
  )
}
