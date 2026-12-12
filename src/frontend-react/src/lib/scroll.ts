// 组件内横向滑道的几何计算——纯函数、无依赖，便于 node --experimental-strip-types 直接单测。
//
// R-WB-126（用户原话 2026-11-09）：「横向滑动条默认隐藏，鼠标挪到对应组件才出现」「滑动不用悬停，
// 就是鼠标挪到对应组件就会出现，有个轻微的淡入动画」。原生横条没法做淡入（滚动条伪元素不参与
// 过渡动画），所以把原生横条隐藏、浮一根自绘滑道上去；滚动本身仍是原生，触屏/触控板手势不受影响。

/** 滑块最小宽度（像素）：内容再长也要能抓得住。 */
export const HSCROLL_MIN_THUMB = 24

export interface HScrollThumb {
  /** 滑块宽度（像素） */
  w: number
  /** 滑块左偏移（像素，相对滚动容器左边） */
  left: number
  /** 可视宽度，也就是滑道长度 */
  track: number
  /** 可滚动距离 = scrollWidth - clientWidth */
  max: number
}

/**
 * 内容宽度 / 可视宽度 / 当前位置 → 滑块几何；不需要横条时返回 null。
 *
 * `trackWidth` 是滑道实际能用到的长度：默认等于可视宽度；窄容器里有浮层盖住左侧时，
 * 由调用方传入「可视宽度 − 浮层宽 − 滑道两端留白」，滑块就在剩下的这段里按比例走
 * （WB-PANEL-HBAR-NARROW-FE：231px 自选里分组栏浮层 138px 压住整条滑道左段，
 * 原来滑块 76px 全在浮层下面，用户看到「条在、滑块不见」）。
 */
export function hscrollThumb(
  scrollWidth: number,
  clientWidth: number,
  scrollLeft: number,
  minW = HSCROLL_MIN_THUMB,
  trackWidth = 0,
): HScrollThumb | null {
  if (!(clientWidth > 0) || !(scrollWidth > clientWidth + 1)) return null
  const max = scrollWidth - clientWidth
  const track = trackWidth > 0 ? Math.min(trackWidth, clientWidth) : clientWidth
  const w = Math.min(track, Math.max(minW, Math.round((track * clientWidth) / scrollWidth)))
  const at = Math.min(Math.max(scrollLeft, 0), max)
  const left = Math.round((track - w) * (at / max))
  return {w, left, track, max}
}

/** 拖动滑块 dx 像素 → 新的 scrollLeft（按滑块与可视宽度的比例换算，两端夹住）。 */
export function scrollLeftFromDrag(startLeft: number, dx: number, t: HScrollThumb): number {
  const span = Math.max(1, t.track - t.w)
  return Math.min(Math.max(startLeft + (dx * t.max) / span, 0), t.max)
}
