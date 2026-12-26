import type { NextRequest } from 'next/server'
import { withRoute, json } from '@/lib/http'
import { AppError } from '@/lib/errors'
import { parseWeatherQuery } from '@/lib/validation'
import { getWeatherByCity, getWeatherByCoordinates } from '@/lib/weather'
import { consumeRateLimit, LIMITS } from '@/lib/rate-limit'
import { getClientIp } from '@/lib/ip'

export const runtime = 'nodejs'

/**
 * 天气代理：`?lat&lon` 或 `?city=`。
 * 坐标/城市只用于这一次上游请求：不写日志、不落库（withRoute 只记 route/method/status）。
 */
export const GET = withRoute(async (request: NextRequest) => {
  const ip = getClientIp(request)
  const limit = await consumeRateLimit(`weather:ip:${ip}`, LIMITS.weatherIp)
  if (!limit.allowed) {
    throw new AppError('RATE_LIMITED', 429, 'Too many weather requests', { retryAfter: limit.retryAfter })
  }

  const query = parseWeatherQuery(request.nextUrl.searchParams)
  const result =
    'city' in query
      ? await getWeatherByCity(query.city)
      : await getWeatherByCoordinates(query.lat, query.lon)

  return json(result, { headers: { 'Cache-Control': 'no-store' } })
})