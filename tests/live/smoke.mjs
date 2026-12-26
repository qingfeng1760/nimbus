#!/usr/bin/env node
/**
 * Nimbus live 只读公开冒烟。
 *
 * 覆盖：/healthz、首页/works/about/login、8 个子项目干净地址与 OG 元数据、
 * 主要 CSS/JS/音频头部、Lumen 音频 Range 206、天气接口、8 张 OG 封面图。
 * 全程只看 GET/HEAD/Range，不登录、不写数据，也不需要浏览器。
 *
 * 用法：BASE_URL=http://127.0.0.1:3100 node tests/live/smoke.mjs
 */
import {
  BASE_URL,
  apiErrorDetail,
  check,
  fetchJson,
  fetchText,
  reportAndExit,
  request,
  section,
} from './lib.mjs'

const PUBLIC_PAGES = ['/', '/works', '/about', '/login']

const PROJECTS = [
  'wudao-blog',
  'aurora-ui',
  'weather-card',
  'lumen-player',
  'atlas-docs',
  'mint-board',
  'prism-colors',
  'tide-notes',
]

/** 目前由页面引用的主要独立静态资源（另外两个子项目为内联资源）。 */
const STATIC_ASSETS = [
  '/projects/nimbus-nav.js',
  '/projects/aurora-ui/aurora-ui.css',
  '/projects/aurora-ui/aurora-ui.js',
  '/projects/atlas-docs/atlas.css',
  '/projects/atlas-docs/app.js',
  '/projects/atlas-docs/vendor/md.js',
  '/projects/weather-card/weather-card.css',
  '/projects/weather-card/weather-card.js',
  '/projects/mint-board/mint-board.css',
  '/projects/mint-board/mint-board.js',
  '/projects/tide-notes/tide-notes.css',
  '/projects/tide-notes/tide-notes.js',
]

const AUDIO_FILES = [
  '/projects/lumen-player/audio/song18-crystal-cave.mp3',
  '/projects/lumen-player/audio/cyberpunk-moonlight-sonata.mp3',
  '/projects/lumen-player/audio/8bit-bossa.mp3',
]

function headOf(html) {
  const match = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)
  return match ? match[1] : html.slice(0, 30_000)
}

function attr(tag, name) {
  const pattern = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`,
    'i',
  )
  const match = tag.match(pattern)
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null
}

function metaContent(head, key) {
  const target = key.toLowerCase()
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const prop = attr(tag, 'property') ?? attr(tag, 'name')
    if (prop && prop.toLowerCase() === target) return attr(tag, 'content') ?? ''
  }
  return null
}

function canonicalHref(head) {
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attr(tag, 'rel') ?? '').toLowerCase().split(/\s+/)
    if (rel.includes('canonical')) return attr(tag, 'href')
  }
  return null
}

async function main() {
  console.log(`\n▶ Nimbus live smoke（只读）：${BASE_URL}`)

  section('健康检查与公开页面')
  try {
    const health = await fetchJson('/healthz')
    const ok = health.status === 200 && health.data?.status === 'ok' && health.data?.db === 'ok'
    check(
      'GET /healthz → 200 且 status/db=ok',
      ok,
      health.status === 200 ? JSON.stringify(health.data) : JSON.stringify({ status: health.status, body: health.data }),
    )
  } catch (error) {
    check('GET /healthz → 200 且 status/db=ok', false, error?.message ?? String(error))
  }

  for (const path of PUBLIC_PAGES) {
    try {
      const result = await fetchText(path)
      check(`GET ${path} → 200`, result.status === 200 && result.text.length > 0, `status=${result.status}`)
    } catch (error) {
      check(`GET ${path} → 200`, false, error?.message ?? String(error))
    }
  }

  section('SEO 元信息不再含 localhost')
  for (const path of [...PUBLIC_PAGES, '/robots.txt', '/sitemap.xml']) {
    try {
      const result = await fetchText(path)
      check(
        `${path} 不含 localhost / 127.0.0.1`,
        result.status === 200 && !/\blocalhost(?::\d+)?\b|\b127\.0\.0\.1\b/i.test(result.text),
        `status=${result.status}`,
      )
    } catch (error) {
      check(`${path} 不含 localhost / 127.0.0.1`, false, error?.message ?? String(error))
    }
  }

  try {
    const sitemap = await fetchText('/sitemap.xml')
    const projectCount = (sitemap.text.match(/\/projects\/[a-z0-9-]+\//g) ?? []).length
    check('sitemap 包含 8 个作品页', sitemap.status === 200 && projectCount >= 8, `count=${projectCount}`)
  } catch (error) {
    check('sitemap 包含 8 个作品页', false, error?.message ?? String(error))
  }

  section('8 个子项目页面与分享元数据')
  for (const slug of PROJECTS) {
    const pagePath = `/projects/${slug}/`
    try {
      const index = await fetchText(pagePath)
      check(`${slug}: ${pagePath} → 200`, index.status === 200, `status=${index.status}`)
      if (index.status !== 200) continue

      const head = headOf(index.text)
      const ogTitle = metaContent(head, 'og:title')?.trim() ?? ''
      const twitterCard = metaContent(head, 'twitter:card')?.trim() ?? ''
      check(
        `${slug}: head 含 og:title 与 twitter:card`,
        ogTitle !== '' && twitterCard !== '',
        `og:title=${JSON.stringify(ogTitle)} twitter:card=${JSON.stringify(twitterCard)}`,
      )

      const canonical = canonicalHref(head)
      let canonicalOK = false
      let canonicalDetail = '缺少 link rel=canonical'
      if (canonical) {
        try {
          const resolved = new URL(canonical, `${BASE_URL}/`)
          canonicalOK = resolved.pathname === pagePath
          canonicalDetail = canonical
        } catch {
          canonicalOK = false
          canonicalDetail = `canonical 不是合法 URL：${canonical}`
        }
      }
      check(`${slug}: canonical 指向规范作品页地址`, canonicalOK, canonicalDetail)

      const ogImage = metaContent(head, 'og:image')?.trim() ?? ''
      let ogImageOK = false
      if (ogImage) {
        try {
          ogImageOK = new URL(ogImage, `${BASE_URL}/`).pathname === `/og/project-${slug}.png`
        } catch {
          ogImageOK = false
        }
      }
      check(
        `${slug}: og:image 指向 /og/project-${slug}.png`,
        ogImageOK,
        ogImage || '缺少 og:image',
      )

      const legacy = await request(`/projects/${slug}/index.html`)
      const location = legacy.headers.get('location') ?? ''
      check(
        `${slug}: 旧 index.html 地址 301 到 ${pagePath}`,
        legacy.status === 301 && new URL(location, `${BASE_URL}/`).pathname === pagePath,
        `status=${legacy.status} location=${location || 'missing'}`,
      )
    } catch (error) {
      check(`${slug}: ${pagePath} → 200`, false, error?.message ?? String(error))
    }
  }

  section('8 张 OG 封面图')
  for (const slug of PROJECTS) {
    const imagePath = `/og/project-${slug}.png`
    try {
      const response = await request(imagePath)
      const contentType = response.headers.get('content-type') ?? ''
      const bytes = await response.arrayBuffer()
      check(
        `${imagePath} → 200 image/png`,
        response.status === 200 && contentType.toLowerCase().includes('image/png') && bytes.byteLength > 1_000,
        `status=${response.status} type=${contentType || 'missing'} bytes=${bytes.byteLength}`,
      )
    } catch (error) {
      check(`${imagePath} → 200 image/png`, false, error?.message ?? String(error))
    }
  }

  section('主要静态资源（CSS / JS）')
  for (const path of STATIC_ASSETS) {
    try {
      const result = await fetchText(path)
      check(`${path} → 200 且非空`, result.status === 200 && result.text.length > 0, `status=${result.status} chars=${result.text.length}`)
    } catch (error) {
      check(`${path} → 200 且非空`, false, error?.message ?? String(error))
    }
  }

  section('音频资源与 Lumen Range')
  for (const path of AUDIO_FILES) {
    const name = path.split('/').pop()
    try {
      let result = await request(path, { method: 'HEAD' })
      let via = 'HEAD'
      // 个别静态服务器不实现 HEAD；退回 1 字节 Range，避免为探活下载整首歌。
      if (result.status === 405 || result.status === 501) {
        result = await request(path, { headers: { Range: 'bytes=0-0' } })
        via = 'GET Range'
      }
      const contentType = (result.headers.get('content-type') ?? '').toLowerCase()
      const length = Number(result.headers.get('content-length') ?? '0')
      check(
        `音频 ${name} 可取（${via}，得到头部）`,
        (result.status === 200 || result.status === 206) &&
          contentType.startsWith('audio/') &&
          Number.isFinite(length) &&
          length > 0,
        `status=${result.status} type=${contentType || 'missing'} length=${length}`,
      )
      if (result.body) await result.body.cancel().catch(() => {})
    } catch (error) {
      check(`音频 ${name} 可取`, false, error?.message ?? String(error))
    }
  }

  {
    const audioPath = AUDIO_FILES[0]
    try {
      const probe = await request(audioPath, { headers: { Range: 'bytes=0-1023' } })
      check(
        'Lumen 音频 Range: bytes=0-1023 → 206',
        probe.status === 206,
        `status=${probe.status} accept-ranges=${probe.headers.get('accept-ranges') || 'missing'}`,
      )
      const contentRange = probe.headers.get('content-range') ?? ''
      check(
        'Range 响应含 content-range: bytes 0-1023/<总长>',
        /^bytes 0-1023\/\d+$/.test(contentRange),
        contentRange || '缺少 content-range',
      )
      let byteLength = 0
      if (probe.status === 206) {
        byteLength = (await probe.arrayBuffer()).byteLength
      } else if (probe.body) {
        await probe.body.cancel().catch(() => {})
      }
      check('Range 响应体为 1024 字节', byteLength === 1024, `bytes=${byteLength}`)
    } catch (error) {
      check('Lumen 音频 Range: bytes=0-1023 → 206', false, error?.message ?? String(error))
    }
  }

  section('天气接口')
  const weatherPath = `/api/weather?city=${encodeURIComponent('杭州')}`
  try {
    const result = await fetchJson(weatherPath)
    check(
      'GET /api/weather?city=杭州 → 200',
      result.status === 200,
      apiErrorDetail(result),
    )
    if (result.status === 200) {
      const place = result.data?.place
      check(
        '天气 place.name 有值',
        typeof place?.name === 'string' && place.name.trim().length > 0,
        JSON.stringify(place ?? null),
      )
    }
  } catch (error) {
    check('GET /api/weather?city=杭州 → 200', false, error?.message ?? String(error))
  }

  console.log('\n说明：本次全部为公开只读请求，未登录、未写数据。')
}

main()
  .catch((error) => {
    console.error('\nFATAL', error)
    check('smoke 脚本执行', false, error?.message ?? String(error))
  })
  .finally(() => {
    reportAndExit()
  })
