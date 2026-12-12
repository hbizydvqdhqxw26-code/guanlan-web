import type {ComponentPropsWithRef, HTMLAttributes, ReactNode} from 'react'
import {cn} from '../lib/cn'

// 面板内统一工具条：与容器头、表格首末列统一 14px（px-3.5）左右准线；
// 默认不画生硬底分割线（靠下方表头淡底或内嵌色块自然分区），次级动作默认无外框（quiet），消除方框堆砌。

export interface PanelToolbarProps extends HTMLAttributes<HTMLDivElement> {
  /** 仅在下方紧贴纯白画布且确需强分隔时开启 */
  divider?: boolean
}

export function PanelToolbar({divider = false, className, children, ...rest}: PanelToolbarProps) {
  return (
    <div
      {...rest}
      className={cn(
        'flex min-h-[34px] flex-none flex-wrap items-center gap-1.5 px-3.5 py-1 text-[12px]',
        divider && 'border-b border-inner',
        className,
      )}
    >
      {children}
    </div>
  )
}

export function ToolbarSep({className}: {className?: string}) {
  return <span aria-hidden className={cn('mx-0.5 h-3.5 w-px flex-none bg-line-soft', className)} />
}

export interface ToolbarButtonProps extends ComponentPropsWithRef<'button'> {
  /** 开关激活态（如「题材」归组开启）：给柔和填充色与弱强调描边，不滥用整块黑底主按钮 */
  active?: boolean
  /** 默认 quiet（HeroUI v3 幽灵工具按钮：平时无边框，悬停显底，彻底消解满排方框感） */
  variant?: 'quiet' | 'subtle' | 'outline'
  children: ReactNode
}

export function ToolbarButton({
  active = false,
  variant = 'quiet',
  className,
  children,
  type = 'button',
  ...rest
}: ToolbarButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-pressed={rest['aria-pressed'] ?? (active ? true : undefined)}
      className={cn(
        'inline-flex h-[26px] items-center gap-1 rounded-[7px] px-2 text-[11.5px] whitespace-nowrap disabled:opacity-45 motion-safe:transition-[background-color,color,scale,box-shadow] motion-safe:duration-[var(--duration-feedback)] motion-safe:ease-[var(--ease-snappy)] motion-safe:active:enabled:scale-[var(--control-press-scale)]',
        active
          ? 'bg-row-on font-medium text-accent ring-1 ring-accent/25'
          : variant === 'outline'
            ? 'border border-field-line bg-panel text-muted hover:bg-hover hover:text-fg'
            : variant === 'subtle'
              ? 'bg-seg text-muted hover:bg-hover hover:text-fg'
              : 'text-muted hover:bg-hover hover:text-fg',
        className,
      )}
    >
      {children}
    </button>
  )
}
