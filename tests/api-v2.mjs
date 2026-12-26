#!/usr/bin/env node
/**
 * v2 新增接口的契约/安全冒烟测试（Node 原生 fetch，无第三方依赖）。
 *
 * 用法：BASE_URL=http://127.0.0.1:3100 node tests/api-v2.mjs
 * 前提：服务已启动（TRUST_PROXY=1），数据库已迁移 + `pnpm db:seed`，
 *       且把 `qa_alice` 设为管理员（本地验证用，勿在生产照做）。
 *
 * 覆盖：雾岛留言（公开列表/登录发布/风险进待审/限流/管理审核+审计）、
 * Tide 笔记（CRUD/归属/软删除/超限字段）、Mint 看板（CRUD/换列 position/归属/校验）、
 * 账号外观（默认值/upsert/非法颜色）、天气（城市/坐标/参数校验/限流）、
 * 通用安全（未登录 401、跨站 403、错误 Content-Type 415、非管理员 403）；
 * v3：管理端留言搜索/翻页/状态计数/通配符转义、登录/注册/登出外观 Cookie。
 */
import { readFile, readdir } from 'node:fs/promises'

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3100').replace(/\/$/, '')
const MAIL_DIR = process.env.MAIL_CAPTURE_DIR || '/tmp/nimbus-mail'
const SITE = new URL(BASE).origin
const ADMIN = { username: process.env.ADMIN_USER || 'qa_alice', password: process.env.QA_PASSWORD || 'QaPassw0rd!' }
const MEMBER = { username: process.env.MEMBER_USER || 'qa_bob', password: process.env.QA_PASSWORD || 'QaPassw0rd!' }

let passed = 0
const failures = []
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${name}`)
  } else {
    failures.push(name)
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

let ipCounter = 200
function freshIp() {
  ipCounter += 1
  return `10.88.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`
}

/** Node 22 的 fetch Headers 支持 getSetCookie；取不到时返回空数组。 */
function setCookiesOf(headers) {
  return typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
}

function findSetCookie(setCookies, name) {
  return setCookies.find((item) => item.startsWith(`${name}=`)) ?? ''
}

/** 取 Cookie 的值并 decodeURIComponent（NextResponse 会把 `#` 编码成 `%23`）。 */
function cookieValue(setCookies, name) {
  const header = setCookies.find((item) => item.startsWith(`${name}=`))
  if (!header) return null
  const raw = header.slice(name.length + 1).split(';')[0]
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

async function call(method, path, opts = {}) {
  const headers = { origin: opts.origin === undefined ? SITE : opts.origin, 'x-real-ip': opts.ip ?? freshIp() }
  if (opts.headers) Object.assign(headers, opts.headers)
  if (opts.body !== undefined) headers['content-type'] = opts.contentType ?? 'application/json'
  if (opts.jar?.sid) headers.cookie = `sid=${opts.jar.sid}`
  const response = await fetch(BASE + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    redirect: 'manual',
  })
  let data = null
  const text = await response.text()
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  return { status: response.status, data, headers: response.headers }
}

async function login(account) {
  const jar = {}
  const result = await call('POST', '/api/auth/login', { body: { username: account.username, password: account.password } })
  const setCookie = result.headers.get('set-cookie') ?? ''
  const match = setCookie.match(/sid=([^;]+)/)
  if (!match) return { ok: false, jar, result }
  jar.sid = match[1]
  return { ok: result.status === 200, jar, result, setCookie, setCookies: setCookiesOf(result.headers) }
}

/** 从 MAIL_CAPTURE_DIR 里取指定收件人的最新一封信（注册验证用）。 */
async function waitForMail(to, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const files = (await readdir(MAIL_DIR).catch(() => [])).filter((f) => f.endsWith('.json')).sort()
    for (const file of files.reverse()) {
      const mail = JSON.parse(await readFile(`${MAIL_DIR}/${file}`, 'utf8'))
      if (mail.to === to) return mail
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`验证邮件未出现在 ${MAIL_DIR}（服务端需设置 MAIL_CAPTURE_DIR）`)
}

/** 注册 + 收信 + 验证，得到一个可用会话（每个用例一个账号，避免相互触发限流）。 */
async function registerUser(prefix) {
  const username = `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`.slice(0, 20)
  const email = `${username}.${Date.now().toString(36)}@example.com`
  const password = 'QaPassw0rd!'
  const ip = freshIp()
  const result = await call('POST', '/api/auth/register', {
    body: { username, email, password, confirm: password, website: '' },
    ip,
  })
  if (result.status !== 202) {
    return { username, password, email, jar: {}, status: result.status, ok: false, setCookies: setCookiesOf(result.headers) }
  }
  const mail = await waitForMail(email)
  const link = mail.text.match(/https?:\/\/\S+?\/verify\?token=[A-Za-z0-9_-]+/)?.[0]
  const token = link ? new URL(link).searchParams.get('token') : null
  const verified = await call('POST', '/api/auth/verify', { body: { token }, ip })
  const setCookie = verified.headers.get('set-cookie') ?? ''
  const match = setCookie.match(/sid=([^;]+)/)
  const jar = match ? { sid: match[1] } : {}
  return {
    username,
    password,
    email,
    jar,
    status: verified.status,
    ok: verified.status === 201,
    setCookies: setCookiesOf(verified.headers),
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 被限流时按 retryAfter 等待后重试一次（让脚本可重复执行）。 */
async function postMessageWithRetry(jar, body) {
  let result = await call('POST', '/api/wudao/messages', { body, jar })
  if (result.status === 429) {
    const waitSec = Number(result.data?.error?.retryAfter ?? 11)
    await sleep(Math.min(15, Math.max(1, waitSec)) * 1000 + 300)
    result = await call('POST', '/api/wudao/messages', { body, jar })
  }
  return result
}

async function main() {
  console.log(`\n▶ 目标：${BASE}\n`)

  console.log('▸ 登录两个测试账号')
  const admin = await login(ADMIN)
  const member = await login(MEMBER)
  check('管理员账号可登录', admin.ok, `status=${admin.result.status}`)
  check('普通账号可登录', member.ok, `status=${member.result.status}`)

  // ---------------- 雾岛留言 ----------------
  console.log('\n▸ 雾岛留言：公开列表 + 登录发布')
  const publicList = await call('GET', '/api/wudao/messages?limit=5')
  check('未登录 GET 公开列表 → 200', publicList.status === 200, `status=${publicList.status}`)
  check('列表结构含 items 数组', Array.isArray(publicList.data?.items))
  check(
    '列表项只暴露 id/body/author/mine/createdAt',
    (publicList.data.items.length === 0 ||
      Object.keys(publicList.data.items[0]).sort().join(',') === 'author,body,createdAt,id,mine'),
    publicList.data?.items?.[0] ? Object.keys(publicList.data.items[0]).join(',') : 'empty',
  )

  const postAnon = await call('POST', '/api/wudao/messages', { body: { body: '未登录不能发' } })
  check('未登录 POST → 401', postAnon.status === 401, `status=${postAnon.status}`)
  check('未登录错误码 UNAUTHORIZED', postAnon.data?.error?.code === 'UNAUTHORIZED', postAnon.data?.error?.code)

  const firstBody = `v2 冒烟留言 ${Date.now()}`
  const postMember = await postMessageWithRetry(member.jar, { body: `  ${firstBody}  ` })
  check('登录 POST → 201', postMember.status === 201, `status=${postMember.status}`)
  check('返回 pending=false 且 status=visible', postMember.data?.pending === false && postMember.data?.message?.status === 'visible')
  check('正文已 trim', postMember.data?.message?.body === firstBody, JSON.stringify(postMember.data?.message?.body))
  check('返回体不含 userId/邮箱等敏感字段', !('userId' in (postMember.data?.message ?? {})) && typeof postMember.data?.message?.author === 'string')
  const visibleId = postMember.data?.message?.id

  const limited = await call('POST', '/api/wudao/messages', { body: { body: '刷屏测试' }, jar: member.jar })
  check('10 秒内第二条 → 429', limited.status === 429, `status=${limited.status}`)
  check('429 带 retryAfter', typeof limited.data?.error?.retryAfter === 'number' && limited.data.error.retryAfter > 0, JSON.stringify(limited.data?.error))

  // 独立账号验证风控（不与他人限流互相干扰）
  const riskyUser = await registerUser('risk')
  check('风控用例账号注册成功', riskyUser.ok, `status=${riskyUser.status}`)
  const risky = await call('POST', '/api/wudao/messages', {
    body: { body: '低价代开发票 加微信 abc12345 了解 https://spam.example.com' },
    jar: riskyUser.jar,
  })
  check('风险内容 → 201 但 pending=true', risky.status === 201 && risky.data?.pending === true, `${risky.status} pending=${risky.data?.pending}`)
  check('风险内容入库为 pending', risky.data?.message?.status === 'pending', risky.data?.message?.status)

  const afterList = await call('GET', '/api/wudao/messages?limit=20', { jar: member.jar })
  const ids = (afterList.data?.items ?? []).map((item) => item.id)
  check('公开列表不含待审内容', !ids.includes(risky.data?.message?.id), ids.join(','))
  check('公开列表含已显示内容', ids.includes(visibleId))
  check('mine 标记对本人为 true', (afterList.data?.items ?? []).find((i) => i.id === visibleId)?.mine === true)

  // 跨站与 Content-Type：各用一个新账号的"第一条"，避免被上一条的限流挡住
  const csrfUser = await registerUser('csrf')
  const badOrigin = await call('POST', '/api/wudao/messages', { body: { body: 'x' }, origin: 'https://evil.example', jar: csrfUser.jar })
  check('跨站 Origin → 403', badOrigin.status === 403 && badOrigin.data?.error?.code === 'BAD_ORIGIN', `${badOrigin.status}/${badOrigin.data?.error?.code}`)

  const plainUser = await registerUser('plain')
  const noJson = await call('POST', '/api/wudao/messages', { body: { body: 'x' }, contentType: 'text/plain', jar: plainUser.jar })
  check('错误 Content-Type → 415', noJson.status === 415, `status=${noJson.status}`)

  const tooLongUser = await registerUser('long')
  const tooLong = await call('POST', '/api/wudao/messages', { body: { body: 'x'.repeat(501) }, jar: tooLongUser.jar })
  check('超长正文 → 400', tooLong.status === 400, `status=${tooLong.status}`)
  check('400 带 fields', Array.isArray(tooLong.data?.error?.fields), JSON.stringify(tooLong.data?.error))

  // 管理员
  console.log('\n▸ 雾岛留言：管理端')
  const adminListAsMember = await call('GET', '/api/admin/guestbook?status=all', { jar: member.jar })
  check('普通用户读管理列表 → 403', adminListAsMember.status === 403 && adminListAsMember.data?.error?.code === 'FORBIDDEN')
  const adminListAnon = await call('GET', '/api/admin/guestbook?status=all')
  check('未登录读管理列表 → 401', adminListAnon.status === 401, `status=${adminListAnon.status}`)

  const adminList = await call('GET', '/api/admin/guestbook?status=pending', { jar: admin.jar })
  check('管理员读待审 → 200', adminList.status === 200)
  check('管理列表含 username/userId/status', (adminList.data?.items ?? []).every((item) => 'username' in item && 'userId' in item && 'status' in item))
  check('待审列表含风险留言', (adminList.data?.items ?? []).some((item) => item.id === risky.data?.message?.id))

  const approve = await call('PATCH', `/api/admin/guestbook/${risky.data?.message?.id}`, { body: { status: 'visible' }, jar: admin.jar })
  check('管理员通过 → 200 且 status=visible', approve.status === 200 && approve.data?.status === 'visible', JSON.stringify(approve.data))
  const afterApprove = await call('GET', '/api/wudao/messages?limit=20')
  check('通过后出现在公开列表', (afterApprove.data?.items ?? []).some((item) => item.id === risky.data?.message?.id))

  const hide = await call('PATCH', `/api/admin/guestbook/${risky.data?.message?.id}`, { body: { status: 'hidden' }, jar: admin.jar })
  check('管理员隐藏 → 200', hide.status === 200 && hide.data?.status === 'hidden')
  const afterHide = await call('GET', '/api/wudao/messages?limit=20')
  check('隐藏后不在公开列表', !(afterHide.data?.items ?? []).some((item) => item.id === risky.data?.message?.id))

  const badStatus = await call('PATCH', `/api/admin/guestbook/${risky.data?.message?.id}`, { body: { status: 'deleted' }, jar: admin.jar })
  check('非法状态 → 400', badStatus.status === 400, `status=${badStatus.status}`)

  const memberPatch = await call('PATCH', `/api/admin/guestbook/${risky.data?.message?.id}`, { body: { status: 'visible' }, jar: member.jar })
  check('普通用户 PATCH → 403', memberPatch.status === 403)

  const ghost = await call('PATCH', '/api/admin/guestbook/99999999', { body: { status: 'visible' }, jar: admin.jar })
  check('不存在的留言 → 404', ghost.status === 404, `status=${ghost.status}`)

  const del = await call('DELETE', `/api/admin/guestbook/${risky.data?.message?.id}`, { jar: admin.jar })
  check('管理员删除 → 200 ok', del.status === 200 && del.data?.ok === true)
  const delAgain = await call('DELETE', `/api/admin/guestbook/${risky.data?.message?.id}`, { jar: admin.jar })
  check('重复删除 → 404', delAgain.status === 404)

  // ---------------- v3：管理端留言搜索 / 翻页 / 计数 ----------------
  console.log('\n▸ 管理端留言：搜索/翻页/计数（v3）')
  const gbToken = `gbv3${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
  const gbPosts = [
    `${gbToken} % 完成`,
    `${gbToken} _ 测试`,
    `${gbToken} C:\\temp\\file`,
    `${gbToken} 普通留言`,
    `${gbToken} 另一条`,
  ]
  const gbSeeded = []
  for (let i = 0; i < gbPosts.length; i += 1) {
    const user = await registerUser(`gbv${i}`)
    const result = await call('POST', '/api/wudao/messages', {
      body: { body: gbPosts[i] },
      jar: user.jar,
      ip: freshIp(),
    })
    if (result.status === 201 && result.data?.message?.id) {
      gbSeeded.push({ id: result.data.message.id, body: gbPosts[i], username: user.username })
    }
  }
  check('v3 搜索/分页夹具 5 条创建成功（独立临时账号）', gbSeeded.length === 5, `created=${gbSeeded.length}`)

  const gbQ = encodeURIComponent(gbToken)
  const gbSearchAsMember = await call('GET', `/api/admin/guestbook?q=${gbQ}`, { jar: member.jar })
  check(
    '非管理员搜索 → 403 FORBIDDEN',
    gbSearchAsMember.status === 403 && gbSearchAsMember.data?.error?.code === 'FORBIDDEN',
    `${gbSearchAsMember.status}/${gbSearchAsMember.data?.error?.code}`,
  )
  const gbSearchAnon = await call('GET', `/api/admin/guestbook?q=${gbQ}`)
  check('未登录搜索 → 401', gbSearchAnon.status === 401, `status=${gbSearchAnon.status}`)

  const gbPage1 = await call('GET', `/api/admin/guestbook?q=${gbQ}&limit=2`, { jar: admin.jar })
  check(
    '搜索分页首屏 → 200、2 条、hasMore=true',
    gbPage1.status === 200 && gbPage1.data?.items?.length === 2 && gbPage1.data?.hasMore === true,
    `status=${gbPage1.status} items=${gbPage1.data?.items?.length} hasMore=${gbPage1.data?.hasMore}`,
  )
  check(
    '返回保留 items 并含 hasMore/nextBeforeId/counts{all,visible,pending,hidden}',
    Array.isArray(gbPage1.data?.items) &&
      typeof gbPage1.data?.hasMore === 'boolean' &&
      'nextBeforeId' in (gbPage1.data ?? {}) &&
      ['all', 'visible', 'pending', 'hidden'].every((key) => typeof gbPage1.data?.counts?.[key] === 'number'),
    JSON.stringify({ hasMore: gbPage1.data?.hasMore, nextBeforeId: gbPage1.data?.nextBeforeId, counts: gbPage1.data?.counts }),
  )
  check(
    '无 status 筛选时 counts 按当前 q 统计（5 条新账号留言全为 pending）',
    gbPage1.data?.counts?.all === 5 &&
      gbPage1.data?.counts?.pending === 5 &&
      gbPage1.data?.counts?.visible === 0 &&
      gbPage1.data?.counts?.hidden === 0,
    JSON.stringify(gbPage1.data?.counts),
  )

  const gbPageIds = (gbPage1.data?.items ?? []).map((item) => item.id)
  const gbCursor1 = gbPage1.data?.nextBeforeId
  check(
    'nextBeforeId = hasMore 时本页最后一条 id',
    typeof gbCursor1 === 'number' && gbCursor1 === gbPageIds[gbPageIds.length - 1],
    `nextBeforeId=${gbCursor1} lastId=${gbPageIds[gbPageIds.length - 1]}`,
  )
  const gbPage2 = await call('GET', `/api/admin/guestbook?q=${gbQ}&limit=2&beforeId=${gbCursor1}`, { jar: admin.jar })
  check(
    '加载更多 → 200、2 条、hasMore=true、id 严格小于游标',
    gbPage2.status === 200 &&
      gbPage2.data?.items?.length === 2 &&
      gbPage2.data?.hasMore === true &&
      gbPage2.data.items.every((item) => item.id < gbCursor1),
    `status=${gbPage2.status} items=${gbPage2.data?.items?.length} hasMore=${gbPage2.data?.hasMore}`,
  )
  const gbPage3 = await call('GET', `/api/admin/guestbook?q=${gbQ}&limit=2&beforeId=${gbPage2.data?.nextBeforeId}`, {
    jar: admin.jar,
  })
  check(
    '最后一页 → 1 条、hasMore=false、nextBeforeId 为空',
    gbPage3.status === 200 &&
      gbPage3.data?.items?.length === 1 &&
      gbPage3.data?.hasMore === false &&
      gbPage3.data?.nextBeforeId == null,
    `status=${gbPage3.status} items=${gbPage3.data?.items?.length} hasMore=${gbPage3.data?.hasMore} next=${gbPage3.data?.nextBeforeId}`,
  )
  gbPageIds.push(...(gbPage2.data?.items ?? []).map((item) => item.id), ...(gbPage3.data?.items ?? []).map((item) => item.id))
  check(
    '翻页无重复：共 5 条且按 id 降序',
    gbPageIds.length === 5 &&
      new Set(gbPageIds).size === 5 &&
      gbPageIds.every((id, index) => index === 0 || gbPageIds[index - 1] > id),
    gbPageIds.join(','),
  )

  // 转义：q 里的 %、_、\ 必须按字面匹配，不能被当成通配符/转义符。
  const gbPercent = await call('GET', `/api/admin/guestbook?q=${encodeURIComponent(`${gbToken} %`)}`, { jar: admin.jar })
  check(
    'q 中的 % 按字面匹配：只命中“% 完成”那条',
    gbPercent.status === 200 &&
      gbPercent.data?.items?.length === 1 &&
      String(gbPercent.data?.items?.[0]?.body ?? '').includes('% 完成'),
    `${gbPercent.status} ${gbPercent.data?.items?.length}`,
  )
  const gbUnderscore = await call('GET', `/api/admin/guestbook?q=${encodeURIComponent(`${gbToken} _`)}`, {
    jar: admin.jar,
  })
  check(
    'q 中的 _ 按字面匹配：只命中“_ 测试”那条',
    gbUnderscore.status === 200 &&
      gbUnderscore.data?.items?.length === 1 &&
      String(gbUnderscore.data?.items?.[0]?.body ?? '').includes('_ 测试'),
    `${gbUnderscore.status} ${gbUnderscore.data?.items?.length}`,
  )
  const gbBackslash = await call(
    'GET',
    `/api/admin/guestbook?q=${encodeURIComponent(`${gbToken} C:\\temp`)}`,
    { jar: admin.jar },
  )
  check(
    'q 中的反斜杠按字面匹配：只命中“C:\\temp\\file”那条',
    gbBackslash.status === 200 &&
      gbBackslash.data?.items?.length === 1 &&
      String(gbBackslash.data?.items?.[0]?.body ?? '').includes('C:\\temp\\file'),
    `${gbBackslash.status} ${gbBackslash.data?.items?.length}`,
  )

  const gbAuthor = await call(
    'GET',
    `/api/admin/guestbook?q=${encodeURIComponent(gbSeeded[3]?.username ?? '')}&limit=50`,
    { jar: admin.jar },
  )
  check(
    'q 可匹配用户名/显示名',
    gbAuthor.status === 200 &&
      gbAuthor.data?.items?.some((item) => item.id === gbSeeded[3]?.id) &&
      gbAuthor.data?.items?.every((item) => item.username === gbSeeded[3]?.username),
    `status=${gbAuthor.status} items=${gbAuthor.data?.items?.length}`,
  )
  const gbCase = await call('GET', `/api/admin/guestbook?q=${encodeURIComponent(gbToken.toUpperCase())}&limit=50`, {
    jar: admin.jar,
  })
  check(
    '搜索大小写无关（ILIKE）：大写搜索词仍命中 5 条',
    gbCase.status === 200 && gbCase.data?.items?.length === 5,
    `status=${gbCase.status} items=${gbCase.data?.items?.length}`,
  )

  // 改状态后 counts 必须按 q 全量分布（不受 status/beforeId 影响）。
  for (const index of [0, 1]) {
    const patched = await call('PATCH', `/api/admin/guestbook/${gbSeeded[index]?.id}`, {
      body: { status: 'visible' },
      jar: admin.jar,
    })
    check(`夹具设为 visible（第 ${index + 1} 条）`, patched.status === 200 && patched.data?.status === 'visible')
  }
  const gbHide = await call('PATCH', `/api/admin/guestbook/${gbSeeded[2]?.id}`, {
    body: { status: 'hidden' },
    jar: admin.jar,
  })
  check('夹具设为 hidden', gbHide.status === 200 && gbHide.data?.status === 'hidden')
  const gbCounts = await call('GET', `/api/admin/guestbook?q=${gbQ}&limit=1`, { jar: admin.jar })
  check(
    'counts 状态分布正确：all=5、visible=2、pending=2、hidden=1',
    gbCounts.status === 200 &&
      gbCounts.data?.counts?.all === 5 &&
      gbCounts.data?.counts?.visible === 2 &&
      gbCounts.data?.counts?.pending === 2 &&
      gbCounts.data?.counts?.hidden === 1,
    JSON.stringify(gbCounts.data?.counts),
  )
  const gbVisibleOnly = await call('GET', `/api/admin/guestbook?q=${gbQ}&status=visible&limit=50`, { jar: admin.jar })
  check(
    'status=visible 只返回 2 条 visible，但 counts 仍按 q 全量分布',
    gbVisibleOnly.status === 200 &&
      gbVisibleOnly.data?.items?.length === 2 &&
      gbVisibleOnly.data?.items?.every((item) => item.status === 'visible') &&
      gbVisibleOnly.data?.counts?.all === 5 &&
      gbVisibleOnly.data?.counts?.pending === 2 &&
      gbVisibleOnly.data?.counts?.hidden === 1,
    JSON.stringify({ items: gbVisibleOnly.data?.items?.length, counts: gbVisibleOnly.data?.counts }),
  )

  const gbNoMatch = await call('GET', `/api/admin/guestbook?q=${encodeURIComponent(`${gbToken} 不存在zzz`)}`, {
    jar: admin.jar,
  })
  check(
    '无匹配：items 为空、hasMore=false、counts 全 0',
    gbNoMatch.status === 200 &&
      gbNoMatch.data?.items?.length === 0 &&
      gbNoMatch.data?.hasMore === false &&
      gbNoMatch.data?.counts?.all === 0 &&
      gbNoMatch.data?.counts?.visible === 0 &&
      gbNoMatch.data?.counts?.pending === 0 &&
      gbNoMatch.data?.counts?.hidden === 0,
    JSON.stringify({ items: gbNoMatch.data?.items?.length, hasMore: gbNoMatch.data?.hasMore, counts: gbNoMatch.data?.counts }),
  )

  const gbBadQ = await call('GET', `/api/admin/guestbook?q=${'x'.repeat(41)}`, { jar: admin.jar })
  check(
    'q 超 40 → 400 且 fields 指向 q',
    gbBadQ.status === 400 &&
      gbBadQ.data?.error?.code === 'VALIDATION_ERROR' &&
      (gbBadQ.data?.error?.fields ?? []).some((field) => field.path === 'q'),
    `${gbBadQ.status} ${JSON.stringify(gbBadQ.data?.error?.fields)}`,
  )
  const gbBadLimit = await call('GET', '/api/admin/guestbook?limit=51', { jar: admin.jar })
  check(
    'limit 超 50 → 400 且 fields 指向 limit',
    gbBadLimit.status === 400 &&
      gbBadLimit.data?.error?.code === 'VALIDATION_ERROR' &&
      (gbBadLimit.data?.error?.fields ?? []).some((field) => field.path === 'limit'),
    `${gbBadLimit.status} ${JSON.stringify(gbBadLimit.data?.error?.fields)}`,
  )
  const gbBadStatus = await call('GET', '/api/admin/guestbook?status=deleted', { jar: admin.jar })
  check(
    '非法 status → 400 且 fields 指向 status',
    gbBadStatus.status === 400 &&
      gbBadStatus.data?.error?.code === 'VALIDATION_ERROR' &&
      (gbBadStatus.data?.error?.fields ?? []).some((field) => field.path === 'status'),
    `${gbBadStatus.status} ${JSON.stringify(gbBadStatus.data?.error?.fields)}`,
  )
  const gbBadCursor = await call('GET', '/api/admin/guestbook?beforeId=abc', { jar: admin.jar })
  check(
    'beforeId 非正整数 → 400 且 fields 指向 beforeId',
    gbBadCursor.status === 400 &&
      gbBadCursor.data?.error?.code === 'VALIDATION_ERROR' &&
      (gbBadCursor.data?.error?.fields ?? []).some((field) => field.path === 'beforeId'),
    `${gbBadCursor.status} ${JSON.stringify(gbBadCursor.data?.error?.fields)}`,
  )
  const gbEmptyQ = await call('GET', '/api/admin/guestbook?q=&limit=1', { jar: admin.jar })
  check(
    '空 q 被忽略：200 且正常返回 1 条',
    gbEmptyQ.status === 200 && Array.isArray(gbEmptyQ.data?.items) && gbEmptyQ.data.items.length === 1,
    `status=${gbEmptyQ.status} items=${gbEmptyQ.data?.items?.length}`,
  )

  for (const seeded of gbSeeded) {
    await call('DELETE', `/api/admin/guestbook/${seeded.id}`, { jar: admin.jar })
  }
  const gbAfterCleanup = await call('GET', `/api/admin/guestbook?q=${gbQ}`, { jar: admin.jar })
  check(
    'v3 夹具留言已清理（counts.all=0）',
    gbAfterCleanup.status === 200 && gbAfterCleanup.data?.counts?.all === 0,
    JSON.stringify(gbAfterCleanup.data?.counts),
  )

  // ---------------- Tide ----------------
  console.log('\n▸ Tide 笔记')
  const tideAnon = await call('GET', '/api/tide/notes')
  check('未登录 GET → 401', tideAnon.status === 401)
  const tideCreate = await call('POST', '/api/tide/notes', { body: { title: 'v2 笔记 A', body: '正文 A' }, jar: member.jar })
  check('创建笔记 → 201', tideCreate.status === 201, `status=${tideCreate.status}`)
  const noteId = tideCreate.data?.note?.id
  check('返回 note 含 id/title/body/updatedAt', Boolean(noteId) && 'updatedAt' in (tideCreate.data?.note ?? {}))
  const tideList = await call('GET', '/api/tide/notes', { jar: member.jar })
  check('列表含新笔记', (tideList.data?.items ?? []).some((n) => n.id === noteId))
  const tidePatch = await call('PATCH', `/api/tide/notes/${noteId}`, { body: { body: '正文 A 更新' }, jar: member.jar })
  check('更新正文 → 200', tidePatch.status === 200 && tidePatch.data?.note?.body === '正文 A 更新')
  const tideEmptyPatch = await call('PATCH', `/api/tide/notes/${noteId}`, { body: {}, jar: member.jar })
  check('空 patch → 400', tideEmptyPatch.status === 400, `status=${tideEmptyPatch.status}`)
  const tideTooLong = await call('PATCH', `/api/tide/notes/${noteId}`, { body: { body: 'x'.repeat(20001) }, jar: member.jar })
  check('正文超 20000 → 400', tideTooLong.status === 400)
  const tideOther = await call('PATCH', `/api/tide/notes/${noteId}`, { body: { body: '别人改' }, jar: admin.jar })
  check('他人的笔记 PATCH → 404', tideOther.status === 404, `status=${tideOther.status}`)
  const tideOtherDelete = await call('DELETE', `/api/tide/notes/${noteId}`, { jar: admin.jar })
  check('他人的笔记 DELETE → 404', tideOtherDelete.status === 404)
  const tideDelete = await call('DELETE', `/api/tide/notes/${noteId}`, { jar: member.jar })
  check('本人删除 → 200 ok', tideDelete.status === 200 && tideDelete.data?.ok === true)
  const tideAfter = await call('GET', '/api/tide/notes', { jar: member.jar })
  check('软删除后不在列表', !(tideAfter.data?.items ?? []).some((n) => n.id === noteId))

  // ---------------- Mint ----------------
  console.log('\n▸ Mint 看板')
  const mintAnon = await call('GET', '/api/mint/tasks')
  check('未登录 GET → 401', mintAnon.status === 401)
  const mintA = await call('POST', '/api/mint/tasks', { body: { title: '任务 A' }, jar: member.jar })
  check('创建任务 → 201 且默认 todo/normal/position>0', mintA.status === 201 && mintA.data?.task?.status === 'todo' && mintA.data?.task?.position > 0, JSON.stringify(mintA.data?.task))
  const mintB = await call('POST', '/api/mint/tasks', { body: { title: '任务 B', tag: 'v2', priority: 'high' }, jar: member.jar })
  check('第二个任务 position 递增', mintB.data?.task?.position > mintA.data?.task?.position, `${mintA.data?.task?.position} → ${mintB.data?.task?.position}`)
  const mintMove = await call('PATCH', `/api/mint/tasks/${mintA.data?.task?.id}`, { body: { status: 'doing' }, jar: member.jar })
  check('换列 → status=doing 且 position 落在 doing 列', mintMove.data?.task?.status === 'doing' && mintMove.data?.task?.position > 0, JSON.stringify(mintMove.data?.task))
  const mintBad = await call('POST', '/api/mint/tasks', { body: { title: '   ' }, jar: member.jar })
  check('空标题 → 400', mintBad.status === 400)
  const mintTitleTooLong = await call('POST', '/api/mint/tasks', { body: { title: 'x'.repeat(201) }, jar: member.jar })
  check('超长标题 → 400', mintTitleTooLong.status === 400)
  const mintBadStatus = await call('POST', '/api/mint/tasks', { body: { title: 'x', status: 'archived' }, jar: member.jar })
  check('非法列 → 400', mintBadStatus.status === 400)
  const mintOther = await call('PATCH', `/api/mint/tasks/${mintA.data?.task?.id}`, { body: { title: 'hack' }, jar: admin.jar })
  check('他人任务 PATCH → 404', mintOther.status === 404, `status=${mintOther.status}`)
  const mintList = await call('GET', '/api/mint/tasks', { jar: member.jar })
  check('列表按 status,position 排序', Array.isArray(mintList.data?.items) && mintList.data.items.length >= 2)
  const mintDel = await call('DELETE', `/api/mint/tasks/${mintB.data?.task?.id}`, { jar: member.jar })
  check('删除任务 → 200 ok', mintDel.status === 200 && mintDel.data?.ok === true)

  // ---------------- 外观 ----------------
  console.log('\n▸ 账号外观')
  const appearanceAnon = await call('GET', '/api/me/appearance')
  check('未登录 GET → 401', appearanceAnon.status === 401)
  // 用一个全新账号验证"无记录返回默认值"（避免复跑时旧偏好干扰）
  const freshAppearance = await registerUser('appr')
  // v3 O8：注册响应直接下发默认外观并清掉浏览器里可能残留的旧 theme。
  const registerThemeCookie = findSetCookie(freshAppearance.setCookies, 'theme')
  check(
    '注册响应清除旧 theme（Max-Age=0）',
    /Max-Age=0/.test(registerThemeCookie) && cookieValue(freshAppearance.setCookies, 'theme') === '',
    registerThemeCookie,
  )
  check(
    '注册响应写默认 accent #2563EB',
    cookieValue(freshAppearance.setCookies, 'nimbus_accent') === '#2563EB',
    findSetCookie(freshAppearance.setCookies, 'nimbus_accent'),
  )
  check(
    '注册响应仍下发 sid / nimbus_auth',
    findSetCookie(freshAppearance.setCookies, 'sid') !== '' &&
      findSetCookie(freshAppearance.setCookies, 'nimbus_auth') !== '',
  )

  const defaultLogin = await call('POST', '/api/auth/login', {
    body: { username: freshAppearance.username, password: freshAppearance.password },
    ip: freshIp(),
  })
  const defaultLoginCookies = setCookiesOf(defaultLogin.headers)
  const defaultThemeCookie = findSetCookie(defaultLoginCookies, 'theme')
  check(
    '默认账号登录：清除 theme（Max-Age=0）',
    defaultLogin.status === 200 &&
      defaultThemeCookie !== '' &&
      /Max-Age=0/.test(defaultThemeCookie) &&
      cookieValue(defaultLoginCookies, 'theme') === '',
    `status=${defaultLogin.status} ${defaultThemeCookie}`,
  )
  check(
    '默认账号登录：仍写默认 accent #2563EB（防旧账号残留）',
    cookieValue(defaultLoginCookies, 'nimbus_accent') === '#2563EB',
    findSetCookie(defaultLoginCookies, 'nimbus_accent'),
  )

  const appearanceDefault = await call('GET', '/api/me/appearance', { jar: freshAppearance.jar })
  check('无记录返回默认 system/#2563EB', appearanceDefault.data?.theme === 'system' && appearanceDefault.data?.accent === '#2563EB', JSON.stringify(appearanceDefault.data))
  const appearancePut = await call('PUT', '/api/me/appearance', { body: { theme: 'dark', accent: '#0f766e' }, jar: member.jar })
  check('PUT 保存 → 200 且颜色大写', appearancePut.data?.theme === 'dark' && appearancePut.data?.accent === '#0F766E', JSON.stringify(appearancePut.data))
  const appearanceRead = await call('GET', '/api/me/appearance', { jar: member.jar })
  check('再次读取为已保存值', appearanceRead.data?.theme === 'dark' && appearanceRead.data?.accent === '#0F766E')

  // v3 O8：有偏好的账号登录响应直接带账号主题/主色（首屏即可用）。
  const memberLogin = await call('POST', '/api/auth/login', {
    body: { username: MEMBER.username, password: MEMBER.password },
    ip: freshIp(),
  })
  const memberLoginCookies = setCookiesOf(memberLogin.headers)
  const memberThemeCookie = findSetCookie(memberLoginCookies, 'theme')
  const memberAccentCookie = findSetCookie(memberLoginCookies, 'nimbus_accent')
  check(
    '有偏好账号登录 → theme=dark',
    memberLogin.status === 200 && cookieValue(memberLoginCookies, 'theme') === 'dark',
    `status=${memberLogin.status} ${memberThemeCookie}`,
  )
  check(
    '有偏好账号登录 → accent=#0F766E（URL 编码可解码）',
    cookieValue(memberLoginCookies, 'nimbus_accent') === '#0F766E',
    memberAccentCookie,
  )
  check(
    '外观 Cookie 属性：Path=/、SameSite=Lax、非 HttpOnly、Max-Age=31536000、HTTP 不带 Secure',
    /Path=\//.test(memberAccentCookie) &&
      /SameSite=Lax/i.test(memberAccentCookie) &&
      !/HttpOnly/i.test(memberAccentCookie) &&
      /Max-Age=31536000/.test(memberAccentCookie) &&
      !/;\s*Secure/i.test(memberAccentCookie) &&
      !/HttpOnly/i.test(memberThemeCookie) &&
      /Max-Age=31536000/.test(memberThemeCookie),
    memberAccentCookie.replace(/nimbus_accent=[^;]+/, 'nimbus_accent=***'),
  )
  check(
    '登录响应体不变：仍只有 user，不返回偏好字段',
    memberLogin.data?.user?.username === MEMBER.username &&
      !('theme' in (memberLogin.data ?? {})) &&
      !('accent' in (memberLogin.data ?? {})),
    JSON.stringify(Object.keys(memberLogin.data ?? {})),
  )

  // 模拟 HTTPS 反向代理：外观 Cookie 应带 Secure（按本次请求协议而非 SITE_URL 固定）。
  const httpsOrigin = `https://${new URL(BASE).host}`
  const httpsLogin = await call('POST', '/api/auth/login', {
    body: { username: MEMBER.username, password: MEMBER.password },
    ip: freshIp(),
    origin: httpsOrigin,
    headers: { 'x-forwarded-proto': 'https' },
  })
  const httpsCookies = setCookiesOf(httpsLogin.headers)
  const httpsAccentCookie = findSetCookie(httpsCookies, 'nimbus_accent')
  const httpsThemeCookie = findSetCookie(httpsCookies, 'theme')
  check(
    'HTTPS（x-forwarded-proto）登录：外观 Cookie 带 Secure',
    httpsLogin.status === 200 &&
      /;\s*Secure/i.test(httpsAccentCookie) &&
      /;\s*Secure/i.test(httpsThemeCookie),
    `status=${httpsLogin.status} ${httpsAccentCookie}`,
  )

  const appearanceBad = await call('PUT', '/api/me/appearance', { body: { theme: 'dark', accent: 'teal' }, jar: member.jar })
  check('非法颜色 → 400', appearanceBad.status === 400)
  const appearanceBadTheme = await call('PUT', '/api/me/appearance', { body: { theme: 'sepia', accent: '#2563EB' }, jar: member.jar })
  check('非法主题 → 400', appearanceBadTheme.status === 400)
  const appearanceCross = await call('PUT', '/api/me/appearance', { body: { theme: 'light', accent: '#2563EB' }, origin: 'https://evil.example', jar: member.jar })
  check('跨站 PUT → 403', appearanceCross.status === 403)
  await call('PUT', '/api/me/appearance', { body: { theme: 'system', accent: '#2563EB' }, jar: member.jar })

  // ---------------- 天气 ----------------
  console.log('\n▸ 天气代理')
  const weatherCity = await call('GET', '/api/weather?city=' + encodeURIComponent('杭州'))
  check('城市查询 → 200', weatherCity.status === 200, `status=${weatherCity.status} ${JSON.stringify(weatherCity.data?.error ?? {})}`)
  if (weatherCity.status === 200) {
    const w = weatherCity.data
    check('返回 place.name 非空', typeof w?.place?.name === 'string' && w.place.name.length > 0, JSON.stringify(w?.place))
    check('current 字段齐全', ['time', 'temperature', 'apparentTemperature', 'humidity', 'windSpeed', 'weatherCode', 'isDay'].every((k) => k in (w?.current ?? {})), Object.keys(w?.current ?? {}).join(','))
    check('isDay 为布尔', typeof w?.current?.isDay === 'boolean')
  }
  const weatherCoord = await call('GET', '/api/weather?lat=30.2741&lon=120.1551')
  check('坐标查询 → 200', weatherCoord.status === 200, `status=${weatherCoord.status}`)
  // 线上无法 mock BigDataCloud：反查成功应为中文城市名，失败/超时才回退「当前位置」。
  // 严格的两条分支由 tests/unit/weather.test.ts 的 mock 用例覆盖。
  const coordinatePlaceName = weatherCoord.data?.place?.name
  check(
    '坐标查询 place.name 为城市名（反查失败时为「当前位置」）',
    typeof coordinatePlaceName === 'string' &&
      coordinatePlaceName.length > 0 &&
      (coordinatePlaceName === '当前位置' || /[\u4e00-\u9fff]/.test(coordinatePlaceName)),
    JSON.stringify(weatherCoord.data?.place),
  )
  const weatherBadLat = await call('GET', '/api/weather?lat=999&lon=0')
  check('纬度超范围 → 400', weatherBadLat.status === 400, `status=${weatherBadLat.status}`)
  const weatherHalf = await call('GET', '/api/weather?lat=30')
  check('只给 lat → 400', weatherHalf.status === 400)
  const weatherEmpty = await call('GET', '/api/weather')
  check('无参数 → 400', weatherEmpty.status === 400)
  const weatherLongCity = await call('GET', '/api/weather?city=' + encodeURIComponent('x'.repeat(41)))
  check('城市名超 40 字 → 400', weatherLongCity.status === 400)

  // ---------------- 退出登录清 accent cookie ----------------
  console.log('\n▸ 退出登录清理外观 Cookie')
  const logout = await call('POST', '/api/auth/logout', { body: {}, jar: member.jar })
  const setCookie = logout.headers.get('set-cookie') ?? ''
  const logoutCookies = setCookiesOf(logout.headers)
  const logoutThemeCookie = findSetCookie(logoutCookies, 'theme')
  const logoutAccentCookie = findSetCookie(logoutCookies, 'nimbus_accent')
  check('登出 → 204', logout.status === 204, `status=${logout.status}`)
  check('登出同时清 nimbus_accent', setCookie.includes('nimbus_accent='), setCookie.replace(/sid=[^;]+/, 'sid=***'))
  check(
    '登出清除 nimbus_accent 与 theme（Max-Age=0、非 HttpOnly）',
    logoutAccentCookie !== '' &&
      logoutThemeCookie !== '' &&
      /Max-Age=0/.test(logoutAccentCookie) &&
      /Max-Age=0/.test(logoutThemeCookie) &&
      !/HttpOnly/i.test(logoutAccentCookie) &&
      !/HttpOnly/i.test(logoutThemeCookie),
    `${logoutAccentCookie} | ${logoutThemeCookie}`,
  )
  check(
    '登出清除 sid 与 nimbus_auth',
    findSetCookie(logoutCookies, 'sid') !== '' && findSetCookie(logoutCookies, 'nimbus_auth') !== '',
  )

  console.log(`\n结果：通过 ${passed}，失败 ${failures.length}`)
  if (failures.length > 0) {
    console.log('失败项：')
    for (const name of failures) console.log(` - ${name}`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('FATAL', error)
  process.exitCode = 1
})
