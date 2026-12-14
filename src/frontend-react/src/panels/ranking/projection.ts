import type { Quote } from '../../core/desk'

export type Row = Quote & { net?: number; netRatio?: number }

const STOCK_FIELDS = [
  { value: 'price', label: '现价' },
  { value: 'change_pct', label: '涨幅' },
  { value: 'turnover', label: '换手' },
  { value: 'volume_ratio_rt', label: '量比' },
  { value: 'volume_ratio', label: '日终量比' },
  { value: 'amount', label: '成交额' },
  { value: 'float_mv', label: '流通市值' },
] as const
type StockField = (typeof STOCK_FIELDS)[number]['value']
export type RankField = StockField | 'main_net' | 'main_net_pct'
export type Order = { field: RankField; ascending: boolean }
export const PAGE_SIZE = 80

const keys = {
  price: 'close',
  change_pct: 'pct',
  turnover: 'turn',
  volume_ratio_rt: 'volume_ratio_rt',
  volume_ratio: 'ratio',
  amount: 'amount',
  float_mv: 'float_mv',
  main_net: 'net',
  main_net_pct: 'netRatio',
} as const satisfies Record<RankField, keyof Row>

// Check the entire observation before watchlist, keyword or page filtering.
export function stockFields(rows: readonly Row[]) {
  return STOCK_FIELDS.filter(({ value }) => rows.some((r) => Number.isFinite(r[keys[value]])))
}

export function stockOrder(options: ReturnType<typeof stockFields>, field: unknown, asc: unknown) {
  const selected = options.find((item) => item.value === field)
  if (selected) return { field: selected.value, ascending: asc === true }
  const fallback = options.find((item) => item.value === 'amount') ?? options[0]
  return { field: fallback?.value, ascending: false }
}

export function rankRows(rows: Row[], order: Order, fall: boolean) {
  const key = fall ? 'fromHigh' : keys[order.field]
  const direction = fall || order.ascending ? 1 : -1
  return rows.sort((a, b) => {
    if (a.updated === false || b.updated === false) {
      if (a.updated !== b.updated) return a.updated === false ? 1 : -1
      return a.code.localeCompare(b.code)
    }
    const x = a[key], y = b[key]
    const validX = Number.isFinite(x), validY = Number.isFinite(y)
    if (validX !== validY) return validX ? -1 : 1
    if (validX && x !== y) return (x! - y!) * direction
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
  })
}
