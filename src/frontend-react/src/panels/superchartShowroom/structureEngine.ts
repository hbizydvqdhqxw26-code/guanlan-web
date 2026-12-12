import type {SourceIndicatorRow} from '../../core/sourceIndicatorTypes'
import type {KlineTemplateBar} from '../klineTemplate/projection'

export interface QuoteOverview {
  last: KlineTemplateBar | null
  changePct: number | null
  amount: number | null
  prevClose: number | null
  changeVal: number | null
  dayLow: number | null
  dayHigh: number | null
  dayPosPct: number | null
  windowLow: number | null
  windowHigh: number | null
  windowPosPct: number | null
  distFromHighPct: number | null
  avgVol: number | null
  volRatio: number | null
  perfs: {label: string; pct: number | null}[]
  dayRangeLabel: string
  windowRangeLabel: string
  avgVolLabel: string
  volRatioLabel: string
  openLabel: string
  prevCloseLabel: string
}

const periodLabels = {
  '101': {unit: '日', fullRange: '52周范围', dayRangeLabel: '当日范围', avgVolLabel: '30日均量', volRatioLabel: '20日量比', openLabel: '今开', prevCloseLabel: '昨收'},
  '102': {unit: '周', fullRange: '52周范围', dayRangeLabel: '本周范围', avgVolLabel: '12周均量', volRatioLabel: '10周量比', openLabel: '周开', prevCloseLabel: '前周收'},
  '103': {unit: '月', fullRange: '12月范围', dayRangeLabel: '本月范围', avgVolLabel: '12月均量', volRatioLabel: '6月量比', openLabel: '月开', prevCloseLabel: '前月收'},
  minute: {unit: '', fullRange: '', dayRangeLabel: '当日范围', avgVolLabel: '30根均量', volRatioLabel: '20根量比', openLabel: '本根开', prevCloseLabel: '前根收'},
}

export function projectQuoteOverview(last: KlineTemplateBar | null, klt: string, row?: SourceIndicatorRow): QuoteOverview {
  const {unit, fullRange, ...labels} = periodLabels[klt === '101' || klt === '102' || klt === '103' ? klt : 'minute']
  const summary = last ? row?.overview : undefined
  let windowRangeLabel = '样本范围'
  if (summary && unit) {
    windowRangeLabel = summary.windowComplete ? fullRange : `样本范围(${summary.windowBars}${unit})`
  }
  return {
    last,
    changePct: summary ? last?.pct ?? null : null,
    amount: summary ? last?.amount ?? null : null,
    prevClose: summary?.prevClose ?? null,
    changeVal: summary?.changeVal ?? null,
    dayLow: summary?.dayLow ?? null,
    dayHigh: summary?.dayHigh ?? null,
    dayPosPct: summary?.dayPosPct ?? null,
    windowLow: summary?.windowLow ?? null,
    windowHigh: summary?.windowHigh ?? null,
    windowPosPct: summary?.windowPosPct ?? null,
    distFromHighPct: summary?.distFromHighPct ?? null,
    avgVol: summary?.avgVol ?? null,
    volRatio: summary?.volRatio ?? null,
    perfs: [
      {label: '1周', pct: summary?.perf1w ?? null},
      {label: '1个月', pct: summary?.perf1m ?? null},
      {label: '3个月', pct: summary?.perf3m ?? null},
      {label: '6个月', pct: summary?.perf6m ?? null},
      {label: '年初至今', pct: summary?.ytd ?? null},
      {label: '1年', pct: summary?.perf1y ?? null},
    ],
    windowRangeLabel,
    ...labels,
  }
}
