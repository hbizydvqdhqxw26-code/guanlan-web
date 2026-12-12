import {activeLayout, app} from './appState'
import {
  MAXIMIZE_CLOSED,
  closedMaximize,
  closingMaximize,
  openedMaximize,
  type MaximizeIdentity,
  type MaximizeRect,
  type MaximizeStateModel,
} from './maximizeModel'
import {createStore} from './store'

// 放大层的界面状态（WB-PORT-10）：只活在 UI 里，不进布局存档、不进撤销。
// 画布上的格子不搬家：Canvas 给同一个 .react-grid-item 加 wb-max-item，原地 fixed 成整窗，
// 所以图表实例、滚动位置、DOM 都还是原来那一份；这里只记 id、开场矩形和关闭动画的进度。

export type MaximizeState = MaximizeStateModel

export const maximize = createStore<MaximizeState>(MAXIMIZE_CLOSED)

/** 焦点归还的目标：打开放大层的那颗按钮。删除/切布局后它可能已经不在 DOM 里。 */
let returnFocus: HTMLElement | null = null

export function maximizeIdentity(s: MaximizeState): MaximizeIdentity | null {
  if (!s.panelId || !s.layoutId) return null
  return {panelId: s.panelId, layoutId: s.layoutId, panelType: s.panelType}
}

/** 打开某一格的放大层。只接受当前布局里真实存在的容器。 */
export function openMaximized(panelId: string, trigger: HTMLElement | null, from: MaximizeRect | null): void {
  const s = app.get()
  const p = s.panels[panelId]
  const layout = activeLayout(s)
  if (!p || !layout.items.some(it => it.i === panelId)) return
  returnFocus = trigger
  maximize.set(openedMaximize(panelId, layout.id, p.type, from))
}

/** 请求关闭：先走入场的逆过程，动画结束后由 MaximizeHost 调 finishCloseMaximized。 */
export function requestCloseMaximized(): void {
  maximize.set(closingMaximize)
}

/** 缩回动画结束（或本来就没有动画）后真正退出。 */
export function finishCloseMaximized(): void {
  if (!maximize.get().panelId) return
  maximize.set(closedMaximize())
  restoreFocus()
}

/** 容器被删/换组件/切布局：立刻退出，不做缩回动画（目标格子可能已经不在了）。 */
export function closeMaximizedNow(): void {
  if (!maximize.get().panelId) return
  maximize.set(closedMaximize())
  restoreFocus()
}

function restoreFocus(): void {
  const target = returnFocus
  returnFocus = null
  requestAnimationFrame(() => {
    if (target?.isConnected) {
      target.focus()
      return
    }
    // 原按钮随容器一起没了：退回画布（main 有 tabIndex=-1）
    document.querySelector<HTMLElement>('main[aria-label^="画布"]')?.focus()
  })
}
