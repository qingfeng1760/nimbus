#!/usr/bin/env node
/**
 * Nimbus live 登录态验收（会写测试数据）。
 *
 * 覆盖：登录/自行注册、收藏、外观（PUT/GET/Cookie）、Tide 笔记 CRUD、
 * Mint 看板 CRUD/换列、留言发帖与管理端列表、可选的第二账号隔离。
 *
 * 安全：只允许 localhost / 127.0.0.1（或显式 ALLOW_REMOTE=1 的测试库）；
 *       除非你 100% 确认目标不是生产，否则不要设置 ALLOW_REMOTE=1。
 * 清理：脚本不会删除账号与留言；结束时打印账号名和留言 id，供人工清理。
 *
 * 用法：
 *   BASE_URL=http://127.0.0.1:3100 SMOKE_USER=qa_bob SMOKE_PASS='QaPassw0rd!' node tests/live/account.mjs
 *   BASE_URL=http://127.0.0.1:3100 ALLOW_REGISTER=1 node tests/live/account.mjs
 */
import {
  BASE_URL,
  apiErrorDetail,
  check,
  cookieValue,
  fetchJson,
  findSetCookie,
  isLocalTarget,
  login,
  randomToken,
  register,
  reportAndExit,
  section,
  setCookiesOf,
  skip,
  sleep,
  uniqueUsername,
} from './lib.mjs'

const FAVORITE_SLUGS = [
  'wudao-blog',
  'aurora-ui',
  'weather-card',
  'lumen-player',
  'atlas-docs',
  'mint-board',
  'prism-colors',
  'tide-notes',
]

const cleanup = {
  username: null,
  userId: null,
  createdUser: false,
  messageIds: [],
  noteIds: [],
  taskIds: [],
}

function printCleanup() {
  console.log('\n── 测试数据 / 人工清理提示（账号与留言不会自动删除）──')
  if (cleanup.username) {
    console.log(
      `测试账号：${cleanup.username}（${cleanup.createdUser ? '本次自行注册，未删除' : '已有账号'}）` +
        (cleanup.userId ? ` id=${cleanup.userId}` : ''),
    )
  } else {
    console.log('测试账号：无（未登录成功或未执行到登录）')
  }
  if (cleanup.messageIds.length > 0) {
    console.log(
      `留言 id：${cleanup.messageIds.join(', ')}（正常内容；未删除，请确认后在管理后台或由 Lead 用 SQL 清理）`,
    )
  } else {
    console.log('留言 id：无')
  }
  if (cleanup.noteIds.length > 0) {
    console.log(`Tide 笔记 id：${cleanup.noteIds.join(', ')}（成功结束时已软删除）`)
  }
  if (cleanup.taskIds.length > 0) {
    console.log(`Mint 任务 id：${cleanup.taskIds.join(', ')}（成功结束时已删除）`)
  }
}

function pickCredentials() {
  const username = (process.env.SMOKE_USER ?? '').trim()
  const password = process.env.SMOKE_PASS ?? ''

  if (username) {
    if (!password) {
      check('登录凭据完整', false, '已设置 SMOKE_USER 但缺少 SMOKE_PASS')
      return null
    }
    return { mode: 'login', username, password }
  }

  if (process.env.ALLOW_REGISTER === '1') {
    return {
      mode: 'register',
      username: uniqueUsername('live'),
      password: password || `Lv${randomToken(4)}9A`,
    }
  }

  check(
    '提供测试账号或允许注册',
    false,
    '请设置 SMOKE_USER 与 SMOKE_PASS；或在本地/测试库设置 ALLOW_REGISTER=1 由脚本注册新账号',
  )
  return null
}

async function signIn(creds) {
  const label = creds.mode === 'register' ? '注册测试账号' : '账号登录'
  let result
  try {
    result =
      creds.mode === 'register'
        ? await register(creds.username, creds.password)
        : await login(creds.username, creds.password)
  } catch (error) {
    check(`${label}成功并取得会话`, false, error?.message ?? String(error))
    return null
  }

  if (!result.ok) {
    const code = result.data?.error?.code
    let hint = ''
    if (code === 'RATE_LIMITED') {
      hint =
        creds.mode === 'register'
          ? '（注册限流 3 次/小时/IP；可稍后重试，或改用 SMOKE_USER/SMOKE_PASS）'
          : '（登录限流；请等 retryAfter 秒后重试）'
    } else if (code === 'ACCOUNT_LOCKED') {
      hint = '（账号已临时锁定；请等 retryAfter 秒后重试）'
    } else if (code === 'INVALID_CREDENTIALS') {
      hint = '（请检查 SMOKE_USER / SMOKE_PASS；连续错误会临时锁定）'
    } else if (code === 'REGISTRATION_CLOSED') {
      hint = '（服务端 REGISTRATION_OPEN=0，关闭了注册）'
    }
    check(`${label}成功并取得会话`, false, `${apiErrorDetail(result)}${hint}`)
    return null
  }

  check(`${label}成功并取得会话`, true, `username=${creds.username}`)
  if (creds.mode === 'register') cleanup.createdUser = true
  cleanup.username = creds.username

  const me = await fetchJson('/api/auth/me', { jar: result.jar })
  const meUser = me.data?.user
  check(
    'GET /api/auth/me → 200 同一账号',
    me.status === 200 &&
      typeof meUser?.username === 'string' &&
      meUser.username.toLowerCase() === creds.username.toLowerCase(),
    me.status === 200 ? `username=${meUser?.username}` : apiErrorDetail(me),
  )
  if (meUser) {
    cleanup.username = meUser.username
    cleanup.userId = meUser.id
  }

  const user = meUser ?? result.data?.user ?? null
  return { jar: result.jar, user, username: user?.username ?? creds.username }
}

async function signInSecond(primaryUsername) {
  const username = (process.env.SMOKE_USER2 ?? '').trim()
  const password = process.env.SMOKE_PASS2 ?? ''

  if (!username || !password) {
    skip(
      '跨账号隔离（第二账号）',
      '未设置 SMOKE_USER2 / SMOKE_PASS2；未登录访问的 401 已在上方覆盖',
    )
    return null
  }
  if (username.toLowerCase() === primaryUsername.toLowerCase()) {
    skip('跨账号隔离（第二账号）', 'SMOKE_USER2 与主账号相同')
    return null
  }

  try {
    const result = await login(username, password)
    if (!result.ok) {
      check('第二账号登录 → 200', false, `${apiErrorDetail(result)}；跨账号隔离未执行`)
      return null
    }
    check('第二账号登录 → 200', true, `username=${username}`)
    return { jar: result.jar, username, user: result.data?.user ?? null }
  } catch (error) {
    check('第二账号登录 → 200', false, error?.message ?? String(error))
    return null
  }
}

async function testUnauthenticated() {
  const cases = [
    ['GET /api/auth/me', 'GET', '/api/auth/me'],
    ['GET /api/me/favorites', 'GET', '/api/me/favorites'],
    ['GET /api/me/appearance', 'GET', '/api/me/appearance'],
    ['GET /api/tide/notes', 'GET', '/api/tide/notes'],
    ['GET /api/mint/tasks', 'GET', '/api/mint/tasks'],
    ['GET /api/admin/guestbook', 'GET', '/api/admin/guestbook?status=all'],
    ['POST /api/wudao/messages', 'POST', '/api/wudao/messages', { body: 'unauth-probe' }],
  ]

  for (const [label, method, path, body] of cases) {
    try {
      const result = await fetchJson(path, { method, body })
      check(`${label} → 401`, result.status === 401, apiErrorDetail(result))
    } catch (error) {
      check(`${label} → 401`, false, error?.message ?? String(error))
    }
  }
}

async function testFavorites(ctx) {
  let target = null
  let existed = false
  let added = false
  let removed = false
  let restored = false

  try {
    const before = await fetchJson('/api/me/favorites', { jar: ctx.jar })
    const beforeOK = before.status === 200 && Array.isArray(before.data?.items)
    check('收藏列表 → 200 且 items 为数组', beforeOK, apiErrorDetail(before))
    if (!beforeOK) return

    const existing = new Set(before.data.items.map((item) => item.slug))
    const missing = FAVORITE_SLUGS.find((slug) => !existing.has(slug))
    existed = !missing
    target = missing ?? FAVORITE_SLUGS[0]
    if (existed) {
      console.log(`  提示：该账号已收藏全部作品，将临时取消并恢复 ${target}。`)
    }

    const add = await fetchJson('/api/favorites', {
      method: 'POST',
      body: { slug: target },
      jar: ctx.jar,
    })
    const addOK = existed
      ? add.status === 200 && add.data?.created === false
      : add.status === 201 && add.data?.created === true
    check(
      existed ? '重复收藏幂等 → 200 created=false' : '收藏新作品 → 201 created=true',
      addOK,
      apiErrorDetail(add),
    )
    if (add.status !== 200 && add.status !== 201) return
    added = true

    const afterAdd = await fetchJson('/api/me/favorites', { jar: ctx.jar })
    check(
      '收藏列表含刚收藏的作品',
      afterAdd.status === 200 && (afterAdd.data?.items ?? []).some((item) => item.slug === target),
      apiErrorDetail(afterAdd),
    )

    if (ctx.secondary && !existed) {
      const other = await fetchJson('/api/me/favorites', { jar: ctx.secondary.jar })
      check(
        '第二账号看不到第一账号的收藏',
        other.status === 200 && !(other.data?.items ?? []).some((item) => item.slug === target),
        apiErrorDetail(other),
      )
    }

    const del = await fetchJson(`/api/favorites/${encodeURIComponent(target)}`, {
      method: 'DELETE',
      jar: ctx.jar,
    })
    if (del.status === 204) removed = true
    check('取消收藏 → 204', del.status === 204, apiErrorDetail(del))

    const afterDel = await fetchJson('/api/me/favorites', { jar: ctx.jar })
    check(
      '取消后收藏列表不含该作品',
      afterDel.status === 200 && !(afterDel.data?.items ?? []).some((item) => item.slug === target),
      apiErrorDetail(afterDel),
    )

    if (existed) {
      const readd = await fetchJson('/api/favorites', {
        method: 'POST',
        body: { slug: target },
        jar: ctx.jar,
      })
      restored = (readd.status === 200 || readd.status === 201) && readd.data?.favorited === true
      check('恢复原有收藏', restored, apiErrorDetail(readd))
      const afterReadd = await fetchJson('/api/me/favorites', { jar: ctx.jar })
      check(
        '恢复后收藏列表重新包含该作品',
        afterReadd.status === 200 &&
          (afterReadd.data?.items ?? []).some((item) => item.slug === target),
        apiErrorDetail(afterReadd),
      )
    }
  } catch (error) {
    check('收藏流程', false, error?.message ?? String(error))
  } finally {
    if (target) {
      try {
        if (added && existed && !restored) {
          const readd = await fetchJson('/api/favorites', {
            method: 'POST',
            body: { slug: target },
            jar: ctx.jar,
          })
          if (readd.status === 200 || readd.status === 201) {
            console.log(`  已尝试恢复原有收藏 ${target}`)
          } else {
            console.log(`  ⚠ 恢复原有收藏失败：${apiErrorDetail(readd)}`)
          }
        } else if (added && !existed && !removed) {
          const del = await fetchJson(`/api/favorites/${encodeURIComponent(target)}`, {
            method: 'DELETE',
            jar: ctx.jar,
          })
          if (del.status === 204) console.log(`  已清理测试收藏 ${target}`)
        }
      } catch (error) {
        console.log(`  ⚠ 清理收藏时出错：${error?.message ?? String(error)}`)
      }
    }
  }
}

async function testAppearance(ctx) {
  let original = null
  let touched = false

  try {
    const before = await fetchJson('/api/me/appearance', { jar: ctx.jar })
    const beforeOK =
      before.status === 200 &&
      typeof before.data?.theme === 'string' &&
      typeof before.data?.accent === 'string'
    check(
      'GET /api/me/appearance → 200 当前偏好',
      beforeOK,
      before.status === 200
        ? JSON.stringify({ theme: before.data?.theme, accent: before.data?.accent })
        : apiErrorDetail(before),
    )
    if (!beforeOK) return

    original = { theme: before.data.theme, accent: before.data.accent }
    const testTheme = original.theme === 'dark' ? 'light' : 'dark'
    const testAccent = original.accent.toUpperCase() === '#0F766E' ? '#1D4ED8' : '#0F766E'

    const put = await fetchJson('/api/me/appearance', {
      method: 'PUT',
      body: { theme: testTheme, accent: testAccent.toLowerCase() },
      jar: ctx.jar,
    })
    if (put.status === 200) touched = true
    check(
      'PUT 外观 → 200 且 accent 规范化为大写',
      put.status === 200 &&
        put.data?.theme === testTheme &&
        put.data?.accent === testAccent.toUpperCase(),
      put.status === 200 ? JSON.stringify(put.data) : apiErrorDetail(put),
    )

    const read = await fetchJson('/api/me/appearance', { jar: ctx.jar })
    check(
      'GET 回读为刚保存的偏好',
      read.status === 200 &&
        read.data?.theme === testTheme &&
        read.data?.accent === testAccent.toUpperCase(),
      read.status === 200 ? JSON.stringify(read.data) : apiErrorDetail(read),
    )

    // 重新登录（不携带原会话），验证登录响应下发的外观 Cookie 反映账号偏好。
    const relogin = await login(ctx.creds.username, ctx.creds.password)
    check(
      '保存外观后重新登录 → 200',
      relogin.status === 200 && Boolean(relogin.jar.sid),
      apiErrorDetail(relogin),
    )
    if (relogin.ok) {
      ctx.jar = relogin.jar
      const themeCookie = cookieValue(relogin.headers, 'theme')
      const accentCookie = cookieValue(relogin.headers, 'nimbus_accent')
      check('登录 Cookie theme 等于账号偏好', themeCookie === testTheme, `theme=${themeCookie}`)
      check(
        '登录 Cookie nimbus_accent 等于账号偏好（解码后）',
        accentCookie === testAccent.toUpperCase(),
        `nimbus_accent=${accentCookie}`,
      )
      const accentHeader = findSetCookie(relogin.setCookies, 'nimbus_accent')
      check(
        'nimbus_accent Cookie 非 HttpOnly 且 Path=/',
        accentHeader !== '' && !/HttpOnly/i.test(accentHeader) && /Path=\//.test(accentHeader),
        accentHeader
          ? accentHeader.replace(/nimbus_accent=[^;]+/, 'nimbus_accent=***')
          : 'missing',
      )
    }
  } catch (error) {
    check('外观流程', false, error?.message ?? String(error))
  } finally {
    if (original && touched) {
      try {
        const restore = await fetchJson('/api/me/appearance', {
          method: 'PUT',
          body: { theme: original.theme, accent: original.accent },
          jar: ctx.jar,
        })
        const after = await fetchJson('/api/me/appearance', { jar: ctx.jar })
        const restored =
          restore.status === 200 &&
          after.status === 200 &&
          after.data?.theme === original.theme &&
          after.data?.accent === original.accent.toUpperCase()
        check(
          '恢复账号原外观偏好',
          restored,
          restored
            ? ''
            : `${apiErrorDetail(restore)} / ${after.status === 200 ? JSON.stringify(after.data) : apiErrorDetail(after)}`,
        )
        if (restored) console.log('  已恢复账号原外观偏好。')
      } catch (error) {
        check('恢复账号原外观偏好', false, error?.message ?? String(error))
      }
    }
  }
}

async function testTide(ctx) {
  let noteId = null
  let removed = false

  try {
    const token = randomToken(4)
    const title = `live smoke 笔记 ${token}`
    const body = `测试笔记正文 ${token}`

    const create = await fetchJson('/api/tide/notes', {
      method: 'POST',
      body: { title, body },
      jar: ctx.jar,
    })
    noteId = create.data?.note?.id ?? null
    if (Number.isInteger(noteId)) cleanup.noteIds.push(noteId)
    check(
      'Tide 创建笔记 → 201 并返回 id',
      create.status === 201 && Number.isInteger(noteId),
      apiErrorDetail(create),
    )
    if (!Number.isInteger(noteId)) return

    const list = await fetchJson('/api/tide/notes', { jar: ctx.jar })
    check(
      'Tide 列表含新笔记',
      list.status === 200 && (list.data?.items ?? []).some((note) => note.id === noteId),
      apiErrorDetail(list),
    )

    const newBody = `更新后的正文 ${token}`
    const patch = await fetchJson(`/api/tide/notes/${noteId}`, {
      method: 'PATCH',
      body: { body: newBody },
      jar: ctx.jar,
    })
    check(
      'Tide 更新正文 → 200',
      patch.status === 200 && patch.data?.note?.body === newBody,
      patch.status === 200 ? `body=${patch.data?.note?.body}` : apiErrorDetail(patch),
    )

    const listAfterPatch = await fetchJson('/api/tide/notes', { jar: ctx.jar })
    check(
      'Tide 列表回读更新',
      listAfterPatch.status === 200 &&
        (listAfterPatch.data?.items ?? []).some(
          (note) => note.id === noteId && note.body === newBody,
        ),
      apiErrorDetail(listAfterPatch),
    )

    if (ctx.secondary) {
      const otherList = await fetchJson('/api/tide/notes', { jar: ctx.secondary.jar })
      check(
        '第二账号 Tide 列表不含第一账号笔记',
        otherList.status === 200 &&
          !(otherList.data?.items ?? []).some((note) => note.id === noteId),
        apiErrorDetail(otherList),
      )
      const otherPatch = await fetchJson(`/api/tide/notes/${noteId}`, {
        method: 'PATCH',
        body: { body: 'hack' },
        jar: ctx.secondary.jar,
      })
      check('第二账号修改第一账号笔记 → 404', otherPatch.status === 404, apiErrorDetail(otherPatch))
      const otherDelete = await fetchJson(`/api/tide/notes/${noteId}`, {
        method: 'DELETE',
        jar: ctx.secondary.jar,
      })
      check('第二账号删除第一账号笔记 → 404', otherDelete.status === 404, apiErrorDetail(otherDelete))
    }

    const del = await fetchJson(`/api/tide/notes/${noteId}`, {
      method: 'DELETE',
      jar: ctx.jar,
    })
    if (del.status === 200) removed = true
    check('Tide 删除笔记 → 200 ok', del.status === 200 && del.data?.ok === true, apiErrorDetail(del))

    const listAfterDelete = await fetchJson('/api/tide/notes', { jar: ctx.jar })
    check(
      'Tide 删除后列表不含该笔记',
      listAfterDelete.status === 200 &&
        !(listAfterDelete.data?.items ?? []).some((note) => note.id === noteId),
      apiErrorDetail(listAfterDelete),
    )
  } catch (error) {
    check('Tide 流程', false, error?.message ?? String(error))
  } finally {
    if (Number.isInteger(noteId) && !removed) {
      try {
        const del = await fetchJson(`/api/tide/notes/${noteId}`, {
          method: 'DELETE',
          jar: ctx.jar,
        })
        if (del.status === 200) console.log(`  已清理测试笔记 id=${noteId}`)
      } catch {
        /* 清理失败保留在 cleanup.noteIds 供人工处理 */
      }
    }
  }
}

async function testMint(ctx) {
  const created = []
  const removed = new Set()
  let aId = null
  let bId = null

  try {
    const token = randomToken(4)
    const aTitle = `live smoke 任务A ${token}`
    const bTitle = `live smoke 任务B ${token}`

    const a = await fetchJson('/api/mint/tasks', {
      method: 'POST',
      body: { title: aTitle },
      jar: ctx.jar,
    })
    aId = a.data?.task?.id ?? null
    if (Number.isInteger(aId)) {
      created.push(aId)
      cleanup.taskIds.push(aId)
    }
    check(
      'Mint 创建任务 A → 201，默认 todo/normal/position>0',
      a.status === 201 &&
        Number.isInteger(aId) &&
        a.data?.task?.status === 'todo' &&
        a.data?.task?.priority === 'normal' &&
        Number(a.data?.task?.position) > 0,
      apiErrorDetail(a),
    )
    if (!Number.isInteger(aId)) return

    const b = await fetchJson('/api/mint/tasks', {
      method: 'POST',
      body: { title: bTitle, tag: 'live', priority: 'high' },
      jar: ctx.jar,
    })
    bId = b.data?.task?.id ?? null
    if (Number.isInteger(bId)) {
      created.push(bId)
      cleanup.taskIds.push(bId)
    }
    check(
      'Mint 创建任务 B → 201，标签/优先级保存且 position 递增',
      b.status === 201 &&
        Number.isInteger(bId) &&
        b.data?.task?.tag === 'live' &&
        b.data?.task?.priority === 'high' &&
        Number(b.data?.task?.position) > Number(a.data?.task?.position),
      apiErrorDetail(b),
    )
    if (!Number.isInteger(bId)) return

    const move = await fetchJson(`/api/mint/tasks/${aId}`, {
      method: 'PATCH',
      body: { status: 'doing' },
      jar: ctx.jar,
    })
    check(
      'Mint 换列任务 A → doing 且落在新列',
      move.status === 200 &&
        move.data?.task?.status === 'doing' &&
        Number(move.data?.task?.position) > 0,
      apiErrorDetail(move),
    )

    const bUpdatedTitle = `${bTitle} 更新`
    const update = await fetchJson(`/api/mint/tasks/${bId}`, {
      method: 'PATCH',
      body: { title: bUpdatedTitle, notes: 'live smoke' },
      jar: ctx.jar,
    })
    check(
      'Mint 更新任务 B 标题/备注 → 200',
      update.status === 200 &&
        update.data?.task?.title === bUpdatedTitle &&
        update.data?.task?.notes === 'live smoke',
      apiErrorDetail(update),
    )

    const list = await fetchJson('/api/mint/tasks', { jar: ctx.jar })
    const items = list.data?.items ?? []
    check(
      'Mint 列表含 A/B 且 A 已换列',
      list.status === 200 &&
        items.some((task) => task.id === aId && task.status === 'doing') &&
        items.some((task) => task.id === bId && task.title === bUpdatedTitle),
      apiErrorDetail(list),
    )

    if (ctx.secondary) {
      const otherList = await fetchJson('/api/mint/tasks', { jar: ctx.secondary.jar })
      check(
        '第二账号 Mint 列表不含第一账号任务',
        otherList.status === 200 &&
          !(otherList.data?.items ?? []).some((task) => task.id === aId || task.id === bId),
        apiErrorDetail(otherList),
      )
      const otherPatch = await fetchJson(`/api/mint/tasks/${aId}`, {
        method: 'PATCH',
        body: { title: 'hack' },
        jar: ctx.secondary.jar,
      })
      check('第二账号修改第一账号任务 → 404', otherPatch.status === 404, apiErrorDetail(otherPatch))
      const otherDelete = await fetchJson(`/api/mint/tasks/${aId}`, {
        method: 'DELETE',
        jar: ctx.secondary.jar,
      })
      check('第二账号删除第一账号任务 → 404', otherDelete.status === 404, apiErrorDetail(otherDelete))
    }

    const deleteA = await fetchJson(`/api/mint/tasks/${aId}`, {
      method: 'DELETE',
      jar: ctx.jar,
    })
    if (deleteA.status === 200) removed.add(aId)
    check('Mint 删除任务 A → 200 ok', deleteA.status === 200 && deleteA.data?.ok === true, apiErrorDetail(deleteA))

    const deleteB = await fetchJson(`/api/mint/tasks/${bId}`, {
      method: 'DELETE',
      jar: ctx.jar,
    })
    if (deleteB.status === 200) removed.add(bId)
    check('Mint 删除任务 B → 200 ok', deleteB.status === 200 && deleteB.data?.ok === true, apiErrorDetail(deleteB))

    const after = await fetchJson('/api/mint/tasks', { jar: ctx.jar })
    check(
      'Mint 删除后列表不含 A/B',
      after.status === 200 &&
        !(after.data?.items ?? []).some((task) => task.id === aId || task.id === bId),
      apiErrorDetail(after),
    )
  } catch (error) {
    check('Mint 流程', false, error?.message ?? String(error))
  } finally {
    for (const id of created) {
      if (removed.has(id)) continue
      try {
        const del = await fetchJson(`/api/mint/tasks/${id}`, {
          method: 'DELETE',
          jar: ctx.jar,
        })
        if (del.status === 200) console.log(`  已清理测试任务 id=${id}`)
      } catch {
        /* 清理失败保留在 cleanup.taskIds 供人工处理 */
      }
    }
  }
}

async function postGuestbookWithRetry(jar, text) {
  let result = await fetchJson('/api/wudao/messages', {
    method: 'POST',
    body: { body: text },
    jar,
  })
  if (result.status === 429) {
    let wait = Number(result.data?.error?.retryAfter ?? 11)
    if (!Number.isFinite(wait) || wait < 1) wait = 1
    if (wait <= 15) {
      console.log(`  留言被限流（10 秒 1 条），等待 ${wait + 1}s 后重试一次…`)
      await sleep((wait + 1) * 1000)
      result = await fetchJson('/api/wudao/messages', {
        method: 'POST',
        body: { body: text },
        jar,
      })
    }
  }
  return result
}

async function testGuestbook(ctx) {
  const token = randomToken(4)
  const text = `live 冒烟留言 ${token}（可清理）`
  const post = await postGuestbookWithRetry(ctx.jar, text)
  const id = post.data?.message?.id ?? null
  if (Number.isInteger(id)) cleanup.messageIds.push(id)

  const postOK =
    post.status === 201 &&
    Number.isInteger(id) &&
    typeof post.data?.pending === 'boolean' &&
    typeof post.data?.message?.status === 'string'
  check(
    '留言发布（正常内容）→ 201',
    postOK,
    post.status === 429
      ? `${apiErrorDetail(post)}（仍被限流；请按 retryAfter 稍后重试，脚本已自动重试一次）`
      : apiErrorDetail(post),
  )
  if (!postOK) return

  const pending = post.data.pending === true
  check(
    '留言正文与状态符合返回（pending 与 status 一致）',
    post.data.message?.body === text &&
      post.data.message?.status === (pending ? 'pending' : 'visible'),
    JSON.stringify({ body: post.data.message?.body, status: post.data.message?.status, pending }),
  )
  if (pending) {
    console.log('  说明：账号较新或内容命中风控 → 留言进入待审（正常行为）。')
  }

  const publicList = await fetchJson('/api/wudao/messages?limit=20', { jar: ctx.jar })
  if (pending) {
    check(
      '待审留言不出现在公开列表',
      publicList.status === 200 && !(publicList.data?.items ?? []).some((item) => item.id === id),
      apiErrorDetail(publicList),
    )
  } else {
    check(
      '可见留言出现在公开列表且 mine=true',
      publicList.status === 200 &&
        (publicList.data?.items ?? []).some((item) => item.id === id && item.mine === true),
      apiErrorDetail(publicList),
    )
  }

  if (ctx.user?.role === 'admin') {
    const adminList = await fetchJson('/api/admin/guestbook?status=all&limit=50', { jar: ctx.jar })
    const found = (adminList.data?.items ?? []).find((item) => item.id === id)
    check(
      '管理员读留言列表 → 200 且含本人新留言',
      adminList.status === 200 && Boolean(found) && typeof adminList.data?.counts === 'object',
      adminList.status === 200
        ? JSON.stringify({ status: found?.status, counts: adminList.data?.counts })
        : apiErrorDetail(adminList),
    )
  } else {
    const adminList = await fetchJson('/api/admin/guestbook?status=all&limit=5', { jar: ctx.jar })
    check(
      '非管理员读管理留言列表 → 403',
      adminList.status === 403 && adminList.data?.error?.code === 'FORBIDDEN',
      apiErrorDetail(adminList),
    )
    skip('管理员读留言列表', '当前账号不是管理员；设置 SMOKE_USER 为管理员可覆盖')
  }

  skip(
    '风险词留言进入待审',
    '按计划只发送正常内容，避免遗留待审数据；风控分支由 tests/api-v2.mjs 覆盖',
  )
}

async function testLogout(ctx) {
  const logout = await fetchJson('/api/auth/logout', {
    method: 'POST',
    body: {},
    jar: ctx.jar,
  })
  check('退出登录 → 204', logout.status === 204, apiErrorDetail(logout))
  check('退出后 Cookie 罐中的 sid 已删除', !ctx.jar.sid)

  const cookies = setCookiesOf(logout.headers)
  const accentHeader = findSetCookie(cookies, 'nimbus_accent')
  const themeHeader = findSetCookie(cookies, 'theme')
  check(
    '退出清除外观 Cookie（theme / nimbus_accent，Max-Age=0）',
    accentHeader !== '' &&
      themeHeader !== '' &&
      /Max-Age=0/.test(accentHeader) &&
      /Max-Age=0/.test(themeHeader),
    `accent=${accentHeader ? 'set' : 'missing'} theme=${themeHeader ? 'set' : 'missing'}`,
  )

  const me = await fetchJson('/api/auth/me', { jar: ctx.jar })
  check('退出后 GET /api/auth/me → 401', me.status === 401, apiErrorDetail(me))
}

async function main() {
  console.log(`\n▶ Nimbus live account（需要登录）：${BASE_URL}`)

  section('写操作安全限制')
  const local = isLocalTarget()
  const allowRemote = process.env.ALLOW_REMOTE === '1'
  if (!local && !allowRemote) {
    check(
      '拒绝向非本机目标写操作',
      false,
      `${BASE_URL} 不是 localhost/127.0.0.1；如已确认是测试库，请显式设置 ALLOW_REMOTE=1（勿对生产使用）`,
    )
    return
  }
  check(
    local
      ? '写操作目标是本机（localhost/127.0.0.1）'
      : 'ALLOW_REMOTE=1：对非本机测试库执行写操作（请人工确认非生产）',
    true,
    BASE_URL,
  )
  if (!local) {
    console.warn('⚠️ 当前目标不是本机：请确认这是可丢弃的测试库且已获准写入；不要对生产执行。')
  }

  section('未登录访问受保护接口')
  await testUnauthenticated()

  section('登录或注册')
  const creds = pickCredentials()
  if (!creds) return
  const auth = await signIn(creds)
  if (!auth) return

  const ctx = {
    creds,
    jar: auth.jar,
    user: auth.user,
    username: auth.username,
    secondary: null,
  }

  section('第二账号（可选，跨账号隔离）')
  ctx.secondary = await signInSecond(ctx.username)

  section('收藏（添加 / 列表 / 删除）')
  await testFavorites(ctx)

  section('外观（PUT / GET / Cookie）')
  await testAppearance(ctx)

  section('Tide 笔记（CRUD）')
  await testTide(ctx)

  section('Mint 看板（CRUD / 移动）')
  await testMint(ctx)

  section('留言发帖与管理端列表')
  await testGuestbook(ctx)

  section('退出登录与 Cookie 清理')
  await testLogout(ctx)

  // 第二账号只用于隔离验证，用完顺手退出其会话（不影响上面的断言）。
  if (ctx.secondary?.jar?.sid) {
    try {
      await fetchJson('/api/auth/logout', {
        method: 'POST',
        body: {},
        jar: ctx.secondary.jar,
      })
    } catch {
      /* 尽力而为 */
    }
  }
}

main()
  .catch((error) => {
    console.error('\nFATAL', error)
    check('account 脚本执行', false, error?.message ?? String(error))
  })
  .finally(() => {
    printCleanup()
    reportAndExit()
  })
