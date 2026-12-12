import {ChevronDown, ChevronUp} from 'lucide-react'
import {cn} from '../../lib/cn'
import {dirClass, fmtMoney, fmtPct, fmtPrice} from '../../lib/format'
import type {QuoteOverview} from './structureEngine'

function fmtHandsExact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (Math.abs(v) >= 1e4) return `${(v / 1e4).toFixed(2)}万手`
  return `${Math.round(v)}手`
}

// 右栏下方个股行情详情卡（对齐 TradingVane 09_仓位测算.txt lines 58-108）：
// 当日和历史范围尺 · 行情概览 · 区间表现。

export interface QuoteDetailCardProps {
  name: string
  code: string
  digits: number
  replayDay: string | null
  overview: QuoteOverview
  collapsed: boolean
  onToggleCollapsed: () => void
  /** 嵌入可拖拽分栏下区时撑满剩余高度并取消 300px 上限 */
  fillHeight?: boolean
  /** 头部折叠条已由外层容器接管时隐藏内置标题行 */
  hideHeader?: boolean
}

function RangeRuler({
  label,
  low,
  high,
  pct,
  digits,
}: {
  label: string
  low: number | null
  high: number | null
  pct: number | null
  digits: number
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="num flex items-center justify-between text-[10.5px]">
        <span className="text-muted">{low == null ? '—' : fmtPrice(low, digits)}</span>
        <span className="text-[10px] text-faint">{label}</span>
        <span className="text-muted">{high == null ? '—' : fmtPrice(high, digits)}</span>
      </div>
      <div className="relative h-1.5 w-full rounded-full bg-tile ring-1 ring-line-soft">
        {pct != null && (
          <>
            <div
              className="h-full rounded-full bg-accent/35"
              style={{width: `${pct}%`}}
            />
            <span
              className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-panel bg-accent"
              style={{left: `${pct}%`}}
            />
          </>
        )}
      </div>
    </div>
  )
}

export function QuoteDetailCard({
  name,
  code,
  digits,
  replayDay,
  overview,
  collapsed,
  onToggleCollapsed,
  fillHeight = false,
  hideHeader = false,
}: QuoteDetailCardProps) {
  const last = overview.last
  return (
    <section
      aria-label="标的详情与区间表现"
      className={cn(
        'flex flex-col bg-panel',
        fillHeight ? 'h-full min-h-0 flex-1' : 'flex-none border-t border-line',
      )}
    >
      {!hideHeader && (
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="flex h-8 w-full flex-none items-center justify-between px-2.5 text-left hover:bg-hover"
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[11.5px]">
            <span className="truncate font-semibold text-fg">{name}</span>
            <span className="num text-[10.5px] text-faint">{code.toUpperCase()}</span>
            {last && (
              <span className={cn('num text-[11px] font-medium', dirClass(overview.changePct))}>
                {fmtPrice(last.close, digits)}
              </span>
            )}
          </div>
          {collapsed ? <ChevronUp size={13} className="text-faint" /> : <ChevronDown size={13} className="text-faint" />}
        </button>
      )}

      {!collapsed && last && (
        <div
          className={cn(
            'flex flex-col gap-2.5 overflow-y-auto px-2.5 py-2 text-[11px]',
            fillHeight ? 'min-h-0 flex-1' : 'max-h-[300px] border-t border-line-soft',
          )}
        >
          {/* 价格头 + 当日/回放日 */}
          <div className="flex items-baseline justify-between gap-2">
            <div className="num flex items-baseline gap-1.5">
              <span className={cn('text-[16px] font-semibold leading-none', dirClass(overview.changePct))}>
                {fmtPrice(last.close, digits)}
              </span>
              <span className={cn('text-[11px] font-medium', dirClass(overview.changePct))}>
                {overview.changeVal != null ? `${overview.changeVal >= 0 ? '+' : ''}${overview.changeVal.toFixed(digits)}` : '—'}
                {overview.changePct != null && ` (${fmtPct(overview.changePct)})`}
              </span>
            </div>
            <span className="num text-[10px] text-faint">
              {replayDay ? `回放 ${replayDay}` : last.time ? `${last.day} ${last.time}` : last.day}
            </span>
          </div>

          {/* 当日与周期价格范围尺 */}
          <div className="flex flex-col gap-2">
            <RangeRuler label={overview.dayRangeLabel} low={overview.dayLow} high={overview.dayHigh} pct={overview.dayPosPct} digits={digits} />
            <RangeRuler
              label={`${overview.windowRangeLabel}${overview.windowPosPct != null ? ` · ${Math.round(overview.windowPosPct)}%` : ''}`}
              low={overview.windowLow}
              high={overview.windowHigh}
              pct={overview.windowPosPct}
              digits={digits}
            />
          </div>

          {/* 行情概览 */}
          <dl className="num grid grid-cols-2 gap-x-3 gap-y-1 border-t border-inner pt-2 text-[11px]">
            <div className="flex justify-between">
              <dt className="text-faint">{overview.openLabel ?? '今开'}</dt>
              <dd className="text-fg">{fmtPrice(last.open, digits)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">{overview.prevCloseLabel ?? '昨收'}</dt>
              <dd className="text-fg">{overview.prevClose == null ? '—' : fmtPrice(overview.prevClose, digits)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">最高</dt>
              <dd className="text-up">{fmtPrice(last.high, digits)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">最低</dt>
              <dd className="text-down">{fmtPrice(last.low, digits)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">成交量</dt>
              <dd className="text-muted">{fmtHandsExact(last.volume)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">成交额</dt>
              <dd className="text-muted">{fmtMoney(overview.amount)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">{overview.avgVolLabel ?? '30日均量'}</dt>
              <dd className="text-muted">{fmtHandsExact(overview.avgVol)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-faint">{overview.volRatioLabel ?? '20日量比'}</dt>
              <dd className="text-fg">{overview.volRatio == null ? '—' : `${overview.volRatio.toFixed(2)}×`}</dd>
            </div>
          </dl>

          {/* 6 周期表现色块（1周 / 1月 / 3月 / 6月 / 年初至今 / 1年） */}
          <div className="flex flex-col gap-1 border-t border-inner pt-2">
            <span className="text-[10.5px] font-medium text-faint">区间表现</span>
            <div className="grid grid-cols-3 gap-1">
              {overview.perfs.map(p => (
                <div
                  key={p.label}
                  className={cn(
                    'flex flex-col items-center rounded-[6px] px-1.5 py-1 text-center',
                    p.pct == null
                      ? 'bg-tile text-faint'
                      : p.pct > 0
                        ? 'bg-up-bg text-up'
                        : p.pct < 0
                          ? 'bg-down-bg text-down'
                          : 'bg-tile text-muted',
                  )}
                >
                  <span className="num text-[11px] font-medium">{fmtPct(p.pct)}</span>
                  <span className="text-[10.5px] text-fg">{p.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
