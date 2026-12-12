import {cn} from '../lib/cn'
import {axisPct, type Num} from './scale'

// 画法原语：刻度点（《可视化组件规划》第八节）。一条轴、几条参考刻度、几个点。
// 分位条（今天 ● / 之前 ○）、价位标尺、前后对比、指数 vs 中位数都用它；轴的区间由调用方给。
// 位置来自 ./scale.ts 的 axisPct：越界夹到两端；未知的点不画（不画在 0 上冒充）。

export interface TickPoint {
  key: string
  value: Num
  /** now = 实心（当前值）；ghost = 空心（之前的值，作对照） */
  kind: 'now' | 'ghost'
}

export function TickAxis({
  lo = 0,
  hi = 100,
  ticks = [],
  points,
  tone = 'neutral',
  className,
  title,
}: {
  lo?: number
  hi?: number
  /** 参考刻度（如规则门槛 20/50/80/90），画成细竖线 */
  ticks?: readonly number[]
  points: readonly TickPoint[]
  /** 语义层级：常态参照标尺保持中性，仅极值警示(warn)或明确交互对照(accent)才着色 */
  tone?: 'neutral' | 'warn' | 'accent'
  /** 尺寸由调用方给（宽、高），轴线画在垂直居中处 */
  className?: string
  title?: string
}) {
  const nowPoint = points.find(p => p.kind === 'now')
  const nowLeft = nowPoint ? axisPct(nowPoint.value, lo, hi) : null
  const fillCls = tone === 'warn' ? 'bg-warn/55' : tone === 'accent' ? 'bg-accent/55' : 'bg-muted/35'
  const dotCls = tone === 'warn' ? 'bg-warn' : tone === 'accent' ? 'bg-accent' : 'bg-fg/85'

  return (
    <span className={cn('relative block', className)} title={title}>
      {/* 清晰可读轨道底槽 + 已占分位填充；常态中性静默，极值才点亮警示 */}
      <i
        className="absolute inset-x-0 top-1/2 block h-[3px] -translate-y-1/2 rounded-full bg-seg ring-1 ring-inset ring-line"
        aria-hidden
      />
      {nowLeft != null && (
        <i
          className={cn('absolute left-0 top-1/2 block h-[3px] -translate-y-1/2 rounded-full', fillCls)}
          style={{width: `${nowLeft}%`}}
          aria-hidden
        />
      )}
      {ticks.map(t => {
        const left = axisPct(t, lo, hi)
        const isMid = t === 50
        return left == null ? null : (
          <i
            key={`t${t}`}
            className={cn(
              'absolute top-1/2 block w-px -translate-y-1/2',
              isMid ? 'h-[9px] bg-faint/65' : 'h-[6px] bg-faint/35',
            )}
            style={{left: `${left}%`}}
            aria-hidden
          />
        )
      })}
      {points.map(p => {
        const left = axisPct(p.value, lo, hi)
        if (left == null) return null
        return (
          <i
            key={p.key}
            aria-hidden
            className={cn(
              'absolute top-1/2 block -translate-x-1/2 -translate-y-1/2 rounded-full',
              p.kind === 'now'
                ? cn('size-[7px] ring-[1.5px] ring-panel', dotCls)
                : 'size-[6px] border border-muted bg-panel',
            )}
            style={{left: `${left}%`}}
          />
        )
      })}
    </span>
  )
}
