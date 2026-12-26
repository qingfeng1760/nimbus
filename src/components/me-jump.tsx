'use client'

import { t } from '@/i18n'

const BASE_JUMPS = [
  { target: 'sec-fav', key: 'me.jumpFav' },
  { target: 'sec-security', key: 'me.jumpSecurity' },
  { target: 'sec-appearance', key: 'me.jumpAppearance' },
] as const

const ADMIN_JUMP = { target: 'sec-admin', key: 'me.jumpAdmin' } as const

/** /me 的页内快捷跳转（不改变 URL hash，避免影响路由）。 */
export function MeJump({ showAdmin = false }: { showAdmin?: boolean }) {
  const jumps = showAdmin ? [...BASE_JUMPS, ADMIN_JUMP] : BASE_JUMPS
  return (
    <div className="me-jump" role="navigation" aria-label={t('me.jumpLabel')}>
      {jumps.map((jump) => (
        <button
          key={jump.target}
          type="button"
          className="chip"
          onClick={() => {
            document.getElementById(jump.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
        >
          {t(jump.key)}
        </button>
      ))}
    </div>
  )
}
