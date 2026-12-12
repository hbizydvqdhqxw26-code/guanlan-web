import {useEffect, useMemo, useRef, type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {X} from 'lucide-react'
import type {SymbolRef} from '../../core/appState'
import {dirClass, fmtHandsShort, fmtPct, fmtPrice, fmtYi, shortError} from '../../lib/format'
import {useDayK} from './projection'
import {alignKey, barCategory, canCompareMinuteSources, isDomesticEtf, isDomesticIndex, isMinutePeriod, sourceLabel, type AdjustResult, type Period} from './period'
import {computeRangeStats, rangeBars, type RangeBar} from './rangeStats'

// 区间统计弹窗（R-WB-060 / 卡 WB-PORT-11）：从 WB-PORT-09 的框选菜单「区间统计」打开。
// 只做渲染：数字全由 ./rangeStats 算好，弹窗不再算第二份。
// 数据来源只有两块：本面板已取的 K 根（按当前周期）+ 上证指数同期（同一周期，走已有绑定与 feed 缓存，
// 面板本身就在看指数时零新请求；关掉弹窗即退订）。
// 统计跟着周期走（WB-PORT-12）：「周期个数」= 当前周期的根数，口径说明写明日线/周线/月线；
// 大盘对比按同一周期对齐（period.alignKey），周/月不按不同源的日期习惯硬碰。
// 资金数据 / 区间排行整块本轮不出现；行业对比、异动次数、涨停跌停次数、平均成本是
// 「数据源未定，后续补」，行位留着、写文字，不编 0（用户 2026-11-08：不是没能力，是源还没定）。

/** 上证指数：大盘对比唯一一次额外取数，走 useDayK 的既有缓存键 dayk:qfq:sh000001。 */
const INDEX: SymbolRef = {code: 'sh000001', name: '上证指数', type: 'stock'}

/** 振幅/换手这类无方向百分数：2 位小数带 %，未知 —（不带正负号）。 */
const pct2 = (v: number | null) => (v == null ? '—' : v.toFixed(2) + '%')

function Stat({label, stat, value, tone}: {label: string; stat: string; value: string; tone?: string}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-inner/70 py-[5px]">
      <dt className="text-[11.5px] text-muted">{label}</dt>
      {/* data-wb-stat：证据脚本直接读这一格的显示值（区间统计的验收要求「显示了什么」） */}
      <dd data-wb-stat={stat} className={`num text-[12px] ${tone ?? ''}`}>{value}</dd>
    </div>
  )
}

function Section({title, children}: {title: string; children: ReactNode}) {
  return (
    <section className="pb-3 last:pb-1">
      <h3 className="pb-1 text-[11px] font-medium text-faint">{title}</h3>
      <dl className="grid grid-cols-2 gap-x-8 max-[460px]:grid-cols-1">{children}</dl>
    </section>
  )
}

export function RangeStatsDialog({sym, digits, bars, source, adjust, unit, klt, historyPeriod, start, end, onClose}: {
  sym: SymbolRef
  /** 价格小数位（按证券最小报价单位） */
  digits: number
  /** 面板已取的 K 根（当前周期，按天/周/月升序） */
  bars: RangeBar[]
  source: string
  adjust: AdjustResult
  /** 面板口径文案：日线/周线/月线 · 前复权（或板块指数、口径未知） */
  unit: string
  /** 当前周期（与面板一致）：区间统计跟着周期走（WB-PORT-12） */
  klt: Period
  historyPeriod?: '1d' | '5m'
  /** 选区在整份数据上的百分比（brushToZoom 的结果） */
  start: number
  end: number
  onClose: () => void
}) {
  // 指数与个股取同一周期：周K 的区间就对比周K 的上证指数（同一 feed 键规则，互不覆盖）
  const indexFeed = useDayK(historyPeriod ? null : INDEX, klt)
  const minuteMode = historyPeriod === '5m' || (!historyPeriod && isMinutePeriod(klt))
  const dayMode = historyPeriod === '1d' || (!historyPeriod && klt === '101')
  const index = indexFeed.data
  const canMatchIndex = !minuteMode || canCompareMinuteSources(klt, source, index?.source ?? '', adjust, index?.adjust)
  const stats = useMemo(
    () => computeRangeStats(rangeBars(bars, start, end), canMatchIndex ? index?.bars : null, b => alignKey(barCategory(b), klt), minuteMode),
    [bars, start, end, index, klt, canMatchIndex, minuteMode],
  )
  const closeRef = useRef<HTMLButtonElement>(null)
  // 打开即把焦点放进弹窗；关闭由父组件把焦点还给菜单项（卡面要求）
  useEffect(() => { closeRef.current?.focus() }, [])
  // Esc 只关弹窗并截住传播：日K 自己的 Esc（收菜单/选区）此时不能跟着触发（与 ComponentMenu 同一写法）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const rangeText = stats
    ? `${stats.firstDay} ~ ${stats.lastDay} · 周期个数 ${stats.count}`
    : '区间内没有可统计的 K 根'
  const indexPct = stats?.index?.changePct ?? null

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/20 p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`区间统计 ${sym.name ?? ''} ${sym.code}`}
        data-wb-range-dialog
        data-wb-klt={historyPeriod ?? klt}
        data-wb-range={stats ? `${stats.firstDay}~${stats.lastDay}` : ''}
        data-wb-count={stats ? String(stats.count) : ''}
        data-wb-start={start.toFixed(3)}
        data-wb-end={end.toFixed(3)}
        className="anim-float flex max-h-[86vh] w-[560px] max-w-[94vw] flex-col rounded-panel border border-line bg-float shadow-float"
      >
        <header className="flex flex-none items-start justify-between gap-3 border-b border-inner px-4 py-2.5">
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold">区间统计 · {sym.name ? `${sym.name} ${sym.code}` : sym.code}</h2>
            <p className="num mt-0.5 text-[11.5px] text-muted">{rangeText}</p>
          </div>
          <button ref={closeRef} type="button" className="ib" aria-label="关闭区间统计" title="关闭" onClick={onClose}>
            <X size={15} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {stats ? (
            <>
              <Section title="关键数据">
                <Stat label="起始价" stat="startClose" value={fmtPrice(stats.startClose, digits)} />
                <Stat label="终止价" stat="endClose" value={fmtPrice(stats.endClose, digits)} />
                <Stat label="涨跌幅" stat="changePct" value={fmtPct(stats.changePct)} tone={dirClass(stats.changePct)} />
                <Stat label="最高" stat="high" value={fmtPrice(stats.high, digits)} />
                <Stat label="最低" stat="low" value={fmtPrice(stats.low, digits)} />
                <Stat label="振幅" stat="amplitudePct" value={pct2(stats.amplitudePct)} />
                {!isDomesticIndex(sym.code) && <Stat label="均价" stat="avgPrice" value={fmtPrice(stats.avgPrice, digits)} />}
                <Stat label="总手" stat="totalVolume" value={fmtHandsShort(stats.totalVolume, true) + '手'} />
                <Stat label="金额" stat="totalAmount" value={fmtYi(stats.totalAmount, true)} />
                {!isDomesticIndex(sym.code) && !isDomesticEtf(sym.code) && <Stat label="换手" stat="turnoverSum" value={pct2(stats.turnoverSum)} />}
                <Stat label="阳线" stat="upBars" value={String(stats.upBars)} />
                <Stat label="阴线" stat="downBars" value={String(stats.downBars)} />
                <Stat label="平线" stat="flatBars" value={String(stats.flatBars)} />
              </Section>

              <Section title="特色数据">
                <Stat label="最大上涨" stat="maxRisePct" value={fmtPct(stats.maxRisePct)} tone={dirClass(stats.maxRisePct)} />
                <Stat label="最大回撤" stat="maxDrawdownPct" value={fmtPct(stats.maxDrawdownPct)} tone={dirClass(stats.maxDrawdownPct)} />
                <Stat label="平均量" stat="avgVolume" value={fmtHandsShort(stats.avgVolume, true) + '手'} />
                <Stat label="平均金额" stat="avgAmount" value={fmtYi(stats.avgAmount, true)} />
                <Stat label={dayMode ? '上涨天数' : '上涨根数'} stat="upDays" value={String(stats.upDays)} />
                <Stat label={dayMode ? '下跌天数' : '下跌根数'} stat="downDays" value={String(stats.downDays)} />
                <Stat label={dayMode ? '平盘天数' : '平盘根数'} stat="flatDays" value={String(stats.flatDays)} />
                {/* pct 缺失的根单独计数：未知不并进平盘（未知 ≠ 真实平） */}
                <Stat label="未判定" stat="unknownDays" value={String(stats.unknownDays)} />
              </Section>

              {!historyPeriod && <Section title="对比">
                <Stat label="大盘对比" stat="indexChangePct" value={fmtPct(indexPct)} tone={dirClass(indexPct)} />
                <Stat label="偏离值" stat="deviationPct" value={fmtPct(stats.deviationPct)} tone={dirClass(stats.deviationPct)} />
                {/* 数据源未定，后续补：留行位、写文字，不编 0（用户 2026-11-08） */}
                <Stat label="行业对比" stat="industryCompare" value="数据源未定" tone="text-[11px] text-faint" />
                <Stat label="异动次数" stat="anomalyCount" value="数据源未定" tone="text-[11px] text-faint" />
                <Stat label="涨停跌停次数" stat="limitCount" value="数据源未定" tone="text-[11px] text-faint" />
                <Stat label="平均成本" stat="avgCost" value="数据源未定" tone="text-[11px] text-faint" />
              </Section>}
              {stats.index && (minuteMode || stats.index.count !== stats.count) && (
                <p className="text-[11px] text-faint">
                  上证指数按 {stats.index.count}/{stats.count} 个共同{klt === '101' ? '交易日' : '周期'}对齐（{stats.index.from} ~ {stats.index.to}）后计算
                  {minuteMode && index && `。标的 ${sourceLabel(source)} · 上证指数 ${sourceLabel(index.source)}`}
                </p>
              )}
              {!stats.index && indexFeed.quality === 'error' && (
                <p className="text-[11px] text-faint">上证指数未取到：{shortError(indexFeed.error)}，大盘对比与偏离值暂缺</p>
              )}
              {!historyPeriod && !canMatchIndex && indexFeed.data && (
                <p className="text-[11px] text-faint">分钟线的时间或复权口径尚未对齐，同期对比暂缺。标的 {sourceLabel(source)} · 上证指数 {sourceLabel(indexFeed.data.source)}</p>
              )}
              {!historyPeriod && minuteMode && !stats.index && canMatchIndex && index && stats.count > 1 && (
                <p className="text-[11px] text-faint">选区端点缺少同刻的上证指数K线，同期对比暂缺</p>
              )}
            </>
          ) : (
            <p className="py-6 text-center text-[12px] text-muted">区间内没有可统计的 K 根。</p>
          )}
        </div>

        <footer className="flex-none border-t border-inner px-4 py-2 text-[11px] text-faint">
          <p>{unit ? `${unit} · ` : ''}区间含首末两根；涨跌幅、振幅以首根收盘为基准；均价 = 成交额 ÷（成交量 × 100）。</p>
          <p className="pt-0.5">资金数据、区间排行整块待接入；行业对比、异动次数、涨停跌停次数、平均成本：数据源未定，后续补。</p>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
