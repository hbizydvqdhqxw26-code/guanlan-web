import {Fragment, useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react'
import {cn} from '../lib/cn'

// 分段切换（融合 HeroUI Tabs.Indicator + BoardUI SegmentedControl）：
//  - 外高 26px（与 ToolbarButton / SelectMenu / .ib 对齐），紧凑档 .seg-sm 外高 18px；
//  - ResizeObserver 实测激活按钮几何位置，驱动底层 .seg-thumb 流体滑移（220ms --ease-fluid）；
//  - 首帧直接落位不乱飞，后续切换平滑跟手；激活项两侧的极淡分隔线自动消隐。

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  /** 右侧附带的数字徽标（如池子家数），统一走等宽数字，切换时不晃动 */
  count?: ReactNode
  disabled?: boolean
  title?: string
}

type SegmentedProps<T extends string> = {
  options: readonly SegmentedOption<T>[]
  ariaLabel: string
  size?: 'md' | 'sm'
  className?: string
} & (
  | {role?: 'group'; value?: T | ''; defaultValue?: T | ''; onChange?: (next: T) => void; tabsId?: never}
  | {role: 'tablist'; value: T; tabsId: string; onChange: (next: T) => void; defaultValue?: never}
)

function tabIds(tabsId: string, value: string) {
  const key = encodeURIComponent(value)
  return {tab: `${tabsId}-tab-${key}`, panel: `${tabsId}-panel-${key}`}
}

/** 在工具栏外安放页签内容。只挂载选中的内容，所有按钮的 aria-controls 都有有效目标。 */
export function SegmentedPanels<T extends string>({tabsId, value, options, children, className}: {
  tabsId: string
  value: T
  options: readonly Pick<SegmentedOption<T>, 'value'>[]
  children: ReactNode
  className?: string
}) {
  const active = tabIds(tabsId, value)
  return (
    <>
      {options.filter(option => option.value !== value).map(option => {
        const ids = tabIds(tabsId, option.value)
        return <div key={option.value} id={ids.panel} role="tabpanel" aria-labelledby={ids.tab} hidden />
      })}
      <div id={active.panel} role="tabpanel" aria-labelledby={active.tab} tabIndex={0} className={className}>
        {children}
      </div>
    </>
  )
}

export function Segmented<T extends string>({
  value,
  defaultValue,
  options,
  onChange,
  ariaLabel,
  role = 'group',
  tabsId,
  size = 'md',
  className,
}: SegmentedProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [thumb, setThumb] = useState<{x: number; w: number; visible: boolean}>({x: 0, w: 0, visible: false})
  const [ready, setReady] = useState(false)
  const [focusedValue, setFocusedValue] = useState<T | null>(null)
  const enabledIndexes = options.flatMap((option, index) => option.disabled ? [] : [index])
  const firstEnabled = options[enabledIndexes[0]]?.value ?? null
  const [localValue, setLocalValue] = useState<T | '' | null>(() => defaultValue ?? firstEnabled)

  const localSelection = localValue === '' || options.some(o => !o.disabled && o.value === localValue)
    ? localValue
    : firstEnabled
  const selectedValue = value ?? localSelection
  const activeIdx = options.findIndex(o => o.value === selectedValue)
  const isTabList = role === 'tablist'
  const focusedIdx = options.findIndex(o => !o.disabled && o.value === focusedValue)
  const selectedTabStop = activeIdx >= 0 && !options[activeIdx].disabled ? activeIdx : enabledIndexes[0]
  const tabStopIdx = focusedIdx >= 0 ? focusedIdx : selectedTabStop

  useLayoutEffect(() => {
    if (value === undefined && localSelection !== localValue) setLocalValue(localSelection)
  }, [localSelection, localValue, value])

  useLayoutEffect(() => {
    if (focusedValue !== null && focusedIdx < 0) setFocusedValue(null)
  }, [focusedValue, focusedIdx])

  function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const current = enabledIndexes.indexOf(index)
    if (current < 0) return
    const last = enabledIndexes.length - 1
    let next: number
    switch (event.key) {
      case 'ArrowLeft':
        next = current === 0 ? last : current - 1
        break
      case 'ArrowRight':
        next = current === last ? 0 : current + 1
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = last
        break
      default:
        return
    }
    // Moving focus does not load another panel. Enter and Space activate the native button.
    event.preventDefault()
    btnRefs.current[enabledIndexes[next]]?.focus()
  }

  const optionsLayoutKey = options
    .map(o => `${o.value}:${typeof o.label === 'string' || typeof o.label === 'number' ? o.label : ''}:${typeof o.count === 'string' || typeof o.count === 'number' ? o.count : ''}`)
    .join('|')

  const measure = useCallback(() => {
    btnRefs.current.length = options.length
    const btn = activeIdx >= 0 ? btnRefs.current[activeIdx] : null
    if (!btn || btn.offsetWidth === 0) {
      setThumb(prev => (prev.visible ? {...prev, visible: false} : prev))
      return
    }
    const nextX = btn.offsetLeft
    const nextW = btn.offsetWidth
    setThumb(prev => (prev.x === nextX && prev.w === nextW && prev.visible ? prev : {x: nextX, w: nextW, visible: true}))
  }, [activeIdx, options.length])

  useLayoutEffect(() => {
    measure()
    const raf = requestAnimationFrame(() => {
      measure()
      setReady(true)
    })
    const root = rootRef.current
    if (!root || typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(raf)
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    for (const el of btnRefs.current) {
      if (el) ro.observe(el)
    }
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [measure, optionsLayoutKey])

  return (
    <div
      ref={rootRef}
      data-seg-fluid="true"
      className={cn('seg', size === 'sm' && 'seg-sm', className)}
      role={role}
      aria-label={ariaLabel}
      onBlur={isTabList ? event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusedValue(null)
      } : undefined}
    >
      {thumb.visible && (
        <span
          aria-hidden
          data-ready={ready ? 'true' : undefined}
          className="seg-thumb"
          style={{transform: `translate3d(${thumb.x}px, 0, 0)`, width: thumb.w}}
        />
      )}
      {options.map((opt, idx) => {
        const active = idx === activeIdx
        const hideSep = idx === 0 || active || idx - 1 === activeIdx
        const ids = tabsId ? tabIds(tabsId, opt.value) : undefined
        return (
          <Fragment key={opt.value}>
            {idx > 0 && (
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none -mx-[0.5px] h-3 w-px flex-none bg-line transition-opacity duration-150',
                  size === 'sm' && 'h-2.5',
                  hideSep ? 'opacity-0' : 'opacity-65',
                )}
              />
            )}
            <button
              ref={el => { btnRefs.current[idx] = el }}
              type="button"
              disabled={opt.disabled}
              id={ids?.tab}
              role={isTabList ? 'tab' : undefined}
              aria-controls={ids?.panel}
              aria-selected={isTabList ? active : undefined}
              aria-pressed={isTabList ? undefined : active}
              tabIndex={isTabList ? (idx === tabStopIdx ? 0 : -1) : undefined}
              title={opt.title}
              onFocus={isTabList ? () => setFocusedValue(opt.value) : undefined}
              onKeyDown={isTabList ? event => moveTabFocus(event, idx) : undefined}
              onClick={() => {
                if (value === undefined) setLocalValue(opt.value)
                onChange?.(opt.value)
              }}
              className="inline-flex items-center gap-1 text-[11.5px] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>{opt.label}</span>
              {opt.count !== undefined && (
                <b className={cn('num text-[11px] font-semibold transition-colors duration-150', active ? 'text-fg' : 'text-faint')}>
                  {opt.count}
                </b>
              )}
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}
