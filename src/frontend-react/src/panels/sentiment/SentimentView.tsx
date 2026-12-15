import {useMemo, useState} from 'react'
import {FeedGate, PanelFoot, PanelStatusBar} from '../../canvas/PanelStates'
import {MetricCell} from '../../components/MetricCell'
import type {MetricRow} from '../../core/indicators'
import {usePanelContainerSize} from '../../core/panelBox'
import {pulseSeries} from '../../core/pulseSeries'
import {cn} from '../../lib/cn'
import {fmtMoneySummary} from '../../lib/format'
import {useScene,useMetrics,usePulse} from '../../core/projection'
import {metricRows} from '../../core/indicators'
import type {Snapshot} from '../../core/backend'
import {ScrollArea} from '../../ui/ScrollArea'
import {PromotionLadder, type YztOutcomeSummary} from '../../views/PromotionLadder'
import {StackedSeries} from '../../views/StackedSeries'
import {pulseSealRateSeries} from './derived'

const SEAL_BUCKET_LABELS=['9:35','10:30','13:00','13:00+']
const SEAL_BUCKET_TITLES=['首封 ≤9:35','首封 9:35–10:30','首封 10:30–13:00','首封 13:00 后']
// 短线情绪：顶部 5 项核心指标 + 封板结构/首封节奏/封单王/高标摘要；
// 主体自适应双栏：左列连板晋级阶梯与昨涨停今日去向，右列主线题材/行业切换与盘中情绪脉冲曲线。
// 未知不写 0：单池缺失走 PanelStatusBar 局部提示，其余已取池照常展示。

/** 今日值的语义色（MetricCell 的 tone）：TradingView 信息层次——5 个核心大数全部归主墨，靠字号字重作主角，变化量承载红绿方向。 */
export function heatTone(id: string): string {
  if (id === 'dt_count' || id === 'zb_count') return 'text-muted'
  return 'text-fg'
}

function QuietTabSwitch<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly {value: T; label: string}[]
  onChange: (next: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex items-center gap-2 text-[11px]">
      {options.map(opt => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'cursor-pointer pb-0.5 leading-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
              active ? 'border-b border-fg font-semibold text-fg' : 'text-faint hover:text-muted',
            )}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function SentimentView() {
  const {snapshot}=useScene()
  const metrics=metricRows(useMetrics().data,'sentiment')
  return <div className="@container relative flex min-h-0 min-w-0 flex-1 flex-col">
    <FeedGate feed={snapshot} loading="读取短线情绪…">
      {s=><Body s={s} metrics={metrics}/>}
    </FeedGate>
  </div>
}
function Body({s,metrics}:{s:Snapshot;metrics:MetricRow[]}){
  const {pick}=useScene()
  const d=s.emotion
  const pulse=usePulse()
  const [pulseMode, setPulseMode] = useState<'count' | 'seal'>('count')

  const panelBox = usePanelContainerSize()
  const bodyH = panelBox.h > 0 ? panelBox.h : 460
  const compactCard = bodyH < 660 || panelBox.w<640

  // 保留事实指标头部空间，其余高度用于盘中脉冲。
  const headerReserve = panelBox.w>=640?405:575
  const pulseChartH = Math.max(54, Math.min(230, Math.round(bodyH - headerReserve)))

  const errZt=!d.zt
  const rungs=(d.rungs??[]).map(r=>({boards:r.level,label:r.level===1?'首板':r.level+'板',todayCount:r.count,prevBaseCount:r.base,prevAvgPct:r.avg,promoRate:r.rate,names:r.members.map(x=>x.name||x.code)}))
  const y=d.outcomes
  const yztOutcome:YztOutcomeSummary|null=y?{limitUp:y.advanced,red:y.red,flat:y.flat,green:y.green,limitDown:y.limitDown,total:y.advanced+y.red+y.flat+y.green+y.limitDown,avgPct:d.premium??null,redRate:s.structure.redRate??null}:null
  const yztRisk=y?{drop5:d.losses,limitDown:s.structure.risk?.length}:null
  const {sealStructure:seal,sealKing,firstSealBuckets:buckets}=s.structure
  const highStocks=d.rungs?.find(r=>r.count)?.members.slice(0,2)??[]
  const source = s.estimated ? (d.stIncomplete ? '限价推算 · ST 排除不完整 · 非封单' : '当日限价推算 · 非封单') : '正式池 · 不含 ST'
  const labels:Record<string,string>=s.estimated?{zt_count:'涨停价',zb_count:'触板未封',dt_count:'跌停价',seal_rate:'触后在板率'}:{}
  function pickMetric(id:string,label:string){
    const list=id==='dt_count'?d.dt:id==='zb_count'?d.zb:id==='max_board'?d.rungs?.find(r=>r.count)?.members:d.zt
    if(list)pick(label,list)
  }
  const ztToday = useMemo(() => pulseSeries(pulse.data?.today, 'zt'), [pulse.data?.today])
  const zbToday = useMemo(() => pulseSeries(pulse.data?.today, 'zb'), [pulse.data?.today])
  const ztPrev = useMemo(() => pulseSeries(pulse.data?.prev, 'zt'), [pulse.data?.prev])
  const sealToday = useMemo(() => pulseSealRateSeries(pulse.data?.today), [pulse.data?.today])
  const sealPrev = useMemo(() => pulseSealRateSeries(pulse.data?.prev), [pulse.data?.prev])

  const names: Record<string,string> = {zt: '涨停', zb: '炸板', dt: '跌停', yzt: '昨板'}
  const errs = [
    d.missing?.length && '待补 ' + d.missing.map(k => names[k] ?? k).join('、'),
    d.poolError && '今日名单不全',
    d.priorError && '昨板名单不全',
    d.heightCount != null && (d.knownHeight ? '已知最高 ' + d.knownHeight + ' 板，' : '') + '板位已知 ' + d.heightCount + '/' + d.ztCount,
  ].filter(Boolean).join(' · ')
  return (
    <>
      {errs && (
        <PanelStatusBar tone="partial">
          {errs}
        </PanelStatusBar>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <ScrollArea>
          <div className={cn('flex min-h-full flex-col px-3.5', compactCard ? 'gap-2.5 py-2' : 'gap-3.5 py-3')}>
            {/* 顶部 5 核心指标 + 封板结构/首封节奏/封单王/高标元信息 */}
            <section className="flex flex-col gap-2">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(81px,1fr))] gap-x-2 gap-y-2">
                {metrics.map(m => (
                  <button type="button" data-metric={m.id} key={m.id} className="min-w-0 text-left hover:bg-hover" disabled={m.value==null} onClick={()=>pickMetric(m.id,labels[m.id]||m.label)}>
                  <MetricCell
                    key={m.id}
                    row={{...m,label:labels[m.id]||m.label}}
                    tone={heatTone(m.id)}
                    showPosition
                    title={m.id === 'max_board' ? highStocks.map(x=>x.name).join('、') : null}
                  /></button>
                ))}
              </div>

              {(seal || highStocks.length > 0 || sealKing) && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-row-line pt-1.5 text-[11px] text-muted">
                  <div className="num flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    {seal && (
                      <span>
                        封板结构：
                        {seal.known > 0 ? (
                          <>
                            未开板 <b className="font-medium text-fg">{seal.open}</b>
                            <span className="mx-1 text-faint">/</span>
                            回封 <b className="font-medium text-fg">{seal.back}</b>
                            {seal.unknown > 0 && (
                              <>
                                <span className="mx-1 text-faint">/</span>
                                未知 <b className="font-medium text-muted">{seal.unknown}</b>
                              </>
                            )}
                          </>
                        ) : (
                          <span className="text-faint">开板次数未知（{seal.unknown}家）</span>
                        )}
                        {seal.broken != null && (
                          <>
                            <span className="mx-1 text-faint">/</span>
                            炸板 <b className="font-medium text-fg">{seal.broken}</b>
                          </>
                        )}
                      </span>
                    )}
                    {buckets && (
                      <span className="text-faint" title={SEAL_BUCKET_TITLES.map((t, i) => `${t} ${buckets[i]}家`).join(' · ')}>
                        首封{' '}
                        {SEAL_BUCKET_LABELS.map((lb, i) => (
                          <span key={lb} className="mr-1.5 last:mr-0">
                            {lb} <b className="font-medium text-muted">{buckets[i]}</b>
                          </span>
                        ))}
                      </span>
                    )}
                    {yztRisk && ((yztRisk.drop5 ?? 0) > 0 || (yztRisk.limitDown ?? 0) > 0 || yztRisk.drop5 == null || yztRisk.limitDown == null) && (
                      <span className="text-faint" title="昨板今日跌幅达到 5% 和今日跌停分别统计，两者可重叠。">
                        <button data-risk="5" className="hover:underline" onClick={()=>pick("昨板跌幅 ≥5%",d.yzt?.filter(x=>x.loss)??[])}>昨板跌幅≥5% <b className="font-medium text-down">{yztRisk.drop5 ?? '—'}</b></button>
                        <span className="mx-1 text-faint">/</span>
                        <button className="hover:underline" onClick={()=>pick("昨板今日跌停",s.structure.risk??[])}>今日跌停 <b className="font-medium text-down">{yztRisk.limitDown ?? '—'}</b></button>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    {sealKing && (
                      <button
                        type="button"
                        onClick={()=>pick("封单额最高",[sealKing])}
                        className="num inline-flex cursor-pointer items-center gap-1 text-muted hover:text-fg"
                      >
                        <span className="text-faint">封单王</span>
                        <span className="font-medium text-fg">{sealKing.name}</span>
                        <span className="text-muted">{fmtMoneySummary(sealKing.fund!)}</span>
                      </button>
                    )}
                    {highStocks.length > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-faint">高标</span>
                        {highStocks.map(st => (
                          <button
                            key={st.code}
                            type="button"
                            onClick={()=>pick("最高板",d.rungs?.find(r=>r.count)?.members??[])}
                            className="cursor-pointer font-medium text-fg hover:underline"
                          >
                            {st.name}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </section>

            <div className="grid flex-1 grid-cols-1 gap-5 border-t border-row-line pt-3 @[640px]:grid-cols-12">
              {/* 左栏：连板晋级阶梯 + 昨涨停今日去向（紧凑相连，不靠 justify-between 劈出中段空洞） */}
              <div className="flex min-w-0 flex-col @[640px]:col-span-6 @[640px]:border-r @[640px]:border-row-line @[640px]:pr-5">
                <PromotionLadder
                  className="gap-4"
                  rungs={rungs}
                  yztOutcome={yztOutcome}
                  emptyText={errZt ? '涨停池未取到' : '当日没有涨停'}
                  onPickRung={n=>{
                    const target=d.rungs?.find(r=>r.level===n)
                    if(target)pick(n+' 板 · 晋级阶梯',target.members,d.yzt?.filter(x=>x.level===n-1))
                  }}
                  onPickOutcome={seg=>{
                    const key=seg==='limit_up'?'advanced':seg==='limit_down'?'limitDown':seg
                    const title={advanced:'连板',red:'其余上涨',flat:'平盘',green:'其余下跌',limitDown:'跌停',all:'全部'}
                    pick('昨涨停 → '+title[key],d.yzt?.filter(x=>key==='all'||x.outcome===key)??[])
                  }}
                />
              </div>

              {/* 右栏：上主线题材/行业，下自适应盘中情绪脉冲 */}
              <div className="flex min-w-0 flex-col gap-4 @[640px]:col-span-6">
                <div className="flex flex-wrap gap-3 text-[11px] text-muted">
                  {d.yzt&&<button className="text-link hover:underline" data-yesterday onClick={()=>pick('昨日涨停 · 全部成员',d.yzt!)}>昨板 {d.yztCount} 家 · 晋级 {d.promotion==null?'—':d.promotion.toFixed(1)+'%'}{d.promotionBase != null && d.promotionBase !== d.yztCount && '（可判定 '+d.promotionBase+'）'}</button>}
                  {d.yzt && <span data-premium>溢价 {d.premium == null ? '—' : d.premium.toFixed(2)+'%'} · 可比 {d.premiumBase ?? 0}/{d.yztCount}</span>}
                  {!!d.excluded?.length&&<button onClick={()=>pick('昨板 · 暂无可比涨幅',d.excluded!)}>待定 {d.excluded.length}</button>}
                  {s.estimated&&<span>当刻价格推算 · 非正式池</span>}
                </div>
                <section className="flex flex-1 flex-col gap-1.5 border-t border-row-line pt-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[11px] font-medium text-muted">{pulse.data?.observed ? (pulse.data.today?.at(-1)?.stIncomplete ? '截面推算 · ST 排除不全' : '截面推算 · 不含 ST') : '盘中脉冲 · 15 分钟 · 含 ST'}</span>
                    <QuietTabSwitch
                      label="短线情绪盘中曲线"
                      value={pulseMode}
                      onChange={setPulseMode}
                      options={[
                        {value: 'count', label: '在板 / 触板未封'},
                        {value: 'seal', label: '触后在板率'},
                      ]}
                    />
                  </div>
                  {!ztToday.length && !ztPrev.length ? <p className="text-muted">{pulse.error||'分钟重算中或暂不可用'}</p> : pulseMode === 'count' ? (
                    <StackedSeries
                      chartH={pulseChartH}
                      rows={[{
                        key: 'zb',
                        label: pulse.data?.today_note || '在板 / 触后回落',
                        points: [],
                        format: v => `${Math.round(v)}家`,
                        domain: 'fit',
                        lines: [
                          {key: 'zt', label: '末价涨停', points: ztToday, cls: 'text-up'},
                          {key: 'zb', label: '触板未封', points: zbToday, cls: 'text-warn'},
                        ],
                        ref: ztPrev,
                        refLabel: '昨日在板 · ' + pulse.data?.prev_note,
                      }]}
                    />
                  ) : (
                    <StackedSeries
                      chartH={pulseChartH}
                      rows={[{
                        key: 'seal-rate',
                        label: '触后在板率',
                        points: sealToday,
                        format: v => `${v.toFixed(0)}%`,
                        domain: 'fit',
                        ref: sealPrev,
                        refLabel: '昨日 · ' + pulse.data?.prev_note,
                      }]}
                    />
                  )}
                </section>
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>

      <PanelFoot
        left={s.date+' · '+s.cutoff}
        right={source}
      />
    </>
  )
}
