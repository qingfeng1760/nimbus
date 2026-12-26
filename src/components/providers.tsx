'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { errorMessage, t, tf } from '@/i18n'
import { showcaseItems } from '../../content/showcase'
import {
  DEFAULT_ACCENT,
  normalizeAccent,
  type ThemeChoice,
} from '@/lib/accent'
import {
  applyAccent,
  readAccent,
  readGuestAccent,
  readGuestTheme,
  restoreGuestAppearance,
  setAccentCookie,
  setThemeChoice,
} from '@/lib/theme-client'
import { IconCheck, IconClose, IconInfo } from '@/components/icons'

export type SessionUser = {
  id: number
  username: string
  displayName: string
  avatarUrl: string | null
  role?: string
}

type ToastTone = 'info' | 'success' | 'error'
type ToastAction = { label: string; onClick: () => void }
type ToastItem = { id: number; message: string; tone: ToastTone; action?: ToastAction }

type AppContextValue = {
  user: SessionUser | null
  authLoaded: boolean
  favorites: ReadonlySet<string>
  toggleFavorite: (slug: string, title: string) => Promise<void>
  toast: (message: string, options?: { tone?: ToastTone; action?: ToastAction }) => void
  refreshSession: () => Promise<void>
}

const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProviders')
  return ctx
}

type MeResponse = { user: SessionUser }
type FavoritesResponse = { items: { slug: string }[] }

/** 游客收藏：只存本机（`nimbus:favorites`），只保留内容清单里已知的 slug。 */
const GUEST_FAVORITES_KEY = 'nimbus:favorites'
const NAV_FROM_KEY = 'nimbus:navFrom'
const KNOWN_SLUGS = new Set(showcaseItems.map((item) => item.slug))

function readGuestFavorites(): Set<string> {
  try {
    const raw = window.localStorage.getItem(GUEST_FAVORITES_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('not an array')
    return new Set(parsed.filter((slug): slug is string => typeof slug === 'string' && KNOWN_SLUGS.has(slug)))
  } catch {
    try {
      window.localStorage.removeItem(GUEST_FAVORITES_KEY)
    } catch {
      /* 忽略清理失败 */
    }
    return new Set()
  }
}

function writeGuestFavorites(slugs: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(GUEST_FAVORITES_KEY, JSON.stringify([...slugs]))
  } catch {
    /* 隐私模式写失败：内存态照常工作 */
  }
}

/** 根布局里的客户端外壳：会话（头像）状态、收藏集合、外观同步、Toast、滚动显现。 */
export function AppProviders({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [user, setUser] = useState<SessionUser | null>(null)
  const [authLoaded, setAuthLoaded] = useState(false)
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(new Set())
  const [favoritesLoaded, setFavoritesLoaded] = useState(false)
  const favoritesRef = useRef<ReadonlySet<string>>(new Set())
  const previousUserRef = useRef<SessionUser | null>(null)
  const refreshPromiseRef = useRef<Promise<void> | null>(null)
  const mergedRef = useRef(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextToastId = useRef(0)
  const timers = useRef<number[]>([])

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const toast = useCallback(
    (message: string, options: { tone?: ToastTone; action?: ToastAction } = {}) => {
      const item: ToastItem = {
        id: nextToastId.current++,
        message,
        tone: options.tone ?? 'info',
        action: options.action,
      }
      setToasts((prev) => [...prev.slice(-2), item])
      const timer = window.setTimeout(() => dismissToast(item.id), 3400)
      timers.current.push(timer)
    },
    [dismissToast],
  )

  const applyFavorites = useCallback((next: ReadonlySet<string>) => {
    favoritesRef.current = next
    setFavorites(next)
  }, [])

  /**
   * 登录后把本机收藏逐条合并进账号：成功一条删一条；失败的部分留在本机等下次。
   * 用 in-flight 锁避免登录回跳刷新时重复合并。
   */
  const mergeGuestFavorites = useCallback(async (): Promise<void> => {
    if (mergedRef.current) return
    mergedRef.current = true
    const guest = readGuestFavorites()
    if (guest.size === 0) return
    const remaining = new Set<string>()
    let mergedCount = 0
    for (const slug of guest) {
      try {
        const response = await fetch('/api/favorites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug }),
        })
        if (response.ok) mergedCount += 1
        else remaining.add(slug)
      } catch {
        remaining.add(slug)
      }
    }
    writeGuestFavorites(remaining)
    if (mergedCount > 0) toast(tf('fav.mergeSuccess', { count: mergedCount }), { tone: 'success' })
    if (remaining.size > 0) toast(tf('fav.mergePartial', { count: remaining.size }), { tone: 'error' })
  }, [toast])

  /**
   * 登录后外观以账号值为准：写 Cookie + 立即应用。
   * 例外：账号还是默认值（system/#2563EB）而本机有自定义值时，把本机值采纳进账号，
   * 避免"刚登录就把自己调的颜色弄丢"（决定记录在 docs/reports/v2-m0-contract.md）。
   */
  const syncAccountAppearance = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/api/me/appearance', { cache: 'no-store' })
      if (!response.ok) return
      const data = (await response.json()) as { theme: ThemeChoice; accent: string }
      const guestAccent = readGuestAccent()
      const guestTheme = readGuestTheme()
      const accountAccent = normalizeAccent(data.accent) ?? DEFAULT_ACCENT
      const accountIsDefault = data.theme === 'system' && accountAccent === DEFAULT_ACCENT

      if (accountIsDefault && (guestAccent || (guestTheme && guestTheme !== 'system'))) {
        const adopted = {
          theme: guestTheme ?? 'system',
          accent: guestAccent ?? DEFAULT_ACCENT,
        }
        setAccentCookie(adopted.accent)
        setThemeChoice(adopted.theme)
        applyAccent(adopted.accent)
        try {
          await fetch('/api/me/appearance', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(adopted),
          })
        } catch {
          /* 采纳失败不影响本次生效，下次改外观会再写 */
        }
        return
      }

      setAccentCookie(accountAccent)
      setThemeChoice(data.theme)
      applyAccent(accountAccent)
    } catch {
      /* 网络异常时保持当前外观，不打扰用户 */
    }
  }, [])

  const refreshSession = useCallback((): Promise<void> => {
    // 正在刷新时复用同一个 Promise：调用方 await 完一定能看到最新 favorites/auth
    if (refreshPromiseRef.current) return refreshPromiseRef.current
    const task = (async () => {
      try {
        // 游客没有会话提示位时直接按未登录处理，避免首屏产生 401 网络日志
        if (!/(?:^|;\s*)nimbus_auth=1/.test(document.cookie)) {
          const wasLoggedIn = previousUserRef.current !== null
          previousUserRef.current = null
          mergedRef.current = false
          setUser(null)
          applyFavorites(readGuestFavorites())
          if (wasLoggedIn) restoreGuestAppearance()
          return
        }
        const meResponse = await fetch('/api/auth/me', { cache: 'no-store' })
        if (!meResponse.ok) {
          const wasLoggedIn = previousUserRef.current !== null
          previousUserRef.current = null
          mergedRef.current = false
          setUser(null)
          applyFavorites(readGuestFavorites())
          if (wasLoggedIn) restoreGuestAppearance()
          return
        }
        const me = (await meResponse.json()) as MeResponse
        const loggedInNow = previousUserRef.current === null
        previousUserRef.current = me.user
        setUser(me.user)

        if (loggedInNow) {
          await mergeGuestFavorites()
          await syncAccountAppearance()
        }

        const favResponse = await fetch('/api/me/favorites', { cache: 'no-store' })
        if (favResponse.ok) {
          const data = (await favResponse.json()) as FavoritesResponse
          applyFavorites(new Set(data.items.map((item) => item.slug)))
        } else {
          applyFavorites(new Set())
        }
      } catch {
        // 网络异常时保持"未登录"的保守状态；不弹 Toast 打扰首屏
      } finally {
        setAuthLoaded(true)
        setFavoritesLoaded(true)
      }
    })()
    refreshPromiseRef.current = task.finally(() => {
      refreshPromiseRef.current = null
    })
    return refreshPromiseRef.current
  }, [applyFavorites, mergeGuestFavorites, syncAccountAppearance])

  // 初始拉取 + 登录/退出后由页面派发的事件重新拉取
  useEffect(() => {
    void refreshSession()
    const onChange = () => {
      void refreshSession()
    }
    window.addEventListener('nimbus:session-changed', onChange)
    return () => window.removeEventListener('nimbus:session-changed', onChange)
  }, [refreshSession])

  // 没有显式选择主题时，实时跟随系统主题
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      const explicit = document.cookie.match(/(?:^|;\s*)theme=(light|dark)/)
      if (explicit) return
      const next = mq.matches ? 'dark' : 'light'
      document.documentElement.dataset.theme = next
      document.documentElement.style.colorScheme = next
      applyAccent(readAccent())
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // 站内点击指向 /projects/ 的链接时记录来源路径，供子项目的"返回作品集"智能返回
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return
      }
      const anchor = (event.target as Element | null)?.closest?.('a')
      if (!anchor) return
      const href = anchor.getAttribute('href')
      if (!href || !href.startsWith('/projects/')) return
      try {
        window.sessionStorage.setItem(NAV_FROM_KEY, `${window.location.pathname}${window.location.search}`)
      } catch {
        /* 隐私模式禁用 sessionStorage 时靠 document.referrer 兜底 */
      }
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  // 滚动显现：JS 就绪后才加 .reveal-ready（无 JS 时内容默认可见），只做一次
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (nodes.length === 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      nodes.forEach((node) => node.classList.add('is-visible'))
      return
    }
    document.documentElement.classList.add('reveal-ready')
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          entry.target.classList.add('is-visible')
          observer.unobserve(entry.target)
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.08 },
    )
    nodes.forEach((node) => observer.observe(node))
    // 兜底：任何情况下都不让内容永久隐藏
    const safety = window.setTimeout(() => nodes.forEach((node) => node.classList.add('is-visible')), 4000)
    return () => {
      observer.disconnect()
      window.clearTimeout(safety)
    }
  }, [pathname])

  useEffect(() => {
    const pending = timers.current
    return () => {
      pending.forEach((timer) => window.clearTimeout(timer))
    }
  }, [])

  const toggleFavorite = useCallback(
    async (slug: string, title: string) => {
      // 未登录：只在本机切换，不发任何 /api/favorites 请求
      if (!user) {
        const wasFav = favoritesRef.current.has(slug)
        const next = new Set(favoritesRef.current)
        if (wasFav) next.delete(slug)
        else next.add(slug)
        applyFavorites(next)
        writeGuestFavorites(next)
        toast(wasFav ? t('fav.guestRemovedToast') : t('fav.guestToast'), {
          tone: wasFav ? 'info' : 'success',
          action: wasFav
            ? undefined
            : {
                label: t('fav.guestAction'),
                onClick: () => {
                  router.push(`/login?next=${encodeURIComponent(pathname || '/works')}`)
                },
              },
        })
        return
      }
      // 收藏集合尚未加载完成时（如刚进入 /me）先补齐，再判断这次该是收藏还是取消
      if (!favoritesLoaded) {
        await refreshSession()
      }
      const wasFav = favoritesRef.current.has(slug)
      const next = new Set(favoritesRef.current)
      if (wasFav) next.delete(slug)
      else next.add(slug)
      applyFavorites(next)

      const revert = () => {
        const copy = new Set(favoritesRef.current)
        if (wasFav) copy.add(slug)
        else copy.delete(slug)
        applyFavorites(copy)
      }

      try {
        const response = wasFav
          ? await fetch(`/api/favorites/${slug}`, { method: 'DELETE' })
          : await fetch('/api/favorites', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slug }),
            })
        if (!response.ok) {
          let code: string | undefined
          try {
            const data = (await response.json()) as { error?: { code?: string } }
            code = data.error?.code
          } catch {
            /* 忽略非 JSON 错误体 */
          }
          revert()
          if (response.status === 401) {
            void refreshSession()
            toast(t('login.error.unauthorized'), { tone: 'error' })
          } else {
            toast(code ? errorMessage(code) : t('fav.failToast'), { tone: 'error' })
          }
          return
        }
        // /me 的收藏列表由 RSC 输出，成功后刷新让它同步
        if (pathname === '/me') router.refresh()
      } catch {
        revert()
        toast(t('fav.failToast'), { tone: 'error' })
      }
    },
    [user, favoritesLoaded, pathname, router, toast, refreshSession, applyFavorites],
  )

  const value = useMemo<AppContextValue>(
    () => ({ user, authLoaded, favorites, toggleFavorite, toast, refreshSession }),
    [user, authLoaded, favorites, toggleFavorite, toast, refreshSession],
  )

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`toast toast--${item.tone}`}>
            <span className="toast-icon">
              {item.tone === 'success' ? <IconCheck /> : <IconInfo />}
            </span>
            <span className="toast-msg">{item.message}</span>
            {item.action ? (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  item.action?.onClick()
                  dismissToast(item.id)
                }}
              >
                {item.action.label}
              </button>
            ) : null}
            <button
              type="button"
              className="toast-close"
              aria-label={t('common.closeToast')}
              onClick={() => dismissToast(item.id)}
            >
              <IconClose />
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  )
}
