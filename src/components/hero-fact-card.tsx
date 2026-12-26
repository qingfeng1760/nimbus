'use client'

import { useEffect, useState } from 'react'

export type HeroFact = {
  /** 小标题，如“技术栈” */
  kicker: string
  /** 大字：一个短词，或一个纯数字 */
  value: string
  /** 一行解释 */
  caption: string
}

const STORAGE_KEY = 'nimbus:hero-fact'

/**
 * 首屏插画左上角的“本站事实卡”（装饰图形，父级 aria-hidden）。
 *
 * 首页是构建期预渲染的静态页，服务端 Math.random() 会被冻在构建产物里，
 * 所以随机只能发生在客户端：首帧与 SSR 一致（取第 0 条，不会 hydration mismatch），
 * 挂载后再抽一次——避开上一次抽到的那条，保证每次刷新不是同一张——
 * 抽到别的条目时淡入替换。卡片高度固定，不产生 CLS。
 */
export function HeroFactCard({ facts }: { facts: HeroFact[] }) {
  const [index, setIndex] = useState(0)
  const count = facts.length

  useEffect(() => {
    if (count < 2) return
    let last = -1
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY)
      if (raw !== null) last = Number(raw)
    } catch {
      // 隐私模式下 sessionStorage 可能被禁用：退化成纯随机，不影响渲染
    }
    const pool = Array.from({ length: count }, (_, i) => i).filter((i) => i !== last)
    const next = pool[Math.floor(Math.random() * pool.length)] ?? 0
    try {
      window.sessionStorage.setItem(STORAGE_KEY, String(next))
    } catch {
      // 同上，写不进去就只影响“下次不重复”
    }
    if (next !== 0) setIndex(next)
  }, [count])

  const fact = facts[index]
  if (!fact) return null

  const isNumber = /^\d+$/.test(fact.value)

  return (
    <div className={index === 0 ? 'hv-card hv-card--fact' : 'hv-card hv-card--fact is-swapped'}>
      <div className="hv-fact-body" key={index}>
        <p className="hv-kicker">{fact.kicker}</p>
        <p className={isNumber ? 'hv-fact' : 'hv-fact is-word'}>
          <strong>{fact.value}</strong>
        </p>
        <p className="hv-caption">{fact.caption}</p>
      </div>
    </div>
  )
}
