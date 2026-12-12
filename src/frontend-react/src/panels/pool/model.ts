// 池子快照的纯换算（R-WB-054 迁移序 7/8）：涨停池与短线情绪共用一份 GetPoolSnapshot 投影，
// 这里只做「wire 形状 → 视图行 / 筛选 / 排序 / 情绪分桶」，不碰取数与 React，node --experimental-strip-types 可直接跑。
//
// 未知与真实空分开（Go 侧 *T 取不到就不下发）：
//  - 未知 → null：显示「—」，排序时永远排末位（不参与排序），「首板 / 连板」筛选里也不计；
//  - 真实 0 → 0：照常显示、照常排序（炸板次数 0 = 当天没开过板，是有效信息）。
// 某池没取到（errors 里有它）时，counts 里对应的 0 是「没取到」而不是「0 家」，视图必须按 errors 显示「—」。

import {planColumns, STOCK_NAME_BADGED_MIN_BOX, type TableColPlan, type TableColSpec} from '../../lib/tableCols.ts'
import {normalizeAsOf, num} from '../../lib/contract.ts'
import {fmtMoney, fmtPct, fmtPrice, fmtRate, footProvenance, parseAsOf, shortDate} from '../../lib/format.ts'
import {SCREEN_PRESETS, whyText, type ScreenRowWire} from '../../core/poolScreen.ts'
import {POOL_CHANGE_COLUMN, POOL_NAME_COLUMN, POOL_PRICE_COLUMN} from './rowDisplay.ts'

export {boardText, daysText, promoteText, timeText} from './rowDisplay.ts'

// —— 入参（与 Go data.PoolSnapshot 的 json 形状逐字对齐；只声明本模块用到的字段）——

export interface PoolStockIn {
  code?: string
  name?: string
  price?: number | null
  change_pct?: number | null
  amount?: number | null
  float_mv?: number | null
  turnover?: number | null
  board_count?: number | null
  prev_board?: number | null
  days?: number | null
  boards?: number | null
  first_seal?: string
  last_seal?: string
  seal_fund?: number | null
  seal_breaks?: number | null
  limit_price?: number | null
  promoted?: boolean | null
  amplitude?: number | null
  industry?: string
  reason?: string
  board_type?: string
  suc_rate?: number | null
  again?: boolean | null
}

export interface LadderStepIn {
  boards?: number
  count?: number
  names?: string[]
  codes?: string[]
}

export interface PromotionRowIn {
  prev_board?: number
  total?: number
  promoted?: number
  rate?: number
  avg_change?: number
  red_rate?: number
}

export interface PoolCountsIn {
  zt?: number
  zb?: number
  dt?: number
  yzt?: number
  first_board?: number
  lian_ban?: number
  yzt_promoted?: number
  yzt_broken?: number
  seal_rate?: number
  break_rate?: number
  max_board?: number
  max_names?: string[]
  y_rate?: number
  y_avg_change?: number
  y_red_rate?: number
}

export interface PoolSealStructureIn {
  unopened?: number
  re_sealed?: number
  broken?: number | null
  unknown?: number
  known?: number
  one_word_count?: number
  one_word_names?: string[] | null
}

export interface PoolFirstSealBucketsIn {
  before_0935?: number
  '0935_1030'?: number
  '1030_1300'?: number
  after_1300?: number
  unknown?: number
  known?: number
}

export interface PoolYztOutcomeIn {
  total?: number
  limit_up?: number
  red?: number
  green?: number
  limit_down?: number
  big_loss?: number
  drop5?: number | null
  limit_or_drop98?: number | null
  avg_pct?: number | null
  red_rate?: number | null
}

export interface PoolStockBriefIn {
  code?: string
  name?: string
  boards?: number
  board_type?: string
  first_seal?: string
  seal_fund?: number | null
  seal_fund_wan?: number | null
  reason?: string
}

export interface PoolThemeGroupIn {
  name?: string
  count?: number
  share_pct?: number
  max_board?: number | null
  amount?: number | null
  leader_code?: string
  leader_name?: string
  codes?: string[] | null
}

export interface PoolIndustryGroupIn {
  name?: string
  count?: number
  share_pct?: number
}

export interface PoolPromotionRungIn {
  boards?: number
  label?: string
  today_count?: number
  prev_base_count?: number | null
  promo_rate?: number | null
  prev_avg_pct?: number | null
  names?: string[] | null
  codes?: string[] | null
}

export interface PoolLadderThemeIn {
  name?: string
  count?: number
  max_board?: number
  codes?: string[] | null
}

export interface PoolDerivedIn {
  seal_structure?: PoolSealStructureIn | null
  first_seal_buckets?: PoolFirstSealBucketsIn | null
  yzt_outcome?: PoolYztOutcomeIn | null
  themes?: PoolThemeGroupIn[] | null
  top3_theme_share_pct?: number | null
  theme_missing_count?: number
  theme_unavailable?: boolean
  industries?: PoolIndustryGroupIn[] | null
  top3_industry_share_pct?: number | null
  industry_missing_count?: number
  seal_king?: PoolStockBriefIn | null
  high_board_stocks?: PoolStockBriefIn[] | null
  promotion_rungs?: PoolPromotionRungIn[] | null
  ladder_themes?: PoolLadderThemeIn[] | null
}

export interface PoolSourceIn {
  layer?: 'live' | 'frozen'
  provider?: string
  fetched_at?: string
}

export interface PoolSource {
  layer: 'live' | 'frozen' | null
  provider: string | null
  fetchedAt: string | null
}

export interface PoolIssueIn {
  code?: string
  severity?: string
  detail?: string
}

export interface PoolSnapshotIn extends PoolSourceIn {
  date?: string
  requested_date?: string
  note?: string
  status?: string
  issues?: PoolIssueIn[] | null
  counts?: PoolCountsIn | null
  ladder?: LadderStepIn[] | null
  promotion?: PromotionRowIn[] | null
  derived?: PoolDerivedIn | null
  zt?: PoolStockIn[] | null
  zb?: PoolStockIn[] | null
  dt?: PoolStockIn[] | null
  yzt?: PoolStockIn[] | null
  errors?: Record<string, string> | null
}

// —— 视图行（驼峰）——

export interface PoolRow {
  /** 6 位代码，东财池子原样（不带交易所前缀；联动/自选前用 normalizeCode 补） */
  code: string
  name: string
  price: number | null
  changePct: number | null
  amount: number | null
  floatMv: number | null
  turnover: number | null
  amplitude: number | null
  boardCount: number | null
  prevBoard: number | null
  days: number | null
  boards: number | null
  firstSeal: string
  lastSeal: string
  sealFund: number | null
  sealBreaks: number | null
  limitPrice: number | null
  /** 后端确认的昨涨停今日晋级状态（null 表示未知） */
  promoted: boolean | null
  industry: string | null
  reason: string | null
  boardType: string | null
  sucRate: number | null
  /** 命名筛选的命中依据（协议原始串，与单测契约一致）；不是筛选中为空串 */
  why: string
  /** 表格「依据」列的人类可读中文表达 */
  whyDisplay?: string
}

export interface LadderItem {
  boards: number
  count: number
  names: string[]
  codes: string[]
}

export interface PromoItem {
  prevBoard: number
  total: number
  promoted: number
  rate: number
  avgChange: number
  redRate: number
}

export interface PoolCountsData {
  zt: number | null
  zb: number | null
  dt: number | null
  yzt: number | null
  firstBoard: number | null
  lianBan: number | null
  yztPromoted: number | null
  yztBroken: number | null
  sealRate: number | null
  breakRate: number | null
  maxBoard: number | null
  maxNames: string[]
  yRate: number | null
  yAvg: number | null
  yRed: number | null
}

export interface PoolStockBriefData {
  code: string
  name: string
  boards: number
  boardType: string | null
  firstSeal: string
  sealFund: number | null
  sealFundWan: number | null
  reason: string | null
}

export interface PoolThemeItemData {
  name: string
  count: number
  sharePct: number
  maxBoard: number | null
  amount: number | null
  leaderCode: string
  leaderName: string
  codes: string[]
}

export interface PoolIndustryItemData {
  name: string
  count: number
  sharePct: number
}

export interface PoolYztOutcomeData {
  total: number
  limitUp: number
  red: number
  green: number
  limitDown: number
  bigLoss: number
  drop5: number | null
  limitOrDrop98: number | null
  avgPct: number | null
  redRate: number | null
}

export interface PoolPromotionRungData {
  boards: number
  label: string
  todayCount: number
  prevBaseCount: number | null
  promoRate: number | null
  prevAvgPct: number | null
  names: string[]
  codes: string[]
}

export interface PoolLadderThemeData {
  name: string
  count: number
  maxBoard: number
  codes: string[]
}

/** 后端单一衍生读数（直接映射 Go market.PoolDerived，前端不重算任何统计指标）。 */
export interface PoolDerivedData {
  sealStructure: (SealStructure & {oneWordCount: number; oneWordNames: string[]}) | null
  firstSealBuckets: number[] | null
  yztOutcome: PoolYztOutcomeData | null
  themes: PoolThemeItemData[]
  top3ThemeSharePct: number | null
  themeMissingCount: number
  themeUnavailable: boolean
  industries: PoolIndustryItemData[]
  top3IndustrySharePct: number | null
  industryMissingCount: number
  sealKing: PoolStockBriefData | null
  highBoardStocks: PoolStockBriefData[]
  promotionRungs: PoolPromotionRungData[]
  ladderThemes: PoolLadderThemeData[]
}

export interface PoolData extends PoolSource {
  /** 最近交易日 YYYYMMDD；取不到为 null */
  date: string | null
  requestedDate: string | null
  note: string | null
  /** 后端解析器五态：ok / empty / partial / stale / unavailable */
  status: string | null
  /** 后端结构化 issues 拼接说明 */
  issueText: string | null
  counts: PoolCountsData
  ladder: LadderItem[]
  promotion: PromoItem[]
  derived: PoolDerivedData | null
  zt: PoolRow[]
  zb: PoolRow[]
  dt: PoolRow[]
  yzt: PoolRow[]
  /** 池名 → 失败原文。键是 ZT / ZB / DT / YZT / THS；空对象表示四池与增补都取到 */
  errors: Record<string, string>
}

/** 池名 → 中文（页脚与报错用）。 */
export const POOL_NAMES: Record<string, string> = {ZT: '涨停池', ZB: '炸板池', DT: '跌停池', YZT: '昨涨停池', THS: '同花顺增补', date: '数据日期'}

export function poolName(k: string): string {
  return POOL_NAMES[k] ?? k
}

function text(v: unknown): string | null {
  const s = String(v ?? '').trim()
  return s || null
}

/** 采集时点只认来源给出的完整日期时间。行情交易日不能用来补采集日期。 */
export function poolSourceOf(raw: PoolSourceIn | null | undefined): PoolSource {
  const fetchedAt = normalizeAsOf(raw?.fetched_at)
  return {
    layer: raw?.layer === 'live' || raw?.layer === 'frozen' ? raw.layer : null,
    provider: text(raw?.provider),
    fetchedAt: fetchedAt?.includes(' ') ? fetchedAt : null,
  }
}

export function poolProviderLabel(provider: string | null | undefined, sep = '+'): string | null {
  const s = (provider ?? '').trim()
  if (!s) return null
  return s.split('+').map(name => {
    if (name === 'eastmoney-push2ex') return '东财'
    if (name === 'ths-limit_up_pool') return '同花顺'
    return name
  }).join(sep)
}

/** 页脚常驻摘要：与分时、板块成分股统一为「来源 · 日期」；缺来源时保留已知数据日在前并合并为一句「来源未记录」。 */
export function poolFootLabel(source: PoolSource, date?: string | null): string {
  const day = normalizeAsOf(date)
  const provider = poolProviderLabel(source.provider, '+')
  const stamp = day ? (source.layer === 'frozen' ? `归档 ${day}` : day) : null
  return footProvenance(provider, stamp, '日期未知')
}

export function poolSourceLine(source: PoolSource, date?: string | null, compact = false): string {
  if (compact) return poolFootLabel(source, date)
  const day = normalizeAsOf(date)
  const provider = poolProviderLabel(source.provider, '、')
  const layer = source.layer === 'frozen' ? '归档' : source.layer === 'live' ? '在线' : null
  const parts: string[] = []
  if (layer) parts.push(layer)
  parts.push(day ? '数据日 ' + day : '数据日期未知')
  if (provider) parts.push(provider)
  if (source.fetchedAt) parts.push('采集于 ' + source.fetchedAt)
  if (!layer && !provider && !source.fetchedAt) parts.push('来源与采集时间未记录')
  else if (!layer || !provider) parts.push('来源信息未完整记录')
  else if (!source.fetchedAt) parts.push('采集时间未记录')
  return parts.join(' · ')
}

export const POOL_ERROR_KEYS = {zt: 'ZT', zb: 'ZB', dt: 'DT', yzt: 'YZT'} as const

export function unknownPools(data: PoolData): string[] {
  return Object.values(POOL_ERROR_KEYS).filter(key => !!data.errors[key])
}

export function poolCountsPacket(d: PoolData) {
  const c = d.counts
  const zt = !d.errors.ZT
  const zb = !d.errors.ZB
  const yzt = !d.errors.YZT
  return {
    zt: zt ? c.zt : null,
    zb: zb ? c.zb : null,
    dt: d.errors.DT ? null : c.dt,
    yzt: yzt ? c.yzt : null,
    lian_ban: zt ? c.lianBan : null,
    seal_rate: zt && zb ? c.sealRate : null,
    break_rate: zt && zb ? c.breakRate : null,
    max_board: zt ? c.maxBoard : null,
    max_names: zt ? c.maxNames : null,
    y_rate: yzt ? c.yRate : null,
    y_avg_change: yzt ? c.yAvg : null,
    y_red_rate: yzt ? c.yRed : null,
  }
}

export function rowFrom(r: PoolStockIn): PoolRow {
  return {
    code: String(r?.code ?? '').trim(),
    name: String(r?.name ?? '').trim(),
    price: num(r?.price),
    changePct: num(r?.change_pct),
    amount: num(r?.amount),
    floatMv: num(r?.float_mv),
    turnover: num(r?.turnover),
    amplitude: num(r?.amplitude),
    boardCount: num(r?.board_count),
    prevBoard: num(r?.prev_board),
    days: num(r?.days),
    boards: num(r?.boards),
    firstSeal: String(r?.first_seal ?? '').trim(),
    lastSeal: String(r?.last_seal ?? '').trim(),
    sealFund: num(r?.seal_fund),
    sealBreaks: num(r?.seal_breaks),
    limitPrice: num(r?.limit_price),
    promoted: typeof r?.promoted === 'boolean' ? r.promoted : null,
    industry: text(r?.industry),
    reason: text(r?.reason),
    boardType: text(r?.board_type),
    sucRate: num(r?.suc_rate),
    why: '',
  }
}

function rowsOf(v: PoolStockIn[] | null | undefined): PoolRow[] {
  return Array.isArray(v) ? v.map(rowFrom) : []
}

const WHY_FIELD_LABELS: Record<string, string> = {
  price: '现价',
  change_pct: '涨幅',
  amount: '成交额',
  float_mv: '流通市值',
  turnover: '换手',
  amplitude: '振幅',
  suc_rate: '封板率',
  seal_fund: '封单',
  limit_price: '涨停价',
  board_count: '连板',
  prev_board: '昨板',
  days: '天数',
  boards: '板数',
  seal_breaks: '开板',
  first_seal: '首封',
  last_seal: '末封',
  industry: '行业',
  reason: '原因',
  board_type: '形态',
}

/** 把机器可读的 why 字典转成表格里一眼读懂的中文依据（不再直接裸露 prev_board=4 这类字段名）。 */
export function formatScreenWhy(why: Record<string, unknown> | null | undefined, fallback = ''): string {
  if (!why || !Object.keys(why).length) return fallback
  const dates = Array.isArray(why.hit_dates) ? why.hit_dates.map(d => shortDate(String(d)) || String(d)).filter(Boolean) : []
  const maxB = num(why.max_boards)
  if (maxB != null) {
    return `最高 ${Math.round(maxB)} 板${dates.length ? `（${dates.join('、')}）` : ''}`
  }
  if (dates.length && Object.keys(why).length === 1) {
    return `炸板日 ${dates.join('、')}`
  }
  const dayPrefix = typeof why.date === 'string' && why.date ? `${shortDate(why.date)} ` : ''
  const holdSec = num(why.seal_seconds)
  const breaks = num(why.seal_breaks)
  if (holdSec != null) {
    const mins = Math.max(1, Math.round(holdSec / 60))
    return `${dayPrefix}${breaks != null ? `开板 ${Math.round(breaks)} 次 · ` : ''}封板耗时 ${mins} 分钟`
  }
  if (why.date && (why.first_seal || breaks != null)) {
    const parts: string[] = []
    if (why.first_seal) parts.push(`首封 ${String(why.first_seal).slice(0, 5)}`)
    if (breaks != null) parts.push(`开板 ${Math.round(breaks)} 次`)
    return `${dayPrefix}${parts.join(' · ')}`.trim()
  }
  const prevB = num(why.prev_board)
  const lim = num(why.limit_price)
  const px = num(why.price)
  if (prevB != null && lim != null && px != null) {
    return `${prevB === 1 ? '昨首板' : `昨 ${Math.round(prevB)} 板`} · 未封涨停价 ${fmtPrice(lim)}`
  }
  if (prevB != null && Object.keys(why).length === 1) {
    return prevB === 1 ? '昨首板' : `昨 ${Math.round(prevB)} 板`
  }
  return Object.entries(why).map(([k, v]) => {
    const label = WHY_FIELD_LABELS[k] ?? k
    const n = num(v)
    if (k === 'prev_board') return n === 1 ? '昨首板' : `昨 ${n ?? v} 板`
    if (k === 'board_count') return n === 1 ? '首板' : `${n ?? v} 板`
    if (k === 'amount' || k === 'float_mv' || k === 'seal_fund') return `${label} ${fmtMoney(n)}`
    if (k === 'change_pct') return `${label} ${fmtPct(n)}`
    if (k === 'turnover' || k === 'amplitude') return `${label} ${fmtRate(n)}`
    if (k === 'first_seal' || k === 'last_seal') return `${label} ${String(v ?? '').slice(0, 5)}`
    if (k === 'seal_breaks') return `开板 ${n ?? v} 次`
    if (Array.isArray(v)) return `${label} ${v.map(String).join('、')}`
    return `${label} ${String(v ?? '')}`
  }).join(' · ')
}

/** 命名筛选结果 → 视图行（保留协议级 why，同时生成人话版 whyDisplay 供表格列展示）。 */
export function screenRowsToPoolRows(rows: ScreenRowWire[]): PoolRow[] {
  return rows.map(r => {
    const rawWhy = whyText(r.why)
    return {...rowFrom(r), why: rawWhy, whyDisplay: formatScreenWhy(r.why, rawWhy)}
  })
}

function stockBriefFrom(b: PoolStockBriefIn | null | undefined): PoolStockBriefData | null {
  if (!b) return null
  const code = String(b.code ?? '').trim()
  const name = String(b.name ?? '').trim()
  if (!code && !name) return null
  return {
    code,
    name,
    boards: num(b.boards) ?? 0,
    boardType: text(b.board_type),
    firstSeal: String(b.first_seal ?? '').trim(),
    sealFund: num(b.seal_fund),
    sealFundWan: num(b.seal_fund_wan),
    reason: text(b.reason),
  }
}

function derivedFrom(raw: PoolDerivedIn | null | undefined): PoolDerivedData | null {
  if (!raw || typeof raw !== 'object') return null
  const ss = raw.seal_structure
  const sealStructureData = ss
    ? {
        open: num(ss.unopened) ?? 0,
        back: num(ss.re_sealed) ?? 0,
        broken: num(ss.broken),
        unknown: num(ss.unknown) ?? 0,
        known: num(ss.known) ?? 0,
        oneWordCount: num(ss.one_word_count) ?? 0,
        oneWordNames: Array.isArray(ss.one_word_names) ? ss.one_word_names.map(String) : [],
      }
    : null
  const fs = raw.first_seal_buckets
  const firstSealBuckets = fs && (num(fs.known) ?? 0) > 0
    ? [
        num(fs.before_0935) ?? 0,
        num(fs['0935_1030']) ?? 0,
        num(fs['1030_1300']) ?? 0,
        num(fs.after_1300) ?? 0,
      ]
    : null
  const yo = raw.yzt_outcome
  const yztOutcome: PoolYztOutcomeData | null = yo
    ? {
        total: num(yo.total) ?? 0,
        limitUp: num(yo.limit_up) ?? 0,
        red: num(yo.red) ?? 0,
        green: num(yo.green) ?? 0,
        limitDown: num(yo.limit_down) ?? 0,
        bigLoss: num(yo.big_loss) ?? 0,
        drop5: num(yo.drop5),
        limitOrDrop98: num(yo.limit_or_drop98),
        avgPct: num(yo.avg_pct),
        redRate: num(yo.red_rate),
      }
    : null
  const themes: PoolThemeItemData[] = (Array.isArray(raw.themes) ? raw.themes : [])
    .map(g => ({
      name: String(g?.name ?? '').trim(),
      count: num(g?.count) ?? 0,
      sharePct: num(g?.share_pct) ?? 0,
      maxBoard: num(g?.max_board),
      amount: num(g?.amount),
      leaderCode: String(g?.leader_code ?? '').trim(),
      leaderName: String(g?.leader_name ?? '').trim(),
      codes: Array.isArray(g?.codes) ? g!.codes!.map(String) : [],
    }))
    .filter(g => g.name !== '' && g.count > 0)
  const industries: PoolIndustryItemData[] = (Array.isArray(raw.industries) ? raw.industries : [])
    .map(g => ({
      name: String(g?.name ?? '').trim(),
      count: num(g?.count) ?? 0,
      sharePct: num(g?.share_pct) ?? 0,
    }))
    .filter(g => g.name !== '' && g.count > 0)
  const highBoardStocks = (Array.isArray(raw.high_board_stocks) ? raw.high_board_stocks : [])
    .map(stockBriefFrom)
    .filter((x): x is PoolStockBriefData => x != null)
  const promotionRungs: PoolPromotionRungData[] = (Array.isArray(raw.promotion_rungs) ? raw.promotion_rungs : [])
    .map(r => ({
      boards: num(r?.boards) ?? 0,
      label: String(r?.label ?? '').trim(),
      todayCount: num(r?.today_count) ?? 0,
      prevBaseCount: num(r?.prev_base_count),
      promoRate: num(r?.promo_rate),
      prevAvgPct: num(r?.prev_avg_pct),
      names: Array.isArray(r?.names) ? r!.names!.map(String) : [],
      codes: Array.isArray(r?.codes) ? r!.codes!.map(String) : [],
    }))
    .filter(r => r.boards > 0)
  const ladderThemes: PoolLadderThemeData[] = (Array.isArray(raw.ladder_themes) ? raw.ladder_themes : [])
    .map(t => ({
      name: String(t?.name ?? '').trim(),
      count: num(t?.count) ?? 0,
      maxBoard: num(t?.max_board) ?? 0,
      codes: Array.isArray(t?.codes) ? t!.codes!.map(String) : [],
    }))
    .filter(t => t.name !== '' && t.count > 0)
  return {
    sealStructure: sealStructureData,
    firstSealBuckets,
    yztOutcome,
    themes,
    top3ThemeSharePct: num(raw.top3_theme_share_pct),
    themeMissingCount: num(raw.theme_missing_count) ?? 0,
    themeUnavailable: Boolean(raw.theme_unavailable),
    industries,
    top3IndustrySharePct: num(raw.top3_industry_share_pct),
    industryMissingCount: num(raw.industry_missing_count) ?? 0,
    sealKing: stockBriefFrom(raw.seal_king),
    highBoardStocks,
    promotionRungs,
    ladderThemes,
  }
}

/** 一份快照 → 视图数据。errors 原样透传（键 ZT/ZB/DT/YZT），不在这里把「没取到」翻成空数组的意义。 */
export function snapshotFrom(raw: PoolSnapshotIn | null | undefined): PoolData {
  const c = raw?.counts ?? {}
  const date = normalizeAsOf(raw?.date)
  const errors = raw?.errors && typeof raw.errors === 'object' ? {...raw.errors} : {}
  for (const tab of POOL_TABS) {
    const key = POOL_ERROR_KEYS[tab]
    if (!Array.isArray(raw?.[tab]) && !errors[key]) errors[key] = '响应未给出池子行'
  }
  const issueText = Array.isArray(raw?.issues)
    ? raw!.issues!.map(i => String(i?.detail ?? '').trim()).filter(Boolean).join('；') || null
    : null
  return {
    ...poolSourceOf(raw),
    date: date && !date.includes(' ') ? date.replaceAll('-', '') : null,
    requestedDate: text(raw?.requested_date),
    note: text(raw?.note),
    status: text(raw?.status),
    issueText,
    counts: {
      zt: num(c.zt),
      zb: num(c.zb),
      dt: num(c.dt),
      yzt: num(c.yzt),
      firstBoard: num(c.first_board),
      lianBan: num(c.lian_ban),
      yztPromoted: num(c.yzt_promoted),
      yztBroken: num(c.yzt_broken),
      sealRate: num(c.seal_rate),
      breakRate: num(c.break_rate),
      maxBoard: num(c.max_board),
      maxNames: Array.isArray(c.max_names) ? c.max_names.map(n => String(n).trim()).filter(Boolean) : [],
      yRate: num(c.y_rate),
      yAvg: num(c.y_avg_change),
      yRed: num(c.y_red_rate),
    },
    ladder: (Array.isArray(raw?.ladder) ? raw!.ladder! : []).map(s => ({
      boards: num(s?.boards) ?? 0,
      count: num(s?.count) ?? 0,
      names: Array.isArray(s?.names) ? s!.names!.map(String) : [],
      codes: Array.isArray(s?.codes) ? s!.codes!.map(String) : [],
    })).filter(s => s.boards > 0),
    promotion: (Array.isArray(raw?.promotion) ? raw!.promotion! : []).map(p => ({
      prevBoard: num(p?.prev_board) ?? 0,
      total: num(p?.total) ?? 0,
      promoted: num(p?.promoted) ?? 0,
      rate: num(p?.rate) ?? 0,
      avgChange: num(p?.avg_change) ?? 0,
      redRate: num(p?.red_rate) ?? 0,
    })),
    derived: derivedFrom(raw?.derived),
    zt: rowsOf(raw?.zt),
    zb: rowsOf(raw?.zb),
    dt: rowsOf(raw?.dt),
    yzt: rowsOf(raw?.yzt),
    errors,
  }
}

// —— 涨停池：页签 / 筛选 / 排序 ——

/** 四个池子页签：涨停 / 炸板 / 昨涨停今日表现 / 跌停（FR-02）。 */
export type PoolTab = 'zt' | 'zb' | 'yzt' | 'dt'
export const POOL_TABS: readonly PoolTab[] = ['zt', 'zb', 'yzt', 'dt']
export type Seg = 'all' | 'first' | 'lb'
export type SortKey = 'name' | 'change_pct' | 'price' | 'board' | 'prev_board' | 'first' | 'last' | 'amplitude' | 'seal' | 'breaks' | 'turnover' | 'amount' | 'float_mv'

export function poolTabOf(v: unknown): PoolTab {
  return v === 'zb' || v === 'yzt' || v === 'dt' ? v : 'zt'
}

export function segOf(v: unknown): Seg {
  return v === 'first' || v === 'lb' ? v : 'all'
}

export function isSortKey(v: unknown): v is SortKey {
  return v === 'name' || v === 'change_pct' || v === 'price' || v === 'board' || v === 'prev_board' ||
    v === 'first' || v === 'last' || v === 'amplitude' || v === 'seal' || v === 'breaks' ||
    v === 'turnover' || v === 'amount' || v === 'float_mv'
}

/** 没点过表头时的默认排序：涨停按连板降序，炸板按首封升序（越早越强），
 *  昨涨停按今日涨幅降序，跌停按跌幅降序（最惨的在上）。 */
export function defaultSort(tab: PoolTab): {key: SortKey; asc: boolean} {
  switch (tab) {
    case 'zb': return {key: 'first', asc: true}
    case 'yzt': return {key: 'change_pct', asc: false}
    case 'dt': return {key: 'change_pct', asc: true}
    default: return {key: 'board', asc: false}
  }
}

export type YztSeg = 'all' | 'promoted' | 'broken' | 'first' | 'lb'

export function yztSegOf(v: unknown): YztSeg {
  return v === 'promoted' || v === 'broken' || v === 'first' || v === 'lb' ? v : 'all'
}

/** 首板 = board_count 恰好 1；连板 = board_count ≥ 2；未知（null）只出现在「全部」里，不冒充首板。 */
export function filterRows(rows: PoolRow[], seg: Seg): PoolRow[] {
  if (seg === 'all') return rows
  if (seg === 'first') return rows.filter(r => r.boardCount === 1)
  return rows.filter(r => r.boardCount != null && r.boardCount >= 2)
}

/** 昨涨停池内切分：优先读后端 promoted 标记（仅旧样例回退现价与涨停价比较）；缺字段不归入晋级或断板。 */
export function filterYztRows(rows: PoolRow[], seg: YztSeg): PoolRow[] {
  if (seg === 'all') return rows
  const isPromoted = (r: PoolRow): boolean | null => {
    if (r.promoted != null) return r.promoted
    if (r.price != null && r.limitPrice != null) return r.price >= r.limitPrice - 0.005
    return null
  }
  if (seg === 'promoted') return rows.filter(r => isPromoted(r) === true)
  if (seg === 'broken') return rows.filter(r => isPromoted(r) === false)
  if (seg === 'first') return rows.filter(r => r.prevBoard === 1)
  return rows.filter(r => r.prevBoard != null && r.prevBoard >= 2)
}

function sortValue(r: PoolRow, key: SortKey): string | number | null {
  switch (key) {
    case 'name': return r.name || null
    case 'change_pct': return r.changePct
    case 'price': return r.price
    case 'board': return r.boardCount
    case 'prev_board': return r.prevBoard
    case 'first': return r.firstSeal || null
    case 'last': return r.lastSeal || null
    case 'amplitude': return r.amplitude
    case 'seal': return r.sealFund
    case 'breaks': return r.sealBreaks
    case 'turnover': return r.turnover
    case 'amount': return r.amount
    case 'float_mv': return r.floatMv
  }
}

/** 排序：缺值永远排末位（与升降序无关，卡面「缺值排末、不参与排序」）；
 *  值相同按首封时间升序、再按代码升序，保证每次渲染顺序一致。 */
export function sortRows(rows: PoolRow[], key: SortKey, asc: boolean): PoolRow[] {
  const out = [...rows]
  out.sort((a, b) => {
    const x = sortValue(a, key)
    const y = sortValue(b, key)
    if (x == null && y == null) return tie(a, b)
    if (x == null) return 1
    if (y == null) return -1
    if (x !== y) {
      if (typeof x === 'string' && typeof y === 'string') return asc ? x.localeCompare(y, 'zh') : y.localeCompare(x, 'zh')
      return asc ? (x as number) - (y as number) : (y as number) - (x as number)
    }
    return tie(a, b)
  })
  return out
}

function tie(a: PoolRow, b: PoolRow): number {
  const t = (a.firstSeal || '99:99:99').localeCompare(b.firstSeal || '99:99:99')
  return t !== 0 ? t : a.code.localeCompare(b.code)
}

/** 一次算好：页签取行 → 对应池内切分（涨停按首/连板，昨涨停按晋级/断板/昨板）→ 表头排序。 */
export function viewRows(d: PoolData | null, tab: PoolTab, seg: Seg, key: SortKey, asc: boolean, yztSeg: YztSeg = 'all'): PoolRow[] {
  if (!d) return []
  const src = d[tab] ?? []
  const filtered = tab === 'zt' ? filterRows(src, seg) : tab === 'yzt' ? filterYztRows(src, yztSeg) : src
  return sortRows(filtered, key, asc)
}

// —— 列与降列（R-WB-195：首列先保可读宽度；R-WB-196：先挤列宽，压到底才整列去掉）——
// 列宽与保留顺序交给公共列预算 lib/tableCols.ts：名称列是主列，其余列按各自宽度加入；
// 容器变窄时先按优先级把各列压到最小可读宽，压到底再从列尾整列收起（成交额/换手排在首封之后，先收它们）。
// 旧写法是每列一个 @min-[Npx] 阈值，谁也不预留名称列的宽度，中间某档名称只剩一个字（现象见 R-WB-195）。

export interface PoolColumn {
  key: string
  label: string
  /** 固定列宽（px），也是这一列的期望宽；名称列不写——它是主列，吸收剩余宽度并先保 mainMin */
  width?: number
  /** 最小可读宽（px，border-box）：声明了就是可压缩列，窄格先压到它、压到底才收列（R-WB-196）。
   *  数字列按「池子里最长的那种值整段读完」实测（字号 11.5px，如 +20.00% / 12800.00亿），
   *  压到 min 时数字仍然完整；行业/涨停原因这类文字列允许省略号，min 是能认出写的是什么的最小宽（自定）。 */
  min?: number
  /** 主列底线（px，border-box）：4 个汉字 + 单元格内边距，按最长的常见股票名实测 */
  mainMin?: number
  /** 收列顺序：数值大的先让位；缺省按数组顺序（越靠后越先收） */
  keep?: number
  left?: boolean
  sort?: SortKey
  title?: string
  /** 这一列出现在哪些页签；不写 = 四个页签都出现 */
  tabs?: readonly PoolTab[]
}

const inTab = (c: PoolColumn, tab: PoolTab): boolean => !c.tabs || c.tabs.includes(tab)

// 列序与收列顺序（优先保住横向比较的核心数字）：
// 名称 → 涨幅 → 连板(/昨板/晋级) → 首封 → 现价 → 封单 → 成交额 → 流通市值 → 换手 → 末封 → 炸板 → 行业 → 涨停原因 → 形态 → 振幅。
// 空间紧时从右侧次要辅助列（振幅/形态/原因/行业）先收起，留下的金额与比率列保证完整显示不截断。
export const POOL_COLUMNS: readonly PoolColumn[] = [
  POOL_NAME_COLUMN,
  POOL_CHANGE_COLUMN,
  {key: 'board', label: '连板', width: 72, min: 66, left: true, sort: 'board', tabs: ['zt']},
  {key: 'prev_board', label: '昨板', width: 60, min: 56, sort: 'prev_board', title: '昨日连板数', tabs: ['yzt']},
  {key: 'promote', label: '晋级', width: 52, min: 48, left: true, title: '今日是否封住涨停（现价 ≥ 涨停价）', tabs: ['yzt']},
  {key: 'first', label: '首封', width: 52, min: 48, sort: 'first', title: '首次封涨停时间', tabs: ['zt', 'zb', 'yzt']},
  POOL_PRICE_COLUMN,
  {key: 'seal', label: '封单', width: 78, min: 74, sort: 'seal', title: '封单金额（元）', tabs: ['zt', 'dt']},
  {key: 'amount', label: '成交额', width: 78, min: 72, sort: 'amount'},
  {key: 'float_mv', label: '流通市值', width: 86, min: 82, sort: 'float_mv'},
  {key: 'turnover', label: '换手', width: 62, min: 58, sort: 'turnover'},
  {key: 'last', label: '末封', width: 52, min: 48, sort: 'last', title: '最后一次封涨停时间', tabs: ['zt', 'zb', 'yzt', 'dt']},
  {key: 'breaks', label: '炸板', width: 46, min: 42, sort: 'breaks', title: '当日炸板次数', tabs: ['zt', 'zb']},
  {key: 'industry', label: '行业', width: 72, min: 60, left: true, title: '东财行业'},
  {key: 'reason', label: '涨停原因', width: 132, min: 88, left: true, title: '同花顺涨停原因', tabs: ['zt']},
  {key: 'board_type', label: '形态', width: 56, min: 48, left: true, title: '同花顺板型（一字 / T 字 / 换手）', tabs: ['zt']},
  {key: 'amplitude', label: '振幅', width: 62, min: 58, sort: 'amplitude', title: '当日振幅', tabs: ['zt', 'zb', 'yzt', 'dt']},
]

/** 命名筛选结果：在涨停页签的核心列后挂上「依据」列（why），去掉涨停原因/流通市值/形态/振幅。 */
const SCREEN_KEYS = ['name', 'change_pct', 'board', 'first', 'price', 'seal', 'amount', 'turnover', 'last', 'breaks', 'industry', 'board_type'] as const
export const SCREEN_COLUMNS: readonly PoolColumn[] = [
  ...POOL_COLUMNS.filter(c => (SCREEN_KEYS as readonly string[]).includes(c.key)),
  {key: 'why', label: '依据', width: 150, min: 80, keep: 2, left: true, title: '命中依据'},
]

export interface PoolColumns {
  /** 按列序排好的可见列 */
  cols: PoolColumn[]
  /** 这一档放不下的列 key */
  hidden: string[]
  /** 名称列分到的宽度（px） */
  flexW: number
}

/** 某一页签有哪些列（按 POOL_COLUMNS 的列序）。 */
export function tabColumns(tab: PoolTab): PoolColumn[] {
  return POOL_COLUMNS.filter(c => inTab(c, tab))
}

function planFor(cols: readonly PoolColumn[]): TableColPlan {
  const specs = cols.map((c, i): TableColSpec => c.mainMin != null
    ? {key: c.key, main: true}
    : {key: c.key, width: c.width!, keep: c.keep ?? i + 1, ...(c.min != null ? {min: c.min} : {})})
  return planColumns(specs, {mainMin: cols.find(c => c.mainMin != null)?.mainMin ?? STOCK_NAME_BADGED_MIN_BOX})
}

/** 四个页签各一份列预算：炸板池没有连板数，昨涨停有昨板/晋级，跌停有末封/封单。 */
export const POOL_PLANS: Record<PoolTab, TableColPlan> = {
  zt: planFor(tabColumns('zt')),
  zb: planFor(tabColumns('zb')),
  yzt: planFor(tabColumns('yzt')),
  dt: planFor(tabColumns('dt')),
}
export const SCREEN_PLAN = planFor(SCREEN_COLUMNS)

const WHY_COL: PoolColumn = {key: 'why', label: '依据', width: 176, min: 108, keep: 2, left: true, title: '命中依据'}
const SCREEN_YZT_KEYS = ['name', 'change_pct', 'prev_board', 'promote', 'first', 'price', 'amount', 'float_mv', 'turnover', 'industry'] as const
const SCREEN_ZB_KEYS = ['name', 'change_pct', 'first', 'breaks', 'price', 'amount', 'float_mv', 'turnover', 'industry'] as const

const SCREEN_YZT_COLS: readonly PoolColumn[] = [
  ...POOL_COLUMNS.filter(c => (SCREEN_YZT_KEYS as readonly string[]).includes(c.key)),
  WHY_COL,
]
const SCREEN_ZB_COLS: readonly PoolColumn[] = [
  ...POOL_COLUMNS.filter(c => (SCREEN_ZB_KEYS as readonly string[]).includes(c.key)),
  WHY_COL,
]
const SCREEN_LADDER_COLS: readonly PoolColumn[] = [
  {key: 'name', label: '名称', mainMin: STOCK_NAME_BADGED_MIN_BOX, left: true},
  {key: 'why', label: '跨日命中依据', width: 236, min: 148, keep: 1, left: true, title: '命中日期与最高连板'},
]

const SCREEN_YZT_PLAN = planFor(SCREEN_YZT_COLS)
const SCREEN_ZB_PLAN = planFor(SCREEN_ZB_COLS)
const SCREEN_LADDER_PLAN = planFor(SCREEN_LADDER_COLS)

export interface PresetRoute {
  source: string
  /** 是否属于跨越多日/历史归档的专题筛选（区别于当日四池自带的同义池或池内细分） */
  crossDay: boolean
  /** 若该预设只是当日四池之一或其子切分，指明对应的一级页签；跨日专题返回 null（左侧四池不亮滑块） */
  impliedTab: PoolTab | null
  impliedYztSeg: YztSeg
}

export function presetRouteOf(presetName: string | null | undefined): PresetRoute | null {
  const name = String(presetName ?? '').trim()
  if (!name) return null
  const found = SCREEN_PRESETS.presets.find(p => p.name === name)
  const source = found?.source ?? 'zt'
  if (source === 'yzt') {
    const seg: YztSeg = name === '昨日首板' ? 'first' : name === '昨日连板' ? 'lb' : name === '昨日断板' ? 'broken' : 'all'
    return {source, crossDay: false, impliedTab: 'yzt', impliedYztSeg: seg}
  }
  if (source === 'zb') {
    return {source, crossDay: false, impliedTab: 'zb', impliedYztSeg: 'all'}
  }
  return {source, crossDay: true, impliedTab: null, impliedYztSeg: 'all'}
}

export function screenBundleFor(presetName?: string): {cols: readonly PoolColumn[]; plan: TableColPlan} {
  if (!presetName) return {cols: SCREEN_COLUMNS, plan: SCREEN_PLAN}
  const route = presetRouteOf(presetName)
  if (!route) return {cols: SCREEN_COLUMNS, plan: SCREEN_PLAN}
  if (route.source === 'yzt') return {cols: SCREEN_YZT_COLS, plan: SCREEN_YZT_PLAN}
  if (route.source === 'zb' || route.source === 'history_zb') return {cols: SCREEN_ZB_COLS, plan: SCREEN_ZB_PLAN}
  if (route.source === 'ladder' || route.source === 'history') return {cols: SCREEN_LADDER_COLS, plan: SCREEN_LADDER_PLAN}
  return {cols: SCREEN_COLUMNS, plan: SCREEN_PLAN}
}

/** 当前宽度下留哪些列：名称列恒在且不小于 min，其余按列序加，加不下就整列去掉。
 *  screen=true 时按该预设的数据源选择匹配的列集合（避免把今日涨停列硬套在昨涨停或天梯名单上画满屏「—」）。 */
export function columnsAt(w: number, tab: PoolTab, screen = false, presetName?: string): PoolColumns {
  const bundle = screen ? screenBundleFor(presetName) : null
  const all = bundle ? [...bundle.cols] : tabColumns(tab)
  const plan = bundle ? bundle.plan : POOL_PLANS[tab]
  const visible = plan.visibleAt(w)
  return {
    cols: all.filter(c => visible.has(c.key)),
    hidden: all.filter(c => !visible.has(c.key)).map(c => c.key),
    flexW: plan.mainWidthAt(w),
  }
}

// —— 按题材分组（FR-03：reason 首词；一只股只归一个组，组内家数之和 = 去重家数）——

export type PoolView = 'list' | 'theme'
export const DEFAULT_THEME_SPLIT: readonly string[] = ['+', '＋', '、', '|', '；', ';']

export function viewOf(v: unknown): PoolView {
  return v === 'theme' ? 'theme' : 'list'
}

/** reason 的第一个词：与 Go market.PrimaryThemeToken 同分隔符；缺原因默认返回空串（绝不伪造「其他」）。 */
export function firstTheme(reason: string | null | undefined, split: readonly string[] = DEFAULT_THEME_SPLIT, fallback = ''): string {
  const s = String(reason ?? '').trim()
  if (!s) return fallback
  let cut = -1
  for (const sep of split) {
    const i = s.indexOf(sep)
    if (i >= 0 && (cut < 0 || i < cut)) cut = i
  }
  const head = (cut < 0 ? s : s.slice(0, cut)).trim()
  return head || fallback
}

export interface ThemeGroup {
  name: string
  /** 组内明细：板数降序、首封升序、代码升序；未知板数排末位 */
  rows: PoolRow[]
  /** 组内最高板；全组都没有板数时为 null */
  maxBoard: number | null
  /** 组内成交额合计（元，只加有值的行）；全组都没有成交额时为 null */
  amount: number | null
  /** 代表股：组内排序第一只 */
  rep: PoolRow | null
}

/** 直接消费后端 PoolDerived.themes 投影到当前可见行集（零前端解析 reason，保留用户首板/连板细分与排序）。 */
export function derivedThemeGroups(data: PoolData | null | undefined, visibleRows: readonly PoolRow[]): ThemeGroup[] {
  if (!data?.derived?.themes.length || !visibleRows.length) return []
  const byCode = new Map(visibleRows.map(r => [r.code, r]))
  const out: ThemeGroup[] = []
  for (const g of data.derived.themes) {
    const list: PoolRow[] = []
    for (const code of g.codes) {
      const row = byCode.get(code)
      if (row) list.push(row)
    }
    if (!list.length) continue
    const sameSet = list.length === g.count
    let maxBoard = sameSet ? g.maxBoard : null
    let amount = sameSet ? g.amount : null
    if (!sameSet) {
      for (const r of list) {
        if (r.boardCount != null && (maxBoard == null || r.boardCount > maxBoard)) maxBoard = r.boardCount
      }
      const known = list.filter(r => r.amount != null)
      amount = known.length ? known.reduce((s, r) => s + (r.amount as number), 0) : null
    }
    out.push({name: g.name, rows: list, maxBoard, amount, rep: list[0] ?? null})
  }
  return out
}

export function themeGroups(rows: PoolRow[], split: readonly string[] = DEFAULT_THEME_SPLIT, fallback = ''): ThemeGroup[] {
  const m = new Map<string, PoolRow[]>()
  for (const r of rows) {
    const k = firstTheme(r.reason, split, fallback)
    if (!k) continue
    const list = m.get(k) ?? []
    list.push(r)
    m.set(k, list)
  }
  const groups: ThemeGroup[] = [...m.entries()].map(([name, list]) => {
    const sorted = sortRows(list, 'board', false)
    let maxBoard: number | null = null
    for (const r of sorted) {
      if (r.boardCount != null && (maxBoard == null || r.boardCount > maxBoard)) maxBoard = r.boardCount
    }
    const known = list.filter(r => r.amount != null)
    const amount = known.length ? known.reduce((s, r) => s + (r.amount as number), 0) : null
    return {name, rows: sorted, maxBoard, amount, rep: sorted[0] ?? null}
  })
  // 组间：家数降序 → 最高板降序 → 题材名升序（保证每次渲染顺序一致）
  groups.sort((a, b) => b.rows.length - a.rows.length || (b.maxBoard ?? 0) - (a.maxBoard ?? 0) || a.name.localeCompare(b.name, 'zh'))
  return groups
}

// —— 显示文本（未知一律「—」，不写 0、不写空串）——

/** 包里的 fetched_at（C01 可能是「日期 时刻」）→ 页脚显示的 HH:MM；没有时刻给空串。 */
export function clockHM(v: string | null | undefined): string {
  const p = parseAsOf(v)
  return p.time ? p.time.slice(0, 5) : ''
}


/** 数量：整数带千分位；未知「—」。 */
export function intText(v: number | null): string {
  return v == null ? '—' : Math.round(v).toLocaleString('zh-CN')
}

/** 某池没取到时那几项一律「—」（counts 里的 0 是占位，不是「0 家」）。 */
export function countText(v: number | null, errored: boolean): string {
  return errored || v == null ? '—' : intText(v)
}

// —— 短线情绪：分桶与聚合 ——

/** 首封时段：四段（≤9:35 / ≤10:30 / ≤13:00 / 13:00 后），按 HH:MM 比较。
 *  轴上的标签与旧版 SentimentPanel 同口径（短标签，避免窄格里挤成两行），区间含义进 title。 */
export const SEAL_BUCKET_LABELS = ['9:35', '10:30', '13:00', '13:00+'] as const

/** 四段的完整含义（tooltip 用）。 */
export const SEAL_BUCKET_TITLES = ['首封 ≤9:35', '首封 9:35–10:30', '首封 10:30–13:00', '首封 13:00 后'] as const

/** 返回 null = 没有一家有首封时间（未知），不是「各段 0 家」。 */
export function sealBuckets(rows: PoolRow[]): number[] | null {
  const b = [0, 0, 0, 0]
  let seen = 0
  for (const r of rows) {
    const hm = String(r.firstSeal || '').slice(0, 5)
    if (!hm) continue
    seen++
    if (hm <= '09:35') b[0]++
    else if (hm <= '10:30') b[1]++
    else if (hm <= '13:00') b[2]++
    else b[3]++
  }
  return seen ? b : null
}

/** 涨停行业 top N（东财 hybk；缺行业不伪造「未知」桶）；没有有效行业返回 null。 */
export function industryTop(rows: PoolRow[], n = 5): {name: string; count: number}[] | null {
  if (!rows.length) return null
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = r.industry?.trim()
    if (!k) continue
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  if (!m.size) return null
  return [...m.entries()]
    .map(([name, count]) => ({name, count}))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
    .slice(0, n)
}

/** 封板质量：未开板（seal_breaks=0）/ 开板后回封（>0）/ 收盘未封（炸板池行数，炸板池没取到为 null）。
 *  seal_breaks 为 null 的行数单独给（unknown），不并进「未开板」，也不参与堆叠条比例。 */
export interface SealStructure {
  open: number
  back: number
  broken: number | null
  unknown: number
  /** 堆叠条分母：open + back + broken（只算已知） */
  known: number
}

export function sealStructure(zt: PoolRow[], zb: PoolRow[] | null): SealStructure {
  let open = 0
  let back = 0
  let unknown = 0
  for (const r of zt) {
    if (r.sealBreaks == null) unknown++
    else if (r.sealBreaks > 0) back++
    else open++
  }
  const broken = zb ? zb.length : null
  return {open, back, broken, unknown, known: open + back + (broken ?? 0)}
}

/** 天梯：Go 给的是 boards 升序（1 板在下），面板要「最高板在上」，这里翻一下。 */
export function ladderTopDown(ladder: LadderItem[]): LadderItem[] {
  return [...ladder].sort((a, b) => b.boards - a.boards)
}
