'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { t } from '@/i18n'
import { useApp } from './providers'
import { ThemeToggle } from './theme-toggle'
import { IconChevronRight, IconClose, IconHome, IconMenu, IconUser } from './icons'

const NAV_ITEMS = [
  { href: '/works', key: 'nav.works' },
  { href: '/about', key: 'nav.about' },
  { href: '/contact', key: 'nav.contact' },
] as const

function Brand() {
  return (
    <Link className="brand" href="/">
      <span className="brand-mark" aria-hidden="true">
        N
      </span>
      {t('common.brand')}
    </Link>
  )
}

function HomeLink({ className }: { className?: string }) {
  return (
    <Link className={className ?? 'icon-btn'} href="/" aria-label={t('nav.home')} title={t('nav.home')}>
      <IconHome />
    </Link>
  )
}

function AvatarLink({ user, className }: { user: ReturnType<typeof useApp>['user']; className: string }) {
  const initial = (user?.displayName || user?.username || 'N').slice(0, 1).toUpperCase()
  return (
    <Link href={user ? '/me' : '/login?next=%2Fme'} className={className} aria-label={t('nav.account')}>
      <span className="avatar-guest">
        <IconUser />
      </span>
      <span className="avatar-initial" aria-hidden="true">
        {initial}
      </span>
    </Link>
  )
}

/**
 * 站点顶栏（客户端组件）：
 * - 桌面：右上悬浮胶囊，滚动 > 24px 加阴影，并关闭自身 blur 交给全宽顶部渐变模糊层；
 * - 移动：左上 Logo + 右上头像/菜单，滚动 > 24px 由 `.top-scrim` 渐变模糊层托住两侧信息；
 * - 同一时刻只有一个活跃的 backdrop-filter 图层（胶囊或 .top-scrim），首屏无模糊层；
 * - 抽屉：全屏、锁滚动、Esc / 关闭按钮、跳转后自动关闭。
 */
export function Topbar() {
  const { user } = useApp()
  const pathname = usePathname()
  const [scrolled, setScrolled] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const drawerCloseRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // 样张中的 .is-authed 规则复用：body 上标记登录态
  useEffect(() => {
    document.body.classList.toggle('is-authed', Boolean(user))
  }, [user])

  useEffect(() => {
    setDrawerOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!drawerOpen) return
    document.body.classList.add('drawer-open')
    // 打开后把焦点移入抽屉；Tab/Shift+Tab 在抽屉内循环，Esc 关闭后回到触发按钮。
    drawerCloseRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setDrawerOpen(false)
        return
      }
      if (event.key !== 'Tab' || !drawerRef.current) return
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null)
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.classList.remove('drawer-open')
      document.removeEventListener('keydown', onKey)
      menuButtonRef.current?.focus()
    }
  }, [drawerOpen])

  return (
    <>
      <div
        className={`top-scrim${scrolled ? ' is-scrolled' : ''}`}
        aria-hidden="true"
      />
      {/* 宽屏 / 横屏时左上角的品牌入口（与竖屏 .mbar 的 Logo 保持同一返回主页逻辑） */}
      <div className="tbar-brand">
        <Brand />
      </div>
      <div
        className={`capsule${scrolled ? ' is-scrolled' : ''}`}
        role="navigation"
        aria-label={t('nav.aria')}
      >
        <HomeLink />
        <nav className="capsule-nav">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="navlink"
              aria-current={pathname === item.href ? 'page' : undefined}
            >
              {t(item.key)}
            </Link>
          ))}
        </nav>
        <span className="capsule-sep" aria-hidden="true" />
        <ThemeToggle />
        <AvatarLink user={user} className="avatar" />
      </div>

      <div className="mbar">
        <Brand />
        <div className="mbar-right">
          <HomeLink />
          <AvatarLink user={user} className="avatar avatar--sm" />
          <button
            ref={menuButtonRef}
            type="button"
            className="icon-btn"
            aria-label={t('nav.openMenu')}
            aria-expanded={drawerOpen}
            aria-controls="drawer"
            onClick={() => setDrawerOpen(true)}
          >
            <IconMenu />
          </button>
        </div>
      </div>

      <div
        ref={drawerRef}
        className="drawer"
        id="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.menu')}
        hidden={!drawerOpen}
      >
        <div className="drawer-head">
          <Brand />
          <button
            ref={drawerCloseRef}
            type="button"
            className="icon-btn"
            aria-label={t('nav.closeMenu')}
            onClick={() => setDrawerOpen(false)}
          >
            <IconClose />
          </button>
        </div>
        <nav className="drawer-nav" aria-label={t('nav.mobile')}>
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={pathname === item.href ? 'page' : undefined}
            >
              {t(item.key)}
              <IconChevronRight />
            </Link>
          ))}
        </nav>
        <div className="drawer-foot">
          <div className="drawer-user">
            <AvatarLink user={user} className="avatar avatar--sm" />
            <span>{t('nav.myAccount')}</span>
          </div>
          <ThemeToggle />
        </div>
      </div>
    </>
  )
}
