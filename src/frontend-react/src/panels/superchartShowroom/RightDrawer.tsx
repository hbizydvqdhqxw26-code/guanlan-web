import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Layers,
  List,
  Lock,
  PanelRightClose,
  Pencil,
  Plus,
  Search,
  Star,
  Table2,
  Trash2,
  Unlock,
  X,
} from 'lucide-react'
import {cn} from '../../lib/cn'
import {FloatingSurface} from '../../ui/FloatingSurface'
import {dirClass, fmtPct, fmtPrice} from '../../lib/format'
import {
  distancePctFromClose,
  drawingRefPrice,
  isDrawingVisibleInPeriod,
  visibilityLabel,
  type DrawingObject,
  type DrawingVisibility,
} from './drawings'
import {QuoteDetailCard} from './QuoteDetailCard'
import type {QuoteOverview} from './structureEngine'

// 右侧可折叠抽屉 + 38px 细功能轨（精简减法版，不含冗余行情/资讯/AI 侧栏）：
//  1. 自选速切（上：自选列表；下：标的详情卡、当日/52周范围尺、6 周期表现）；
//  2. 图上对象（参考观潮「绘图管理」：对象搜索/周期筛选/行内重命名/克隆/可见周期切换/显隐/锁定/删除 + 绘图组合保存与一键应用）；
//  底部保留表格视图与 CSV 导出入口。

export type DrawerTab = 'watchlist' | 'objects'

export interface WatchItem {
  code: string
  name: string
  kind: '个股' | '指数' | '转债'
  price: number | null
  pct: number | null
  sector?: {bk: string; name: string}
  note?: string
}

export interface RightDrawerWidgetDef {
  id: string
  label: string
  render: (ctx: {defaultOverview: ReactNode; defaultWatchlist: ReactNode}) => ReactNode
}

export interface DrawingCombo {
  id: string
  name: string
  code: string
  createdAt: string
  drawings: DrawingObject[]
}

const KIND_BADGE: Record<DrawingObject['kind'], string> = {
  level: '水平线',
  alert: '提醒',
  hray: '水平射线',
  trend: '趋势线',
  channel: '平行通道',
  rect: '矩形',
  fib: '斐波那契',
  measure: '测距',
  position: '盈亏尺',
  text: '文字',
}

const VIS_CYCLE: readonly DrawingVisibility[] = ['all', 'current', 'gte']

interface RightDrawerProps {
  openTab: DrawerTab | null
  onToggleTab: (tab: DrawerTab) => void
  items: readonly WatchItem[]
  starredCodes: ReadonlySet<string>
  activeCode: string
  activeName: string
  activeKlt: string
  replayDay: string | null
  quoteOverview: QuoteOverview
  onSelectSymbol: (item: WatchItem) => void
  onOpenStockContext: (item: WatchItem) => void
  onToggleStar: (code: string) => void
  /** 当前标的全部绘图（含跨周期项），供对象树完整管理 */
  allSymbolDrawings: readonly DrawingObject[]
  selectedDrawingId: string | null
  onSelectDrawing: (id: string | null) => void
  latestClose: number | null
  digits: number
  onRenameDrawing: (id: string, nextLabel: string) => void
  onCloneDrawing: (id: string) => void
  onChangeDrawingVisibility: (id: string, vis: DrawingVisibility) => void
  onToggleDrawingVisible: (id: string) => void
  onToggleDrawingLocked: (id: string) => void
  onDeleteDrawing: (id: string) => void
  onClearDrawings: () => void
  drawingCombos: readonly DrawingCombo[]
  onSaveDrawingCombo: (name: string) => void
  onApplyDrawingCombo: (combo: DrawingCombo, mode: 'replace' | 'append') => void
  onDeleteDrawingCombo: (id: string) => void
  onOpenTableView: () => void
  /** 右栏上下双槽位可选组件目录（桌面端传入真实自选/分时/概览/盘口/公告/研报等，用户可自由组合/上下互换/删减） */
  drawerWidgets?: readonly RightDrawerWidgetDef[]
  defaultTopWidgetId?: string
  defaultBottomWidgetId?: string
}

const STORAGE_DRAWER_W = 'guanlan.superchart.drawerW.v1'
const STORAGE_DRAWER_SPLIT = 'guanlan.superchart.drawerSplit.v1'
const STORAGE_DRAWER_TABS = 'guanlan.superchart.drawerTabs.v1'

const RIGHT_DRAWER_LAYOUT = {
  defaultWidth: 316,
  minWidth: 252,
  maxWidth: 560,
  defaultSplitRatio: 0.565,
  minSplitRatio: 0.16,
  maxSplitRatio: 0.84,
} as const

interface SlotTabState {
  tabs: string[]
  active: string
}

interface DualSlotState {
  top: SlotTabState
  bottom: SlotTabState | null
}

function readStoredNum(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    const v = raw ? Number(raw) : NaN
    if (Number.isFinite(v)) return Math.max(min, Math.min(max, v))
  } catch {}
  return fallback
}

function buildDefaultDualSlots(validIds: readonly string[], defTop: string, defBot: string | null): DualSlotState {
  const topTabs = [defTop, ...(validIds.includes('minute') && defTop !== 'minute' ? ['minute'] : [])].filter(id =>
    validIds.includes(id),
  )
  const finalTopTabs = topTabs.length > 0 ? topTabs : [validIds[0] ?? 'watchlist']
  const botCandidates = validIds.filter(id => !finalTopTabs.includes(id))
  const bottomTabs =
    defBot && validIds.includes(defBot)
      ? [defBot, ...botCandidates.filter(id => id !== defBot)]
      : botCandidates
  return {
    top: {tabs: finalTopTabs, active: finalTopTabs[0]!},
    bottom: bottomTabs.length > 0 ? {tabs: bottomTabs, active: bottomTabs[0]!} : null,
  }
}

function sanitizeSlot(raw: unknown, validIds: readonly string[]): SlotTabState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as {tabs?: unknown; active?: unknown}
  if (!Array.isArray(r.tabs)) return null
  const tabs = Array.from(
    new Set(r.tabs.filter((id): id is string => typeof id === 'string' && validIds.includes(id))),
  )
  if (tabs.length === 0) return null
  const active = typeof r.active === 'string' && tabs.includes(r.active) ? r.active : tabs[0]!
  return {tabs, active}
}

function readStoredDualSlots(validIds: readonly string[], defTop: string, defBot: string | null): DualSlotState {
  const fallback = buildDefaultDualSlots(validIds, defTop, defBot)
  try {
    const raw = window.localStorage.getItem(STORAGE_DRAWER_TABS)
    if (raw) {
      const parsed = JSON.parse(raw) as {top?: unknown; bottom?: unknown}
      const top = sanitizeSlot(parsed.top, validIds) ?? fallback.top
      const bottom = parsed.bottom === null ? null : (sanitizeSlot(parsed.bottom, validIds) ?? fallback.bottom)
      return {top, bottom}
    }
  } catch {}
  return fallback
}

interface ContextMenuState {
  x: number
  y: number
  item: WatchItem
}

export function RightDrawer({
  openTab,
  onToggleTab,
  items,
  starredCodes,
  activeCode,
  activeName,
  activeKlt,
  replayDay,
  quoteOverview,
  onSelectSymbol,
  onOpenStockContext,
  onToggleStar,
  allSymbolDrawings,
  selectedDrawingId,
  onSelectDrawing,
  latestClose,
  digits,
  onRenameDrawing,
  onCloneDrawing,
  onChangeDrawingVisibility,
  onToggleDrawingVisible,
  onToggleDrawingLocked,
  onDeleteDrawing,
  onClearDrawings,
  drawingCombos,
  onSaveDrawingCombo,
  onApplyDrawingCombo,
  onDeleteDrawingCombo,
  onOpenTableView,
  drawerWidgets,
  defaultTopWidgetId = 'watchlist',
  defaultBottomWidgetId = 'overview',
}: RightDrawerProps) {
  const [query, setQuery] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'starred'>('all')
  const [sortBy, setSortBy] = useState<{key: 'price' | 'pct'; dir: 'desc' | 'asc'} | null>(null)
  const [rowMenu, setRowMenu] = useState<ContextMenuState | null>(null)
  const [topCollapsed, setTopCollapsed] = useState(false)
  const [bottomCollapsed, setBottomCollapsed] = useState(false)
  const [drawerWidth, setDrawerWidth] = useState<number>(() =>
    readStoredNum(
      STORAGE_DRAWER_W,
      RIGHT_DRAWER_LAYOUT.defaultWidth,
      RIGHT_DRAWER_LAYOUT.minWidth,
      RIGHT_DRAWER_LAYOUT.maxWidth,
    ),
  )
  const [splitRatio, setSplitRatio] = useState<number>(() =>
    readStoredNum(
      STORAGE_DRAWER_SPLIT,
      RIGHT_DRAWER_LAYOUT.defaultSplitRatio,
      RIGHT_DRAWER_LAYOUT.minSplitRatio,
      RIGHT_DRAWER_LAYOUT.maxSplitRatio,
    ),
  )
  const splitBodyRef = useRef<HTMLDivElement>(null)

  const resolvedWidgets = useMemo<readonly RightDrawerWidgetDef[]>(
    () =>
      drawerWidgets && drawerWidgets.length > 0
        ? drawerWidgets
        : [
            {id: 'watchlist', label: '自选', render: ctx => ctx.defaultWatchlist},
            {id: 'overview', label: '概览', render: ctx => ctx.defaultOverview},
          ],
    [drawerWidgets],
  )
  const validWidgetIds = useMemo(() => resolvedWidgets.map(w => w.id), [resolvedWidgets])
  const widgetMap = useMemo(() => new Map(resolvedWidgets.map(w => [w.id, w])), [resolvedWidgets])

  const defaultTopId = validWidgetIds.includes(defaultTopWidgetId)
    ? defaultTopWidgetId
    : (validWidgetIds[0] ?? 'watchlist')
  const defaultBotId = validWidgetIds.includes(defaultBottomWidgetId)
    ? defaultBottomWidgetId
    : (validWidgetIds[1] ?? null)

  const [slots, setSlots] = useState<DualSlotState>(() =>
    readStoredDualSlots(validWidgetIds, defaultTopId, defaultBotId),
  )
  const [pickerMenu, setPickerMenu] = useState<{slot: 'top' | 'bottom'; anchor: HTMLButtonElement} | null>(null)

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_DRAWER_W, String(Math.round(drawerWidth))) } catch {}
  }, [drawerWidth])
  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_DRAWER_SPLIT, splitRatio.toFixed(3)) } catch {}
  }, [splitRatio])
  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_DRAWER_TABS, JSON.stringify(slots)) } catch {}
  }, [slots])

  const openSlotPicker = (slot: 'top' | 'bottom', triggerEl: HTMLButtonElement) => {
    setPickerMenu(prev => prev?.slot === slot ? null : {slot, anchor: triggerEl})
  }

  const toggleTabInSlot = (slot: 'top' | 'bottom', widgetId: string) => {
    if (slot === 'top') setTopCollapsed(false)
    else setBottomCollapsed(false)
    setSlots(prev => {
      const target = slot === 'top' ? prev.top : prev.bottom
      if (!target) return prev
      const exists = target.tabs.includes(widgetId)
      if (exists) {
        if (target.tabs.length <= 1) return prev
        const nextTabs = target.tabs.filter(id => id !== widgetId)
        const nextActive = target.active === widgetId ? nextTabs[0]! : target.active
        const nextSlot: SlotTabState = {tabs: nextTabs, active: nextActive}
        return slot === 'top' ? {...prev, top: nextSlot} : {...prev, bottom: nextSlot}
      }
      const nextSlot: SlotTabState = {tabs: [...target.tabs, widgetId], active: widgetId}
      return slot === 'top' ? {...prev, top: nextSlot} : {...prev, bottom: nextSlot}
    })
  }

  const resetDefaultSlots = () => {
    setTopCollapsed(false)
    setBottomCollapsed(false)
    setSlots(buildDefaultDualSlots(validWidgetIds, defaultTopId, defaultBotId))
    setPickerMenu(null)
  }

  // 对象管理状态
  const [objSubTab, setObjSubTab] = useState<'objects' | 'combos'>('objects')
  const [objQuery, setObjQuery] = useState('')
  const [onlyCurrentKlt, setOnlyCurrentKlt] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const [comboName, setComboName] = useState('')

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = items.filter(it => {
      if (filterMode === 'starred' && !starredCodes.has(it.code.toLowerCase())) return false
      if (!q) return true
      return it.name.toLowerCase().includes(q) || it.code.toLowerCase().includes(q)
    })
    if (!sortBy) return base
    const dirMul = sortBy.dir === 'desc' ? -1 : 1
    return [...base].sort((a, b) => {
      const av = sortBy.key === 'price' ? a.price : a.pct
      const bv = sortBy.key === 'price' ? b.price : b.pct
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      return (av - bv) * dirMul
    })
  }, [items, query, filterMode, starredCodes, sortBy])

  const toggleSort = (key: 'price' | 'pct') => {
    setSortBy(prev => {
      if (!prev || prev.key !== key) return {key, dir: 'desc'}
      if (prev.dir === 'desc') return {key, dir: 'asc'}
      return null
    })
  }

  const filteredDrawings = useMemo(() => {
    const q = objQuery.trim().toLowerCase()
    return allSymbolDrawings.filter(d => {
      if (onlyCurrentKlt && !isDrawingVisibleInPeriod(d, activeKlt)) return false
      if (!q) return true
      return (
        d.label.toLowerCase().includes(q) ||
        KIND_BADGE[d.kind].toLowerCase().includes(q) ||
        (d.kind === 'text' && d.text.toLowerCase().includes(q))
      )
    })
  }, [allSymbolDrawings, objQuery, onlyCurrentKlt, activeKlt])

  const symbolCombos = useMemo(
    () => drawingCombos.filter(c => c.code.toLowerCase() === activeCode.toLowerCase()),
    [drawingCombos, activeCode],
  )

  const railButtons: Array<{id: DrawerTab; label: string; icon: typeof List; badge?: number}> = [
    {id: 'watchlist', label: '自选与行情详情', icon: List, badge: items.length},
    {id: 'objects', label: '图上对象与绘图组合', icon: Layers, badge: allSymbolDrawings.length || undefined},
  ]

  const commitRename = (id: string) => {
    const clean = editingText.trim()
    if (clean) onRenameDrawing(id, clean)
    setEditingId(null)
    setEditingText('')
  }

  return (
    <div className="relative flex h-full min-h-0 flex-none">
      {/* 可折叠抽屉本体（宽屏占位 + 左缘可拖宽，窄屏悬浮不挤压主图） */}
      {openTab && (
        <aside
          aria-label={openTab === 'watchlist' ? '自选与标的详情' : '图上对象与绘图组合'}
          style={{width: drawerWidth}}
          className="relative flex h-full min-h-0 max-w-[82vw] flex-none flex-col border-l border-line bg-panel max-lg:absolute max-lg:inset-y-0 max-lg:right-[38px] max-lg:z-30 max-lg:shadow-float"
        >
          {/* 左侧边缘水平拖拽调宽手柄（双击复位默认宽度） */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整右侧栏宽度"
            title="拖动调整右侧栏宽度（双击复位）"
            onDoubleClick={() => setDrawerWidth(RIGHT_DRAWER_LAYOUT.defaultWidth)}
            onPointerDown={e => {
              if (e.button !== 0) return
              e.preventDefault()
              const startX = e.clientX
              const startW = drawerWidth
              const target = e.currentTarget
              target.setPointerCapture(e.pointerId)
              const onMove = (ev: PointerEvent) => {
                const nextW = Math.max(
                  RIGHT_DRAWER_LAYOUT.minWidth,
                  Math.min(RIGHT_DRAWER_LAYOUT.maxWidth, startW + (startX - ev.clientX)),
                )
                setDrawerWidth(nextW)
              }
              const onUp = () => {
                if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId)
                window.removeEventListener('pointermove', onMove)
                window.removeEventListener('pointerup', onUp)
                window.removeEventListener('pointercancel', onUp)
              }
              window.addEventListener('pointermove', onMove)
              window.addEventListener('pointerup', onUp)
              window.addEventListener('pointercancel', onUp)
            }}
            className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize bg-transparent transition-colors hover:bg-accent/25 active:bg-accent/40"
          />

          <div className="flex h-[36px] flex-none items-center justify-between gap-1 border-b border-line-soft px-2.5">
            <span className="truncate text-[12px] font-medium text-fg">
              {openTab === 'watchlist' && '自选与个股组件'}
              {openTab === 'objects' && `绘图管理 (${allSymbolDrawings.length})`}
            </span>
            <div className="flex flex-none items-center gap-0.5">
              {openTab === 'watchlist' && slots.bottom != null && (
                <button
                  type="button"
                  onClick={() => {
                    setPickerMenu(null)
                    setSlots(prev => (prev.bottom ? {top: prev.bottom, bottom: prev.top} : prev))
                    setTopCollapsed(bottomCollapsed)
                    setBottomCollapsed(topCollapsed)
                  }}
                  className="ib h-6 w-6"
                  title="上下分栏互换（例如：上分时 / 下自选）"
                  aria-label="上下分栏互换"
                >
                  <ArrowUpDown size={12} />
                </button>
              )}
              {openTab === 'watchlist' && slots.bottom == null && (
                <button
                  type="button"
                  onClick={() => {
                    const unused = validWidgetIds.filter(id => !slots.top.tabs.includes(id))
                    const nextTabs =
                      unused.length > 0
                        ? unused
                        : [defaultBotId && validWidgetIds.includes(defaultBotId) ? defaultBotId : (validWidgetIds[0] ?? 'overview')]
                    setBottomCollapsed(false)
                    setSlots(prev => ({...prev, bottom: {tabs: nextTabs, active: nextTabs[0]!}}))
                  }}
                  className="inline-flex h-6 items-center gap-0.5 rounded px-1.5 text-[10.5px] text-accent hover:bg-hover"
                  title="添加下方分栏"
                >
                  <Plus size={11} />
                  <span>加分栏</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onToggleTab(openTab)}
                className="ib h-6 w-6"
                aria-label="收起侧栏"
                title="收起侧栏"
              >
                <PanelRightClose size={13} />
              </button>
            </div>
          </div>

          {openTab === 'watchlist' && (() => {
            const defaultWatchlist = (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="flex flex-none flex-col gap-1.5 border-b border-line-soft p-2">
                  <div className="relative">
                    <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint" />
                    <input
                      type="text"
                      value={query}
                      onChange={e => setQuery(e.target.value)}
                      placeholder="搜索代码 / 名称"
                      aria-label="筛选自选标的"
                      className="field h-7 w-full pl-7 pr-2 text-[12px] placeholder:text-muted max-sm:text-[16px]"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setFilterMode('all')}
                        className={cn(
                          'rounded px-1.5 py-0.5 transition-colors',
                          filterMode === 'all' ? 'bg-row-on font-medium text-accent' : 'text-muted hover:bg-hover',
                        )}
                      >
                        全部 {items.length}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFilterMode('starred')}
                        className={cn(
                          'rounded px-1.5 py-0.5 transition-colors',
                          filterMode === 'starred' ? 'bg-row-on font-medium text-accent' : 'text-muted hover:bg-hover',
                        )}
                      >
                        自选 {starredCodes.size}
                      </button>
                    </div>
                    <span className="text-[10.5px] text-faint">单击切换标的</span>
                  </div>
                </div>

                <div className="grid flex-none grid-cols-[1fr_62px_62px] border-b border-line-soft bg-tile/60 px-2.5 py-1 text-[10.5px] text-faint">
                  <span>名称 / 代码</span>
                  <button
                    type="button"
                    onClick={() => toggleSort('price')}
                    className={cn(
                      'inline-flex items-center justify-end gap-0.5 hover:text-fg',
                      sortBy?.key === 'price' && 'font-medium text-accent',
                    )}
                  >
                    <span>最新</span>
                    {sortBy?.key === 'price' && (sortBy.dir === 'desc' ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSort('pct')}
                    className={cn(
                      'inline-flex items-center justify-end gap-0.5 hover:text-fg',
                      sortBy?.key === 'pct' && 'font-medium text-accent',
                    )}
                  >
                    <span>日涨幅</span>
                    {sortBy?.key === 'pct' && (sortBy.dir === 'desc' ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
                  </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto pb-1.5">
                  {filteredItems.map(item => {
                    const selected = item.code.toLowerCase() === activeCode.toLowerCase()
                    const starred = starredCodes.has(item.code.toLowerCase())
                    return (
                      <div
                        key={item.code}
                        role="button"
                        tabIndex={0}
                        onClick={e => {
                          if (e.detail >= 2) return
                          onSelectSymbol(item)
                        }}
                        onDoubleClick={e => {
                          if (e.target instanceof Element && e.target.closest('button')) return
                          e.stopPropagation()
                          onOpenStockContext(item)
                        }}
                        onContextMenu={e => {
                          e.preventDefault()
                          e.stopPropagation()
                          setRowMenu({x: e.clientX, y: e.clientY, item})
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onSelectSymbol(item)
                          }
                        }}
                        className={cn(
                          'grid cursor-pointer grid-cols-[1fr_62px_62px] items-center border-b border-row-line px-2.5 py-[5px] text-[11.5px] transition-colors',
                          selected ? 'bg-row-on shadow-[inset_0_1px_0_var(--sel-line),inset_0_-1px_0_var(--sel-line)]' : 'hover:bg-hover',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              onToggleStar(item.code)
                            }}
                            onDoubleClick={e => e.stopPropagation()}
                            aria-label={starred ? `取消自选 ${item.name}` : `加入自选 ${item.name}`}
                            className={cn(
                              'flex-none rounded p-0.5 transition-colors hover:bg-hover',
                              starred ? 'text-warn' : 'text-faint/50 hover:text-muted',
                            )}
                          >
                            <Star size={11} fill={starred ? 'currentColor' : 'none'} />
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 truncate font-medium text-fg">
                              <span className="truncate">{item.name}</span>
                              {selected && replayDay && (
                                <span className="flex-none rounded bg-tile px-1 py-px text-[10px] font-normal text-accent">回放</span>
                              )}
                            </div>
                            <div className="num text-[10px] text-faint">
                              {item.code.toUpperCase()}
                              {item.kind !== '个股' && ` · ${item.kind}`}
                            </div>
                          </div>
                        </div>
                        {(() => {
                          // 回放盲训时当前标的行同步显示回放切片收盘与涨幅，避免泄露出未来最新价
                          const displayPrice = selected && replayDay && quoteOverview.last ? quoteOverview.last.close : replayDay?null:item.price
                          const displayPct = selected && replayDay && quoteOverview.last ? quoteOverview.last.pct : replayDay?null:item.pct
                          return (
                            <>
                              <span className="num text-right text-fg">
                                {displayPrice == null ? '—' : fmtPrice(displayPrice, selected ? digits : 2)}
                              </span>
                              <span className={cn('num text-right font-medium', dirClass(displayPct))}>
                                {fmtPct(displayPct)}
                              </span>
                            </>
                          )
                        })()}
                      </div>
                    )
                  })}
                  {filteredItems.length === 0 && (
                    <p className="px-3 py-6 text-center text-[11.5px] text-faint">没有匹配的标的</p>
                  )}
                </div>
              </div>
            )

            const defaultOverview = (
              <QuoteDetailCard
                name={activeName}
                code={activeCode}
                digits={digits}
                replayDay={replayDay}
                overview={quoteOverview}
                collapsed={false}
                onToggleCollapsed={() => {}}
                fillHeight
                hideHeader
              />
            )

            const ctx = {defaultOverview, defaultWatchlist}
            const topWidget = widgetMap.get(slots.top.active) ?? resolvedWidgets[0]!
            const bottomSlot = slots.bottom
            const bottomWidget = bottomSlot ? (widgetMap.get(bottomSlot.active) ?? null) : null
            const hasBottom = bottomWidget != null
            const showSplitter = hasBottom && !topCollapsed && !bottomCollapsed

            return (
              <div ref={splitBodyRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {/* ── 上槽位：一排直点标签 + 「+」增减自定义组件 + 一键折叠 ── */}
                <section
                  aria-label={`上方槽位：${topWidget.label}`}
                  style={
                    topCollapsed
                      ? undefined
                      : !hasBottom || bottomCollapsed
                        ? {flex: '1 1 0%'}
                        : {flex: `0 0 ${(splitRatio * 100).toFixed(2)}%`}
                  }
                  className={cn(
                    'flex min-h-0 flex-col overflow-hidden',
                    topCollapsed && 'flex-none border-b border-line-soft',
                  )}
                >
                  <div className="flex h-7 w-full flex-none items-center justify-between gap-1 border-b border-line-soft bg-tile/45 px-1.5 text-[11px]">
                    <div className="flex min-w-0 flex-1 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setTopCollapsed(v => !v)}
                        className="ib h-5 w-5 flex-none"
                        title={topCollapsed ? '展开上区' : '折叠上区'}
                        aria-label={topCollapsed ? '展开上区' : '折叠上区'}
                      >
                        {topCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                      <div
                        role="tablist"
                        aria-label="上方槽位组件切换"
                        className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                      >
                        {slots.top.tabs.map(tabId => {
                          const w = widgetMap.get(tabId)
                          if (!w) return null
                          const active = tabId === topWidget.id
                          return (
                            <button
                              key={tabId}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => {
                                setTopCollapsed(false)
                                setSlots(prev => ({...prev, top: {...prev.top, active: tabId}}))
                              }}
                              className={cn(
                                'flex-none whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] transition-colors',
                                active ? 'bg-row-on font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg',
                              )}
                            >
                              {w.label}
                            </button>
                          )
                        })}
                        {resolvedWidgets.length > 1 && (
                          <button
                            type="button"
                            data-slot-picker-trigger="top"
                            onClick={e => openSlotPicker('top', e.currentTarget)}
                            className={cn(
                              'ib h-5 w-5 flex-none',
                              pickerMenu?.slot === 'top' ? 'bg-row-on text-accent' : 'text-faint hover:text-fg',
                            )}
                            title="增减上方分栏的标签"
                            aria-label="增减上方分栏的标签"
                            aria-expanded={pickerMenu?.slot === 'top'}
                          >
                            <Plus size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTopCollapsed(v => !v)}
                      className="flex-none rounded px-1 py-px text-[10px] text-faint hover:bg-hover hover:text-fg"
                    >
                      {topCollapsed ? '展开' : '折叠'}
                    </button>
                  </div>

                  {!topCollapsed && (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                      {topWidget.render(ctx)}
                    </div>
                  )}
                </section>

                {/* ── 中间可拖拽上下分割条（上下均展开时生效；双击复位默认比例） ── */}
                {showSplitter && (
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="拖动调整上下分栏高度比例"
                    title="上下拖动调整比例（双击复位）"
                    onDoubleClick={() => setSplitRatio(RIGHT_DRAWER_LAYOUT.defaultSplitRatio)}
                    onPointerDown={e => {
                      if (e.button !== 0 || !splitBodyRef.current) return
                      e.preventDefault()
                      const bodyRect = splitBodyRef.current.getBoundingClientRect()
                      const target = e.currentTarget
                      target.setPointerCapture(e.pointerId)
                      const onMove = (ev: PointerEvent) => {
                        if (bodyRect.height <= 80) return
                        const ratio = (ev.clientY - bodyRect.top) / bodyRect.height
                        setSplitRatio(
                          Math.max(
                            RIGHT_DRAWER_LAYOUT.minSplitRatio,
                            Math.min(RIGHT_DRAWER_LAYOUT.maxSplitRatio, ratio),
                          ),
                        )
                      }
                      const onUp = () => {
                        if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId)
                        window.removeEventListener('pointermove', onMove)
                        window.removeEventListener('pointerup', onUp)
                        window.removeEventListener('pointercancel', onUp)
                      }
                      window.addEventListener('pointermove', onMove)
                      window.addEventListener('pointerup', onUp)
                      window.addEventListener('pointercancel', onUp)
                    }}
                    className="group relative flex h-2 flex-none cursor-row-resize items-center justify-center border-y border-line-soft bg-tile/60 transition-colors hover:bg-accent/15 active:bg-accent/25"
                  >
                    <span className="h-[2px] w-9 rounded-full bg-faint/35 transition-colors group-hover:bg-accent" />
                  </div>
                )}

                {/* ── 下槽位：一排直点标签 + 「+」增减自定义组件 + 折叠/关闭 ── */}
                {bottomSlot && bottomWidget && (
                  <section
                    aria-label={`下方槽位：${bottomWidget.label}`}
                    className={cn(
                      'flex flex-col overflow-hidden bg-panel',
                      bottomCollapsed ? 'flex-none border-t border-line-soft' : 'min-h-0 flex-1',
                    )}
                  >
                    <div className="flex h-7 w-full flex-none items-center justify-between gap-1 border-b border-line-soft bg-tile/45 px-1.5 text-[11px]">
                      <div className="flex min-w-0 flex-1 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setBottomCollapsed(v => !v)}
                          className="ib h-5 w-5 flex-none"
                          title={bottomCollapsed ? '展开下区' : '折叠下区'}
                          aria-label={bottomCollapsed ? '展开下区' : '折叠下区'}
                        >
                          {bottomCollapsed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>
                        <div
                          role="tablist"
                          aria-label="下方槽位组件切换"
                          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                        >
                          {bottomSlot.tabs.map(tabId => {
                            const w = widgetMap.get(tabId)
                            if (!w) return null
                            const active = tabId === bottomWidget.id
                            return (
                              <button
                                key={tabId}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => {
                                  setBottomCollapsed(false)
                                  setSlots(prev =>
                                    prev.bottom ? {...prev, bottom: {...prev.bottom, active: tabId}} : prev,
                                  )
                                }}
                                className={cn(
                                  'flex-none whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] transition-colors',
                                  active
                                    ? 'bg-row-on font-medium text-accent'
                                    : 'text-muted hover:bg-hover hover:text-fg',
                                )}
                              >
                                {w.label}
                              </button>
                            )
                          })}
                          {resolvedWidgets.length > 1 && (
                            <button
                              type="button"
                              data-slot-picker-trigger="bottom"
                              onClick={e => openSlotPicker('bottom', e.currentTarget)}
                              className={cn(
                                'ib h-5 w-5 flex-none',
                                pickerMenu?.slot === 'bottom' ? 'bg-row-on text-accent' : 'text-faint hover:text-fg',
                              )}
                              title="增减下方分栏的标签"
                              aria-label="增减下方分栏的标签"
                              aria-expanded={pickerMenu?.slot === 'bottom'}
                            >
                              <Plus size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-none items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setBottomCollapsed(v => !v)}
                          className="rounded px-1 py-px text-[10px] text-faint hover:bg-hover hover:text-fg"
                        >
                          {bottomCollapsed ? '展开' : '折叠'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (pickerMenu?.slot === 'bottom') setPickerMenu(null)
                            setSlots(prev => ({...prev, bottom: null}))
                          }}
                          className="ib h-5 w-5 text-faint hover:text-[var(--red)]"
                          title="关闭下分栏（单区满高显示）"
                          aria-label="关闭下分栏"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    </div>

                    {!bottomCollapsed && (
                      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                        {bottomWidget.render(ctx)}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )
          })()}

          {openTab === 'objects' && (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* 对象 / 绘图组合 二级切换 */}
              <div className="flex flex-none items-center justify-between gap-1.5 border-b border-line-soft px-2 py-1.5">
                <div className="inline-flex flex-1 rounded-[6px] border border-field-line bg-tile/60 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setObjSubTab('objects')}
                    className={cn(
                      'flex-1 rounded-[4px] py-0.5 transition-colors',
                      objSubTab === 'objects' ? 'bg-panel font-medium text-fg shadow-seg' : 'text-muted hover:text-fg',
                    )}
                  >
                    对象 ({allSymbolDrawings.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setObjSubTab('combos')}
                    className={cn(
                      'flex-1 rounded-[4px] py-0.5 transition-colors',
                      objSubTab === 'combos' ? 'bg-panel font-medium text-fg shadow-seg' : 'text-muted hover:text-fg',
                    )}
                  >
                    绘图组合 ({symbolCombos.length})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onClearDrawings}
                  disabled={allSymbolDrawings.length === 0}
                  className="ib h-7 w-7 border border-field-line text-muted hover:text-[var(--red)] disabled:opacity-40"
                  title="清空当前标的未锁定绘图"
                  aria-label="清空当前标的绘图"
                >
                  <Trash2 size={12} />
                </button>
              </div>

              {objSubTab === 'objects' ? (
                <>
                  <div className="flex flex-none flex-col gap-1.5 border-b border-line-soft p-2">
                    <div className="relative">
                      <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint" />
                      <input
                        type="text"
                        value={objQuery}
                        onChange={e => setObjQuery(e.target.value)}
                        placeholder="搜索名称或工具…"
                        aria-label="搜索图上对象"
                        className="field h-7 w-full pl-7 pr-2 text-[11.5px] placeholder:text-muted max-sm:text-[16px]"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => setOnlyCurrentKlt(v => !v)}
                        className={cn(
                          'rounded px-1.5 py-0.5 transition-colors',
                          onlyCurrentKlt ? 'bg-row-on font-medium text-accent' : 'text-muted hover:bg-hover',
                        )}
                      >
                        {onlyCurrentKlt ? '仅看当前周期可见' : '显示本标的全部周期'}
                      </button>
                      <span className="text-faint">点击行弹出快捷条</span>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    {filteredDrawings.length === 0 ? (
                      <div className="rounded-[8px] border border-dashed border-line bg-tile/50 p-3 text-[11.5px] leading-relaxed text-muted">
                        {allSymbolDrawings.length === 0
                          ? '当前标的下还没有手工画线。'
                          : '当前筛选下没有匹配的绘图。'}
                        <div className="mt-1.5 text-[11px] text-faint">
                          可在左侧竖栏选「水平线 / 射线 / 趋势线 / 平行通道 / 矩形 / 斐波那契 / 测距 / 文字」落笔，也支持按快捷键 Alt+H / Alt+T / Alt+F / Alt+X。
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {filteredDrawings.map(d => {
                          const refPrice = drawingRefPrice(d)
                          const dist = distancePctFromClose(refPrice, latestClose)
                          const inCurPeriod = isDrawingVisibleInPeriod(d, activeKlt)
                          const selected = selectedDrawingId === d.id
                          const isEditing = editingId === d.id
                          const curVis: DrawingVisibility = d.visibility ?? (d.source === 'structure' ? 'current' : 'all')
                          const nextVis = VIS_CYCLE[(VIS_CYCLE.indexOf(curVis) + 1) % VIS_CYCLE.length]!

                          return (
                            <div
                              key={d.id}
                              onClick={() => onSelectDrawing(selected ? null : d.id)}
                              className={cn(
                                'cursor-pointer rounded-[8px] border p-2 text-[11px] transition-colors',
                                selected
                                  ? 'border-accent/50 bg-row-on/70'
                                  : 'border-line-soft bg-tile/55 hover:border-line',
                                (!d.visible || !inCurPeriod) && 'opacity-55',
                              )}
                            >
                              <div className="flex items-start justify-between gap-1">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="flex-none whitespace-nowrap rounded bg-panel px-1.5 py-px text-[10px] font-medium text-muted ring-1 ring-line-soft">
                                      {KIND_BADGE[d.kind]}
                                    </span>
                                    {isEditing ? (
                                      <input
                                        autoFocus
                                        type="text"
                                        value={editingText}
                                        onClick={e => e.stopPropagation()}
                                        onChange={e => setEditingText(e.target.value)}
                                        onBlur={() => commitRename(d.id)}
                                        onKeyDown={e => {
                                          if (e.key === 'Enter') commitRename(d.id)
                                          if (e.key === 'Escape') { setEditingId(null); setEditingText('') }
                                        }}
                                        aria-label="重命名绘图"
                                        className="field h-5 min-w-0 flex-1 px-1 text-[11px]"
                                      />
                                    ) : (
                                      <span className="truncate font-medium text-fg">{d.label}</span>
                                    )}
                                  </div>

                                  <div className="num mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-faint">
                                    <span>价 {refPrice.toFixed(digits)}</span>
                                    {dist != null && (
                                      <span className={dirClass(dist)}>
                                        {dist >= 0 ? '+' : ''}{dist.toFixed(2)}%
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={e => {
                                        e.stopPropagation()
                                        onChangeDrawingVisibility(d.id, nextVis)
                                      }}
                                      title="点击切换该绘图的跨周期可见性"
                                      className="rounded border border-line-soft bg-panel px-1 py-px text-[10px] text-muted hover:border-accent/40 hover:text-accent"
                                    >
                                      {visibilityLabel(curVis)}
                                    </button>
                                  </div>
                                </div>

                                <div
                                  className="flex flex-none items-center gap-0.5"
                                  onClick={e => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditing) {
                                        commitRename(d.id)
                                      } else {
                                        setEditingId(d.id)
                                        setEditingText(d.label)
                                      }
                                    }}
                                    className="ib h-5 w-5"
                                    title="重命名"
                                    aria-label="重命名对象"
                                  >
                                    {isEditing ? <Check size={11} /> : <Pencil size={11} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onCloneDrawing(d.id)}
                                    className="ib h-5 w-5"
                                    title="克隆"
                                    aria-label="克隆对象"
                                  >
                                    <Copy size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onToggleDrawingVisible(d.id)}
                                    className="ib h-5 w-5"
                                    title={d.visible ? '隐藏' : '显示'}
                                    aria-label={d.visible ? '隐藏对象' : '显示对象'}
                                  >
                                    {d.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onToggleDrawingLocked(d.id)}
                                    className="ib h-5 w-5"
                                    title={d.locked ? '解锁' : '锁定'}
                                    aria-label={d.locked ? '解锁对象' : '锁定对象'}
                                  >
                                    {d.locked ? <Lock size={10} /> : <Unlock size={10} />}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={d.locked}
                                    onClick={() => onDeleteDrawing(d.id)}
                                    className="ib h-5 w-5 hover:text-[var(--red)] disabled:opacity-35"
                                    title={d.locked ? '已锁定，先解锁再删' : '移除'}
                                    aria-label="移除对象"
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col p-2.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={comboName}
                      onChange={e => setComboName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && comboName.trim()) {
                          onSaveDrawingCombo(comboName.trim())
                          setComboName('')
                        }
                      }}
                      placeholder="保存当前画线为方案…"
                      aria-label="绘图组合名称"
                      className="field h-7 min-w-0 flex-1 px-2 text-[11.5px] placeholder:text-muted"
                    />
                    <button
                      type="button"
                      disabled={!comboName.trim() || allSymbolDrawings.length === 0}
                      onClick={() => {
                        if (!comboName.trim()) return
                        onSaveDrawingCombo(comboName.trim())
                        setComboName('')
                      }}
                      className="btn btn-pri inline-flex h-7 flex-none items-center gap-1 px-2 text-[11px] disabled:opacity-40"
                    >
                      <BookmarkPlus size={11} />
                      <span>保存</span>
                    </button>
                  </div>

                  <div className="mt-2.5 min-h-0 flex-1 space-y-1.5 overflow-y-auto">
                    {symbolCombos.length === 0 ? (
                      <div className="rounded-[8px] border border-dashed border-line bg-tile/45 p-3 text-[11px] leading-relaxed text-faint">
                        还没有已保存的绘图方案。画好关键支撑/压力/通道后，可存成命名组合，随时「追加」或「替换」回图面。
                      </div>
                    ) : (
                      symbolCombos.map(c => (
                        <div
                          key={c.id}
                          className="rounded-[8px] border border-line-soft bg-tile/55 p-2 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate font-medium text-fg">{c.name}</span>
                            <span className="num flex-none text-[10px] text-faint">{c.drawings.length} 条</span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onApplyDrawingCombo(c, 'append')}
                                className="rounded border border-field-line bg-panel px-1.5 py-0.5 text-[10.5px] text-fg hover:bg-hover"
                              >
                                追加
                              </button>
                              <button
                                type="button"
                                onClick={() => onApplyDrawingCombo(c, 'replace')}
                                className="rounded border border-field-line bg-panel px-1.5 py-0.5 text-[10.5px] text-fg hover:bg-hover"
                              >
                                替换
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => onDeleteDrawingCombo(c.id)}
                              aria-label={`删除绘图组合 ${c.name}`}
                              className="ib h-5 w-5 text-muted hover:text-[var(--red)]"
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {/* 右侧 38px 细功能轨（始终可见） */}
      <div
        role="toolbar"
        aria-label="超级图表右侧功能轨"
        className="flex h-full w-[38px] flex-none flex-col items-center justify-between border-l border-line bg-tile/40 py-2"
      >
        <div className="flex flex-col items-center gap-1">
          {railButtons.map(btn => {
            const Icon = btn.icon
            const active = openTab === btn.id
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => onToggleTab(btn.id)}
                title={btn.label}
                aria-label={btn.label}
                aria-pressed={active}
                className={cn(
                  'relative flex h-8 w-8 items-center justify-center rounded-[7px] transition-[background-color,color,transform] duration-150 active:scale-[0.96]',
                  active ? 'bg-row-on text-accent' : 'text-muted hover:bg-hover hover:text-fg',
                )}
              >
                <Icon size={15} />
                {btn.badge != null && btn.badge > 0 && (
                  <span className="num absolute right-0.5 top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-btn px-0.5 text-[9px] font-semibold text-btn-fg">
                    {btn.badge > 99 ? '99' : btn.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={onOpenTableView}
          title="表格视图与 CSV 导出"
          aria-label="打开表格视图"
          className="flex h-8 w-8 items-center justify-center rounded-[7px] text-muted transition-[background-color,color,transform] duration-150 hover:bg-hover hover:text-fg active:scale-[0.96]"
        >
          <Table2 size={15} />
        </button>
      </div>

      {/* 自选行右键菜单：演示「双击进上下文、右键跳超级图表」统一规范 */}
      {rowMenu && (
        <FloatingSurface
          open
          onClose={() => setRowMenu(null)}
          anchorPoint={{x: rowMenu.x, y: rowMenu.y}}
          offsetPx={2}
          role="menu"
          ariaLabel={`${rowMenu.item.name} 快捷操作`}
          className="w-[188px] rounded-ctl border border-line bg-float p-1 text-[12px] shadow-float anim-float"
        >
            <div className="truncate px-2 pb-1 pt-0.5 text-[11px] text-faint">
              {rowMenu.item.name} · {rowMenu.item.code}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const it = rowMenu.item
                setRowMenu(null)
                onSelectSymbol(it)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>在超级图表中打开</span>
              <span className="text-[10px] text-faint">当前页</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const it = rowMenu.item
                setRowMenu(null)
                onOpenStockContext(it)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>打开个股上下文</span>
              <span className="text-[10px] text-faint">双击</span>
            </button>
            <div className="my-1 h-px bg-inner" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const code = rowMenu.item.code
                setRowMenu(null)
                onToggleStar(code)
              }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              {starredCodes.has(rowMenu.item.code.toLowerCase()) ? '移出自选' : '加入自选'}
            </button>
        </FloatingSurface>
      )}

      {/* 分栏标签自定义弹层：勾选/取消任意个股组件，至少保留 1 个 */}
      {pickerMenu &&
        (() => {
          const targetSlot = pickerMenu.slot === 'top' ? slots.top : slots.bottom
          if (!targetSlot) return null
          return (
            <FloatingSurface
              open
              onClose={() => setPickerMenu(null)}
              anchorEl={pickerMenu.anchor}
              placement="bottom-end"
              offsetPx={4}
              maxHeight={300}
              role="menu"
              ariaLabel={pickerMenu.slot === 'top' ? '自定义上方分栏标签' : '自定义下方分栏标签'}
              className="w-[164px] overflow-y-auto rounded-ctl border border-line bg-float p-1 text-[11.5px] shadow-float anim-float"
            >
              <div className="px-2 pb-1 pt-0.5 text-[10.5px] text-faint">
                {pickerMenu.slot === 'top' ? '上方分栏标签' : '下方分栏标签'}
              </div>
              {resolvedWidgets.map(w => {
                const checked = targetSlot.tabs.includes(w.id)
                const isLast = checked && targetSlot.tabs.length <= 1
                return (
                  <button
                    key={w.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={checked}
                    disabled={isLast}
                    title={isLast ? '至少保留 1 个标签' : undefined}
                    onClick={() => toggleTabInSlot(pickerMenu.slot, w.id)}
                    className={cn(
                      'flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left transition-colors',
                      isLast
                        ? 'cursor-not-allowed text-muted opacity-70'
                        : 'text-fg hover:bg-hover',
                    )}
                  >
                    <span className="truncate">{w.label}</span>
                    <span
                      className={cn(
                        'inline-flex h-4 w-4 flex-none items-center justify-center rounded border transition-colors',
                        checked
                          ? 'border-accent bg-accent/15 text-accent'
                          : 'border-field-line bg-transparent text-transparent',
                      )}
                    >
                      <Check size={10} />
                    </span>
                  </button>
                )
              })}
              <div className="my-1 h-px bg-inner" />
              <button
                type="button"
                role="menuitem"
                onClick={resetDefaultSlots}
                className="flex h-6 w-full items-center justify-center rounded-[6px] px-2 text-[10.5px] text-muted hover:bg-hover hover:text-fg"
              >
                恢复默认组合
              </button>
            </FloatingSurface>
          )
        })()}
    </div>
  )
}
