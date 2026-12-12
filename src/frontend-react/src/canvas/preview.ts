// 布局预览的几何与注记（R-WB-042）：布局中心卡片、编辑态总览预览共用同一份计算，保证「预览与真实容器同源」。
// 纯函数、不 import 核心模块，便于 node --experimental-strip-types 直接跑单测。
//
// 用色与字号的依据见卡内 design-20261109.md（自定项都标在那里）：
//  - 块不用组件分类色填充（`复盘` 红与跌色同系、`行情` 蓝与强调色太近），身份靠名称与位置；
//  - 占比算式与复盘版 panelPct 一致：round(w/12*100)% × round(h/24*100)%；
//  - 放不下时按「名称 > 占比 > 块」降级，任何一块都带 title「名称 · W%×H%」。

export const PREVIEW_COLS = 12
export const PREVIEW_ROWS = 24

/** 名称 ≥ 3 列且 ≥ 3 行才画。 */
const MIN_NAME_COLS = 3
const MIN_NAME_ROWS = 3
/** 名称 + 占比两行要更多高度；占比文字比名称宽（如 `33%×100%`），窄块放不下就整条不出（不画成省略号）。 */
const MIN_PCT_COLS = 4
const MIN_PCT_ROWS = 6

export interface PreviewItem {
  i: string
  x: number
  y: number
  w: number
  h: number
}

export interface PreviewBlock {
  i: string
  x: number
  y: number
  w: number
  h: number
  /** 组件名；空白容器为「空白」（与复盘版 panelName 一致）。 */
  name: string
  /** 占位比例，如 `42%×25%`。 */
  pct: string
  /** 空白容器（没填组件）：块画成虚线，名称为「空白」。 */
  blank: boolean
  showName: boolean
  showPct: boolean
  /** 悬停完整说明「名称 · W%×H%」（任何一块都给）。 */
  title: string
}

export function panelPct(w: number, h: number): string {
  return `${Math.round((w / PREVIEW_COLS) * 100)}%×${Math.round((h / PREVIEW_ROWS) * 100)}%`
}

/**
 * 把一套布局的容器翻成预览块。
 * @param nameOf 取组件名；返回 null 表示空白容器（由调用方用 getPanelDef 解析，本模块不依赖组件注册表）
 */
export function previewBlocks<T extends PreviewItem>(items: T[], nameOf: (id: string) => string | null): PreviewBlock[] {
  return items.map(it => {
    const custom = nameOf(it.i)
    const blank = !custom
    const name = custom ?? '空白'
    const pct = panelPct(it.w, it.h)
    const wide = it.w >= MIN_NAME_COLS
    return {
      i: it.i,
      x: it.x,
      y: it.y,
      w: it.w,
      h: it.h,
      name,
      pct,
      blank,
      showName: wide && it.h >= MIN_NAME_ROWS,
      showPct: it.w >= MIN_PCT_COLS && it.h >= MIN_PCT_ROWS,
      title: `${name} · ${pct}`,
    }
  })
}
