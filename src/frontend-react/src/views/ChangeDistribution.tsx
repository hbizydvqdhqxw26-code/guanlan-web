import {useState} from 'react'
import {ChevronDown, ChevronUp} from 'lucide-react'
import {cn} from '../lib/cn'
import {dirClass, fmtPct} from '../lib/format'
import {SegmentedBar} from './Bars'
import {type DistributionStats, distributionAlert, distributionBinOf} from './distribution'

const labels = ['＜-7%', '-7~-3', '-3~0', '平盘', '0~3', '3~7', '＞7%']
const intervals = ['涨幅 < -7%', '-7% ≤ 涨幅 < -3%', '-3% ≤ 涨幅 < 0%', '涨幅 = 0%', '0% < 涨幅 ≤ 3%', '3% < 涨幅 ≤ 7%', '涨幅 > 7%']

export function ChangeDistribution({
  stats, count,onBand,
  sourceTotal,
  partial,
  limitUpCount = 0,
  selected = null,
  sectorChangePct = null,
  asOfTime,
  compact = false,
  collapsed = false,
  onToggleCollapse,
}: {
  stats?: DistributionStats; count:number;onBand:(i:number,label:string)=>void
  sourceTotal: number | null
  partial: boolean
  limitUpCount?: number
  /** 当前选中的同组证券：在分布档位与摘要行同步标出，使摘要、图和表共用同一份选中态 */
  selected?: {name: string; changePct: number | null} | null
  /** 同一交易日的板块自身涨幅，用于与成分涨幅中位数并排比对。 */
  sectorChangePct?: number | null
  asOfTime?: string
  compact?: boolean
  collapsed?: boolean
  onToggleCollapse?: () => void
}) {
  const [hoverBin, setHoverBin] = useState<number | null>(null)
  const d = stats
  if (!d) return null
  const max = Math.max(1, ...d.bins)
  const followUp = d.bins[5] + d.bins[6]
  const baseAlert = distributionAlert(d, limitUpCount)
  const indexDivergence =
    sectorChangePct != null && d.median != null && sectorChangePct >= 1.2 && d.median < 0
      ? '板块上涨 · 成分中位数下跌'
      : null
  const alert = baseAlert ?? indexDivergence
  const selectedBin = selected ? distributionBinOf(selected.changePct) : null

  const hoveredCount = hoverBin != null ? d.bins[hoverBin] ?? 0 : 0
  const hoveredShare = hoverBin != null && d.known > 0 ? Math.round((hoveredCount / d.known) * 100) : null

  if (collapsed && onToggleCollapse) {
    return (
      <section
        className="mx-3 my-1.5 flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-tile px-3 py-1.5 text-[11px]"
        aria-label="成分股涨跌分布（已折叠）"
        data-member-distribution
        data-collapsed="true"
      >
        <div className="num flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-muted">
          <span>
            中位 <b className={cn('font-semibold', dirClass(d.median))}>{fmtPct(d.median)}</b>
          </span>
          {d.known > 0 && (
            <>
              <span className="font-medium text-up">涨 {d.up}</span>
              {d.share != null && <span>上涨占比 {d.share.toFixed(2)}%</span>}
              <span className="text-faint">平 {d.flat}</span>
              <span className="font-medium text-down">跌 {d.down}</span>
              <span>＞3% <b className="font-medium text-fg">{followUp}</b></span>
              {limitUpCount > 0 && <span className="text-up">涨停 <b>{limitUpCount}</b></span>}
            </>
          )}
          {alert && <span className="font-medium text-warn">· {alert}</span>}
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={false}
          className="inline-flex flex-none cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-fg"
        >
          <span>展开分布</span>
          <ChevronDown size={12} />
        </button>
      </section>
    )
  }

  return (
    <section
      className="mx-3 my-2 shrink-0 rounded-lg bg-tile px-3 py-2"
      aria-label="成分股涨跌分布"
      data-member-distribution
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] text-muted">
          {sectorChangePct != null && <span className="whitespace-nowrap">
            板块涨幅 <b className={cn('num ml-0.5 text-[17px] leading-none font-semibold', dirClass(sectorChangePct))}>{fmtPct(sectorChangePct)}</b>
          </span>}
          <span className="whitespace-nowrap">
            成分中位 <b className={cn('num ml-0.5 text-[17px] leading-none font-semibold', dirClass(d.median))}>{fmtPct(d.median)}</b>
          </span>
          {asOfTime && <time dateTime={asOfTime} className="num whitespace-nowrap">{asOfTime}</time>}
        </div>
        <div className="flex items-center gap-2">
          {alert && <span className="text-[11px] font-medium text-warn">{alert}</span>}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={true}
              title="折叠成分股涨跌分布，腾出更多列表空间"
              className="inline-flex flex-none cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-faint transition-colors hover:bg-hover hover:text-fg"
            >
              <span>收起</span>
              <ChevronUp size={12} />
            </button>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[11px]">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          {d.known > 0 ? (
            <span className="num flex flex-wrap items-baseline gap-x-2 text-[11.5px]">
              <span className="font-medium text-up">涨 {d.up}</span>
              {d.share != null && <span>上涨占比 {d.share.toFixed(2)}%</span>}
              <span className="text-faint">平 {d.flat}</span>
              <span className="font-medium text-down">跌 {d.down}</span>
              <span className="text-muted">
                ＞3% <b className="font-medium text-fg">{followUp}</b>
              </span>
              {limitUpCount > 0 && (
                <span className="text-up">
                  涨停 <b className="font-semibold">{limitUpCount}</b>
                </span>
              )}
              {partial && <span className="text-[11px] text-warn">已取部分</span>}
            </span>
          ) : (
            <span className="font-medium text-fg">成分分布{partial ? '（已取部分）' : ''}</span>
          )}
        </div>
        <span className="num text-muted">
          有效 {d.known} / 已取 {count} · 源共 {sourceTotal ?? '—'} 只
          {d.missing > 0 ? ` · ${d.missing} 只涨幅缺失` : ''}
        </span>
      </div>

      {d.known ? (
        <>
          <SegmentedBar
            className="mt-2 h-[4px] rounded-full"
            total={d.known}
            parts={[
              {key: 'down', value: d.down, className: 'bg-down', title: `下跌 ${d.down} 只`},
              {key: 'flat', value: d.flat, className: 'bg-flat/55', title: `平盘 ${d.flat} 只`},
              {key: 'up', value: d.up, className: 'bg-up', title: `上涨 ${d.up} 只`},
            ]}
          />
          {!compact && <div
            className="mt-2 grid grid-cols-7 gap-0.5"
            role="list"
            aria-label="涨幅区间，单位百分比"
            onPointerLeave={() => setHoverBin(null)}
          >
            {d.bins.map((n, i) => {
              const active = selectedBin === i
              const hovered = hoverBin === i
              const dimmed = hoverBin != null && !hovered && !active
              const barTone = i < 3 ? 'bg-down' : i > 3 ? 'bg-up' : 'bg-flat'
              const hPct = n / max * 100
              return (
                <div
                  key={i}
                  role="button" tabIndex={0} style={{cursor:'pointer'}} onClick={()=>onBand(i,intervals[i])} onKeyDown={e=>{if(e.key==='Enter')onBand(i,intervals[i])}}
                  aria-label={`${intervals[i]}：${n} 只`}
                  data-bin-selected={active ? 'true' : undefined}
                  onPointerEnter={() => setHoverBin(i)}
                  title={`${intervals[i]}：${n} 只${active && selected ? `（当前选中：${selected.name} ${fmtPct(selected.changePct)}）` : ''}`}
                  className={cn(
                    'num min-w-0 rounded-[6px] py-1 text-center text-[11px] transition-colors duration-150',
                    active
                      ? 'bg-row-on ring-1 ring-accent/60'
                      : hovered
                        ? 'bg-panel'
                        : 'bg-transparent',
                  )}
                >
                  <div className={cn('leading-tight', n > 0 ? 'font-medium text-fg' : 'text-faint')}>{n}</div>
                  <div className="relative mx-auto my-1 h-6 w-full max-w-[30px] border-b border-line">
                    {n > 0 && (
                      <i
                        className={cn(
                          'absolute inset-x-1 bottom-0 block rounded-t-[2px] transition-[height,opacity] duration-150',
                          barTone,
                          dimmed && 'opacity-45',
                        )}
                        style={{height: `${hPct}%`}}
                      />
                    )}
                  </div>
                  <span className={cn('block truncate text-[10.5px] leading-tight', active ? 'font-medium text-accent' : 'text-faint')}>
                    {labels[i]}
                  </span>
                </div>
              )
            })}
          </div>}
        </>
      ) : (
        <div className="mt-2 rounded-[8px] bg-panel/70 px-3 py-2 text-[11.5px] text-muted">
          已取行的涨跌幅均缺失（未知），不按平盘 0% 统计。
        </div>
      )}

      {!compact && <div className="mt-2 flex min-h-[16px] flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] text-faint">
        {hoverBin != null && (
          <span className="num text-muted">
            <b className="font-medium text-fg">{intervals[hoverBin]}</b>：{hoveredCount} 只
            {hoveredShare != null ? `（占有效样本 ${hoveredShare}%）` : ''}
          </span>
        )}
        {selected && (
          <span className="num truncate text-muted">
            选中 <b className="font-medium text-fg">{selected.name}</b>{' '}
            <span className={cn('font-medium', dirClass(selected.changePct))}>{fmtPct(selected.changePct)}</span>
          </span>
        )}
      </div>}
    </section>
  )
}
