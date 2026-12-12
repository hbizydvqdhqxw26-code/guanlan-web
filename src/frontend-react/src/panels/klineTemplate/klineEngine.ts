// K 线多周期计算、重采样、盘中实时合并与周期口径守卫（纯 TypeScript，零 React/DOM/网络依赖）：
//   职责边界严格三层分离：
//     1. 取数层（projection.ts / 未来 ReadSuperchartHistory + 实时盘口流）只负责 I/O；
//     2. 计算层（4 组原式已收口至 Go backend/screener；本文件 + indicators.ts 负责预热窗、
//        日→周/月同源重采样、盘中末根增量合并、以及非日线周期口径守卫）；
//     3. 渲染层（KlineChartCanvas.tsx）零算法计算，只负责把已算好的 bars/std/rows 画出。

import {ampOf} from '../dayk/amp.ts'
import {isBoardCode, isDomesticEtf, isDomesticIndex, isMinutePeriod, type AdjustResult, type Period} from '../dayk/period.ts'
import {roundPrice} from '../dayk/round.ts'
import {emptySourceIndicatorRow, type SourceIndicatorBar, type SourceIndicatorRow} from '../../core/sourceIndicatorTypes.ts'

export type BarOrigin = 'native' | 'resampled' | 'live-merged' | 'synthetic'

export const KLINE_WARMUP_BARS = 250

export function klineBarOrigin(source: string, klt: Period, mock: boolean): BarOrigin {
  if (source === 'mock' || (source.startsWith('sample-') && source.endsWith('-simulated'))) return 'synthetic'
  return mock && (klt === '102' || klt === '103') ? 'resampled' : 'native'
}

export function klineHistoryLimit(klt: Period, displayCount: number): number {
  if (klt === '101') return Math.max(displayCount + KLINE_WARMUP_BARS, 1000)
  if (klt === '102' || klt === '103') return displayCount + KLINE_WARMUP_BARS
  return displayCount
}

export interface EngineBar extends SourceIndicatorBar {
  day: string
  time?: string
  pct: number | null
  amp: number | null
  /** 周/月聚合后保留实际包含的交易日数（日线为 1），用于区分累计换手与日均换手 */
  tradingDays?: number
  /** 周/月聚合时的日均换手率（累计换手 ÷ 交易日数） */
  avgDailyTurnover?: number | null
}

/** 盘中实时行情增量更新输入（来自实时快照/tick，用于无闪烁更新当日/当周/当月最后一根未收盘 K 线）。 */
export interface RealtimeQuoteTick {
  day: string
  open: number
  high: number
  low: number
  close: number
  /** 当日累计成交量（手） */
  volume: number | null
  /** 当日累计成交额（元） */
  amount: number | null
  /** 当日累计换手率（%） */
  turnover: number | null
}

/** 非日线周期对「4 组原式（日线口径）」的适用域守卫。 */
export type OriginalPriceBasis = 'qfq' | 'provider-qfq' | 'display-only' | 'index' | 'board' | 'etf'

export function originalPriceBasisOf(adjust: AdjustResult, code: string, needsVerifiedQfq = false, source = '', originalQfq = false, providerQfq = false): OriginalPriceBasis {
  if (isDomesticIndex(code)) return 'index'
  if (isBoardCode(code)) return 'board'
  if (isDomesticEtf(code)) return 'etf'
  if (!needsVerifiedQfq) return 'qfq'
  if (adjust !== 'qfq') return 'display-only'
  if (providerQfq) return 'provider-qfq'
  return source === 'eastmoney' || originalQfq ? 'qfq' : 'display-only'
}

function usesStudyQfq(priceBasis: OriginalPriceBasis): priceBasis is 'qfq' | 'provider-qfq' {
  return priceBasis === 'qfq' || priceBasis === 'provider-qfq'
}

function isIndexOrBoardBasis(priceBasis: OriginalPriceBasis): boolean {
  return priceBasis === 'index' || priceBasis === 'board'
}

export interface SourcePeriodGuard {
  klt: Period
  isDaily: boolean
  priceBasis: OriginalPriceBasis
  /** 捕捞四档换手叠柱（1.8/2.1/3.8/6.1% 为日换手标定，周/月累计换手会虚高误报，分钟会恒为 0） */
  fishTierValid: boolean
  /** WMA5 线性加权堆量（分母 MA250A 与 200 日 AMO 新高均按 250 个交易日标定） */
  wma5HeapValid: boolean
  /** 简明口径说明（日线为 null；非日线且挂载了原式指标时呈现） */
  note: string | null
}

export function sourcePeriodGuardOf(klt: Period, synthetic = false, priceBasis: OriginalPriceBasis = 'qfq'): SourcePeriodGuard {
  if (synthetic) {
    return {
      klt, isDaily: klt === '101', priceBasis,
      fishTierValid: false, wma5HeapValid: false,
      note: '模拟行情用于演示周期和交互，日线原式的换手分档与堆量不产生信号',
    }
  }
  if (klt === '101') {
    const note = priceBasis === 'index' ? '指数显示行情、基础指标、顶底信号与堆量。横盘Z、成交成本偏离及换手分档不适用。'
      : priceBasis === 'board' ? '板块显示行情、基础指标、顶底信号与堆量。横盘Z、成交成本偏离及换手分档不适用。'
      : priceBasis === 'etf' ? 'ETF显示行情、基础指标与堆量。个股专用信号不适用。'
      : priceBasis === 'provider-qfq' ? '原式指标使用经核验区间内的前复权价格。其价格可能与历史对照归档不同。'
      : priceBasis === 'display-only' ? '顶底、横盘 Z 和捕捞需要经核验的实际前复权。'
      : null
    return {
      klt,
      isDaily: true,
      priceBasis,
      fishTierValid: usesStudyQfq(priceBasis),
      wma5HeapValid: true,
      note,
    }
  }
  const label = klt === '102' ? '周线' : klt === '103' ? '月线' : isMinutePeriod(klt) ? `${klt}分钟线` : '非日线'
  const note = isIndexOrBoardBasis(priceBasis) || priceBasis === 'etf'
    ? `${label}使用该周期的行情与基础指标。250日堆量与量王采用日线口径。`
    : `${label}口径：四档换手叠柱、250日量王与250日堆量仅用于日线。`
      + (priceBasis === 'display-only' ? '顶底、横盘 Z 和捕捞原式采用经核验的前复权口径。' : '')
  return {
    klt,
    isDaily: false,
    priceBasis,
    fishTierValid: false,
    wma5HeapValid: false,
    note,
  }
}

export function sourceStudyAvailable(id: string, guard?: SourcePeriodGuard): boolean {
  if (!guard || usesStudyQfq(guard.priceBasis)) return true
  if (isIndexOrBoardBasis(guard.priceBasis)) {
    // 已拍板方案 A：指数与板块放开纯 OHLCV 的顶底信号 tdSignal，boxZ 保持仅个股适用；
    // fish 保留纯动量线（四档换手叠柱由 fishTierValid=false 独立屏蔽）。
    return id !== 'boxZ'
  }
  if (id === 'tdSignal' || id === 'boxZ') return false
  if (guard.priceBasis === 'etf') return id !== 'fish'
  return id !== 'fish'
}

const FISH_TIER_ORIGINAL_LABEL = /^(?:蓝柱|青柱|大鱼|绿柱)/
const FISH_TIER_DISPLAY = ['', '一档', '二档', '三档（大鱼）', '四档'] as const

export function displayFishStatus(row: Pick<SourceIndicatorRow, 'fishLevel' | 'fishText'>): string {
  if (row.fishLevel === 0) return row.fishText
  const label = FISH_TIER_DISPLAY[row.fishLevel]
  return row.fishText.split('·').map(part => part.replace(FISH_TIER_ORIGINAL_LABEL, label)).join('·')
}

/** 周期归并键：日线为当日 YYYY-MM-DD，周线为该周周一 YYYY-MM-DD（UTC 稳定），月线为 YYYY-MM。 */
export function periodBucketKey(day: string, klt: Period): string {
  const s = String(day ?? '').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (!m) return s
  if (klt === '103') return `${m[1]}-${m[2]}`
  if (klt !== '102') return `${m[1]}-${m[2]}-${m[3]}`
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  const back = (t.getUTCDay() + 6) % 7 // 周一=0 .. 周日=6
  t.setUTCDate(t.getUTCDate() - back)
  return t.toISOString().slice(0, 10)
}

/** 纯函数：从全量日线确定性聚合周 K（102）或月 K（103）。
 *  - open 取周期首日、close 取周期末日、high 最大、low 最小、量/额/换手求和；
 *  - 同步记录 tradingDays 与 avgDailyTurnover，杜绝下游把 5 日累计换手误当日换手；
 *  - day 标该周期最后一个交易日（与东财/通达信原生周月 K 习惯一致）。 */
export function resampleDailyBars<T extends EngineBar>(
  dailyBars: readonly T[],
  klt: Period,
  digits = 2,
): EngineBar[] {
  if (dailyBars.length === 0) return []
  const r = (v: number) => roundPrice(v, digits)
  if (klt !== '102' && klt !== '103') {
    return dailyBars.map(b => ({
      ...b,
      tradingDays: b.tradingDays ?? 1,
      avgDailyTurnover: b.avgDailyTurnover ?? b.turnover,
    }))
  }

  const groups: T[][] = []
  let curKey: string | null = null
  for (const b of dailyBars) {
    const k = periodBucketKey(b.day, klt)
    if (k !== curKey) {
      groups.push([])
      curKey = k
    }
    groups[groups.length - 1].push(b)
  }

  const out: EngineBar[] = []
  let prevClose: number | null = null
  let prevRawClose: number | null = null

  for (const g of groups) {
    const first = g[0]
    const last = g[g.length - 1]
    const open = r(first.open)
    const close = r(last.close)
    let high = -Infinity
    let low = Infinity
    let rawHigh = -Infinity
    let rawLow = Infinity
    let volSum = 0
    let hasVol = false
    let amtSum = 0
    let hasAmt = false
    let turnSum = 0
    let hasTurn = false
    let hasRaw = true

    for (const b of g) {
      if (b.high > high) high = b.high
      if (b.low < low) low = b.low
      if (b.rawHigh != null && b.rawLow != null) {
        if (b.rawHigh > rawHigh) rawHigh = b.rawHigh
        if (b.rawLow < rawLow) rawLow = b.rawLow
      } else {
        hasRaw = false
      }
      if (b.volume != null && Number.isFinite(b.volume)) {
        volSum += b.volume
        hasVol = true
      }
      if (b.amount != null && Number.isFinite(b.amount)) {
        amtSum += b.amount
        hasAmt = true
      }
      if (b.turnover != null && Number.isFinite(b.turnover)) {
        turnSum += b.turnover
        hasTurn = true
      }
    }

    const refClose = prevClose ?? open
    const pct = refClose > 0 ? Math.round(((close / refClose - 1) * 100) * 100) / 100 : null
    const amp = ampOf(high, low, refClose)
    const tradingDays = g.length
    const turnover = hasTurn ? Math.round(turnSum * 100) / 100 : null
    const avgDailyTurnover = hasTurn ? Math.round((turnSum / tradingDays) * 100) / 100 : null

    out.push({
      day: last.day,
      open,
      high: r(high),
      low: r(low),
      close,
      rawOpen: hasRaw && first.rawOpen != null ? first.rawOpen : undefined,
      rawHigh: hasRaw && Number.isFinite(rawHigh) ? rawHigh : undefined,
      rawLow: hasRaw && Number.isFinite(rawLow) ? rawLow : undefined,
      rawClose: hasRaw && last.rawClose != null ? last.rawClose : undefined,
      preClose: prevRawClose ?? prevClose ?? undefined,
      volume: hasVol ? Math.round(volSum) : null,
      amount: hasAmt ? Math.round(amtSum) : null,
      pct,
      amp,
      turnover,
      tradingDays,
      avgDailyTurnover,
    })

    prevClose = close
    prevRawClose = hasRaw && last.rawClose != null ? last.rawClose : close
  }

  return out
}

/** 盘中实时末根合并：输入「历史已完成日线（不含当日）」+「当日实时行情」，
 *  再按目标周期（日/周/月）确定性输出最新序列——重复收到同一天的多次 tick 绝不重复累加成交量，
 *  也不篡改已完成的历史柱体。 */
export function mergeRealtimeDailyAndResample(
  completedDailyBars: readonly EngineBar[],
  tick: RealtimeQuoteTick,
  klt: Period,
  digits = 2,
): EngineBar[] {
  const r = (v: number) => roundPrice(v, digits)
  // 若 completedDailyBars 末尾已经是 tick.day（例如盘中已落盘），先剥掉旧末根，保证幂等不重复累加
  const base =
    completedDailyBars.length > 0 && completedDailyBars[completedDailyBars.length - 1].day === tick.day
      ? completedDailyBars.slice(0, -1)
      : completedDailyBars.slice()

  const prevClose = base.length > 0 ? base[base.length - 1].close : r(tick.open)
  const open = r(tick.open)
  const high = r(Math.max(tick.high, tick.open, tick.close))
  const low = r(Math.min(tick.low, tick.open, tick.close))
  const close = r(tick.close)
  const pct = prevClose > 0 ? Math.round(((close / prevClose - 1) * 100) * 100) / 100 : null

  const liveDayBar: EngineBar = {
    day: tick.day,
    open,
    high,
    low,
    close,
    preClose: prevClose,
    volume: tick.volume,
    amount: tick.amount,
    pct,
    amp: ampOf(high, low, prevClose),
    turnover: tick.turnover,
    tradingDays: 1,
    avgDailyTurnover: tick.turnover,
  }

  const combinedDaily = [...base, liveDayBar]
  return resampleDailyBars(combinedDaily, klt, digits)
}

/** 原生多周期 K 线 + 盘中实时盘口增量合并（策略 B：历史走数据源原生日/周/月 K，盘中仅幂等更新末根）：
 *  - 日线（101）：同日覆盖 close/high/low/volume/amount；跨日追加新根；
 *  - 周/月（102/103）：同周/同月只更新 close 与包络 high/low（量额同日取 max 防重复累加，跨日才在基线之上叠加当日量）；
 *  - 分钟线或无效日期：原样返回，不篡改已完成柱。 */
export function patchNativeBarsWithRealtimeQuote<T extends EngineBar>(
  nativeBars: readonly T[],
  klt: Period,
  tick: RealtimeQuoteTick | null | undefined,
  digits = 2,
): {bars: T[]; merged: boolean} {
  if (!tick || !nativeBars.length || isMinutePeriod(klt)) {
    return {bars: nativeBars.slice(), merged: false}
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tick.day) || !Number.isFinite(tick.close) || tick.close <= 0) {
    return {bars: nativeBars.slice(), merged: false}
  }
  const r = (v: number) => roundPrice(v, digits)
  const last = nativeBars[nativeBars.length - 1]
  // 忽略比历史末根更早的旧盘口，绝不倒退时间轴
  if (tick.day < last.day) {
    return {bars: nativeBars.slice(), merged: false}
  }

  const prevClose = nativeBars.length >= 2 ? nativeBars[nativeBars.length - 2].close : last.open
  const sameBucket = periodBucketKey(tick.day, klt) === periodBucketKey(last.day, klt)
  const tickHigh = Math.max(tick.high > 0 ? tick.high : tick.close, tick.open > 0 ? tick.open : tick.close, tick.close)
  const tickLow = Math.min(tick.low > 0 ? tick.low : tick.close, tick.open > 0 ? tick.open : tick.close, tick.close)
  const isDaily = klt === '101'
  const estimateDailyAvgPrice = (
    amt: number | null,
    vol: number | null,
    hi: number,
    lo: number,
  ): number | null => {
    if (amt == null || vol == null || !Number.isFinite(amt) || !Number.isFinite(vol) || vol <= 0 || amt <= 0) return null
    const est = amt / (vol * 100)
    if (!Number.isFinite(est) || est <= 0 || est < lo * 0.99 || est > hi * 1.01) return null
    return r(est)
  }

  if (sameBucket) {
    const close = r(tick.close)
    const high = r(Math.max(last.high, tickHigh))
    const low = r(Math.min(last.low, tickLow))
    const sameDay = tick.day === last.day
    const volume =
      tick.volume != null && Number.isFinite(tick.volume) && tick.volume >= 0
        ? sameDay
          ? last.volume != null
            ? Math.max(last.volume, Math.round(tick.volume))
            : Math.round(tick.volume)
          : (last.volume ?? 0) + Math.round(tick.volume)
        : last.volume
    const amount =
      tick.amount != null && Number.isFinite(tick.amount) && tick.amount >= 0
        ? sameDay
          ? last.amount != null
            ? Math.max(last.amount, Math.round(tick.amount))
            : Math.round(tick.amount)
          : (last.amount ?? 0) + Math.round(tick.amount)
        : last.amount
    const turnover =
      tick.turnover != null && Number.isFinite(tick.turnover)
        ? sameDay
          ? Math.max(last.turnover ?? 0, tick.turnover)
          : last.turnover != null
            ? Math.round((last.turnover + tick.turnover) * 100) / 100
            : tick.turnover
        : last.turnover
    const pct = prevClose > 0 ? Math.round(((close / prevClose - 1) * 100) * 100) / 100 : last.pct
    const estAvg = isDaily ? estimateDailyAvgPrice(amount, volume, high, low) : null
    const updated: T = {
      ...last,
      day: tick.day >= last.day ? tick.day : last.day,
      high,
      low,
      close,
      avgPrice: isDaily ? (estAvg ?? last.avgPrice ?? null) : null,
      avgPriceEstimated: isDaily && estAvg != null ? true : last.avgPriceEstimated,
      rawOpen: isDaily ? (last.rawOpen ?? last.open) : null,
      rawHigh: isDaily ? high : null,
      rawLow: isDaily ? low : null,
      rawClose: isDaily ? close : null,
      preClose: isDaily ? (prevClose > 0 ? prevClose : (last.preClose ?? null)) : null,
      volume,
      amount,
      turnover,
      pct,
      amp: ampOf(high, low, prevClose),
    }
    const out = nativeBars.slice()
    out[out.length - 1] = updated
    return {bars: out, merged: true}
  }

  // 新周期首日：追加一根实时进行中 K 线
  const open = r(tick.open > 0 ? tick.open : tick.close)
  const close = r(tick.close)
  const high = r(tickHigh)
  const low = r(tickLow)
  const ref = last.close > 0 ? last.close : open
  const volume = tick.volume != null && Number.isFinite(tick.volume) ? Math.round(tick.volume) : null
  const amount = tick.amount != null && Number.isFinite(tick.amount) ? Math.round(tick.amount) : null
  const estAvg = isDaily ? estimateDailyAvgPrice(amount, volume, high, low) : null
  const dailyPreClose = last.rawClose != null && last.rawClose > 0 ? last.rawClose : (last.close > 0 ? last.close : null)
  const appended: T = {
    ...last,
    day: tick.day,
    open,
    high,
    low,
    close,
    avgPrice: estAvg,
    avgPriceEstimated: estAvg != null ? true : undefined,
    rawOpen: isDaily ? open : null,
    rawHigh: isDaily ? high : null,
    rawLow: isDaily ? low : null,
    rawClose: isDaily ? close : null,
    preClose: isDaily ? dailyPreClose : null,
    volume,
    amount,
    turnover: tick.turnover != null && Number.isFinite(tick.turnover) ? tick.turnover : null,
    pct: ref > 0 ? Math.round(((close / ref - 1) * 100) * 100) / 100 : null,
    amp: ampOf(high, low, ref),
  }
  return {bars: [...nativeBars, appended], merged: true}
}

/** 解析并按周期/口径守卫对齐 4 组原式指标（单一真源由 Go `backend/screener` 计算下发）：
 *  - Go 已下发 `backendRows` 时直接消费并确保字段完整；
 *  - 离线 mock / 板块 / 仅展示场景未附带 Go `sourceIndicators` 时，生成与 bars 等长的安全空骨架行，绝不在前端重算原式。 */
export function resolveGuardedSourceIndicators(
  barCount: number,
  klt: Period,
  synthetic = false,
  priceBasis: OriginalPriceBasis = 'qfq',
  backendRows?: readonly SourceIndicatorRow[] | null,
): {rows: SourceIndicatorRow[]; guard: SourcePeriodGuard} {
  const guard = sourcePeriodGuardOf(klt, synthetic, priceBasis)
  if (backendRows && backendRows.length === barCount) {
    const rows = backendRows.map(row => (Array.isArray(row.marks) ? row : {...row, marks: []}))
    return {rows, guard}
  }
  const fishText = !usesStudyQfq(priceBasis) && !isIndexOrBoardBasis(priceBasis) && priceBasis !== 'etf'
    ? '需前复权输入'
    : '—'
  const rows = Array.from({length: barCount}, () => emptySourceIndicatorRow({
    heapStatus: guard.wma5HeapValid ? 'missing' : 'not-applicable',
    liangWangStatus: guard.wma5HeapValid ? 'missing' : 'not-applicable',
    cysStatus: synthetic || !usesStudyQfq(priceBasis) ? 'not-applicable' : 'missing',
    fishTierStatus: guard.fishTierValid ? 'missing' : 'not-applicable',
    fishText,
  }))
  return {rows, guard}
}
