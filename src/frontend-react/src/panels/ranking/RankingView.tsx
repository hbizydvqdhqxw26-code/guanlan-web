import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useDesk, useStocks, useWatch, useSymbol, tsCode } from '../../core/desk'
import { panelLink } from '../../core/appState'
import { execute } from '../../core/commands'
import { iso } from '../../core/backend'
import { useScene } from '../../core/projection'
import { usePanelContainerSize } from '../../core/panelBox'
import type { PanelProps } from '../../core/panels'
import { PanelFoot, PanelEmpty } from '../../canvas/PanelStates'
import { normalizeCode, fmtMoney } from '../../lib/format'
import { RankingTable } from './RankingTable'
import { AddToWatchMenu, type AddToWatchTarget } from './AddToWatchMenu'
import { SelectMenu } from '../../ui/SelectMenu'
import { PAGE_SIZE, rankRows, stockFields, stockOrder, type Order, type RankField, type Row } from './projection'

const directions = [
  { value: 'desc', label: '降序' },
  { value: 'asc', label: '升序' },
] as const

// The toolbar refresh remounts the workspace. Keep only the view position
// for the lifetime of this panel, without saving it in the user's layout.
const positions = new WeakMap<PanelProps['panel'], { keyword: string; page: number; top: number }>()

export function RankingView({ panel }: PanelProps) {
  const ranking = panel.type === 'ranking',
    watch = panel.type === 'watchlist',
    flow = panel.type === 'fundflow',
    fall = panel.type === 'anomaly'
  const symbol = useSymbol(panel),
    { pick } = useScene()
  const { w } = usePanelContainerSize()
  const [initial] = useState(() => ranking ? positions.get(panel) : undefined)
  const [q, search] = useState(initial?.keyword ?? String(panel.params?.keyword ?? '')),
    [page, move] = useState(initial?.page ?? 0),
    [menu, show] = useState<AddToWatchTarget | null>(null)
  const [direction, dir] = useState(panel.params?.dir === 'out' ? 'out' : 'in')
  const table = useRef<HTMLTableElement>(null)
  const restoreTop = useRef(initial?.top ?? 0)
  const stepping = useRef(false)
  const [scrollWidth, setScrollWidth] = useState(0)
  const [localOrder, sort] = useState<Order>({
    field: flow ? 'main_net' : fall ? 'change_pct' : 'amount',
    ascending: flow && direction === 'out',
  })
  const quotes = useStocks(!flow),
    saved = useWatch(),
    fund = useDesk<{ rows: Row[] }>('flow', { direction }, flow)
  const feed = flow ? fund : quotes
  const { data } = feed
  const options = useMemo(() => stockFields(data?.rows ?? []).filter((x) => ranking || x.value !== 'volume_ratio_rt'), [data, ranking])
  const preferredField = ranking ? panel.params?.field : localOrder.field
  const preferredAsc = ranking ? panel.params?.asc : localOrder.ascending
  const order = ranking || watch ? stockOrder(options, preferredField, preferredAsc) : localOrder
  const { field, ascending } = order
  const supported = useMemo(() => {
    if (flow) return ['name', 'price', 'change_pct', 'main_net', 'main_net_pct']
    const keys = options.map((item) => item.value)
    if (!ranking) return ['name', ...keys.filter((key) => key !== 'float_mv')]
    return ['name', ...keys, ...(data?.rows.some((r) => r.industry) ? ['industry'] : [])]
  }, [flow, ranking, options, data])
  const codes = watch ? saved.data?.codes : undefined
  const rows = useMemo(() => {
    const keyword = q.toUpperCase()
    const filtered = (data?.rows ?? []).filter(
      (r) =>
        (!watch || codes?.includes(tsCode(r.code))) &&
        (!fall || (r.fromHigh != null && r.fromHigh <= -5)) &&
        (r.name.toUpperCase().includes(keyword) || r.code.includes(keyword)),
    )
    return rankRows(filtered, { field, ascending }, fall)
  }, [data, watch, codes, fall, q, field, ascending])
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1))
  const start = current * PAGE_SIZE

  const ready = !!data && (!watch || !!saved.data)
  useLayoutEffect(() => {
    const port = table.current?.parentElement
    if (!port) return
    port.scrollTop = restoreTop.current
    restoreTop.current = 0
  }, [ready, current, q, preferredField, preferredAsc])
  useLayoutEffect(() => {
    const port = table.current?.parentElement
    if (!ranking || !port) return
    return () => {
      positions.set(panel, { keyword: q, page: current, top: port.scrollTop })
    }
  }, [ready, ranking, panel, current, q])
  useLayoutEffect(() => {
    if (!stepping.current) return
    stepping.current = false
    const el = table.current
    const row = el?.querySelector('tr[aria-selected="true"]')
    const port = el?.parentElement
    if (!row || !port || !el.tHead) return
    const { top, bottom } = row.getBoundingClientRect()
    const head = el.tHead.getBoundingClientRect().bottom
    const end = port.getBoundingClientRect().bottom
    if (top < head) port.scrollTop -= head - top
    else if (bottom > end) port.scrollTop += bottom - end
  }, [symbol?.code, current])

  if (!data || (watch && !saved.data)) return <PanelEmpty>{feed.error || saved.error || '正在读取行情…'}</PanelEmpty>
  const list = rows.slice(start, start + PAGE_SIZE).map((r) => ({
    ...r,
    code: normalizeCode(r.code),
    price: r.close ?? null,
    changePct: r.pct ?? null,
    mainNet: r.net,
    mainNetPct: r.netRatio,
    turnover: r.turn,
    volumeRatio: r.ratio,
    volumeRatioRT: r.volume_ratio_rt,
    floatMv: r.float_mv,
  }))

  function changeOrder(next: RankField, asc: boolean) {
    if (ranking) void execute('panel.setParams', { panelId: panel.id, params: { field: next, asc } })
    else sort({ field: next, ascending: asc })
    move(0)
  }
  function select(r: Pick<Row, 'code' | 'name'>) {
    void execute('link.setSymbol', { link: panelLink(panel), panelId: panel.id, code: r.code, name: r.name })
  }
  function step(delta: -1 | 1) {
    const code = symbol && tsCode(symbol.code)
    const index = rows.findIndex((r) => r.code === code)
    const next = index >= 0 ? index + delta : delta > 0 ? start : start + list.length - 1
    if (!rows[next]) return
    stepping.current = true
    move(Math.floor(next / PAGE_SIZE))
    select(rows[next])
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="desk-tools">
        {flow && data.anchor !== data.date && <b className="text-warn">{iso(data.anchor).slice(5)} 收盘</b>}
        {flow ? (
          ['in', 'out'].map((d, i) => (
            <button
              key={d}
              aria-pressed={d === direction}
              onClick={() => {
                dir(d)
                sort({ field: 'main_net', ascending: d === 'out' })
                move(0)
              }}
            >
              {i ? '净流出' : '净流入'}
            </button>
          ))
        ) : fall ? (
          <button className="text-link" onClick={() => pick('从日内高点回落 ≥ 5%', rows)}>
            高点回落 ≥ 5% · {rows.length} 股 ↗
          </button>
        ) : ranking ? (
          options.length > 0 && <>
            <SelectMenu
              ariaLabel="排序字段"
              options={options}
              value={field}
              onChange={(next) => changeOrder(next, next === field && ascending)}
            />
            <SelectMenu
              ariaLabel="排序方向"
              options={directions}
              value={ascending ? 'asc' : 'desc'}
              onChange={(dir) => changeOrder(field, dir === 'asc')}
              menuMinWidth={96}
            />
          </>
        ) : (
          (['amount', 'change_pct', 'turnover'] as const).map((k, i) => supported.includes(k) && (
            <button key={k} aria-pressed={field === k} onClick={() => changeOrder(k, field === k && !ascending)}>
              {['成交', '涨跌', '换手'][i]}
              {field === k ? (ascending ? '↑' : '↓') : ''}
            </button>
          ))
        )}
        <input
          aria-label="筛选行情"
          className="min-w-12 flex-1 rounded-ctl bg-tile px-2 py-1"
          placeholder="名称 / 代码"
          value={q}
          onChange={(e) => {
            search(e.target.value.trim())
            move(0)
          }}
        />
      </div>
      <RankingTable
        supported={supported}
        rows={list}
        viewportWidth={scrollWidth || w}
        onScrollportWidthChange={setScrollWidth}
        tableRef={table}
        onStep={ranking && !menu ? step : undefined}
        selectedCode={symbol?.code}
        order={fall || !field ? undefined : {
          ...order, onChange: flow ? undefined : (key) => changeOrder(key, field === key && !ascending),
        }}
        emptyText={watch ? '暂无匹配的自选行情 · 右键股票加入自选' : '无符合条件的股票'}
        onSelect={select}
        onRowContextMenu={(r, e) => {
          e.preventDefault()
          const origin = watch ? '自选' : flow ? '资金流向' : fall ? '异动观察' : '行情排行'
          show({ ...r, list: rows, origin, x: e.clientX, y: e.clientY })
        }}
        decorateRow={(r) => ({
          title: flow ? '主力净额 ' + fmtMoney(r.net ?? null) : fall ? '最高涨幅 ' + r.peak + '%' : r.code + (r.relative == null ? '' : ' · 相对市场 '+r.relative+'pp') +
            (r.deltaPct == null ? '' : ' · 较 '+data.compareFrom+' 涨幅变化 '+r.deltaPct+'pp · 相对变化 '+r.deltaRelative+'pp · 增量 '+fmtMoney(r.deltaAmount??null)),
          beforeName: fall ? (
            <b className="num text-down">{r.fromHigh}%</b>
          ) : !watch && saved.has(r.code) ? (
            '★ '
          ) : null,
        })}
      />
      <PanelFoot
        left={
          flow
            ? iso(data.anchor) + ' 主力净额 · 前100'
            : fall
              ? '相对日内最高价'
              : watch
                ? '自选 ' + (saved.data?.codes?.length ?? 0) + ' · 仅列有行情标的'
                : data.compareFrom ? '悬停看相对变化 · 基准 '+data.compareFrom : '右键打开行情或加入自选'
        }
        right={
          <span className="mr-2 flex items-center gap-1">
            <button className="size-6 rounded-ctl text-sm hover:bg-tile disabled:opacity-40" aria-label="上一页"
              disabled={current === 0} onClick={() => move(current - 1)}>
              ‹
            </button>
            {rows.length ? start + 1 : 0}–{start + list.length} / {rows.length}
            <button className="size-6 rounded-ctl text-sm hover:bg-tile disabled:opacity-40" aria-label="下一页"
              disabled={start + PAGE_SIZE >= rows.length} onClick={() => move(current + 1)}>
              ›
            </button>
          </span>
        }
      />
      {menu && <AddToWatchMenu target={menu} onClose={() => show(null)} />}
    </div>
  )
}
