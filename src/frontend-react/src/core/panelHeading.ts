/** 容器标题的口径（R-WB-116 / R-WB-188 / R-WB-179）：组件名 + 要不要挂联动组标的。
 *
 *  画布头（`canvas/PanelFrame`）与引用侧（`ai/refs`：搜索列表、已选 chip、冻结的 `ChatRef.title`）
 *  都调这一处。两份各写一遍的后果不是显示不好看：引用把「大盘温度 · 燃气Ⅲ」冻进发给模型的上下文，
 *  等于告诉模型这个组件依赖燃气Ⅲ（2026-11-09 用户截图报的就是这个）。
 *
 *  零依赖（只认结构，不 import PanelDef/appState），`node --experimental-strip-types` 可直接单测。
 */

export interface HeadingSymbol {
  code: string
  name?: string
}

export interface PanelHeading {
  /** 组件名；空白容器是「空白容器」，未注册类型由调用方保留自己的原文案 */
  title: string
  /** 标题要挂的标的；null = 只显示组件名 */
  symbol: HeadingSymbol | null
  /** 一行写法：「组件名」或「组件名 · 标的」（名字为空时用代码）。引用列表、chip、ChatRef.title 用它 */
  text: string
}

/** 判据只需要这三样：组件声明里的标题与 headerSymbol、容器当前看的标的、是不是空白容器 */
export interface HeadingSource {
  title: string
  /** 组件自己的声明（缺省 = 挂标的）；全市场统计/板块类声明 false（R-WB-116） */
  headerSymbol?: boolean
}

/**
 * @param def 组件声明；`null` = 未注册类型，返回 `null`，由调用方画「未注册的组件：type」
 * @param sym 容器当前看的标的（`panelSymbol`）
 * @param blank 空白容器（还没有组件）：画布头不画组件名，也不挂标的
 */
export function panelHeading(
  def: HeadingSource | null,
  sym: HeadingSymbol | null,
  blank = false,
): PanelHeading | null {
  if (!def) return null
  const showable = !!sym && !!(sym.name || sym.code)
  const symbol = blank || def.headerSymbol === false || !showable ? null : sym
  return {
    title: def.title,
    symbol,
    text: symbol ? `${def.title} · ${symbol.name || symbol.code}` : def.title,
  }
}
