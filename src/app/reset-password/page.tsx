import { Suspense } from 'react'
import { buildMetadata } from '@/lib/metadata'
import { ResetPasswordView } from '@/components/reset-password-view'

export const metadata = buildMetadata({
  titleKey: 'meta.reset.title',
  descriptionKey: 'meta.reset.description',
  path: '/reset-password',
  og: 'login',
  noindex: true,
})

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main id="main" className="verify-page">
          <div className="verify-card" />
        </main>
      }
    >
      <ResetPasswordView />
    </Suspense>
  )
}
