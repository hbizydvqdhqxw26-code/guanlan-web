import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AriaAttributes,
  type ReactNode,
} from 'react'
import {cn} from '../lib/cn'
import {FloatingSurface} from './FloatingSurface'

// 渐进式信息披露原语（对标 shadcn AI Elements InlineCitation / HoverCard + HeroUI Popover）：
//  - InlineCitation：文案作为悬浮提示；附链接或按钮时用 interactive 作为可进入的非模态浮层；
//  - PopoverPanel：把低频二级开关与次级动作收进按需弹出的浮层，保持主工具条与面板表面清爽。

export interface CitationFact {
  label: string
  value: ReactNode
}

export type CitationTone = 'muted' | 'warn' | 'accent' | 'up' | 'down' | 'subtle'

export function InlineCitation({
  label,
  heading,
  badge,
  facts,
  children,
  interactive = false,
  align = 'end',
  width = 268,
  tone = 'muted',
  size = 'sm',
  className,
}: {
  /** 胶囊表面文案（如「东财 · 15:00」「5板」「榜」） */
  label: ReactNode
  heading?: ReactNode
  badge?: ReactNode
  facts?: readonly CitationFact[]
  children?: ReactNode
  /** 有链接或按钮时显式开启。点击、Enter 或 Space 展开，Esc 关闭并回到触发按钮。 */
  interactive?: boolean
  align?: 'start' | 'end'
  width?: number
  tone?: CitationTone
  /** sm 用于工具栏/页脚（20px 圆角胶囊）；xs 用于表格行与小图卡内联微标（17px 紧凑标签） */
  size?: 'sm' | 'xs'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cardId = useId()
  const triggerId = `${cardId}-trigger`

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleOpen = () => {
    clearTimer()
    timerRef.current = setTimeout(() => setOpen(true), 110)
  }

  const scheduleClose = () => {
    clearTimer()
    timerRef.current = setTimeout(() => setOpen(false), 140)
  }

  useEffect(() => clearTimer, [clearTimer])

  const closeImmediate = useCallback(() => {
    clearTimer()
    setOpen(false)
  }, [clearTimer])

  useLayoutEffect(() => {
    if (interactive && open) cardRef.current?.focus({preventScroll: true})
  }, [interactive, open])

  const toneCls =
    tone === 'warn'
      ? 'bg-warn-bg text-warn hover:brightness-95'
      : tone === 'accent'
        ? 'bg-link-bg text-link hover:brightness-95'
        : tone === 'up'
          ? 'bg-up-bg text-up hover:brightness-95'
          : tone === 'down'
            ? 'bg-down-bg text-down hover:brightness-95'
            : tone === 'subtle'
              ? 'bg-seg text-muted hover:bg-hover hover:text-fg'
              : 'text-faint hover:bg-hover hover:text-fg'

  return (
    <>
      <button
        ref={triggerRef}
        id={interactive ? triggerId : undefined}
        type="button"
        aria-expanded={interactive ? open : undefined}
        aria-haspopup={interactive ? 'dialog' : undefined}
        aria-controls={interactive && open ? cardId : undefined}
        aria-describedby={!interactive && open ? cardId : undefined}
        onPointerEnter={interactive ? undefined : scheduleOpen}
        onPointerLeave={interactive ? undefined : scheduleClose}
        onFocus={interactive ? undefined : scheduleOpen}
        onBlur={interactive ? undefined : scheduleClose}
        onClick={e => {
          e.stopPropagation()
          clearTimer()
          setOpen(v => !v)
        }}
        className={cn(
          'num inline-flex flex-none items-center whitespace-nowrap transition-colors duration-150',
          size === 'xs'
            ? 'h-[19px] gap-1 rounded-[5px] px-1.5 text-[10.5px] font-medium leading-none'
            : 'h-[20px] gap-1 rounded-full px-2 text-[11px] leading-none',
          toneCls,
          open && tone === 'muted' && 'bg-hover text-fg',
          className,
        )}
      >
        {label}
      </button>
      <FloatingSurface
        open={open}
        onClose={closeImmediate}
        anchorRef={triggerRef}
        surfaceRef={cardRef}
        placement={align === 'end' ? 'bottom-end' : 'bottom-start'}
        offsetPx={4}
        restoreFocus={interactive}
        returnFocusRef={triggerRef}
        id={cardId}
        role={interactive ? 'dialog' : 'tooltip'}
        ariaLabelledBy={interactive ? triggerId : undefined}
        tabIndex={interactive ? -1 : undefined}
        onPointerEnter={interactive ? undefined : clearTimer}
        onPointerLeave={interactive ? undefined : scheduleClose}
        onBlur={interactive ? event => {
          if (event.relatedTarget !== triggerRef.current && !event.currentTarget.contains(event.relatedTarget)) closeImmediate()
        } : undefined}
        onClick={e => e.stopPropagation()}
        style={{width}}
        className="anim-menu overflow-y-auto rounded-[11px] border border-line bg-float p-3 text-left text-[11.5px] leading-relaxed text-fg shadow-float"
      >
        {(heading || badge) && (
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-row-line pb-1.5">
            {heading && <span className="font-semibold text-fg">{heading}</span>}
            {badge && (
              <span className="num rounded-full bg-seg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                {badge}
              </span>
            )}
          </div>
        )}
        {facts && facts.length > 0 && (
          <dl className="flex flex-col gap-1">
            {facts.map(f => (
              <div key={f.label} className="flex items-baseline justify-between gap-3">
                <dt className="flex-none text-faint">{f.label}</dt>
                <dd className="num min-w-0 text-right text-fg break-words">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {children && <div className={cn(facts?.length && 'mt-2 border-t border-row-line pt-2', 'text-muted')}>{children}</div>}
      </FloatingSurface>
    </>
  )
}

export function PopoverPanel({
  trigger,
  ariaLabel,
  align = 'end',
  width = 240,
  children,
}: {
  trigger: (props: {open: boolean; toggle: () => void; ref: React.RefObject<HTMLButtonElement | null>}) => ReactNode
  ariaLabel: string
  align?: 'start' | 'end'
  width?: number
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const boxId = useId()

  const close = useCallback(() => setOpen(false), [])

  useLayoutEffect(() => {
    if (open) boxRef.current?.focus({preventScroll: true})
  }, [open])

  const closeFromAction = () => {
    if (boxRef.current?.contains(document.activeElement)) triggerRef.current?.focus({preventScroll: true})
    close()
  }
  const button = trigger({open, toggle: () => setOpen(v => !v), ref: triggerRef})

  return (
    <>
      {isValidElement<AriaAttributes>(button) ? cloneElement(button, {
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-controls': open ? boxId : undefined,
      }) : button}
      <FloatingSurface
        open={open}
        onClose={close}
        anchorRef={triggerRef}
        surfaceRef={boxRef}
        placement={align === 'end' ? 'bottom-end' : 'bottom-start'}
        offsetPx={4}
        returnFocusRef={triggerRef}
        id={boxId}
        role="dialog"
        ariaLabel={ariaLabel}
        tabIndex={-1}
        onBlur={event => {
          if (event.relatedTarget !== triggerRef.current && !event.currentTarget.contains(event.relatedTarget)) close()
        }}
        style={{width}}
        className="anim-menu overflow-y-auto rounded-[11px] border border-line bg-float p-2.5 text-[12px] text-fg shadow-float"
      >
        {children(closeFromAction)}
      </FloatingSurface>
    </>
  )
}
