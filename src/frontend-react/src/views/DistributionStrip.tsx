import {useState} from 'react'
import {cn} from '../lib/cn'
import {dirClass, fmtPct} from '../lib/format'

// ⑤ 竖向 11 档涨跌分布直方 + 指数 vs 中位数哑铃差（《可视化组件规划》第二节·五 + 《观澜视图预览(2)/(3)》）。
//  - 11 根竖柱按跌停 → 涨停（或调用方传入顺序）排列，钟形左偏/右偏一眼可见；
//  - 支持叠加上日收盘空心轮廓（prevCount）；
//  - 统一顶部悬停读数条（单游标驱动），不弹浏览器原生白底 title；
//  - 每根柱子支持点击下钻到对应涨幅区间的个股列表；
//  - 底部附「指数 vs 中位数」水平对照，直接暴露权重拉升或拖累。

export interface DistributionBin {
  key: string
  /** 完整名称（悬停读数用，如 "2%~5%"） */
  label: string
  /** 柱底短标签（如 "+2", "0", "-5", "涨停", "跌停"） */
  shortLabel: string
  count: number
  prevCount?: number | null
  tone: 'up' | 'flat' | 'down'
}

export interface DistributionStripProps {
  bins: readonly DistributionBin[]
  spread?:number|null
  indexPct?: number | null
  indexLabel?: string
  medianPct?: number | null
  onPickBin?: (key: string) => void
  chartH?: number
  className?: string
  emptyText?: string
}

const BAR_FILL_REST: Record<DistributionBin['tone'], string> = {
  up: 'bg-up/72',
  flat: 'bg-flat/50',
  down: 'bg-down/72',
}
const BAR_FILL_STRONG: Record<DistributionBin['tone'], string> = {
  up: 'bg-up',
  flat: 'bg-flat/75',
  down: 'bg-down',
}

export function DistributionStrip({
  bins,
  spread,
  indexPct,
  indexLabel = '上证',
  medianPct,
  onPickBin,
  chartH = 82,
  className,
  emptyText = '暂无涨跌分布数据',
}: DistributionStripProps) {
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const active = hoverKey ? bins.find(b => b.key === hoverKey) ?? null : null
  const maxVal = Math.max(
    1,
    ...bins.map(b => Math.max(b.count, b.prevCount ?? 0)),
  )

  const hasDiff = indexPct != null && Number.isFinite(indexPct) && medianPct != null && Number.isFinite(medianPct)


  return (
    <div className={cn('@container flex flex-col gap-1.5', className)} data-view="distribution-strip">
      <div className="flex items-baseline justify-between gap-2 text-[11px] leading-[15px]">
        <span className="font-medium text-muted">涨跌分布</span>
        <span className="num min-w-0 truncate text-right text-[10.5px] text-faint">
          {active ? (
            <>
              <span className="text-fg">{active.label}</span>
              {' · '}
              <b className="font-medium text-fg">{active.count.toLocaleString('en-US')}</b> 家
              {active.prevCount != null && (
                <span>（昨 {active.prevCount.toLocaleString('en-US')}）</span>
              )}
            </>
          ) : bins.length > 0 && (
            bins.some(b=>b.prevCount!=null)?'虚线为上日收盘 · 点击查名单':'点击柱子查看对应个股'
          )}
        </span>
      </div>

      {bins.length === 0 ? (
        <div
          className="flex items-center justify-center rounded-[4px] text-[11px] text-faint wb-hatch"
          style={{height: chartH}}
        >
          {emptyText}
        </div>
      ) : (
        <div className="flex items-end gap-[3px] pt-2" style={{height: chartH + 22}}>
          {bins.map(b => {
            const pct = b.count > 0 ? Math.max(4, Math.round((b.count / maxVal) * 100)) : 0
            const prevPct = b.prevCount != null && b.prevCount > 0 ? Math.max(4, Math.round((b.prevCount / maxVal) * 100)) : null
            const isLimit = b.key === 'limit_up' || b.key === 'limit_down'
            const isActive = hoverKey === b.key
            const showCount = isLimit || isActive

            const colCls = cn(
              'group flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-[4px] py-0.5 transition-colors',
              onPickBin && 'cursor-pointer hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
              isActive && 'bg-hover/70',
            )

            const topPct = Math.min(82, Math.max(pct, prevPct ?? 0))
            const inner = (
              <>
                <div className="relative flex w-full items-end justify-center" style={{height: chartH - 6}}>
                  {showCount && (
                    <span
                      className="num pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] @[440px]:text-[10.5px] leading-none font-medium text-fg"
                      style={{bottom: `calc(${topPct}% + 3px)`}}
                    >
                      {b.count}
                    </span>
                  )}
                  {prevPct != null && (
                    <span
                      className="pointer-events-none absolute inset-x-[10%] bottom-0 rounded-t-[2px] border border-dashed border-faint/70"
                      style={{height: `${prevPct}%`}}
                      aria-hidden
                    />
                  )}
                  <span
                    className={cn(
                      'w-[76%] rounded-t-[2px] transition-opacity',
                      isLimit || isActive ? BAR_FILL_STRONG[b.tone] : BAR_FILL_REST[b.tone],
                      hoverKey && !isActive && 'opacity-55',
                    )}
                    style={{height: `${pct}%`}}
                    aria-hidden
                  />
                </div>
                <span className="num w-full whitespace-nowrap text-center text-[10px] @[440px]:text-[10.5px] leading-[12px] tracking-[-0.03em] text-faint">
                  {b.shortLabel}
                </span>
              </>
            )

            if (onPickBin) {
              return (
                <button
                  key={b.key}
                  type="button"
                  className={colCls}
                  aria-label={`${b.label} ${b.count} 家`}
                  onClick={() => onPickBin(b.key)}
                  onMouseEnter={() => setHoverKey(b.key)}
                  onMouseLeave={() => setHoverKey(null)}
                  onFocus={() => setHoverKey(b.key)}
                  onBlur={() => setHoverKey(null)}
                >
                  {inner}
                </button>
              )
            }
            return (
              <div
                key={b.key}
                className={colCls}
                onMouseEnter={() => setHoverKey(b.key)}
                onMouseLeave={() => setHoverKey(null)}
              >
                {inner}
              </div>
            )
          })}
        </div>
      )}

      {hasDiff && spread != null && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-t border-inner pt-1 text-[11px] leading-[15px]">
          <span className="num flex items-center gap-2">
            <span className="text-faint">
              {indexLabel} <b className={cn('font-medium', dirClass(indexPct))}>{fmtPct(indexPct)}</b>
            </span>
            <span className="text-faint">
              中位数 <b className={cn('font-medium', dirClass(medianPct))}>{fmtPct(medianPct)}</b>
            </span>
          </span>
          <span
            className={cn(
              'num rounded-[3px] px-1.5 py-[0.5px] text-[10px] @[440px]:text-[10.5px]',
              Math.abs(spread) >= 0.8 ? 'bg-warn-bg text-warn' : 'text-faint',
            )}
          >
            {Math.abs(spread) < 0.25
              ? '指数与中位相差不足 0.25 pp'
              : spread > 0
                ? `指数高于中位 +${spread.toFixed(2)}pp`
                : `指数低于中位 ${spread.toFixed(2)}pp`}
          </span>
        </div>
      )}
    </div>
  )
}
