import {cn} from '../lib/cn'
import {divergingSpan, meterPct, segmentShares, type Num} from './scale'

// 画法原语：计量条、双极条、分段条（《可视化组件规划》第八节）。
// 只管「怎么画」：长度与份额来自 ./scale.ts，颜色由调用方用 class 给（涨跌色、热度色都是语义，不在这里猜）。
// 未知值画斜纹轨道（.wb-hatch），悬停说明「无数据」；真实的零只画轨道。
// 尺寸（高度、圆角、宽度）全由调用方的 className 决定，这里不写死，面板的缩容规则照旧生效。

/** 无数据：斜纹轨道，与真实的零区分开。 */
function Unknown({className, title}: {className?: string; title?: string}) {
  return <span className={cn('block wb-hatch', className)} title={title ?? '无数据'} />
}

/** 计量条：单向，0 到标尺。 */
export function MeterBar({
  value,
  max,
  minVisible = 0,
  trackClass = 'bg-line',
  fillClass,
  className,
  title,
}: {
  value: Num
  max: Num
  /** 有量但很小时至少画多少（百分数），零与未知不受影响 */
  minVisible?: number
  trackClass?: string
  fillClass: string
  className?: string
  title?: string
}) {
  const pct = meterPct(value, max, minVisible)
  if (pct == null) return <Unknown className={className} title={title} />
  return (
    <span className={cn('block overflow-hidden', trackClass, className)} title={title}>
      <i className={cn('block h-full', fillClass)} style={{width: `${pct}%`}} />
    </span>
  )
}

/** 双极条：中线为零，正值向右、负值向左。 */
export function DivergingBar({
  value,
  maxAbs,
  minVisible = 0,
  trackClass = 'bg-line',
  posClass,
  negClass,
  axisClass = 'bg-faint',
  className,
  title,
}: {
  value: Num
  maxAbs: Num
  minVisible?: number
  trackClass?: string
  posClass: string
  negClass: string
  axisClass?: string
  className?: string
  title?: string
}) {
  const span = divergingSpan(value, maxAbs, minVisible)
  if (span == null) return <Unknown className={className} title={title} />
  return (
    <span className={cn('relative block overflow-hidden', trackClass, className)} title={title}>
      <i
        className={cn('absolute inset-y-0 block', span.sign < 0 ? negClass : posClass)}
        style={{left: `${span.left}%`, width: `${span.width}%`}}
      />
      <i className={cn('absolute inset-y-0 left-1/2 block w-px', axisClass)} aria-hidden />
    </span>
  )
}

export interface Segment {
  key: string
  value: Num
  className: string
  title?: string
}

/** 分段条：整体拆成几段。total 省略时按已知各段之和；给了 total 就按统一标尺画（各行可比长短）。 */
export function SegmentedBar({
  parts,
  total,
  minVisible = 0,
  trackClass = 'bg-line',
  className,
  title,
}: {
  parts: readonly Segment[]
  total?: Num
  minVisible?: number
  trackClass?: string
  className?: string
  title?: string
}) {
  const shares = segmentShares(parts.map(p => p.value), total, minVisible)
  if (shares == null) return <Unknown className={className} title={title} />
  return (
    <span className={cn('flex overflow-hidden', trackClass, className)} title={title}>
      {parts.map((p, i) => {
        const share = shares[i]
        if (share == null) return null
        return <i key={p.key} className={cn('block h-full', p.className)} style={{width: `${share}%`}} title={p.title} />
      })}
    </span>
  )
}
