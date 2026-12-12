import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type AriaRole,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import {createPortal} from 'react-dom'
import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
  size,
  type Placement,
  type ReferenceElement,
} from '@floating-ui/dom'
import {cn} from '../lib/cn'

// 全站唯一的 DOM 浮层完整生命周期宿主（严格由 .dependency-cruiser.cjs 守门：仅本文件允许直引 @floating-ui/dom）。
// 统一托管：真实元素 / 鼠标虚拟坐标锚点、autoUpdate（滚动/缩放/内容尺寸变化）、offset → flip → shift → size 碰撞避让、
// Body Portal + 语义 --z-floating 层级、Escape/外部点击退出与焦点归还。

export interface FloatingPoint {
  x: number
  y: number
}

export interface FloatingSurfaceProps {
  open: boolean
  onClose: () => void
  /** 真实触发元素 ref（与 anchorEl / anchorPoint 三选一） */
  anchorRef?: RefObject<HTMLElement | null>
  /** 真实触发元素实例 */
  anchorEl?: HTMLElement | null
  /** 虚拟鼠标坐标锚点（右键菜单 / 自由弹层） */
  anchorPoint?: FloatingPoint | null
  placement?: Placement
  offsetPx?: number
  padding?: number
  /** 为 true 时最小宽度至少匹配锚点宽；传数字时取 max(数字, 锚点宽) */
  matchAnchorMinWidth?: number | boolean
  /** 限制最大高度（同时受视口剩余高度夹紧） */
  maxHeight?: number
  dismissOnOutsideClick?: boolean
  dismissOnEscape?: boolean
  restoreFocus?: boolean
  returnFocusRef?: RefObject<HTMLElement | null>
  ignoreRefs?: readonly RefObject<HTMLElement | null>[]
  surfaceRef?: Ref<HTMLDivElement>
  id?: string
  role?: AriaRole
  ariaLabel?: string
  ariaLabelledBy?: string
  tabIndex?: number
  className?: string
  style?: CSSProperties
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  onPointerEnter?: PointerEventHandler<HTMLDivElement>
  onPointerLeave?: PointerEventHandler<HTMLDivElement>
  onBlur?: FocusEventHandler<HTMLDivElement>
  onClick?: MouseEventHandler<HTMLDivElement>
  onContextMenu?: MouseEventHandler<HTMLDivElement>
  children: ReactNode
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return
  if (typeof ref === 'function') ref(value)
  else (ref as {current: T | null}).current = value
}

/** 通用浮层退出与焦点归还钩子：Esc 关闭并把焦点还给打开前的元素，点击外部关闭。 */
export function useFloatingDismiss(
  open: boolean,
  onClose: () => void,
  refs: readonly {current: HTMLElement | null}[],
  returnFocusRef?: {current: HTMLElement | null},
  restoreFocus = true,
  opts?: {outsideClick?: boolean; escape?: boolean},
) {
  const openerRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const outsideClick = opts?.outsideClick ?? true
  const escape = opts?.escape ?? true

  useEffect(() => {
    if (!open) return
    openerRef.current = returnFocusRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    const onDown = (e: PointerEvent) => {
      if (!outsideClick) return
      const t = e.target as Node | null
      if (t && refs.some(r => r.current?.contains(t))) return
      onCloseRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (!escape || e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      const target = restoreFocus ? returnFocusRef?.current ?? openerRef.current : null
      onCloseRef.current()
      if (target) requestAnimationFrame(() => target.focus({preventScroll: true}))
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, refs, returnFocusRef, restoreFocus, outsideClick, escape])
}

function originFromPlacement(placement: Placement): {origin: string; offsetY: string} {
  const [side, align] = placement.split('-')
  const vertical = side === 'top' ? 'bottom' : side === 'bottom' ? 'top' : 'center'
  const horizontal = side === 'left' ? 'right' : side === 'right' ? 'left' : align === 'end' ? 'right' : 'left'
  const offsetY = side === 'top' ? '4px' : side === 'bottom' ? '-4px' : '0px'
  return {origin: `${vertical} ${horizontal}`, offsetY}
}

export function FloatingSurface({
  open,
  onClose,
  anchorRef,
  anchorEl,
  anchorPoint,
  placement = 'bottom-start',
  offsetPx = 6,
  padding = 8,
  matchAnchorMinWidth,
  maxHeight,
  dismissOnOutsideClick = true,
  dismissOnEscape = true,
  restoreFocus = true,
  returnFocusRef,
  ignoreRefs,
  surfaceRef,
  id,
  role,
  ariaLabel,
  ariaLabelledBy,
  tabIndex,
  className,
  style,
  onKeyDown,
  onPointerEnter,
  onPointerLeave,
  onBlur,
  onClick,
  onContextMenu,
  children,
}: FloatingSurfaceProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null)
  const [coords, setCoords] = useState<{
    x: number
    y: number
    placement: Placement
    ready: boolean
    minWidth?: number
    maxH?: number
    maxW?: number
  }>({x: 0, y: 0, placement, ready: false})

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const setMergedRef = (el: HTMLDivElement | null) => {
    boxRef.current = el
    setBoxEl(el)
    assignRef(surfaceRef, el)
  }

  const dismissRefsRef = useRef<{current: HTMLElement | null}[]>([])
  dismissRefsRef.current = [
    boxRef,
    ...(anchorRef ? [anchorRef] : []),
    ...(anchorEl ? [{current: anchorEl}] : []),
    ...(ignoreRefs ?? []),
  ]
  useFloatingDismiss(
    open,
    onClose,
    dismissRefsRef.current,
    returnFocusRef ?? anchorRef,
    restoreFocus,
    {outsideClick: dismissOnOutsideClick, escape: dismissOnEscape},
  )

  const pointX = anchorPoint?.x
  const pointY = anchorPoint?.y

  useLayoutEffect(() => {
    if (!open || !boxEl) {
      setCoords(prev => (prev.ready ? {...prev, ready: false} : prev))
      return
    }
    const realAnchor = anchorEl ?? anchorRef?.current ?? null
    let reference: ReferenceElement | null = realAnchor
    if (!reference && pointX != null && pointY != null) {
      reference = {
        getBoundingClientRect: () => DOMRect.fromRect({x: pointX, y: pointY, width: 0, height: 0}),
      }
    }
    if (!reference) return

    let disposed = false
    const update = () => {
      if (disposed) return
      if (realAnchor && realAnchor.getClientRects().length === 0) {
        onCloseRef.current()
        return
      }
      let nextMinW: number | undefined
      let nextMaxH: number | undefined
      let nextMaxW: number | undefined
      void computePosition(reference, boxEl, {
        strategy: 'fixed',
        placement,
        middleware: [
          offset(offsetPx),
          flip({padding}),
          shift({padding}),
          size({
            padding,
            apply({availableWidth, availableHeight, rects}) {
              nextMaxW = Math.max(120, Math.floor(availableWidth))
              const availH = Math.max(80, Math.floor(availableHeight))
              nextMaxH = maxHeight != null ? Math.min(maxHeight, availH) : availH
              if (typeof matchAnchorMinWidth === 'number') {
                nextMinW = Math.max(matchAnchorMinWidth, Math.ceil(rects.reference.width))
              } else if (matchAnchorMinWidth === true) {
                nextMinW = Math.ceil(rects.reference.width)
              }
            },
          }),
        ],
      }).then(result => {
        if (disposed) return
        const x = Math.round(result.x)
        const y = Math.round(result.y)
        setCoords(prev =>
          prev.ready &&
          prev.x === x &&
          prev.y === y &&
          prev.placement === result.placement &&
          prev.minWidth === nextMinW &&
          prev.maxH === nextMaxH &&
          prev.maxW === nextMaxW
            ? prev
            : {x, y, placement: result.placement, ready: true, minWidth: nextMinW, maxH: nextMaxH, maxW: nextMaxW},
        )
      })
    }

    const cleanup = autoUpdate(reference, boxEl, update)
    return () => {
      disposed = true
      cleanup()
    }
  }, [open, boxEl, anchorEl, anchorRef, pointX, pointY, placement, offsetPx, padding, matchAnchorMinWidth, maxHeight])

  if (!open || typeof document === 'undefined') return null

  const {origin, offsetY} = originFromPlacement(coords.placement)
  const mergedStyle: CSSProperties = {
    position: 'fixed',
    left: coords.x,
    top: coords.y,
    minWidth: coords.minWidth,
    maxWidth: coords.maxW != null ? `${coords.maxW}px` : `calc(100vw - ${padding * 2}px)`,
    maxHeight: coords.maxH != null ? `${coords.maxH}px` : `calc(100dvh - ${padding * 2}px)`,
    visibility: coords.ready ? 'visible' : 'hidden',
    pointerEvents: coords.ready ? undefined : 'none',
    ['--menu-origin' as string]: origin,
    ['--menu-offset-y' as string]: offsetY,
    ...style,
  }

  return createPortal(
    <div
      ref={setMergedRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      tabIndex={tabIndex}
      style={mergedStyle}
      onKeyDown={onKeyDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onBlur={onBlur}
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={cn('fixed z-(--z-floating)', className)}
    >
      {children}
    </div>,
    document.body,
  )
}
