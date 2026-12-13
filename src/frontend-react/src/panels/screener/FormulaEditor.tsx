import { useState } from 'react'
import { formulaTitle, withoutRule, type Formula, type FormulaID, type Rule, type Settings } from './model'

type Example = {
  name: string
  params: [string, number][]
  build: (p: number[]) => string
  numeric?: boolean
}

// Editable expressions, deliberately no indicator calculations in the UI.
export const examples: Example[] = [
  { name: '近期涨停', params: [['窗口', 10]], build: ([k]) => `exist(is_zt, ${k})` },
  {
    name: '均线多头',
    params: [
      ['短期', 5],
      ['中期', 10],
      ['长期', 20],
    ],
    build: ([a, b, c]) => `ma(close,${a}) > ma(close,${b}) and ma(close,${b}) > ma(close,${c})`,
  },
  { name: '站上均线', params: [['周期', 20]], build: ([k]) => `close > ma(close, ${k})` },
  {
    name: 'MACD 金叉',
    params: [
      ['快线', 12],
      ['慢线', 26],
      ['信号', 9],
    ],
    build: ([a, b, c]) => `cross(macd_dif(${a},${b}), macd_dea(${a},${b},${c}))`,
  },
  { name: '底确认', params: [['窗口', 5]], build: ([k]) => `exist(td_bottom_confirm, ${k})` },
  { name: '箱体突破', params: [['窗口', 1]], build: ([k]) => `exist(boxz_breakout, ${k})` },
  { name: '超过历史均量', params: [['周期', 5]], build: ([k]) => `volume > ref(ma(volume, ${k}), 1)` },
  { name: '均线偏离%', params: [['周期', 20]], numeric: true, build: ([k]) => `(close / ma(close, ${k}) - 1) * 100` },
  { name: '自定义公式', params: [], numeric: true, build: () => '' },
]

function preset(id: FormulaID, example: Example): Formula {
  const params = example.params.map((p) => p[1])
  return {
    id,
    name: example.name,
    params,
    template: example.name,
    expr: example.build(params),
    kind: example.numeric ? 'number' : 'bool',
  }
}

export function FormulaEditor({
  id,
  initial,
  s,
  update,
  close,
}: {
  id: FormulaID
  initial: string
  s: Settings
  update: (patch: Partial<Settings>) => void
  close: () => void
}) {
  const saved = s.formulas?.find((f) => f.id === id)
  const old = s.rules.find((r) => r.field === id)
  const [f, set] = useState(() => saved ?? preset(id, examples.find((e) => e.name === initial) ?? examples[0]))
  const [display, show] = useState(saved ? s.visible.includes(id) : true)
  const [sort, order] = useState(s.sort === id)
  const [op, choose] = useState<Rule['op'] | 'off'>(old?.op ?? (f.kind === 'bool' ? 'yes' : 'off'))
  const [value, input] = useState(old?.value ?? '')
  const [end, until] = useState(old?.end ?? '')
  const [error, warn] = useState('')
  const example = examples.find((e) => e.name === f.template)!
  const number = f.kind === 'number'
  const recursive = /macd_|td_|ema\(|kdj_|rsi\(/i.test(f.expr)
  const title = f.name.trim()
  const note =
    (recursive ? '递推指标按完整图表历史计算，首次全市场取数较慢。' : '窗口按有效日 K 计，跳过全天停牌。') +
    '成交量用手，金额用元。快照字段只能取当前值。'
  function save() {
    if (!title || !f.expr.trim()) return warn('请填写名称和表达式')
    if (s.formulas?.some((x) => formulaTitle(x) === formulaTitle({ ...f, name: title }) && x.id !== id))
      return warn('请使用不同的公式名称')
    if (f.params.some((n) => !Number.isInteger(n) || n < 1 || n > 500)) return warn('周期应为 1 至 500 的整数')
    if (!display && !sort && op === 'off') return warn('请选择筛选条件、结果列或排序用途')
    if (
      number &&
      op !== 'off' &&
      (!value.trim() ||
        !Number.isFinite(Number(value)) ||
        (op === 'range' && (!end.trim() || !Number.isFinite(Number(end)) || Number(end) < Number(value))))
    )
      return warn('请检查数值与区间上下限')
    const rule: Rule = { field: id, enabled: true, op: op === 'off' ? 'yes' : op, value, end, unit: '', or: old?.or }
    const rules =
      op === 'off'
        ? withoutRule(s.rules, id)
        : old
          ? s.rules.map((r) => (r.field === id ? rule : r))
          : [...s.rules, rule]
    const visible = display
      ? s.visible.includes(id)
        ? s.visible
        : [id, ...s.visible]
      : s.visible.filter((v) => v !== id)
    const formulas = [...(s.formulas ?? []).filter((x) => x.id !== id), { ...f, name: title, expr: f.expr.trim() }]
    update({
      rules,
      visible,
      formulas,
      page: 0,
      sort: sort ? id : s.sort === id ? 'amount' : s.sort,
      order: sort && s.sort !== id ? 'desc' : s.order,
    })
    warn('')
  }
  return (
    <form
      className="condition-editor scan-formula"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div className="condition-heading">
        <strong>技术与公式</strong>
        <span title={note} className="text-muted">
          日 K · 定点前复权 · 含当前柱
        </span>
      </div>
      <div className="condition-values">
        <select
          aria-label="技术模板"
          className="condition-select"
          value={f.template}
          onChange={(e) => {
            const next = preset(id, examples.find((v) => v.name === e.target.value)!)
            set(next)
            choose(next.kind === 'bool' ? 'yes' : 'off')
            warn('')
          }}
        >
          {examples.map((e) => (
            <option key={e.name}>{e.name}</option>
          ))}
        </select>
        {example.params.map(([label], i) => (
          <label key={label}>
            {label}{' '}
            <input
              type="number"
              min={1}
              max={500}
              className="condition-input num"
              value={f.params[i] || ''}
              aria-label={label}
              onChange={(e) => {
                const params = f.params.map((v, j) => (i === j ? Number(e.target.value) : v))
                set({ ...f, params, expr: example.build(params) })
              }}
            />
          </label>
        ))}
      </div>
      <textarea
        className="condition-input num"
        aria-label="公式表达式"
        placeholder="例如 close / ma(close,20)"
        value={f.expr}
        maxLength={1000}
        onChange={(e) => set({ ...f, expr: e.target.value, template: '自定义公式', params: [] })}
      />
      <div className="condition-values">
        <input
          className="condition-input"
          aria-label="公式列名"
          maxLength={12}
          placeholder="列名"
          value={f.name}
          onChange={(e) => set({ ...f, name: e.target.value })}
        />
        <select
          className="condition-select"
          aria-label="公式类型"
          value={f.kind}
          onChange={(e) => {
            set({ ...f, kind: e.target.value as Formula['kind'] })
            choose(e.target.value === 'number' ? 'off' : 'yes')
          }}
        >
          <option value="bool">真假</option>
          <option value="number">数值</option>
        </select>
        <select
          className="condition-select"
          aria-label="公式筛选"
          value={op}
          onChange={(e) => choose(e.target.value as typeof op)}
        >
          <option value="off">不限</option>
          {number ? (
            <>
              <option value="min">≥</option>
              <option value="max">≤</option>
              <option value="gt">&gt;</option>
              <option value="lt">&lt;</option>
              <option value="range">区间</option>
              <option value="eq">等于</option>
            </>
          ) : (
            <>
              <option value="yes">是</option>
              <option value="no">否</option>
            </>
          )}
        </select>
        {number && op !== 'off' && (
          <input
            className="condition-input num"
            aria-label="公式阈值"
            value={value}
            onChange={(e) => input(e.target.value)}
          />
        )}
        {op === 'range' && (
          <input
            className="condition-input num"
            aria-label="公式上限"
            value={end}
            onChange={(e) => until(e.target.value)}
          />
        )}
      </div>
      <div className="condition-values gap-3">
        <label>
          <input type="checkbox" checked={display} onChange={(e) => show(e.target.checked)} /> 显示结果列
        </label>
        <label>
          <input type="checkbox" checked={sort} onChange={(e) => order(e.target.checked)} /> 按此排序
        </label>
        <button className="condition-apply">应用公式</button>
        {saved && (
          <button
            type="button"
            className="text-muted hover:text-fg"
            onClick={() => {
              update({
                formulas: s.formulas?.filter((x) => x.id !== id),
                rules: withoutRule(s.rules, id),
                visible: s.visible.filter((x) => x !== id),
                sort: s.sort === id ? 'amount' : s.sort,
                page: 0,
              })
              close()
            }}
          >
            删除公式
          </button>
        )}
      </div>
      {error && (
        <span role="alert" className="text-warn">
          {error}
        </span>
      )}
      <span className="formula-help text-muted">{note}</span>
    </form>
  )
}
