/**
 * 构建前内容校验：slug 唯一且合规、URL 协议、文案长度、tags、精选数量、
 * 封面源图 / 产物 / manifest 是否齐全。任一失败 exit 1 阻断构建。
 */
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { showcaseItems } from '../content/showcase'
import type { ImageManifestEntry } from '../src/types/showcase'

const WIDTHS = [480, 960, 1600] as const

/**
 * targetUrl：外链仅允许 http/https；站内只允许 /projects/<slug>/，
 * 且对应的 public/projects/<slug>/index.html 必须真实存在。
 */
const targetUrlSchema = z.string().refine((u) => {
  const internal = /^\/projects\/([a-z0-9-]+)\/$/.exec(u)
  if (internal) {
    return fs.existsSync(path.join('public', 'projects', internal[1], 'index.html'))
  }
  try {
    const p = new URL(u).protocol
    return p === 'http:' || p === 'https:'
  } catch {
    return false
  }
}, 'targetUrl 仅允许 http/https，或本站 /projects/<slug>/（文件需存在）')

const itemSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,64}$/, 'slug 仅允许小写字母、数字、连字符，长度 2–64'),
  title: z.string().min(1).max(60, '标题 ≤ 60 字'),
  summary: z.string().min(1).max(80, '一句话 ≤ 80 字'),
  cover: z.string().regex(/^\/showcase\/[a-z0-9-]+\/cover$/, 'cover 必须形如 /showcase/<slug>/cover'),
  targetUrl: targetUrlSchema,
  tags: z.array(z.string().min(1).max(16)).min(1).max(4, 'tags ≤ 4'),
  featured: z.boolean().optional(),
  order: z.number().int(),
  createdAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'createdAt 需为 YYYY-MM-DD'),
})

const manifestPath = path.join('content', 'image-manifest.json')
const manifest: Record<string, ImageManifestEntry> = fs.existsSync(manifestPath)
  ? (JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, ImageManifestEntry>)
  : {}

let errors = 0
const fail = (msg: string) => {
  errors += 1
  console.error(`✗ ${msg}`)
}

const seen = new Set<string>()
for (const [index, item] of showcaseItems.entries()) {
  const parsed = itemSchema.safeParse(item)
  if (!parsed.success) {
    parsed.error.issues.forEach((i) => fail(`items[${index}] ${i.path.join('.')}：${i.message}`))
    continue
  }
  if (seen.has(item.slug)) fail(`slug 重复：${item.slug}`)
  seen.add(item.slug)

  if (item.cover !== `/showcase/${item.slug}/cover`) fail(`${item.slug} 的 cover 路径与 slug 不一致`)
  if (Number.isNaN(Date.parse(item.createdAt))) fail(`${item.slug} 的 createdAt 不是有效日期`)

  const source = path.join('assets', 'showcase', item.slug, 'cover.jpg')
  if (!fs.existsSync(source)) fail(`${item.slug} 缺少源图 ${source}`)
  else if (fs.statSync(source).size > 2 * 1024 * 1024) fail(`${item.slug} 源图超过 2MB`)

  const entry = manifest[item.slug]
  if (!entry) fail(`${item.slug} 在 image-manifest.json 中没有记录（运行 pnpm images）`)
  else if (!entry.blur.startsWith('data:image/')) fail(`${item.slug} 的 blur 不是 data URI`)
  if (entry && (entry.width !== 1200 || entry.height !== 750)) {
    fail(`${item.slug} 源图尺寸应为 1200×750，实际 ${entry.width}×${entry.height}`)
  }
  for (const w of WIDTHS) {
    for (const ext of ['avif', 'webp'] as const) {
      const file = path.join('public', 'showcase', item.slug, `cover-${w}.${ext}`)
      if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
        fail(`${item.slug} 缺少图片产物 ${file}`)
      }
    }
  }
}

const featuredCount = showcaseItems.filter((i) => i.featured).length
if (featuredCount < 6 || featuredCount > 9) fail(`精选作品数量应为 6–9，当前 ${featuredCount}`)
if (showcaseItems.length === 0) fail('没有任何作品')

for (const slug of Object.keys(manifest)) {
  if (!seen.has(slug)) fail(`image-manifest.json 存在未定义的作品 ${slug}`)
}

if (errors > 0) {
  console.error(`\n内容校验失败：${errors} 个问题`)
  process.exit(1)
}
console.log(`✓ 内容校验通过：${showcaseItems.length} 件作品，其中精选 ${featuredCount} 件`)
