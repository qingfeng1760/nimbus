#!/usr/bin/env node
/**
 * 构建后校验：预渲染 HTML、robots.txt、sitemap.xml 里不能出现本机地址。
 * 生产域名只允许 https://nimbus.icu（或显式配置的非本机 SITE_URL）。
 */
import fs from 'node:fs'
import path from 'node:path'

const appDir = path.join('.next', 'server', 'app')
const required = ['index.html', 'robots.txt.body', 'sitemap.xml.body']
const forbidden = [/\blocalhost(?::\d+)?\b/i, /\b127\.0\.0\.1(?::\d+)?\b/]

function walk(dir) {
  const entries = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) entries.push(...walk(full))
    else if (entry.name.endsWith('.html') || entry.name.endsWith('.body')) entries.push(full)
  }
  return entries
}

if (!fs.existsSync(appDir)) {
  console.error(`✗ 找不到构建产物目录：${appDir}`)
  process.exit(1)
}

for (const name of required) {
  if (!fs.existsSync(path.join(appDir, name))) {
    console.error(`✗ 构建产物缺少 ${path.join(appDir, name)}`)
    process.exit(1)
  }
}

const failures = []
for (const file of walk(appDir)) {
  const text = fs.readFileSync(file, 'utf8')
  for (const pattern of forbidden) {
    if (pattern.test(text)) {
      failures.push(`${file} 含 ${pattern}`)
      break
    }
  }
}

if (failures.length > 0) {
  console.error('✗ 预渲染产物里仍含本机地址，拒绝发布：')
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

const sitemap = fs.readFileSync(path.join(appDir, 'sitemap.xml.body'), 'utf8')
const projectUrls = (sitemap.match(/\/projects\/[a-z0-9-]+\//g) ?? []).length
if (projectUrls < 8) {
  console.error(`✗ sitemap 只包含 ${projectUrls} 个作品页，期望 8 个`)
  process.exit(1)
}

console.log('✓ 预渲染 HTML / robots / sitemap 均不含 localhost，且包含 8 个作品页')
