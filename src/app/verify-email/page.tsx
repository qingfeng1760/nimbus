import { Suspense } from 'react'
import { buildMetadata } from '@/lib/metadata'
import { EmailChangeView } from '@/components/email-change-view'

export const metadata = buildMetadata({
  titleKey: 'meta.confirmEmail.title',
  descriptionKey: 'meta.confirmEmail.description',
  path: '/verify-email',
  og: 'login',
  noindex: true,
})

export default function ConfirmEmailPage() {
  return (
    <Suspense
      fallback={
        <main id="main" className="verify-page">
          <div className="verify-card" />
        </main>
      }
    >
      <EmailChangeView />
    </Suspense>
  )
}