import { type Field, type Rule, columns, newRule, toWire, ruleError } from './model.ts'

type Bucket = { label: string; op: '>=' | '<=' | 'between'; value: number; value2?: number }
export type Definition = {
  kind: 'number' | 'bool'
  ops: string[]
  scaleHint: string
  summary: string
  presets: Bucket[] | null
  histogram: boolean
}
export type Definitions = { fields: Partial<Record<Field, Definition>> }
export const frequent: Field[] = [
  'change_pct',
  'turnover',
  'volume_ratio_rt',
  'amount',
  'float_mv',
  'price',
  'total_mv',
  'amplitude',
  'is_st',
  'suspended',
]
export const groups = [
  '常用',
  '基础价格',
  '成交与容量',
  '日内表现',
  '价格边界',
  '近期表现',
  '短线状态',
  '连板与资金',
  '区间变化',
  '技术与公式',
  '估值及量能',
  '身份',
]

// Shift decimal digits, including actual observed endpoints, without rounding into a neighbouring bucket.
export function displayInput(n: number, unit: string) {
  const places = unit === '亿元' ? 8 : unit === '万元' ? 4 : 0
  const [mantissa, exp] = String(Math.abs(n)).split('e')
  const [integer, frac = ''] = mantissa.split('.')
  const digits = integer + frac,
    pos = integer.length + Number(exp || 0) - places
  const whole = pos > 0 ? digits.padEnd(pos, '0').slice(0, pos) : '0'
  const part = ('0'.repeat(Math.max(0, -pos)) + digits.slice(Math.max(pos, 0))).replace(/0+$/, '')
  return (n < 0 ? '-' : '') + whole.replace(/^0+(?=\d)/, '') + (part ? '.' + part : '')
}

export function convertRule(draft: Rule, unit: string): Rule {
  const convert = (raw: string) =>
    raw.trim() && Number.isFinite(Number(toWire(raw, draft.unit)))
      ? displayInput(Number(toWire(raw, draft.unit)), unit)
      : raw
  return { ...draft, unit, value: convert(draft.value), end: convert(draft.end) }
}

export function quickRules(field: Field, def: Definition, unit: string) {
  const items = def.presets ?? []
  return items
    .filter((b) => def.ops.includes(b.op))
    .map((b) => {
      const op = ({ '<=': 'max', '>=': 'min', between: 'range' } as const)[b.op]
      const value = displayInput(b.value, unit),
        end = b.value2 == null ? '' : displayInput(b.value2, unit)
      const rule: Rule = { ...newRule(field), op, value, end, unit }
      const label = (op === 'range' ? value + '–' + end : (op === 'min' ? '≥ ' : '≤ ') + value) + unit
      return { rule, label, title: b.label.split(' ')[0].replace(/[<>≤≥].*/, '') || columns[field][0] }
    })
}

export function bounds(draft: Rule) {
  if (ruleError(draft) || ['yes', 'no'].includes(draft.op)) return {}
  const v = Number(toWire(draft.value, draft.unit))
  return {
    lo: draft.op === 'max' || draft.op === 'lt' ? undefined : v,
    hi:
      draft.op === 'range'
        ? Number(toWire(draft.end, draft.unit))
        : draft.op === 'min' || draft.op === 'gt'
          ? undefined
          : v,
  }
}

// Keep tails in the two outside bars if a handful of outliers compresses the centre.
// Occupied bins carry their actual first and last values for exact inclusive filters.
export function histogram(values: number[], n = 32) {
  const xs = [...values].sort((a, b) => a - b)
  if (!xs.length) return []
  const min = xs[0],
    max = xs[xs.length - 1]
  if (min === max) return [{ min, max, count: xs.length }]
  const trim = Math.floor(xs.length * 0.02)
  const left = xs[trim],
    right = xs[xs.length - 1 - trim]
  const tails = right > left && max - min > 2 * (right - left)
  const start = tails ? left : min,
    step = ((tails ? right : max) - start) / (tails ? n - 2 : n)
  const bins = Array.from({ length: n }, (_, i) => ({
    min: start + step * (i - Number(tails)),
    max: start + step * (i + 1 - Number(tails)),
    count: 0,
  }))
  for (const x of xs) {
    const i = Math.max(0, Math.min(n - 1, Math.floor((x - start) / step) + Number(tails)))
    const b = bins[i]
    if (!b.count) b.min = x
    b.max = x
    b.count++
  }
  return bins
}
