import { t } from '@/i18n'
import { SITE } from '@/lib/site'

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <p className="footer-copy">{t('footer.copyright')}</p>
        <div className="footer-links">
          <a href={SITE.githubUrl} target="_blank" rel="noopener noreferrer">
            {t('footer.github')}
          </a>
          <a href={`mailto:${SITE.email}`}>{t('footer.email')}</a>
          <span className="footer-badge">{t('footer.badge')}</span>
        </div>
      </div>
    </footer>
  )
}
