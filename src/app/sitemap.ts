import type { MetadataRoute } from 'next'
import { SITE } from '@/lib/site'
import { resolveSiteOrigin } from '@/lib/site-url'
import { showcaseItems } from '../../content/showcase'

export default function sitemap(): MetadataRoute.Sitemap {
  const base = resolveSiteOrigin()
  const lastModified = new Date(SITE.lastUpdated)
  const routes: { path: string; priority: number }[] = [
    { path: '/', priority: 1 },
    { path: '/works', priority: 0.9 },
    { path: '/about', priority: 0.7 },
    { path: '/contact', priority: 0.6 },
    { path: '/terms', priority: 0.3 },
    ...showcaseItems.map((item) => ({
      path: `/projects/${item.slug}/`,
      priority: 0.6,
    })),
  ]
  return routes.map((route) => ({
    url: `${base}${route.path}`,
    lastModified,
    changeFrequency: 'monthly',
    priority: route.priority,
  }))
}
