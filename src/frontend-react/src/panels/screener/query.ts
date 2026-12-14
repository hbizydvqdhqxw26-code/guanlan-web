import type { QuoteTimes } from '../../lib/contract.ts'
import { get, type Observation, type Point } from '../../core/backend.ts'
import { pageSize, type Field } from './model.ts'

export type SignalWindow = {
  function: string
  start: string
  end: string
  dates: string[]
  latest?: string
  count: number
  complete: boolean
  latestCertain: boolean
  distance?: number
  comparisons?: { left: number | null; op: string; right: number | null; hit: boolean | null }[]
  forming: boolean
}
export type Security = QuoteTimes & {
  code: string
  name: string | null
  priceSource?: string | null
  _signals?: Record<string,SignalWindow[]>
  _proof?: [Field, '满足' | '不满足' | '未知', number | boolean | null][]
  updated?: boolean
} & Partial<Record<Field, number | boolean | string | null>>

export interface Result {
  observation?: Observation
  pageId?: string
  fields?: string[]
  date: string
  cutoff: string
  anchor: string
  live: boolean
  replay: boolean
  asof?: string
  asOf?: string
  scopeCount: number
  count: number
  listHash?: string
  unknown: number
  miss?: number
  excluded: string[]
  limit: number
  offset: number
  rows: Security[]
  sampleOnly?: boolean
  supplemented?: boolean
  mixed?: boolean
  directoryIncomplete: boolean
  suspensionUnknown: boolean
  stUnknown?: boolean
  historyError?: string
  history?: { forming: boolean; factorMissing: number; recursive: boolean }
  poolError?: string
  priorPoolError?: string
  fundError?: string
  shareError?: string
  basicError?: string
  error?: string
}

type Args = Point & Record<string, string | undefined>
const expired = '快照已过期，请刷新筛选结果后重试'
export async function requestPage(args: Args) {
  const result = await get<Result>('screen', args).catch((err: Error) => {
    if (/快照已过期|版本/.test(err.message)) {
      throw Object.assign(new Error('快照版本不可用，请刷新筛选结果后重试（' + err.message + '）'), {
        retryable: false,
      })
    }
    throw err
  })
  if ((args.asof && result.asof !== args.asof) || (result.live && !result.asof && !result.error))
    throw new Error(expired)
  if (
    (args.whole && result.rows.length !== result.count) ||
    result.offset !== Number(args.offset) ||
    result.rows.length !== Math.max(0, Math.min(result.limit, result.count - result.offset))
  )
    throw new Error('证券分页不完整，请刷新后重试')
  return result
}

export function resultPage(full: Result, page: number): Result {
  const offset = page * pageSize
  return { ...full, pageId: undefined, offset, limit: pageSize, rows: full.rows.slice(offset, offset + pageSize) }
}

export function partialMessage(data: Result) {
  if (data.error) return '行情暂不可用 · ' + data.error
  // Counts such as history.factorMissing describe the inputs before filtering.
  // Missing fields are already represented by null cells and unknown predicates.
  if (data.directoryIncomplete) return '证券目录未核全'
  if (data.supplemented && data.rows.some((row) => row.priceSource === 'rt_k'))
    return '收盘过渡 · 含实时补充报价，悬停查看成交时间'
  return null
}

// Consumers of a completed selection never re-query an expired observation.
export function chartList(shown: Result) {
  if (shown.error) throw new Error(shown.error)
  if (
    shown.offset ||
    shown.rows.length !== shown.count ||
    (shown.live && !shown.asof) ||
    shown.rows.some((r) => !r.code) ||
    new Set(shown.rows.map((r) => r.code)).size !== shown.count
  )
    throw new Error('筛选名单已变化或不完整，请刷新筛选结果后重试')
  return shown.rows.map((r) => ({ code: r.code, name: r.name || r.code }))
}

// Distribution samples cover all matches of the search and remaining active rules.
export async function distribution(args: Args, field: Field) {
  const query = {
    ...args,
    view: 'table',
    fields: 'code,' + field,
    sort: 'code',
    order: 'asc',
    limit: '6000',
    offset: '0',
  }
  const first = await requestPage(query)
  if (first.error) throw new Error(first.error)
  const rows = await completeRows(query, first, first)
  return {
    values: rows.map((r) => r[field]).filter((x): x is number => typeof x === 'number' && Number.isFinite(x)),
    count: first.count,
    at: first.asOf ?? first.cutoff,
    asof: first.asof,
  }
}

export async function completeRows(args: Args, shown: Result, first?: Result) {
  const list: Security[] = []
  const codes = new Set<string>()
  const changed = '筛选名单已变化，请刷新筛选结果后重试'
  if (shown.live && !shown.asof) throw new Error(expired)
  while (list.length < shown.count) {
    const page =
      first && !list.length
        ? first
        : await requestPage({
            ...args,
            date: shown.date,
            asof: shown.asof,
            offset: String(list.length),
            limit: '6000',
          })
    if (
      page.error !== shown.error ||
      !page.rows.length ||
      page.live !== shown.live ||
      page.asof !== shown.asof ||
      page.cutoff !== shown.cutoff ||
      page.anchor !== shown.anchor ||
      page.replay !== shown.replay ||
      page.count !== shown.count ||
      page.scopeCount !== shown.scopeCount ||
      page.unknown !== shown.unknown ||
      page.listHash !== shown.listHash
    )
      throw new Error(changed)
    for (const r of page.rows) {
      if (!r.code || codes.has(r.code)) throw new Error(changed)
      codes.add(r.code)
      list.push(r)
    }
  }
  if (list.length !== shown.count || shown.rows.some((r, i) => r.code !== list[shown.offset + i]?.code))
    throw new Error(changed)
  return list
}
