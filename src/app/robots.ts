import type { MetadataRoute } from 'next'
import { resolveSiteOrigin } from '@/lib/site-url'

export default function robots(): MetadataRoute.Robots {
  const base = resolveSiteOrigin()
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/me', '/login'],
    },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  }
}
