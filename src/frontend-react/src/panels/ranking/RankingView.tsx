import { useState } from 'react'
import { useDesk, useStocks, useWatch, useSymbol, type Quote } from '../../core/desk'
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
import type { RankField } from './projection'
type Row = Quote & { net?: number; netRatio?: number }
const fields: Partial<Record<RankField, keyof Row>> = {
  price: 'close',
  change_pct: 'pct',
  turnover: 'turn',
  volume_ratio: 'ratio',
  amount: 'amount',
  main_net: 'net',
  main_net_pct: 'netRatio',
}
export function RankingView({ panel }: PanelProps) {
  const watch = panel.type === 'watchlist',
    flow = panel.type === 'fundflow',
    fall = panel.type === 'anomaly'
  const symbol = useSymbol(panel),
    { pick } = useScene()
  const { w } = usePanelContainerSize()
  const [q, search] = useState(String(panel.params?.keyword ?? '')),
    [page, move] = useState(0),
    [menu, show] = useState<AddToWatchTarget | null>(null)
  const [direction, dir] = useState(panel.params?.dir === 'out' ? 'out' : 'in')
  const [order, sort] = useState<{ field: RankField; ascending: boolean }>({
    field: flow ? 'main_net' : fall ? 'change_pct' : 'amount',
    ascending: flow && direction === 'out',
  })
  const quotes = useStocks(!flow),
    saved = useWatch(),
    fund = useDesk<{ rows: Row[] }>('flow', { direction }, flow)
  const feed = flow ? fund : quotes
  const { data } = feed
  if (!data || (watch && !saved.data)) return <PanelEmpty>{feed.error || saved.error || '正在读取行情…'}</PanelEmpty>
  const rows: Row[] = data.rows.filter(
    (r) =>
      (!watch || saved.has(r.code)) &&
      (!fall || (r.fromHigh != null && r.fromHigh <= -5)) &&
      (r.name.includes(q) || r.code.includes(q.toUpperCase())),
  )
  const key = fields[order.field]!
  rows.sort((a, b) =>
    fall
      ? a.fromHigh! - b.fromHigh!
      : a[key] == null
        ? 1
        : b[key] == null
          ? -1
          : (Number(a[key]) - Number(b[key])) * (order.ascending ? 1 : -1),
  )
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 80) - 1))
  const list = rows
    .slice(current * 80, current * 80 + 80)
    .map((r) => ({
      ...r,
      code: normalizeCode(r.code),
      price: r.close ?? null,
      changePct: r.pct ?? null,
      mainNet: r.net,
      mainNetPct: r.netRatio,
      turnover: r.turn,
      volumeRatio: r.ratio,
    }))
  function onChange(field: RankField) {
    if (!fields[field]) return
    sort({ field, ascending: order.field === field ? !order.ascending : false })
    move(0)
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
        ) : (
          <>
            {(['amount', 'change_pct', 'turnover'] as const)
              .slice(0, data.anchor === data.date ? 3 : 2)
              .map((k, i) => (
                <button key={k} aria-pressed={order.field === k} onClick={() => onChange(k)}>
                  {['成交', '涨跌', '换手'][i]}
                  {order.field === k ? (order.ascending ? '↑' : '↓') : ''}
                </button>
              ))}
          </>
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
        supported={
          flow
            ? ['name', 'price', 'change_pct', 'main_net', 'main_net_pct']
            : [
                'name',
                'price',
                'change_pct',
                'amount',
                ...(data.anchor === data.date ? ['turnover', 'volume_ratio'] : []),
              ]
        }
        rows={list}
        viewportWidth={w}
        selectedCode={symbol?.code}
        order={fall ? undefined : { ...order, onChange: flow ? undefined : onChange }}
        emptyText={watch ? '暂无匹配的自选行情 · 右键股票加入自选' : '无符合条件的股票'}
        onSelect={(r) =>
          void execute('link.setSymbol', { link: panelLink(panel), panelId: panel.id, code: r.code, name: r.name })
        }
        onRowContextMenu={(r, e) => {
          e.preventDefault()
          show({ ...r,list:rows,origin:watch?'自选':flow?'资金流向':fall?'异动观察':'行情排行', x: e.clientX, y: e.clientY })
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
          <span className="flex gap-2">
            <button disabled={current === 0} onClick={() => move(current - 1)}>
              ‹
            </button>
            {rows.length ? current * 80 + 1 : 0}–{current * 80 + list.length} / {rows.length}
            <button disabled={(current + 1) * 80 >= rows.length} onClick={() => move(current + 1)}>
              ›
            </button>
          </span>
        }
      />
      {menu && <AddToWatchMenu target={menu} onClose={() => show(null)} />}
    </div>
  )
}
