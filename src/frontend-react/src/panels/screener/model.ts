import { normalizeCode } from '../../lib/contract.ts'

// Display metadata only. The table endpoint owns all values and comparisons.
const baseColumns = {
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
  delta_pct: ['区间涨幅变化', 'point', 116],
  delta_amount: ['成交增量', 'money', 102],
  relative: ['相对市场涨幅', 'point', 116],
  delta_relative: ['区间相对变化', 'point', 116],
  is_zt: ['达到涨停价', 'bool', 106],
  is_dt: ['达到跌停价', 'bool', 106],
  touched: ['今日触板', 'bool', 94],
  opened: ['触板未封', 'bool', 94],
  in_zt: ['正式涨停', 'bool', 94],
  in_dt: ['正式跌停', 'bool', 94],
  in_zb: ['正式炸板', 'bool', 94],
  in_yzt: ['昨日涨停', 'bool', 94],
  prev_board: ['昨日板位', 'integer', 96],
  board_count: ['今日板位', 'integer', 96],
  promoted: ['昨板晋级', 'bool', 94],
  first_seal: ['首封时间', 'time', 100],
  last_seal: ['末封时间', 'time', 100],
  seal_breaks: ['炸板次数', 'integer', 96],
  seal_fund: ['封单金额', 'money', 106],
  seal_amount_ratio: ['封成比', 'rate', 92],
  seal_mv_ratio: ['封流比', 'rate', 92],
  main_net: ['主力净额', 'money', 106],
  main_net_pct: ['主力净占比', 'pct', 104],
  pct_5d: ['5日涨幅', 'pct', 94],
  pct_10d: ['10日涨幅', 'pct', 98],
  pct_20d: ['20日涨幅', 'pct', 98],
  pct_60d: ['60日涨幅', 'pct', 98],
  pct_120d: ['120日涨幅', 'pct', 104],
  pct_250d: ['250日涨幅', 'pct', 104],
  drawdown_20d: ['20日回撤', 'pct', 98],
  drawdown_60d: ['60日回撤', 'pct', 98],
  pos_60d: ['60日位置', 'rate', 98],
  vol_ratio_5d: ['5日量能比', 'number', 98],
  vol_ratio_20d: ['20日量能比', 'number', 104],
  consec_up: ['连涨天数', 'integer', 96],
  bias_20: ['20日乖离率', 'pct', 108],
  atr14_pct: ['ATR14%', 'rate', 96],
  zt_count_10d: ['10日涨停次数', 'integer', 118],
  zt_count_20d: ['20日涨停次数', 'integer', 118],
} as const
export type FormulaID = `fx${number}`
export type Field = keyof typeof baseColumns | FormulaID
export const columns = baseColumns as Record<Field, readonly [string, keyof typeof units, number]>
export const fields = Object.keys(columns) as Field[]
export const categories = {
  身份: fields.slice(0, 8),
  基础价格: fields.slice(8, 17),
  成交与容量: fields.slice(17, 25),
  日内表现: fields.slice(25, 28),
  价格边界: fields.slice(28, 31),
  估值及量能: fields.slice(31, 35),
  区间变化: fields.slice(35, 39),
  短线状态: fields.slice(39, 43),
  连板与资金: fields.slice(43, 58),
  近期表现: fields.slice(58),
}
export const presets: Record<string, Field[]> = {
  基础行情: ['price', 'change_pct', 'amount', 'turnover', 'float_mv', 'volume_ratio_rt'],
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
  近期表现: ['price', 'change_pct', 'pct_5d', 'pct_20d', 'drawdown_20d', 'bias_20', 'zt_count_10d'],
  短线与资金: [
    'price',
    'change_pct',
    'turnover',
    'in_yzt',
    'prev_board',
    'opened',
    'board_count',
    'promoted',
    'seal_fund',
    'main_net',
  ],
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
  time: '',
  integer: '',
  formula: '',
  point: '个百分点',
  bool: '',
  text: '',
  date: '',
}
export const scopes = {
  all: '全部A股',
  watch: '当前自选',
  group: '固定分组',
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
export type Scope = { kind: keyof typeof scopes; groupId?: string; codes?: string[]; board?: string; name?: string }
export type Rule = {
  or?: boolean
  enabled?: boolean
  field: Field
  op: 'min' | 'max' | 'gt' | 'lt' | 'range' | 'eq' | 'yes' | 'no'
  value: string
  end: string
  unit: string
}
export type Settings = {
  definition?: string
  formulas?: Formula[]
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
    case 'group':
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
  return field.startsWith('fx') || !['text', 'date'].includes(columns[field][1])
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
export function ruleLabel(r: Rule, s?: Settings) {
  const label = s ? column(r.field, s)[0] : columns[r.field][0]
  if (r.op === 'yes' || r.op === 'no') return label + ' · ' + (r.op === 'yes' ? '是' : '否')
  const expr =
    r.op === 'range' ? r.value + ' – ' + r.end : { min: '≥ ', max: '≤ ', gt: '> ', lt: '< ', eq: '= ' }[r.op] + r.value
  return label + ' ' + expr + r.unit
}
export function ruleError(r: Rule) {
  if (r.op === 'yes' || r.op === 'no') return ''
  const nums = r.op === 'range' ? [r.value, r.end] : [r.value]
  if (nums.some((n) => !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(n.trim()) || !Number.isFinite(Number(toWire(n, r.unit)))))
    return '请填写有效数值'
  if (columns[r.field]?.[1] === 'time' && nums.some((n) => !/^([01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(n)))
    return '请填写六位时分秒，如 093500'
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
      if (r.op !== 'max' && r.op !== 'lt') args['min' + r.field] = toWire(r.value, r.unit)
      if (r.op !== 'min' && r.op !== 'gt') args['max' + r.field] = toWire(r.op === 'range' ? r.end : r.value, r.unit)
    }
  }
  return args
}

export type Formula = {
  completed?: boolean
  id: FormulaID
  name: string
  kind: 'bool' | 'number'
  expr: string
  template: string
  params: number[]
}

export function formulaTitle(f: Formula) {
  return f.params.length && f.name === f.template ? f.name + '(' + f.params.join(',') + ')' : f.name
}
export function column(field: Field, s: Settings): readonly [string, keyof typeof units, number] {
  const f = s.formulas?.find((x) => x.id === field)
  return f
    ? [
        formulaTitle(f),
        f.kind === 'number' ? 'formula' : 'bool',
        Math.max(106, Math.min(220, formulaTitle(f).length * 14 + 42)),
      ]
    : columns[field]
}
export function scanActive(s: Settings) {
  const history = (f: Field) => f.startsWith('fx') || categories.近期表现.includes(f)
  return history(s.sort) || s.visible.some(history) || s.rules.some((r) => r.enabled !== false && history(r.field))
}

// An OR starts another branch. Inside a branch all active rules must match.
// Dropping a disabled first leaf must not accidentally join its two neighbours.
export function ruleGroups(s: Settings, omit?: Field) {
  const branches: Rule[][] = [[]]
  for (const r of s.rules) {
    if (r.or) branches.push([])
    if (r.enabled !== false && r.field !== omit) branches[branches.length - 1].push(r)
  }
  return branches
}

function ruleClause(r: Rule) {
  const wire = predicates([r])
  return {
    field: r.field,
    strict: r.op === 'gt' || r.op === 'lt' || undefined,
    eq: wire[r.field] == null ? undefined : wire[r.field] === 'true',
    min: wire['min' + r.field] == null ? undefined : Number(wire['min' + r.field]),
    max: wire['max' + r.field] == null ? undefined : Number(wire['max' + r.field]),
  }
}

export function chartSignals(s: Settings) {
  return (s.formulas ?? []).flatMap((f) => {
    const rule = s.rules.find((r) => r.enabled !== false && r.field === f.id)
    if (!rule && s.sort !== f.id && !s.visible.includes(f.id)) return []
    const { id, kind, expr, completed } = f
    return [
      {
        label: rule ? ruleLabel(rule, s) : formulaTitle(f),
        expr,
        definition: s.definition,
        signal: JSON.stringify([{ id, kind, expr, completed }]),
        predicate: rule ? JSON.stringify(ruleClause(rule)) : undefined,
      },
    ]
  })
}

export function filterArgs(s: Settings, omit?: Field, explain = false): Record<string, string> {
  const groups = ruleGroups(s, omit).filter((group) => group.length)
  const args: Record<string, string> =
    (!explain || !groups.length) && groups.length <= 1 && !groups[0]?.some((r) => r.op === 'gt' || r.op === 'lt')
      ? predicates(groups[0] ?? [])
      : {
          where: JSON.stringify({
            any: groups.map((group) => ({
              all: group.map(ruleClause),
            })),
          }),
        }
  const used = groups.flat().map((r) => r.field)
  const fx = s.formulas?.filter((f) => used.includes(f.id) || (!omit && (f.id === s.sort || s.visible.includes(f.id))))
  if (s.definition && fx?.length) args.definition=s.definition
  if (fx?.length) args.formulas = JSON.stringify(fx.map(({ id, expr, kind, completed }) => ({ id, expr, kind, completed })))
  return args
}

export function sampleArgs(s: Settings, field: Field, watch?: string[]) {
  const scope = scopeArgs(s.scope, watch)
  return scope && { ...scope, ...filterArgs(s, field), q: s.q }
}

export function moveRule(rules: Rule[], index: number, to: number): Rule[] {
  const groups: Rule[][] = [[]]
  for (const r of rules) {
    if (r.or && r !== rules[0]) groups.push([])
    if (r !== rules[index]) groups.at(-1)!.push(r)
  }
  if (to === -1) groups.push([rules[index]])
  else groups[to].push(rules[index])
  return groups.filter((g) => g.length).flatMap((g, i) => g.map((r, j) => ({ ...r, or: i > 0 && j === 0 })))
}

export function withoutRule(rules: Rule[], f: Field) {
  const index = rules.findIndex((r) => r.field === f)
  if (index < 0) return rules
  const next = rules.filter((r) => r.field !== f)
  if (rules[index].or && next[index]) next[index] = { ...next[index], or: true }
  if (index === 0 && next[0]) next[0] = { ...next[0], or: false }
  return next
}

export function pageArgs(s: Settings, watch?: string[], whole = false) {
  const scope = scopeArgs(s.scope, watch)
  if (!scope) return null
  return {
    view: 'table',
    ...scope,
    ...filterArgs(s, undefined, whole),
    ...(whole ? { whole: '1' } : {}),
    q: s.q,
    sort: s.sort,
    order: s.order,
    fields: ['code', 'name', ...s.visible.slice().sort()].join(','),
    offset: whole ? '0' : String(s.page * pageSize),
    limit: String(pageSize),
  }
}
