import { AppError } from '@/lib/errors'
import { getSessionAuth, type AuthContext } from './session'

/** API 用：未登录抛统一 UNAUTHORIZED。 */
export async function requireUser(): Promise<AuthContext> {
  const auth = await getSessionAuth()
  if (!auth) throw new AppError('UNAUTHORIZED', 401, 'Unauthorized')
  return auth
}
