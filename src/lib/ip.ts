/**
 * 客户端 IP：只有部署在反向代理后（TRUST_PROXY=1）才信任代理写入的 X-Real-IP / X-Forwarded-For。
 * 直连部署时固定返回回环地址，避免客户端伪造头绕过限流。
 */
export function getClientIp(request: Request): string {
  if (process.env.TRUST_PROXY === '1') {
    const real = request.headers.get('x-real-ip')?.trim()
    if (real) return real
    const xff = request.headers.get('x-forwarded-for')
    if (xff) return xff.split(',')[0]?.trim() || '127.0.0.1'
  }
  return '127.0.0.1'
}
