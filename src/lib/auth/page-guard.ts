import { redirect } from 'next/navigation'
import { getSessionAuth } from './session'

/** 页面用：/me 需要登录，否则 302 到登录页并带上 next。 */
export async function requirePageUser() {
  const auth = await getSessionAuth()
  if (!auth) redirect('/login?next=%2Fme')
  return auth
}
