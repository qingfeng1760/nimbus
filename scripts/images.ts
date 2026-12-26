/**
 * 图片管线：assets/showcase/<slug>/cover.jpg → public/showcase/<slug>/cover-{480,960,1600}.{avif,webp}
 * 同时生成 content/image-manifest.json（宽高 / 20px 模糊 LQIP / 色板 / 源图哈希）。
 * 用法：pnpm images（生成），pnpm images:check（只校验，构建前执行）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { showcaseItems } from '../content/showcase'
import type { ImageManifestEntry } from '../src/types/showcase'

const WIDTHS = [480, 960, 1600] as const
const MANIFEST_PATH = path.join('content', 'image-manifest.json')
const SOURCE_ROOT = path.join('assets', 'showcase')
const PUBLIC_ROOT = path.join('public', 'showcase')

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function outPath(slug: string, width: number, ext: 'avif' | 'webp'): string {
  return path.join(PUBLIC_ROOT, slug, `cover-${width}.${ext}`)
}

async function paletteOf(input: string): Promise<string[]> {
  const { data, info } = await sharp(input)
    .resize(24, 15, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const buckets = new Map<string, { r: number; g: number; b: number; n: number }>()
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const key = `${r >> 5}-${g >> 5}-${b >> 5}`
    const cur = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 }
    cur.r += r; cur.g += g; cur.b += b; cur.n += 1
    buckets.set(key, cur)
  }
  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 4)
    .map(({ r, g, b, n }) => {
      const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0')
      return `#${hex(r)}${hex(g)}${hex(b)}`
    })
}

function readManifest(): Record<string, ImageManifestEntry> {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as Record<string, ImageManifestEntry>
  } catch {
    return {}
  }
}

function outputsExist(slug: string): boolean {
  return WIDTHS.every((w) =>
    (['avif', 'webp'] as const).every((ext) => fs.existsSync(outPath(slug, w, ext))),
  )
}

async function generateOne(slug: string, source: string, hash: string): Promise<ImageManifestEntry> {
  const outDir = path.join(PUBLIC_ROOT, slug)
  fs.mkdirSync(outDir, { recursive: true })
  for (const width of WIDTHS) {
    const base = sharp(source).resize({ width, withoutEnlargement: true })
    await base.clone().avif({ quality: 55, effort: 4 }).toFile(outPath(slug, width, 'avif'))
    await base.clone().webp({ quality: 60 }).toFile(outPath(slug, width, 'webp'))
  }
  const meta = await sharp(source).metadata()
  const blurBuf = await sharp(source).resize(20).jpeg({ quality: 40 }).toBuffer()
  return {
    width: meta.width ?? 1200,
    height: meta.height ?? 750,
    blur: `data:image/jpeg;base64,${blurBuf.toString('base64')}`,
    palette: await paletteOf(source),
    sourceHash: hash,
  }
}

async function main() {
  const check = process.argv.includes('--check')
  const force = process.argv.includes('--force')
  const manifest = readManifest()
  let failed = false
  let generated = 0

  for (const item of showcaseItems) {
    const source = path.join(SOURCE_ROOT, item.slug, 'cover.jpg')
    if (!fs.existsSync(source)) {
      console.error(`✗ 缺少源图 ${source}`)
      failed = true
      continue
    }
    const hash = sha256(fs.readFileSync(source))
    const current = manifest[item.slug]
    const upToDate = !!current && current.sourceHash === hash && outputsExist(item.slug)

    if (check) {
      if (!upToDate) {
        console.error(`✗ ${item.slug} 的图片产物缺失或过期，请先运行 pnpm images`)
        failed = true
      }
      continue
    }

    if (upToDate && !force) {
      console.log(`↺ 跳过 ${item.slug}（未变化）`)
      continue
    }
    manifest[item.slug] = await generateOne(item.slug, source, hash)
    generated += 1
    console.log(`✓ 生成 ${item.slug}`)
  }

  if (check) {
    if (!failed) console.log(`✓ 图片产物与 manifest 校验通过（${showcaseItems.length} 件）`)
  } else {
    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`)
    console.log(`完成：新生成 ${generated} 件，manifest 共 ${Object.keys(manifest).length} 条`)
  }
  if (failed) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
