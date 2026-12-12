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
import { MinuteChart } from '../views/MinuteChart'
import { useConstituents } from './constituents/projection'
import { ConstituentOverlay } from './constituents/ConstituentOverlay'
import { lazy, Suspense } from 'react'
const KlineChartCanvas = lazy(() =>
  import('./klineTemplate/KlineChartCanvas').then((mod) => ({ default: mod.KlineChartCanvas })),
)
import { sourcePeriodGuardOf } from './klineTemplate/klineEngine'
import * as R from './klineTemplate/registry'
import type { KlineTemplateBar } from './klineTemplate/projection'
type Tick = { time: string; close: number; avg?: number; vol?: number }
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
  const feed = useDesk<{ rows: Tick[]; prev: number; source: string }>('minute', { code }, !!code)
  return (
    <div className="flex h-full min-h-0 flex-col">
      {board ? (
        <BoardMinute key={sym.code} panel={panel} bk={sym.code} />
      ) : !code ? (
        <PanelEmpty>选择联动标的</PanelEmpty>
      ) : (
        <FeedGate feed={feed} loading="读取分时…">
          {(d) =>
            d.rows?.length && d.prev > 0 ? (
              <>
                <MinuteChart
                  series={{
                    date: iso(d.date),
                    preClose: d.prev,
                    points: d.rows.map((r) => ({
                      t: r.time,
                      price: r.close,
                      avg: r.avg ?? null,
                      volume: r.vol ?? null,
                    })),
                  }}
                  label={sym?.name}
                  seriesKey={code}
                  fill
                />
                <PanelFoot
                  left={iso(d.date) + ' ' + d.rows.at(-1)?.time}
                  right={
                    <>
                      {sym && <ExpandChart symbol={sym} day={d.date} />}
                      {d.source + ' · ' + d.rows.length + ' 点'}
                    </>
                  }
                />
              </>
            ) : (
              <PanelEmpty>该日缺少有效分时或昨收</PanelEmpty>
            )
          }
        </FeedGate>
      )}
    </div>
  )
}
type Bar = KlineTemplateBar & {
  date: string
  vol: number
  turn?: number
  vol5?: number
  vol10?: number
  dif?: number
  dea?: number
  macd?: number
  k?: number
  d?: number
  j?: number
}
const periods = { D: '101', W: '102', M: '103' } as const
export function DayKView({ panel }: PanelProps) {
  const sym = useSymbol(panel),
    board = sym?.type === 'sector' ? sym.code + '.DC' : undefined
  const code = sym && !board ? tsCode(sym.code) : undefined
  const index = code === '000001.SH'
  const theme = useStore(app, (s) => s.theme)
  const [p, period] = useState<keyof typeof periods>('D'),
    [adj, adjust] = useState('raw')
  const [studies, set] = useState(() => R.applyPreset('classic'))
  const klt = periods[board ? 'D' : p]
  const feed = useDesk<{ bars: Bar[]; source: string; note?: string; unfinished?: boolean }>(
    'kline',
    board ? { board } : { code, period: p, adj: index ? 'raw' : adj },
    !!sym,
  )
  const bars = useMemo(
    () =>
      feed.data?.bars?.map((r) => ({ ...r, day: iso(r.date), volume: r.vol ?? null, turnover: r.turn ?? null })) ??
      [],
    [feed.data],
  )
  const std = useMemo(
    () =>
      bars.map((r) => ({
        boll_mid: null,
        boll_upper: null,
        boll_lower: null,
        vol_ma5: r.vol5 ?? null,
        vol_ma10: r.vol10 ?? null,
        macd_dif: r.dif ?? null,
        macd_dea: r.dea ?? null,
        macd_hist: r.macd ?? null,
        kdj_k: r.k ?? null,
        kdj_d: r.d ?? null,
        kdj_j: r.j ?? null,
      })),
    [bars],
  )
  const guard = useMemo(() => sourcePeriodGuardOf(klt, false, 'display-only'), [klt])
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
            {!index && (
              <select
                aria-label="复权"
                value={adj}
                onChange={(e) => adjust(e.target.value)}
                className="rounded-ctl bg-tile p-1"
              >
                <option value="raw">不复权</option>
                <option value="qfq">前复权</option>
                <option value="hfq">后复权</option>
              </select>
            )}
            <button onClick={() => set(R.applyPreset('classic'))}>经典</button>
            <button onClick={() => set(R.applyPreset('naked'))}>裸 K</button>
          </>
        )}
        <span className="ml-auto truncate text-muted">
          {bars.at(-1)?.day}　{bars.at(-1)?.close}
        </span>
      </div>
      <FeedGate feed={feed} loading="读取历史行情…">
        {(d) =>
          bars.length ? (
            <>
              <div className="relative flex min-h-0 flex-1 flex-col">
                <Suspense fallback={<PanelEmpty>加载图表…</PanelEmpty>}>
                  <KlineChartCanvas
                    symbolName={sym?.name ?? ''}
                    scopeKey={board ?? code}
                    klt={klt}
                    bars={bars}
                    std={std}
                    rows={[]}
                    periodGuard={guard}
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
                left={board && d.anchor !== d.date ? '仅至上个收盘日 ' + iso(d.anchor) : (d.unfinished ? '末柱未完成 · ' : '') + d.source}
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
