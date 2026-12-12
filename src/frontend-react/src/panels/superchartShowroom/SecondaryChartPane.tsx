import {useScene} from '../../core/projection'
import {useEffect, useMemo, useState} from 'react'
import {Maximize2, Minimize2, Search, X} from 'lucide-react'
import type {SymbolRef} from '../../core/appState'
import {FeedGate} from '../../canvas/PanelStates'
import {priceDigits} from '../../lib/format'
import {PopoverPanel} from '../../ui/HoverCard'
import {Segmented} from '../../ui/Segmented'
import {periodTitle, supportsLivePeriod, type Period} from '../dayk/period'
import {useKlineTemplate, type RequestedAdjust} from '../klineTemplate/projection'
import {
  applyProPreset,
  moveProPane,
  removeProOverlay,
  removeProPane,
  setProOverlayVisible,
  setProPaneVisible,
  toggleProOverlaySeries,
  toggleProPaneSeries,
  type CandleStyle,
  type PriceScaleModeId,
  type ProChartStudyState,
} from './extendedIndicators'
import type {LiveSearchItem} from './liveMarketApi'
import {searchSuperchartSymbols} from './marketSearch'
import type {WatchItem} from './RightDrawer'
import {SuperchartCanvas} from './SuperchartCanvas'

// 多图副窗格（支持左右双图 / 上下双图 / 2×2 四宫格）：
//  - 完整响应观潮式 3 项联动开关（同步标的 / 同步周期 / 十字线联动）；
//  - 同步响应回放截止日（replayDay）：左日 K + 右周 K / 60 分严格截断防泄漏未来；
//  - 支持单窗格一键最大化 / 还原；
//  - 非同步标的且真实行情模式下支持搜索全市场任意 A 股切换。

const SUB_PERIODS: readonly {value: Period; label: string}[] = [
  {value: '15', label: '15分'},
  {value: '60', label: '60分'},
  {value: '101', label: '日'},
  {value: '102', label: '周'},
  {value: '103', label: '月'},
]

const COMPACT_PERIODS: readonly {value: Period; label: string}[] = [
  {value: '15', label: '15分'},
  {value: '60', label: '60分'},
  {value: '101', label: '日'},
  {value: '102', label: '周'},
]

export function SecondaryChartPane({
  paneLabel,
  symbol,
  universe,
  adjust,
  themeKey,
  candleStyle = 'candle',
  priceScaleMode = 'normal',
  autoScale = true,
  showPriceLine = true,
  showCountdown = false,
  showGrid = true,
  defaultKlt = '102',
  syncSymbol,
  syncPeriod,
  syncedKlt,
  cursorSyncDay,
  replayDay = null,
  liveMarket = false,
  compact = false,
  maximized = false,
  onToggleMaximize,
  onChangeLocalSymbol,
  onHoverDayChange,
  onClose,
}: {
  paneLabel?: string
  symbol: SymbolRef
  universe: readonly WatchItem[]
  adjust: RequestedAdjust
  themeKey: string
  candleStyle?: CandleStyle
  priceScaleMode?: PriceScaleModeId
  autoScale?: boolean
  showPriceLine?: boolean
  showCountdown?: boolean
  showGrid?: boolean
  defaultKlt?: Period
  syncSymbol: boolean
  syncPeriod: boolean
  syncedKlt: Period
  cursorSyncDay: string | null
  replayDay?: string | null
  liveMarket?: boolean
  compact?: boolean
  maximized?: boolean
  onToggleMaximize?: () => void
  onChangeLocalSymbol?: (item: WatchItem) => void
  onHoverDayChange?: (dayKey: string | null) => void
  onClose?: () => void
}) {
  const {point:searchPoint}=useScene()
  const [localKlt, setLocalKlt] = useState<Period>(defaultKlt)
  const [studies, setStudies] = useState<ProChartStudyState>(() => applyProPreset('classic'))
  const [searchQ, setSearchQ] = useState('')
  const [remoteHits, setRemoteHits] = useState<LiveSearchItem[]>([])
  const activeKlt = syncPeriod ? syncedKlt : localKlt
  const periodSupported = supportsLivePeriod(symbol.code, activeKlt)

  const feed = useKlineTemplate(symbol, activeKlt, adjust,studies)
  const digits = priceDigits(symbol.code)

  useEffect(() => {
    const q = searchQ.trim()
    if (!liveMarket || !q) {
      setRemoteHits([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      void searchSuperchartSymbols(q,searchPoint)
        .then(hits => { if (alive) setRemoteHits(hits) })
        .catch(() => { if (alive) setRemoteHits([]) })
    }, 180)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [liveMarket, searchQ])

  const localHits = useMemo(() => {
    const q = searchQ.trim().toLowerCase()
    if (!q) return universe
    return universe.filter(u => u.name.toLowerCase().includes(q) || u.code.toLowerCase().includes(q))
  }, [universe, searchQ])

  return (
    <section
      aria-label={`副图窗格 ${symbol.name ?? symbol.code}`}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-panel"
    >
      <div className="flex h-[30px] flex-none items-center justify-between gap-1.5 border-b border-line-soft bg-tile/55 px-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          {paneLabel && (
            <span className="flex-none rounded bg-panel px-1 py-px text-[10px] font-medium text-faint ring-1 ring-line-soft">
              {paneLabel}
            </span>
          )}
          {!syncSymbol && onChangeLocalSymbol ? (
            <PopoverPanel
              ariaLabel="切换此窗格标的"
              align="start"
              width={248}
              trigger={({toggle, ref}) => (
                <button
                  ref={ref}
                  type="button"
                  onClick={toggle}
                  className="inline-flex h-5 max-w-[144px] items-center gap-1 rounded-[5px] border border-field-line bg-panel px-1.5 text-[11px] font-medium text-fg hover:bg-hover"
                >
                  <Search size={10} className="flex-none text-faint" />
                  <span className="truncate">{symbol.name ?? symbol.code}</span>
                </button>
              )}
            >
              {close => (
                <div className="flex flex-col gap-1.5">
                  <input
                    autoFocus
                    type="text"
                    value={searchQ}
                    onChange={e => setSearchQ(e.target.value)}
                    placeholder={liveMarket ? '搜索全市场代码/名称…' : '筛选自选标的…'}
                    className="field h-7 w-full px-2 text-[11.5px]"
                  />
                  <div className="max-h-[210px] overflow-y-auto">
                    {localHits.map(u => (
                      <button
                        key={u.code}
                        type="button"
                        onClick={() => {
                          onChangeLocalSymbol(u)
                          setSearchQ('')
                          close()
                        }}
                        className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-left text-[11.5px] text-fg hover:bg-hover"
                      >
                        <span className="truncate font-medium">{u.name}</span>
                        <span className="num text-[10px] text-faint">{u.code.toUpperCase()}</span>
                      </button>
                    ))}
                    {liveMarket && remoteHits.length > 0 && (
                      <>
                        <div className="px-2 pt-1 text-[10px] text-faint">全市场搜索结果</div>
                        {remoteHits
                          .filter(r => !localHits.some(l => l.code.toLowerCase() === r.code.toLowerCase()))
                          .map(r => (
                            <button
                              key={r.code}
                              type="button"
                              onClick={() => {
                                onChangeLocalSymbol({
                                  code: r.code,
                                  name: r.name,
                                  kind: r.kind,
                                  price: null,
                                  pct: null,
                                })
                                setSearchQ('')
                                close()
                              }}
                              className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-left text-[11.5px] text-fg hover:bg-hover"
                            >
                              <span className="truncate font-medium">{r.name}</span>
                              <span className="num text-[10px] text-faint">{r.code.toUpperCase()}</span>
                            </button>
                          ))}
                      </>
                    )}
                  </div>
                </div>
              )}
            </PopoverPanel>
          ) : (
            <span className="truncate font-semibold text-fg">{symbol.name ?? symbol.code}</span>
          )}
          <span className="num hidden truncate text-[10px] text-faint sm:inline">
            {symbol.code.toUpperCase()} · {periodTitle(activeKlt)}
          </span>
          {replayDay && (
            <span className="num flex-none rounded bg-row-on px-1 py-px text-[10px] font-medium text-accent">
              回放 ≤ {replayDay}
            </span>
          )}
        </div>

        <div className="flex flex-none items-center gap-1">
          {syncPeriod ? (
            <span className="rounded bg-row-on px-1.5 py-0.5 text-[10px] text-accent">
              同步 · {periodTitle(activeKlt)}
            </span>
          ) : (
            <Segmented
              ariaLabel="副窗格周期"
              value={localKlt}
              options={compact ? COMPACT_PERIODS : SUB_PERIODS}
              onChange={setLocalKlt}
            />
          )}
          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              className="ib h-5 w-5"
              title={maximized ? '还原多图布局' : '单窗格临时最大化'}
              aria-label={maximized ? '还原窗格' : '最大化此窗格'}
            >
              {maximized ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="ib h-5 w-5"
              title="切回单图布局"
              aria-label="关闭副窗格"
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {!periodSupported ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center text-[11.5px] text-muted">
            <span>{symbol.name ?? symbol.code} 暂不支持 {periodTitle(activeKlt)}</span>
            <span className="text-[10.5px] text-faint">北交所标的当前仅支持日 / 周 / 月线，请切换窗格周期</span>
          </div>
        ) : (
        <FeedGate feed={feed} loading="正在加载窗格 K 线…">
          {data => {
            // 回放模式严格按完整时间戳截断（支持分钟 HH:MM 与日线，防副窗格泄漏未来行情）
            const hasTimeCut = Boolean(replayDay && replayDay.length > 10)
            const cutDay = replayDay ? replayDay.slice(0, 10) : null
            const slicedBars = replayDay
              ? data.bars.filter(b => {
                  const stamp = b.time ? `${b.day} ${b.time}` : b.day
                  if (hasTimeCut && b.time) return stamp <= replayDay
                  return b.day.slice(0, 10) <= cutDay!
                })
              : data.bars
            const slicedRows = replayDay ? data.rows.slice(0, slicedBars.length) : data.rows

            return slicedBars.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[11.5px] text-muted">
                {replayDay ? `${replayDay} 之前暂无该周期 K 线` : '当前周期暂无已完成 K 线'}
              </div>
            ) : (
              <SuperchartCanvas
                symbolName={symbol.name ?? symbol.code}
                klt={activeKlt}
                bars={slicedBars}
                rows={slicedRows} lines={data.series}
                periodGuard={data.periodGuard}
                digits={digits}
                studies={studies}
                themeKey={themeKey}
                candleStyle={candleStyle}
                priceScaleMode={priceScaleMode}
                autoScale={autoScale}
                showPriceLine={showPriceLine}
                showCountdown={showCountdown}
                showGrid={showGrid}
                replayActive={Boolean(replayDay)}
                onLoadOlder={replayDay ? undefined : (feed as {loadOlder?: (cause?: 'gesture' | 'retry' | 'automatic') => void}).loadOlder}
                historyStatus={replayDay ? undefined : (feed as {historyStatus?: 'loading' | 'done' | 'retry'}).historyStatus}
                cursorSyncDay={cursorSyncDay}
                onHoverDayChange={onHoverDayChange}
                onToggleOverlayVisible={(id, visible) =>
                  setStudies(prev => setProOverlayVisible(prev, id, visible))
                }
                onToggleOverlaySeries={(id, key) =>
                  setStudies(prev => toggleProOverlaySeries(prev, id, key))
                }
                onRemoveOverlay={id => setStudies(prev => removeProOverlay(prev, id))}
                onTogglePaneVisible={(id, visible) =>
                  setStudies(prev => setProPaneVisible(prev, id, visible))
                }
                onTogglePaneSeries={(id, key) =>
                  setStudies(prev => toggleProPaneSeries(prev, id, key))
                }
                onMovePane={(id, dir) => setStudies(prev => moveProPane(prev, id, dir))}
                onRemovePane={id => setStudies(prev => removeProPane(prev, id))}
              />
            )
          }}
        </FeedGate>
        )}
      </div>
    </section>
  )
}
