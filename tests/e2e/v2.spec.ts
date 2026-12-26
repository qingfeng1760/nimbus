import { expect, test, type Page } from '@playwright/test'

/**
 * Nimbus v2 主站验收（对照《方案》3.9/3.10/3.12 与《计划书》7.3 必测矩阵）。
 * 运行：E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test tests/e2e/v2.spec.ts
 * 前提：服务已启动、数据库已迁移 + seed，qa_alice 为管理员（本地验证用）。
 */

const PW = 'QaPassw0rd!'

async function login(page: Page, username: string, password = PW) {
  await page.goto('/login?next=%2Fme')
  await page.locator('#loginAccount').fill(username)
  await page.locator('#loginPassword').fill(password)
  await page.locator('.auth-panel--login button[type=submit]').click()
}

function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  return { errors }
}

test('游客收藏：只写本地、不发 API、刷新仍在、/works 可筛选', async ({ page }) => {
  const { errors } = collectErrors(page)
  const apiCalls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/favorites')) apiCalls.push(request.url())
  })

  await page.goto('/works')
  const firstCard = page.locator('#main .card').first()
  const slug = await firstCard.getAttribute('data-showcase-slug')
  expect(slug).toBeTruthy()

  await firstCard.locator('.fav').click()
  await expect(firstCard.locator('.fav')).toHaveAttribute('aria-pressed', 'true')
  const stored = await page.evaluate(() => window.localStorage.getItem('nimbus:favorites'))
  expect(JSON.parse(stored ?? '[]')).toContain(slug)
  expect(apiCalls).toEqual([])

  await page.reload()
  await expect(page.locator(`[data-showcase-slug="${slug}"] .fav`)).toHaveAttribute('aria-pressed', 'true')

  await page.locator('.filter-bar button').nth(1).click()
  await expect(page.locator('#main .card:visible')).toHaveCount(1)
  await expect(page.locator('#main .card:visible').first()).toHaveAttribute('data-showcase-slug', slug ?? '')

  await page.locator('.filter-bar button').first().click()
  await page.locator(`[data-showcase-slug="${slug}"] .fav`).click()
  await page.locator('.filter-bar button').nth(1).click()
  await expect(page.locator('.works-filter-empty')).toBeVisible()
  expect(errors).toEqual([])
})

test('登录后把本机收藏合并到账号并清空本地', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => window.localStorage.setItem('nimbus:favorites', JSON.stringify(['wudao-blog'])))
  const merges: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/favorites')) merges.push(request.postData() ?? '')
  })

  await login(page, 'qa_bob')
  await page.waitForURL(/\/me$/)
  await expect.poll(async () => merges.length).toBeGreaterThan(0)
  expect(merges.join(' ')).toContain('wudao-blog')
  await expect
    .poll(async () => page.evaluate(() => window.localStorage.getItem('nimbus:favorites')))
    .toBe('[]')

  await page.goto('/me')
  await expect(page.locator('[data-showcase-slug="wudao-blog"]')).toBeVisible()
  await page.evaluate(() => fetch('/api/favorites/wudao-blog', { method: 'DELETE' }))
})

test('游客外观：登录页弹窗改色立即生效、刷新保留、不调用账号接口', async ({ page }) => {
  const accountCalls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/me/appearance')) accountCalls.push(request.url())
  })
  await page.goto('/login')
  await page.locator('.auth-appearance-btn').click()
  await expect(page.locator('dialog.appearance-dialog')).toBeVisible()

  await page.locator('dialog.appearance-dialog .accent-swatch', { hasText: '鸢尾紫' }).click()
  const solid = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim(),
  )
  expect(solid.toUpperCase()).toBe('#6D28D9')
  expect(await page.evaluate(() => window.localStorage.getItem('nimbus:accent'))).toBe('#6D28D9')
  await expect(page.locator('dialog.appearance-dialog .appearance-status')).toContainText('这台设备')

  await page.keyboard.press('Escape')
  await expect(page.locator('dialog.appearance-dialog')).toBeHidden()
  await expect(page.locator('.auth-appearance-btn')).toBeFocused()

  await page.reload()
  const afterReload = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim(),
  )
  expect(afterReload.toUpperCase()).toBe('#6D28D9')
  expect(accountCalls).toEqual([])
  await page.evaluate(() => window.localStorage.removeItem('nimbus:accent'))
})

test('账号外观：保存到账号、刷新保持、退出恢复游客值', async ({ context, page }) => {
  await page.goto('/login')
  await page.evaluate(() => {
    window.localStorage.setItem('nimbus:accent', '#0F766E')
    window.localStorage.setItem('nimbus:guest_theme', 'light')
  })

  await login(page, 'qa_bob')
  await page.waitForURL(/\/me$/)
  // 先复位成默认外观，保证下面选的「玫瑰红」一定是一次真实变更（避免与原值相同被跳过）
  await page.evaluate(async () => {
    await fetch('/api/me/appearance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: 'system', accent: '#2563EB' }),
    })
  })
  await page.reload()
  const puts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/api/me/appearance')) puts.push(request.postData() ?? '')
  })

  await page.locator('#sec-appearance .accent-swatch', { hasText: '玫瑰红' }).click()
  await expect.poll(async () => puts.length).toBeGreaterThan(0)
  expect(puts.join(' ')).toContain('#BE123C')
  await expect(page.locator('#sec-appearance .appearance-status')).toContainText('已保存到账号')

  const cookies = await context.cookies()
  const accentCookie = cookies.find((cookie) => cookie.name === 'nimbus_accent')
  expect(accentCookie?.value.replace(/%23/, '#').toUpperCase()).toBe('#BE123C')

  await page.reload()
  const afterReload = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim(),
  )
  expect(afterReload.toUpperCase()).toBe('#BE123C')

  await page.locator('.me-logout .btn').first().click()
  await page.locator('.dialog .btn-danger').click()
  await page.waitForURL(/\/$/)
  await expect
    .poll(async () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-solid').trim()),
    )
    .toBe('#0F766E')
  const afterLogout = await context.cookies()
  expect(afterLogout.find((cookie) => cookie.name === 'nimbus_accent')).toBeUndefined()
  await page.evaluate(() => window.localStorage.removeItem('nimbus:accent'))
})

test('手机端导航：作品同卡片打开、返回回到来源、直开兜底 /works', async ({ context, page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/works')
  const cardLink = page.locator('#main .card-link').first()
  const href = await cardLink.getAttribute('href')
  expect(href).toMatch(/^\/projects\//)
  await cardLink.click()
  await page.waitForURL(/\/projects\//)
  expect(context.pages().length).toBe(1)

  await page.locator('a.back').click()
  await page.waitForURL(/\/works$/)
  expect(context.pages().length).toBe(1)

  await page.goto(href ?? '/projects/wudao-blog/')
  await page.locator('a.back').click()
  await page.waitForURL(/\/works$/)
})

test('管理员留言管理：通过 / 隐藏 / 删除', async ({ page }) => {
  await login(page, 'qa_alice')
  await page.waitForURL(/\/me$/)

  const body = `e2e 留言 ${Date.now()}`
  const created = await page.evaluate(async (text) => {
    const response = await fetch('/api/wudao/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: text }),
    })
    return { status: response.status, data: await response.json() }
  }, body)
  expect([201, 429]).toContain(created.status)

  await page.goto('/me')
  await expect(page.locator('#sec-admin')).toBeVisible()
  await page.locator('#sec-admin .admin-gb-tabs button').first().click()
  const item = page.locator('#sec-admin .admin-gb-item').first()
  await expect(item).toBeVisible()
  await expect(page.locator('#sec-admin .admin-gb-list')).toContainText('e2e 留言')

  await item.locator('button', { hasText: '隐藏' }).click()
  await expect(item.locator('.admin-gb-status')).toHaveText('已隐藏')
  await item.locator('button', { hasText: '通过' }).click()
  await expect(item.locator('.admin-gb-status')).toHaveText('已显示')
  await item.locator('button', { hasText: '删除' }).click()
  await item.locator('button', { hasText: '确认删除' }).click()
  // 列表可能因删掉最后一条而整体消失；断言“该条留言不再作为列表项存在”更稳健。
  await expect(page.locator('#sec-admin .admin-gb-item', { hasText: body })).toHaveCount(0)
})

test('动效与减弱动效：卡片入场收敛、reduced-motion 立即可见', async ({ page }) => {
  await page.goto('/')
  const score = page.locator('.hv-card--fact')
  await expect(score).toBeVisible()
  await page.waitForTimeout(1200)
  const scoreTransform = await score.evaluate((el) => getComputedStyle(el).transform)
  expect(scoreTransform).not.toBe('none')
  await page.locator('#main .card').first().scrollIntoViewIfNeeded()
  await expect
    .poll(async () => page.locator('#main .card').first().evaluate((el) => el.classList.contains('is-visible')))
    .toBe(true)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  const animDuration = await page
    .locator('.hv-card--fact')
    .evaluate((el) => getComputedStyle(el).animationDuration)
  expect(Number.parseFloat(animDuration)).toBeLessThanOrEqual(0.01)
  await expect(page.locator('#main .card').first()).toBeVisible()
})

test('三视口：无横向溢出、无控制台错误、关键页正常', async ({ page }) => {
  const viewports = [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1280, height: 800 },
  ]
  for (const viewport of viewports) {
    await page.setViewportSize(viewport)
    for (const path of ['/', '/works', '/about', '/login']) {
      const { errors } = collectErrors(page)
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `${path} @${viewport.width}`).toBeLessThanOrEqual(1)
      expect(errors, `${path} @${viewport.width}`).toEqual([])
      page.removeAllListeners('console')
      page.removeAllListeners('pageerror')
    }
  }
})

test('既有功能不回归：主题切换记忆、首页计数、图片加载、改密表单存在', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(page.locator('.hv-chip')).toContainText('8')

  const naturalWidth = await page
    .locator('#main .cover img')
    .first()
    .evaluate((img) => (img as HTMLImageElement).naturalWidth)
  expect(naturalWidth).toBeGreaterThan(0)

  await page.locator('.capsule .theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.capsule .theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await login(page, 'qa_bob')
  await page.waitForURL(/\/me$/)
  await expect(page.locator('#oldPassword')).toBeVisible()
  await expect(page.locator('#sec-fav')).toBeVisible()
  await page.locator('.capsule a[href="/"]').first().click()
  await page.waitForURL(/\/$/)
})
