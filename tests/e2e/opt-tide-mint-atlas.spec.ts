import { Buffer } from 'node:buffer'
import { expect, test, type Page } from '@playwright/test'

/**
 * Nimbus v3 · S1 Tide / O1 Mint / O3 Atlas / O7 Tide+Mint 验收。
 * 运行（服务已启动）：E2E_BASE_URL=http://127.0.0.1:3100 npx playwright test tests/e2e/opt-tide-mint-atlas.spec.ts
 * 静态子项目使用 `/projects/<slug>/`；账号路径只用本地 seed 的 qa_bob。
 */

const TIDE = '/projects/tide-notes/'
const MINT = '/projects/mint-board/'
const ATLAS = '/projects/atlas-docs/'
const PW = 'QaPassw0rd!'

async function login(page: Page, username: string, password = PW) {
  await page.goto('/login?next=%2Fme')
  await page.locator('#loginAccount').fill(username)
  await page.locator('#loginPassword').fill(password)
  await page.locator('.auth-panel--login button[type=submit]').click()
  await page.waitForURL(/\/me$/)
}

test.describe('S1 Tide 自动标题', () => {
  test('空标题只显示自动标题占位与提示，手动标题不被正文覆盖，清空恢复并刷新一致', async ({
    page,
  }) => {
    await page.goto(TIDE)
    await page.locator('#tdNew').click()
    await page.locator('#tdBody').fill('第一行标题\n第二行内容')

    const title = page.locator('#tdTitle')
    await expect(title).toHaveValue('')
    await expect(title).toHaveAttribute('placeholder', '第一行标题')
    await expect(page.locator('#tdTitleHint')).toBeVisible()
    await expect(page.locator('#tdTitleHint')).toHaveText('标题留空时自动使用正文第一行')
    await expect(page.locator('#tdList .note-item .note-title').first()).toHaveText('第一行标题')

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const list = JSON.parse(window.localStorage.getItem('nimbus:tide:notes') ?? '[]') as Array<{
            title?: string
            body?: string
          }>
          return { title: list[0]?.title, body: list[0]?.body }
        }),
      )
      .toMatchObject({ title: '', body: '第一行标题\n第二行内容' })

    // 手动标题：固定，后续正文改动不得覆盖
    await title.fill('周报')
    await expect(page.locator('#tdTitleHint')).toBeHidden()
    await expect(page.locator('#tdList .note-item .note-title').first()).toHaveText('周报')
    await page.locator('#tdBody').fill('改后的第一行\n第二行内容')
    await expect(page.locator('#tdList .note-item .note-title').first()).toHaveText('周报')
    await expect(title).toHaveValue('周报')
    await expect
      .poll(async () =>
        page.evaluate(
          () => (JSON.parse(window.localStorage.getItem('nimbus:tide:notes') ?? '[]') as Array<{ title?: string }>)[0]?.title,
        ),
      )
      .toBe('周报')

    // 删除确认用当前显示标题
    await page.locator('#tdDelete').click()
    await expect(page.locator('#tdConfirm')).toHaveAttribute('open', '')
    await expect(page.locator('#tdConfirmText')).toContainText('周报')
    await page.locator('#tdCancelDelete').click()
    await expect(page.locator('#tdConfirm')).not.toHaveAttribute('open', '')

    // 清空标题恢复自动，刷新后仍是空 title + 自动显示
    await title.fill('')
    await expect(title).toHaveAttribute('placeholder', '改后的第一行')
    await expect(page.locator('#tdTitleHint')).toBeVisible()
    await expect(page.locator('#tdList .note-item .note-title').first()).toHaveText('改后的第一行')
    await expect
      .poll(async () =>
        page.evaluate(
          () => (JSON.parse(window.localStorage.getItem('nimbus:tide:notes') ?? '[]') as Array<{ title?: string }>)[0]?.title,
        ),
      )
      .toBe('')

    await page.reload()
    await expect(page.locator('#tdList .note-item')).toHaveCount(1)
    await expect(page.locator('#tdList .note-item .note-title').first()).toHaveText('改后的第一行')
    await expect(page.locator('#tdTitle')).toHaveValue('')
    await expect(page.locator('#tdTitle')).toHaveAttribute('placeholder', '改后的第一行')
    await expect(page.locator('#tdTitleHint')).toBeVisible()
  })
})

test.describe('O7 Tide 时间分组', () => {
  test('今天/昨天/本周/更早按本地日期分组，搜索保留分组，空结果文案不变', async ({ page }) => {
    await page.addInitScript(() => {
      // 固定页面内 Date.now，避免测试跨周/跨日时分组摇摆（2026-12-25 周五中午）。
      const fixed = new Date(2026, 11, 25, 12, 0, 0, 0).getTime()
      Date.now = () => fixed
      const at = (year: number, month: number, day: number, hour = 12) =>
        new Date(year, month, day, hour, 0, 0, 0).toISOString()
      window.localStorage.setItem(
        'nimbus:tide:notes',
        JSON.stringify([
          { id: 'n-today', title: '', body: '今天笔记', updatedAt: new Date(fixed - 3600_000).toISOString() },
          { id: 'n-yesterday', title: '', body: '昨天笔记', updatedAt: at(2026, 11, 24) },
          { id: 'n-week', title: '', body: '本周笔记', updatedAt: at(2026, 11, 23) },
          { id: 'n-earlier', title: '', body: '更早笔记', updatedAt: at(2026, 11, 15) },
          { id: 'n-invalid', title: '', body: '无效时间笔记', updatedAt: 'not-a-date' },
        ]),
      )
    })
    await page.goto(TIDE)
    await expect(page.locator('#tdList .note-item')).toHaveCount(5)

    const groups = page.locator('#tdList > .note-group')
    await expect(groups).toHaveCount(4)
    await expect(groups).toHaveText(['今天', '昨天', '本周', '更早'])

    const groupInfo = await groups.evaluateAll((els) =>
      els.map((el) => ({
        tag: el.tagName,
        role: el.getAttribute('role'),
        tabindex: el.getAttribute('tabindex'),
      })),
    )
    for (const info of groupInfo) {
      expect(info.tag).toBe('LI')
      expect(info.role).toBe('presentation')
      expect(info.tabindex).toBeNull()
    }

    // 组内按 updatedAt 倒序：更早组里较新的“更早笔记”在“无效时间笔记”之前
    // 列表顺序：今天/昨天/本周各 1 条，更早组 2 条（第 4、5 个 note-item）
    const items = page.locator('#tdList .note-item')
    await expect(items).toHaveCount(5)
    await expect(items.nth(3).locator('.note-title')).toHaveText('更早笔记')
    await expect(items.nth(4).locator('.note-title')).toHaveText('无效时间笔记')

    // 搜索保留分组；“笔记”命中全部
    await page.locator('#tdSearch').fill('笔记')
    await expect(page.locator('#tdList .note-item')).toHaveCount(5)
    await expect(groups).toHaveText(['今天', '昨天', '本周', '更早'])

    // 搜索只命中“今天”
    await page.locator('#tdSearch').fill('今天')
    await expect(page.locator('#tdList .note-item')).toHaveCount(1)
    await expect(groups).toHaveText(['今天'])

    // 无匹配：原有空态
    await page.locator('#tdSearch').fill('不存在的词zzz')
    await expect(page.locator('#tdNoResult')).toBeVisible()
    // 既有空态会把搜索词插进提示文本（例如“没有匹配「xxx」的笔记”），保留原行为。
    await expect(page.locator('#tdNoResultTitle')).toContainText('没有匹配')
    await expect(page.locator('#tdNoResultTitle')).toContainText('的笔记')
    await expect(page.locator('#tdList')).toBeHidden()
  })
})

test.describe('O1 Mint 删除确认与撤销', () => {
  test('游客：确认/取消/Esc、撤销恢复、8 秒过期、刷新不出现且不发 API', async ({ page }) => {
    const mintCalls: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/mint/tasks')) mintCalls.push(`${request.method()} ${request.url()}`)
    })

    await page.goto(MINT)
    await expect(page.locator('#boardSummary')).toHaveText('还没有任务，从下方添加第一条')
    await expect(page.locator('#doneBar')).toHaveAttribute('aria-valuenow', '0')

    const title = 'Mint 撤销任务'
    await page.locator('#compose-todo').fill(title)
    await page.locator('#compose-todo').press('Enter')
    const card = page.locator('#cards-todo .card', { hasText: title })
    await expect(card).toHaveCount(1)

    // 打开详情 → 删除出现内联确认；Esc 关闭整个弹窗并取消
    await card.click()
    await expect(page.locator('#taskDialog')).toHaveAttribute('open', '')
    await page.locator('#taskDelete').click()
    await expect(page.locator('#deleteConfirm')).toBeVisible()
    await expect(page.locator('#deleteConfirm')).toHaveAttribute('aria-live', 'assertive')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('deleteCancel')
    await expect(page.locator('#deleteConfirmText')).toHaveText('确定删除？')
    await page.keyboard.press('Escape')
    await expect(page.locator('#taskDialog')).not.toHaveAttribute('open', '')
    await expect(card).toHaveCount(1)

    // 再删除：先取消，不删除
    await card.click()
    await page.locator('#taskDelete').click()
    await page.locator('#deleteCancel').click()
    await expect(page.locator('#deleteConfirm')).toBeHidden()
    await expect(page.locator('#taskDelete')).toBeVisible()
    await expect(card).toHaveCount(1)

    // 确认删除 → 消失 + 撤销条；撤销 → 恢复并写入本地存储
    await page.locator('#taskDelete').click()
    await page.locator('#deleteConfirmBtn').click()
    await expect(page.locator('#taskDialog')).not.toHaveAttribute('open', '')
    await expect(card).toHaveCount(0)
    await expect(page.locator('#undoBar')).toBeVisible()
    await expect(page.locator('#undoBtn')).toHaveText('撤销')
    await page.locator('#undoBtn').click()
    await expect(card).toHaveCount(1)
    await expect(page.locator('#undoBar')).toBeHidden()
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const list = JSON.parse(window.localStorage.getItem('nimbus:mint:tasks') ?? '[]') as Array<{ title?: string }>
          return list.some((task) => task.title === 'Mint 撤销任务')
        }),
      )
      .toBe(true)
    await page.reload()
    await expect(page.locator('#cards-todo .card', { hasText: title })).toHaveCount(1)

    // 8 秒过期：删除后不撤销，刷新后不再出现
    await page.locator('#cards-todo .card', { hasText: title }).click()
    await page.locator('#taskDelete').click()
    await page.locator('#deleteConfirmBtn').click()
    await expect(page.locator('#undoBar')).toBeVisible()
    await expect(page.locator('#undoBar')).toBeHidden({ timeout: 10_000 })
    await page.reload()
    await expect(page.locator('#cards-todo .card', { hasText: title })).toHaveCount(0)

    expect(mintCalls).toEqual([])
  })

  test('账号：确认删除后撤销恰好 1 次 DELETE + 1 次 POST，恢复并清理', async ({ page }) => {
    await login(page, 'qa_bob')
    await page.goto(MINT)
    await expect(page.locator('#accountStatus')).toHaveAttribute('data-mode', 'account', { timeout: 10_000 })

    const title = `Mint 账号撤销 ${Date.now()}`
    await page.locator('#compose-todo').fill(title)
    await page.locator('#compose-todo').press('Enter')
    const card = page.locator('#cards-todo .card', { hasText: title })
    await expect(card).toHaveCount(1)

    const counts = { del: 0, post: 0 }
    page.on('request', (request) => {
      if (!request.url().includes('/api/mint/tasks')) return
      if (request.method() === 'DELETE') counts.del += 1
      if (request.method() === 'POST') counts.post += 1
    })

    await card.click()
    await page.locator('#taskDelete').click()
    await page.locator('#deleteConfirmBtn').click()
    await expect(card).toHaveCount(0)
    await expect(page.locator('#undoBar')).toBeVisible()
    await expect.poll(() => counts.del, { timeout: 10_000 }).toBe(1)
    expect(counts.post).toBe(0)

    await page.locator('#undoBtn').click()
    await expect(card).toHaveCount(1)
    await expect.poll(() => counts.post, { timeout: 10_000 }).toBe(1)
    expect(counts.del).toBe(1)
    await expect(page.locator('#undoBar')).toBeHidden()

    // 清理恢复出来的任务
    await card.click()
    await page.locator('#taskDelete').click()
    await page.locator('#deleteConfirmBtn').click()
    await expect(card).toHaveCount(0)
  })
})

test.describe('O7 Mint 排序与完成率', () => {
  test('三排序、刷新恢复、非手动/搜索禁拖提示、完成率 aria 与进度条', async ({ page }) => {
    await page.addInitScript(() => {
      const now = Date.now()
      const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
      const tasks = [
        { id: 't-high', title: '高优先级', notes: '', tag: '', priority: 'high', status: 'todo', position: 2, createdAt: iso(1000), updatedAt: iso(5) },
        { id: 't-low', title: '低优先级', notes: '', tag: '', priority: 'low', status: 'todo', position: 1, createdAt: iso(1000), updatedAt: iso(1) },
        { id: 't-normal', title: '普通优先级', notes: '', tag: '', priority: 'normal', status: 'todo', position: 3, createdAt: iso(1000), updatedAt: iso(3) },
        { id: 't-doing-a', title: '进行中 A', notes: '', tag: '', priority: 'normal', status: 'doing', position: 1, createdAt: iso(1000), updatedAt: iso(6) },
        { id: 't-doing-b', title: '进行中 B', notes: '', tag: '', priority: 'normal', status: 'doing', position: 2, createdAt: iso(1000), updatedAt: iso(7) },
        { id: 't-done-a', title: '已完成 A', notes: '', tag: '', priority: 'normal', status: 'done', position: 1, createdAt: iso(1000), updatedAt: iso(8) },
        { id: 't-done-b', title: '已完成 B', notes: '', tag: '', priority: 'normal', status: 'done', position: 2, createdAt: iso(1000), updatedAt: iso(9) },
        { id: 't-done-c', title: '已完成 C', notes: '', tag: '', priority: 'normal', status: 'done', position: 3, createdAt: iso(1000), updatedAt: iso(10) },
      ]
      window.localStorage.setItem('nimbus:mint:tasks', JSON.stringify(tasks))
    })
    await page.goto(MINT)
    await expect(page.locator('#cards-todo .card')).toHaveCount(3)
    await expect(page.locator('#boardSummary')).toContainText('8 项任务 · 3 项已完成（38%）')
    const bar = page.locator('#doneBar')
    await expect(bar).toHaveAttribute('aria-valuenow', '38')
    await expect(bar).toHaveAttribute('aria-valuetext', '3/8 已完成')
    expect(await bar.evaluate((el) => (el as HTMLElement).style.width)).toBe('38%')

    const order = async () =>
      page.locator('#cards-todo .card .card-title').allTextContents()
    // 手动：position 升序
    expect(await order()).toEqual(['低优先级', '高优先级', '普通优先级'])

    // 优先级：高 → 正常 → 低
    await page.locator('#taskSort').selectOption('priority')
    await expect.poll(order).toEqual(['高优先级', '普通优先级', '低优先级'])
    await expect(page.locator('#dragHint')).toBeVisible()
    await expect(page.locator('#board')).toHaveClass(/is-drag-locked/)
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('nimbus:mint:sort')))
      .toBe('priority')

    // 刷新保留排序偏好与顺序
    await page.reload()
    await expect(page.locator('#taskSort')).toHaveValue('priority')
    await expect.poll(order).toEqual(['高优先级', '普通优先级', '低优先级'])

    // 最近更新：updatedAt 倒序（低 1 分钟、普通 3 分钟、高 5 分钟）
    await page.locator('#taskSort').selectOption('updated')
    await expect.poll(order).toEqual(['低优先级', '普通优先级', '高优先级'])

    // 搜索时保留提示；切回手动并清空搜索后恢复可拖
    await page.locator('#taskSearch').fill('普通')
    await expect(page.locator('#cards-todo .card')).toHaveCount(1)
    await expect(page.locator('#dragHint')).toBeVisible()
    await page.locator('#taskSort').selectOption('manual')
    await expect(page.locator('#dragHint')).toBeVisible()
    await page.locator('#taskSearch').fill('')
    await expect(page.locator('#cards-todo .card')).toHaveCount(3)
    await expect(page.locator('#dragHint')).toBeHidden()
    await expect(page.locator('#board')).not.toHaveClass(/is-drag-locked/)
    await expect
      .poll(async () => page.evaluate(() => window.localStorage.getItem('nimbus:mint:sort')))
      .toBe('manual')
  })
})

test.describe('O3 Atlas 导入与任务清单', () => {
  test('H1 优先、无 H1 用文件名、重名后缀、编辑不改导入标题', async ({ page }) => {
    await page.goto(ATLAS)
    await expect(page.locator('#preview')).toBeVisible()

    await page.locator('#file-input').setInputFiles({
      name: 'import-h1.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# 导入标题 ###\n\n正文'),
    })
    await expect(page.locator('#doc-title')).toHaveValue('导入标题')

    await page.locator('#editor').fill('# 正文换了标题\n\n正文')
    await expect(page.locator('#doc-title')).toHaveValue('导入标题')

    await page.locator('#file-input').setInputFiles({
      name: 'another-name.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# 导入标题\n\n第二篇'),
    })
    await expect(page.locator('#doc-title')).toHaveValue('导入标题 (2)')

    await page.locator('#file-input').setInputFiles({
      name: 'plain-file.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('没有一级标题的正文'),
    })
    await expect(page.locator('#doc-title')).toHaveValue('plain-file')
  })

  test('任务清单渲染、行中标记不误判、表格保留、XSS 不执行', async ({ page }) => {
    await page.goto(ATLAS)
    const body = [
      '# 清单测试',
      '',
      '- [ ] 待办',
      '- [x] 已完成',
      '1. [ ] 有序待办',
      '',
      '查看 [ ] 的用法',
      '',
      '| 名称 | 值 |',
      '| --- | --- |',
      '| A | 1 |',
    ].join('\n')
    await page.locator('#file-input').setInputFiles({
      name: 'checklist.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(body),
    })
    await expect(page.locator('#doc-title')).toHaveValue('清单测试')

    const preview = page.locator('#preview')
    await expect(preview.locator('.task-box')).toHaveCount(3)
    await expect(preview.locator('.task-box[aria-label="未完成"]')).toHaveCount(2)
    await expect(preview.locator('.task-box[aria-label="已完成"]')).toHaveCount(1)
    await expect(preview.locator('li').filter({ hasText: '待办' }).first()).not.toContainText('[ ]')
    await expect(preview.locator('li').filter({ hasText: '已完成' }).first()).not.toContainText('[x]')
    await expect(preview).toContainText('查看 [ ] 的用法')
    await expect(preview.locator('table')).toBeVisible()
    await expect(preview.locator('table')).toContainText('A')

    await page.locator('#file-input').setInputFiles({
      name: 'xss.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        [
          '# XSS 测试',
          '',
          '<script>window.__atlasXss = 1</script>',
          '',
          '<img src="x" onerror="window.__atlasXss = 2">',
          '',
          '[点击](javascript:window.__atlasXss = 3)',
        ].join('\n'),
      ),
    })
    await expect(page.locator('#doc-title')).toHaveValue('XSS 测试')
    await expect(preview.locator('script')).toHaveCount(0)
    await expect(preview.locator('img[onerror]')).toHaveCount(0)
    const xssState = await page.evaluate(() => (window as unknown as { __atlasXss?: number }).__atlasXss)
    expect(xssState).toBeUndefined()
    const javascriptLinks = await preview
      .locator('a[href]')
      .evaluateAll((links) => links.filter((link) => (link.getAttribute('href') ?? '').toLowerCase().startsWith('javascript:')))
    expect(javascriptLinks).toHaveLength(0)
  })
})
