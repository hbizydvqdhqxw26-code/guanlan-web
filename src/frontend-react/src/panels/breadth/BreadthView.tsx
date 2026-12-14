import {useScene,useCycle,useMetrics,usePulse,useOverview,useBreadthHistory} from '../../core/projection'
import {useMemo, useState} from 'react'
import {FeedRetryNote, PanelEmpty, PanelFoot, PanelStatusBar} from '../../canvas/PanelStates'
import {MetricCell} from '../../components/MetricCell'
import {metricRows, type MetricRow} from '../../core/indicators'
import {usePanelContainerSize} from '../../core/panelBox'
import {pulseSeries} from '../../core/pulseSeries'
import {cn} from '../../lib/cn'
import {dirClass, shortError, shortStamp} from '../../lib/format'
import {ScrollArea} from '../../ui/ScrollArea'
import {MeterBar, SegmentedBar} from '../../views/Bars'
import {BreadthHeatStrip} from '../../views/BreadthHeatStrip'
import {DistributionStrip} from '../../views/DistributionStrip'
import {StackedSeries} from '../../views/StackedSeries'
import {

  countsOf,
  historyCount,


  sampleOf,
  toDistributionBins,
  toHeatDays,
  totalOf,

} from './model'

// 涨跌分布：上涨/下跌/中位数与历史分位 + 竖向 11 档直方图（叠上日收盘轮廓）+ 分市场上涨占比 + 近 10 日热力带 + 盘中上涨家数曲线。
// 未知与 0 分开：缺字段写「—」且不画占比条；历史缺失记录不补 0。

const n = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('zh-CN'))

/** 今日值的语义色（MetricCell 的 tone）：TradingView 信息层次——大字计数归主墨，变化量与带正负号的中位数才着方向色。 */
export function countTone(row: MetricRow): string {
  if (row.id === 'up_count' || row.id === 'down_count') return 'text-fg'
  if (row.id === 'flat_count') return 'text-muted'
  return dirClass(row.value)
}

export function BreadthView() {
  const overview = useOverview()
  const history = useBreadthHistory()
  const prevFeed = useMetrics()
  const pulse = usePulse()
  const {pick,snapshot} = useScene()
  const cycle = useCycle()
  const phase=snapshot.data?.live?'continuous':'close'
  const [pickedBin, setPickedBin] = useState<string | null>(null)
  const panelBox = usePanelContainerSize()
  const bodyH = panelBox.h > 0 ? panelBox.h : 460

  // 随容器高度按比例分配纵向余量给 11 档直方图与盘中曲线，避免高容器底部大片留白或撑出中段空洞
  const extraH = Math.max(0, bodyH - 516)
  const distH = Math.min(240, 62 + Math.round(extraH * 0.38))
  const pulseH = Math.min(180, 40 + Math.round(extraH * 0.28))

  const ov = overview.data
  const counts = countsOf(ov)
  const sample = sampleOf(ov, counts)
  const total = totalOf(counts)
  const bins = ov?.bins ?? []
  const days = history.data ?? []
  const metrics = metricRows(prevFeed.data, 'breadth')

  const prevRow = !snapshot.data?.estimated ? cycle.data?.rows[1] : null
  const prevShare = prevRow?.red
  const market = snapshot.data?.market
  const prevBins = market?.binSource || market?.binSample != null ? null : prevRow?.bins?.map(b=>b.count)??null
  const binSample = market?.binSample ?? market?.traded
  const scope = bins.length && market && (market.binSource || market.binSample != null)
    ? [market.binSource, market.binSample != null ? '局部统计' : '', `分档 ${n(binSample)}/${n(market.traded)}`].filter(Boolean).join(' · ')
    : ''
  const uplinePts = useMemo(() => pulseSeries(pulse.data?.today, 'up'), [pulse.data?.today])
  const prevUplinePts = useMemo(() => pulseSeries(pulse.data?.prev, 'up'), [pulse.data?.prev])
  const distBins = useMemo(() => toDistributionBins(bins, prevBins), [bins, prevBins])
  const selected = distBins.find(b => b.key === pickedBin)
  const heatDays = useMemo(() => toHeatDays(days), [days])
  const shIndexPct = ov?.indices.find(i => i.code === 'sh000001')?.changePct ?? null

  if (!ov) {
    const histFoot = history.data?.length
      ? `本地历史 ${history.data.length} 日`
      : history.quality === 'loading'
        ? '正在取历史…'
        : '历史未取到'
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 原始报错进悬停说明：正文只说结果，重试状态由面板顶部给出 */}
        <PanelEmpty>{overview.quality === 'error' ? <span title={overview.error ?? undefined}>涨跌分布未取到</span> : overview.building ?? '正在取涨跌分布…'}</PanelEmpty>
        <PanelFoot left={overview.building ? '在建' : overview.quality === 'loading' ? '加载中' : '未取到'} right={histFoot} />
      </div>
    )
  }

  const missingQuotes =
    ov.universe != null && ov.quoted != null && ov.universe > ov.quoted ? ov.universe - ov.quoted : 0
  const showBanner = overview.quality === 'error' || (!!overview.error && !counts.known)
  // 核心三指标（上涨 / 下跌 / 中位数）为主角，平盘在涨跌比与占比条中保留不抢视觉层级
  const heroMetrics = metrics.filter(m => m.id !== 'flat_count')
  const ratioVal = ov.ratio

  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-hidden">
      {showBanner && (
        <PanelStatusBar tone={overview.quality === 'error' ? 'stale' : 'partial'} asOf={shortStamp(ov.date, ov.asOf)}>
          {overview.quality === 'error'
            ? <>本次未更新：{shortError(overview.error, 80)}<FeedRetryNote feed={overview} /></>
            : shortError(overview.error, 80)}
        </PanelStatusBar>
      )}
      {!showBanner && !!overview.error && missingQuotes > 0 && (
        <PanelStatusBar tone="info">
          {missingQuotes} 只未取得有效报价，未计入样本（覆盖 {n(ov.quoted)}/{n(ov.universe)}）
        </PanelStatusBar>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <ScrollArea>
          <div className="flex min-h-full flex-col gap-2 px-3.5 py-1.5">
            {/* 核心三读数 + 涨跌比对照 + 涨平跌占比条（叠上日收盘刻度） */}
            <section className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 @[440px]:grid-cols-4">
                {heroMetrics.map(m => (
                  <button type="button" className="min-w-0 text-left hover:bg-hover" key={m.id} data-metric={m.id} onClick={()=>pick(m.label,m.id==='up_count'?'up':m.id==='down_count'?'down':'all')}><MetricCell row={m} size="lg" layout="tile" tone={countTone(m)} showPosition /></button>
                ))}
                <div className="flex min-w-0 flex-col justify-between">
                  <span className="text-[11px] leading-[15px] text-muted">涨跌比 · 涨停/跌停</span>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className={cn('num text-[18px] leading-[22px] font-semibold', ratioVal == null ? 'text-faint' : 'text-fg')}>
                      {ratioVal == null ? '—' : ratioVal.toFixed(2)}
                    </span>
                    <span className="num text-[11px] text-muted">
                      <b className="font-medium text-up">{n(ov.limitUp)}</b>/<b className="font-medium text-down">{n(ov.limitDown)}</b>
                    </span>
                  </div>
                  <span
                    className="num text-[11px] leading-[14px] text-faint"
                    title={missingQuotes > 0 ? `覆盖 ${n(ov.quoted)}/${n(ov.universe)}，${missingQuotes} 只未取得有效报价` : undefined}
                  >
                    <button className="hover:underline" onClick={()=>pick("平盘","flat")}>平盘 {n(counts.flat)}</button> · 样本 {n(sample)}
                  </span>
                </div>
              </div>

              {total != null && total > 0 && (
                <div
                  className="relative h-2"
                  title={`涨 ${n(counts.up)}（${snapshot.data?.market.red?.toFixed(1)??'—'}%）· 平 ${n(counts.flat)} · 跌 ${n(counts.down)}`}
                >
                  <SegmentedBar
                    className="h-full rounded-[3px]"
                    total={total}
                    parts={[
                      {key: 'up', value: counts.up, className: 'bg-up/80'},
                      {key: 'flat', value: counts.flat, className: 'bg-flat opacity-45'},
                      {key: 'down', value: counts.down, className: 'bg-down/80'},
                    ]}
                  />
                  {prevShare != null && (
                    <i
                      className="absolute top-[-2px] bottom-[-2px] block w-[2px] -translate-x-1/2 bg-fg"
                      style={{left: `${prevShare}%`}}
                      title={`上日收盘 上涨占比 ${prevShare.toFixed(1)}%`}
                      data-prev-share={prevShare.toFixed(1)}
                    />
                  )}
                </div>
              )}
            </section>

            {/* 竖向 11 档分布直方图（叠上日收盘轮廓 + 上证 vs 中位数哑铃差） */}
            <section className="border-t border-row-line pt-1.5">
              {scope && <div className="num text-[11px] leading-4 text-muted">{scope}</div>}
              <DistributionStrip
                emptyText="缺少涨跌分档依据"
                spread={snapshot.data?.indices[0]?.gap??null}
                bins={distBins}
                indexPct={shIndexPct}
                indexLabel="上证"
                medianPct={ov.median}
                chartH={distH}
                onPickBin={key => {
                  const hit = distBins.find(b => b.key === key)
                  if(hit)pick(['涨跌分布', hit.label, scope].filter(Boolean).join(' · '),'bin.'+hit.key)
                  setPickedBin(key)
                }}
              />
              {selected && (
                <div className="mt-1 flex items-center justify-between text-[11px] text-accent">
                  <span className="truncate">已选区间「{selected.label}」· {selected.count} 家</span>
                  <button type="button" className="ml-2 text-faint hover:text-fg" onClick={() => setPickedBin(null)}>清除</button>
                </div>
              )}
            </section>

            {/* 分市场上涨占比 + 涨超5% vs 跌超5% 极端对比 */}
            {ov.markets.length > 0 && (
              <section className="border-t border-row-line pt-1.5">
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px]">
                  <span className="font-medium text-muted">分市场上涨占比</span>
                  <span className="num flex flex-wrap items-baseline gap-x-2 text-muted">
                    <span className="whitespace-nowrap">
                      涨超 5% <button className="font-semibold text-up hover:underline" onClick={()=>pick("涨超 5%","bigUp")}>{n(ov.bigUp)}</button>

                    </span>
                    <span className="whitespace-nowrap">
                      跌超 5% <button className="font-semibold text-down hover:underline" onClick={()=>pick("跌超 5%","bigDown")}>{n(ov.bigDown)}</button>

                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 @[440px]:grid-cols-4">
                  {ov.markets.map(m => {
                    const share = m.share
                    return (
                      <div
                        key={m.board} onClick={()=>pick(m.board,m.board)} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter")pick(m.board,m.board)}}
                        className="min-w-0 rounded-[7px] bg-tile/60 px-2 py-1.5"
                        title={`${m.board} 涨 ${m.up} · 平 ${m.flat} · 跌 ${m.down}`}
                      >
                        <div className="flex items-baseline justify-between gap-1 text-[11px]">
                          <span className="truncate text-muted">{m.board}</span>
                          <b className={cn('num font-semibold', share == null ? 'text-faint' : 'text-fg')}>
                            {share == null ? '—' : `${share.toFixed(0)}%`}
                          </b>
                        </div>
                        <MeterBar
                          className="mt-1 h-1.5 rounded-[2px]"
                          value={share}
                          max={100}
                          fillClass={share != null && share >= 50 ? 'bg-up/70' : 'bg-down/70'}
                        />
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {/* 近 10 日强弱热力带 + 盘中上涨家数脉冲曲线 */}
            <section className="flex flex-col gap-1.5 border-t border-row-line pt-1.5">
              <BreadthHeatStrip days={heatDays} />
              {uplinePts.length > 0 && (
                <div className="border-t border-row-line pt-2">
                  <StackedSeries
                    chartH={pulseH}
                    rows={[{
                      key: 'up',
                      label: pulse.data?.observed ? '上涨家数 · 截面' : '上涨家数 · 15 分钟',
                      points: uplinePts,
                      format: v => `${Math.round(v)}家`,
                      domain: 'fit',
                      ref: prevUplinePts,
                      refLabel: '昨日同期',
                    }]}
                  />
                </div>
              )}
            </section>
          </div>
        </ScrollArea>
      </div>

      <PanelFoot
        left={
          ov.stale && phase === 'continuous'
            ? <span className="text-warn">快照未更新</span>
            : ov.asOf || ov.date
              ? `截至 ${shortStamp(ov.date, ov.asOf)}`
              : '未取到'
        }
        right={
          historyCount(days)
            ? `历史 ${historyCount(days)} 日${history.error ? ' · ' + shortError(history.error, 26) : ''}`
            : history.error
              ? shortError(history.error, 34)
              : '历史未取到'
        }
      />
    </div>
  )
}
