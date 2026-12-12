import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {cn} from '../lib/cn'
import {hscrollThumb, scrollLeftFromDrag, type HScrollThumb} from '../lib/scroll'
import {canScrollX, consumeShiftWheel, shiftWheelDelta} from '../lib/wheel'

// 组件内容滚动区（R-WB-126）：横向滚动条默认不显示，鼠标进入组件才淡入；离开淡出。
//  - 单表最多 1 个 RO：滚动口可视宽（.wb-scroll-x clientWidth）合并在本组件的唯一 ResizeObserver 中，
//    同时经 ScrollportWidthContext 与可选回调 onWidthChange 供给表格列预算（planColumns），消灭每表 3 个 RO 嵌套。

const ScrollportWidthContext = createContext(0)

/** 在 ScrollArea 子树内直接读取滚动口实际可视宽（px）；无测量值时退回 fallback。 */
export function useScrollportWidth(fallback = 0): number {
  const w = useContext(ScrollportWidthContext)
  return w > 0 ? w : fallback
}

interface Props {
  children: ReactNode
  /** 原本挂在滚动 div 上的类（内边距、容器查询等） */
  className?: string
  /** 挂在外层定位框上的类（例如 [container-type:inline-size]） */
  rootClassName?: string
  onScroll?: () => void
  onContextMenu?: (e: MouseEvent) => void
  /** 滚动口可视宽变化回调（供位于 ScrollArea 外层的表格列规划消费，实现单表 1 RO） */
  onWidthChange?: (width: number) => void
  /**
   * 滑道左端让出的像素（WB-PANEL-HBAR-NARROW-FE）：窄容器里分组栏浮层压在滚动区左侧，
   * 滑道与滑块要画在浮层右缘之外，否则整根滑块都在浮层下面、看得见条却抓不到。
   * 只在有浮层覆盖时传；传 0 与原来完全一致。
   */
  barInsetLeft?: number
}

const MIN_THUMB = 24
const BAR_H = 10
/** 滑道两端留白（与容器的 px-1 对应），算滑道长度时要一起扣掉 */
const BAR_PAD = 4

export function ScrollArea({
  children,
  className,
  rootClassName,
  onScroll,
  onContextMenu,
  onWidthChange,
  barInsetLeft = 0,
}: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<HScrollThumb | null>(null)
  const [scrollportW, setScrollportW] = useState(0)
  const lastW = useRef(0)
  const onWidthChangeRef = useRef(onWidthChange)
  onWidthChangeRef.current = onWidthChange
  const drag = useRef<{x: number; left: number} | null>(null)

  const measure = useCallback(() => {
    const el = box.current
    if (!el) return
    const nextW = Math.max(0, Math.floor(el.clientWidth))
    if (nextW !== lastW.current) {
      lastW.current = nextW
      setScrollportW(nextW)
      onWidthChangeRef.current?.(nextW)
    }
    const track = el.clientWidth - barInsetLeft - BAR_PAD * 2
    setThumb(hscrollThumb(el.scrollWidth, el.clientWidth, el.scrollLeft, MIN_THUMB, track))
  }, [barInsetLeft])

  // 单 RO + rAF 合批的 MutationObserver：避免列表频繁刷新时同帧反复触发布局读数
  useEffect(() => {
    const el = box.current
    if (!el) return
    let raf = 0
    const scheduleMeasure = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        measure()
      })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const mo = new MutationObserver(scheduleMeasure)
    mo.observe(el, {childList: true, subtree: true, characterData: true, attributes: true})
    let dropped = false
    void document.fonts?.ready.then(() => { if (!dropped) measure() }).catch(() => {})
    return () => {
      dropped = true
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
    }
  }, [measure])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.shiftKey) return
      let node: Element | null = e.target instanceof Element ? e.target : el
      while (node) {
        if (node instanceof HTMLElement && canScrollX(node)) {
          const max = node.scrollWidth - node.clientWidth
          const units = {lineHeight: parseFloat(getComputedStyle(node).lineHeight) || 16, pageHeight: node.clientHeight}
          const r = consumeShiftWheel(node.scrollLeft, max, shiftWheelDelta(e, units))
          if (r.handled) {
            e.preventDefault()
            node.scrollLeft = r.next
            if (node === el) measure()
            return
          }
        }
        if (node === el) return
        node = node.parentElement
      }
    }
    el.addEventListener('wheel', onWheel, {passive: false})
    return () => el.removeEventListener('wheel', onWheel)
  }, [measure])

  const onDown = (e: ReactPointerEvent) => {
    const el = box.current
    if (!el || !thumb) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = {x: e.clientX, left: el.scrollLeft}
  }
  const onMove = (e: ReactPointerEvent) => {
    const el = box.current
    if (!el || !drag.current || !thumb) return
    el.scrollLeft = scrollLeftFromDrag(drag.current.left, e.clientX - drag.current.x, thumb)
  }
  const onUp = (e: ReactPointerEvent) => {
    if (!drag.current) return
    drag.current = null
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId) } catch {}
    measure()
  }

  return (
    <div data-wb-scroller className={cn('relative min-h-0 flex-1', rootClassName)}>
      <div
        ref={box}
        className={cn('wb-scroll-x absolute inset-0 overflow-auto', className)}
        onScroll={() => { measure(); onScroll?.() }}
        onContextMenu={onContextMenu}
      >
        <ScrollportWidthContext.Provider value={scrollportW}>
          {children}
        </ScrollportWidthContext.Provider>
      </div>
      {thumb && (
        <div
          data-wb-hbar
          aria-hidden
          className="absolute bottom-0 flex items-center px-1"
          style={{left: barInsetLeft, right: 0, height: BAR_H}}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <div
            className="h-full cursor-default rounded-full bg-faint/60 hover:bg-faint/90"
            style={{width: thumb.w, transform: `translateX(${thumb.left}px)`}}
          />
        </div>
      )}
    </div>
  )
}
