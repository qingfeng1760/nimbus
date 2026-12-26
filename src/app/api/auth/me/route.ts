import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { getSessionAuth, toPublicUser } from '@/lib/auth/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = withRoute(async () => {
  const auth = await getSessionAuth()
  if (!auth) throw new AppError('UNAUTHORIZED', 401, 'Unauthorized')
  return json({ user: toPublicUser(auth.user) })
})
