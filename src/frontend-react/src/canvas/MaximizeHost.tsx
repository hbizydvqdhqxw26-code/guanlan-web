import {useEffect, useRef} from 'react'
import {activeLayout, app} from '../core/appState'
import {
  closeMaximizedNow,
  finishCloseMaximized,
  maximize,
  maximizeIdentity,
  requestCloseMaximized,
} from '../core/maximize'
import {fitTransform, shouldExitMaximized} from '../core/maximizeModel'
import {useStore} from '../core/store'

// 放大层宿主（WB-PORT-10）。放大本身不搬 DOM：Canvas 把同一个格子的 .react-grid-item
// 原地 fixed 成整窗（见 base.css .wb-max-item），这里只负责遮罩、Esc、焦点归还、
// 容器删/换/切布局时退出，以及同一格子的 200ms 长开 / 140ms 缩回。
// 因此图表实例、滚动位置、组件状态都还是原来那一份，不存在第二份取数。

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const escapeId = (id: string) =>
  typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&')

/** 菜单 / 弹窗自己先吃 Esc；放大层只接最后一档（复盘版 Workbench.vue:487-497 的顺序）。
 *  放大层自己的 role=dialog 不算“别的弹窗”，否则永远关不掉。 */
function transientLayerOpen(): boolean {
  const layers = document.querySelectorAll<HTMLElement>('[role="menu"], [role="dialog"], [role="listbox"]')
  for (const el of layers) {
    if (el.matches('[data-maximized="true"]')) continue
    if (el.getClientRects().length > 0) return true
  }
  return false
}

export function MaximizeHost() {
  const panelId = useStore(maximize, s => s.panelId)
  const closing = useStore(maximize, s => s.closing)
  const layout = useStore(app, s => activeLayout(s))
  const panels = useStore(app, s => s.panels)
  const page = useStore(app, s => s.page)
  const entry = useRef<Animation | null>(null)
  const enteredFor = useRef<string | null>(null)

  // 容器被删除 / 被替换成别的组件 / 切了布局：立刻退出，不把新内容留在整窗里
  useEffect(() => {
    const s = maximize.get()
    if (shouldExitMaximized(maximizeIdentity(s), layout, panels, page)) closeMaximizedNow()
  }, [layout, panels, page, panelId])

  // Esc：菜单/弹窗先吃，放大层只接最后一档；closing 期间不重复触发
  useEffect(() => {
    if (!panelId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      if (maximize.get().closing) return
      if (transientLayerOpen()) return
      e.preventDefault()
      e.stopPropagation()
      requestCloseMaximized()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [panelId])

  // 入场/出场：只动这一个 .panel 的 transform，DOM 与图表实例不动
  useEffect(() => {
    const s = maximize.get()
    if (!s.panelId) {
      enteredFor.current = null
      entry.current?.cancel()
      entry.current = null
      return
    }
    const item = document.querySelector<HTMLElement>(
      `.react-grid-item[data-wb-item="${escapeId(s.panelId)}"]`,
    )
    const panel = item?.querySelector<HTMLElement>(':scope > .panel')
    const view = {left: 0, top: 0, width: window.innerWidth, height: window.innerHeight}
    if (!item || !panel) return

    if (!s.closing) {
      if (enteredFor.current === s.panelId) return
      enteredFor.current = s.panelId
      entry.current?.cancel()
      entry.current = null
      const start = s.from ? fitTransform(s.from, view) : null
      if (!start || reducedMotion()) return
      const anim = panel.animate(
        [
          {transform: start, transformOrigin: '0 0'},
          {transform: 'none', transformOrigin: '0 0'},
        ],
        {duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)'},
      )
      entry.current = anim
      anim.onfinish = () => { if (entry.current === anim) entry.current = null }
      return
    }

    // 出场：临时摘掉整窗类，量出格子“现在”的位置（放大期间窗口大小或布局可能已经变过），
    // 再挂回去做缩回；动画结束才清 state，这时格子已经正好在终点。
    const current = getComputedStyle(panel).transform
    entry.current?.cancel()
    entry.current = null
    item.classList.remove('wb-max-item')
    item.style.visibility = 'hidden'
    const target = item.getBoundingClientRect()
    item.classList.add('wb-max-item')
    item.style.visibility = ''
    if (target.width <= 0 || target.height <= 0) { finishCloseMaximized(); return }
    const end = fitTransform(target, view)
    if (!end || reducedMotion()) { finishCloseMaximized(); return }
    const anim = panel.animate(
      [
        {transform: current === 'none' ? 'none' : current, transformOrigin: '0 0'},
        {transform: end, transformOrigin: '0 0'},
      ],
      {duration: 140, easing: 'cubic-bezier(.4,0,.8,1)'},
    )
    anim.onfinish = () => finishCloseMaximized()
  }, [panelId, closing])

  if (!panelId) return null
  return (
    <div
      data-wb-max-backdrop=""
      aria-hidden="true"
      className="fixed inset-0 z-(--z-maximize-backdrop) bg-black/20"
      style={closing ? {opacity: 0, transition: 'opacity 140ms ease-in'} : undefined}
    />
  )
}
