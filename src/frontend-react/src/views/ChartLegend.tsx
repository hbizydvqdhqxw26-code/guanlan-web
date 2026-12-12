import type {ReactNode} from 'react'
import {cn} from '../lib/cn'

// 图表与序列的统一图例行：颜色直接读 CSS 语义变量，随浅深主题与红绿对调自动同步。

export type LegendSwatch = 'solid' | 'dashed' | 'dotted' | 'dot' | 'tint' | 'hatch'

const VALUE_WIDTH = {
  number: 'w-[8ch]',
  volume: 'w-[9ch]',
  wide: 'w-[11ch]',
  status: 'w-[6em]',
} as const

export type LegendValueWidth = keyof typeof VALUE_WIDTH

export interface LegendItem {
  key: string
  label: string
  swatch: LegendSwatch
  /** CSS 颜色（如 var(--chart-price)、var(--up)）；hatch 不需要 */
  color?: string
  /** 紧跟在标签后的当前读数（等宽数字） */
  value?: string | null
  /** 固定读数占位。缺值显示「—」，长值用提示保留全文。 */
  valueWidth?: LegendValueWidth
  valueClass?: string
  /** 窄容器（<340px）下收起静态项，交互项只收起读数 */
  optional?: boolean
  /** 对应曲线的当前显隐，默认可见；仅在提供 onToggle 时使用 */
  visible?: boolean
  onToggle?: () => void
  title?: string
}

type LegendEntryProps = Omit<LegendItem, 'key' | 'swatch' | 'color'> & {
  renderSwatch: (visible: boolean) => ReactNode
  labelColor?: string
  compact?: boolean
}

function Swatch({swatch, color}: {swatch: LegendSwatch; color?: string}) {
  if (swatch === 'dot') {
    return <i aria-hidden className="inline-block size-[6px] flex-none rounded-full" style={{background: color ?? 'var(--fg)'}} />
  }
  if (swatch === 'tint') {
    return (
      <i
        aria-hidden
        className="inline-block h-[9px] w-[12px] flex-none rounded-[2px] border"
        style={{background: 'var(--up-bg)', borderColor: color ?? 'var(--up)'}}
      />
    )
  }
  if (swatch === 'hatch') {
    return <i aria-hidden className="inline-block h-[9px] w-[12px] flex-none rounded-[2px] border border-line wb-hatch" />
  }
  const borderStyle = swatch === 'dashed' ? 'dashed' : swatch === 'dotted' ? 'dotted' : 'solid'
  return (
    <i
      aria-hidden
      className="inline-block w-3 flex-none border-t-[1.5px]"
      style={{borderColor: color ?? 'var(--fg)', borderTopStyle: borderStyle}}
    />
  )
}

/** 图例项共用显隐语义和读数位置，可传入图表专用图形。 */
export function ChartLegendEntry({
  label, value, valueWidth, valueClass, optional, visible = true, onToggle, title, renderSwatch, labelColor, compact = false,
}: LegendEntryProps) {
  const interactive = !!onToggle
  const hidden = interactive && !visible
  const Element = interactive ? 'button' : 'span'
  const readout = value || (valueWidth ? '—' : undefined)
  return (
    <Element
      type={interactive ? 'button' : undefined}
      aria-label={interactive ? label : undefined}
      aria-description={interactive ? readout : undefined}
      aria-pressed={interactive ? !hidden : undefined}
      title={title ?? (interactive ? `${hidden ? '点击显示' : '点击隐藏'} ${label}` : undefined)}
      onClick={onToggle}
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap',
        compact && 'flex-none text-[10.5px] leading-tight text-fg',
        interactive && 'cursor-pointer rounded-[4px] px-1 py-px hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent motion-safe:transition-[background-color,opacity,scale] motion-safe:duration-[var(--duration-feedback)] motion-safe:ease-[var(--ease-snappy)] motion-safe:active:scale-[var(--control-press-scale)]',
        interactive && (compact ? 'focus-visible:-outline-offset-2' : '-mx-1 focus-visible:outline-offset-2'),
        hidden && (compact ? 'text-faint line-through opacity-55 hover:opacity-85' : 'line-through opacity-60 hover:opacity-90'),
        optional && !interactive && '@max-[340px]:hidden',
      )}
    >
      {renderSwatch(!hidden)}
      <span className={compact ? 'font-medium' : undefined} style={!hidden && labelColor ? {color: labelColor} : undefined}>{label}</span>
      {readout !== undefined && (
        <span
          title={valueWidth ? value || undefined : undefined}
          className={cn(
            'num',
            compact ? 'text-muted' : 'font-medium text-fg',
            valueWidth && ['flex-none truncate text-left', VALUE_WIDTH[valueWidth]],
            valueClass,
            optional && interactive && '@max-[340px]:hidden',
          )}
        >
          {readout}
        </span>
      )}
    </Element>
  )
}

/** 紧凑图例行。在外围的可用宽度容器添加 @container，以启用 optional 项的窄宽显示。 */
export function ChartLegend({items, className}: {items: readonly LegendItem[]; className?: string}) {
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted', className)}>
      {items.map(({key, swatch, color, ...item}) => (
        <ChartLegendEntry
          key={key}
          {...item}
          renderSwatch={on => <Swatch swatch={swatch} color={on ? color : 'var(--faint)'} />}
        />
      ))}
    </div>
  )
}
