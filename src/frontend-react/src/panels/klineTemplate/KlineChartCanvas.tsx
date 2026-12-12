import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {ArrowDown, ArrowUp, Eye, EyeOff, X} from 'lucide-react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfoProvider,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type LineData,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts'
import type {Annotation} from '../../core/annotations'
import {chartPalette, withAlpha} from '../../lib/chartTheme'
import {cn} from '../../lib/cn'
import {dirClass, fmtMoney, fmtPct, fmtPrice} from '../../lib/format'
import {selectNonOverlapping1D} from '../../lib/labelAvoidance'
import {ChartLegendEntry, type LegendValueWidth} from '../../views/ChartLegend'
import type {IndicatorPoint} from '../dayk/indicators'
import {barCategory, isMinutePeriod, periodName, type Period} from '../dayk/period'
import type {SourceIndicatorRow} from '../../core/sourceIndicatorTypes'
import {
  approachesKlineHistoryEdge,
  atKlineHistoryEdge,
  rangeOnKlineUpdate,
  shouldContinueAtKlineHistoryEdge,
  type KlineHistoryRequestCause,
} from '../dayk/historyPagination'
import {displayFishStatus, sourceStudyAvailable, type SourcePeriodGuard} from './klineEngine'
import type {KlineTemplateBar} from './projection'
import {
  OVERLAY_BY_ID,
  PANE_BY_ID,
  isSeriesOn,
  paneStretchFactors,
  type ChartStudyState,
  type OverlayId,
  type OverlayInstance,
  type PaneId,
  type PaneInstance,
} from './registry'
import {
  activePredictedVolumeTarget,
  applyPredictedVolumeAutoscale,
  createHeapLinePrimitive,
  createPredictedVolumePrimitive,
  deriveStudyColors,
  fishTierColor,
  latestValidVolumeTarget,
  volBarColor,
} from './studyPalette'

const EMPTY_ANNOTATIONS: readonly Annotation[] = []
const HEAP_THRESHOLD = 2
const FISH_TIER_HEIGHT = [0, 0.5, 1, 1.5, 2] as const

function fmtHandsAxis(v: number): string {
  if (!Number.isFinite(v)) return ''
  const abs = Math.abs(v)
  if (abs >= 1e6) return `${(v / 1e4).toFixed(0)}万`
  if (abs >= 1e4) return `${(v / 1e4).toFixed(1)}万`
  return String(Math.round(v))
}

function fmtHandsVal(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(2)}万`
  return `${Math.round(v)}手`
}

function barToTime(b: KlineTemplateBar): Time {
  if (!b.time) return b.day as Time
  const [y, m, d] = b.day.split('-').map(Number)
  const [hh, mm] = b.time.split(':').map(Number)
  return (Date.UTC(y, (m || 1) - 1, d || 1, hh || 0, mm || 0) / 1000) as UTCTimestamp
}

function timeKeyOf(t: unknown): string | null {
  if (typeof t === 'string') return t
  if (typeof t === 'number' && Number.isFinite(t)) return String(t)
  if (t && typeof t === 'object' && 'year' in t && 'month' in t && 'day' in t) {
    const bd = t as {year: number; month: number; day: number}
    return `${String(bd.year).padStart(4, '0')}-${String(bd.month).padStart(2, '0')}-${String(bd.day).padStart(2, '0')}`
  }
  return null
}

const MICRO_BTN =
  'rounded-[4px] p-0.5 text-faint transition-[background-color,color,transform] duration-150 hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent active:enabled:scale-[0.94] disabled:opacity-30 disabled:cursor-not-allowed'

function LegendNote({value, className}: {value: string; className?: string}) {
  return (
    <span title={value || undefined} className={cn('min-h-[1lh] w-[12em] max-w-full flex-none truncate text-[10.5px] text-muted', className)}>
      {value}
    </span>
  )
}

function QuoteReadout({label, value, className, valueClassName}: {
  label?: string
  value: string
  className?: string
  valueClassName?: string
}) {
  return (
    <span className={cn('num inline-flex flex-none items-baseline gap-0.5 whitespace-nowrap text-muted', className)}>
      {label && <span>{label}</span>}
      <span title={value} className={cn('w-[8ch] truncate', valueClassName)}>{value}</span>
    </span>
  )
}

/** 可点击的子序列图例按钮（复刻观澜老日K 单点图例即隐显该条线/柱的体验）：
 *  - 支持 Fill + Border 双层色块与独立文字墨色（解决白底亮黄文字发曝，且色块与 K 线实体/描边 1:1 对应）。 */
function SeriesChip({
  label,
  value,
  valueKind = 'number',
  color,
  borderColor,
  textColor,
  on,
  swatch = 'line',
  onClick,
  title,
}: {
  label: string
  value?: string
  valueKind?: LegendValueWidth
  color: string
  borderColor?: string
  /** 浅底亮黄等高明度色块对应的深文字色（保 WCAG AA 对比度，避免文字发曝） */
  textColor?: string
  on: boolean
  swatch?: 'line' | 'dashed' | 'box' | 'dot' | 'arrowUp' | 'arrowDown' | 'tag'
  onClick: () => void
  title?: string
}) {
  function renderSwatch(visible: boolean) {
    const ink = visible ? color : 'var(--faint)'
    if (swatch === 'box') {
      return (
        <i
          aria-hidden
          className="inline-block size-[8px] flex-none rounded-[2px]"
          style={{
            background: ink,
            boxShadow: visible && borderColor ? `inset 0 0 0 1px ${borderColor}` : undefined,
          }}
        />
      )
    }
    if (swatch === 'dot') {
      return (
        <i
          aria-hidden
          className="inline-block size-[6px] flex-none rounded-full"
          style={{background: ink}}
        />
      )
    }
    if (swatch === 'arrowUp' || swatch === 'arrowDown') {
      return (
        <span
          aria-hidden
          className="inline-block flex-none text-[8px] leading-none"
          style={{color: ink}}
        >
          {swatch === 'arrowUp' ? '▲' : '▼'}
        </span>
      )
    }
    if (swatch === 'tag') {
      return (
        <i
          aria-hidden
          className="inline-block h-[7px] w-2.5 flex-none rounded-[2px] border"
          style={{
            borderColor: ink,
            background: visible ? withAlpha(color, 0.16) : 'transparent',
          }}
        />
      )
    }
    return (
      <i
        aria-hidden
        className="inline-block w-2.5 flex-none border-t-[2px]"
        style={{borderColor: ink, borderTopStyle: swatch === 'dashed' ? 'dashed' : 'solid'}}
      />
    )
  }

  return (
    <ChartLegendEntry
      compact
      label={label}
      value={value}
      valueWidth={value === undefined ? undefined : valueKind}
      labelColor={textColor ?? color}
      visible={on}
      onToggle={onClick}
      title={title}
      renderSwatch={renderSwatch}
    />
  )
}

interface VolEventPill {
  idx: number
  x: number
  label: string
  detail: string
  tone: 'gold' | 'up' | 'down' | 'anomaly'
}

export interface KlineChartCanvasProps {
  symbolName: string
  scopeKey?: string
  klt: Period
  bars: readonly KlineTemplateBar[]
  std: readonly IndicatorPoint[]
  rows: readonly SourceIndicatorRow[]
  periodGuard: SourcePeriodGuard
  digits: number
  medianTurnover: number | null
  studies: ChartStudyState
  themeKey: string
  /** 可选：AI 落笔标注（level 水平价位线 / segment 两点连线），与快照同源 */
  annotations?: readonly Annotation[]
  /** 可选：跨面板同步光标日期（chart.syncCursor），用户移动鼠标即退出 */
  cursorSyncDay?: string | null
  onUserCursorMove?: () => void
  /** 可选：可见窗口百分比回调（供 setChartView / AI 快照 view 与 visible 读取） */
  onVisibleRangeChange?: (view: {start: number; end: number}) => void
  onLoadOlder?: (cause?: KlineHistoryRequestCause) => void
  historyStatus?: 'loading' | 'retry' | 'done'
  historyAutoRetry?: boolean
  /** 可选：平移/框选模式（true=默认拖动平移，false=价格区拖动框选区间统计/放大） */
  panning?: boolean
  onBrushSelect?: (sel: {start: number; end: number; left: number; top: number}) => void
  zoomRequest?: {start: number; end: number; nonce: number} | null
  onToggleOverlayVisible: (id: OverlayId, visible: boolean) => void
  onToggleOverlaySeries: (id: OverlayId, key: string) => void
  onRemoveOverlay: (id: OverlayId) => void
  onTogglePaneVisible: (id: PaneId, visible: boolean) => void
  onTogglePaneSeries: (id: PaneId, key: string) => void
  onMovePane: (id: PaneId, dir: -1 | 1) => void
  onRemovePane: (id: PaneId) => void
}

export function KlineChartCanvas({
  symbolName,
  scopeKey,
  klt,
  bars,
  std,
  rows,
  periodGuard,
  digits,
  medianTurnover,
  studies,
  themeKey,
  annotations = EMPTY_ANNOTATIONS,
  cursorSyncDay = null,
  onUserCursorMove,
  onVisibleRangeChange,
  onLoadOlder,
  historyStatus,
  historyAutoRetry,
  panning = true,
  onBrushSelect,
  zoomRequest = null,
  onToggleOverlayVisible,
  onToggleOverlaySeries,
  onRemoveOverlay,
  onTogglePaneVisible,
  onTogglePaneSeries,
  onMovePane,
  onRemovePane,
}: KlineChartCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const savedRangeRef = useRef<{key: string; from: number; to: number; category: string; index: number} | null>(null)
  const onVisibleRangeRef = useRef(onVisibleRangeChange)
  const onLoadOlderRef = useRef(onLoadOlder)
  const pendingEdgeLoadRef = useRef<string | null>(null)
  const applyingRangeRef = useRef(false)
  const appliedZoomRef = useRef<typeof zoomRequest>(null)
  const onUserMoveRef = useRef(onUserCursorMove)
  const cursorSyncDayRef = useRef(cursorSyncDay)
  onVisibleRangeRef.current = onVisibleRangeChange
  onLoadOlderRef.current = onLoadOlder
  onUserMoveRef.current = onUserCursorMove
  cursorSyncDayRef.current = cursorSyncDay
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [paneTops, setPaneTops] = useState<number[]>([0])
  const [volEventPills, setVolEventPills] = useState<VolEventPill[]>([])
  const [brushBox, setBrushBox] = useState<{left: number; width: number; top: number; height: number} | null>(null)
  const [syncCursorX, setSyncCursorX] = useState<number | null>(null)

  const availablePanes = useMemo(() => studies.panes.filter(p => sourceStudyAvailable(p.id, periodGuard)), [studies.panes, periodGuard])
  const availableOverlays = useMemo(() => studies.overlays.filter(o => sourceStudyAvailable(o.id, periodGuard)), [studies.overlays, periodGuard])
  const visiblePanes = useMemo(() => availablePanes.filter(p => p.visible), [availablePanes])
  const hiddenPanes = useMemo(() => availablePanes.filter(p => !p.visible), [availablePanes])
  const perfectVolPane = useMemo(() => visiblePanes.find(p => p.id === 'perfectVol'), [visiblePanes])
  const showVolEvents = isSeriesOn(perfectVolPane, 'marks')
  const {wma5HeapValid, fishTierValid} = periodGuard

  const legendColors = useMemo(() => {
    void themeKey
    const p = chartPalette()
    return {p, c: deriveStudyColors(p)}
  }, [themeKey])

  const barTimes = useMemo(() => bars.map(barToTime), [bars])
  const timeToIdx = useMemo(() => {
    const map = new Map<string, number>()
    for (let i = 0; i < barTimes.length; i++) {
      const k = timeKeyOf(barTimes[i])
      if (k != null) map.set(k, i)
    }
    return map
  }, [barTimes])

  const syncVolEvents = useCallback(() => {
    const chart = chartRef.current
    if (!chart || !showVolEvents) {
      setVolEventPills(prev => (prev.length === 0 ? prev : []))
      return
    }
    const ts = chart.timeScale()
    const leftAxisWidth = chart.priceScale('left').width()
    const maxX = ts.width() - 24
    const cands: Array<VolEventPill & {priority: number}> = []
    for (let i = 0; i < bars.length; i++) {
      const r = rows[i]
      if (!r) continue
      let label = ''
      let detail = ''
      let tone: VolEventPill['tone'] = 'anomaly'
      let priority = 0
      if (r.isLiangWang) {
        label = '量王'
        detail = `${bars[i].day} · 量王`
        tone = 'gold'
        priority = 4
      } else if (r.volCode === 'v5_up' || r.volCode === 'v5_dn') {
        label = '五倍量'
        detail = `${bars[i].day} · ${r.volCode === 'v5_up' ? '五倍量涨' : '五倍量跌'}`
        tone = r.volCode === 'v5_up' ? 'up' : 'down'
        priority = 3
      } else if (r.volCode === 'vol_yin_y') {
        label = '黄K放量阴'
        detail = `${bars[i].day} · 黄K放量阴线`
        tone = 'down'
        priority = 2
      } else if (r.volCode === 'fake_yin') {
        label = '假阴真阳'
        detail = `${bars[i].day} · 假阴真阳`
        tone = 'anomaly'
        priority = 1
      }
      if (!label) continue
      const x = ts.timeToCoordinate(barTimes[i])
      if (x == null || x < 24 || x > maxX) continue
      cands.push({idx: i, x: Math.round(leftAxisWidth + x), label, detail, tone, priority})
    }
    // 优先级高的事件（量王 > 五倍量 > 黄K放量阴线 > 假阴真阳）优先保留，防文字重叠
    cands.sort((a, b) => b.priority - a.priority || b.x - a.x)
    const kept = selectNonOverlapping1D(cands, item => item.x, item => item.priority, 56)
      .map(({idx, x, label, detail, tone}) => ({idx, x, label, detail, tone}))
    setVolEventPills(prev =>
      prev.length === kept.length &&
      prev.every((p, idx) => p.idx === kept[idx].idx && Math.abs(p.x - kept[idx].x) < 1 && p.label === kept[idx].label)
        ? prev
        : kept,
    )
  }, [bars, rows, barTimes, showVolEvents])

  const syncCursor = useCallback((chart: IChartApi) => {
    const day = cursorSyncDayRef.current
    const idx = day ? bars.findIndex(bar => bar.day === day) : -1
    const ts = chart.timeScale()
    if (idx >= 0) {
      const lr = ts.getVisibleLogicalRange()
      if (!lr || idx < lr.from + 2 || idx > lr.to - 2) {
        ts.setVisibleLogicalRange({
          from: Math.max(0, idx - 30),
          to: Math.min(bars.length - 1, idx + 20),
        })
      }
    }
    const x = idx >= 0 ? ts.timeToCoordinate(barTimes[idx]) : null
    setSyncCursorX(x != null && x >= 0 && x < ts.width() ? Math.round(chart.priceScale('left').width() + x) : null)
  }, [bars, barTimes])

  // ── 渲染 Lightweight Charts 5.2 主图与可拖拽多副图栈 ──
  useEffect(() => {
    const host = hostRef.current
    setHoverIdx(null)
    if (!host || bars.length === 0) return

    const p = chartPalette()
    const c = deriveStudyColors(p)
    const isIntraday = isMinutePeriod(klt)
    const showHeapScale =
      wma5HeapValid && isSeriesOn(perfectVolPane, 'wma5') && rows.some(row => row.heapWma5 != null)

    const chart = createChart(host, {
      autoSize: true,
      // 禁止轻量图在悬停时把背景半透明柱（如 FISH 动量柱）提到前景叠柱（四档叠柱）上方，防止悬停变色
      hoveredSeriesOnTop: false,
      layout: {
        background: {type: ColorType.Solid, color: p.panel},
        textColor: p.text,
        attributionLogo: false,
        panes: {
          enableResize: true,
          separatorColor: p.line,
          separatorHoverColor: withAlpha(p.accent, 0.32),
        },
      },
      grid: {
        vertLines: {color: withAlpha(p.faint, p.dark ? 0.08 : 0.09)},
        horzLines: {color: withAlpha(p.faint, p.dark ? 0.08 : 0.09)},
      },
      crosshair: {mode: CrosshairMode.Normal},
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: panning,
        horzTouchDrag: panning,
        vertTouchDrag: false,
      },
      leftPriceScale: {visible: showHeapScale, borderColor: p.line, entireTextOnly: true, minimumWidth: 44},
      rightPriceScale: {
        borderColor: p.line,
        entireTextOnly: true,
        scaleMargins: {top: 0.08, bottom: 0.08},
      },
      timeScale: {
        borderColor: p.line,
        timeVisible: isIntraday,
        secondsVisible: false,
        rightOffset: 5,
        lockVisibleTimeRangeOnResize: false,
      },
      localization: {
        locale: 'zh-CN',
        dateFormat: 'yyyy-MM-dd',
        timeFormatter: (t: unknown) => {
          const k = timeKeyOf(t)
          if (k) {
            const idx = timeToIdx.get(k)
            if (idx != null && bars[idx]) {
              const b = bars[idx]
              return b.time ? `${b.day} ${b.time}` : b.day
            }
            if (/^\d{4}-\d{2}-\d{2}$/.test(k)) return k
          }
          if (typeof t === 'number' && Number.isFinite(t)) {
            const d = new Date(t * 1000)
            const y = d.getUTCFullYear()
            const m = String(d.getUTCMonth() + 1).padStart(2, '0')
            const dd = String(d.getUTCDate()).padStart(2, '0')
            const hh = String(d.getUTCHours()).padStart(2, '0')
            const mm = String(d.getUTCMinutes()).padStart(2, '0')
            return isIntraday ? `${y}-${m}-${dd} ${hh}:${mm}` : `${y}-${m}-${dd}`
          }
          return ''
        },
      },
    })

    // ── Pane 0：纯粹标准 K 线底座（图例已上移出画布，主图 100% 给 K 线与均线） ──
    const minMove = Number((10 ** -digits).toFixed(digits))
    const candles = chart.addSeries(
      CandlestickSeries,
      {
        upColor: c.candleUp,
        downColor: c.candleDown,
        wickUpColor: c.candleUp,
        wickDownColor: c.candleDown,
        borderUpColor: c.candleUp,
        borderDownColor: c.candleDown,
        priceLineVisible: false,
        lastValueVisible: true,
        priceFormat: {type: 'price', precision: digits, minMove},
      },
      0,
    )

    const tdOv = availableOverlays.find(o => o.id === 'tdSignal')
    const boxOv = availableOverlays.find(o => o.id === 'boxZ')
    const maOv = studies.overlays.find(o => o.id === 'ma')
    const bollOv = studies.overlays.find(o => o.id === 'boll')

    const paintYellow = isSeriesOn(tdOv, 'yellow')
    const paintOrange = isSeriesOn(tdOv, 'orange')

    const candleData: CandlestickData<Time>[] = bars.map((b, i) => {
      const base: CandlestickData<Time> = {
        time: barTimes[i],
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }
      const r = rows[i]
      if (r) {
        if (paintYellow && r.isYellow) {
          return {...base, color: c.bullFill, borderColor: c.bullStroke, wickColor: c.bullStroke}
        }
        if (paintOrange && r.isOrange) {
          return {...base, color: c.bearFill, borderColor: c.bearStroke, wickColor: c.bearStroke}
        }
      }
      return base
    })
    candles.setData(candleData)

    const addMainLine = (
      pick: (i: number) => number | null,
      color: string,
      lineWidth: 1 | 2 = 1,
      dashed = false,
    ) => {
      const data: LineData<Time>[] = []
      for (let i = 0; i < bars.length; i++) {
        const v = pick(i)
        if (v != null) data.push({time: barTimes[i], value: v})
      }
      if (!data.length) return
      const s = chart.addSeries(
        LineSeries,
        {
          color,
          lineWidth,
          ...(dashed ? {lineStyle: LineStyle.Dashed} : {}),
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        },
        0,
      )
      s.setData(data)
    }

    // MA 五条均线统一 1px 柔和细线（不压过蜡烛），各自独立受子图例开关控制
    const maAlpha = p.dark ? 0.84 : 0.80
    if (isSeriesOn(maOv, 'ma5')) addMainLine(i => bars[i].ma5, withAlpha(c.ma5, maAlpha), 1)
    if (isSeriesOn(maOv, 'ma10')) addMainLine(i => bars[i].ma10, withAlpha(c.ma10, maAlpha), 1)
    if (isSeriesOn(maOv, 'ma20')) addMainLine(i => bars[i].ma20, withAlpha(c.ma20, maAlpha), 1)
    if (isSeriesOn(maOv, 'ma30')) addMainLine(i => bars[i].ma30, withAlpha(c.ma30, maAlpha), 1)
    if (isSeriesOn(maOv, 'ma60')) addMainLine(i => bars[i].ma60, withAlpha(c.ma60, maAlpha), 1)

    // BOLL 三轨各自独立受子图例开关控制（归入中性基准+冷蓝通道）
    if (isSeriesOn(bollOv, 'upper')) addMainLine(i => std[i]?.boll_upper ?? null, c.bollBand, 1, true)
    if (isSeriesOn(bollOv, 'mid')) addMainLine(i => std[i]?.boll_mid ?? null, c.fastLine, 1, false)
    if (isSeriesOn(bollOv, 'lower')) addMainLine(i => std[i]?.boll_lower ?? null, c.bollBand, 1, true)

    // 横盘突破 Z 冻结上轨虚线（海蓝参考位）
    if (isSeriesOn(boxOv, 'frozen')) addMainLine(i => rows[i]?.frozenUpper ?? null, c.boxFrozen, 1, true)

    // AI 落笔标注（FR-03：level 水平虚线 + segment 两点趋势连线，与快照同源）
    for (const ann of annotations) {
      if (ann.kind === 'level') {
        candles.createPriceLine({
          price: ann.price,
          color: p.accent,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: ann.note ?? '',
        })
      } else if (ann.kind === 'segment') {
        const iFrom = bars.findIndex(b => (b.time ? `${b.day} ${b.time}` : b.day) === ann.from.t || b.day === ann.from.t)
        const iTo = bars.findIndex(b => (b.time ? `${b.day} ${b.time}` : b.day) === ann.to.t || b.day === ann.to.t)
        if (iFrom >= 0 && iTo >= 0 && iFrom !== iTo) {
          const pts: LineData<Time>[] =
            iFrom < iTo
              ? [{time: barTimes[iFrom], value: ann.from.price}, {time: barTimes[iTo], value: ann.to.price}]
              : [{time: barTimes[iTo], value: ann.to.price}, {time: barTimes[iFrom], value: ann.from.price}]
          const seg = chart.addSeries(
            LineSeries,
            {
              color: p.accent,
              lineWidth: 2,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              title: ann.note ?? '',
            },
            0,
          )
          seg.setData(pts)
        }
      }
    }

    // 节点标（每一类节点拆成独立子图例，1 颜色 = 1 形状 = 1 含义，杜绝图例色与图面色不符）
    const showResonance = isSeriesOn(boxOv, 'resonance')
    const showBreakout = isSeriesOn(boxOv, 'breakout')
    const showConfirm = isSeriesOn(tdOv, 'confirm')
    const showYellowOut = isSeriesOn(tdOv, 'yellowOut')
    const showWeakRec = isSeriesOn(tdOv, 'weakRec')
    if (showResonance || showBreakout || showConfirm || showYellowOut || showWeakRec) {
      const markers: SeriesMarker<Time>[] = []
      for (let i = 0; i < bars.length; i++) {
        const r = rows[i]
        if (!r) continue
        const time = barTimes[i]
        if (showResonance && r.isResonance) {
          markers.push({time, position: 'belowBar', shape: 'arrowUp', size: 0.7, color: p.up, text: '◆共振'})
        } else if (showBreakout && r.isBreakout && !r.isResonance) {
          markers.push({time, position: 'belowBar', shape: 'arrowUp', size: 0.7, color: c.bullInk, text: '☆突破'})
        }
        if (showConfirm && r.bottomConfirm) {
          markers.push({time, position: 'belowBar', shape: 'circle', size: 0.55, color: c.confirmDot, text: '底确认'})
        } else if (showWeakRec && r.weakRec) {
          markers.push({time, position: 'belowBar', shape: 'circle', size: 0.45, color: c.weakRec, text: '弱反抽'})
        }
        if (showYellowOut && r.yellowOut) {
          markers.push({
            time,
            position: 'aboveBar',
            shape: 'arrowDown',
            size: 0.68,
            color: c.exitMark,
            text: '',
          })
        }
      }
      if (markers.length) createSeriesMarkers(candles, markers)
    }

    // ── Pane 1..M：动态副图有序栈（每条子线/柱各自受子图例控制，顶部留 0.30 安全边距防图例压曲线） ──
    visiblePanes.forEach((paneInst, slot) => {
      const paneIdx = slot + 1
      // 预热不足或子系列全部关闭时，仍保留副图和它的图例。
      chart.addPane(true)
      if (paneInst.id === 'vol') {
        const showVol = isSeriesOn(paneInst, 'vol')
        const showV5 = isSeriesOn(paneInst, 'ma5')
        const showV10 = isSeriesOn(paneInst, 'ma10')
        const pf = {type: 'custom' as const, formatter: fmtHandsAxis, minMove: 1}
        // 即使关掉柱子，也保留价格格式给均量线
        if (showVol) {
          const volSeries = chart.addSeries(HistogramSeries, {priceFormat: pf, priceLineVisible: false, lastValueVisible: false}, paneIdx)
          const vData: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const b = bars[i]
            if (b.volume == null) continue
            const prev = i > 0 ? bars[i - 1].close : b.open
            vData.push({time: barTimes[i], value: b.volume, color: withAlpha(b.close >= prev ? p.up : p.down, 0.72)})
          }
          volSeries.setData(vData)
        }
        if (showV5) {
          const v5: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.vol_ma5 != null) v5.push({time: barTimes[i], value: std[i].vol_ma5!})
          if (v5.length) chart.addSeries(LineSeries, {color: c.ma5, lineWidth: 1, priceFormat: pf, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false}, paneIdx).setData(v5)
        }
        if (showV10) {
          const v10: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.vol_ma10 != null) v10.push({time: barTimes[i], value: std[i].vol_ma10!})
          if (v10.length) chart.addSeries(LineSeries, {color: c.slowLine, lineWidth: 1, priceFormat: pf, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false}, paneIdx).setData(v10)
        }
        chart.priceScale('right', paneIdx).applyOptions({scaleMargins: {top: 0.30, bottom: 0.03}})
      } else if (paneInst.id === 'perfectVol') {
        const showBars = isSeriesOn(paneInst, 'bars')
        const showMarks = isSeriesOn(paneInst, 'marks')
        const scaleMargins = {top: showMarks ? 0.36 : 0.24, bottom: 0.10}
        const pf = {type: 'custom' as const, formatter: fmtHandsAxis, minMove: 1}
        const predTarget = activePredictedVolumeTarget(bars, rows, c, p.dark)
        const latestVolTarget = latestValidVolumeTarget(bars, c, p.dark)
        if (showBars) {
          const volAutoscale: AutoscaleInfoProvider | undefined = predTarget
            ? base => applyPredictedVolumeAutoscale(base(), predTarget, chart.timeScale().getVisibleLogicalRange())
            : undefined
          const volSeries = chart.addSeries(
            HistogramSeries,
            {
              priceScaleId: 'right',
              priceFormat: pf,
              priceLineVisible: false,
              lastValueVisible: false,
              ...(volAutoscale ? {autoscaleInfoProvider: volAutoscale} : {}),
            },
            paneIdx,
          )
          const vData: (HistogramData<Time> | WhitespaceData<Time>)[] = []
          for (let i = 0; i < bars.length; i++) {
            const b = bars[i]
            if (b.volume == null) {
              vData.push({time: barTimes[i]})
              continue
            }
            const prev = i > 0 ? bars[i - 1].close : b.open
            const r = rows[i]
            vData.push({time: barTimes[i], value: b.volume, color: r ? volBarColor(b, prev, r, c) : c.volNormUp})
          }
          volSeries.setData(vData)
          if (predTarget) {
            volSeries.attachPrimitive(createPredictedVolumePrimitive(chart, volSeries, barTimes, predTarget))
          }
          if (latestVolTarget) {
            volSeries.createPriceLine({
              price: latestVolTarget.volume,
              color: latestVolTarget.color,
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: false,
              title: '',
            })
          }
        }
        if (showHeapScale) {
          const autoscaleInfoProvider: AutoscaleInfoProvider = base => {
            const range = base()?.priceRange
            return {priceRange: {minValue: 0, maxValue: Math.max(2.6, range?.maxValue ?? 0) * 1.05}}
          }
          const heapAxis = chart.addSeries(LineSeries, {
            color: 'transparent',
            priceScaleId: 'left',
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            priceFormat: {type: 'custom', minMove: 0.1, formatter: (value: number) => `${value.toFixed(1)}×`},
            autoscaleInfoProvider,
          }, paneIdx)
          const heapData = barTimes.map((time, i): LineData<Time> | WhitespaceData<Time> => {
            const value = rows[i]?.heapWma5
            return value == null ? {time} : {time, value}
          })
          heapAxis.setData(heapData)
          heapAxis.createPriceLine({
            price: HEAP_THRESHOLD,
            color: c.heapRise,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            axisLabelTextColor: p.panel,
          })
          heapAxis.attachPrimitive(createHeapLinePrimitive(chart, heapAxis, barTimes, rows, c))
          chart.priceScale('left', paneIdx).applyOptions({scaleMargins})
        }
        // 顶部为具名 HTML 事件轨留出清晰空域（绝不挂无文字色块或 createSeriesMarkers 撑爆 Y 轴）
        chart.priceScale('right', paneIdx).applyOptions({scaleMargins})
      } else if (paneInst.id === 'fish') {
        const showBg = isSeriesOn(paneInst, 'xys0')
        const showTier = fishTierValid && isSeriesOn(paneInst, 'tier')
        const showX1 = isSeriesOn(paneInst, 'xys1')
        const showX2 = isSeriesOn(paneInst, 'xys2')
        let zeroHost: ReturnType<typeof chart.addSeries> | null = null
        if (showBg) {
          const bgHist = chart.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false}, paneIdx)
          const bgData: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const r = rows[i]
            if (r?.xys0 != null) {
              bgData.push({time: barTimes[i], value: r.xys0, color: withAlpha(r.xys0 >= 0 ? p.up : p.down, p.dark ? 0.38 : 0.34)})
            }
          }
          bgHist.setData(bgData)
          zeroHost = bgHist
        }
        if (showTier) {
          const tierHist = chart.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false}, paneIdx)
          const tierData: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const r = rows[i]
            if (r && r.fishLevel !== 0) {
              tierData.push({time: barTimes[i], value: FISH_TIER_HEIGHT[r.fishLevel], color: fishTierColor(r.fishLevel, c)})
            }
          }
          if (tierData.length) tierHist.setData(tierData)
          if (!zeroHost) zeroHost = tierHist
        }
        if (showX1) {
          const x1Data: LineData<Time>[] = []
          const goldMarkers: SeriesMarker<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const r = rows[i]
            if (r?.xys1 != null) {
              x1Data.push({time: barTimes[i], value: r.xys1})
              if (r.fishGold) {
                goldMarkers.push({
                  time: barTimes[i],
                  position: 'belowBar',
                  shape: 'arrowUp',
                  color: c.bullFill,
                  text: '金叉',
                })
              }
            }
          }
          const s = chart.addSeries(LineSeries, {color: c.fastLine, lineWidth: 2, priceLineVisible: false, lastValueVisible: false}, paneIdx)
          s.setData(x1Data)
          if (goldMarkers.length > 0) createSeriesMarkers(s, goldMarkers)
          if (!zeroHost) zeroHost = s
        }
        if (showX2) {
          const x2Data: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (rows[i]?.xys2 != null) x2Data.push({time: barTimes[i], value: rows[i].xys2!})
          const s = chart.addSeries(LineSeries, {color: c.slowLine, lineWidth: 2, priceLineVisible: false, lastValueVisible: false}, paneIdx)
          s.setData(x2Data)
          if (!zeroHost) zeroHost = s
        }
        if (zeroHost) {
          zeroHost.createPriceLine({price: 0, color: withAlpha(p.faint, 0.55), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''})
        }
        chart.priceScale('right', paneIdx).applyOptions({scaleMargins: {top: 0.30, bottom: 0.06}})
      } else if (paneInst.id === 'macd') {
        const pf = {type: 'price' as const, precision: 3, minMove: 0.001}
        const showHist = isSeriesOn(paneInst, 'hist')
        const showDif = isSeriesOn(paneInst, 'dif')
        const showDea = isSeriesOn(paneInst, 'dea')
        let zeroHost: ReturnType<typeof chart.addSeries> | null = null
        if (showHist) {
          const hist = chart.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false, priceFormat: pf}, paneIdx)
          const hData: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const h = std[i]?.macd_hist
            if (h != null) hData.push({time: barTimes[i], value: h, color: withAlpha(h >= 0 ? p.up : p.down, 0.7)})
          }
          hist.setData(hData)
          zeroHost = hist
        }
        if (showDif) {
          const difData: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.macd_dif != null) difData.push({time: barTimes[i], value: std[i].macd_dif!})
          const s = chart.addSeries(LineSeries, {color: c.fastLine, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: pf}, paneIdx)
          s.setData(difData)
          if (!zeroHost) zeroHost = s
        }
        if (showDea) {
          const deaData: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.macd_dea != null) deaData.push({time: barTimes[i], value: std[i].macd_dea!})
          const s = chart.addSeries(LineSeries, {color: c.slowLine, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: pf}, paneIdx)
          s.setData(deaData)
          if (!zeroHost) zeroHost = s
        }
        if (zeroHost) {
          zeroHost.createPriceLine({price: 0, color: withAlpha(p.faint, 0.55), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''})
        }
        chart.priceScale('right', paneIdx).applyOptions({scaleMargins: {top: 0.30, bottom: 0.06}})
      } else if (paneInst.id === 'kdj') {
        const showK = isSeriesOn(paneInst, 'k')
        const showD = isSeriesOn(paneInst, 'd')
        const showJ = isSeriesOn(paneInst, 'j')
        let refHost: ReturnType<typeof chart.addSeries> | null = null
        if (showK) {
          const kData: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.kdj_k != null) kData.push({time: barTimes[i], value: std[i].kdj_k!})
          const s = chart.addSeries(LineSeries, {color: c.fastLine, lineWidth: 1, priceLineVisible: false, lastValueVisible: false}, paneIdx)
          s.setData(kData)
          refHost = s
        }
        if (showD) {
          const dData: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.kdj_d != null) dData.push({time: barTimes[i], value: std[i].kdj_d!})
          const s = chart.addSeries(LineSeries, {color: c.slowLine, lineWidth: 1, priceLineVisible: false, lastValueVisible: false}, paneIdx)
          s.setData(dData)
          if (!refHost) refHost = s
        }
        if (showJ) {
          const jData: LineData<Time>[] = []
          for (let i = 0; i < bars.length; i++) if (std[i]?.kdj_j != null) jData.push({time: barTimes[i], value: std[i].kdj_j!})
          const s = chart.addSeries(LineSeries, {color: c.ma20, lineWidth: 1, priceLineVisible: false, lastValueVisible: false}, paneIdx)
          s.setData(jData)
          if (!refHost) refHost = s
        }
        if (refHost) {
          refHost.createPriceLine({price: 80, color: withAlpha(p.faint, 0.45), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''})
          refHost.createPriceLine({price: 20, color: withAlpha(p.faint, 0.45), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''})
        }
        chart.priceScale('right', paneIdx).applyOptions({scaleMargins: {top: 0.30, bottom: 0.06}})
      }
    })

    const factors = paneStretchFactors(visiblePanes.length)
    const panes = chart.panes()
    for (let i = 0; i < panes.length && i < factors.length; i++) {
      panes[i].setStretchFactor(factors[i])
    }

    const rangeKey = scopeKey ?? `${symbolName}:${klt}`
    const prevSaved = savedRangeRef.current
    // 初始可见根数按容器宽度自适应（目标 ~7px/根），避免 280px 窄卡硬塞 80 根把蜡烛压成针线毛团
    const plotW = Math.max(160, (host.clientWidth || 560) - 62)
    const initBars = Math.max(28, Math.min(80, Math.floor(plotW / 7)))
    chart.timeScale().setVisibleLogicalRange(rangeOnKlineUpdate(prevSaved?.key === rangeKey ? prevSaved : null, bars) ?? {
      from: Math.max(0, bars.length - initBars),
      to: bars.length + 4,
    })

    chartRef.current = chart

    const syncRange = () => {
      syncVolEvents()
      const lr = chart.timeScale().getVisibleLogicalRange()
      if (lr && bars.length > 0) {
        const index = Math.max(0, Math.min(bars.length - 1, Math.floor(lr.from)))
        const category = barCategory(bars[index])
        savedRangeRef.current = {key: rangeKey, from: lr.from, to: lr.to, category, index}
        host.dataset.wbVisibleStart = category
        const denom = Math.max(1, bars.length - 1)
        const start = Math.max(0, Math.min(100, (lr.from / denom) * 100))
        const end = Math.max(start, Math.min(100, (lr.to / denom) * 100))
        onVisibleRangeRef.current?.({start, end})
      }
      syncCursor(chart)
    }

    const measurePaneTops = () => {
      const hostTop = host.getBoundingClientRect().top
      const relativeTops: number[] = []
      for (const pane of panes) {
        const element = pane.getHTMLElement()
        if (!element) return
        relativeTops.push(Math.round(element.getBoundingClientRect().top - hostTop))
      }
      setPaneTops(prev => prev.length === relativeTops.length && prev.every((top, i) => top === relativeTops[i])
        ? prev
        : relativeTops)
    }
    // 副图分隔线改变的是各窗格高度，整个图表容器可能没有变动。
    const paneObserver = new ResizeObserver(measurePaneTops)
    const layoutFrame = requestAnimationFrame(() => {
      for (const pane of panes) {
        const element = pane.getHTMLElement()
        if (element) paneObserver.observe(element)
      }
      measurePaneTops()
      syncRange()
    })
    const timeScale = chart.timeScale()
    let previousFrom = timeScale.getVisibleLogicalRange()?.from ?? null
    let pageTimer: number | undefined
    const scheduleEdgeLoad = (delayMs = 180) => {
      if (applyingRangeRef.current || !onLoadOlderRef.current) return
      pendingEdgeLoadRef.current = rangeKey
      window.clearTimeout(pageTimer)
      pageTimer = window.setTimeout(() => {
        pendingEdgeLoadRef.current = null
        const latest = timeScale.getVisibleLogicalRange()
        if (latest && atKlineHistoryEdge(latest.from)) onLoadOlderRef.current?.()
      }, delayMs)
    }
    // Preserve an interrupted edge load across background data refreshes (e.g. 60s poll).
    if (shouldContinueAtKlineHistoryEdge(previousFrom, pendingEdgeLoadRef.current === rangeKey)) {
      scheduleEdgeLoad(80)
    } else {
      pendingEdgeLoadRef.current = null
    }
    const onRangeChanged = () => {
      syncRange()
      const range = timeScale.getVisibleLogicalRange()
      if (!range) return
      const towardOlder = approachesKlineHistoryEdge(range.from, previousFrom)
      previousFrom = range.from
      if (!atKlineHistoryEdge(range.from)) {
        pendingEdgeLoadRef.current = null
        window.clearTimeout(pageTimer)
      }
      if (!towardOlder) return
      scheduleEdgeLoad(180)
    }
    // When already pinned at the left edge (e.g. after zoom-out or transient retry),
    // dragging right-ward (pulling older bars) may not decrease `from` further.
    let dragStartX: number | null = null
    const onEdgePointerDown = (e: PointerEvent) => {
      dragStartX = panning && e.button === 0 ? e.clientX : null
    }
    const onEdgePointerUp = (e: PointerEvent) => {
      if (dragStartX === null) return
      const movedRight = e.clientX - dragStartX > 24
      dragStartX = null
      if (!movedRight) return
      const range = timeScale.getVisibleLogicalRange()
      if (range && atKlineHistoryEdge(range.from)) scheduleEdgeLoad(80)
    }
    host.addEventListener('pointerdown', onEdgePointerDown)
    window.addEventListener('pointerup', onEdgePointerUp)
    timeScale.subscribeVisibleLogicalRangeChange(onRangeChanged)
    timeScale.subscribeSizeChange(syncRange)

    let hoverFrame: number | null = null
    let nextHover: number | null = null
    const onMove = (param: MouseEventParams<Time>) => {
      nextHover = null
      if (param.point) {
        if (param.sourceEvent) onUserMoveRef.current?.()
        const key = timeKeyOf(param.time)
        if (key != null) nextHover = timeToIdx.get(key) ?? null
      }
      // 跨窗格时图库会先清除旧光标，再上报新位置。同一帧只展示最终位置。
      if (hoverFrame != null) return
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = null
        setHoverIdx(nextHover)
      })
    }
    chart.subscribeCrosshairMove(onMove)

    return () => {
      cancelAnimationFrame(layoutFrame)
      if (hoverFrame != null) cancelAnimationFrame(hoverFrame)
      paneObserver.disconnect()
      window.clearTimeout(pageTimer)
      host.removeEventListener('pointerdown', onEdgePointerDown)
      window.removeEventListener('pointerup', onEdgePointerUp)
      timeScale.unsubscribeVisibleLogicalRangeChange(onRangeChanged)
      timeScale.unsubscribeSizeChange(syncRange)
      chart.unsubscribeCrosshairMove(onMove)
      chart.remove()
      chartRef.current = null
    }
  }, [bars, std, rows, digits, klt, studies, availableOverlays, visiblePanes, perfectVolPane, wma5HeapValid, fishTierValid, themeKey, barTimes, timeToIdx, syncVolEvents, annotations, panning, symbolName, scopeKey, syncCursor])

  // If a left-edge page hit a transient failure and entered cooldown, retry
  // automatically once cooldown ends if the user is still parked at the left edge.
  useEffect(() => {
    if (historyStatus !== 'retry' || !historyAutoRetry || !onLoadOlder) return
    const timer = window.setTimeout(() => {
      const range = chartRef.current?.timeScale().getVisibleLogicalRange()
      if (range && atKlineHistoryEdge(range.from)) onLoadOlderRef.current?.('automatic')
    }, 2150)
    return () => window.clearTimeout(timer)
  }, [historyStatus, historyAutoRetry, onLoadOlder])

  // 响应区间选区「放大」请求
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !zoomRequest || appliedZoomRef.current === zoomRequest || bars.length === 0) return
    appliedZoomRef.current = zoomRequest
    const denom = Math.max(1, bars.length - 1)
    const from = Math.max(0, Math.floor((zoomRequest.start / 100) * denom) - 0.5)
    const to = Math.min(bars.length + 1, Math.ceil((zoomRequest.end / 100) * denom) + 0.5)
    applyingRangeRef.current = true
    try {
      chart.timeScale().setVisibleLogicalRange({from, to})
    } finally {
      applyingRangeRef.current = false
    }
  }, [zoomRequest, bars.length])

  // 响应外部跨图光标同步变化
  useEffect(() => {
    const chart = chartRef.current
    if (chart) syncCursor(chart)
  }, [cursorSyncDay, syncCursor])

  // 框选模式（panning === false）：在 Pane 0 上拖动框选出百分比区间，交给上层弹出「区间统计 / 放大」菜单
  const startBrush = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (panning || !onBrushSelect || e.button !== 0 || bars.length === 0) return
      const host = hostRef.current
      const chart = chartRef.current
      if (!host || !chart) return
      const rect = host.getBoundingClientRect()
      const pane0H = chart.panes()[0]?.getHeight() ?? rect.height
      const ts = chart.timeScale()
      const minX = chart.priceScale('left').width()
      const maxX = minX + ts.width()
      const y0 = e.clientY - rect.top
      const x0 = e.clientX - rect.left
      if (y0 < 0 || y0 > pane0H || x0 < minX || x0 > maxX) return
      e.preventDefault()
      const target = e.currentTarget
      target.setPointerCapture(e.pointerId)
      const clampX = (clientX: number) => Math.max(minX, Math.min(maxX, clientX - rect.left))
      let curX = x0
      setBrushBox({left: x0, width: 0, top: 0, height: pane0H})

      const onMove = (ev: PointerEvent) => {
        curX = clampX(ev.clientX)
        setBrushBox({left: Math.min(x0, curX), width: Math.abs(curX - x0), top: 0, height: pane0H})
      }
      const onUp = (ev: PointerEvent) => {
        target.removeEventListener('pointermove', onMove)
        target.removeEventListener('pointerup', onUp)
        target.removeEventListener('pointercancel', onUp)
        const x1 = clampX(ev.clientX)
        setBrushBox(null)
        if (Math.abs(x1 - x0) < 6) return
        const l0 = ts.coordinateToLogical(Math.min(x0, x1) - minX)
        const l1 = ts.coordinateToLogical(Math.max(x0, x1) - minX)
        if (l0 == null || l1 == null) return
        const denom = Math.max(1, bars.length - 1)
        const start = Math.max(0, Math.min(100, (l0 / denom) * 100))
        const end = Math.max(start, Math.min(100, (l1 / denom) * 100))
        if (end <= start) return
        const menuLeft = Math.max(8, Math.min(rect.width - 108, Math.max(x0, x1) - 46))
        const menuTop = Math.max(8, Math.min(pane0H - 72, y0))
        onBrushSelect({start, end, left: menuLeft, top: menuTop})
      }
      target.addEventListener('pointermove', onMove)
      target.addEventListener('pointerup', onUp)
      target.addEventListener('pointercancel', onUp)
    },
    [panning, onBrushSelect, bars.length],
  )

  const syncIdx = hoverIdx == null && cursorSyncDay ? bars.findIndex(b => b.day === cursorSyncDay) : -1
  const activeIdx =
    hoverIdx != null && hoverIdx < bars.length
      ? hoverIdx
      : syncIdx >= 0
        ? syncIdx
        : bars.length - 1
  const bar = activeIdx >= 0 ? bars[activeIdx] : null
  const prevBar = activeIdx > 0 ? bars[activeIdx - 1] : null
  const displayPct =
    bar?.pct != null
      ? bar.pct
      : bar && prevBar && prevBar.close > 0
        ? ((bar.close - prevBar.close) / prevBar.close) * 100
        : null
  const pt = activeIdx >= 0 ? std[activeIdx] : null
  const row = activeIdx >= 0 ? rows[activeIdx] : null
  const lowTurn = medianTurnover != null && medianTurnover < 1.5
  const {p: pal, c: col} = legendColors

  const renderOverlaySeries = (ov: OverlayInstance) => {
    if (!bar) return null
    if (ov.id === 'ma') {
      return (
        <>
          <SeriesChip label="MA5" value={fmtPrice(bar.ma5, digits)} color={col.ma5} on={isSeriesOn(ov, 'ma5')} onClick={() => onToggleOverlaySeries('ma', 'ma5')} />
          <SeriesChip label="MA10" value={fmtPrice(bar.ma10, digits)} color={col.ma10} on={isSeriesOn(ov, 'ma10')} onClick={() => onToggleOverlaySeries('ma', 'ma10')} />
          <SeriesChip label="MA20" value={fmtPrice(bar.ma20, digits)} color={col.ma20} on={isSeriesOn(ov, 'ma20')} onClick={() => onToggleOverlaySeries('ma', 'ma20')} />
          <SeriesChip label="MA30" value={fmtPrice(bar.ma30, digits)} color={col.ma30} on={isSeriesOn(ov, 'ma30')} onClick={() => onToggleOverlaySeries('ma', 'ma30')} />
          <SeriesChip label="MA60" value={fmtPrice(bar.ma60, digits)} color={col.ma60} on={isSeriesOn(ov, 'ma60')} onClick={() => onToggleOverlaySeries('ma', 'ma60')} />
        </>
      )
    }
    if (ov.id === 'boll') {
      return (
        <>
          <SeriesChip label="BOLL·上" value={fmtPrice(pt?.boll_upper ?? null, digits)} color={col.bollBand} textColor={col.bearInk} swatch="dashed" on={isSeriesOn(ov, 'upper')} onClick={() => onToggleOverlaySeries('boll', 'upper')} />
          <SeriesChip label="BOLL·中" value={fmtPrice(pt?.boll_mid ?? null, digits)} color={col.fastLine} on={isSeriesOn(ov, 'mid')} onClick={() => onToggleOverlaySeries('boll', 'mid')} />
          <SeriesChip label="BOLL·下" value={fmtPrice(pt?.boll_lower ?? null, digits)} color={col.bollBand} textColor={col.bearInk} swatch="dashed" on={isSeriesOn(ov, 'lower')} onClick={() => onToggleOverlaySeries('boll', 'lower')} />
        </>
      )
    }
    if (ov.id === 'tdSignal') {
      return (
        <>
          <SeriesChip label="顶·黄K" color={col.bullFill} borderColor={col.bullStroke} textColor={col.bullInk} swatch="box" on={isSeriesOn(ov, 'yellow')} onClick={() => onToggleOverlaySeries('tdSignal', 'yellow')} title="原式顶·黄K（MA5/MA10 多头启动锁存，暖金，点击显隐）" />
          <SeriesChip label="底·蓝K" color={col.bearFill} borderColor={col.bearStroke} textColor={col.bearInk} swatch="box" on={isSeriesOn(ov, 'orange')} onClick={() => onToggleOverlaySeries('tdSignal', 'orange')} title="原式底·蓝K（死叉空头锁存，海蓝，点击显隐）" />
          <SeriesChip label="底确认" color={col.confirmDot} swatch="dot" on={isSeriesOn(ov, 'confirm')} onClick={() => onToggleOverlaySeries('tdSignal', 'confirm')} title="蓝转出且站稳 MA20 上行（橙点，点击显隐）" />
          <SeriesChip label="黄转出" color={col.exitMark} swatch="arrowDown" on={isSeriesOn(ov, 'yellowOut')} onClick={() => onToggleOverlaySeries('tdSignal', 'yellowOut')} title="顶·黄K 跌破转出警示（玫红向下箭头，点击显隐）" />
          <SeriesChip label="弱反抽" color={col.weakRec} swatch="dot" on={isSeriesOn(ov, 'weakRec')} onClick={() => onToggleOverlaySeries('tdSignal', 'weakRec')} />
          <LegendNote value={row?.tdText || '—'} className="pl-1 font-medium" />
        </>
      )
    }
    if (ov.id === 'boxZ') {
      const boxNote = row?.boxText
      return (
        <>
          <SeriesChip label="◆共振" color={pal.up} swatch="arrowUp" on={isSeriesOn(ov, 'resonance')} onClick={() => onToggleOverlaySeries('boxZ', 'resonance')} title="横盘窄箱+五线粘合放量突破（红色上箭头，点击显隐）" />
          <SeriesChip label="☆突破" color={col.bullInk} swatch="arrowUp" on={isSeriesOn(ov, 'breakout')} onClick={() => onToggleOverlaySeries('boxZ', 'breakout')} title="15日窄箱放量突破（金色上箭头，点击显隐）" />
          <SeriesChip label="冻结上轨" value={fmtPrice(row?.frozenUpper ?? null, digits)} color={col.boxFrozen} swatch="dashed" on={isSeriesOn(ov, 'frozen')} onClick={() => onToggleOverlaySeries('boxZ', 'frozen')} />
          <QuoteReadout label="箱幅" value={row?.boxWidthPct != null ? `${row.boxWidthPct.toFixed(1)}%` : '—'} className="pl-1 text-faint" />
          <LegendNote value={boxNote === '—' ? '' : boxNote ?? ''} className="text-faint" />
        </>
      )
    }
    return null
  }

  const renderPaneSeries = (paneInst: PaneInstance) => {
    if (!bar) return null
    if (paneInst.id === 'vol') {
      return (
        <>
          <SeriesChip label="成交量" value={fmtHandsVal(bar.volume)} valueKind="volume" color={pal.up} swatch="box" on={isSeriesOn(paneInst, 'vol')} onClick={() => onTogglePaneSeries('vol', 'vol')} />
          <SeriesChip label="均量MA5" value={fmtHandsVal(pt?.vol_ma5)} valueKind="volume" color={col.ma5} on={isSeriesOn(paneInst, 'ma5')} onClick={() => onTogglePaneSeries('vol', 'ma5')} />
          <SeriesChip label="均量MA10" value={fmtHandsVal(pt?.vol_ma10)} valueKind="volume" color={col.slowLine} on={isSeriesOn(paneInst, 'ma10')} onClick={() => onTogglePaneSeries('vol', 'ma10')} />
        </>
      )
    }
    if (paneInst.id === 'perfectVol') {
      const heap = row?.heapWma5
      const heapMissing = row?.heapStatus === 'missing' ? '缺成交额' : '历史不足'
      const dailyOnly = periodGuard.isDaily ? '口径不适用' : '仅日线'
      const heapText = heap != null ? `${heap.toFixed(2)}×${row?.heapWma5Up ? '↑' : '↓'}` : heapMissing
      const heapColor = row?.isHeapWma5 ? (row.heapWma5Up ? col.heapRise : col.heapFall) : col.heapBase
      return (
        <>
          <SeriesChip
            label="量能柱"
            value={bar.volume == null ? '缺成交量' : row?.volText ?? '—'}
            valueKind="status"
            color={pal.up}
            swatch="box"
            on={isSeriesOn(paneInst, 'bars')}
            onClick={() => onTogglePaneSeries('perfectVol', 'bars')}
            title="纯净红绿两阶：淡=常规量/放量阴线 · 极淡灰=缩倍量 · 实色=仅二/五倍量与黄K放量阴线（点击显隐）"
          />
          {row?.predictedVolume != null && Number.isFinite(row.predictedVolume) && (
            <QuoteReadout label="预估量" value={fmtHandsVal(row.predictedVolume)} className="pl-0.5 text-muted" valueClassName="w-auto text-fg" />
          )}
          <SeriesChip
            label="事件轨"
            color={pal.text}
            swatch="tag"
            on={isSeriesOn(paneInst, 'marks')}
            onClick={() => onTogglePaneSeries('perfectVol', 'marks')}
            title="柱顶具名事件标签（直接写明：250日量王 / 五倍量 / 黄K放量阴 / 假阴真阳，点击显隐）"
          />
          <SeriesChip
            label="WMA5堆量"
            value={periodGuard.wma5HeapValid ? heapText : dailyOnly}
            valueKind="status"
            color={periodGuard.wma5HeapValid ? heapColor : col.heapIdle}
            swatch={row?.isHeapWma5 && !row.heapWma5Up ? 'dashed' : 'line'}
            on={periodGuard.wma5HeapValid && isSeriesOn(paneInst, 'wma5')}
            onClick={() => onTogglePaneSeries('perfectVol', 'wma5')}
            title={
              periodGuard.wma5HeapValid
                ? `${heap == null ? heapMissing + ' · ' : ''}WMA5(成交额) ÷ 250日均额。左轴倍数，超过2.0×时上行实线、退坡虚线（点击显隐）`
                : periodGuard.note ?? 'WMA5 堆量适用真实日线成交额'
            }
          />
        </>
      )
    }
    if (paneInst.id === 'fish') {
      const f2 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2))
      const cys = row?.cys13
      const cysMissing = row?.cysStatus === 'missing'
        ? (bar.volume == null ? '缺成交量' : '缺成交均价')
        : row?.cysStatus === 'not-applicable' ? row.fishText : 'CYS历史不足'
      const cysText = cys == null ? cysMissing : `CYS ${cys >= 0 ? '+' : ''}${cys.toFixed(2)}%`
      const estimateNote = row?.cysEstimated ? 'CYS 包含按成交量额换算的均价' : ''
      const tierNote = row?.fishTierStatus === 'missing' && cys != null ? '缺换手率'
        : row?.fishTierStatus === 'warming' && cys != null ? '换手历史不足' : ''
      const fishStatus = row ? displayFishStatus(row) : ''
      const currentTierColor = periodGuard.fishTierValid && row?.fishLevel ? fishTierColor(row.fishLevel, col) : undefined
      const fishNote = [fishStatus, tierNote, periodGuard.fishTierValid && lowTurn && cys != null ? '低换手看CYS' : '']
        .filter(Boolean).join(' · ')
      return (
        <>
          <SeriesChip label="动量柱" color={pal.up} swatch="box" on={isSeriesOn(paneInst, 'xys0')} onClick={() => onTogglePaneSeries('fish', 'xys0')} />
          {periodGuard.priceBasis !== 'index' && periodGuard.priceBasis !== 'board' && <SeriesChip
            label="四档叠柱"
            value={periodGuard.fishTierValid ? cysText : periodGuard.isDaily ? '口径不适用' : '仅日线'}
            valueKind="wide"
            color={currentTierColor ?? col.heapIdle}
            borderColor={currentTierColor}
            textColor={periodGuard.fishTierValid ? col.bullInk : pal.text}
            swatch="box"
            on={periodGuard.fishTierValid && isSeriesOn(paneInst, 'tier')}
            onClick={() => onTogglePaneSeries('fish', 'tier')}
            title={
              periodGuard.fishTierValid
                ? [cysText, currentTierColor ? fishStatus : '', estimateNote, tierNote, 'CYS13>5 且13日平滑换手越过1.8/2.1/3.8/6.1%，叠加定高0.5/1/1.5/2的四档柱（点击显隐）'].filter(Boolean).join(' · ')
                : periodGuard.note ?? '四档叠柱适用真实日线换手'
            }
          />}
          <SeriesChip label="XYS1" value={f2(row?.xys1)} color={col.fastLine} on={isSeriesOn(paneInst, 'xys1')} onClick={() => onTogglePaneSeries('fish', 'xys1')} />
          <SeriesChip label="XYS2" value={f2(row?.xys2)} color={col.slowLine} on={isSeriesOn(paneInst, 'xys2')} onClick={() => onTogglePaneSeries('fish', 'xys2')} />
          <LegendNote value={!periodGuard.fishTierValid && cys != null ? `${fishNote} · ${cysText}` : fishNote} className="hidden text-faint @min-[540px]:block" />
        </>
      )
    }
    if (paneInst.id === 'macd') {
      const f3 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(3))
      return (
        <>
          <SeriesChip label="MACD柱" value={f3(pt?.macd_hist)} color={pal.up} swatch="box" on={isSeriesOn(paneInst, 'hist')} onClick={() => onTogglePaneSeries('macd', 'hist')} />
          <SeriesChip label="DIF" value={f3(pt?.macd_dif)} color={col.fastLine} on={isSeriesOn(paneInst, 'dif')} onClick={() => onTogglePaneSeries('macd', 'dif')} />
          <SeriesChip label="DEA" value={f3(pt?.macd_dea)} color={col.slowLine} on={isSeriesOn(paneInst, 'dea')} onClick={() => onTogglePaneSeries('macd', 'dea')} />
        </>
      )
    }
    if (paneInst.id === 'kdj') {
      const f1 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(1))
      return (
        <>
          <SeriesChip label="K" value={f1(pt?.kdj_k)} color={col.fastLine} on={isSeriesOn(paneInst, 'k')} onClick={() => onTogglePaneSeries('kdj', 'k')} />
          <SeriesChip label="D" value={f1(pt?.kdj_d)} color={col.slowLine} on={isSeriesOn(paneInst, 'd')} onClick={() => onTogglePaneSeries('kdj', 'd')} />
          <SeriesChip label="J" value={f1(pt?.kdj_j)} color={col.ma20} on={isSeriesOn(paneInst, 'j')} onClick={() => onTogglePaneSeries('kdj', 'j')} />
        </>
      )
    }
    return null
  }

  return (
    <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
      {/* ── 信息分层区（画布上方独立文档流，绝不遮挡 K 线与节点标！） ── */}
      {bar && (
        <div className="flex flex-none flex-col border-b border-inner bg-panel">
          {/* Layer A：纯净 OHLCV 报价基准行 */}
          <div className="wb-scroll-x flex flex-nowrap items-baseline gap-x-2.5 overflow-x-auto whitespace-nowrap px-3.5 py-1 text-[11px] [scrollbar-width:none]">
            <span title={symbolName} className="max-w-[12em] flex-none truncate font-semibold text-fg">{symbolName}</span>
            <span className={cn('num flex-none whitespace-nowrap text-faint', isMinutePeriod(klt) ? 'w-[16ch]' : 'w-[10ch]')}>
              {bar.time ? `${bar.day} ${bar.time}` : bar.day}
            </span>
            <QuoteReadout label="开" value={fmtPrice(bar.open, digits)} valueClassName="text-fg" />
            <QuoteReadout label="高" value={fmtPrice(bar.high, digits)} className="hidden @min-[360px]:inline-flex" valueClassName="text-up" />
            <QuoteReadout label="低" value={fmtPrice(bar.low, digits)} className="hidden @min-[360px]:inline-flex" valueClassName="text-down" />
            <QuoteReadout label="收" value={fmtPrice(bar.close, digits)} valueClassName={cn('font-semibold', dirClass(displayPct))} />
            <QuoteReadout value={fmtPct(displayPct)} valueClassName={cn('font-semibold', dirClass(displayPct))} />
            <QuoteReadout label="振" value={bar.amp == null ? '—' : `${bar.amp.toFixed(2)}%`} className="hidden text-faint @min-[480px]:inline-flex" />
            {periodGuard.priceBasis !== 'index' && periodGuard.priceBasis !== 'board' && periodGuard.priceBasis !== 'etf' && <QuoteReadout label="换" value={bar.turnover == null ? '—' : `${bar.turnover.toFixed(2)}%`} className="hidden text-faint @min-[540px]:inline-flex" />}
            <QuoteReadout label="额" value={fmtMoney(bar.amount)} className="hidden text-faint @min-[640px]:inline-flex" valueClassName="w-[10ch]" />
          </div>

          {/* Layer B：主图叠加图例带（每项内部子线/色块皆可单击显隐，所见即所点） */}
          {availableOverlays.length > 0 && (
            <div className="flex flex-col gap-0.5 border-t border-row-line bg-tile/45 px-3.5 py-1">
              {availableOverlays.map(ov => {
                const spec = OVERLAY_BY_ID[ov.id]
                return (
                  <div
                    key={ov.id}
                    className={cn(
                      'group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-[10.5px]',
                      !ov.visible && 'opacity-50',
                    )}
                  >
                    <div className="wb-scroll-x flex min-w-0 flex-nowrap items-center gap-x-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
                      <span className="mr-0.5 flex-none whitespace-nowrap font-semibold text-muted">{spec.shortName}</span>
                      {renderOverlaySeries(ov)}
                    </div>
                    <span
                      className={cn(
                        'inline-flex items-center gap-0.5 transition-opacity duration-150',
                        !ov.visible ? 'opacity-100' : 'opacity-30 group-hover:opacity-100 group-focus-within:opacity-100',
                      )}
                    >
                      <button
                        type="button"
                        className={MICRO_BTN}
                        title={ov.visible ? `隐藏整组 ${spec.shortName}` : `显示整组 ${spec.shortName}`}
                        onClick={() => onToggleOverlayVisible(ov.id, !ov.visible)}
                      >
                        {ov.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                      </button>
                      <button
                        type="button"
                        className={MICRO_BTN}
                        title={`移除 ${spec.shortName}`}
                        onClick={() => onRemoveOverlay(ov.id)}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ── 图表画布区（Pane 0 纯净 K 线 + Pane 1..M 可拖拽多副图） ── */}
      <div
        className={cn('relative min-h-0 flex-1', !panning && 'cursor-crosshair')}
        onPointerDown={startBrush}
      >
        <div
          ref={hostRef}
          className="h-full w-full"
          data-wb-kline-canvas
          data-wb-loaded-bars={bars.length}
          data-wb-oldest-bar={bars[0] && barCategory(bars[0])}
          data-wb-history={historyStatus}
          aria-label={`${symbolName} ${periodName(klt)} K 线图`}
          role="img"
        />
        {/* 框选高亮区（仅框选模式拖动时显示） */}
        {brushBox && (
          <div
            data-wb-sel
            style={{left: brushBox.left, width: brushBox.width, top: brushBox.top, height: brushBox.height}}
            className="pointer-events-none absolute z-20 rounded-[2px] border border-accent bg-accent/10"
          />
        )}
        {/* 多图同步光标竖线（chart.syncCursor） */}
        {syncCursorX != null && hoverIdx == null && (
          <div
            aria-hidden
            style={{left: syncCursorX}}
            className="pointer-events-none absolute inset-y-0 z-10 w-px border-l border-dashed border-accent/70"
          />
        )}

        {/* Pane 1..M：每个可见副图顶部独立可点击图例栏（精确锚定，不压曲线） */}
        {visiblePanes.map((paneInst, slot) => {
          const topPx = paneTops[slot + 1]
          if (topPx == null) return null
          const spec = PANE_BY_ID[paneInst.id]
          const fullIdx = studies.panes.findIndex(x => x.id === paneInst.id)
          return (
            <div
              key={paneInst.id}
              style={{top: topPx + 2}}
              className="pointer-events-none absolute left-2 right-16 z-10 flex items-center"
            >
              <div className="group pointer-events-auto flex min-w-0 max-w-full items-center gap-1 rounded-[5px] bg-panel/90 px-1.5 py-0.5 text-[10.5px] backdrop-blur-[2px]">
                <span className="mr-0.5 flex-none whitespace-nowrap font-semibold text-muted">{spec.shortName}</span>
                <div className="wb-scroll-x flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
                  {renderPaneSeries(paneInst)}
                </div>
                <span className="inline-flex flex-none items-center gap-0.5 pl-1 opacity-30 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                  {studies.panes.length > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={fullIdx <= 0}
                        className={MICRO_BTN}
                        title="副图上移"
                        onClick={() => onMovePane(paneInst.id, -1)}
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        disabled={fullIdx >= studies.panes.length - 1}
                        className={MICRO_BTN}
                        title="副图下移"
                        onClick={() => onMovePane(paneInst.id, 1)}
                      >
                        <ArrowDown size={11} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={MICRO_BTN}
                    title="暂时隐藏此副图（释放空间）"
                    onClick={() => onTogglePaneVisible(paneInst.id, false)}
                  >
                    <Eye size={11} />
                  </button>
                  <button
                    type="button"
                    className={MICRO_BTN}
                    title="移除此副图"
                    onClick={() => onRemovePane(paneInst.id)}
                  >
                    <X size={11} />
                  </button>
                </span>
              </div>
            </div>
          )
        })}

        {/* 完美量能 · 具名事件轨（直接写明事件中文词，精确锚定到每根柱的 X 坐标，零猜谜色块、零 Y 轴撑爆） */}
        {(() => {
          const pvSlot = visiblePanes.findIndex(p => p.id === 'perfectVol')
          const pvTop = pvSlot >= 0 ? paneTops[pvSlot + 1] : null
          if (pvTop == null || !showVolEvents || volEventPills.length === 0) return null
          return (
            <div
              style={{top: pvTop + 23}}
              className="pointer-events-none absolute left-0 right-16 z-10 h-[20px] overflow-hidden"
            >
              {volEventPills.map(ev => {
                const ink =
                  ev.tone === 'gold'
                    ? col.bullInk
                    : ev.tone === 'up'
                      ? pal.up
                      : ev.tone === 'down'
                        ? pal.down
                        : col.anomaly
                const bg =
                  ev.tone === 'gold'
                    ? withAlpha(col.bullFill, pal.dark ? 0.20 : 0.24)
                    : withAlpha(ink, pal.dark ? 0.18 : 0.11)
                return (
                  <div
                    key={ev.idx}
                    title={ev.detail}
                    style={{left: ev.x}}
                    className="pointer-events-auto absolute top-0 flex -translate-x-1/2 flex-col items-center"
                  >
                    <span
                      style={{
                        color: ink,
                        backgroundColor: bg,
                        borderColor: withAlpha(ink, pal.dark ? 0.42 : 0.34),
                      }}
                      className="whitespace-nowrap rounded-[4px] border px-1 py-[0.5px] text-[10px] font-medium leading-tight"
                    >
                      {ev.label}
                    </span>
                    <i
                      aria-hidden
                      style={{backgroundColor: withAlpha(ink, 0.55)}}
                      className="h-[3px] w-[1px]"
                    />
                  </div>
                )
              })}
            </div>
          )
        })()}
      </div>

      {/* 已临时隐藏的副图收纳条 */}
      {hiddenPanes.length > 0 && (
        <div className="flex flex-none flex-wrap items-center gap-1.5 border-t border-inner bg-tile/60 px-3 py-1 text-[10.5px] text-faint">
          <span>已隐藏副图：</span>
          {hiddenPanes.map(p => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded bg-panel px-1.5 py-0.5 text-muted ring-1 ring-line-soft"
            >
              <span>{PANE_BY_ID[p.id].shortName}</span>
              <button
                type="button"
                className={MICRO_BTN}
                title="恢复显示此副图"
                onClick={() => onTogglePaneVisible(p.id, true)}
              >
                <Eye size={11} />
              </button>
              <button
                type="button"
                className={MICRO_BTN}
                title="移除此副图"
                onClick={() => onRemovePane(p.id)}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
