#!/usr/bin/env node
/**
 * 天气卡片定位流程验收（Playwright，需要安全上下文）。
 *
 * 覆盖：localhost/127.0.0.1 安全上下文 → 点击“使用我的位置” → 同意面板
 *      （含 Open-Meteo / BigDataCloud 说明）→ 同意并定位 → 卡片 ready →
 *      中文城市名（杭州市）→ 两处署名链接的 target/rel/显示。
 *
 * 真实城市名依赖服务端访问 BigDataCloud：
 * - 默认：反查失败、卡片回退显示「当前位置」时报告 INCONCLUSIVE（退出码 2），
 *   不伪装成功；其余网络/上游错误仍然 FAIL。
 * - ALLOW_REAL_BDC=1：强制要求中文城市名（且为杭州），回退/失败都 FAIL。
 *   正式验收请带这个变量运行。
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:3100 ALLOW_REAL_BDC=1 node tests/live/geo.mjs
 *   PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chrome ALLOW_REAL_BDC=1 ...
 */
import {
  BASE_URL,
  SITE_ORIGIN,
  check,
  inconclusive,
  isLocalTarget,
  launchBrowser,
  newBrowserContext,
  reportAndExit,
  section,
} from './lib.mjs'

const CARD_PATH = '/projects/weather-card/'
const GEOLOCATION = { latitude: 30.2741, longitude: 120.1551 }

async function textOf(page, selector) {
  try {
    return (await page.locator(selector).first().innerText()).trim()
  } catch {
    return ''
  }
}

async function main() {
  console.log(`\n▶ Nimbus live geo：${BASE_URL}`)
  section('定位前置条件')

  let base
  try {
    base = new URL(BASE_URL)
  } catch {
    check('BASE_URL 为合法 URL', false, BASE_URL)
    return
  }

  if (!isLocalTarget() && base.protocol !== 'https:' && process.env.ALLOW_REMOTE !== '1') {
    check(
      '定位流程需要 localhost/127.0.0.1 安全上下文',
      false,
      `BASE_URL=${BASE_URL} 既不是本机也不是 HTTPS；请使用本机服务（或设置 ALLOW_REMOTE=1 使用 HTTPS 测试站）`,
    )
    return
  }

  let browser
  try {
    browser = await launchBrowser()
    const context = await newBrowserContext(browser, {
      origin: SITE_ORIGIN,
      permissions: ['geolocation'],
      geolocation: GEOLOCATION,
      locale: 'zh-CN',
      viewport: { width: 1280, height: 900 },
    })
    const page = await context.newPage()

    const weatherResponses = []
    page.on('response', (response) => {
      if (response.url().includes('/api/weather')) {
        weatherResponses.push({ url: response.url(), status: response.status() })
      }
    })

    await page.goto(`${BASE_URL}${CARD_PATH}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    })

    const secureContext = await page.evaluate(() => window.isSecureContext)
    const secureOK = check(
      '页面处于安全上下文（window.isSecureContext）',
      secureContext === true,
      `isSecureContext=${secureContext}`,
    )
    if (!secureOK) {
      const hint = await textOf(page, '#hint')
      check('非安全上下文下定位按钮给出 HTTPS 提示', /HTTPS/.test(hint), hint || '无提示')
      return
    }

    await page.locator('#locate-btn').click()
    const consentVisible = await page
      .locator('#consent')
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(() => true)
      .catch(() => false)
    const hintAfterClick = await textOf(page, '#hint')
    check('点击“使用我的位置”后打开同意面板', consentVisible, consentVisible ? '' : `hint=${hintAfterClick}`)
    if (!consentVisible) return

    const consentText = (await page.locator('#consent').innerText().catch(() => '')).replace(
      /\s+/g,
      ' ',
    )
    check(
      '同意面板文案含 Open-Meteo 与 BigDataCloud',
      consentText.includes('Open-Meteo') && consentText.includes('BigDataCloud'),
      consentText.slice(0, 180),
    )

    await page.locator('#consent-accept').click()

    const settled = await page
      .waitForFunction(
        () => {
          const state = document.querySelector('#board')?.getAttribute('data-state')
          return state === 'ready' || state === 'error'
        },
        undefined,
        { timeout: 25_000 },
      )
      .then(() => true)
      .catch(() => false)

    const state = await page.locator('#board').getAttribute('data-state').catch(() => null)
    if (!settled) {
      check(
        '定位后天气卡片就绪（data-state=ready）',
        false,
        `等待 25s 后 data-state=${state ?? '未知'}；可重试，或检查 /api/weather 的上游出网`,
      )
      return
    }
    if (state !== 'ready') {
      const errorTitle = await textOf(page, '#error-title')
      const errorText = await textOf(page, '#error-text')
      check(
        '定位后天气卡片就绪（data-state=ready）',
        false,
        `data-state=${state}：${errorTitle}${errorText ? ` / ${errorText}` : ''}（可重试）`,
      )
      return
    }
    check('定位后天气卡片就绪（data-state=ready）', true)

    check(
      '定位请求经本站 /api/weather?lat=... → 200',
      weatherResponses.some((item) => item.url.includes('/api/weather?lat=') && item.status === 200),
      JSON.stringify(weatherResponses.map((item) => item.status)),
    )

    const city = await textOf(page, '#w-city')
    const fallback = city === '' || city === '—' || city === '当前位置'
    const chineseCity = /[\u4e00-\u9fff]/.test(city) && !fallback
    if (process.env.ALLOW_REAL_BDC === '1') {
      check(
        '定位后显示中文城市名（杭州市）',
        chineseCity && city.includes('杭州'),
        `city=${city || '(空)'}；ALLOW_REAL_BDC=1 要求真实城市名，反查失败/降级不算通过（可重试）`,
      )
    } else if (fallback) {
      inconclusive(
        '定位后显示中文城市名',
        `city=${city || '(空)'}；BigDataCloud 反查失败，卡片回退显示；设置 ALLOW_REAL_BDC=1 时判 FAIL（可重试）`,
      )
    } else {
      check('定位后显示中文城市名', chineseCity, `city=${city}`)
    }

    const cardVisible = await page.locator('#card').isVisible().catch(() => false)
    const temperature = await textOf(page, '#w-temp')
    const condition = await textOf(page, '#w-label')
    check(
      '卡片可见且显示温度/天气',
      cardVisible &&
        /^-?\d+(?:\.\d+)?$/.test(temperature) &&
        condition !== '' &&
        condition !== '—',
      `visible=${cardVisible} temperature=${temperature || '(空)'} condition=${condition || '(空)'}`,
    )

    const sources = await page
      .locator('#card a.source')
      .evaluateAll((links) =>
        links.map((link) => ({
          href: link.getAttribute('href') ?? '',
          target: link.getAttribute('target') ?? '',
          rel: link.getAttribute('rel') ?? '',
          text: (link.textContent ?? '').trim(),
          visible: Boolean(link.getClientRects().length),
        })),
      )
      .catch(() => [])

    check(
      '卡片显示两个数据署名链接（Open-Meteo / BigDataCloud）',
      sources.length === 2 &&
        sources.every((item) => item.visible) &&
        sources.some((item) => /open-meteo\.com/.test(item.href)) &&
        sources.some((item) => /bigdatacloud\.com/.test(item.href)) &&
        sources.some((item) => item.text.includes('Open-Meteo')) &&
        sources.some((item) => item.text.includes('BigDataCloud')),
      JSON.stringify(sources.map((item) => item.text)),
    )
    check(
      '署名链接 target=_blank',
      sources.length === 2 && sources.every((item) => item.target === '_blank'),
      JSON.stringify(sources.map((item) => item.target)),
    )
    check(
      '署名链接 rel 含 noopener 与 noreferrer',
      sources.length === 2 &&
        sources.every((item) => {
          const rel = item.rel.toLowerCase().split(/\s+/)
          return rel.includes('noopener') && rel.includes('noreferrer')
        }),
      JSON.stringify(sources.map((item) => item.rel)),
    )
  } catch (error) {
    check('geo 流程执行', false, error?.message ?? String(error))
  } finally {
    if (browser) await browser.close().catch(() => {})
  }
}

main()
  .catch((error) => {
    console.error('\nFATAL', error)
    check('geo 脚本执行', false, error?.message ?? String(error))
  })
  .finally(() => {
    reportAndExit()
  })
