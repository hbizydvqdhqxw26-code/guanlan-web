import {useScene,useTrend,useMetrics,usePulse} from '../../core/projection'
import {medianSlots} from './pulse'
import {useEffect, useMemo, useRef, useState} from 'react'
import {useChartThemeVersion, useEChartsHost, type ECharts} from '../../views/EChartsHost'
import {FeedRetryNote, PanelEmpty, PanelFoot, PanelStatusBar} from '../../canvas/PanelStates'
import {metricPositionNote, metricPositionText, metricRows, type MetricRow} from '../../core/indicators'
import {usePanelContainerSize} from '../../core/panelBox'
import {chartPalette, DASH_PRECLOSE, DASH_PREV, withAlpha, type ChartPalette} from '../../lib/chartTheme'
import {cn} from '../../lib/cn'
import {asOfText, dirClass, fmtMoneySummary, fmtPct, fmtPrice, shortDate, shortError} from '../../lib/format'
import {
  axisPointers,
  CHART_TIP_HIDE_DELAY_MS,
  CHART_TIP_SHOW_DELAY_MS,
  fmtPctPointer,
  fmtPricePointer,
  installTipCalm,
  installTipReset,
  rememberChart,
  tipPosition,
  turnoverText,
  yiCurveText,
} from '../dayk/tip'
import {SLOTS} from '../minute/model'
import {
  amountSlots,
  amountState,
  anchorsAt,
  fmtSignedMoneyDelta,
  latestFinite,
  mainSlots,
  marketScale,
  selectAnchors,
  slotIndexIn,
  sparkPoints,
  type AmountIn,
  type AnchorEvent,
  type IndexIn,
  type MarkPick,
} from './model'
import {indexAsOf, indexCards} from './trendResult'

// 大盘温度：五指数当日分时（默认上证，叠加全市场涨跌中位数与原位财联社板块异动）+ 两市成交额量能比双极副图。
// 点指数条切大图并写 params.index；联动组非 none 时同步推给整组；边缘 22 分钟内异动标签自动内收防压 Y 轴。

const MIDDAY_LABEL_AT = 120
const EMPTY_ANCHORS: AnchorEvent[] = []
const EMPTY_INDICES: IndexIn[] = []

function tipBox(title: string, rows: [string, string, string?][], p: ChartPalette): string {
  const body = rows.map(([k, v, c]) =>
    `<div style="display:flex;justify-content:space-between;gap:14px;line-height:18px"><span style="color:${p.text}">${k}</span><b style="font-weight:600;color:${c ?? p.fg};font-variant-numeric:tabular-nums">${v}</b></div>`,
  ).join('')
  return `<div style="min-width:154px;padding:6px 9px;font-size:12px;color:${p.fg}">
    <div style="color:${p.text};margin-bottom:3px">${title}</div>${body}</div>`
}

function mainTip(
  i: number,
  main: IndexIn,
  price: (number | null)[],
  amount: (number | null)[],
  median: readonly (number | null)[] | null,
  events: AnchorEvent[],
  p: ChartPalette,
  sample?: string,
): string {
  const v = price[i]
  const pct = main.points.find(x=>x.t===SLOTS[i])?.pct??null
  const tone = pct == null ? undefined : pct >= 0 ? p.up : p.down
  const rows: [string, string, string?][] = [
    ['点位', fmtPrice(v, 2), tone],
    ['涨跌幅', fmtPct(pct), tone],
    ['成交额', fmtMoneySummary(amount[i])],
  ]
  const med = median?.[i]
  if (med != null) {
    rows.push([sample ?? '涨跌中位数', fmtPct(med), med >= 0 ? p.up : p.down])
  }
  if (main.code === 'sh000001' && events.length) {
    rows.push([
      '异动',
      events.map(a => a.name + (a.dir === 'down' ? '↓' : '↑')).join(' '),
      events[0].dir === 'down' ? p.down : p.up,
    ])
  }
  return tipBox(`${main.date ?? ''} ${SLOTS[i] ?? ''}`.trim(), rows, p)
}

function amountTip(
  i: number,
  amount: AmountIn,
  today: (number | null)[],
  prev: (number | null)[],
  p: ChartPalette,
): string {
  const t = today[i]
  const y = prev[i]
  const diff = amount.changes?.[i]??null
  const tone = diff == null ? undefined : diff >= 0 ? p.up : p.down
  return tipBox(`${amount.todayDate ?? ''} ${SLOTS[i] ?? ''}`.trim(), [
    ['当日累计', yiCurveText(t)],
    ['昨日同期', y != null && y > 0 ? yiCurveText(y) : '—'],
    ['量能比', fmtPct(diff), tone],
  ], p)
}

/** 曲线原位板块异动标注：左右边缘 22 分钟内自动向图内对齐防压 Y 轴，柔底降噪且 0 悬停直读。 */
function inlineMarkSeries(name: string, picks: MarkPick[], price: (number | null)[], p: ChartPalette) {
  if (!picks.length) return null
  return {
    name,
    type: 'scatter' as const,
    z: 7,
    symbolSize: 4.5,
    cursor: 'pointer',
    emphasis: {scale: 1.35},
    data: picks.map(m => {
      const col = m.event.dir === 'down' ? p.down : p.up
      const nearLeft = m.k <= 22
      const nearRight = m.k >= SLOTS.length - 23
      const align = nearLeft ? 'left' : nearRight ? 'right' : 'center'
      const offset: [number, number] = nearLeft ? [4, 0] : nearRight ? [-4, 0] : [0, 0]
      return {
        value: [m.k, price[m.k]],
        ev: m.event,
        itemStyle: {color: col, borderWidth: 1.5, borderColor: p.panel},
        label: {
          show: true,
          position: m.pos,
          align,
          offset,
          color: col,
          borderColor: withAlpha(col, p.dark ? 0.55 : 0.42),
          backgroundColor: withAlpha(p.panel, p.dark ? 0.9 : 0.94),
        },
      }
    }),
    label: {
      show: true,
      distance: 5,
      fontSize: 10.5,
      fontWeight: 500,
      borderRadius: 4,
      borderWidth: 1,
      padding: [2, 5],
      formatter: (x: {data?: {ev?: AnchorEvent}}) => x.data?.ev?.name ?? '',
    },
  }
}

function renderMainWithAnchors(
  chart: ECharts,
  main: IndexIn,
  anchors: AnchorEvent[],
  showAnchors: boolean,
  showTime: boolean,
  p: ChartPalette,
  median: readonly (number | null)[] | null,
  samples: Map<string, string> | null,
) {
  const {price, amount} = mainSlots(main.points, SLOTS)
  if (!price.some(v => v != null)) {
    chart.clear()
    return
  }
  const el = chart.getDom()
  const small = el.clientWidth < 360 || el.clientHeight < 180
  const hasAnchorCapsules = showAnchors && main.code === 'sh000001' && anchors.length > 0
  const headroom = hasAnchorCapsules ? 1.18 : 1.12
  const scale = marketScale(main, headroom)
  const {base, hasPreClose} = scale
  const medianPrice = hasPreClose && median?.some(v => v != null)
    ? median.map(v => (v == null ? null : base * (1 + v / 100)))
    : null
  const medianSpan = medianPrice
    ? Math.max(0, ...medianPrice.map(v => (v == null ? 0 : Math.abs(v - base) * headroom)))
    : 0
  const span = Math.max(scale.span, medianSpan)
  const marks = hasAnchorCapsules
    ? selectAnchors(anchors, price, SLOTS, el.clientWidth || 420, 12, 42)
    : {top: [], bottom: []}
  const marksTop = inlineMarkSeries('异动上', marks.top, price, p)
  const marksBottom = inlineMarkSeries('异动下', marks.bottom, price, p)
  const byTime = anchorsAt(main.code === 'sh000001' ? anchors : [])
  const apX = axisPointers(1, 0)
  const apY = axisPointers(2, 0, fmtPricePointer(2))

  chart.setOption({
    animation: false,
    backgroundColor: 'transparent',
    textStyle: {fontFamily: getComputedStyle(document.body).fontFamily},
    grid: small ? {left: 42, right: 38, top: 8, bottom: 14} : {left: 56, right: 50, top: 12, bottom: 14},
    tooltip: {
      trigger: 'axis',
      confine: true,
      position: tipPosition,
      transitionDuration: 0,
      showDelay: CHART_TIP_SHOW_DELAY_MS,
      hideDelay: CHART_TIP_HIDE_DELAY_MS,
      axisPointer: {type: 'cross'},
      backgroundColor: p.float,
      borderColor: p.line,
      borderWidth: 1,
      padding: 0,
      extraCssText: 'border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.38);',
      textStyle: {color: p.fg, fontSize: 12},
      formatter: (ps: unknown) => {
        const idx = (ps as {dataIndex?: number}[] | undefined)?.[0]?.dataIndex
        if (idx == null || !SLOTS[idx]) return ''
        return mainTip(idx, main, price, amount, median, byTime[SLOTS[idx]] ?? [], p, samples?.get(SLOTS[idx]))
      },
    },
    axisPointer: {
      lineStyle: {color: p.faint, type: 'dashed', width: 1},
      crossStyle: {color: p.faint, type: 'dashed', width: 1},
      label: {backgroundColor: p.dark ? '#303136' : '#27272a', color: '#f4f4f5', fontSize: 10},
    },
    xAxis: {
      type: 'category',
      data: SLOTS,
      boundaryGap: false,
      axisPointer: apX[0],
      axisLine: {show: false},
      axisTick: {show: false},
      axisLabel: showTime
        ? {
            color: p.faint,
            fontSize: 10,
            interval: (i: number) => (small ? [0, MIDDAY_LABEL_AT, 240] : [0, 60, MIDDAY_LABEL_AT, 180, 240]).includes(i),
            formatter: (v: string, i: number) => (i === MIDDAY_LABEL_AT ? '11:30/13:00' : v),
            showMinLabel: true,
            showMaxLabel: true,
            alignMinLabel: 'left',
            alignMaxLabel: 'right',
            hideOverlap: true,
          }
        : {show: false},
    },
    yAxis: [
      {
        min: base - span,
        max: base + span,
        interval: small ? span : span / 2,
        splitLine: {lineStyle: {color: p.grid}},
        axisLine: {show: false},
        axisTick: {show: false},
        axisPointer: apY[0],
        axisLabel: {
          fontSize: 10,
          color: (v: number) => (Math.abs(v - base) < 1e-9 ? p.text : p.faint),
          formatter: (v: number) => v.toFixed(2),
        },
      },
      {
        min: base - span,
        max: base + span,
        interval: small ? span : span / 2,
        position: 'right',
        splitLine: {show: false},
        axisPointer: apY[1],
        axisLine: {show: hasPreClose, lineStyle: {color: p.line}},
        axisTick: {show: hasPreClose},
        axisLabel: {
          show: hasPreClose,
          fontSize: 10,
          color: (v: number) => (v > base ? p.up : v < base ? p.down : p.text),
          formatter: (v: number) => ((v / base - 1) * 100).toFixed(2) + '%',
        },
      },
    ],
    series: [
      {
        name: '点位',
        type: 'line',
        data: price,
        showSymbol: false,
        connectNulls: false,
        z: 3,
        lineStyle: {width: 1.4, color: p.price},
        itemStyle: {color: p.price},
        color: p.price,
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              {offset: 0, color: withAlpha(p.price, p.dark ? 0.18 : 0.11)},
              {offset: 1, color: withAlpha(p.price, 0)},
            ],
          },
        },
        ...(hasPreClose
          ? {markLine: {symbol: 'none', silent: true, lineStyle: {type: DASH_PRECLOSE, color: p.faint}, label: {show: false}, data: [{yAxis: base}]}}
          : {}),
      },
      ...(medianPrice
        ? [{
            name: '涨跌中位数',
            type: 'line',
            data: medianPrice,
            showSymbol: !samples,
            showAllSymbol: !samples,
            symbolSize: 3,
            connectNulls: false,
            z: 2,
            silent: true,
            lineStyle: {width: 1.25, color: p.avg},
            itemStyle: {color: p.avg},
          }]
        : []),
      ...(marksTop ? [marksTop] : []),
      ...(marksBottom ? [marksBottom] : []),
    ],
  }, true)
}

function renderAmountBipolar(chart: ECharts, amount: AmountIn, p: ChartPalette) {
  const today = amountSlots(amount.today, SLOTS)
  const prev = amountSlots(amount.prev, SLOTS)
  const ratio = amount.changes??[]
  if (!ratio.some(v => v != null)) {
    chart.clear()
    return
  }
  const validVals = ratio.filter((v): v is number => v != null && Number.isFinite(v))
  const yMin = Math.min(-10, Math.floor(Math.min(...validVals) / 10) * 10)
  const yMax = Math.max(10, Math.ceil(Math.max(...validVals) / 10) * 10)
  const zeroStop = Math.max(0.01, Math.min(0.99, yMax / (yMax - yMin)))
  const lineGrad = {
    type: 'linear' as const, x: 0, y: 0, x2: 0, y2: 1,
    colorStops: [
      {offset: 0, color: p.up},
      {offset: zeroStop, color: p.up},
      {offset: zeroStop, color: p.down},
      {offset: 1, color: p.down},
    ],
  }
  const areaGrad = {
    type: 'linear' as const, x: 0, y: 0, x2: 0, y2: 1,
    colorStops: [
      {offset: 0, color: withAlpha(p.up, p.dark ? 0.24 : 0.16)},
      {offset: zeroStop, color: withAlpha(p.up, 0.02)},
      {offset: zeroStop, color: withAlpha(p.down, 0.02)},
      {offset: 1, color: withAlpha(p.down, p.dark ? 0.24 : 0.16)},
    ],
  }
  const apAmtX = axisPointers(1, 0)
  const apAmtY = axisPointers(1, 0, fmtPctPointer(1))
  chart.setOption({
    animation: false,
    backgroundColor: 'transparent',
    textStyle: {fontFamily: getComputedStyle(document.body).fontFamily},
    grid: {left: 52, right: 12, top: 6, bottom: 16},
    tooltip: {
      trigger: 'axis',
      confine: true,
      position: tipPosition,
      transitionDuration: 0,
      showDelay: CHART_TIP_SHOW_DELAY_MS,
      hideDelay: CHART_TIP_HIDE_DELAY_MS,
      axisPointer: {type: 'cross'},
      backgroundColor: p.float,
      borderColor: p.line,
      borderWidth: 1,
      padding: 0,
      extraCssText: 'border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.38);',
      textStyle: {color: p.fg, fontSize: 12},
      formatter: (ps: unknown) => {
        const idx = (ps as {dataIndex?: number}[] | undefined)?.[0]?.dataIndex
        if (idx == null || !SLOTS[idx]) return ''
        return amountTip(idx, amount, today, prev, p)
      },
    },
    axisPointer: {
      lineStyle: {color: p.faint, type: 'dashed', width: 1},
      crossStyle: {color: p.faint, type: 'dashed', width: 1},
      label: {backgroundColor: p.dark ? '#303136' : '#27272a', color: '#f4f4f5', fontSize: 10},
    },
    xAxis: {
      type: 'category',
      data: SLOTS,
      boundaryGap: false,
      axisPointer: apAmtX[0],
      axisLine: {show: false},
      axisTick: {show: false},
      axisLabel: {
        color: p.faint,
        fontSize: 10,
        interval: (i: number) => [0, 60, MIDDAY_LABEL_AT, 180, 240].includes(i),
        formatter: (v: string, i: number) => (i === MIDDAY_LABEL_AT ? '11:30/13:00' : v),
        showMinLabel: true,
        showMaxLabel: true,
        alignMinLabel: 'left',
        alignMaxLabel: 'right',
        hideOverlap: true,
      },
    },
    yAxis: {
      type: 'value',
      splitNumber: 2,
      min: yMin,
      max: yMax,
      splitLine: {lineStyle: {color: p.grid}},
      axisLine: {show: false},
      axisTick: {show: false},
      axisPointer: apAmtY[0],
      axisLabel: {color: p.faint, fontSize: 10, formatter: (v: number) => `${v > 0 ? '+' : ''}${v}%`},
    },
    series: [
      {
        name: '量能比',
        type: 'line',
        data: ratio,
        showSymbol: false,
        connectNulls: false,
        z: 3,
        lineStyle: {width: 1.5, color: lineGrad},
        itemStyle: {color: p.price},
        areaStyle: {color: areaGrad, origin: 'auto'},
        markLine: {symbol: 'none', silent: true, lineStyle: {type: DASH_PREV, color: p.faint}, label: {show: false}, data: [{yAxis: 0}]},
      },
    ],
  }, true)
}

function PosBadge({row}: {row?: MetricRow}) {
  const txt = metricPositionText(row)
  if (!txt) return null
  const note = metricPositionNote(row) ?? undefined
  const extreme = row?.position?.pct != null && (row.position.pct >= 85 || row.position.pct <= 15)
  return (
    <span
      title={note}
      className={cn(
        'num inline-flex flex-none items-center rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none font-medium',
        extreme ? 'bg-warn-bg text-warn' : 'bg-tile text-muted',
      )}
    >
      历史 {txt}
    </span>
  )
}

export function MarketTempView() {
  const {snapshot} = useScene()
  const trend = useTrend()
  const metricFeed = useMetrics()
  const pulse = usePulse()
  const positionRows = metricRows(metricFeed.data, 'markettemp')
  const positionFor = (id: string, date: string | null, value: number | null): MetricRow | undefined => {
    const row = positionRows.find(r => r.id === id)
    // 异步刷新期间仅在交易日与读数一致时挂载历史分位，避免跨日错配
    return date && date === metricFeed.data?.trade_date && row?.value != null && value != null &&
      Math.abs(row.value - value) <= Math.max(1, Math.abs(value)) * 1e-8
      ? row
      : undefined
  }
  const docTick = useChartThemeVersion()
  const size = usePanelContainerSize()
  const [sel, setSel] = useState('sh000001')
  const [showAnchors, setShowAnchors] = useState(true)
  const [pickedAnchor, setPickedAnchor] = useState<string | null>(null)
  const mainResizeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const renderArgs = useRef<{
    main: IndexIn
    anchors: AnchorEvent[]
    showAnchors: boolean
    showTime: boolean
    median: (number | null)[] | null
    samples: Map<string, string> | null
  } | null>(null)

  const {ref: mainEl, chart: mainChart} = useEChartsHost({
    renderer: 'canvas',
    onInit: (c, el) => {
      installTipCalm(c)
      const disposeTip = installTipReset(c)
      rememberChart(el, c)
      const onClick = (params: unknown) => {
        const ev = (params as {data?: {ev?: AnchorEvent}} | undefined)?.data?.ev
        if (ev) {
          setPickedAnchor(`${ev.time} ${ev.name}${ev.dir === 'down' ? '回落' : '异动拉升'}（财联社）`)
        }
      }
      c.on('click', onClick)
      return () => {
        if (mainResizeTimer.current) clearTimeout(mainResizeTimer.current)
        mainResizeTimer.current = null
        c.off('click', onClick)
        disposeTip()
      }
    },
    onResize: c => {
      if (mainResizeTimer.current) clearTimeout(mainResizeTimer.current)
      mainResizeTimer.current = setTimeout(() => {
        mainResizeTimer.current = null
        const a = renderArgs.current
        if (a && !c.isDisposed()) renderMainWithAnchors(c, a.main, a.anchors, a.showAnchors, a.showTime, chartPalette(), a.median, a.samples)
      }, 160)
    },
  })
  const {ref: amtEl, chart: amtChart} = useEChartsHost({
    renderer: 'canvas',
    onInit: (c, el) => {
      installTipCalm(c)
      const disposeTip = installTipReset(c)
      rememberChart(el, c)
      return disposeTip
    },
  })

  const data = trend.data
  const indices = data ? indexCards(data.indices) : EMPTY_INDICES
  const main = indices.find(i => i.code === sel) ?? indices[0] ?? null
  const anchors = EMPTY_ANCHORS
  const hasMain = !!main && main.points.some(p => p.price != null)

  const median = useMemo(
    () => (pulse.data && main?.date && pulse.data.trade_date === main.date
      ? medianSlots(pulse.data.today, t => slotIndexIn(SLOTS, t.slice(0, 5)), SLOTS.length)
      : null),
    [pulse.data, main?.date],
  )

  const samples = useMemo(() => pulse.data?.observed
    ? new Map((pulse.data.today ?? []).map(r => [r.time.slice(0, 5), '截面中位 ' + r.time + ' · ' + r.total + '/' + r.expected]))
    : null, [pulse.data])
  const compact = size.w > 0 && size.w < 380
  const indexCols = size.w >= 320 ? 3 : 2
  const tightBar = size.w > 0 && size.w < 560
  const hideSpark = tightBar
  const showAmount = size.w === 0 ? true : size.w >= 340 && size.h >= (compact ? 430 : 360)
  const amtHeight = Math.round(Math.max(68, Math.min(168, (size.h || 460) * 0.2)))
  const showTimeOnMain = !showAmount
  const hasRatio = showAmount && !!data && !data.amount.todayIncomplete
    && data.amount.today.length > 0 && data.amount.prev.length > 0

  useEffect(() => {
    if (main && main.code !== sel) setSel(main.code)
  }, [main, sel])

  useEffect(() => {
    if (!mainChart) return
    if (!data || !main) {
      mainChart.clear()
      renderArgs.current = null
      return
    }
    renderArgs.current = {main, anchors, showAnchors, showTime: showTimeOnMain, median, samples}
    renderMainWithAnchors(mainChart, main, anchors, showAnchors, showTimeOnMain, chartPalette(), median, samples)
  }, [mainChart, data, main, anchors, showAnchors, median, samples, showTimeOnMain, docTick])

  useEffect(() => {
    if (!amtChart || !data || !showAmount) return
    renderAmountBipolar(amtChart, data.amount, chartPalette())
  }, [amtChart, data, showAmount, docTick])

  const select = (it: IndexIn | null) => {
    if (!it || it.code === main?.code) return
    setSel(it.code)

  }

  if (!data) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 原始报错进悬停说明：正文只说结果，重试状态由面板顶部给出 */}
        <PanelEmpty>{trend.quality === 'error' ? <span title={trend.error ?? undefined}>大盘分时未取到</span> : '读取指数分时…'}</PanelEmpty>
      </div>
    )
  }
  if (!main) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <PanelEmpty>{trend.error ? `大盘分时暂不可用：${shortError(trend.error, 80)}` : '没有取到大盘分时'}</PanelEmpty>
      </div>
    )
  }

  const state = amountState(data.amount)
  const amountUnavailable = data.amount.todayIncomplete
  const current = snapshot.data
  const lastSample = pulse.data?.today?.filter(r=>r.median != null).at(-1)
  const lastMed = current?.market.median ?? latestFinite(median)
  const selected = current?.indices.find(x=>x.code.slice(0,6)===main.code.slice(2))
  const scissor = selected?.pct === main.changePct && current?.market.median != null ? selected?.gap : null
  const tone = state.tag === '放量' ? 'text-up bg-up-bg' : state.tag === '缩量' ? 'text-down bg-down-bg' : 'text-muted bg-tile'
  const indexAt = indexAsOf(main)
  const asOfLabel = indexAt ? `分时 ${indexAt}` : (data.amount.todayDate ? `分时 ${data.amount.todayDate}` : '—')
  const indexSource = main.provider || data.provider || '来源未提供'
  const indexNote = main.retained ? ' · 沿用' : ''
  const amountSource = data.amount.provider && data.amount.provider !== indexSource ? ` · 量能 ${data.amount.provider}` : ''
  const anchorNote = main.code === 'sh000001' && anchors.length ? ' · 异动 财联社' : ''

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {trend.error && (
        <PanelStatusBar
          tone={trend.quality === 'error' ? 'stale' : 'partial'}
          asOf={asOfText(trend.asOf, trend.fetchedAt)}
        >
          {trend.quality === 'error'
            ? <>本次未更新：{shortError(trend.error, 80)}<FeedRetryNote feed={trend} /></>
            : shortError(trend.error, 80)}
        </PanelStatusBar>
      )}
      {/* 五指数水平切换条 */}
      <div
        className="grid flex-none border-b border-row-line bg-tile/35"
        style={{gridTemplateColumns: `repeat(${compact ? indexCols : Math.max(1, indices.length)}, minmax(0, 1fr))`}}
      >
        {indices.map(it => {
          const active = it.code === main.code
          return (
            <button
              key={it.code}
              type="button"
              aria-pressed={active}
              title={`切换到 ${it.name} 分时`}
              onClick={() => select(it)}
              className={cn(
                'relative flex min-w-0 flex-col gap-0.5 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none',
                tightBar ? 'px-1.5 py-1' : 'px-2.5 py-1.5',
                active ? 'bg-panel' : 'hover:bg-hover/70',
              )}
            >
              {active && <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" aria-hidden />}
              <span className={cn("flex min-w-0 justify-between text-[11px]",tightBar?"flex-col gap-0.5":"items-baseline gap-1")}>
                <span className={cn('min-w-0 truncate', active ? 'font-medium text-fg' : 'text-muted')}>{it.name}</span>
                <span className={cn('num shrink-0 font-medium', dirClass(it.changePct))}>{fmtPct(it.changePct)}</span>
              </span>
              <span className="flex min-w-0 items-end gap-1.5">
                <span className={cn('num shrink-0 leading-tight font-semibold text-fg', tightBar ? 'text-[12px]' : 'text-[13px]')}>{fmtPrice(it.price, 2)}</span>
                {!hideSpark && (
                  <svg className={cn('h-[16px] min-w-[24px] flex-1', dirClass(it.changePct))} viewBox="0 0 64 20" preserveAspectRatio="none" aria-hidden="true">
                    <path d={sparkPoints(mainSlots(it.points, SLOTS).price.map(price=>({price})))} fill="none" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                  </svg>
                )}
              </span>
            </button>
          )
        })}
      </div>

      {/* 盘面状态诊断条：图例实值、剪刀差结论、异动标注开关 */}
      <div className="flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 pt-2 pb-1 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted">
          <span className="flex items-center gap-1.5">
            <i className="inline-block h-[2px] w-2.5 bg-chart-price" />
            <span>{main.name}</span>
            <b className={cn('num font-semibold', dirClass(main.changePct))}>{fmtPct(main.changePct)}</b>
          </span>
          {lastMed != null && (
            <span className="flex items-center gap-1.5">
              <i className="inline-block h-[2px] w-2.5 bg-chart-avg" />
              <span>{current?.market.median != null ? '市场中位 ' + (current.live ? current.end : current.cutoff) : '走势中位 ' + lastSample?.time}</span>
              <b className={cn('num font-semibold', dirClass(lastMed))}>{fmtPct(lastMed)}</b>
            </span>
          )}
          {main.code === 'sh000001' && (
            <PosBadge row={positionFor('sh_index_pct', main.date, main.changePct)} />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {scissor!=null&&<span className="num rounded-[4px] bg-tile px-1.5 py-0.5 text-[11px] leading-none text-muted">指数 − 市场中位 {scissor>0?'+':''}{scissor.toFixed(2)} pp</span>}
          {main.code === 'sh000001' && anchors.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAnchors(v => !v)}
              className={cn(
                'num cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none',
                showAnchors ? 'bg-tile text-fg hover:bg-hover' : 'text-faint hover:bg-hover hover:text-muted',
              )}
              title={showAnchors ? '暂时隐藏图上板块异动标注' : '显示图上板块异动标注'}
            >
              异动 {showAnchors ? anchors.length : '已藏'}
            </button>
          )}
        </div>
      </div>

      {pickedAnchor && (
        <div className="mx-3.5 mb-1 flex flex-none items-center justify-between rounded-[6px] bg-link-bg px-2.5 py-1 text-[11px] text-link">
          <span className="truncate">已定位异动：{pickedAnchor}</span>
          <button type="button" className="ml-2 text-faint hover:text-fg" onClick={() => setPickedAnchor(null)}>关闭</button>
        </div>
      )}

      {/* 主图：分时 + 全市场中位数 + 原位板块异动 */}
      <div className="relative min-h-[88px] flex-1">
        {hasMain
          ? <div ref={mainEl} className="absolute inset-0" role="img" aria-label={`${main.name} 当日分时与涨跌中位数`} />
          : <PanelEmpty><span title={main.minuteError}>{main.name}当日分钟数据暂缺</span></PanelEmpty>}
      </div>

      {/* 量能比副图：零上放量、零下缩量 + 较昨同刻增减额 + 历史分位 */}
      {showAmount && (
        <section className="flex-none border-t border-row-line px-3.5 pt-2 pb-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pb-1 text-[11px] text-muted">
            {!amountUnavailable && state.tag && (
              <span className={cn('rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none font-semibold', tone)}>
                {state.tag}
              </span>
            )}
            <span title={[data.amount.provider,amountUnavailable,"沪指与深综指累计成交额，不含北交所"].filter(Boolean).join(" · ")}>
              {amountUnavailable ? (
                <>沪深累计 <b>{turnoverText(data.amount.todayTotal)}</b> · {amountUnavailable} · 昨全天 {turnoverText(data.amount.prevTotal)}</>
              ) : state.delta != null ? (
                <>
                  沪深累计 <b className="num text-[12px] font-semibold text-fg">{turnoverText(data.amount.todayTotal)}</b>
                  <span className="mx-1 text-faint">·</span>
                  较昨同刻{' '}
                  <b className={cn('num font-semibold', state.delta != null && state.delta >= 0 ? 'text-up' : 'text-down')}>
                    {fmtSignedMoneyDelta(state.delta)}
                  </b>
                  {state.diff != null && (
                    <span className={cn('num ml-1', state.diff >= 0 ? 'text-up' : 'text-down')}>
                      ({fmtPct(state.diff)})
                    </span>
                  )}
                </>
              ) : (
                <>
                  今日 {shortDate(data.amount.todayDate) || '—'}{' '}
                  <b className="num text-[12px] font-semibold text-fg">{turnoverText(data.amount.todayTotal)}</b>
                  <span className="mx-1 text-faint">·</span>
                  昨全天 {turnoverText(data.amount.prevTotal)}
                </>
              )}
            </span>
            {data.amount.curveEnd && !amountUnavailable && <span className="text-warn">分钟{data.amount.curveEnd === '—' ? '暂无' : '至 ' + data.amount.curveEnd}</span>}
            <PosBadge row={positionFor('amount_total' , data.amount.todayDate, data.amount.todayTotal)} />
            {!amountUnavailable && (
              <span className="num ml-auto whitespace-nowrap text-faint">
                沪 {turnoverText(data.amount.todaySH)} · 深 {turnoverText(data.amount.todaySZ)}
              </span>
            )}
          </div>
          {hasRatio && <div ref={amtEl} className="w-full" style={{height: amtHeight}} role="img" aria-label="两市成交额量能比：零上红放量，零下绿缩量" />}
        </section>
      )}

      <PanelFoot
        left={`${indices.filter(i=>i.points.length).length} 条分时`}
        right={<span title={[indexSource + amountSource,main.minuteError].filter(Boolean).join(" · ")}>{asOfLabel}{indexNote}{anchorNote}</span>}
      />
    </div>
  )
}
