import type { QuoteTimes } from '../lib/contract'
import type { PacketStatus } from './panels'
export interface MarketTrendPoint {
  pct?: number
  /** HH:MM */
  time: string
  /** 指数点位 */
  price: number
  /** 该分钟成交额（元）；源没有时为空 */
  amount?: number
}

/** Go data.IndexTrend：一个指数的当日分时。 */
export interface MarketTrendIndex {
  minuteError?: string
  provider?: string
  code: string
  name: string
  /** 数据所属交易日 */
  date: string
  preclose: number
  price: number
  change_pct: number
  points: MarketTrendPoint[]
}

/** Go data.AmountPoint：截至某分钟的两市累计成交额（元）。 */
export interface AmountTrendPoint {
  /** HH:MM */
  time: string
  /** 累计成交额（元） */
  change?: number | null
  cum: number
}

/** Go data.AmountTrend：两市成交额今日与上一交易日的累计。Go 的零值字段没有「缺失」标记，
 *  消费方按「同时有今日累计、昨日同期且昨日同期 > 0」才判定放量/缩量（见 markettemp/model）。 */
export interface AmountTrend {
  delta?: number | null
  provider?: string
  today: AmountTrendPoint[]
  prev: AmountTrendPoint[]
  /** 今日累计（元） */
  today_total: number
  /** 今日沪市累计（元） */
  today_sh: number
  /** 今日深市累计（元） */
  today_sz: number
  /** 上一交易日全天累计（元） */
  prev_total: number
  /** 上一交易日同一分钟累计（元） */
  prev_at_now: number
  /** 今日 vs 昨日同期，百分数 */
  diff_pct: number
  today_date: string
  prev_date: string
  /** 今日最后一个分钟；收盘后为 15:00 */
  last_time: string
  /** 当日分钟覆盖不全的原因。仅缺前一交易日时没有此项。 */
  today_incomplete?: string
  curve_incomplete?: boolean
  curve_end?: string
}

/** Go market.MarketTrend：大盘温度走势一屏（五个指数 + 两市成交额）。 */
export interface MarketTrend {
  fetched_at?: string
  provider?: string
  indices: MarketTrendIndex[]
  amount: AmountTrend
  /** 取数时刻 HH:MM:SS（Go 只给时刻；交易日从指数/成交额里取） */
  as_of: string
  error?: string
  stale?: boolean
  /** 本轮可重试失败；空串表示只有覆盖缺项，沿用正常轮询。 */
  retry_error?: string
}

/** Go data.BreadthBin：涨跌分布的 11 档之一。 */
export interface BreadthBin {
  key: string
  label: string
  direction: 'up' | 'down' | 'flat'
  count: number
}

/** Go data.MarketOverview：全市场快照派生的涨跌家数/涨跌停/11 档/中位数。
 *  `quoted` 与 `sample` 用来区分「快照还没建好」与真实的 0。 */
export interface MarketOverview {
  provider?: string
  up: number
  down: number
  flat: number
  suspended?: number
  unknown?: number
  bins: BreadthBin[]
  median?: number | null
  sample: number
  /** 分市场涨平跌（主板 / 创业板 / 科创板 / 北交所）；旧 exe 没有这个字段 */
  markets?: { board: string; up: number; down: number; flat: number }[]
  universe?: number
  quoted?: number
  date?: string
  as_of?: string
  fetched_at?: string
  stale?: boolean
  error?: string
  index_error?: string
  [key: string]: unknown
}

import type { PrevMetricsWire } from './indicators'
export interface Stock {
  code: string
  name: string
  pct?: number
  amount?: number
  close?: number
  fromHigh?: number
  level?: number
  first?: string
  last?: string
  fund?: number
  turn?: number | null
  opens?: number
  reason?: string
  loss?: boolean
  promoted?: boolean
  outcome?: 'advanced' | 'red' | 'flat' | 'green' | 'limitDown'
}
export interface Mood {
  poolError?: string
  priorError?: string
  heightCount?: number
  knownHeight?: number
  stIncomplete?: boolean
  zt?: Stock[]
  zb?: Stock[]
  dt?: Stock[]
  yzt?: Stock[]
  excluded?: Stock[]
  ztCount?: number
  zbCount?: number
  dtCount?: number
  yztCount?: number
  premiumBase?: number
  promotionBase?: number
  seal?: number
  atLimitPct?: number
  height?: number
  premium?: number
  promotion?: number
  losses?: number
  missing?: string[]
  outcomes?: { advanced: number; red: number; flat: number; green: number; limitDown: number }
  rungs?: { level: number; count: number; base?: number; rate?: number; avg?: number; members: Stock[] }[]
}
type CloseStatus = { daily: { state: string; valid: number; expected: number } }
export const observationLabels = {
  original: '原始观察', close: '正式日线', closing: '收盘交接', reconstruction: '历史重建',
}
export interface Observation {
  kind: keyof typeof observationLabels
  source: string
  marketAt?: string
  acquiredAt?: string
  version: string
  board?: string
}

export interface QuoteIssue { code:string; name?:string; reason:string; stamp?:string; previous?:string }
export interface Snapshot {
  coverageDetails?: QuoteIssue[]
  lastDetails?: QuoteIssue[]
  failedDetails?: QuoteIssue[]
  lastCoverage?: { valid:number; expected:number; badTime:number }
  lastObservation?: string
  observation?: Observation
  archiveError?: string
  observed?: Slot[]
  feed?: import('./FeedNotice').Notice
  closeStatus?: CloseStatus
  date: string
  previous: string
  requested: string
  phase: string
  stage: string
  cutoff: string
  at?: string
  end?: string
  start?: string
  estimated: boolean
  replay: boolean
  live: boolean
  sampleOnly?: boolean
  current?: boolean
  universe: number
  limitCoverage?: number
  market: {
    error?: string
    traded?: number
    amountCount?: number
    coverage?: { expected: number; valid: number; comparable: number; firstDayReferences: number; suspended?: number; returned?: number; state?: string; badTime?: number; truncated?: boolean }
    total: number
    up: number
    flat: number
    down: number
    median: number
    bins: BreadthBin[]
    binSource?: string
    binSample?: number
    ratio?: number
    red: number
  }
  indices: { code: string; name: string; pct?: number; close?: number; gap?: number; time?: string }[]
  breadth: {
    markets: { board: string; up: number; flat: number; down: number; share: number }[]
    bigUp: number
    bigDown: number
  }
  emotion: Mood
  structure: {
    redRate?: number
    risk?: Stock[]
    sealKing?: Stock
    firstSealBuckets?: number[]
    sealStructure?: { known: number; unknown: number; open: number; back: number; broken?: number }
  }
}
export interface CycleDay {
  sampleOnly?: boolean
  date: string
  up: number
  flat: number
  down: number
  total: number
  index?: number
  median?: number
  red?: number
  amountChange?: number
  ztCount?: number
  zbCount?: number
  dtCount?: number
  height?: number
  premium?: number
  promotion?: number
  zt?: Stock[]
  bins?: BreadthBin[]
  opposite?: boolean
  error?: string
}
export interface Cycle {
  ladder?: import('../panels/ladder/model').LadderHistoryIn
  date: string
  cutoff: string
  rows: CycleDay[]
  metrics: PrevMetricsWire
}
interface Slot {
  expected?: number
  sampleOnly?: boolean
  stIncomplete?: boolean
  amount?: number
  time: string
  up: number
  down: number
  flat: number
  median: number
  atUp: number
  offHigh: number
  atDown: number
  height: number
  promotion: number
  indexPct: number
  today: number
  atLimitPct: number
  total: number
}
export interface Process {
  previousRows?: Slot[]
  source?: string
  previousSource?: string
  previousError?: string
  date: string
  previous: string
  cutoff: string
  step: number
  requestedCodes: number
  returnedCodes: number
  unavailable?: string
  rows: Slot[]
}
export interface Calendar {
  closeStatus?: CloseStatus
  date: string
  days: string[]
  phase: string
  stage: string
  cutoff: string
  preferLive: boolean
  closeDate: string
  slots: string[]
}
export interface Point {
  date: string
  until?: string
  asof?: string
}
export const iso = (d: string) => d.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')
export async function get<T>(route: string, args: Record<string, string | undefined> = {}): Promise<T> {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(args)) if (v) q.set(k, v)
  const res = await fetch('/api/' + route + '?' + q)
  const data = await res.json()
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { retryable: data.retryable })
  if (args.date && data.date !== args.date) throw new Error('返回日与观察日不符')
  if (args.until && data.cutoff !== args.until) throw new Error('回放时点不符')
  return data as T
}
import type {
  CustomIndicatorSpecWire as Spec,
  CustomIndicatorValidationWire,
  IndicatorGlossaryEntryWire,
} from './screenerWire'
async function indicator<T>(action: string, spec: Partial<Spec>, formula?: string): Promise<T> {
  const res = await fetch('/api/indicator', {
    method: 'POST',
    headers: { 'X-Guanlan': 'indicator', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, spec, formula }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || res.statusText)
  return data
}
const http = {
  GetScreenerCatalog: () =>
    get<{ indicatorGlossary: IndicatorGlossaryEntryWire[]; customIndicators: Spec[] }>('indicators'),
  SaveCustomIndicator: (s: Spec) => indicator<Spec>('save', s),
  DeleteCustomIndicator: (id: string) => indicator('delete', { id }),
  ValidateCustomIndicatorDraft: (formula: string, s: Spec) =>
    indicator<{ parseErrors?: string[]; parseWarnings?: string[]; validation: CustomIndicatorValidationWire }>(
      'validate',
      s,
      formula,
    ),
  calendar: (clockOnly = false) => get<Calendar>('calendar', clockOnly ? { clock: '1' } : {}),
  observe: (p: Point) => get<Snapshot>('observe', { ...p, panels: '1' }),
  cycle: (p: Point) => get<Cycle>('cycle', { ...p, panels: '1' }),
  trend: (p: Point) => get<MarketTrend & { date: string; cutoff: string }>('trend', { ...p }),
  pulse: (p: Point, side?: 'today' | 'previous') => get<Process>('pulse', { ...p, panels: '1', side }),
  members: (p: Point, group: string) =>
    get<{ date: string; cutoff: string; rows: Stock[] }>('observe', { ...p, group }),
}
export function backend() {
  return http
}

export type BKConstituentsStatus = 'ok' | 'empty' | 'partial' | 'unavailable'
export interface BKConstituentPacketRow extends QuoteTimes {
  comparable?: boolean
  updated?: boolean
  band?: number
  code: string
  name: string
  price: number | null
  change_pct: number | null
  change: number | null
  volume: number | null
  amount: number | null
  turnover_rate: number | null
  volume_ratio: number | null
  float_mv: number | null
  total_mv: number | null
  /** 动态市盈率（东财 f9） */
  pe: number | null
  /** 市净率（东财 f23） */
  pb: number | null
  main_net: number | null
  main_net_pct: number | null
  /** 涨停价（元）；昨收未知时为 null。口径见后端 market.LimitPriceFor（R-WB-357） */
  limit_price: number | null
  /** 盘中按当日限价推算，盘后读正式池，未知时留空 */
  limit_up: boolean | null
}
export interface BKConstituentsData {
  source_total: number
  fetched: number
  failed_pages: number[] | null
  rows: BKConstituentPacketRow[] | null
}
export interface BKConstituentsPacket {
  layer: 'live' | 'frozen'
  /** 数据来源（C05），如「东财 push2 clist」 */
  provider: string | null
  projection: string
  params: Record<string, unknown>
  /** 源给出的行情时间；缺失时留空，不拿取数时刻顶替 */
  as_of: string | null
  fetched_at: string | null
  status: BKConstituentsStatus
  errors: Record<string, string> | null
  note: string | null
  /** 键是行里的字段名（C04） */
  units: Record<string, string>
  data: BKConstituentsData | null
}
export interface BoardRankResult {
  fetched_at?: string
  /** industry / concept */
  type: string
  /** change / main */
  sort: string
  asc: boolean
  limit: number
  total: number
  rows?: BoardRankRow[] | null
  /** 行情时点（东财 f124） */
  as_of: string
  /** as_of 是否来自行内行情时间；false 时它只是取数时刻，不得当行情时点写进包 */
  as_of_from_rows: boolean
  provider?: string
  status?: PacketStatus
  issues?: { code: string; severity: 'info' | 'warn' | 'error'; detail?: string }[] | null
  tried?: { provider: string; outcome: string; detail?: string; ms: number }[] | null
  error?: string
}
export interface BoardRankRow {
  /** 东财板块代码：BK0475 / BK1036 */
  code: string
  name: string
  price?: number | null
  change_pct?: number | null
  /** 主力净额（元） */
  main_net?: number | null
  /** 主力净占比 % */
  main_pct?: number | null
  up_count?: number | null
  down_count?: number | null
  leader?: string
  leader_code?: string
  leader_pct?: number | null
  super_large_net?: number | null
  large_net?: number | null
  medium_net?: number | null
  small_net?: number | null
}
export interface PoolStock {
  /** 6 位代码（不带交易所前缀，东财池子原样） */
  code: string
  name: string
  price?: number | null
  change_pct?: number | null
  amount?: number | null
  float_mv?: number | null
  turnover?: number | null
  /** 当日连板数（涨停池 lbc）；炸板池不填 */
  board_count?: number | null
  /** 昨日连板数（昨涨停池 ylbc） */
  prev_board?: number | null
  /** 几天几板：几天 */
  days?: number | null
  /** 几天几板：几板 */
  boards?: number | null
  /** 首封时间 HH:MM:SS；没有就是空串 */
  first_seal?: string
  last_seal?: string
  /** 封单金额（元） */
  seal_fund?: number | null
  /** 炸板次数；0 是「没开过板」，null 是取不到 */
  seal_breaks?: number | null
  /** 昨涨停池：今日涨停价 */
  limit_price?: number | null
  /** 昨涨停池：后端确认的今日是否晋级（优先当日涨停池成员 + 分板块涨停价容差） */
  promoted?: boolean | null
  amplitude?: number | null
  /** 东财行业（hybk） */
  industry?: string
  /** 同花顺涨停原因；取不到为空串（展示「—」，不写空串冒充） */
  reason?: string
  board_type?: string
  /** 同花顺封板成功率（%） */
  suc_rate?: number | null
  again?: boolean | null
}
