// 滚轮手势的归一与「该不该接管」——纯函数、无依赖，便于 `node --experimental-strip-types` 直接单测。
//
// R-WB-167「容器里的表格宽过容器时要能横向滑动」+ 审计 L1/S-01：
//   浏览器不把「竖直滚轮 + Shift」自动转成横向，所以 Shift+滚轮要这里显式接管；
//   但接管只该发生在**本次真的滚得动**的时候——滚到最左/最右就该把事件让出去，
//   否则外层（页面、嵌套滚动节点）永远收不到，表现为「滚到边上以后整页也滚不动」。
//
// 三件事在这里定死：
//   1. deltaMode 归一：0 像素 / 1 行 × 行高 / 2 页 × 视口高（Chromium 触控板是 0，老式滚轮常是 1）；
//   2. Shift 时按横轴取：对角输入以 deltaX 为准，deltaX 为 0 才退化用 deltaY；
//   3. 消费量：夹在 [0, max]，夹完没有变化（=到边界）就是「没消费」，调用方不 preventDefault。

export const DELTA_MODE_PIXEL = 0
export const DELTA_MODE_LINE = 1
export const DELTA_MODE_PAGE = 2

export interface WheelInput {
  deltaX: number
  deltaY: number
  deltaMode: number
}

export interface WheelUnits {
  /** 一行多少像素（deltaMode=1 用） */
  lineHeight?: number
  /** 一页多少像素（deltaMode=2 用） */
  pageHeight?: number
}

/** deltaMode 的一单位换算成像素。认不出的模式按像素处理（浏览器将来加新值时不至于把滚轮吃掉）。 */
function unitPx(mode: number, u: WheelUnits): number {
  if (mode === DELTA_MODE_LINE) return u.lineHeight && u.lineHeight > 0 ? u.lineHeight : 16
  if (mode === DELTA_MODE_PAGE) return u.pageHeight && u.pageHeight > 0 ? u.pageHeight : 600
  return 1
}

/** 滚轮事件 → 像素位移（两个轴分别换算）。 */
export function wheelPixels(e: WheelInput, u: WheelUnits = {}): {x: number; y: number} {
  const k = unitPx(e.deltaMode, u)
  const x = Number.isFinite(e.deltaX) ? e.deltaX * k : 0
  const y = Number.isFinite(e.deltaY) ? e.deltaY * k : 0
  return {x, y}
}

/** Shift+滚轮这一下要横滚多少像素：横轴优先，横轴为 0 时用竖轴（对角输入也按横轴走）。 */
export function shiftWheelDelta(e: WheelInput, u: WheelUnits = {}): number {
  const {x, y} = wheelPixels(e, u)
  if (x !== 0) return x
  return y
}

export interface Consumed {
  /** 夹到边界后的新 scrollLeft */
  next: number
  /** 这次实际滚了多少（0 = 没消费，调用方不 preventDefault） */
  dx: number
  /** 是否真的消费了位移 */
  handled: boolean
}

/**
 * 这次 Shift+滚轮能消费多少：夹在 [0, max]，夹完与当前位置相同就是到边界了。
 * `delta` 是 shiftWheelDelta 的结果（已换算成像素）。
 */
export function consumeShiftWheel(current: number, max: number, delta: number): Consumed {
  const from = Number.isFinite(current) ? current : 0
  const limit = Number.isFinite(max) && max > 0 ? max : 0
  if (!Number.isFinite(delta) || delta === 0 || limit <= 0) return {next: from, dx: 0, handled: false}
  const next = Math.min(Math.max(from + delta, 0), limit)
  const dx = next - from
  return {next, dx, handled: dx !== 0}
}

/** 一元素此刻能不能横向滚（内容真的宽过容器）；调用方拿它找「事件源的最近可横滚祖先」。 */
export function canScrollX(el: {scrollWidth: number; clientWidth: number} | null | undefined): boolean {
  return !!el && el.scrollWidth > el.clientWidth + 1
}
