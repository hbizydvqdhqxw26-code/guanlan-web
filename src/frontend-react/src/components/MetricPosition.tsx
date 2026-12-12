import {type MetricRow, metricPositionNote, metricPositionText} from '../core/indicators'
import {TickAxis} from '../views/TickAxis'
import {cn} from '../lib/cn'
export function MetricPosition({row, showUnavailable = false, className}: {row?: MetricRow; showUnavailable?: boolean; className?: string}) {
  const text = metricPositionText(row)
  if (!text && !showUnavailable) return null
  const pct = row?.position?.pct ?? null
  const extreme = pct != null && (pct >= 85 || pct <= 15)
  return <span title={metricPositionNote(row) ?? '本次没有可对齐的历史位置信息'} className={cn('flex min-w-0 items-center gap-2 text-[11px] leading-none text-muted', className)} data-metric-position={row?.id ?? 'unaligned'}>
    {pct != null ? <TickAxis className="h-[12px] min-w-[44px] flex-1" ticks={[20,50,80,90]} tone={extreme ? 'warn' : 'neutral'} points={[{key:'now',value:pct,kind:'now'}]} /> : showUnavailable && <span className="h-[6px] min-w-[24px] flex-1 wb-hatch" />}
    <span className={cn('num whitespace-nowrap font-medium', extreme ? 'text-warn' : 'text-muted')}>{text ?? (row ? '无可比历史' : '分位待对齐')}</span>
  </span>
}
