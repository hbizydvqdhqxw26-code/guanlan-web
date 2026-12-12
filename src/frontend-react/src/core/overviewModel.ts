import type {MarketOverview} from './backend'
import type {FeedState} from './feed'
import {normalizeAsOf, num} from '../lib/contract.ts'

// 全市场快照的纯规则（R-WB-161）：把 Go 的 MarketOverview 转成视图用的形状、取五个大盘指数、
// 判断这份数是不是本轮的。不碰 React；数值判定只走 lib/contract 的 num（C03），
// node --experimental-strip-types 能直接跑（overview.test.mjs）。取数与订阅在 overview.ts。

/** 顶栏固定显示这五个指数，顺序固定（与 Go MarketOverview.indices 的 code 一一对应）。 */
export const INDEX_CODES = ['sh000001', 'sz399001', 'sz399006', 'sh000688', 'bj899050'] as const
export type IndexCode = (typeof INDEX_CODES)[number]

/** 数据没到时的名字：只有指数名，没有点位（点位只来自后端）。 */
export const INDEX_NAMES: Record<IndexCode, string> = {
  sh000001: '上证指数',
  sz399001: '深证成指',
  sz399006: '创业板指',
  sh000688: '科创50',
  bj899050: '北证50',
}

export interface OverviewBin {
  key: string
  label: string
  direction: 'up' | 'down' | 'flat'
  count: number | null
}

/** 一个大盘指数。取不到的字段是 null（未知就是未知，不写 0）。 */
export interface OverviewIndex {
  code: string
  name: string
  price: number | null
  changePct: number | null
  changeAmt: number | null
  amount: number | null
}

export interface OverviewData {
  up: number | null
  down: number | null
  flat: number | null
  sample: number | null
  limitUp: number | null
  limitDown: number | null
  median: number | null
  bins: OverviewBin[]
  /** 分市场涨平跌；后端没给（旧 exe）是空数组，界面不画这一行 */
  markets: {share?:number;board: string; up: number; down: number; flat: number}[]
  date: string | null
  asOf: string | null
  fetchedAt: string | null
  stale: boolean
  error: string | null
  quoted: number | null
  universe: number | null
  /** 五个大盘指数；返回里没有的 code 不补位，由使用方显示 — */
  indices: OverviewIndex[]
  /** 指数这一路自己的错误（Go index_error）：有值说明这份指数字不是本轮的 */
  indexError: string | null
}

function binFrom(b: MarketOverview['bins'][number]): OverviewBin {
  const dir = b?.direction === 'down' ? 'down' : b?.direction === 'flat' ? 'flat' : 'up'
  return {
    key: String(b?.key ?? ''),
    label: String(b?.label ?? ''),
    direction: dir,
    count: num(b?.count),
  }
}

function indexFrom(raw: unknown): OverviewIndex | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const code = String(r.code ?? '').trim()
  if (!code) return null
  return {
    code,
    name: String(r.name ?? '').trim() || code,
    price: num(r.price),
    changePct: num(r.change_pct),
    changeAmt: num(r.change_amt),
    amount: num(r.amount),
  }
}

/** Go 的 int/float 在旧宿主里可能缺字段（undefined）；全部经 num() 转成 number|null。 */
export function overviewFrom(res: MarketOverview | null | undefined): OverviewData {
  const rawIndices = (res as {indices?: unknown} | null | undefined)?.indices
  const sample = num(res?.sample)
  const hasSample = sample != null && sample > 0
  return {
    up: hasSample ? num(res?.up) : null,
    down: hasSample ? num(res?.down) : null,
    flat: hasSample ? num(res?.flat) : null,
    sample,
    limitUp: hasSample ? num(res?.limit_up) : null,
    limitDown: hasSample ? num(res?.limit_down) : null,
    median: hasSample ? num(res?.median) : null,
    bins: Array.isArray(res?.bins)
      ? res.bins.map(b => ({...binFrom(b), count: hasSample ? num(b?.count) : null}))
      : [],
    markets: Array.isArray(res?.markets)
      ? res.markets.flatMap(m => {
        const up = num(m?.up), down = num(m?.down), flat = num(m?.flat)
        return m?.board && up != null && down != null && flat != null ? [{board: String(m.board), up, down, flat}] : []
      })
      : [],
    date: String(res?.date ?? '').trim() || null,
    asOf: String(res?.as_of ?? '').trim() || null,
    fetchedAt: normalizeAsOf(res?.fetched_at),
    stale: !!res?.stale,
    error: String(res?.error ?? '').trim() || null,
    quoted: num(res?.quoted),
    universe: num(res?.universe),
    indices: Array.isArray(rawIndices) ? rawIndices.map(indexFrom).filter((x): x is OverviewIndex => !!x) : [],
    indexError: String((res as {index_error?: unknown} | null | undefined)?.index_error ?? '').trim() || null,
  }
}

/** 顶栏一行：code 与名字总有（名字不依赖后端），点位与涨跌幅取不到就是 null → 界面显示 —。 */
export interface StripRow {
  code: IndexCode
  name: string
  price: number | null
  pct: number | null
}

/** 固定五项、固定顺序：后端返回里缺某个 code 时那一项仍然是 null，不退位、不拿别的指数顶。 */
export function stripRows(data: OverviewData | null): StripRow[] {
  const by = new Map((data?.indices ?? []).map(i => [i.code, i]))
  return INDEX_CODES.map(code => {
    const hit = by.get(code)
    return {
      code,
      name: hit?.name || INDEX_NAMES[code],
      price: hit?.price ?? null,
      pct: hit?.changePct ?? null,
    }
  })
}

/** 这份数不是本轮的（刷新失败沿用上一份 / 指数那一路自己报错）：界面要标时点，不许装作实时。 */
export function overviewStale(feed: FeedState<OverviewData>): boolean {
  if (!feed.data) return false
  return feed.quality === 'error' || feed.data.stale || !!feed.data.indexError
}

/** 当日快照是否有可参与涨跌计算的真实样本；quoted 只表示源返回行数，不能代替 sample。
 *  放在这里而不是涨跌分布面板：core/overview 要用它，核心层不能反向引用 panels（R-WB-227）。 */
export function overviewReady(_quoted: number | null, sample: number | null): boolean {
  return sample != null && sample > 0
}
