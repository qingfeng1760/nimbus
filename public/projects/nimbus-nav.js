/**
 * 子项目「返回作品集」智能返回（本站静态页共用，零依赖、无外部请求）。
 *
 * 背景（《方案》3.12）：手机浏览器把作品卡的 target=_blank 当成新卡片打开，返回后
 * 会出现多张主站卡片。现在作品在主站同一个卡片内打开，子项目点返回时：
 * 1. 若确实是站内跳进来的（document.referrer 同源，或主站写入的 sessionStorage 标记），
 *    用 history.back() 回到来源页（保留滚动位置）；
 * 2. 否则（直接打开/外链进来/浏览器剥掉了 referrer）走链接兜底 href="/works"。
 *
 * 只处理左键普通点击：Ctrl/Cmd/Shift/Alt、中键、"在新标签页打开" 一律交给浏览器。
 * 不使用 window.close()（会被拦截），也不干预浏览器手势返回。
 */
(function () {
  'use strict'

  var KEY = 'nimbus:navFrom'

  function sameOriginReferrer() {
    try {
      if (!document.referrer) return false
      return new URL(document.referrer).origin === window.location.origin
    } catch (error) {
      return false
    }
  }

  function hasInternalMark() {
    try {
      var value = window.sessionStorage.getItem(KEY)
      if (!value) return false
      // 只接受站内绝对路径，防止被写入 `//evil.com` 之类协议相对地址
      return value.charAt(0) === '/' && value.charAt(1) !== '/' && value.indexOf('://') === -1
    } catch (error) {
      return false
    }
  }

  function canGoBack() {
    if (!window.history || window.history.length <= 1) return false
    return sameOriginReferrer() || hasInternalMark()
  }

  function findBackLink(node) {
    var el = node
    while (el && el !== document) {
      if (el.nodeType === 1 && el.tagName === 'A' && el.hasAttribute('data-nimbus-back')) return el
      el = el.parentNode
    }
    return null
  }

  document.addEventListener(
    'click',
    function (event) {
      if (event.defaultPrevented) return
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      var link = findBackLink(event.target)
      if (!link) return
      // 目标没写 href 或指向站外时，不接管
      var href = link.getAttribute('href')
      if (!href || href.charAt(0) !== '/') return
      if (!canGoBack()) return // 让 href="/works" 兜底

      event.preventDefault()
      try {
        window.sessionStorage.removeItem(KEY)
      } catch (error) {
        /* 隐私模式下忽略 */
      }
      window.history.back()
    },
    false,
  )
})()