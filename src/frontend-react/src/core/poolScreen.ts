import type {PoolStock} from './backend'
export interface ScreenPreset {
  name: string
  batch: number
  source: string
  rule: string
  depends: string[]
}

export interface ScreenField {
  name: string
  kind: 'number' | 'time' | 'text'
  unit: string
}

export interface PoolScreenPresets {
  presets: ScreenPreset[]
  fields: ScreenField[]
  ops: string[]
  theme_split: string[]
  theme_fallback: string
}

export interface ScreenFilterWire {
  field: string
  op: string
  value: unknown
}

export interface ScreenQueryWire {
  preset?: string
  pool?: string
  filters?: ScreenFilterWire[]
  date?: string
}

/** 命中一行：键与 Go data.ScreenRow 的 json 形状一致，前端直接走 rowFrom。 */
export interface ScreenRowWire extends PoolStock {
  why?: Record<string, unknown> | null
}

export interface ScreenInputWire {
  date: string
  layer?: 'live' | 'frozen'
  provider?: string
  fetched_at?: string
}

export interface ScreenResultWire {
  name: string
  /** 数据日期 YYYYMMDD */
  date: string
  /** C01 写法 YYYY-MM-DD */
  as_of: string
  status: 'ok' | 'empty' | 'partial' | 'unavailable'
  rows: ScreenRowWire[]
  total: number
  filters: string
  fetched_at: string
  layer?: ScreenInputWire['layer']
  provider?: string
  inputs?: ScreenInputWire[] | null
  reason?: string
  errors?: Record<string, string> | null
}

/** 筛选清单（Go PoolScreenPresetList 的同一份内容）。 */
export const SCREEN_PRESETS: PoolScreenPresets = {
  presets: [
    {name: '昨日涨停', batch: 1, source: 'yzt', rule: '前一交易日收盘封住涨停：今日快照 yzt[] 的全部行', depends: ['今日快照 yzt[]']},
    {name: '昨日首板', batch: 1, source: 'yzt', rule: '昨日涨停且 prev_board == 1', depends: ['今日快照 yzt[]']},
    {name: '昨日连板', batch: 1, source: 'yzt', rule: '昨日涨停且 prev_board >= 2', depends: ['今日快照 yzt[]']},
    {name: '昨日断板', batch: 1, source: 'yzt', rule: '昨日涨停、今日 price < limit_price（与晋级率同口径：price >= limit_price 才算晋级）', depends: ['今日快照 yzt[]']},
    {name: '今日炸板', batch: 1, source: 'zb', rule: '今日炸板池 zb[] 的全部行', depends: ['今日快照 zb[]']},
    {name: '最近多板', batch: 1, source: 'ladder', rule: '近 5 个交易日任一天出现在连板（boards >= 2）名单；按出现过的最高板与最近日期标注依据', depends: ['GetLadderHistory(5)']},
    {name: '昨日炸板', batch: 2, source: 'history_zb', rule: '前一交易日炸板池明细（本地历史按交易日一份，保留 30 个交易日）', depends: ['池子历史']},
    {name: '昨日烂板', batch: 2, source: 'history_zt', rule: '前一交易日收盘封住、seal_breaks > 0、首封到末封的持续交易时长超过 600 秒（跨午休时段不计）', depends: ['池子历史']},
    {name: '近期炸板', batch: 2, source: 'history', rule: '近 3 个交易日出现在炸板池、且这 3 个交易日都没有出现在涨停池', depends: ['池子历史']},
  ],
  fields: [
    {name: 'price', kind: 'number', unit: '元'},
    {name: 'change_pct', kind: 'number', unit: '百分数（3.5 表示 3.5%）'},
    {name: 'amount', kind: 'number', unit: '元'},
    {name: 'float_mv', kind: 'number', unit: '元'},
    {name: 'turnover', kind: 'number', unit: '百分数（3.5 表示 3.5%）'},
    {name: 'amplitude', kind: 'number', unit: '百分数（3.5 表示 3.5%）'},
    {name: 'suc_rate', kind: 'number', unit: '百分数（3.5 表示 3.5%）'},
    {name: 'seal_fund', kind: 'number', unit: '元'},
    {name: 'limit_price', kind: 'number', unit: '元'},
    {name: 'board_count', kind: 'number', unit: '天'},
    {name: 'prev_board', kind: 'number', unit: '天'},
    {name: 'days', kind: 'number', unit: '天'},
    {name: 'boards', kind: 'number', unit: '天'},
    {name: 'seal_breaks', kind: 'number', unit: '次'},
    {name: 'first_seal', kind: 'time', unit: ''},
    {name: 'last_seal', kind: 'time', unit: ''},
    {name: 'industry', kind: 'text', unit: ''},
    {name: 'reason', kind: 'text', unit: ''},
    {name: 'board_type', kind: 'text', unit: ''},
  ],
  ops: ['>=', '<=', '>', '<', '==', '!=', 'in'],
  theme_split: ['+', '＋', '、', '|', '；', ';'],
  theme_fallback: '',
}



export function whyText(why: Record<string, unknown> | null | undefined): string {
  if (!why || !Object.keys(why).length) return ''
  return Object.keys(why).sort().map(k => `${k}=${whyValue(why[k])}`).join('；')
}

function whyValue(v: unknown): string {
  if (Array.isArray(v)) return v.map(String).join('、')
  return String(v ?? '')
}
