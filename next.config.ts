import type { NextConfig } from 'next'
import { showcaseItems } from './content/showcase'

const isDev = process.env.NODE_ENV !== 'production'
const projectSlugs = showcaseItems.map((item) => item.slug)

/*
 * CSP 说明（重要取舍，见 docs/reports/known-issues.md）：
 * - Next.js App Router 的静态产物会把 RSC hydration 数据写成内联 <script>；
 *   在静态页里无法逐请求发 nonce。CSP 规范规定：只要出现 hash 或 nonce，'unsafe-inline' 就会被忽略，
 *   因此不能“哈希 + unsafe-inline”并存（那样 Next 的内联脚本全部被拦，页面空白）。
 * - 结果：script-src 使用 'self' 'unsafe-inline'（开发模式再加 'unsafe-eval'）。
 *   主题脚本仍由 sha256 在构建日志/测试中校验，但不在 CSP 里以 hash 形式出现。
 * - 其他指令保持严格：default-src 'self'、frame-ancestors 'none'、object-src 'none' 等。
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
  // Lumen 的本地文件用同源 blob: URL 播放（不上传）；否则会被 default-src 'self' 拦掉。
  "media-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "manifest-src 'self'",
].join('; ')

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // geolocation 仅本站自己可用（天气卡片的"使用我的位置"，见《方案》3.3）；其他能力继续禁用
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
]

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ['@node-rs/argon2', '@electric-sql/pglite', 'postgres'],
  // 作品页统一使用带尾斜杠的干净地址（/projects/<slug>/）。
  // 关闭 Next 默认的尾斜杠重定向，让下面的显式 301/rewrite 接管；主站自身
  // 的尾斜杠仍在这里显式重定向回无斜杠地址。
  skipTrailingSlashRedirect: true,
  async redirects() {
    return [
      ...projectSlugs.map((slug) => ({
        source: `/projects/${slug}/index.html`,
        destination: `/projects/${slug}/`,
        statusCode: 301 as const,
      })),
      { source: '/works/', destination: '/works', statusCode: 301 as const },
      { source: '/about/', destination: '/about', statusCode: 301 as const },
      { source: '/contact/', destination: '/contact', statusCode: 301 as const },
      { source: '/terms/', destination: '/terms', statusCode: 301 as const },
      { source: '/login/', destination: '/login', statusCode: 301 as const },
      { source: '/me/', destination: '/me', statusCode: 301 as const },
    ]
  },
  async rewrites() {
    return projectSlugs.map((slug) => ({
      source: `/projects/${slug}/`,
      destination: `/projects/${slug}/index.html`,
    }))
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        source: '/showcase/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/og/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ]
  },
}

export default nextConfig
