import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {ArrowDown, ArrowUp, Eye, EyeOff, Settings2, X} from 'lucide-react'
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfoProvider,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts'
import {chartPalette, withAlpha} from '../../lib/chartTheme'
import {cn} from '../../lib/cn'
import {dirClass, fmtMoney, fmtPct, fmtPrice} from '../../lib/format'
import {createLwcCoordAdapter, type LwcCoordApi} from '../../lib/lwcCoordAdapter'
import type {CustomIndicatorSpecWire, EvalCustomIndicatorResultWire} from '../../core/screenerWire'
import {useStore} from '../../core/store'
import {isMinutePeriod, type Period} from '../dayk/period'
import {approachesKlineHistoryEdge, type KlineHistoryRequestCause} from '../dayk/historyPagination'
import type {SourceIndicatorRow} from '../../core/sourceIndicatorTypes'
import {displayFishStatus, sourceStudyAvailable, type SourcePeriodGuard} from '../klineTemplate/klineEngine'
import type {KlineTemplateBar} from '../klineTemplate/projection'
import {paneStretchFactors} from '../klineTemplate/registry'
import {
  activePredictedVolumeTarget,
  applyPredictedVolumeAutoscale,
  createHeapLinePrimitive,
  createPredictedVolumePrimitive,
  deriveStudyColors,
  fishTierColor,
  latestValidVolumeTarget,
  volBarColor,
} from '../klineTemplate/studyPalette'
import {mainPaneScaleMargins} from './drawingGeometry'
import {IndicatorGlossaryTip} from './IndicatorGlossaryTip'
import {
  indicatorRegistryStore,
  lookupStudyGlossaryTip,
  termGlossaryToTipEntry,
} from './customIndicatorStore'
import {CUSTOM_INDICATOR_COLOR_TOKENS, type CustomIndicatorColor} from './customIndicatorTypes'
import {
  PRO_STUDY_BY_ID,
  computeBarCountdown,
  computeHeikinAshi,
  type CandleStyle,
  type PriceScaleModeId,
  type ProChartStudyState,
  type ProOverlayId,
  type ProPaneId,
  type ProStudyId,
} from './extendedIndicators'

// 超级图表专属 Lightweight Charts 5.2 专业底座（独立于 klineTemplate，零冲突）：
//  - 4 种 K 线样式（标准蜡烛 / 空心阳线 / 收盘折线 / Heikin Ashi 平均 K）
//  - 3 种价格坐标（普通 / 百分比 % / 对数 Log）+ 自动缩放开关
//  - 全宽现价虚线 + A 股交易时段收盘倒计时
//  - 24 个高频指标（10 主图叠加 + 14 副图，含观澜 4 组原式），全部支持自定义参数与两级显隐
//  - 主图同屏叠加对比曲线（最多 3 只）
//  - 原生 0px 像素级坐标桥接 ChartCoordApi，画线/手柄/缺口/极值在缩放、对数轴与纵轴拖拽时零漂移。

export type ChartCoordApi = LwcCoordApi

export interface InChartCompareSeries {
  code: string
  name: string
  colorToken: string
  bars: readonly {day: string; time?: string; close: number}[]
}

export interface SuperchartCanvasProps {
  lines: import('../klineTemplate/projection').Lines
  symbolName: string
  klt: Period
  bars: readonly KlineTemplateBar[]
  rows: readonly SourceIndicatorRow[]
  periodGuard: SourcePeriodGuard
  digits: number
  studies: ProChartStudyState
  themeKey: string
  candleStyle: CandleStyle
  priceScaleMode: PriceScaleModeId
  autoScale: boolean
  autoScaleNonce?: number
  showPriceLine: boolean
  showCountdown: boolean
  showGrid?: boolean
  transparentBg?: boolean
  compareSeries?: readonly InChartCompareSeries[]
  cursorSyncDay?: string | null
  panning?: boolean
  brushActive?: boolean
  zoomRequest?: {start: number; end: number; nonce: number} | null
  onVisibleRangeChange?: (view: {start: number; end: number}) => void
  onHoverDayChange?: (dayKey: string | null) => void
  onManualScale?: () => void
  onLoadOlder?: (cause?: KlineHistoryRequestCause) => void
  historyStatus?: 'loading' | 'done' | 'retry'
  onBrushSelect?: (sel: {start: number; end: number; x: number; y: number}) => void
  onCoordApiReady?: (api: ChartCoordApi | null) => void
  onToggleOverlayVisible: (id: ProOverlayId, visible: boolean) => void
  onToggleOverlaySeries: (id: ProOverlayId, key: string) => void
  onRemoveOverlay: (id: ProOverlayId) => void
  onTogglePaneVisible: (id: ProPaneId, visible: boolean) => void
  onTogglePaneSeries: (id: ProPaneId, key: string) => void
  onMovePane: (id: ProPaneId, dir: -1 | 1) => void
  onRemovePane: (id: ProPaneId) => void
  onOpenStudySettings?: (id: ProStudyId) => void
  customResults?: readonly EvalCustomIndicatorResultWire[]
  customSpecsById?: ReadonlyMap<string, CustomIndicatorSpecWire>
  triggerDate?: string | null
  replayActive?: boolean
  onEditCustomIndicator?: (id: string) => void
  onRemoveCustomIndicator?: (id: string) => void
}

const HEAP_THRESHOLD = 2
const FISH_TIER_HEIGHT = [0, 0.5, 1, 1.5, 2] as const

/** 将高亮填充色映射到可读文字墨色（浅底白面保证 WCAG AA，深底自动取明快高对比版）。 */
function legendInkToken(token: string): string {
  if (token === '--chart-k-bull-fill') return '--chart-k-bull-ink'
  if (token === '--chart-k-sky' || token === '--chart-k-bear-fill') return '--chart-k-bear-ink'
  return token
}

function readCssToken(token: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback
  const val = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  return val || fallback
}

function resolveColorToken(token: string, fallback: string): string {
  if (token.startsWith('--')) return readCssToken(token, fallback)
  if (token.startsWith('var(')) {
    const inner = token.slice(4, -1).trim()
    return readCssToken(inner, fallback)
  }
  return token || fallback
}

function fmtHandsVal(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (Math.abs(v) >= 1e8) return `${(v / 1e8).toFixed(2)}亿`
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(2)}万`
  return `${Math.round(v)}手`
}

function fmtHandsAxis(v: number): string {
  if (!Number.isFinite(v)) return ''
  const abs = Math.abs(v)
  if (abs === 0) return '0'
  if (abs >= 1e8) return `${(v / 1e8).toFixed(1)}亿`
  if (abs >= 1e4) return `${(v / 1e4).toFixed(abs >= 1e6 ? 0 : 1)}万`
  return `${Math.round(v)}`
}

function barStampKey(b: {day: string; time?: string}): string {
  return b.time ? `${b.day} ${b.time}` : b.day
}


function findSyncBarIndex(bars: readonly KlineTemplateBar[], targetKey: string): number {
  if (!targetKey || bars.length === 0) return -1
  // 1. 精确时间戳匹配（分钟 ↔ 分钟 或 日 ↔ 日）
  for (let i = 0; i < bars.length; i++) {
    if (barStampKey(bars[i]!) === targetKey) return i
  }
  // 2. 日期精确匹配（如分钟图悬停 YYYY-MM-DD HH:MM，同步到日K YYYY-MM-DD）
  const targetDay = targetKey.slice(0, 10)
  for (let i = bars.length - 1; i >= 0; i--) {
    if (bars[i]!.day.slice(0, 10) === targetDay) return i
  }
  // 3. 跨周期最近匹配（如日K周二同步到周K/月K：取首个 >= targetDay 且间隔 <= 7天，或最后 <= targetDay）
  let lastLe = -1
  for (let i = 0; i < bars.length; i++) {
    const d = bars[i]!.day.slice(0, 10)
    if (d <= targetDay) lastLe = i
    else {
      // 周/月线常以该周期末交易日标日，若 targetDay 落在该周/月内（距离下一个标日 <= 7 天/同月），对齐该根
      if (d.slice(0, 7) === targetDay.slice(0, 7)) return i
      break
    }
  }
  return lastLe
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

function isOn(inst: {visible: boolean; series: Record<string, boolean>} | undefined, key: string): boolean {
  if (!inst || !inst.visible) return false
  return inst.series[key] !== false
}

export function SuperchartCanvas({
  symbolName,
  klt,
  bars,
  rows,
  lines,
  periodGuard,
  digits,
  studies,
  themeKey,
  candleStyle,
  priceScaleMode,
  autoScale,
  autoScaleNonce = 0,
  showPriceLine,
  showCountdown,
  showGrid = true,
  transparentBg = false,
  compareSeries = [],
  cursorSyncDay = null,
  panning = true,
  brushActive = false,
  zoomRequest = null,
  onVisibleRangeChange,
  onHoverDayChange,
  onManualScale,
  onLoadOlder,
  historyStatus,
  onBrushSelect,
  onCoordApiReady,
  onToggleOverlayVisible,
  onToggleOverlaySeries,
  onRemoveOverlay,
  onTogglePaneVisible,
  onTogglePaneSeries,
  onMovePane,
  onRemovePane,
  onOpenStudySettings,
  customResults = [],
  customSpecsById,
  triggerDate = null,
  replayActive = false,
  onEditCustomIndicator,
  onRemoveCustomIndicator,
}: SuperchartCanvasProps) {
  const glossaryList = useStore(indicatorRegistryStore, s => s.glossary)
  const customOverlays = useMemo(
    () => customResults.filter(r => r.kind === 'overlay'),
    [customResults],
  )
  const customPanes = useMemo(
    () => customResults.filter(r => r.kind !== 'overlay'),
    [customResults],
  )
  const outerRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const mainSeriesRef = useRef<ISeriesApi<'Candlestick' | 'Area'> | null>(null)
  const savedRangeRef = useRef<{key: string; firstKey: string; from: number; to: number; count: number} | null>(null)
  const appliedZoomNonceRef = useRef<number | null>(null)
  const onVisibleRangeRef = useRef(onVisibleRangeChange)
  const onHoverDayRef = useRef(onHoverDayChange)
  const onManualScaleRef = useRef(onManualScale)
  const onLoadOlderRef = useRef(onLoadOlder)
  const cursorSyncDayRef = useRef(cursorSyncDay)
  const onCoordReadyRef = useRef(onCoordApiReady)
  const panningRef = useRef(panning)
  const priceScaleModeRef = useRef(priceScaleMode)
  const autoScaleRef = useRef(autoScale)
  onVisibleRangeRef.current = onVisibleRangeChange
  onHoverDayRef.current = onHoverDayChange
  onManualScaleRef.current = onManualScale
  onLoadOlderRef.current = onLoadOlder
  cursorSyncDayRef.current = cursorSyncDay
  onCoordReadyRef.current = onCoordApiReady
  panningRef.current = panning
  priceScaleModeRef.current = priceScaleMode
  autoScaleRef.current = autoScale

  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [paneTops, setPaneTops] = useState<number[]>([0])
  const [syncCursorX, setSyncCursorX] = useState<number | null>(null)
  const [brushBox, setBrushBox] = useState<{left: number; width: number; top: number; height: number} | null>(null)
  const [countdown, setCountdown] = useState<string | null>(() => computeBarCountdown(klt))

  useEffect(() => {
    if (!showCountdown) { setCountdown(null); return }
    setCountdown(computeBarCountdown(klt))
    const id = window.setInterval(() => setCountdown(computeBarCountdown(klt)), 1000)
    return () => window.clearInterval(id)
  }, [klt, showCountdown])

  const availableOverlays = useMemo(
    () => studies.overlays.filter(o => sourceStudyAvailable(o.id, periodGuard)),
    [studies.overlays, periodGuard],
  )
  const availablePanes = useMemo(
    () => studies.panes.filter(p => sourceStudyAvailable(p.id, periodGuard)),
    [studies.panes, periodGuard],
  )
  const visiblePanes = useMemo(() => availablePanes.filter(p => p.visible), [availablePanes])
  const hiddenPanes = useMemo(() => availablePanes.filter(p => !p.visible), [availablePanes])

  const barTimes = useMemo(() => bars.map(barToTime), [bars])
  const timeToIdx = useMemo(() => {
    const map = new Map<string, number>()
    for (let i = 0; i < barTimes.length; i++) {
      const k = timeKeyOf(barTimes[i])
      if (k != null) map.set(k, i)
    }
    return map
  }, [barTimes])

  const displayBars = useMemo(
    () => (candleStyle === 'heikin' ? computeHeikinAshi(bars) : bars),
    [bars, candleStyle],
  )

  // All quantitative series are evaluated on the same warmed Go window.
  const computedOverlays = useMemo(() => ({...lines,boxZ:{frozen:rows.map(r=>r?.frozenUpper??null)}} as typeof lines),[lines,rows])
  const computedPanes = useMemo(() => ({...lines,
    perfectVol:{bars:bars.map(b=>b.volume),wma5:rows.map(r=>r?.heapWma5??null)},
    fish:{xys0:rows.map(r=>r?.xys0??null),tier:rows.map(r=>r?.fishLevel>0?r.fishLevel:null),xys1:rows.map(r=>r?.xys1??null),xys2:rows.map(r=>r?.xys2??null)}
  } as typeof lines),[lines,rows,bars])

  const syncCursor = useCallback((chart: IChartApi) => {
    const day = cursorSyncDayRef.current
    const idx = day ? findSyncBarIndex(bars, day) : -1
    const ts = chart.timeScale()
    const x = idx >= 0 ? ts.timeToCoordinate(barTimes[idx]!) : null
    setSyncCursorX(x != null && x >= 0 && x < ts.width() ? Math.round(chart.priceScale('left').width() + x) : null)
  }, [bars, barTimes])
  const syncCursorRef = useRef(syncCursor)
  syncCursorRef.current = syncCursor

  const perfectVolPane = visiblePanes.find(pn => pn.id === 'perfectVol')
  const showHeapScale =
    periodGuard.wma5HeapValid &&
    isOn(perfectVolPane, 'wma5') &&
    rows.some(r => r.heapWma5 != null)

  // ── 渲染 Lightweight Charts 5.2 主图与多副图栈 ──
  useEffect(() => {
    const host = hostRef.current
    const container = outerRef.current
    setHoverIdx(null)
    if (!host || !container || bars.length === 0) {
      onCoordReadyRef.current?.(null)
      return
    }

    const p = chartPalette()
    const c = deriveStudyColors(p)
    const isIntraday = isMinutePeriod(klt)
    const {candleUp, candleDown, bullFill, bullStroke, bearFill, bearStroke, anomaly, slowLine} = c
    const gridColor = showGrid ? withAlpha(p.fg, p.dark ? 0.042 : 0.048) : 'transparent'
    const axisBorderColor = withAlpha(p.fg, p.dark ? 0.09 : 0.1)
    const mainScaleMargins = mainPaneScaleMargins(studies.overlays.length)

    const lwcMode =
      priceScaleModeRef.current === 'percent'
        ? PriceScaleMode.Percentage
        : priceScaleModeRef.current === 'log'
          ? PriceScaleMode.Logarithmic
          : PriceScaleMode.Normal

    const chart = createChart(host, {
      autoSize: true,
      // 禁止轻量图在悬停时把背景半透明柱（如 FISH 动量柱）提到前景叠柱（四档叠柱）上方，防止悬停变色
      hoveredSeriesOnTop: false,
      layout: {
        background: {type: ColorType.Solid, color: transparentBg ? 'transparent' : p.panel},
        textColor: p.text,
        attributionLogo: false,
        panes: {
          enableResize: true,
          separatorColor: axisBorderColor,
          separatorHoverColor: withAlpha(p.accent, 0.32),
        },
      },
      grid: {
        vertLines: {color: gridColor},
        horzLines: {color: gridColor},
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: withAlpha(p.faint, p.dark ? 0.45 : 0.38),
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: p.dark ? p.line : p.fg,
        },
        horzLine: {
          color: withAlpha(p.faint, p.dark ? 0.45 : 0.38),
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: p.dark ? p.line : p.fg,
        },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: panningRef.current,
        horzTouchDrag: panningRef.current,
        vertTouchDrag: false,
      },
      leftPriceScale: {visible: showHeapScale, borderColor: axisBorderColor, entireTextOnly: true, minimumWidth: 44},
      rightPriceScale: {
        borderColor: axisBorderColor,
        entireTextOnly: true,
        mode: PriceScaleMode.Normal,
        autoScale: true,
        scaleMargins: mainScaleMargins,
      },
      timeScale: {
        borderColor: axisBorderColor,
        timeVisible: isIntraday,
        secondsVisible: false,
        rightOffset: 5,
        barSpacing: 7.5,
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
              const b = bars[idx]!
              return b.time ? `${b.day} ${b.time}` : b.day
            }
            if (/^\d{4}-\d{2}-\d{2}$/.test(k)) return k
          }
          return ''
        },
      },
    })

    const minMove = Number((10 ** -digits).toFixed(digits))
    const tdOv = availableOverlays.find(o => o.id === 'tdSignal')
    const boxOv = availableOverlays.find(o => o.id === 'boxZ')
    const paintYellow = isOn(tdOv, 'yellow')
    const paintOrange = isOn(tdOv, 'orange')

    const validBar = (b: KlineTemplateBar | undefined) =>
      b != null && !b.priceGap && Number.isFinite(b.open) && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close)
    const lastBar = [...displayBars].reverse().find(validBar)
    const lastDirColor = lastBar && lastBar.close < lastBar.open ? candleDown : candleUp

    let mainSeries: ISeriesApi<'Candlestick' | 'Area'>
    if (candleStyle === 'line') {
      const area = chart.addSeries(
        AreaSeries,
        {
          lineColor: p.accent,
          lineWidth: 2,
          topColor: withAlpha(p.accent, p.dark ? 0.2 : 0.14),
          bottomColor: withAlpha(p.accent, 0.0),
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: {type: 'price', precision: digits, minMove},
        },
        0,
      )
      area.setData(
        bars.map((b, i) =>
          !b.priceGap && Number.isFinite(b.close)
            ? {time: barTimes[i]!, value: b.close}
            : {time: barTimes[i]!},
        ),
      )
      if (showPriceLine && lastBar) {
        area.createPriceLine({
          price: lastBar.close,
          color: withAlpha(p.accent, 0.48),
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title: '',
        })
      }
      mainSeries = area
    } else {
      const hollowUp = candleStyle === 'hollow'
      const candles = chart.addSeries(
        CandlestickSeries,
        {
          upColor: hollowUp ? p.panel : candleUp,
          downColor: candleDown,
          wickUpColor: candleUp,
          wickDownColor: candleDown,
          borderUpColor: candleUp,
          borderDownColor: candleDown,
          priceLineVisible: false,
          lastValueVisible: true,
          priceFormat: {type: 'price', precision: digits, minMove},
        },
        0,
      )
      const candleData: (CandlestickData<Time> | WhitespaceData<Time>)[] = displayBars.map((b, i) => {
        if (!validBar(b)) return {time: barTimes[i]!}
        const base: CandlestickData<Time> = {
          time: barTimes[i]!,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }
        const r = rows[i]
        if (r) {
          if (paintYellow && r.isYellow) {
            return {...base, color: bullFill, borderColor: bullStroke, wickColor: bullStroke}
          }
          if (paintOrange && r.isOrange) {
            return {...base, color: bearFill, borderColor: bearStroke, wickColor: bearStroke}
          }
        }
        return base
      })
      candles.setData(candleData)
      if (showPriceLine && lastBar) {
        candles.createPriceLine({
          price: lastBar.close,
          color: withAlpha(lastDirColor, p.dark ? 0.45 : 0.4),
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title: '',
        })
      }
      mainSeries = candles
    }
    mainSeriesRef.current = mainSeries

    // 观澜原式主图节点标记（黄转出采用紧凑警示标「!」，其余节点小尺寸 + 4 根防撞去重）
    const markers: SeriesMarker<Time>[] = []
    if (tdOv?.visible) {
      const showConfirm = isOn(tdOv, 'confirm')
      const showOut = isOn(tdOv, 'yellowOut')
      const showWeak = isOn(tdOv, 'weakRec')
      const confirmCol = c.confirmDot
      const outCol = c.exitMark
      let lastConfirmText = -10
      let lastWeakText = -10
      for (let i = 0; i < bars.length; i++) {
        const r = rows[i]
        if (!r) continue
        if (showConfirm && r.bottomConfirm) {
          const withText = i - lastConfirmText >= 4
          if (withText) lastConfirmText = i
          markers.push({
            time: barTimes[i]!,
            position: 'belowBar',
            color: confirmCol,
            shape: 'circle',
            size: 0.56,
            ...(withText ? {text: '底确认'} : {}),
          })
        }
        if (showOut && r.yellowOut) {
          markers.push({
            time: barTimes[i]!,
            position: 'aboveBar',
            color: outCol,
            shape: 'arrowDown',
            size: 0.68,
          })
        }
        if (showWeak && r.weakRec) {
          const withText = i - lastWeakText >= 4
          if (withText) lastWeakText = i
          markers.push({
            time: barTimes[i]!,
            position: 'belowBar',
            color: c.weakRec,
            shape: 'circle',
            size: 0.45,
            ...(withText ? {text: '弱反抽'} : {}),
          })
        }
      }
    }
    if (boxOv?.visible) {
      const showRes = isOn(boxOv, 'resonance')
      const showBrk = isOn(boxOv, 'breakout')
      const brkCol = c.bullInk
      let lastBoxText = -10
      for (let i = 0; i < bars.length; i++) {
        const r = rows[i]
        if (!r) continue
        if (showRes && r.isResonance) {
          const withText = i - lastBoxText >= 4
          if (withText) lastBoxText = i
          markers.push({
            time: barTimes[i]!,
            position: 'belowBar',
            color: candleUp,
            shape: 'arrowUp',
            size: 0.56,
            ...(withText ? {text: '◆共振'} : {}),
          })
        } else if (showBrk && r.isBreakout && !r.isResonance) {
          const withText = i - lastBoxText >= 4
          if (withText) lastBoxText = i
          markers.push({
            time: barTimes[i]!,
            position: 'belowBar',
            color: brkCol,
            shape: 'arrowUp',
            size: 0.54,
            ...(withText ? {text: '☆突破'} : {}),
          })
        }
      }
    }
    if (triggerDate) {
      const trigIdx = bars.findIndex(b => b.day.slice(0, 10) === triggerDate.slice(0, 10))
      if (trigIdx >= 0 && barTimes[trigIdx] != null) {
        markers.push({
          time: barTimes[trigIdx]!,
          position: 'belowBar',
          color: p.accent,
          shape: 'arrowUp',
          size: 0.72,
          text: `触发 ${triggerDate.slice(5, 10)}`,
        })
      }
    }
    for (const res of customResults) {
      for (const sr of res.series ?? []) {
        if (sr.type !== 'marker') continue
        const tone = (sr.color && sr.color in CUSTOM_INDICATOR_COLOR_TOKENS
          ? sr.color
          : 'accent') as CustomIndicatorColor
        const mCol = readCssToken(CUSTOM_INDICATOR_COLOR_TOKENS[tone], p.accent)
        let lastLabelIdx = -6
        for (let i = 0; i < bars.length && i < sr.values.length; i++) {
          const v = sr.values[i]
          if (v != null && Number.isFinite(v) && v !== 0) {
            const showTxt = i - lastLabelIdx >= 4
            if (showTxt) lastLabelIdx = i
            markers.push({
              time: barTimes[i]!,
              position: 'belowBar',
              color: mCol,
              shape: 'circle',
              size: 0.56,
              ...(showTxt ? {text: sr.label || sr.key} : {}),
            })
          }
        }
      }
    }
    if (markers.length > 0) {
      markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
      createSeriesMarkers(mainSeries, markers)
    }

    const addLineSeries = (
      paneIdx: number,
      vals: readonly (number | null)[],
      color: string,
      opts?: {lineWidth?: 1 | 2; lineStyle?: LineStyle; priceScaleId?: string},
    ) => {
      const data: LineData<Time>[] = []
      for (let i = 0; i < bars.length; i++) {
        const v = vals[i]
        if (v != null && Number.isFinite(v)) data.push({time: barTimes[i]!, value: v})
      }
      if (data.length === 0) return null
      const s = chart.addSeries(
        LineSeries,
        {
          color,
          lineWidth: opts?.lineWidth ?? 1,
          lineStyle: opts?.lineStyle ?? LineStyle.Solid,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          ...(opts?.priceScaleId ? {priceScaleId: opts.priceScaleId} : {}),
        },
        paneIdx,
      )
      s.setData(data)
      return s
    }

    // ── 主图叠加指标（10 个全覆盖） ──
    for (const ov of availableOverlays) {
      if (!ov.visible) continue
      const spec = PRO_STUDY_BY_ID[ov.id]
      if (ov.id === 'boxZ' && isOn(ov, 'frozen')) {
        const frozenVals = rows.map(r => (r?.frozenUpper != null ? r.frozenUpper : null))
        addLineSeries(0, frozenVals, c.boxFrozen, {lineStyle: LineStyle.Dashed})
        continue
      }
      const seriesMap = computedOverlays[ov.id]
      if (!seriesMap) continue
      for (const sd of spec.series) {
        if (!isOn(ov, sd.key)) continue
        const vals = seriesMap[sd.key]
        if (!vals) continue
        const rawColor = resolveColorToken(sd.colorToken, p.accent)
        const softLine = ov.id === 'ma' || ov.id === 'ema' || ov.id === 'boll' || ov.id === 'donchian'
        const color = softLine ? withAlpha(rawColor, p.dark ? 0.84 : 0.78) : rawColor
        const dashed = (ov.id === 'boll' || ov.id === 'donchian') && sd.key !== 'mid'
        const lw: 1 | 2 = ov.id === 'supertrend' || ov.id === 'vwap' || ov.id === 'bbi' ? 2 : 1
        addLineSeries(0, vals, color, {
          lineWidth: lw,
          lineStyle: ov.id === 'sar' ? LineStyle.Dotted : dashed ? LineStyle.Dashed : LineStyle.Solid,
        })
      }
    }

    // ── 主图内同屏叠加对比曲线 ──
    let cmpOverlayCreated = false
    for (const cmp of compareSeries) {
      if (cmp.bars.length === 0) continue
      const byStamp = new Map<string, number>()
      const byDay = new Map<string, number>()
      for (const cb of cmp.bars) {
        byStamp.set(barStampKey(cb), cb.close)
        byDay.set(cb.day.slice(0, 10), cb.close)
      }
      const aligned: (number | null)[] = bars.map(b =>
        isIntraday
          ? (byStamp.get(barStampKey(b)) ?? null)
          : (byStamp.get(barStampKey(b)) ?? byDay.get(b.day.slice(0, 10)) ?? null),
      )
      const cmpColor = resolveColorToken(cmp.colorToken, bearFill)
      // 所有对比线共用同一百分比标尺 cmp_overlay，确保不同对比标的之间的相对涨跌幅比例真实可比
      const scaleId = priceScaleModeRef.current === 'percent' ? 'right' : 'cmp_overlay'
      const s = addLineSeries(0, aligned, cmpColor, {
        lineWidth: 2,
        priceScaleId: scaleId,
      })
      if (s && scaleId !== 'right' && !cmpOverlayCreated) {
        cmpOverlayCreated = true
        chart.priceScale(scaleId, 0).applyOptions({
          visible: false,
          mode: PriceScaleMode.Percentage,
          scaleMargins: {top: 0.1, bottom: 0.1},
        })
      }
    }

    // ── 副图指标栈（14 个全覆盖；任意副图零序列时自动挂不可见占位序列，彻底杜绝 LWC v5 越界崩溃） ──
    const ensurePaneExists = (paneIdx: number, added: boolean) => {
      if (!added) {
        chart.addSeries(
          LineSeries,
          {visible: false, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false},
          paneIdx,
        )
      }
    }
    const safePaneScaleOpts = (paneIdx: number, opts: {scaleMargins: {top: number; bottom: number}}, scaleId: 'right' | 'left' = 'right') => {
      if (paneIdx < chart.panes().length) {
        chart.priceScale(scaleId, paneIdx).applyOptions(opts)
      }
    }
    const volPriceFormat = {type: 'custom' as const, minMove: 1, formatter: fmtHandsAxis}

    visiblePanes.forEach((paneInst, idx) => {
      const paneIdx = idx + 1
      const spec = PRO_STUDY_BY_ID[paneInst.id]
      let added = false
      if (paneInst.id === 'vol') {
        const vm = computedPanes.vol
        if (vm && isOn(paneInst, 'vol')) {
          const hist = chart.addSeries(
            HistogramSeries,
            {priceLineVisible: false, lastValueVisible: false, priceFormat: volPriceFormat},
            paneIdx,
          )
          const volData: (HistogramData<Time> | WhitespaceData<Time>)[] = bars.map((b, i) =>
            b.volume == null || !Number.isFinite(b.volume)
              ? {time: barTimes[i]!}
              : {
                  time: barTimes[i]!,
                  value: b.volume,
                  color: withAlpha(
                    !Number.isFinite(b.close) || !Number.isFinite(b.open) || b.close >= b.open ? candleUp : candleDown,
                    p.dark ? 0.42 : 0.34,
                  ),
                },
          )
          hist.setData(volData)
          added = true
        }
        if (vm && isOn(paneInst, 'ma1') && addLineSeries(paneIdx, vm.ma1!, withAlpha(resolveColorToken('--chart-sc-ma5', p.avg), 0.82))) added = true
        if (vm && isOn(paneInst, 'ma2') && addLineSeries(paneIdx, vm.ma2!, withAlpha(resolveColorToken('--chart-sc-ma10', p.price), 0.82))) added = true
        ensurePaneExists(paneIdx, added)
        safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.24, bottom: 0.04}})
      } else if (paneInst.id === 'macd') {
        const m = computedPanes.macd
        if (m) {
          let refHost: ISeriesApi<'Histogram' | 'Line'> | null = null
          if (isOn(paneInst, 'hist')) {
            const h = chart.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false}, paneIdx)
            const hData: HistogramData<Time>[] = []
            for (let i = 0; i < bars.length; i++) {
              const v = m.hist![i]
              if (v != null) hData.push({time: barTimes[i]!, value: v, color: withAlpha(v >= 0 ? candleUp : candleDown, p.dark ? 0.64 : 0.56)})
            }
            h.setData(hData)
            refHost = h
            added = true
          }
          if (isOn(paneInst, 'dif')) {
            const s = addLineSeries(paneIdx, m.dif!, p.fg)
            if (s) { added = true; if (!refHost) refHost = s }
          }
          if (isOn(paneInst, 'dea')) {
            const s = addLineSeries(paneIdx, m.dea!, slowLine)
            if (s) { added = true; if (!refHost) refHost = s }
          }
          refHost?.createPriceLine({price: 0, color: withAlpha(p.faint, 0.4), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''})
        }
        ensurePaneExists(paneIdx, added)
        safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.26, bottom: 0.06}})
      } else if (paneInst.id === 'perfectVol') {
        const showMarks = isOn(paneInst, 'marks')
        const predTarget = activePredictedVolumeTarget(bars, rows, c, p.dark, replayActive)
        const latestVolTarget = latestValidVolumeTarget(bars, c, p.dark)
        if (isOn(paneInst, 'bars')) {
          const volAutoscale: AutoscaleInfoProvider | undefined = predTarget
            ? base => applyPredictedVolumeAutoscale(base(), predTarget, chart.timeScale().getVisibleLogicalRange())
            : undefined
          const hist = chart.addSeries(
            HistogramSeries,
            {
              priceLineVisible: false,
              lastValueVisible: false,
              priceFormat: volPriceFormat,
              ...(volAutoscale ? {autoscaleInfoProvider: volAutoscale} : {}),
            },
            paneIdx,
          )
          const volMarkers: SeriesMarker<Time>[] = []
          let lastVolText = -20
          const pvData: (HistogramData<Time> | WhitespaceData<Time>)[] = bars.map((b, i) => {
            const r = rows[i]
            if (b.volume == null) {
              return {time: barTimes[i]!}
            }
            const prevC = i > 0 ? bars[i - 1]!.close : b.open
            const col = volBarColor(b, prevC, r, c)
            if (showMarks && r) {
              if (r.isLiangWang) {
                const withText = i - lastVolText >= 12
                if (withText) lastVolText = i
                volMarkers.push({
                  time: barTimes[i]!,
                  position: 'aboveBar',
                  shape: 'circle',
                  size: 0.48,
                  color: c.bullInk,
                  ...(withText ? {text: '量王'} : {}),
                })
              } else if (r.volCode === 'v5_up' || r.volCode === 'v5_dn') {
                const withText = i - lastVolText >= 12
                if (withText) lastVolText = i
                volMarkers.push({
                  time: barTimes[i]!,
                  position: 'aboveBar',
                  shape: 'circle',
                  size: 0.45,
                  color: r.volCode === 'v5_up' ? candleUp : candleDown,
                  ...(withText ? {text: '五倍量'} : {}),
                })
              } else if (r.volCode === 'vol_yin_y') {
                const withText = i - lastVolText >= 16
                if (withText) lastVolText = i
                volMarkers.push({
                  time: barTimes[i]!,
                  position: 'aboveBar',
                  shape: 'circle',
                  size: 0.42,
                  color: candleDown,
                  ...(withText ? {text: '黄K放量阴'} : {}),
                })
              } else if (r.volCode === 'fake_yin') {
                volMarkers.push({
                  time: barTimes[i]!,
                  position: 'aboveBar',
                  shape: 'circle',
                  size: 0.36,
                  color: anomaly,
                })
              }
            }
            return {time: barTimes[i]!, value: b.volume, color: col}
          })
          hist.setData(pvData)
          if (predTarget) {
            hist.attachPrimitive(createPredictedVolumePrimitive(chart, hist, barTimes, predTarget))
          }
          if (latestVolTarget) {
            hist.createPriceLine({
              price: latestVolTarget.volume,
              color: latestVolTarget.color,
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: false,
              title: '',
            })
          }
          if (volMarkers.length > 0) createSeriesMarkers(hist, volMarkers)
          added = true
        }
        let hasLeftHeap = false
        if (periodGuard.wma5HeapValid && isOn(paneInst, 'wma5') && rows.some(r => r?.heapWma5 != null)) {
          const autoscaleInfoProvider: AutoscaleInfoProvider = base => {
            const range = base()?.priceRange
            return {priceRange: {minValue: 0, maxValue: Math.max(2.6, range?.maxValue ?? 0) * 1.05}}
          }
          const heapAxis = chart.addSeries(
            LineSeries,
            {
              color: 'transparent',
              priceScaleId: 'left',
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              priceFormat: {type: 'custom', minMove: 0.1, formatter: (value: number) => `${value.toFixed(1)}×`},
              autoscaleInfoProvider,
            },
            paneIdx,
          )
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
            title: '',
          })
          heapAxis.attachPrimitive(createHeapLinePrimitive(chart, heapAxis, barTimes, rows, c))
          added = true
          hasLeftHeap = true
        }
        ensurePaneExists(paneIdx, added)
        safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.3, bottom: 0.06}})
        if (hasLeftHeap) safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.3, bottom: 0.06}}, 'left')
      } else if (paneInst.id === 'fish') {
        let fishZeroHost: ISeriesApi<'Histogram' | 'Line'> | null = null
        if (isOn(paneInst, 'xys0')) {
          const h = chart.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false}, paneIdx)
          const data: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const v = rows[i]?.xys0
            if (v != null) data.push({time: barTimes[i]!, value: v, color: withAlpha(v >= 0 ? candleUp : candleDown, p.dark ? 0.48 : 0.4)})
          }
          h.setData(data)
          fishZeroHost = h
          added = true
        }
        if (periodGuard.fishTierValid && isOn(paneInst, 'tier')) {
          const h = chart.addSeries(HistogramSeries, {priceLineVisible: false, lastValueVisible: false}, paneIdx)
          const data: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length; i++) {
            const t = rows[i]?.fishLevel ?? 0
            if (t > 0) {
              data.push({
                time: barTimes[i]!,
                value: FISH_TIER_HEIGHT[t] ?? 0.5,
                color: fishTierColor(t as 1 | 2 | 3 | 4, c),
              })
            }
          }
          h.setData(data)
          if (!fishZeroHost) fishZeroHost = h
          added = true
        }
        if (isOn(paneInst, 'xys1')) {
          const s = addLineSeries(paneIdx, rows.map(r => r?.xys1 ?? null), p.fg)
          if (s) {
            added = true
            if (!fishZeroHost) fishZeroHost = s
            const goldMarkers: SeriesMarker<Time>[] = []
            let lastGoldText = -12
            for (let i = 0; i < bars.length; i++) {
              if (rows[i]?.xys1 != null && rows[i]?.fishGold) {
                const withText = i - lastGoldText >= 10
                if (withText) lastGoldText = i
                goldMarkers.push({
                  time: barTimes[i]!,
                  position: 'belowBar',
                  shape: 'arrowUp',
                  size: 0.62,
                  color: bullFill,
                  ...(withText ? {text: '金叉'} : {}),
                })
              }
            }
            if (goldMarkers.length > 0) createSeriesMarkers(s, goldMarkers)
          }
        }
        if (isOn(paneInst, 'xys2')) {
          const s = addLineSeries(paneIdx, rows.map(r => r?.xys2 ?? null), slowLine)
          if (s) {
            added = true
            if (!fishZeroHost) fishZeroHost = s
          }
        }
        fishZeroHost?.createPriceLine({
          price: 0,
          color: withAlpha(p.faint, 0.55),
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: '',
        })
        ensurePaneExists(paneIdx, added)
        safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.24, bottom: 0.06}})
      } else {
        // 通用扩展副图（KDJ / RSI / WR / CCI / ATR / OBV / DMI / BIAS / ROC / VR）
        const pm = computedPanes[paneInst.id]
        let refHost: ISeriesApi<'Line'> | null = null
        if (pm) {
          for (const sd of spec.series) {
            if (!isOn(paneInst, sd.key)) continue
            const vals = pm[sd.key]
            if (!vals) continue
            const s = addLineSeries(paneIdx, vals, resolveColorToken(sd.colorToken, p.accent))
            if (s) {
              added = true
              if (!refHost) refHost = s
            }
          }
        }
        const addRef = (v: number) =>
          refHost?.createPriceLine({price: v, color: withAlpha(p.faint, 0.45), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''})
        if (paneInst.id === 'kdj') { addRef(20); addRef(80) }
        else if (paneInst.id === 'rsi') { addRef(30); addRef(70) }
        else if (paneInst.id === 'wr') { addRef(-20); addRef(-80) }
        else if (paneInst.id === 'cci') { addRef(100); addRef(-100) }
        else if (paneInst.id === 'bias' || paneInst.id === 'roc') { addRef(0) }
        else if (paneInst.id === 'dmi') { addRef(25) }
        else if (paneInst.id === 'vr') { addRef(70); addRef(160) }
        ensurePaneExists(paneIdx, added)
        safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.26, bottom: 0.06}})
      }
    })

    const resolveCustomToneColor = (rawTone?: string): string => {
      const key = (rawTone && rawTone in CUSTOM_INDICATOR_COLOR_TOKENS
        ? rawTone
        : 'accent') as CustomIndicatorColor
      return readCssToken(CUSTOM_INDICATOR_COLOR_TOKENS[key], p.accent)
    }

    const renderCustomSeriesInPane = (paneIdx: number, res: EvalCustomIndicatorResultWire): boolean => {
      let added = false
      for (const sr of res.series ?? []) {
        if (sr.type === 'none' || sr.type === 'marker') continue
        const baseColor = resolveCustomToneColor(sr.color)
        if (sr.type === 'cond_bar' || sr.type === 'histogram') {
          const histData: HistogramData<Time>[] = []
          for (let i = 0; i < bars.length && i < sr.values.length; i++) {
            const v = sr.values[i]
            if (v == null || !Number.isFinite(v)) continue
            const barTone = sr.type === 'cond_bar' ? sr.colors?.[i] : sr.color
            histData.push({
              time: barTimes[i]!,
              value: v,
              color: barTone ? resolveCustomToneColor(barTone) : baseColor,
            })
          }
          if (histData.length > 0) {
            const s = chart.addSeries(
              HistogramSeries,
              {
                priceLineVisible: false,
                lastValueVisible: false,
              },
              paneIdx,
            )
            s.setData(histData)
            added = true
          }
        } else {
          const lineStyle = sr.type === 'hline' ? LineStyle.Dashed : LineStyle.Solid
          const s = addLineSeries(paneIdx, sr.values, baseColor, {lineWidth: 1, lineStyle})
          if (s) added = true
        }
      }
      return added
    }

    // 自定义主图叠加指标（Pane 0，由 Go 单真源引擎求值）
    for (const res of customOverlays) {
      renderCustomSeriesInPane(0, res)
    }

    // 自定义副图指标（紧接内置副图之后，每项独立副图与声明式 4 种绘图）
    customPanes.forEach((res, cIdx) => {
      const paneIdx = visiblePanes.length + 1 + cIdx
      const added = renderCustomSeriesInPane(paneIdx, res)
      ensurePaneExists(paneIdx, added)
      safePaneScaleOpts(paneIdx, {scaleMargins: {top: 0.26, bottom: 0.06}})
    })

    const factors = paneStretchFactors(visiblePanes.length + customPanes.length)
    const panes = chart.panes()
    // 严格隔离坐标模式：主图 Pane 0 响应 普通 / % / 对数 与 自动缩放；全部副图永远锁死 Normal 标尺
    panes[0]?.priceScale('right').applyOptions({
      mode: lwcMode,
      autoScale: autoScaleRef.current,
      scaleMargins: mainScaleMargins,
    })
    for (let i = 1; i < panes.length; i++) {
      panes[i]?.priceScale('right').applyOptions({
        mode: PriceScaleMode.Normal,
        autoScale: true,
      })
    }
    for (let i = 0; i < panes.length && i < factors.length; i++) {
      panes[i]!.setStretchFactor(factors[i]!)
    }

    const rangeKey = `${symbolName}:${klt}`
    const firstKey = bars[0] ? barStampKey(bars[0]) : ''
    const prevSaved = savedRangeRef.current
    if (prevSaved && prevSaved.key === rangeKey) {
      // 1) 左拖懒加载翻出更早历史页：找出旧首根在新数组中的偏移并整体平移，零跳动
      const prependShift =
        prevSaved.firstKey && prevSaved.firstKey !== firstKey
          ? bars.findIndex(b => barStampKey(b) === prevSaved.firstKey)
          : 0
      if (prependShift > 0) {
        const from = prevSaved.from + prependShift
        const to = prevSaved.to + prependShift
        chart.timeScale().setVisibleLogicalRange({from: Math.max(0, from), to: Math.max(from + 5, to)})
      } else {
        // 2) 回放模式推进新 K 线时，若先前视野贴近右侧末根，自动随新柱平滑右移
        const delta = bars.length - prevSaved.count
        const wasAtTail = prevSaved.to >= prevSaved.count - 3
        const from = delta > 0 && wasAtTail ? prevSaved.from + delta : Math.min(prevSaved.from, Math.max(0, bars.length - 10))
        const to = delta > 0 && wasAtTail ? prevSaved.to + delta : Math.min(prevSaved.to, bars.length + 5)
        chart.timeScale().setVisibleLogicalRange({from: Math.max(0, from), to: Math.max(from + 5, to)})
      }
    } else {
      chart.timeScale().setVisibleLogicalRange({from: Math.max(0, bars.length - 82), to: bars.length + 5})
    }

    chartRef.current = chart

    // ── 原生 0px 坐标桥接：官方 Pane 几何 + 零绘制重绘哨兵，直接暴露给 DrawingOverlay ──
    const coordAdapter = createLwcCoordAdapter({chart, mainSeries, hostEl: container, paneIndex: 0})
    onCoordReadyRef.current?.(coordAdapter.api)

    let lastLogicalFrom: number | null = null
    const syncRange = () => {
      const lr = chart.timeScale().getVisibleLogicalRange()
      if (lr && bars.length > 0) {
        if (approachesKlineHistoryEdge(lr.from, lastLogicalFrom)) {
          onLoadOlderRef.current?.('gesture')
        }
        lastLogicalFrom = lr.from
        savedRangeRef.current = {key: rangeKey, firstKey, from: lr.from, to: lr.to, count: bars.length}
        const denom = Math.max(1, bars.length - 1)
        const start = Math.max(0, Math.min(100, (lr.from / denom) * 100))
        const end = Math.max(start, Math.min(100, (lr.to / denom) * 100))
        onVisibleRangeRef.current?.({start, end})
      }
      syncCursorRef.current(chart)
    }

    const measurePaneTops = () => {
      const hostTop = host.getBoundingClientRect().top
      const relativeTops: number[] = []
      for (const pane of panes) {
        const element = pane.getHTMLElement()
        if (!element) return
        relativeTops.push(Math.round(element.getBoundingClientRect().top - hostTop))
      }
      setPaneTops(prev =>
        prev.length === relativeTops.length && prev.every((top, i) => top === relativeTops[i])
          ? prev
          : relativeTops,
      )
    }

    const paneObserver = new ResizeObserver(measurePaneTops)
    const layoutFrame = requestAnimationFrame(() => {
      for (const pane of panes) {
        const el = pane.getHTMLElement()
        if (el) paneObserver.observe(el)
      }
      measurePaneTops()
      syncRange()
    })

    const timeScale = chart.timeScale()
    timeScale.subscribeVisibleLogicalRangeChange(syncRange)
    timeScale.subscribeSizeChange(syncRange)

    // 纵轴手动缩放后同步业务开关；坐标刷新由适配器的 Pane 重绘哨兵统一通知。
    const onHostPointerUpCheckScale = () => {
      try {
        const ps = chart.panes()[0]?.priceScale('right')
        if (ps && autoScaleRef.current && ps.options().autoScale === false) {
          onManualScaleRef.current?.()
        }
      } catch {
        // ignore
      }
    }
    host.addEventListener('pointerup', onHostPointerUpCheckScale)

    let hoverFrame: number | null = null
    let nextHover: number | null = null
    const onMove = (param: MouseEventParams<Time>) => {
      nextHover = null
      if (param.point) {
        const key = timeKeyOf(param.time)
        if (key != null) nextHover = timeToIdx.get(key) ?? null
      }
      if (hoverFrame != null) return
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = null
        setHoverIdx(nextHover)
        const b = nextHover != null ? bars[nextHover] : null
        onHoverDayRef.current?.(b ? barStampKey(b) : null)
      })
    }
    chart.subscribeCrosshairMove(onMove)

    return () => {
      cancelAnimationFrame(layoutFrame)
      if (hoverFrame != null) cancelAnimationFrame(hoverFrame)
      coordAdapter.dispose()
      paneObserver.disconnect()
      host.removeEventListener('pointerup', onHostPointerUpCheckScale)
      timeScale.unsubscribeVisibleLogicalRangeChange(syncRange)
      timeScale.unsubscribeSizeChange(syncRange)
      chart.unsubscribeCrosshairMove(onMove)
      chart.remove()
      chartRef.current = null
      mainSeriesRef.current = null
      onCoordReadyRef.current?.(null)
    }
  }, [
    bars,
    displayBars,
    rows,
    barTimes,
    timeToIdx,
    digits,
    klt,
    symbolName,
    studies,
    computedOverlays,
    computedPanes,
    availableOverlays,
    visiblePanes,
    customResults,
    customOverlays,
    customPanes,
    triggerDate,
    replayActive,
    periodGuard,
    themeKey,
    candleStyle,
    showPriceLine,
    showGrid,
    transparentBg,
    compareSeries,
    showHeapScale,
  ])

  // 轻量更新拖拽平移开关（切换画线/框选工具时不销毁重建图表）
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: panning,
        horzTouchDrag: panning,
        vertTouchDrag: false,
      },
    })
  }, [panning])

  // 轻量更新主图价格坐标模式与自动缩放（不销毁重建图表）
  useEffect(() => {
    const chart = chartRef.current
    const mainPane = chart?.panes()[0]
    if (!chart || !mainPane) return
    const lwcMode =
      priceScaleMode === 'percent'
        ? PriceScaleMode.Percentage
        : priceScaleMode === 'log'
          ? PriceScaleMode.Logarithmic
          : PriceScaleMode.Normal
    const mainScaleMargins = mainPaneScaleMargins(studies.overlays.length)
    mainPane.priceScale('right').applyOptions({
      mode: lwcMode,
      autoScale,
      scaleMargins: mainScaleMargins,
    })
  }, [priceScaleMode, autoScale, autoScaleNonce, studies.overlays.length])

  // 响应外部区间缩放请求（按 nonce 去重，绝不在回放步进或切股时重复套用旧请求）
  useEffect(() => {
    const chart = chartRef.current
    if (!zoomRequest || !chart || bars.length === 0) return
    if (appliedZoomNonceRef.current === zoomRequest.nonce) return
    appliedZoomNonceRef.current = zoomRequest.nonce
    const lastIdx = bars.length - 1
    const from = (zoomRequest.start / 100) * lastIdx
    const to = zoomRequest.end >= 99.9 ? lastIdx + 5 : (zoomRequest.end / 100) * lastIdx
    chart.timeScale().setVisibleLogicalRange({from, to: Math.max(from + 5, to)})
  }, [zoomRequest, bars.length])

  // 响应外部十字线日期同步
  useEffect(() => {
    const chart = chartRef.current
    if (chart) syncCursor(chart)
  }, [cursorSyncDay, syncCursor])

  // 框选区间交互（仅 brushActive=true 生效，画线工具不误触发框选）
  const brushRef = useRef<{startX: number; startY: number; active: boolean} | null>(null)
  const onHostPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushActive || e.button !== 0 || !hostRef.current) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button, input, select, textarea, a')) return
    const rect = hostRef.current.getBoundingClientRect()
    brushRef.current = {startX: e.clientX - rect.left, startY: e.clientY - rect.top, active: true}
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [brushActive])

  const onHostPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushRef.current?.active || !hostRef.current) return
    const rect = hostRef.current.getBoundingClientRect()
    const curX = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
    const curY = Math.max(0, Math.min(rect.height, e.clientY - rect.top))
    setBrushBox({
      left: Math.min(brushRef.current.startX, curX),
      width: Math.abs(curX - brushRef.current.startX),
      top: Math.min(brushRef.current.startY, curY),
      height: Math.abs(curY - brushRef.current.startY),
    })
  }, [])

  const cancelBrush = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushRef.current?.active) return
    brushRef.current.active = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setBrushBox(null)
  }, [])

  const onHostPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!brushRef.current?.active || !hostRef.current) return
    brushRef.current.active = false
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const box = brushBox
    setBrushBox(null)
    if (!box || box.width < 12 || !chartRef.current || bars.length < 2) return
    const ts = chartRef.current.timeScale()
    const leftScaleW = chartRef.current.priceScale('left').width()
    const l1 = ts.coordinateToLogical(Math.max(0, box.left - leftScaleW))
    const l2 = ts.coordinateToLogical(Math.max(0, box.left + box.width - leftScaleW))
    if (l1 == null || l2 == null) return
    const denom = Math.max(1, bars.length - 1)
    const start = Math.max(0, Math.min(100, (Math.min(l1, l2) / denom) * 100))
    const end = Math.max(start, Math.min(100, (Math.max(l1, l2) / denom) * 100))
    onBrushSelect?.({
      start,
      end,
      x: e.clientX,
      y: e.clientY,
    })
  }, [brushBox, bars.length, onBrushSelect])

  const activeIdx = hoverIdx != null && bars[hoverIdx] ? hoverIdx : Math.max(0, bars.length - 1)
  const activeBar = bars[activeIdx]

  const formatOverlayLabel = (ovId: ProOverlayId, sdKey: string, params: Record<string, number>, fallback: string) => {
    if (ovId === 'ma') {
      const idx = Number(sdKey.slice(1))
      const p = params[`p${idx}`]
      return p ? `MA${p}` : fallback
    }
    if (ovId === 'ema') {
      const idx = Number(sdKey.slice(1))
      const p = params[`p${idx}`]
      return p ? `EMA${p}` : fallback
    }
    return fallback
  }

  const activeRow = rows[activeIdx]
  // 涨跌幅由 Go 后端在 KLineData.changePercent 单一真源产出，前端不再私自二次回算。
  const activePct = activeBar?.pct ?? null

  return (
    <div ref={outerRef} className={cn('relative flex h-full min-h-0 flex-col', transparentBg ? 'bg-transparent' : 'bg-panel')}>
      {/* 主图 + 可拖拽多副图宿主（OHLCV 与指标图例透明叠加在主图左上角，释放上下通透空间） */}
      <div
        ref={hostRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        onPointerDown={onHostPointerDown}
        onPointerMove={onHostPointerMove}
        onPointerUp={onHostPointerUp}
        onPointerCancel={cancelBrush}
      >
        {/* 多图十字线联动垂直同步线（置于图例之前，保持局部同层时仍在图例下方） */}
        {syncCursorX != null && (
          <div
            aria-hidden
            style={{left: syncCursorX}}
            className="pointer-events-none absolute inset-y-0 z-(--z-chart-hud) w-px border-l border-dashed border-accent/70"
          />
        )}

        {/* 主图左上角透明悬浮 OHLCV + 叠加指标图例（不占实底顶条，点击各子项可即时显隐） */}
        <div
          style={{left: showHeapScale ? 52 : 10}}
          className="pointer-events-none absolute top-1.5 right-[72px] z-(--z-chart-hud) flex flex-col gap-0.5 text-[11px]"
        >
          {activeBar && (
            <div className="num flex flex-wrap items-center gap-x-2.5 gap-y-0.5 leading-snug">
              <span className="font-semibold text-fg">{symbolName}</span>
              <span className="text-faint">{activeBar.time ? `${activeBar.day} ${activeBar.time}` : activeBar.day}</span>
              <span><span className="text-faint">开</span> {fmtPrice(activeBar.open, digits)}</span>
              <span className="text-up"><span className="text-faint">高</span> {fmtPrice(activeBar.high, digits)}</span>
              <span className="text-down"><span className="text-faint">低</span> {fmtPrice(activeBar.low, digits)}</span>
              <span className={cn('font-medium', dirClass(activePct))}>
                <span className="text-faint">收</span> {fmtPrice(activeBar.close, digits)}
              </span>
              <span className={cn('font-medium', dirClass(activePct))}>{fmtPct(activePct)}</span>
              <span className="text-muted">振 {activeBar.amp == null ? '—' : `${activeBar.amp.toFixed(2)}%`}</span>
              {periodGuard.priceBasis !== 'index' && periodGuard.priceBasis !== 'board' && periodGuard.priceBasis !== 'etf' && (
                <span className="text-muted">换 {activeBar.turnover == null ? '—' : `${activeBar.turnover.toFixed(2)}%`}</span>
              )}
              <span className="text-muted">额 {fmtMoney(activeBar.amount)}</span>
            </div>
          )}

          {/* 主图叠加指标行（支持单击子线/警示标开关 + 术语解释 + 改参数 + 显隐 + 移除） */}
          {availableOverlays.map(ov => {
            const spec = PRO_STUDY_BY_ID[ov.id]
            const seriesVals = computedOverlays[ov.id]
            const studyTip = lookupStudyGlossaryTip(glossaryList, ov.id)
            return (
              <div
                key={ov.id}
                className={cn(
                  'group flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] leading-snug',
                  !ov.visible && 'opacity-45',
                )}
              >
                <div className="num pointer-events-auto flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="inline-flex items-center gap-0.5 font-medium text-muted">
                    <span>{spec.abbr}</span>
                    {studyTip && <IndicatorGlossaryTip entry={studyTip} compact triggerLabel={`查看 ${spec.abbr} 术语解释`} align="start" />}
                  </span>
                  {spec.series.map(sd => {
                    const on = isOn(ov, sd.key)
                    const val = seriesVals?.[sd.key]?.[activeIdx]
                    const lbl = formatOverlayLabel(ov.id, sd.key, ov.params, sd.label)
                    const inkToken = legendInkToken(sd.colorToken)
                    const isYellowOut = ov.id === 'tdSignal' && sd.key === 'yellowOut'
                    const yellowOutHit = isYellowOut && on && Boolean(activeRow?.yellowOut)
                    const subTip = lookupStudyGlossaryTip(glossaryList, ov.id, sd.key, lbl)
                    return (
                      <span key={sd.key} className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => onToggleOverlaySeries(ov.id, sd.key)}
                          title={isYellowOut ? '点击显隐主图玫红向下箭头（黄转出警示）' : `点击显隐 ${lbl}`}
                          className={cn(
                            'inline-flex items-center gap-1 rounded px-0.5 transition-colors hover:bg-hover/80',
                            !on && 'text-faint line-through decoration-faint/70 hover:text-muted',
                            yellowOutHit && 'bg-row-on/80 px-1',
                          )}
                        >
                          {isYellowOut ? (
                            <span
                              aria-hidden
                              className={cn('inline-block text-[8px] leading-none', !on && 'text-faint')}
                              style={on ? {color: `var(${inkToken})`} : undefined}
                            >
                              ▼
                            </span>
                          ) : (
                            <span
                              className={cn('h-[2px] w-2 rounded-full', !on && 'bg-faint/55')}
                              style={on ? {backgroundColor: `var(${sd.colorToken})`} : undefined}
                            />
                          )}
                          <span style={on ? {color: `var(${inkToken})`} : undefined}>{lbl}</span>
                          {yellowOutHit && (
                            <span className="text-[10px] font-medium" style={{color: `var(${inkToken})`}}>转出</span>
                          )}
                          {val != null && <span className={on ? 'text-fg' : 'text-faint'}>{val.toFixed(digits)}</span>}
                        </button>
                        {subTip && ov.id !== 'ma' && ov.id !== 'ema' && (
                          <IndicatorGlossaryTip entry={subTip} compact triggerLabel={`查看 ${lbl} 解释`} align="start" />
                        )}
                      </span>
                    )
                  })}
                  {ov.id === 'tdSignal' && activeRow?.tdText && activeRow.tdText !== '—' && (
                    <span className="text-muted">{activeRow.tdText}</span>
                  )}
                  {ov.id === 'boxZ' && activeRow && (
                    <>
                      <span className="text-muted">
                        箱幅 <span className="text-fg">{activeRow.boxWidthPct != null ? `${activeRow.boxWidthPct.toFixed(1)}%` : '—'}</span>
                      </span>
                      {activeRow.boxText && activeRow.boxText !== '—' && (
                        <span className="text-muted">{activeRow.boxText}</span>
                      )}
                    </>
                  )}
                </div>
                <div className="pointer-events-auto flex flex-none items-center gap-0.5 text-faint opacity-55 transition-opacity hover:opacity-100 group-hover:opacity-100">
                  {onOpenStudySettings && spec.params.length > 0 && (
                    <button type="button" onClick={() => onOpenStudySettings(ov.id)} className="ib h-4 w-4" title="调整参数" aria-label={`设置 ${spec.name}`}>
                      <Settings2 size={10} />
                    </button>
                  )}
                  <button type="button" onClick={() => onToggleOverlayVisible(ov.id, !ov.visible)} className="ib h-4 w-4" title={ov.visible ? '隐藏' : '显示'}>
                    {ov.visible ? <Eye size={10} /> : <EyeOff size={10} />}
                  </button>
                  <button type="button" onClick={() => onRemoveOverlay(ov.id)} className="ib h-4 w-4 hover:text-[var(--red)]" title="移除">
                    <X size={10} />
                  </button>
                </div>
              </div>
            )
          })}

          {/* 自定义主图叠加指标行 */}
          {customOverlays.map(res => {
            const spec = customSpecsById?.get(res.id)
            const tip = spec?.glossary ? termGlossaryToTipEntry(`${res.abbr} · ${res.name}`, spec.glossary) : null
            return (
              <div key={`custom-ov-${res.id}`} className="group flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] leading-snug">
                <div className="num pointer-events-auto flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="inline-flex items-center gap-0.5 font-medium text-accent">
                    <span>{res.abbr || res.name}</span>
                    {tip && <IndicatorGlossaryTip entry={tip} compact triggerLabel={`查看自定义指标 ${res.name} 术语解释`} align="start" />}
                  </span>
                  {(res.series ?? []).map(sr => {
                    const val = sr.values[activeIdx]
                    const tone = (sr.color && sr.color in CUSTOM_INDICATOR_COLOR_TOKENS ? sr.color : 'accent') as CustomIndicatorColor
                    return (
                      <span key={sr.key} className="inline-flex items-center gap-1">
                        <span className="h-[2px] w-2 rounded-full" style={{backgroundColor: `var(${CUSTOM_INDICATOR_COLOR_TOKENS[tone]})`}} />
                        <span style={{color: `var(${CUSTOM_INDICATOR_COLOR_TOKENS[tone]})`}}>{sr.label || sr.key}</span>
                        {val != null && Number.isFinite(val) && <span className="text-fg">{val.toFixed(digits)}</span>}
                      </span>
                    )
                  })}
                </div>
                <div className="pointer-events-auto flex flex-none items-center gap-0.5 text-faint opacity-55 transition-opacity hover:opacity-100 group-hover:opacity-100">
                  {onEditCustomIndicator && (
                    <button type="button" onClick={() => onEditCustomIndicator(res.id)} className="ib h-4 w-4" title="编辑自定义指标">
                      <Settings2 size={10} />
                    </button>
                  )}
                  {onRemoveCustomIndicator && (
                    <button type="button" onClick={() => onRemoveCustomIndicator(res.id)} className="ib h-4 w-4 hover:text-[var(--red)]" title="移除自定义指标">
                      <X size={10} />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* 盘中收盘倒计时（贴近右侧价格轴顶缘，不挤占左上角 OHLCV 行） */}
        {showCountdown && countdown && (
          <div className="num pointer-events-none absolute right-[74px] top-1.5 z-(--z-chart-hud) rounded border border-line-soft/70 bg-panel/75 px-1.5 py-px text-[10px] font-medium text-accent backdrop-blur-[2px]">
            收盘 {countdown}
          </div>
        )}

        {/* 副图内嵌标题条（透明贴合副图左上角；启用左轴时自动避让左轴刻度） */}
        {visiblePanes.map((paneInst, idx) => {
          const top = paneTops[idx + 1]
          if (top == null) return null
          const spec = PRO_STUDY_BY_ID[paneInst.id]
          if (!spec) return null
          const pm = computedPanes[paneInst.id]
          const paneTip = lookupStudyGlossaryTip(glossaryList, paneInst.id)
          return (
            <div
              key={paneInst.id}
              style={{top: top + 3, left: showHeapScale ? 52 : 10, right: 8}}
              className="group pointer-events-none absolute z-(--z-chart-hud) flex items-center justify-between gap-2 text-[10.5px]"
            >
              <div className="num pointer-events-auto flex flex-wrap items-center gap-x-2 px-0.5 py-0.5">
                <span className="inline-flex items-center gap-0.5 font-medium text-muted">
                  <span>{spec.abbr}</span>
                  {paneTip && <IndicatorGlossaryTip entry={paneTip} compact triggerLabel={`查看 ${spec.abbr} 术语解释`} align="start" />}
                </span>
                {spec.series.map(sd => {
                    if (
                      paneInst.id === 'fish' &&
                      sd.key === 'tier' &&
                      (periodGuard.priceBasis === 'index' || periodGuard.priceBasis === 'board')
                    ) {
                      return null
                    }
                    const on = isOn(paneInst, sd.key)
                    const val = pm?.[sd.key]?.[activeIdx]
                    const label = paneInst.id === 'vol' && sd.key === 'ma1'
                      ? `MA${paneInst.params.ma1 ?? 5}`
                      : paneInst.id === 'vol' && sd.key === 'ma2'
                        ? `MA${paneInst.params.ma2 ?? 10}`
                        : sd.label
                    const valText =
                      paneInst.id === 'perfectVol' && sd.key === 'marks'
                        ? ''
                        : paneInst.id === 'perfectVol' && sd.key === 'wma5'
                          ? !periodGuard.wma5HeapValid
                            ? (periodGuard.isDaily ? '口径不适用' : '仅日线')
                            : activeRow?.heapWma5 != null
                              ? `${activeRow.heapWma5.toFixed(2)}×${activeRow.heapWma5Up ? '↑' : '↓'}`
                              : activeRow?.heapStatus === 'missing'
                                ? '缺成交额'
                                : '历史不足'
                          : val == null
                            ? ''
                            : paneInst.id === 'vol' || paneInst.id === 'obv' || (paneInst.id === 'perfectVol' && sd.key === 'bars')
                              ? fmtHandsVal(val)
                              : paneInst.id === 'fish' && sd.key === 'tier'
                                ? `L${Math.round(val)}`
                                : val.toFixed(2)
                    const inkToken = legendInkToken(sd.colorToken)
                    const subTip = lookupStudyGlossaryTip(glossaryList, paneInst.id, sd.key, label)
                    return (
                      <span key={sd.key} className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => onTogglePaneSeries(paneInst.id, sd.key)}
                          className={cn(
                            'inline-flex items-center gap-1 hover:underline',
                            !on && 'text-faint line-through decoration-faint/70 hover:text-muted',
                          )}
                        >
                          <span style={on ? {color: `var(${inkToken})`} : undefined}>{label}</span>
                          {valText && <span className={on ? 'text-fg' : 'text-faint'}>{valText}</span>}
                        </button>
                        {subTip && (paneInst.id === 'perfectVol' || paneInst.id === 'fish') && (
                          <IndicatorGlossaryTip entry={subTip} compact triggerLabel={`查看 ${label} 解释`} align="start" />
                        )}
                      </span>
                    )
                  })}
                {paneInst.id === 'perfectVol' && activeRow && (
                  <>
                    {!replayActive && activeRow.predictedVolume != null && Number.isFinite(activeRow.predictedVolume) && (
                      <span className="text-muted">
                        预估量 <span className="text-fg">{fmtHandsVal(activeRow.predictedVolume)}</span>
                      </span>
                    )}
                    {activeRow.volText && activeRow.volText !== '—' && (
                      <span className="text-muted">{activeRow.volText}</span>
                    )}
                  </>
                )}
                {paneInst.id === 'fish' && activeRow && (
                  <>
                    {periodGuard.priceBasis !== 'index' && periodGuard.priceBasis !== 'board' && (
                      <span className="text-muted">
                        CYS{' '}
                        <span className={cn(activeRow.cys13 != null && activeRow.cys13 > 5 ? 'font-medium text-up' : 'text-fg')}>
                          {activeRow.cys13 != null ? `${activeRow.cys13 >= 0 ? '+' : ''}${activeRow.cys13.toFixed(2)}%` : '—'}
                        </span>
                      </span>
                    )}
                    {activeRow.fishText && activeRow.fishText !== '—' && (
                      <span className="text-muted">{displayFishStatus(activeRow)}</span>
                    )}
                  </>
                )}
              </div>
              <div className="pointer-events-auto mr-[68px] flex items-center gap-0.5 rounded px-1 py-0.5 text-faint opacity-60 transition-opacity hover:bg-panel/80 hover:opacity-100 group-hover:opacity-100">
                {onOpenStudySettings && spec.params.length > 0 && (
                  <button type="button" onClick={() => onOpenStudySettings(paneInst.id)} className="ib h-4 w-4" title="调整参数">
                    <Settings2 size={10} />
                  </button>
                )}
                {idx > 0 && (
                  <button type="button" onClick={() => onMovePane(paneInst.id, -1)} className="ib h-4 w-4" title="上移副图">
                    <ArrowUp size={10} />
                  </button>
                )}
                {idx < visiblePanes.length - 1 && (
                  <button type="button" onClick={() => onMovePane(paneInst.id, 1)} className="ib h-4 w-4" title="下移副图">
                    <ArrowDown size={10} />
                  </button>
                )}
                <button type="button" onClick={() => onTogglePaneVisible(paneInst.id, false)} className="ib h-4 w-4" title="隐藏副图">
                  <Eye size={10} />
                </button>
                <button type="button" onClick={() => onRemovePane(paneInst.id)} className="ib h-4 w-4 hover:text-[var(--red)]" title="移除副图">
                  <X size={10} />
                </button>
              </div>
            </div>
          )
        })}

        {/* 已隐藏副图快捷恢复胶囊 */}
        {hiddenPanes.length > 0 && (
          <div className="absolute bottom-7 left-2 z-(--z-chart-hud) flex items-center gap-1">
            {hiddenPanes.map(hp => (
              <button
                key={hp.id}
                type="button"
                onClick={() => onTogglePaneVisible(hp.id, true)}
                className="inline-flex items-center gap-1 rounded border border-line-soft bg-float/90 px-1.5 py-0.5 text-[10px] text-muted hover:text-fg"
              >
                <EyeOff size={10} />
                <span>{PRO_STUDY_BY_ID[hp.id].abbr}</span>
              </button>
            ))}
          </div>
        )}

        {/* 自定义副图内嵌标题条（单真源术语浮卡 + 编辑 + 移除） */}
        {customPanes.map((res, cIdx) => {
          const top = paneTops[visiblePanes.length + 1 + cIdx]
          if (top == null) return null
          const spec = customSpecsById?.get(res.id)
          const tip = spec?.glossary ? termGlossaryToTipEntry(`${res.abbr} · ${res.name}`, spec.glossary) : null
          return (
            <div
              key={`custom-pane-${res.id}`}
              style={{top: top + 3, left: showHeapScale ? 52 : 10, right: 8}}
              className="group pointer-events-none absolute z-(--z-chart-hud) flex items-center justify-between gap-2 text-[10.5px]"
            >
              <div className="num pointer-events-auto flex flex-wrap items-center gap-x-2 px-0.5 py-0.5">
                <span className="inline-flex items-center gap-0.5 font-medium text-accent">
                  <span>{res.abbr || res.name}</span>
                  {tip && <IndicatorGlossaryTip entry={tip} compact triggerLabel={`查看自定义指标 ${res.name} 术语解释`} align="start" />}
                </span>
                {(res.series ?? []).map(sr => {
                  const val = sr.values[activeIdx]
                  const tone = (sr.color && sr.color in CUSTOM_INDICATOR_COLOR_TOKENS ? sr.color : 'accent') as CustomIndicatorColor
                  return (
                    <span key={sr.key} className="inline-flex items-center gap-1">
                      <span style={{color: `var(${CUSTOM_INDICATOR_COLOR_TOKENS[tone]})`}}>{sr.label || sr.key}</span>
                      {val != null && Number.isFinite(val) && (
                        <span className="text-fg">{Math.abs(val) >= 1000 ? fmtHandsVal(val) : val.toFixed(2)}</span>
                      )}
                    </span>
                  )
                })}
                {res.errors && res.errors.length > 0 && (
                  <span className="text-[10px] text-warn">{res.errors[0]}</span>
                )}
              </div>
              <div className="pointer-events-auto mr-[68px] flex items-center gap-0.5 rounded px-1 py-0.5 text-faint opacity-60 transition-opacity hover:bg-panel/80 hover:opacity-100 group-hover:opacity-100">
                {onEditCustomIndicator && (
                  <button type="button" onClick={() => onEditCustomIndicator(res.id)} className="ib h-4 w-4" title="编辑自定义指标">
                    <Settings2 size={10} />
                  </button>
                )}
                {onRemoveCustomIndicator && (
                  <button type="button" onClick={() => onRemoveCustomIndicator(res.id)} className="ib h-4 w-4 hover:text-[var(--red)]" title="移除自定义副图">
                    <X size={10} />
                  </button>
                )}
              </div>
            </div>
          )
        })}

        {/* 左滑历史翻页状态轻量胶囊（置于恢复胶囊之后，保持加载/重试入口可点） */}
        {(historyStatus === 'loading' || historyStatus === 'retry') && (
          <div className="pointer-events-auto absolute bottom-7 left-2 z-(--z-chart-hud)">
            {historyStatus === 'loading' ? (
              <span className="inline-flex items-center rounded border border-line-soft bg-float/90 px-2 py-0.5 text-[10px] text-muted shadow-sm backdrop-blur-xs">
                正在加载更早历史…
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onLoadOlder?.('gesture')}
                className="inline-flex items-center rounded border border-warn/40 bg-warn-bg/95 px-2 py-0.5 text-[10px] font-medium text-warn shadow-sm hover:opacity-90"
              >
                更早历史拉取失败，点击重试
              </button>
            )}
          </div>
        )}

        {/* 框选区间遮罩 */}
        {brushBox && (
          <div
            aria-hidden
            style={{left: brushBox.left, top: brushBox.top, width: brushBox.width, height: brushBox.height}}
            className="pointer-events-none absolute z-(--z-chart-hud) border border-accent bg-accent/12"
          />
        )}
      </div>
    </div>
  )
}
