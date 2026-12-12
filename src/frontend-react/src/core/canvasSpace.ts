// 画布空间（R-WB-194 更正，2026-11-10 按 R-WB-212 重写）：现在占着哪几行、压缩后内容到哪、屏幕上能看到哪几行。
// 坐标与 panels[].grid 同一套（单位：格，x 从左、y 从上，宽高按格算）。
//
// 为什么要单独算：模型手里只有「被占的矩形」，就会把 12 个 3×6 排成「正好铺满」，
// 也会把一条 12 列 × 1 行的缝当成「放一张图正好」（R-WB-211 的现场）。空位必须由这里按事实算给它。
//
// 2026-11-10 起画布用库的纵向压紧（R-WB-212）：每个容器都升到撞上别人为止，所以
// **新的空位只有一种**——压紧后内容最低处（max(y+h)）以下的整宽区域。
// 原来那套「把空格合并成矩形」的合并算法已删：它把半行高的缝、两格之间的窄缝都算成空位，
// 报出来的计数（「空 12 格」）不等于「放得下几个组件」。现在直接给两件事：
//   contentRows（内容最低处）与 freeRowsInView（可视区内还剩几行整宽空地），
// 由调用方拿组件缺省尺寸乘一下（fitCount）判断放不放得下。
//
// 纯函数、不引运行时模块：node --experimental-strip-types 直接跑 canvasSpace.test.mjs。
// 行数口径与 core/grid.ts 的 contentRows 相同（至少初始 24 行，容器落得更低就向下长）；
// 这里把 cols/initialRows 收成参数，单测才不用连带 appState。

import {
  GRID_GAP,
  contentHeightPx,
  rowHeightFor as gridRowHeightFor,
  visibleRows,
} from './gridMetrics.ts'

export interface GridRect {
  x: number
  y: number
  w: number
  h: number
}

/** 网格现在几行：至少 initialRows（初始可视高），有容器落到更低就向下长。 */
export function gridRows(items: readonly GridRect[], initialRows: number): number {
  return items.reduce((m, it) => Math.max(m, it.y + it.h), initialRows)
}

/** 已提交内容占到的最下一行（压紧后就是内容最低处）；画布上没有容器时为 0（与「24 行可视高」不是一回事）。 */
export function contentRows(items: readonly GridRect[]): number {
  return items.reduce((m, it) => Math.max(m, it.y + it.h), 0)
}

export interface CanvasSpace {
  cols: number
  rows: number
  contentRows: number
  /** 被容器占着的格子数（空白容器也占格子） */
  occupiedCells: number
  /** 压缩后内容之下、初始可视区以内还剩几行（整宽）；0 = 可视区已铺满 */
  freeRowsInView: number
}

export function canvasSpace(items: readonly GridRect[], cols: number, initialRows: number): CanvasSpace {
  const content = contentRows(items)
  return {
    cols,
    rows: gridRows(items, initialRows),
    contentRows: content,
    occupiedCells: items.reduce((s, it) => s + it.w * it.h, 0),
    freeRowsInView: Math.max(0, initialRows - content),
  }
}

/** 一整块 freeRows × cols 的空地按 w×h 能摆几个（整格；不足一格算 0）。 */
export function fitCount(freeRows: number, cols: number, w: number, h: number): number {
  if (freeRows < h || cols < w) return 0
  return Math.floor(freeRows / h) * Math.floor(cols / w)
}

// —— 可视范围 ——
// 与 Canvas.tsx / StageHost.tsx 共用 core/gridMetrics.ts 的唯一网格算式（避免多处复制导致行高/边界漂移）。
export {GRID_GAP, contentHeightPx, visibleRows}

export function rowHeightFor(heightPx: number, initialRows: number, gap = GRID_GAP): number {
  return gridRowHeightFor(heightPx, initialRows, 14, gap)
}

export interface CanvasViewport {
  ok: true
  scrollTop: number
  heightPx: number
  rowHeight: number
  contentHeightPx: number
  /** 有没有纵向溢出（内容高 > 可视高） */
  scrollable: boolean
  /** 可视区覆盖的行区间（含端点） */
  firstRow: number
  lastRow: number
  /** 下方还有多少行没滚到 */
  rowsBelow: number
}

export interface CanvasViewportUnknown {
  ok: false
  unknown: string
}

/** 从屏幕上读画布的滚动位置与可视高；读不到时如实说未知。 */
export function readCanvasViewport(rows: number, initialRows: number, gap = GRID_GAP): CanvasViewport | CanvasViewportUnknown {
  if (typeof document === 'undefined') return {ok: false, unknown: '拿不到浏览器文档（不在界面进程里）'}
  const el = document.querySelector<HTMLElement>('main[aria-label^="画布"]')
  if (!el) return {ok: false, unknown: '画布不在屏幕上（当前不在画布页，或还没渲染出来）'}
  const heightPx = el.clientHeight
  if (!(heightPx > 0)) return {ok: false, unknown: '画布高度还没量出来（窗口没绘制，例如最小化或被遮挡）'}
  const rowHeight = rowHeightFor(heightPx, initialRows, gap)
  const contentH = contentHeightPx(rows, rowHeight, gap)
  const {first, last} = visibleRows(el.scrollTop, heightPx, rows, rowHeight, gap)
  return {
    ok: true,
    scrollTop: Math.round(el.scrollTop),
    heightPx,
    rowHeight,
    contentHeightPx: contentH,
    scrollable: contentH > heightPx,
    firstRow: first,
    lastRow: last,
    rowsBelow: Math.max(0, rows - 1 - last),
  }
}
