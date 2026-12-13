import { useMemo } from 'react'
import { useScene } from '../../core/projection'
import { useVersionedFeed } from '../../core/useVersionedFeed'
import { HistogramRangePlot } from '../../views/HistogramRangePlot'
import { RangeSlider } from '../../ui/RangeSlider'
import { bounds, displayInput, histogram } from './conditionModel'
import { distribution } from './query'
import { columns, type Rule } from './model'

type Props = { scope: Record<string, string> | null; draft: Rule; set: (v: Rule) => void }
export function Distribution({ scope, draft, set }: Props) {
  const { point, snapshot } = useScene()
  const { field, unit } = draft
  const key =
    scope && snapshot.data
      ? 'web:screen:' +
        JSON.stringify({ distribution: field, ...scope, date: point.date, until: point.until, live: !!point.asof })
      : null
  const feed = useVersionedFeed(
    key,
    point.asof,
    async () => ({ data: await distribution({ ...scope, ...point }, field) }),
    120000,
    (r) => r.asof,
  )
  const data = feed.data
  const bins = useMemo(() => (data ? histogram(data.values) : []), [data])
  if (!scope || !data || !bins.length || feed.error)
    return (
      <div className="condition-plot text-muted" role="status">
        {!scope
          ? '范围为空'
          : feed.error || (!data ? '正在读取完整范围…' : data.count + ' 只中暂无有效' + columns[field][0])}
      </div>
    )
  const { lo, hi } = bounds(draft)
  const i = lo == null ? 0 : bins.findIndex((b) => b.max >= lo)
  const j = hi == null ? bins.length : bins.reduce((last, b, k) => (b.min <= hi ? k + 1 : last), 0)
  const within = data.values.filter((x) => (lo == null || x >= lo) && (hi == null || x <= hi)).length
  function pick(a: number, b: number) {
    set({ ...draft, op: 'range', value: displayInput(a, unit), end: displayInput(b, unit) })
  }
  function slide([from, to]: number[]) {
    const nonempty = bins.slice(from, to).filter((b) => b.count)
    if (nonempty.length) pick(nonempty[0].min, nonempty[nonempty.length - 1].max)
  }
  return (
    <section className="condition-plot" aria-label={columns[field][0] + '分布'}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-muted">
        <span
          title={
            '当前范围 ' + data.count + ' 只，未应用搜索词和条件 · ' + data.at + '。极端值集中于两端，柱高代表证券数'
          }
        >
          筛选前 · 有效 {data.values.length} / {data.count}
        </span>
        <span className="text-accent" title="仅按编辑中的区间统计，点应用后与其他条件一起筛选">
          区间内 {within} 只
        </span>
      </div>
      <HistogramRangePlot
        bins={bins}
        activeMin={lo}
        activeMax={hi}
        heightClass="condition-hist"
        onPickBin={pick}
        formatValue={(v) => Number(Number(displayInput(v, unit)).toPrecision(5)) + unit}
      />
      {bins.length > 1 && (
        <RangeSlider
          min={0}
          max={bins.length}
          step={1}
          value={i >= 0 && j > i ? [i, j] : [0, bins.length]}
          onValueChange={slide}
          ariaLabel={columns[field][0] + '分布'}
        />
      )}
    </section>
  )
}
