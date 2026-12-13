import {useMemo} from 'react'
import {X} from 'lucide-react'
import {cn} from '../../lib/cn'
import {dirClass, fmtPct} from '../../lib/format'
import type {Period} from '../dayk/period'
import {useKlineTemplate, type KlineTemplateBar, type RequestedAdjust} from '../klineTemplate/projection'
import {buildNormalizedCompare, type NormalizedCompareSeries} from './indicatorsConfig'
import type {InChartCompareSeries} from './SuperchartCanvas'

// 叠加对比品种条（真实数据驱动，基于可见区左侧起点做归一化 % 涨幅对比）：
// 零假数据：每只对比标的通过 useResolvedCompareSeries 拉取一次，供主图同屏叠加曲线与底部超额收益条共享。

export interface CompareTarget {
  code: string
  name: string
  color: string
}

export const COMPARE_COLORS = [
  'var(--chart-k-bear-fill)',
  'var(--chart-k-bull-fill)',
  'var(--chart-k-anomaly)',
] as const

export const QUICK_BENCHMARKS: readonly {code: string; name: string; kind: '指数'}[] = [
  {code: 'sh000001', name: '上证指数', kind: '指数'},
  {code: 'sh000300', name: '沪深300', kind: '指数'},
  {code: 'sz399006', name: '创业板指', kind: '指数'},
  {code: 'sh000688', name: '科创50', kind: '指数'},
]

function useSingleCompareFeed(
  target: CompareTarget | undefined,
  klt: Period,
  adjust: RequestedAdjust,
  replayDay: string | null,
): InChartCompareSeries | null {
  const sym = useMemo(
    () => (target ? {code: target.code, name: target.name} : null),
    [target],
  )
  const feed = useKlineTemplate(sym, klt, adjust)
  return useMemo(() => {
    if (!target) return null
    const raw = feed.data?.bars ?? []
    const hasTimeCut = Boolean(replayDay && replayDay.length > 10)
    const cut = replayDay ? (hasTimeCut ? replayDay : replayDay.slice(0, 10)) : null
    const bars = cut
      ? raw.filter(b => {
          const stamp = b.time ? `${b.day} ${b.time}` : b.day
          return hasTimeCut ? stamp <= cut : b.day.slice(0, 10) <= cut
        })
      : raw
    return {
      code: target.code,
      name: target.name + (feed.data && feed.data.adjust !== feed.data.requestedAdjust ? '（不复权）' : ''),
      colorToken: target.color,
      bars: bars.map(b => ({day: b.day, time: b.time, close: b.close})),
    }
  }, [target, feed.data, replayDay])
}

/** 拉取最多 3 只对比品种的真实行情（自动遵守回放截止日），主图曲线与底部对比条共用。 */
export function useResolvedCompareSeries(
  targets: readonly CompareTarget[],
  klt: Period,
  adjust: RequestedAdjust,
  replayDay: string | null,
): InChartCompareSeries[] {
  const f0 = useSingleCompareFeed(targets[0], klt, adjust, replayDay)
  const f1 = useSingleCompareFeed(targets[1], klt, adjust, replayDay)
  const f2 = useSingleCompareFeed(targets[2], klt, adjust, replayDay)
  return useMemo(
    () => [f0, f1, f2].filter((x): x is InChartCompareSeries => x != null),
    [f0, f1, f2],
  )
}

interface CompareStripProps {
  baseName: string
  baseCode: string
  baseBars: readonly KlineTemplateBar[]
  visibleStartPct: number
  visibleEndPct: number
  resolvedSeries: readonly InChartCompareSeries[]
  onRemove: (code: string) => void
  onClearAll: () => void
}

export function CompareStrip({
  baseName,
  baseCode,
  baseBars,
  visibleStartPct,
  visibleEndPct,
  resolvedSeries,
  onRemove,
  onClearAll,
}: CompareStripProps) {
  const visibleSlice = useMemo(() => {
    if (baseBars.length === 0) return []
    const denom = Math.max(1, baseBars.length - 1)
    const from = Math.max(0, Math.floor((visibleStartPct / 100) * denom))
    const to = Math.min(baseBars.length - 1, Math.ceil((visibleEndPct / 100) * denom))
    return baseBars.slice(from, to + 1)
  }, [baseBars, visibleStartPct, visibleEndPct])

  const baseDays = useMemo(
    () => visibleSlice.map(b => (b.time ? `${b.day} ${b.time}` : b.day)),
    [visibleSlice],
  )

  const baseSeries = useMemo(
    () => buildNormalizedCompare(baseDays, visibleSlice, {
      code: baseCode,
      name: baseName,
      color: 'var(--accent)',
    }),
    [baseDays, visibleSlice, baseCode, baseName],
  )

  const activeCompared = useMemo<NormalizedCompareSeries[]>(
    () =>
      resolvedSeries.map(s =>
        buildNormalizedCompare(baseDays, s.bars, {
          code: s.code,
          name: s.name,
          color: s.colorToken,
        }),
      ),
    [resolvedSeries, baseDays],
  )

  const allSeries = useMemo(() => [baseSeries, ...activeCompared], [baseSeries, activeCompared])

  const {minPct, maxPct, zeroY, dayIndex} = useMemo(() => {
    let lo = 0
    let hi = 0
    for (const s of allSeries) {
      for (const pt of s.points) {
        if (pt.pct < lo) lo = pt.pct
        if (pt.pct > hi) hi = pt.pct
      }
    }
    const pad = Math.max(1, (hi - lo) * 0.14)
    const minP = lo - pad
    const maxP = hi + pad
    const map = new Map<string, number>()
    baseDays.forEach((d, idx) => map.set(d.length > 10 ? d : d.slice(0, 10), idx))
    const zY = ((maxP - 0) / Math.max(0.0001, maxP - minP)) * 100
    return {minPct: minP, maxPct: maxP, zeroY: zY, dayIndex: map}
  }, [allSeries, baseDays])

  if (resolvedSeries.length === 0) return null

  const denomX = Math.max(1, baseDays.length - 1)
  const spanY = Math.max(0.0001, maxPct - minPct)

  const toPath = (s: NormalizedCompareSeries) => {
    if (s.points.length < 2) return ''
    return s.points
      .map((pt, i) => {
        const idx = dayIndex.get(pt.day) ?? i
        const x = (idx / denomX) * 1000
        const y = ((maxPct - pt.pct) / spanY) * 100
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }

  return (
    <section
      aria-label="叠加品种归一化收益对比"
      className="flex h-[84px] flex-none flex-col border-t border-line bg-tile/35 px-2.5 py-1.5"
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10.5px] font-medium text-faint">区间归一化对比 (%) · 已叠加主图</span>
          <span className="inline-flex items-center gap-1 font-medium text-fg">
            <span className="size-2 rounded-full bg-accent" aria-hidden />
            <span>{baseName}</span>
            <span className={cn('num', dirClass(baseSeries.latestPct))}>{fmtPct(baseSeries.latestPct)}</span>
          </span>
          {activeCompared.map(s => {
            const excess =
              baseSeries.latestPct != null && s.latestPct != null
                ? baseSeries.latestPct - s.latestPct
                : null
            return (
              <span
                key={s.code}
                className="inline-flex items-center gap-1 rounded-[5px] border border-line-soft bg-panel px-1.5 py-px text-fg"
              >
                <span className="size-2 rounded-full" style={{backgroundColor: s.color}} aria-hidden />
                <span>{s.name}</span>
                <span className={cn('num', dirClass(s.latestPct))}>{fmtPct(s.latestPct)}</span>
                {excess != null && (
                  <span className="num text-[10px] text-faint">
                    (超额 {excess >= 0 ? '+' : ''}{excess.toFixed(1)}%)
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRemove(s.code)}
                  aria-label={`移除对比 ${s.name}`}
                  className="ml-0.5 text-faint hover:text-fg"
                >
                  <X size={10} />
                </button>
              </span>
            )
          })}
        </div>
        <button
          type="button"
          onClick={onClearAll}
          className="text-[10.5px] text-faint hover:text-fg"
        >
          关闭对比
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        <svg
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
          role="img"
          aria-label="归一化收益对比折线图"
        >
          <line
            x1="0"
            x2="1000"
            y1={zeroY}
            y2={zeroY}
            stroke="var(--line)"
            strokeDasharray="4 4"
            strokeWidth="1"
          />
          {allSeries.map((s, idx) => {
            const d = toPath(s)
            if (!d) return null
            return (
              <path
                key={s.code}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={idx === 0 ? 1.8 : 1.4}
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
        </svg>
        <div className="num pointer-events-none absolute right-0 top-0 text-[10px] text-faint">
          {maxPct >= 0 ? `+${maxPct.toFixed(1)}%` : `${maxPct.toFixed(1)}%`}
        </div>
        <div className="num pointer-events-none absolute bottom-0 right-0 text-[10px] text-faint">
          {minPct >= 0 ? `+${minPct.toFixed(1)}%` : `${minPct.toFixed(1)}%`}
        </div>
      </div>
    </section>
  )
}
