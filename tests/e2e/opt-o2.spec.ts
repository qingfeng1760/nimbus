import { expect, test, type Page, type Route } from '@playwright/test'

/**
 * Nimbus v3 · O2 管理端留言 UI（搜索 / 计数 / 加载更多 / 空态 / 状态操作后计数）。
 * 运行：npx playwright test tests/e2e/opt-o2.spec.ts
 * 前提：服务已启动，qa_alice 为管理员（与 v2.spec.ts 相同）。
 *
 * 本文件用 page.route 模拟 /api/admin/guestbook 的查询、PATCH 与 DELETE，
 * 让 UI 行为（防抖、回车、游标、追加、aria-busy、失败重试、计数刷新）
 * 不依赖 50+ 条真实 fixture 也能确定性验证；真实 API 的搜索/分页/计数
 * 契约由 tests/api-v2.mjs 覆盖。真实数据的端到端验收仍需 Lead 另跑。
 */

const PW = 'QaPassw0rd!'
const SEARCH_TOKEN = 'o2-ui-search'

type Status = 'visible' | 'pending' | 'hidden'
type Item = {
  id: number
  body: string
  author: string
  username: string
  userId: number
  status: Status
  createdAt: string
}

type MockState = {
  items: Item[]
  requests: URL[]
  failNextMore: boolean
  holdNextMore: boolean
  releaseMore: (() => void) | null
}

function makeItems(total: number, pending = 0): Item[] {
  const items: Item[] = []
  for (let index = 0; index < total; index += 1) {
    const status: Status = index < pending ? 'pending' : index % 2 === 0 ? 'visible' : 'hidden'
    items.push({
      id: 1000 - index,
      body: index < 3 ? `${SEARCH_TOKEN} 搜索目标 ${index}` : `普通留言 ${index}`,
      author: 'qa_bob',
      username: 'qa_bob',
      userId: 2,
      status,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    })
  }
  return items
}

function createState(total: number, pending = 0): MockState {
  return {
    items: makeItems(total, pending),
    requests: [],
    failNextMore: false,
    holdNextMore: false,
    releaseMore: null,
  }
}

function countItems(items: Item[], q: string) {
  const needle = q.trim().toLowerCase()
  const matched = needle
    ? items.filter((item) => `${item.body} ${item.username} ${item.author}`.toLowerCase().includes(needle))
    : items
  const counts = { all: matched.length, visible: 0, pending: 0, hidden: 0 }
  for (const item of matched) counts[item.status] += 1
  return { matched, counts }
}

async function installMock(page: Page, state: MockState) {
  await page.route(/\/api\/admin\/guestbook/, async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    state.requests.push(url)

    if (request.method() === 'GET' && url.pathname === '/api/admin/guestbook') {
      if (state.holdNextMore && url.searchParams.has('beforeId')) {
        state.holdNextMore = false
        await new Promise<void>((resolve) => {
          state.releaseMore = resolve
        })
      }
      if (state.failNextMore && url.searchParams.has('beforeId')) {
        state.failNextMore = false
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'INTERNAL' } }),
        })
        return
      }

      const q = url.searchParams.get('q') ?? ''
      const status = url.searchParams.get('status') ?? 'all'
      const limit = Number(url.searchParams.get('limit') ?? 50)
      const beforeRaw = url.searchParams.get('beforeId')
      const beforeId = beforeRaw ? Number(beforeRaw) : null
      const { matched, counts } = countItems(state.items, q)
      const filtered = matched
        .filter((item) => status === 'all' || item.status === status)
        .filter((item) => beforeId === null || item.id < beforeId)
        .sort((a, b) => b.id - a.id)
      const pageItems = filtered.slice(0, limit)
      const hasMore = filtered.length > limit
      const nextBeforeId = hasMore ? (pageItems[pageItems.length - 1]?.id ?? null) : null
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: pageItems, hasMore, nextBeforeId, counts }),
      })
      return
    }

    if (request.method() === 'PATCH') {
      const id = Number(url.pathname.split('/').pop())
      const payload = request.postDataJSON() as { status?: Status }
      const item = state.items.find((entry) => entry.id === id)
      if (!item || !payload.status) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'NOT_FOUND' } }),
        })
        return
      }
      item.status = payload.status
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, id, status: payload.status }),
      })
      return
    }

    if (request.method() === 'DELETE') {
      const id = Number(url.pathname.split('/').pop())
      const index = state.items.findIndex((entry) => entry.id === id)
      if (index === -1) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'NOT_FOUND' } }),
        })
        return
      }
      state.items.splice(index, 1)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      })
      return
    }

    await route.continue()
  })
}

/** 与服务端 /me 的登录流程一致；必须先装好 mock 再登录，避免首屏请求打到真实接口。 */
async function loginAdmin(page: Page) {
  await page.goto('/login?next=%2Fme')
  await page.locator('#loginAccount').fill('qa_alice')
  await page.locator('#loginPassword').fill(PW)
  await page.locator('.auth-panel--login button[type=submit]').click()
  await page.waitForURL(/\/me$/)
  await expect(page.locator('#sec-admin')).toBeVisible()
}

function tabButton(page: Page, index: number) {
  return page.locator('#sec-admin .admin-gb-tabs button').nth(index)
}

test('O2 管理端：计数、空态、防抖搜索、回车与清空', async ({ page }) => {
  const state = createState(8)
  await installMock(page, state)
  await loginAdmin(page)

  // 默认在“待审”，无待审留言；计数来自接口（含 0）。
  await expect(page.locator('#sec-admin .admin-gb-empty')).toContainText('没有待审留言')
  await expect(tabButton(page, 0)).toHaveText('全部 (8)')
  await expect(tabButton(page, 1)).toHaveText('待审 (0)')
  await expect(tabButton(page, 2)).toHaveText('已显示 (4)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (4)')

  // 输入后 300ms 防抖提交；counts 按当前 q 分布（待审 tab 下无结果）。
  const input = page.getByLabel('搜索留言内容或作者')
  await input.fill(SEARCH_TOKEN)
  await expect
    .poll(() => state.requests.some((url) => url.searchParams.get('q') === SEARCH_TOKEN))
    .toBe(true)
  await expect(page.locator('#sec-admin .admin-gb-empty')).toHaveText('没有匹配的留言')
  await expect(page.locator('#sec-admin .admin-gb-item')).toHaveCount(0)
  await expect(tabButton(page, 0)).toHaveText('全部 (3)')
  await expect(tabButton(page, 1)).toHaveText('待审 (0)')
  await expect(tabButton(page, 2)).toHaveText('已显示 (2)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (1)')

  // 切到“全部”：带当前 q 重新从第一页请求并显示匹配项。
  await tabButton(page, 0).click()
  await expect(page.locator('#sec-admin .admin-gb-item')).toHaveCount(3)
  await expect(page.locator('#sec-admin .admin-gb-list')).toContainText(SEARCH_TOKEN)
  await expect
    .poll(() => {
      const last = state.requests[state.requests.length - 1]
      return last ? `${last.searchParams.get('status')}|${last.searchParams.get('q')}` : ''
    })
    .toBe(`all|${SEARCH_TOKEN}`)

  // 回车立即提交（不等防抖），精确命中 1 条。
  const exact = `${SEARCH_TOKEN} 搜索目标 0`
  await input.fill(exact)
  await input.press('Enter')
  await expect.poll(() => state.requests.some((url) => url.searchParams.get('q') === exact)).toBe(true)
  await expect(page.locator('#sec-admin .admin-gb-item')).toHaveCount(1)
  await expect(tabButton(page, 0)).toHaveText('全部 (1)')
  await expect(tabButton(page, 2)).toHaveText('已显示 (1)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (0)')

  // 清空：回到无 q 的第一页。
  await page.getByRole('button', { name: '清空' }).click()
  await expect(input).toHaveValue('')
  await expect(page.locator('#sec-admin .admin-gb-item')).toHaveCount(8)
  await expect(tabButton(page, 0)).toHaveText('全部 (8)')
  await expect
    .poll(() => state.requests.some((url) => !url.searchParams.get('q') && url.searchParams.get('status') === 'all'))
    .toBe(true)
})

test('O2 管理端：加载更多追加、aria-busy、失败重试', async ({ page }) => {
  const state = createState(65)
  await installMock(page, state)
  await loginAdmin(page)

  await expect(tabButton(page, 0)).toHaveText('全部 (65)')
  await expect(tabButton(page, 1)).toHaveText('待审 (0)')
  await expect(page.locator('#sec-admin .admin-gb-empty')).toContainText('没有待审留言')

  await tabButton(page, 0).click()
  const items = page.locator('#sec-admin .admin-gb-item')
  await expect(items).toHaveCount(50)
  const loadMore = page.getByRole('button', { name: '加载更多' })
  await expect(loadMore).toBeVisible()
  const box = await loadMore.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)

  // 首次加载更多失败：保留首屏 50 条，出现错误文案和“重试”按钮。
  state.failNextMore = true
  await loadMore.click()
  const moreError = page.locator('#sec-admin .admin-gb-more-error')
  await expect(moreError).toBeVisible()
  await expect(moreError).toHaveText('操作失败，请稍后重试')
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  await expect(items).toHaveCount(50)

  // 重试成功：请求带 beforeId，追加而不是替换；加载中禁用并标记 aria-busy。
  state.holdNextMore = true
  await page.getByRole('button', { name: '重试' }).click()
  await expect.poll(() => state.releaseMore !== null).toBe(true)
  await expect(page.locator('#sec-admin .admin-gb-list')).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('button', { name: '加载中…' })).toBeDisabled()
  state.releaseMore?.()
  state.releaseMore = null

  await expect(items).toHaveCount(65)
  await expect(page.locator('#sec-admin .admin-gb-list')).toHaveAttribute('aria-busy', 'false')
  await expect(moreError).toHaveCount(0)
  await expect(page.getByRole('button', { name: '加载更多' })).toHaveCount(0)

  const moreRequests = state.requests.filter((url) => url.searchParams.has('beforeId'))
  expect(moreRequests.length).toBe(2)
  expect(moreRequests.every((url) => url.searchParams.get('beforeId') === '951')).toBe(true)
  expect(moreRequests.every((url) => url.searchParams.get('status') === 'all')).toBe(true)
})

test('O2 管理端：通过 / 隐藏 / 删除后列表与计数同步', async ({ page }) => {
  const state = createState(5, 2)
  await installMock(page, state)
  await loginAdmin(page)

  const items = page.locator('#sec-admin .admin-gb-item')
  await expect(tabButton(page, 0)).toHaveText('全部 (5)')
  await expect(tabButton(page, 1)).toHaveText('待审 (2)')
  await expect(tabButton(page, 2)).toHaveText('已显示 (2)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (1)')
  await expect(items).toHaveCount(2)

  // 待审 → 通过：当前“待审”tab 里该条消失，计数随之变化。
  await items.first().getByRole('button', { name: '通过' }).click()
  await expect(items).toHaveCount(1)
  await expect(tabButton(page, 0)).toHaveText('全部 (5)')
  await expect(tabButton(page, 1)).toHaveText('待审 (1)')
  await expect(tabButton(page, 2)).toHaveText('已显示 (3)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (1)')

  // 切到“全部”，对刚通过的留言做隐藏 / 通过 / 删除。
  await tabButton(page, 0).click()
  await expect(items).toHaveCount(5)
  const first = items.first()
  await expect(first.locator('.admin-gb-status')).toHaveText('已显示')

  await first.getByRole('button', { name: '隐藏' }).click()
  await expect(first.locator('.admin-gb-status')).toHaveText('已隐藏')
  await expect(tabButton(page, 2)).toHaveText('已显示 (2)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (2)')

  await first.getByRole('button', { name: '通过' }).click()
  await expect(first.locator('.admin-gb-status')).toHaveText('已显示')
  await expect(tabButton(page, 2)).toHaveText('已显示 (3)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (1)')

  const body = await first.locator('.admin-gb-body').innerText()
  await first.getByRole('button', { name: '删除' }).click()
  await first.getByRole('button', { name: '确认删除' }).click()
  await expect(items).toHaveCount(4)
  await expect(page.locator('#sec-admin .admin-gb-list')).not.toContainText(body)
  await expect(tabButton(page, 0)).toHaveText('全部 (4)')
  await expect(tabButton(page, 1)).toHaveText('待审 (1)')
  await expect(tabButton(page, 2)).toHaveText('已显示 (2)')
  await expect(tabButton(page, 3)).toHaveText('已隐藏 (1)')
})
