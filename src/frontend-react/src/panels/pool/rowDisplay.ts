import {STOCK_NAME_BADGED_MIN_BOX} from '../../lib/tableCols.ts'

export const POOL_NAME_COLUMN = {key: 'name', label: '名称', mainMin: STOCK_NAME_BADGED_MIN_BOX, left: true} as const
export const POOL_CHANGE_COLUMN = {key: 'change_pct', label: '涨幅', width: 66, sort: 'change_pct', title: '当日涨跌幅'} as const
export const POOL_PRICE_COLUMN = {key: 'price', label: '现价', width: 68, min: 64, sort: 'price'} as const

export function boardText(v: number | null): string {
  if (v == null) return '—'
  return v === 1 ? '首板' : `${v} 板`
}

/** 「3天2板」这类摘要；days 与 boards 相同（或缺一个）时不写。 */
export function daysText({days, boards}: {days: number | null; boards: number | null}): string {
  if (days == null || boards == null || days === boards) return ''
  return `${days}天${boards}板`
}

/** 今日封住为晋级，未封住为断板：优先直接读取后端 promoted 标记，仅兼容旧样例回退价格比较。 */
export function promoteText({
  promoted,
  price,
  limitPrice,
}: {
  promoted?: boolean | null
  price: number | null
  limitPrice: number | null
}): string {
  if (promoted != null) return promoted ? '晋级' : '断板'
  if (price == null || limitPrice == null) return '—'
  return price >= limitPrice - 0.005 ? '晋级' : '断板'
}

/** HH:MM:SS → HH:MM；没有就是「—」。 */
export function timeText(t: string | null | undefined): string {
  const s = String(t ?? '')
  return s ? s.slice(0, 5) : '—'
}
