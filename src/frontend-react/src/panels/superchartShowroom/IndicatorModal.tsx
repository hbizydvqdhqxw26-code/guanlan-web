import {useEffect, useMemo, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {
  BookmarkPlus,
  Check,
  Code2,
  LayoutGrid,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import type {CustomIndicatorSpecWire} from '../../core/screenerWire'
import {useStore} from '../../core/store'
import {cn} from '../../lib/cn'
import {IndicatorGlossaryTip} from './IndicatorGlossaryTip'
import {
  indicatorRegistryStore,
  lookupStudyGlossaryTip,
  termGlossaryToTipEntry,
} from './customIndicatorStore'
import {
  PRO_STUDY_BY_ID,
  type ProChartStudyState,
  type ProOverlayId,
  type ProPaneId,
  type ProStudyId,
} from './extendedIndicators'
import {
  BUILTIN_COMBOS,
  DEFAULT_STUDY_VISIBILITY,
  STUDY_CATALOG,
  STUDY_CATEGORIES,
  type IndicatorCombo,
  type StudyCategoryId,
  type StudyId,
  type StudyVisibilityMap,
  type StudyVisibilityRule,
} from './indicatorsConfig'

// 观潮 TideView 风格技术指标弹窗（24 项高频指标 + 自定义参数 + 子线开关 + 周期可见性 + 指标组合）：
// 左侧分类轨（全部 / 常用 / 已启用 + 5 大维度）+ 右侧单行高密列表 + 展开单指标参数抽屉。

type LeftFilter = 'all' | 'favorite' | 'enabled' | StudyCategoryId

interface IndicatorModalProps {
  studies: ProChartStudyState
  favorites: ReadonlySet<StudyId>
  visibilityRules: StudyVisibilityMap
  customCombos: readonly IndicatorCombo[]
  customIndicators?: readonly CustomIndicatorSpecWire[]
  activeCustomIds?: ReadonlySet<string>
  initialTab?: 'indicators' | 'combos' | 'custom'
  initialExpandedId?: ProStudyId | null
  onToggleStudy: (id: ProStudyId) => void
  onToggleOverlaySeries: (id: ProOverlayId, key: string) => void
  onTogglePaneSeries: (id: ProPaneId, key: string) => void
  onUpdateStudyParam: (id: ProStudyId, key: string, value: number) => void
  onResetStudyParams: (id: ProStudyId) => void
  onToggleFavorite: (id: StudyId) => void
  onChangeVisibilityRule: (id: StudyId, rule: StudyVisibilityRule) => void
  onApplyCombo: (combo: IndicatorCombo) => void
  onSaveCombo: (name: string) => void
  onDeleteCombo: (id: string) => void
  onToggleCustomIndicator?: (id: string) => void
  onCreateCustomIndicator?: () => void
  onEditCustomIndicator?: (spec: CustomIndicatorSpecWire) => void
  onDeleteCustomIndicator?: (id: string) => void
  onClearAllStudies: () => void
  onClose: () => void
}

function ParamNumberInput({
  value,
  min,
  max,
  step = 1,
  disabled,
  ariaLabel,
  onCommit,
}: {
  value: number
  min: number
  max: number
  step?: number
  disabled: boolean
  ariaLabel: string
  onCommit: (next: number) => void
}) {
  const [draft, setDraft] = useState<string>(String(value))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setDraft(String(value))
  }, [value, focused])

  const commit = (raw: string) => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || raw.trim() === '') {
      setDraft(String(value))
      return
    }
    const clamped = Math.max(min, Math.min(max, step >= 1 ? Math.round(parsed) : parsed))
    setDraft(String(clamped))
    if (clamped !== value) onCommit(clamped)
  }

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={e => {
        const s = e.target.value
        setDraft(s)
        const v = Number(s)
        if (s.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) {
          onCommit(step >= 1 ? Math.round(v) : v)
        }
      }}
      onBlur={() => {
        setFocused(false)
        commit(draft)
      }}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit(draft)
          ;(e.currentTarget as HTMLInputElement).blur()
        }
      }}
      aria-label={ariaLabel}
      className="num w-[56px] bg-transparent text-right text-[11.5px] font-medium text-fg focus:outline-none disabled:opacity-50"
    />
  )
}

export function IndicatorModal({
  studies,
  favorites,
  visibilityRules,
  customCombos,
  customIndicators = [],
  activeCustomIds,
  initialTab = 'indicators',
  initialExpandedId = null,
  onToggleStudy,
  onToggleOverlaySeries,
  onTogglePaneSeries,
  onUpdateStudyParam,
  onResetStudyParams,
  onToggleFavorite,
  onChangeVisibilityRule,
  onApplyCombo,
  onSaveCombo,
  onDeleteCombo,
  onToggleCustomIndicator,
  onCreateCustomIndicator,
  onEditCustomIndicator,
  onDeleteCustomIndicator,
  onClearAllStudies,
  onClose,
}: IndicatorModalProps) {
  const glossaryList = useStore(indicatorRegistryStore, s => s.glossary)
  const [tab, setTab] = useState<'indicators' | 'combos' | 'custom'>(initialTab)
  const [filter, setFilter] = useState<LeftFilter>(initialExpandedId ? 'enabled' : 'all')
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<StudyId | null>(initialExpandedId)
  const [comboName, setComboName] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (tab === 'indicators' && !initialExpandedId) searchRef.current?.focus()
  }, [tab, initialExpandedId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const enabledIds = useMemo(() => {
    const s = new Set<StudyId>()
    for (const o of studies.overlays) s.add(o.id)
    for (const p of studies.panes) s.add(p.id)
    return s
  }, [studies])

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    return STUDY_CATALOG.filter(item => {
      if (filter === 'favorite' && !favorites.has(item.id)) return false
      if (filter === 'enabled' && !enabledIds.has(item.id)) return false
      if (filter !== 'all' && filter !== 'favorite' && filter !== 'enabled' && item.category !== filter) {
        return false
      }
      if (!q) return true
      return (
        item.name.toLowerCase().includes(q) ||
        item.abbr.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q)
      )
    })
  }, [filter, query, favorites, enabledIds])

  const categoryCounts = useMemo(() => {
    const counts: Record<StudyCategoryId, number> = {
      trend: 0,
      momentum: 0,
      volume: 0,
      volatility: 0,
      guanlan: 0,
    }
    for (const item of STUDY_CATALOG) counts[item.category] += 1
    return counts
  }, [])

  const handleSaveCombo = () => {
    const clean = comboName.trim()
    if (!clean) return
    onSaveCombo(clean)
    setComboName('')
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="技术指标与组合管理"
        className="flex h-[min(590px,86vh)] w-full max-w-[780px] flex-col overflow-hidden rounded-panel border border-line bg-panel shadow-float anim-pop"
      >
        {/* 顶栏 */}
        <div className="flex h-[46px] flex-none items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[14px] font-semibold text-fg">技术指标</h2>
            <span className="num rounded bg-tile px-1.5 py-0.5 text-[10.5px] text-muted">
              共 {STUDY_CATALOG.length} 项 · 已挂载 {enabledIds.size} 项
            </span>
          </div>
          <div className="flex items-center gap-2">
            {enabledIds.size > 0 && (
              <button
                type="button"
                onClick={onClearAllStudies}
                className="rounded-[6px] px-2 py-1 text-[11px] text-muted transition-colors hover:bg-hover hover:text-[var(--red)]"
              >
                清除全部指标
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="ib h-7 w-7"
              aria-label="关闭技术指标弹窗"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* 主体：左分类轨 + 右搜索与列表 */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 左侧分类筛选轨 */}
          <nav
            aria-label="指标分类"
            className="flex w-[166px] flex-none flex-col gap-0.5 overflow-y-auto border-r border-line bg-tile/35 p-2 text-[12px]"
          >
            <button
              type="button"
              onClick={() => { setTab('indicators'); setFilter('all') }}
              className={cn(
                'flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left transition-colors',
                tab === 'indicators' && filter === 'all' ? 'bg-row-on font-medium text-accent' : 'text-fg hover:bg-hover',
              )}
            >
              <span className="inline-flex items-center gap-1.5"><LayoutGrid size={13} />全部</span>
              <span className="num text-[11px] text-faint">{STUDY_CATALOG.length}</span>
            </button>
            <button
              type="button"
              onClick={() => { setTab('indicators'); setFilter('favorite') }}
              className={cn(
                'flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left transition-colors',
                tab === 'indicators' && filter === 'favorite' ? 'bg-row-on font-medium text-accent' : 'text-fg hover:bg-hover',
              )}
            >
              <span className="inline-flex items-center gap-1.5"><Star size={13} />常用</span>
              <span className="num text-[11px] text-faint">{favorites.size}</span>
            </button>
            <button
              type="button"
              onClick={() => { setTab('indicators'); setFilter('enabled') }}
              className={cn(
                'flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left transition-colors',
                tab === 'indicators' && filter === 'enabled' ? 'bg-row-on font-medium text-accent' : 'text-fg hover:bg-hover',
              )}
            >
              <span className="inline-flex items-center gap-1.5"><Check size={13} />已启用</span>
              <span className="num text-[11px] text-faint">{enabledIds.size}</span>
            </button>

            <div className="my-1.5 h-px bg-line-soft" />

            <div className="px-2.5 pb-0.5 text-[10.5px] font-medium text-faint">按维度</div>
            {STUDY_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                onClick={() => { setTab('indicators'); setFilter(cat.id) }}
                className={cn(
                  'flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left transition-colors',
                  tab === 'indicators' && filter === cat.id ? 'bg-row-on font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg',
                )}
              >
                <span>{cat.label}</span>
                <span className="num text-[11px] text-faint">{categoryCounts[cat.id]}</span>
              </button>
            ))}

            <div className="my-1.5 h-px bg-line-soft" />

            <button
              type="button"
              onClick={() => setTab('combos')}
              className={cn(
                'flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left transition-colors',
                tab === 'combos' ? 'bg-row-on font-medium text-accent' : 'text-fg hover:bg-hover',
              )}
            >
              <span className="inline-flex items-center gap-1.5"><BookmarkPlus size={13} />指标组合</span>
              <span className="num text-[11px] text-faint">{BUILTIN_COMBOS.length + customCombos.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('custom')}
              className={cn(
                'flex items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left transition-colors',
                tab === 'custom' ? 'bg-row-on font-medium text-accent' : 'text-fg hover:bg-hover',
              )}
            >
              <span className="inline-flex items-center gap-1.5"><Code2 size={13} />自定义指标</span>
              <span className="num text-[11px] text-faint">{customIndicators.length}</span>
            </button>
          </nav>

          {/* 右侧主区 */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* 搜索 + 页签切 */}
            <div className="flex flex-none items-center gap-2 border-b border-line-soft px-3.5 py-2.5">
              {tab === 'indicators' ? (
                <div className="relative flex-1">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="搜索指标名称、缩写（如 EMA / RSI / Supertrend / DMI）…"
                    aria-label="搜索技术指标"
                    className="field h-8 w-full pl-8 pr-3 text-[12px] placeholder:text-muted"
                  />
                </div>
              ) : tab === 'custom' ? (
                <div className="flex flex-1 items-center justify-between gap-2">
                  <span className="text-[11.5px] text-muted">
                    与选股器共享同一套 Go 公式引擎与术语词典，可引用 <code className="text-fg">custom.&lt;id&gt;.&lt;out&gt;</code>
                  </span>
                  {onCreateCustomIndicator && (
                    <button
                      type="button"
                      onClick={onCreateCustomIndicator}
                      className="btn btn-pri inline-flex h-8 items-center gap-1 px-3 text-[11.5px]"
                    >
                      <Plus size={13} />
                      新建自定义指标
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-1 items-center gap-2">
                  <input
                    type="text"
                    value={comboName}
                    onChange={e => setComboName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleSaveCombo() }}
                    placeholder="给当前已挂载指标起个组合名…"
                    aria-label="新指标组合名称"
                    className="field h-8 flex-1 px-2.5 text-[12px] placeholder:text-muted"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCombo}
                    disabled={!comboName.trim()}
                    className="btn btn-pri h-8 px-3 text-[11.5px] disabled:opacity-40"
                  >
                    保存当前组合
                  </button>
                </div>
              )}

              <div className="inline-flex flex-none rounded-[7px] border border-field-line bg-tile/70 p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setTab('indicators')}
                  className={cn(
                    'rounded-[5px] px-2.5 py-1 transition-colors',
                    tab === 'indicators' ? 'bg-panel font-medium text-fg shadow-seg' : 'text-muted hover:text-fg',
                  )}
                >
                  指标
                </button>
                <button
                  type="button"
                  onClick={() => setTab('combos')}
                  className={cn(
                    'rounded-[5px] px-2.5 py-1 transition-colors',
                    tab === 'combos' ? 'bg-panel font-medium text-fg shadow-seg' : 'text-muted hover:text-fg',
                  )}
                >
                  组合
                </button>
                <button
                  type="button"
                  onClick={() => setTab('custom')}
                  className={cn(
                    'rounded-[5px] px-2.5 py-1 transition-colors',
                    tab === 'custom' ? 'bg-panel font-medium text-fg shadow-seg' : 'text-muted hover:text-fg',
                  )}
                >
                  自定义
                </button>
              </div>
            </div>

            {/* 列表区 */}
            {tab === 'custom' ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
                {customIndicators.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                    <Code2 size={24} className="text-faint" />
                    <p className="text-[12.5px] font-medium text-fg">尚未创建自定义指标</p>
                    <p className="max-w-[360px] text-[11.5px] text-muted">
                      支持表单搭建或直接粘贴通达信多行公式（多色量柱、自定义 XYS 等），保存后可一键挂载到图表。
                    </p>
                    {onCreateCustomIndicator && (
                      <button
                        type="button"
                        onClick={onCreateCustomIndicator}
                        className="btn btn-pri mt-1 inline-flex h-8 items-center gap-1 px-3 text-[12px]"
                      >
                        <Plus size={13} />
                        立即新建自定义指标
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {customIndicators.map(spec => {
                      const mounted = Boolean(activeCustomIds?.has(spec.id))
                      const tip = spec.glossary ? termGlossaryToTipEntry(`${spec.abbr} · ${spec.name}`, spec.glossary) : null
                      const visibleOuts = (spec.outputs ?? []).filter(o => o.type !== 'none')
                      return (
                        <div
                          key={spec.id}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 transition-colors',
                            mounted ? 'border-accent/45 bg-row-on/50' : 'border-line-soft bg-tile/35 hover:border-line',
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onToggleCustomIndicator?.(spec.id)}
                                className={cn(
                                  'inline-flex h-4 w-4 flex-none items-center justify-center rounded border text-[10px] transition-colors',
                                  mounted
                                    ? 'border-accent bg-accent text-[var(--btn-fg)]'
                                    : 'border-field-line bg-panel text-transparent hover:border-accent/60',
                                )}
                                aria-label={mounted ? `从图表卸下 ${spec.name}` : `挂载 ${spec.name} 到图表`}
                              >
                                <Check size={11} />
                              </button>
                              <span className="font-mono text-[11.5px] font-semibold text-accent">{spec.abbr}</span>
                              <span className="truncate text-[12.5px] font-medium text-fg">{spec.name}</span>
                              <span className="rounded bg-panel px-1.5 py-0.5 text-[10px] text-muted ring-1 ring-line-soft">
                                {spec.kind === 'overlay' ? '主图' : '副图'}
                              </span>
                              {tip && <IndicatorGlossaryTip entry={tip} compact triggerLabel={`查看 ${spec.name} 术语解释`} align="start" />}
                            </div>
                            <p className="mt-1 truncate text-[11px] text-muted">{spec.glossary?.summary}</p>
                            {visibleOuts.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {visibleOuts.map(o => (
                                  <code key={o.key} className="rounded bg-panel/85 px-1.5 py-0.5 text-[10px] text-faint">
                                    custom.{spec.id}.{o.key}
                                  </code>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-none items-center gap-1">
                            {onEditCustomIndicator && (
                              <button
                                type="button"
                                onClick={() => onEditCustomIndicator(spec)}
                                className="ib h-7 w-7"
                                title="编辑自定义指标"
                                aria-label={`编辑 ${spec.name}`}
                              >
                                <Settings2 size={13} />
                              </button>
                            )}
                            {onDeleteCustomIndicator && (
                              <button
                                type="button"
                                onClick={() => onDeleteCustomIndicator(spec.id)}
                                className="ib h-7 w-7 hover:text-[var(--red)]"
                                title="删除自定义指标"
                                aria-label={`删除 ${spec.name}`}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : tab === 'indicators' ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
                {filteredItems.map(item => {
                  const enabled = enabledIds.has(item.id)
                  const fav = favorites.has(item.id)
                  const expanded = expandedId === item.id
                  const rule = visibilityRules[item.id] ?? DEFAULT_STUDY_VISIBILITY
                  const spec = PRO_STUDY_BY_ID[item.id]
                  const inst = item.kind === 'overlay'
                    ? studies.overlays.find(o => o.id === item.id)
                    : studies.panes.find(p => p.id === item.id)

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        'mb-0.5 rounded-[8px] border border-transparent transition-colors',
                        expanded ? 'border-line-soft bg-tile/55' : enabled ? 'bg-row-on/55' : 'hover:bg-hover/70',
                      )}
                    >
                      <div className="flex items-center gap-2 px-2 py-2 text-[12px]">
                        {/* 收藏星标 */}
                        <button
                          type="button"
                          onClick={() => onToggleFavorite(item.id)}
                          aria-label={fav ? `取消收藏 ${item.name}` : `收藏 ${item.name}`}
                          aria-pressed={fav}
                          className={cn(
                            'flex h-6 w-6 flex-none items-center justify-center rounded transition-colors hover:bg-hover',
                            fav ? 'text-warn' : 'text-faint/55 hover:text-muted',
                          )}
                        >
                          <Star size={12} fill={fav ? 'currentColor' : 'none'} />
                        </button>

                        {/* 点击行主体切换挂载 */}
                        <button
                          type="button"
                          onClick={() => onToggleStudy(item.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            className="size-2 flex-none rounded-full"
                            style={{backgroundColor: item.dotColor}}
                            aria-hidden
                          />
                          <span className="flex-none font-medium text-fg">{item.name}</span>
                          <span className="num flex-none text-[10.5px] text-faint">{item.abbr}</span>
                          <span className="min-w-0 flex-1 truncate text-[11px] text-muted">
                            {item.desc}
                          </span>
                        </button>

                        {/* 右侧：术语浮卡 + 主/副图标签 + 展开参数/周期可见性 + 启用勾选 */}
                        {(() => {
                          const tip = lookupStudyGlossaryTip(glossaryList, item.id)
                          return tip ? <IndicatorGlossaryTip entry={tip} compact triggerLabel={`查看 ${item.name} 术语与公式解释`} align="end" /> : null
                        })()}
                        <span className="flex-none rounded border border-line-soft bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                          {item.kind === 'overlay' ? '主图' : '副图'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpandedId(prev => (prev === item.id ? null : item.id))}
                          aria-expanded={expanded}
                          title="配置参数、子线显隐与周期可见性"
                          aria-label={`${item.name} 详细设置`}
                          className={cn(
                            'ib h-6 w-6 flex-none',
                            expanded && 'bg-row-on text-accent',
                          )}
                        >
                          <Settings2 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleStudy(item.id)}
                          aria-label={enabled ? `移除 ${item.name}` : `启用 ${item.name}`}
                          className={cn(
                            'flex size-4 flex-none items-center justify-center rounded-[4px] border transition-colors',
                            enabled ? 'border-accent bg-btn text-btn-fg' : 'border-field-line bg-panel',
                          )}
                        >
                          {enabled && <Check size={10} strokeWidth={3} />}
                        </button>
                      </div>

                      {/* 展开单指标设置（自定义数值参数 + 子序列开关 + 按周期可见性） */}
                      {expanded && (
                        <div className="border-t border-line-soft px-3.5 py-2.5 text-[11px]">
                          {/* 1. 自定义数值参数 */}
                          {spec.params.length > 0 && (
                            <div className="mb-2.5 border-b border-inner pb-2.5">
                              <div className="mb-1.5 flex items-center justify-between">
                                <span className="font-medium text-muted">
                                  参数设置{!enabled && '（启用后实时生效）'}
                                </span>
                                {enabled && (
                                  <button
                                    type="button"
                                    onClick={() => onResetStudyParams(item.id)}
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-faint hover:bg-hover hover:text-fg"
                                  >
                                    <RotateCcw size={10} />
                                    <span>恢复默认</span>
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {spec.params.map(pf => {
                                  const curVal = inst?.params[pf.key] ?? pf.defaultVal
                                  return (
                                    <label
                                      key={pf.key}
                                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-field-line bg-panel px-2 py-1"
                                    >
                                      <span className="text-[10.5px] text-muted">{pf.label}</span>
                                      <ParamNumberInput
                                        value={curVal}
                                        min={pf.min}
                                        max={pf.max}
                                        step={pf.step ?? 1}
                                        disabled={!enabled}
                                        ariaLabel={`${item.name} ${pf.label}`}
                                        onCommit={v => onUpdateStudyParam(item.id, pf.key, v)}
                                      />
                                    </label>
                                  )
                                })}
                              </div>
                            </div>
                          )}

                          {/* 2. 周期可见性 */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-faint">周期可见性：</span>
                              {([
                                {key: 'minute', label: '分钟线'},
                                {key: 'daily', label: '日线'},
                                {key: 'weeklyMonthly', label: '周 / 月线'},
                              ] as const).map(b => {
                                const on = rule[b.key] !== false
                                return (
                                  <button
                                    key={b.key}
                                    type="button"
                                    onClick={() => onChangeVisibilityRule(item.id, {...rule, [b.key]: !on})}
                                    className={cn(
                                      'rounded-[5px] border px-2 py-0.5 transition-colors',
                                      on
                                        ? 'border-accent/40 bg-row-on font-medium text-accent'
                                        : 'border-field-line bg-panel text-faint line-through',
                                    )}
                                  >
                                    {b.label}
                                  </button>
                                )
                              })}
                            </div>
                          </div>

                          {/* 3. 子线开关 */}
                          {enabled && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-inner pt-2">
                              <span className="text-faint">子线开关：</span>
                              {spec.series.map(sd => {
                                const on = inst?.series[sd.key] !== false
                                return (
                                  <button
                                    key={sd.key}
                                    type="button"
                                    onClick={() => {
                                      if (item.kind === 'overlay') {
                                        onToggleOverlaySeries(item.id as ProOverlayId, sd.key)
                                      } else {
                                        onTogglePaneSeries(item.id as ProPaneId, sd.key)
                                      }
                                    }}
                                    className={cn(
                                      'rounded-[5px] border px-2 py-0.5 transition-colors',
                                      on
                                        ? 'border-line bg-panel text-fg'
                                        : 'border-line-soft bg-tile text-faint line-through',
                                    )}
                                  >
                                    {sd.label}
                                  </button>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}

                {filteredItems.length === 0 && (
                  <p className="py-12 text-center text-[12px] text-faint">
                    当前筛选下没有匹配的指标
                  </p>
                )}
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
                <div className="mb-2 text-[11px] font-medium text-faint">内置预设组合</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {BUILTIN_COMBOS.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => { onApplyCombo(c); onClose() }}
                      className="flex flex-col rounded-[8px] border border-line-soft bg-tile/55 p-2.5 text-left transition-colors hover:border-accent/40 hover:bg-hover"
                    >
                      <span className="text-[12.5px] font-medium text-fg">{c.name}</span>
                      <span className="mt-1 text-[11px] leading-snug text-faint">{c.desc}</span>
                    </button>
                  ))}
                </div>

                <div className="mb-2 mt-4 flex items-center justify-between text-[11px] font-medium text-faint">
                  <span>我的自定义组合 ({customCombos.length})</span>
                  <span>保存在本机</span>
                </div>
                {customCombos.length === 0 ? (
                  <div className="rounded-[8px] border border-dashed border-line bg-tile/40 p-4 text-center text-[11.5px] text-faint">
                    在上方输入名称并点「保存当前组合」，即可一键切换常用主副图搭配。
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {customCombos.map(c => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between gap-2 rounded-[8px] border border-line-soft bg-tile/55 px-3 py-2 text-[12px]"
                      >
                        <button
                          type="button"
                          onClick={() => { onApplyCombo(c); onClose() }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate font-medium text-fg hover:text-accent">{c.name}</div>
                          <div className="truncate text-[11px] text-faint">{c.desc}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCombo(c.id)}
                          aria-label={`删除组合 ${c.name}`}
                          className="ib h-6 w-6 flex-none text-muted hover:text-[var(--red)]"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
