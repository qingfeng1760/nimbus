/**
 * Nimbus live 测试公共工具（Node 22+，ESM，无新增依赖）。
 *
 * 只使用 Node 原生 fetch 与仓库已有的 @playwright/test；
 * 所有请求目标来自 BASE_URL（默认本机 3000），脚本里不写死生产地址。
 */
import { randomBytes } from 'node:crypto'

export const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '')
export const SITE_ORIGIN = new URL(BASE_URL).origin
export const DEFAULT_TIMEOUT_MS = 20_000

// ---------------------------------------------------------------------------
// 结果收集：check / skip / inconclusive，最后统一打印并由脚本决定退出码
// ---------------------------------------------------------------------------

const totals = {
  passed: 0,
  failed: [],
  skipped: [],
  inconclusive: [],
}

export function section(title) {
  console.log(`\n▸ ${title}`)
}

export function check(name, condition, detail = '') {
  if (condition) {
    totals.passed += 1
    console.log(`  ✓ ${name}`)
    return true
  }
  const reason = detail === undefined || detail === null ? '' : String(detail)
  totals.failed.push({ name, detail: reason })
  console.log(`  ✗ ${name}${reason ? ` — ${reason}` : ''}`)
  return false
}

export function skip(name, detail = '') {
  const reason = detail ? String(detail) : ''
  totals.skipped.push({ name, detail: reason })
  console.log(`  - SKIP ${name}${reason ? ` — ${reason}` : ''}`)
}

export function inconclusive(name, detail = '') {
  const reason = detail ? String(detail) : ''
  totals.inconclusive.push({ name, detail: reason })
  console.log(`  ? INCONCLUSIVE ${name}${reason ? ` — ${reason}` : ''}`)
}

/**
 * 打印汇总并设置 process.exitCode。
 * 0 = 全部通过；1 = 有失败；2 = 无失败但测试未能判定（目前仅 geo 的反查回退使用）。
 */
export function reportAndExit() {
  const failed = totals.failed.length
  const skipped = totals.skipped.length
  const inconclusiveCount = totals.inconclusive.length
  console.log(
    `\n结果：通过 ${totals.passed}，失败 ${failed}，跳过 ${skipped}，未定 ${inconclusiveCount}`,
  )
  if (failed > 0) {
    console.log('失败项：')
    for (const item of totals.failed) {
      console.log(` - ${item.name}${item.detail ? ` — ${item.detail}` : ''}`)
    }
  }
  if (inconclusiveCount > 0) {
    console.log('未定项：')
    for (const item of totals.inconclusive) {
      console.log(` - ${item.name}${item.detail ? ` — ${item.detail}` : ''}`)
    }
  }
  const code = failed > 0 ? 1 : inconclusiveCount > 0 ? 2 : 0
  console.log(`退出码：${code}`)
  process.exitCode = code
  return code
}

// ---------------------------------------------------------------------------
// 请求 / Cookie / 错误详情
// ---------------------------------------------------------------------------

function hasHeader(headers, name) {
  const target = name.toLowerCase()
  return Object.keys(headers).some((key) => key.toLowerCase() === target)
}

export function urlFor(pathOrUrl) {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl
  return `${BASE_URL}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`
}

/** Set-Cookie 数组；Node 22 的 fetch Headers 提供 getSetCookie()。 */
export function setCookiesOf(headers) {
  if (!headers) return []
  if (typeof headers.getSetCookie === 'function') {
    const list = headers.getSetCookie()
    if (Array.isArray(list) && list.length > 0) return list
  }
  const single = typeof headers.get === 'function' ? headers.get('set-cookie') : null
  return single ? [single] : []
}

export function findSetCookie(headersOrList, name) {
  const list = Array.isArray(headersOrList) ? headersOrList : setCookiesOf(headersOrList)
  return list.find((item) => item.startsWith(`${name}=`)) ?? ''
}

/** Cookie 值按 decodeURIComponent 解码（NextResponse 会把 # 编码成 %23）。 */
export function cookieValue(headersOrList, name) {
  const header = findSetCookie(headersOrList, name)
  if (!header) return null
  const raw = header.slice(name.length + 1).split(';')[0]
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function cookieHeader(jar) {
  return Object.entries(jar ?? {})
    .filter(([, value]) => typeof value === 'string' && value !== '')
    .map(([name, value]) => `${name}=${value}`)
    .join('; ')
}

/** 把响应里的 Set-Cookie 并入简单 Cookie 罐；Max-Age=0 / 空值视为删除。 */
export function applyCookies(jar, headers) {
  for (const header of setCookiesOf(headers)) {
    const [pair, ...attrs] = header.split(';')
    const index = pair.indexOf('=')
    if (index < 0) continue
    const name = pair.slice(0, index).trim()
    const value = pair.slice(index + 1).trim()
    const maxAge = attrs.find((attr) => /^\s*max-age\s*=/i.test(attr))
    let expired = value === ''
    if (maxAge) {
      const seconds = Number(maxAge.split('=')[1])
      if (Number.isFinite(seconds) && seconds <= 0) expired = true
    }
    if (expired) delete jar[name]
    else jar[name] = value
  }
  return jar
}

/**
 * 底层请求。写操作默认带同源 Origin；body 为对象时按 JSON 发送。
 * opts.jar 会自动带上 Cookie 并吸收响应 Cookie。
 */
export async function request(pathOrUrl, opts = {}) {
  const { method = 'GET', body, rawBody, headers = {}, jar, origin, timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = opts
  const upper = String(method).toUpperCase()
  const isWrite = upper !== 'GET' && upper !== 'HEAD'
  const finalHeaders = { ...headers }

  if (isWrite && origin !== false && !hasHeader(finalHeaders, 'origin')) {
    finalHeaders.origin = typeof origin === 'string' ? origin : SITE_ORIGIN
  }

  let payload
  if (rawBody !== undefined) {
    payload = rawBody
  } else if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body)
    if (!hasHeader(finalHeaders, 'content-type')) finalHeaders['content-type'] = 'application/json'
  }

  if (jar && !hasHeader(finalHeaders, 'cookie')) {
    const cookies = cookieHeader(jar)
    if (cookies) finalHeaders.cookie = cookies
  }

  let response
  try {
    response = await fetch(urlFor(pathOrUrl), {
      redirect: 'manual',
      ...rest,
      method: upper,
      headers: finalHeaders,
      body: payload,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const reason = error?.cause?.code || error?.cause?.message || error?.message || String(error)
    throw new Error(`请求失败：${upper} ${pathOrUrl}（${reason}）`)
  }

  if (jar) applyCookies(jar, response.headers)
  return response
}

export async function fetchJson(pathOrUrl, opts = {}) {
  const headers = { accept: 'application/json', ...(opts.headers ?? {}) }
  const response = await request(pathOrUrl, { ...opts, headers })
  const text = await response.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  return { status: response.status, ok: response.ok, headers: response.headers, data, text, response }
}

export async function fetchText(pathOrUrl, opts = {}) {
  const response = await request(pathOrUrl, opts)
  const text = await response.text()
  return { status: response.status, ok: response.ok, headers: response.headers, text, response }
}

/** 供 check 的 detail 使用的简洁错误描述；绝不包含 Cookie / 密码。 */
export function apiErrorDetail(result) {
  const parts = [`status=${result?.status ?? '?'}`]
  const error =
    result?.data && typeof result.data === 'object' && !Array.isArray(result.data)
      ? result.data.error
      : null
  if (error && typeof error === 'object') {
    if (error.code) parts.push(`code=${error.code}`)
    if (error.message) parts.push(`message=${error.message}`)
    if (error.retryAfter !== undefined) parts.push(`retryAfter=${error.retryAfter}s`)
    if (Array.isArray(error.fields)) {
      parts.push(`fields=${error.fields.map((field) => field?.path).filter(Boolean).join(',')}`)
    }
  } else if (typeof result?.data === 'string' && result.data.length > 0) {
    parts.push(result.data.slice(0, 120))
  }
  return parts.join(' ')
}

// ---------------------------------------------------------------------------
// 账号（login / register 会拿到 sid 供后续请求使用）
// ---------------------------------------------------------------------------

export async function login(username, password, opts = {}) {
  const jar = opts.jar ?? {}
  const result = await fetchJson('/api/auth/login', {
    method: 'POST',
    body: { username, password },
    jar,
  })
  return {
    ...result,
    jar,
    ok: result.status === 200 && Boolean(jar.sid),
    setCookies: setCookiesOf(result.headers),
  }
}

export async function register(username, password, opts = {}) {
  const jar = opts.jar ?? {}
  const result = await fetchJson('/api/auth/register', {
    method: 'POST',
    body: { username, password, confirm: password, website: '' },
    jar,
  })
  return {
    ...result,
    jar,
    ok: result.status === 201 && Boolean(jar.sid),
    setCookies: setCookiesOf(result.headers),
  }
}

export function uniqueUsername(prefix = 'live') {
  const suffix = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`.toLowerCase()
  return `${prefix}_${suffix}`.slice(0, 20)
}

export function randomToken(bytes = 4) {
  return randomBytes(bytes).toString('hex')
}

export function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

// ---------------------------------------------------------------------------
// 写操作目标限制：仅本机 / 测试库；远端必须显式 ALLOW_REMOTE=1
// ---------------------------------------------------------------------------

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'])

export function isLocalTarget(base = BASE_URL) {
  try {
    const url = new URL(base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    return LOCAL_HOSTNAMES.has(host) || host.endsWith('.localhost')
  } catch {
    return false
  }
}

export function canWriteToTarget() {
  return isLocalTarget() || process.env.ALLOW_REMOTE === '1'
}

// ---------------------------------------------------------------------------
// Playwright（仅 geo.mjs 动态加载；未安装浏览器时给出可操作的报错）
// ---------------------------------------------------------------------------

export async function launchBrowser(options = {}) {
  let playwright
  try {
    playwright = await import('@playwright/test')
  } catch (error) {
    throw new Error(
      `无法加载 @playwright/test（请在仓库根目录执行 pnpm install）：${error?.message ?? String(error)}`,
    )
  }

  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
  const launchOptions = {
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    ...(options.launchOptions ?? {}),
  }

  try {
    return await playwright.chromium.launch(launchOptions)
  } catch (error) {
    throw new Error(
      `Chromium 启动失败：${error?.message ?? String(error)}。` +
        '可运行 pnpm exec playwright install chromium，或设置 PLAYWRIGHT_CHROMIUM_EXECUTABLE 指向可用浏览器。',
    )
  }
}

/**
 * 新建浏览器 context；可选择授权权限并设置坐标。
 * 示例：{ origin, permissions: ['geolocation'], geolocation: { latitude, longitude } }
 */
export async function newBrowserContext(browser, options = {}) {
  const { origin, permissions, geolocation, ...contextOptions } = options
  const context = await browser.newContext({ locale: 'zh-CN', ...contextOptions })
  if (Array.isArray(permissions) && permissions.length > 0) {
    await context.grantPermissions(permissions, origin ? { origin } : undefined)
  }
  if (geolocation) await context.setGeolocation(geolocation)
  return context
}
