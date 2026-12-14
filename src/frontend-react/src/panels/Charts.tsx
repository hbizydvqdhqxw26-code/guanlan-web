import { rankVersion } from '../commands/linkRules'
import { useScene } from '../core/projection'
import { openChart } from './superchart/open'
import type { SymbolRef } from '../core/appState'
function ExpandChart({ symbol, day }: { symbol: SymbolRef; day: string }) {
  const { point } = useScene()
  const target = { code: symbol.code, name: symbol.name || symbol.code }
  return (
    <button className="text-link mr-2" onClick={() => openChart(target, [target], '个股行情', day, point.until)}>
      超级图表 ↗
    </button>
  )
}
import { useState, useMemo } from 'react'
import { useDesk, tsCode, useSymbol } from '../core/desk'
import { useStore } from '../core/store'
import { panelLink, app } from '../core/appState'
import { iso } from '../core/backend'
import { execute } from '../core/commands'
import type { PanelProps } from '../core/panels'
import { FeedGate, PanelEmpty, PanelFoot } from '../canvas/PanelStates'
import { DeskMinute } from '../views/DeskMinute'
import { useConstituents } from './constituents/projection'
import { ConstituentOverlay } from './constituents/ConstituentOverlay'
import { lazy, Suspense } from 'react'
const KlineChartCanvas = lazy(() =>
  import('./klineTemplate/KlineChartCanvas').then((mod) => ({ default: mod.KlineChartCanvas })),
)
import { sourcePeriodGuardOf } from './klineTemplate/klineEngine'
import * as R from './klineTemplate/registry'
import { useKlineTemplate, type KlineTemplateBar, type RequestedAdjust } from './klineTemplate/projection'
function BoardMinute({ panel, bk }: { bk: string } & PanelProps) {
  const feed = useConstituents(bk)
  return (
    <FeedGate feed={feed} loading="读取板块成分…">
      {(page) => (
        <>
          <div className="flex min-h-0 flex-1 flex-col">
            <ConstituentOverlay
              rows={page.rows}
              day={feed.asOf?.slice(0, 10).replaceAll('-', '') ?? null}
              activeCode={null}
              compact
              onPick={(r) =>
                void execute('link.setSymbol', {
                  panelId: panel.id,
                  link: panelLink(panel),
                  code: r.code,
                  name: r.name,
                })
              }
            />
          </div>
          <PanelFoot left={'成分股分时 · 名单 ' + feed.anchor} right="非板块指数" />
        </>
      )}
    </FeedGate>
  )
}
export function MinuteView({ panel }: PanelProps) {
  const sym = useSymbol(panel),
    board = sym?.type === 'sector'
  const code = sym && !board ? tsCode(sym.code) : ''
  const { point, symbolPoint } = useScene()
  return (
    <div className="flex h-full min-h-0 flex-col">
      {board ? (
        <BoardMinute key={sym.code} panel={panel} bk={sym.code} />
      ) : !code ? (
        <PanelEmpty>选择联动标的</PanelEmpty>
      ) : (
        <DeskMinute code={code} name={sym?.name} rank={rankVersion(sym, symbolPoint.asof)} action={sym && <ExpandChart symbol={sym} day={point.date} />} />
      )}
    </div>
  )
}
type BoardBar = KlineTemplateBar & { date: string; vol: number; turn?: number }
const periods = { D: '101', W: '102', M: '103' } as const
export function DayKView({ panel }: PanelProps) {
  const sym = useSymbol(panel),
    board = sym?.type === 'sector' ? sym.code + '.DC' : undefined
  const theme = useStore(app, (s) => s.theme)
  const [p, period] = useState<keyof typeof periods>('D'),
    [adj, adjust] = useState<RequestedAdjust>('none')
  const [studies, set] = useState(() => R.applyPreset('classic'))
  const klt = periods[board ? 'D' : p]
  const chart = useKlineTemplate(board ? null : sym ?? null, klt, adj)
  const sector = useDesk<{ bars: BoardBar[]; source: string }>('kline', { board }, !!board)
  const boardBars = useMemo(() => sector.data?.bars.map((r) => ({
    ...r, day: iso(r.date), volume: r.vol ?? null, turnover: r.turn ?? null,
  })) ?? [], [sector.data])
  const feed = board ? sector : chart
  const bars = board ? boardBars : chart.data?.bars ?? []
  const boardGuard = useMemo(() => sourcePeriodGuardOf('101', false, 'display-only'), [])
  const mode = useMemo(() => (board ? R.applyPreset('naked') : studies), [board, studies])
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="desk-tools">
        {board ? (
          '板块日 K'
        ) : (
          <>
            {(['D', 'W', 'M'] as const).map((v, i) => (
              <button key={v} aria-pressed={p === v} onClick={() => period(v)}>
                {['日', '周', '月'][i]}
              </button>
            ))}
            {!chart.index && (
              <select
                aria-label="复权"
                value={chart.data?.adjust ?? adj}
                onChange={(e) => adjust(e.target.value as RequestedAdjust)}
                className="rounded-ctl bg-tile p-1"
              >
                <option value="none">不复权</option>
                <option value="qfq">前复权</option>
                <option value="hfq">后复权</option>
              </select>
            )}
            <button onClick={() => set(R.applyPreset('classic'))}>经典</button>
            <button onClick={() => set(R.applyPreset('naked'))}>裸 K</button>
          </>
        )}
        <span className="ml-auto truncate text-muted">
          {bars.at(-1)?.day}　{Number.isFinite(bars.at(-1)?.close) ? bars.at(-1)?.close : '—'}
        </span>
      </div>
      <FeedGate<{ date: string; source: string; unfinished?: boolean }> feed={feed} loading="读取历史行情…">
        {(d) =>
          bars.length ? (
            <>
              <div className="relative flex min-h-0 flex-1 flex-col">
                <Suspense fallback={<PanelEmpty>加载图表…</PanelEmpty>}>
                  <KlineChartCanvas
                    symbolName={sym?.name ?? ''}
                    scopeKey={board ?? chart.scope}
                    onLoadOlder={board ? undefined : chart.loadOlder}
                    historyStatus={board ? undefined : chart.historyStatus}
                    klt={klt}
                    bars={bars}
                    std={chart.data?.std ?? []}
                    rows={chart.data?.rows ?? []}
                    periodGuard={chart.data?.periodGuard ?? boardGuard}
                    digits={2}
                    medianTurnover={null}
                    studies={mode}
                    themeKey={theme}
                    onToggleOverlayVisible={(id, v) => set((x) => R.setOverlayVisible(x, id, v))}
                    onToggleOverlaySeries={(id, v) => set((x) => R.toggleOverlaySeries(x, id, v))}
                    onRemoveOverlay={(id) => set((x) => R.removeOverlay(x, id))}
                    onTogglePaneVisible={(id, v) => set((x) => R.setPaneVisible(x, id, v))}
                    onTogglePaneSeries={(id, v) => set((x) => R.togglePaneSeries(x, id, v))}
                    onMovePane={(id, v) => set((x) => R.movePane(x, id, v))}
                    onRemovePane={(id) => set((x) => R.removePane(x, id))}
                  />
                </Suspense>
              </div>
              <PanelFoot
                left={board && sector.data && sector.data.anchor !== d.date ? '仅至上个收盘日 ' + iso(sector.data.anchor) :
                  <span title={chart.data?.partialNote}>
                    {chart.data && chart.data.adjust !== chart.data.requestedAdjust && <b className="text-warn">因子未知 · 不复权　</b>}
                    {(d.unfinished ? '末柱未完成 · ' : '') + d.source}
                  </span>}
                right={
                  <>
                    {sym && !board && <ExpandChart symbol={sym} day={d.date} />}
                    {bars.length} 根 ·{' '}
                    <a
                      href="https://www.tradingview.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      title="TradingView Lightweight Charts™ Copyright (с) 2025 TradingView, Inc. https://www.tradingview.com/"
                    >
                      TradingView
                    </a>
                  </>
                }
              />
            </>
          ) : (
            <PanelEmpty>暂无历史行情</PanelEmpty>
          )
        }
      </FeedGate>
    </div>
  )
}
