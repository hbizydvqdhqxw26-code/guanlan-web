import { normalizeCode } from '../../lib/contract.ts'

// Display metadata only. The table endpoint owns all values and comparisons.
export const columns = {
  code: ['代码', 'text', 70],
  name: ['名称', 'text', 90],
  exchange: ['交易所', 'text', 78],
  board: ['上市板块', 'text', 90],
  list_date: ['上市日期', 'date', 112],
  industry: ['行业', 'text', 112],
  is_st: ['ST', 'bool', 66],
  suspended: ['停牌', 'bool', 68],
  price: ['现价', 'price', 84],
  pre_close: ['参考价', 'price', 86],
  open: ['开盘价', 'price', 86],
  high: ['最高价', 'price', 86],
  low: ['最低价', 'price', 86],
  change_pct: ['涨跌幅', 'pct', 94],
  change_amount: ['涨跌额', 'signed', 88],
  open_pct: ['开盘涨幅', 'pct', 96],
  amplitude: ['振幅', 'rate', 86],
  volume: ['成交量', 'lots', 100],
  amount: ['成交额', 'money', 104],
  vwap: ['成交均价', 'price', 96],
  total_shares: ['总股本', 'shares', 100],
  float_shares: ['流通股本', 'shares', 106],
  total_mv: ['总市值', 'money', 102],
  float_mv: ['流通市值', 'money', 106],
  turnover: ['换手率', 'rate', 86],
  peak_pct: ['最高涨幅', 'pct', 94],
  from_high_pct: ['高点回撤', 'pct', 94],
  vwap_bias_pct: ['均价偏离', 'pct', 94],
  limit_up: ['涨停价', 'price', 86],
  limit_down: ['跌停价', 'price', 86],
  limit_up_dist_pct: ['距涨停空间', 'rate', 108],
  pe_ttm: ['PE TTM', 'number', 116],
  pb: ['PB', 'number', 96],
  volume_ratio_rt: ['量比', 'number', 82],
  volume_ratio: ['日终量比', 'number', 94],
} as const
export type Field = keyof typeof columns
export const fields = Object.keys(columns) as Field[]
export const categories = {
  身份: fields.slice(0, 8),
  基础价格: fields.slice(8, 17),
  成交与容量: fields.slice(17, 25),
  日内表现: fields.slice(25, 28),
  价格边界: fields.slice(28, 31),
  估值及量能: fields.slice(31),
}
export const presets: Record<string, Field[]> = {
  基础行情: ['price', 'change_pct', 'amount', 'turnover', 'float_mv', 'volume_ratio_rt', 'volume_ratio'],
  日内量价: [
    'open',
    'high',
    'low',
    'open_pct',
    'amplitude',
    'vwap',
    'peak_pct',
    'from_high_pct',
    'vwap_bias_pct',
    'limit_up_dist_pct',
  ],
  成交与容量: ['volume', 'amount', 'total_shares', 'float_shares', 'total_mv', 'float_mv', 'turnover'],
  身份与估值: ['exchange', 'board', 'industry', 'list_date', 'is_st', 'suspended', 'pe_ttm', 'pb'],
}
export const units = {
  money: '元',
  price: '元',
  signed: '元',
  lots: '手',
  shares: '股',
  pct: '%',
  rate: '%',
  number: '倍',
  bool: '',
  text: '',
  date: '',
}
export const scopes = {
  all: '全部A股',
  watch: '当前自选',
  codes: '指定代码',
  SH: '上交所',
  SZ: '深交所',
  BJ: '北交所',
  主板: '主板',
  创业板: '创业板',
  科创板: '科创板',
  industry: '行业板块',
  concept: '概念板块',
}
export type Scope = { kind: keyof typeof scopes; codes?: string[]; board?: string; name?: string }
export type Rule = {
  enabled?: boolean
  field: Field
  op: 'min' | 'max' | 'range' | 'eq' | 'yes' | 'no'
  value: string
  end: string
  unit: string
}
export type Settings = {
  scope: Scope
  visible: Field[]
  rules: Rule[]
  sort: Field
  order: 'asc' | 'desc'
  q: string
  page: number
}
export const defaults: Settings = {
  scope: { kind: 'all' },
  visible: presets.基础行情,
  rules: [],
  sort: 'amount',
  order: 'desc',
  q: '',
  page: 0,
}
export const pageSize = 80

export function parseCodes(raw: string) {
  const codes = new Set<string>()
  for (const token of raw.split(/[\s,，;；]+/).filter(Boolean)) {
    const c = normalizeCode(token)
    if (!c) throw new Error('无法识别证券代码 ' + token)
    codes.add(c.slice(2) + '.' + c.slice(0, 2).toUpperCase())
  }
  return [...codes]
}

// null means a genuinely empty list. Omitting codes would query all A shares.
export function scopeArgs(scope: Scope, watch?: string[]): Record<string, string> | null {
  switch (scope.kind) {
    case 'all':
      return {}
    case 'codes':
    case 'watch': {
      const codes = scope.kind === 'codes' ? scope.codes : watch
      return codes?.length ? { codes: [...new Set(codes)].sort().join(',') } : null
    }
    case 'concept':
    case 'industry':
      return scope.board ? { board: scope.board } : null
    default:
      return { venue: scope.kind }
  }
}
export function filterable(field: Field) {
  return !['text', 'date'].includes(columns[field][1])
}
export function newRule(field: Field): Rule {
  const kind = columns[field][1]
  return {
    field,
    op: kind === 'bool' ? 'yes' : 'min',
    value: '',
    end: '',
    unit: kind === 'money' ? '亿元' : units[kind],
  }
}
export function ruleLabel(r: Rule) {
  const label = columns[r.field][0]
  if (r.op === 'yes' || r.op === 'no') return label + ' · ' + (r.op === 'yes' ? '是' : '否')
  const expr = r.op === 'range' ? r.value + ' – ' + r.end : { min: '≥ ', max: '≤ ', eq: '= ' }[r.op] + r.value
  return label + ' ' + expr + r.unit
}
export function ruleError(r: Rule) {
  if (r.op === 'yes' || r.op === 'no') return ''
  const nums = r.op === 'range' ? [r.value, r.end] : [r.value]
  if (nums.some((n) => !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(n.trim()) || !Number.isFinite(Number(toWire(n, r.unit)))))
    return '请填写有效数值'
  if (r.op === 'range' && Number(r.value) > Number(r.end)) return '下限不能大于上限'
  return ''
}
// Move the decimal point without introducing binary rounding at inclusive bounds.
export function toWire(raw: string, unit: string) {
  const places = unit === '万元' ? 4 : unit === '亿元' ? 8 : 0
  if (!places) return raw.trim()
  const [whole, fraction = ''] = raw.trim().split('.')
  const digits = (whole + fraction.padEnd(places, '0').slice(0, places)).replace(/^([+-]?)0+(?=\d)/, '$1')
  return digits + (fraction.length > places ? '.' + fraction.slice(places) : '')
}
export function predicates(rules: Rule[]) {
  const args: Record<string, string> = {}
  for (const r of [...rules].sort((a, b) => a.field.localeCompare(b.field))) {
    if (r.enabled === false) continue
    if (r.op === 'yes' || r.op === 'no') args[r.field] = String(r.op === 'yes')
    else {
      if (r.op !== 'max') args['min' + r.field] = toWire(r.value, r.unit)
      if (r.op !== 'min') args['max' + r.field] = toWire(r.op === 'range' ? r.end : r.value, r.unit)
    }
  }
  return args
}

export function pageArgs(s: Settings, watch?: string[]) {
  const scope = scopeArgs(s.scope, watch)
  if (!scope) return null
  return {
    view: 'table',
    ...scope,
    ...predicates(s.rules),
    q: s.q,
    sort: s.sort,
    order: s.order,
    fields: ['code', 'name', ...s.visible.slice().sort()].join(','),
    offset: String(s.page * pageSize),
    limit: String(pageSize),
  }
}
