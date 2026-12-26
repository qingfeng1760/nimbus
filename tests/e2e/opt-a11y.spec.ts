import { expect, test, type Page } from '@playwright/test'

/**
 * Nimbus v3 · O13 无障碍最小回归（键盘/焦点/ARIA/触控目标/reduced-motion）。
 * 运行（服务已启动）：E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test tests/e2e/opt-a11y.spec.ts
 */

const TIDE = '/projects/tide-notes/'
const ATLAS = '/projects/atlas-docs/'
const LUMEN = '/projects/lumen-player/'
const PRISM = '/projects/prism-colors/'
const WUDAO = '/projects/wudao-blog/'

async function activeInside(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel)
    const active = document.activeElement
    return Boolean(root && active && root.contains(active))
  }, selector)
}

test.describe('O13 主站焦点与 CSS', () => {
  test('外观弹窗：关闭按钮名称、aria-modal、Tab 圈定、关闭回焦', async ({ page }) => {
    await page.goto('/login')
    const trigger = page.locator('.auth-appearance-btn')
    await trigger.click()
    const dialog = page.locator('dialog.appearance-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    const close = dialog.getByRole('button', { name: '关闭外观设置' })
    await expect(close).toBeVisible()

    expect(await activeInside(page, 'dialog.appearance-dialog')).toBe(true)
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab')
      expect(await activeInside(page, 'dialog.appearance-dialog')).toBe(true)
    }
    await close.focus()
    await close.click()
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()

    // 外观操作按钮触控高度 ≥44px
    await trigger.click()
    const heights = await dialog.locator('.appearance-actions .btn').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height),
    )
    expect(heights.length).toBeGreaterThanOrEqual(2)
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(44)
  })

  test('移动抽屉：打开聚焦内部、Tab 圈定、Esc 关闭并回焦菜单按钮', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const menu = page.getByRole('button', { name: '打开菜单' })
    await menu.click()
    const drawer = page.locator('#drawer')
    await expect(drawer).toBeVisible()
    await expect(menu).toHaveAttribute('aria-expanded', 'true')
    expect(await activeInside(page, '#drawer')).toBe(true)

    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press('Tab')
      expect(await activeInside(page, '#drawer')).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(menu).toBeFocused()
    await expect(menu).toHaveAttribute('aria-expanded', 'false')
  })
})

test.describe('O13 子项目 ARIA 与键盘', () => {
  test('Tide：自动标题 hint 描述关系与分组标题不进 Tab', async ({ page }) => {
    await page.goto(TIDE)
    await page.locator('#tdNew').click()
    await page.locator('#tdBody').fill('无障碍标题\n内容')
    const title = page.locator('#tdTitle')
    await expect(title).toHaveAttribute('aria-describedby', 'tdTitleHint')
    await expect(page.locator('#tdTitleHint')).toBeVisible()
    await expect(title).toHaveAttribute('placeholder', '无障碍标题')

    // 分组标题不进 Tab 的检查在 opt-tide-mint-atlas.spec.ts 的 O7 用例中覆盖
  })

  test('Atlas：Tabs 键盘方向键、aria-selected 与 tabpanel 语义', async ({ page }) => {
    // Tabs 只在窄屏显示（桌面是双栏）
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(ATLAS)
    await expect(page.locator('#field-edit')).toHaveAttribute('role', 'tabpanel')
    await expect(page.locator('#field-preview')).toHaveAttribute('role', 'tabpanel')
    await page.locator('#tab-edit').focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('#tab-preview')).toBeFocused()
    await expect(page.locator('#tab-preview')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#tab-edit')).toHaveAttribute('aria-selected', 'false')
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('#tab-edit')).toBeFocused()
    await expect(page.locator('#tab-edit')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('End')
    await expect(page.locator('#tab-preview')).toBeFocused()
    await expect(page.locator('#tab-preview')).toHaveAttribute('aria-selected', 'true')
  })

  test('Lumen：控件可读名称、aria-pressed、进度条名称与错误 role=alert', async ({ page }) => {
    await page.goto(LUMEN)
    await expect(page.locator('#play')).toHaveAttribute('aria-label', '播放')
    await expect(page.locator('#prev')).toHaveAttribute('aria-label', '上一首')
    await expect(page.locator('#next')).toHaveAttribute('aria-label', '下一首')
    await expect(page.locator('#seek')).toHaveAttribute('aria-label', '播放进度')
    await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'false')
    await page.locator('#mute').click()
    await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#statusError')).toHaveAttribute('role', 'alert')
    await expect(page.locator('#motif')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('#cover .disc')).toHaveAttribute('aria-hidden', 'true')
  })

  test('Prism：导出菜单键盘/Esc 与 EyeDropper 说明关联', async ({ page }) => {
    await page.goto(PRISM)
    const summary = page.locator('#prExportBtn')
    await expect(page.locator('#prScreenPick')).toHaveAttribute('aria-describedby', 'prScreenNote')
    await summary.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#prExport')).toHaveAttribute('open', '')
    await page.keyboard.press('Escape')
    await expect(page.locator('#prExport')).not.toHaveAttribute('open', '')
    await expect(summary).toBeFocused()
    await expect(page.locator('#prLive')).toHaveAttribute('aria-live', 'polite')
  })

  test('雾岛：字数提示 aria-live 与表单标签/描述关系', async ({ page }) => {
    await page.goto(WUDAO)
    await expect(page.locator('#guest-body')).toHaveAttribute('aria-describedby', 'guest-count')
    await expect(page.locator('#guest-count')).toHaveAttribute('aria-live', 'polite')
    await expect(page.locator('#guest-status')).toHaveAttribute('role', 'status')
  })
})

test.describe('O13 reduced-motion', () => {
  test('Lumen 封面过渡在 reduced-motion 下关闭', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(LUMEN)
    const transition = await page.locator('.motif-art').first().evaluate((el) => getComputedStyle(el).transitionDuration)
    expect(Number.parseFloat(transition)).toBeLessThan(0.05)
  })
})
