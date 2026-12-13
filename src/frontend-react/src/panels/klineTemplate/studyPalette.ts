// 观澜 4 组原式双画布共享色板与 PVOL 纯展示绘图辅助（KlineChartCanvas 与 SuperchartCanvas 唯一真源）：
//   - 统一读取 theme.css 语义通道（绝不散写原始色值、不新增主题开关）；
//   - 消除双画布在 weakRec / boxZ.frozen / 暗色 fishLv2 / PVOL 量柱配色上的漂移；
//   - 封装盘中虚量 VVOL 空心虚柱与最新有效实量参考横线的纯展示计算（绝不改写真实 Volume）。

import type {
  AutoscaleInfo,
  IChartApi,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  LineData,
  Time,
} from 'lightweight-charts'
import {withAlpha, type ChartPalette} from '../../lib/chartTheme.ts'
import type {SourceIndicatorRow} from '../../core/sourceIndicatorTypes.ts'

// Lightweight Charts connects consecutive finite points across whitespace.
// A point colors the outgoing segment. Hide just the span with missing data.
export function studyLinePoints(times: readonly Time[], pick: (i: number) => number | null | undefined) {
  const data: LineData<Time>[] = []
  let previous = -1
  for (let i = 0; i < times.length; i++) {
    const value = pick(i)
    if (value == null || !Number.isFinite(value)) continue
    if (previous >= 0 && i > previous + 1) data[data.length - 1]!.color = 'transparent'
    data.push({time: times[i]!, value})
    previous = i
  }
  return data
}

export type CssTokenReader = (name: string, fallback: string) => string

export interface StudyColors {
  ma5: string
  ma10: string
  ma20: string
  ma30: string
  ma60: string
  candleUp: string
  candleDown: string
  bullFill: string
  bullStroke: string
  bullInk: string
  bearFill: string
  bearStroke: string
  bearInk: string
  sky: string
  confirmDot: string
  exitMark: string
  weakRec: string
  boxFrozen: string
  anomaly: string
  bollBand: string
  volNormUp: string
  volNormDn: string
  volFakeYinBar: string
  volAmpUp: string
  volAmpDn: string
  volShrink: string
  heapRise: string
  heapFall: string
  heapBase: string
  heapIdle: string
  fishLv1: string
  fishLv2: string
  fishLv3: string
  fishLv4: string
  fastLine: string
  slowLine: string
}

function defaultCssTokenReader(): CssTokenReader {
  const css = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null
  return (name: string, fallback: string) => css?.getPropertyValue(name).trim() || fallback
}

/** 4 组原式双画布共享色板：保持现行蓝金双主题体系，全部来自 theme.css 语义通道。 */
export function deriveStudyColors(p: ChartPalette, readToken?: CssTokenReader): StudyColors {
  const tok = readToken ?? defaultCssTokenReader()
  const dark = p.dark
  const bullFill = tok('--chart-k-bull-fill', p.avg)
  const bullStroke = tok('--chart-k-bull-stroke', p.avg)
  const bullInk = tok('--chart-k-bull-ink', p.avg)
  const bearFill = tok('--chart-k-bear-fill', p.price)
  const bearStroke = tok('--chart-k-bear-stroke', p.price)
  const bearInk = tok('--chart-k-bear-ink', p.price)
  const sky = tok('--chart-k-sky', bearFill)
  const confirmDot = tok('--chart-k-confirm', p.avg)
  const exitMark = tok('--chart-k-exit', p.accent)
  const anomaly = tok('--chart-k-anomaly', p.accent)
  const slowLine = tok('--chart-k-slow', p.avg)
  const candleUp = tok('--sc-candle-up', p.up)
  const candleDown = tok('--sc-candle-down', p.down)
  return {
    ma5: tok('--chart-sc-ma5', tok('--chart-k-ma5', p.fg)),
    ma10: tok('--chart-sc-ma10', tok('--chart-k-ma10', p.avg)),
    ma20: tok('--chart-sc-ma20', tok('--chart-k-ma20', p.ma20)),
    ma30: tok('--chart-sc-ma30', tok('--chart-k-ma30', p.ma30)),
    ma60: tok('--chart-sc-ma60', tok('--chart-k-ma60', p.ma60)),
    candleUp,
    candleDown,
    bullFill,
    bullStroke,
    bullInk,
    bearFill,
    bearStroke,
    bearInk,
    sky,
    confirmDot,
    exitMark,
    // 弱反抽统一用淡灰，避免抢占主信号通道
    weakRec: p.faint,
    // 冻结上轨统一用海蓝墨色，与异常/极热紫严格分离
    boxFrozen: bearInk,
    anomaly,
    bollBand: withAlpha(bearFill, dark ? 0.68 : 0.58),
    // 完美量能：清透红绿两阶（常规量柔和透明 → 仅真倍量 & 黄K放量阴线 100% 实色跳出）
    volNormUp: withAlpha(candleUp, dark ? 0.48 : 0.44),
    volNormDn: withAlpha(candleDown, dark ? 0.48 : 0.44),
    volFakeYinBar: withAlpha(candleUp, dark ? 0.62 : 0.56),
    volAmpUp: candleUp,
    volAmpDn: candleDown,
    volShrink: withAlpha(p.faint, dark ? 0.28 : 0.24),
    heapRise: dark ? bullFill : bullInk,
    heapFall: tok('--chart-k-ma10', p.avg),
    heapBase: p.prev,
    heapIdle: withAlpha(p.faint, dark ? 0.58 : 0.52),
    // 捕捞季节四档强度阶梯（暗色二档取 bearStroke 恢复与一档 sky 的明度阶梯）
    fishLv1: sky,
    fishLv2: dark ? bearStroke : bearFill,
    fishLv3: bullFill,
    fishLv4: anomaly,
    fastLine: p.fg,
    slowLine,
  }
}

export function volBarColor(
  bar: {close: number},
  prevClose: number,
  row: Pick<SourceIndicatorRow, 'volCode'> | undefined,
  c: StudyColors,
): string {
  switch (row?.volCode) {
    case 'v5_up':
    case 'v2_up':
      return c.volAmpUp
    case 'v5_dn':
    case 'v2_dn':
    case 'vol_yin_y':
      return c.volAmpDn
    case 'fake_yin':
      return c.volFakeYinBar
    case 'shrink':
      return c.volShrink
    case 'vol_yin':
      return c.volNormDn
    default:
      return bar.close >= prevClose ? c.volNormUp : c.volNormDn
  }
}

export function fishTierColor(level: 1 | 2 | 3 | 4, c: StudyColors): string {
  if (level === 4) return c.fishLv4
  if (level === 3) return c.fishLv3
  if (level === 2) return c.fishLv2
  return c.fishLv1
}

export interface LatestVolumeLineTarget {
  index: number
  volume: number
  color: string
}

/** 定位最新一根有效实量柱，用于 PVOL 副图 1px 淡水平参考线（按当根 C >= O 温和映射涨跌色；回放自然跟随末根）。 */
export function latestValidVolumeTarget(
  bars: readonly {open: number; close: number; volume: number | null}[],
  c: StudyColors,
  dark: boolean,
): LatestVolumeLineTarget | null {
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i]
    if (b && b.volume != null && Number.isFinite(b.volume) && b.volume > 0) {
      const base = b.close >= b.open ? c.candleUp : c.candleDown
      return {
        index: i,
        volume: b.volume,
        color: withAlpha(base, dark ? 0.36 : 0.32),
      }
    }
  }
  return null
}

export interface PredictedVolumeTarget {
  index: number
  predictedVolume: number
  actualVolume: number
  strokeColor: string
  fillColor: string
}

/** 提取盘中末根预估虚量渲染目标（严格纯展示边界：回放模式恒返回 null；不修改任何实量数据）。 */
export function activePredictedVolumeTarget(
  bars: readonly {open: number; close: number; volume: number | null}[],
  rows: readonly (Pick<SourceIndicatorRow, 'predictedVolume'> | undefined)[],
  c: StudyColors,
  dark: boolean,
  replayActive = false,
): PredictedVolumeTarget | null {
  if (replayActive || bars.length === 0) return null
  const lastIdx = bars.length - 1
  const bar = bars[lastIdx]
  const pred = rows[lastIdx]?.predictedVolume
  if (!bar || bar.volume == null || !Number.isFinite(bar.volume) || bar.volume <= 0) return null
  if (pred == null || !Number.isFinite(pred) || pred <= bar.volume) return null
  const base = bar.close >= bar.open ? c.candleUp : c.candleDown
  return {
    index: lastIdx,
    predictedVolume: pred,
    actualVolume: bar.volume,
    strokeColor: withAlpha(base, dark ? 0.56 : 0.52),
    fillColor: withAlpha(base, dark ? 0.12 : 0.09),
  }
}

/** 仅当盘中虚量对应的末根柱位于当前可见区间内时才扩展纵轴上限，避免左拖看历史时压扁历史量柱。 */
export function applyPredictedVolumeAutoscale(
  info: AutoscaleInfo | null,
  predTarget: Pick<PredictedVolumeTarget, 'index' | 'predictedVolume'> | null,
  visibleRange: {from: number; to: number} | null,
): AutoscaleInfo | null {
  if (!info?.priceRange || !predTarget) return info
  if (
    visibleRange &&
    (predTarget.index < Math.floor(visibleRange.from) || predTarget.index > Math.ceil(visibleRange.to))
  ) {
    return info
  }
  return {
    ...info,
    priceRange: {
      minValue: Math.min(0, info.priceRange.minValue),
      maxValue: Math.max(info.priceRange.maxValue, predTarget.predictedVolume),
    },
  }
}

/** PVOL 副图左轴 WMA5 堆量曲线原语（2.0× 以上上行粗实线、退坡虚线；双画布共用）。 */
export function createHeapLinePrimitive(
  chart: IChartApi,
  axis: ISeriesApi<'Line'>,
  barTimes: readonly Time[],
  rows: readonly (Pick<SourceIndicatorRow, 'heapWma5' | 'isHeapWma5' | 'heapWma5Up'> | undefined)[],
  colors: Pick<StudyColors, 'heapRise' | 'heapFall' | 'heapBase'>,
): ISeriesPrimitive<Time> {
  const timeScale = chart.timeScale()
  const view: IPrimitivePaneView = {
    renderer: () => ({
      draw(target) {
        const range = timeScale.getVisibleLogicalRange()
        if (!range) return
        target.useMediaCoordinateSpace(({context}) => {
          context.save()
          const from = Math.max(1, Math.floor(range.from))
          const to = Math.min(barTimes.length - 1, Math.ceil(range.to) + 1)
          for (let i = from; i <= to; i++) {
            const previous = rows[i - 1]?.heapWma5
            const point = rows[i]
            if (previous == null || point?.heapWma5 == null) continue
            const x1 = timeScale.timeToCoordinate(barTimes[i - 1]!)
            const x2 = timeScale.timeToCoordinate(barTimes[i]!)
            const y1 = axis.priceToCoordinate(previous)
            const y2 = axis.priceToCoordinate(point.heapWma5)
            if (x1 == null || x2 == null || y1 == null || y2 == null) continue
            const rising = point.isHeapWma5 && point.heapWma5Up
            const falling = point.isHeapWma5 && !point.heapWma5Up
            context.strokeStyle = rising ? colors.heapRise : falling ? colors.heapFall : colors.heapBase
            context.lineWidth = rising ? 2 : 1.2
            context.setLineDash(falling ? [3, 2] : [])
            context.beginPath()
            context.moveTo(x1, y1)
            context.lineTo(x2, y2)
            context.stroke()
          }
          context.restore()
        })
      },
    }),
  }
  const views = [view]
  return {paneViews: () => views}
}

/** PVOL 副图盘中虚量 VVOL 空心虚柱原语（绘制在实量柱后方 `zOrder: 'bottom'`，绝不改写真实量柱）。 */
export function createPredictedVolumePrimitive(
  chart: IChartApi,
  volSeries: ISeriesApi<'Histogram'>,
  barTimes: readonly Time[],
  targetBar: PredictedVolumeTarget,
): ISeriesPrimitive<Time> {
  const timeScale = chart.timeScale()
  const view: IPrimitivePaneView = {
    zOrder: () => 'bottom',
    renderer: () => ({
      draw(target) {
        const time = barTimes[targetBar.index]
        if (time == null) return
        const x = timeScale.timeToCoordinate(time)
        const yTop = volSeries.priceToCoordinate(targetBar.predictedVolume)
        const yBase = volSeries.priceToCoordinate(0)
        if (x == null || yTop == null || yBase == null) return
        const prevX = targetBar.index > 0 ? timeScale.timeToCoordinate(barTimes[targetBar.index - 1]!) : null
        const spacing = prevX != null && x > prevX ? x - prevX : 8
        const width = Math.max(2, Math.min(28, Math.floor(spacing * 0.68)))
        const left = Math.round(x - width / 2) + 0.5
        const top = Math.min(yTop, yBase)
        const height = Math.max(1, Math.abs(yBase - yTop))
        target.useMediaCoordinateSpace(({context}) => {
          context.save()
          context.fillStyle = targetBar.fillColor
          context.fillRect(left, top, width, height)
          context.strokeStyle = targetBar.strokeColor
          context.lineWidth = 1
          context.setLineDash([2, 2])
          context.strokeRect(left, top + 0.5, width, Math.max(1, height - 1))
          context.restore()
        })
      },
    }),
  }
  const views = [view]
  return {paneViews: () => views}
}
