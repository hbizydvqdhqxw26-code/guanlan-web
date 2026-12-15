import {useLayoutEffect, useRef, useState} from 'react'
import {cn} from '../lib/cn'
import {displaySeries, isolatedPoints, fitDomain, lastKnown, linePath, SESSION_MINUTES, symmetricDomain, zeroY, type SeriesPoint} from './series'

// 上下几张共用时间轴的小图（《看板信息架构》第一、三节：不用双纵轴）。
// 典型用法：上面分时涨幅、下面主力累计——两条线的交叉没有意义，所以分开画，各有各的纵轴，
// 只有横轴（连续竞价分钟，午休压成一点）是共用的。
//
//  - 默认以 0 为中线对称（涨跌幅、资金累计、量能比的正负才是要看的）；domain='fit' 时按数据取区间（家数这类没有负数的量）；
//  - 一行可以画几条同单位的线（lines，如指数与中位数），各带图例；ref 是昨日同期虚线；
//  - 没有任何已知点的那一行写原因（斜纹 + 一句话），不画平线冒充。

export interface StackedLine {
  key: string
  label: string
  points: readonly SeriesPoint[]
  /** 线色（text-* 类，SVG 用 currentColor） */
  cls: string
}

export interface StackedRow {
  key: string
  label: string
  /** 主线；给了 lines 时可以留空数组 */
  points: readonly SeriesPoint[]
  /** 同一纵轴上的几条线（各有图例），代替 points 的单线 */
  lines?: readonly StackedLine[]
  /** 末值与刻度的文本格式（如 1.23% / 3.2亿） */
  format: (v: number) => string
  /** 没有点时的说明 */
  empty?: string
  /** 纵轴最小半幅（全是很小的数时也有个形状） */
  minHalf?: number
  /** zero = 以 0 为中线对称（默认）；fit = 按数据取区间 */
  domain?: 'zero' | 'fit'
  /** 叠一条参照线（如昨日同期），同一纵轴、虚线 */
  ref?: readonly SeriesPoint[]
  refLabel?: string
  /** 标题行右侧的补充说明 */
  aside?: string
}

const H = 64

function tone(v: number | null): string {
  if (v == null || v === 0) return 'text-muted'
  return v > 0 ? 'text-up' : 'text-down'
}

export function StackedSeries({rows, className, chartH = 52}: {rows: readonly StackedRow[]; className?: string; chartH?: number}) {
  const host = useRef<HTMLDivElement>(null)
  const [W, setWidth] = useState(480)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width))
    })
    if (host.current) observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={host} className={cn('flex flex-col', className)}>
      {rows.map(r => {
        const lines: readonly StackedLine[] = r.lines ?? [{key: 'main', label: '', points: r.points, cls: ''}]
        const values = [...lines.flatMap(l => l.points.map(p => p.y)), ...(r.ref ?? []).map(p => p.y)]
        const {lo, hi} = r.domain === 'fit' ? fitDomain(values) : symmetricDomain(values, r.minHalf ?? 1)
        const paths = lines.map(l => {
          const points = displaySeries(l.points, W)
          const range = points.map(pt => {
            if (pt.low == null || pt.high == null) return ''
            const y = (v:number) => (H*(hi-v)/(hi-lo)).toFixed(1)
            return 'M' + (pt.x*W/SESSION_MINUTES).toFixed(1) + ',' + y(pt.low) + 'V' + y(pt.high)
          }).join('')
          return {...l, range, points, d: linePath(points, W, H, lo, hi, SESSION_MINUTES)}
        })
        const ref = displaySeries(r.ref ?? [], W)
        const refD = r.ref ? linePath(ref, W, H, lo, hi, SESSION_MINUTES) : ''
        const has = refD || paths.some(p => p.d)
        const single = !r.lines
        const lastV = single ? lastKnown(r.points)?.y ?? null : null
        const zero = r.domain !== 'fit' || (lo < 0 && hi > 0)
        return (
          <div key={r.key} className="border-b border-inner py-1 last:border-b-0">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[11px] leading-[16px]">
              <span className="flex-none text-faint">{r.label}</span>
              {single ? (
                <span className={cn('num', r.domain === 'fit' ? 'text-fg' : tone(lastV))}>{lastV == null ? '—' : r.format(lastV)}</span>
              ) : (
                paths.map(p => {
                  const v = lastKnown(p.points)?.y ?? null
                  return (
                    <span key={p.key} className="flex flex-none items-center gap-1">
                      <i className={cn('block h-[2px] w-[10px] bg-current', p.cls)} aria-hidden />
                      <span className="text-faint">{p.label}</span>
                      <span className={cn('num', tone(v))}>{v == null ? '—' : r.format(v)}</span>
                    </span>
                  )
                })
              )}
              {refD && r.refLabel && (
                <span className="flex flex-none items-center gap-1 text-faint">
                  <i className="block w-[10px] border-t border-dashed border-current" aria-hidden />{r.refLabel}
                </span>
              )}
              <span className="num ml-auto min-w-0 truncate text-right text-[10px] text-faint">
                {r.aside ?? (r.domain === 'fit' ? `${r.format(lo)}–${r.format(hi)}` : `±${r.format(hi).replace(/^[+-]/, '')}`)}
              </span>
            </div>
            {has ? (
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={cn('block w-full', single && (r.domain === 'fit' ? 'text-accent' : tone(lastV)))} style={{height: chartH}} aria-hidden>
                {zero && <line x1="0" x2={W} y1={zeroY(H, lo, hi)} y2={zeroY(H, lo, hi)} className="stroke-[var(--line)]" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
                <line x1={W / 2} x2={W / 2} y1="0" y2={H} className="stroke-[var(--inner-line)]" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeDasharray="2 3" />
                {refD && <path d={refD} fill="none" className="stroke-[var(--faint)]" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
                {[...paths, {key: 'ref', points: ref, cls: 'text-faint'}].map(p =>
                  isolatedPoints(p.points, W, H, lo, hi).map((point, i) =>
                    <circle key={p.key + i} cx={point.x} cy={point.y} r={1.65} className={p.cls} fill="currentColor"/>))}
                {paths.map(p => p.range && <path key={'range'+p.key} d={p.range} className={p.cls} stroke="currentColor" opacity={0.42} vectorEffect="non-scaling-stroke" />)}
                {paths.map(p => p.d && (
                  <path key={p.key} d={p.d} fill="none" stroke="currentColor" className={p.cls} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
                ))}
              </svg>
            ) : (
              <div className="flex items-center justify-center rounded-[2px] px-2 text-center text-[11px] text-faint wb-hatch" style={{height: chartH}}>{r.empty ?? '没有数据'}</div>
            )}
          </div>
        )
      })}
      <div className="num flex justify-between text-[10px] leading-[14px] text-faint" aria-hidden>
        <span>9:30</span>
        <span>11:30/13:00</span>
        <span>15:00</span>
      </div>
    </div>
  )
}
