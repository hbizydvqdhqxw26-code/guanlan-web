import {useState} from 'react'
import {cn} from '../lib/cn'
import {dirClass, fmtPct} from '../lib/format'
import {MeterBar, SegmentedBar} from './Bars'

// ⑨ 晋级阶梯（《可视化组件规划》第二节·九 + 《观澜视图预览(2)/(3)》）。
// 把原本左右分家、方向相反、表头错位的「连板结构 + 昨日连板晋级」合并成一张统一阶梯：
//  - 顶部统一表头与列宽，从高板到首板逐级展示今日家数、昨日参考刻度、昨板→今板晋级率与昨板今日均涨；
//  - 中间出现断层板（如 3 板为 0）显式标「断层 0」，不再凭空跳级；
//  - 底部紧跟「昨日涨停今日去向」四段赚钱效应条（连板 / 红盘 / 绿盘 / 跌停）；
//  - 悬停任一板位在底部轻读数行展开代表个股（不用浏览器原生白色 title）；点击任一板位或去向段可下钻。

export interface PromotionRung {
  /** 今日板位（1=首板，2=2板，3=3板…） */
  boards: number
  label: string
  todayCount: number
  /** 昨日对应前一级（boards-1）的家数（例如今日 3 板对应昨日 2 板） */
  prevBaseCount?: number | null
  /** 今日该板位的昨日晋级率（%），首板无晋级率传 null */
  promoRate?: number | null
  /** 昨日对应前一级（boards-1）的今日均涨（%） */
  prevAvgPct?: number | null
  /** 今日该板位个股名列表（用于悬停明细，不做截断假数据） */
  names?: readonly string[]
}

export interface YztOutcomeSummary {
  total: number
  /** 今日继续涨停家数 */
  limitUp: number
  /** 今日上涨但未涨停家数 */
  red: number
  /** 今日下跌但未跌停家数 */
  flat: number
  green: number
  /** 今日跌停家数 */
  limitDown: number
  avgPct: number | null
  redRate: number | null
}

export interface PromotionLadderProps {
  rungs: readonly PromotionRung[]
  yztOutcome?: YztOutcomeSummary | null
  onPickRung?: (boards: number) => void
  onPickOutcome?: (segment: 'flat' | 'limit_up' | 'red' | 'green' | 'limit_down' | 'all') => void
  className?: string
  emptyText?: string
}

export function PromotionLadder({
  rungs,
  yztOutcome,
  onPickRung,
  onPickOutcome,
  className,
  emptyText = '暂无连板梯队数据',
}: PromotionLadderProps) {
  const [hoveredBoards, setHoveredBoards] = useState<number | null>(null)
  const maxCount = Math.max(1, ...rungs.map(r => r.todayCount))
  const topActiveBoards = Math.max(0, ...rungs.filter(r => r.todayCount > 0).map(r => r.boards))
  const hovered = hoveredBoards != null ? rungs.find(r => r.boards === hoveredBoards) ?? null : null

  return (
    <div className={cn('@container flex flex-col gap-2', className)} data-view="promotion-ladder">
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-2 text-[11px] leading-[15px]">
          <span className="flex-none whitespace-nowrap font-medium text-muted">连板晋级阶梯</span>
          <span className="min-w-0 truncate text-right text-[10.5px] text-faint">
            {hovered
              ? hovered.names?.length
                ? `${hovered.label}：${hovered.names.slice(0, 6).join('、')}${hovered.names.length > 6 ? ` 等${hovered.names.length}只` : ''}`
                : `${hovered.label}：${hovered.todayCount === 0 ? '今日断层' : `${hovered.todayCount} 家`}`
              : '点板位看本层与昨日样本'}
          </span>
        </div>

        {rungs.length === 0 ? (
          <div className="flex h-[56px] items-center justify-center rounded-[4px] text-[11px] text-faint wb-hatch">
            {emptyText}
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {/* 统一对齐表头：窄容器自动隐去均涨列，绝不出现表头与列错位 */}
            <div className="grid grid-cols-[36px_minmax(0,1fr)_32px_52px] @min-[380px]:grid-cols-[36px_minmax(0,1fr)_32px_52px_52px] items-center gap-1.5 pb-0.5 text-[10.5px] text-faint">
              <span>板位</span>
              <span>今日梯队</span>
              <span className="text-right">家数</span>
              <span className="text-right">晋级率</span>
              <span className="hidden text-right @min-[380px]:block">昨板均涨</span>
            </div>

            {rungs.map(r => {
              const broken = r.todayCount === 0
              const clickable = !!onPickRung && (!broken || !!r.prevBaseCount)
              const promoText = r.boards === 1
                ? '—'
                : r.promoRate == null
                  ? '—'
                  : `${r.promoRate.toFixed(0)}%`
              const avgText = r.boards === 1 || r.prevAvgPct == null ? '—' : fmtPct(r.prevAvgPct)

              const rowCls = cn(
                'grid grid-cols-[36px_minmax(0,1fr)_32px_52px] @min-[380px]:grid-cols-[36px_minmax(0,1fr)_32px_52px_52px] items-center gap-1.5 rounded-[4px] px-0.5 py-[2px] text-[11.5px] leading-[18px] text-left transition-colors',
                clickable && 'cursor-pointer hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                broken && 'opacity-55',
              )

              const inner = (
                <>
                  <span className={cn('num flex-none', broken ? 'text-faint' : 'font-medium text-muted')}>
                    {r.label}
                  </span>
                  {broken ? (
                    <span className="flex h-[7px] items-center">
                      <span className="h-px w-full border-t border-dashed border-line" />
                    </span>
                  ) : (
                    <MeterBar
                      value={r.todayCount}
                      max={maxCount}
                      minVisible={4}
                      fillClass={
                        r.boards === topActiveBoards && r.boards >= 3
                          ? 'bg-up/75'
                          : r.boards >= 3
                            ? 'bg-fg/40'
                            : 'bg-fg/22'
                      }
                      className="h-[6px] rounded-[2px]"
                    />
                  )}
                  <span className={cn('num text-right', broken ? 'text-[10.5px] text-faint' : 'font-medium text-fg')}>
                    {broken ? '断层' : r.todayCount}
                  </span>
                  <span
                    className={cn(
                      'num text-right text-[11px]',
                      r.promoRate != null && r.promoRate >= 40 ? 'text-up' : 'text-muted',
                    )}
                  >
                    {promoText}
                  </span>
                  <span
                    className={cn(
                      'num hidden text-right text-[11px] @min-[380px]:block',
                      r.boards === 1 || r.prevAvgPct == null ? 'text-faint' : dirClass(r.prevAvgPct),
                    )}
                  >
                    {avgText}
                  </span>
                </>
              )

              if (clickable) {
                return (
                  <button
                    key={r.boards}
                    type="button"
                    className={rowCls}
                    data-rung={r.boards} onClick={() => onPickRung(r.boards)}
                    onMouseEnter={() => setHoveredBoards(r.boards)}
                    onMouseLeave={() => setHoveredBoards(null)}
                    onFocus={() => setHoveredBoards(r.boards)}
                    onBlur={() => setHoveredBoards(null)}
                  >
                    {inner}
                  </button>
                )
              }
              return (
                <div
                  key={r.boards}
                  className={rowCls}
                  onMouseEnter={() => setHoveredBoards(r.boards)}
                  onMouseLeave={() => setHoveredBoards(null)}
                >
                  {inner}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {yztOutcome && yztOutcome.total > 0 && (
        <div className="flex flex-col gap-1 border-t border-inner pt-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] leading-[16px]">
            <span className="flex-none whitespace-nowrap text-muted">昨涨停今日去向</span>
            <span className="num flex flex-wrap items-baseline gap-x-2 text-[11px]">
              <span className="text-faint">共 <b className="font-medium text-fg">{yztOutcome.total}</b></span>
              {yztOutcome.avgPct != null && (
                <span>
                  <span className="text-faint">均涨 </span>
                  <b className={cn('font-semibold', dirClass(yztOutcome.avgPct))}>{fmtPct(yztOutcome.avgPct)}</b>
                </span>
              )}
              {yztOutcome.redRate != null && (
                <span>
                  <span className="text-faint">红盘 </span>
                  <b className="font-medium text-fg">{yztOutcome.redRate.toFixed(1)}%</b>
                </span>
              )}
            </span>
          </div>
          <SegmentedBar
            className="h-[6px] rounded-[2px]"
            parts={[
              {key: 'limit_up', value: yztOutcome.limitUp, className: 'bg-up'},
              {key: 'red', value: yztOutcome.red, className: 'bg-up/50'},
              {key:'flat',value:yztOutcome.flat,className:'bg-flat'},
              {key: 'green', value: yztOutcome.green, className: 'bg-down/55'},
              {key: 'limit_down', value: yztOutcome.limitDown, className: 'bg-down'},
            ]}
          />
          <div className="num flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] text-faint">
            {(
              [
                {key: 'limit_up', label: '连板', count: yztOutcome.limitUp, dot: 'bg-up'},
                {key: 'red', label: '红盘', count: yztOutcome.red, dot: 'bg-up/50'},
                {key:'flat',label:'平盘',count:yztOutcome.flat,dot:'bg-flat'},
                {key: 'green', label: '绿盘', count: yztOutcome.green, dot: 'bg-down/55'},
                {key: 'limit_down', label: '跌停', count: yztOutcome.limitDown, dot: 'bg-down'},
              ] as const
            ).map(seg =>
              onPickOutcome ? (
                <button
                  key={seg.key}
                  type="button"
                  data-outcome={seg.key} onClick={() => onPickOutcome(seg.key)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-0.5 hover:bg-hover hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                >
                  <i className={cn('h-1.5 w-1.5 rounded-[1px]', seg.dot)} aria-hidden />
                  <span>{seg.label}</span>
                  <b className="font-medium text-fg">{seg.count}</b>
                </button>
              ) : (
                <span key={seg.key} className="inline-flex items-center gap-1">
                  <i className={cn('h-1.5 w-1.5 rounded-[1px]', seg.dot)} aria-hidden />
                  <span>{seg.label}</span>
                  <b className="font-medium text-fg">{seg.count}</b>
                </span>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  )
}
