'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t, tf } from '@/i18n'
import { useApp } from './providers'

type Props = {
  /** 内容清单里的全部 slug（服务端算好传入，顺序与卡片一致） */
  slugs: string[]
  children: ReactNode
}

/**
 * /works 的收藏筛选条。
 * 卡片本身是 RSC 输出的（保留首屏与服务端渲染），这里只按 `data-showcase-slug`
 * 控制 `hidden` 属性，不做重渲染；游客看本机收藏，登录用户看账号收藏（含已合并的）。
 */
export function WorksFavoritesFilter({ slugs, children }: Props) {
  const { favorites, authLoaded } = useApp()
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)

  const favoriteCount = slugs.filter((slug) => favorites.has(slug)).length
  const showEmpty = onlyFavorites && favoriteCount === 0

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const cards = Array.from(grid.querySelectorAll<HTMLElement>('[data-showcase-slug]'))
    let visible = 0
    for (const card of cards) {
      const slug = card.dataset.showcaseSlug ?? ''
      const hide = onlyFavorites && !favorites.has(slug)
      card.toggleAttribute('hidden', hide)
      if (!hide) visible += 1
    }
    grid.classList.toggle('is-filtering', onlyFavorites && visible > 0)
  }, [onlyFavorites, favorites])

  // 筛选切换时让网格重新播放一次淡入（去掉 class 再加，确保动画重新开始）
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    if (!onlyFavorites) {
      grid.classList.remove('is-filtering')
      return
    }
    const timer = window.setTimeout(() => grid.classList.add('is-filtering'), 20)
    return () => window.clearTimeout(timer)
  }, [onlyFavorites])

  return (
    <>
      <div className="works-toolbar">
        <div className="filter-bar" role="group" aria-label={t('works.filterLabel')}>
          <button type="button" aria-pressed={!onlyFavorites} onClick={() => setOnlyFavorites(false)}>
            {t('works.filterAll')}
          </button>
          <button type="button" aria-pressed={onlyFavorites} onClick={() => setOnlyFavorites(true)}>
            {onlyFavorites ? tf('works.filterFavoritesCount', { count: favoriteCount }) : t('works.filterFavorites')}
          </button>
        </div>
        {/* 页头已经有「共 N 件」，这里只在筛选时显示收藏数量，避免重复 */}
        <p className="works-filter-count" aria-live="polite">
          {onlyFavorites ? tf('works.count', { count: favoriteCount }) : ''}
          {!authLoaded ? t('common.loading') : ''}
        </p>
      </div>

      {showEmpty ? (
        <div className="works-filter-empty" role="status">
          <p className="empty-title">{t('works.filterEmptyTitle')}</p>
          <p>{t('works.filterEmptyDesc')}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOnlyFavorites(false)}>
            {t('works.filterEmptyCta')}
          </button>
        </div>
      ) : null}

      <div ref={gridRef}>{children}</div>
    </>
  )
}
