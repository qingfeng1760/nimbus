import { Suspense } from 'react'
import { buildMetadata } from '@/lib/metadata'
import { VerifyView } from '@/components/verify-view'

export const metadata = buildMetadata({
  titleKey: 'meta.verify.title',
  descriptionKey: 'meta.verify.description',
  path: '/verify',
  og: 'login',
  noindex: true,
})

export default function VerifyPage() {
  return (
    <Suspense
      fallback={
        <main id="main" className="verify-page">
          <div className="verify-card" />
        </main>
      }
    >
      <VerifyView />
    </Suspense>
  )
}
