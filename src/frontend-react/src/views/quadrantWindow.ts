export interface XY {x: number; y: number}
export interface PlotWindow {x: [number, number]; y: [number, number]}
const extent = (values: number[], focus: boolean): [number, number] => {
  const sorted = [...values].sort((a, b) => a - b)
  const low = sorted[focus ? Math.floor((sorted.length - 1) * .05) : 0] ?? 0
  const high = sorted[focus ? Math.ceil((sorted.length - 1) * .95) : sorted.length - 1] ?? 0
  const min = Math.min(0, low), max = Math.max(0, high)
  const pad = Math.max(.5, (max - min) * .08)
  return [min - pad, max + pad]
}
/** View coordinates only. No point is removed, relocated or reclassified. */
export function plotWindow(points: readonly XY[], focus = false): PlotWindow {
  return {x: extent(points.map(p => p.x), focus && points.length >= 20),
    y: extent(points.map(p => p.y), focus && points.length >= 20)}
}
export function inPlot(p: XY, w: PlotWindow): boolean {
  return p.x >= w.x[0] && p.x <= w.x[1] && p.y >= w.y[0] && p.y <= w.y[1]
}
