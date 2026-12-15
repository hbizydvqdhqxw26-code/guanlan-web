// 分时类画法的纯计算（《看板信息架构》第四节⑫ 同组分时小图、走势区上下两张共用时间轴的小图）。
// 无 React、无 DOM——node --experimental-strip-types 可直接单测；组件在 ./MiniTrendGrid.tsx、./StackedSeries.tsx。
//
// 口径：
//  - 横轴是「连续竞价已走的分钟」0–240：上午 0–120，午休停在 120，下午 120–240。
//    钟点换横坐标只在这里做一次，各组件不各写一套午休处理；
//  - 未知点（null / 非有限数）断开折线，不连到 0 上冒充；
//  - 纵轴以 0 为中线对称：涨跌幅与资金累计的正负才是要看的东西，一组小图共用同一个区间，高低才能比。

import {spreadLabels1D} from '../lib/labelAvoidance.ts'
import {finite, type Num} from './scale.ts'

/** 一个交易日连续竞价的分钟数 */
export const SESSION_MINUTES = 240
const MORNING = 120

/** "HH:MM"（或带日期的 "YYYY-MM-DD HH:MM[:SS]"）→ 连续竞价已走分钟 0–240；认不出或在开盘前为 null。 */
export function sessionX(time: string | null | undefined): number | null {
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(String(time ?? '').trim())
  if (!m) return null
  const t = Number(m[1]) * 60 + Number(m[2]) + Number(m[3] ?? 0) / 60
  const open = 9 * 60 + 30
  const noon = 11 * 60 + 30
  const pm = 13 * 60
  const close = 15 * 60
  if (t < open) return null
  if (t <= noon) return t - open
  if (t <= pm) return MORNING
  if (t <= close) return MORNING + (t - pm)
  return SESSION_MINUTES
}

/** 下标序列（第 i 个点是连续竞价第 i 分钟，通达信分时即如此）→ 横坐标。 */
export function indexX(i: number): number {
  return Math.min(SESSION_MINUTES, Math.max(0, i))
}

export interface SeriesPoint {
  x: number
  y: number | null
}

/** 以 0 为中线的对称区间，覆盖所有已知值；最小半幅 minHalf（全是 0 或没数时也有个形状）。 */
export function symmetricDomain(values: Iterable<Num>, minHalf = 1): {lo: number; hi: number} {
  let m = 0
  for (const v of values) {
    const f = finite(v)
    if (f != null) m = Math.max(m, Math.abs(f))
  }
  const half = Math.max(minHalf, niceCeil(m))
  return {lo: -half, hi: half}
}

/** 按数据取区间（家数这类没有负数的量）：上下各留 8% 余量，非负序列下界不低于 0；没有数据或全相同时给一个最小跨度。 */
export function fitDomain(values: Iterable<Num>, minSpan = 1): {lo: number; hi: number} {
  let lo = Infinity
  let hi = -Infinity
  for (const v of values) {
    const f = finite(v)
    if (f == null) continue
    lo = Math.min(lo, f)
    hi = Math.max(hi, f)
  }
  if (!Number.isFinite(lo)) return {lo: 0, hi: minSpan}
  const pad = Math.max((hi - lo) * 0.08, minSpan / 2)
  const nextLo = lo >= 0 ? Math.max(0, lo - pad) : lo - pad
  return {lo: nextLo, hi: hi + pad}
}

/** 单只股票分时自适应纵轴（同花顺小图口径）：包住当日全部已知点与昨收 0% 基准线，
 *  上下各留 12% 边距并保底最小跨度，避免小幅波动被高涨幅股票压成一条直线。 */
export function autoSparkBounds(points: readonly SeriesPoint[], minSpan = 0.6): {lo: number; hi: number} {
  let lo = 0
  let hi = 0
  let has = false
  for (const p of points) {
    const v = finite(p.y)
    if (v == null) continue
    has = true
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (!has) return {lo: -minSpan / 2, hi: minSpan / 2}
  let span = hi - lo
  if (span < minSpan) {
    const extra = (minSpan - span) / 2
    lo -= extra
    hi += extra
    span = minSpan
  }
  const pad = span * 0.12
  return {lo: lo - pad, hi: hi + pad}
}

/** 仅连接跨越 null 缺口的桥接虚线段（SVG d）：不篡改真实实线断口，用于温和标示短暂采漏。 */
export function gapBridgePath(points: readonly SeriesPoint[], w: number, h: number, lo: number, hi: number, xMax = SESSION_MINUTES): string {
  if (!(hi > lo) || !(xMax > 0)) return ''
  let d = ''
  let lastValid: {px: number; py: number} | null = null
  let sawGap = false
  for (const p of points) {
    const y = finite(p.y)
    if (y == null) {
      if (lastValid) sawGap = true
      continue
    }
    const px = (Math.min(xMax, Math.max(0, p.x)) / xMax) * w
    const py = h - ((Math.min(hi, Math.max(lo, y)) - lo) / (hi - lo)) * h
    if (sawGap && lastValid) {
      d += `M${lastValid.px.toFixed(1)} ${lastValid.py.toFixed(1)}L${px.toFixed(1)} ${py.toFixed(1)}`
    }
    lastValid = {px, py}
    sawGap = false
  }
  return d
}

/** 找出两侧皆为未知点的孤立有效点（在 SVG 里单独画圆点，防止孤立 M 指令不可见）。 */
export function isolatedPoints(points: readonly SeriesPoint[], w: number, h: number, lo: number, hi: number, xMax = SESSION_MINUTES): {x: number; y: number}[] {
  if (!(hi > lo) || !(xMax > 0)) return []
  const out: {x: number; y: number}[] = []
  for (let i = 0; i < points.length; i++) {
    const y = finite(points[i].y)
    if (y == null) continue
    const prevOk = i > 0 && finite(points[i - 1].y) != null
    const nextOk = i + 1 < points.length && finite(points[i + 1].y) != null
    if (!prevOk && !nextOk) {
      const px = (Math.min(xMax, Math.max(0, points[i].x)) / xMax) * w
      const py = h - ((Math.min(hi, Math.max(lo, y)) - lo) / (hi - lo)) * h
      out.push({x: px, y: py})
    }
  }
  return out
}

/** 把半幅放大到一个好读的数（1、2、2.5、5 × 10^n），避免刻度落在 3.17 这种数上。 */
export function niceCeil(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 0
  const p = 10 ** Math.floor(Math.log10(v))
  for (const k of [1, 2, 2.5, 5, 10]) if (v <= k * p + 1e-12) return k * p
  return 10 * p
}

/** 折线路径（SVG d）：x 在 [0, xMax]、y 在 [lo, hi] 映射到 w×h；未知点断开。没有任何已知点返回空串。 */
export function linePath(points: readonly SeriesPoint[], w: number, h: number, lo: number, hi: number, xMax = SESSION_MINUTES): string {
  if (!(hi > lo) || !(xMax > 0)) return ''
  let d = ''
  let pen = false
  for (const p of points) {
    const y = finite(p.y)
    if (y == null) { pen = false; continue }
    const px = (Math.min(xMax, Math.max(0, p.x)) / xMax) * w
    const py = h - ((Math.min(hi, Math.max(lo, y)) - lo) / (hi - lo)) * h
    d += `${pen ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`
    pen = true
  }
  return d
}

/** 折线到基准线 baseY 的闭合面积路径（SVG d）：每段连续已知点独立闭合回 baseY，未知点处严格断开，绝不跨缺口连片。 */
export function areaPath(
  points: readonly SeriesPoint[],
  w: number,
  h: number,
  lo: number,
  hi: number,
  baseY: number,
  xMax = SESSION_MINUTES,
): string {
  if (!(hi > lo) || !(xMax > 0)) return ''
  let d = ''
  let seg = ''
  let firstX = 0
  let lastX = 0
  let hasSeg = false
  const flush = () => {
    if (!hasSeg) return
    d += `M${firstX.toFixed(1)} ${baseY.toFixed(1)}${seg}L${lastX.toFixed(1)} ${baseY.toFixed(1)}Z`
    seg = ''
    hasSeg = false
  }
  for (const p of points) {
    const y = finite(p.y)
    if (y == null) {
      flush()
      continue
    }
    const px = (Math.min(xMax, Math.max(0, p.x)) / xMax) * w
    const py = h - ((Math.min(hi, Math.max(lo, y)) - lo) / (hi - lo)) * h
    if (!hasSeg) {
      firstX = px
      hasSeg = true
    }
    lastX = px
    seg += `L${px.toFixed(1)} ${py.toFixed(1)}`
  }
  flush()
  return d
}

/** 0 在纵轴上的位置（像素，自上而下）。 */
export function zeroY(h: number, lo: number, hi: number): number {
  return hi > lo ? h - ((0 - lo) / (hi - lo)) * h : h / 2
}

/** 最后一个已知点。 */
export function lastKnown(points: readonly SeriesPoint[]): SeriesPoint | null {
  for (let i = points.length - 1; i >= 0; i--) if (finite(points[i].y) != null) return points[i]
  return null
}

/** 价格序列 → 对昨收的涨幅序列；昨收无效时整条未知（不拿第一笔价当昨收）。 */
export function pctSeries(prices: readonly Num[], preClose: Num): SeriesPoint[] {
  const pc = finite(preClose)
  return prices.map((p, i) => {
    const v = finite(p)
    return {x: indexX(i), y: pc != null && pc > 0 && v != null && v > 0 ? (v / pc - 1) * 100 : null}
  })
}

/** 末端标签避让：委托 lib/labelAvoidance.ts 的统一纯函数引擎（保持同序返回）。 */
export function spreadLabels(ys: readonly number[], h: number, gap = 13): number[] {
  return spreadLabels1D(ys, h, gap)
}

/** 把一条 5 分钟序列在每 step 格的末尾取差：第 k 段 = 该段末值 − 上一段末尾之前最近的已知值（第一段对 0 比）。
 *  该段末值未知为 null。 */
export function bucketDeltas(values: readonly Num[], step: number): (number | null)[] {
  const out: (number | null)[] = []
  if (!(step > 0)) return out
  let base = 0
  let lastKnownV: number | null = null
  for (let i = 0; i < values.length; i++) {
    const v = finite(values[i])
    if (v != null) lastKnownV = v
    const end = (i + 1) % step === 0 || i === values.length - 1
    if (!end) continue
    out.push(v == null ? null : v - base)
    if (lastKnownV != null) base = lastKnownV
  }
  return out
}

// Connect the last print in each bucket and draw high/low separately.
export function displaySeries(points: readonly SeriesPoint[], width: number, span = SESSION_MINUTES) {
  const step = width <= 800 ? 1 : Math.min(1, Math.max(1/60, 3 * span / width))
  const out: (SeriesPoint & {low?:number, high?:number})[] = []
  let bucket = -1, low = -1, high = -1, end = -1
  function flush() {
    if (end < 0) return
    out.push(low === high ? points[end] : {...points[end], low:points[low].y!, high:points[high].y!})
    end = -1
  }
  for (const [i, p] of points.entries()) {
    if (p.y == null) {
      flush()
      if (out.at(-1)?.y != null) out.push(p)
      continue
    }
    const next = Math.floor(p.x / step)
    if (next !== bucket || end < 0) {
      flush()
      bucket = next
      low = high = i
    }
    if (p.y < points[low].y!) low = i
    if (p.y > points[high].y!) high = i
    end = i
  }
  flush()
  return out
}
