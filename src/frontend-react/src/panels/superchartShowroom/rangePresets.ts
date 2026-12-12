import type {KlineTemplateBar} from '../klineTemplate/projection'

export type RangePresetId = '5d' | '1m' | '3m' | '6m' | 'ytd' | '1y' | 'all'

export interface RangePresetDef {
  id: RangePresetId
  label: string
  hint: string
}

export const RANGE_PRESETS: readonly RangePresetDef[] = [
  {id: '5d', label: '5天', hint: '最近 5 个交易日'},
  {id: '1m', label: '1个月', hint: '最近 1 个月'},
  {id: '3m', label: '3个月', hint: '最近 3 个月'},
  {id: '6m', label: '6个月', hint: '最近 6 个月'},
  {id: 'ytd', label: 'YTD', hint: '今年以来'},
  {id: '1y', label: '1年', hint: '最近 1 年'},
  {id: 'all', label: '全部', hint: '全部已加载 K 线'},
]

function shiftDays(isoDay: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay)
  if (!m) return isoDay
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/**
 * 把底部快捷时间区间换算成 KlineChartCanvas 接受的百分比窗口 `{start, end}`（0..100）。
 * 始终以当前数据最后一根（含回放截断点）作为右端基准，不引用未来日期。
 */
export function rangePresetToZoom(
  bars: readonly Pick<KlineTemplateBar, 'day'>[],
  preset: RangePresetId,
): {start: number; end: number} | null {
  if (bars.length === 0) return null
  if (preset === 'all' || bars.length === 1) return {start: 0, end: 100}

  const lastDay = bars[bars.length - 1]!.day.slice(0, 10)
  let cutoff = lastDay
  if (preset === '5d') cutoff = shiftDays(lastDay, 8)
  else if (preset === '1m') cutoff = shiftDays(lastDay, 31)
  else if (preset === '3m') cutoff = shiftDays(lastDay, 92)
  else if (preset === '6m') cutoff = shiftDays(lastDay, 183)
  else if (preset === '1y') cutoff = shiftDays(lastDay, 365)
  else if (preset === 'ytd') cutoff = `${lastDay.slice(0, 4)}-01-01`

  let firstIdx = bars.findIndex(b => b.day.slice(0, 10) >= cutoff)
  if (firstIdx < 0) firstIdx = Math.max(0, bars.length - 20)
  const minBars = preset === '5d' ? 6 : 12
  if (bars.length - firstIdx < minBars) {
    firstIdx = Math.max(0, bars.length - Math.min(bars.length, minBars))
  }
  const denom = Math.max(1, bars.length - 1)
  const start = Math.max(0, Math.min(98, (firstIdx / denom) * 100))
  return {start, end: 100}
}
