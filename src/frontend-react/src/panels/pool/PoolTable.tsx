import {Fragment, type ComponentPropsWithoutRef, type MouseEvent, type ReactNode} from 'react'
import {ArrowDown} from 'lucide-react'
import {cn} from '../../lib/cn'
import {dirClass, fmtMoney, fmtPrice} from '../../lib/format'
import type {TableColPlan} from '../../lib/tableCols'
import {cellStyle} from '../../lib/tableColsUi'
import {ScrollArea} from '../../ui/ScrollArea'
import {MeterBar} from '../../views/Bars'
import type {PoolColumn, PoolRow, SortKey, ThemeGroup} from './model'
import {boardText, daysText, POOL_CHANGE_COLUMN, POOL_NAME_COLUMN, POOL_PRICE_COLUMN, promoteText, timeText} from './rowDisplay'

const DEFAULT_COLUMNS: readonly PoolColumn[] = [POOL_NAME_COLUMN, POOL_CHANGE_COLUMN, POOL_PRICE_COLUMN]
type PreviewRow = Pick<PoolRow, 'code' | 'name' | 'price' | 'changePct'>

interface PoolTableLayout {
  columns: readonly PoolColumn[]
  plan: TableColPlan
  width: number
  nameWidth: number
}

export interface PoolRowDecoration {
  props?: Pick<ComponentPropsWithoutRef<'tr'>, 'aria-selected' | 'className' | 'title' | 'onClick' | 'onContextMenu'> & {
    'data-wb-mark'?: 'true'
  }
  beforeName?: ReactNode
  afterName?: ReactNode
}

type PoolTableProps = {
  /** 由使用方排序；表格显示状态并回传点击。 */
  order?: {key: SortKey; ascending: boolean; onChange?: (key: SortKey) => void}
  emptyText?: string
  onScrollportWidthChange?: (w: number) => void
} & (
  | {
      rows: readonly PreviewRow[]
      layout?: never
      groups?: never
      decorateRow?: (row: PreviewRow, nameWidth: number) => PoolRowDecoration
    }
  | {
      /** 已筛选和排好序的行。分组模式下，group.rows 与这份列表对应。 */
      rows: readonly PoolRow[]
      layout: PoolTableLayout
      groups?: readonly ThemeGroup[]
      decorateRow?: (row: PoolRow, nameWidth: number) => PoolRowDecoration
    }
)

function cellText(r: PoolRow | PreviewRow, key: string): string {
  if (key === 'change_pct') return r.changePct == null ? '—' : `${r.changePct >= 0 ? '+' : ''}${r.changePct.toFixed(2)}%`
  if (key === 'price') return fmtPrice(r.price)
  if (!('boardCount' in r)) return ''
  switch (key) {
    case 'first': return timeText(r.firstSeal)
    case 'last': return timeText(r.lastSeal)
    case 'board': return boardText(r.boardCount)
    case 'prev_board': return boardText(r.prevBoard)
    case 'promote': return promoteText(r)
    case 'board_type': return r.boardType ?? '—'
    case 'amplitude': return r.amplitude == null ? '—' : `${r.amplitude.toFixed(2)}%`
    case 'seal': return fmtMoney(r.sealFund)
    case 'breaks': return r.sealBreaks == null ? '—' : String(Math.round(r.sealBreaks))
    case 'turnover': return r.turnover == null ? '—' : `${r.turnover.toFixed(2)}%`
    case 'amount': return fmtMoney(r.amount)
    case 'float_mv': return fmtMoney(r.floatMv)
    case 'industry': return r.industry ?? '—'
    case 'reason': return r.reason ?? '—'
    case 'why': return r.whyDisplay || r.why || '—'
    default: return ''
  }
}

/** 涨停池表格展示。引入 styles/components.css 后可直接传入行，默认显示名称、涨幅和现价。 */
export function PoolTable(props: PoolTableProps) {
  const {rows, layout, order, emptyText = '暂无符合条件的股票。'} = props
  const cols = layout?.columns ?? DEFAULT_COLUMNS
  const nameWidth = layout?.nameWidth ?? 0

  function renderRow(r: PoolRow | PreviewRow, decoration?: PoolRowDecoration) {
    const details = 'boardCount' in r ? r : null
    return (
      <tr key={r.code} {...decoration?.props}>
        {cols.map(c => {
          if (c.key === 'name') {
            return (
              <td key={c.key} data-align="left" className="text-left" data-superchart-code={r.code} data-superchart-name={r.name}>
                <div className="flex min-w-0 items-center gap-1">
                  {decoration?.beforeName}
                  <span className="truncate font-medium" title={r.name || r.code}>{r.name || r.code}</span>
                  {nameWidth >= 164 && <span className="num flex-none text-[10.5px] text-faint">{r.code}</span>}
                  {decoration?.afterName}
                </div>
              </td>
            )
          }
          if (details && c.key === 'board') {
            const days = daysText(details)
            return (
              <td key={c.key} data-align="left" className="num text-left">
                <span>{boardText(details.boardCount)}</span>
                {days && <i className="ml-1 not-italic text-[10px] text-faint">{days}</i>}
              </td>
            )
          }
          if (details && (c.key === 'industry' || c.key === 'reason' || c.key === 'why' || c.key === 'board_type' || c.key === 'promote')) {
            const tip = c.key === 'reason' ? details.reason : c.key === 'why' ? (details.whyDisplay || details.why) : c.key === 'industry' ? details.industry : undefined
            const isPromoted = details.promoted != null
              ? details.promoted
              : (r.price != null && details.limitPrice != null ? r.price >= details.limitPrice - 0.005 : null)
            return (
              <td
                key={c.key}
                data-align="left"
                className={cn(
                  'truncate text-left',
                  c.key === 'promote' && isPromoted != null
                    ? (isPromoted ? 'font-medium text-up' : 'text-muted')
                    : 'text-muted',
                )}
                title={tip ?? undefined}
              >
                {cellText(r, c.key)}
              </td>
            )
          }
          return (
            <td key={c.key} className={cn('num', c.key === 'change_pct' && dirClass(r.changePct))}>
              {cellText(r, c.key)}
            </td>
          )
        })}
      </tr>
    )
  }

  function renderRows() {
    if (!props.layout) {
      const {decorateRow} = props
      return props.rows.map(row => renderRow(row, decorateRow?.(row, nameWidth)))
    }
    const {groups, decorateRow} = props
    const renderDetailed = (row: PoolRow) => renderRow(row, decorateRow?.(row, nameWidth))
    if (!groups) return props.rows.map(renderDetailed)
    const maxGroupCount = Math.max(1, ...groups.map(group => group.rows.length))
    return groups.map(g => (
      <Fragment key={g.name}>
        <GroupHeading group={g} totalRows={rows.length} maxGroupCount={maxGroupCount} colSpan={cols.length} />
        {g.rows.map(renderDetailed)}
      </Fragment>
    ))
  }

  const content = (
    <>
      {!rows.length ? (
        <p className="px-3 py-4 text-center text-[12px] leading-relaxed text-muted">{emptyText}</p>
      ) : (
        <table className="tbl">
          <thead className="sticky top-0 z-(--z-sticky) bg-panel">
            <tr>
              {cols.map(c => {
                const sortKey = c.sort
                const sorted = !!order && sortKey === order.key
                const onSort = order?.onChange
                return (
                  <th
                    key={c.key}
                    data-align={c.left ? 'left' : undefined}
                    style={layout ? cellStyle(layout.plan, c.key, nameWidth, layout.width) : undefined}
                    aria-sort={sorted ? (order.ascending ? 'ascending' : 'descending') : order && sortKey ? 'none' : undefined}
                    title={c.title}
                    className={cn('group/th', c.left && 'text-left')}
                  >
                    {sortKey && onSort ? (
                      <button
                        type="button"
                        onClick={() => onSort(sortKey)}
                        title={`按${c.label}排序`}
                        className={cn(
                          'flex w-full items-center gap-0.5 whitespace-nowrap transition-colors hover:text-fg',
                          sorted && 'font-semibold text-fg',
                          c.left ? 'justify-start' : 'justify-end',
                        )}
                      >
                        <span>{c.label}</span>
                        {sorted ? (
                          <ArrowDown
                            size={11}
                            className={cn('flex-none text-accent transition-transform duration-150', order.ascending && 'rotate-180')}
                          />
                        ) : (
                          <ArrowDown
                            size={10}
                            className="flex-none text-faint opacity-0 transition-opacity group-hover/th:opacity-50"
                          />
                        )}
                      </button>
                    ) : c.label}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>{renderRows()}</tbody>
        </table>
      )}
    </>
  )
  const onContextMenu = props.decorateRow ? (event: MouseEvent) => event.preventDefault() : undefined
  if (!layout) return <div className="min-w-0 overflow-x-auto" onContextMenu={onContextMenu}>{content}</div>
  return <ScrollArea onWidthChange={props.onScrollportWidthChange} onContextMenu={onContextMenu}>{content}</ScrollArea>
}

function GroupHeading({group, totalRows, maxGroupCount, colSpan}: {
  group: ThemeGroup
  totalRows: number
  maxGroupCount: number
  colSpan: number
}) {
  const sharePct = Math.round((group.rows.length / totalRows) * 100)
  return (
    <tr data-theme-group={group.name} className="bg-hover/70">
      <td colSpan={colSpan} data-align="left" className="text-left text-[11.5px] text-fg">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <b>{group.name}</b>
          <MeterBar
            className="h-[5px] w-16 flex-none rounded-[2px]"
            value={group.rows.length}
            max={maxGroupCount}
            minVisible={3}
            fillClass="bg-up/75"
          />
          <span className="num text-muted">{group.rows.length} 只（{sharePct}%）</span>
          <span className="num text-muted">成交 {fmtMoney(group.amount)}</span>
          <span className="num text-muted">最高 {group.maxBoard == null ? '—' : `${group.maxBoard} 板`}</span>
          {group.rep && <span className="text-faint">领衔 {group.rep.name || group.rep.code}</span>}
        </div>
      </td>
    </tr>
  )
}
