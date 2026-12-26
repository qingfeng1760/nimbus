import { expect, test, type Page } from '@playwright/test'
import { waitForConfirmEmailPath, waitForResetPath, waitForVerificationPath } from './helpers/mail'

async function login(page: Page, username: string, password: string) {
  await page.locator('#loginAccount').fill(username)
  await page.locator('#loginPassword').fill(password)
  await page.locator('.auth-panel--login button[type=submit]').click()
}

test('首页：内容、主题切换与记忆、控制台无错误', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')
  await expect(page.locator('h1')).toContainText('把想法做成')
  await expect(page.locator('#main .card')).toHaveCount(6)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await page.locator('.capsule .theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.capsule .theme-toggle')).toHaveAttribute('aria-pressed', 'true')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.capsule .theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  // 桌面端滚动：顶部渐变模糊显现；胶囊交出自身模糊，避免两个模糊层叠加
  const scrim = page.locator('.top-scrim')
  await expect(scrim).not.toHaveClass(/is-scrolled/)
  await page.evaluate(() => window.scrollTo(0, 400))
  await expect(scrim).toHaveClass(/is-scrolled/)
  await expect(page.locator('.capsule')).toHaveCSS('backdrop-filter', 'none')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(scrim).not.toHaveClass(/is-scrolled/)

  expect(errors).toEqual([])
})

test('未登录收藏（本机）→ 去登录 → 登录后自动合并到账号', async ({ page }) => {
  await page.goto('/works')
  const card = page.locator('#main .card').filter({ hasText: '雾岛博客' })
  await expect(card).toHaveCount(1)

  // 游客：立刻收藏到本机，不发 /api/favorites 请求
  const apiCalls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/favorites')) apiCalls.push(request.url())
  })
  await card.locator('button.fav').click()
  await expect(page.locator('.toast-msg').last()).toHaveText('已收藏到本机，登录后会合并到账号')
  await expect(card.locator('button.fav')).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem('nimbus:favorites') || '[]'))).toContain(
    'wudao-blog',
  )
  expect(apiCalls).toEqual([])

  await page.locator('.toast-action').last().click()
  await expect(page).toHaveURL(/\/login\?next=%2Fworks/)

  await login(page, 'qa_alice', 'QaPassw0rd!')
  await expect(page).toHaveURL(/\/works$/)

  // 登录后本机收藏已合并进账号：仍为已收藏，本地键被清空
  await expect(card.locator('button.fav')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => page.evaluate(() => window.localStorage.getItem('nimbus:favorites'))).toBe('[]')

  await page.reload()
  await expect(card.locator('button.fav')).toHaveAttribute('aria-pressed', 'true')

  // /me 列表同步；在 /me 取消收藏后该卡移除
  await page.goto('/me')
  const before = await page.locator('#meFavGrid .card').count()
  expect(before).toBeGreaterThan(0)
  const target = page.locator('#meFavGrid .card').filter({ hasText: '雾岛博客' })
  await expect(target).toHaveCount(1)
  await target.locator('button.fav').click()
  await expect(page.locator('#meFavGrid .card').filter({ hasText: '雾岛博客' })).toHaveCount(0)
  await expect(page.locator('#meFavGrid .card')).toHaveCount(before - 1)
})

test('注册（条款勾选门禁）→ 自动登录 → 退出确认 → 游客头像跳登录', async ({ page }) => {
  await page.goto('/login')
  await page.locator('[data-auth-switch]').filter({ hasText: '注册' }).click()
  await expect(page).toHaveURL(/\/login\?mode=register/)

  const submit = page.locator('.auth-panel--register button[type=submit]')
  await expect(submit).toBeDisabled()

  const username = `e2e_${Date.now().toString(36)}`
  const email = `${username}@example.com`
  await page.fill('#registerAccount', username)
  await page.fill('#registerEmail', email)
  await page.fill('#registerPassword', 'E2ePassw0rd1')
  await page.fill('#registerConfirm', 'E2ePassw0rd1')
  await page.check('#registerAgree')
  await expect(submit).toBeEnabled()
  await submit.click()

  // 先到“查收邮件”，再从捕获的邮件里取验证链接完成建号
  await expect(page.getByText('去邮箱完成验证')).toBeVisible()
  const { path } = await waitForVerificationPath(email)
  await page.goto(path)
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.locator('.profile-name')).toHaveText(username)

  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.toast-msg').last()).toHaveText('已退出登录')

  await page.locator('.capsule .avatar').click()
  await expect(page).toHaveURL(/\/login\?next=%2Fme/)
})

test('找回密码：邮件链接改密 → 旧会话失效 → 新密码可登录', async ({ page }) => {
  const username = `rst_${Date.now().toString(36)}`
  const email = `${username}@example.com`
  const oldPassword = 'E2eOldPassw0rd1'
  const newPassword = 'E2eNewPassw0rd2'

  // 登录页的“忘记密码？”入口（未登录时可见）
  await page.goto('/login')
  await page.getByRole('link', { name: '找回密码' }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)

  await page.goto('/login?mode=register')
  await page.fill('#registerAccount', username)
  await page.fill('#registerEmail', email)
  await page.fill('#registerPassword', oldPassword)
  await page.fill('#registerConfirm', oldPassword)
  await page.check('#registerAgree')
  await page.locator('.auth-panel--register button[type=submit]').click()
  await expect(page.getByText('去邮箱完成验证')).toBeVisible()
  const { path: verifyPath } = await waitForVerificationPath(email)
  await page.goto(verifyPath)
  await expect(page).toHaveURL(/\/me$/)

  // 此时仍带着旧会话 cookie，直接去找回密码
  await page.goto('/forgot-password')
  await page.fill('#forgotEmail', email)
  await page.getByRole('button', { name: '发送重置邮件' }).click()
  await expect(page.getByText('去邮箱查收')).toBeVisible()

  const { path: resetPath } = await waitForResetPath(email)
  await page.goto(resetPath)
  await page.fill('#resetPassword', newPassword)
  await page.fill('#resetConfirm', newPassword)
  await page.getByRole('button', { name: '设置新密码' }).click()
  await expect(page.getByText('密码已更新')).toBeVisible()

  // 旧会话已被吊销：直接访问 /me 会被送回登录页
  await page.goto('/me')
  await expect(page).toHaveURL(/\/login\?next=%2Fme$/)
  await login(page, username, oldPassword)
  await expect(page.locator('#authError')).toContainText('账号或密码不正确')
  await login(page, username, newPassword)
  await expect(page).toHaveURL(/\/me$/)
})

test('未登录访问 /me → 登录页 → 登录后回到 /me', async ({ page }) => {
  await page.goto('/me')
  await expect(page).toHaveURL(/\/login\?next=%2Fme$/)
  await login(page, 'qa_bob', 'QaPassw0rd!')
  await expect(page).toHaveURL(/\/me$/)
  await expect(page.locator('h1.profile-name')).toHaveText('qa_bob')
  await expect(page.locator('#sec-fav')).toBeVisible()
})

test('我的：改密原密码错误提示、外观三选', async ({ page }) => {
  await page.goto('/login?next=/me')
  await login(page, 'qa_bob', 'QaPassw0rd!')
  await expect(page).toHaveURL(/\/me$/)

  await page.fill('#oldPassword', 'WrongOldPass1')
  await page.fill('#newPassword', 'NewPassw0rd9')
  await page.fill('#confirmPassword', 'NewPassw0rd9')
  await page.getByRole('button', { name: '更新密码', exact: true }).click()
  await expect(page.locator('#sec-security .form-error')).toHaveText('原密码不正确')

  await page.locator('.segmented button').filter({ hasText: '深色' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.segmented button').filter({ hasText: '跟随系统' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('我的：绑定邮箱展示与修改（去新邮箱确认后生效）', async ({ page }) => {
  const newEmail = `e2e.mail.${Date.now().toString(36)}@example.com`

  await page.goto('/login?next=/me')
  await login(page, 'qa_bob', 'QaPassw0rd!')
  await expect(page).toHaveURL(/\/me$/)

  const panel = page.locator('.email-panel')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('绑定邮箱')
  await expect(panel).toContainText('还没绑定邮箱')

  await panel.getByRole('button', { name: '修改邮箱' }).click()
  await page.fill('#meNewEmail', newEmail)
  await page.fill('#meEmailPassword', 'WrongPassw0rd9')
  await page.getByRole('button', { name: '发送确认邮件' }).click()
  await expect(panel.locator('.form-error')).toHaveText('原密码不正确')

  await page.fill('#meEmailPassword', 'QaPassw0rd!')
  await page.getByRole('button', { name: '发送确认邮件' }).click()
  await expect(page.locator('.toast-msg').last()).toContainText('确认邮件已发到')
  await expect(panel.locator('.email-pending')).toContainText(newEmail)

  // 打开新邮箱里的确认链接
  const confirm = await waitForConfirmEmailPath(newEmail)
  await page.goto(confirm.path)
  await expect(page.locator('.verify-card')).toHaveAttribute('data-state', 'success', { timeout: 20_000 })
  await expect(page.locator('.verify-text')).toContainText('邮箱已修改')

  await page.goto('/me')
  await expect(page.locator('.email-panel')).toContainText(newEmail)
  await expect(page.locator('#meCurrentEmail')).toHaveText(newEmail)
  await expect(page.locator('.email-panel')).not.toContainText('还没绑定邮箱')
})

test.describe('移动端', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('顶栏、抽屉开关（Esc / 导航）', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.mbar')).toBeVisible()
    await expect(page.locator('.capsule')).toBeHidden()

    const scrim = page.locator('.top-scrim')
    await expect(scrim).not.toHaveClass(/is-scrolled/)
    await page.evaluate(() => window.scrollTo(0, 500))
    await expect(scrim).toHaveClass(/is-scrolled/)
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(scrim).not.toHaveClass(/is-scrolled/)

    await page.getByRole('button', { name: '打开菜单' }).click()
    const drawer = page.locator('#drawer')
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()

    await page.getByRole('button', { name: '打开菜单' }).click()
    await drawer.getByRole('link', { name: '关于' }).click()
    await expect(page).toHaveURL(/\/about$/)
    await expect(drawer).toBeHidden()
    await expect(page.locator('h1')).toHaveText('关于我')
  })
})
