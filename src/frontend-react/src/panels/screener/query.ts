import { get, type Point } from '../../core/backend.ts'
import type { Field } from './model.ts'

export type Security = {
  code: string
  name: string | null
  priceSource?: string | null
  tradeTime?: string | null
} & Partial<Record<Field, number | boolean | string | null>>

export interface Result {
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
    result.offset !== Number(args.offset) ||
    result.rows.length !== Math.max(0, Math.min(result.limit, result.count - result.offset))
  )
    throw new Error('证券分页不完整，请刷新后重试')
  return result
}

export function partialMessage(data: Result) {
  if (data.error) return '行情暂不可用 · ' + data.error
  if (data.historyError) return '历史序列未核全 · ' + data.historyError
  if (data.history?.factorMissing) return data.history.factorMissing + ' 只复权因子不完整，相关读数留空'
  if (data.poolError || data.priorPoolError || data.fundError)
    return '正式名单或资金未核全 · ' + (data.poolError || data.priorPoolError || data.fundError)
  if (data.supplemented) return '收盘过渡 · 含实时补充报价，悬停查看成交时间'
  if (data.directoryIncomplete) return '证券目录未核全'
  if (data.sampleOnly || data.suspensionUnknown || data.stUnknown || data.shareError || data.basicError)
    return '部分行情或身份资料未核全'
  return null
}

// Pin the list to the *rendered* response, even if the next publication has arrived.
export async function chartList(args: Args, shown: Result) {
  if (shown.error) throw new Error(shown.error)
  const rows = await completeRows({ ...args, fields: 'code,name' }, shown)
  if (shown.rows.some((r, i) => r.code !== rows[shown.offset + i]?.code))
    throw new Error('筛选名单已变化，请刷新筛选结果后重试')
  return rows.map((r) => ({ code: r.code, name: r.name || r.code }))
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
  if (first.error || first.historyError) throw new Error(first.error || first.historyError)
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
  if (list.length !== shown.count) throw new Error(changed)
  return list
}
