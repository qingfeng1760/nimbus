/* Tide 笔记 · Nimbus 作品 —— 页面行为层
 *
 * 模式：
 *   游客 —— 全部写本机，localStorage['nimbus:tide:notes'] = [{ id, title, body, updatedAt }]，
 *           本地 id 形如 local-<ts>-<rand>；刷新恢复。
 *   账号 —— 读写本站 /api/tide/notes（GET / POST / PATCH / DELETE），登录态只在
 *           document.cookie 含 nimbus_auth=1 时才探测 /api/auth/me，401/404/网络错一律静默当游客。
 *
 * 自动保存（最容易出错的地方，规则写死在这里）：
 *   1) 输入防抖 600ms；未登录写本机，登录后新建笔记在「内容非空」之前不发 POST，
 *      拿到服务端 id 后一律走 PATCH（note.isNew 只在 POST 成功后置 false）。
 *   2) 每条笔记一条串行保存队列（note.running）：队列里永远只发「最新内容」，
 *      所以快速连打不会产生重复 POST，也不会有一条旧内容在最后覆盖新内容。
 *   3) 切换 / 删除笔记之前：清掉未完成的防抖定时器，并把待写内容 flush 到「它自己那条」
 *      的 key（pendingKey 在输入时就已绑定，切换后的输入不会影响它），绝不串写。
 *   4) 页面隐藏 / 关闭时：本机笔记同步落盘；账号笔记用 keepalive fetch 补一次，尽力不丢。
 *
 * 合并：登录后把本机笔记逐条 POST 进账号（title + body 去重），全部成功清本机并提示，
 *       失败保留本机（横幅 + 重试入口），下次登录会再试。
 *
 * 安全：用户内容一律 textContent / DOM API 渲染；零外部请求。
 */
(function () {
  'use strict'

  var API = '/api/tide/notes'
  var STORE_KEY = 'nimbus:tide:notes'
  var DEBOUNCE_MS = 600
  var TITLE_MAX = 200
  var BODY_MAX = 20000
  var TOAST_MS = 4200
  var PROBE_TIMEOUT_MS = 8000
  var NEXT_PATH = '%2Fprojects%2Ftide-notes%2F'

  var state = {
    mode: 'guest',        /* guest | checking | account */
    user: null,
    notes: [],
    currentKey: null,
    query: '',
    view: 'list',
    loading: false,
    loadError: '',
    merging: false,
    mergeFailed: 0,
    authExpired: false
  }

  var ui = {}
  var pendingKey = null   /* 待写笔记的 key（输入时绑定，切换后不变） */
  var saveTimer = null
  var toastTimer = null
  var listRaf = 0

  /* ================= 工具 ================= */

  function byId(id) { return document.getElementById(id) }
  function rand() { return Math.random().toString(36).slice(2, 8) }
  function newLocalId() { return 'local-' + Date.now() + '-' + rand() }
  function draftKey() { return 'draft-' + Date.now() + '-' + rand() }
  function pad2(n) { return n < 10 ? '0' + n : String(n) }

  function toMs(value) {
    if (value === null || value === undefined || value === '') return Date.now()
    if (typeof value === 'number') return value > 0 ? value : Date.now()
    var parsed = Date.parse(value)
    return isNaN(parsed) ? Date.now() : parsed
  }

  /* 读取已存数据时：updatedAt 可能是 ISO 字符串（账号）或数字（本地）。
     缺失用当前时间；无法解析的固定记 0，列表里自然落到「更早」。 */
  function parseUpdatedAt(value) {
    if (value === null || value === undefined || value === '') return Date.now()
    if (typeof value === 'number') return isFinite(value) && value > 0 ? value : 0
    var parsed = Date.parse(value)
    return isNaN(parsed) ? 0 : parsed
  }

  function formatClock(ms) {
    var d = new Date(ms)
    if (isNaN(d.getTime())) return ''
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }

  function formatWhen(ms) {
    var d = new Date(ms)
    if (isNaN(d.getTime())) return ''
    var now = new Date()
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
    return sameDay ? '今天 ' + formatClock(ms) : (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + formatClock(ms)
  }

  function cleanTitle(value) { return String(value == null ? '' : value).trim().slice(0, TITLE_MAX) }
  function cleanBody(value) { return String(value == null ? '' : value).slice(0, BODY_MAX) }
  function hasContent(note) { return !!(cleanTitle(note.title) || cleanBody(note.body).trim()) }
  function noteSig(note) { return cleanTitle(note.title) + '\u0000' + cleanBody(note.body).replace(/\s+$/, '') }

  function bodyLines(body) {
    return cleanBody(body).split(/\r?\n/).map(function (line) { return line.trim() }).filter(Boolean)
  }

  /* 自动标题：正文第一条非空行（折叠空白，最多 80 字）。只用于显示，绝不写回 title。 */
  function autoTitle(note) {
    var lines = cleanBody(note && note.body).split(/\r?\n/)
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim().replace(/\s+/g, ' ')
      if (line) return line.slice(0, 80)
    }
    return ''
  }

  function clampText(text, max) {
    return text.length > max ? text.slice(0, max) + '…' : text
  }

  function displayTitle(note) {
    var title = cleanTitle(note.title)
    if (title) return clampText(title, 80)
    var auto = autoTitle(note)
    if (auto) return clampText(auto, 80)
    return '无标题笔记'
  }

  function displaySummary(note) {
    var lines = bodyLines(note.body)
    var start = cleanTitle(note.title) ? 0 : 1
    if (lines.length <= start) return ''
    return clampText(lines.slice(start).join(' '), 90)
  }

  function textNode(text) { return document.createTextNode(text) }

  function makeErr(message, status, extra) {
    var err = new Error(message)
    err.status = status || 0
    if (extra) {
      err.code = extra.code
      err.fields = extra.fields
      err.retryAfter = extra.retryAfter
    }
    return err
  }

  function messageOf(err) {
    if (!err) return '未知错误'
    if (err.fields && err.fields.length && err.fields[0] && err.fields[0].message) return String(err.fields[0].message)
    var status = err.status || 0
    if (status === 401) return '登录状态已失效，请重新登录'
    if (status === 403) return '请求被拒绝（来源校验失败）'
    if (status === 404) return '这条笔记在账号里已不存在'
    if (status === 413) return '内容超出长度上限'
    if (status === 415) return '请求格式不被接受'
    if (status === 429) return '保存太频繁，请稍后再试'
    if (status >= 500) return '服务器出错，请稍后重试'
    return err.message || '网络连接失败'
  }

  /* ================= 请求 ================= */

  function api(method, url, payload) {
    var options = {
      method: method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json' }
    }
    if (payload !== undefined) {
      options.headers['content-type'] = 'application/json'
      options.body = JSON.stringify(payload)
    }
    return fetch(url, options).then(function (response) {
      return response.text().then(function (raw) {
        var data = null
        if (raw) {
          try { data = JSON.parse(raw) } catch (e) { data = null }
        }
        if (response.ok) return data || {}
        var info = (data && data.error) || {}
        throw makeErr(info.message || ('HTTP ' + response.status), response.status, {
          code: info.code,
          fields: info.fields,
          retryAfter: info.retryAfter
        })
      })
    }, function () {
      throw makeErr('网络连接失败', 0)
    })
  }

  function hasAuthCookie() {
    try { return /(?:^|;\s*)nimbus_auth=1(?:;|$)/.test(document.cookie || '') } catch (e) { return false }
  }

  /* ================= 本机存储 ================= */

  function loadLocal() {
    var raw = null
    try { raw = localStorage.getItem(STORE_KEY) } catch (e) { return [] }
    if (!raw) return []
    var parsed
    try { parsed = JSON.parse(raw) } catch (e) { return [] }
    if (!Array.isArray(parsed)) return []
    var out = []
    parsed.forEach(function (item) {
      if (!item || typeof item !== 'object') return
      var id = typeof item.id === 'string' && item.id ? item.id : newLocalId()
      var note = {
        key: id,
        id: null,
        title: typeof item.title === 'string' ? item.title : '',
        body: typeof item.body === 'string' ? item.body : '',
        updatedAt: parseUpdatedAt(item.updatedAt),
        local: true,
        isNew: false,
        failed: '',
        saving: false,
        dirty: false,
        running: null
      }
      if (hasContent(note)) out.push(note)
    })
    return out
  }

  function saveLocal() {
    var rows = state.notes.filter(function (note) {
      return note.local && hasContent(note)
    }).map(function (note) {
      return {
        id: note.key,
        title: cleanTitle(note.title),
        body: cleanBody(note.body),
        updatedAt: new Date(note.updatedAt).toISOString()
      }
    })
    try {
      if (!rows.length) {
        localStorage.removeItem(STORE_KEY)
        return true
      }
      localStorage.setItem(STORE_KEY, JSON.stringify(rows))
      return true
    } catch (e) {
      return false
    }
  }

  /* ================= 笔记表 ================= */

  function noteByKey(key) {
    if (key == null) return null
    for (var i = 0; i < state.notes.length; i++) {
      if (state.notes[i].key === key) return state.notes[i]
    }
    return null
  }

  function currentNote() { return noteByKey(state.currentKey) }

  function sortNotes() {
    state.notes.sort(function (a, b) { return b.updatedAt - a.updatedAt })
  }

  function orderSig() {
    return state.notes.map(function (note) { return note.key }).join('|')
  }

  function removeNote(note) {
    for (var i = 0; i < state.notes.length; i++) {
      if (state.notes[i].key === note.key) {
        state.notes.splice(i, 1)
        break
      }
    }
  }

  function selectInitial() {
    if (state.currentKey && noteByKey(state.currentKey)) return
    var sorted = state.notes.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt })
    state.currentKey = sorted.length ? sorted[0].key : null
  }

  /* ================= 渲染 ================= */

  function badge(label, extraClass) {
    var span = document.createElement('span')
    span.className = extraClass ? ('badge ' + extraClass) : 'badge'
    span.textContent = label
    return span
  }

  function itemTimes(note) {
    var line = document.createElement('span')
    line.className = 'note-line'
    var time = document.createElement('span')
    time.className = 'note-time'
    time.textContent = formatWhen(note.updatedAt)
    line.appendChild(time)
    if (note.local) line.appendChild(badge('本地'))
    if (note.failed) line.appendChild(badge('未保存', 'badge--warn'))
    return line
  }

  function buildItem(note) {
    var li = document.createElement('li')
    li.className = 'row note-item'
    var button = document.createElement('button')
    button.type = 'button'
    button.className = 'note-btn'
    button.dataset.key = note.key
    if (note.key === state.currentKey) button.setAttribute('aria-current', 'true')

    var title = document.createElement('span')
    title.className = 'note-title'
    title.textContent = displayTitle(note)

    var summary = document.createElement('span')
    summary.className = 'note-sum'
    summary.textContent = displaySummary(note) || (hasContent(note) ? '（没有更多内容）' : '空白笔记')

    button.appendChild(title)
    button.appendChild(summary)
    button.appendChild(itemTimes(note))
    li.appendChild(button)
    return li
  }

  function matches(note, query) {
    return (note.title || '').toLowerCase().indexOf(query) >= 0 || (note.body || '').toLowerCase().indexOf(query) >= 0
  }

  var NOTE_GROUPS = [
    { key: 'today', label: '今天' },
    { key: 'yesterday', label: '昨天' },
    { key: 'week', label: '本周' },
    { key: 'earlier', label: '更早' }
  ]

  function localDayStart(ms) {
    var d = new Date(ms)
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }

  /* 按本地日期把 updatedAt 归入 今天 / 昨天 / 本周（周一起，不含今天昨天）/ 更早；无效时间归更早。 */
  function noteGroup(updatedAt, now) {
    var ms
    if (typeof updatedAt === 'number') ms = updatedAt
    else if (typeof updatedAt === 'string' && updatedAt) ms = Date.parse(updatedAt)
    else ms = NaN
    if (!isFinite(ms)) return 'earlier'
    try {
      var day = localDayStart(ms)
      var today = localDayStart(now)
      if (day >= today) return 'today'
      var yesterdayDate = new Date(today)
      yesterdayDate.setDate(yesterdayDate.getDate() - 1)
      if (day === yesterdayDate.getTime()) return 'yesterday'
      var weekDate = new Date(today)
      weekDate.setDate(weekDate.getDate() - ((weekDate.getDay() + 6) % 7))
      if (day >= weekDate.getTime()) return 'week'
      return 'earlier'
    } catch (e) {
      return 'earlier'
    }
  }

  function renderList() {
    var query = state.query.trim().toLowerCase()
    var sorted = state.notes.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt })
    var items = sorted.filter(function (note) { return !query || matches(note, query) })
    var now = Date.now()
    var groups = { today: [], yesterday: [], week: [], earlier: [] }
    items.forEach(function (note) {
      groups[noteGroup(note.updatedAt, now)].push(note)
    })

    ui.list.textContent = ''
    NOTE_GROUPS.forEach(function (group) {
      if (!groups[group.key].length) return
      var heading = document.createElement('li')
      heading.className = 'note-group'
      heading.setAttribute('role', 'presentation')
      heading.textContent = group.label
      ui.list.appendChild(heading)
      groups[group.key].forEach(function (note) { ui.list.appendChild(buildItem(note)) })
    })
    ui.list.hidden = items.length === 0
    ui.empty.hidden = state.notes.length !== 0 || state.loading
    ui.noResult.hidden = !(state.notes.length > 0 && items.length === 0 && !state.loading)
    if (!ui.noResult.hidden) {
      ui.noResultTitle.textContent = query ? '没有匹配「' + clampText(state.query.trim(), 40) + '」的笔记' : '没有匹配的笔记'
    }

    if (state.notes.length === 0 && !state.loading) ui.count.textContent = '共 0 条'
    else if (state.loading) ui.count.textContent = '读取中…'
    else if (query) ui.count.textContent = '匹配 ' + items.length + ' / ' + state.notes.length + ' 条'
    else ui.count.textContent = '共 ' + state.notes.length + ' 条' + (state.mode === 'account' ? ' · 账号' : ' · 本地')
    ui.loading.hidden = !state.loading
  }

  function refreshListItem(note) {
    var button = ui.list.querySelector('[data-key="' + note.key + '"]')
    if (!button) return
    if (note.key === state.currentKey) button.setAttribute('aria-current', 'true')
    else button.removeAttribute('aria-current')
    var title = button.querySelector('.note-title')
    if (title) title.textContent = displayTitle(note)
    var summary = button.querySelector('.note-sum')
    if (summary) summary.textContent = displaySummary(note) || (hasContent(note) ? '（没有更多内容）' : '空白笔记')
    var line = button.querySelector('.note-line')
    if (line) button.replaceChild(itemTimes(note), line)
  }

  function isPendingFor(key) {
    return pendingKey != null && pendingKey === key && saveTimer != null
  }

  function renderSave() {
    var note = currentNote()
    if (!note) {
      ui.status.textContent = ''
      ui.dot.dataset.state = 'idle'
      ui.retry.hidden = true
      return
    }
    var saving = note.saving || isPendingFor(note.key)
    if (note.failed) {
      ui.dot.dataset.state = 'error'
      ui.status.textContent = '保存失败 · ' + note.failed
    } else if (saving) {
      ui.dot.dataset.state = 'saving'
      ui.status.textContent = '保存中…'
    } else if (!hasContent(note)) {
      ui.dot.dataset.state = 'idle'
      ui.status.textContent = '空白笔记 · 输入后自动保存'
    } else if (note.local) {
      ui.dot.dataset.state = 'saved'
      ui.status.textContent = '已保存在本机 ' + formatClock(note.updatedAt)
    } else {
      ui.dot.dataset.state = 'saved'
      ui.status.textContent = '已保存 ' + formatClock(note.updatedAt)
    }
    ui.retry.hidden = !note.failed
    if (note.failed) ui.retry.setAttribute('aria-label', '重试保存这条笔记')
  }

  function updateMeta() {
    var note = currentNote()
    if (!note) { ui.meta.textContent = ''; return }
    ui.meta.textContent = '更新于 ' + formatWhen(note.updatedAt) + (note.local ? ' · 仅本机' : '')
  }

  function renderEditor() {
    var note = currentNote()
    ui.editorEmpty.hidden = !!note
    ui.editorBody.hidden = !note
    syncTitleHint()
    updateMeta()
    renderSave()
  }

  /* 标题为空时把自动标题放进 placeholder，并在有自动标题时显示提示；不写 value。 */
  function syncTitleHint() {
    var note = currentNote()
    var manual = note ? cleanTitle(note.title) : ''
    var auto = note ? autoTitle(note) : ''
    ui.title.placeholder = (!note || manual) ? '标题（可选）' : (auto || '无标题笔记')
    var showHint = !!note && !manual && !!auto
    ui.titleHint.hidden = !showHint
    if (showHint) ui.title.setAttribute('aria-describedby', 'tdTitleHint')
    else ui.title.removeAttribute('aria-describedby')
  }

  function fillEditor() {
    var note = currentNote()
    if (!note) {
      ui.title.value = ''
      ui.body.value = ''
    } else {
      if (ui.title.value !== note.title) ui.title.value = note.title
      if (ui.body.value !== note.body) ui.body.value = note.body
    }
    renderEditor()
  }

  function renderMode() {
    if (state.mode === 'account') {
      ui.mode.textContent = '账号同步'
      ui.mode.dataset.mode = 'account'
      ui.kicker.textContent = 'TIDE · 账号笔记'
      document.body.dataset.mode = 'account'
    } else if (state.mode === 'checking') {
      ui.mode.textContent = '识别登录…'
      ui.mode.dataset.mode = 'guest'
      ui.kicker.textContent = 'TIDE · 笔记'
      document.body.dataset.mode = 'guest'
    } else {
      ui.mode.textContent = '本地保存'
      ui.mode.dataset.mode = 'guest'
      ui.kicker.textContent = 'TIDE · 本地草稿'
      document.body.dataset.mode = 'guest'
    }
  }

  function renderAuth() {
    var box = ui.auth
    box.textContent = ''
    if (state.mode === 'checking') {
      box.appendChild(textNode('正在识别登录状态…'))
      return
    }
    if (state.mode === 'account' && state.user) {
      box.appendChild(textNode('已登录 · ' + (state.user.displayName || state.user.username)))
      box.appendChild(textNode('笔记保存在账号里'))
      if (state.mergeFailed > 0) box.appendChild(textNode('本机还有 ' + state.mergeFailed + ' 条未合并'))
      return
    }
    if (state.authExpired) {
      box.appendChild(textNode('登录状态已失效，'))
      box.appendChild(loginLink('重新登录'))
      box.appendChild(textNode('后继续同步'))
      return
    }
    box.appendChild(textNode('未登录 · 笔记只存在这台设备'))
    box.appendChild(loginLink('登录'))
    box.appendChild(textNode('·'))
    box.appendChild(registerLink('注册'))
    box.appendChild(textNode('后同步到账号'))
  }

  function loginLink(label) {
    var anchor = document.createElement('a')
    anchor.href = '/login?next=' + NEXT_PATH
    anchor.textContent = label
    return anchor
  }

  function registerLink(label) {
    var anchor = document.createElement('a')
    anchor.href = '/login?next=' + NEXT_PATH + '&mode=register'
    anchor.textContent = label
    return anchor
  }

  function renderMerge() {
    var show = state.merging || state.mergeFailed > 0
    ui.merge.hidden = !show
    ui.merge.classList.toggle('banner--warn', !state.merging && state.mergeFailed > 0)
    ui.mergeRetry.hidden = state.merging || state.mergeFailed === 0
    if (state.merging) ui.mergeText.textContent = '正在把本机笔记合并到账号…'
    else if (state.mergeFailed > 0) ui.mergeText.textContent = '还有 ' + state.mergeFailed + ' 条本机笔记未合并到账号，内容仍在这台设备上。'
    else ui.mergeText.textContent = ''
  }

  function renderLoad() {
    var show = !!state.loadError && !state.loading
    ui.load.hidden = !show
    ui.loadText.textContent = show ? ('读取账号笔记失败：' + state.loadError + '。当前只显示本机笔记。') : ''
  }

  function renderAll() {
    renderMode()
    renderList()
    renderEditor()
    renderAuth()
    renderMerge()
    renderLoad()
  }

  function setView(view) {
    state.view = view === 'editor' ? 'editor' : 'list'
    document.body.dataset.view = state.view
  }

  function toast(message) {
    ui.toast.textContent = message
    ui.toast.classList.add('is-on')
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(function () {
      toastTimer = null
      ui.toast.classList.remove('is-on')
    }, TOAST_MS)
  }

  /* ================= 保存 ================= */

  function scheduleSave(key) {
    pendingKey = key
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(function () {
      saveTimer = null
      var target = pendingKey
      pendingKey = null
      if (target != null) persistNote(target)
    }, DEBOUNCE_MS)
  }

  /* 清掉未完成的防抖定时器，并把待写内容 flush 到「它自己那条」笔记。 */
  function flushPending() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    var target = pendingKey
    pendingKey = null
    if (target == null) return Promise.resolve(false)
    return persistNote(target)
  }

  function persistNote(key) {
    var note = noteByKey(key)
    if (!note) return Promise.resolve(false)
    note.dirty = true
    if (note.running) return note.running
    note.running = runSave(note)
    return note.running
  }

  function runSave(note) {
    note.saving = true
    if (note.key === state.currentKey) renderSave()

    function step() {
      if (!note.dirty) {
        note.saving = isPendingFor(note.key)
        note.running = null
        if (note.key === state.currentKey) renderSave()
        return Promise.resolve(true)
      }
      note.dirty = false
      return sendNote(note).then(function () {
        note.failed = ''
        syncAfterSave(note)
        return step()
      }).catch(function (err) {
        note.saving = false
        note.running = null
        note.failed = messageOf(err)
        if (err && err.status === 401) state.authExpired = true
        renderAuth()
        renderSave()
        refreshListItem(note)
        return false
      })
    }

    return step()
  }

  function sendNote(note) {
    var title = cleanTitle(note.title)
    var body = cleanBody(note.body)

    if (note.local) {
      note.updatedAt = Date.now()
      if (!saveLocal()) return Promise.reject(makeErr('本机存储不可用（可能是隐私模式或空间已满）'))
      return Promise.resolve(true)
    }

    if (note.isNew) {
      if (!hasContent(note)) {
        note.updatedAt = Date.now()
        return Promise.resolve(true)
      }
      return api('POST', API, { title: title, body: body }).then(function (data) {
        var created = data && data.note
        if (!created || created.id == null) throw makeErr('服务器没有返回笔记 id')
        note.id = created.id
        note.isNew = false
        note.updatedAt = toMs(created.updatedAt)
        return true
      })
    }

    if (note.id == null) return Promise.resolve(true)
    return api('PATCH', API + '/' + note.id, { title: title, body: body }).then(function (data) {
      var updated = data && data.note
      note.updatedAt = updated ? toMs(updated.updatedAt) : Date.now()
      return true
    })
  }

  function syncAfterSave(note) {
    var before = orderSig()
    sortNotes()
    if (note.key === state.currentKey) {
      updateMeta()
      renderSave()
    }
    if (note.groupDirty) {
      note.groupDirty = false
      renderList()
    } else if (orderSig() !== before) renderList()
    else refreshListItem(note)
  }

  function retrySave() {
    var note = currentNote()
    if (!note) return
    note.failed = ''
    renderSave()
    persistNote(note.key)
  }

  /* ================= 编辑 / 切换 / 新建 / 删除 ================= */

  function onEditorInput() {
    var note = currentNote()
    if (!note) return
    if (ui.title.value.length > TITLE_MAX) ui.title.value = ui.title.value.slice(0, TITLE_MAX)
    if (ui.body.value.length > BODY_MAX) ui.body.value = ui.body.value.slice(0, BODY_MAX)
    note.title = ui.title.value
    note.body = ui.body.value
    var now = Date.now()
    var groupBefore = noteGroup(note.updatedAt, now)
    note.updatedAt = now
    if (noteGroup(note.updatedAt, now) !== groupBefore) note.groupDirty = true
    note.failed = ''
    note.saving = true            /* 防抖等待期间也要显示「保存中…」 */
    syncTitleHint()
    renderSave()
    scheduleSave(note.key)
    queueListItemRefresh(note)
  }

  function queueListItemRefresh(note) {
    if (listRaf) return
    listRaf = requestAnimationFrame(function () {
      listRaf = 0
      var fresh = noteByKey(note.key)
      if (fresh) refreshListItem(fresh)
    })
  }

  /* 把编辑器里的内容写回当前笔记（输入事件之外，浏览器自动填充等情况的保险）。 */
  function syncEditorFields() {
    var note = currentNote()
    if (!note) return
    if (ui.title.value !== note.title) note.title = ui.title.value
    if (ui.body.value !== note.body) note.body = ui.body.value
  }

  /* 空白的新笔记在切换走时直接丢掉，不留下空条目（空内容本来也没有可写的东西，顺手取消防抖）。 */
  function pruneEmpty(note) {
    if (!note || note.id != null) return
    if (hasContent(note)) return
    if (!note.local && !note.isNew) return
    if (note.running) return
    if (pendingKey === note.key) {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      pendingKey = null
    }
    removeNote(note)
    if (note.local) saveLocal()
    if (state.currentKey === note.key) state.currentKey = null
  }

  function openKey(key) {
    var note = noteByKey(key)
    if (!note) return
    if (state.currentKey === key) {
      setView('editor')
      return
    }
    syncEditorFields()
    pruneEmpty(currentNote())
    flushPending()
    state.currentKey = key
    fillEditor()
    setView('editor')
    renderList()
    renderAuth()
  }

  function createNote() {
    syncEditorFields()
    flushPending()
    var current = currentNote()

    if (current && current.id == null && (current.local || current.isNew) && !hasContent(current)) {
      state.query = ''
      ui.search.value = ''
      fillEditor()
      setView('editor')
      renderList()
      ui.title.focus()
      return
    }

    var note = {
      key: state.mode === 'account' ? draftKey() : newLocalId(),
      id: null,
      title: '',
      body: '',
      updatedAt: Date.now(),
      local: state.mode !== 'account',
      isNew: state.mode === 'account',
      failed: '',
      saving: false,
      dirty: false,
      running: null
    }
    state.notes.unshift(note)
    state.currentKey = note.key
    state.query = ''
    ui.search.value = ''
    ui.title.value = ''
    ui.body.value = ''
    setView('editor')
    sortNotes()
    fillEditor()
    renderList()
    renderAuth()
    ui.title.focus()
  }

  function askDelete() {
    var note = currentNote()
    if (!note) return
    ui.confirmTitle.textContent = '删除这条笔记？'
    ui.confirmText.textContent = '「' + displayTitle(note) + '」' + (note.local ? '会从这台设备删除，删除后无法恢复。' : '会从账号删除，删除后无法恢复。')
    openConfirm()
  }

  function openConfirm() {
    if (typeof ui.confirm.showModal === 'function') {
      try {
        if (!ui.confirm.open) ui.confirm.showModal()
        return
      } catch (e) { /* 退回到非模态 */ }
    }
    ui.confirm.setAttribute('open', '')
  }

  function closeConfirm() {
    if (typeof ui.confirm.close === 'function') {
      try { ui.confirm.close() } catch (e) {}
    }
    ui.confirm.removeAttribute('open')
  }

  function confirmDelete() {
    var key = state.currentKey
    closeConfirm()
    if (key) deleteNote(key)
  }

  function deleteNote(key) {
    var note = noteByKey(key)
    if (!note) return Promise.resolve()

    /* 删除前先把这条笔记自己挂着的待写内容落到「它自己」身上，避免串写或丢内容；
       若它还是未 POST 的新笔记，flush 会先创建再删除，最终状态一致。
       已经在飞的请求也要等它落地，否则先发 POST 后删会让服务器多出一条「幽灵笔记」。 */
    var pending = note.running || Promise.resolve()
    if (pendingKey === key) {
      pending = pending.then(function () { return flushPending() })
    }

    return pending.then(function () {
      if (note.local || note.isNew || note.id == null) {
        removeNote(note)
        saveLocal()
        afterRemove(note)
        return
      }
      note.saving = true
      if (note.key === state.currentKey) renderSave()
      return api('DELETE', API + '/' + note.id).then(function () {
        removeNote(note)
        afterRemove(note)
      }).catch(function (err) {
        if (err && err.status === 404) {
          removeNote(note)
          afterRemove(note)
          return
        }
        note.saving = false
        if (note.key === state.currentKey) renderSave()
        refreshListItem(note)
        toast('删除失败：' + messageOf(err))
      })
    })
  }

  function afterRemove(note) {
    if (state.currentKey === note.key) {
      var next = state.notes.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt })[0] || null
      state.currentKey = next ? next.key : null
      fillEditor()
      if (!next) setView('list')
    }
    sortNotes()
    renderAll()
  }

  /* ================= 账号：探测 / 读取 / 合并 ================= */

  function probeAccount(locals) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null
    var timer = setTimeout(function () {
      if (controller) { try { controller.abort() } catch (e) {} }
    }, PROBE_TIMEOUT_MS)

    fetch('/api/auth/me', {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      clearTimeout(timer)
      if (!response.ok) throw makeErr('no-session', response.status)
      return response.json()
    }).then(function (data) {
      if (!data || !data.user) throw makeErr('no-user', 401)
      enterAccount(data.user, locals)
    }).catch(function () {
      clearTimeout(timer)
      enterGuest(locals)
    })
  }

  function enterGuest(locals) {
    state.mode = 'guest'
    state.user = null
    state.loading = false
    state.loadError = ''
    state.merging = false
    state.mergeFailed = 0
    state.notes = locals.slice()
    sortNotes()
    selectInitial()
    fillEditor()
    renderAll()
    if (!state.notes.length) setView('list')
  }

  function enterAccount(user, locals) {
    state.mode = 'account'
    state.user = user
    state.loading = true
    state.loadError = ''
    state.authExpired = false
    state.merging = false
    state.mergeFailed = 0
    state.notes = locals.slice()
    sortNotes()
    selectInitial()
    fillEditor()
    renderAll()
    loadAccountNotes()
  }

  function mapServerNote(raw) {
    return {
      key: 'srv-' + raw.id,
      id: raw.id,
      title: typeof raw.title === 'string' ? raw.title : '',
      body: typeof raw.body === 'string' ? raw.body : '',
      updatedAt: parseUpdatedAt(raw.updatedAt),
      local: false,
      isNew: false,
      failed: '',
      saving: false,
      dirty: false,
      running: null
    }
  }

  function loadAccountNotes() {
    state.loading = true
    state.loadError = ''
    ui.loading.hidden = false
    renderList()
    return api('GET', API).then(function (data) {
      var items = (data && data.items) || []
      var serverNotes = items.map(mapServerNote)
      var localNotes = state.notes.filter(function (note) { return note.local })
      state.notes = serverNotes.concat(localNotes)
      state.loading = false
      state.loadError = ''
      sortNotes()
      selectInitial()
      fillEditor()
      renderAll()
      if (localNotes.length) mergeLocals(localNotes)
    }).catch(function (err) {
      state.loading = false
      state.loadError = messageOf(err)
      renderAll()
    })
  }

  /* 登录后把本机笔记逐条 POST 进账号；title + body 与账号里已有的重复就只清本机。 */
  function mergeLocals(localNotes) {
    var seen = Object.create(null)
    state.notes.forEach(function (note) {
      if (!note.local) seen[noteSig(note)] = true
    })

    var queue = []
    localNotes.forEach(function (note) {
      if (!noteByKey(note.key)) return
      if (!hasContent(note)) {
        removeNote(note)
        return
      }
      var signature = noteSig(note)
      if (seen[signature]) {
        removeNote(note)
        return
      }
      seen[signature] = true
      queue.push(note)
    })

    if (!queue.length) {
      saveLocal()
      sortNotes()
      renderAll()
      if (localNotes.length) toast('本机笔记已在账号里，已清理本地副本')
      return Promise.resolve()
    }

    state.merging = true
    state.mergeFailed = 0
    renderMerge()
    renderAuth()
    renderList()

    var merged = 0
    var failed = 0
    var chain = Promise.resolve()

    queue.forEach(function (note) {
      chain = chain.then(function () {
        if (!noteByKey(note.key)) return false
        return api('POST', API, { title: cleanTitle(note.title), body: cleanBody(note.body) }).then(function (data) {
          var created = data && data.note
          if (!created || created.id == null) throw makeErr('服务器没有返回笔记 id')
          note.id = created.id
          note.local = false
          note.isNew = false
          note.failed = ''
          note.updatedAt = toMs(created.updatedAt)
          merged++
          return true
        }).catch(function (err) {
          failed++
          note.failed = messageOf(err)
          return false
        })
      })
    })

    return chain.then(function () {
      state.merging = false
      saveLocal()
      if (failed > 0) {
        state.mergeFailed = failed
        toast('还有 ' + failed + ' 条本机笔记未合并，可点「重试合并」')
      } else {
        state.mergeFailed = 0
        toast('已将 ' + merged + ' 条本地笔记合并到账号')
      }
      sortNotes()
      renderAll()
    })
  }

  function retryMerge() {
    if (state.mode !== 'account') return
    var locals = state.notes.filter(function (note) { return note.local })
    if (!locals.length) {
      state.mergeFailed = 0
      renderMerge()
      renderAuth()
      return
    }
    mergeLocals(locals)
  }

  /* ================= 生命周期 ================= */

  /* 页面隐藏 / 关闭：本机笔记立刻落盘，账号笔记用 keepalive 补最后一笔。 */
  function flushOnHide() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    var key = pendingKey
    pendingKey = null
    if (key == null) return
    var note = noteByKey(key)
    if (!note) return
    if (note.local) {
      note.updatedAt = Date.now()
      saveLocal()
      return
    }
    if (!hasContent(note)) return
    if (!note.isNew && note.id == null) return
    var url = note.isNew ? API : API + '/' + note.id
    try {
      var sent = fetch(url, {
        method: note.isNew ? 'POST' : 'PATCH',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: cleanTitle(note.title), body: cleanBody(note.body) })
      })
      if (sent && typeof sent.catch === 'function') sent.catch(function () {})
    } catch (e) { /* 尽力而为 */ }
  }

  function onGlobalKeydown(event) {
    var withCmd = event.metaKey || event.ctrlKey
    if (withCmd && (event.key === 's' || event.key === 'S')) {
      event.preventDefault()
      flushPending()
      if (state.currentKey) persistNote(state.currentKey)
    }
  }

  function onListClick(event) {
    var button = event.target && event.target.closest ? event.target.closest('.note-btn') : null
    if (!button) return
    openKey(button.dataset.key)
  }

  function onListKeydown(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
    var buttons = Array.prototype.slice.call(ui.list.querySelectorAll('.note-btn'))
    if (!buttons.length) return
    var index = buttons.indexOf(document.activeElement)
    var next = index
    if (event.key === 'ArrowDown') next = index < 0 ? 0 : Math.min(index + 1, buttons.length - 1)
    else if (event.key === 'ArrowUp') next = index < 0 ? buttons.length - 1 : Math.max(index - 1, 0)
    else if (event.key === 'Home') next = 0
    else next = buttons.length - 1
    if (next !== index) {
      event.preventDefault()
      buttons[next].focus()
    }
  }

  function bindRefs() {
    ui.kicker = byId('tdKicker')
    ui.mode = byId('tdMode')
    ui.merge = byId('tdMerge')
    ui.mergeText = byId('tdMergeText')
    ui.mergeRetry = byId('tdMergeRetry')
    ui.load = byId('tdLoad')
    ui.loadText = byId('tdLoadText')
    ui.loadRetry = byId('tdLoadRetry')
    ui.newBtn = byId('tdNew')
    ui.newEmpty = byId('tdNewEmpty')
    ui.newBlank = byId('tdNewBlank')
    ui.searchForm = byId('tdSearchForm')
    ui.search = byId('tdSearch')
    ui.count = byId('tdCount')
    ui.loading = byId('tdLoading')
    ui.list = byId('tdList')
    ui.empty = byId('tdEmpty')
    ui.noResult = byId('tdNoResult')
    ui.noResultTitle = byId('tdNoResultTitle')
    ui.clearSearch = byId('tdClearSearch')
    ui.auth = byId('tdAuth')
    ui.back = byId('tdBack')
    ui.title = byId('tdTitle')
    ui.titleHint = byId('tdTitleHint')
    ui.meta = byId('tdMeta')
    ui.body = byId('tdBody')
    ui.status = byId('tdStatus')
    ui.dot = byId('tdDot')
    ui.retry = byId('tdRetry')
    ui.deleteBtn = byId('tdDelete')
    ui.editorEmpty = byId('tdEditorEmpty')
    ui.editorBody = byId('tdEditorBody')
    ui.confirm = byId('tdConfirm')
    ui.confirmTitle = byId('tdConfirmTitle')
    ui.confirmText = byId('tdConfirmText')
    ui.cancelDelete = byId('tdCancelDelete')
    ui.doDelete = byId('tdDoDelete')
    ui.toast = byId('tdToast')
  }

  function bindEvents() {
    ui.newBtn.addEventListener('click', createNote)
    ui.newEmpty.addEventListener('click', createNote)
    ui.newBlank.addEventListener('click', createNote)

    ui.search.addEventListener('input', function () {
      state.query = ui.search.value
      renderList()
    })
    ui.searchForm.addEventListener('submit', function (event) {
      event.preventDefault()
      state.query = ui.search.value
      renderList()
    })
    ui.clearSearch.addEventListener('click', function () {
      ui.search.value = ''
      state.query = ''
      renderList()
      ui.search.focus()
    })

    ui.list.addEventListener('click', onListClick)
    ui.list.addEventListener('keydown', onListKeydown)

    ui.title.addEventListener('input', onEditorInput)
    ui.body.addEventListener('input', onEditorInput)

    ui.back.addEventListener('click', function () {
      syncEditorFields()
      flushPending()
      setView('list')
    })
    ui.deleteBtn.addEventListener('click', askDelete)
    ui.cancelDelete.addEventListener('click', closeConfirm)
    ui.doDelete.addEventListener('click', confirmDelete)
    ui.retry.addEventListener('click', retrySave)
    ui.mergeRetry.addEventListener('click', retryMerge)
    ui.loadRetry.addEventListener('click', function () {
      if (state.mode === 'account') loadAccountNotes()
    })

    window.addEventListener('pagehide', flushOnHide)
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushOnHide()
    })
    document.addEventListener('keydown', onGlobalKeydown)
  }

  function boot() {
    bindRefs()
    bindEvents()
    var locals = loadLocal()
    if (hasAuthCookie()) {
      state.mode = 'checking'
      state.notes = locals
      state.loading = true
      sortNotes()
      selectInitial()
      fillEditor()
      renderAll()
      probeAccount(locals)
    } else {
      enterGuest(locals)
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
