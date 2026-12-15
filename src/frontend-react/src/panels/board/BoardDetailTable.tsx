import {useState, type ReactNode} from 'react'
import {ArrowDown, ChevronDown, ChevronRight} from 'lucide-react'
import {usePanelContainerSize} from '../../core/panelBox'
import {cn} from '../../lib/cn'
import {dirClass, fmtMoney, fmtPct, fmtSigned} from '../../lib/format'
import {planColumns, type TableColSpec} from '../../lib/tableCols'
import {fixedStyle} from '../../lib/tableColsUi'
import {ScrollArea} from '../../ui/ScrollArea'
import type {RelationInput} from './relationship'
import {levelBadge, stockCountText, type ViewRow} from './tree'

type BoardDetailQuote = NonNullable<RelationInput['quote']> & {
  mainNet?: number | null
  leader?: string | null
  leaderPct?: number | null
}
export type BoardDetailRow = Pick<RelationInput, 'code' | 'name'> & Partial<Omit<ViewRow<BoardDetailQuote>, 'code' | 'name'>>

const RANK_COLUMNS = [
  {key: 'name', label: '板块', main: true, left: true},
  {key: 'change', label: '指数涨幅', width: 76, keep: 1},
  {key: 'count', label: '家数', width: 56, keep: 2},
  {key: 'main_net', label: '主力净额', width: 84, keep: 3},
  {key: 'ud', label: '涨/跌', width: 76, keep: 4},
  {key: 'leader', label: '领涨', width: 118, keep: 5, left: true},
] as const
const FUND_COLUMNS = [
  RANK_COLUMNS[0],
  {...RANK_COLUMNS[3], keep: 1},
  {key: 'main_pct', label: '占比', width: 68, keep: 2},
  {...RANK_COLUMNS[1], keep: 3},
  {...RANK_COLUMNS[2], keep: 4},
  RANK_COLUMNS[5],
] as const
const SAMPLE_COLUMNS = [
  RANK_COLUMNS[0],
  {key:'change', label:'中位', width:70, keep:1},
  {key:'deltaPct',label:'变化 pp',width:74,keep:5},
  {key:'rankChange',label:'名次变化',width:72,keep:2},
  {key:'share',label:'上涨占比',width:78,keep:3},
  {key:'count',label:'涨停',width:52,keep:4},
  {key:'relative',label:'相对 pp',width:74,keep:7},
  {key:'deltaRelative',label:'相对变化 pp',width:98,keep:8},
  {key:'amount',label:'成交额',width:94,keep:9},
  {key:'deltaAmount',label:'成交增量',width:94,keep:6},
  {key:'top1Share',label:'首股占比',width:85,keep:10},
  {key:'coverage',label:'有效 / 成分',width:90,keep:11},
] as const
const samplePlan=planColumns(SAMPLE_COLUMNS,{mainMin:100})
// When there is no comparable earlier snapshot, use the space for current facts.
const snapshotColumns = [
  SAMPLE_COLUMNS[0], SAMPLE_COLUMNS[1],
  {key:'indexPct',label:'板块涨幅',width:74,keep:4},
  {...SAMPLE_COLUMNS[4],keep:2}, SAMPLE_COLUMNS[5],
  {...SAMPLE_COLUMNS[11],keep:3}, {...RANK_COLUMNS[3],keep:6},
  SAMPLE_COLUMNS[6], SAMPLE_COLUMNS[8], SAMPLE_COLUMNS[10],
] as const
const snapshotPlan = planColumns(snapshotColumns,{mainMin:100})
const planOf = (columns: readonly TableColSpec[], mainMin: number, withCount: boolean) =>
  planColumns(columns.filter(column => column.key !== 'count' || withCount), {mainMin})
const PLANS = {
  rank: {yes: planOf(RANK_COLUMNS, 120, true), no: planOf(RANK_COLUMNS, 120, false)},
  fund: {yes: planOf(FUND_COLUMNS, 116, true), no: planOf(FUND_COLUMNS, 116, false)},
} as const

interface BoardDetailTableProps {
  aggregate?:boolean
  detail?:(row:BoardDetailRow)=>string
  rows: readonly BoardDetailRow[]
  mode?: 'rank' | 'fund'
  title?: string
  /** 行已由调用方按所需方向排序。 */
  sort?: {ascending: boolean; onToggle: () => void}
  hierarchy?: {onToggle: (code: string) => void}
  selected?: string
  onSelect?: (code: string, name: string) => void
  onOpen?: (code: string, name: string) => void
  rowSuffix?: (name: string) => ReactNode
  /** 在高度由工作台约束时使用统一滚动区。 */
  fill?: boolean
}

function sampleCell(key:string, q: BoardDetailRow['quote']) {
  if(!q)return '—'
  switch(key){
    case 'coverage':return q.expected != null ? q.count+'/'+q.expected : '—'
    case 'indexPct': return fmtPct(q.indexChangePct ?? null)
    case 'main_net': return fmtMoney(q.mainNet ?? null)
    case 'count':return q.ztCount??'—'
    case 'share': case 'top1Share': return q[key]==null?'—':q[key]+'%'
    case 'relative':case 'deltaRelative':case 'deltaPct':case 'rankChange':
      return <span className={dirClass(q[key]??null)}>{fmtSigned(q[key]??null,key==='rankChange'?0:2)}</span>
    case 'amount':case 'deltaAmount':return fmtMoney(q[key]??null)
    default:return fmtPct(q.memberMedianPct ?? null)
  }
}

function cellTone(key: string, q: BoardDetailRow['quote'], aggregate?: boolean): string {
  if (key === 'indexPct') return dirClass(q?.indexChangePct ?? null)
  if (key === 'change') return dirClass((aggregate ? q?.memberMedianPct : q?.indexChangePct) ?? null)
  if (key === 'main_net') return dirClass(q?.mainNet ?? null)
  if (key === 'main_pct') return dirClass(q?.mainPct ?? null)
  return ''
}

function cellValue(key: string, row: BoardDetailRow): ReactNode {
  const q = row.quote
  if (key === 'change') return fmtPct(q?.indexChangePct ?? null)
  if (key === 'main_net') return fmtMoney(q?.mainNet ?? null)
  if (key === 'main_pct') return fmtPct(q?.mainPct ?? null)
  if (key === 'count') return <span className={row.stockCount == null ? 'text-faint' : 'text-muted'}>{stockCountText(row.stockCount)}</span>
  if (key === 'ud') {
    return <><span className="text-up">{q?.upCount ?? '—'}</span><span className="px-0.5 text-faint">/</span><span className="text-down">{q?.downCount ?? '—'}</span></>
  }
  if (key === 'leader' && q?.leader) {
    return (
      <span className="flex min-w-0 items-baseline justify-between gap-1.5">
        <span className="truncate text-fg">{q.leader}</span>
        <span className={cn('num flex-none text-[11px]', dirClass(q.leaderPct ?? null))}>{fmtPct(q.leaderPct ?? null)}</span>
      </span>
    )
  }
  return <span className="text-faint">—</span>
}

export function BoardDetailTable({
  rows, aggregate, detail, mode = 'rank', title = '板块', sort, hierarchy, selected, onSelect, onOpen, rowSuffix, fill = false,
}: BoardDetailTableProps) {
  const {w: panelW} = usePanelContainerSize()
  const [scrollW, setScrollW] = useState(0)
  const tableW = scrollW > 0 ? scrollW : panelW || 640
  const snapshot = aggregate && !rows.some(r=>r.quote?.deltaPct!=null || r.quote?.deltaAmount!=null)
  const plan = snapshot ? snapshotPlan : aggregate ? samplePlan : PLANS[mode][hierarchy ? 'yes' : 'no']
  const visible = plan.visibleAt(tableW)
  const columns = (snapshot ? snapshotColumns : aggregate ? SAMPLE_COLUMNS : mode === 'rank' ? RANK_COLUMNS : FUND_COLUMNS).filter(column => visible.has(column.key))
  const countInline = hierarchy && !visible.has('count')
  const sortTitle = mode === 'fund' ? '切换流入/流出' : aggregate ? '切换中位数升降序' : '切换指数涨幅升降序'
  const table = (
    <table className="tbl" aria-label="板块明细">
      <thead className="sticky top-0 z-(--z-sticky) bg-panel">
        <tr>
          {columns.map(column => {
            const label = column.key === 'name' ? title : column.label
            const sortable = sort && column.key === (mode === 'fund' ? 'main_net' : 'change')
            const left = 'left' in column && column.left
            return (
              <th
                key={column.key}
                data-align={left ? 'left' : undefined}
                aria-sort={sortable ? (sort.ascending ? 'ascending' : 'descending') : undefined}
                title={sortable ? (mode === 'fund' ? (sort.ascending ? '当前：净流出榜（流出最多在前），点击切流入榜' : '当前：净流入榜（流入最多在前），点击切流出榜') : sortTitle) : undefined}
                style={fixedStyle(plan, column.key)}
                className={cn(column.key === 'name' && 'min-w-0', left && 'text-left')}
              >
                {sortable ? (
                  <button type="button" onClick={sort.onToggle} title={sortTitle} className="flex w-full items-center justify-end gap-0.5 whitespace-nowrap font-semibold text-fg">
                    <span>{label}</span>
                    <ArrowDown size={11} className={cn('flex-none text-accent transition-transform duration-200 ease-[var(--ease-snappy)]', sort.ascending && 'rotate-180')} />
                  </button>
                ) : label}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr
            key={row.code}
            aria-selected={onSelect || selected !== undefined ? selected === row.code : undefined}
            title={detail ? detail(row) : onSelect && onOpen ? `点击：成分股与同组日K/分时切到「${row.name}」\n双击：打开「${row.name}」板块看板` : undefined}
            onClick={onSelect && (() => onSelect(row.code, row.name))}
            onDoubleClick={onOpen && (() => onOpen(row.code, row.name))}
            data-row-code={row.code}
            data-depth={row.depth ?? 0}
          >
            <td data-align="left" className="min-w-0 text-left">
              <span className="flex items-center gap-1" style={row.depth ? {paddingLeft: row.depth * 12} : undefined}>
                {hierarchy && row.expandable && (
                  <button
                    type="button"
                    aria-expanded={!!row.expanded}
                    aria-label={`${row.expanded ? '收起' : '展开'}「${row.name}」的下级板块`}
                    title={row.expanded ? '收起下级板块' : '展开下级板块（目录里有、榜单上还没有的也列出来）'}
                    onClick={event => { event.stopPropagation(); hierarchy.onToggle(row.code) }}
                    className="-ml-0.5 grid size-[16px] flex-none place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-fg"
                  >
                    {row.expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  </button>
                )}
                {hierarchy && (row.rank
                  ? <span className="flex-none rounded bg-seg px-1 py-px text-[10px] leading-tight text-muted" data-rank={row.rank} title={`${levelBadge(row.rank)}级板块`}>{levelBadge(row.rank)}</span>
                  : <span className="flex-none rounded px-1 text-[10px] text-faint" data-rank="0" title="不在当前板块目录里，层级与家数未知">未分类</span>)}
                <span className="block truncate font-medium">{row.name}</span>
                {countInline && <span className="flex-none text-[11px] text-faint">· {stockCountText(row.stockCount)}</span>}
                {rowSuffix?.(row.name)}
              </span>
            </td>
            {columns.filter(column => column.key !== 'name').map(column => (
              <td
                key={column.key}
                data-align={'left' in column && column.left ? 'left' : undefined}
                style={fixedStyle(plan, column.key)}
                className={cn(column.key === 'leader' ? 'truncate text-left' : 'num', column.key === 'ud' && 'text-[11px]', cellTone(column.key, row.quote, aggregate))}
              >
                {aggregate ? sampleCell(column.key,row.quote) : cellValue(column.key,row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
  return (
    <div className={cn('min-w-0', fill && 'flex min-h-0 flex-1 flex-col')}>
      {!rows.length ? (
        <p className="flex-1 px-6 py-4 text-center text-[12.5px] text-muted">当前没有可显示的板块。</p>
      ) : fill ? <ScrollArea onWidthChange={setScrollW}>{table}</ScrollArea> : <div className="wb-scroll-x overflow-x-auto">{table}</div>}
    </div>
  )
}
