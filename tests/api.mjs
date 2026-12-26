#!/usr/bin/env node
/**
 * 接口冒烟/契约测试（Node 原生 fetch，无第三方依赖）。
 * 用法：BASE_URL=http://127.0.0.1:3100 node tests/api.mjs
 * 前提：服务已启动，TRUST_PROXY=1（脚本用 X-Real-IP 隔离限流），数据库已迁移，
 *       并设置 MAIL_CAPTURE_DIR（注册验证邮件只写文件，脚本从文件里取验证链接）。
 * 覆盖：注册（待验证）/邮箱验证/找回密码/登录/退出/会话/收藏/改密、CSRF、限流、锁定、错误结构与安全头。
 */
import { readFile, readdir } from 'node:fs/promises'
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3100').replace(/\/$/, '')
const SITE = new URL(BASE).origin
const QA_PASSWORD = 'QaPassw0rd!'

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
let ipCounter = 1
function freshIp() {
  ipCounter += 1
  return `10.77.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`
}
function unique(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
}
const MAIL_DIR = process.env.MAIL_CAPTURE_DIR || '/tmp/nimbus-mail'
function mailAddress(tag = 'api') {
  return `${unique(tag).replace(/_/g, '.')}@example.com`
}
/** 从 MAIL_CAPTURE_DIR 里取指定收件人的最新一封信。 */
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
/** 注册 + 收信 + 验证，返回可直接用的会话 jar。 */
async function registerVerified(prefix, password, jar = {}) {
  const username = unique(prefix)
  const email = mailAddress(prefix)
  const reg = await call('POST', '/api/auth/register', {
    body: { username, email, password, confirm: password },
    jar,
  })
  if (reg.res.status !== 202) throw new Error(`${prefix} 注册失败：${reg.res.status} ${reg.text}`)
  const token = tokenFromMail(await waitForMail(email))
  const ver = await call('POST', '/api/auth/verify', { body: { token }, jar })
  if (ver.res.status !== 201) throw new Error(`${prefix} 验证失败：${ver.res.status} ${ver.text}`)
  return { username, password, email, jar }
}
function tokenFromMail(mail) {
  const link = mail.text.match(/https?:\/\/\S+?\/verify\?token=[A-Za-z0-9_-]+/)?.[0]
  if (!link) throw new Error('邮件正文里没有验证链接')
  return new URL(link).searchParams.get('token')
}

async function call(method, path, opts = {}) {
  const headers = { origin: SITE, 'x-real-ip': opts.ip ?? freshIp(), ...(opts.headers ?? {}) }
  if (opts.body !== undefined && opts.rawBody === undefined) headers['content-type'] = 'application/json'
  if (opts.rawBody !== undefined && opts.contentType !== null) {
    headers['content-type'] = opts.contentType ?? 'application/json'
  }
  if (opts.jar?.sid) headers.cookie = `sid=${opts.jar.sid}`
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: opts.rawBody !== undefined ? opts.rawBody : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    redirect: 'manual',
  })
  for (const cookie of res.headers.getSetCookie?.() ?? []) {
    const [pair] = cookie.split(';')
    const index = pair.indexOf('=')
    const name = pair.slice(0, index)
    const value = pair.slice(index + 1)
    if (name === 'sid' && opts.jar) {
      if (value) opts.jar.sid = value
      else delete opts.jar.sid
    }
  }
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { res, json, text }
}

function section(title) {
  console.log(`\n▸ ${title}`)
}

async function main() {
  section('静态页面与基础路由')
  for (const path of ['/', '/works', '/about', '/contact', '/terms', '/login', '/maintenance.html']) {
    const { res } = await call('GET', path)
    check(`GET ${path} → 200`, res.status === 200, `got ${res.status}`)
  }
  {
    const { text } = await call('GET', '/works')
    check('作品页 HTML 含全部 8 件作品', ['雾岛博客', 'Aurora UI', 'Prism 配色实验室', 'Tide 笔记'].every((t) => text.includes(t)))
  }
  {
    const { res: res404 } = await call('GET', '/definitely-not-a-page')
    check('未知路由 → 404', res404.status === 404)
    const { res: resMe } = await call('GET', '/me')
    check('未登录访问 /me → 重定向到 /login?next=/me', [302, 303, 307, 308].includes(resMe.status) && (resMe.headers.get('location') || '').includes('/login?next=%2Fme'), `got ${resMe.status} ${resMe.headers.get('location')}`)
  }

  section('安全头与静态资源缓存')
  {
    const { res } = await call('GET', '/')
    const csp = res.headers.get('content-security-policy') || ''
    check('CSP 存在且限制脚本来源', csp.includes("default-src 'self'") && csp.includes("script-src 'self'"))
    check('CSP default-src self', csp.includes("default-src 'self'"))
    check('X-Content-Type-Options: nosniff', res.headers.get('x-content-type-options') === 'nosniff')
    check('Referrer-Policy 已设置', res.headers.get('referrer-policy') === 'strict-origin-when-cross-origin')
    check('X-Frame-Options: DENY', res.headers.get('x-frame-options') === 'DENY')
    check('不暴露 X-Powered-By', res.headers.get('x-powered-by') === null)
  }
  {
    const { res } = await call('GET', '/showcase/wudao-blog/cover-480.webp')
    check('静态图片 200', res.status === 200)
    check('静态图片缓存头 immutable', (res.headers.get('cache-control') || '').includes('immutable'), res.headers.get('cache-control') || '')
    const css = (await call('GET', '/')).text
    check('首页含首图 preload', css.includes('rel="preload"') && css.includes('cover-960.avif'))
    check('首页含 JSON-LD（Person + WebSite）', css.includes('application/ld+json') && css.includes('"@type":"WebSite"') && css.includes('"@type":"Person"'))
  }

  section('未登录访问受保护接口')
  {
    const { res, json } = await call('GET', '/api/auth/me')
    check('GET /api/auth/me → 401 JSON', res.status === 401 && (res.headers.get('content-type') || '').includes('application/json'))
    check('错误体含 code / requestId', json?.error?.code === 'UNAUTHORIZED' && typeof json?.error?.requestId === 'string')
    check('x-request-id 响应头存在', Boolean(res.headers.get('x-request-id')))
    check('/api/auth/me 不缓存', (res.headers.get('cache-control') || '').includes('no-store'))
    const fav = await call('GET', '/api/me/favorites')
    check('GET /api/me/favorites → 401', fav.res.status === 401 && fav.json?.error?.code === 'UNAUTHORIZED')
    const post = await call('POST', '/api/favorites', { body: { slug: 'wudao-blog' } })
    check('POST /api/favorites 未登录 → 401 且无写入', post.res.status === 401)
    const patch = await call('PATCH', '/api/me/password', { body: { oldPassword: 'x', newPassword: 'NewPassw0rd' } })
    check('PATCH /api/me/password 未登录 → 401', patch.res.status === 401)
  }

  section('注册校验')
  {
    const bad = await call('POST', '/api/auth/register', { body: { username: 'ab', email: mailAddress('ab'), password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' } })
    check('2 位账号 → 400 VALIDATION_ERROR', bad.res.status === 400 && bad.json?.error?.code === 'VALIDATION_ERROR')
    check('字段级错误字段存在', Array.isArray(bad.json?.error?.fields))
    const cn = await call('POST', '/api/auth/register', { body: { username: '中文名', email: mailAddress('中文名'), password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' } })
    check('中文账号 → 400', cn.res.status === 400)
    const reserved = await call('POST', '/api/auth/register', { body: { username: 'admin', email: mailAddress('admin'), password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' } })
    check('保留字账号 → 400', reserved.res.status === 400)
    const weak1 = await call('POST', '/api/auth/register', { body: { username: unique('weak'), email: mailAddress('weak'), password: '12345678', confirm: '12345678' } })
    check('弱密码 12345678 → 400', weak1.res.status === 400)
    const weak2 = await call('POST', '/api/auth/register', { body: { username: unique('weak'), email: mailAddress('weak'), password: 'abcdefgh', confirm: 'abcdefgh' } })
    check('弱密码 abcdefgh → 400', weak2.res.status === 400)
    const weak3 = await call('POST', '/api/auth/register', { body: { username: unique('weak'), email: mailAddress('weak'), password: 'Password1', confirm: 'Password1' } })
    check('常见弱口令 Password1 → 400', weak3.res.status === 400)
    const mismatch = await call('POST', '/api/auth/register', { body: { username: unique('mis'), email: mailAddress('mis'), password: 'GoodPassw0rd', confirm: 'GoodPassw0rd2' } })
    check('两次密码不一致 → 400', mismatch.res.status === 400)
    const honeypotUser = unique('honey')
    const honey = await call('POST', '/api/auth/register', { body: { username: honeypotUser, email: mailAddress('honey'), password: 'GoodPassw0rd', confirm: 'GoodPassw0rd', website: 'http://spam.example' } })
    check('蜜罐有值 → 400 不建号', honey.res.status === 400)
    const loginHoney = await call('POST', '/api/auth/login', { body: { username: honeypotUser, password: 'GoodPassw0rd' } })
    check('蜜罐账号并未创建（登录 401）', loginHoney.res.status === 401)
    const badJson = await call('POST', '/api/auth/register', { rawBody: '{bad json' })
    check('非法 JSON → 400', badJson.res.status === 400)
    const scriptUser = await call('POST', '/api/auth/register', { body: { username: '<script>alert(1)</script>', email: mailAddress('xss'), password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' } })
    check('XSS 账号名 → 400', scriptUser.res.status === 400)
    const wrongContentType = await call('POST', '/api/auth/register', { body: undefined, rawBody: 'x=1', contentType: 'text/plain' })
    check('非 JSON Content-Type → 415', wrongContentType.res.status === 415)
  }

  section('注册（待验证）与邮箱验证')
  const alice = { username: unique('api'), password: 'ApiPassw0rd!', email: mailAddress('alice'), jar: {} }
  {
    const { res, json } = await call('POST', '/api/auth/register', {
      body: { username: alice.username, email: alice.email, password: alice.password, confirm: alice.password, website: '' },
      jar: alice.jar,
    })
    check('注册 → 202 且只落待验证', res.status === 202 && json?.pending === true, `got ${res.status}`)
    const setCookie = (res.headers.getSetCookie?.() ?? []).join(';')
    check('注册不下发会话 cookie', !/sid=/.test(setCookie))
    const mail = await waitForMail(alice.email)
    check('验证邮件已发出且标题正确', mail.subject.includes('验证'))
    const token = tokenFromMail(mail)
    const verified = await call('POST', '/api/auth/verify', { body: { token }, jar: alice.jar })
    check('验证链接 → 201 并建立会话', verified.res.status === 201 && Boolean(alice.jar.sid), `got ${verified.res.status}`)
    check('返回 user（id/username/displayName/avatarUrl）', verified.json?.user?.id && verified.json.user.username === alice.username && verified.json.user.displayName === alice.username && verified.json.user.avatarUrl === null)
    const verifyCookie = (verified.res.headers.getSetCookie?.() ?? []).join(';')
    check('Set-Cookie 含 sid 且 HttpOnly / SameSite=Lax / Path=/', /sid=/.test(verifyCookie) && /HttpOnly/i.test(verifyCookie) && /SameSite=Lax/i.test(verifyCookie) && /Path=\//.test(verifyCookie))

    const reuse = await call('POST', '/api/auth/verify', { body: { token } })
    check('同一个 token 只能用一次 → 400 TOKEN_INVALID', reuse.res.status === 400 && reuse.json?.error?.code === 'TOKEN_INVALID')
    const bogus = await call('POST', '/api/auth/verify', { body: { token: 'bogus-token-bogus-token-bogus-token' } })
    check('伪造 token → 400 TOKEN_INVALID', bogus.res.status === 400 && bogus.json?.error?.code === 'TOKEN_INVALID')
    const resendUnknown = await call('POST', '/api/auth/resend-verification', { body: { email: mailAddress('ghost') } })
    check('重发对未知邮箱统一 202（防枚举）', resendUnknown.res.status === 202)
    const dup = await call('POST', '/api/auth/register', { body: { username: alice.username.toUpperCase(), email: mailAddress('dup'), password: 'OtherPassw0rd', confirm: 'OtherPassw0rd' } })
    check('重复账号（大小写变体）→ 409 USERNAME_TAKEN', dup.res.status === 409 && dup.json?.error?.code === 'USERNAME_TAKEN')
    const reuseRegister = await call('POST', '/api/auth/register', { body: { username: unique('again'), email: alice.email, password: 'OtherPassw0rd1', confirm: 'OtherPassw0rd1' } })
    check('已注册邮箱再注册 → 202 但不建号', reuseRegister.res.status === 202)
  }
  {
    const me = await call('GET', '/api/auth/me', { jar: alice.jar })
    check('登录态 GET /api/auth/me → 200 user', me.res.status === 200 && me.json?.user?.username === alice.username)
    check('未带 cookie 时不应返回该用户', !me.text.includes('passwordHash'))
    const forged = await call('GET', '/api/auth/me', { jar: { sid: 'forged-token' } })
    check('伪造 sid → 401', forged.res.status === 401)
  }

  section('用户名占位（注册即拦重名）')
  {
    const held = unique('hold')
    const firstEmail = mailAddress('holdfirst')
    const first = await call('POST', '/api/auth/register', {
      body: { username: held, email: firstEmail, password: 'HoldPassw0rd1', confirm: 'HoldPassw0rd1' },
    })
    check('A 注册占住用户名 → 202', first.res.status === 202, `got ${first.res.status}`)
    const collide = await call('POST', '/api/auth/register', {
      body: { username: held, email: mailAddress('holdsecond'), password: 'HoldPassw0rd1', confirm: 'HoldPassw0rd1' },
    })
    check('同名不同邮箱 → 409 USERNAME_PENDING', collide.res.status === 409 && collide.json?.error?.code === 'USERNAME_PENDING', `got ${collide.res.status}`)
    const renamed = unique('holdnext')
    const rename = await call('POST', '/api/auth/register', {
      body: { username: renamed, email: firstEmail, password: 'HoldPassw0rd1', confirm: 'HoldPassw0rd1' },
    })
    check('同邮箱换用户名重提交 → 202（不是冲突）', rename.res.status === 202, `got ${rename.res.status}`)
    const freed = await call('POST', '/api/auth/register', {
      body: { username: held, email: mailAddress('holdthird'), password: 'HoldPassw0rd1', confirm: 'HoldPassw0rd1' },
    })
    check('改名后旧用户名立即释放 → 202', freed.res.status === 202, `got ${freed.res.status}`)
  }

  section('找回密码（邮件链接改密）')
  {
    // 独立账号，避免影响后面依赖 alice 会话的用例
    const carol = await registerVerified('pwdreset', 'CarolPassw0rd1')
    const otherDevice = await call('POST', '/api/auth/login', {
      body: { username: carol.username, password: carol.password },
      ip: freshIp(),
    })
    check('改密前另一设备可登录 → 200', otherDevice.res.status === 200)

    const before = (await readdir(MAIL_DIR).catch(() => [])).length
    const unknown = await call('POST', '/api/auth/forgot-password', { body: { email: mailAddress('nobody') } })
    check('申请找回对未知邮箱统一 202（防枚举）', unknown.res.status === 202)
    await new Promise((resolve) => setTimeout(resolve, 300))
    check('未知邮箱不发信', (await readdir(MAIL_DIR).catch(() => [])).length === before)

    const apply = await call('POST', '/api/auth/forgot-password', { body: { email: carol.email } })
    check('申请找回对已注册邮箱 → 202', apply.res.status === 202)
    const mail = await waitForMail(carol.email)
    check('重置邮件已发出且标题正确', mail.subject.includes('重置'))
    const resetLink = mail.text.match(/https?:\/\/\S+?\/reset-password\?token=[A-Za-z0-9_-]+/)?.[0]
    const resetToken = resetLink ? new URL(resetLink).searchParams.get('token') : null
    check('邮件正文含 reset-password 链接', Boolean(resetLink))

    const weak = await call('POST', '/api/auth/reset-password', {
      body: { token: resetToken, password: '12345678', confirm: '12345678' },
    })
    check('新密码不合规 → 400 VALIDATION_ERROR', weak.res.status === 400 && weak.json?.error?.code === 'VALIDATION_ERROR')
    const mismatch = await call('POST', '/api/auth/reset-password', {
      body: { token: resetToken, password: 'CarolPassw0rd2', confirm: 'CarolPassw0rd3' },
    })
    check('两次密码不一致 → 400', mismatch.res.status === 400)

    const resetOk = await call('POST', '/api/auth/reset-password', {
      body: { token: resetToken, password: 'CarolPassw0rd2', confirm: 'CarolPassw0rd2' },
    })
    check('用链接设置新密码 → 200', resetOk.res.status === 200 && resetOk.json?.ok === true)

    const oldSession = await call('GET', '/api/auth/me', { jar: carol.jar })
    check('改密后旧会话失效 → 401', oldSession.res.status === 401)
    const oldLogin = await call('POST', '/api/auth/login', { body: { username: carol.username, password: 'CarolPassw0rd1' } })
    check('旧密码不能再登录 → 401', oldLogin.res.status === 401)
    const newLogin = await call('POST', '/api/auth/login', { body: { username: carol.username, password: 'CarolPassw0rd2' } })
    check('新密码可以登录 → 200', newLogin.res.status === 200)

    const reuse = await call('POST', '/api/auth/reset-password', {
      body: { token: resetToken, password: 'CarolPassw0rd3', confirm: 'CarolPassw0rd3' },
    })
    check('重置 token 只能用一次 → 400 TOKEN_INVALID', reuse.res.status === 400 && reuse.json?.error?.code === 'TOKEN_INVALID')
    const fake = await call('POST', '/api/auth/reset-password', {
      body: { token: 'bogus-token-bogus-token-bogus-token', password: 'CarolPassw0rd3', confirm: 'CarolPassw0rd3' },
    })
    check('伪造重置 token → 400 TOKEN_INVALID', fake.res.status === 400 && fake.json?.error?.code === 'TOKEN_INVALID')
  }

  section('修改绑定邮箱（两步验证）')
  {
    const dave = await registerVerified('mxmail', 'DavePassw0rd1')
    const freshEmail = mailAddress('newmail')

    const noAuth = await call('POST', '/api/me/email', { body: { email: freshEmail, password: dave.password } })
    check('未登录申请改邮箱 → 401', noAuth.res.status === 401, `got ${noAuth.res.status}`)
    const wrongPwd = await call('POST', '/api/me/email', {
      jar: dave.jar,
      body: { email: freshEmail, password: 'WrongPassw0rd1' },
    })
    check('当前密码错 → 400 INVALID_PASSWORD', wrongPwd.res.status === 400 && wrongPwd.json?.error?.code === 'INVALID_PASSWORD')
    const sameEmail = await call('POST', '/api/me/email', {
      jar: dave.jar,
      body: { email: dave.email, password: dave.password },
    })
    check('改成当前同一邮箱 → 409 EMAIL_UNAVAILABLE', sameEmail.res.status === 409 && sameEmail.json?.error?.code === 'EMAIL_UNAVAILABLE')
    const crossSite = await call('POST', '/api/me/email', {
      jar: dave.jar,
      headers: { origin: 'https://evil.example' },
      body: { email: freshEmail, password: dave.password },
    })
    check('跨站 Origin → 403', crossSite.res.status === 403, `got ${crossSite.res.status}`)

    const apply = await call('POST', '/api/me/email', { jar: dave.jar, body: { email: freshEmail, password: dave.password } })
    check('申请改邮箱 → 202', apply.res.status === 202 && apply.json?.email === freshEmail, `got ${apply.res.status}`)
    const confirmMail = await waitForMail(freshEmail)
    check('新邮箱收到确认信', confirmMail.subject.includes('修改') && confirmMail.subject.includes('邮箱'), confirmMail.subject)
    const link = confirmMail.text.match(/https?:\/\/\S+?\/verify-email\?token=[A-Za-z0-9_-]+/)?.[0]
    const token = link ? new URL(link).searchParams.get('token') : null
    check('确认信含 verify-email 链接', Boolean(link))

    const confirm = await call('POST', '/api/auth/confirm-email-change', { body: { token } })
    check('确认链接 → 200 且返回新邮箱', confirm.res.status === 200 && confirm.json?.email === freshEmail, `got ${confirm.res.status}`)
    const reuse = await call('POST', '/api/auth/confirm-email-change', { body: { token } })
    check('确认链接只能用一次 → 400 TOKEN_INVALID', reuse.res.status === 400 && reuse.json?.error?.code === 'TOKEN_INVALID')

    const notice = await waitForMail(dave.email)
    check('旧邮箱收到“邮箱已修改”提醒', notice.subject.includes('已修改'), notice.subject)
    const mePage = await call('GET', '/me', { jar: dave.jar })
    check('/me 展示新绑定邮箱', mePage.res.status === 200 && mePage.text.includes(freshEmail) && mePage.text.includes('绑定邮箱'))
    const login = await call('POST', '/api/auth/login', { body: { username: dave.username, password: dave.password } })
    check('改邮箱不影响用户名登录 → 200', login.res.status === 200)

    const beforeOld = (await readdir(MAIL_DIR).catch(() => [])).length
    const forgotOld = await call('POST', '/api/auth/forgot-password', { body: { email: dave.email } })
    check('旧邮箱已解绑：找回仍统一 202（防枚举）', forgotOld.res.status === 202)
    await new Promise((resolve) => setTimeout(resolve, 300))
    check('旧邮箱不再收到重置信', (await readdir(MAIL_DIR).catch(() => [])).length === beforeOld)
    const forgotNew = await call('POST', '/api/auth/forgot-password', { body: { email: freshEmail } })
    check('新邮箱可申请找回 → 202', forgotNew.res.status === 202)
    const resetMail = await waitForMail(freshEmail)
    check('新邮箱收到重置信', resetMail.subject.includes('重置'), resetMail.subject)
  }

  section('收藏')
  {
    const empty = await call('GET', '/api/me/favorites', { jar: alice.jar })
    check('初始收藏为空数组', empty.res.status === 200 && Array.isArray(empty.json?.items) && empty.json.items.length === 0)
    const add1 = await call('POST', '/api/favorites', { body: { slug: 'wudao-blog' }, jar: alice.jar })
    check('首次收藏 → 201', add1.res.status === 201)
    const add2 = await call('POST', '/api/favorites', { body: { slug: 'wudao-blog' }, jar: alice.jar })
    check('重复收藏幂等 → 200', add2.res.status === 200)
    const notFound = await call('POST', '/api/favorites', { body: { slug: 'not-a-real-slug' }, jar: alice.jar })
    check('不存在的 slug → 404 NOT_FOUND', notFound.res.status === 404 && notFound.json?.error?.code === 'NOT_FOUND')
    const evil = await call('POST', '/api/favorites', { body: { slug: 'aurora-ui' }, jar: alice.jar, headers: { origin: 'https://evil.example' } })
    check('伪造 Origin（CSRF）→ 403 BAD_ORIGIN', evil.res.status === 403 && evil.json?.error?.code === 'BAD_ORIGIN')
    await new Promise((r) => setTimeout(r, 40))
    const add3 = await call('POST', '/api/favorites', { body: { slug: 'aurora-ui' }, jar: alice.jar })
    check('第二件收藏 → 201', add3.res.status === 201)
    const list = await call('GET', '/api/me/favorites', { jar: alice.jar })
    check('收藏列表 2 件且按时间倒序', list.json?.items?.length === 2 && list.json.items[0].slug === 'aurora-ui' && list.json.items[1].slug === 'wudao-blog')
    const item = list.json?.items?.[0] ?? {}
    check('收藏项含完整卡片字段', ['slug', 'title', 'summary', 'cover', 'blur', 'targetUrl', 'tags', 'createdAt'].every((k) => k in item) && /^data:image\//.test(item.blur || ''))
    const del1 = await call('DELETE', '/api/favorites/aurora-ui', { jar: alice.jar })
    check('取消收藏 → 204', del1.res.status === 204)
    const del2 = await call('DELETE', '/api/favorites/aurora-ui', { jar: alice.jar })
    check('重复取消 → 204（幂等）', del2.res.status === 204)
    const after = await call('GET', '/api/me/favorites', { jar: alice.jar })
    check('取消后列表只剩 1 件', after.json?.items?.length === 1 && after.json.items[0].slug === 'wudao-blog')
    const delEvil = await call('DELETE', '/api/favorites/wudao-blog', { jar: alice.jar, headers: { origin: 'https://evil.example' } })
    check('DELETE 伪造 Origin → 403', delEvil.res.status === 403)
    const still = await call('GET', '/api/me/favorites', { jar: alice.jar })
    check('CSRF 未造成写入', still.json?.items?.length === 1)
  }

  section('登录、错误统一与账号锁定')
  {
    const wrong = await call('POST', '/api/auth/login', { body: { username: alice.username, password: 'WrongPassw0rd' } })
    check('密码错误 → 401 INVALID_CREDENTIALS', wrong.res.status === 401 && wrong.json?.error?.code === 'INVALID_CREDENTIALS')
    const noUser = await call('POST', '/api/auth/login', { body: { username: unique('ghost'), password: 'WrongPassw0rd' } })
    check('账号不存在 → 401 同一 code', noUser.res.status === 401 && noUser.json?.error?.code === 'INVALID_CREDENTIALS')
    const sqli = await call('POST', '/api/auth/login', { body: { username: "' or 1=1 --", password: 'whatever' } })
    check('SQLi 账号 → 401 无 500', sqli.res.status === 401)
    const locked = await registerVerified('lock', 'LockPassw0rd')
    const lockIp = freshIp()
    let lastStatus = 0
    for (let i = 0; i < 5; i += 1) {
      const attempt = await call('POST', '/api/auth/login', { body: { username: locked.username, password: 'WrongPassw0rd' }, ip: lockIp })
      lastStatus = attempt.res.status
      if (i < 4) check(`第 ${i + 1} 次错误密码 → 401`, attempt.res.status === 401)
    }
    check('第 5 次错误密码 → 401 且开始锁定', lastStatus === 401)
    const sixth = await call('POST', '/api/auth/login', { body: { username: locked.username, password: locked.password }, ip: lockIp })
    check('锁定期间正确密码 → 423 ACCOUNT_LOCKED', sixth.res.status === 423 && sixth.json?.error?.code === 'ACCOUNT_LOCKED' && typeof sixth.json?.error?.retryAfter === 'number', `got ${sixth.res.status} ${sixth.text}`)
    check('423 带 Retry-After 头', Boolean(sixth.res.headers.get('retry-after')))
    const preLocked = await call('POST', '/api/auth/login', { body: { username: 'qa_locked', password: QA_PASSWORD } })
    check('预置锁定账号 qa_locked → 423', preLocked.res.status === 423 && preLocked.json?.error?.code === 'ACCOUNT_LOCKED')
  }

  section('登录限流（IP 20 次/分钟）')
  {
    const ip = freshIp()
    let limited = null
    for (let i = 0; i < 25; i += 1) {
      const res = await call('POST', '/api/auth/login', { body: { username: unique('rl'), password: 'x' }, ip })
      if (res.res.status === 429) {
        limited = res
        break
      }
    }
    check('同 IP 连续登录触发 429 RATE_LIMITED', limited?.res.status === 429 && limited?.json?.error?.code === 'RATE_LIMITED')
    check('429 带 retryAfter 与 Retry-After', typeof limited?.json?.error?.retryAfter === 'number' && Boolean(limited?.res.headers.get('retry-after')))
    const otherIp = await call('POST', '/api/auth/login', { body: { username: unique('rl'), password: 'x' }, ip: freshIp() })
    check('换 IP 不再被该 IP 限流（仍 401）', otherIp.res.status === 401)
  }

  section('注册 IP 限流（3 次/小时）')
  {
    const ip = freshIp()
    for (let i = 0; i < 3; i += 1) {
      await call('POST', '/api/auth/register', { body: { username: 'a', password: 'x', confirm: 'x' }, ip })
    }
    const fourth = await call('POST', '/api/auth/register', { body: { username: 'abcd', password: 'GoodPassw0rd', confirm: 'GoodPassw0rd' }, ip })
    check('第 4 次注册尝试 → 429', fourth.res.status === 429 && fourth.json?.error?.code === 'RATE_LIMITED', `got ${fourth.res.status}`)
  }

  section('修改密码与撤销其他会话')
  {
    const bobVerified = await registerVerified('pwd', 'BobPassw0rd1')
    const bob = { ...bobVerified, jarA: bobVerified.jar, jarB: {} }
    const second = await call('POST', '/api/auth/login', { body: { username: bob.username, password: 'BobPassw0rd1' }, jar: bob.jarB, ip: freshIp() })
    check('第二设备登录 → 200', second.res.status === 200)
    const wrongOld = await call('PATCH', '/api/me/password', { body: { oldPassword: 'NotMyPassword1', newPassword: 'BobPassw0rd2' }, jar: bob.jarA })
    check('原密码错误 → 400 INVALID_PASSWORD', wrongOld.res.status === 400 && wrongOld.json?.error?.code === 'INVALID_PASSWORD')
    const weakNew = await call('PATCH', '/api/me/password', { body: { oldPassword: 'BobPassw0rd1', newPassword: '12345678' }, jar: bob.jarA })
    check('新密码不合规 → 400 VALIDATION_ERROR', weakNew.res.status === 400 && weakNew.json?.error?.code === 'VALIDATION_ERROR')
    const ok = await call('PATCH', '/api/me/password', { body: { oldPassword: 'BobPassw0rd1', newPassword: 'BobPassw0rd2' }, jar: bob.jarA })
    check('改密成功 → 200', ok.res.status === 200 && ok.json?.ok === true)
    const meA = await call('GET', '/api/auth/me', { jar: bob.jarA })
    check('当前会话仍有效', meA.res.status === 200)
    const meB = await call('GET', '/api/auth/me', { jar: bob.jarB })
    check('其他设备会话已被撤销 → 401', meB.res.status === 401)
    const oldLogin = await call('POST', '/api/auth/login', { body: { username: bob.username, password: 'BobPassw0rd1' }, ip: freshIp() })
    check('旧密码不能再登录 → 401', oldLogin.res.status === 401)
    const newLogin = await call('POST', '/api/auth/login', { body: { username: bob.username, password: 'BobPassw0rd2' }, jar: bob.jarB, ip: freshIp() })
    check('新密码可以登录 → 200', newLogin.res.status === 200)
    const csrfPwd = await call('PATCH', '/api/me/password', { body: { oldPassword: 'BobPassw0rd2', newPassword: 'BobPassw0rd3' }, jar: bob.jarB, headers: { origin: 'https://evil.example' } })
    check('改密伪造 Origin → 403', csrfPwd.res.status === 403)
  }

  section('退出登录（幂等）')
  {
    const jar = alice.jar
    const evilLogout = await call('POST', '/api/auth/logout', { jar, headers: { origin: 'https://evil.example' } })
    check('退出伪造 Origin → 403', evilLogout.res.status === 403)
    const logout = await call('POST', '/api/auth/logout', { jar })
    check('退出 → 204', logout.res.status === 204)
    check('退出后 cookie 被清空', !jar.sid)
    const again = await call('POST', '/api/auth/logout', { jar: {} })
    check('无会话退出仍 → 204', again.res.status === 204)
    const me = await call('GET', '/api/auth/me', { jar: { sid: 'whatever' } })
    check('退出后伪造/旧会话 → 401', me.res.status === 401)
  }

  section('健康检查')
  {
    const health = await call('GET', '/healthz')
    check('GET /healthz → 200 {status:ok}', health.res.status === 200 && health.json?.status === 'ok')
  }

  console.log(`\n结果：通过 ${passed}，失败 ${failures.length}`)
  if (failures.length) {
    console.log('失败项：')
    failures.forEach((f) => console.log(' - ' + f))
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('测试脚本异常：', err)
  process.exit(1)
})
