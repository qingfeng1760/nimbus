/**
 * 开发工具：把 assets/showcase/<slug>/cover.svg 光栅化为 1200×750 的 cover.jpg。
 * 只在首次准备作品源图时使用；之后源图就是 assets/showcase/<slug>/cover.jpg。
 */
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

async function main() {
  const showcaseDir = path.join('assets', 'showcase')
  const slugs = fs.readdirSync(showcaseDir).filter((d) =>
    fs.existsSync(path.join(showcaseDir, d, 'cover.svg')),
  )
  for (const slug of slugs) {
    const svgPath = path.join(showcaseDir, slug, 'cover.svg')
    const jpgPath = path.join(showcaseDir, slug, 'cover.jpg')
    await sharp(fs.readFileSync(svgPath))
      .resize(1200, 750, { fit: 'cover' })
      .jpeg({ quality: 88, mozjpeg: true })
      .toFile(jpgPath)
    console.log(`cover.jpg  ${slug}  ${(fs.statSync(jpgPath).size / 1024).toFixed(0)} KB`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
