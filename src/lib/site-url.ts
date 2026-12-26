export const PRODUCTION_SITE_ORIGIN = 'https://nimbus.icu'
export const LOCAL_SITE_ORIGIN = 'http://localhost:3000'

function parseOrigin(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/**
 * 站点绝对地址的唯一来源。
 *
 * 生产构建（NODE_ENV=production）绝不允许把 localhost / 127.0.0.1 固化进
 * 预渲染的 HTML、robots、sitemap 和 OG 图：即使本机 .env.local 还留着开发地址，
 * 也自动回退到正式域名。开发环境仍使用本机地址，方便 localhost 调试。
 */
export function resolveSiteOrigin(
  siteUrl: string | undefined = process.env.SITE_URL,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
  const origin = parseOrigin(siteUrl)
  const isLocal = origin === null || origin === LOCAL_SITE_ORIGIN || /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)

  if (nodeEnv === 'production') {
    if (isLocal || origin === null) return PRODUCTION_SITE_ORIGIN
    return origin
  }
  return origin ?? LOCAL_SITE_ORIGIN
}
