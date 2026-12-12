import type {Annotation} from '../../core/annotations'
import type {KlineTemplateBar} from '../klineTemplate/projection'

// 超级图表结构化绘图对象（9 大核心高频工具 + 价格提醒线 + 外观样式 + 延长线 + 三档磁吸 + 按周期可见性 + 缺口/高低点检测）：

export type DrawingToolId =
  | 'cursor'
  | 'brush'
  | 'level'
  | 'hray'
  | 'trend'
  | 'channel'
  | 'rect'
  | 'fib'
  | 'measure'
  | 'longPos'
  | 'shortPos'
  | 'text'

export type DrawingSource = 'user' | 'structure'

/** 三档磁吸（对齐观潮 TideView / TradingView）：关 / 弱磁吸（近阈值才吸） / 强磁吸（总是吸 O/H/L/C） */
export type MagnetMode = 'off' | 'weak' | 'strong'

/** 绘图跨周期可见性：全周期通用 / 仅创建周期 / 当前及更大周期 */
export type DrawingVisibility = 'all' | 'current' | 'gte'

export type DrawingDash = 'solid' | 'dashed' | 'dotted'
export type DrawingLineWidth = 1 | 1.5 | 2 | 3
export type TrendExtendMode = 'none' | 'right' | 'both'

export interface DrawingStyle {
  color?: string
  width?: DrawingLineWidth
  dash?: DrawingDash
}

export const DRAWING_COLOR_SWATCHES: readonly {id: string; label: string; value: string}[] = [
  {id: 'accent', label: '主题蓝', value: 'var(--accent)'},
  {id: 'up', label: '涨红', value: 'var(--up)'},
  {id: 'down', label: '跌绿', value: 'var(--down)'},
  {id: 'gold', label: '暖金', value: 'var(--chart-k-bull-fill)'},
  {id: 'ocean', label: '海蓝', value: 'var(--chart-k-bear-fill)'},
  {id: 'plum', label: '梅紫', value: 'var(--chart-k-anomaly)'},
]

export interface DrawingAnchor {
  t: string
  price: number
}

interface DrawingBase {
  id: string
  source: DrawingSource
  label: string
  visible: boolean
  locked: boolean
  /** 未填时默认 'all'（新绘图）或兼容旧结构对象按创建周期显示 */
  visibility?: DrawingVisibility
  style?: DrawingStyle
  code: string
  klt: string
  at: string
}

export type DrawingObject =
  | (DrawingBase & {
    kind: 'level'
    price: number
    anchorDay: string
    touches?: number
  })
  | (DrawingBase & {
    kind: 'alert'
    price: number
    anchorDay: string
    condition: 'above' | 'below'
  })
  | (DrawingBase & {
    kind: 'hray'
    from: DrawingAnchor
  })
  | (DrawingBase & {
    kind: 'trend'
    from: DrawingAnchor
    to: DrawingAnchor
    extend?: TrendExtendMode
  })
  | (DrawingBase & {
    kind: 'channel'
    from: DrawingAnchor
    to: DrawingAnchor
    /** 平行通道上下轨相对基线的垂直价差偏移（正=向上平行，负=向下平行） */
    offset: number
  })
  | (DrawingBase & {
    kind: 'rect'
    from: DrawingAnchor
    to: DrawingAnchor
  })
  | (DrawingBase & {
    kind: 'fib'
    from: DrawingAnchor
    to: DrawingAnchor
  })
  | (DrawingBase & {
    kind: 'measure'
    from: DrawingAnchor
    to: DrawingAnchor
    barCount: number
  })
  | (DrawingBase & {
    kind: 'position'
    side: 'long' | 'short'
    entry: DrawingAnchor
    endKey: string
    targetPrice: number
    stopPrice: number
  })
  | (DrawingBase & {
    kind: 'text'
    anchor: DrawingAnchor
    text: string
  })

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const

/** 周期粒度排序权重（用于「当前及更大周期」可见性比较） */
const PERIOD_WEIGHT: Record<string, number> = {
  '1': 1,
  '5': 5,
  '15': 15,
  '30': 30,
  '60': 60,
  '120': 120,
  '101': 1440,
  '102': 7200,
  '103': 30000,
}

export function periodWeight(klt: string): number {
  return PERIOD_WEIGHT[klt] ?? 1440
}

export function isDrawingVisibleInPeriod(d: DrawingObject, currentKlt: string): boolean {
  const mode: DrawingVisibility = d.visibility ?? (d.source === 'structure' ? 'current' : 'all')
  if (mode === 'all') return true
  if (mode === 'current') return d.klt === currentKlt
  return periodWeight(currentKlt) >= periodWeight(d.klt)
}

export function visibilityLabel(mode: DrawingVisibility | undefined): string {
  if (mode === 'current') return '仅当前周期'
  if (mode === 'gte') return '当前及更大'
  return '全周期'
}

export function dashArrayOf(dash: DrawingDash | undefined, fallback?: string): string | undefined {
  if (dash === 'solid') return undefined
  if (dash === 'dashed') return '6 4'
  if (dash === 'dotted') return '2 3'
  return fallback
}

export interface DrawingHistory {
  past: DrawingObject[][]
  present: DrawingObject[]
  future: DrawingObject[][]
}

export const EMPTY_DRAWING_HISTORY: DrawingHistory = {
  past: [],
  present: [],
  future: [],
}

export function commitDrawings(history: DrawingHistory, next: DrawingObject[]): DrawingHistory {
  return {
    past: [...history.past.slice(-29), history.present],
    present: next,
    future: [],
  }
}

export function undoDrawings(history: DrawingHistory): DrawingHistory {
  if (history.past.length === 0) return history
  const prev = history.past[history.past.length - 1]!
  return {
    past: history.past.slice(0, -1),
    present: prev,
    future: [history.present, ...history.future.slice(0, 29)],
  }
}

export function redoDrawings(history: DrawingHistory): DrawingHistory {
  if (history.future.length === 0) return history
  const next = history.future[0]!
  return {
    past: [...history.past.slice(-29), history.present],
    present: next,
    future: history.future.slice(1),
  }
}

let drawingSeq = 0
export function nextDrawingId(prefix = 'drw'): string {
  drawingSeq += 1
  return `${prefix}_${Date.now().toString(36)}_${drawingSeq}`
}

/** 强磁吸：在当前 K 线的 O/H/L/C 四价里找离指针价位最近的一个。 */
export function snapPriceToBar(bar: Pick<KlineTemplateBar, 'open' | 'high' | 'low' | 'close'>, rawPrice: number): number {
  const candidates = [bar.high, bar.low, bar.close, bar.open]
  let best = candidates[0]!
  let bestDist = Math.abs(rawPrice - best)
  for (let i = 1; i < candidates.length; i++) {
    const d = Math.abs(rawPrice - candidates[i]!)
    if (d < bestDist) {
      bestDist = d
      best = candidates[i]!
    }
  }
  return best
}

/**
 * 三档磁吸计算：
 * - off：原价返回；
 * - weak：仅当指针价位与最近 OHLC 之差 ≤ visibleSpan * weakRatio（默认 3.5%）时才吸附；
 * - strong：总是吸附到最近 OHLC。
 */
export function applyMagnetSnap(
  bar: Pick<KlineTemplateBar, 'open' | 'high' | 'low' | 'close'>,
  rawPrice: number,
  mode: MagnetMode,
  visiblePriceSpan: number,
  weakRatio = 0.035,
): number {
  if (mode === 'off') return rawPrice
  const snapped = snapPriceToBar(bar, rawPrice)
  if (mode === 'strong') return snapped
  const threshold = Math.max(0.01, visiblePriceSpan * weakRatio)
  return Math.abs(rawPrice - snapped) <= threshold ? snapped : rawPrice
}

/** 提取绘图对象的主参考价位（用于在对象清单中展示「距现价%」）。 */
export function drawingRefPrice(d: DrawingObject): number {
  switch (d.kind) {
    case 'level':
    case 'alert':
      return d.price
    case 'hray':
      return d.from.price
    case 'position':
      return d.entry.price
    case 'text':
      return d.anchor.price
    default:
      return d.to.price
  }
}

/** 判断某条绘图是否晚于回放截止点（支持日线 YYYY-MM-DD 与分钟 YYYY-MM-DD HH:MM，严格杜绝回放泄漏未来画线）。 */
export function isDrawingAfterDay(d: DrawingObject, maxDay: string): boolean {
  const hasTime = maxDay.length > 10
  const cut = hasTime ? maxDay : maxDay.slice(0, 10)
  const after = (stamp: string) => {
    if (hasTime && stamp.length > 10) return stamp > cut
    return stamp.slice(0, 10) > cut.slice(0, 10)
  }
  switch (d.kind) {
    case 'level':
    case 'alert':
      return after(d.anchorDay)
    case 'hray':
      return after(d.from.t)
    case 'position':
      return after(d.entry.t)
    case 'text':
      return after(d.anchor.t)
    default:
      return after(d.from.t) || after(d.to.t)
  }
}

/** 把结构化绘图对象转成 KlineChartCanvas 渲染用的 Annotation[]（保留供快照导出/兼容使用）。 */
export function drawingsToAnnotations(
  drawings: readonly DrawingObject[],
  opts: {
    code: string
    klt: string
    hideAll?: boolean
    digits?: number
    maxDay?: string | null
    lastBarKey?: string | null
  },
): Annotation[] {
  if (opts.hideAll) return []
  const dp = opts.digits ?? 2
  const maxDay = opts.maxDay ? opts.maxDay.trim() : null
  const codeLow = opts.code.toLowerCase()
  const out: Annotation[] = []
  for (const d of drawings) {
    if (!d.visible || d.code.toLowerCase() !== codeLow) continue
    if (!isDrawingVisibleInPeriod(d, opts.klt)) continue
    if (maxDay && isDrawingAfterDay(d, maxDay)) continue
    const by = d.source === 'structure' ? 'ai' : 'user'

    if (d.kind === 'level' || d.kind === 'alert') {
      out.push({
        id: d.id,
        kind: 'level',
        price: d.price,
        note: d.label,
        by,
        at: d.at,
        code: d.code,
        klt: opts.klt,
      })
    } else if (d.kind === 'hray') {
      const endKey = opts.lastBarKey && opts.lastBarKey > d.from.t ? opts.lastBarKey : null
      if (endKey) {
        out.push({
          id: d.id,
          kind: 'segment',
          from: d.from,
          to: {t: endKey, price: d.from.price},
          note: d.label,
          by,
          at: d.at,
          code: d.code,
          klt: opts.klt,
        })
      } else {
        out.push({
          id: d.id,
          kind: 'level',
          price: d.from.price,
          note: d.label,
          by,
          at: d.at,
          code: d.code,
          klt: opts.klt,
        })
      }
    } else if (d.kind === 'trend') {
      out.push({
        id: d.id,
        kind: 'segment',
        from: d.from,
        to: d.to,
        note: d.label,
        by,
        at: d.at,
        code: d.code,
        klt: opts.klt,
      })
    } else if (d.kind === 'channel') {
      const p1 = Number((d.from.price + d.offset).toFixed(dp))
      const p2 = Number((d.to.price + d.offset).toFixed(dp))
      const mid1 = Number((d.from.price + d.offset * 0.5).toFixed(dp))
      const mid2 = Number((d.to.price + d.offset * 0.5).toFixed(dp))
      out.push(
        {id: `${d.id}_base`, kind: 'segment', from: d.from, to: d.to, note: `${d.label} · 基线`, by, at: d.at, code: d.code, klt: opts.klt},
        {id: `${d.id}_mid`, kind: 'segment', from: {t: d.from.t, price: mid1}, to: {t: d.to.t, price: mid2}, note: '通道中轨', by: 'ai', at: d.at, code: d.code, klt: opts.klt},
        {id: `${d.id}_par`, kind: 'segment', from: {t: d.from.t, price: p1}, to: {t: d.to.t, price: p2}, note: `${d.label} · 平行轨`, by, at: d.at, code: d.code, klt: opts.klt},
      )
    } else if (d.kind === 'rect') {
      const hi = Math.max(d.from.price, d.to.price)
      const lo = Math.min(d.from.price, d.to.price)
      const leftT = d.from.t <= d.to.t ? d.from.t : d.to.t
      const rightT = d.from.t <= d.to.t ? d.to.t : d.from.t
      out.push(
        {id: `${d.id}_top`, kind: 'segment', from: {t: leftT, price: hi}, to: {t: rightT, price: hi}, note: `${d.label} 上沿 ${hi.toFixed(dp)}`, by, at: d.at, code: d.code, klt: opts.klt},
        {id: `${d.id}_bot`, kind: 'segment', from: {t: leftT, price: lo}, to: {t: rightT, price: lo}, note: `下沿 ${lo.toFixed(dp)}`, by, at: d.at, code: d.code, klt: opts.klt},
        {id: `${d.id}_diag`, kind: 'segment', from: {t: leftT, price: lo}, to: {t: rightT, price: hi}, note: d.label, by: 'ai', at: d.at, code: d.code, klt: opts.klt},
      )
    } else if (d.kind === 'fib') {
      const span = d.to.price - d.from.price
      for (const ratio of FIB_RATIOS) {
        const price = Number((d.from.price + span * ratio).toFixed(dp))
        out.push({
          id: `${d.id}_f${ratio}`,
          kind: 'level',
          price,
          note: `Fib ${(ratio * 100).toFixed(1)}% · ${price.toFixed(dp)}`,
          by,
          at: d.at,
          code: d.code,
          klt: opts.klt,
        })
      }
      out.push({id: `${d.id}_axis`, kind: 'segment', from: d.from, to: d.to, note: d.label, by, at: d.at, code: d.code, klt: opts.klt})
    } else if (d.kind === 'measure') {
      out.push({id: d.id, kind: 'segment', from: d.from, to: d.to, note: d.label, by, at: d.at, code: d.code, klt: opts.klt})
    } else if (d.kind === 'position') {
      out.push(
        {id: `${d.id}_entry`, kind: 'segment', from: d.entry, to: {t: d.endKey, price: d.entry.price}, note: d.label, by, at: d.at, code: d.code, klt: opts.klt},
        {id: `${d.id}_tp`, kind: 'segment', from: {t: d.entry.t, price: d.targetPrice}, to: {t: d.endKey, price: d.targetPrice}, note: `目标 ${d.targetPrice.toFixed(dp)}`, by, at: d.at, code: d.code, klt: opts.klt},
        {id: `${d.id}_sl`, kind: 'segment', from: {t: d.entry.t, price: d.stopPrice}, to: {t: d.endKey, price: d.stopPrice}, note: `止损 ${d.stopPrice.toFixed(dp)}`, by, at: d.at, code: d.code, klt: opts.klt},
      )
    } else if (d.kind === 'text') {
      out.push({id: d.id, kind: 'level', price: d.anchor.price, note: `✎ ${d.text}`, by, at: d.at, code: d.code, klt: opts.klt})
    }
  }
  return out
}

export function barKeyOf(bar: Pick<KlineTemplateBar, 'day' | 'time'>): string {
  return bar.time ? `${bar.day} ${bar.time}` : bar.day
}

/** 检测未回补的跳空缺口（A 股高频看盘参考：向上缺口 low > prev.high；向下缺口 high < prev.low；后续 K 线部分回补则缩窄，完全回补则自动移除）。 */
export interface UnfilledGap {
  barIdx: number
  day: string
  direction: 'up' | 'down'
  low: number
  high: number
}

export function detectUnfilledGaps(
  bars: readonly Pick<KlineTemplateBar, 'day' | 'high' | 'low'>[],
  maxCount = 6,
): UnfilledGap[] {
  if (bars.length < 2) return []
  const openGaps: UnfilledGap[] = []
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1]!
    const cur = bars[i]!
    // 先用当前 K 线检验并裁剪已有未回补缺口
    for (let g = openGaps.length - 1; g >= 0; g--) {
      const gap = openGaps[g]!
      if (gap.direction === 'up') {
        if (cur.low <= gap.low) {
          openGaps.splice(g, 1)
        } else if (cur.low < gap.high) {
          gap.high = cur.low
        }
      } else {
        if (cur.high >= gap.high) {
          openGaps.splice(g, 1)
        } else if (cur.high > gap.low) {
          gap.low = cur.high
        }
      }
    }
    // 再检查本根 K 线是否形成新跳空缺口（过滤极小浮点抖动 < 0.05%）
    if (cur.low > prev.high * 1.0005) {
      openGaps.push({barIdx: i, day: cur.day, direction: 'up', low: prev.high, high: cur.low})
    } else if (cur.high < prev.low * 0.9995) {
      openGaps.push({barIdx: i, day: cur.day, direction: 'down', low: cur.high, high: prev.low})
    }
  }
  return openGaps.slice(-maxCount)
}

/** 找出当前可见区间内的最高价与最低价 K 线索引（用于图上最高/最低价标价）。 */
export interface VisibleExtremes {
  highIdx: number
  highPrice: number
  lowIdx: number
  lowPrice: number
}

export function findVisibleExtremes(
  bars: readonly Pick<KlineTemplateBar, 'high' | 'low'>[],
  fromIdx: number,
  toIdx: number,
): VisibleExtremes | null {
  if (bars.length === 0) return null
  const lo = Math.max(0, Math.min(bars.length - 1, fromIdx))
  const hi = Math.max(lo, Math.min(bars.length - 1, toIdx))
  let highIdx = lo
  let lowIdx = lo
  for (let i = lo + 1; i <= hi; i++) {
    if (bars[i]!.high >= bars[highIdx]!.high) highIdx = i
    if (bars[i]!.low <= bars[lowIdx]!.low) lowIdx = i
  }
  return {
    highIdx,
    highPrice: bars[highIdx]!.high,
    lowIdx,
    lowPrice: bars[lowIdx]!.low,
  }
}

/** 程序化结构识别（保留兼容单测与后续阶段）。 */
export function detectSwingStructure(
  bars: readonly KlineTemplateBar[],
  opts: {code: string; klt: string; now: string; digits?: number},
): DrawingObject[] {
  if (bars.length < 15) return []
  const slice = bars.slice(-Math.min(bars.length, 90))
  let hiIdx = 0
  let loIdx = 0
  for (let i = 1; i < slice.length; i++) {
    if (slice[i]!.high > slice[hiIdx]!.high) hiIdx = i
    if (slice[i]!.low < slice[loIdx]!.low) loIdx = i
  }
  const hiBar = slice[hiIdx]!
  const loBar = slice[loIdx]!
  const dp = opts.digits ?? 2
  const tol = Math.max(0.01, (hiBar.high - loBar.low) * 0.018)

  const countTouches = (price: number) =>
    slice.reduce((acc, b) => (b.low - tol <= price && b.high + tol >= price ? acc + 1 : acc), 0)

  const hiTouches = countTouches(hiBar.high)
  const loTouches = countTouches(loBar.low)
  const midPrice = Number(((hiBar.high + loBar.low) / 2).toFixed(dp))
  const midTouches = countTouches(midPrice)

  const out: DrawingObject[] = [
    {
      id: nextDrawingId('str'),
      kind: 'level',
      source: 'structure',
      label: `结构压力 · ${hiBar.high.toFixed(dp)}（${hiTouches}次）`,
      price: Number(hiBar.high.toFixed(dp)),
      anchorDay: hiBar.day,
      touches: hiTouches,
      visible: true,
      locked: false,
      visibility: 'current',
      code: opts.code,
      klt: opts.klt,
      at: opts.now,
    },
    {
      id: nextDrawingId('str'),
      kind: 'level',
      source: 'structure',
      label: `波段中枢 · ${midPrice.toFixed(dp)}（${midTouches}次）`,
      price: midPrice,
      anchorDay: slice[slice.length - 1]!.day,
      touches: midTouches,
      visible: true,
      locked: false,
      visibility: 'current',
      code: opts.code,
      klt: opts.klt,
      at: opts.now,
    },
    {
      id: nextDrawingId('str'),
      kind: 'level',
      source: 'structure',
      label: `结构支撑 · ${loBar.low.toFixed(dp)}（${loTouches}次）`,
      price: Number(loBar.low.toFixed(dp)),
      anchorDay: loBar.day,
      touches: loTouches,
      visible: true,
      locked: false,
      visibility: 'current',
      code: opts.code,
      klt: opts.klt,
      at: opts.now,
    },
  ]

  if (hiIdx !== loIdx) {
    const first = loIdx < hiIdx ? {bar: loBar, price: loBar.low} : {bar: hiBar, price: hiBar.high}
    const second = loIdx < hiIdx ? {bar: hiBar, price: hiBar.high} : {bar: loBar, price: loBar.low}
    out.push({
      id: nextDrawingId('str'),
      kind: 'trend',
      source: 'structure',
      label: loIdx < hiIdx ? '主升波段连线' : '回调波段连线',
      from: {t: barKeyOf(first.bar), price: Number(first.price.toFixed(dp))},
      to: {t: barKeyOf(second.bar), price: Number(second.price.toFixed(dp))},
      visible: true,
      locked: false,
      visibility: 'current',
      code: opts.code,
      klt: opts.klt,
      at: opts.now,
    })
  }
  return out
}

export function distancePctFromClose(targetPrice: number, closePrice: number | null): number | null {
  if (closePrice == null || !Number.isFinite(closePrice) || closePrice <= 0) return null
  return ((targetPrice - closePrice) / closePrice) * 100
}
