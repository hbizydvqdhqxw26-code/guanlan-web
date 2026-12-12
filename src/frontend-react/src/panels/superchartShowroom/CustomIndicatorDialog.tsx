import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  LoaderCircle,
  Plus,
  Trash2,
  WandSparkles,
} from 'lucide-react'
import {cn} from '../../lib/cn'
import {ModalDialog} from '../../ui/Dialog'
import {Segmented} from '../../ui/Segmented'
import {IndicatorGlossaryTip} from './IndicatorGlossaryTip'
import {
  BUILTIN_CUSTOM_INDICATOR_TEMPLATES,
  CUSTOM_INDICATOR_COLOR_KEYS,
  CUSTOM_INDICATOR_COLOR_LABELS,
  CUSTOM_INDICATOR_COLOR_TOKENS,
  CUSTOM_INDICATOR_OUTPUT_TYPE_LABELS,
  CUSTOM_INDICATOR_OUTPUT_TYPES,
  buildCustomIndicatorLegendGuide,
  cloneCustomIndicatorSpec,
  createCustomIndicatorOutput,
  createCustomIndicatorVar,
  createEmptyCustomIndicatorSpec,
  normalizeCustomIndicatorId,
  parseCustomIndicatorFormula,
  serializeCustomIndicatorSpec,
  validateCustomIndicatorSpec,
  type CondColorRuleWire,
  type CustomIndicatorColor,
  type CustomIndicatorOutputType,
  type CustomIndicatorOutputWire,
  type CustomIndicatorPlacement,
  type CustomIndicatorSpecWire,
  type CustomIndicatorValidationWire,
  type CustomIndicatorVarWire,
  type IndicatorGlossaryEntryWire,
} from './customIndicatorTypes'

export interface CustomIndicatorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 不传或传 null 时新建；编辑时会在每次打开后深拷贝，避免原地修改外部状态。 */
  initialSpec?: CustomIndicatorSpecWire | null
  /** 可接后端实时校验，也可注入同步校验器；旧请求返回后不会覆盖新输入。 */
  onValidate: (
    rawFormula: string,
    spec: CustomIndicatorSpecWire,
  ) => CustomIndicatorValidationWire | Promise<CustomIndicatorValidationWire>
  onSave: (spec: CustomIndicatorSpecWire) => void | Promise<void>
}

type EditorMode = 'form' | 'formula'

const MODE_OPTIONS = [
  {value: 'form', label: '表单可视化编辑'},
  {value: 'formula', label: '粘贴通达信公式'},
] as const

const PLACEMENT_OPTIONS = [
  {value: 'overlay', label: '主图 overlay'},
  {value: 'pane', label: '副图 pane'},
] as const

const OUTPUT_TYPE_OPTIONS = CUSTOM_INDICATOR_OUTPUT_TYPES.map(value => ({
  value,
  label: CUSTOM_INDICATOR_OUTPUT_TYPE_LABELS[value],
}))

function FormSection({title, description, action, children}: {
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="border-t border-inner pt-3 first:border-t-0 first:pt-0">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[12.5px] font-semibold text-fg">{title}</h3>
          {description && <p className="mt-0.5 text-[11px] leading-relaxed text-faint">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function LabeledField({label, required, hint, error, className, children}: {
  label: string
  required?: boolean
  hint?: string
  error?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-medium text-muted">
          {label}
          {required && <span className="ml-0.5 text-down" aria-hidden>*</span>}
        </span>
        {hint && <span className="truncate text-faint">{hint}</span>}
      </div>
      {children}
      {error && <p className="mt-1 text-[11px] leading-relaxed text-down">{error}</p>}
    </div>
  )
}

function ColorPalette({value, ariaLabel, onChange}: {
  value?: CustomIndicatorColor
  ariaLabel: string
  onChange: (color: CustomIndicatorColor) => void
}) {
  const selected = value ?? 'muted'
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label={ariaLabel}>
      {CUSTOM_INDICATOR_COLOR_KEYS.map(color => (
        <button
          key={color}
          type="button"
          title={CUSTOM_INDICATOR_COLOR_LABELS[color]}
          aria-label={`${ariaLabel}：${CUSTOM_INDICATOR_COLOR_LABELS[color]}`}
          aria-pressed={selected === color}
          onClick={() => onChange(color)}
          className={cn(
            'ib size-6 rounded-[6px] border focus-visible:ring-2 focus-visible:ring-accent',
            selected === color ? 'border-accent bg-row-on' : 'border-line bg-panel hover:bg-hover',
          )}
        >
          <span
            aria-hidden
            className="size-2.5 rounded-full"
            style={{backgroundColor: `var(${CUSTOM_INDICATOR_COLOR_TOKENS[color]})`}}
          />
        </button>
      ))}
      <span className="ml-0.5 text-[11px] text-muted">{CUSTOM_INDICATOR_COLOR_LABELS[selected]}</span>
    </div>
  )
}

function defaultRule(): CondColorRuleWire {
  return {condition: 'C>O', color: 'up', legend: '阳线'}
}

export function CustomIndicatorDialog({
  open,
  onOpenChange,
  initialSpec,
  onValidate,
  onSave,
}: CustomIndicatorDialogProps) {
  const [mode, setMode] = useState<EditorMode>('form')
  const [spec, setSpec] = useState<CustomIndicatorSpecWire>(() => (
    cloneCustomIndicatorSpec(initialSpec ?? createEmptyCustomIndicatorSpec())
  ))
  const [formulaDraft, setFormulaDraft] = useState(spec.rawFormula)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [remote, setRemote] = useState<{
    snapshot: string
    result: CustomIndicatorValidationWire
  } | null>(null)
  const requestSeq = useRef(0)
  const onValidateRef = useRef(onValidate)
  onValidateRef.current = onValidate

  useEffect(() => {
    requestSeq.current += 1
    setRemote(null)
    setChecking(false)
    setSaving(false)
    setSaveError(null)
    if (!open) return
    const next = cloneCustomIndicatorSpec(initialSpec ?? createEmptyCustomIndicatorSpec())
    setSpec(next)
    setFormulaDraft(next.rawFormula)
    setMode('form')
  }, [open, initialSpec])

  const parsed = useMemo(() => (
    mode === 'formula' ? parseCustomIndicatorFormula(formulaDraft, spec) : null
  ), [mode, formulaDraft, spec])
  const activeSpec = parsed?.spec ?? spec
  const rawFormula = mode === 'formula' ? formulaDraft : spec.rawFormula
  const local = useMemo(() => {
    const result = validateCustomIndicatorSpec(activeSpec)
    return {
      ...result,
      errors: [...(parsed?.errors ?? []), ...result.errors],
      warnings: [...(parsed?.warnings ?? []), ...result.warnings],
    }
  }, [activeSpec, parsed])
  const validationSnapshot = JSON.stringify({rawFormula, spec: activeSpec})

  useEffect(() => {
    const seq = ++requestSeq.current
    if (!open || !local.valid) {
      setRemote(null)
      setChecking(false)
      return
    }
    let cancelled = false
    setRemote(null)
    setChecking(true)
    const timer = setTimeout(() => {
      Promise.resolve(onValidateRef.current(rawFormula, activeSpec))
        .then(result => {
          if (cancelled || requestSeq.current !== seq) return
          setRemote({snapshot: validationSnapshot, result})
          setChecking(false)
        })
        .catch((error: unknown) => {
          if (cancelled || requestSeq.current !== seq) return
          setRemote({
            snapshot: validationSnapshot,
            result: {
              valid: false,
              errors: [`实时校验请求失败：${String(error)}`],
              warnings: [],
              minBars: local.minBars,
              references: local.references,
            },
          })
          setChecking(false)
        })
    }, 160)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, local, activeSpec, rawFormula, validationSnapshot])

  const external = remote?.snapshot === validationSnapshot ? remote.result : null
  const errors = Array.from(new Set([...local.errors, ...(external?.errors ?? [])]))
  const warnings = Array.from(new Set([...local.warnings, ...(external?.warnings ?? [])]))
  const minBars = Math.max(local.minBars, external?.minBars ?? 1)
  const references = external?.references ?? local.references
  const canSave = local.valid && external?.valid === true && !checking

  const isEditing = Boolean(initialSpec)

  function patchSpec(patch: Partial<CustomIndicatorSpecWire>) {
    setSpec(current => {
      const next = {
        ...current,
        ...patch,
        ...(isEditing && initialSpec
          ? {id: initialSpec.id, createdAt: initialSpec.createdAt, updatedAt: initialSpec.updatedAt}
          : {}),
      }
      return {...next, rawFormula: serializeCustomIndicatorSpec(next)}
    })
  }

  function patchGlossary(patch: Partial<IndicatorGlossaryEntryWire>) {
    patchSpec({glossary: {...spec.glossary, ...patch, source: 'custom'}})
  }

  function applyTemplate(template: CustomIndicatorSpecWire) {
    const cloned = cloneCustomIndicatorSpec(template)
    const next =
      isEditing && initialSpec
        ? {...cloned, id: initialSpec.id, createdAt: initialSpec.createdAt, updatedAt: initialSpec.updatedAt}
        : cloned
    setSpec(next)
    setFormulaDraft(next.rawFormula)
  }

  function loadParsedToForm() {
    if (!parsed || parsed.errors.length > 0) return
    const next = {...parsed.spec, rawFormula: serializeCustomIndicatorSpec(parsed.spec)}
    setSpec(next)
    setFormulaDraft(next.rawFormula)
    setMode('form')
  }

  function changeMode(next: EditorMode) {
    if (next === mode) return
    if (next === 'formula') {
      setFormulaDraft(spec.rawFormula)
      setMode(next)
      return
    }
    loadParsedToForm()
  }

  function updateVar(index: number, patch: Partial<CustomIndicatorVarWire>) {
    patchSpec({vars: spec.vars.map((item, i) => i === index ? {...item, ...patch} : item)})
  }

  function replaceOutputs(outputs: readonly CustomIndicatorOutputWire[]) {
    patchSpec({
      outputs,
      glossary: {...spec.glossary, legendGuide: buildCustomIndicatorLegendGuide(outputs)},
    })
  }

  function updateOutput(index: number, patch: Partial<CustomIndicatorOutputWire>) {
    const outputs = spec.outputs.map((item, i) => {
      if (i !== index) return item
      const next = {...item, ...patch}
      if (patch.type === 'cond_bar' && !next.rules?.length) next.rules = [defaultRule()]
      if (patch.type && patch.type !== 'cond_bar') next.rules = []
      return next
    })
    replaceOutputs(outputs)
  }

  function updateRule(outputIndex: number, ruleIndex: number, patch: Partial<CondColorRuleWire>) {
    const outputs = spec.outputs.map((output, i) => {
      if (i !== outputIndex) return output
      return {
        ...output,
        rules: (output.rules ?? []).map((rule, j) => j === ruleIndex ? {...rule, ...patch} : rule),
      }
    })
    replaceOutputs(outputs)
  }

  function moveRule(outputIndex: number, ruleIndex: number, offset: -1 | 1) {
    const outputs = spec.outputs.map((output, i) => {
      if (i !== outputIndex) return output
      const rules = [...(output.rules ?? [])]
      const target = ruleIndex + offset
      if (target < 0 || target >= rules.length) return output
      const [rule] = rules.splice(ruleIndex, 1)
      rules.splice(target, 0, rule)
      return {...output, rules}
    })
    replaceOutputs(outputs)
  }

  function removeRule(outputIndex: number, ruleIndex: number) {
    const outputs = spec.outputs.map((output, i) => (
      i === outputIndex
        ? {...output, rules: (output.rules ?? []).filter((_, j) => j !== ruleIndex)}
        : output
    ))
    replaceOutputs(outputs)
  }

  const glossaryEntry: IndicatorGlossaryEntryWire = {
    ...activeSpec.glossary,
    term: activeSpec.name || activeSpec.glossary.term || '自定义指标',
  }

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title={initialSpec ? '编辑自定义指标' : '新建自定义指标'}
      description="公式仅生成指标结构；缺数保持空值。保存前必须通过本地与实时校验。"
      className="w-[min(94vw,860px)]"
      footer={(
        <>
          <span className={cn('mr-auto min-w-0 truncate text-[11px]', saveError ? 'text-down' : 'text-muted')}>
            {saveError ?? (canSave ? '校验通过，可以保存' : '修正错误并等待实时校验后保存')}
          </span>
          <button type="button" className="btn h-8 px-3 text-[12px]" onClick={() => onOpenChange(false)}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-pri h-8 px-3.5 text-[12px] disabled:opacity-45"
            disabled={!canSave || saving}
            onClick={() => {
              if (!canSave || saving) return
              setSaving(true)
              setSaveError(null)
              void Promise.resolve(onSave({...activeSpec, rawFormula}))
                .then(() => {
                  setSaving(false)
                  onOpenChange(false)
                })
                .catch((err: unknown) => {
                  setSaving(false)
                  setSaveError(err instanceof Error ? err.message : String(err))
                })
            }}
          >
            {saving ? '保存中…' : '保存自定义指标'}
          </button>
        </>
      )}
    >
      <div className="@container flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Segmented
            options={MODE_OPTIONS}
            value={mode}
            onChange={changeMode}
            ariaLabel="自定义指标编辑模式"
            className="max-w-full self-start overflow-x-auto"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 inline-flex items-center gap-1 text-[11px] text-faint">
              <WandSparkles className="size-3.5" aria-hidden />
              快捷样板
            </span>
            <button type="button" className="btn h-7 px-2.5 text-[11px]" onClick={() => applyTemplate(BUILTIN_CUSTOM_INDICATOR_TEMPLATES[0])}>
              一键套用·自定义多色量柱
            </button>
            <button type="button" className="btn h-7 px-2.5 text-[11px]" onClick={() => applyTemplate(BUILTIN_CUSTOM_INDICATOR_TEMPLATES[1])}>
              一键套用·自定义 XYS 双线
            </button>
          </div>
        </div>

        {mode === 'formula' ? (
          <section>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg">
                <Code2 className="size-4 text-muted" aria-hidden />
                通达信多行公式
              </div>
              <button
                type="button"
                className="btn h-7 px-2.5 text-[11px]"
                disabled={(parsed?.errors.length ?? 1) > 0}
                onClick={loadParsedToForm}
              >
                解析并载入表单
              </button>
            </div>
            <textarea
              aria-label="通达信多行公式"
              rows={13}
              value={formulaDraft}
              onChange={event => setFormulaDraft(event.target.value)}
              placeholder={'N:=5;\nMV5:MA(V,N),COLORCYAN;\nSTICKLINE(C>O,0,V,2,0),COLORRED;'}
              className="field h-auto min-h-[220px] w-full resize-y p-2.5 font-mono text-[11.5px] leading-relaxed placeholder:text-faint"
            />
            <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
              支持 <code>:=</code> 中间变量、<code>:</code> 输出与 <code>STICKLINE</code>；多条条件柱按原文顺序合并，未知颜色会降级并明确告警。
            </p>
          </section>
        ) : (
          <>
            <FormSection title="基础信息" description="ID 决定选股器引用名；短标用于图表图例与紧凑工具条。">
              <div className="grid grid-cols-1 gap-2.5 @[520px]:grid-cols-2 @[700px]:grid-cols-4">
                <LabeledField label="指标名称" required>
                  <input
                    aria-label="指标名称"
                    className="field h-8 w-full px-2.5 text-[12px]"
                    value={spec.name}
                    onChange={event => patchSpec({
                      name: event.target.value,
                      glossary: {...spec.glossary, term: event.target.value},
                    })}
                    placeholder="如：我的动量双线"
                  />
                </LabeledField>
                <LabeledField label="短标" required>
                  <input
                    aria-label="指标短标"
                    className="field h-8 w-full px-2.5 font-mono text-[12px]"
                    value={spec.abbr}
                    onChange={event => patchSpec({abbr: event.target.value})}
                    placeholder="如：XYS"
                  />
                </LabeledField>
                <LabeledField label="指标 ID" required hint={isEditing ? '编辑态锁定' : '小写字母开头'}>
                  <input
                    aria-label="指标 ID"
                    className="field h-8 w-full px-2.5 font-mono text-[11.5px] disabled:cursor-not-allowed disabled:opacity-65"
                    value={spec.id}
                    disabled={isEditing}
                    onChange={event => {
                      if (isEditing) return
                      patchSpec({id: normalizeCustomIndicatorId(event.target.value)})
                    }}
                    placeholder="my_ind_a1b2"
                  />
                </LabeledField>
                <LabeledField label="挂载位置" required>
                  <Segmented
                    options={PLACEMENT_OPTIONS}
                    value={spec.kind}
                    onChange={(kind: CustomIndicatorPlacement) => patchSpec({kind})}
                    ariaLabel="指标挂载位置"
                    className="max-w-full overflow-x-auto"
                  />
                </LabeledField>
              </div>
            </FormSection>

            <FormSection
              title="术语解释"
              description="摘要随指标跨端展示；口径、颜色说明与防误读红线用于避免把图色当作买卖结论。"
              action={<IndicatorGlossaryTip entry={glossaryEntry} triggerLabel="预览释义" />}
            >
              <div className="flex flex-col gap-2.5">
                <LabeledField
                  label="一句话解释 summary"
                  required
                  error={!spec.glossary.summary.trim() ? '必填：请用一句话说明指标看什么、怎样理解。' : undefined}
                >
                  <textarea
                    aria-label="一句话解释 summary"
                    aria-invalid={!spec.glossary.summary.trim()}
                    rows={2}
                    className="field h-auto w-full resize-y p-2.5 text-[12px] leading-relaxed"
                    value={spec.glossary.summary}
                    onChange={event => patchGlossary({summary: event.target.value})}
                    placeholder="例如：用快慢两条动量均线观察短期方向与交叉。"
                  />
                </LabeledField>
                <div className="grid grid-cols-1 gap-2.5 @[640px]:grid-cols-2">
                  <LabeledField label="公式 / 触发口径" hint="选填">
                    <textarea
                      aria-label="公式或触发口径"
                      rows={2}
                      className="field h-auto w-full resize-y p-2.5 font-mono text-[11px] leading-relaxed"
                      value={spec.glossary.formulaHint ?? ''}
                      onChange={event => patchGlossary({formulaHint: event.target.value})}
                      placeholder="说明窗口、阈值、规则优先级…"
                    />
                  </LabeledField>
                  <LabeledField label="颜色说明" hint="选填；图例由输出自动生成">
                    <textarea
                      aria-label="颜色说明"
                      rows={2}
                      className="field h-auto w-full resize-y p-2.5 text-[11.5px] leading-relaxed"
                      value={spec.glossary.colorHint ?? ''}
                      onChange={event => patchGlossary({colorHint: event.target.value})}
                      placeholder="补充各色代表的市场状态…"
                    />
                  </LabeledField>
                </div>
                <LabeledField label="防误读红线" hint="选填">
                  <input
                    aria-label="防误读红线"
                    className="field h-8 w-full px-2.5 text-[12px]"
                    value={spec.glossary.caveat ?? ''}
                    onChange={event => patchGlossary({caveat: event.target.value})}
                    placeholder="例如：交叉仅描述动量变化，不构成独立买卖信号。"
                  />
                </LabeledField>
              </div>
            </FormSection>

            <FormSection
              title="参数与中间变量 vars"
              description="数值参数直接填数字；中间变量填不含 := 的完整表达式。"
              action={(
                <button
                  type="button"
                  className="btn h-7 px-2.5 text-[11px]"
                  onClick={() => patchSpec({vars: [...spec.vars, createCustomIndicatorVar(spec.vars.length + 1)]})}
                >
                  <Plus className="mr-1 inline size-3.5" aria-hidden />
                  添加变量
                </button>
              )}
            >
              {spec.vars.length === 0 ? (
                <div className="rounded-ctl border border-dashed border-line bg-tile/40 px-3 py-3 text-[11.5px] text-faint">
                  暂无变量。公式只含输出时可保持为空；需要复用窗口或表达式时再添加。
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {spec.vars.map((item, index) => (
                    <div key={index} className="grid grid-cols-[minmax(76px,0.35fr)_minmax(0,1fr)_28px] items-center gap-1.5">
                      <input
                        aria-label={`变量 ${index + 1} 名称`}
                        className="field h-8 min-w-0 px-2 font-mono text-[11.5px]"
                        value={item.key}
                        onChange={event => updateVar(index, {key: event.target.value})}
                        placeholder="N"
                      />
                      <input
                        aria-label={`变量 ${index + 1} 表达式`}
                        className="field h-8 min-w-0 px-2 font-mono text-[11.5px]"
                        value={item.expression}
                        onChange={event => updateVar(index, {expression: event.target.value})}
                        placeholder="5 或 EMA(C,3)"
                      />
                      <button
                        type="button"
                        className="ib size-7 text-faint hover:text-down"
                        aria-label={`删除变量 ${index + 1}`}
                        onClick={() => patchSpec({vars: spec.vars.filter((_, i) => i !== index)})}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </FormSection>

            <FormSection
              title="输出线 outputs"
              description="条件柱规则按列表顺序取首条命中；隐藏输出只参与计算，不生成引用名。"
              action={(
                <button
                  type="button"
                  className="btn h-7 px-2.5 text-[11px]"
                  onClick={() => replaceOutputs([...spec.outputs, createCustomIndicatorOutput(spec.outputs.length + 1)])}
                >
                  <Plus className="mr-1 inline size-3.5" aria-hidden />
                  添加输出
                </button>
              )}
            >
              <div className="flex flex-col gap-2.5">
                {spec.outputs.length === 0 && (
                  <div className="rounded-ctl border border-dashed border-line bg-tile/40 px-3 py-3 text-[11.5px] text-faint">
                    尚无输出。点击「添加输出」创建第一条图表序列。
                  </div>
                )}
                {spec.outputs.map((output, outputIndex) => (
                  <div key={outputIndex} className="rounded-ctl border border-line bg-tile/35 p-2.5">
                    <div className="grid grid-cols-1 gap-2 @[560px]:grid-cols-[minmax(90px,0.6fr)_minmax(110px,0.8fr)_minmax(0,1.6fr)_28px]">
                      <LabeledField label="输出 key" required>
                        <input
                          aria-label={`输出 ${outputIndex + 1} key`}
                          className="field h-8 w-full min-w-0 px-2 font-mono text-[11.5px]"
                          value={output.key}
                          onChange={event => updateOutput(outputIndex, {key: event.target.value})}
                          placeholder="xys1"
                        />
                      </LabeledField>
                      <LabeledField label="显示名" required>
                        <input
                          aria-label={`输出 ${outputIndex + 1} 显示名`}
                          className="field h-8 w-full min-w-0 px-2 text-[11.5px]"
                          value={output.label}
                          onChange={event => updateOutput(outputIndex, {label: event.target.value})}
                          placeholder="XYS1 快线"
                        />
                      </LabeledField>
                      <LabeledField label={output.type === 'cond_bar' ? '柱顶表达式' : '求值表达式'} required>
                        <input
                          aria-label={`输出 ${outputIndex + 1} 表达式`}
                          className="field h-8 w-full min-w-0 px-2 font-mono text-[11.5px]"
                          value={output.expression}
                          onChange={event => updateOutput(outputIndex, {expression: event.target.value})}
                          placeholder="MA(XYS0,2)"
                        />
                      </LabeledField>
                      <button
                        type="button"
                        className="ib mt-5 size-7 justify-self-end text-faint hover:text-down"
                        aria-label={`删除输出 ${outputIndex + 1}`}
                        onClick={() => replaceOutputs(spec.outputs.filter((_, i) => i !== outputIndex))}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>

                    <div className="mt-2 flex flex-col gap-2 border-t border-inner pt-2">
                      <LabeledField label="输出类型">
                        <Segmented
                          options={OUTPUT_TYPE_OPTIONS}
                          value={output.type}
                          onChange={(type: CustomIndicatorOutputType) => updateOutput(outputIndex, {type})}
                          ariaLabel={`输出 ${outputIndex + 1} 类型`}
                          size="sm"
                          className="max-w-full self-start overflow-x-auto"
                        />
                      </LabeledField>
                      {output.type !== 'cond_bar' && output.type !== 'none' && (
                        <LabeledField label="语义色板">
                          <ColorPalette
                            value={output.color}
                            ariaLabel={`输出 ${outputIndex + 1} 颜色`}
                            onChange={color => updateOutput(outputIndex, {color})}
                          />
                        </LabeledField>
                      )}
                    </div>

                    {output.type === 'cond_bar' && (
                      <div className="mt-2 border-t border-inner pt-2">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-muted">有序条件与图例含义</span>
                          <button
                            type="button"
                            className="btn h-6 px-2 text-[11px]"
                            onClick={() => updateOutput(outputIndex, {rules: [...(output.rules ?? []), defaultRule()]})}
                          >
                            <Plus className="mr-0.5 inline size-3" aria-hidden />
                            添加条件
                          </button>
                        </div>
                        <div className="flex flex-col gap-2">
                          {(output.rules ?? []).map((rule, ruleIndex) => (
                            <div key={ruleIndex} className="rounded-[6px] border border-inner bg-panel p-2">
                              <div className="grid grid-cols-1 gap-1.5 @[520px]:grid-cols-2">
                                <input
                                  aria-label={`输出 ${outputIndex + 1} 条件 ${ruleIndex + 1}`}
                                  className="field h-7 min-w-0 px-2 font-mono text-[11px]"
                                  value={rule.condition}
                                  onChange={event => updateRule(outputIndex, ruleIndex, {condition: event.target.value})}
                                  placeholder="C>O AND V>MA(V,5)"
                                />
                                <input
                                  aria-label={`输出 ${outputIndex + 1} 条件 ${ruleIndex + 1} 图例含义`}
                                  className="field h-7 min-w-0 px-2 text-[11px]"
                                  value={rule.legend}
                                  onChange={event => updateRule(outputIndex, ruleIndex, {legend: event.target.value})}
                                  placeholder="放量阳线"
                                />
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                                <ColorPalette
                                  value={rule.color}
                                  ariaLabel={`条件 ${ruleIndex + 1} 颜色`}
                                  onChange={color => updateRule(outputIndex, ruleIndex, {color})}
                                />
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    className="ib size-6 disabled:opacity-30"
                                    disabled={ruleIndex === 0}
                                    aria-label={`上移条件 ${ruleIndex + 1}`}
                                    onClick={() => moveRule(outputIndex, ruleIndex, -1)}
                                  >
                                    <ArrowUp className="size-3.5" aria-hidden />
                                  </button>
                                  <button
                                    type="button"
                                    className="ib size-6 disabled:opacity-30"
                                    disabled={ruleIndex === (output.rules?.length ?? 0) - 1}
                                    aria-label={`下移条件 ${ruleIndex + 1}`}
                                    onClick={() => moveRule(outputIndex, ruleIndex, 1)}
                                  >
                                    <ArrowDown className="size-3.5" aria-hidden />
                                  </button>
                                  <button
                                    type="button"
                                    className="ib size-6 text-faint hover:text-down"
                                    aria-label={`删除条件 ${ruleIndex + 1}`}
                                    onClick={() => removeRule(outputIndex, ruleIndex)}
                                  >
                                    <Trash2 className="size-3.5" aria-hidden />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </FormSection>
          </>
        )}

        <section aria-label="实时校验反馈" className="flex flex-col gap-2 border-t border-inner pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[12.5px] font-semibold text-fg">实时校验</h3>
            <span className="num rounded bg-tile px-2 py-0.5 text-[11px] text-muted">
              最少历史 K 线 {minBars} 根
            </span>
          </div>

          {checking && (
            <div className="flex items-center gap-1.5 text-[11.5px] text-muted" role="status">
              <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden />
              正在校验当前公式与指标结构…
            </div>
          )}

          {!checking && errors.length === 0 && external?.valid && (
            <div className="flex items-center gap-1.5 rounded-ctl bg-up-bg/45 px-2.5 py-2 text-[11.5px] text-fg" role="status">
              <CheckCircle2 className="size-4 text-up" aria-hidden />
              本地结构与实时校验均通过。
            </div>
          )}

          {!checking && errors.length === 0 && !external && local.valid && (
            <p className="text-[11.5px] text-muted">等待当前版本的实时校验结果。</p>
          )}

          {errors.length > 0 && (
            <div className="rounded-ctl border border-down/30 bg-down-bg/35 px-2.5 py-2 text-[11.5px] text-down" role="alert">
              <div className="mb-1 flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5" aria-hidden />
                修正以下问题后才能保存
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {errors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}
              </ul>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="rounded-ctl bg-warn-bg/45 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-warn">
                <AlertTriangle className="size-3.5" aria-hidden />
                降级与兼容性提示
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
              </ul>
            </div>
          )}

          <div className="rounded-ctl bg-tile/55 px-2.5 py-2">
            <div className="mb-1 text-[11px] font-medium text-muted">选股器引用名</div>
            {references.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {references.map(reference => (
                  <code key={reference} className="max-w-full break-all rounded border border-inner bg-panel px-1.5 py-0.5 font-mono text-[11px] text-fg">
                    {reference}
                  </code>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-faint">补全有效 ID 与非隐藏输出 key 后生成。</p>
            )}
          </div>
        </section>
      </div>
    </ModalDialog>
  )
}
