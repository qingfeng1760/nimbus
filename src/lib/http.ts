import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { AppError } from './errors'
import { logError, logInfo, logWarn } from './logger'

type RouteHandler<C> = (request: NextRequest, context: C) => Promise<Response> | Response

function newRequestId(): string {
  return `r_${randomBytes(4).toString('hex')}`
}

/**
 * API 统一包装：requestId、结构化日志、AppError → JSON、未知错误 500 不回显堆栈。
 * 所有 /api 路由都必须用它包一层。
 */
export function withRoute<C>(handler: RouteHandler<C>): RouteHandler<C> {
  return async (request: NextRequest, context: C) => {
    const requestId = newRequestId()
    const startedAt = Date.now()
    const route = request.nextUrl.pathname
    const method = request.method
    try {
      const response = await handler(request, context)
      response.headers.set('x-request-id', requestId)
      if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store')
      logInfo({ requestId, route, method, status: response.status, ms: Date.now() - startedAt })
      return response
    } catch (error) {
      if (error instanceof AppError) {
        const body: Record<string, unknown> = {
          error: {
            code: error.code,
            message: error.message,
            requestId,
            ...(error.details ? error.details : {}),
          },
        }
        if (error.retryAfter != null) {
          ;(body.error as Record<string, unknown>).retryAfter = error.retryAfter
        }
        const headers = new Headers({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'x-request-id': requestId,
        })
        if (error.retryAfter != null && (error.status === 429 || error.status === 423)) {
          headers.set('Retry-After', String(error.retryAfter))
        }
        logWarn({
          requestId,
          route,
          method,
          status: error.status,
          ms: Date.now() - startedAt,
          code: error.code,
          message: error.message,
        })
        return new NextResponse(JSON.stringify(body), { status: error.status, headers })
      }
      logError({
        requestId,
        route,
        method,
        status: 500,
        ms: Date.now() - startedAt,
        message: error instanceof Error ? error.message : 'unknown error',
        stack: error instanceof Error ? error.stack : undefined,
      })
      return NextResponse.json(
        { error: { code: 'INTERNAL', message: 'Internal error', requestId } },
        { status: 500, headers: { 'Cache-Control': 'no-store', 'x-request-id': requestId } },
      )
    }
  }
}

/** JSON 响应：默认 no-store（鉴权相关响应不得被缓存）。 */
export function json(data: unknown, init: ResponseInit = {}): NextResponse {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json; charset=utf-8')
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-store')
  return new NextResponse(JSON.stringify(data), { ...init, headers })
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
}
