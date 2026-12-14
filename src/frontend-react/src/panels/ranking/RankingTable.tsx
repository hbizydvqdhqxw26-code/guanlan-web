import { lastQuoteTime, type QuoteTimes } from '../../lib/contract'
import {useMemo, type MouseEvent, type ReactNode, type Ref} from 'react'
import {ArrowDown} from 'lucide-react'
import {cn} from '../../lib/cn'
import {dirClass, fmtMoney, fmtNum, fmtPct, fmtPrice, fmtRate, priceDigits} from '../../lib/format'
import {planColumns, type TableColSpec} from '../../lib/tableCols'
import {ScrollArea} from '../../ui/ScrollArea'
import type {RankField} from './projection'

export interface RankingTableRow extends QuoteTimes {
  updated?: boolean
  code: string
  name: string
  price: number | null
  changePct: number | null
  turnover?: number | null
  volumeRatio?: number | null
  volumeRatioRT?: number | null
  amount?: number | null
  floatMv?: number | null
  mainNet?: number | null
  mainNetPct?: number | null
  industry?: string | null
}

interface RowDecoration {
  beforeName?: ReactNode
  afterName?: ReactNode
  industrySignal?: {time: string; direction: 'up' | 'down'}
  title?: string
}

interface RankingTableProps<Row extends RankingTableRow> {
  /** 行由调用方排序。价格用元，涨跌幅等比率用百分数。 */
  rows: readonly Row[]
  /** 正式面板传可视滚动口宽度决定收列。缺省沿用核心列，表格随内容撑开。 */
  supported?: readonly string[]
  viewportWidth?: number
  onScrollportWidthChange?: (w: number) => void
  order?: {field: RankField; ascending: boolean; onChange?: (field: RankField) => void}
  tableRef?: Ref<HTMLTableElement>
  onStep?: (delta: -1 | 1) => void
  selectedCode?: string | null
  onSelect?: (row: Row) => void
  onRowContextMenu?: (row: Row, event: MouseEvent<HTMLTableRowElement>) => void
  decorateRow?: (row: Row) => RowDecoration
  emptyText?: string
}

interface Column {
  key: 'name' | 'industry' | RankField
  label: string
  field?: RankField
  title?: string
  left?: boolean
}

const COLUMNS: readonly Column[] = [
  {key: 'name', label: '名称', left: true},
  {key: 'price', label: '现价', field: 'price'},
  {key: 'change_pct', label: '涨幅', field: 'change_pct', title: '当日涨跌幅'},
  {key: 'turnover', label: '换手', field: 'turnover'},
  {key: 'volume_ratio_rt', label: '量比', field: 'volume_ratio_rt', title: '当日每分钟成交量相对前五日均量'},
  {key: 'volume_ratio', label: '日终量比', field: 'volume_ratio'},
  {key: 'amount', label: '成交额', field: 'amount'},
  {key: 'float_mv', label: '流通市值', field: 'float_mv'},
  {key: 'main_net', label: '主力净额', field: 'main_net'},
  {key: 'main_net_pct', label: '主力占比', field: 'main_net_pct'},
  {key: 'industry', label: '行业', left: true},
]

const RANK_SPECS: readonly TableColSpec[] = [
  {key: 'name', main: true},
  {key: 'change_pct', width: 74, min: 66, keep: 1},
  {key: 'price', width: 74, min: 66, keep: 2},
  {key: 'amount', width: 86, min: 78, keep: 3},
  {key: 'float_mv', width: 86, min: 78, keep: 4},
  {key: 'turnover', width: 70, keep: 5},
  {key: 'volume_ratio_rt', width: 58, keep: 6},
  {key: 'volume_ratio', width: 82, keep: 8},
  {key: 'industry', width: 84, keep: 7},
  {key: 'main_net', width: 86, keep: 3},
  {key: 'main_net_pct', width: 82, keep: 4},
]

const SIGNED_SORT_FIELDS = new Set<RankField>(['change_pct', 'main_net', 'main_net_pct'])
const VALUE_KEYS = {
  price: 'price', change_pct: 'changePct', turnover: 'turnover',
  volume_ratio_rt: 'volumeRatioRT', volume_ratio: 'volumeRatio', amount: 'amount', float_mv: 'floatMv',
  main_net: 'mainNet', main_net_pct: 'mainNetPct',
} as const satisfies Record<RankField, keyof RankingTableRow>

function numericValue(row: RankingTableRow, field: RankField): number | null {
  return row[VALUE_KEYS[field]] ?? null
}

function formatCell(row: RankingTableRow, field: RankField, value: number | null) {
  switch (field) {
    case 'price': return fmtPrice(value, priceDigits(row.code))
    case 'amount':
    case 'float_mv':
    case 'main_net': return fmtMoney(value)
    case 'turnover': return fmtRate(value)
    case 'volume_ratio_rt':
    case 'volume_ratio': return fmtNum(value)
    default: return fmtPct(value)
  }
}

function columnPlan(supported: readonly string[] | undefined, active?: RankField) {
  const specs = RANK_SPECS.filter(s => !supported || supported.includes(s.key))
  return planColumns(specs.map(s => s.key === active ? {...s, always: true, keep: undefined} : s), {mainMin: 128})
}

/** 行情榜单展示。引入公共组件样式后可直接传入报价行。 */
export function RankingTable<Row extends RankingTableRow>({
  rows, supported, viewportWidth, onScrollportWidthChange, order, selectedCode, onSelect, onRowContextMenu, decorateRow,
  tableRef, onStep,
  emptyText = '源已响应，当前没有可排的行情记录。',
}: RankingTableProps<Row>) {
  const activeField = order?.field
  const orderChange = order?.onChange
  const plan = useMemo(() => columnPlan(supported, activeField), [supported, activeField])
  const layout = viewportWidth === undefined ? null : plan.widthsAt(viewportWidth)
  const visible = layout?.visible ?? new Set(['name', 'price', 'change_pct', activeField])
  const columns = COLUMNS.filter(column => visible.has(column.key) && (!supported || supported.includes(column.key)))
  const widthOf = (key: string) => layout ? layout.width.get(key) : plan.widthOf(key) ?? undefined
  const maxSortAbs = useMemo(() => {
    if (!activeField || activeField === 'price') return 0
    return rows.reduce((max, row) => Math.max(max, Math.abs(numericValue(row, activeField) ?? 0)), 0)
  }, [rows, activeField])

  const table = (
    <table
      ref={tableRef}
      className="tbl"
      style={{minWidth: plan.minWidth, overflowAnchor: 'none'}}
      aria-label="行情榜单"
      tabIndex={onStep ? 0 : undefined}
      onKeyDown={onStep && (event => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.target !== event.currentTarget && !(event.target as Element).closest('tbody button')) return
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        event.currentTarget.focus({preventScroll: true})
        onStep(event.key === 'ArrowDown' ? 1 : -1)
      })}
    >
      <thead className="sticky top-0 z-(--z-sticky) bg-panel">
        <tr>
          {columns.map(column => {
            const field = column.field
            const sorted = !!order && field === activeField
            return (
              <th
                key={column.key}
                data-align={column.left ? 'left' : undefined}
                aria-sort={sorted ? (order.ascending ? 'ascending' : 'descending') : order && field ? 'none' : undefined}
                title={column.title}
                style={{width: widthOf(column.key)}}
                className={cn('group/th', column.key === 'name' && 'min-w-0', column.left && 'text-left')}
              >
                {field && orderChange ? (
                  <button
                    type="button"
                    onClick={() => orderChange(field)}
                    title={`点击按${column.label}${sorted ? (order.ascending ? '改为降序' : '改为升序') : '排序'}`}
                    className={cn(
                      'flex w-full items-center gap-0.5 whitespace-nowrap transition-colors hover:text-fg',
                      sorted && 'font-semibold text-fg',
                      column.left ? 'justify-start' : 'justify-end',
                    )}
                  >
                    <span>{column.label}</span>
                    <ArrowDown
                      size={sorted ? 11 : 10}
                      aria-hidden="true"
                      className={sorted
                        ? cn('flex-none text-accent transition-transform duration-200 ease-[var(--ease-snappy)]', order.ascending && 'rotate-180')
                        : 'flex-none text-faint opacity-0 transition-opacity group-hover/th:opacity-50'}
                    />
                  </button>
                ) : column.label}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {!rows.length ? (
          <tr className="hover:!bg-transparent">
            <td colSpan={columns.length} className="!py-10 text-center">
              <div className="flex flex-col items-center justify-center gap-2 text-[12px] text-muted">
                <span>{emptyText}</span>
              </div>
            </td>
          </tr>
        ) : rows.map(row => {
          const decoration = decorateRow?.(row)
          const signal = decoration?.industrySignal
          const label = row.name || row.code
          return (
            <tr
              key={row.code}
              aria-selected={!!selectedCode && selectedCode.toLowerCase() === row.code.toLowerCase()}
              title={decoration?.title}
              onClick={onSelect && (event => {
                if (onStep) event.currentTarget.closest('table')?.focus({preventScroll: true})
                onSelect(row)
              })}
              onContextMenu={onRowContextMenu && (event => onRowContextMenu(row, event))}
            >
              {columns.map(column => {
                const style = {width: widthOf(column.key)}
                if (column.key === 'name') {
                  return (
                    <td
                      key={column.key}
                      data-align="left"
                      style={style}
                      className="min-w-0 text-left"
                      data-superchart-code={row.code}
                      data-superchart-name={row.name}
                    >
                      <div className="@container/ranking-name min-w-0">
                        <div className="flex min-w-0 items-center gap-1">
                          <div className="flex flex-none items-center empty:hidden @max-[64px]/ranking-name:hidden">
                            {decoration?.beforeName}
                          </div>
                          {row.updated === false && (
                            <span className="num flex-none text-[11px] text-faint" title={'本轮未更新 · 上次 ' + (lastQuoteTime(row) ?? '—')}>
                              {row.price == null ? '缺报' : '旧 ' + (lastQuoteTime(row)?.slice(11, 16) ?? '')}
                            </span>
                          )}
                          {onSelect ? (
                            <button type="button" className="min-w-0 truncate text-left font-medium focus-visible:outline-offset-[-2px]" title={label}>
                              {label}
                            </button>
                          ) : <span className="truncate font-medium" title={label}>{label}</span>}
                          <span className="num flex-none text-[10.5px] text-faint @max-[100px]/ranking-name:hidden">
                            {row.code.replace(/^(sh|sz|bj)/i, '')}
                          </span>
                          <div className="flex flex-none items-center gap-1 empty:hidden @max-[158px]/ranking-name:hidden">
                            {decoration?.afterName}
                          </div>
                        </div>
                      </div>
                    </td>
                  )
                }
                if (column.key === 'industry') {
                  const direction = signal?.direction === 'down' ? '↓' : '↑'
                  return (
                    <td
                      key={column.key}
                      data-align="left"
                      style={style}
                      className="truncate text-left text-muted"
                      title={signal ? `${row.industry ?? ''} · 盘面异动 ${signal.time}${direction}` : row.industry ?? undefined}
                    >
                      {row.industry ?? '—'}
                      {signal && <span className={cn('num ml-1 text-[10px] font-semibold', signal.direction === 'down' ? 'text-down' : 'text-up')}>{direction}</span>}
                    </td>
                  )
                }
                const field = column.key
                const value = numericValue(row, field)
                const display = formatCell(row, field, value)
                const barPct = field === activeField && maxSortAbs > 0 && value != null && value !== 0
                  ? Math.max(3, Math.min(100, Math.abs(value) / maxSortAbs * 100))
                  : 0
                const barTone = SIGNED_SORT_FIELDS.has(field) ? ((value ?? 0) >= 0 ? 'bg-up/12' : 'bg-down/12') : 'bg-accent/10'
                const tone = field === 'price' ? dirClass(row.changePct) : SIGNED_SORT_FIELDS.has(field) ? dirClass(value) : ''
                return (
                  <td key={column.key} style={style} className={cn('num', tone)}>
                    {barPct > 0 ? (
                      <span className="relative block py-0.5">
                        <span aria-hidden="true" className={cn('pointer-events-none absolute inset-y-0 right-0 rounded-[3px]', barTone)} style={{width: `${barPct}%`}} />
                        <span className="relative block">{display}</span>
                      </span>
                    ) : display}
                  </td>
                )
              })}
            </tr>
          )
        })}
      </tbody>
    </table>
  )

  return viewportWidth === undefined
    ? <div className="@container min-w-0 overflow-x-auto">{table}</div>
    : <ScrollArea onWidthChange={onScrollportWidthChange}>{table}</ScrollArea>
}
