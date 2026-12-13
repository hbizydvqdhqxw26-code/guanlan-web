import {alignKey, barCategory, type Period} from './period.ts'

export type UnroundedOhlc = readonly [open: number, high: number, low: number, close: number]
type Bar = {
  day: string; time?: string; open: number; high: number; low: number; close: number
  unroundedOhlc?: UnroundedOhlc
}
type Range = {from: number; to: number}
export type KlineHistoryRequestCause = 'gesture' | 'automatic'

export function mayRetryKlineHistoryAutomatically(cause: KlineHistoryRequestCause, error: unknown): boolean {
  if (cause !== 'gesture') return false
  const {name, message} = error instanceof Error ? error : {name: '', message: String(error)}
  return name === 'TimeoutError' || name === 'NetworkError' ||
    /\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED)\b|(?:connection reset|timed out|failed to fetch|网络连接中断|请求超时)/i.test(message)
}

function periodKey(bar: Bar, period: Period): string {
  return alignKey(barCategory(bar), period)
}

function samePrices(a: Bar, b: Bar) {
  const left = a.unroundedOhlc
  const right = b.unroundedOhlc
  if (left || right) {
    // Match backend history overlap: only binary representation noise, below any displayed price precision.
    return !!left && !!right && left.every((price, index) => {
      const other = right[index]
      return Number.isFinite(price) && Number.isFinite(other) &&
        Math.abs(price - other) <= Number.EPSILON * Math.max(Math.abs(price), Math.abs(other))
    })
  }
  return a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close
}

/** Older pages include today's leftmost candle so a changed adjustment basis cannot be joined. */
export function prependKlinePage<T extends Bar>(current: readonly T[], page: readonly T[], period: Period): T[] | null {
  const pivot = current[0]
  const last = page.at(-1)
  if (!pivot || !last || barCategory(pivot) !== barCategory(last) || !samePrices(pivot, last)) return null
  const older = page.slice(0, -1)
  let previous = ''
  for (const bar of older) {
    const key = periodKey(bar, period)
    if (key <= previous || key >= periodKey(pivot, period)) return null
    previous = key
  }
  return [...older, ...current]
}

/** Keep paged history when the normal recent window advances. Current values win across the overlap. */
export function refreshPagedKline<T extends Bar>(loaded: readonly T[], recent: readonly T[]): T[] | null {
  if (!recent.length) return null
  const recentStart = barCategory(recent[0])
  const offset = loaded.findIndex(bar => barCategory(bar) === recentStart)
  if (offset <= 0 || !samePrices(loaded[offset], recent[0])) return null
  return [...loaded.slice(0, offset), ...recent]
}

type Stamp = {day: string; time?: string}
export type SavedKlineRange = Range & {key: string; category: string; index: number; count: number}

export function saveKlineRange(key: string, range: Range, bars: readonly Stamp[]): SavedKlineRange {
  const index = Math.max(0, Math.min(bars.length - 1, Math.floor(range.from)))
  return {key, from: range.from, to: range.to, category: barCategory(bars[index]), index, count: bars.length}
}

export function rangeOnKlineUpdate(
  previous: (Range & {category: string; index: number; count?: number}) | null,
  bars: readonly {day: string; time?: string}[],
): Range | null {
  if (!previous) return null
  if (previous.count != null && previous.to >= previous.count - 1) {
    // New bars may also evict the oldest bars from a fixed-size response.
    const shift = bars.length - previous.count
    return {from: previous.from + shift, to: previous.to + shift}
  }
  const index = bars.findIndex(bar => barCategory(bar) === previous.category)
  if (index < 0) {
    // The provider may temporarily lose the extended history. Keep this view
    // at the oldest available range if the exact candle is now out of bounds.
    return bars[0] && previous.category < barCategory(bars[0])
      ? {from: 0, to: previous.to - previous.from}
      : null
  }
  const shift = index - previous.index
  return {from: previous.from + shift, to: previous.to + shift}
}

export const KLINE_HISTORY_EDGE_BARS = 12

export function atKlineHistoryEdge(from: number): boolean {
  return Number.isFinite(from) && from <= KLINE_HISTORY_EDGE_BARS
}

export function approachesKlineHistoryEdge(from: number, previousFrom: number | null): boolean {
  return previousFrom !== null && from < previousFrom && atKlineHistoryEdge(from)
}

export function shouldContinueAtKlineHistoryEdge(
  from: number | null | undefined,
  pendingEdgeLoad: boolean,
): boolean {
  return pendingEdgeLoad && from != null && atKlineHistoryEdge(from)
}
