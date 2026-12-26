'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { t, tf } from '@/i18n'
import { useApp } from './providers'
import { IconHeart } from './icons'

/** 作品卡右上角收藏按钮（与卡片链接是并列兄弟节点，不嵌套，避免误触外链）。 */
export function FavoriteButton({
  slug,
  title,
  initialFavorited,
}: {
  slug: string
  title: string
  /** /me 列表已知处于收藏状态：在客户端收藏集合加载前也直接显示为已收藏 */
  initialFavorited?: boolean
}) {
  const { favorites, toggleFavorite } = useApp()
  const isFavorited = initialFavorited ?? favorites.has(slug)
  const [popping, setPopping] = useState(false)
  const popTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (popTimer.current !== null) window.clearTimeout(popTimer.current)
    }
  }, [])

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()
      // 收藏（而非取消）时给一次短促回弹，≤320ms，reduced-motion 下由 CSS 全局规则压到瞬时
      if (!isFavorited) {
        setPopping(true)
        if (popTimer.current !== null) window.clearTimeout(popTimer.current)
        popTimer.current = window.setTimeout(() => setPopping(false), 340)
      }
      void toggleFavorite(slug, title)
    },
    [isFavorited, slug, title, toggleFavorite],
  )

  return (
    <button
      type="button"
      className={`fav${popping ? ' is-pop' : ''}`}
      aria-pressed={isFavorited}
      aria-label={tf(isFavorited ? 'card.favoriteRemove' : 'card.favoriteAdd', { title })}
      onClick={handleClick}
    >
      <IconHeart />
    </button>
  )
}