import type {IndicatorPoint} from '../dayk/indicators.ts'
import type {KlineTemplateBar} from '../klineTemplate/projection.ts'
import {barKeyOf, type DrawingAnchor, type DrawingObject} from './drawings.ts'

export type DrawingHandleId = 'p1' | 'p2' | 'offset' | 'target' | 'stop' | 'right'

export interface MinimalStudyList {
  overlays: readonly {id: string; visible: boolean; series: Record<string, boolean>}[]
}

export function computePositionMetrics(
  side: 'long' | 'short',
  entryPrice: number,
  targetPrice: number,
  stopPrice: number,
): {reward: number; risk: number; rewardPct: number; riskPct: number; rr: number | null} {
  const reward = side === 'long' ? targetPrice - entryPrice : entryPrice - targetPrice
  const risk = side === 'long' ? entryPrice - stopPrice : stopPrice - entryPrice
  const denom = Math.max(0.0001, Math.abs(entryPrice))
  const rewardPct = (reward / denom) * 100
  const riskPct = (risk / denom) * 100
  const rr = risk > 1e-6 && reward > 0 ? reward / risk : null
  return {reward, risk, rewardPct, riskPct, rr}
}

export function formatPositionLabel(
  side: 'long' | 'short',
  entryPrice: number,
  targetPrice: number,
  stopPrice: number,
  digits: number,
): string {
  const {rr} = computePositionMetrics(side, entryPrice, targetPrice, stopPrice)
  const rrText = rr != null ? `盈亏比 1:${rr.toFixed(2)}` : '盈亏比 —'
  return `${side === 'long' ? '做多' : '做空'} ${entryPrice.toFixed(digits)} · ${rrText}`
}

// 画布坐标映射与绘图几何运算（纯函数，零 DOM/React 依赖，方便单测与后期无缝切接 LWC 原生坐标 API）

export interface PlotRect {
  left: number
  top: number
  width: number
  height: number
}

export interface ViewportTransform {
  rect: PlotRect
  logicalFrom: number
  logicalTo: number
  priceHigh: number
  priceLow: number
  /** Lightweight Charts Pane 0 的价格轴边距。 */
  marginTop: number
  marginBottom: number
}

const DEFAULT_RIGHT_OFFSET = 5

export const DEFAULT_MAIN_PANE_SCALE_MARGINS = {top: 0.11, bottom: 0.08} as const

/** 主图顶边距随叠加指标数量增加，底部边距保持固定。 */
export function mainPaneScaleMargins(overlayCount: number): {top: number; bottom: number} {
  const top =
    overlayCount === 0
      ? DEFAULT_MAIN_PANE_SCALE_MARGINS.top
      : overlayCount === 1
        ? 0.15
        : Math.min(0.23, 0.15 + (overlayCount - 1) * 0.04)
  return {top, bottom: DEFAULT_MAIN_PANE_SCALE_MARGINS.bottom}
}

/** 根据可见区百分比与主图可见叠加指标计算当前 Pane 0 的精确逻辑/价格变换参数。 */
export function buildViewportTransform(
  rect: PlotRect,
  bars: readonly KlineTemplateBar[],
  std: readonly IndicatorPoint[],
  studies: MinimalStudyList,
  visibleRange: {start: number; end: number},
  scaleMargins?: {top: number; bottom: number},
): ViewportTransform | null {
  if (bars.length === 0 || rect.width <= 10 || rect.height <= 10) return null
  const lastIdx = bars.length - 1
  const denom = Math.max(1, lastIdx)
  const logicalFrom = (visibleRange.start / 100) * denom
  const atRightEdge = visibleRange.end >= 99.95
  const logicalTo = atRightEdge
    ? lastIdx + DEFAULT_RIGHT_OFFSET
    : Math.max(logicalFrom + 2, (visibleRange.end / 100) * denom)

  const fromIdx = Math.max(0, Math.floor(logicalFrom))
  const toIdx = Math.min(lastIdx, Math.ceil(logicalTo))

  let hi = -Infinity
  let lo = Infinity
  for (let i = fromIdx; i <= toIdx; i++) {
    const b = bars[i]!
    if (b.high > hi) hi = b.high
    if (b.low < lo) lo = b.low
  }

  // 包含当前主图可见的 BOLL / MA，匹配 Lightweight Charts Pane 0 自动缩放口径
  const bollOv = studies.overlays.find(o => o.id === 'boll' && o.visible)
  if (bollOv) {
    for (let i = fromIdx; i <= toIdx; i++) {
      const pt = std[i]
      if (!pt) continue
      if (bollOv.series.upper !== false && pt.boll_upper != null && pt.boll_upper > hi) hi = pt.boll_upper
      if (bollOv.series.lower !== false && pt.boll_lower != null && pt.boll_lower < lo) lo = pt.boll_lower
    }
  }

  const maOv = studies.overlays.find(o => o.id === 'ma' && o.visible)
  if (maOv) {
    const pr = 'params' in maOv && maOv.params ? (maOv.params as Record<string, number>) : {}
    const maDefs: Array<{keys: string[]; win: number}> = [
      {keys: ['s1', 'ma5'], win: pr.p1 ?? 5},
      {keys: ['s2', 'ma10'], win: pr.p2 ?? 10},
      {keys: ['s3', 'ma20'], win: pr.p3 ?? 20},
      {keys: ['s4', 'ma30'], win: pr.p4 ?? 30},
      {keys: ['s5', 'ma60'], win: pr.p5 ?? 60},
    ]
    for (const def of maDefs) {
      if (def.keys.some(k => maOv.series[k] === false)) continue
      let sum = 0
      const startScan = Math.max(0, fromIdx - def.win + 1)
      for (let i = startScan; i <= toIdx; i++) {
        sum += bars[i]!.close
        if (i - startScan >= def.win) sum -= bars[i - def.win]!.close
        if (i >= fromIdx && i >= def.win - 1) {
          const avg = sum / def.win
          if (avg > hi) hi = avg
          if (avg < lo) lo = avg
        }
      }
    }
  }

  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null
  if (hi <= lo) {
    const pad = Math.max(0.01, Math.abs(hi) * 0.02)
    hi += pad
    lo -= pad
  }

  const margins = scaleMargins ?? mainPaneScaleMargins(studies.overlays.length)
  return {
    rect,
    logicalFrom,
    logicalTo,
    priceHigh: hi,
    priceLow: lo,
    marginTop: margins.top,
    marginBottom: margins.bottom,
  }
}

export function indexToX(idx: number, vp: ViewportTransform): number {
  const span = Math.max(0.001, vp.logicalTo - vp.logicalFrom)
  return ((idx - vp.logicalFrom) / span) * vp.rect.width
}

export function xToIndex(x: number, vp: ViewportTransform, barCount: number): number {
  if (barCount <= 0) return 0
  const span = Math.max(0.001, vp.logicalTo - vp.logicalFrom)
  const raw = vp.logicalFrom + (x / Math.max(1, vp.rect.width)) * span
  return Math.max(0, Math.min(barCount - 1, Math.round(raw)))
}

export function priceToY(price: number, vp: ViewportTransform): number {
  const topY = vp.rect.height * vp.marginTop
  const usableH = Math.max(1, vp.rect.height * (1 - vp.marginTop - vp.marginBottom))
  const span = Math.max(0.0001, vp.priceHigh - vp.priceLow)
  return topY + ((vp.priceHigh - price) / span) * usableH
}

export function yToPrice(y: number, vp: ViewportTransform): number {
  const topY = vp.rect.height * vp.marginTop
  const usableH = Math.max(1, vp.rect.height * (1 - vp.marginTop - vp.marginBottom))
  const span = Math.max(0.0001, vp.priceHigh - vp.priceLow)
  return vp.priceHigh - ((y - topY) / usableH) * span
}

/** 把锚点日期 key 映射到当前 K 线数组索引（若早于当前全部已加载 K 线则返回 null，避免把跨周期历史线压扁在第 0 根）。 */
export function resolveAnchorIndex(
  anchorKey: string,
  bars: readonly KlineTemplateBar[],
  keyToIdx: ReadonlyMap<string, number>,
): number | null {
  if (bars.length === 0) return null
  const exact = keyToIdx.get(anchorKey)
  if (exact != null) return exact
  const hasTime = anchorKey.length > 10
  const day = anchorKey.slice(0, 10)
  // 若锚点严格早于当前视图第一根 K 线，返回 null 不强行压扁到 index 0
  if (bars[0]!.day.slice(0, 10) > day) return null
  if (hasTime) {
    let foundIntraday = -1
    for (let i = 0; i < bars.length; i++) {
      const k = barKeyOf(bars[i]!)
      if (k <= anchorKey) foundIntraday = i
      else break
    }
    if (foundIntraday >= 0) return foundIntraday
  }
  const exactDay = keyToIdx.get(day)
  if (exactDay != null) return exactDay
  let found = -1
  for (let i = 0; i < bars.length; i++) {
    if (bars[i]!.day.slice(0, 10) <= day) found = i
    else break
  }
  return found >= 0 ? found : null
}

/** 计算平行通道基线在目标锚点索引处的插值价，用于通道宽度的真实垂直价差计算。 */
export function channelBaselinePriceAt(
  from: DrawingAnchor,
  to: DrawingAnchor,
  targetIdx: number,
  bars: readonly KlineTemplateBar[],
  keyToIdx: ReadonlyMap<string, number>,
): number {
  const i1 = resolveAnchorIndex(from.t, bars, keyToIdx)
  const i2 = resolveAnchorIndex(to.t, bars, keyToIdx)
  if (i1 == null || i2 == null || i1 === i2) return to.price
  const ratio = (targetIdx - i1) / (i2 - i1)
  return from.price + (to.price - from.price) * ratio
}

export function buildBarKeyIndex(bars: readonly KlineTemplateBar[]): Map<string, number> {
  const map = new Map<string, number>()
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!
    const full = barKeyOf(b)
    map.set(full, i)
    if (!map.has(b.day)) map.set(b.day, i)
  }
  return map
}

/** 计算两个锚点间的自然日差。 */
export function calendarDaysBetween(dayA: string, dayB: string): number {
  const t1 = Date.parse(dayA.slice(0, 10))
  const t2 = Date.parse(dayB.slice(0, 10))
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0
  return Math.abs(Math.round((t2 - t1) / 86_400_000))
}

/** 根据索引偏移与价格偏移整体平移一个 DrawingObject（整体同步限幅，贴边拖拽不压扁图形宽度）。 */
export function translateDrawing(
  d: DrawingObject,
  deltaIdx: number,
  deltaPrice: number,
  bars: readonly KlineTemplateBar[],
  keyToIdx: ReadonlyMap<string, number>,
  digits: number,
): DrawingObject {
  const maxIdx = Math.max(0, bars.length - 1)
  const clampSharedDelta = (indices: number[]): number => {
    let eff = deltaIdx
    for (const idx of indices) {
      if (idx + eff < 0) eff = Math.max(eff, -idx)
      if (idx + eff > maxIdx) eff = Math.min(eff, maxIdx - idx)
    }
    return eff
  }
  const shiftAnchorWith = (a: DrawingAnchor, effDelta: number): DrawingAnchor => {
    const idx = resolveAnchorIndex(a.t, bars, keyToIdx) ?? 0
    const nextIdx = Math.max(0, Math.min(maxIdx, idx + effDelta))
    return {
      t: barKeyOf(bars[nextIdx]!),
      price: Number((a.price + deltaPrice).toFixed(digits)),
    }
  }

  if (d.kind === 'level') {
    const nextPrice = Number((d.price + deltaPrice).toFixed(digits))
    const idx = resolveAnchorIndex(d.anchorDay, bars, keyToIdx) ?? 0
    const nextIdx = Math.max(0, Math.min(maxIdx, idx + deltaIdx))
    return {
      ...d,
      price: nextPrice,
      anchorDay: bars[nextIdx]!.day,
      label: d.label.startsWith('水平线') ? `水平线 · ${nextPrice.toFixed(digits)}` : d.label,
    }
  }
  if (d.kind === 'alert') {
    const nextPrice = Number((d.price + deltaPrice).toFixed(digits))
    const idx = resolveAnchorIndex(d.anchorDay, bars, keyToIdx) ?? 0
    const nextIdx = Math.max(0, Math.min(maxIdx, idx + deltaIdx))
    return {
      ...d,
      price: nextPrice,
      anchorDay: bars[nextIdx]!.day,
      label: `${d.condition === 'above' ? '上破' : '下破'}提醒 · ${nextPrice.toFixed(digits)}`,
    }
  }
  if (d.kind === 'hray') {
    const from = shiftAnchorWith(d.from, clampSharedDelta([resolveAnchorIndex(d.from.t, bars, keyToIdx) ?? 0]))
    return {
      ...d,
      from,
      label: d.label.startsWith('水平射线') ? `水平射线 · ${from.price.toFixed(digits)}` : d.label,
    }
  }
  if (d.kind === 'position') {
    const i1 = resolveAnchorIndex(d.entry.t, bars, keyToIdx) ?? 0
    const i2 = resolveAnchorIndex(d.endKey, bars, keyToIdx) ?? 0
    const eff = clampSharedDelta([i1, i2])
    const entry = shiftAnchorWith(d.entry, eff)
    const nextEndIdx = Math.max(0, Math.min(maxIdx, i2 + eff))
    const minStep = Number((10 ** -digits).toFixed(digits))
    const targetPrice = Number(Math.max(minStep, d.targetPrice + deltaPrice).toFixed(digits))
    const stopPrice = Number(Math.max(minStep, d.stopPrice + deltaPrice).toFixed(digits))
    return {
      ...d,
      entry,
      endKey: barKeyOf(bars[nextEndIdx]!),
      targetPrice,
      stopPrice,
      label: formatPositionLabel(d.side, entry.price, targetPrice, stopPrice, digits),
    }
  }
  if (d.kind === 'text') {
    const eff = clampSharedDelta([resolveAnchorIndex(d.anchor.t, bars, keyToIdx) ?? 0])
    return {...d, anchor: shiftAnchorWith(d.anchor, eff)}
  }
  const i1 = resolveAnchorIndex(d.from.t, bars, keyToIdx) ?? 0
  const i2 = resolveAnchorIndex(d.to.t, bars, keyToIdx) ?? 0
  const eff = clampSharedDelta([i1, i2])
  const from = shiftAnchorWith(d.from, eff)
  const to = shiftAnchorWith(d.to, eff)
  if (d.kind === 'trend') {
    return {
      ...d,
      from,
      to,
      label: d.label.startsWith('趋势线') ? `趋势线 ${from.price.toFixed(digits)} → ${to.price.toFixed(digits)}` : d.label,
    }
  }
  if (d.kind === 'rect') {
    const hi = Math.max(from.price, to.price)
    const lo = Math.min(from.price, to.price)
    const amp = lo > 0 ? ((hi - lo) / lo) * 100 : 0
    return {
      ...d,
      from,
      to,
      label: d.label.startsWith('箱体') ? `箱体 ${lo.toFixed(digits)}~${hi.toFixed(digits)} (${amp.toFixed(1)}%)` : d.label,
    }
  }
  return {...d, from, to}
}

/** 更新单个控制锚点（用于拖拽端点手柄实时缩放/调整角度或通道宽度或盈亏尺止盈止损）。 */
export function updateDrawingHandle(
  d: DrawingObject,
  handle: DrawingHandleId,
  nextAnchor: DrawingAnchor,
  bars: readonly KlineTemplateBar[],
  keyToIdx: ReadonlyMap<string, number>,
  digits: number,
): DrawingObject {
  if (d.kind === 'level') {
    const p = Number(nextAnchor.price.toFixed(digits))
    return {
      ...d,
      price: p,
      anchorDay: nextAnchor.t.slice(0, 10),
      label: d.label.startsWith('水平线') ? `水平线 · ${p.toFixed(digits)}` : d.label,
    }
  }
  if (d.kind === 'alert') {
    const p = Number(nextAnchor.price.toFixed(digits))
    return {
      ...d,
      price: p,
      anchorDay: nextAnchor.t.slice(0, 10),
      label: `${d.condition === 'above' ? '上破' : '下破'}提醒 · ${p.toFixed(digits)}`,
    }
  }
  if (d.kind === 'hray') {
    return {
      ...d,
      from: nextAnchor,
      label: d.label.startsWith('水平射线') ? `水平射线 · ${nextAnchor.price.toFixed(digits)}` : d.label,
    }
  }
  if (d.kind === 'position') {
    const minStep = Number((10 ** -digits).toFixed(digits))
    const isLong = d.side === 'long'
    if (handle === 'target') {
      const clamped = isLong
        ? Math.max(d.entry.price + minStep, nextAnchor.price)
        : Math.max(minStep, Math.min(d.entry.price - minStep, nextAnchor.price))
      const tp = Number(clamped.toFixed(digits))
      return {
        ...d,
        targetPrice: tp,
        label: formatPositionLabel(d.side, d.entry.price, tp, d.stopPrice, digits),
      }
    }
    if (handle === 'stop') {
      const clamped = isLong
        ? Math.max(minStep, Math.min(d.entry.price - minStep, nextAnchor.price))
        : Math.max(d.entry.price + minStep, nextAnchor.price)
      const sl = Number(clamped.toFixed(digits))
      return {
        ...d,
        stopPrice: sl,
        label: formatPositionLabel(d.side, d.entry.price, d.targetPrice, sl, digits),
      }
    }
    if (handle === 'right') {
      const startIdx = resolveAnchorIndex(d.entry.t, bars, keyToIdx) ?? 0
      const nextIdx = Math.max(startIdx + 1, resolveAnchorIndex(nextAnchor.t, bars, keyToIdx) ?? startIdx + 1)
      return {...d, endKey: barKeyOf(bars[Math.min(bars.length - 1, nextIdx)]!)}
    }
    // 拖拽入场价手柄（p1）：严格限制在止损与目标价之间，且同步维持 endKey >= entryIdx + 1
    const loBound = Math.min(d.targetPrice, d.stopPrice) + minStep
    const hiBound = Math.max(d.targetPrice, d.stopPrice) - minStep
    const clampedEntry = loBound <= hiBound
      ? Math.max(loBound, Math.min(hiBound, nextAnchor.price))
      : nextAnchor.price
    const entry = {t: nextAnchor.t, price: Number(clampedEntry.toFixed(digits))}
    const entryIdx = resolveAnchorIndex(entry.t, bars, keyToIdx) ?? 0
    const curEndIdx = resolveAnchorIndex(d.endKey, bars, keyToIdx) ?? entryIdx + 1
    const nextEndKey = curEndIdx <= entryIdx
      ? barKeyOf(bars[Math.min(bars.length - 1, entryIdx + 1)]!)
      : d.endKey
    return {
      ...d,
      entry,
      endKey: nextEndKey,
      label: formatPositionLabel(d.side, entry.price, d.targetPrice, d.stopPrice, digits),
    }
  }
  if (d.kind === 'text') {
    return {...d, anchor: nextAnchor}
  }
  if (d.kind === 'channel' && handle === 'offset') {
    const targetIdx = resolveAnchorIndex(nextAnchor.t, bars, keyToIdx) ?? (resolveAnchorIndex(d.to.t, bars, keyToIdx) ?? 0)
    const baseAtTarget = channelBaselinePriceAt(d.from, d.to, targetIdx, bars, keyToIdx)
    const offset = Number((nextAnchor.price - baseAtTarget).toFixed(digits))
    return {
      ...d,
      offset,
      label: d.label.startsWith('平行通道') ? `平行通道 (${offset >= 0 ? '+' : ''}${offset.toFixed(digits)})` : d.label,
    }
  }
  const from = handle === 'p1' ? nextAnchor : d.from
  const to = handle === 'p2' ? nextAnchor : d.to
  if (d.kind === 'measure') {
    const i1 = resolveAnchorIndex(from.t, bars, keyToIdx) ?? 0
    const i2 = resolveAnchorIndex(to.t, bars, keyToIdx) ?? 0
    const barCount = Math.max(1, Math.abs(i2 - i1) + 1)
    const diff = to.price - from.price
    const pct = from.price > 0 ? (diff / from.price) * 100 : 0
    return {
      ...d,
      from,
      to,
      barCount,
      label: `测距 ${diff >= 0 ? '+' : ''}${diff.toFixed(digits)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${barCount}根`,
    }
  }
  if (d.kind === 'rect') {
    const hi = Math.max(from.price, to.price)
    const lo = Math.min(from.price, to.price)
    const amp = lo > 0 ? ((hi - lo) / lo) * 100 : 0
    return {
      ...d,
      from,
      to,
      label: d.label.startsWith('箱体') ? `箱体 ${lo.toFixed(digits)}~${hi.toFixed(digits)} (${amp.toFixed(1)}%)` : d.label,
    }
  }
  if (d.kind === 'trend') {
    return {
      ...d,
      from,
      to,
      label: d.label.startsWith('趋势线') ? `趋势线 ${from.price.toFixed(digits)} → ${to.price.toFixed(digits)}` : d.label,
    }
  }
  return {...d, from, to}
}
