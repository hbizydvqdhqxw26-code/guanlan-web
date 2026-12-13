import {useId, useState} from 'react'
import {cn} from '../lib/cn'
import {areaPath, autoSparkBounds, fitDomain, lastKnown, linePath, SESSION_MINUTES, zeroY, type SeriesPoint} from './series'

// ⑫ 同组分时小图（《看板信息架构》第四节）：默认采用同花顺口径——各股按自身日内振幅自适应纵轴（保住 0% 昨收虚线），
// 0% 线上涨色、线下跌色并向 0% 基准线渐变淡出，确保 +1%~+3% 的跟风股也能看清波峰波谷，不再被高涨幅股压成水平细线。
//  - 还没取到分时：只写名字和涨幅，图位画斜纹（不是一条平线）；
//  - 涨停给弱涨底色；自己（highlight）加柔和强调描边；
//  - 悬停单张小图时，其余非选中项轻微退暗，当前走势更突出。

export interface MiniTrendItem {
  key: string
  title: string
  /** 右上角的数（通常是此刻涨幅），未知写 '—' */
  value: string
  tone: 'up' | 'down' | 'flat'
  /** 分时；null = 还没取到（画斜纹），空数组 = 取了但没有成交（同样斜纹） */
  points: readonly SeriesPoint[] | null
  absolute?: boolean
  /** 涨停：平顶染色 */
  limit?: boolean
  highlight?: boolean
  /** 角标（连板数、炸板等），可空 */
  badge?: string
  hint?: string
}

const W = 120
const H = 46

export function MiniTrendGrid({
  items,
  lo,
  hi,
  scaleMode = 'auto',
  minCellW = 138,
  onPick,
  onOpen,
  className,
}: {
  items: readonly MiniTrendItem[]
  lo: number
  hi: number
  /** auto（默认，同花顺口径）：每只股独立自适应纵轴；shared：整组共用 [lo, hi] */
  scaleMode?: 'auto' | 'shared'
  /** 一格最窄多少像素；网格按它自动折列 */
  minCellW?: number
  onPick?: (key: string) => void
  /** 双击一格（如打开个股看板）；不给就不响应双击 */
  onOpen?: (key: string) => void
  className?: string
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const activeKey = hoverKey ?? focusKey
  const hasBadges = items.some(item => !!item.badge)

  return (
    <div
      className={cn('grid gap-2', className)}
      style={{gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minCellW}px), 1fr))`}}
      onPointerLeave={() => setHoverKey(null)}
    >
      {items.map((it, idx) => {
        const bounds = it.absolute && it.points?.length ? fitDomain(it.points.map(p => p.y), 0.02)
          : scaleMode === 'auto' && it.points?.length ? autoSparkBounds(it.points) : {lo, hi}
        const z = zeroY(H, bounds.lo, bounds.hi)
        const d = it.points?.length ? linePath(it.points, W, H, bounds.lo, bounds.hi, SESSION_MINUTES) : ''
        const areaD = it.points?.length ? areaPath(it.points, W, H, bounds.lo, bounds.hi, z, SESSION_MINUTES) : ''
        const last = it.points ? lastKnown(it.points) : null
        const x1 = last ? (last.x / SESSION_MINUTES) * W : 0
        const lastVal = last ? (last.y as number) : null
        const y1 = lastVal != null ? H - ((Math.min(bounds.hi, Math.max(bounds.lo, lastVal)) - bounds.lo) / (bounds.hi - bounds.lo)) * H : z
        const color = it.limit ? 'text-up' : it.tone === 'up' ? 'text-up' : it.tone === 'down' ? 'text-down' : 'text-muted'
        const dotColor = lastVal == null || lastVal === 0 ? 'var(--muted)' : lastVal > 0 ? 'var(--up)' : 'var(--down)'
        const active = activeKey === it.key
        const dimmed = activeKey != null && !active && !it.highlight
        const idBase = `${uid}-${idx}`
        const upClip = `${idBase}-uc`
        const dnClip = `${idBase}-dc`
        const upGrad = `${idBase}-ug`
        const dnGrad = `${idBase}-dg`

        return (
          <button
            key={it.key}
            type="button"
            aria-pressed={it.highlight || undefined}
            onPointerEnter={() => setHoverKey(it.key)}
            onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setFocusKey(it.key) }}
            onBlur={() => setFocusKey(null)}
            onClick={onPick ? () => onPick(it.key) : undefined}
            onDoubleClick={onOpen ? () => onOpen(it.key) : undefined}
            title={it.hint ?? it.title}
            className={cn(
              'flex min-w-0 flex-col gap-0.5 rounded-[7px] border px-2.5 py-1.5 text-left transition-colors duration-150',
              it.highlight
                ? 'border-accent/70 bg-row-on shadow-[inset_0_0_0_1px_var(--accent)]'
                : active
                  ? 'border-field-line bg-hover/70'
                  : 'border-inner bg-panel',
              it.limit && !it.highlight && 'bg-[var(--up-bg)]',
            )}
          >
            <span className="flex w-full items-baseline gap-1 text-[12px] leading-[17px]">
              <span className="min-w-0 flex-1 truncate font-medium text-fg">{it.title}</span>
              <span className={cn('num flex-none font-semibold', color)}>{it.value}</span>
            </span>
            {d && it.absolute ? (
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[44px] w-full overflow-visible" aria-label="价格分时">
                <path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.45" vectorEffect="non-scaling-stroke" />
                {last && <circle cx={x1} cy={y1} r="1.8" fill="var(--accent)" />}
              </svg>
            ) : d ? (
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[44px] w-full overflow-visible" aria-hidden>
                <defs>
                  <clipPath id={upClip}>
                    <rect x="0" y="0" width={W} height={Math.max(0, z)} />
                  </clipPath>
                  <clipPath id={dnClip}>
                    <rect x="0" y={Math.max(0, z)} width={W} height={Math.max(0, H - z)} />
                  </clipPath>
                  <linearGradient id={upGrad} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--up)" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="var(--up)" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id={dnGrad} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--down)" stopOpacity="0.02" />
                    <stop offset="100%" stopColor="var(--down)" stopOpacity="0.28" />
                  </linearGradient>
                </defs>
                <line
                  x1="0"
                  x2={W}
                  y1={z}
                  y2={z}
                  className="stroke-[var(--line)]"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray="2.5 2.5"
                />
                <g className={cn('transition-opacity duration-150', dimmed && 'opacity-45')}>
                  <g clipPath={`url(#${upClip})`}>
                    {areaD && <path d={areaD} fill={`url(#${upGrad})`} />}
                    <path d={d} fill="none" stroke="var(--up)" strokeWidth="1.45" vectorEffect="non-scaling-stroke" />
                  </g>
                  <g clipPath={`url(#${dnClip})`}>
                    {areaD && <path d={areaD} fill={`url(#${dnGrad})`} />}
                    <path d={d} fill="none" stroke="var(--down)" strokeWidth="1.45" vectorEffect="non-scaling-stroke" />
                  </g>
                  {last && (
                    <circle cx={x1} cy={y1} r="1.8" fill={dotColor} />
                  )}
                </g>
              </svg>
            ) : (
              <span className="block h-[44px] w-full rounded-[4px] wb-hatch" title="分时未取到" />
            )}
            {hasBadges && (
              <span className="num block min-h-[15px] text-[11px] leading-[15px] text-muted">{it.badge}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
