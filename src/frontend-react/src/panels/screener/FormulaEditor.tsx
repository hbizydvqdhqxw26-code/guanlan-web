import { useState, useRef, useEffect } from 'react'
import { get } from '../../core/backend'
import { useScene } from '../../core/projection'
import { requestPage } from './query'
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
  { name: '低点抬高', params: [['连续天数', 4]], build: ([k]) => 'every(low > ref(low,1),' + k + ')' },
  {
    name: '回踩后站上',
    params: [['均线', 10]],
    build: ([k]) => 'low <= ma(close,' + k + ') and close > ma(close,' + k + ')',
  },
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

type ExampleItem = { label: string; group: string; expr: string }
type Diagnostics = {
  inputs: string[]
  references: string[] | null
  bars: number
  recursive: boolean
  snapshot: string[] | null
  eventBars: number
}
export function FormulaEditor({
  asof,
  previewCode,
  id,
  initial,
  s,
  update,
  close,
}: {
  asof?: string
  previewCode?: string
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
  const title = f.name.trim()
  const { point } = useScene()
  const editor = useRef<HTMLTextAreaElement>(null)
  const [search, find] = useState('')
  const [items, fill] = useState<ExampleItem[]>([])
  const [issue, report] = useState('')
  const [check, checked] = useState<{ raw: string; data?: Diagnostics; error?: string }>()
  const [code, sample] = useState(previewCode ?? '300750.SZ')
  const latestProbe = useRef(0)
  const [preview, result] = useState<{ key: string; text: string }>()
  const [span, setSpan] = useState(5)
  const [times, setTimes] = useState(2)
  const [mode, setMode] = useState('exist')
  const windowed = /\b(exist|every|count|barslast)\s*\(/i.test(f.expr)
  const raw = JSON.stringify([{ id, kind: f.kind, expr: f.expr.trim(), completed: windowed && f.completed || undefined }])
  function wrapSignal() {
    if (!f.expr.trim() || !Number.isInteger(span) || span < 1 || span > 500 ||
      (mode === 'count' && (!Number.isInteger(times) || times < 1 || times > span))) return warn('请检查日 K 根数和命中次数')
    const distance = mode === 'barslast'
    const expr = distance ? 'barslast(' + f.expr + ')' :
      mode + '(' + f.expr + ',' + span + ')' + (mode === 'count' ? ' >= ' + times : '')
    set({ ...f, expr, template: '自定义公式', params: [], kind: distance ? 'number' : 'bool' })
    choose(distance ? 'max' : 'yes')
    if (distance) input(String(span - 1))
    warn('')
  }
  const definition = f.expr === saved?.expr ? s.definition : undefined
  const key = JSON.stringify([point.date, point.until, raw, code, definition])
  const info = check?.raw === raw ? check.data : undefined
  useEffect(() => {
    let alive = true
    get<{ items: ExampleItem[]; warning?: string }>('screen', { view: 'functions' }).then(
      (data) => {
        if (alive) {
          fill(data.items)
          report(data.warning ?? '')
        }
      },
      (err) => {
        if (alive) report(err.message)
      },
    )
    return () => {
      alive = false
    }
  }, [])
  useEffect(() => {
    let alive = true
    if (!f.expr.trim()) return
    const timer = setTimeout(
      () =>
        get<Diagnostics>('screen', { view: 'validate', formulas: raw, definition }).then(
          (data) => {
            if (alive) checked({ raw, data })
          },
          (err) => {
            if (alive) checked({ raw, error: err.message })
          },
        ),
      240,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [raw, definition])
  async function probe() {
    if (!info) return
    const seq = ++latestProbe.current
    if (!/^[0-9]{6}(\.(SZ|SH|BJ))?$/i.test(code.trim())) return result({ key, text: '请输入一个六位证券代码' })
    result({ key, text: '计算中…' })
    try {
      const page = await requestPage({
        date: point.date,
        until: point.until,
        asof,
        view: 'table',
        definition,
        codes: code.trim().toUpperCase(),
        formulas: raw,
        fields: 'code,name,' + id,
        limit: '1',
        offset: '0',
        sort: 'code',
      })
      if (seq !== latestProbe.current) return
      const row = page.rows[0],
        value = row?.[id]
      result({
        key,
        text:
          page.error ||
          (!row
            ? '不在当日证券范围'
            : row.code +
              ' · ' +
              page.date +
              ' ' +
              (page.asOf ?? page.cutoff) +
              ' · ' +
              (value == null
                ? '未知 · ' + (page.historyError || '输入或预热不足')
                : typeof value === 'boolean'
                  ? value
                    ? '真'
                    : '假'
                  : String(value))),
      })
    } catch (err) {
      if (seq === latestProbe.current) result({ key, text: (err as Error).message })
    }
  }
  function insert(expr: string) {
    const el = editor.current!
    const start = el.selectionStart
    const text = f.expr.slice(0, start) + expr + f.expr.slice(el.selectionEnd)
    if (text.length > 1000) return warn('表达式超过 1000 字符')
    set({ ...f, expr: text, template: '自定义公式', params: [] })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + expr.length, start + expr.length)
    })
  }
  const note = '窗口按有效日 K 计。成交量用手，金额用元。快照字段只能取当前值。'
  function save() {
    if (!info) return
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
    const formulas = [...(s.formulas ?? []).filter((x) => x.id !== id), { ...f, name: title, expr: f.expr.trim(), completed: windowed && f.completed || undefined }]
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
          日 K · 定点前复权 · {windowed && f.completed ? "仅已完成日柱" : "含当前柱"}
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
      <div className="condition-values scan-window">
        <label>最近<input type="number" min={1} max={500} className="condition-input num" aria-label="最近日K根数"
          value={span || ''} onChange={e => setSpan(Number(e.target.value))} />根日K</label>
        <select className="condition-select" aria-label="信号窗口" value={mode} onChange={e => setMode(e.target.value)}>
          <option value="exist">出现过</option>
          <option value="count">至少命中</option>
          <option value="every">连续满足</option>
          <option value="barslast">距上次信号</option>
        </select>
        {mode === 'count' && <label><input aria-label="最少命中次数" className="condition-input num" type="number" min={1}
          max={span} value={times || ''} onChange={e => setTimes(Number(e.target.value))} />次</label>}
        <button type="button" className="screen-tool" disabled={!f.expr.trim()} onClick={wrapSignal}>将下方公式作为信号</button>
      </div>
      {windowed && <label className="scan-basis">窗口范围
        <select className="condition-select" aria-label="日柱口径" value={f.completed ? 'closed' : 'forming'}
          onChange={e=>set({...f,completed:e.target.value==='closed'||undefined})}>
          <option value="forming">含形成中日柱</option><option value="closed">仅已完成日柱</option>
        </select>
        停牌跳过，缺柱留空。现价条件仍取观察时点。
      </label>}
      <details className="scan-library">
        <summary>插入函数、字段或自定义指标 · {items.length}</summary>
        <input
          className="condition-input"
          aria-label="搜索函数和字段"
          placeholder="例如 金叉、ma、涨停、custom"
          value={search}
          onChange={(e) => find(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault()
          }}
        />
        {issue && <span className="text-warn">{issue}</span>}
        <div>
          {items
            .filter((x) => (x.group + x.label + x.expr).toLowerCase().includes(search.trim().toLowerCase()))
            .map((x) => (
              <button type="button" key={x.expr} onClick={() => insert(x.expr)} title={'在光标处插入 ' + x.expr}>
                <span>
                  {x.group} · {x.label}
                </span>{' '}
                <code>{x.expr}</code>
              </button>
            ))}
        </div>
      </details>
      <textarea
        ref={editor}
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
        <button disabled={!info} className="condition-apply">
          应用公式
        </button>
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
      <div className="scan-diagnostics" role="status">
        {info ? (
          <>
            编译通过 · {info.recursive ? '全历史递推，预热参考 ' : '窗口 '}
            {info.bars} 根有效日 K{info.inputs.length > 0 && ' · 输入 ' + info.inputs.join('、')}
            {!!info.snapshot?.length && ' · 仅当前 ' + info.snapshot.join('、')}
            {!!info.references?.length && ' · 引用 ' + info.references.join('、')}
          </>
        ) : !f.expr.trim() ? (
          '输入表达式后校验'
        ) : check?.raw === raw ? (
          <span className="text-warn">{check.error}</span>
        ) : (
          '校验中…'
        )}
      </div>
      <div className="condition-values">
        <input
          className="condition-input num"
          aria-label="预览证券代码"
          value={code}
          onChange={(e) => sample(e.target.value)}
          maxLength={9}
        />
        <button
          type="button"
          className="text-accent"
          disabled={!info || (preview?.key === key && preview.text === '计算中…')}
          onClick={probe}
        >
          单股预览
        </button>
        <output>{preview?.key === key ? preview.text : ''}</output>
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
