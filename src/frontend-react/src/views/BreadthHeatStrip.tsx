import {useState} from 'react'
import {cn} from '../lib/cn'

// 近十日一行分位/强弱热力块（《观澜视图预览(3)》Page 2）。
// 替代原先重复插行「TickFlow 日线重建 / TickFlow 历史日线」的 10 行旧列表：
//  - 最多 10 格一字排开，一眼看清哪天冰点、哪天普涨；
//  - 悬停任一格在标题栏右侧更新单行明细（日期 · 涨/平/跌 · 样本 · 来源），绝不弹浏览器白底 title。

export interface BreadthHeatDay {
  date: string
  /** 显示在格子里的短日期（MM-DD 或「今日」） */
  label: string
  up: number | null
  flat: number | null
  down: number | null
  sample: number | null
  share?:number|null
  live?: boolean
  partial?: boolean
  sourceLabel?: string
}

export interface BreadthHeatStripProps {
  days: readonly BreadthHeatDay[]
  className?: string
  emptyText?: string
}

function cellTone(share: number | null) {
  if (share == null) {
    return {bg: 'bg-tile wb-hatch', fg: 'text-faint', bar: 'bg-faint/35', barPct: 0}
  }
  const pct = Math.round(share)
  // 明显强势 (>=58%) 与明显弱势 (<=42%) 用实定语义淡底（不套半透明 color-mix，防切主题重绘发灰），其余保持安静中性底
  if (pct >= 58) {
    return {bg: 'bg-up-bg', fg: 'text-up', bar: 'bg-up/75', barPct: pct}
  }
  if (pct <= 42) {
    return {bg: 'bg-down-bg', fg: 'text-down', bar: 'bg-down/75', barPct: pct}
  }
  if (pct > 50) {
    return {bg: 'bg-tile', fg: 'text-fg', bar: 'bg-up/55', barPct: pct}
  }
  if (pct < 50) {
    return {bg: 'bg-tile', fg: 'text-fg', bar: 'bg-down/55', barPct: pct}
  }
  return {bg: 'bg-tile', fg: 'text-muted', bar: 'bg-faint/45', barPct: pct}
}

export function BreadthHeatStrip({
  days,
  className,
  emptyText = '暂无近十日广度记录',
}: BreadthHeatStripProps) {
  const [hoverDate, setHoverDate] = useState<string | null>(null)
  const active = hoverDate ? days.find(d => d.date === hoverDate) ?? null : null

  return (
    <div className={cn('@container flex flex-col gap-1', className)} data-view="breadth-heat-strip">
      <div className="flex items-baseline justify-between gap-2 text-[11px] leading-[15px]">
        <span className="flex-none font-medium text-muted">近 {days.length} 日强弱</span>
        <span className="num min-w-0 truncate text-right text-[10.5px] text-faint">
          {active ? (
            <>
              <span className="text-fg">{active.label}</span>
              {' · 涨 '}
              <b className="font-medium text-up">{active.up?.toLocaleString('en-US') ?? '—'}</b>
              {' / 平 '}
              <span>{active.flat ?? '—'}</span>
              {' / 跌 '}
              <b className="font-medium text-down">{active.down?.toLocaleString('en-US') ?? '—'}</b>
              {active.sourceLabel ? ` · ${active.sourceLabel}` : ''}
            </>
          ) : (
            '上涨占比（悬停看各日明细）'
          )}
        </span>
      </div>

      {days.length === 0 ? (
        <div className="flex h-[38px] items-center justify-center rounded-[4px] text-[11px] text-faint wb-hatch">
          {emptyText}
        </div>
      ) : (
        <div
          className={cn(
            'grid gap-1.5',
            days.length > 5 && 'grid-cols-5 @[380px]:grid-cols-10',
          )}
          style={days.length <= 5 ? {gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`} : undefined}
        >
          {days.map(d => {
            const share = d.share ?? null
            const pctText = share == null ? '—' : `${Math.round(share)}%`
            const isHover = hoverDate === d.date
            const tone = cellTone(share)
            return (
              <button
                key={d.date}
                type="button"
                onMouseEnter={() => setHoverDate(d.date)}
                onMouseLeave={() => setHoverDate(null)}
                onFocus={() => setHoverDate(d.date)}
                onBlur={() => setHoverDate(null)}
                aria-label={`${d.label} 上涨占比 ${pctText}，涨 ${d.up ?? '—'} 平 ${d.flat ?? '—'} 跌 ${d.down ?? '—'}`}
                className={cn(
                  'relative flex min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-[6px] border px-1 pb-1.5 pt-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                  tone.bg,
                  d.live ? 'border-sel-line' : 'border-line',
                  isHover && 'border-muted/70',
                )}
              >
                <span className={cn('num w-full truncate text-center text-[11px] font-semibold leading-[14px]', tone.fg)}>
                  {pctText}
                </span>
                <span className={cn('num w-full truncate text-center text-[10px] leading-[12px]', d.live ? 'font-medium text-fg' : 'text-faint')}>
                  {d.label}
                </span>
                {share != null && (
                  <span aria-hidden className="absolute inset-x-1 bottom-0.5 block h-[2px] overflow-hidden rounded-full bg-row-line/70">
                    <i className={cn('block h-full rounded-full', tone.bar)} style={{width: `${tone.barPct}%`}} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
