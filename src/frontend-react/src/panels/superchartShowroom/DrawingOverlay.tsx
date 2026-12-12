import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import {localStamp} from '../../lib/format'
import type {IndicatorPoint} from '../dayk/indicators'
import type {KlineTemplateBar} from '../klineTemplate/projection'
import {
  buildBarKeyIndex,
  buildViewportTransform,
  calendarDaysBetween,
  channelBaselinePriceAt,
  computePositionMetrics,
  formatPositionLabel,
  indexToX,
  priceToY,
  resolveAnchorIndex,
  translateDrawing,
  updateDrawingHandle,
  xToIndex,
  yToPrice,
  type DrawingHandleId,
  type MinimalStudyList,
  type PlotRect,
  type ViewportTransform,
} from './drawingGeometry'
import {
  FIB_RATIOS,
  applyMagnetSnap,
  barKeyOf,
  dashArrayOf,
  detectUnfilledGaps,
  findVisibleExtremes,
  isDrawingAfterDay,
  isDrawingVisibleInPeriod,
  nextDrawingId,
  type DrawingAnchor,
  type DrawingObject,
  type DrawingStyle,
  type DrawingToolId,
  type DrawingVisibility,
  type MagnetMode,
} from './drawings'
import type {ChartCoordApi} from './SuperchartCanvas'

// TradingView / 观潮级交互式矢量画线与看图增强层：
//  - 优先直连 SuperchartCanvas 原生 LWC 坐标桥接（ChartCoordApi），在缩放、纵轴拖动、% / 对数坐标下 0px 零漂移；
//  - 同时支持「按住拖动松手落笔」与「单击起点 → 移动实时橡皮筋预览 → 单击落笔」（Shift 锁定水平趋势线，Ctrl 临时强磁吸）；
//  - 渲染真矢量图形（自定义颜色/线宽/虚实线、趋势延长线、价格提醒线、半透明矩形、平行通道带中轨、7 档斐波、测距框、多/空盈亏尺、文字气泡）；
//  - 渲染可见区最高/最低价极值标价与未回补跳空缺口带；
//  - 指针态支持点选、右键对象菜单、整条平移、拖手柄实时缩放，空白区域完全透传给底层 K 线平移/缩放。

interface DrawingOverlayProps {
  containerRef: RefObject<HTMLDivElement | null>
  coordApi?: ChartCoordApi | null
  code: string
  klt: string
  bars: readonly KlineTemplateBar[]
  std: readonly IndicatorPoint[]
  studies: MinimalStudyList
  visibleRange: {start: number; end: number}
  digits: number
  tool: DrawingToolId
  magnetMode: MagnetMode
  defaultVisibility: DrawingVisibility
  defaultStyle?: DrawingStyle
  hideDrawings: boolean
  showHighLowCallouts?: boolean
  showGaps?: boolean
  replayDay: string | null
  replayPicking: boolean
  drawings: readonly DrawingObject[]
  selectedDrawingId: string | null
  onSelectDrawing: (id: string | null) => void
  onCommitNewDrawing: (obj: DrawingObject) => void
  onUpdateDrawing: (updated: DrawingObject) => void
  onRequestTextInput: (pos: {x: number; y: number; anchor: DrawingAnchor; editId?: string; initialText?: string}) => void
  onDrawingContextMenu?: (e: {x: number; y: number; drawing: DrawingObject}) => void
  onHoverBarDay?: (day: string | null) => void
}

interface PointerHit {
  x: number
  y: number
  idx: number
  anchor: DrawingAnchor
  snapped: boolean
  barDay: string
}

type CreateDraft =
  | {
    kind: 'level'
    p1: DrawingAnchor
    startX: number
    startY: number
  }
  | {
    kind: 'hray'
    p1: DrawingAnchor
    startX: number
    startY: number
  }
  | {
    kind: 'trend' | 'rect' | 'fib' | 'measure'
    p1: DrawingAnchor
    p2: DrawingAnchor
    startX: number
    startY: number
    /** true 表示当前正按住鼠标拖动；false 表示单击后等待第 2 次点击 */
    dragging: boolean
  }
  | {
    kind: 'position'
    side: 'long' | 'short'
    entry: DrawingAnchor
    endKey: string
    targetPrice: number
    stopPrice: number
    startX: number
    startY: number
    dragging: boolean
  }
  | {
    kind: 'channel'
    stage: 'base' | 'width'
    p1: DrawingAnchor
    p2: DrawingAnchor
    offset: number
    startX: number
    startY: number
    dragging: boolean
  }

type EditSession =
  | {
    mode: 'handle'
    id: string
    handle: DrawingHandleId
    original: DrawingObject
    current: DrawingObject
    moved: boolean
  }
  | {
    mode: 'move'
    id: string
    original: DrawingObject
    current: DrawingObject
    startIdx: number
    startPrice: number
    moved: boolean
  }

const DRAG_THRESHOLD_PX = 8

const FIB_COLORS: Record<number, string> = {
  0: 'var(--muted)',
  0.236: 'var(--chart-k-sky)',
  0.382: 'var(--chart-k-bear-fill)',
  0.5: 'var(--accent)',
  0.618: 'var(--chart-k-bull-fill)',
  0.786: 'var(--chart-k-anomaly)',
  1: 'var(--muted)',
}

export function DrawingOverlay({
  containerRef,
  coordApi,
  code,
  klt,
  bars,
  std,
  studies,
  visibleRange,
  digits,
  tool,
  magnetMode,
  defaultVisibility,
  defaultStyle,
  hideDrawings,
  showHighLowCallouts = true,
  showGaps = false,
  replayDay,
  replayPicking,
  drawings,
  selectedDrawingId,
  onSelectDrawing,
  onCommitNewDrawing,
  onUpdateDrawing,
  onRequestTextInput,
  onDrawingContextMenu,
  onHoverBarDay,
}: DrawingOverlayProps) {
  const [paneRect, setPaneRect] = useState<PlotRect | null>(null)
  const [coordTick, setCoordTick] = useState(0)
  const [hoverHit, setHoverHit] = useState<PointerHit | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [draft, setDraft] = useState<CreateDraft | null>(null)
  const [editSession, setEditSession] = useState<EditSession | null>(null)
  const editSessionRef = useRef<EditSession | null>(null)
  editSessionRef.current = editSession

  // 订阅底层 LWC 原生坐标变更（平移/缩放/纵轴拖拽/坐标模式切换时实时 0px 同步）
  useEffect(() => {
    if (!coordApi) return
    return coordApi.subscribe(() => setCoordTick(t => t + 1))
  }, [coordApi])

  // 切换工具、标的或周期时清理未完成的画线草稿
  useEffect(() => {
    setDraft(null)
    setEditSession(null)
  }, [tool, code, klt])

  // Esc 取消正在画的草稿
  useEffect(() => {
    if (!draft) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setDraft(null)
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [draft])

  // 坐标桥尚未就绪时，仅以容器矩形作安全回退；就绪后由 coordApi 的重绘/范围/尺寸订阅驱动。
  useEffect(() => {
    if (coordApi) return
    const el = containerRef.current
    if (!el) return
    const sync = () => {
      const rect = el.getBoundingClientRect()
      const next = rect.width > 20 && rect.height > 20
        ? {left: 0, top: 0, width: rect.width, height: rect.height}
        : null
      setPaneRect(prev => {
        if (!next) return prev
        if (
          prev &&
          Math.abs(prev.left - next.left) < 0.5 &&
          Math.abs(prev.top - next.top) < 0.5 &&
          Math.abs(prev.width - next.width) < 0.5 &&
          Math.abs(prev.height - next.height) < 0.5
        ) {
          return prev
        }
        return next
      })
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [containerRef, coordApi])

  const keyToIdx = useMemo(() => buildBarKeyIndex(bars), [bars])

  const lastRectRef = useRef<PlotRect | null>(null)
  const activePaneRect = useMemo<PlotRect | null>(() => {
    void coordTick
    const next = coordApi?.paneRect() ?? paneRect
    const prev = lastRectRef.current
    if (
      prev &&
      next &&
      Math.abs(prev.left - next.left) < 0.5 &&
      Math.abs(prev.top - next.top) < 0.5 &&
      Math.abs(prev.width - next.width) < 0.5 &&
      Math.abs(prev.height - next.height) < 0.5
    ) {
      return prev
    }
    lastRectRef.current = next
    return next
  }, [coordApi, coordTick, paneRect])

  const vp = useMemo<ViewportTransform | null>(() => {
    if (!activePaneRect) return null
    return buildViewportTransform(activePaneRect, bars, std, studies, visibleRange)
  }, [activePaneRect, bars, std, studies, visibleRange])

  const toX = useCallback((idx: number): number => {
    void coordTick
    if (coordApi) {
      const x = coordApi.indexToX(idx)
      if (x != null && Number.isFinite(x)) return x
    }
    return vp ? indexToX(idx, vp) : 0
  }, [coordApi, coordTick, vp])

  const toY = useCallback((price: number): number => {
    void coordTick
    if (coordApi) {
      const y = coordApi.priceToY(price)
      if (y != null && Number.isFinite(y)) return y
    }
    return vp ? priceToY(price, vp) : 0
  }, [coordApi, coordTick, vp])

  const fromX = useCallback((x: number): number => {
    if (bars.length <= 0) return 0
    if (coordApi) {
      const idx = coordApi.xToIndex(x)
      if (idx != null && Number.isFinite(idx)) {
        return Math.max(0, Math.min(bars.length - 1, Math.round(idx)))
      }
    }
    return vp ? xToIndex(x, vp, bars.length) : 0
  }, [coordApi, vp, bars.length])

  const fromY = useCallback((y: number): number => {
    if (coordApi) {
      const p = coordApi.yToPrice(y)
      if (p != null && Number.isFinite(p)) return p
    }
    return vp ? yToPrice(y, vp) : 0
  }, [coordApi, vp])

  const visibleDrawings = useMemo(() => {
    if (hideDrawings) return []
    const codeLow = code.toLowerCase()
    return drawings.filter(d => {
      if (!d.visible || d.code.toLowerCase() !== codeLow) return false
      if (!isDrawingVisibleInPeriod(d, klt)) return false
      if (replayDay && isDrawingAfterDay(d, replayDay)) return false
      return true
    })
  }, [drawings, hideDrawings, code, klt, replayDay])

  // 把鼠标屏幕坐标转成 Pane 0 相对坐标 + 磁吸后的 (bar, price)
  const hitTestPointer = useCallback((clientX: number, clientY: number, forceStrong: boolean, disableMagnet = false): PointerHit | null => {
    const container = containerRef.current
    if (!container || !activePaneRect || !vp || bars.length === 0) return null
    const hostRect = container.getBoundingClientRect()
    const rawX = clientX - hostRect.left - activePaneRect.left
    const rawY = clientY - hostRect.top - activePaneRect.top
    const clampedX = Math.max(0, Math.min(activePaneRect.width, rawX))
    const clampedY = Math.max(0, Math.min(activePaneRect.height, rawY))

    const idx = fromX(clampedX)
    const bar = bars[idx]!
    const rawPrice = fromY(clampedY)
    const topP = fromY(0)
    const botP = fromY(activePaneRect.height)
    const span = Number.isFinite(topP) && Number.isFinite(botP) && Math.abs(topP - botP) > 1e-6
      ? Math.abs(topP - botP)
      : vp.priceHigh - vp.priceLow
    const mode: MagnetMode = disableMagnet ? 'off' : forceStrong ? 'strong' : magnetMode
    const snappedPrice = applyMagnetSnap(bar, rawPrice, mode, span)
    const snapped = Math.abs(snappedPrice - rawPrice) > 1e-6
    const finalPrice = Number(snappedPrice.toFixed(digits))

    return {
      x: toX(idx),
      y: toY(finalPrice),
      idx,
      anchor: {t: barKeyOf(bar), price: finalPrice},
      snapped,
      barDay: bar.time ? `${bar.day} ${bar.time}` : bar.day,
    }
  }, [containerRef, activePaneRect, vp, bars, fromX, fromY, toX, toY, magnetMode, digits])

  // 构造提交的 DrawingObject
  const materializeDraft = useCallback((d: CreateDraft): DrawingObject | null => {
    const now = localStamp()
    const base = {
      source: 'user' as const,
      visible: true,
      locked: false,
      visibility: defaultVisibility,
      ...(defaultStyle ? {style: {...defaultStyle}} : {}),
      code,
      klt,
      at: now,
    }
    if (d.kind === 'level') {
      return {
        ...base,
        id: nextDrawingId('lvl'),
        kind: 'level',
        label: `水平线 · ${d.p1.price.toFixed(digits)}`,
        price: d.p1.price,
        anchorDay: d.p1.t.slice(0, 10),
      }
    }
    if (d.kind === 'hray') {
      return {
        ...base,
        id: nextDrawingId('hray'),
        kind: 'hray',
        label: `水平射线 · ${d.p1.price.toFixed(digits)}`,
        from: d.p1,
      }
    }
    if (d.kind === 'channel') {
      const safeOffset = Math.abs(d.offset) < 0.01
        ? Number(Math.max(0.05, (d.p2.price || 10) * 0.03).toFixed(digits))
        : Number(d.offset.toFixed(digits))
      return {
        ...base,
        id: nextDrawingId('ch'),
        kind: 'channel',
        label: `平行通道 (${safeOffset >= 0 ? '+' : ''}${safeOffset.toFixed(digits)})`,
        from: d.p1,
        to: d.p2,
        offset: safeOffset,
      }
    }
    if (d.kind === 'measure') {
      const i1 = resolveAnchorIndex(d.p1.t, bars, keyToIdx) ?? 0
      const i2 = resolveAnchorIndex(d.p2.t, bars, keyToIdx) ?? 0
      const barCount = Math.max(1, Math.abs(i2 - i1) + 1)
      const diff = d.p2.price - d.p1.price
      const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0
      return {
        ...base,
        id: nextDrawingId('msr'),
        kind: 'measure',
        label: `测距 ${diff >= 0 ? '+' : ''}${diff.toFixed(digits)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${barCount}根`,
        from: d.p1,
        to: d.p2,
        barCount,
      }
    }
    if (d.kind === 'rect') {
      const hi = Math.max(d.p1.price, d.p2.price)
      const lo = Math.min(d.p1.price, d.p2.price)
      const amp = lo > 0 ? ((hi - lo) / lo) * 100 : 0
      return {
        ...base,
        id: nextDrawingId('rect'),
        kind: 'rect',
        label: `箱体 ${lo.toFixed(digits)}~${hi.toFixed(digits)} (${amp.toFixed(1)}%)`,
        from: d.p1,
        to: d.p2,
      }
    }
    if (d.kind === 'position') {
      return {
        ...base,
        id: nextDrawingId('pos'),
        kind: 'position',
        side: d.side,
        label: formatPositionLabel(d.side, d.entry.price, d.targetPrice, d.stopPrice, digits),
        entry: d.entry,
        endKey: d.endKey,
        targetPrice: d.targetPrice,
        stopPrice: d.stopPrice,
      }
    }
    if (d.kind === 'fib') {
      return {
        ...base,
        id: nextDrawingId('fib'),
        kind: 'fib',
        label: `斐波那契 ${d.p1.t.slice(5)} → ${d.p2.t.slice(5)}`,
        from: d.p1,
        to: d.p2,
      }
    }
    return {
      ...base,
      id: nextDrawingId('trd'),
      kind: 'trend',
      label: `趋势线 ${d.p1.price.toFixed(digits)} → ${d.p2.price.toFixed(digits)}`,
      from: d.p1,
      to: d.p2,
    }
  }, [defaultVisibility, defaultStyle, code, klt, digits, bars, keyToIdx])

  // ── 绘图模式指针事件（无缝兼容按住拖动 + 单击-移动-单击） ──
  const handleDrawPointerDown = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || !vp) return
    const hit = hitTestPointer(e.clientX, e.clientY, e.ctrlKey || e.metaKey)
    if (!hit) return
    setHoverHit(hit)
    e.currentTarget.setPointerCapture(e.pointerId)

    if (tool === 'text') {
      onRequestTextInput({
        x: vp.rect.left + hit.x,
        y: vp.rect.top + hit.y,
        anchor: hit.anchor,
      })
      return
    }

    if (tool === 'longPos' || tool === 'shortPos') {
      const side: 'long' | 'short' = tool === 'longPos' ? 'long' : 'short'
      const entryPrice = hit.anchor.price
      const tpDelta = Math.max(0.04, entryPrice * 0.1)
      const slDelta = Math.max(0.02, entryPrice * 0.05)
      const targetPrice = Number((side === 'long' ? entryPrice + tpDelta : entryPrice - tpDelta).toFixed(digits))
      const stopPrice = Number((side === 'long' ? entryPrice - slDelta : entryPrice + slDelta).toFixed(digits))
      const endIdx = Math.min(bars.length - 1, hit.idx + 16)
      setDraft({
        kind: 'position',
        side,
        entry: hit.anchor,
        endKey: barKeyOf(bars[endIdx]!),
        targetPrice,
        stopPrice,
        startX: hit.x,
        startY: hit.y,
        dragging: true,
      })
      return
    }

    if (tool === 'level' || tool === 'hray') {
      setDraft({kind: tool, p1: hit.anchor, startX: hit.x, startY: hit.y})
      return
    }

    if (tool === 'channel') {
      if (!draft) {
        setDraft({
          kind: 'channel',
          stage: 'base',
          p1: hit.anchor,
          p2: hit.anchor,
          offset: 0,
          startX: hit.x,
          startY: hit.y,
          dragging: true,
        })
        return
      }
      if (draft.kind === 'channel' && draft.stage === 'base') {
        const nextP2 = e.shiftKey ? {...hit.anchor, price: draft.p1.price} : hit.anchor
        if (draft.p1.t === nextP2.t && Math.abs(draft.p1.price - nextP2.price) < 1e-6) return
        setDraft({...draft, stage: 'width', p2: nextP2, offset: 0, dragging: false})
        return
      }
      if (draft.kind === 'channel' && draft.stage === 'width') {
        const baseAtCursor = channelBaselinePriceAt(draft.p1, draft.p2, hit.idx, bars, keyToIdx)
        const finalDraft: CreateDraft = {...draft, offset: hit.anchor.price - baseAtCursor}
        const obj = materializeDraft(finalDraft)
        setDraft(null)
        if (obj) onCommitNewDrawing(obj)
        return
      }
      return
    }

    // 两点工具：trend / rect / fib / measure
    if (tool === 'trend' || tool === 'rect' || tool === 'fib' || tool === 'measure') {
      if (!draft) {
        setDraft({
          kind: tool,
          p1: hit.anchor,
          p2: hit.anchor,
          startX: hit.x,
          startY: hit.y,
          dragging: true,
        })
      } else if (draft.kind === tool && !draft.dragging) {
        // 单击模式下的第 2 次点击落笔（保留 Shift 水平锁）
        const nextP2 = tool === 'trend' && e.shiftKey ? {...hit.anchor, price: draft.p1.price} : hit.anchor
        const finalDraft = {...draft, p2: nextP2}
        const obj = materializeDraft(finalDraft)
        setDraft(null)
        if (obj) onCommitNewDrawing(obj)
      }
    }
  }, [vp, hitTestPointer, tool, draft, bars, keyToIdx, onRequestTextInput, materializeDraft, onCommitNewDrawing])

  const handleDrawPointerMove = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    const hit = hitTestPointer(e.clientX, e.clientY, e.ctrlKey || e.metaKey)
    if (!hit) return
    setHoverHit(hit)
    onHoverBarDay?.(hit.barDay)

    if (!draft) return
    if (draft.kind === 'level' || draft.kind === 'hray') {
      setDraft({...draft, p1: hit.anchor})
      return
    }
    if (draft.kind === 'position') {
      const dist = Math.hypot(hit.x - draft.startX, hit.y - draft.startY)
      if (dist >= DRAG_THRESHOLD_PX) {
        const entryP = draft.entry.price
        const isLong = draft.side === 'long'
        const diff = hit.anchor.price - entryP
        const endKey = hit.idx > (resolveAnchorIndex(draft.entry.t, bars, keyToIdx) ?? 0)
          ? hit.anchor.t
          : draft.endKey
        const minStep = Number((10 ** -digits).toFixed(digits))
        if ((isLong && diff > minStep) || (!isLong && diff < -minStep)) {
          const tp = Number(Math.max(minStep, hit.anchor.price).toFixed(digits))
          const sl = Number(Math.max(minStep, entryP - diff * 0.5).toFixed(digits))
          setDraft({...draft, endKey, targetPrice: tp, stopPrice: sl})
        } else if (Math.abs(diff) > minStep) {
          const sl = Number(Math.max(minStep, hit.anchor.price).toFixed(digits))
          const tp = Number(Math.max(minStep, entryP - diff * 2).toFixed(digits))
          setDraft({...draft, endKey, targetPrice: tp, stopPrice: sl})
        } else {
          setDraft({...draft, endKey})
        }
      }
      return
    }
    if (draft.kind === 'channel') {
      if (draft.stage === 'base') {
        const p2 = e.shiftKey ? {...hit.anchor, price: draft.p1.price} : hit.anchor
        setDraft({...draft, p2})
      } else {
        const baseAtCursor = channelBaselinePriceAt(draft.p1, draft.p2, hit.idx, bars, keyToIdx)
        setDraft({...draft, offset: hit.anchor.price - baseAtCursor})
      }
      return
    }
    const nextP2 = draft.kind === 'trend' && e.shiftKey
      ? {...hit.anchor, price: draft.p1.price}
      : hit.anchor
    setDraft({...draft, p2: nextP2})
  }, [hitTestPointer, onHoverBarDay, draft, bars, keyToIdx, digits])

  const handleDrawPointerUp = useCallback((e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const hit = hitTestPointer(e.clientX, e.clientY, e.ctrlKey || e.metaKey)
    if (!draft || !hit) return

    if (draft.kind === 'level' || draft.kind === 'hray') {
      const obj = materializeDraft({...draft, p1: hit.anchor})
      setDraft(null)
      if (obj) onCommitNewDrawing(obj)
      return
    }

    if (draft.kind === 'position') {
      const obj = materializeDraft(draft)
      setDraft(null)
      if (obj) onCommitNewDrawing(obj)
      return
    }

    const dist = Math.hypot(hit.x - draft.startX, hit.y - draft.startY)

    if (draft.kind === 'channel') {
      if (draft.stage === 'base' && draft.dragging) {
        if (dist >= DRAG_THRESHOLD_PX) {
          // 拖动完基线，进入第 3 步实时拉宽平行通道（保留 Shift 水平锁）
          const nextP2 = e.shiftKey ? {...hit.anchor, price: draft.p1.price} : hit.anchor
          setDraft({...draft, stage: 'width', p2: nextP2, offset: 0, dragging: false})
        } else {
          // 单击模式，等待第 2 次点击确定基线终点
          setDraft({...draft, dragging: false})
        }
      }
      return
    }

    // 两点工具：拖动距离 >= 8px 松手直接落笔（保留 Shift 水平锁）；否则切换为「移动预览 + 再次点击落笔」
    if (draft.dragging) {
      if (dist >= DRAG_THRESHOLD_PX) {
        const nextP2 = draft.kind === 'trend' && e.shiftKey ? {...hit.anchor, price: draft.p1.price} : hit.anchor
        const obj = materializeDraft({...draft, p2: nextP2})
        setDraft(null)
        if (obj) onCommitNewDrawing(obj)
      } else {
        setDraft({...draft, dragging: false})
      }
    }
  }, [hitTestPointer, draft, materializeDraft, onCommitNewDrawing])

  // ── 已有对象的编辑拖拽（全局 window 监听；整条平移关闭磁吸防抖动，手柄缩放保留磁吸） ──
  useEffect(() => {
    if (!editSession) return
    const onMove = (e: PointerEvent) => {
      const cur = editSessionRef.current
      if (!cur || !vp) return
      const hit = hitTestPointer(e.clientX, e.clientY, e.ctrlKey || e.metaKey, cur.mode === 'move')
      if (!hit) return
      if (cur.mode === 'handle') {
        const updated = updateDrawingHandle(cur.original, cur.handle, hit.anchor, bars, keyToIdx, digits)
        setEditSession({...cur, current: updated, moved: true})
      } else {
        const deltaIdx = hit.idx - cur.startIdx
        const deltaPrice = hit.anchor.price - cur.startPrice
        if (deltaIdx === 0 && Math.abs(deltaPrice) < 1e-6) return
        const updated = translateDrawing(cur.original, deltaIdx, deltaPrice, bars, keyToIdx, digits)
        setEditSession({...cur, current: updated, moved: true})
      }
    }
    const onUp = () => {
      const cur = editSessionRef.current
      setEditSession(null)
      if (cur && cur.moved) {
        onUpdateDrawing(cur.current)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [editSession != null, vp, hitTestPointer, bars, keyToIdx, digits, onUpdateDrawing])

  const startBodyDrag = useCallback((e: ReactPointerEvent, d: DrawingObject) => {
    if (e.button !== 0) return
    e.stopPropagation()
    onSelectDrawing(d.id)
    if (d.locked) return
    const hit = hitTestPointer(e.clientX, e.clientY, false, true)
    if (!hit) return
    setEditSession({
      mode: 'move',
      id: d.id,
      original: d,
      current: d,
      startIdx: hit.idx,
      startPrice: hit.anchor.price,
      moved: false,
    })
  }, [onSelectDrawing, hitTestPointer])

  const startHandleDrag = useCallback((e: ReactPointerEvent, d: DrawingObject, handle: DrawingHandleId) => {
    if (e.button !== 0) return
    e.stopPropagation()
    onSelectDrawing(d.id)
    if (d.locked) return
    setEditSession({
      mode: 'handle',
      id: d.id,
      handle,
      original: d,
      current: d,
      moved: false,
    })
  }, [onSelectDrawing])

  // 可见区最高 / 最低价极值标价与未回补跳空缺口计算（移到早返回之前并用 useMemo 缓存，避免每帧重算）
  const fromIdx = vp ? Math.max(0, Math.floor(vp.logicalFrom)) : 0
  const toIdx = vp ? Math.min(bars.length - 1, Math.ceil(vp.logicalTo)) : 0
  const extremes = useMemo(
    () => (showHighLowCallouts && vp && bars.length > 0 ? findVisibleExtremes(bars, fromIdx, toIdx) : null),
    [showHighLowCallouts, vp != null, bars, fromIdx, toIdx],
  )
  const unfilledGaps = useMemo(
    () => (showGaps && bars.length > 0 ? detectUnfilledGaps(bars, 5) : []),
    [showGaps, bars],
  )

  if (!activePaneRect || !vp || bars.length === 0) return null

  const drawingMode = tool !== 'cursor' && tool !== 'brush' && !replayPicking

  // 合并正在编辑拖拽中的实时形态
  const renderedDrawings = visibleDrawings.map(d =>
    editSession && editSession.id === d.id ? editSession.current : d,
  )

  const anchorXY = (a: DrawingAnchor): {x: number; y: number} | null => {
    const idx = resolveAnchorIndex(a.t, bars, keyToIdx)
    if (idx == null) return null
    return {x: toX(idx), y: toY(a.price)}
  }

  // 渲染单个矢量图形（既用于已落笔对象，也用于实时预览草稿！）
  const renderShape = (
    d: DrawingObject,
    opts: {isDraft?: boolean; isSelected?: boolean; isHovered?: boolean},
  ) => {
    const isDraft = !!opts.isDraft
    const isSelected = !!opts.isSelected
    const isHovered = !!opts.isHovered
    const interactive = !drawingMode && tool !== 'brush' && !replayPicking && !isDraft
    const strokeMain = d.kind === 'alert'
      ? 'var(--warn)'
      : d.style?.color
        ? d.style.color
        : isDraft || isSelected
          ? 'var(--accent)'
          : d.source === 'structure'
            ? 'var(--chart-k-bear-fill)'
            : 'var(--accent)'
    const baseW = d.style?.width ?? 1.5
    const strokeW = isSelected || isHovered ? Math.max(baseW + 0.5, 2) : baseW
    const customDash = dashArrayOf(d.style?.dash)
    const hitPointer = interactive ? 'stroke' : 'none'
    const allPointer = interactive ? 'all' : 'none'
    const bodyCursor = interactive ? (d.locked ? 'not-allowed' : 'grab') : 'crosshair'

    const handleObjCtx = (e: ReactMouseEvent) => {
      if (!interactive || !onDrawingContextMenu) return
      e.preventDefault()
      e.stopPropagation()
      onSelectDrawing(d.id)
      onDrawingContextMenu({x: e.clientX, y: e.clientY, drawing: d})
    }

    const renderHandle = (cx: number, cy: number, handle: DrawingHandleId, color = strokeMain) => {
      if (!isSelected && !isDraft) return null
      return (
        <circle
          key={handle}
          cx={cx}
          cy={cy}
          r={isDraft ? 4 : 5}
          fill="var(--panel)"
          stroke={color}
          strokeWidth={2}
          style={{pointerEvents: interactive && !d.locked ? 'all' : 'none', cursor: 'move'}}
          onPointerDown={e => interactive && startHandleDrag(e, d, handle)}
        />
      )
    }

    if (d.kind === 'level' || d.kind === 'alert') {
      const y = toY(d.price)
      const anchorIdx = resolveAnchorIndex(d.anchorDay, bars, keyToIdx) ?? Math.max(0, bars.length - 1)
      const ax = Math.max(18, Math.min(activePaneRect.width - 80, toX(anchorIdx)))
      const isAlert = d.kind === 'alert'
      const badgeW = isAlert ? 74 : 60
      return (
        <g key={d.id} opacity={isDraft ? 0.88 : 1} onContextMenu={handleObjCtx}>
          <line
            x1={0}
            x2={vp.rect.width}
            y1={y}
            y2={y}
            stroke="transparent"
            strokeWidth={12}
            style={{pointerEvents: hitPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <line
            x1={0}
            x2={vp.rect.width}
            y1={y}
            y2={y}
            stroke={strokeMain}
            strokeWidth={strokeW}
            strokeDasharray={isDraft ? '5 4' : (d.style?.dash ? customDash : isAlert ? '4 3' : '6 3')}
            style={{pointerEvents: 'none'}}
          />
          {/* 右侧价格胶囊（高对比浮层底 + 语义描边，双主题黄/紫均满足 AA 可读性） */}
          <g
            transform={`translate(${vp.rect.width - badgeW - 2}, ${y - 9})`}
            style={{pointerEvents: allPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
          >
            <rect width={badgeW} height={18} rx={4} fill="var(--float)" stroke={strokeMain} strokeWidth={1.2} />
            <text x={badgeW / 2} y={12.5} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="var(--fg)" className="num">
              {isAlert ? `🔔 ${d.price.toFixed(digits)}` : d.price.toFixed(digits)}
            </text>
          </g>
          {/* 线上文字标签 */}
          <text
            x={Math.max(8, ax + 10)}
            y={y - 5}
            fill={strokeMain}
            fontSize={10.5}
            fontWeight={500}
            style={{pointerEvents: 'none'}}
          >
            {d.label}
          </text>
          {renderHandle(ax, y, 'p1')}
        </g>
      )
    }

    if (d.kind === 'hray') {
      const p1 = anchorXY(d.from)
      if (!p1) return null
      return (
        <g key={d.id} opacity={isDraft ? 0.88 : 1} onContextMenu={handleObjCtx}>
          <line
            x1={p1.x}
            x2={vp.rect.width}
            y1={p1.y}
            y2={p1.y}
            stroke="transparent"
            strokeWidth={12}
            style={{pointerEvents: hitPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <line
            x1={p1.x}
            x2={vp.rect.width}
            y1={p1.y}
            y2={p1.y}
            stroke={strokeMain}
            strokeWidth={strokeW}
            strokeDasharray={customDash}
            style={{pointerEvents: 'none'}}
          />
          <circle cx={p1.x} cy={p1.y} r={3} fill={strokeMain} style={{pointerEvents: 'none'}} />
          <g transform={`translate(${vp.rect.width - 62}, ${p1.y - 9})`} style={{pointerEvents: 'none'}}>
            <rect width={60} height={18} rx={4} fill="var(--float)" stroke={strokeMain} strokeWidth={1.2} />
            <text x={30} y={12.5} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="var(--fg)" className="num">
              {d.from.price.toFixed(digits)}
            </text>
          </g>
          {renderHandle(p1.x, p1.y, 'p1')}
        </g>
      )
    }

    if (d.kind === 'text') {
      const pt = anchorXY(d.anchor)
      if (!pt) return null
      const displayLabel = d.text.length > 18 ? `${d.text.slice(0, 17)}…` : d.text
      const estW = Math.max(54, Math.min(220, displayLabel.length * 11 + 22))
      return (
        <g
          key={d.id}
          transform={`translate(${pt.x}, ${pt.y})`}
          style={{pointerEvents: allPointer, cursor: bodyCursor}}
          onPointerDown={e => interactive && startBodyDrag(e, d)}
          onContextMenu={handleObjCtx}
          onDoubleClick={e => {
            if (!interactive || d.locked) return
            e.stopPropagation()
            onRequestTextInput({
              x: vp.rect.left + pt.x,
              y: vp.rect.top + pt.y,
              anchor: d.anchor,
              editId: d.id,
              initialText: d.text,
            })
          }}
          onPointerEnter={() => interactive && setHoveredId(d.id)}
          onPointerLeave={() => interactive && setHoveredId(null)}
        >
          <circle cx={0} cy={0} r={3.5} fill={strokeMain} />
          <line x1={0} y1={0} x2={8} y2={-12} stroke={strokeMain} strokeWidth={1.2} />
          <rect
            x={8}
            y={-26}
            width={estW}
            height={22}
            rx={6}
            fill="var(--float)"
            stroke={isSelected || isHovered ? strokeMain : 'var(--line)'}
            strokeWidth={isSelected ? 1.5 : 1}
          />
          <text x={16} y={-11.5} fill="var(--fg)" fontSize={11} fontWeight={500}>
            {displayLabel}
          </text>
        </g>
      )
    }

    if (d.kind === 'position') {
      const eIdx = resolveAnchorIndex(d.entry.t, bars, keyToIdx)
      const endIdx = resolveAnchorIndex(d.endKey, bars, keyToIdx)
      if (eIdx == null || endIdx == null) return null
      const x1 = toX(eIdx)
      const rawX2 = toX(endIdx)
      const x2 = Math.max(x1 + 56, rawX2)
      const w = x2 - x1
      const yEntry = toY(d.entry.price)
      const yTarget = toY(d.targetPrice)
      const yStop = toY(d.stopPrice)
      const profitTop = Math.min(yEntry, yTarget)
      const profitH = Math.max(2, Math.abs(yTarget - yEntry))
      const stopTop = Math.min(yEntry, yStop)
      const stopH = Math.max(2, Math.abs(yStop - yEntry))
      const {rewardPct, riskPct, rr} = computePositionMetrics(d.side, d.entry.price, d.targetPrice, d.stopPrice)
      const profitColor = 'var(--up)'
      const stopColor = 'var(--down)'
      const midX = x1 + w / 2
      return (
        <g key={d.id} opacity={isDraft ? 0.92 : 1} onContextMenu={handleObjCtx}>
          {/* 盈利区 */}
          <rect
            x={x1}
            y={profitTop}
            width={w}
            height={profitH}
            fill={profitColor}
            fillOpacity={isSelected ? 0.2 : 0.14}
            stroke={profitColor}
            strokeWidth={1}
            strokeOpacity={0.65}
            style={{pointerEvents: allPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          {/* 止损区 */}
          <rect
            x={x1}
            y={stopTop}
            width={w}
            height={stopH}
            fill={stopColor}
            fillOpacity={isSelected ? 0.2 : 0.14}
            stroke={stopColor}
            strokeWidth={1}
            strokeOpacity={0.65}
            style={{pointerEvents: allPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          {/* 入场基线 */}
          <line
            x1={x1}
            x2={x2}
            y1={yEntry}
            y2={yEntry}
            stroke="var(--fg)"
            strokeWidth={1.4}
            strokeDasharray="4 3"
            style={{pointerEvents: 'none'}}
          />
          {/* 止盈标（贴外沿放置，绝不与入场中线盈亏比重叠） */}
          <g transform={`translate(${x1}, ${yTarget < yEntry ? Math.max(2, yTarget - 19) : Math.min(activePaneRect.height - 18, yTarget + 3)})`} style={{pointerEvents: 'none'}}>
            <rect width={156} height={16} rx={3} fill={profitColor} fillOpacity={0.92} />
            <text x={6} y={11.5} fontSize={9.5} fontWeight={600} className="num fill-white">
              目标 {d.targetPrice.toFixed(digits)} ({rewardPct >= 0 ? '+' : ''}{rewardPct.toFixed(2)}%)
            </text>
          </g>
          {/* 中线盈亏比浮标 */}
          <g transform={`translate(${Math.max(4, Math.min(activePaneRect.width - 156, midX - 74))}, ${yEntry - 10})`} style={{pointerEvents: 'none'}}>
            <rect width={148} height={20} rx={5} fill="var(--float)" stroke={isSelected ? 'var(--accent)' : 'var(--line)'} strokeWidth={1.2} />
            <text x={74} y={13.5} textAnchor="middle" fill="var(--fg)" fontSize={10} fontWeight={600} className="num">
              {d.side === 'long' ? '做多' : '做空'} · 盈亏比 {rr != null ? `1:${rr.toFixed(2)}` : '—'}
            </text>
          </g>
          {/* 止损标（贴外沿放置，绝不与入场中线盈亏比重叠） */}
          <g transform={`translate(${x1}, ${yStop > yEntry ? Math.min(activePaneRect.height - 18, yStop + 3) : Math.max(2, yStop - 19)})`} style={{pointerEvents: 'none'}}>
            <rect width={156} height={16} rx={3} fill={stopColor} fillOpacity={0.92} />
            <text x={6} y={11.5} fontSize={9.5} fontWeight={600} className="num fill-white">
              止损 {d.stopPrice.toFixed(digits)} ({riskPct >= 0 ? '-' : '+'}{Math.abs(riskPct).toFixed(2)}%)
            </text>
          </g>
          {renderHandle(x1, yEntry, 'p1', 'var(--fg)')}
          {renderHandle(midX, yTarget, 'target', profitColor)}
          {renderHandle(midX, yStop, 'stop', stopColor)}
          {renderHandle(x2, yEntry, 'right', 'var(--accent)')}
        </g>
      )
    }

    const p1 = anchorXY(d.from)
    const p2 = anchorXY(d.to)
    if (!p1 || !p2) return null

    if (d.kind === 'trend') {
      // 支持向右延长 / 双向延长射线（先按左右端点排序，确保从右向左画的趋势线选「向右射线」仍向右延伸）
      const leftPt = p1.x <= p2.x ? p1 : p2
      const rightPt = p1.x <= p2.x ? p2 : p1
      let x1 = leftPt.x
      let y1 = leftPt.y
      let x2 = rightPt.x
      let y2 = rightPt.y
      const dx = rightPt.x - leftPt.x
      const dy = rightPt.y - leftPt.y
      if (Math.abs(dx) > 0.5 && d.extend && d.extend !== 'none') {
        const slope = dy / dx
        if (d.extend === 'right' || d.extend === 'both') {
          x2 = vp.rect.width
          y2 = leftPt.y + slope * (x2 - leftPt.x)
        }
        if (d.extend === 'both') {
          x1 = 0
          y1 = leftPt.y + slope * (x1 - leftPt.x)
        }
      }
      return (
        <g key={d.id} opacity={isDraft ? 0.9 : 1} onContextMenu={handleObjCtx}>
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="transparent"
            strokeWidth={14}
            style={{pointerEvents: hitPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={strokeMain}
            strokeWidth={strokeW}
            strokeDasharray={isDraft ? '5 3' : customDash}
            style={{pointerEvents: 'none'}}
          />
          {renderHandle(p1.x, p1.y, 'p1')}
          {renderHandle(p2.x, p2.y, 'p2')}
        </g>
      )
    }

    if (d.kind === 'channel') {
      const y1Par = toY(d.from.price + d.offset)
      const y2Par = toY(d.to.price + d.offset)
      const y1Mid = (p1.y + y1Par) / 2
      const y2Mid = (p2.y + y2Par) / 2
      const polyPts = `${p1.x},${p1.y} ${p2.x},${p2.y} ${p2.x},${y2Par} ${p1.x},${y1Par}`
      return (
        <g key={d.id} opacity={isDraft ? 0.9 : 1} onContextMenu={handleObjCtx}>
          <polygon
            points={polyPts}
            fill={strokeMain}
            fillOpacity={isSelected ? 0.14 : 0.09}
            style={{pointerEvents: allPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={strokeMain} strokeWidth={strokeW} strokeDasharray={isDraft ? '5 3' : customDash} style={{pointerEvents: 'none'}} />
          <line x1={p1.x} y1={y1Par} x2={p2.x} y2={y2Par} stroke={strokeMain} strokeWidth={strokeW} strokeDasharray={isDraft ? '5 3' : customDash} style={{pointerEvents: 'none'}} />
          <line
            x1={p1.x}
            y1={y1Mid}
            x2={p2.x}
            y2={y2Mid}
            stroke={strokeMain}
            strokeWidth={1}
            strokeDasharray="4 4"
            opacity={0.75}
            style={{pointerEvents: 'none'}}
          />
          {renderHandle(p1.x, p1.y, 'p1')}
          {renderHandle(p2.x, p2.y, 'p2')}
          {renderHandle(p2.x, y2Par, 'offset')}
        </g>
      )
    }

    if (d.kind === 'rect') {
      const rx = Math.min(p1.x, p2.x)
      const ry = Math.min(p1.y, p2.y)
      const rw = Math.max(2, Math.abs(p2.x - p1.x))
      const rh = Math.max(2, Math.abs(p2.y - p1.y))
      const hi = Math.max(d.from.price, d.to.price)
      const lo = Math.min(d.from.price, d.to.price)
      const amp = lo > 0 ? ((hi - lo) / lo) * 100 : 0
      return (
        <g key={d.id} opacity={isDraft ? 0.9 : 1} onContextMenu={handleObjCtx}>
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={strokeMain}
            fillOpacity={isSelected ? 0.14 : 0.09}
            stroke={strokeMain}
            strokeWidth={strokeW}
            strokeDasharray={isDraft ? '5 3' : customDash}
            style={{pointerEvents: allPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <text
            x={rx + 6}
            y={ry + 14}
            fill={strokeMain}
            fontSize={10.5}
            fontWeight={600}
            className="num"
            style={{pointerEvents: 'none'}}
          >
            {lo.toFixed(digits)} ~ {hi.toFixed(digits)} ({amp.toFixed(1)}%)
          </text>
          {renderHandle(p1.x, p1.y, 'p1')}
          {renderHandle(p2.x, p2.y, 'p2')}
        </g>
      )
    }

    if (d.kind === 'fib') {
      const leftX = Math.min(p1.x, p2.x)
      const rightX = Math.max(p1.x, p2.x, Math.min(activePaneRect.width - 4, Math.max(p1.x, p2.x) + 120))
      const span = d.to.price - d.from.price
      const ys = FIB_RATIOS.map(r => ({
        ratio: r,
        price: d.from.price + span * r,
        y: toY(d.from.price + span * r),
        color: FIB_COLORS[r] ?? 'var(--accent)',
      }))
      return (
        <g key={d.id} opacity={isDraft ? 0.92 : 1} onContextMenu={handleObjCtx}>
          {/* 柔和黄金区段着色 */}
          {ys.slice(0, -1).map((cur, i) => {
            const nxt = ys[i + 1]!
            const top = Math.min(cur.y, nxt.y)
            const h = Math.abs(nxt.y - cur.y)
            return (
              <rect
                key={cur.ratio}
                x={leftX}
                y={top}
                width={Math.max(10, rightX - leftX)}
                height={h}
                fill={nxt.color}
                fillOpacity={i % 2 === 0 ? 0.05 : 0.08}
                style={{pointerEvents: 'none'}}
              />
            )
          })}
          {/* 对角波段轴线（可点选拖动） */}
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke="transparent"
            strokeWidth={14}
            style={{pointerEvents: hitPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke={strokeMain}
            strokeWidth={1.2}
            strokeDasharray="4 4"
            style={{pointerEvents: 'none'}}
          />
          {/* 7 档水平回撤线与行内标价 */}
          {ys.map(lv => (
            <g key={lv.ratio} style={{pointerEvents: 'none'}}>
              <line
                x1={leftX}
                x2={rightX}
                y1={lv.y}
                y2={lv.y}
                stroke={lv.color}
                strokeWidth={lv.ratio === 0.5 || lv.ratio === 0.618 ? 1.4 : 1}
              />
              <text
                x={leftX + 4}
                y={lv.y - 3}
                fill={lv.color}
                fontSize={10}
                fontWeight={lv.ratio === 0.618 ? 600 : 500}
                className="num"
              >
                {(lv.ratio * 100).toFixed(1)}% ({lv.price.toFixed(digits)})
              </text>
            </g>
          ))}
          {renderHandle(p1.x, p1.y, 'p1')}
          {renderHandle(p2.x, p2.y, 'p2')}
        </g>
      )
    }

    if (d.kind === 'measure') {
      const rx = Math.min(p1.x, p2.x)
      const ry = Math.min(p1.y, p2.y)
      const rw = Math.max(2, Math.abs(p2.x - p1.x))
      const rh = Math.max(2, Math.abs(p2.y - p1.y))
      const diff = d.to.price - d.from.price
      const pct = d.from.price > 0 ? (diff / d.from.price) * 100 : 0
      const up = diff >= 0
      const toneColor = up ? 'var(--up)' : 'var(--down)'
      const i1 = resolveAnchorIndex(d.from.t, bars, keyToIdx) ?? 0
      const i2 = resolveAnchorIndex(d.to.t, bars, keyToIdx) ?? 0
      const barCnt = Math.max(1, Math.abs(i2 - i1) + 1)
      const calDays = calendarDaysBetween(d.from.t, d.to.t)
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const cardY = up ? Math.max(8, ry - 44) : Math.min(vp.rect.height - 46, ry + rh + 8)
      const cardX = Math.max(8, Math.min(vp.rect.width - 196, midX - 94))

      return (
        <g key={d.id} opacity={isDraft ? 0.94 : 1} onContextMenu={handleObjCtx}>
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={toneColor}
            fillOpacity={0.14}
            stroke={toneColor}
            strokeWidth={1.3}
            style={{pointerEvents: allPointer, cursor: bodyCursor}}
            onPointerDown={e => interactive && startBodyDrag(e, d)}
            onPointerEnter={() => interactive && setHoveredId(d.id)}
            onPointerLeave={() => interactive && setHoveredId(null)}
          />
          <line x1={p1.x} y1={midY} x2={p2.x} y2={midY} stroke={toneColor} strokeWidth={1.2} strokeDasharray="3 3" style={{pointerEvents: 'none'}} />
          <line x1={midX} y1={p1.y} x2={midX} y2={p2.y} stroke={toneColor} strokeWidth={1.2} strokeDasharray="3 3" style={{pointerEvents: 'none'}} />
          {/* 测距统计浮标 */}
          <g transform={`translate(${cardX}, ${cardY})`} style={{pointerEvents: 'none'}}>
            <rect width={188} height={36} rx={6} fill={toneColor} fillOpacity={0.94} />
            <text x={94} y={14.5} textAnchor="middle" fontSize={11} fontWeight={600} className="num fill-white">
              {diff >= 0 ? '+' : ''}{diff.toFixed(digits)} ({pct >= 0 ? '+' : ''}{pct.toFixed(2)}%)
            </text>
            <text x={94} y={29} textAnchor="middle" fillOpacity={0.9} fontSize={10} className="num fill-white">
              {barCnt} 根 K 线 · {calDays} 自然日
            </text>
          </g>
          {renderHandle(p1.x, p1.y, 'p1')}
          {renderHandle(p2.x, p2.y, 'p2')}
        </g>
      )
    }

    return null
  }

  // 把正在绘制的 draft 转成临时预览对象，实时渲染！
  const draftPreviewObj: DrawingObject | null = draft ? materializeDraft(draft) : null

  return (
    <svg
      width={activePaneRect.width}
      height={activePaneRect.height}
      aria-label={drawingMode ? '画线交互画布' : '矢量绘图图层'}
      style={{
        position: 'absolute',
        left: activePaneRect.left,
        top: activePaneRect.top,
        zIndex: drawingMode ? 12 : 4,
        pointerEvents: drawingMode ? 'all' : 'none',
        cursor: drawingMode ? 'crosshair' : 'default',
        overflow: 'hidden',
        userSelect: 'none',
      }}
      onPointerDown={drawingMode ? handleDrawPointerDown : undefined}
      onPointerMove={drawingMode ? handleDrawPointerMove : undefined}
      onPointerUp={drawingMode ? handleDrawPointerUp : undefined}
      onPointerLeave={drawingMode ? () => setHoverHit(null) : undefined}
    >
      {/* 0a. 未回补跳空缺口带（柔和半透明延伸至右侧，附价位区间） */}
      {unfilledGaps.map(gap => {
        const gx = Math.max(0, toX(gap.barIdx))
        if (gx > activePaneRect.width - 12) return null
        const yTop = toY(gap.high)
        const yBot = toY(gap.low)
        const gh = Math.max(2, yBot - yTop)
        const tone = gap.direction === 'up' ? 'var(--up)' : 'var(--down)'
        return (
          <g key={`gap_${gap.barIdx}`} style={{pointerEvents: 'none'}}>
            <rect
              x={gx}
              y={yTop}
              width={Math.max(8, activePaneRect.width - gx)}
              height={gh}
              fill={tone}
              fillOpacity={0.11}
            />
            <line x1={gx} x2={activePaneRect.width} y1={yTop} y2={yTop} stroke={tone} strokeWidth={0.8} strokeDasharray="3 3" opacity={0.65} />
            <line x1={gx} x2={activePaneRect.width} y1={yBot} y2={yBot} stroke={tone} strokeWidth={0.8} strokeDasharray="3 3" opacity={0.65} />
            <text
              x={Math.min(activePaneRect.width - 124, gx + 6)}
              y={yTop + Math.min(12, Math.max(10, gh / 2 + 3))}
              fill={tone}
              fontSize={9.5}
              fontWeight={500}
              className="num"
            >
              {gap.direction === 'up' ? '向上缺口' : '向下缺口'} {gap.low.toFixed(digits)}–{gap.high.toFixed(digits)}
            </text>
          </g>
        )
      })}

      {/* 0b. 可见区最高 / 最低价标价（观潮 / TradingView 同款水平指针） */}
      {extremes && (() => {
        const hx = toX(extremes.highIdx)
        const hy = toY(extremes.highPrice)
        const lx = toX(extremes.lowIdx)
        const ly = toY(extremes.lowPrice)
        const highRight = hx < activePaneRect.width * 0.78
        const lowRight = lx < activePaneRect.width * 0.78
        return (
          <g style={{pointerEvents: 'none'}}>
            {hx >= 4 && hx <= activePaneRect.width - 4 && (
              <g>
                <line
                  x1={hx}
                  y1={hy}
                  x2={highRight ? hx + 18 : hx - 18}
                  y2={hy}
                  stroke="var(--muted)"
                  strokeWidth={1}
                />
                <text
                  x={highRight ? hx + 22 : hx - 22}
                  y={hy + 3.5}
                  textAnchor={highRight ? 'start' : 'end'}
                  fill="var(--fg)"
                  fontSize={10.5}
                  fontWeight={500}
                  className="num"
                >
                  {extremes.highPrice.toFixed(digits)}
                </text>
              </g>
            )}
            {lx >= 4 && lx <= activePaneRect.width - 4 && (
              <g>
                <line
                  x1={lx}
                  y1={ly}
                  x2={lowRight ? lx + 18 : lx - 18}
                  y2={ly}
                  stroke="var(--muted)"
                  strokeWidth={1}
                />
                <text
                  x={lowRight ? lx + 22 : lx - 22}
                  y={ly + 3.5}
                  textAnchor={lowRight ? 'start' : 'end'}
                  fill="var(--fg)"
                  fontSize={10.5}
                  fontWeight={500}
                  className="num"
                >
                  {extremes.lowPrice.toFixed(digits)}
                </text>
              </g>
            )}
          </g>
        )
      })()}

      {/* 1. 所有已落笔绘图 */}
      {renderedDrawings.map(d =>
        renderShape(d, {
          isSelected: selectedDrawingId === d.id,
          isHovered: hoveredId === d.id,
        }),
      )}

      {/* 2. 正在拖动或移动中的实时橡皮筋预览 */}
      {draftPreviewObj && renderShape(draftPreviewObj, {isDraft: true})}

      {/* 3. 绘图工具悬停落笔前的实时准星、磁吸指示圈与单点预览线 */}
      {drawingMode && hoverHit && (
        <g style={{pointerEvents: 'none'}}>
          {!draft && tool === 'level' && (
            <line
              x1={0}
              x2={activePaneRect.width}
              y1={hoverHit.y}
              y2={hoverHit.y}
              stroke="var(--accent)"
              strokeWidth={1.2}
              strokeDasharray="4 4"
              opacity={0.7}
            />
          )}
          {!draft && tool === 'hray' && (
            <line
              x1={hoverHit.x}
              x2={activePaneRect.width}
              y1={hoverHit.y}
              y2={hoverHit.y}
              stroke="var(--accent)"
              strokeWidth={1.2}
              strokeDasharray="4 4"
              opacity={0.7}
            />
          )}
          {/* 磁吸指示环 / 光标锚点 */}
          <circle
            cx={hoverHit.x}
            cy={hoverHit.y}
            r={hoverHit.snapped ? 6 : 4}
            fill={hoverHit.snapped ? 'var(--accent)' : 'var(--panel)'}
            fillOpacity={hoverHit.snapped ? 0.22 : 0.9}
            stroke="var(--accent)"
            strokeWidth={hoverHit.snapped ? 2 : 1.5}
          />
          {hoverHit.snapped && (
            <circle cx={hoverHit.x} cy={hoverHit.y} r={2.2} fill="var(--accent)" />
          )}
          {/* 右侧实时价位小标 */}
          <g transform={`translate(${activePaneRect.width - 62}, ${Math.max(2, Math.min(activePaneRect.height - 20, hoverHit.y - 9))})`}>
            <rect width={60} height={18} rx={4} fill="var(--float)" stroke="var(--accent)" strokeWidth={1} />
            <text x={30} y={12.5} textAnchor="middle" fill="var(--accent)" fontSize={10} fontWeight={600} className="num">
              {hoverHit.anchor.price.toFixed(digits)}
            </text>
          </g>
        </g>
      )}
    </svg>
  )
}
