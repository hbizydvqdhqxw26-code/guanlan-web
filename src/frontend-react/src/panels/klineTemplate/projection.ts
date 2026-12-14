import { rankVersion } from '../../commands/linkRules'
import type { SourceIndicatorBar } from '../../core/sourceIndicatorTypes'
export interface DayKBar extends SourceIndicatorBar {
  day: string
  time?: string
  /** 历史图逐根显示来源；在线补档有独立采集时点。 */
  history?: { provider: 'tickflow' | 'tencent'; fetchedAt?: string }
  open: number
  close: number
  high: number
  low: number
  /** 四价不全时蜡烛留白，仍保留时间及有效字段。 */
  priceGap?: boolean
  /** 成交量（手）：已按「市场 + 源」换算（WB-049）；源没核实过为 null */
  volume: number | null
  amount: number | null
  /** 涨跌幅（%）；源没给为 null */
  pct: number | null
  /** 振幅（%），缺参考价或极值时为空 */
  amp: number | null
  /** 换手率（%） */
  turnover: number | null
  /** 开盘相对当根参考价的涨幅（%） */
  openPct: number | null
  /** 均线（收盘均值，按价格位数取整）；不足 N 根为 null */
  ma5: number | null
  ma10: number | null
  ma20: number | null
  ma30: number | null
  ma60: number | null
}
export type KlineTemplateBar = DayKBar
import { useState, useRef, useLayoutEffect } from 'react'
import type { SymbolRef } from '../../core/appState'
import { get, iso } from '../../core/backend'
import { tsCode } from '../../core/desk'
import { refreshFeed } from '../../core/feed'
import { useVersionedFeed } from '../../core/useVersionedFeed'
import { isIndexCode } from '../../lib/minuteSeries'
import { useScene } from '../../core/projection'
import type { SourceIndicatorRow } from '../../core/sourceIndicatorTypes'
import type { EvalCustomIndicatorResultWire } from '../../core/screenerWire'
import { sourcePeriodGuardOf } from './klineEngine'
import { isMinutePeriod, type Period } from '../dayk/period'
import type { IndicatorPoint } from '../dayk/indicators'
import type { ProChartStudyState } from '../superchartShowroom/extendedIndicators'

export type RequestedAdjust = 'none' | 'qfq' | 'hfq'
export const displayAdjustLabel = (a: RequestedAdjust) => ({ none: '不复权', qfq: '前复权', hfq: '后复权' })[a]
export type Lines = Record<string, Record<string, (number | null)[]>>
interface ChartResult {
  signalNote?:string
  code: string
  requestedAdjust: RequestedAdjust
  factorDate: string
  date: string
  cutoff: string
  live: boolean
  through: string
  unfinished: boolean
  at?: string
  quote?: { price: number; time: string }
  minuteStatus?: string
  first: string
  prefix: number
  bars: DayKBar[]
  rows: SourceIndicatorRow[]
  source: string
  partialNote: string
  adjust: RequestedAdjust
  klt: Period
  series: Lines
  custom: EvalCustomIndicatorResultWire[]
}

function adapt(data: ChartResult, index: boolean) {
  const lines = data.series
  const std: IndicatorPoint[] = data.bars.map((b, i) => {
    const val = (g: string, k: string) => lines[g]?.[k]?.[i] ?? null
    // Preserve null on the wire. Local chart calculations must never coerce a
    // missing price to zero. MA columns use the same parameters as the lines.
    Object.assign(b, {
      open: b.open ?? NaN, high: b.high ?? NaN, low: b.low ?? NaN, close: b.close ?? NaN,
      ma5: val('ma', 's1'),
      ma10: val('ma', 's2'),
      ma20: val('ma', 's3'),
      ma30: val('ma', 's4'),
      ma60: val('ma', 's5'),
    })
    return {
      boll_mid: val('boll', 'mid'),
      boll_upper: val('boll', 'upper'),
      boll_lower: val('boll', 'lower'),
      vol_ma5: val('vol', 'ma1'),
      vol_ma10: val('vol', 'ma2'),
      macd_dif: val('macd', 'dif'),
      macd_dea: val('macd', 'dea'),
      macd_hist: val('macd', 'hist'),
      kdj_k: val('kdj', 'k'),
      kdj_d: val('kdj', 'd'),
      kdj_j: val('kdj', 'j'),
    }
  })
  const periodGuard = sourcePeriodGuardOf(
    data.klt,
    false,
    index ? 'index' : data.adjust === 'qfq' ? 'qfq' : 'display-only',
  )
  return { ...data, std, periodGuard }
}

export function useKlineTemplate(
  sym: SymbolRef | null,
  klt: Period,
  adjust: RequestedAdjust = 'none',
  studies?: ProChartStudyState,
  custom: string[] = [],
  revision = '',
  signal?:import('../superchart/open').ChartSignal,
) {
  const { symbolPoint } = useScene()
  const rank = rankVersion(sym, symbolPoint.asof)
  const point = rank ? { ...symbolPoint, asof: rank } : symbolPoint
  const code = sym?.code ? tsCode(sym.code) : ''
  const index = isIndexCode(sym?.code ?? '')
  const adj = isMinutePeriod(klt) || index ? 'none' : adjust
  const scope = [code, klt, adj, point.date, point.until].join('|')
  const [page, setPage] = useState({ scope, count: 420 })
  const count = page.scope === scope ? page.count : 420
  // Without custom parameters let chartQuery supply its standard study set.
  const params = studies && Object.fromEntries([...studies.overlays, ...studies.panes].map((x) => [x.id, x.params]))
  const args = {
    signal:signal?.signal,predicate:signal?.predicate,definition:signal?.definition,memberBoard:signal?.memberBoard,
    ...point, code, period: klt, adj, count: String(count),
    studies: JSON.stringify(params), custom: custom.join(','),
  }
  const identity = JSON.stringify({ ...args, count: undefined, asof: rank, revision })
  const feed = useVersionedFeed<ReturnType<typeof adapt>>(
    code ? 'web:chart:' + identity + ':' + count : null,
    point.asof,
    async () => {
      const data = await get<ChartResult>('chart', args)
      if (data.code !== code || data.klt !== klt || data.requestedAdjust !== adj)
        throw new Error('图表标的、周期或复权不符')
      if (point.asof && data.at !== point.asof) throw new Error('图表行情版本不符')
      return { data: adapt(data, index), asOf: iso(data.date) + ' ' + data.cutoff + ':00' }
    },
    240000,
    (data) => data.at,
  )

  // Only keep the visible prefix while the same query grows. Each response
  // replaces the whole slice, including its actual price basis and studies.
  const retained = useRef<{ identity: string; data: ReturnType<typeof adapt> } | null>(null)
  useLayoutEffect(() => {
    if (feed.data) retained.current = { identity, data: feed.data }
    else if (retained.current?.identity !== identity) retained.current = null
  }, [feed.data, identity])
  const previous = retained.current
  const extending = !feed.data && previous?.identity === identity && previous.data.bars.length < count
  const data = feed.data ?? (extending ? previous.data : null)
  const more = !!data?.prefix && (extending || count < 8000)
  const historyStatus: 'loading' | 'retry' | 'done' | undefined = extending
    ? feed.quality === 'error' && !feed.refreshing ? 'retry' : 'loading'
    : more ? undefined : 'done'
  const loadOlder = !more || historyStatus === 'loading' ? undefined : () => {
    if (extending) {
      if (feed.key) refreshFeed(feed.key)
    } else {
      setPage({ scope, count: Math.min(count + 600, 8000) })
    }
  }
  return {
    ...feed, data, scope, index, loadOlder, historyStatus,
    // Both canvases expose their own inline retry. Keep the chart geometry.
    ...(extending ? { quality: 'ok' as const, error: null, retry: null } : {}),
  }
}
