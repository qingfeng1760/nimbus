export type ShowcaseItem = {
  /** 唯一，^[a-z0-9-]{2,64}$ */
  slug: string
  /** ≤ 60 字 */
  title: string
  /** ≤ 80 字 */
  summary: string
  /** /showcase/<slug>/cover ，由图片脚本生成多档 */
  cover: string
  /** 构建期生成的 LQIP data URI（由 lib/content 从 manifest 合并） */
  blur?: string
  /** 仅 http/https，或本站作品页干净地址 /projects/<slug>/ */
  targetUrl: string
  /** ≤ 4 个 */
  tags: string[]
  featured?: boolean
  order: number
  /** ISO 日期 */
  createdAt: string
}

export type ImageManifestEntry = {
  width: number
  height: number
  blur: string
  palette: string[]
  sourceHash: string
}

export type ShowcaseCardItem = ShowcaseItem & {
  coverBase: string
  blur: string
  width: number
  height: number
  palette: string[]
}
