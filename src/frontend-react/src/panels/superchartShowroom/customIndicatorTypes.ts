// 自定义指标的三端传输契约与纯表单辅助。
// 本文件不依赖 React / DOM；公式解析只重建编辑结构，不执行表达式。

export const CUSTOM_INDICATOR_OUTPUT_TYPES = [
  'line',
  'histogram',
  'cond_bar',
  'hline',
  'marker',
  'none',
] as const

export type CustomIndicatorOutputType = typeof CUSTOM_INDICATOR_OUTPUT_TYPES[number]
export type CustomIndicatorPlacement = 'overlay' | 'pane'
export type IndicatorGlossarySource = 'strict' | 'enhanced' | 'standard' | 'custom'

export const CUSTOM_INDICATOR_COLOR_KEYS = [
  'up',
  'down',
  'accent',
  'warn',
  'cyan',
  'muted',
] as const

export type CustomIndicatorColor = typeof CUSTOM_INDICATOR_COLOR_KEYS[number]

/** 图例色点与图表序列只允许读语义 token，不在业务组件中散写颜色值。 */
export const CUSTOM_INDICATOR_COLOR_TOKENS: Readonly<Record<CustomIndicatorColor, string>> = {
  up: '--up',
  down: '--down',
  accent: '--accent',
  warn: '--warn',
  cyan: '--chart-sc-ma30',
  muted: '--muted',
}

export const CUSTOM_INDICATOR_COLOR_LABELS: Readonly<Record<CustomIndicatorColor, string>> = {
  up: '涨 / 多头',
  down: '跌 / 空头',
  accent: '交互强调',
  warn: '警示 / 异动',
  cyan: '青蓝参照',
  muted: '中性常规',
}

export interface TermGlossaryWire {
  /** 浮卡标题，也是三端检索同一术语时使用的名字。 */
  term: string
  /** 一句话人话摘要；自定义指标保存前必填。 */
  summary: string
  /** 公式、触发条件或统计口径。 */
  formulaHint?: string
  /** 不便结构化成语义色图例时的补充颜色说明。 */
  colorHint?: string
  /** 防误读红线：适用范围、缺口与不能推出的结论。 */
  caveat?: string
}

export interface LegendNoteWire {
  color: CustomIndicatorColor
  label: string
  /** 该颜色或档位的具体含义；条件柱通常填触发公式。 */
  meaning: string
}

export interface IndicatorGlossaryEntryWire extends TermGlossaryWire {
  source: IndicatorGlossarySource
  legendGuide: readonly LegendNoteWire[]
}

export interface CustomIndicatorVarWire {
  /** 通达信变量名或数值参数名。 */
  key: string
  /** 数字参数直接写数字；中间变量写完整表达式，不含 :=。 */
  expression: string
}

export interface CondColorRuleWire {
  /** 有序条件，求值时首条命中的规则决定颜色。 */
  condition: string
  color: CustomIndicatorColor
  /** 图例中的人话含义，不只重复公式。 */
  legend: string
}

export interface CustomIndicatorOutputWire {
  /** 选股器引用名的末段：custom.<id>.<key>。 */
  key: string
  label: string
  /** 普通输出为求值表达式；条件柱为柱顶表达式。 */
  expression: string
  type: CustomIndicatorOutputType
  color?: CustomIndicatorColor
  /** 仅 cond_bar 使用，数组顺序即规则优先级。 */
  rules?: readonly CondColorRuleWire[]
}

export interface CustomIndicatorSpecWire {
  /** 小写字母开头的稳定 ID，用于选股器引用。 */
  id: string
  name: string
  abbr: string
  kind: CustomIndicatorPlacement
  vars: readonly CustomIndicatorVarWire[]
  outputs: readonly CustomIndicatorOutputWire[]
  glossary: IndicatorGlossaryEntryWire
  /** 与 vars / outputs 同步的通达信多行公式。 */
  rawFormula: string
  /** 已保存指标携带创建/更新时间，供后端严格区分新建与编辑，防止重复 ID 静默覆盖。 */
  createdAt?: string
  updatedAt?: string
}

export interface CustomIndicatorValidationWire {
  valid: boolean
  errors: string[]
  warnings: string[]
  /** 公式窗口与 REF 所需的最少历史 K 线数。 */
  minBars: number
  /** 当前可供选股器引用的非隐藏输出。 */
  references: string[]
}

export interface EvalCustomIndicatorsResultWire {
  id: string
  /** key 与 outputs.key 对应；缺数必须保留 null，不能用 0 代替。 */
  series: Readonly<Record<string, readonly (number | null)[]>>
  errors: string[]
  warnings: string[]
}

export interface CustomIndicatorFormulaParseResult {
  spec: CustomIndicatorSpecWire
  errors: string[]
  warnings: string[]
}

export const CUSTOM_INDICATOR_OUTPUT_TYPE_LABELS: Readonly<Record<CustomIndicatorOutputType, string>> = {
  line: '折线',
  histogram: '直方柱',
  cond_bar: '多色条件柱',
  hline: '水平参照线',
  marker: '条件标记',
  none: '隐藏输出',
}

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const CUSTOM_ID_RE = /^[a-z][a-z0-9_]{0,39}$/

const FORMULA_COLOR_NAMES: Readonly<Record<CustomIndicatorColor, string>> = {
  up: 'COLORRED',
  down: 'COLORGREEN',
  accent: 'COLORBLUE',
  warn: 'COLORYELLOW',
  cyan: 'COLORCYAN',
  muted: 'COLORWHITE',
}

function emptyGlossary(): IndicatorGlossaryEntryWire {
  return {
    term: '',
    source: 'custom',
    summary: '',
    legendGuide: [],
  }
}

export function createCustomIndicatorVar(index = 1): CustomIndicatorVarWire {
  return {key: `N${Math.max(1, index)}`, expression: '5'}
}

export function createCustomIndicatorOutput(index = 1): CustomIndicatorOutputWire {
  return {
    key: `out${Math.max(1, index)}`,
    label: `输出 ${Math.max(1, index)}`,
    expression: 'C',
    type: 'line',
    color: 'accent',
    rules: [],
  }
}

export function createEmptyCustomIndicatorSpec(): CustomIndicatorSpecWire {
  const suffix = Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, '') || '0001'
  const spec: CustomIndicatorSpecWire = {
    id: `my_ind_${suffix}`,
    name: '',
    abbr: '',
    kind: 'pane',
    vars: [],
    outputs: [createCustomIndicatorOutput()],
    glossary: emptyGlossary(),
    rawFormula: '',
  }
  return {...spec, rawFormula: serializeCustomIndicatorSpec(spec)}
}

/** 编辑前深拷贝可变分支，避免内置样板被表单原地修改。 */
export function cloneCustomIndicatorSpec(spec: CustomIndicatorSpecWire): CustomIndicatorSpecWire {
  return {
    ...spec,
    vars: spec.vars.map(item => ({...item})),
    outputs: spec.outputs.map(item => ({
      ...item,
      rules: item.rules?.map(rule => ({...rule})) ?? [],
    })),
    glossary: {
      ...spec.glossary,
      legendGuide: spec.glossary.legendGuide.map(item => ({...item})),
    },
  }
}

export function normalizeCustomIndicatorId(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  if (!normalized) return ''
  return /^[a-z]/.test(normalized) ? normalized : `ind_${normalized}`.slice(0, 40)
}

export function customIndicatorReference(id: string, key: string): string {
  const cleanId = id.trim()
  const cleanKey = key.trim()
  return cleanId && cleanKey ? `custom.${cleanId}.${cleanKey}` : ''
}

export function customIndicatorReferences(spec: CustomIndicatorSpecWire): string[] {
  if (!CUSTOM_ID_RE.test(spec.id.trim())) return []
  return spec.outputs
    .filter(output => output.type !== 'none' && output.key.trim())
    .map(output => customIndicatorReference(spec.id, output.key))
}

export function buildCustomIndicatorLegendGuide(
  outputs: readonly CustomIndicatorOutputWire[],
): LegendNoteWire[] {
  const notes: LegendNoteWire[] = []
  for (const output of outputs) {
    if (output.type === 'none') continue
    if (output.type === 'cond_bar') {
      for (const rule of output.rules ?? []) {
        if (!rule.condition.trim() && !rule.legend.trim()) continue
        notes.push({
          color: rule.color,
          label: rule.legend.trim() || '未命名条件',
          meaning: rule.condition.trim() || '条件待补充',
        })
      }
      continue
    }
    if (!output.color) continue
    notes.push({
      color: output.color,
      label: output.label.trim() || output.key.trim() || '未命名输出',
      meaning: CUSTOM_INDICATOR_OUTPUT_TYPE_LABELS[output.type],
    })
  }
  return notes
}

function formulaColor(color: CustomIndicatorColor | undefined): string {
  return color ? FORMULA_COLOR_NAMES[color] : ''
}

/** 表单与粘贴模式共用的规范公式序列化，保存时不会带回另一模式的旧文本。 */
export function serializeCustomIndicatorSpec(spec: CustomIndicatorSpecWire): string {
  const lines: string[] = []
  for (const item of spec.vars) {
    if (!item.key.trim() && !item.expression.trim()) continue
    lines.push(`${item.key.trim()}:=${item.expression.trim()};`)
  }
  for (const output of spec.outputs) {
    const key = output.key.trim()
    const expression = output.expression.trim()
    if (output.type === 'cond_bar') {
      for (const rule of output.rules ?? []) {
        lines.push(
          `STICKLINE(${rule.condition.trim()},0,${expression},2,0),${formulaColor(rule.color)};`,
        )
      }
      continue
    }
    const styles: string[] = []
    if (output.type === 'histogram') styles.push('STICK')
    if (output.type === 'hline') styles.push('DOTLINE')
    if (output.type === 'marker') styles.push('POINTDOT')
    if (output.type === 'none') styles.push('NODRAW')
    const color = formulaColor(output.color)
    if (color) styles.push(color)
    lines.push(`${key}:${expression}${styles.length ? `,${styles.join(',')}` : ''};`)
  }
  return lines.join('\n')
}

function splitTopLevel(input: string, separator: ',' | ';' = ','): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]
    if (char === '(') depth += 1
    if (char === ')') depth = Math.max(0, depth - 1)
    if (char === separator && depth === 0) {
      parts.push(input.slice(start, i))
      start = i + 1
    }
  }
  parts.push(input.slice(start))
  return parts
}

function matchingParenIndex(input: string, open: number): number {
  let depth = 0
  for (let i = open; i < input.length; i += 1) {
    if (input[i] === '(') depth += 1
    if (input[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

function colorFromStyles(
  styles: readonly string[],
  context: string,
  warnings: string[],
): CustomIndicatorColor {
  const colorStyle = styles.find(style => style.startsWith('COLOR'))
  if (!colorStyle) {
    warnings.push(`${context} 未声明颜色，已降级为 accent 语义色。`)
    return 'accent'
  }
  switch (colorStyle) {
    case 'COLORRED': return 'up'
    case 'COLORGREEN': return 'down'
    case 'COLORBLUE': return 'accent'
    case 'COLORYELLOW': return 'warn'
    case 'COLORCYAN': return 'cyan'
    case 'COLORWHITE': return 'muted'
    default:
      warnings.push(`${context} 的 ${colorStyle} 不在语义色板内，已降级为 accent。`)
      return 'accent'
  }
}

function outputTypeFromStyles(styles: readonly string[]): CustomIndicatorOutputType {
  if (styles.includes('NODRAW')) return 'none'
  if (styles.includes('POINTDOT')) return 'marker'
  if (styles.includes('DOTLINE')) return 'hline'
  if (styles.includes('STICK')) return 'histogram'
  return 'line'
}

/**
 * 解析 := 中间变量、: 输出与 STICKLINE 有序条件柱。
 * 多条 STICKLINE 合并为一个 cond_bar；未知颜色只降级并给 warning，不静默换色。
 */
export function parseCustomIndicatorFormula(
  rawFormula: string,
  base: CustomIndicatorSpecWire = createEmptyCustomIndicatorSpec(),
): CustomIndicatorFormulaParseResult {
  const spec = cloneCustomIndicatorSpec(base)
  const vars: CustomIndicatorVarWire[] = []
  const outputs: CustomIndicatorOutputWire[] = []
  const errors: string[] = []
  const warnings: string[] = []
  const statements = rawFormula
    .replace(/\{[^}]*\}/g, '')
    .split(/[;\r\n]+/)

  statements.forEach((rawStatement, index) => {
    const statement = rawStatement.trim()
    if (!statement) return
    const location = `第 ${index + 1} 段`

    if (/^STICKLINE\s*\(/i.test(statement)) {
      const open = statement.indexOf('(')
      const close = matchingParenIndex(statement, open)
      if (open < 0 || close < 0) {
        errors.push(`${location} STICKLINE 缺少右括号。`)
        return
      }
      const args = splitTopLevel(statement.slice(open + 1, close)).map(item => item.trim())
      if (args.length < 2 || !args[0] || !args[1]) {
        errors.push(`${location} STICKLINE 至少需要条件与柱体边界。`)
        return
      }
      const trailing = statement.slice(close + 1).replace(/^,/, '')
      const styles = splitTopLevel(trailing).map(item => item.trim().toUpperCase()).filter(Boolean)
      const color = colorFromStyles(styles, location, warnings)
      const expression = args[2]?.trim() || args[1]
      const rule: CondColorRuleWire = {condition: args[0], color, legend: args[0]}
      const existing = outputs.find(output => output.type === 'cond_bar')
      if (existing) {
        if (existing.expression !== expression) {
          warnings.push(`${location} 的柱顶表达式与首条 STICKLINE 不同，编辑结构沿用首条；原始公式仍完整保留。`)
        }
        existing.rules = [...(existing.rules ?? []), rule]
      } else {
        const baseCond = spec.outputs.find(output => output.type === 'cond_bar')
        outputs.push({
          key: baseCond?.key ?? 'cond_bar',
          label: baseCond?.label ?? '条件柱',
          expression,
          type: 'cond_bar',
          rules: [rule],
        })
      }
      return
    }

    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*(:=|:)\s*([\s\S]+)$/.exec(statement)
    if (!match) {
      errors.push(`${location} 无法识别，仅支持 :=、: 与 STICKLINE。`)
      return
    }
    const [, rawKey, operator, rhs] = match
    const key = rawKey.toLowerCase()
    if (operator === ':=') {
      vars.push({key, expression: rhs.trim()})
      return
    }
    const parts = splitTopLevel(rhs)
    const expression = parts.shift()?.trim() ?? ''
    const styles = parts.map(item => item.trim().toUpperCase()).filter(Boolean)
    const type = outputTypeFromStyles(styles)
    const color = colorFromStyles(styles, `${location} ${rawKey}`, warnings)
    const baseOutput = spec.outputs.find(output => output.key.toLowerCase() === key)
    outputs.push({key, label: baseOutput?.label ?? rawKey, expression, type, color, rules: []})
  })

  spec.vars = vars
  spec.outputs = outputs
  spec.rawFormula = rawFormula
  spec.glossary = {
    ...spec.glossary,
    legendGuide: buildCustomIndicatorLegendGuide(outputs),
  }
  if (!rawFormula.trim()) errors.push('公式为空，请粘贴至少一条输出。')
  if (rawFormula.trim() && outputs.length === 0 && errors.length === 0) {
    errors.push('公式没有可视输出，请添加 : 输出或 STICKLINE。')
  }
  return {spec, errors, warnings}
}

function numericArguments(expression: string, variables: Readonly<Record<string, number>>): number[] {
  const periods: number[] = []
  const callRe = /\b(MA|EMA|REF|HHV|LLV|SUM|STD|WMA|SMA|COUNT)\s*\(([^()]*)\)/gi
  for (const match of expression.matchAll(callRe)) {
    const fn = match[1].toUpperCase()
    const args = splitTopLevel(match[2]).map(item => item.trim())
    const rawPeriod = args[1]
    if (!rawPeriod) continue
    const period = Number(rawPeriod) || variables[rawPeriod.toUpperCase()]
    if (Number.isFinite(period) && period > 0) {
      periods.push(Math.ceil(period) + (fn === 'REF' ? 1 : 0))
    }
  }
  if (/\bCROSS\s*\(/i.test(expression)) periods.push(2)
  return periods
}

export function inferCustomIndicatorMinBars(spec: CustomIndicatorSpecWire): number {
  const numericVars: Record<string, number> = {}
  for (const item of spec.vars) {
    const value = Number(item.expression)
    if (item.key.trim() && Number.isFinite(value)) numericVars[item.key.trim().toUpperCase()] = value
  }
  let minBars = 1
  const expressions = [
    ...spec.vars.map(item => item.expression),
    ...spec.outputs.flatMap(output => [
      output.expression,
      ...(output.rules ?? []).map(rule => rule.condition),
    ]),
  ]
  for (const expression of expressions) {
    for (const period of numericArguments(expression, numericVars)) {
      minBars = Math.max(minBars, period)
    }
  }
  return minBars
}

export function validateCustomIndicatorSpec(spec: CustomIndicatorSpecWire): CustomIndicatorValidationWire {
  const errors: string[] = []
  const warnings: string[] = []
  const id = spec.id.trim()

  if (!CUSTOM_ID_RE.test(id)) errors.push('指标 ID 需以小写字母开头，仅含小写字母、数字、下划线，最长 40 位。')
  if (!spec.name.trim()) errors.push('指标名称必填。')
  if (!spec.abbr.trim()) errors.push('指标短标必填。')
  if (!spec.glossary.summary.trim()) {
    errors.push('术语解释 summary 必填：请用一句话说明指标含义。')
  }

  const varKeys = new Set<string>()
  spec.vars.forEach((item, index) => {
    const key = item.key.trim()
    const normalized = key.toLowerCase()
    if (!IDENTIFIER_RE.test(key)) errors.push(`变量 ${index + 1} 的名称不是有效标识符。`)
    if (varKeys.has(normalized)) errors.push(`变量 ${key || index + 1} 重复。`)
    varKeys.add(normalized)
    if (!item.expression.trim()) errors.push(`变量 ${key || index + 1} 的表达式不能为空。`)
  })

  if (spec.outputs.length === 0) errors.push('至少需要一条输出线。')
  if (!spec.outputs.some(output => output.type !== 'none')) errors.push('至少需要一条非隐藏输出。')
  const outputKeys = new Set<string>()
  spec.outputs.forEach((output, index) => {
    const key = output.key.trim()
    const normalized = key.toLowerCase()
    const name = key || `输出 ${index + 1}`
    if (!IDENTIFIER_RE.test(key)) errors.push(`${name} 的 key 不是有效标识符。`)
    if (outputKeys.has(normalized)) errors.push(`输出 ${name} 的 key 重复。`)
    outputKeys.add(normalized)
    if (!output.label.trim()) errors.push(`${name} 的显示名必填。`)
    if (!output.expression.trim()) errors.push(`${name} 的表达式不能为空。`)
    if (!CUSTOM_INDICATOR_OUTPUT_TYPES.includes(output.type)) errors.push(`${name} 的输出类型无效。`)
    if (output.color && !CUSTOM_INDICATOR_COLOR_KEYS.includes(output.color)) {
      errors.push(`${name} 使用了语义色板之外的颜色。`)
    }
    if (output.type === 'none') warnings.push(`${name} 为隐藏输出，不生成图表序列与选股器引用。`)
    if (output.type === 'cond_bar') {
      if (!output.rules?.length) errors.push(`${name} 至少需要一条有序颜色条件。`)
      output.rules?.forEach((rule, ruleIndex) => {
        if (!rule.condition.trim()) errors.push(`${name} 的条件 ${ruleIndex + 1} 不能为空。`)
        if (!rule.legend.trim()) errors.push(`${name} 的条件 ${ruleIndex + 1} 需要图例含义。`)
        if (!CUSTOM_INDICATOR_COLOR_KEYS.includes(rule.color)) {
          errors.push(`${name} 的条件 ${ruleIndex + 1} 使用了语义色板之外的颜色。`)
        }
      })
    }
  })

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    minBars: inferCustomIndicatorMinBars(spec),
    references: customIndicatorReferences(spec),
  }
}

export const CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE: CustomIndicatorSpecWire = {
  id: 'custom_vol_color',
  name: '自定义多色量柱',
  abbr: 'MVOL',
  kind: 'pane',
  vars: [{key: 'N', expression: '5'}],
  outputs: [
    {
      key: 'volume',
      label: '多色量柱',
      expression: 'V',
      type: 'cond_bar',
      rules: [
        {condition: 'V>=1.5*MA(V,N) AND C>=O', color: 'up', legend: '放量阳线'},
        {condition: 'V>=1.5*MA(V,N) AND C<O', color: 'down', legend: '放量阴线'},
        {condition: 'V<0.7*MA(V,N)', color: 'warn', legend: '缩量异动'},
        {condition: '1=1', color: 'muted', legend: '常规量能'},
      ],
    },
    {
      key: 'mv5',
      label: '5 日均量',
      expression: 'MA(V,N)',
      type: 'line',
      color: 'cyan',
      rules: [],
    },
  ],
  glossary: {
    term: '自定义多色量柱',
    source: 'custom',
    summary: '用成交量相对 5 日均量的倍数和 K 线阴阳分色，查看放量与缩量。',
    formulaHint: '放量：V≥1.5×MA(V,5)；缩量：V<0.7×MA(V,5)；规则自上而下首条命中。',
    colorHint: '红绿只描述放量阴阳线，琥珀标出缩量，灰色为常规量。',
    caveat: '量柱颜色不是独立买卖信号；样本不足或成交量缺失时应留空，不当作零量。',
    legendGuide: [
      {color: 'up', label: '放量阳线', meaning: 'V≥1.5×5 日均量且 C≥O'},
      {color: 'down', label: '放量阴线', meaning: 'V≥1.5×5 日均量且 C<O'},
      {color: 'warn', label: '缩量异动', meaning: 'V<0.7×5 日均量'},
      {color: 'muted', label: '常规量能', meaning: '以上条件均未命中'},
      {color: 'cyan', label: '5 日均量', meaning: '成交量的 5 周期简单均线'},
    ],
  },
  rawFormula: [
    'N:=5;',
    'STICKLINE(V>=1.5*MA(V,N) AND C>=O,0,V,2,0),COLORRED;',
    'STICKLINE(V>=1.5*MA(V,N) AND C<O,0,V,2,0),COLORGREEN;',
    'STICKLINE(V<0.7*MA(V,N),0,V,2,0),COLORYELLOW;',
    'STICKLINE(1=1,0,V,2,0),COLORWHITE;',
    'MV5:MA(V,N),COLORCYAN;',
  ].join('\n'),
}

export const CUSTOM_XYS_LINES_TEMPLATE: CustomIndicatorSpecWire = {
  id: 'custom_xys_lines',
  name: '自定义动量双线 XYS',
  abbr: 'XYS',
  kind: 'pane',
  vars: [
    {key: 'WY1', expression: '(2*C+H+L)/3'},
    {key: 'WY4', expression: 'EMA(EMA(EMA(WY1,3),3),3)'},
    {key: 'XYS0', expression: '(WY4/REF(WY4,1)-1)*100'},
  ],
  outputs: [
    {key: 'xys1', label: 'XYS1 快线', expression: 'MA(XYS0,2)', type: 'line', color: 'accent', rules: []},
    {key: 'xys2', label: 'XYS2 慢线', expression: 'MA(XYS0,3)', type: 'line', color: 'warn', rules: []},
  ],
  glossary: {
    term: '自定义动量双线 XYS',
    source: 'custom',
    summary: '把三次平滑后的加权价格变化率压成快慢两条线，观察短期动量方向与交叉。',
    formulaHint: 'WY1=(2C+H+L)/3；WY4=EMA³(WY1,3)；XYS0=(WY4/REF(WY4,1)-1)×100；XYS1/2=MA(XYS0,2/3)。',
    colorHint: '冷蓝为 XYS1 快线，琥珀为 XYS2 慢线；颜色只区分线序。',
    caveat: '均线交叉只描述动量变化，不构成独立买卖信号；价格缺失时不得用零值续算。',
    legendGuide: [
      {color: 'accent', label: 'XYS1 快线', meaning: 'XYS0 的 2 周期简单均值'},
      {color: 'warn', label: 'XYS2 慢线', meaning: 'XYS0 的 3 周期简单均值'},
    ],
  },
  rawFormula: [
    'WY1:=(2*C+H+L)/3;',
    'WY4:=EMA(EMA(EMA(WY1,3),3),3);',
    'XYS0:=(WY4/REF(WY4,1)-1)*100;',
    'XYS1:MA(XYS0,2),COLORBLUE;',
    'XYS2:MA(XYS0,3),COLORYELLOW;',
  ].join('\n'),
}

export const BUILTIN_CUSTOM_INDICATOR_TEMPLATES: readonly CustomIndicatorSpecWire[] = [
  CUSTOM_MULTI_COLOR_VOLUME_TEMPLATE,
  CUSTOM_XYS_LINES_TEMPLATE,
]
