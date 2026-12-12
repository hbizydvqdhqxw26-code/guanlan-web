// 松手落点 → 落在哪一格 / 是否落到画布外（R-WB-122 追加；2026-11-10 起拖动只判「画布内/外」：
// 拖到别的容器身上由库推开邻卡，几何由 RGL 交回来，不再在这里判定换位）。
// 纯函数、不引运行时模块，node --experimental-strip-types 直接跑（dropTarget.test.mjs）。
//
// 为什么要按指针算而不是只看几何：画布不压紧（R-WB-168），指针落到画布外时网格本身没有回话，
// 得拿松手时的指针 pixel 和画布矩形比一比，才知道这一放该不该作数。

export interface Cell {
  x: number
  y: number
}

/** 画布在页面里的矩形（main 的 getBoundingClientRect 去掉多余字段） */
export interface CanvasBox {
  left: number
  top: number
  width: number
  height: number
}

/** 与 Canvas 里传给 GridLayout 的 gridConfig 同一套数（COLS/ROWS、间距、内边距、列宽、行高） */
export interface GridGeom {
  cols: number
  rows: number
  /** 格子之间的间距（margin [x, y] 同一值） */
  gap: number
  /** 画布内边距（containerPadding [x, y] 同一值） */
  padding: number
  /** 一列的宽度（像素，已扣掉间距） */
  colWidth: number
  /** 一行的高度（像素，已扣掉间距） */
  rowHeight: number
}

/**
 * 指针坐标 → 格子。
 * - 落在画布矩形外（含完全在左右上下之外）：返回 null，调用方据此「原地不动 + 提示」。
 * - 落在画布矩形内、但压在内边距/最后一格之外的余量上：夹到最近的有效格子，
 *   不把它当成「画布外」——那会让贴着边缘放下的手势莫名失效。
 */
export function cellFromPoint(px: number, py: number, box: CanvasBox, g: GridGeom): Cell | null {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null
  if (!(box.width > 0) || !(box.height > 0)) return null
  if (!(g.colWidth > 0) || !(g.rowHeight > 0)) return null
  const inside = px >= box.left && px <= box.left + box.width && py >= box.top && py <= box.top + box.height
  if (!inside) return null
  const rawX = Math.floor((px - box.left - g.padding) / (g.colWidth + g.gap))
  const rawY = Math.floor((py - box.top - g.padding) / (g.rowHeight + g.gap))
  const x = Math.min(Math.max(rawX, 0), g.cols - 1)
  const y = Math.min(Math.max(rawY, 0), g.rows - 1)
  return {x, y}
}
