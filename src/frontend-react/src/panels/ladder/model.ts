// 连板天梯（WB-PORT-LADDER-FE）的纯逻辑：wire 形状 → 视图数据、矩阵组装、窄格判定、点名字入参。
// 不碰 React / 取数 / 核心模块，`node --experimental-strip-types` 可直接跑单测。
//
// 缺日 ≠ 0 家：Go 某天涨停池没取到时在 errors[YYYYMMDD] 记原文、days 里少那一天。
// 这里按「真实日 ∪ errors 里的日期」补出一列 missing，单元格保持未知，绝不拿 0 填充；
// 交易日历失败（errors.trade_dates）单独留给视图报错，不伪造任何一天。

import {intOrNull} from '../../lib/contract.ts'
import {formatErrorMap, shortDate} from '../../lib/format.ts'
import {poolSourceOf, type PoolSource, type PoolSourceIn} from '../pool/model.ts'

// —— 入参（与 Go capability.LadderHistory 的 json 形状逐字对齐；只声明本模块用到的字段）——

export interface LadderStepIn {
  boards?: number | null
  count?: number | null
  /** 与 codes 一一对齐 */
  names?: string[] | null
  codes?: string[] | null
}

export interface LadderDayIn extends PoolSourceIn {
  /** YYYYMMDD */
  date?: string
  /** 当日涨停家数 */
  total?: number | null
  max_board?: number | null
  lian_ban?: number | null
  steps?: LadderStepIn[] | null
}

export interface LadderSummaryIn {
  latest_date?: string
  latest_max_board?: number | null
  prev_max_board?: number | null
  height_delta?: number | null
  period_max_board?: number | null
  latest_total?: number | null
  prev_total?: number | null
  phase_label?: '高度拓展' | '高位震荡' | '高度压缩' | ''
}

export interface LadderHistoryIn extends PoolSourceIn {
  days?: LadderDayIn[] | null
  summary?: LadderSummaryIn | null
  note?: string
  /** 键是缺的那天（YYYYMMDD）或 trade_dates */
  errors?: Record<string, string> | null
}

// —— 视图数据（驼峰）——

export interface LadderStepView {
  boards: number
  count: number
  names: string[]
  codes: string[]
}

export interface LadderDayView extends PoolSource {
  date: string
  /** 当日涨停家数；源没给就是 null（未知），不当 0 */
  total: number | null
  /** 后端给出的当日最高连板高度（缺失时为 null） */
  maxBoard: number | null
  /** 后端给出的当日连板家数（≥2 板） */
  lianBan: number | null
  /** 1 板…最高板，按 boards 升序；缺级不补 */
  steps: LadderStepView[]
}

export interface LadderSummaryData {
  latestDate: string | null
  latestMaxBoard: number | null
  prevMaxBoard: number | null
  heightDelta: number | null
  periodMaxBoard: number
  latestTotal: number | null
  prevTotal: number | null
  phaseLabel: '高度拓展' | '高位震荡' | '高度压缩' | null
}

/** 矩阵的一列：真实日 day 有值；errors 里记了失败的那天 day=null、missing=true。 */
export interface LadderColumn {
  date: string
  day: LadderDayView | null
  missing: boolean
}

export interface LadderData extends PoolSource {
  /** 真实取到的交易日，最新在前；缺的那天不在这里面 */
  days: LadderDayView[]
  /** 后端单一周期摘要（Go SummarizeLadderDays），前端零重算 */
  summary: LadderSummaryData | null
  /** 矩阵列 = 真实日 + 缺日，全部最新在前（最新在左） */
  columns: LadderColumn[]
  /** 日期 → 失败原文（原样透传）；trade_dates 也在里面 */
  errors: Record<string, string>
  note: string | null
  /** 交易日历失败原文；正常为 null */
  tradeDatesError: string | null
  /** 缺的交易日（YYYYMMDD，最新在前），页脚用 */
  missing: string[]
}

/** 一个格子的内容。first=true 表示首板：只给家数，names/codes 恒为空（不列名、不可点）。 */
export interface CellView {
  boards: number
  count: number
  names: string[]
  codes: string[]
  first: boolean
}

export interface Chip {
  code: string
  name: string
}

export interface LinkArg {
  code: string
  name: string
}

// —— 归一化 ——

function text(v: unknown): string {
  return String(v ?? '').trim()
}

/** 字符串数组原样保留位置（不过滤空串），name 与 code 才能按下标一一对齐。 */
function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(x => String(x ?? '').trim()) : []
}

function isDate8(v: string): boolean {
  return /^\d{8}$/.test(v)
}

function stepFrom(s: LadderStepIn | null | undefined): LadderStepView | null {
  const boards = intOrNull(s?.boards)
  if (boards == null || boards < 1) return null
  const names = strList(s?.names)
  const codes = strList(s?.codes)
  // Go 保证 names/codes 等长；万一不等，按较长的一侧补齐空串，下标仍对齐。
  const len = Math.max(names.length, codes.length)
  const alignedNames = Array.from({length: len}, (_, i) => names[i] ?? '')
  const alignedCodes = Array.from({length: len}, (_, i) => codes[i] ?? '')
  const count = intOrNull(s?.count) ?? alignedNames.length
  return {boards, count: Math.max(0, count), names: alignedNames, codes: alignedCodes}
}

function dayFrom(d: LadderDayIn | null | undefined): LadderDayView | null {
  const date = text(d?.date)
  if (!date) return null
  const seen = new Set<number>()
  const steps: LadderStepView[] = []
  for (const raw of Array.isArray(d?.steps) ? d!.steps! : []) {
    const s = stepFrom(raw)
    // 同一板级只保留第一条（Go 不会重复，坏数据也不让矩阵出现两行同板）
    if (!s || seen.has(s.boards)) continue
    seen.add(s.boards)
    steps.push(s)
  }
  steps.sort((a, b) => a.boards - b.boards)
  return {
    ...poolSourceOf(d),
    date,
    total: intOrNull(d?.total),
    maxBoard: intOrNull(d?.max_board),
    lianBan: intOrNull(d?.lian_ban),
    steps,
  }
}

function summaryFrom(s: LadderSummaryIn | null | undefined): LadderSummaryData | null {
  if (!s || typeof s !== 'object') return null
  const phase = s.phase_label === '高度拓展' || s.phase_label === '高位震荡' || s.phase_label === '高度压缩'
    ? s.phase_label
    : null
  return {
    latestDate: text(s.latest_date) || null,
    latestMaxBoard: intOrNull(s.latest_max_board),
    prevMaxBoard: intOrNull(s.prev_max_board),
    heightDelta: intOrNull(s.height_delta),
    periodMaxBoard: intOrNull(s.period_max_board) ?? 0,
    latestTotal: intOrNull(s.latest_total),
    prevTotal: intOrNull(s.prev_total),
    phaseLabel: phase,
  }
}

/** 一份 GetLadderHistory → 视图数据。最新在前；缺日补 missing 列，不补 0。 */
export function ladderDataFrom(raw: LadderHistoryIn | null | undefined): LadderData {
  const days: LadderDayView[] = []
  for (const d of Array.isArray(raw?.days) ? raw!.days! : []) {
    const day = dayFrom(d)
    if (day) days.push(day)
  }
  // 最新在左：YYYYMMDD 字符串比较即可，不依赖后端返回顺序
  days.sort((a, b) => b.date.localeCompare(a.date))

  const errors: Record<string, string> = raw?.errors && typeof raw.errors === 'object' ? {...raw.errors} : {}
  const have = new Set(days.map(d => d.date))
  const columns: LadderColumn[] = days.map(d => ({date: d.date, day: d, missing: false}))
  for (const k of Object.keys(errors)) {
    // 只把日期键当「缺的那天」；trade_dates / ZT 这类整路失败单独处理
    if (!isDate8(k) || have.has(k)) continue
    columns.push({date: k, day: null, missing: true})
  }
  columns.sort((a, b) => b.date.localeCompare(a.date))

  return {
    days,
    summary: summaryFrom(raw?.summary),
    columns,
    errors,
    layer: days.length && days.every(d => d.layer === days[0].layer) ? days[0].layer : null,
    provider: days.length && days.every(d => d.provider === days[0].provider) ? days[0].provider : null,
    fetchedAt: null,
    note: text(raw?.note) || null,
    tradeDatesError: text(errors.trade_dates) || null,
    missing: columns.filter(c => c.missing).map(c => c.date),
  }
}

// —— 矩阵组装 ——

/** 一天里最高的板级；没有 steps 返回 0（不是「1 板」）。 */
export function maxBoardOf(day: LadderDayView | null | undefined): number {
  let m = 0
  for (const s of day?.steps ?? []) if (s.boards > m) m = s.boards
  return m
}

/** 可见列的最高板（缺日不参与）；矩阵据此决定「最高板在上」有几行。 */
export function maxBoardOfColumns(columns: readonly LadderColumn[]): number {
  let m = 0
  for (const c of columns) m = Math.max(m, maxBoardOf(c.day))
  return m
}

/** n 板 → [n, n-1, …, 1]（最高板在上）；n<1 返回空数组。 */
export function downLevels(max: number): number[] {
  const out: number[] = []
  for (let b = Math.floor(max); b >= 1; b--) out.push(b)
  return out
}

/** 矩阵的板级行：最高板在上，首板在最下。 */
export function boardLevels(columns: readonly LadderColumn[]): number[] {
  return downLevels(maxBoardOfColumns(columns))
}

/** 单日竖排选最近一个**真实取到**的交易日（days 已最新在前，也允许调用方传乱序）。 */
export function singleDayOf(days: readonly LadderDayView[]): LadderDayView | null {
  let best: LadderDayView | null = null
  for (const d of days) if (!best || d.date.localeCompare(best.date) > 0) best = d
  return best
}

/** 取某天某板级的格子；缺日 / 缺该级都返回 null（未知），不返回 0 家。
 *  首板（boards=1）的 names/codes 强制清空：只记家数，不列名、不可点。 */
export function cellOf(day: LadderDayView | null | undefined, boards: number): CellView | null {
  if (!day) return null
  const step = day.steps.find(s => s.boards === boards)
  if (!step) return null
  const first = boards === 1
  return {
    boards,
    count: step.count,
    names: first ? [] : step.names,
    codes: first ? [] : step.codes,
    first,
  }
}

/** 一个格子里最多显示几枚名字（自定，沿用旧版 LadderPanel 的档位）：
 *  放大到整窗时列全；单日竖排 6；矩阵窄格 4。多出来的以「+N」表示。 */
export function chipLimit(roomy: boolean, single: boolean): number {
  if (roomy) return 99
  return single ? 6 : 4
}

/** 格子里实际画出的名字与「还藏了几只」。首板不列名（返回空）。 */
export function chipsOf(cell: CellView | null, limit = 4): {chips: Chip[]; more: number} {
  if (!cell || cell.first) return {chips: [], more: 0}
  const total = cell.names.length
  const n = Math.max(0, Math.min(Math.floor(limit), total))
  const chips: Chip[] = []
  for (let i = 0; i < n; i++) {
    const name = cell.names[i] ?? ''
    const code = cell.codes[i] ?? ''
    if (!name && !code) continue
    chips.push({code, name: name || code})
  }
  return {chips, more: Math.max(0, cell.count - chips.length)}
}

// —— 窄格切换（自定阈值）——
// 算法：矩阵能画的日数 = ⌊(容器宽 − 左侧板块栏 − 内距) / 列最小宽⌋，只画最近的这几天；
// 连 MATRIX_MIN_COLS 天都放不下才改单日竖排，竖排也放不下才退一行摘要；不出现横向滚动条。
// 列最小宽 84（R-WB-149 第 7 条）：64px 时一格只装得下 4 个汉字的三分之一，名字全被截成「6板样…」。
export const COL_MIN_W = 84
export const LABEL_W = 38
export const ROOMY_LABEL_W = 46
export const MATRIX_PAD_X = 12
/** 矩阵至少要有几天宽才值得画（自定）：少于 5 天信息量不如单日竖排。 */
export const MATRIX_MIN_COLS = 5
/** 放大到整窗的判据（自定）：宽 1100 以上，或「整窗高且有足够宽」——只按高度判会把 800×600 也算放大，
 *  结果格子窄、字号大，一行只塞得下一个名字。 */
export const ROOMY_W = 1100
export const ROOMY_H = 560
export const ROOMY_MIN_W = 900
/** 单日竖排最小宽（自定）：板块栏 34 + 两枚名称 chips 约 90 + 两侧内距 16 + 间距。 */
export const SINGLE_MIN_W = 148
/** 矩阵内容最小高（自定）：列头两行 28 + 两行格子 40 + 内距 12。 */
export const MATRIX_GRID_MIN_H = 80
/** 单日竖排内容最小高（自定）：日头 18 + 两行 40 + 内距 16。 */
export const SINGLE_GRID_MIN_H = 74
/** 页脚高（与 PanelFoot 一致），切换判定时一起扣。 */
export const FOOT_H = 28
/** 含页脚的最小盒高。 */
export const MATRIX_MIN_H = MATRIX_GRID_MIN_H + FOOT_H
export const SINGLE_MIN_H = SINGLE_GRID_MIN_H + FOOT_H

export type LadderLayout = 'matrix' | 'single' | 'mini'

/** 放大到整窗：字号与列宽一起放大，避免一堆小字贴在超大格子里。 */
export function isRoomy(w: number, h: number): boolean {
  return w >= ROOMY_W || (h >= ROOMY_H && w >= ROOMY_MIN_W)
}

/** 左侧「板」栏宽：放大后 46，平时 38。 */
export function labelWidth(w: number, h: number): number {
  return isRoomy(w, h) ? ROOMY_LABEL_W : LABEL_W
}

/** 这个宽度放得下几列：结果夹在 [0, dayCount]，调用方按它截取最近几日。 */
export function visibleDayCount(w: number, labelW = LABEL_W, dayCount = Number.MAX_SAFE_INTEGER): number {
  const fit = Math.floor((w - labelW - MATRIX_PAD_X) / COL_MIN_W)
  return Math.max(0, Math.min(Math.floor(dayCount), Number.isFinite(fit) ? fit : 0))
}

/** 矩阵画 MATRIX_MIN_COLS 天所需的最小容器宽（含左右内距）；整十日放得下时就是整十日的宽。 */
export function matrixMinWidth(dayCount: number, labelW = LABEL_W): number {
  const cols = Math.min(Math.max(0, Math.floor(dayCount)), MATRIX_MIN_COLS)
  return labelW + cols * COL_MIN_W + MATRIX_PAD_X
}

/** 这次该画哪种形态：够 MATRIX_MIN_COLS 天就矩阵（多出的日子不画），否则单日竖排；都不够才退一行摘要。 */
export function layoutFor(dayCount: number, w: number, h: number): LadderLayout {
  const lw = labelWidth(w, h)
  if (dayCount > 0 && w >= matrixMinWidth(dayCount, lw) && h >= MATRIX_MIN_H) return 'matrix'
  if (w >= SINGLE_MIN_W && h >= SINGLE_MIN_H) return 'single'
  return 'mini'
}

// —— 颜色档（R-WB-149 第 7 条「颜色问题」/ WB-LADDER-COLOR）——
// 只用一条色系：涨色（--up，跟随设置里的涨跌色对调），不掺绿、不掺第二色相。
// 高度与家数是两件事，各由一处承载：胶囊底色说高度，家数数字的墨色说比重。

/** 连板高度的色阶：0 = 不上色（1–2 板，保持中性底），1/2/3 = 3/4/5 板及以上逐级加浓。
 *  色值在 styles/theme.css（--ladder-lv3/4/5），浅色与深色各一档比例。 */
export function levelTier(boards: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(boards) || boards < 3) return 0
  if (boards === 3) return 1
  if (boards === 4) return 2
  return 3
}

/** 当日涨停家数在可见各日里的比重：2 = 最多那天（≥85%）、1 = 过半（≥50%）、0 = 其余；未知给 -1。
 *  未知不猜：没取到的日子（total=null）不进分母，也不会被画成 0 家。 */
export function breadthTier(total: number | null | undefined, all: readonly (number | null | undefined)[]): -1 | 0 | 1 | 2 {
  if (total == null || !Number.isFinite(total)) return -1
  let max = 0
  for (const t of all) if (t != null && Number.isFinite(t) && t > max) max = t
  if (max <= 0) return -1
  const ratio = total / max
  if (ratio >= 0.85) return 2
  if (ratio >= 0.5) return 1
  return 0
}

// —— 点名字联动 ——

/** 点名字的联动入参：把东财 6 位代码补成 sh/sz/bj 前缀。
 *  归一化函数由调用方注入（视图传 lib/format 的 normalizeCode）——本模块保持零运行时依赖，
 *  Node 才能 `--experimental-strip-types` 直接跑；单测里传同一份 normalizeCode 验补前缀。 */
export function linkArg(code: string, name: string, normalize: (s: string) => string): LinkArg {
  const raw = text(code)
  return {code: raw ? normalize(raw) : '', name: text(name)}
}

/** errors → 一句人话中文（剥离原始 URL / 英文超时）；日期键显示成 MM-DD，trade_dates 显示「交易日历」。
 *  排序按「整路失败在前、日期最新在前」：JS 对象里 YYYYMMDD 这类整数键本来就会排到字符串键前面，
 *  这里显式定序，文案不随对象插入顺序漂。 */
export function errorText(errors: Record<string, string>): string {
  const keys = Object.keys(errors)
  keys.sort((a, b) => {
    const ad = isDate8(a)
    const bd = isDate8(b)
    if (ad !== bd) return ad ? 1 : -1
    return b.localeCompare(a)
  })
  return keys
    .map(k => formatErrorMap({[k]: errors[k]}, key => (key === 'trade_dates' ? '交易日历' : shortDate(key))).summary)
    .filter(Boolean)
    .join('；')
}
