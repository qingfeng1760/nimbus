import { waitForVerificationPath } from './helpers/mail'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

/**
 * Nimbus v3 · O5 外观导出/导入与对比度提示、O8 登录外观 Cookie、S2 定位城市名。
 * 运行（本地服务已启动）：E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test tests/e2e/opt-site-appearance.spec.ts
 * O8 会注册一个一次性本地测试账号并打印用户名；不会触碰生产。
 */

const BASE = (process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '')
const WEATHER = '/projects/weather-card/'

function thirdPartyRequests(urls: string[], origin: string) {
  return urls.filter((url) => {
    if (!/^https?:\/\//.test(url)) return false
    try {
      return new URL(url).origin !== origin
    } catch {
      return false
    }
  })
}

test.describe('O5 外观导出/导入与对比度提示', () => {
  test('游客：导出当前外观、合法导入、拒绝非法文件且全程不调用账号接口', async ({ page }) => {
    const apiCalls: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/me/appearance')) apiCalls.push(request.url())
    })
    await page.goto('/login?next=%2Fme')
    await page.locator('.auth-appearance-btn').click()
    const dialog = page.locator('dialog.appearance-dialog')
    await expect(dialog).toBeVisible()

    await dialog.locator('.segmented button', { hasText: '深色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await dialog.locator('.accent-swatch', { hasText: '鸢尾紫' }).click()
    await expect
      .poll(async () =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim()),
      )
      .toBe('#6D28D9')

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.locator('button', { hasText: '导出外观' }).click(),
    ])
    expect(download.suggestedFilename()).toBe('nimbus-appearance.json')
    const path = await download.path()
    expect(path).toBeTruthy()
    const exported = JSON.parse(await readFile(path as string, 'utf8')) as {
      version?: number
      theme?: string
      accent?: string
    }
    expect(exported).toMatchObject({ version: 1, theme: 'dark', accent: '#6D28D9' })

    // 合法导入：切回浅色 + 新的主色，立即生效并持久化
    const input = dialog.locator('input[type="file"]')
    await input.setInputFiles({
      name: 'nimbus-appearance.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, theme: 'light', accent: '#BE123C' })),
    })
    await expect(dialog.locator('.appearance-status')).toContainText('已导入外观')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect
      .poll(async () =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim()),
      )
      .toBe('#BE123C')
    expect(await page.evaluate(() => window.localStorage.getItem('nimbus:accent'))).toBe('#BE123C')

    // 导入后刷新仍保留
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect
      .poll(async () =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim()),
      )
      .toBe('#BE123C')
    await page.locator('.auth-appearance-btn').click()
    const dialog2 = page.locator('dialog.appearance-dialog')
    await expect(dialog2).toBeVisible()

    const beforeBad = await page.evaluate(() => ({
      accent: window.localStorage.getItem('nimbus:accent'),
      solid: getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim(),
      theme: document.documentElement.dataset.theme,
    }))

    const badFiles: Array<{ name: string; content: string }> = [
      { name: 'broken.json', content: '{ not json' },
      { name: 'missing-version.json', content: JSON.stringify({ theme: 'light', accent: '#0F766E' }) },
      { name: 'bad-theme.json', content: JSON.stringify({ version: 1, theme: 'sepia', accent: '#0F766E' }) },
      { name: 'bad-accent.json', content: JSON.stringify({ version: 1, theme: 'light', accent: 'teal' }) },
      {
        name: 'too-large.json',
        content: JSON.stringify({ version: 1, theme: 'light', accent: '#0F766E' }) + ' '.repeat(5000),
      },
    ]
    for (const file of badFiles) {
      const fileInput = dialog2.locator('input[type="file"]')
      await fileInput.setInputFiles({
        name: file.name,
        mimeType: 'application/json',
        buffer: Buffer.from(file.content),
      })
      await expect(dialog2.locator('.appearance-status')).toHaveText('导入失败：文件内容不正确')
    }
    const afterBad = await page.evaluate(() => ({
      accent: window.localStorage.getItem('nimbus:accent'),
      solid: getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim(),
      theme: document.documentElement.dataset.theme,
    }))
    expect(afterBad).toEqual(beforeBad)
    expect(apiCalls).toEqual([])
  })

  test('对比度微调提示：浅黄在浅色提示文字色、深色提示主色，默认色不提示', async ({ page }) => {
    await page.goto('/login')
    await page.locator('.auth-appearance-btn').click()
    const dialog = page.locator('dialog.appearance-dialog')
    await expect(dialog).toBeVisible()

    // 先确保浅色
    await dialog.locator('.segmented button', { hasText: '浅色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    const hex = dialog.locator('#appearance-hex-dialog')
    await hex.fill('#FFFF00')
    await hex.press('Enter')
    const hint = dialog.locator('.appearance-hint')
    await expect(hint).toBeVisible()
    await expect(hint).toContainText('为满足对比度')
    await expect(hint).toContainText('按钮文字色已微调为')

    // 切深色：浅黄需要把按钮主色推暗，提示切换为主色口径
    await dialog.locator('.segmented button', { hasText: '深色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(hint).toBeVisible()
    await expect(hint).toContainText('按钮主色已微调为')

    // 默认色不误报
    await hex.fill('#2563EB')
    await hex.press('Enter')
    await expect(hint).toBeHidden()

    // 按钮触控目标 ≥44px
    const heights = await dialog.locator('.appearance-actions .btn').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height),
    )
    expect(heights.length).toBeGreaterThanOrEqual(2)
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(44)
  })
})

test.describe('O8 登录直接下发外观 Cookie', () => {
  test('新上下文只登录后首屏即使用账号外观，退出清理 4 个 Cookie', async ({ browser }) => {
    const username = `o8_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`.slice(0, 20)
    const password = 'E2ePassw0rd1'
    console.log('O8 temporary local test account:', username)

    // 创建账号并设置账号外观
    const setup = await browser.newContext({ baseURL: BASE })
    const setupPage = await setup.newPage()
    await setupPage.goto('/login?mode=register')
    const email = `${username}@example.com`
    await setupPage.locator('#registerAccount').fill(username)
    await setupPage.locator('#registerEmail').fill(email)
    await setupPage.locator('#registerPassword').fill(password)
    await setupPage.locator('#registerConfirm').fill(password)
    await setupPage.locator('#registerAgree').check()
    await setupPage.locator('.auth-panel--register button[type=submit]').click()
    await setupPage.getByText('去邮箱完成验证').waitFor()
    const { path } = await waitForVerificationPath(email)
    await setupPage.goto(path)
    await setupPage.waitForURL(/\/me$/)
    const saved = await setupPage.evaluate(async () => {
      const response = await fetch('/api/me/appearance', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: 'dark', accent: '#BE123C' }),
      })
      return response.status
    })
    expect(saved).toBe(200)

    await setupPage.locator('.me-logout .btn').first().click()
    await setupPage.locator('.dialog .btn-danger').click()
    await setupPage.waitForURL(/\/$/)
    await expect
      .poll(async () => {
        const cookies = await setup.cookies()
        return ['sid', 'nimbus_auth', 'theme', 'nimbus_accent'].filter((name) =>
          cookies.some((cookie) => cookie.name === name),
        )
      })
      .toEqual([])
    await setup.close()

    // 全新 context：只访问登录页 → 登录
    const fresh = await browser.newContext({ baseURL: BASE })
    const page = await fresh.newPage()
    await page.goto('/login?next=%2Fme')
    await page.locator('#loginAccount').fill(username)
    await page.locator('#loginPassword').fill(password)
    await page.locator('.auth-panel--login button[type=submit]').click()
    await page.waitForURL(/\/me$/)

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect
      .poll(async () =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim()),
      )
      .toBe('#BE123C')
    const cookies = await fresh.cookies()
    const theme = cookies.find((cookie) => cookie.name === 'theme')
    const accent = cookies.find((cookie) => cookie.name === 'nimbus_accent')
    expect(theme?.value).toBe('dark')
    expect(decodeURIComponent(accent?.value ?? '')).toBe('#BE123C')

    // 刷新仍是账号外观
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect
      .poll(async () =>
        page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim()),
      )
      .toBe('#BE123C')

    // 退出：sid / nimbus_auth / theme / nimbus_accent 全清
    await page.locator('.me-logout .btn').first().click()
    await page.locator('.dialog .btn-danger').click()
    await page.waitForURL(/\/$/)
    await expect
      .poll(async () => {
        const remaining = await fresh.cookies()
        return ['sid', 'nimbus_auth', 'theme', 'nimbus_accent'].filter((name) =>
          remaining.some((cookie) => cookie.name === name),
        )
      })
      .toEqual([])
    await fresh.close()
  })
})

test.describe('S2 天气定位城市名', () => {
  test('同意文案/定位/城市名/署名与零第三方直连', async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: BASE,
      permissions: ['geolocation'],
      geolocation: { latitude: 30.2741, longitude: 120.1551 },
    })
    const page = await context.newPage()
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await page.goto(WEATHER)

    // 取消不定位
    await page.locator('#locate-btn').click()
    const consent = page.locator('#consent')
    await expect(consent).toHaveAttribute('open', '')
    await expect(consent).toHaveAttribute('aria-modal', 'true')
    await expect(page.locator('#consent-desc')).toContainText('Open-Meteo')
    await expect(page.locator('#consent-desc')).toContainText('BigDataCloud')
    await expect(page.locator('#consent-desc')).toContainText('约 1 公里')
    await page.locator('#consent-cancel').click()
    await expect(consent).not.toHaveAttribute('open', '')
    expect(requests.some((url) => url.includes('/api/weather?lat='))).toBe(false)

    await page.locator('#locate-btn').click()
    await expect(consent).toHaveAttribute('open', '')
    await page.locator('#consent-accept').click()
    await expect(page.locator('#board')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 })
    await expect(page.locator('#w-city')).toHaveText('杭州市')
    await expect(page.locator('#w-area')).toContainText('浙江省')
    expect(await page.evaluate(() => window.localStorage.getItem('nimbus:weather:city'))).toBeNull()

    // 署名链接
    const sources = page.locator('a.source')
    await expect(sources).toHaveCount(2)
    await expect(sources.nth(0)).toHaveAttribute('href', 'https://open-meteo.com/')
    await expect(sources.nth(0)).toHaveAttribute('target', '_blank')
    await expect(sources.nth(0)).toHaveAttribute('rel', /noopener/)
    await expect(sources.nth(0)).toHaveAttribute('rel', /noreferrer/)
    await expect(sources.nth(1)).toHaveAttribute('href', 'https://www.bigdatacloud.com/')
    await expect(sources.nth(1)).toHaveAttribute('rel', /noopener/)
    await expect(sources.nth(1)).toHaveAttribute('rel', /noreferrer/)

    // 只请求本站 API；不直连第三方
    expect(thirdPartyRequests(requests, new URL(BASE).origin)).toEqual([])

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(1)
    }
    await context.close()
  })

  test('反查失败回退「当前位置」时前端仍展示天气、不显示破折号', async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: BASE,
      permissions: ['geolocation'],
      geolocation: { latitude: 30.2741, longitude: 120.1551 },
    })
    const page = await context.newPage()
    await page.route('**/api/weather**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          place: { name: '当前位置' },
          current: {
            time: '2026-12-25T12:00',
            temperature: 8,
            apparentTemperature: 6,
            humidity: 50,
            windSpeed: 3,
            weatherCode: 3,
            isDay: 1,
          },
          fetchedAt: new Date().toISOString(),
        }),
      }),
    )
    await page.goto(WEATHER)
    await page.locator('#locate-btn').click()
    await page.locator('#consent-accept').click()
    await expect(page.locator('#board')).toHaveAttribute('data-state', 'ready')
    await expect(page.locator('#w-city')).toHaveText('当前位置')
    await expect(page.locator('#w-temp')).toHaveText('8')
    await expect(page.locator('#w-city')).not.toHaveText('—')
    await context.close()
  })

  test('站点定位权限被记住拒绝：明确指引，改成允许后可重试恢复', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE })
    const page = await context.newPage()
    // 模拟“站点权限被浏览器记住为拒绝”：查询返回 denied，直接定位报 code 1（不会再弹授权框）
    await page.addInitScript(() => {
      const w = window as unknown as { __geoState: string }
      w.__geoState = 'denied'
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: { query: async () => ({ state: w.__geoState }) },
      })
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (
            ok: (pos: { coords: { latitude: number; longitude: number } }) => void,
            fail: (err: { code: number; message: string }) => void,
          ) => {
            if (w.__geoState === 'granted') {
              ok({ coords: { latitude: 30.2741, longitude: 120.1551 } })
            } else {
              fail({ code: 1, message: 'User denied Geolocation' })
            }
          },
        },
      })
    })
    const weatherRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/weather')) weatherRequests.push(request.url())
    })
    await page.route('**/api/weather**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          place: { name: '杭州市', admin1: '浙江省' },
          current: {
            time: '2026-12-25T12:00',
            temperature: 8,
            apparentTemperature: 6,
            humidity: 50,
            windSpeed: 3,
            weatherCode: 0,
            isDay: 1,
          },
          fetchedAt: new Date().toISOString(),
        }),
      }),
    )
    await page.goto(WEATHER)

    await page.locator('#locate-btn').click()
    await expect(page.locator('#board')).toHaveAttribute('data-state', 'error')
    await expect(page.locator('#error-title')).toHaveText('浏览器已禁止本站定位')
    await expect(page.locator('#error-text')).toContainText('位置信息')
    await expect(page.locator('#error-text')).toContainText('我已允许，重试')
    await expect(page.locator('#retry-btn')).toHaveText('我已允许，重试')
    // 被记住拒绝时不应再弹一个没用的页面内同意框
    await expect(page.locator('#consent')).not.toHaveAttribute('open', '')
    expect(weatherRequests).toEqual([])

    // 在浏览器设置里改成允许后，重试 → 页面同意 → 定位 → 天气就绪
    await page.evaluate(() => {
      ;(window as unknown as { __geoState: string }).__geoState = 'granted'
    })
    await page.locator('#retry-btn').click()
    await expect(page.locator('#consent')).toHaveAttribute('open', '')
    await page.locator('#consent-accept').click()
    await expect(page.locator('#board')).toHaveAttribute('data-state', 'ready')
    await expect(page.locator('#w-city')).toHaveText('杭州市')
    expect(weatherRequests.some((url) => url.includes('/api/weather?lat=30.27&lon=120.16'))).toBe(true)
    await context.close()
  })
})
