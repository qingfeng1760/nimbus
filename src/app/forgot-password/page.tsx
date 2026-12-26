import { Suspense } from 'react'
import { buildMetadata } from '@/lib/metadata'
import { ForgotPasswordView } from '@/components/forgot-password-view'

export const metadata = buildMetadata({
  titleKey: 'meta.forgot.title',
  descriptionKey: 'meta.forgot.description',
  path: '/forgot-password',
  og: 'login',
  noindex: true,
})

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <main id="main" className="verify-page">
          <div className="verify-card" />
        </main>
      }
    >
      <ForgotPasswordView />
    </Suspense>
  )
}
