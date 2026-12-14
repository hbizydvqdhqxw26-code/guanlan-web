import {blindRun, chartSelection, openChart, setBlind} from '../superchart/open'
import {useScene} from '../../core/projection'
import {MarketAlerts} from '../../core/FeedNotice'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import {
  Bell,
  Bookmark,
  CandlestickChart,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Dice5,
  Eye,
  EyeOff,
  FastForward,
  GitCommitHorizontal,
  GitCompareArrows,
  Globe,
  Grid2x2,
  GripVertical,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  Palette,
  Plus,
  Redo2,
  RotateCcw,
  Rows2,
  Scissors,
  Search,
  Settings,
  Sliders,
  Square,
  Star,
  Table2,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react'
import type {SymbolRef} from '../../core/appState'
import {backend} from '../../core/backend'
import {execute} from '../../core/commands'
import type {CustomIndicatorSpecWire, EvalCustomIndicatorResultWire} from '../../core/screenerWire'
import {useStore} from '../../core/store'
import {cleanSymbolName} from '../../core/symbolName'
import {showToast} from '../../core/toast'
import {FeedGate, PanelStatusBar} from '../../canvas/PanelStates'
import {cn} from '../../lib/cn'
import {asOfText, dirClass, fmtMoney, fmtPct, fmtPrice, localStamp, priceDigits} from '../../lib/format'
import {PopoverPanel} from '../../ui/HoverCard'
import {Segmented} from '../../ui/Segmented'
import {SelectMenu} from '../../ui/SelectMenu'
import {FloatingSurface} from '../../ui/FloatingSurface'
import {ToolbarButton} from '../../ui/Toolbar'
import {
  MINUTE_PERIODS,
  isMinutePeriod,
  periodTitle,
  sourceLabel,
  supportsLivePeriod,
  type Period,
} from '../dayk/period'
import {RangeStatsDialog} from '../dayk/RangeStatsDialog'
import {
  displayAdjustLabel,
  useKlineTemplate,
  type KlineTemplateBar,
  type RequestedAdjust,
} from '../klineTemplate/projection'
import {
  ChartSettingsModal,
  DEFAULT_CHART_SETTINGS,
  type ChartShowroomSettings,
} from './ChartSettingsModal'
import {
  COMPARE_COLORS,
  CompareStrip,
  QUICK_BENCHMARKS,
  useResolvedCompareSeries,
  type CompareTarget,
} from './CompareStrip'
import {DRAWING_TOOL_META, DrawingLeftRail} from './DrawingLeftRail'
import {DrawingOverlay} from './DrawingOverlay'
import {buildViewportTransform, xToIndex, yToPrice} from './drawingGeometry'
import {
  PRO_STUDY_BY_ID,
  applyProPreset,
  moveProPane,
  removeProOverlay,
  removeProPane,
  resetProStudyParams,
  sanitizeProStudyState,
  setProOverlayVisible,
  setProPaneVisible,
  toggleProOverlaySeries,
  toggleProPaneSeries,
  toggleProStudy,
  updateProStudyParam,
  type CandleStyle,
  type PriceScaleModeId,
  type ProChartStudyState,
  type ProStudyId,
} from './extendedIndicators'
import {SuperchartCanvas, type ChartCoordApi} from './SuperchartCanvas'
import {
  DRAWING_COLOR_SWATCHES,
  EMPTY_DRAWING_HISTORY,
  applyMagnetSnap,
  barKeyOf,
  commitDrawings,
  isDrawingAfterDay,
  isDrawingVisibleInPeriod,
  nextDrawingId,
  redoDrawings,
  undoDrawings,
  visibilityLabel,
  type DrawingAnchor,
  type DrawingDash,
  type DrawingHistory,
  type DrawingLineWidth,
  type DrawingObject,
  type DrawingStyle,
  type DrawingToolId,
  type DrawingVisibility,
  type TrendExtendMode,
} from './drawings'
import type {LiveSearchItem} from './liveMarketApi'
import {searchSuperchartSymbols} from './marketSearch'
import {IndicatorModal} from './IndicatorModal'
import {CustomIndicatorDialog} from './CustomIndicatorDialog'
import {
  backendCustomSpecToEditor,
  editorCustomSpecToBackend,
  ensureIndicatorRegistry,
  indicatorRegistryStore,
  persistCustomIndicator,
  removeCustomIndicator,
} from './customIndicatorStore'
import {
  BUILTIN_COMBOS,
  DEFAULT_FAVORITE_STUDIES,
  MULTI_CHART_LINK_PRESETS,
  applyStudyVisibilityForPeriod,
  detectMultiChartLinkPreset,
  periodBucketOf,
  type ChartLayoutMode,
  type IndicatorCombo,
  type StudyId,
  type StudyVisibilityMap,
} from './indicatorsConfig'
import {RANGE_PRESETS, rangePresetToZoom, type RangePresetId} from './rangePresets'
import {
  INITIAL_REPLAY,
  MIN_REPLAY_BARS,
  cancelReplayPicking,
  enterRandomReplay,
  enterReplay,
  enterReplayAtDate,
  exitReplay,
  replayIntervalMs,
  seekReplay,
  setReplaySpeed,
  startReplayPicking,
  stepReplay,
  toggleReplayPlay,
  type ReplayState,
} from './replay'
import {ReplayBar} from './ReplayBar'
import {RightDrawer, type DrawerTab, type DrawingCombo, type RightDrawerWidgetDef, type WatchItem} from './RightDrawer'
import {SecondaryChartPane} from './SecondaryChartPane'
import {projectQuoteOverview} from './structureEngine'
import {TableViewModal} from './TableViewModal'

const BASE_PERIODS: readonly {value: Period; label: string}[] = [
  {value: '101', label: '日'},
  {value: '102', label: '周'},
  {value: '103', label: '月'},
]

const ADJUST_OPTIONS: readonly {value: RequestedAdjust; label: string; hint: string}[] = [
  {value: 'qfq', label: '前复权', hint: '以当前价向前复权（推荐看趋势与技术指标）'},
  {value: 'hfq', label: '后复权', hint: '原价乘当日复权因子'},
  {value: 'none', label: '不复权', hint: '原始成交价（除权日保留缺口）'},
]

const CANDLE_STYLE_OPTIONS: readonly {value: CandleStyle; label: string; shortLabel: string; hint: string}[] = [
  {value: 'candle', label: '标准蜡烛', shortLabel: '蜡烛', hint: '标准实心 K 线，随主题涨跌配色切换'},
  {value: 'hollow', label: '空心阳线', shortLabel: '空心', hint: '阳线空心、阴线实心，高密视角更通透'},
  {value: 'line', label: '收盘折线', shortLabel: '折线', hint: '仅保留收盘价趋势曲线与渐变面积'},
  {value: 'heikin', label: '平均 K (HA)', shortLabel: '平均K', hint: 'Heikin Ashi 过滤噪音，更平滑识别波段趋势'},
]

const STORAGE_COMBOS_KEY = 'guanlan.showroom.indicatorCombos.v2'
const STORAGE_FAV_STUDIES_KEY = 'guanlan.showroom.favoriteStudies.v2'
const STORAGE_DRAWING_COMBOS_KEY = 'guanlan.showroom.drawingCombos.v1'
const STORAGE_DRAWINGS_KEY = 'guanlan.showroom.drawings.v1'

const VIS_CYCLE: readonly DrawingVisibility[] = ['all', 'current', 'gte']

export interface SuperchartShowroomViewProps {
  screenSignal?:import('../superchart/open').ChartSignal
  symbol: SymbolRef
  universe: readonly WatchItem[]
  themeKey: string
  liveMarket?: boolean
  /** 嵌入桌面画布 PanelFrame 时去掉外层双边框与阴影 */
  embedded?: boolean
  /** 由桌面宿主 MaximizeHost 接管全屏放大态 */
  maximized?: boolean
  onToggleFullscreen?: () => void
  /** 受控真实自选集合与切换回调（省略时退回样板本地自选） */
  starredCodes?: ReadonlySet<string>
  onToggleStar?: (code: string) => void
  /** 上报当前标/复权/周期给宿主 panel.snapshot() 供 AI 侧栏读取 */
  onContextStateChange?: (ctx: {code: string; adjust: RequestedAdjust; klt: Period}) => void
  /** 右栏上下双槽位可选组件目录（用户可自由上下搭配/互换/删减） */
  drawerWidgets?: readonly RightDrawerWidgetDef[]
  defaultTopWidgetId?: string
  defaultBottomWidgetId?: string
  onChangeSymbol: (item: WatchItem) => void
  onAddToUniverse?: (item: WatchItem) => void
  onOpenStockContext?: (item: WatchItem) => void
  /** 从选股器/历史研究跳转时自动挂载使用到的指标并标注触发日 */
  jumpRequest?: {seq: number; studies?: string[]; triggerDate?: string} | null
}

interface ChartContextMenu {
  x: number
  y: number
  day: string | null
  barKey: string | null
  price: number | null
}

interface TextDraft {
  x: number
  y: number
  anchor: DrawingAnchor
  value: string
  editId?: string
}

function readStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const EMPTY_RAW_BARS: never[] = []
const EMPTY_CUSTOM_RESULTS: EvalCustomIndicatorResultWire[] = []

export function SuperchartShowroomView({
  symbol,
  universe,
  themeKey,
  liveMarket = false,
  embedded = false,
  maximized = false,
  onToggleFullscreen,
  starredCodes: controlledStarredCodes,
  onToggleStar: controlledOnToggleStar,
  onContextStateChange,
  drawerWidgets,
  defaultTopWidgetId,
  defaultBottomWidgetId,
  onChangeSymbol,
  onAddToUniverse,
  onOpenStockContext,
  jumpRequest = null,
  screenSignal,
}: SuperchartShowroomViewProps) {
  const {point:searchPoint, blind}=useScene()
  const run=useStore(blindRun,s=>s)
  const customIndicators = useStore(indicatorRegistryStore, s => s.customIndicators)
  const customSpecsById = useMemo(
    () => new Map(customIndicators.map(c => [c.id, c])),
    [customIndicators],
  )
  const [activeCustomIds, setActiveCustomIds] = useState<string[]>(() =>
    readStoredJson<string[]>('guanlan.superchart.customIds.v1', []),
  )
  const [customDialog, setCustomDialog] = useState<{open: boolean; editing: CustomIndicatorSpecWire | null}>({
    open: false,
    editing: null,
  })
  const editingCustomSpec = useMemo(
    () => (customDialog.editing ? backendCustomSpecToEditor(customDialog.editing) : undefined),
    [customDialog.editing],
  )
  const [activeTriggerDate, setActiveTriggerDate] = useState<string | null>(null)
  const lastJumpSeqRef = useRef<number>(0)

  useEffect(() => {
    void ensureIndicatorRegistry().catch(e=>showToast(String(e)))
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem('guanlan.superchart.customIds.v1', JSON.stringify(activeCustomIds))
    } catch {}
  }, [activeCustomIds])
  const prefs=useMemo(()=>readStoredJson<Partial<{klt:Period,reqAdjust:RequestedAdjust,studies:ProChartStudyState,layoutMode:ChartLayoutMode,candleStyle:CandleStyle,settings:ChartShowroomSettings,paneSymbols:[string,string,string]}>>('guanlan.chart.prefs',{}),[])
  const [klt, setKlt] = useState<Period>(screenSignal?'101':prefs.klt??'101')
  const [reqAdjust, setReqAdjust] = useState<RequestedAdjust>(screenSignal?'qfq':prefs.reqAdjust??'qfq')
  const [candleStyle, setCandleStyle] = useState<CandleStyle>(prefs.candleStyle??'candle')
  const [priceScaleMode, setPriceScaleMode] = useState<PriceScaleModeId>('normal')
  const [autoScale, setAutoScale] = useState(true)
  const [autoScaleNonce, setAutoScaleNonce] = useState(0)
  const [coordApi, setCoordApi] = useState<ChartCoordApi | null>(null)
  const [studies, setStudies] = useState<ProChartStudyState>(() => prefs.studies?sanitizeProStudyState(prefs.studies):applyProPreset('classic'))
  const [studyVisibility, setStudyVisibility] = useState<StudyVisibilityMap>(()=>readStoredJson('guanlan.chart.visibility',{}))
  useEffect(()=>{try{localStorage.setItem('guanlan.chart.visibility',JSON.stringify(studyVisibility))}catch{}},[studyVisibility])
  const [favoriteStudies, setFavoriteStudies] = useState<ReadonlySet<StudyId>>(() => {
    const saved = readStoredJson<StudyId[] | null>(STORAGE_FAV_STUDIES_KEY, null)
    const filtered = saved?.filter(id => id in PRO_STUDY_BY_ID)
    return new Set(filtered && filtered.length > 0 ? filtered : DEFAULT_FAVORITE_STUDIES)
  })
  const [customCombos, setCustomCombos] = useState<IndicatorCombo[]>(() =>
    readStoredJson<IndicatorCombo[]>(STORAGE_COMBOS_KEY, []).map(c => ({
      ...c,
      studies: sanitizeProStudyState(c.studies),
    })),
  )
  const [indicatorModal, setIndicatorModal] = useState<'indicators' | 'combos' | 'custom' | null>(null)
  const [indicatorFocusId, setIndicatorFocusId] = useState<ProStudyId | null>(null)

  const [layoutMode, setLayoutMode] = useState<ChartLayoutMode>(prefs.layoutMode??'single')
  const [maximizedPane, setMaximizedPane] = useState<null | 'main' | 0 | 1 | 2>(null)
  const [settings, setSettings] = useState<ChartShowroomSettings>(prefs.settings??DEFAULT_CHART_SETTINGS)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [compareTargets, setCompareTargets] = useState<CompareTarget[]>([])

  // 多图副窗格独立标的（仅当 syncMultiSymbol=false 时生效）
  const [paneSymbols, setPaneSymbols] = useState<[string, string, string]>(() => {
    if(prefs.paneSymbols)return prefs.paneSymbols
    const codes = universe.map(u => u.code)
    return [codes[1] ?? codes[0] ?? 'sh000001', codes[2] ?? codes[0] ?? 'sh600519', codes[3] ?? codes[0] ?? 'sz001330']
  })
  const [cursorSyncDay, setCursorSyncDay] = useState<string | null>(null)

  // 绘图状态（9 大高频工具 + 星标收藏快捷栏 + 按单工具连续绘制钉 + 选中快捷条 + 绘图组合）
  const [tool, setTool] = useState<DrawingToolId>('cursor')
  const [favoriteTools, setFavoriteTools] = useState<ReadonlySet<DrawingToolId>>(() => new Set())
  const [favBarPos, setFavBarPos] = useState<{x: number; y: number}>({x: 12, y: 10})
  const [pinnedTools, setPinnedTools] = useState<ReadonlySet<DrawingToolId>>(() => new Set())
  const [hideDrawings, setHideDrawings] = useState(false)
  const [drawingHistory, setDrawingHistory] = useState<DrawingHistory>(() => {
    const saved = blind ? [] : readStoredJson<DrawingObject[]>(STORAGE_DRAWINGS_KEY, [])
    return {...EMPTY_DRAWING_HISTORY, present: Array.isArray(saved) ? saved : []}
  })
  const [defaultDrawingStyle, setDefaultDrawingStyle] = useState<DrawingStyle>({
    color: 'var(--accent)',
    width: 1.5,
    dash: 'solid',
  })
  const [drawingCombos, setDrawingCombos] = useState<DrawingCombo[]>(() =>
    readStoredJson<DrawingCombo[]>(STORAGE_DRAWING_COMBOS_KEY, []),
  )
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null)
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null)
  const [objMenu, setObjMenu] = useState<{x: number; y: number; drawing: DrawingObject} | null>(null)
  const [priceEditVal, setPriceEditVal] = useState<string>('')

  // 回放状态（点图选起点 / 随机起点 / 进度条 / 6 档倍速）
  const [picking, setPicking]=useState<ReplayState>(INITIAL_REPLAY)
  const replay=run?.state ?? picking
  const [pickHoverX, setPickHoverX] = useState<{x: number; day: string; idx: number} | null>(null)

  const [activeRange, setActiveRange] = useState<RangePresetId | null>(null)
  const [zoomRequest, setZoomRequest] = useState<{start: number; end: number; nonce: number} | null>(null)
  const [visibleRange, setVisibleRange] = useState<{start: number; end: number}>({start: 55, end: 100})

  const [drawerTab, setDrawerTab] = useState<DrawerTab | null>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches ? null : 'watchlist',
  )
  const [tableOpen, setTableOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [symbolQuery, setSymbolQuery] = useState('')
  const [liveSearchItems, setLiveSearchItems] = useState<LiveSearchItem[]>([])
  const [compareQuery, setCompareQuery] = useState('')
  const [compareSearchItems, setCompareSearchItems] = useState<LiveSearchItem[]>([])
  const [localStarredCodes, setLocalStarredCodes] = useState<ReadonlySet<string>>(
    () => new Set(['sz300750', 'sz001330', 'sh600519']),
  )
  const starredCodes = controlledStarredCodes ?? localStarredCodes
  const [brushMenu, setBrushMenu] = useState<{start: number; end: number; x: number; y: number} | null>(null)
  const [rangeDialog, setRangeDialog] = useState<{start: number; end: number} | null>(null)
  const [chartMenu, setChartMenu] = useState<ChartContextMenu | null>(null)
  const [hoverCard, setHoverCard] = useState<{
    left: number
    top: number
    bar: KlineTemplateBar
  } | null>(null)


  const rootRef = useRef<HTMLDivElement>(null)
  const plotWrapRef = useRef<HTMLDivElement>(null)
  const zoomNonceRef = useRef(0)
  const hoverRafRef = useRef<number | null>(null)
  const pendingMouseRef = useRef<{x: number; y: number} | null>(null)
  useEffect(() => () => {
    if (hoverRafRef.current != null) cancelAnimationFrame(hoverRafRef.current)
  }, [])


  // 持久化收藏指标 / 自定义组合 / 绘图组合 / 已落笔绘图
  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_COMBOS_KEY, JSON.stringify(customCombos)) } catch {}
  }, [customCombos])
  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_FAV_STUDIES_KEY, JSON.stringify([...favoriteStudies])) } catch {}
  }, [favoriteStudies])
  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_DRAWING_COMBOS_KEY, JSON.stringify(drawingCombos)) } catch {}
  }, [drawingCombos])
  useEffect(() => {
    if (blind) return
    try { window.localStorage.setItem(STORAGE_DRAWINGS_KEY, JSON.stringify(drawingHistory.present)) } catch {}
  }, [drawingHistory.present, blind])

  // 真实行情模式下的全市场搜索（顶部搜索 + 对比品种搜索，220ms 防抖）
  useEffect(() => {
    if (!liveMarket || !symbolQuery.trim()) {
      setLiveSearchItems([])
      return
    }
    let alive = true
    const id = window.setTimeout(() => {
      void searchSuperchartSymbols(symbolQuery,searchPoint).then(list => {
        if (alive) setLiveSearchItems(list)
      }).catch(() => {
        if (alive) setLiveSearchItems([])
      })
    }, 220)
    return () => { alive = false; window.clearTimeout(id) }
  }, [liveMarket, symbolQuery, searchPoint.date, searchPoint.until])

  useEffect(() => {
    if (!liveMarket || !compareQuery.trim()) {
      setCompareSearchItems([])
      return
    }
    let alive = true
    const id = window.setTimeout(() => {
      void searchSuperchartSymbols(compareQuery,searchPoint).then(list => {
        if (alive) setCompareSearchItems(list)
      }).catch(() => {
        if (alive) setCompareSearchItems([])
      })
    }, 220)
    return () => { alive = false; window.clearTimeout(id) }
  }, [liveMarket, compareQuery, searchPoint.date, searchPoint.until])

  // 同步当前标的/复权/周期给宿主用于 AI 快照读取
  useEffect(() => {
    onContextStateChange?.({code: symbol.code, adjust: reqAdjust, klt})
  }, [onContextStateChange, symbol.code, reqAdjust, klt])

  // 切标的或周期时清理临时状态
  useEffect(() => {
    setPicking(INITIAL_REPLAY)
    setActiveRange(null)
    setTextDraft(null)
    setBrushMenu(null)
    setChartMenu(null)
    setPickHoverX(null)
    setHoverCard(null)
  }, [symbol.code, klt])

  // 切标的时自动移出与主标的重名的对比项
  useEffect(() => {
    setCompareTargets(prev => prev.filter(t => t.code.toLowerCase() !== symbol.code.toLowerCase()))
  }, [symbol.code])

  useEffect(()=>{if(screenSignal)return;try{localStorage.setItem('guanlan.chart.prefs',JSON.stringify({klt,reqAdjust,studies,layoutMode,candleStyle,settings,paneSymbols}))}catch{}},[klt,reqAdjust,studies,layoutMode,candleStyle,settings,paneSymbols])
  const activeIds=activeCustomIds.filter(id=>customSpecsById.has(id))
  const feed = useKlineTemplate(symbol, klt, reqAdjust,studies,activeIds,activeIds.map(id=>customSpecsById.get(id)?.updatedAt).join(','),blind?undefined:screenSignal)
  const d = feed.data
  const bars = d?.bars ?? EMPTY_RAW_BARS
  const std = d?.std ?? EMPTY_RAW_BARS
  const rows = d?.rows ?? EMPTY_RAW_BARS

  // The replay cursor controls the server cutoff for every pane. Keep only
  // timestamps for navigation, never slice adjusted prices from a later day.
  const axis=useMemo(()=>run?.axis ?? bars.map(b=>{
    if (b.time) return barKeyOf(b)
    return b.day.replaceAll('-','')===searchPoint.date && (searchPoint.until || d?.live)
      ? b.day+' '+d?.cutoff : b.day
  }),[run?.axis,bars,searchPoint.date,searchPoint.until,d?.live,d?.cutoff])
  const setReplay=useCallback((update: ReplayState | ((prev: ReplayState)=>ReplayState))=>{
    const previous=blindRun.get()?.state ?? picking
    const next=typeof update==='function' ? update(previous) : update
    if (next.active && !chartSelection.get()) {
      const item = {code: symbol.code, name: symbol.name || symbol.code}
      openChart(item, [item], '盲训', searchPoint.date, searchPoint.until)
    }
    if (next.active || previous.active) setBlind(next,axis)
    else setPicking(next)
  },[axis,picking,symbol,searchPoint.date,searchPoint.until])
  useEffect(()=>{
    if (!d || !replay.active || !replay.playing) return
    const id=window.setTimeout(()=>setReplay(prev=>stepReplay(prev,1,axis.length)),replayIntervalMs(replay.speed))
    return ()=>window.clearTimeout(id)
  },[d,replay,setReplay,axis.length])
  useEffect(()=>{
    setHoverCard(null)
    setRangeDialog(null)
    setChartMenu(null)
    setLiveSearchItems([])
    setCompareSearchItems([])
  },[searchPoint.date,searchPoint.until])

  const displayName = cleanSymbolName(symbol.name, symbol.code)
  const titleLabel = displayName ?? symbol.code.toUpperCase()
  const digits = priceDigits(symbol.code)
  const minuteActive = isMinutePeriod(klt)
  const isSector = symbol.type === 'sector' || /^bk\d+$/i.test(symbol.code)
  const isIndex = feed.index
  const periodSupported = supportsLivePeriod(symbol.code, klt)
  const adjLabel = d
    ? displayAdjustLabel(d.adjust)
    : displayAdjustLabel(minuteActive || isSector || isIndex ? 'none' : reqAdjust)
  const mountedCount = studies.overlays.length + studies.panes.length + activeCustomIds.length
  const activeCustomSet = useMemo(() => new Set(activeCustomIds), [activeCustomIds])

  // 消费来自选股器/历史研究的跳转挂载请求（自动启用用到的内置与自定义指标并标出触发日）
  useEffect(() => {
    if (!jumpRequest || jumpRequest.seq === lastJumpSeqRef.current) return
    lastJumpSeqRef.current = jumpRequest.seq
    if (jumpRequest.triggerDate) {
      setActiveTriggerDate(jumpRequest.triggerDate)
    }
    const reqStudies = jumpRequest.studies ?? []
    if (reqStudies.length === 0) return
    const builtinToEnable: ProStudyId[] = []
    const customToEnable: string[] = []
    for (const raw of reqStudies) {
      if (raw.startsWith('custom:')) {
        const cid = raw.slice('custom:'.length).trim().toLowerCase()
        if (cid) customToEnable.push(cid)
      } else if (raw in PRO_STUDY_BY_ID) {
        builtinToEnable.push(raw as ProStudyId)
      }
    }
    if (builtinToEnable.length > 0) {
      setStudies(prev => {
        let next = prev
        for (const sid of builtinToEnable) {
          const exists =
            next.overlays.some(o => o.id === sid) || next.panes.some(p => p.id === sid)
          if (!exists) {
            next = toggleProStudy(next, sid)
          } else {
            const spec = PRO_STUDY_BY_ID[sid]
            next =
              spec.kind === 'overlay'
                ? setProOverlayVisible(next, sid as typeof next.overlays[number]['id'], true)
                : setProPaneVisible(next, sid as typeof next.panes[number]['id'], true)
          }
        }
        return next
      })
    }
    if (customToEnable.length > 0) {
      setActiveCustomIds(prev => {
        const next = [...prev]
        for (const cid of customToEnable) {
          if (!next.includes(cid)) next.push(cid)
        }
        return next
      })
    }
  }, [jumpRequest])

  const visibleCustomResults = useMemo(() => (d?.custom??EMPTY_CUSTOM_RESULTS).map(r=>({...r,series:r.series.map(line=>({...line,values:line.values.slice(0,bars.length),colors:line.colors?.slice(0,bars.length)}))})),[d,bars.length])
  // 切回单图时还原临时最大化状态
  useEffect(() => {
    if (layoutMode === 'single') setMaximizedPane(null)
  }, [layoutMode])

  const latestBar = bars.length > 0 ? bars[bars.length - 1]! : null
  const replayDay = run ? run.axis[run.state.cursorIdx!] ?? null : null
  const resolvedCompareSeries = useResolvedCompareSeries(compareTargets, klt, reqAdjust, replayDay)

  const effectiveStudies = useMemo(
    () => applyStudyVisibilityForPeriod(studies, studyVisibility, klt),
    [studies, studyVisibility, klt],
  )

  const lastIndicatorRow = rows[bars.length - 1]
  const quoteOverview = useMemo(() => projectQuoteOverview(latestBar, klt, lastIndicatorRow), [latestBar, klt, lastIndicatorRow])

  // 当前标的全部绘图（大小写无关匹配，按回放截止点过滤防未来）
  const symbolCodeLow = symbol.code.toLowerCase()
  const allSymbolDrawings = useMemo(() => {
    return drawingHistory.present.filter(item => {
      if (item.code.toLowerCase() !== symbolCodeLow) return false
      const edge=replayDay??d?.through
      if (!edge || isDrawingAfterDay(item, edge)) return false
      return true
    })
  }, [drawingHistory.present, symbolCodeLow, replayDay,d?.through])

  const allLocked = useMemo(
    () => allSymbolDrawings.length > 0 && allSymbolDrawings.every(item => item.locked),
    [allSymbolDrawings],
  )

  // 当前周期可见绘图
  const visiblePeriodDrawings = useMemo(
    () => allSymbolDrawings.filter(item => isDrawingVisibleInPeriod(item, klt)),
    [allSymbolDrawings, klt],
  )

  const selectedDrawing = useMemo(
    () => allSymbolDrawings.find(item => item.id === selectedDrawingId) ?? null,
    [allSymbolDrawings, selectedDrawingId],
  )

  const requestZoom = useCallback((start: number, end: number) => {
    zoomNonceRef.current += 1
    setZoomRequest({start, end, nonce: zoomNonceRef.current})
  }, [])

  const zoomToTail = useCallback((count: number, windowSize = 90) => {
    if (count <= 0) return
    const windowBars = Math.min(count, windowSize)
    const denom = Math.max(1, count - 1)
    const start = Math.max(0, ((count - windowBars) / denom) * 100)
    requestZoom(start, 100)
  }, [requestZoom])

  // 回放开关时把视口对齐到截断末段 ~90 根
  const prevReplayActiveRef = useRef(false)
  useEffect(() => {
    const toggled = prevReplayActiveRef.current !== replay.active
    prevReplayActiveRef.current = replay.active
    if (!toggled || bars.length === 0) return
    zoomToTail(bars.length)
  }, [replay.active, bars.length, zoomToTail])

  const applyRangePreset = useCallback((preset: RangePresetId) => {
    const z = rangePresetToZoom(bars, preset)
    setActiveRange(preset)
    if (z) requestZoom(z.start, z.end)
  }, [bars, requestZoom])

  const resetView = useCallback(() => {
    applyRangePreset('6m')
  }, [applyRangePreset])

  const handleOpenStockContext = useCallback((item: WatchItem) => {
    if (onOpenStockContext) {
      onOpenStockContext(item)
      return
    }
    void execute('stock.openContext', {
      code: item.code,
      name: item.name,
      ...(item.sector ? {bk: item.sector.bk, sector: item.sector.name} : {}),
    })
  }, [onOpenStockContext])

  const handleToggleStar = useCallback((code: string) => {
    if (controlledOnToggleStar) {
      controlledOnToggleStar(code)
      return
    }
    const lower = code.toLowerCase()
    setLocalStarredCodes(prev => {
      const next = new Set(prev)
      if (next.has(lower)) {
        next.delete(lower)
        showToast(`已移出自选 ${code.toUpperCase()}`)
      } else {
        next.add(lower)
        showToast(`已加入自选 ${code.toUpperCase()}`)
      }
      return next
    })
  }, [controlledOnToggleStar])

  const mutateDrawings = useCallback((fn: (list: DrawingObject[]) => DrawingObject[]) => {
    setDrawingHistory(prev => commitDrawings(prev, fn(prev.present)))
  }, [])

  const shouldStayInTool = useCallback((t: DrawingToolId) => {
    return settings.stayInDrawingMode || pinnedTools.has(t)
  }, [settings.stayInDrawingMode, pinnedTools])

  const handleToggleLockAll = useCallback(() => {
    if (allSymbolDrawings.length === 0) return
    const nextLock = !allLocked
    const targetIds = new Set(allSymbolDrawings.map(it => it.id))
    mutateDrawings(list =>
      list.map(it => (targetIds.has(it.id) ? {...it, locked: nextLock} : it)),
    )
    showToast(nextLock ? '已锁定当前标的的全部绘图' : '已解锁当前标的的全部绘图')
  }, [allLocked, allSymbolDrawings, mutateDrawings])

  const handleClearDrawings = useCallback(() => {
    const removable = allSymbolDrawings.filter(item => !item.locked)
    if (removable.length === 0) {
      if (allSymbolDrawings.length > 0) showToast('当前绘图已锁定，请先解锁再清空')
      return
    }
    const removableIds = new Set(removable.map(it => it.id))
    mutateDrawings(list => list.filter(item => !removableIds.has(item.id)))
    setSelectedDrawingId(null)
    showToast(`已移除 ${removable.length} 条绘图（可 Ctrl+Z 撤销）`)
  }, [allSymbolDrawings, mutateDrawings])

  const handleCloneDrawing = useCallback((id: string) => {
    const src = allSymbolDrawings.find(d => d.id === id)
    if (!src) return
    const shift = Number(Math.max(0.05, (latestBar?.close ?? 10) * 0.012).toFixed(digits))
    const clonedId = nextDrawingId(src.kind)
    let cloned: DrawingObject
    if (src.kind === 'level' || src.kind === 'alert') {
      cloned = {...src, id: clonedId, locked: false, price: Number((src.price + shift).toFixed(digits)), label: `${src.label} (副本)`, at: localStamp()}
    } else if (src.kind === 'hray') {
      cloned = {...src, id: clonedId, locked: false, from: {...src.from, price: Number((src.from.price + shift).toFixed(digits))}, label: `${src.label} (副本)`, at: localStamp()}
    } else if (src.kind === 'position') {
      cloned = {
        ...src,
        id: clonedId,
        locked: false,
        entry: {...src.entry, price: Number((src.entry.price + shift).toFixed(digits))},
        targetPrice: Number((src.targetPrice + shift).toFixed(digits)),
        stopPrice: Number((src.stopPrice + shift).toFixed(digits)),
        label: `${src.label} (副本)`,
        at: localStamp(),
      }
    } else if (src.kind === 'text') {
      cloned = {...src, id: clonedId, locked: false, anchor: {...src.anchor, price: Number((src.anchor.price + shift).toFixed(digits))}, label: `${src.label} (副本)`, at: localStamp()}
    } else {
      cloned = {
        ...src,
        id: clonedId,
        locked: false,
        from: {...src.from, price: Number((src.from.price + shift).toFixed(digits))},
        to: {...src.to, price: Number((src.to.price + shift).toFixed(digits))},
        label: `${src.label} (副本)`,
        at: localStamp(),
      }
    }
    mutateDrawings(list => [...list, cloned])
    setSelectedDrawingId(clonedId)
    showToast('已克隆绘图对象')
  }, [allSymbolDrawings, latestBar?.close, digits, mutateDrawings])

  const locatePointer = useCallback((
    clientX: number,
    clientY: number,
    forceStrongMagnet = false,
  ): {bar: typeof bars[number]; idx: number; price: number; localX: number; localY: number} | null => {
    const wrap = plotWrapRef.current
    if (!wrap || bars.length === 0) return null
    const hostRect = wrap.getBoundingClientRect()
    const localX = clientX - hostRect.left
    const localY = clientY - hostRect.top

    const nativeRect = coordApi?.paneRect() ?? null
    if (coordApi && nativeRect) {
      const relX = Math.max(0, Math.min(nativeRect.width, localX - nativeRect.left))
      const relY = Math.max(0, Math.min(nativeRect.height, localY - nativeRect.top))
      const rawIdx = coordApi.xToIndex(relX)
      const rawPrice = coordApi.yToPrice(relY)
      if (rawIdx != null && rawPrice != null && Number.isFinite(rawPrice)) {
        const barIdx = Math.max(0, Math.min(bars.length - 1, Math.round(rawIdx)))
        const bar = bars[barIdx]!
        const topP = coordApi.yToPrice(0)
        const botP = coordApi.yToPrice(nativeRect.height)
        const span = topP != null && botP != null && Math.abs(topP - botP) > 1e-6
          ? Math.abs(topP - botP)
          : Math.max(1, bar.high - bar.low) * 8
        const activeMagnet = forceStrongMagnet ? 'strong' : settings.magnetMode
        const snapped = applyMagnetSnap(bar, rawPrice, activeMagnet, span)
        return {bar, idx: barIdx, price: Number(snapped.toFixed(digits)), localX, localY}
      }
    }

    const plotRect = {left: 0, top: 44, width: Math.max(80, hostRect.width - 70), height: Math.max(80, hostRect.height - 80)}

    const vp = buildViewportTransform(plotRect, bars, std, effectiveStudies, visibleRange)
    if (!vp) return null

    const relX = Math.max(0, Math.min(vp.rect.width, localX - vp.rect.left))
    const relY = Math.max(0, Math.min(vp.rect.height, localY - vp.rect.top))
    const barIdx = xToIndex(relX, vp, bars.length)
    const bar = bars[barIdx]!
    const rawPrice = yToPrice(relY, vp)
    const activeMagnet = forceStrongMagnet ? 'strong' : settings.magnetMode
    const snapped = applyMagnetSnap(bar, rawPrice, activeMagnet, vp.priceHigh - vp.priceLow)
    return {bar, idx: barIdx, price: Number(snapped.toFixed(digits)), localX, localY}
  }, [coordApi, bars, std, effectiveStudies, visibleRange, settings.magnetMode, digits])

  const handleCommitNewDrawing = useCallback((obj: DrawingObject) => {
    mutateDrawings(list => [...list, obj])
    setSelectedDrawingId(obj.id)
    setHideDrawings(false)
    const toolId: DrawingToolId =
      obj.kind === 'position'
        ? obj.side === 'long'
          ? 'longPos'
          : 'shortPos'
        : (obj.kind as DrawingToolId)
    if (!shouldStayInTool(toolId)) setTool('cursor')
    showToast(obj.label)
  }, [mutateDrawings, shouldStayInTool])

  const handleUpdateDrawing = useCallback((updated: DrawingObject) => {
    mutateDrawings(list => list.map(it => (it.id === updated.id ? updated : it)))
  }, [mutateDrawings])

  const commitTextDraft = useCallback(() => {
    if (!textDraft) return
    const text = textDraft.value.trim()
    if (!text) {
      setTextDraft(null)
      return
    }
    if (textDraft.editId) {
      mutateDrawings(list =>
        list.map(it => (it.id === textDraft.editId && it.kind === 'text' ? {...it, text, label: text} : it)),
      )
      setTextDraft(null)
      return
    }
    const id = nextDrawingId('txt')
    const obj: DrawingObject = {
      id,
      kind: 'text',
      source: 'user',
      label: text,
      anchor: textDraft.anchor,
      text,
      visible: true,
      locked: false,
      visibility: settings.defaultDrawingVisibility,
      code: symbol.code,
      klt,
      at: localStamp(),
    }
    mutateDrawings(list => [...list, obj])
    setSelectedDrawingId(id)
    setHideDrawings(false)
    setTextDraft(null)
    if (!shouldStayInTool('text')) setTool('cursor')
    showToast(`已添加文字标注「${text}」`)
  }, [textDraft, settings.defaultDrawingVisibility, symbol.code, klt, mutateDrawings, shouldStayInTool])

  // 点图选择回放起点
  const handleReplayPickMove = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const hit = locatePointer(e.clientX, e.clientY)
    if (!hit) return
    setPickHoverX({x: hit.localX, day: hit.bar.day, idx: hit.idx})
  }, [locatePointer])

  const handleReplayPickClick = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const hit = locatePointer(e.clientX, e.clientY)
    if (!hit) return
    const next = enterReplayAtDate(axis,barKeyOf(hit.bar),replay.speed)
    if (axis[next.cursorIdx ?? 0]!.slice(0,10) > hit.bar.day) {
      showToast('该日早于可回放范围，请先加载更早历史')
      return
    }
    setReplay(next)
    setPickHoverX(null)
    zoomToTail((next.cursorIdx ?? 0) + 1)
    showToast(`回放已裁剪到 ${hit.bar.day}`)
  }, [locatePointer, axis, setReplay, replay.speed, zoomToTail])

  // 选中水平线/射线/提醒线时同步精准价位输入框
  useEffect(() => {
    if (!selectedDrawing) { setPriceEditVal(''); return }
    if (selectedDrawing.kind === 'level' || selectedDrawing.kind === 'alert') {
      setPriceEditVal(selectedDrawing.price.toFixed(digits))
    } else if (selectedDrawing.kind === 'hray') {
      setPriceEditVal(selectedDrawing.from.price.toFixed(digits))
    } else {
      setPriceEditVal('')
    }
  }, [selectedDrawing, digits])

  // 键盘快捷键：Alt+H/T/F/X/R、Ctrl+Z/Y、Esc、Delete、↑/↓ 切股、回放态 ←/→ 步进与 Space 播停
  // 捕获阶段处理 Esc 与绘图 Ctrl+Z/Y，避免误触发桌面工作台全局撤销或提前退出 MaximizeHost
  const anyModalOpen = indicatorModal != null || customDialog.open || tableOpen || settingsOpen || rangeDialog != null
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (anyModalOpen) return
      const target = e.target as HTMLElement | null
      const inInput = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      if (inInput) return
      const activeEl = document.activeElement
      const inside = rootRef.current?.contains(activeEl) || (!onToggleFullscreen && activeEl === document.body)
      if (!inside) return

      if (e.key === 'Escape') {
        if (textDraft) { e.stopPropagation(); setTextDraft(null); return }
        if (replay.picking) { e.stopPropagation(); setReplay(cancelReplayPicking); setPickHoverX(null); return }
        if (tool !== 'cursor') { e.stopPropagation(); setTool('cursor'); return }
        if (selectedDrawingId) { e.stopPropagation(); setSelectedDrawingId(null); return }
        if (!onToggleFullscreen && fullscreen) { e.stopPropagation(); setFullscreen(false); return }
        return
      }
      if (replay.active && axis.length > 1) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          setReplay(prev => stepReplay(prev, -1, axis.length))
          return
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          setReplay(prev => stepReplay(prev, 1, axis.length))
          return
        }
        if (e.key === ' ') {
          e.preventDefault()
          setReplay(prev => toggleReplayPlay(prev, axis.length))
          return
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawing && !selectedDrawing.locked) {
        e.preventDefault()
        e.stopPropagation()
        mutateDrawings(list => list.filter(it => it.id !== selectedDrawing.id))
        setSelectedDrawingId(null)
        showToast('已删除选中绘图（可 Ctrl+Z 撤销）')
        return
      }
      if (e.altKey) {
        const lower = e.key.toLowerCase()
        if (lower === 'r') { e.preventDefault(); resetView(); return }
        if (lower === 'h') { e.preventDefault(); setTool('level'); return }
        if (lower === 't') { e.preventDefault(); setTool('trend'); return }
        if (lower === 'f') { e.preventDefault(); setTool('fib'); return }
        if (lower === 'x') { e.preventDefault(); setTool('text'); return }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          if (drawingHistory.future.length > 0) {
            e.preventDefault()
            e.stopPropagation()
            setDrawingHistory(redoDrawings)
          }
        } else if (drawingHistory.past.length > 0) {
          e.preventDefault()
          e.stopPropagation()
          setDrawingHistory(undoDrawings)
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && drawingHistory.future.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        setDrawingHistory(redoDrawings)
        return
      }
      // 嵌入多面板画布时仅当焦点明确在本超级图表内才响应 ↑/↓ 切股，避免抢占其它表格方向键
      const canStepSymbol = inside
      if (canStepSymbol && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey && universe.length > 1) {
        const idx = universe.findIndex(u => u.code.toLowerCase() === symbol.code.toLowerCase())
        if (idx < 0) return
        const nextIdx = e.key === 'ArrowDown' ? idx + 1 : idx - 1
        if (nextIdx < 0) { showToast('已到列表第一只'); return }
        if (nextIdx >= universe.length) { showToast('已到列表最后一只'); return }
        e.preventDefault()
        onChangeSymbol(universe[nextIdx]!)
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [
    anyModalOpen,
    embedded,
    onToggleFullscreen,
    textDraft,
    replay.picking,
    replay.active,
    axis.length, setReplay,
    tool,
    selectedDrawingId,
    selectedDrawing,
    mutateDrawings,
    fullscreen,
    resetView,
    drawingHistory.past.length,
    drawingHistory.future.length,
    universe,
    symbol.code,
    onChangeSymbol,
  ])

  const currentWatch = useMemo(
    () => universe.find(u => u.code.toLowerCase() === symbol.code.toLowerCase()) ?? null,
    [universe, symbol.code],
  )
  const isStarred = starredCodes.has(symbol.code.toLowerCase())

  const filteredUniverse = useMemo(() => {
    const q = symbolQuery.trim().toLowerCase()
    if (!q) return universe
    return universe.filter(u => u.name.toLowerCase().includes(q) || u.code.toLowerCase().includes(q))
  }, [universe, symbolQuery])

  const resolvePaneSymbol = useCallback((slotIdx: 0 | 1 | 2): SymbolRef => {
    if (settings.syncMultiSymbol || universe.length === 0) return symbol
    const code = paneSymbols[slotIdx]
    const found = universe.find(u => u.code.toLowerCase() === code.toLowerCase()) ?? universe[(slotIdx + 1) % universe.length]
    return found ? {code: found.code, name: found.name, type: 'stock'} : symbol
  }, [settings.syncMultiSymbol, symbol, paneSymbols, universe])

  const syncConfig = useMemo(() => ({
    syncSymbol: settings.syncMultiSymbol,
    syncPeriod: settings.syncMultiPeriod,
    syncCrosshair: settings.syncMultiCrosshair,
  }), [settings.syncMultiSymbol, settings.syncMultiPeriod, settings.syncMultiCrosshair])

  const activeLinkPreset = useMemo(() => detectMultiChartLinkPreset(syncConfig), [syncConfig])

  const handleAddCompare = useCallback((item: WatchItem) => {
    if (item.code.toLowerCase() === symbol.code.toLowerCase()) return
    setCompareTargets(prev => {
      if (prev.some(t => t.code.toLowerCase() === item.code.toLowerCase())) {
        return prev.filter(t => t.code.toLowerCase() !== item.code.toLowerCase())
      }
      if (prev.length >= 3) {
        showToast('最多同时叠加 3 只对比品种')
        return prev
      }
      const used = new Set(prev.map(t => t.color))
      const color = COMPARE_COLORS.find(c => !used.has(c)) ?? COMPARE_COLORS[prev.length % COMPARE_COLORS.length]!
      return [...prev, {code: item.code, name: item.name, color}]
    })
  }, [symbol.code])

  const handleSaveIndicatorCombo = useCallback((name: string) => {
    const oLabels = studies.overlays.map(o => o.id).join('+') || '裸K'
    const pLabels = studies.panes.map(p => p.id).join('+') || '无副图'
    const combo: IndicatorCombo = {
      id: `cmb_${Date.now().toString(36)}`,
      name,
      desc: `主图 ${oLabels} · 副图 ${pLabels}`,
      studies: JSON.parse(JSON.stringify(studies)) as ProChartStudyState,
    }
    setCustomCombos(prev => [combo, ...prev.slice(0, 19)])
    showToast(`已保存指标组合「${name}」`)
  }, [studies])

  const handleSaveDrawingCombo = useCallback((name: string) => {
    if (allSymbolDrawings.length === 0) return
    const combo: DrawingCombo = {
      id: `dcm_${Date.now().toString(36)}`,
      name,
      code: symbol.code,
      createdAt: localStamp(),
      drawings: JSON.parse(JSON.stringify(allSymbolDrawings)) as DrawingObject[],
    }
    setDrawingCombos(prev => [combo, ...prev.slice(0, 19)])
    showToast(`已保存绘图组合「${name}」（${allSymbolDrawings.length} 条）`)
  }, [allSymbolDrawings, symbol.code])

  const handleApplyDrawingCombo = useCallback((combo: DrawingCombo, mode: 'replace' | 'append') => {
    const stamped = combo.drawings.map(item => ({
      ...item,
      id: nextDrawingId(item.kind),
      code: symbol.code,
      at: localStamp(),
    }))
    const replaceableIds = new Set(allSymbolDrawings.filter(it => !it.locked).map(it => it.id))
    mutateDrawings(list => {
      if (mode === 'replace') {
        return [...list.filter(it => !replaceableIds.has(it.id)), ...stamped]
      }
      return [...list, ...stamped]
    })
    setHideDrawings(false)
    showToast(`${mode === 'replace' ? '已替换' : '已追加'}绘图组合「${combo.name}」`)
  }, [symbol.code, allSymbolDrawings, mutateDrawings])

  const stale = feed.quality === 'error' && !!d
  const drawingActive = tool !== 'cursor' && tool !== 'brush'

  const favoriteToolList = useMemo(
    () => (['level', 'hray', 'trend', 'channel', 'rect', 'fib', 'measure', 'longPos', 'shortPos', 'text'] as const).filter(id => favoriteTools.has(id)),
    [favoriteTools],
  )

  const drawingStepText = useMemo(() => {
    const magnetHint = settings.magnetMode === 'strong'
      ? '强磁吸'
      : settings.magnetMode === 'weak'
        ? '弱磁吸（按住 Ctrl 强吸）'
        : '自由落笔（按住 Ctrl 强吸）'
    if (tool === 'level') return `水平线：单击或按住拖动贴合价位 · ${magnetHint} · Esc 取消`
    if (tool === 'hray') return `水平射线：单击或按住拖动确定起点 · ${magnetHint} · Esc 取消`
    if (tool === 'longPos' || tool === 'shortPos') {
      return `${tool === 'longPos' ? '多头' : '空头'}盈亏尺：单击入场位即出止盈/止损框，可拖动手柄微调盈亏比 · Esc 取消`
    }
    if (tool === 'text') return '文字标注：点击主图确定批注位置 · Esc 取消'
    if (tool === 'channel') return `平行通道：按住拖动（或点两点）定基线，再拉宽通道 · ${magnetHint} · Esc 取消`
    const label = DRAWING_TOOL_META[tool].label
    return `${label}：按住拖动松手落笔，或单击两点 · ${magnetHint} · Esc 取消`
  }, [tool, settings.magnetMode])

  const isFull = onToggleFullscreen ? maximized : fullscreen
  const handleToggleFull = useCallback(() => {
    if (onToggleFullscreen) onToggleFullscreen()
    else setFullscreen(v => !v)
  }, [onToggleFullscreen])

  const shellContent = (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-superchart-showroom
      className={cn(
        'flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-panel text-fg outline-none',
        !onToggleFullscreen && fullscreen
          ? 'fixed inset-0 z-(--z-chart-hud) rounded-none border-0'
          : embedded
            ? 'rounded-none border-0'
            : 'rounded-panel border border-line shadow-panel',
      )}
    >
      {/* ── Zone 1: 纯净专业单行顶栏（40px，聚焦看图核心，无冗余 AI / 社区杂项） ── */}
      <header className="flex min-h-[40px] flex-none flex-wrap items-center justify-between gap-2 border-b border-line bg-panel px-2.5 py-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* 证券快速搜索触发器 */}
          <PopoverPanel
            ariaLabel="切换证券标的"
            align="start"
            width={276}
            trigger={({open, toggle, ref}) => (
              <button
                ref={ref}
                type="button"
                onClick={toggle}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2 text-[12px] transition-[background-color,border-color,transform] duration-150 active:scale-[0.98]',
                  open
                    ? 'border-accent bg-row-on text-fg'
                    : 'border-field-line bg-tile/70 text-fg hover:bg-hover',
                )}
                title="点击搜索或切换标的（支持 ↑/↓ 键连续切股）"
              >
                <Search size={12} className="text-faint" />
                {displayName && <span className="max-w-[92px] truncate font-semibold">{displayName}</span>}
                <span className={cn('num', displayName ? 'text-[11px] text-faint' : 'text-[12px] font-semibold text-fg')}>
                  {symbol.code.toUpperCase()}
                </span>
                {latestBar && (
                  <span className={cn('num hidden text-[11px] font-medium sm:inline', dirClass(latestBar.pct))}>
                    {fmtPrice(latestBar.close, digits)} {fmtPct(latestBar.pct)}
                  </span>
                )}
              </button>
            )}
          >
            {close => {
              const localCodes = new Set(filteredUniverse.map(u => u.code.toLowerCase()))
              const extraLive = liveSearchItems.filter(it => !localCodes.has(it.code.toLowerCase()))
              return (
                <div className="flex flex-col gap-2 text-[12px]">
                  <div className="relative">
                    <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint" />
                    <input
                      autoFocus
                      type="text"
                      value={symbolQuery}
                      onChange={e => setSymbolQuery(e.target.value)}
                      placeholder={liveMarket ? '搜当前行情代码 / 名称…' : '输入代码或名称…'}
                      aria-label="搜索证券"
                      className="field h-7 w-full pl-7 pr-2 text-[12px] placeholder:text-muted"
                    />
                  </div>
                  <div className="flex max-h-[280px] flex-col gap-0.5 overflow-y-auto">
                    {filteredUniverse.map(item => {
                      const active = item.code.toLowerCase() === symbol.code.toLowerCase()
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => {
                            onChangeSymbol(item)
                            setSymbolQuery('')
                            close()
                          }}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors',
                            active ? 'bg-row-on font-medium text-accent' : 'hover:bg-hover',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-fg">{item.name}</div>
                            <div className="num text-[10.5px] text-faint">{item.code.toUpperCase()} · {item.kind}</div>
                          </div>
                          <div className="num flex-none text-right">
                            <div className="text-[11.5px] text-fg">{item.price == null ? '—' : fmtPrice(item.price, 2)}</div>
                            <div className={cn('text-[10.5px]', dirClass(item.pct))}>{fmtPct(item.pct)}</div>
                          </div>
                        </button>
                      )
                    })}
                    {extraLive.length > 0 && (
                      <>
                        <div className="mt-1 border-t border-inner px-2 pt-1.5 text-[10px] font-medium text-faint">
                          观察日行情匹配结果
                        </div>
                        {extraLive.map(hit => {
                          const watchItem: WatchItem = {
                            code: hit.code,
                            name: hit.name,
                            kind: hit.kind,
                            price: null,
                            pct: null,
                          }
                          return (
                            <div
                              key={hit.code}
                              className="flex items-center justify-between gap-1 rounded-[6px] px-2 py-1 hover:bg-hover"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onAddToUniverse?.(watchItem)
                                  onChangeSymbol(watchItem)
                                  setSymbolQuery('')
                                  close()
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="truncate font-medium text-fg">{hit.name}</div>
                                <div className="num text-[10px] text-faint">
                                  {hit.code.toUpperCase()} · {hit.kind}
                                </div>
                              </button>
                              {onAddToUniverse && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onAddToUniverse(watchItem)
                                    handleToggleStar(hit.code)
                                  }}
                                  title="加入列表并星标自选"
                                  aria-label={`加入自选 ${hit.name}`}
                                  className="ib h-6 w-6 flex-none text-faint hover:text-accent"
                                >
                                  <Plus size={12} />
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </>
                    )}
                    {filteredUniverse.length === 0 && extraLive.length === 0 && (
                      <p className="py-4 text-center text-[11.5px] text-faint">没有匹配的证券</p>
                    )}
                  </div>
                </div>
              )
            }}
          </PopoverPanel>

          {/* 星标自选（R-WB-359） */}
          {!isSector && currentWatch?.kind !== '指数' && (
            <button
              type="button"
              onClick={() => handleToggleStar(symbol.code)}
              aria-label={isStarred ? '移出自选' : '加入自选'}
              aria-pressed={isStarred}
              title={isStarred ? '已在自选（点击移出）' : '加入自选'}
              className={cn('ib h-7 w-7', isStarred ? 'text-warn' : 'text-faint hover:text-fg')}
            >
              <Star size={14} fill={isStarred ? 'currentColor' : 'none'} />
            </button>
          )}

          {/* 叠加对比品种（大盘/同业归一化 % 对比） */}
          <PopoverPanel
            ariaLabel="叠加对比品种"
            align="start"
            width={236}
            trigger={({open, toggle, ref}) => (
              <ToolbarButton
                ref={ref}
                active={open || compareTargets.length > 0}
                variant={compareTargets.length > 0 ? 'subtle' : 'quiet'}
                onClick={toggle}
                title="叠加大盘指数或同业个股做归一化涨幅对比（最多 3 只）"
              >
                <GitCompareArrows size={12} />
                <span className="hidden md:inline">对比</span>
                {compareTargets.length > 0 && (
                  <span className="num rounded bg-panel/90 px-1 text-[10px] text-accent ring-1 ring-accent/25">
                    {compareTargets.length}
                  </span>
                )}
              </ToolbarButton>
            )}
          >
            {() => {
              const localList = universe.filter(u => {
                if (u.code.toLowerCase() === symbol.code.toLowerCase()) return false
                const q = compareQuery.trim().toLowerCase()
                if (!q) return true
                return u.name.toLowerCase().includes(q) || u.code.toLowerCase().includes(q)
              })
              const localSet = new Set(localList.map(u => u.code.toLowerCase()))
              const remoteList = compareSearchItems.filter(
                it => it.code.toLowerCase() !== symbol.code.toLowerCase() && !localSet.has(it.code.toLowerCase()),
              )
              return (
                <div className="flex flex-col gap-1.5 text-[12px]">
                  <div className="flex items-center justify-between px-1 text-[10.5px] font-medium text-faint">
                    <span>叠加对比品种（最多 3 只）</span>
                    {compareTargets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCompareTargets([])}
                        className="text-[10px] text-muted hover:text-fg"
                      >
                        清空
                      </button>
                    )}
                  </div>
                  {/* 常用大盘基准一键叠加 */}
                  <div className="flex flex-wrap gap-1 px-0.5">
                    {QUICK_BENCHMARKS.filter(b => b.code.toLowerCase() !== symbol.code.toLowerCase()).map(b => {
                      const active = compareTargets.some(t => t.code.toLowerCase() === b.code.toLowerCase())
                      return (
                        <button
                          key={b.code}
                          type="button"
                          onClick={() => handleAddCompare({code: b.code, name: b.name, kind: b.kind, price: null, pct: null})}
                          className={cn(
                            'rounded-[5px] border px-1.5 py-0.5 text-[10.5px] transition-colors',
                            active
                              ? 'border-accent/45 bg-row-on font-medium text-accent'
                              : 'border-field-line bg-tile/70 text-muted hover:bg-hover hover:text-fg',
                          )}
                        >
                          {active ? '✓ ' : '+ '}{b.name}
                        </button>
                      )
                    })}
                  </div>
                  {liveMarket && (
                    <div className="relative">
                      <Search size={11} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-faint" />
                      <input
                        type="text"
                        value={compareQuery}
                        onChange={e => setCompareQuery(e.target.value)}
                        placeholder="搜指数或个股，如 沪深300 / 比亚迪…"
                        aria-label="搜索对比品种"
                        className="field h-7 w-full pl-6 pr-2 text-[11.5px] placeholder:text-muted"
                      />
                    </div>
                  )}
                  <div className="flex max-h-[240px] flex-col gap-0.5 overflow-y-auto">
                    {localList.map(item => {
                      const active = compareTargets.some(t => t.code.toLowerCase() === item.code.toLowerCase())
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => handleAddCompare(item)}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors',
                            active ? 'bg-row-on text-accent' : 'text-fg hover:bg-hover',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">{item.name}</div>
                            <div className="num text-[10px] text-faint">{item.code.toUpperCase()} · {item.kind}</div>
                          </div>
                          {active ? <Check size={12} /> : <Plus size={12} className="text-faint" />}
                        </button>
                      )
                    })}
                    {remoteList.map(hit => {
                      const active = compareTargets.some(t => t.code.toLowerCase() === hit.code.toLowerCase())
                      return (
                        <button
                          key={hit.code}
                          type="button"
                          onClick={() =>
                            handleAddCompare({code: hit.code, name: hit.name, kind: hit.kind, price: null, pct: null})
                          }
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors',
                            active ? 'bg-row-on text-accent' : 'text-fg hover:bg-hover',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">{hit.name}</div>
                            <div className="num text-[10px] text-faint">{hit.code.toUpperCase()} · {hit.kind}</div>
                          </div>
                          {active ? <Check size={12} /> : <Plus size={12} className="text-faint" />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            }}
          </PopoverPanel>

          <span className="h-4 w-px bg-line-soft" aria-hidden />

          {/* 周期直选 + 分钟下拉 */}
          <Segmented
            ariaLabel="日周月周期"
            value={minuteActive ? ('' as Period) : klt}
            options={BASE_PERIODS}
            onChange={next => setKlt(next)}
          />
          <PopoverPanel
            ariaLabel="选择分钟周期"
            align="start"
            width={116}
            trigger={({open, toggle, ref}) => (
              <ToolbarButton
                ref={ref}
                active={minuteActive || open}
                variant={minuteActive ? 'subtle' : 'quiet'}
                onClick={toggle}
                title="切换分钟 K 线"
              >
                <span>{minuteActive ? `${klt}分` : '分钟'}</span>
                <ChevronDown size={11} className="opacity-65" />
              </ToolbarButton>
            )}
          >
            {close => (
              <div className="flex flex-col gap-0.5 text-[12px]">
                {MINUTE_PERIODS.map(m => {
                  const active = klt === m
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => { setKlt(m); close() }}
                      className={cn(
                        'flex items-center justify-between rounded-[6px] px-2 py-1 text-left transition-colors',
                        active ? 'bg-row-on font-medium text-accent' : 'text-fg hover:bg-hover',
                      )}
                    >
                      <span>{m}分钟</span>
                      {active && <Check size={12} />}
                    </button>
                  )
                })}
              </div>
            )}
          </PopoverPanel>

          {/* 复权切换（指数/板块/分钟周期恒为不复权，避免顶栏与页脚口径矛盾） */}
          {minuteActive || isSector || isIndex ? (
            <span className="rounded-[5px] bg-tile px-1.5 py-0.5 text-[10.5px] text-faint">不复权</span>
          ) : (
            <SelectMenu
              ariaLabel="复权口径"
              variant="quiet"
              value={d?.adjust ?? reqAdjust}
              menuMinWidth={176}
              options={ADJUST_OPTIONS}
              onChange={next => setReqAdjust(next)}
            />
          )}

          {/* 4 种 K 线样式切换（标准蜡烛 / 空心 / 折线 / Heikin Ashi 平均 K） */}
          <PopoverPanel
            ariaLabel="切换 K 线样式"
            align="start"
            width={208}
            trigger={({open, toggle, ref}) => {
              const curStyle = CANDLE_STYLE_OPTIONS.find(o => o.value === candleStyle) ?? CANDLE_STYLE_OPTIONS[0]!
              return (
                <ToolbarButton
                  ref={ref}
                  active={open || candleStyle !== 'candle'}
                  variant={candleStyle !== 'candle' ? 'subtle' : 'quiet'}
                  onClick={toggle}
                  title="切换 K 线主图样式（蜡烛 / 空心 / 折线 / 平均K）"
                >
                  <CandlestickChart size={12} />
                  <span className="hidden lg:inline">{curStyle.shortLabel}</span>
                </ToolbarButton>
              )
            }}
          >
            {close => (
              <div className="flex flex-col gap-0.5 text-[12px]">
                <div className="px-2 pb-0.5 text-[10.5px] font-medium text-faint">K 线主图样式</div>
                {CANDLE_STYLE_OPTIONS.map(opt => {
                  const active = candleStyle === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => { setCandleStyle(opt.value); close() }}
                      className={cn(
                        'flex flex-col rounded-[6px] px-2 py-1.5 text-left transition-colors',
                        active ? 'bg-row-on text-accent' : 'text-fg hover:bg-hover',
                      )}
                    >
                      <span className="flex items-center justify-between font-medium">
                        <span>{opt.label}</span>
                        {active && <Check size={12} />}
                      </span>
                      <span className="text-[10px] text-faint">{opt.hint}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </PopoverPanel>

          <span className="h-4 w-px bg-line-soft" aria-hidden />

          {/* 观潮式技术指标大弹窗触发按钮 */}
          <ToolbarButton
            active={indicatorModal === 'indicators' || indicatorModal === 'custom'}
            variant="subtle"
            onClick={() => { setIndicatorFocusId(null); setIndicatorModal('indicators') }}
            title="打开技术指标库（24 项内置指标 / 自定义指标 / 术语词典 / 组合）"
          >
            <Sliders size={12} />
            <span>指标</span>
            <span className="num rounded bg-panel/90 px-1 text-[10px] text-muted ring-1 ring-line-soft">
              {mountedCount}
            </span>
          </ToolbarButton>

          <ToolbarButton
            active={customDialog.open}
            variant="quiet"
            onClick={() => setCustomDialog({open: true, editing: null})}
            title="新建自定义指标（支持表单搭建与通达信多行公式粘贴）"
          >
            <Plus size={12} />
            <span className="hidden lg:inline">自定义</span>
          </ToolbarButton>

          {/* 指标组合快捷切换 */}
          <PopoverPanel
            ariaLabel="指标组合快捷切换"
            align="start"
            width={220}
            trigger={({open, toggle, ref}) => (
              <ToolbarButton
                ref={ref}
                active={open || indicatorModal === 'combos'}
                variant="quiet"
                onClick={toggle}
                title="一键切换或保存指标组合"
              >
                <Bookmark size={12} />
                <span className="hidden lg:inline">组合</span>
              </ToolbarButton>
            )}
          >
            {close => (
              <div className="flex flex-col gap-1 text-[12px]">
                <div className="px-2 pb-0.5 text-[10.5px] font-medium text-faint">内置预设</div>
                {BUILTIN_COMBOS.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setStudies(JSON.parse(JSON.stringify(c.studies)) as ProChartStudyState)
                      close()
                    }}
                    className="flex flex-col rounded-[6px] px-2 py-1 text-left text-fg transition-colors hover:bg-hover"
                  >
                    <span className="font-medium">{c.name}</span>
                    <span className="truncate text-[10px] text-faint">{c.desc}</span>
                  </button>
                ))}
                {customCombos.length > 0 && (
                  <>
                    <div className="mt-1 border-t border-inner px-2 pt-1.5 text-[10.5px] font-medium text-faint">
                      我的组合
                    </div>
                    {customCombos.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setStudies(sanitizeProStudyState(JSON.parse(JSON.stringify(c.studies)) as ProChartStudyState))
                          close()
                        }}
                        className="flex flex-col rounded-[6px] px-2 py-1 text-left text-fg transition-colors hover:bg-hover"
                      >
                        <span className="truncate font-medium">{c.name}</span>
                        <span className="truncate text-[10px] text-faint">{c.desc}</span>
                      </button>
                    ))}
                  </>
                )}
                <div className="mt-1 border-t border-inner pt-1">
                  <button
                    type="button"
                    onClick={() => { close(); setIndicatorModal('combos') }}
                    className="flex h-7 w-full items-center justify-center rounded-[6px] bg-tile text-[11px] font-medium text-accent hover:bg-hover"
                  >
                    保存当前指标为组合…
                  </button>
                </div>
              </div>
            )}
          </PopoverPanel>

          {/* K 线回放入口（支持点击选起点 / 随机盲训 / 快速进入） */}
          {replay.active ? (
            <ToolbarButton
              active
              variant="subtle"
              onClick={() => setReplay(exitReplay())}
              title="退出 K 线历史回放"
            >
              <FastForward size={12} />
              <span>退出回放</span>
            </ToolbarButton>
          ) : (
            <PopoverPanel
              ariaLabel="进入 K 线历史回放"
              align="start"
              width={216}
              trigger={({open, toggle, ref}) => (
                <ToolbarButton
                  ref={ref}
                  active={open || replay.picking}
                  variant={replay.picking ? 'subtle' : 'quiet'}
                  disabled={axis.length <= 1}
                  onClick={toggle}
                  title="K 线历史回放（点图裁剪 / 随机盲训 / 双向步进）"
                >
                  <FastForward size={12} />
                  <span>回放</span>
                </ToolbarButton>
              )}
            >
              {close => (
                <div className="flex flex-col gap-1 text-[12px]">
                  <div className="px-2 pb-0.5 text-[10.5px] font-medium text-faint">选择回放起点</div>
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      setTool('cursor')
                      setReplay(prev => startReplayPicking(prev))
                      showToast('请在主图上点击一根 K 线作为回放裁剪起点')
                    }}
                    className="flex items-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-fg hover:bg-hover"
                  >
                    <Scissors size={13} className="mt-0.5 flex-none text-accent" />
                    <span className="min-w-0 leading-snug">
                      <span className="block font-medium">点击 K 线裁剪起点</span>
                      <span className="block text-[10px] text-faint">鼠标移到任意日期单击即可截断</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      const next = enterRandomReplay(axis.length)
                      setReplay(next)
                      zoomToTail((next.cursorIdx ?? 0) + 1)
                      showToast('已随机切入历史盲训起点')
                    }}
                    className="flex items-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-fg hover:bg-hover"
                  >
                    <Dice5 size={13} className="mt-0.5 flex-none text-accent" />
                    <span className="min-w-0 leading-snug">
                      <span className="block font-medium">随机起点（盲训）</span>
                      <span className="block text-[10px] text-faint">随机落在历史 25%~78% 区间</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      const next = enterReplay(axis.length)
                      setReplay(next)
                      zoomToTail((next.cursorIdx ?? 0) + 1)
                    }}
                    className="flex items-start gap-2 rounded-[6px] px-2 py-1.5 text-left text-fg hover:bg-hover"
                  >
                    <FastForward size={13} className="mt-0.5 flex-none text-muted" />
                    <span className="min-w-0 leading-snug">
                      <span className="block font-medium">从近 70% 处直接回放</span>
                      <span className="block text-[10px] text-faint">进入后可随时拖进度条或选日期</span>
                    </span>
                  </button>
                </div>
              )}
            </PopoverPanel>
          )}

          {/* 撤销 / 重做 */}
          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setDrawingHistory(undoDrawings)}
              disabled={drawingHistory.past.length === 0}
              className="ib h-7 w-7 disabled:opacity-35"
              title="撤销绘图 (Ctrl+Z)"
              aria-label="撤销绘图"
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              onClick={() => setDrawingHistory(redoDrawings)}
              disabled={drawingHistory.future.length === 0}
              className="ib h-7 w-7 disabled:opacity-35"
              title="重做绘图 (Ctrl+Y)"
              aria-label="重做绘图"
            >
              <Redo2 size={13} />
            </button>
          </div>
        </div>

        {/* 顶栏右侧：多图布局（4 布局 + 4 联动预设 + 3 项开关）/ 表格 / 设置 / 重置 / 全屏 */}
        <div className="flex flex-none items-center gap-1">
          <PopoverPanel
            ariaLabel="多图布局与联动"
            align="end"
            width={248}
            trigger={({open, toggle, ref}) => (
              <ToolbarButton
                ref={ref}
                active={open || layoutMode !== 'single'}
                variant={layoutMode !== 'single' ? 'subtle' : 'quiet'}
                onClick={toggle}
                title="切换单图 / 双图 / 四宫格与联动方式"
              >
                <LayoutGrid size={12} />
                <span className="hidden md:inline">
                  {layoutMode === 'single'
                    ? '单图'
                    : layoutMode === 'split-h'
                      ? '左右双图'
                      : layoutMode === 'split-v'
                        ? '上下双图'
                        : '四宫格'}
                </span>
              </ToolbarButton>
            )}
          >
            {close => (
              <div className="flex flex-col gap-2 text-[12px]">
                <div>
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-faint">窗格布局</div>
                  <div className="grid grid-cols-4 gap-1">
                    {([
                      {id: 'single', label: '单图', icon: Square},
                      {id: 'split-h', label: '1×2', icon: Columns2},
                      {id: 'split-v', label: '2×1', icon: Rows2},
                      {id: 'grid-2x2', label: '2×2', icon: Grid2x2},
                    ] as const).map(opt => {
                      const Icon = opt.icon
                      const active = layoutMode === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => { setLayoutMode(opt.id); close() }}
                          className={cn(
                            'flex flex-col items-center gap-1 rounded-[6px] border py-1.5 text-[10.5px] transition-colors',
                            active
                              ? 'border-accent/40 bg-row-on font-medium text-accent'
                              : 'border-field-line bg-tile/60 text-muted hover:bg-hover hover:text-fg',
                          )}
                        >
                          <Icon size={14} />
                          <span>{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 观潮式 4 种一键联动预设 */}
                <div className="border-t border-inner pt-2">
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-faint">联动预设</div>
                  <div className="grid grid-cols-2 gap-1">
                    {MULTI_CHART_LINK_PRESETS.map(p => (
                      <button
                        key={p.id}
                        type="button"
                        title={p.desc}
                        onClick={() =>
                          setSettings(prev => ({
                            ...prev,
                            syncMultiSymbol: p.config.syncSymbol,
                            syncMultiPeriod: p.config.syncPeriod,
                            syncMultiCrosshair: p.config.syncCrosshair,
                          }))
                        }
                        className={cn(
                          'rounded-[6px] border px-2 py-1 text-left text-[11px] transition-colors',
                          activeLinkPreset === p.id
                            ? 'border-accent/40 bg-row-on font-medium text-accent'
                            : 'border-field-line bg-panel text-muted hover:bg-hover hover:text-fg',
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 3 项独立同步开关 */}
                <div className="flex flex-col gap-1 border-t border-inner pt-2 text-[11px] text-muted">
                  {([
                    {key: 'syncMultiSymbol', label: '同步品种'},
                    {key: 'syncMultiPeriod', label: '同步周期'},
                    {key: 'syncMultiCrosshair', label: '十字线联动'},
                  ] as const).map(row => (
                    <label key={row.key} className="flex cursor-pointer items-center justify-between px-1 py-0.5 hover:text-fg">
                      <span>{row.label}</span>
                      <input
                        type="checkbox"
                        checked={settings[row.key]}
                        onChange={e => setSettings(prev => ({...prev, [row.key]: e.target.checked}))}
                        className="size-3.5 accent-[var(--accent)]"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}
          </PopoverPanel>

          <button
            type="button"
            onClick={() => setTableOpen(true)}
            className="ib h-7 w-7"
            title="表格视图与 CSV 数据下载"
            aria-label="表格视图"
          >
            <Table2 size={13} />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="ib h-7 w-7"
            title="图表设置（水印 / 悬浮 OHLCV / 磁吸 / 多图联动）"
            aria-label="图表设置"
          >
            <Settings size={13} />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="ib h-7 w-7"
            title="重置图表视图 (Alt+R)"
            aria-label="重置图表视图"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            onClick={handleToggleFull}
            className="ib h-7 w-7"
            title={isFull ? '退出全屏 (Esc)' : '全屏专注看图'}
            aria-label={isFull ? '退出全屏' : '全屏看图'}
          >
            {isFull ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </header>

      {/* 非正常数据状态条 */}
      {isFull && !blind && <MarketAlerts />}
      {stale && (
        <PanelStatusBar tone="stale" asOf={asOfText(feed.asOf, feed.fetchedAt)}>
          本次刷新失败，保留上一次有效 K 线快照：{feed.error}
        </PanelStatusBar>
      )}
      {d && (d.unfinished || d.minuteStatus || d.quote) && (
        <div className="num border-b border-line bg-tile px-3 py-1 text-xs" data-chart-through={d.through}>
          {d.minuteStatus ? '已闭合至 '+d.through : d.unfinished ? '末柱未完成 · '+d.through+' '+d.cutoff : '末柱 '+d.through}
          {d.quote && <b className="ml-4">现价 {fmtPrice(d.quote.price,digits)} · {d.quote.time}</b>}
          {d.minuteStatus && d.live && '　未闭合分钟不参与计算'}
        </div>
      )}
      {!blind && screenSignal && !stale && d && (
        <div className="flex gap-3 items-center bg-tile px-3 py-1 text-xs border-b border-line" data-scan-signal="">
          <b className="text-accent shrink-0">{screenSignal.label}</b>
          <code className="truncate" title={screenSignal.expr}>{screenSignal.expr}</code>
          {d.signalNote && <span className="text-warn">{d.signalNote}</span>}
          {d.custom?.find(x=>x.id==='@screen')?.series.map(line=>{
            if(line.key.startsWith('event')) return <span key={line.key} className="shrink-0 text-warn">{line.label} {line.values.filter(v=>v===1).length} 次</span>
            if(line.key!=='hit') return null
            return <span key={line.key} className="shrink-0 text-muted">所示日 K · {line.label==='命中'?'单公式命中':line.label} {line.values.filter(v=>v===1).length} 根 · 未知 {line.values.filter(v=>v==null).length} 次</span>
          })}
        </div>
      )}
      {!stale && d?.partialNote && (
        <PanelStatusBar tone="partial">
          {d.partialNote}
        </PanelStatusBar>
      )}

      {/* ── 主工作区：左 40px 绘图竖栏 ｜ 中主/多图画布 + 对比条 + 回放条 + 底栏 ｜ 右可折叠抽屉 + 38px 功能轨 ── */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <DrawingLeftRail
          tool={tool}
          favoriteTools={favoriteTools}
          pinnedTools={pinnedTools}
          magnetMode={settings.magnetMode}
          defaultVisibility={settings.defaultDrawingVisibility}
          allLocked={allLocked}
          hideDrawings={hideDrawings}
          drawingsCount={allSymbolDrawings.length}
          objectsOpen={drawerTab === 'objects'}
          onSelectTool={next => {
            setTool(next)
            if (next !== 'cursor') setSelectedDrawingId(null)
            setBrushMenu(null)
            setTextDraft(null)
          }}
          onToggleFavoriteTool={id => {
            setFavoriteTools(prev => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }}
          onTogglePinnedTool={id => {
            setPinnedTools(prev => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }}
          onChangeMagnet={mode => setSettings(prev => ({...prev, magnetMode: mode}))}
          onChangeDefaultVisibility={vis => setSettings(prev => ({...prev, defaultDrawingVisibility: vis}))}
          onToggleLockAll={handleToggleLockAll}
          onToggleHideAll={() => setHideDrawings(v => !v)}
          onToggleObjectsPanel={() => setDrawerTab(prev => (prev === 'objects' ? null : 'objects'))}
          onClearDrawings={handleClearDrawings}
        />

        {/* Zone 3: 中央画布区（支持单图 / 1×2 / 2×1 / 2×2）+ 叠加对比条 + 回放条 + 底部 30px 状态栏 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div
            className={cn(
              'min-h-0 flex-1 overflow-hidden',
              maximizedPane != null
                ? 'flex flex-row'
                : layoutMode === 'grid-2x2'
                  ? 'grid grid-cols-2 grid-rows-2 gap-px bg-line'
                  : layoutMode === 'split-v'
                    ? 'flex flex-col divide-y divide-line'
                    : 'flex flex-row divide-x divide-line',
            )}
          >
            {/* 主窗格 */}
            <div
              ref={plotWrapRef}
              className={cn(
                'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-panel',
                maximizedPane != null && maximizedPane !== 'main' && 'hidden',
              )}
              onMouseMove={e => {
                const needCrosshair = settings.syncMultiCrosshair && layoutMode !== 'single'
                const needHoverCard = settings.showFloatingOhlc && !drawingActive && !replay.picking
                if (!needCrosshair && !needHoverCard) {
                  if (hoverCard) setHoverCard(null)
                  return
                }
                pendingMouseRef.current = {x: e.clientX, y: e.clientY}
                if (hoverRafRef.current != null) return
                hoverRafRef.current = requestAnimationFrame(() => {
                  hoverRafRef.current = null
                  const pt = pendingMouseRef.current
                  if (!pt) return
                  const hit = locatePointer(pt.x, pt.y)
                  if (!hit) {
                    setHoverCard(null)
                    return
                  }
                  if (needCrosshair) {
                    const stamp = hit.bar.time ? `${hit.bar.day} ${hit.bar.time}` : hit.bar.day
                    setCursorSyncDay(prev => (prev === stamp ? prev : stamp))
                  }
                  if (needHoverCard) {
                    const wrap = plotWrapRef.current
                    const w = wrap?.clientWidth ?? 800
                    const h = wrap?.clientHeight ?? 500
                    const cardW = 182
                    const cardH = 216
                    const left = hit.localX + 16 + cardW > w - 68
                      ? Math.max(8, hit.localX - cardW - 14)
                      : hit.localX + 16
                    const top = hit.localY + 16 + cardH > h - 26
                      ? Math.max(44, hit.localY - cardH - 12)
                      : Math.max(44, hit.localY + 16)
                    setHoverCard({left, top, bar: hit.bar})
                  }
                })
              }}
              onMouseLeave={() => {
                if (hoverRafRef.current != null) {
                  cancelAnimationFrame(hoverRafRef.current)
                  hoverRafRef.current = null
                }
                if (cursorSyncDay) setCursorSyncDay(null)
                if (hoverCard) setHoverCard(null)
              }}
              onContextMenu={e => {
                if (e.defaultPrevented) return
                e.preventDefault()
                e.stopPropagation()
                const hit = locatePointer(e.clientX, e.clientY)
                setChartMenu({
                  x: e.clientX,
                  y: e.clientY,
                  day: hit?.bar.day ?? null,
                  barKey: hit ? barKeyOf(hit.bar) : null,
                  price: hit?.price ?? null,
                })
              }}
            >
              {/* 中央极轻透明度水印（仅在无错误且存在可渲染有效 K 线时显示，避免与空态/报错文案重叠） */}
              {settings.showWatermark &&
                periodSupported &&
                !feed.error &&
                bars.some(b => !b.priceGap && Number.isFinite(b.open) && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close)) && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-0 flex select-none flex-col items-center justify-center opacity-[0.036]"
                >
                  <span className="text-[36px] font-semibold tracking-tight text-fg">
                    {titleLabel}
                  </span>
                  <span className="num text-[14px] tracking-widest text-fg">
                    {symbol.code.toUpperCase()} · {periodTitle(klt)}
                  </span>
                </div>
              )}

              {/* 多图布局下为主窗格提供临时最大化 / 还原按钮 */}
              {layoutMode !== 'single' && (
                <button
                  type="button"
                  onClick={() => setMaximizedPane(prev => (prev === 'main' ? null : 'main'))}
                  title={maximizedPane === 'main' ? '还原多图布局' : '最大化主窗格'}
                  aria-label={maximizedPane === 'main' ? '还原主窗格' : '最大化主窗格'}
                  className="ib absolute right-2 top-1.5 z-(--z-chart-hud) h-6 w-6 border border-line-soft bg-panel/90 shadow-sm"
                >
                  {maximizedPane === 'main' ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                </button>
              )}

              {!periodSupported ? (
                <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-[12.5px] text-muted">
                  <span>{titleLabel} 暂不支持 {periodTitle(klt)}</span>
                  <span className="text-[11px] text-faint">北交所标的当前仅支持日 / 周 / 月线，请切换回日线或周线</span>
                </div>
              ) : (
              <FeedGate feed={feed} loading="正在加载 K 线历史…">
                {data => (
                  bars.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-[12.5px] text-muted">
                      当前标的与周期下没有已完成 K 线
                    </div>
                  ) : (
                    <SuperchartCanvas
                      symbolName={titleLabel}
                      scopeKey={feed.scope}
                      klt={klt}
                      bars={bars}
                      rows={rows}
                      lines={data.series}
                      periodGuard={data.periodGuard}
                      digits={digits}
                      studies={effectiveStudies}
                      themeKey={themeKey}
                      candleStyle={candleStyle}
                      priceScaleMode={priceScaleMode}
                      autoScale={autoScale}
                      autoScaleNonce={autoScaleNonce}
                      showPriceLine={settings.showPriceLine}
                      showCountdown={!!d?.live && !replay.active && settings.showCountdown}
                      showGrid={settings.showGrid}
                      transparentBg={settings.showWatermark}
                      compareSeries={resolvedCompareSeries}
                      cursorSyncDay={settings.syncMultiCrosshair && layoutMode !== 'single' ? cursorSyncDay : null}
                      panning={tool === 'cursor' && !replay.picking}
                      brushActive={tool === 'brush' && !replay.picking}
                      zoomRequest={zoomRequest}
                      replayActive={replay.active && !replay.picking}
                      onVisibleRangeChange={view => setVisibleRange(view)}
                      onManualScale={() => setAutoScale(false)}
                      onLoadOlder={feed.loadOlder}
                      historyStatus={feed.historyStatus}
                      onBrushSelect={sel => setBrushMenu(sel)}
                      onCoordApiReady={setCoordApi}
                      onToggleOverlayVisible={(id, visible) => {
                        setStudies(prev => setProOverlayVisible(prev, id, visible))
                        if (visible) {
                          const bucket = periodBucketOf(klt)
                          setStudyVisibility(prev => {
                            const cur = prev[id]
                            if (!cur || cur[bucket] !== false) return prev
                            return {...prev, [id]: {...cur, [bucket]: true}}
                          })
                        }
                      }}
                      onToggleOverlaySeries={(id, key) =>
                        setStudies(prev => toggleProOverlaySeries(prev, id, key))
                      }
                      onRemoveOverlay={id => setStudies(prev => removeProOverlay(prev, id))}
                      onTogglePaneVisible={(id, visible) => {
                        setStudies(prev => setProPaneVisible(prev, id, visible))
                        if (visible) {
                          const bucket = periodBucketOf(klt)
                          setStudyVisibility(prev => {
                            const cur = prev[id]
                            if (!cur || cur[bucket] !== false) return prev
                            return {...prev, [id]: {...cur, [bucket]: true}}
                          })
                        }
                      }}
                      onTogglePaneSeries={(id, key) =>
                        setStudies(prev => toggleProPaneSeries(prev, id, key))
                      }
                      onMovePane={(id, dir) => setStudies(prev => moveProPane(prev, id, dir))}
                      onRemovePane={id => setStudies(prev => removeProPane(prev, id))}
                      onOpenStudySettings={id => {
                        setIndicatorFocusId(id)
                        setIndicatorModal('indicators')
                      }}
                      customResults={visibleCustomResults}
                      customSpecsById={customSpecsById}
                      triggerDate={activeTriggerDate}
                      onEditCustomIndicator={id => {
                        const hit = customSpecsById.get(id) ?? null
                        setCustomDialog({open: true, editing: hit})
                      }}
                      onRemoveCustomIndicator={id => {
                        setActiveCustomIds(prev => prev.filter(x => x !== id))
                      }}
                    />
                  )
                )}
              </FeedGate>
              )}

              {/* 真矢量交互式画线与看图增强层（直连 LWC 0px 坐标桥接 + 按住拖动/单击两点实时橡皮筋 + 多空盈亏尺 + 最高最低价标价 + 未回补缺口） */}
              {bars.length > 0 && (
                <DrawingOverlay
                  containerRef={plotWrapRef}
                  coordApi={coordApi}
                  code={symbol.code}
                  klt={klt}
                  bars={bars}
                  std={std}
                  studies={effectiveStudies}
                  visibleRange={visibleRange}
                  digits={digits}
                  tool={tool}
                  magnetMode={settings.magnetMode}
                  defaultVisibility={settings.defaultDrawingVisibility}
                  defaultStyle={defaultDrawingStyle}
                  hideDrawings={hideDrawings}
                  showHighLowCallouts={settings.showHighLowCallouts}
                  showGaps={settings.showGaps}
                  replayDay={replayDay}
                  replayPicking={replay.picking}
                  drawings={drawingHistory.present}
                  selectedDrawingId={selectedDrawingId}
                  onSelectDrawing={setSelectedDrawingId}
                  onCommitNewDrawing={handleCommitNewDrawing}
                  onUpdateDrawing={handleUpdateDrawing}
                  onRequestTextInput={({x, y, anchor, editId, initialText}) =>
                    setTextDraft({x, y, anchor, value: initialText ?? '', editId})
                  }
                  onDrawingContextMenu={ctx => {
                    setChartMenu(null)
                    setObjMenu(ctx)
                  }}
                  onHoverBarDay={day => {
                    if (settings.syncMultiCrosshair && layoutMode !== 'single') {
                      setCursorSyncDay(day)
                    }
                  }}
                />
              )}

              {/* 可拖拽「收藏绘图工具」快捷条（仅当用户在左侧弹层点星标收藏工具后才出现，支持按手柄自由拖到任意位置） */}
              {favoriteToolList.length > 0 && layoutMode === 'single' && (
                <div
                  role="toolbar"
                  aria-label="收藏绘图快捷工具条"
                  style={{left: favBarPos.x, bottom: favBarPos.y}}
                  className="absolute z-(--z-chart-hud) inline-flex items-center gap-0.5 rounded-[8px] border border-line bg-float/95 p-0.5 shadow-float backdrop-blur-sm"
                >
                  <span
                    role="presentation"
                    title="按住拖动快捷栏位置"
                    onPointerDown={e => {
                      e.preventDefault()
                      const startX = e.clientX
                      const startY = e.clientY
                      const base = favBarPos
                      const maxX = Math.max(8, (plotWrapRef.current?.clientWidth ?? 800) - 220)
                      const maxY = Math.max(8, (plotWrapRef.current?.clientHeight ?? 500) - 48)
                      const onMove = (ev: PointerEvent) => {
                        setFavBarPos({
                          x: Math.max(8, Math.min(maxX, base.x + (ev.clientX - startX))),
                          y: Math.max(8, Math.min(maxY, base.y - (ev.clientY - startY))),
                        })
                      }
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove)
                        window.removeEventListener('pointerup', onUp)
                        window.removeEventListener('pointercancel', onUp)
                      }
                      window.addEventListener('pointermove', onMove)
                      window.addEventListener('pointerup', onUp)
                      window.addEventListener('pointercancel', onUp)
                    }}
                    className="flex h-6 w-4 cursor-grab items-center justify-center text-faint hover:text-fg active:cursor-grabbing"
                  >
                    <GripVertical size={11} />
                  </span>
                  {favoriteToolList.map(tid => {
                    const meta = DRAWING_TOOL_META[tid]
                    const Icon = meta.icon
                    const active = tool === tid
                    return (
                      <button
                        key={tid}
                        type="button"
                        onClick={() => setTool(active ? 'cursor' : tid)}
                        title={`${meta.label}${meta.shortcut ? ` (${meta.shortcut})` : ''}`}
                        aria-label={`快捷工具：${meta.label}`}
                        aria-pressed={active}
                        className={cn(
                          'inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[10.5px] transition-colors',
                          active ? 'bg-row-on font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg',
                        )}
                      >
                        <Icon size={12} />
                        <span className="hidden xl:inline">{meta.shortLabel}</span>
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    onClick={() => setFavoriteTools(new Set())}
                    title="收起并清空收藏绘图栏"
                    aria-label="收起收藏绘图栏"
                    className="ib h-5 w-5 text-faint"
                  >
                    <X size={10} />
                  </button>
                </div>
              )}

              {/* 选中绘图对象后的悬浮属性快捷条（含外观样式、精准改价、可见周期、克隆/锁/隐/删） */}
              {selectedDrawing && !drawingActive && (
                <div
                  role="toolbar"
                  aria-label="选中绘图快捷条"
                  className="absolute bottom-7 left-1/2 z-(--z-chart-hud) flex max-w-[94%] -translate-x-1/2 items-center gap-1 rounded-[8px] border border-accent/35 bg-float/96 px-2 py-1 text-[11px] shadow-float backdrop-blur-sm"
                >
                  <span className="max-w-[128px] truncate font-medium text-fg">
                    {selectedDrawing.label}
                  </span>

                  {/* 水平线 / 射线 / 提醒线支持直接键入精准价位（Enter 或失焦保存，保留自定义名称并同步提醒方向） */}
                  {(selectedDrawing.kind === 'level' || selectedDrawing.kind === 'hray' || selectedDrawing.kind === 'alert') && !selectedDrawing.locked && (() => {
                    const commitInlinePrice = () => {
                      const n = Number(priceEditVal)
                      if (!Number.isFinite(n) || n <= 0) {
                        const orig = selectedDrawing.kind === 'hray' ? selectedDrawing.from.price : selectedDrawing.price
                        setPriceEditVal(orig.toFixed(digits))
                        return
                      }
                      const p = Number(n.toFixed(digits))
                      mutateDrawings(list =>
                        list.map(it => {
                          if (it.id !== selectedDrawing.id) return it
                          if (it.kind === 'level') {
                            return {
                              ...it,
                              price: p,
                              label: it.label.startsWith('水平线') ? `水平线 · ${p.toFixed(digits)}` : it.label,
                            }
                          }
                          if (it.kind === 'alert') {
                            const cond: 'above' | 'below' = latestBar && p < latestBar.close ? 'below' : 'above'
                            return {
                              ...it,
                              price: p,
                              condition: cond,
                              label: `${cond === 'above' ? '上破' : '下破'}提醒 · ${p.toFixed(digits)}`,
                            }
                          }
                          if (it.kind === 'hray') {
                            return {
                              ...it,
                              from: {...it.from, price: p},
                              label: it.label.startsWith('水平射线') ? `水平射线 · ${p.toFixed(digits)}` : it.label,
                            }
                          }
                          return it
                        }),
                      )
                    }
                    return (
                      <input
                        type="text"
                        inputMode="decimal"
                        value={priceEditVal}
                        onChange={e => setPriceEditVal(e.target.value)}
                        onBlur={commitInlinePrice}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            commitInlinePrice()
                            ;(e.currentTarget as HTMLInputElement).blur()
                          }
                        }}
                        title="输入精确价位后按 Enter 或失焦立即定位"
                        aria-label="精确修改价位"
                        className="field num h-6 w-[66px] px-1.5 text-[11px]"
                      />
                    )
                  })()}

                  <span className="h-3.5 w-px flex-none bg-line-soft" aria-hidden />

                  {/* 外观样式弹层（颜色 / 线宽 / 虚实线 / 趋势延长线） */}
                  {selectedDrawing.kind !== 'alert' && (
                    <PopoverPanel
                      ariaLabel="绘图外观设置"
                      align="start"
                      width={220}
                      trigger={({open, toggle, ref}) => (
                        <button
                          ref={ref}
                          type="button"
                          onClick={toggle}
                          title="修改颜色、线宽与线型"
                          aria-label="修改绘图外观"
                          className={cn(
                            'inline-flex h-6 items-center gap-1 rounded-[5px] border px-1.5 text-[10.5px] transition-colors',
                            open ? 'border-accent bg-row-on text-accent' : 'border-field-line bg-tile text-fg hover:bg-hover',
                          )}
                        >
                          <span
                            className="size-2.5 rounded-full"
                            style={{backgroundColor: selectedDrawing.style?.color ?? 'var(--accent)'}}
                          />
                          <Palette size={11} />
                        </button>
                      )}
                    >
                      {() => {
                        const patchStyle = (patch: Partial<DrawingStyle>) => {
                          const merged = {...(selectedDrawing.style ?? {}), ...patch}
                          setDefaultDrawingStyle(prev => ({...prev, ...patch}))
                          mutateDrawings(list =>
                            list.map(it => (it.id === selectedDrawing.id ? {...it, style: merged} : it)),
                          )
                        }
                        return (
                          <div className="flex flex-col gap-2 text-[11px]">
                            <div>
                              <div className="mb-1 text-[10px] text-faint">线条颜色</div>
                              <div className="grid grid-cols-6 gap-1">
                                {DRAWING_COLOR_SWATCHES.map(sw => {
                                  const active = (selectedDrawing.style?.color ?? 'var(--accent)') === sw.value
                                  return (
                                    <button
                                      key={sw.id}
                                      type="button"
                                      title={sw.label}
                                      aria-label={sw.label}
                                      onClick={() => patchStyle({color: sw.value})}
                                      className={cn(
                                        'flex h-6 items-center justify-center rounded-[5px] border transition-transform active:scale-95',
                                        active ? 'border-fg ring-1 ring-fg/30' : 'border-line-soft hover:border-line',
                                      )}
                                    >
                                      <span className="size-3.5 rounded-full" style={{backgroundColor: sw.value}} />
                                    </button>
                                  )
                                })}
                              </div>
                            </div>

                            <div>
                              <div className="mb-1 text-[10px] text-faint">线宽</div>
                              <div className="grid grid-cols-4 gap-1">
                                {([1, 1.5, 2, 3] as readonly DrawingLineWidth[]).map(w => (
                                  <button
                                    key={w}
                                    type="button"
                                    onClick={() => patchStyle({width: w})}
                                    className={cn(
                                      'num rounded-[5px] border py-0.5 text-[10.5px]',
                                      (selectedDrawing.style?.width ?? 1.5) === w
                                        ? 'border-accent/40 bg-row-on font-medium text-accent'
                                        : 'border-field-line bg-panel text-muted hover:text-fg',
                                    )}
                                  >
                                    {w}px
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div>
                              <div className="mb-1 text-[10px] text-faint">线型</div>
                              <div className="grid grid-cols-3 gap-1">
                                {([
                                  {id: 'solid', label: '实线'},
                                  {id: 'dashed', label: '虚线'},
                                  {id: 'dotted', label: '点线'},
                                ] as readonly {id: DrawingDash; label: string}[]).map(ds => (
                                  <button
                                    key={ds.id}
                                    type="button"
                                    onClick={() => patchStyle({dash: ds.id})}
                                    className={cn(
                                      'rounded-[5px] border py-0.5 text-[10.5px]',
                                      (selectedDrawing.style?.dash ?? (selectedDrawing.kind === 'level' ? 'dashed' : 'solid')) === ds.id
                                        ? 'border-accent/40 bg-row-on font-medium text-accent'
                                        : 'border-field-line bg-panel text-muted hover:text-fg',
                                    )}
                                  >
                                    {ds.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {selectedDrawing.kind === 'trend' && (
                              <div className="border-t border-inner pt-1.5">
                                <div className="mb-1 text-[10px] text-faint">趋势线延伸</div>
                                <div className="grid grid-cols-3 gap-1">
                                  {([
                                    {id: 'none', label: '不延伸'},
                                    {id: 'right', label: '向右射线'},
                                    {id: 'both', label: '双向延长'},
                                  ] as readonly {id: TrendExtendMode; label: string}[]).map(ex => (
                                    <button
                                      key={ex.id}
                                      type="button"
                                      onClick={() =>
                                        mutateDrawings(list =>
                                          list.map(it =>
                                            it.id === selectedDrawing.id && it.kind === 'trend'
                                              ? {...it, extend: ex.id}
                                              : it,
                                          ),
                                        )
                                      }
                                      className={cn(
                                        'rounded-[5px] border py-0.5 text-[10px]',
                                        (selectedDrawing.extend ?? 'none') === ex.id
                                          ? 'border-accent/40 bg-row-on font-medium text-accent'
                                          : 'border-field-line bg-panel text-muted hover:text-fg',
                                      )}
                                    >
                                      {ex.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      }}
                    </PopoverPanel>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const cur: DrawingVisibility = selectedDrawing.visibility ?? 'all'
                      const next = VIS_CYCLE[(VIS_CYCLE.indexOf(cur) + 1) % VIS_CYCLE.length]!
                      mutateDrawings(list => list.map(it => (it.id === selectedDrawing.id ? {...it, visibility: next} : it)))
                    }}
                    title="切换该绘图的跨周期可见性"
                    className="inline-flex h-6 flex-none items-center gap-1 whitespace-nowrap rounded-[5px] border border-field-line bg-tile px-1.5 text-[10.5px] text-fg hover:bg-hover"
                  >
                    <Globe size={11} className="flex-none text-accent" />
                    <span>{visibilityLabel(selectedDrawing.visibility)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCloneDrawing(selectedDrawing.id)}
                    className="ib h-6 w-6"
                    title="克隆绘图"
                    aria-label="克隆选中绘图"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      mutateDrawings(list => list.map(it => (it.id === selectedDrawing.id ? {...it, locked: !it.locked} : it)))
                    }
                    className={cn('ib h-6 w-6', selectedDrawing.locked && 'bg-row-on text-accent')}
                    title={selectedDrawing.locked ? '解锁' : '锁定'}
                    aria-label={selectedDrawing.locked ? '解锁选中绘图' : '锁定选中绘图'}
                  >
                    {selectedDrawing.locked ? <Lock size={12} /> : <Unlock size={12} />}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      mutateDrawings(list => list.map(it => (it.id === selectedDrawing.id ? {...it, visible: !it.visible} : it)))
                    }
                    className="ib h-6 w-6"
                    title={selectedDrawing.visible ? '隐藏' : '显示'}
                    aria-label={selectedDrawing.visible ? '隐藏选中绘图' : '显示选中绘图'}
                  >
                    {selectedDrawing.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <button
                    type="button"
                    disabled={selectedDrawing.locked}
                    onClick={() => {
                      mutateDrawings(list => list.filter(it => it.id !== selectedDrawing.id))
                      setSelectedDrawingId(null)
                    }}
                    className="ib h-6 w-6 hover:text-[var(--red)] disabled:opacity-35"
                    title={selectedDrawing.locked ? '已锁定，先解锁再删' : '删除'}
                    aria-label="删除选中绘图"
                  >
                    <Trash2 size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDrawingId(null)}
                    className="ib h-6 w-6 text-faint"
                    aria-label="关闭绘图快捷条"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {/* 鼠标右下角跟随 OHLCV 浮窗（悬停 K 线显示该根明细，移出即隐藏，近边自动翻转避让） */}
              {settings.showFloatingOhlc && hoverCard && !drawingActive && !replay.picking && (
                <div
                  aria-label="悬停 K 线 OHLCV 浮窗"
                  style={{left: hoverCard.left, top: hoverCard.top}}
                  className="pointer-events-none absolute z-(--z-chart-hud) w-[182px] rounded-[8px] border border-line bg-float/95 px-2.5 py-2 text-[10.5px] shadow-float backdrop-blur-sm"
                >
                  <div className="num mb-1 flex items-center justify-between border-b border-inner pb-1 font-medium text-fg">
                    <span>{hoverCard.bar.time ? `${hoverCard.bar.day} ${hoverCard.bar.time}` : hoverCard.bar.day}</span>
                    <span className="text-[10px] text-faint">OHLCV</span>
                  </div>
                  <dl className="num space-y-0.5">
                    <div className="flex justify-between"><dt className="text-faint">开</dt><dd className="text-fg">{fmtPrice(hoverCard.bar.open, digits)}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">高</dt><dd className="text-up">{fmtPrice(hoverCard.bar.high, digits)}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">低</dt><dd className="text-down">{fmtPrice(hoverCard.bar.low, digits)}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">收</dt><dd className={cn('font-medium', dirClass(hoverCard.bar.pct))}>{fmtPrice(hoverCard.bar.close, digits)}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">涨跌</dt><dd className={dirClass(hoverCard.bar.pct)}>{fmtPct(hoverCard.bar.pct)}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">振幅</dt><dd className="text-muted">{hoverCard.bar.amp == null ? '—' : `${hoverCard.bar.amp.toFixed(2)}%`}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">换手</dt><dd className="text-muted">{hoverCard.bar.turnover == null ? '—' : `${hoverCard.bar.turnover.toFixed(2)}%`}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">量</dt><dd className="text-muted">{hoverCard.bar.volume == null ? '—' : Math.abs(hoverCard.bar.volume) >= 1e4 ? `${(hoverCard.bar.volume / 1e4).toFixed(2)}万手` : `${Math.round(hoverCard.bar.volume)}手`}</dd></div>
                    <div className="flex justify-between"><dt className="text-faint">额</dt><dd className="text-muted">{fmtMoney(hoverCard.bar.amount)}</dd></div>
                  </dl>
                </div>
              )}

              {/* 回放「点图裁剪起点」覆盖层 */}
              {replay.picking && bars.length > 0 && (
                <div
                  onMouseMove={handleReplayPickMove}
                  onMouseLeave={() => setPickHoverX(null)}
                  onClick={handleReplayPickClick}
                  className="absolute inset-0 z-20 cursor-col-resize"
                  aria-label="在主图上点击选择回放起点"
                >
                  {pickHoverX && (
                    <>
                      <div
                        className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-accent"
                        style={{left: pickHoverX.x}}
                      />
                      <div
                        className="pointer-events-none absolute inset-y-0 right-0 bg-fg/12"
                        style={{left: pickHoverX.x}}
                      />
                      <div
                        className="num pointer-events-none absolute top-3 -translate-x-1/2 rounded border border-accent bg-btn px-2 py-0.5 text-[10.5px] font-semibold text-btn-fg shadow-float"
                        style={{left: Math.max(60, pickHoverX.x)}}
                      >
                        裁剪到 {pickHoverX.day}
                      </div>
                    </>
                  )}
                  <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-accent/40 bg-float/96 px-3.5 py-1 text-[11px] text-fg shadow-float">
                    点击任意一根 K 线作为回放截止起点 · Esc 取消
                  </div>
                </div>
              )}

              {/* 画线模式底部操作提示（纯展示，事件由 DrawingOverlay 直接捕获） */}
              {drawingActive && !replay.picking && bars.length > 0 && (
                <div className="pointer-events-none absolute bottom-3 left-1/2 z-(--z-chart-hud) -translate-x-1/2 rounded-full border border-accent/35 bg-float/96 px-3.5 py-1 text-[11px] text-fg shadow-float">
                  {drawingStepText}
                </div>
              )}

              {/* 文字标注行内输入浮窗 */}
              {textDraft && (
                <div
                  className="absolute z-30 flex items-center gap-1 rounded-[8px] border border-accent/45 bg-float p-1.5 shadow-float"
                  style={{
                    left: Math.max(12, Math.min(textDraft.x, Math.max(12, (plotWrapRef.current?.clientWidth ?? 640) - 252))),
                    top: Math.max(12, Math.min(textDraft.y, Math.max(12, (plotWrapRef.current?.clientHeight ?? 420) - 56))),
                  }}
                >
                  <input
                    autoFocus
                    type="text"
                    value={textDraft.value}
                    onChange={e => setTextDraft(prev => (prev ? {...prev, value: e.target.value} : null))}
                    onKeyDown={e => {
                      if (e.key === 'Enter') commitTextDraft()
                      if (e.key === 'Escape') setTextDraft(null)
                    }}
                    placeholder={`标注 @ ${textDraft.anchor.price.toFixed(digits)}`}
                    aria-label="输入图上文字标注"
                    className="field h-7 w-[172px] px-2 text-[11.5px] placeholder:text-muted"
                  />
                  <button
                    type="button"
                    onClick={commitTextDraft}
                    className="btn btn-pri h-7 px-2 text-[11px]"
                  >
                    确定
                  </button>
                  <button
                    type="button"
                    onClick={() => setTextDraft(null)}
                    className="ib h-7 w-7"
                    aria-label="取消文字标注"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {/* 框选后的操作菜单 */}
              {brushMenu && (
                <FloatingSurface
                  open
                  onClose={() => setBrushMenu(null)}
                  anchorPoint={{x: brushMenu.x, y: brushMenu.y}}
                  offsetPx={4}
                  role="menu"
                  ariaLabel="框选区间操作"
                  className="w-[144px] rounded-ctl border border-line bg-float p-1 text-[12px] shadow-float anim-float"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const sel = brushMenu
                      setBrushMenu(null)
                      setRangeDialog({start: sel.start, end: sel.end})
                    }}
                    className="flex h-7 w-full items-center gap-2 rounded-[6px] px-2 text-left text-fg hover:bg-hover"
                  >
                    <GitCommitHorizontal size={13} className="text-accent" />
                    <span>区间统计</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const sel = brushMenu
                      setBrushMenu(null)
                      setActiveRange(null)
                      requestZoom(sel.start, sel.end)
                      setTool('cursor')
                    }}
                    className="flex h-7 w-full items-center gap-2 rounded-[6px] px-2 text-left text-fg hover:bg-hover"
                  >
                    <Plus size={13} className="text-muted" />
                    <span>放大到区间</span>
                  </button>
                </FloatingSurface>
              )}
            </div>

            {/* 副窗格：双图显示 1 个，2×2 四宫格显示 3 个（同步响应回放截止点、双向十字线联动与单窗格最大化） */}
            {(layoutMode === 'split-h' || layoutMode === 'split-v') && (maximizedPane == null || maximizedPane === 0) && (
              <SecondaryChartPane
                paneLabel="窗格 2"
                symbol={resolvePaneSymbol(0)}
                universe={universe}
                adjust={reqAdjust}
                themeKey={themeKey}
                candleStyle={candleStyle}
                priceScaleMode={priceScaleMode}
                autoScale={autoScale}
                showPriceLine={settings.showPriceLine}
                showGrid={settings.showGrid}
                defaultKlt="102"
                syncSymbol={settings.syncMultiSymbol}
                syncPeriod={settings.syncMultiPeriod}
                syncedKlt={klt}
                cursorSyncDay={settings.syncMultiCrosshair ? cursorSyncDay : null}
                replayDay={replayDay}
                liveMarket={liveMarket}
                maximized={maximizedPane === 0}
                onToggleMaximize={() => setMaximizedPane(prev => (prev === 0 ? null : 0))}
                onHoverDayChange={day => { if (settings.syncMultiCrosshair) setCursorSyncDay(day) }}
                onChangeLocalSymbol={item => {
                  onAddToUniverse?.(item)
                  setPaneSymbols(prev => [item.code, prev[1], prev[2]])
                }}
                onClose={() => { setMaximizedPane(null); setLayoutMode('single') }}
              />
            )}

            {layoutMode === 'grid-2x2' && (
              <>
                {(maximizedPane == null || maximizedPane === 0) && (
                  <SecondaryChartPane
                    paneLabel="2"
                    compact
                    symbol={resolvePaneSymbol(0)}
                    universe={universe}
                    adjust={reqAdjust}
                    themeKey={themeKey}
                    candleStyle={candleStyle}
                    priceScaleMode={priceScaleMode}
                    autoScale={autoScale}
                    showPriceLine={settings.showPriceLine}
                    showGrid={settings.showGrid}
                    defaultKlt="102"
                    syncSymbol={settings.syncMultiSymbol}
                    syncPeriod={settings.syncMultiPeriod}
                    syncedKlt={klt}
                    cursorSyncDay={settings.syncMultiCrosshair ? cursorSyncDay : null}
                    replayDay={replayDay}
                    liveMarket={liveMarket}
                    maximized={maximizedPane === 0}
                    onToggleMaximize={() => setMaximizedPane(prev => (prev === 0 ? null : 0))}
                    onHoverDayChange={day => { if (settings.syncMultiCrosshair) setCursorSyncDay(day) }}
                    onChangeLocalSymbol={item => {
                      onAddToUniverse?.(item)
                      setPaneSymbols(prev => [item.code, prev[1], prev[2]])
                    }}
                  />
                )}
                {(maximizedPane == null || maximizedPane === 1) && (
                  <SecondaryChartPane
                    paneLabel="3"
                    compact
                    symbol={resolvePaneSymbol(1)}
                    universe={universe}
                    adjust={reqAdjust}
                    themeKey={themeKey}
                    candleStyle={candleStyle}
                    priceScaleMode={priceScaleMode}
                    autoScale={autoScale}
                    showPriceLine={settings.showPriceLine}
                    showGrid={settings.showGrid}
                    defaultKlt="60"
                    syncSymbol={settings.syncMultiSymbol}
                    syncPeriod={settings.syncMultiPeriod}
                    syncedKlt={klt}
                    cursorSyncDay={settings.syncMultiCrosshair ? cursorSyncDay : null}
                    replayDay={replayDay}
                    liveMarket={liveMarket}
                    maximized={maximizedPane === 1}
                    onToggleMaximize={() => setMaximizedPane(prev => (prev === 1 ? null : 1))}
                    onHoverDayChange={day => { if (settings.syncMultiCrosshair) setCursorSyncDay(day) }}
                    onChangeLocalSymbol={item => {
                      onAddToUniverse?.(item)
                      setPaneSymbols(prev => [prev[0], item.code, prev[2]])
                    }}
                  />
                )}
                {(maximizedPane == null || maximizedPane === 2) && (
                  <SecondaryChartPane
                    paneLabel="4"
                    compact
                    symbol={resolvePaneSymbol(2)}
                    universe={universe}
                    adjust={reqAdjust}
                    themeKey={themeKey}
                    candleStyle={candleStyle}
                    priceScaleMode={priceScaleMode}
                    autoScale={autoScale}
                    showPriceLine={settings.showPriceLine}
                    showGrid={settings.showGrid}
                    defaultKlt="15"
                    syncSymbol={settings.syncMultiSymbol}
                    syncPeriod={settings.syncMultiPeriod}
                    syncedKlt={klt}
                    cursorSyncDay={settings.syncMultiCrosshair ? cursorSyncDay : null}
                    replayDay={replayDay}
                    liveMarket={liveMarket}
                    maximized={maximizedPane === 2}
                    onToggleMaximize={() => setMaximizedPane(prev => (prev === 2 ? null : 2))}
                    onHoverDayChange={day => { if (settings.syncMultiCrosshair) setCursorSyncDay(day) }}
                    onChangeLocalSymbol={item => {
                      onAddToUniverse?.(item)
                      setPaneSymbols(prev => [prev[0], prev[1], item.code])
                    }}
                    onClose={() => { setMaximizedPane(null); setLayoutMode('single') }}
                  />
                )}
              </>
            )}
          </div>

          {/* 叠加对比品种条（有对比标的时展开，归一化 % 曲线严格与可见区间/回放截断对齐） */}
          <CompareStrip
            baseName={titleLabel}
            baseCode={symbol.code}
            baseBars={bars}
            visibleStartPct={visibleRange.start}
            visibleEndPct={visibleRange.end}
            resolvedSeries={resolvedCompareSeries}
            onRemove={code => setCompareTargets(prev => prev.filter(t => t.code !== code))}
            onClearAll={() => setCompareTargets([])}
          />

          {/* 观潮式全宽贴底回放控制条（永不遮挡 K 线） */}
          {replay.active && (
            <ReplayBar
              replay={replay}
              totalBars={axis.length}
              currentDay={replayDay}
              minDay={axis[0]?.slice(0, 10)}
              maxDay={axis[axis.length - 1]?.slice(0, 10)}
              onStartPick={() => setReplay(prev => startReplayPicking(prev))}
              onJumpStart={() => {
                const next = seekReplay(replay, MIN_REPLAY_BARS - 1, axis.length)
                setReplay(next)
                zoomToTail((next.cursorIdx ?? 0) + 1)
              }}
              onJumpEnd={() => {
                const next = seekReplay(replay, axis.length - 1, axis.length)
                setReplay(next)
                zoomToTail(axis.length)
              }}
              onStep={delta => setReplay(prev => stepReplay(prev, delta, axis.length))}
              onTogglePlay={() => setReplay(prev => toggleReplayPlay(prev, axis.length))}
              onChangeSpeed={sp => setReplay(prev => setReplaySpeed(prev, sp))}
              onSeekIndex={idx => setReplay(prev => seekReplay(prev, idx, axis.length))}
              onJumpDate={date => {
                const next = enterReplayAtDate(axis, date, replay.speed)
                if (axis[next.cursorIdx ?? 0]!.slice(0,10) > date) {
                  showToast('日期早于当前回放范围，可先退出盲训向左翻页')
                  return
                }
                setReplay(next)
                zoomToTail((next.cursorIdx ?? 0) + 1)
              }}
              onRandomStart={() => {
                const next = enterRandomReplay(axis.length, Math.random, replay.speed)
                setReplay(next)
                zoomToTail((next.cursorIdx ?? 0) + 1)
                showToast('已切换到新的随机盲训起点')
              }}
              onExit={() => setReplay(exitReplay())}
            />
          )}

          {/* ── 底部 30px 快捷区间与口径状态栏 ── */}
          <footer className="flex h-[30px] flex-none items-center justify-between gap-1.5 border-t border-line bg-tile/45 px-2 text-[11px] text-muted">
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
              {RANGE_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyRangePreset(p.id)}
                  title={p.hint}
                  aria-pressed={activeRange === p.id}
                  className={cn(
                    'flex-none whitespace-nowrap rounded-[5px] px-1.5 py-0.5 text-[11px] transition-colors',
                    activeRange === p.id
                      ? 'bg-panel font-medium text-fg shadow-seg'
                      : 'text-muted hover:bg-hover hover:text-fg',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="num flex flex-none items-center gap-1.5 text-[10.5px] text-faint">
              <span className="hidden xl:inline">
                {adjLabel} · {periodTitle(klt)} · {bars.length} 根
              {feed.loadOlder && <button className="text-link mx-1" onClick={feed.loadOlder} title="向左拖动到边界或点击加载前一页">更早</button>}
                {visiblePeriodDrawings.length > 0 ? ` · ${visiblePeriodDrawings.length} 线` : ''}
                {d?.source ? ` · ${sourceLabel(d.source)}` : ''}
              </span>
              {/* 价格坐标模式直切：% 百分比 / 对数 Log / 自动 A */}
              <div className="inline-flex items-center gap-0.5 rounded-[6px] border border-line-soft bg-panel p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setPriceScaleMode(prev => (prev === 'percent' ? 'normal' : 'percent'))}
                  aria-pressed={priceScaleMode === 'percent'}
                  title="百分比价格坐标（可见区首根为 0% 基准）"
                  className={cn(
                    'rounded-[4px] px-1.5 py-px font-medium transition-colors',
                    priceScaleMode === 'percent' ? 'bg-row-on text-accent' : 'text-muted hover:text-fg',
                  )}
                >
                  %
                </button>
                <button
                  type="button"
                  onClick={() => setPriceScaleMode(prev => (prev === 'log' ? 'normal' : 'log'))}
                  aria-pressed={priceScaleMode === 'log'}
                  title="对数价格坐标（长周期等比例涨跌视觉）"
                  className={cn(
                    'rounded-[4px] px-1.5 py-px font-medium transition-colors',
                    priceScaleMode === 'log' ? 'bg-row-on text-accent' : 'text-muted hover:text-fg',
                  )}
                >
                  对数
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAutoScale(v => !v)
                    setAutoScaleNonce(n => n + 1)
                  }}
                  aria-pressed={autoScale}
                  title={autoScale ? '纵轴自动适配视野高低点（点击切手动）' : '点击恢复纵轴自动缩放'}
                  className={cn(
                    'rounded-[4px] px-1.5 py-px font-medium transition-colors',
                    autoScale ? 'bg-row-on text-accent' : 'text-muted hover:text-fg',
                  )}
                >
                  自动 A
                </button>
              </div>
              <span className="hidden md:inline">{d?.through}</span>
            </div>
          </footer>
        </div>

        {/* Zone 4: 右侧可折叠抽屉（自选+行情详情 / 绘图管理与组合）+ 38px 细功能轨 */}
        <RightDrawer
          openTab={drawerTab}
          onToggleTab={tab => setDrawerTab(prev => (prev === tab ? null : tab))}
          items={universe}
          starredCodes={starredCodes}
          activeCode={symbol.code}
          activeName={titleLabel}
          activeKlt={klt}
          replayDay={replayDay}
          quoteOverview={quoteOverview}
          onSelectSymbol={onChangeSymbol}
          onOpenStockContext={handleOpenStockContext}
          onToggleStar={handleToggleStar}
          allSymbolDrawings={allSymbolDrawings}
          selectedDrawingId={selectedDrawingId}
          onSelectDrawing={setSelectedDrawingId}
          latestClose={latestBar?.close ?? null}
          digits={digits}
          onRenameDrawing={(id, nextLabel) =>
            mutateDrawings(list =>
              list.map(it =>
                it.id === id
                  ? it.kind === 'text'
                    ? {...it, label: nextLabel, text: nextLabel}
                    : {...it, label: nextLabel}
                  : it,
              ),
            )
          }
          onCloneDrawing={handleCloneDrawing}
          onChangeDrawingVisibility={(id, vis) =>
            mutateDrawings(list => list.map(it => (it.id === id ? {...it, visibility: vis} : it)))
          }
          onToggleDrawingVisible={id =>
            mutateDrawings(list => list.map(it => (it.id === id ? {...it, visible: !it.visible} : it)))
          }
          onToggleDrawingLocked={id =>
            mutateDrawings(list => list.map(it => (it.id === id ? {...it, locked: !it.locked} : it)))
          }
          onDeleteDrawing={id => {
            mutateDrawings(list => list.filter(it => it.id !== id))
            if (selectedDrawingId === id) setSelectedDrawingId(null)
          }}
          onClearDrawings={handleClearDrawings}
          drawingCombos={drawingCombos}
          onSaveDrawingCombo={handleSaveDrawingCombo}
          onApplyDrawingCombo={handleApplyDrawingCombo}
          onDeleteDrawingCombo={id => setDrawingCombos(prev => prev.filter(c => c.id !== id))}
          onOpenTableView={() => setTableOpen(true)}
          drawerWidgets={replayDay ? drawerWidgets?.filter(w=>w.id==="overview"||w.id==="watchlist"||w.id==="intraday"):drawerWidgets}
          defaultTopWidgetId={defaultTopWidgetId}
          defaultBottomWidgetId={defaultBottomWidgetId}
        />
      </div>

      {/* 观潮式画布右键菜单 */}
      {chartMenu && (
        <FloatingSurface
          open
          onClose={() => setChartMenu(null)}
          anchorPoint={{x: chartMenu.x, y: chartMenu.y}}
          offsetPx={2}
          role="menu"
          ariaLabel="图表快捷菜单"
          className="w-[228px] overflow-y-auto rounded-ctl border border-line bg-float p-1 text-[12px] shadow-float anim-float"
        >
            {chartMenu.price != null && chartMenu.day && chartMenu.barKey && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const p = chartMenu.price!
                    const day = chartMenu.day!
                    setChartMenu(null)
                    const cond: 'above' | 'below' = latestBar && p < latestBar.close ? 'below' : 'above'
                    const id = nextDrawingId('alt')
                    mutateDrawings(list => [
                      ...list,
                      {
                        id,
                        kind: 'alert',
                        source: 'user',
                        label: `${cond === 'above' ? '上破' : '下破'}提醒 · ${p.toFixed(digits)}`,
                        price: p,
                        anchorDay: day,
                        condition: cond,
                        visible: true,
                        locked: false,
                        visibility: 'all',
                        code: symbol.code,
                        klt,
                        at: localStamp(),
                      },
                    ])
                    setSelectedDrawingId(id)
                    setHideDrawings(false)
                    showToast(`已设价格提醒：${cond === 'above' ? '上破' : '下破'} ${p.toFixed(digits)}`)
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-warn hover:bg-hover"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Bell size={12} />
                    <span>画线价格提醒</span>
                  </span>
                  <span className="num text-[10.5px]">{chartMenu.price.toFixed(digits)}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const p = chartMenu.price!
                    const day = chartMenu.day!
                    setChartMenu(null)
                    const id = nextDrawingId('lvl')
                    mutateDrawings(list => [
                      ...list,
                      {
                        id,
                        kind: 'level',
                        source: 'user',
                        label: `水平线 · ${p.toFixed(digits)}`,
                        price: p,
                        anchorDay: day,
                        visible: true,
                        locked: false,
                        visibility: settings.defaultDrawingVisibility,
                        style: {...defaultDrawingStyle},
                        code: symbol.code,
                        klt,
                        at: localStamp(),
                      },
                    ])
                    setSelectedDrawingId(id)
                    setHideDrawings(false)
                    showToast(`已在 ${p.toFixed(digits)} 添加水平线`)
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
                >
                  <span>添加水平线</span>
                  <span className="num text-[10.5px] text-faint">{chartMenu.price.toFixed(digits)}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const p = chartMenu.price!
                    const key = chartMenu.barKey!
                    setChartMenu(null)
                    const id = nextDrawingId('hray')
                    mutateDrawings(list => [
                      ...list,
                      {
                        id,
                        kind: 'hray',
                        source: 'user',
                        label: `水平射线 · ${p.toFixed(digits)}`,
                        from: {t: key, price: p},
                        visible: true,
                        locked: false,
                        visibility: settings.defaultDrawingVisibility,
                        code: symbol.code,
                        klt,
                        at: localStamp(),
                      },
                    ])
                    setSelectedDrawingId(id)
                    setHideDrawings(false)
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
                >
                  <span>添加水平射线</span>
                  <span className="num text-[10.5px] text-faint">{chartMenu.price.toFixed(digits)}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const m = chartMenu
                    setChartMenu(null)
                    const rect = plotWrapRef.current?.getBoundingClientRect()
                    setTextDraft({
                      x: rect ? m.x - rect.left : 120,
                      y: rect ? m.y - rect.top : 100,
                      anchor: {t: m.barKey!, price: m.price!},
                      value: '',
                    })
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
                >
                  <span>在此添加文字标注</span>
                  <span className="text-[10.5px] text-faint">Alt+X</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetKey = chartMenu.barKey ?? chartMenu.day!
                    setChartMenu(null)
                    const next = enterReplayAtDate(axis, targetKey, replay.speed)
                    if (axis[next.cursorIdx ?? 0]!.slice(0,10)>targetKey.slice(0,10)) {
                      showToast('该日早于可回放范围，请先加载更早历史')
                      return
                    }
                    setReplay(next)
                    zoomToTail((next.cursorIdx ?? 0) + 1)
                    showToast(`已从 ${targetKey} 开启 K 线回放`)
                  }}
                  className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
                >
                  <span>从此处开始回放</span>
                  <span className="num text-[10.5px] text-faint">{chartMenu.barKey ?? chartMenu.day}</span>
                </button>
                <div className="my-1 h-px bg-inner" />
              </>
            )}

            {/* 快捷画线工具条 */}
            <div className="px-2 pb-1 pt-0.5 text-[10px] text-faint">切换画线工具</div>
            <div className="mb-1 grid grid-cols-5 gap-1 px-1">
              {(['trend', 'channel', 'rect', 'fib', 'measure'] as const).map(tid => {
                const m = DRAWING_TOOL_META[tid]
                const Icon = m.icon
                return (
                  <button
                    key={tid}
                    type="button"
                    title={m.label}
                    onClick={() => {
                      setChartMenu(null)
                      setTool(tid)
                    }}
                    className="flex h-7 items-center justify-center rounded-[5px] border border-line-soft bg-tile text-muted hover:border-accent/40 hover:text-accent"
                  >
                    <Icon size={13} />
                  </button>
                )
              })}
            </div>

            <div className="my-1 h-px bg-inner" />

            <button
              type="button"
              role="menuitem"
              onClick={() => { setChartMenu(null); resetView() }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>重置图表视图</span>
              <span className="text-[10.5px] text-faint">Alt+R</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSettings(prev => ({...prev, showGrid: !prev.showGrid}))
                setChartMenu(null)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>显示背景网格线</span>
              {settings.showGrid && <Check size={12} className="text-accent" />}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSettings(prev => ({...prev, showWatermark: !prev.showWatermark}))
                setChartMenu(null)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>显示背景水印</span>
              {settings.showWatermark && <Check size={12} className="text-accent" />}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSettings(prev => ({...prev, showHighLowCallouts: !prev.showHighLowCallouts}))
                setChartMenu(null)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>最高 / 最低价标价</span>
              {settings.showHighLowCallouts && <Check size={12} className="text-accent" />}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSettings(prev => ({...prev, showGaps: !prev.showGaps}))
                setChartMenu(null)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>未回补跳空缺口</span>
              {settings.showGaps && <Check size={12} className="text-accent" />}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSettings(prev => ({...prev, showFloatingOhlc: !prev.showFloatingOhlc}))
                setChartMenu(null)
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              <span>鼠标跟随 OHLCV 浮窗</span>
              {settings.showFloatingOhlc && <Check size={12} className="text-accent" />}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => { setChartMenu(null); setTableOpen(true) }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              表格视图与 CSV 导出
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => { setChartMenu(null); setSettingsOpen(true) }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              图表设置…
            </button>

            <div className="my-1 h-px bg-inner" />

            <button
              type="button"
              role="menuitem"
              disabled={mountedCount === 0}
              onClick={() => {
                setChartMenu(null)
                setStudies(applyProPreset('naked'))
                showToast('已清除全部指标（纯裸K）')
              }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
            >
              <span>清除全部指标（纯裸K）</span>
              <span className="num text-[10.5px]">{mountedCount}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={allSymbolDrawings.length === 0}
              onClick={() => { setChartMenu(null); handleClearDrawings() }}
              className="flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-left text-[var(--red)] hover:bg-hover disabled:opacity-40"
            >
              <span>移除全部绘图</span>
              <span className="num text-[10.5px]">{allSymbolDrawings.length}</span>
            </button>
        </FloatingSurface>
      )}

      {/* 绘图对象右键菜单（在已有画线上直接右键呼出） */}
      {objMenu && (
        <FloatingSurface
          open
          onClose={() => setObjMenu(null)}
          anchorPoint={{x: objMenu.x, y: objMenu.y}}
          offsetPx={2}
          role="menu"
          ariaLabel="绘图对象操作菜单"
          className="w-[184px] overflow-y-auto rounded-ctl border border-line bg-float p-1 text-[12px] shadow-float anim-float"
        >
            <div className="truncate px-2 pb-1 pt-0.5 text-[10.5px] text-faint">{objMenu.drawing.label}</div>
            <button
              type="button"
              role="menuitem"
              onClick={() => { const id = objMenu.drawing.id; setObjMenu(null); handleCloneDrawing(id) }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              克隆副本
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const id = objMenu.drawing.id
                setObjMenu(null)
                mutateDrawings(list => list.map(it => (it.id === id ? {...it, locked: !it.locked} : it)))
              }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              {objMenu.drawing.locked ? '解锁位置' : '锁定位置'}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const id = objMenu.drawing.id
                setObjMenu(null)
                mutateDrawings(list => list.map(it => (it.id === id ? {...it, visible: !it.visible} : it)))
              }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-fg hover:bg-hover"
            >
              隐藏此绘图
            </button>
            <div className="my-1 h-px bg-inner" />
            <button
              type="button"
              role="menuitem"
              disabled={objMenu.drawing.locked}
              onClick={() => {
                const id = objMenu.drawing.id
                setObjMenu(null)
                mutateDrawings(list => list.filter(it => it.id !== id))
                if (selectedDrawingId === id) setSelectedDrawingId(null)
              }}
              className="flex h-7 w-full items-center rounded-[6px] px-2 text-left text-[var(--red)] hover:bg-hover disabled:opacity-40"
            >
              删除绘图 (Del)
            </button>
        </FloatingSurface>
      )}

      {/* 观潮式技术指标大弹窗（24 项高频指标 + 自定义数值参数 + 组合管理） */}
      {indicatorModal && (
        <IndicatorModal
          studies={studies}
          favorites={favoriteStudies}
          visibilityRules={studyVisibility}
          customCombos={customCombos}
          customIndicators={customIndicators}
          activeCustomIds={activeCustomSet}
          initialTab={indicatorModal}
          initialExpandedId={indicatorFocusId}
          onToggleCustomIndicator={id => {
            setActiveCustomIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
          }}
          onCreateCustomIndicator={() => {
            setIndicatorModal(null)
            setCustomDialog({open: true, editing: null})
          }}
          onEditCustomIndicator={spec => {
            setIndicatorModal(null)
            setCustomDialog({open: true, editing: spec})
          }}
          onDeleteCustomIndicator={id => {
            void removeCustomIndicator(id)
              .then(() => {
                setActiveCustomIds(prev => prev.filter(x => x !== id))
                showToast(`已删除自定义指标 ${id}`)
              })
              .catch(err => showToast(`删除失败：${err instanceof Error ? err.message : String(err)}`, {tone: 'error'}))
          }}
          onToggleStudy={id => setStudies(prev => toggleProStudy(prev, id))}
          onToggleOverlaySeries={(id, key) => setStudies(prev => toggleProOverlaySeries(prev, id, key))}
          onTogglePaneSeries={(id, key) => setStudies(prev => toggleProPaneSeries(prev, id, key))}
          onUpdateStudyParam={(id, key, val) => setStudies(prev => updateProStudyParam(prev, id, key, val))}
          onResetStudyParams={id => setStudies(prev => resetProStudyParams(prev, id))}
          onToggleFavorite={id => {
            setFavoriteStudies(prev => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }}
          onChangeVisibilityRule={(id, rule) =>
            setStudyVisibility(prev => ({...prev, [id]: rule}))
          }
          onApplyCombo={combo => {
            setStudies(sanitizeProStudyState(JSON.parse(JSON.stringify(combo.studies)) as ProChartStudyState))
            showToast(`已应用指标组合「${combo.name}」`)
          }}
          onSaveCombo={handleSaveIndicatorCombo}
          onDeleteCombo={id => setCustomCombos(prev => prev.filter(c => c.id !== id))}
          onClearAllStudies={() => {
            setStudies(applyProPreset('naked'))
            showToast('已切换为纯裸 K')
          }}
          onClose={() => {
            setIndicatorFocusId(null)
            setIndicatorModal(null)
          }}
        />
      )}

      {/* 自定义指标编辑器（表单 + 通达信多行粘贴 + 必填术语解释 + 实时 Go 校验） */}
      <CustomIndicatorDialog
        open={customDialog.open}
        onOpenChange={open => {
          if (!open) setCustomDialog({open: false, editing: null})
        }}
        initialSpec={editingCustomSpec}
        onValidate={async (rawFormula, editorSpec) => {
          const api = backend()
          const normalizedId = editorSpec.id.trim().toLowerCase()
          const duplicateIdErr = !customDialog.editing
            ? (normalizedId && customSpecsById.has(normalizedId)
                ? `自定义指标 ID「${normalizedId}」已存在，请更换唯一 ID`
                : null)
            : (normalizedId !== customDialog.editing.id
                ? `编辑态禁止修改指标 ID（原 ID：${customDialog.editing.id}）`
                : null)
          if (!api.ValidateCustomIndicatorDraft) {
            const errs = [
              ...(editorSpec.glossary.summary.trim() ? [] : ['术语解释 summary 必填']),
              ...(duplicateIdErr ? [duplicateIdErr] : []),
            ]
            return {
              valid: errs.length === 0,
              errors: errs,
              warnings: [],
              minBars: 1,
              references: editorSpec.outputs
                .filter(o => o.type !== 'none')
                .map(o => `custom.${editorSpec.id}.${o.key}`),
            }
          }
          const res = await api.ValidateCustomIndicatorDraft(rawFormula, editorCustomSpecToBackend(editorSpec))
          const errs = [
            ...(res.parseErrors ?? []),
            ...(res.validation.errors ?? []),
            ...(duplicateIdErr ? [duplicateIdErr] : []),
          ]
          return {
            valid: res.validation.valid && !duplicateIdErr,
            errors: errs,
            warnings: [...(res.parseWarnings ?? []), ...(res.validation.warnings ?? [])],
            minBars: res.validation.minBars || 1,
            references: res.validation.references ?? [],
          }
        }}
        onSave={async editorSpec => {
          const saved = await persistCustomIndicator(editorSpec)
          setActiveCustomIds(prev => (prev.includes(saved.id) ? prev : [...prev, saved.id]))
          showToast(`已保存并挂载自定义指标「${saved.name}」`)
        }}
      />

      {/* 区间统计弹窗 */}
      {rangeDialog && d && (
        <RangeStatsDialog
          sym={symbol}
          digits={digits}
          bars={[...bars]}
          source={d.source}
          adjust={d.adjust === 'hfq' ? 'qfq' : d.adjust}
          unit={`${periodTitle(klt)} · ${adjLabel}`}
          klt={klt}
          start={rangeDialog.start}
          end={rangeDialog.end}
          onClose={() => setRangeDialog(null)}
        />
      )}

      {/* 表格视图弹窗 */}
      {tableOpen && (
        <TableViewModal
          symbolName={titleLabel}
          symbolCode={symbol.code}
          periodLabel={periodTitle(klt)}
          adjustLabel={adjLabel}
          replayDay={replayDay}
          digits={digits}
          bars={bars}
          std={std}
          onClose={() => setTableOpen(false)}
        />
      )}

      {/* 图表设置弹窗 */}
      {settingsOpen && (
        <ChartSettingsModal
          settings={settings}
          onChange={patch => setSettings(prev => ({...prev, ...patch}))}
          onReset={() => setSettings(DEFAULT_CHART_SETTINGS)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  )

  // 全屏采用 CSS fixed 叠层而非切换 createPortal，彻底避免卸载重建整棵组件树导致多图与缩放状态丢失
  return shellContent
}
