import { COVER_SIZES, showcaseSrcSet } from '@/lib/content'
import { t } from '@/i18n'
import type { ShowcaseCardItem } from '@/types/showcase'
import { FavoriteButton } from './favorite-button'
import { IconArrowUpRight } from './icons'

type Props = {
  item: ShowcaseCardItem
  /** 首屏第一张图不懒加载并提升 fetchpriority */
  priority?: boolean
  sizes?: string
  /** /me 收藏列表传 true，使收藏按钮一开始就显示为已收藏 */
  initialFavorited?: boolean
}

/**
 * 作品卡（RSC）：整卡在当前卡片/标签页内打开（不再新开窗口，见《方案》3.12），
 * 桌面上仍可 Ctrl/Cmd+点击、中键打开新标签页。收藏按钮为绝对定位的兄弟节点。
 * `data-showcase-slug` 供 /works 的收藏筛选按 slug 控制显隐；`data-reveal` 交给滚动显现。
 */
export function ShowcaseCard({ item, priority = false, sizes = COVER_SIZES, initialFavorited }: Props) {
  return (
    <article className="card" data-showcase-slug={item.slug} data-reveal>
      <a className="card-link" href={item.targetUrl}>
        <span className="cover">
          <picture>
            <source type="image/avif" srcSet={showcaseSrcSet(item.coverBase, 'avif')} sizes={sizes} />
            <source type="image/webp" srcSet={showcaseSrcSet(item.coverBase, 'webp')} sizes={sizes} />
            <img
              src={`${item.coverBase}-960.webp`}
              width={item.width}
              height={item.height}
              loading={priority ? 'eager' : 'lazy'}
              fetchPriority={priority ? 'high' : 'auto'}
              decoding="async"
              alt={`${item.title}：${item.summary}`}
              style={{ backgroundImage: `url("${item.blur}")`, backgroundSize: 'cover', backgroundPosition: 'center' }}
            />
          </picture>
        </span>
        <div className="card-body">
          <div className="card-head">
            <h3 className="card-title">{item.title}</h3>
            <IconArrowUpRight className="icon card-go" />
          </div>
          <span className="card-desc">{item.summary}</span>
          <span className="tags">
            {item.tags.map((tag) => (
              <span className="tag" key={tag}>
                {tag}
              </span>
            ))}
          </span>
          <span className="sr-only">{t('card.newWindowHint')}</span>
        </div>
      </a>
      <FavoriteButton slug={item.slug} title={item.title} initialFavorited={initialFavorited} />
    </article>
  )
}