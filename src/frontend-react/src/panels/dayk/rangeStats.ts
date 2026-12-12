// 日K 区间统计的纯计算（R-WB-060 / 卡 WB-PORT-11）：不 import React/DOM/取数，
// `node --experimental-strip-types` 可直接跑单测（rangeStats.test.mjs）。
//
// 口径（卡面逐项；用户 2026-11-08 的同花顺参照：起始 17.06 → 终止 17.72 → +3.87%）：
// - 起始价/终止价 = 区间首根收盘 / 末根收盘；涨跌幅 = 终止/起始 − 1，振幅 = (最高−最低)/起始。
//   三者共用首根收盘，所以能对上；不用开盘价——截图那组数只有收盘口径自洽（卡面允许自定，回执说明）。
// - 最高/最低 = 区间 max(high) / min(low)。
// - 均价 = Σamount ÷ (Σvolume×100)：volume 单位是手（projection 已按 WB-049 换算），乘 100 得股。
// - 总和类（总手/金额/换手）任一根缺字段就整项 null：不跳过缺失再假装总和，也不拿收盘均值冒充均价。
// - 阳线/阴线/平线按 close 与 open 比；上涨/下跌/平盘按 pct 正负零；pct 为 null 的根单独计「未判定」，
//   不并进平盘（未知 ≠ 真实平）。
// - 最大上涨 / 最大回撤在收盘序列上（**自定口径**，卡面授权）：
//   最大上涨 = max_t(close_t / min(close_0..t) − 1)；最大回撤 = min_t(close_t / max(close_0..t) − 1)。
// - 大盘对比：与上证指数按 day 取交集（停牌会缺根，不按数组下标对），首末共同交易日收盘的涨跌幅；
//   不足两根为 null。偏离值 = 个股涨跌幅 − 大盘涨跌幅。
//   周/月周期由调用方传 keyOf（period.alignKey：周=该周周一、月=YYYY-MM）对齐（WB-PORT-12）。
// - 行业对比 / 异动次数 / 涨停跌停次数 / 平均成本 / 资金数据 / 区间排行：数据源未定，后续补。
//   本模块**不产出**这些字段（不编数）；弹窗保留行位，值写「数据源未定」。

import {barCategory} from './period.ts'

/** 统计只依赖这些字段；DayKBar 结构上满足它。不 import 投影，保持纯模块。 */
export interface RangeBar {
  day: string
  time?: string
  open: number
  close: number
  high: number
  low: number
  volume: number | null
  amount: number | null
  pct: number | null
  turnover: number | null
}

/** 大盘（上证指数）同期对比：只算个股区间内、指数也有数据的日子（按 day 交集）。 */
export interface IndexCompare {
  /** 实际参与对齐的首末交易日 */
  from: string
  to: string
  /** 共同交易日的根数（可能少于个股区间根数） */
  count: number
  /** 首末共同交易日收盘的涨跌幅（%） */
  changePct: number
}

export interface RangeStats {
  firstDay: string
  lastDay: string
  /** 周期个数 = 区间 K 根数 */
  count: number
  /** 起始价 = 首根收盘 */
  startClose: number
  /** 终止价 = 末根收盘 */
  endClose: number
  /** (终止/起始 − 1) × 100；起始价非正为 null */
  changePct: number | null
  high: number
  low: number
  /** (最高−最低)/起始 × 100 */
  amplitudePct: number | null
  /** Σamount ÷ (Σvolume×100)；量或额缺任一根为 null */
  avgPrice: number | null
  totalVolume: number | null
  totalAmount: number | null
  avgVolume: number | null
  avgAmount: number | null
  turnoverSum: number | null
  /** 阳线 / 阴线 / 平线（按 close vs open） */
  upBars: number
  downBars: number
  flatBars: number
  /** 上涨 / 下跌 / 平盘天数（按 pct 正负零）；pct 为 null 的根计入 unknownDays，不算平盘 */
  upDays: number
  downDays: number
  flatDays: number
  unknownDays: number
  maxRisePct: number
  maxDrawdownPct: number
  index: IndexCompare | null
  deviationPct: number | null
}

const clampPct = (v: number, fallback: number) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : fallback)

/** 选区百分比 → 区间下标（闭区间，含首末两根），按整份 n 根换算。
 *  与 WB-PORT-09 的 dataZoom 口径一致：一根 = 100/n 个百分点；start/end 是框选经
 *  brushToZoom 复合回整份后的百分比（不是当前窗口内的比例）。
 *  - 整段（0–100）= 全部根；极窄的选择至少保留 1 根；两端夹进 [0, n−1]；
 *  - n < 1 返回 null。 */
export function rangeIndex(n: number, start: number, end: number): {first: number; last: number} | null {
  if (!Number.isFinite(n) || n < 1) return null
  const s = clampPct(start, 0)
  const e = clampPct(end, 100)
  const lo = Math.min(s, e)
  const hi = Math.max(s, e)
  const first = Math.min(n - 1, Math.max(0, Math.floor((lo / 100) * n)))
  const last = Math.min(n - 1, Math.max(0, Math.ceil((hi / 100) * n) - 1))
  return {first, last: Math.max(first, last)}
}

/** 按选区百分比取区间内的 K 根（与 rangeIndex 同一口径）。 */
export function rangeBars<T extends RangeBar>(bars: T[], start: number, end: number): T[] {
  const idx = rangeIndex(bars.length, start, end)
  return idx ? bars.slice(idx.first, idx.last + 1) : []
}

/** 全有或全无的求和：任一项 null / 非有限数就整项 null（真实 0 照常计入）。 */
function sumOrNull(values: (number | null)[]): number | null {
  let sum = 0
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) return null
    sum += v
  }
  return sum
}

/** 同期大盘对比：按对齐键取交集（日线按 day；周/月由调用方传 period.alignKey，
 *  不同源标周K的习惯可能不同，按周键对齐才不会错位），首末共同收盘算涨跌幅；不足两根为 null。 */
export function indexCompare(
  bars: RangeBar[],
  indexBars: RangeBar[] | null | undefined,
  keyOf: (b: RangeBar) => string = b => b.day,
  requireMatchingEnds = false,
): IndexCompare | null {
  if (!indexBars?.length) return null
  const byDay = new Map<string, RangeBar>()
  for (const b of indexBars) byDay.set(keyOf(b), b)
  if (requireMatchingEnds && (!bars.length || !byDay.has(keyOf(bars[0])) || !byDay.has(keyOf(bars[bars.length - 1])))) return null
  const hits: RangeBar[] = []
  for (const b of bars) {
    const x = byDay.get(keyOf(b))
    if (x) hits.push(x)
  }
  if (hits.length < 2) return null
  const from = hits[0]
  const to = hits[hits.length - 1]
  if (!(from.close > 0)) return null
  return {from: barCategory(from), to: barCategory(to), count: hits.length, changePct: (to.close / from.close - 1) * 100}
}

/** 区间统计主入口：bars 必须是区间内的 K 根（升序）；为空返回 null。
 *  keyOf 只影响大盘对比的周期对齐（区间统计跟着当前周期走，WB-PORT-12）。 */
export function computeRangeStats(
  bars: RangeBar[],
  indexBars?: RangeBar[] | null,
  keyOf: (b: RangeBar) => string = b => b.day,
  requireMatchingEnds = false,
): RangeStats | null {
  if (!bars.length) return null
  const first = bars[0]
  const last = bars[bars.length - 1]
  const startClose = first.close
  const endClose = last.close
  const changePct = startClose > 0 ? (endClose / startClose - 1) * 100 : null

  let high = -Infinity
  let low = Infinity
  let upBars = 0
  let downBars = 0
  let flatBars = 0
  let upDays = 0
  let downDays = 0
  let flatDays = 0
  let unknownDays = 0
  // 最大上涨 / 最大回撤（收盘序列，自定口径）：一路维护历史最低/最高收盘
  let minSoFar = Infinity
  let maxSoFar = -Infinity
  let maxRisePct = 0
  let maxDrawdownPct = 0
  for (const b of bars) {
    if (b.high > high) high = b.high
    if (b.low < low) low = b.low
    if (b.close > b.open) upBars++
    else if (b.close < b.open) downBars++
    else flatBars++
    if (b.pct == null || !Number.isFinite(b.pct)) unknownDays++
    else if (b.pct > 0) upDays++
    else if (b.pct < 0) downDays++
    else flatDays++
    const c = b.close
    if (c < minSoFar) minSoFar = c
    if (c > maxSoFar) maxSoFar = c
    if (minSoFar > 0) maxRisePct = Math.max(maxRisePct, (c / minSoFar - 1) * 100)
    if (maxSoFar > 0) maxDrawdownPct = Math.min(maxDrawdownPct, (c / maxSoFar - 1) * 100)
  }
  const amplitudePct = startClose > 0 ? ((high - low) / startClose) * 100 : null

  const totalVolume = sumOrNull(bars.map(b => b.volume))
  const totalAmount = sumOrNull(bars.map(b => b.amount))
  const avgPrice = totalVolume != null && totalAmount != null && totalVolume > 0
    ? totalAmount / (totalVolume * 100)
    : null
  const avgVolume = totalVolume == null ? null : totalVolume / bars.length
  const avgAmount = totalAmount == null ? null : totalAmount / bars.length
  const turnoverSum = sumOrNull(bars.map(b => b.turnover))

  const index = indexCompare(bars, indexBars, keyOf, requireMatchingEnds)
  const deviationPct = changePct != null && index ? changePct - index.changePct : null

  return {
    firstDay: barCategory(first),
    lastDay: barCategory(last),
    count: bars.length,
    startClose,
    endClose,
    changePct,
    high,
    low,
    amplitudePct,
    avgPrice,
    totalVolume,
    totalAmount,
    avgVolume,
    avgAmount,
    turnoverSum,
    upBars,
    downBars,
    flatBars,
    upDays,
    downDays,
    flatDays,
    unknownDays,
    maxRisePct,
    maxDrawdownPct,
    index,
    deviationPct,
  }
}
