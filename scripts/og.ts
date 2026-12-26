/**
 * 构建期生成每页 OG 图（1200×630）：品牌蓝底 + 标题 + 小字域名。
 * 产物：public/og/<page>.png（提交入库，可离线直接引用）。
 */
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import './lib/env'
import { resolveSiteOrigin } from '../src/lib/site-url'

type OgPage = { name: string; title: string; subtitle: string }

const PAGES: OgPage[] = [
  { name: 'home', title: '把想法做成能跑的东西', subtitle: '前端工程 · 交互设计 · 性能优化' },
  { name: 'works', title: '作品', subtitle: '我做过的一些网站与实验' },
  { name: 'about', title: '关于我', subtitle: '前端工程师 / 独立开发者' },
  { name: 'contact', title: '联系我', subtitle: '合作、提问、或只是打个招呼' },
  { name: 'terms', title: '服务条款', subtitle: 'Nimbus 个人作品集' },
  { name: 'login', title: '登录 / 注册', subtitle: '登录后可以收藏喜欢的作品' },
  { name: 'me', title: '我的', subtitle: '收藏、账号安全与外观' },
  { name: 'project-wudao-blog', title: '雾岛博客', subtitle: '极简静态博客主题，为长文阅读让路。' },
  { name: 'project-aurora-ui', title: 'Aurora UI', subtitle: '一套克制的圆润组件库，暗色也好看。' },
  { name: 'project-weather-card', title: '天气卡片', subtitle: '把天气做成一张会呼吸的小卡片。' },
  { name: 'project-lumen-player', title: 'Lumen 播放器', subtitle: '本地优先的音乐播放器界面实验。' },
  { name: 'project-atlas-docs', title: 'Atlas 文档站', subtitle: '文档站生成器，0 配置开箱即用。' },
  { name: 'project-mint-board', title: 'Mint 工具面板', subtitle: '给团队用的轻量内网工具与看板。' },
  { name: 'project-prism-colors', title: 'Prism 配色实验室', subtitle: '从一张图里取出一套能用的色板。' },
  { name: 'project-tide-notes', title: 'Tide 笔记', subtitle: '离线优先的极简笔记，写完就同步。' },
]

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function svgFor(title: string, subtitle: string, host: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2F6FEF"/><stop offset="1" stop-color="#1A44C2"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <circle cx="1010" cy="110" r="250" fill="#FFFFFF" opacity=".08"/>
  <circle cx="1120" cy="480" r="160" fill="#FFFFFF" opacity=".07"/>
  <circle cx="80" cy="560" r="130" fill="#FFFFFF" opacity=".05"/>
  <rect x="72" y="64" width="34" height="34" rx="11" fill="#FFFFFF"/>
  <text x="89" y="88" text-anchor="middle" font-family="Inter, sans-serif" font-size="20" font-weight="700" fill="#1A44C2">N</text>
  <text x="120" y="89" font-family="Inter, sans-serif" font-size="24" font-weight="700" fill="#FFFFFF">Nimbus</text>
  <text x="1128" y="90" text-anchor="end" font-family="Inter, sans-serif" font-size="20" fill="#FFFFFF" opacity=".72">个人作品集</text>
  <text x="72" y="322" font-family="'Noto Sans CJK SC','Noto Sans SC','PingFang SC',sans-serif" font-size="70" font-weight="700" fill="#FFFFFF">${esc(title)}</text>
  <rect x="72" y="352" width="72" height="6" rx="3" fill="#FFFFFF" opacity=".55"/>
  <text x="72" y="408" font-family="'Noto Sans CJK SC','Noto Sans SC','PingFang SC',sans-serif" font-size="27" fill="#FFFFFF" opacity=".86">${esc(subtitle)}</text>
  <text x="1128" y="570" text-anchor="end" font-family="Inter, sans-serif" font-size="22" fill="#FFFFFF" opacity=".66">${esc(host)}</text>
</svg>`
}

async function main() {
  // OG 图是随生产构建发布的资产，不能让本机 .env.local 的 localhost 带进分享图。
  const siteUrl = resolveSiteOrigin(process.env.SITE_URL, 'production')
  let host = 'nimbus.example'
  try {
    host = new URL(siteUrl).host
  } catch {
    /* 保留默认值 */
  }
  fs.mkdirSync(path.join('public', 'og'), { recursive: true })
  for (const page of PAGES) {
    const file = path.join('public', 'og', `${page.name}.png`)
    await sharp(Buffer.from(svgFor(page.title, page.subtitle, host)))
      .png({ compressionLevel: 9 })
      .toFile(file)
    console.log(`✓ og/${page.name}.png  ${(fs.statSync(file).size / 1024).toFixed(0)} KB`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
