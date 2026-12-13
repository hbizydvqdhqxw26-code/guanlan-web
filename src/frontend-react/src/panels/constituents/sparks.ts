// Go supplies the minute returns. Preserve empty slots across the lunch break.
import type {MinuteSparksWire} from '../../core/minuteSparksWire.ts'

import {type SeriesPoint} from '../../views/series.ts'
export const normDate=(v?:string|null)=>v?.replaceAll('-','').match(/^\d{8}/)?.[0]??null
import {hhmm, SLOTS, slotIndex} from '../../lib/minuteSeries.ts'

export {sparkHalf} from './sparkScale.ts'

/** 同组小图一次最多画多少只（与 Go MinuteSparkLimit 一致；更多的看表格） */
export const SPARK_LIMIT = 40

/** 同日叠加按源分钟落槽。缺分钟保留空值，避免点序错位或折线跨缺口。 */
function seriesByUnit(sparks: MinuteSparksWire | null, day: string | null, absolute: boolean) {
  const out = new Map<string, SeriesPoint[]>()
  if (!day) return out
  for (const item of sparks?.items ?? []) {
    const hasReference = item.pre_close != null && Number.isFinite(item.pre_close) && item.pre_close > 0
    if (normDate(item.date) !== day || hasReference === absolute) continue
    const points = SLOTS.map((_, x): SeriesPoint => ({x, y: null}))
    for (const point of item.points ?? []) {
      const pointDay = normDate(point.time)
      const index = slotIndex(hhmm(point.time))
      if (index == null || (pointDay && pointDay !== day)) continue
      const price = point.price
      if (price != null && Number.isFinite(price) && price > 0) {
        points[index].y = absolute ? price : Number.isFinite(point.pct) ? point.pct! : null
      }
    }
    if (points.some(p => p.y != null)) out.set(item.code.toLowerCase(), points)
  }
  return out
}

// 叠加图只允许同单位的涨幅。独立小图可另用原价轴。
export const overlaySeries = (sparks: MinuteSparksWire | null, day: string | null) => seriesByUnit(sparks, day, false)
export const priceSeries = (sparks: MinuteSparksWire | null, day: string | null) => seriesByUnit(sparks, day, true)
