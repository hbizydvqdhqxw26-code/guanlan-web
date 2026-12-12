// 大盘温度的「量与价」读法（《看板信息架构》盘中中部左）：量能预估、量能比曲线、指数与中位数背离。
// 纯计算，node --experimental-strip-types 可直接单测；数据来自大盘分时（AmountIn / IndexIn）与 core/intradayPulse。

import {sessionX, type SeriesPoint} from '../../views/series.ts'
import {finite} from '../../views/scale.ts'

export interface AmountLike {
  todayIncomplete?: string | null
  today: readonly {t: string; cum: number | null}[]
  prev: readonly {t: string; cum: number | null}[]
  todayTotal: number | null
  prevTotal: number | null
  prevAtNow: number | null
  todayDate: string | null
  prevDate: string | null
}

/** 量能预估：今天累计 ÷ 昨日同刻累计 × 昨日全天。今天的分时还没到（最新一日就是昨天）或昨日同刻为 0 时不估。 */
export function amountProjection(a: AmountLike | null | undefined): {projected: number; ratio: number; prevTotal: number} | null {
  if (!a || a.todayIncomplete || a.todayDate == null || a.todayDate === a.prevDate) return null
  const today = finite(a.todayTotal)
  const prevAt = finite(a.prevAtNow)
  const prevTotal = finite(a.prevTotal)
  if (today == null || prevAt == null || prevTotal == null || prevAt <= 0 || prevTotal <= 0) return null
  const ratio = today / prevAt
  return {projected: prevTotal * ratio, ratio, prevTotal}
}

/** 开盘头几分钟累计额太小，比值动辄 ±50%，会把整条线压扁：这几分钟不画 */
export const VOLUME_SKIP_MINUTES = 5

/** 量能比曲线：每分钟「今天累计 ÷ 昨日同分钟累计 − 1」（百分数），零线以上是放量。 */
export function volumeRatioSeries(a: AmountLike | null | undefined, skip = VOLUME_SKIP_MINUTES): SeriesPoint[] {
  if (!a || a.todayDate == null || a.todayDate === a.prevDate) return []
  const prev = new Map(a.prev.map(p => [p.t, finite(p.cum)]))
  return a.today.flatMap(p => {
    const x = sessionX(p.t)
    if (x == null || x < skip) return []
    const t = finite(p.cum)
    const y = prev.get(p.t)
    return [{x, y: t != null && y != null && y > 0 ? (t / y - 1) * 100 : null}]
  })
}

/** 指数分时 → 对昨收的涨幅曲线。 */
export function indexPctSeries(points: readonly {t: string; price: number | null}[], preClose: number | null): SeriesPoint[] {
  const pc = finite(preClose)
  return points.flatMap(p => {
    const x = sessionX(p.t)
    const v = finite(p.price)
    return x == null ? [] : [{x, y: pc != null && pc > 0 && v != null && v > 0 ? (v / pc - 1) * 100 : null}]
  })
}

/** 量与价的读法：指数与中位数背离、量价背离。只在两边都有数时判断。 */
export function pulseReading(indexPct: number | null, median: number | null, volRatio: number | null): string[] {
  const out: string[] = []
  if (indexPct != null && median != null) {
    const gap = indexPct - median
    if (gap >= 1) out.push(`指数强于多数股票 ${gap.toFixed(1)} 个点（权重在拉指数）`)
    else if (gap <= -1) out.push(`多数股票强于指数 ${(-gap).toFixed(1)} 个点`)
  }
  if (volRatio != null && indexPct != null) {
    if (volRatio >= 10 && indexPct < 0) out.push('放量下跌')
    else if (volRatio <= -10 && indexPct > 0) out.push('缩量上涨')
    else if (volRatio >= 10) out.push(`比昨日同刻放量 ${volRatio.toFixed(0)}%`)
    else if (volRatio <= -10) out.push(`比昨日同刻缩量 ${(-volRatio).toFixed(0)}%`)
  }
  return out
}

export const lastY = (s: readonly SeriesPoint[]): number | null => {
  for (let i = s.length - 1; i >= 0; i--) if (s[i].y != null) return s[i].y
  return null
}

/** 按分钟槽位的量能比（百分数）：今天累计 ÷ 昨日同槽累计 − 1；开盘头 skip 个槽位不画，昨日为 0 或未知是 null。 */
export function ratioSlots(today: readonly (number | null)[], prev: readonly (number | null)[], skip = VOLUME_SKIP_MINUTES): (number | null)[] {
  return today.map((t, i) => {
    const p = prev[i]
    return i < skip || t == null || p == null || !(p > 0) ? null : (t / p - 1) * 100
  })
}

/** 5 分钟留存的涨跌中位数 → 分钟槽位（其余槽位 null，画线时连起来）。 */
export function medianSlots(rows: readonly {time: string; median: number | null}[] | null | undefined, slotOf: (t: string) => number | undefined, n: number): (number | null)[] {
  const out: (number | null)[] = Array.from({length: n}, () => null)
  for (const r of rows ?? []) {
    const i = slotOf(r.time)
    const v = finite(r.median)
    if (i != null && v != null) out[i] = v
  }
  return out
}
