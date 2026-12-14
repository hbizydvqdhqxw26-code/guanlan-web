import { FormulaEditor, examples } from './FormulaEditor'
import { Fragment, useState, useLayoutEffect, useRef } from 'react'
import { Check, ChevronDown, Plus, Search, Info, X } from 'lucide-react'
import { get } from '../../core/backend'
import { useFeed } from '../../core/feed'
import { usePanelContainerSize } from '../../core/panelBox'
import {
  categories,
  columns,
  filterable,
  fields,
  newRule,
  ruleLabel,
  ruleError,
  moveRule,
  column,
  formulaTitle,
  sampleArgs,
  withoutRule,
  type FormulaID,
  type Field,
  type Rule,
  type Settings,
} from './model'
import { convertRule, frequent, groups, quickRules, type Definition, type Definitions } from './conditionModel'
import { Distribution } from './Distribution'

interface Props {
  settings: Settings
  active: Field | null
  pick: (field: Field | null) => void
  patch: (settings: Partial<Settings>) => void
  asof?: string
  previewCode?: string
  watch?: string[]
}

export function Conditions({ settings: s, active, pick, patch, watch, asof, previewCode }: Props) {
  const update = (rules: Rule[]) => patch({ rules })
  const [template, choose] = useState('')
  function start(name: string) {
    const id = Array.from({ length: 12 }, (_, i) => `fx${i + 1}` as FormulaID).find(
      (id) => !s.formulas?.some((f) => f.id === id),
    )
    if (id) {
      choose(name)
      select(id)
    }
  }
  const { w } = usePanelContainerSize()
  const lane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = lane.current
    const item = row?.querySelector<HTMLElement>('[data-current=true]')
    if (!row || !item) return
    const delta = item.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom
    if (delta > 0) row.scrollTop += delta
    else if (delta + row.clientHeight < item.offsetHeight) row.scrollTop += delta + row.clientHeight - item.offsetHeight
  }, [active, s.rules.length])
  const [browse, setBrowse] = useState(false)
  useLayoutEffect(() => setBrowse(false), [active])
  const narrow = w < 720
  const catalog = useFeed(
    active ? 'web:screen-conditions' : null,
    async () => ({ data: await get<Definitions>('screen', { view: 'conditions' }) }),
    () => 0,
  )
  const existing = s.rules.find((r) => r.field === active)
  const def = active ? catalog.data?.fields[active] : undefined
  function select(f: Field) {
    pick(f)
    setBrowse(false)
  }
  function replace(rule: Rule) {
    update(
      s.rules.some((r) => r.field === rule.field)
        ? s.rules.map((r) => (r.field === rule.field ? { ...rule, or: r.or } : r))
        : [...s.rules, rule],
    )
  }
  function remove(f: Field) {
    update(withoutRule(s.rules, f))
  }
  return (
    <>
      {(!active || s.rules.length > 0) && (
        <div className="screen-rules" ref={lane}>
          {s.rules.length > 0 ? (
            <span className="condition-label" title="点击且或按钮切换连接方式。组内条件全部满足，组间满足任一即可。">
              已启用 {s.rules.filter((r) => r.enabled !== false).length}/{s.rules.length}
            </span>
          ) : (
            <span className="condition-label">常用条件</span>
          )}
          {s.rules.map((r, i) => {
            const enabled = r.enabled !== false
            const name = column(r.field, s)[0]
            return (
              <Fragment key={r.field}>
                {i > 0 && (
                  <button
                    className="scan-join"
                    aria-pressed={!!r.or}
                    aria-label={'切换' + name + '连接方式'}
                    title="切换且 / 或 · 且优先于或"
                    onClick={() => update(s.rules.map((x, j) => (i === j ? { ...r, or: !r.or } : x)))}
                  >
                    {r.or ? '或' : '且'}
                  </button>
                )}
                <span className="screen-chip" data-current={r.field === active} data-disabled={!enabled}>
                  {s.rules.length > 1 && (
                    <select
                      className="scan-group"
                      aria-label={name + '所在组'}
                      title="将条件移动到其他组，组内全部满足，组间满足任一"
                      value={s.rules.slice(1, i + 1).filter((x) => x.or).length}
                      onChange={(e) => update(moveRule(s.rules, i, Number(e.target.value)))}
                    >
                      {Array.from({ length: 1 + s.rules.slice(1).filter((x) => x.or).length }, (_, j) => (
                        <option key={j} value={j}>
                          组{j + 1}
                        </option>
                      ))}
                      <option value={-1}>新建组</option>
                    </select>
                  )}
                  <button
                    role="checkbox"
                    aria-checked={enabled}
                    aria-label={(enabled ? '停用' : '启用') + name + '条件'}
                    title={enabled ? '停用并保留参数' : '启用条件'}
                    onClick={() => replace({ ...r, enabled: !enabled })}
                  >
                    <span>{enabled && <Check size={10} strokeWidth={3} />}</span>
                  </button>
                  <button
                    className="truncate hover:text-accent"
                    aria-label={'编辑' + name + '条件'}
                    title={ruleLabel(r, s)}
                    onClick={() => select(r.field)}
                  >
                    {ruleLabel(r, s)}
                  </button>
                  <button
                    className="px-1.5 text-faint hover:text-fg"
                    aria-label={'删除' + name + '条件'}
                    onClick={() => remove(r.field)}
                  >
                    <X size={12} />
                  </button>
                </span>
              </Fragment>
            )
          })}
          {s.rules.length > 0 ? (
            <button className="shrink-0 px-1 text-muted hover:text-fg" onClick={() => update([])}>
              清空条件
            </button>
          ) : (
            frequent.slice(0, narrow ? 3 : 6).map((f) => (
              <button className="condition-quick" key={f} aria-pressed={active === f} onClick={() => select(f)}>
                <Plus size={11} />
                {columns[f][0]}
              </button>
            ))
          )}
        </div>
      )}
      {active && (
        <div className="condition-work" aria-label="条件编辑区">
          {(!narrow || browse) && <Library selected={active} settings={s} select={select} start={start} />}
          {(!narrow || !browse) && (
            <div className="condition-main">
              {narrow && (
                <button className="condition-switch" onClick={() => setBrowse(true)} aria-label="查找其他条件">
                  切换条件
                  <ChevronDown size={12} />
                </button>
              )}
              {active.startsWith('fx') ? (
                <FormulaEditor
                  key={active + template}
                  id={active as FormulaID}
                  initial={template}
                  previewCode={previewCode}
                  asof={asof}
                  s={s}
                  update={patch}
                  close={() => pick(null)}
                />
              ) : def ? (
                <RuleEditorFields
                  key={active}
                  field={active}
                  def={def}
                  saved={existing}
                  asof={asof}
                  scope={sampleArgs(s, active, watch)}
                  save={replace}
                  remove={() => remove(active)}
                />
              ) : (
                <p className="p-3 text-xs text-muted">
                  {catalog.error || (catalog.data ? '此字段暂不可用' : '正在读取条件…')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}

function Library({
  selected,
  settings,
  select,
  start,
}: {
  selected: Field
  settings: Settings
  select: (f: Field) => void
  start: (name: string) => void
}) {
  const { rules, formulas = [] } = settings
  const [category, group] = useState('常用')
  const [search, find] = useState('')
  const q = search.trim().toLowerCase()
  const technical = category === '技术与公式'
  const templates = q
    ? examples.filter((e) => (e.name + ' ' + e.build(e.params.map((a) => a[1]))).toLowerCase().includes(q))
    : technical
      ? examples
      : []
  const saved = q ? formulas.filter((f) => (f.name + f.expr).toLowerCase().includes(q)) : technical ? formulas : []
  const items = q
    ? fields.filter(
        (f) =>
          filterable(f) &&
          [columns[f][0], f, Object.keys(categories).find((g) => categories[g as keyof typeof categories].includes(f))]
            .join(' ')
            .toLowerCase()
            .includes(q),
      )
    : category === '常用'
      ? frequent
      : technical
        ? []
        : categories[category as keyof typeof categories].filter(filterable)
  return (
    <section className="condition-library" aria-label="条件库">
      <div className="flex items-center gap-2">
        <strong className="library-title">条件库</strong>
        <select
          value={category}
          aria-label="条件分类"
          onChange={(e) => {
            group(e.target.value)
            find('')
          }}
          className="condition-select"
        >
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <label className="screen-search">
          <Search size={13} />
          <input
            value={search}
            aria-label="搜索条件"
            placeholder="搜索全部条件"
            onChange={(e) => find(e.target.value)}
          />
          {search && (
            <button aria-label="清除条件搜索" onClick={() => find('')}>
              <X size={12} />
            </button>
          )}
        </label>
      </div>
      <div className="condition-categories">
        {groups.map((g) => (
          <button
            key={g}
            aria-pressed={!q && category === g}
            onClick={() => {
              group(g)
              find('')
            }}
          >
            {g}
          </button>
        ))}
      </div>
      <div className="condition-items">
        {saved.map((f) => (
          <button
            key={f.id}
            className="condition-choice col-span-2 min-w-0"
            aria-pressed={selected === f.id}
            title={formulaTitle(f) + ' · ' + f.expr}
            onClick={() => select(f.id)}
          >
            <span className="truncate">ƒ {formulaTitle(f)}</span>
          </button>
        ))}
        {templates.map((e) => (
          <button
            key={e.name}
            className="condition-choice"
            aria-label={'选择' + e.name}
            disabled={formulas.length >= 12}
            title={formulas.length >= 12 ? '已保存 12 个公式，请编辑已有公式' : e.name}
            onClick={() => start(e.name)}
          >
            {e.name}
          </button>
        ))}
        {items.map((f) => {
          const item = rules.find((r) => r.field === f)
          return (
            <button
              className="condition-choice"
              aria-label={'选择' + columns[f][0]}
              aria-pressed={selected === f}
              title={item ? ruleLabel(item) : columns[f][0]}
              key={f}
              onClick={() => select(f)}
            >
              {item && <Check className={item.enabled === false ? 'text-faint' : 'text-accent'} size={11} />}
              {columns[f][0]}
            </button>
          )
        })}
        {!items.length && !templates.length && !saved.length && (
          <span className="col-span-full p-2 text-muted">未找到可用条件</span>
        )}
      </div>
    </section>
  )
}

const ops = [
  ['min', '≥', '大于等于', '>='],
  ['max', '≤', '小于等于', '<='],
  ['gt', '>', '大于', '>='],
  ['lt', '<', '小于', '<='],
  ['range', '区间', '闭区间', 'between'],
  ['eq', '=', '等于', 'between'],
] as const
function RuleEditorFields({
  field,
  def,
  saved,
  save,
  remove,
  scope,
  asof,
}: {
  asof?: string
  field: Field
  def: Definition
  saved?: Rule
  save: (r: Rule) => void
  remove: () => void
  scope: Record<string, string> | null
}) {
  // Saving or toggling changes the rule, not the universe behind its distribution.
  const [draft, set] = useState<Rule | null>(null)
  const rule = draft ?? saved ?? { ...newRule(field), ...(def.scaleHint === 'yi' ? { unit: '亿元' } : {}) }
  const [touched, touch] = useState(false)
  useLayoutEffect(() => {
    set(null)
    touch(false)
  }, [saved])
  const [info, explain] = useState(false)
  const issue = ruleError(rule)
  const name = columns[field][0]
  const money = columns[field][1] === 'money'
  function apply() {
    touch(true)
    if (!issue) save({ ...rule, enabled: true })
  }
  function input(key: 'value' | 'end', label: string) {
    return (
      <input
        aria-label={label}
        inputMode="decimal"
        placeholder={label}
        className="condition-input num"
        value={rule[key]}
        aria-invalid={touched && !!issue}
        onChange={(e) => {
          touch(true)
          set({ ...rule, [key]: e.target.value })
        }}
      />
    )
  }
  const presets = quickRules(field, def, rule.unit)
  return (
    <>
      <form
        className="condition-editor"
        onSubmit={(e) => {
          e.preventDefault()
          apply()
        }}
      >
        <div className="condition-heading">
          <strong>{name}</strong>
          {def.summary && (
            <button
              type="button"
              className="condition-info"
              onClick={() => explain(!info)}
              title={def.summary}
              aria-label="字段口径"
            >
              <Info size={13} />
            </button>
          )}
          {saved && (
            <span className={saved.enabled === false ? 'text-muted' : 'text-accent'}>
              {saved.enabled === false ? '已停用' : '已启用'}
            </span>
          )}
        </div>
        {def.kind === 'bool' ? (
          <div className="condition-options">
            <button type="button" className="condition-choice" aria-pressed={!saved} onClick={remove}>
              不限制
            </button>
            {(['yes', 'no'] as const).map((op) => (
              <button
                type="button"
                key={op}
                className="condition-choice"
                aria-pressed={saved?.op === op}
                onClick={() => save({ ...rule, op, enabled: true })}
              >
                {op === 'yes' ? '是' : '否'}
              </button>
            ))}
          </div>
        ) : (
          <>
            {!!presets.length && (
              <div className="condition-options">
                {presets.map((p) => (
                  <button
                    className="condition-choice num"
                    type="button"
                    key={p.label}
                    title={p.title + ' · 点击应用'}
                    aria-pressed={!!saved && saved.enabled !== false && ruleLabel(saved) === ruleLabel(p.rule)}
                    onClick={() => {
                      save(p.rule)
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            <div className="condition-values">
              <select
                className="condition-select"
                aria-label="比较方式"
                value={rule.op}
                onChange={(e) => {
                  touch(false)
                  set({ ...rule, op: e.target.value as Rule['op'] })
                }}
              >
                {ops
                  .filter(([, , , id]) => def.ops.includes(id))
                  .map(([op, symbol, title]) => (
                    <option key={op} value={op} title={title}>
                      {symbol}
                    </option>
                  ))}
              </select>
              {input('value', rule.op === 'range' ? '下限' : '条件值')}
              {rule.op === 'range' && <>至{input('end', '上限')}</>}
              {money ? (
                <select
                  aria-label="金额单位"
                  className="condition-select"
                  value={rule.unit}
                  onChange={(e) => set(convertRule(rule, e.target.value))}
                >
                  {['元', '万元', '亿元'].map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              ) : (
                <span>{rule.unit}</span>
              )}
              <button type="submit" className="condition-apply" aria-label="应用条件">
                应用
              </button>
            </div>
            {touched && issue && (
              <p role="alert" className="text-warn">
                {issue}
              </p>
            )}
          </>
        )}
        {def.summary && (
          <p className="condition-note" data-open={info}>
            {def.summary}
          </p>
        )}
      </form>
      {def.histogram && (
        <Distribution
          asof={asof}
          scope={scope}
          draft={rule}
          set={(v) => {
            touch(true)
            set(v)
          }}
        />
      )}
    </>
  )
}
