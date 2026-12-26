import type { NextRequest } from 'next/server'
import { withRoute, noContent } from '@/lib/http'
import { assertSameOrigin } from '@/lib/validation'
import { clearSessionCookie, destroyCurrentSession, getSessionAuth } from '@/lib/auth/session'
import { clearAppearanceCookies } from '@/lib/appearance-cookie'
import { getClientIp } from '@/lib/ip'
import { recordAudit } from '@/lib/audit'

export const runtime = 'nodejs'

export const POST = withRoute(async (request: NextRequest) => {
  assertSameOrigin(request)
  const auth = await getSessionAuth()
  if (auth) {
    await recordAudit({
      userId: auth.user.id,
      action: 'logout',
      ip: getClientIp(request),
      ua: request.headers.get('user-agent'),
    })
  }
  await destroyCurrentSession()
  const response = noContent()
  clearSessionCookie(response, request)
  // 退出登录把 theme 与 nimbus_accent 一起清掉，避免游客残留上一账号的外观。
  clearAppearanceCookies(response, request)
  return response
})
