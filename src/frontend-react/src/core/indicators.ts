// 指标带（R-WB-205 / R-WB-206，规格《指标带前一交易日》FR-01～FR-04）：
// `contracts/indicators.json` 的前端镜像 + 指标投影纯函数。
//
// 面板视图、panel.getSnapshot 与侧栏模型都从这一份读指标名、单位、精度、对比口径与好坏方向，
// 不各写一份。数值一律来自 Go `GetPrevMetrics` 的下发：同一时点由 Go 对齐算好（含 prev_at /
// prev_as_of / delta），前端不改算、不补算；`null` 是未知，`0` 是真实值，两者不互换。
// 镜像与契约的逐字段一致性由 indicators.test.mjs 对照 contracts/indicators.json 断言。

import {num} from '../lib/contract.ts'
import {fmtYi, shortDate} from '../lib/format.ts'

/** C04 词表里的百分数单位原文；`unit` 字段与契约逐字一致，不写简称。 */
export const PERCENT_UNIT = '百分数（3.5 表示 3.5%）'

export type MetricPanel = 'sentiment' | 'breadth' | 'markettemp'
export type CompareMode = 'prev_close' | 'prev_same_time'
export type HigherIs = 'up' | 'down' | 'none'
export type PrevStatus = 'ok' | 'unavailable'

/** indicators.json 的一项。字段与契约同序同名；镜像不额外加字段（契约改动走反例回执）。 */
export interface Indicator {
  id: string
  panel: MetricPanel
  label: string
  unit: string
  precision: number
  compare_mode: CompareMode
  higher_is: HigherIs
  source: string
}

/** 阶段 1 的 11 项核心指标，顺序即面板内展示顺序。 */
export const INDICATORS: readonly Indicator[] = [
  {id: 'zt_count', panel: 'sentiment', label: '涨停数', unit: '家', precision: 0, compare_mode: 'prev_close', higher_is: 'up', source: 'Tushare · 观澜 Go'},
  {id: 'zb_count', panel: 'sentiment', label: '炸板数', unit: '家', precision: 0, compare_mode: 'prev_close', higher_is: 'down', source: 'Tushare · 观澜 Go'},
  {id: 'dt_count', panel: 'sentiment', label: '跌停数', unit: '家', precision: 0, compare_mode: 'prev_close', higher_is: 'down', source: 'Tushare · 观澜 Go'},
  {id: 'seal_rate', panel: 'sentiment', label: '封板率', unit: PERCENT_UNIT, precision: 1, compare_mode: 'prev_close', higher_is: 'up', source: 'Tushare · 观澜 Go'},
  {id: 'max_board', panel: 'sentiment', label: '最高板', unit: '板', precision: 0, compare_mode: 'prev_close', higher_is: 'up', source: 'Tushare · 观澜 Go'},
  {id: 'up_count', panel: 'breadth', label: '上涨家数', unit: '家', precision: 0, compare_mode: 'prev_close', higher_is: 'up', source: 'Tushare · 观澜 Go'},
  {id: 'flat_count', panel: 'breadth', label: '平盘家数', unit: '家', precision: 0, compare_mode: 'prev_close', higher_is: 'none', source: 'Tushare · 观澜 Go'},
  {id: 'down_count', panel: 'breadth', label: '下跌家数', unit: '家', precision: 0, compare_mode: 'prev_close', higher_is: 'down', source: 'Tushare · 观澜 Go'},
  {id: 'median_pct', panel: 'breadth', label: '涨跌中位数', unit: PERCENT_UNIT, precision: 2, compare_mode: 'prev_close', higher_is: 'up', source: 'Tushare · 观澜 Go'},
  {id: 'amount_total', panel: 'markettemp', label: '两市成交额', unit: '元', precision: 0, compare_mode: 'prev_same_time', higher_is: 'none', source: 'Tushare · 观澜 Go'},
  {id: 'sh_index_pct', panel: 'markettemp', label: '上证指数涨幅', unit: PERCENT_UNIT, precision: 2, compare_mode: 'prev_same_time', higher_is: 'up', source: 'Tushare · 观澜 Go'},
]

/** Go `data.PrevMetric` 的 wire 形状（snake_case，omitempty 字段可能缺）。 */
export interface PrevMetricWire {
  id: string
  compare_mode: CompareMode
  value: number | null
  value_reason?: string
  prev_value: number | null
  prev_date: string
  prev_as_of?: string
  prev_at?: string
  prev_status: PrevStatus
  prev_reason?: string
  delta?: number
  delta_pct?: number
  /** Go `data.MetricPosition`：今日值在本机历史里的位置 */
  position?: MetricPositionWire
}

/** Go `data.MetricPosition` 的 wire 形状。 */
export interface MetricPositionWire {
  pct: number | null
  samples: number
  from?: string
  to?: string
  basis?: string
  reason?: string
}

/** 今日值在本机历史收盘值里的位置（《可视化组件规划》第一步）。
 *  分位由 Go 按「严格早于基准日、最多 250 个交易日、样本 ≥ 5」算好，前端不改算；
 *  样本不足或今日值未知时 pct 为 null，samples 照实给。 */
export interface MetricPosition {
  pct: number | null
  samples: number
  from: string | null
  to: string | null
  reason: string | null
  /** 盘中：今日值是半天的累计，与历史收盘值比会偏低 */
  intraday: boolean
}

/** Go `capability.PrevMetricPacket` 的 wire 形状。 */
export interface PrevMetricsWire {
  as_of: string
  trade_date: string
  prev_date: string
  phase: string
  metrics: PrevMetricWire[]
  units: Record<string, string>
  errors?: Record<string, string>
  retry_error?: string
}

/** 视图与快照共用的指标行：注册表元数据 + Go 下发的今昨值，字段原样保留。 */
export interface MetricRow {
  id: string
  label: string
  unit: string
  precision: number
  compare_mode: CompareMode
  higher_is: HigherIs
  value: number | null
  value_reason: string | null
  prev_value: number | null
  prev_date: string
  prev_as_of: string | null
  prev_at: string | null
  prev_status: PrevStatus
  prev_reason: string | null
  delta: number | null
  delta_pct: number | null
  /** 没有下发位置信息时为 null（旧后端、或该项本次缺失） */
  position: MetricPosition | null
}

/** 自定（显示口径）：涨幅是「带符号的变化」，正数要带 +；其余百分数（封板率、中位数）是水平值，
 *  不带正号。契约表只有单位没有符号位，这里按指标 id 收口，避免每个面板各判一次。 */
const SIGNED_IDS: ReadonlySet<string> = new Set(['sh_index_pct'])

function textOrNull(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : ''
  return s || null
}

export function indicatorsOfPanel(panel: MetricPanel): readonly Indicator[] {
  return INDICATORS.filter(i => i.panel === panel)
}

export function indicatorById(id: string): Indicator | undefined {
  return INDICATORS.find(i => i.id === id)
}

/**
 * 同一份指标投影：注册表里的每个 id 产出一行，值原样取 Go 下发。
 * - 缺少某一项：今日与昨值都按未知，`prev_reason` 写明「本次没有下发该指标」，不补 0；
 * - `prev_status=ok` 却给了空 prev_value：按不可用处理并给原因（不把未知写成 0）。
 * 三个面板的视图与 getSnapshot 都调这一个函数，不另算 delta / 拼时点。
 */
export function metricRows(packet: PrevMetricsWire | null | undefined, panel: MetricPanel): MetricRow[] {
  const byId = new Map<string, PrevMetricWire>()
  for (const m of packet?.metrics ?? []) {
    if (m && typeof m.id === 'string') byId.set(m.id, m)
  }
  return indicatorsOfPanel(panel).map(i => {
    const w = byId.get(i.id)
    if (!w) {
      return {
        id: i.id, label: i.label, unit: i.unit, precision: i.precision,
        compare_mode: i.compare_mode, higher_is: i.higher_is,
        value: null, value_reason: '本次没有下发该指标',
        prev_value: null, prev_date: '', prev_as_of: null, prev_at: null,
        prev_status: 'unavailable', prev_reason: '本次没有下发该指标',
        delta: null, delta_pct: null, position: null,
      }
    }
    const prevValue = num(w.prev_value)
    const prevOk = w.prev_status === 'ok' && prevValue != null
    return {
      id: i.id, label: i.label, unit: i.unit, precision: i.precision,
      compare_mode: w.compare_mode === 'prev_same_time' || w.compare_mode === 'prev_close' ? w.compare_mode : i.compare_mode,
      higher_is: i.higher_is,
      value: num(w.value),
      value_reason: textOrNull(w.value_reason),
      prev_value: prevValue,
      prev_date: typeof w.prev_date === 'string' ? w.prev_date.trim() : '',
      prev_as_of: textOrNull(w.prev_as_of),
      prev_at: textOrNull(w.prev_at),
      prev_status: prevOk ? 'ok' : 'unavailable',
      prev_reason: prevOk ? null : (textOrNull(w.prev_reason) ?? (prevValue == null ? '前一交易日值未给出' : null)),
      delta: num(w.delta),
      delta_pct: num(w.delta_pct),
      position: positionOf(w.position, packet?.phase),
    }
  })
}

/** 解析位置：样本数取非负整数；样本为 0 时一律不给分位；分位夹在 0–100。 */
function positionOf(w: MetricPositionWire | undefined, phase: string | undefined): MetricPosition | null {
  if (!w || typeof w !== 'object') return null
  const samples = typeof w.samples === 'number' && Number.isFinite(w.samples) && w.samples > 0 ? Math.floor(w.samples) : 0
  const pct = num(w.pct)
  return {
    pct: samples > 0 && pct != null ? Math.min(100, Math.max(0, pct)) : null,
    samples,
    from: textOrNull(w.from),
    to: textOrNull(w.to),
    reason: textOrNull(w.reason),
    intraday: phase === 'continuous' || phase === 'pre_open',
  }
}

/** 位置一行的短文案：有分位写「92分位」；有样本但不足写「样本 3 天」；没有历史返回 null（不占这一行）。 */
export function metricPositionText(row: MetricRow | null | undefined): string | null {
  const p = row?.position
  if (!p || p.samples === 0) return null
  return p.pct != null ? `${Math.round(p.pct)}分位` : `样本 ${p.samples} 天`
}

/** 位置的悬停说明：比较区间、样本口径、为什么没有分位、盘中提示。 */
export function metricPositionNote(row: MetricRow | null | undefined): string | null {
  const p = row?.position
  if (!p) return null
  if (p.samples === 0) return p.reason ? `分位：${p.reason}` : null
  const range = p.from && p.to ? `${p.from} 至 ${p.to}` : ''
  const parts = [`分位：与本机历史 ${p.samples} 个交易日的收盘值比较${range ? `（${range}）` : ''}`]
  if (p.pct == null && p.reason) parts.push(p.reason)

  if (p.intraday && p.pct != null) parts.push('盘中值是半天的累计，与收盘值比会偏低')
  return parts.join('；')
}

/** 从同一份投影里取一项（视图要单独用某个指标时不再自己 find 各写一遍）。 */
export function metricById(rows: readonly MetricRow[], id: string): MetricRow | null {
  return rows.find(r => r.id === id) ?? null
}

function percentText(v: number, dp: number, signed: boolean): string {
  return (signed && v > 0 ? '+' : '') + v.toFixed(dp) + '%'
}

function magnitudeText(v: number, unit: string, dp: number, signed: boolean): string {
  if (unit === PERCENT_UNIT) return percentText(v, dp, signed)
  if (unit === '元') return fmtYi(v)
  const digits = Math.max(0, Math.min(6, dp))
  const body = v.toLocaleString('zh-CN', {minimumFractionDigits: digits, maximumFractionDigits: digits})
  return (signed && v > 0 ? '+' : '') + body + unit
}

/** 今日值（大字）文本：未知 '—'，百分数带 %，金额按 C04 换亿在视图里做，家/天/倍等带单位。
 *  传 null（面板上某项还没取到时）同样给 '—'，调用方不必再判一次。 */
export function metricValueText(row: MetricRow | null | undefined): string {
  if (!row || row.value == null) return '—'
  return magnitudeText(row.value, row.unit, row.precision, SIGNED_IDS.has(row.id))
}

/** 前值小字：不可用时 '—'（绝不写 0），可用时按同一单位格式化。 */
export function metricPrevText(row: MetricRow | null | undefined): string {
  if (!row || row.prev_status !== 'ok' || row.prev_value == null) return '—'
  return magnitudeText(row.prev_value, row.unit, row.precision, SIGNED_IDS.has(row.id))
}

/** 前值标签：昨收 / 昨同期 HH:MM / 不可用时只写「昨」。 */
export function metricPrevTag(row: MetricRow | null | undefined): string {
  if (!row || row.prev_status !== 'ok') return '昨'
  if (row.compare_mode === 'prev_same_time' && row.prev_at) return `昨同期 ${row.prev_at}`
  return '昨收'
}

/** 前值日期（MM-DD），日期认不出时为空串，不编一个日期。 */
export function metricPrevDate(row: MetricRow | null | undefined): string {
  return row ? shortDate(row.prev_date) : ''
}

/** 变化量文本：百分点差写 pp，金额换亿，其余带自己的单位；没有 delta 时为空串（不显示 0）。 */
export function metricDeltaText(row: MetricRow | null | undefined): string {
  if (!row) return ''
  const v = row.delta
  if (v == null) return ''
  if (row.unit === PERCENT_UNIT) return `${v > 0 ? '+' : ''}${v.toFixed(row.precision)}pp`
  if (row.unit === '元') return (v > 0 ? '+' : '') + fmtYi(v)
  return `${v > 0 ? '+' : ''}${v.toLocaleString('zh-CN', {minimumFractionDigits: row.precision, maximumFractionDigits: row.precision})}${row.unit}`
}

/** 变化的「好坏」方向（不是价格涨跌）：higher_is=up 时变大偏好，down 时变小偏好，none 只看变化。
 *  颜色只给这个方向，未知/持平不染色。 */
export function metricDeltaTone(row: MetricRow | null | undefined): 'up' | 'down' | 'flat' {
  if (!row || row.delta == null || row.delta === 0 || row.higher_is === 'none') return 'flat'
  const better = row.higher_is === 'up' ? row.delta > 0 : row.delta < 0
  return better ? 'up' : 'down'
}

/** 悬停说明：前值不可用时给原因；可用时给对比口径与相对变化（delta_pct 有才写）。 */
export function metricNote(row: MetricRow | null | undefined): string {
  if (!row) return ''
  if (row.prev_status !== 'ok') return row.prev_reason ?? '前一交易日值不可用'
  const base = row.compare_mode === 'prev_same_time' && row.prev_at
    ? `前一交易日同期 ${row.prev_at}`
    : '前一交易日收盘'
  const date = shortDate(row.prev_date)
  const pct = row.delta_pct == null ? '' : `（${row.delta_pct > 0 ? '+' : ''}${row.delta_pct.toFixed(2)}%）`
  const delta = row.delta == null ? '' : `，变化 ${metricDeltaText(row)}${pct}`
  return `${base}${date ? ' ' + date : ''}：${metricPrevText(row)}${delta}`
}

/** 今日值不可用时的悬停说明（如盘前今日值尚未产生）。 */
export function metricValueNote(row: MetricRow | null | undefined): string | null {
  return row && row.value == null ? row.value_reason : null
}
