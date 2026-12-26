'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { errorMessage, t, tf } from '@/i18n'
import { useApp } from './providers'
import { IconCheck, IconEyeOff, IconTrash } from './icons'

type Status = 'visible' | 'pending' | 'hidden'
type TabValue = 'all' | Status
type GuestbookItem = {
  id: number
  body: string
  author: string
  username: string
  userId: number
  status: Status
  createdAt: string
}
type GuestbookCounts = { all: number; visible: number; pending: number; hidden: number }
type GuestbookListResponse = {
  items?: GuestbookItem[]
  hasMore?: boolean
  nextBeforeId?: number | null
  counts?: Partial<GuestbookCounts>
}

const PAGE_LIMIT = 50
const SEARCH_DEBOUNCE_MS = 300
const EMPTY_COUNTS: GuestbookCounts = { all: 0, visible: 0, pending: 0, hidden: 0 }

const TABS: { value: TabValue; key: 'admin.gbTabAll' | 'admin.gbTabPending' | 'admin.gbTabVisible' | 'admin.gbTabHidden' }[] = [
  { value: 'all', key: 'admin.gbTabAll' },
  { value: 'pending', key: 'admin.gbTabPending' },
  { value: 'visible', key: 'admin.gbTabVisible' },
  { value: 'hidden', key: 'admin.gbTabHidden' },
]

const STATUS_KEY: Record<Status, 'admin.gbStatusVisible' | 'admin.gbStatusPending' | 'admin.gbStatusHidden'> = {
  visible: 'admin.gbStatusVisible',
  pending: 'admin.gbStatusPending',
  hidden: 'admin.gbStatusHidden',
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** counts 来自接口，缺失或异常时按 0 处理，保证 tab 始终显示数字。 */
function normalizeCounts(raw: Partial<GuestbookCounts> | undefined): GuestbookCounts {
  const count = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  return {
    all: count(raw?.all),
    visible: count(raw?.visible),
    pending: count(raw?.pending),
    hidden: count(raw?.hidden),
  }
}

function listUrl(status: TabValue, search: string, beforeId?: number): string {
  const params = new URLSearchParams({ status, limit: String(PAGE_LIMIT) })
  if (search) params.set('q', search)
  if (beforeId !== undefined) params.set('beforeId', String(beforeId))
  return `/api/admin/guestbook?${params.toString()}`
}

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const data = (await response.json()) as { error?: { code?: string } }
    return data.error?.code
  } catch {
    return undefined
  }
}

/** 管理员留言管理（/me，仅 role=admin 渲染）。所有用户内容一律按纯文本渲染。 */
export function AdminGuestbook() {
  const { toast } = useApp()
  const [tab, setTab] = useState<TabValue>('pending')
  const [items, setItems] = useState<GuestbookItem[]>([])
  const [counts, setCounts] = useState<GuestbookCounts>(EMPTY_COUNTS)
  const [hasMore, setHasMore] = useState(false)
  const [nextBeforeId, setNextBeforeId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [moreError, setMoreError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [confirmId, setConfirmId] = useState<number | null>(null)
  const [queryInput, setQueryInput] = useState('')
  const [q, setQ] = useState('')

  // 首屏请求序号：切 tab、换搜索词、重试或操作后刷新时递增，过期响应直接丢弃。
  const viewSeqRef = useRef(0)
  // 加载更多自己的请求序号，避免与首屏刷新交错时误改 loadingMore。
  const moreSeqRef = useRef(0)
  const moreInFlightRef = useRef(false)
  // 记录当前的 tab/q，供状态操作完成后（即使期间用户切过 tab）重拉当前第一页。
  const viewRef = useRef<{ tab: TabValue; q: string }>({ tab: 'pending', q: '' })

  const loadFirstPage = useCallback(async (status: TabValue, search: string) => {
    const viewSeq = viewSeqRef.current + 1
    viewSeqRef.current = viewSeq
    moreSeqRef.current += 1
    moreInFlightRef.current = false
    setLoading(true)
    setLoadingMore(false)
    setError('')
    setMoreError('')
    setConfirmId(null)
    setItems([])
    setHasMore(false)
    setNextBeforeId(null)
    try {
      const response = await fetch(listUrl(status, search), { cache: 'no-store' })
      if (!response.ok) {
        const code = await readErrorCode(response)
        if (viewSeqRef.current !== viewSeq) return
        setError(code ? errorMessage(code) : t('admin.gbLoadFailed'))
        return
      }
      const data = (await response.json()) as GuestbookListResponse
      if (viewSeqRef.current !== viewSeq) return
      setItems(Array.isArray(data.items) ? data.items : [])
      setCounts(normalizeCounts(data.counts))
      setHasMore(Boolean(data.hasMore))
      setNextBeforeId(typeof data.nextBeforeId === 'number' ? data.nextBeforeId : null)
    } catch {
      if (viewSeqRef.current === viewSeq) setError(t('admin.gbLoadFailed'))
    } finally {
      if (viewSeqRef.current === viewSeq) setLoading(false)
    }
  }, [])

  // 状态操作成功或失败重试后，按“此刻”的 tab/q 重拉第一页（不用闭包里的旧值）。
  const reloadFirstPage = useCallback(() => {
    const current = viewRef.current
    return loadFirstPage(current.tab, current.q)
  }, [loadFirstPage])

  // 同步记录已应用的搜索词，供 reloadFirstPage / 回车复用。
  const applyQuery = useCallback((next: string) => {
    viewRef.current = { ...viewRef.current, q: next }
    setQ(next)
  }, [])

  const changeTab = useCallback((next: TabValue) => {
    viewRef.current = { ...viewRef.current, tab: next }
    setTab(next)
  }, [])

  // 首次进入、切 tab、应用搜索词时从第一页重新加载。
  useEffect(() => {
    viewRef.current = { tab, q }
    void loadFirstPage(tab, q)
  }, [tab, q, loadFirstPage])

  // 输入搜索词后 300ms 自动提交；回车提交由表单 onSubmit 立即处理。
  useEffect(() => {
    const next = queryInput.trim()
    if (next === q) return
    const timer = window.setTimeout(() => applyQuery(next), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [queryInput, q, applyQuery])

  const handleSearchSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const next = queryInput.trim()
      if (next === viewRef.current.q) {
        void reloadFirstPage()
      } else {
        applyQuery(next)
      }
    },
    [applyQuery, queryInput, reloadFirstPage],
  )

  const clearSearch = useCallback(() => {
    setQueryInput('')
    applyQuery('')
  }, [applyQuery])

  const loadMore = useCallback(async () => {
    if (moreInFlightRef.current || loading || !hasMore || nextBeforeId === null) return
    const viewSeq = viewSeqRef.current
    const moreSeq = moreSeqRef.current + 1
    moreSeqRef.current = moreSeq
    moreInFlightRef.current = true
    setLoadingMore(true)
    setMoreError('')
    try {
      const response = await fetch(listUrl(tab, q, nextBeforeId), { cache: 'no-store' })
      if (!response.ok) {
        const code = await readErrorCode(response)
        if (viewSeqRef.current !== viewSeq) return
        setMoreError(code ? errorMessage(code) : t('admin.gbLoadMoreFailed'))
        return
      }
      const data = (await response.json()) as GuestbookListResponse
      if (viewSeqRef.current !== viewSeq) return
      const incoming = Array.isArray(data.items) ? data.items : []
      setItems((previous) => {
        const seen = new Set(previous.map((item) => item.id))
        const merged = [...previous]
        for (const item of incoming) {
          if (!seen.has(item.id)) {
            seen.add(item.id)
            merged.push(item)
          }
        }
        return merged
      })
      setCounts(normalizeCounts(data.counts))
      setHasMore(Boolean(data.hasMore))
      setNextBeforeId(typeof data.nextBeforeId === 'number' ? data.nextBeforeId : null)
    } catch {
      if (viewSeqRef.current === viewSeq) setMoreError(t('admin.gbLoadMoreFailed'))
    } finally {
      if (moreSeqRef.current === moreSeq) {
        moreInFlightRef.current = false
        if (viewSeqRef.current === viewSeq) setLoadingMore(false)
      }
    }
  }, [hasMore, loading, nextBeforeId, q, tab])

  const updateStatus = useCallback(
    async (item: GuestbookItem, status: Status) => {
      setBusyId(item.id)
      try {
        const response = await fetch(`/api/admin/guestbook/${item.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        })
        if (!response.ok) {
          const code = await readErrorCode(response)
          toast(code ? errorMessage(code) : t('admin.gbOpFailed'), { tone: 'error' })
          return
        }
        toast(status === 'visible' ? t('admin.gbApproved') : t('admin.gbHiddenDone'), { tone: 'success' })
        // PATCH 不返回 counts：重新拉当前 tab + q 的第一页，列表与计数一起校准。
        await reloadFirstPage()
      } catch {
        toast(t('admin.gbOpFailed'), { tone: 'error' })
      } finally {
        setBusyId(null)
      }
    },
    [reloadFirstPage, toast],
  )

  const removeItem = useCallback(
    async (item: GuestbookItem) => {
      setBusyId(item.id)
      try {
        const response = await fetch(`/api/admin/guestbook/${item.id}`, { method: 'DELETE' })
        if (!response.ok) {
          const code = await readErrorCode(response)
          toast(code ? errorMessage(code) : t('admin.gbOpFailed'), { tone: 'error' })
          return
        }
        setConfirmId(null)
        toast(t('admin.gbDeleted'), { tone: 'success' })
        // DELETE 不返回 counts：与状态操作同样重新拉当前第一页。
        await reloadFirstPage()
      } catch {
        toast(t('admin.gbOpFailed'), { tone: 'error' })
      } finally {
        setBusyId(null)
      }
    },
    [reloadFirstPage, toast],
  )

  const emptyTitle = q ? t('admin.gbNoMatch') : tab === 'pending' ? t('admin.gbNoPending') : t('admin.gbEmpty')

  return (
    <div className="admin-gb" aria-busy={loading || loadingMore}>
      <form className="admin-gb-search" role="search" onSubmit={handleSearchSubmit}>
        <input
          type="search"
          className="input admin-gb-search-input"
          value={queryInput}
          onChange={(event) => setQueryInput(event.target.value)}
          placeholder={t('admin.gbSearchPlaceholder')}
          aria-label={t('admin.gbSearchAria')}
          maxLength={40}
        />
        <button type="submit" className="btn btn-ghost admin-gb-search-btn">
          {t('admin.gbSearchSubmit')}
        </button>
        {queryInput ? (
          <button type="button" className="btn btn-ghost admin-gb-search-btn" onClick={clearSearch}>
            {t('admin.gbSearchClear')}
          </button>
        ) : null}
      </form>

      <div className="admin-gb-tabs" role="group" aria-label={t('admin.gbTitle')}>
        {TABS.map((item) => (
          <button key={item.value} type="button" aria-pressed={tab === item.value} onClick={() => changeTab(item.value)}>
            {tf('admin.gbTabCount', { label: t(item.key), count: counts[item.value] })}
          </button>
        ))}
      </div>

      {error ? (
        <div className="empty" role="alert">
          <p className="empty-title">{error}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reloadFirstPage()}>
            {t('common.retry')}
          </button>
        </div>
      ) : loading ? (
        <p className="muted" role="status">
          {t('common.loading')}
        </p>
      ) : items.length === 0 ? (
        <div className="empty admin-gb-empty">
          <p className="empty-title">{emptyTitle}</p>
        </div>
      ) : (
        <ul className="admin-gb-list" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-busy={loadingMore}>
          {items.map((item) => (
            <li key={item.id} className="admin-gb-item">
              <div className="admin-gb-meta">
                <strong>{item.author}</strong>
                <span>@{item.username}</span>
                <span>{formatTime(item.createdAt)}</span>
                <span className="admin-gb-status" data-status={item.status}>
                  {t(STATUS_KEY[item.status])}
                </span>
              </div>
              <p className="admin-gb-body">{item.body}</p>
              {confirmId === item.id ? (
                <div className="admin-gb-ops">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busyId === item.id}
                    onClick={() => void removeItem(item)}
                  >
                    {t('admin.gbConfirmYes')}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setConfirmId(null)}>
                    {t('admin.gbCancel')}
                  </button>
                </div>
              ) : (
                <div className="admin-gb-ops">
                  {item.status !== 'visible' ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busyId === item.id}
                      onClick={() => void updateStatus(item, 'visible')}
                    >
                      <IconCheck /> {t('admin.gbApprove')}
                    </button>
                  ) : null}
                  {item.status !== 'hidden' ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busyId === item.id}
                      onClick={() => void updateStatus(item, 'hidden')}
                    >
                      <IconEyeOff /> {t('admin.gbHide')}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-ghost" onClick={() => setConfirmId(item.id)}>
                    <IconTrash /> {t('admin.gbDelete')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {!loading && !error && (hasMore || moreError) ? (
        <div className="admin-gb-more">
          {moreError ? (
            <p className="admin-gb-more-error" role="alert">
              {moreError}
            </p>
          ) : null}
          {hasMore ? (
            <button
              type="button"
              className="btn btn-ghost admin-gb-load-more"
              disabled={loadingMore || nextBeforeId === null}
              onClick={() => void loadMore()}
            >
              {loadingMore ? t('admin.gbLoadingMore') : moreError ? t('common.retry') : t('admin.gbLoadMore')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
