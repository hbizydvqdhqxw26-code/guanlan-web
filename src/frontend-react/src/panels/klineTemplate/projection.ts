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
  /** 该柱因复权缺口或源价无效留白占位，保留时间轴位置、断开指标窗口，不静默拼接。 */
  priceGap?: boolean
  /** 同源续页校验保留复权后的源四价精度，展示仍按证券位数取整。 */
  /** 成交量（手）：已按「市场 + 源」换算（WB-049）；源没核实过为 null */
  volume: number | null
  amount: number | null
  /** 涨跌幅（%）；源没给为 null */
  pct: number | null
  /** 振幅（%）：与 Go `wb_kline.amp`、页面浮层同一算法——(最高-最低)/前收×100；首根按开盘兜底 */
  amp: number | null
  /** 换手率（%） */
  turnover: number | null
  /** 开盘涨幅（%）：相对前一根收盘；第一根为 null */
  openPct: number | null
  /** 均线（收盘均值，按价格位数取整）；不足 N 根为 null */
  ma5: number | null
  ma10: number | null
  ma20: number | null
  ma30: number | null
  ma60: number | null
}
export type KlineTemplateBar = DayKBar
import { useState, useRef, useEffect } from 'react'
import type { SymbolRef } from '../../core/appState'
import { get, iso } from '../../core/backend'
import { tsCode } from '../../core/desk'
import { useFeed, refreshFeed } from '../../core/feed'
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
    Object.assign(b, {
      ma5: data.rows[i]?.ma5,
      ma10: data.rows[i]?.ma10,
      ma20: data.rows[i]?.ma20,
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
) {
  const { point, snapshot, blind } = useScene()
  const code = sym?.code || ''
  const index = /^(sh000|sz399|bj899)/i.test(code)
  const key = code + klt + point.date + (point.until || '')
  const [page, setPage] = useState({ key, count: 420 })
  const count = page.key === key ? page.count : 420
  const params = studies ? Object.fromEntries([...studies.overlays, ...studies.panes].map((x) => [x.id, x.params])) : {}
  const args = {
    ...point,
    code: code ? tsCode(code) : '',
    period: klt,
    adj: isMinutePeriod(klt) || index ? 'none' : adjust,
    count: String(count),
    studies: JSON.stringify(params),
    custom: custom.join(','),
  }
  const feed = useFeed<ReturnType<typeof adapt>>(
    code && (blind || snapshot.data) ? 'web:chart:' + JSON.stringify(args) + revision : null,
    async () => {
      const data = await get<ChartResult>('chart', args)
      if (point.asof && data.at !== point.asof) throw new Error('图表行情版本不符')
      return { data: adapt(data, index), asOf: iso(data.date) + ' ' + data.cutoff + ':00' }
    },
    () => 0,
    240000,
  )

  // Keep the same Lightweight Charts instance during a left-edge extension.
  // Never carry a retained bar through a code, cutoff, adjustment or study change.
  const identity = JSON.stringify({ ...args, count: undefined }) + revision
  const retained = useRef<{ identity: string; data: ReturnType<typeof adapt> } | null>(null)
  useEffect(() => {
    if (feed.data) retained.current = { identity, data: feed.data }
  }, [feed.data, identity])
  const previous = retained.current
  const data =
    feed.data ?? (identity === previous?.identity && previous.data.bars.length < count ? previous.data : null)
  const loadOlder = () => {
    if (feed.quality === 'error' && feed.key) {
      refreshFeed(feed.key)
      return
    }
    if (feed.data?.prefix) setPage({ key, count: Math.min(count + 600, 8000) })
  }
  return {
    ...feed,
    data,
    loadOlder,
    historyStatus:
      feed.quality === 'loading'
        ? 'loading'
        : feed.quality === 'error'
          ? 'retry'
          : feed.data?.prefix
            ? undefined
            : 'done',
  }
}
