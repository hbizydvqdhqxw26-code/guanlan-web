// Go supplies the minute returns. Preserve empty slots across the lunch break.
import type {MinuteSparksWire} from '../../core/minuteSparksWire.ts'

import {type SeriesPoint} from '../../views/series.ts'
export const normDate=(v?:string|null)=>v?.replaceAll('-','').match(/^\d{8}/)?.[0]??null
import {hhmm, SLOTS, slotIndex} from '../../lib/minuteSeries.ts'

export {sparkHalf} from './sparkScale.ts'

/** 同组小图一次最多画多少只（与 Go MinuteSparkLimit 一致；更多的看表格） */
export const SPARK_LIMIT = 40

export interface SparkMember {
  code: string
  preClose: number | null
  changePct: number | null
}

/** 同日叠加按源分钟落槽。缺分钟保留空值，避免点序错位或折线跨缺口。 */
export function overlaySeries(sparks: MinuteSparksWire | null, day: string | null): Map<string, SeriesPoint[]> {
  const out = new Map<string, SeriesPoint[]>()
  if (!day) return out
  for (const item of sparks?.items ?? []) {
    if (normDate(item.date) !== day || !Number.isFinite(item.pre_close) || item.pre_close <= 0) continue
    const points = SLOTS.map((_, x): SeriesPoint => ({x, y: null}))
    for (const point of item.points ?? []) {
      const pointDay = normDate(point.time)
      const index = slotIndex(hhmm(point.time))
      if (index == null || (pointDay && pointDay !== day)) continue
      const price = point.price
      points[index].y = price != null && Number.isFinite(price) && price > 0 ? point.pct??null : null
    }
    if (points.some(p => p.y != null)) out.set(item.code.toLowerCase(), points)
  }
  return out
}

/** 小图和叠加图使用相同的分钟涨幅与时间轴。 */
export function sparkSeries(sparks: MinuteSparksWire | null, _members: readonly SparkMember[]): Map<string, SeriesPoint[]> {
  return overlaySeries(sparks,normDate(sparks?.trade_date))
}
