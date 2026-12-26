import { Suspense } from 'react'
import { buildMetadata } from '@/lib/metadata'
import { AuthView } from '@/components/auth-view'

export const metadata = buildMetadata({
  titleKey: 'meta.login.title',
  descriptionKey: 'meta.login.description',
  path: '/login',
  og: 'login',
  noindex: true,
})

export default function LoginPage() {
  return (
    <Suspense fallback={<main id="main" className="auth-page"><div className="auth-shell" /></main>}>
      <AuthView />
    </Suspense>
  )
}
