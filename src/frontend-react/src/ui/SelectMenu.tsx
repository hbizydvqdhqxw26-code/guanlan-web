import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import {Check, ChevronDown} from 'lucide-react'
import {cn} from '../lib/cn'
import {FloatingSurface, useFloatingDismiss} from './FloatingSurface'
import {nextMenuIndex, type MenuKey} from './menuModel'

export {useFloatingDismiss}

// 紧凑选择菜单（外高 26px）：替代面板工具条里的原生 <select>，浅深主题一致；
//  - 默认采用无硬边框的柔和表面（subtle / quiet），与分段轨道自然融为一体；
//  - 浮层统一由 FloatingSurface 托管定位、避让与焦点归还（.anim-menu）；
//  - 支持 ↑/↓/Home/End 导航、Enter/Space 确认、Esc 关闭并把焦点精准还给触发按钮。

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  hint?: string
  /** 不可选（如未安装的外部智能体）：置灰并显示原因，点击与键盘确认均忽略 */
  disabled?: boolean
  /** 右侧弱徽标（如代码、快捷键或计数） */
  badge?: ReactNode
}

export function SelectMenu<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  prefix,
  placeholder = '选择',
  title,
  variant = 'subtle',
  leadingDot,
  className,
  menuMinWidth = 160,
}: {
  value: T
  options: readonly SelectOption<T>[]
  onChange: (next: T) => void
  ariaLabel: string
  /** 触发按钮上的前缀文案（如排序回退写「按」→ 显示「按涨幅」） */
  prefix?: string
  placeholder?: string
  title?: string
  variant?: 'subtle' | 'quiet' | 'outline'
  /** 左侧语义色圆点（如状态样例指示灯） */
  leadingDot?: string
  className?: string
  menuMinWidth?: number
}) {
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const listId = useId()

  const selectedIdx = options.findIndex(o => o.value === value)
  const selected = selectedIdx >= 0 ? options[selectedIdx] : null
  const close = useCallback(() => setOpen(false), [])

  useLayoutEffect(() => {
    if (!open) return
    const idx = selectedIdx >= 0 ? selectedIdx : 0
    setActiveIdx(idx)
    const raf = requestAnimationFrame(() => {
      itemRefs.current[idx]?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [open, selectedIdx])

  function commit(idx: number) {
    const opt = options[idx]
    if (!opt || opt.disabled) return
    setOpen(false)
    onChange(opt.value)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function onTriggerKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
    }
  }

  function onListKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      let next = nextMenuIndex(activeIdx, options.length, e.key as MenuKey)
      if (options.some(o => !o.disabled)) {
        const stepKey: MenuKey = e.key === 'ArrowUp' || e.key === 'End' ? 'ArrowUp' : 'ArrowDown'
        for (let tries = 0; tries < options.length && options[next]?.disabled; tries++) {
          next = nextMenuIndex(next, options.length, stepKey)
        }
      }
      setActiveIdx(next)
      itemRefs.current[next]?.focus()
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      commit(activeIdx)
      return
    }
    if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  const labelText = selected ? `${prefix ?? ''}${selected.label}` : placeholder

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        title={title ?? selected?.hint ?? labelText}
        onClick={() => setOpen(o => !o)}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          'inline-flex h-[26px] max-w-[184px] items-center justify-between gap-1.5 rounded-[7px] px-2.5 text-[11.5px] transition-[background-color,color,transform,box-shadow] duration-150 active:scale-[0.97]',
          variant === 'outline'
            ? 'border border-field-line bg-field text-fg hover:bg-hover'
            : variant === 'quiet'
              ? 'text-muted hover:bg-hover hover:text-fg'
              : 'bg-seg text-fg hover:bg-hover',
          open && 'bg-hover text-fg ring-1 ring-accent/35',
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {leadingDot && <i aria-hidden className={cn('size-1.5 flex-none rounded-full', leadingDot)} />}
          <span className="min-w-0 truncate">{labelText}</span>
        </span>
        <ChevronDown size={12} className={cn('flex-none text-faint transition-transform duration-150', open && 'rotate-180')} />
      </button>
      <FloatingSurface
        open={open}
        onClose={close}
        anchorRef={triggerRef}
        surfaceRef={listRef}
        placement="bottom-start"
        offsetPx={4}
        matchAnchorMinWidth={menuMinWidth}
        maxHeight={300}
        returnFocusRef={triggerRef}
        id={listId}
        role="listbox"
        ariaLabel={ariaLabel}
        onKeyDown={onListKeyDown}
        className="anim-menu overflow-y-auto rounded-[10px] border border-line bg-float p-1 text-[12px] shadow-float"
      >
        {options.map((opt, idx) => {
          const isSelected = opt.value === value
          const isActive = idx === activeIdx
          return (
            <button
              key={opt.value || '__empty__'}
              ref={el => { itemRefs.current[idx] = el }}
              type="button"
              role="option"
              disabled={opt.disabled}
              aria-disabled={opt.disabled || undefined}
              aria-selected={isSelected}
              title={opt.hint}
              onPointerEnter={() => { if (!opt.disabled) setActiveIdx(idx) }}
              onClick={() => commit(idx)}
              className={cn(
                'flex w-full items-center justify-between gap-3 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] outline-none transition-colors duration-100',
                opt.disabled ? 'cursor-not-allowed text-faint opacity-55' : isActive ? 'bg-hover text-fg' : 'text-fg',
                isSelected && !opt.disabled && 'bg-row-on font-medium text-fg',
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="min-w-0 truncate">{prefix ? `${prefix}${opt.label}` : opt.label}</span>
                {opt.hint && <span className="max-w-[240px] truncate text-[10.5px] font-normal text-muted">{opt.hint}</span>}
              </span>
              <span className="flex flex-none items-center gap-1.5">
                {opt.badge && <span className="num text-[10.5px] font-normal text-faint">{opt.badge}</span>}
                {isSelected && <Check size={12} className="flex-none text-accent" />}
              </span>
            </button>
          )
        })}
      </FloatingSurface>
    </>
  )
}
