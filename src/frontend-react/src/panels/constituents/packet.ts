import type {BKConstituentPacketRow, BKConstituentsPacket, BKConstituentsStatus} from '../../core/backend.ts'
import {normalizeCode, num, shortError} from '../../lib/format.ts'
import {lastQuoteTime, normalizeAsOf} from '../../lib/contract.ts'

// 成分股数据包 → 面板行 + 分页状态（纯函数，R-WB-204：口径只在这里落地一次）。
// 状态一律取 Go 包的 status（C10：分页抓取自己报状态，消费者不得从行数推断）；
// unavailable 时包 data=null，行按空处理，界面靠 status + note + errors 说明，不白屏。

export type {BKConstituentsStatus}

export interface ConstituentRow {
  band?:number
  updated?:boolean
  lastTime?:string
  /** 带 sh/sz/bj 前缀（Go 给 6 位纯数字，这里按全站 normalizeCode 归一） */
  code: string
  name: string
  price: number | null
  changePct: number | null
  change: number | null
  volume: number | null
  dealAmount: number | null
  turnover: number | null
  volumeRatio: number | null
  flowMv: number | null
  totalMv: number | null
  /** 动态市盈率（东财 f9） */
  pe: number | null
  /** 市净率（东财 f23） */
  pb: number | null
  mainNet: number | null
  mainNetPct: number | null
  /** 涨停价（元）与是否涨停：后端按涨跌停价判（R-WB-357），前端不再用涨幅阈值反推 */
  limitPrice: number | null
  limitUp?: boolean
}

/** 一次取数的完整结果：行 + 分页状态（快照与界面都只读这一份）。 */
export interface ConstituentsPage {
  status: BKConstituentsStatus
  /** 源报的成分股总数；unavailable 时为 null */
  sourceTotal: number | null
  /** 已取行数（Go 包的 fetched，不拿 rows.length 顶替） */
  fetched: number | null
  failedPages: number[]
  errors: Record<string, string>
  note: string | null
  provider: string | null
  /** 单位表（键是行里的字段名，C04），直接用包里那份 */
  units: Record<string, string>
  asOf: string | null
  fetchedAt: string | null
  rows: ConstituentRow[]
}

const STATUSES: readonly BKConstituentsStatus[] = ['ok', 'empty', 'partial', 'unavailable']

/** 包状态原样取；不认识的取值按 unavailable 处理（界面写明原因，不猜成 ok）。 */
export function statusOf(v: unknown): BKConstituentsStatus {
  return STATUSES.includes(v as BKConstituentsStatus) ? (v as BKConstituentsStatus) : 'unavailable'
}

const rowFrom = (r: BKConstituentPacketRow): ConstituentRow => ({
  code: normalizeCode(String(r.code ?? '')),
  name: String(r.name ?? ''),
  price: num(r.price), band: (r.comparable ?? r.updated !== false) ? r.band : undefined,
  updated: r.updated,
  lastTime: lastQuoteTime(r),
  changePct: num(r.change_pct),
  change: num(r.change),
  volume: num(r.volume),
  dealAmount: num(r.amount),
  turnover: num(r.turnover_rate),
  volumeRatio: num(r.volume_ratio),
  flowMv: num(r.float_mv),
  totalMv: num(r.total_mv),
  pe: num(r.pe),
  pb: num(r.pb),
  mainNet: num(r.main_net),
  mainNetPct: num(r.main_net_pct),
  limitPrice: num(r.limit_price),
  limitUp: r.limit_up ?? undefined,
})

export function pageFromPacket(packet: BKConstituentsPacket | null | undefined): ConstituentsPage {
  const data = packet?.data ?? null
  const rows = Array.isArray(data?.rows) ? (data!.rows as BKConstituentPacketRow[]).map(rowFrom) : []
  const pages = Array.isArray(data?.failed_pages) ? data!.failed_pages.filter(n => typeof n === 'number') : []
  return {
    status: statusOf(packet?.status),
    sourceTotal: typeof data?.source_total === 'number' ? data!.source_total : null,
    fetched: typeof data?.fetched === 'number' ? data!.fetched : null,
    failedPages: pages,
    errors: packet?.errors ?? {},
    note: packet?.note ?? null,
    provider: packet?.provider ?? null,
    units: packet?.units ?? {},
    asOf: normalizeAsOf(packet?.as_of),
    fetchedAt: normalizeAsOf(packet?.fetched_at),
    rows,
  }
}

/** 失败页写成一格：「失败页 2,3」；没有就空串。 */
export const failedPagesText = (pages: number[]): string => (pages.length ? `失败页 ${pages.join(',')}` : '')

/** partial 时页脚/说明用的一句话：已取 / 源共 / 失败页。 */
export function partialText(page: ConstituentsPage): string {
  if (page.sourceTotal != null && page.fetched === page.sourceTotal && page.failedPages.length === 0) {
    const columns = [
      ['price', '现价'], ['changePct', '涨跌幅'], ['change', '涨跌额'], ['volume', '成交量'],
      ['dealAmount', '成交额'], ['turnover', '换手率'], ['volumeRatio', '量比'],
      ['flowMv', '流通市值'], ['totalMv', '总市值'], ['mainNet', '主力净额'],
      ['mainNetPct', '主力净占比'], ['pe', '动态市盈率'], ['pb', '市净率'],
    ] as const
    const missing = columns.flatMap(([key, label]) => {
      const count = page.rows.filter(row => row[key] == null).length
      return count ? [`${label} ${count} 只`] : []
    })
    const detail = missing.length
      ? `缺${missing.slice(0, 3).join('、')}${missing.length > 3 ? `等 ${missing.length} 项` : ''}`
      : page.asOf ? '行情明细未完全返回' : '行情时点未知'
    return `成分已齐 ${page.fetched}/${page.sourceTotal} · ${detail}`
  }
  const total = page.sourceTotal == null ? '源报总数未给' : `源共 ${page.sourceTotal} 只`
  const failed = failedPagesText(page.failedPages)
  return `已取 ${page.rows.length} 只 / ${total}${failed ? ` · ${failed}` : ''}`
}

/** 界面上的两句状态话（视图与快照共用，别处不再写第二份）。 */
export const EMPTY_TEXT = '源确认该板块成分股为零'
export const UNAVAILABLE_TEXT = '成分股数据包不可用'

/** unavailable 时把 errors 拼成一行人话摘要（剥离原始 URL / 英文超时）；没有 errors 返回空串。 */
export function errorsText(errors: Record<string, string>): string {
  return Object.entries(errors).map(([k, v]) => `${k}: ${shortError(v, 48)}`).join(' · ')
}

/** 可点表头排序的键（旧版 7 个可排序列 + 3 个纯展示列）。 */
export const SORT_KEYS = [
  'changePercent', 'dealAmount', 'turnoverRate', 'volumeRatio',
  'flowMarketCap', 'mainNetInflow', 'mainNetInflowPct',
] as const
export type SortKey = (typeof SORT_KEYS)[number]

export const defaultSortKey = (v: unknown): SortKey =>
  (SORT_KEYS as readonly string[]).includes(String(v)) ? (v as SortKey) : 'changePercent'

const valueOf = (r: ConstituentRow, key: SortKey): number | null => {
  switch (key) {
    case 'changePercent': return r.changePct
    case 'dealAmount': return r.dealAmount
    case 'turnoverRate': return r.turnover
    case 'volumeRatio': return r.volumeRatio
    case 'flowMarketCap': return r.flowMv
    case 'mainNetInflow': return r.mainNet
    case 'mainNetInflowPct': return r.mainNetPct
  }
}

/** 旧版 sorted 的同一条规则：降序、未知排最后、真实 0 照常参与。 */
export function sortRows(rows: ConstituentRow[], key: SortKey): ConstituentRow[] {
  return [...rows].sort((a, b) => {
    if (a.updated === false || b.updated === false) return Number(a.updated === false) - Number(b.updated === false)
    const x = valueOf(a, key)
    const y = valueOf(b, key)
    if (x == null && y == null) return 0
    if (x == null) return 1
    if (y == null) return -1
    return y - x
  })
}

/** 名字下面的 6 位代码（旧版 <div class="cd">{{ r.code }}</div>）：去掉交易所前缀只留数字会更省宽，
 *  但旧版显示的是带前缀的完整代码，这里保持一致。 */
export const codeText = (code: string) => code
