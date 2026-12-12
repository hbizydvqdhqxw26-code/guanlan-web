// 放大层的纯判断（WB-PORT-10）：容器还在不在、布局换没换、组件换没换；
// 以及同一个格子从画布矩形到整窗矩形的 transform。
// 不碰 DOM/React，单测直接跑。

export interface MaximizeRect {
  left: number
  top: number
  width: number
  height: number
}

export interface MaximizeIdentity {
  panelId: string
  layoutId: string
  panelType: string | null
}

/** 放大层状态机（纯数据）。开/关只改这一份，布局存档不参与。 */
export interface MaximizeStateModel {
  panelId: string | null
  closing: boolean
  layoutId: string | null
  panelType: string | null
  from: MaximizeRect | null
}

export const MAXIMIZE_CLOSED: MaximizeStateModel = {
  panelId: null,
  closing: false,
  layoutId: null,
  panelType: null,
  from: null,
}

export function openedMaximize(
  panelId: string,
  layoutId: string,
  panelType: string | null,
  from: MaximizeRect | null,
): MaximizeStateModel {
  return {panelId, closing: false, layoutId, panelType, from}
}

/** 关闭请求只置 closing，等缩回动画结束再清空；重复请求保持同一份状态。 */
export function closingMaximize(s: MaximizeStateModel): MaximizeStateModel {
  if (!s.panelId || s.closing) return s
  return {...s, closing: true}
}

export function closedMaximize(): MaximizeStateModel {
  return MAXIMIZE_CLOSED
}

/** 是否应该自动退出放大。没有 identity 表示本来就没放大；未知与真实空分开判。 */
export function shouldExitMaximized(
  identity: MaximizeIdentity | null,
  layout: {id: string; items: readonly {i: string}[]},
  panels: Record<string, {type: string | null} | undefined>,
  page: string,
): boolean {
  if (!identity) return false
  // 放大层只在画布页存在；切到别的页面不能把整窗留在上面
  if (page !== 'board') return true
  if (layout.id !== identity.layoutId) return true
  if (!layout.items.some(it => it.i === identity.panelId)) return true
  const p = panels[identity.panelId]
  if (!p) return true
  // 同一个 id 换了组件（panel.fill）也退出，免得整窗里还是旧内容的焦点与标题
  return p.type !== identity.panelType
}

/** 把 from 矩形映射到 to 矩形（origin 左上）。放大与缩回共用同一份算法。 */
export function fitTransform(from: MaximizeRect, to: MaximizeRect): string | null {
  if (from.width <= 0 || from.height <= 0 || to.width <= 0 || to.height <= 0) return null
  const sx = from.width / to.width
  const sy = from.height / to.height
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`
}
