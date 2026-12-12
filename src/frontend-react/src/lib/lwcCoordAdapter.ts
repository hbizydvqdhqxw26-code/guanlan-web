import type {IChartApi, IPanePrimitive, ISeriesApi, Logical, SeriesType, Time} from 'lightweight-charts'

export interface PlotRect {
  left: number
  top: number
  width: number
  height: number
}

export interface LwcCoordApi {
  indexToX(idx: number): number | null
  xToIndex(x: number): number | null
  priceToY(price: number): number | null
  yToPrice(y: number): number | null
  paneRect(): PlotRect | null
  subscribe(cb: () => void): () => void
}

function positiveSize(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0
}

export function pricePaneHeight(chart: Pick<IChartApi, 'panes'> | null | undefined, paneIndex = 0): number {
  try {
    return positiveSize(chart?.panes()[paneIndex]?.getHeight())
  } catch {
    return 0
  }
}

export function clampToPricePane(y: number, paneH: number): number {
  return Math.max(0, Math.min(y, paneH))
}

export function isOnPricePane(y: number, paneH: number): boolean {
  return Number.isFinite(paneH) && paneH > 0 && y >= 0 && y <= paneH
}

export function pointerYToPrice(rawY: number, paneH: number, coordToPrice: (y: number) => number | null): number | null {
  if (paneH <= 0) return null
  if (!isOnPricePane(rawY, paneH)) return null
  return coordToPrice(clampToPricePane(rawY, paneH))
}

export function measurePaneRect(
  chart: Pick<IChartApi, 'panes' | 'timeScale'> | null | undefined,
  hostEl: HTMLElement | null | undefined,
  paneIndex = 0,
): PlotRect | null {
  if (!chart || !hostEl) return null
  const pane = chart.panes()[paneIndex]
  if (!pane) return null

  const height = positiveSize(pane.getHeight())
  if (!height) return null

  const paneEl = pane.getHTMLElement()
  if (!paneEl && paneIndex > 0) return null
  const hostRect = hostEl.getBoundingClientRect()
  const paneBounds = paneEl?.getBoundingClientRect()
  const width = positiveSize(chart.timeScale().width()) || positiveSize(paneBounds?.width) || positiveSize(hostRect.width)
  if (!width) return null

  // With a left price scale, the first canvas can belong to that scale.
  const leftScaleWidth = paneBounds ? positiveSize(pane.priceScale?.('left').width()) : 0
  const origin = leftScaleWidth ? paneBounds : paneEl?.querySelector('canvas')?.getBoundingClientRect() ?? paneBounds
  return {
    left: origin ? origin.left - hostRect.left + leftScaleWidth : 0,
    top: origin ? origin.top - hostRect.top : 0,
    width,
    height,
  }
}

function watchPaneRepaints(chart: Pick<IChartApi, 'panes'> | null | undefined, paneIndex: number, onRepaint: () => void) {
  const pane = chart?.panes()[paneIndex]
  let disposed = false
  let pending = false
  let frame: number | undefined

  const flush = () => {
    pending = false
    frame = undefined
    if (!disposed) onRepaint()
  }
  const invalidate = () => {
    if (disposed || pending) return
    pending = true
    if (typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(flush)
    } else {
      queueMicrotask(flush)
    }
  }

  const sentinel: IPanePrimitive<Time> = {updateAllViews: invalidate}
  pane?.attachPrimitive(sentinel)
  return {
    invalidate,
    dispose() {
      if (disposed) return
      disposed = true
      if (frame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      try { pane?.detachPrimitive(sentinel) } catch { /* The chart may already have been removed. */ }
    },
  }
}

export function attachPaneRepaintSentinel(
  chart: Pick<IChartApi, 'panes'> | null | undefined,
  paneIndex: number,
  onRepaint: () => void,
): () => void {
  return watchPaneRepaints(chart, paneIndex, onRepaint).dispose
}

function finiteCoordinate(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null
}

export function createLwcCoordAdapter({chart, mainSeries, hostEl, paneIndex = 0}: {
  chart: IChartApi
  mainSeries: ISeriesApi<SeriesType>
  hostEl: HTMLElement
  paneIndex?: number
}): {api: LwcCoordApi; dispose: () => void} {
  const timeScale = chart.timeScale()
  const listeners = new Set<() => void>()
  const repaint = watchPaneRepaints(chart, paneIndex, () => {
    for (const cb of listeners) cb()
  })
  let disposed = false
  let observer: ResizeObserver | undefined
  const dispose = () => {
    if (disposed) return
    disposed = true
    listeners.clear()
    repaint.dispose()
    try {
      timeScale.unsubscribeVisibleLogicalRangeChange(repaint.invalidate)
    } finally {
      observer?.disconnect()
    }
  }

  try {
    timeScale.subscribeVisibleLogicalRangeChange(repaint.invalidate)
    if (typeof ResizeObserver === 'function') {
      const paneEl = chart.panes()[paneIndex]?.getHTMLElement()
      observer = new ResizeObserver(repaint.invalidate)
      observer.observe(paneEl?.querySelector('canvas') ?? hostEl)
    }
  } catch (error) {
    dispose()
    throw error
  }

  const api: LwcCoordApi = {
    indexToX: idx => Number.isFinite(idx) ? finiteCoordinate(timeScale.logicalToCoordinate(idx as Logical)) : null,
    xToIndex: x => {
      const logical = Number.isFinite(x) ? finiteCoordinate(timeScale.coordinateToLogical(x)) : null
      return logical === null ? null : Math.round(logical)
    },
    priceToY: price => Number.isFinite(price) ? finiteCoordinate(mainSeries.priceToCoordinate(price)) : null,
    yToPrice: y => Number.isFinite(y) ? finiteCoordinate(mainSeries.coordinateToPrice(y)) : null,
    paneRect: () => measurePaneRect(chart, hostEl, paneIndex),
    subscribe: cb => {
      if (!disposed) listeners.add(cb)
      return () => { listeners.delete(cb) }
    },
  }
  return {api, dispose}
}
