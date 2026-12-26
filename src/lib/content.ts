import manifestJson from '../../content/image-manifest.json'
import { showcaseItems } from '../../content/showcase'
import type { ImageManifestEntry, ShowcaseCardItem, ShowcaseItem } from '@/types/showcase'

const manifest = manifestJson as Record<string, ImageManifestEntry>

const IMAGE_WIDTHS = [480, 960, 1600] as const
const FALLBACK_BLUR =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 10%22%3E%3Crect width=%2216%22 height=%2210%22 fill=%22%23EAF1FF%22/%3E%3C/svg%3E'

export function enrichShowcaseItem(item: ShowcaseItem): ShowcaseCardItem {
  const entry = manifest[item.slug]
  return {
    ...item,
    coverBase: item.cover,
    blur: entry?.blur ?? FALLBACK_BLUR,
    width: entry?.width ?? 1200,
    height: entry?.height ?? 750,
    palette: entry?.palette ?? [],
  }
}

/** 全部作品（按 order 升序）；构建期常量，页面直接 import，不走接口。 */
export function getAllShowcases(): ShowcaseCardItem[] {
  return [...showcaseItems].sort((a, b) => a.order - b.order).map(enrichShowcaseItem)
}

/** 精选作品（featured，按 order 升序）。 */
export function getFeaturedShowcases(): ShowcaseCardItem[] {
  return getAllShowcases().filter((item) => item.featured)
}

export function getShowcaseBySlug(slug: string): ShowcaseCardItem | undefined {
  const item = showcaseItems.find((entry) => entry.slug === slug)
  return item ? enrichShowcaseItem(item) : undefined
}

export function isKnownSlug(slug: string): boolean {
  return showcaseItems.some((entry) => entry.slug === slug)
}

export function showcaseSrcSet(base: string, ext: 'avif' | 'webp'): string {
  return IMAGE_WIDTHS.map((w) => `${base}-${w}.${ext} ${w}w`).join(', ')
}

export const COVER_SIZES = '(min-width: 1024px) 360px, (min-width: 768px) 45vw, 92vw'
