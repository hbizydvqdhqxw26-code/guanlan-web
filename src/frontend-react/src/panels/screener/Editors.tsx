import { useState } from 'react'
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react'
import { ModalDialog } from '../../ui/Dialog'
import { get, iso } from '../../core/backend'
import { useFeed } from '../../core/feed'
import { useScene } from '../../core/projection'
import { useStore } from '../../core/store'
import { app, panelSector, type PanelInstance } from '../../core/appState'
import { FeedGate } from '../../canvas/PanelStates'
import {
  categories,
  columns,
  filterable,
  newRule,
  parseCodes,
  presets,
  ruleError,
  scopes,
  type Field,
  type Rule,
  type Scope,
} from './model'

type Edit<T> = { close: () => void; apply: (value: T) => void }
const choice =
  'rounded-ctl border border-line px-2.5 py-1.5 text-xs hover:bg-hover aria-pressed:border-accent/40 aria-pressed:bg-accent/10 aria-pressed:text-accent'

export function FieldEditor({ visible, close, apply }: Edit<Field[]> & { visible: Field[] }) {
  const [selected, set] = useState(visible)
  const remove = (field: Field) => set(selected.filter((f) => f !== field))
  function move(index: number, by: number) {
    const next = [...selected]
    next.splice(index + by, 0, ...next.splice(index, 1))
    set(next)
  }
  return (
    <ModalDialog
      open
      onOpenChange={close}
      title="配置显示字段"
      description="代码和名称始终固定在左侧。其余字段按右侧顺序显示。"
      className="w-[min(94vw,810px)]"
      footer={
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn btn-pri" onClick={() => apply(selected)}>
            应用字段
          </button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5">
        {Object.entries(presets).map(([name, preset]) => (
          <button
            key={name}
            className={choice}
            aria-pressed={selected.join() === preset.join()}
            onClick={() => set(preset)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="grid gap-5 text-xs sm:grid-cols-[minmax(0,1fr)_210px]">
        <div className="space-y-3">
          {Object.entries(categories).map(([group, items]) => (
            <div key={group}>
              <h4 className="mb-1 text-[11px] font-medium text-muted">{group}</h4>
              <div className="grid grid-cols-3 gap-x-1 md:grid-cols-4">
                {items.map((f) => {
                  const fixed = f === 'name' || f === 'code'
                  return (
                    <label className="flex items-center gap-1.5 rounded-ctl py-1.5 hover:bg-hover" key={f}>
                      <input
                        className="accent-accent"
                        type="checkbox"
                        disabled={fixed}
                        checked={fixed || selected.includes(f)}
                        onChange={(e) => (e.target.checked ? set([...selected, f]) : remove(f))}
                      />
                      {columns[f][0]}
                    </label>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="rounded-panel bg-tile p-2">
          <div className="flex justify-between px-1 py-1 text-muted">
            <span>显示顺序 · {selected.length} 项</span>
            <button className="text-link" onClick={() => set([])}>
              清空可选列
            </button>
          </div>
          <ol className="max-h-[min(45vh,390px)] overflow-auto">
            {selected.map((f, i) => (
              <li key={f} className="flex items-center gap-0.5 border-b border-row-line py-0.5">
                <span className="num w-5 text-center text-faint">{i + 1}</span>
                <span className="flex-1">{columns[f][0]}</span>
                <button
                  className="ib disabled:opacity-25"
                  disabled={!i}
                  aria-label={'上移' + columns[f][0]}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  className="ib disabled:opacity-25"
                  disabled={i === selected.length - 1}
                  aria-label={'下移' + columns[f][0]}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={13} />
                </button>
                <button className="ib" aria-label={'移除' + columns[f][0]} onClick={() => remove(f)}>
                  <X size={13} />
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </ModalDialog>
  )
}

const operations = { min: '大于等于', max: '小于等于', range: '闭区间', eq: '等于' }
export function RuleEditor({ field, rules, close, apply }: Edit<Rule[]> & { field?: Field; rules: Rule[] }) {
  const existing = (f: Field) => rules.find((r) => r.field === f)
  const [draft, set] = useState(() => {
    const choices: Field[] = ['amount', 'float_mv', 'turnover', 'change_pct', 'price']
    const initial = field ?? choices.find((f) => !existing(f)) ?? 'amount'
    return existing(initial) ?? newRule(initial)
  })
  const [touched, touch] = useState(!!field)
  const [clear, reset] = useState(false)
  const kind = columns[draft.field][1]
  const issue = ruleError(draft)
  const others = rules.filter((r) => r.field !== draft.field)
  function save() {
    touch(true)
    if (!issue)
      apply(
        clear
          ? others
          : existing(draft.field)
            ? rules.map((r) => (r.field === draft.field ? draft : r))
            : [...rules, draft],
      )
  }
  function number(which: 'value' | 'end', label: string) {
    return (
      <input
        aria-label={label}
        placeholder={label}
        inputMode="decimal"
        className="field num min-w-0 flex-1"
        value={draft[which]}
        aria-invalid={touched && !!issue}
        onChange={(e) => {
          set({ ...draft, [which]: e.target.value })
          touch(true)
        }}
      />
    )
  }
  return (
    <ModalDialog
      open
      onOpenChange={close}
      className="w-[min(94vw,460px)]"
      title={field ? '编辑条件' : '添加条件'}
      description="多项条件须同时满足。每个字段可设置一个条件，区间包含两端。"
      footer={
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn btn-pri" onClick={save}>
            应用条件
          </button>
        </>
      }
    >
      <form
        className="space-y-3 py-1 text-xs"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <label className="flex items-center gap-3">
          条件字段
          <select
            aria-label="条件字段"
            className="field flex-1"
            disabled={!!field}
            value={draft.field}
            onChange={(e) => {
              const f = e.target.value as Field
              set(existing(f) ?? newRule(f))
              reset(false)
              touch(false)
            }}
          >
            {Object.entries(categories).map(([name, fs]) => (
              <optgroup key={name} label={name}>
                {fs.filter(filterable).map((f) => (
                  <option key={f} value={f}>
                    {columns[f][0]}
                    {existing(f) ? ' · 已添加' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {kind === 'bool' ? (
          <div className="flex gap-1.5">
            {(['any', 'yes', 'no'] as const).map((op, i) => (
              <button
                type="button"
                key={op}
                className={choice + ' flex-1'}
                aria-pressed={clear ? op === 'any' : draft.op === op}
                onClick={() => {
                  reset(op === 'any')
                  if (op !== 'any') set({ ...draft, op })
                }}
              >
                {['不限制', '是', '否'][i]}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(operations).map(([op, name]) => (
                <button
                  key={op}
                  type="button"
                  className={choice + ' flex-1'}
                  aria-pressed={draft.op === op}
                  onClick={() => {
                    set({ ...draft, op: op as Rule['op'] })
                    touch(false)
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {number('value', draft.op === 'range' ? '下限' : '条件值')}
              {draft.op === 'range' && <>至{number('end', '上限')}</>}
              {kind === 'money' ? (
                <select
                  className="field"
                  aria-label="金额单位"
                  value={draft.unit}
                  onChange={(e) => set({ ...draft, unit: e.target.value })}
                >
                  {['元', '万元', '亿元'].map((unit) => (
                    <option key={unit}>{unit}</option>
                  ))}
                </select>
              ) : (
                draft.unit
              )}
            </div>
            {touched && issue && (
              <p role="alert" className="text-warn">
                {issue}
              </p>
            )}
          </>
        )}
        <button type="submit" hidden />
      </form>
    </ModalDialog>
  )
}

export function CodeEditor({ scope, close, apply }: Edit<Scope> & { scope: Scope }) {
  const [text, set] = useState(scope.codes?.join(', ') ?? '')
  const [error, fail] = useState('')
  function save() {
    try {
      apply({ kind: 'codes', codes: parseCodes(text) })
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <ModalDialog
      open
      onOpenChange={close}
      title="指定证券代码"
      description="可粘贴六位代码或完整代码，用逗号、空格或换行分隔。留空时范围为空。"
      className="w-[min(94vw,490px)]"
      footer={
        <>
          <button className="btn" onClick={close}>
            取消
          </button>
          <button className="btn btn-pri" onClick={save}>
            应用范围
          </button>
        </>
      }
    >
      <textarea
        className="field num min-h-32 w-full py-2"
        aria-label="证券代码集合"
        placeholder="300750.SZ, 000001.SZ"
        value={text}
        onChange={(e) => {
          set(e.target.value)
          fail('')
        }}
      />
      {error && (
        <p role="alert" className="text-xs text-warn">
          {error}
        </p>
      )}
    </ModalDialog>
  )
}

export function BoardEditor({
  group,
  panel,
  close,
  apply,
}: Edit<Scope> & { group: 'industry' | 'concept'; panel: PanelInstance }) {
  const { snapshot, point } = useScene()
  const anchor = point.until || point.asof ? snapshot.data?.previous : point.date
  const sector = useStore(app, (s) => panelSector(panel, s))
  const [filter, set] = useState('')
  // Read just the existing board directory at the membership date. No constituent aggregates.
  const boards = useFeed(
    anchor ? 'web:sectors:' + anchor + ':' + group : null,
    async () => ({ data: await get<{ rows: { code: string; name: string }[] }>('sectors', { date: anchor, group }) }),
    () => 0,
  )
  return (
    <ModalDialog
      open
      onOpenChange={close}
      title={'选择' + scopes[group]}
      description={anchor ? iso(anchor) + ' 成分名单 · 可按名称或板块代码查找' : '等候观察时点'}
      className="w-[min(94vw,510px)]"
    >
      <input
        className="field mb-2 w-full"
        aria-label="查找板块"
        placeholder="板块名称 / BK 代码"
        value={filter}
        onChange={(e) => set(e.target.value)}
      />
      <FeedGate feed={boards} loading="正在读取板块目录…">
        {(data) => {
          const items = data.rows.filter((r) => (r.name + r.code).toUpperCase().includes(filter.trim().toUpperCase()))
          const linked = items.find((r) => r.code === sector?.bk + '.DC')
          if (linked) items.unshift(...items.splice(items.indexOf(linked), 1))
          return (
            <div className="grid max-h-[48vh] grid-cols-2 gap-1 overflow-auto text-xs">
              {!items.length && <p className="p-2 text-faint">未找到板块</p>}
              {items.map((r) => (
                <button
                  key={r.code}
                  className="flex items-center gap-1 rounded-ctl px-2 py-2 text-left hover:bg-tile"
                  onClick={() => apply({ kind: group, board: r.code, name: r.name })}
                >
                  <span className="flex-1 truncate">{r.name}</span>
                  {r === linked && <Check size={13} aria-label="联动板块" className="text-accent" />}
                  <span className="num text-faint">{r.code.replace('.DC', '')}</span>
                </button>
              ))}
            </div>
          )
        }}
      </FeedGate>
    </ModalDialog>
  )
}
