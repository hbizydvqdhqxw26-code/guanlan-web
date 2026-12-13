import { useState } from 'react'
import { cn } from '../lib/cn'

export interface HistogramBinItem {
  min: number
  max: number
  count: number
}

export interface HistogramRangePlotProps {
  bins: readonly HistogramBinItem[]
  activeMin?: number | null
  activeMax?: number | null
  formatValue: (v: number) => string
  onPickBin?: (min: number, max: number) => void
  className?: string
  heightClass?: string
}

/** 纯展示数值分布直方图（无原生 title 浮泡，顶部单光标读数条 + 高亮当前选中区间）。 */
export function HistogramRangePlot({
  bins,
  activeMin,
  activeMax,
  formatValue,
  onPickBin,
  className,
  heightClass = 'h-16',
}: HistogramRangePlotProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  if (!bins.length) {
    return (
      <div
        className={cn(
          'wb-hatch flex items-center justify-center rounded-ctl border border-line text-[11px] text-faint',
          heightClass,
          className,
        )}
      >
        暂无分布数据
      </div>
    )
  }

  const maxCount = Math.max(1, ...bins.map((b) => b.count))
  const hovered = hoverIdx != null ? bins[hoverIdx] : null

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <div className="flex h-4 items-center justify-between text-[10.5px] text-faint">
        {hovered ? (
          <>
            <span className="num text-fg">
              {formatValue(hovered.min)} ~ {formatValue(hovered.max)}
            </span>
            <span className="num font-medium text-accent">{hovered.count} 只</span>
          </>
        ) : (
          <>
            <span className="num">{formatValue(bins[0].min)}</span>
            <span>点柱条或拖动选区间</span>
            <span className="num">{formatValue(bins[bins.length - 1].max)}</span>
          </>
        )}
      </div>
      <div
        className={cn('flex items-end gap-[2px] rounded-ctl border border-line bg-tile/40 px-1.5 pt-1.5', heightClass)}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {bins.map((bin, idx) => {
          const pct = bin.count === 0 ? 0 : Math.max(4, Math.round((bin.count / maxCount) * 100))
          const inRange = (activeMin == null || bin.max >= activeMin) && (activeMax == null || bin.min <= activeMax)
          const isHover = hoverIdx === idx
          return (
            <button
              key={idx}
              type="button"
              disabled={!bin.count}
              onMouseEnter={() => setHoverIdx(idx)}
              onBlur={() => setHoverIdx(null)}
              onFocus={() => setHoverIdx(idx)}
              onClick={() => onPickBin?.(bin.min, bin.max)}
              className="flex h-full flex-1 items-end outline-none"
              aria-label={`${formatValue(bin.min)} 至 ${formatValue(bin.max)}，${bin.count} 只`}
            >
              <span
                className={cn(
                  'block w-full rounded-t-[2px] transition-colors',
                  isHover ? 'bg-accent' : inRange ? 'bg-accent/65' : 'bg-faint/25',
                )}
                style={{ height: `${pct}%` }}
              />
            </button>
          )
        })}
      </div>
    </div>
  )
}
