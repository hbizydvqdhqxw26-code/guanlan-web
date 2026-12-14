import {BulkWatchlistPicker, EditDialog} from '../watchlist/Actions'
import { useLayoutEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { chartSelection, type Target } from './open'
import { SuperchartShowroomView } from '../superchartShowroom/SuperchartShowroomView'
import type { WatchItem, RightDrawerWidgetDef } from '../superchartShowroom/RightDrawer'
import { get, iso } from '../../core/backend'
import { useStore } from '../../core/store'
import { useStocks, useWatch, tsCode } from '../../core/desk'
import { useScene } from '../../core/projection'
import { app, panelLink } from '../../core/appState'
import type { PanelProps } from '../../core/panels'
import { execute } from '../../core/commands'
import { requestCloseMaximized } from '../../core/maximize'
import { useFeed } from '../../core/feed'
import { DeskMinute } from '../../views/DeskMinute'
import { FeedGate } from '../../canvas/PanelStates'
import { normalizeCode, fmtPct, dirClass } from '../../lib/format'
import { showToast } from '../../core/toast'

function Minute({ code, name }: Target) {
  return (
    <div className="h-full flex flex-col">
      <DeskMinute code={tsCode(code)} name={name} />
    </div>
  )
}
function Book({ code }: { code: string }) {
  const { snapshot, point } = useScene()
  const active = !!snapshot.data?.live && !point.until && snapshot.data.phase === '盘中'
  type Depth = { date: string; time: string; ask: number[][]; bid: number[][]; source: string }
  const feed = useFeed<Depth>(
    active ? 'web:chart:depth:' + code + point.asof : null,
    async () => {
      const d = await get<Depth>('book', { code: tsCode(code) })
      if (d.date !== point.date) throw new Error('盘口日期与观察日不符')
      return { data: d }
    },
    () => 0,
  )
  if (!active) return <div className="p-4 text-muted">仅在当日交易时段展示最新五档。历史行情无法还原委托队列。</div>
  return (
    <FeedGate feed={feed} loading="读取盘口…">
      {(d) => (
        <div className="p-3 num">
          {[...d.ask, ...d.bid].map(([price, vol], i) => (
            <div key={i} className="grid grid-cols-3 py-1">
              <span>{i < 5 ? '卖' + (5 - i) : '买' + (i - 4)}</span>
              <span>{price || '—'}</span>
              <span>{vol}</span>
            </div>
          ))}
          <p>
            {d.source} · 独立时点 {d.time}
          </p>
        </div>
      )}
    </FeedGate>
  )
}
export default function ChartHost() {
  const sel = useStore(chartSelection, (s) => s)!
  return <ChartView sel={sel} />
}

type ChartProps = Partial<PanelProps> & { sel: NonNullable<ReturnType<typeof chartSelection.get>> }

export function ChartView({ sel, panel, maximized }: ChartProps) {
  const { point, blind } = useScene()
  const watch = useWatch(!blind),
    stocks = useStocks(!blind)
  const theme = useStore(app, (s) => s.theme + '-' + s.upDown)
  const quotes = useMemo(() => new Map(stocks.data?.rows.map((r) => [normalizeCode(r.code), r])), [stocks.data])
  const from = (item: Target): WatchItem => {
    const q = quotes.get(item.code)
    return { ...item, name: q?.name || item.name, kind: '个股', price: q?.close ?? null, pct: q?.pct ?? null }
  }
  const detached = !panel && ((sel.day && sel.day !== point.date) || sel.until !== point.until || blind !== (sel.title === '盲训'))
  const list = useMemo(
    () => (detached ? [from({ code: sel.code, name: sel.code })] : sel.list.map(from)),
    [sel, quotes, detached],
  )
  const idx = list.findIndex((r) => r.code === sel.code)
  const selected = list[idx]!
  const symbol = useMemo(
    () => ({ code: selected.code, name: selected.name, type: 'stock' as const }),
    [selected.code, selected.name],
  )
  const starred = useMemo(() => new Set((watch.data?.codes ?? []).map((c) => normalizeCode(c))), [watch.data])
  const select = (item: Target) => {
    if (!item) return
    if (panel) {
      void execute('link.setSymbol', { panelId: panel.id, link: panelLink(panel), code: item.code, name: item.name })
      return
    }
    chartSelection.set({
      ...sel,
      code: item.code,
      list: sel.list.some((r) => r.code === item.code) ? sel.list : [...sel.list, { code: item.code, name: item.name }],
    })
  }
  useLayoutEffect(() => {
    if (detached)
      chartSelection.set({
        code: sel.code,
        list: [{ code: selected.code, name: selected.name }],
        title: blind ? '盲训' : '个股',
        day: point.date,
        until: point.until,
      })
  }, [point.date, point.until, sel, selected, detached, blind])
  const widgets: RightDrawerWidgetDef[] = [
    { id: 'watchlist', label: '来源名单', render: (ctx) => ctx.defaultWatchlist },
    {
      id: 'saved',
      label: '自选',
      render: () => (
        <div className="overflow-auto h-full">
          {[...starred].map((code) => {
            const r = from({ code, name: code })
            return (
              <button key={code} onClick={() => select(r)} className="flex justify-between w-full p-2 hover:bg-hover">
                <span>{r.name}</span>
                <span className={dirClass(r.pct)}>{fmtPct(r.pct)}</span>
              </button>
            )
          })}
          {starred.size === 0 && <span className="p-3">自选暂无标的</span>}
        </div>
      ),
    },
    { id: 'overview', label: '概览', render: (ctx) => ctx.defaultOverview },
    { id: 'intraday', label: '分时', render: () => <Minute {...selected} /> },
    { id: 'book', label: '盘口', render: () => <Book code={sel.code} /> },
  ]
  const [star,setStar]=useState<{code:string;remove:boolean}>()
  const [signalIndex,chooseSignal]=useState(0)
  const signals=(!panel && !blind && !detached)?sel.signals:undefined
  const signal=signals?.[signalIndex]
  const chart = (
    <>
    <SuperchartShowroomView
      key={blind ? 'blind' : 'market'}
      embedded
      screenSignal={signal}
      liveMarket
      maximized={maximized}
      onToggleFullscreen={panel ? () => {
        if (maximized) requestCloseMaximized()
        else void execute('panel.maximize', { panelId: panel.id })
      } : undefined}
      symbol={symbol}
      themeKey={theme}
      universe={list}
      starredCodes={starred}
      onToggleStar={(code) =>
        blind ? showToast('盲训中已隔离自选') : setStar({code:tsCode(code),remove:!!watch.has(code)})
      }
      onChangeSymbol={select}
      onOpenStockContext={select}
      onAddToUniverse={panel ? undefined : select}
      drawerWidgets={widgets}
      defaultTopWidgetId="watchlist"
      defaultBottomWidgetId="overview"
    />
    {star&&!blind&&(star.remove?<EditDialog edit={{title:'移出全部自选',note:'同时解除所有固定分组关系。',change:{op:'remove',codes:[star.code],name:star.code}}} close={()=>setStar(undefined)}/>:<BulkWatchlistPicker pick={{codes:[star.code],title:'加入自选 · '+star.code}} close={()=>setStar(undefined)}/>)}
    </>
  )
  if (panel) return chart
  return (
    <section className="absolute inset-0 z-[40] bg-base text-fg flex flex-col" data-superchart="">
      <div className="flex items-center gap-3 border-b border-line px-3 py-1 bg-panel">
        <button className="btn inline-flex items-center gap-1" onClick={() => chartSelection.set(null)}>
          <X size={14} /> 返回工作台
        </button>
        <b>超级图表</b>
        <span className="truncate max-w-80">{blind ? '盲训' : sel.title}</span>
        <button className="btn" aria-label="上一只" disabled={idx <= 0} onClick={() => select(list[idx - 1]!)}>
          <ChevronLeft size={14} />
        </button>
        <span className="num" data-chart-position>
          {idx + 1} / {list.length}
        </span>
        <button
          className="btn"
          aria-label="下一只"
          disabled={idx + 1 >= list.length}
          onClick={() => select(list[idx + 1]!)}
        >
          <ChevronRight size={14} />
        </button>
        <b data-chart-code={sel.code}>
          {selected.name} · {tsCode(sel.code)}
        </b>
        <span className="text-muted">↑ ↓ 切换</span>
        {!!signals?.length && <label className="inline-flex min-w-0 items-center gap-2 text-accent">
          选股信号
          <select className="bg-panel max-w-48" aria-label="选股信号" value={signalIndex} onChange={e=>chooseSignal(Number(e.target.value))}>
            {signals.map((x,i)=><option key={i} value={i}>{x.label}</option>)}
            <option value={-1}>关闭信号</option>
          </select>
        </label>}
        {blind && <span className="ml-auto num">{iso(point.date)} · {point.until || '收盘'}　历史盲训</span>}
      </div>
      <div className="flex-1 min-h-0 bg-panel">{chart}</div>
    </section>
  )
}
