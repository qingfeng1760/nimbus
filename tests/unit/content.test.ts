import { describe, expect, it } from 'vitest'
import { getAllShowcases, getFeaturedShowcases, getShowcaseBySlug, isKnownSlug } from '@/lib/content'

describe('作品内容', () => {
  it('全部作品 8 件、按 order 升序', () => {
    const items = getAllShowcases()
    expect(items).toHaveLength(8)
    const orders = items.map((item) => item.order)
    expect(orders).toEqual([...orders].sort((a, b) => a - b))
    expect(new Set(items.map((item) => item.slug)).size).toBe(items.length)
  })
  it('精选 6 件且都在作品清单中', () => {
    const featured = getFeaturedShowcases()
    expect(featured).toHaveLength(6)
    expect(featured.every((item) => item.featured === true)).toBe(true)
    expect(featured.every((item) => isKnownSlug(item.slug))).toBe(true)
  })
  it('正确合并 manifest：宽高 1200×750、blur 为 data URI、多档 srcset', () => {
    const item = getShowcaseBySlug('aurora-ui')
    expect(item).toBeDefined()
    expect(item?.width).toBe(1200)
    expect(item?.height).toBe(750)
    expect(item?.blur.startsWith('data:image/')).toBe(true)
    expect(item?.coverBase).toBe('/showcase/aurora-ui/cover')
    expect(item?.tags.length).toBeLessThanOrEqual(4)
  })
  it('未知 slug 返回 undefined', () => {
    expect(getShowcaseBySlug('does-not-exist')).toBeUndefined()
    expect(isKnownSlug('does-not-exist')).toBe(false)
  })
})
