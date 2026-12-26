import Link from 'next/link'
import { eq } from 'drizzle-orm'
import { requirePageUser } from '@/lib/auth/page-guard'
import { getDb } from '@/lib/db'
import { emailChangeRequests } from '@/lib/db/schema'
import { getUserFavoriteCards } from '@/lib/favorites'
import { buildMetadata } from '@/lib/metadata'
import { formatDate } from '@/lib/format'
import { t, tf } from '@/i18n'
import { ShowcaseCard } from '@/components/showcase-card'
import { MeJump } from '@/components/me-jump'
import { PasswordForm } from '@/components/password-form'
import { EmailForm } from '@/components/email-form'
import { AppearancePanel } from '@/components/appearance-panel'
import { AdminGuestbook } from '@/components/admin-guestbook'
import { LogoutButton } from '@/components/logout-button'
import { IconArrowRight } from '@/components/icons'

export const dynamic = 'force-dynamic'

export const metadata = buildMetadata({
  titleKey: 'meta.me.title',
  descriptionKey: 'meta.me.description',
  path: '/me',
  og: 'me',
  noindex: true,
})

export default async function MePage() {
  const { user } = await requirePageUser()
  const favorites = await getUserFavoriteCards(user.id)
  const initial = (user.displayName || user.username).slice(0, 1).toUpperCase()
  const isAdmin = user.role === 'admin'
  const db = await getDb()
  const pendingEmailRows = await db
    .select({ newEmail: emailChangeRequests.newEmail })
    .from(emailChangeRequests)
    .where(eq(emailChangeRequests.userId, user.id))
    .limit(1)
  const pendingEmail = pendingEmailRows[0]?.newEmail ?? null

  return (
    <div className="container page-wrap">
      <header className="profile">
        <span className="avatar avatar--lg" aria-hidden="true">
          {initial}
        </span>
        <div>
          <h1 className="profile-name">{user.username}</h1>
          <p className="profile-meta">
            {tf('me.profileMeta', { date: formatDate(user.createdAt), count: favorites.length })}
          </p>
        </div>
      </header>

      <MeJump showAdmin={isAdmin} />

      <section className="me-section" id="sec-fav" aria-labelledby="me-fav-title">
        <div className="section-head">
          <h2 id="me-fav-title">{t('me.favTitle')}</h2>
          <Link className="more-link" href="/works">
            <span className="more-go">
              {t('me.favGoWorks')}
              <IconArrowRight />
            </span>
          </Link>
        </div>
        {favorites.length > 0 ? (
          <div id="meFavGrid" className="works-grid works-grid--me">
            {favorites.map((item) => (
              <ShowcaseCard key={item.slug} item={item} initialFavorited />
            ))}
          </div>
        ) : (
          <div className="empty" id="meEmpty">
            <p className="empty-title">{t('me.favEmptyTitle')}</p>
            <p className="empty-desc">{t('me.favEmptyDesc')}</p>
            <Link className="btn btn-primary" href="/works">
              {t('me.favEmptyCta')}
            </Link>
          </div>
        )}
      </section>

      <section className="me-section" id="sec-security" aria-labelledby="me-security-title">
        <h2 id="me-security-title">{t('me.securityTitle')}</h2>
        <EmailForm currentEmail={user.email ?? null} pendingEmail={pendingEmail} />
        <h3 className="me-subhead">{t('me.passwordTitle')}</h3>
        <PasswordForm />
      </section>

      <section className="me-section" id="sec-appearance" aria-labelledby="me-appearance-title">
        <h2 id="me-appearance-title">{t('me.appearanceTitle')}</h2>
        <div className="panel">
          <p className="panel-desc">{t('theme.desc')}</p>
          <AppearancePanel />
        </div>
      </section>

      {isAdmin ? (
        <section className="me-section" id="sec-admin" aria-labelledby="me-admin-title">
          <h2 id="me-admin-title">{t('admin.gbTitle')}</h2>
          <div className="panel">
            <p className="panel-desc">{t('admin.gbDesc')}</p>
            <AdminGuestbook />
          </div>
        </section>
      ) : null}

      <section className="me-section me-logout">
        <LogoutButton />
        <p className="muted" style={{ fontSize: '13px' }}>
          {t('me.deleteNotePrefix')}
          <Link className="link" href="/contact">
            {t('me.deleteNoteLink')}
          </Link>
          {t('me.deleteNoteSuffix')}
        </p>
      </section>
    </div>
  )
}
