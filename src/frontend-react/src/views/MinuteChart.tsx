import {useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode} from 'react'
import {encodeChartHtml, useChartThemeVersion, useEChartsHost, type ECharts} from './EChartsHost'
import {axisPointers, cancelPendingChartTip, CHART_TIP_HIDE_DELAY_MS, CHART_TIP_SHOW_DELAY_MS, fmtPricePointer, installTipCalm, installTipReset, joinVol, rememberChart, tipPosition} from '../lib/chartTip'
import {chartPalette, withAlpha, DASH_AVG, DASH_PRECLOSE, DASH_PREV, type ChartPalette} from '../lib/chartTheme'
import {cn} from '../lib/cn'
import {normalizeAsOf} from '../lib/contract'
import {dirClass, fmtPct, fmtPrice, fmtSigned} from '../lib/format'
import {SLOTS, minutePct, minuteScale, minuteSlots, slotIndex, type MinuteSeries, type MinuteSlot} from '../lib/minuteSeries'
import {ChartLegend, type LegendItem} from './ChartLegend'
import {QuoteHeadline} from './QuoteHeadline'

export type {MinutePoint, MinuteSeries} from '../lib/minuteSeries'

const MIDDAY_LABEL_AT = 120

export interface MinuteChartBenchmark {
  id?: string
  label: string
  date: string
  /** 同一套分钟槽中各点的涨幅（百分数）。缺点留 null。 */
  pctBySlot: readonly (number | null)[]
}

export interface MinuteChartRange {
  from: string
  to: string
  note?: string
}

export interface MinuteChartEvent {
  slot: number
  time: string
  label: string
  detail?: string
  kind: 'seal' | 'reopen' | 'sector' | 'anomaly'
  bull: boolean | null
}

export interface MinuteChartProps {
  series: MinuteSeries | null
  label?: string
  /** 同一交易日内换证券时，与读数一起重置局部游标。 */
  seriesKey?: string
  digits?: number
  /** 配合有确定高度的面板，由图表填充余量。独立使用默认有可见高度。 */
  fill?: boolean
  stale?: boolean
  benchmark?: MinuteChartBenchmark | null
  ranges?: readonly MinuteChartRange[]
  events?: readonly MinuteChartEvent[]
  /** nonce 支持连续同步到同一分钟。 */
  cursor?: {time: string | null; nonce: number}
  /** 仅本地移动和清除光标时通知，外部游标回放不触发。 */
  onCursorChange?: (time: string | null) => void
  /** 在用户开始操作游标时接回控制权。 */
  onLocalInput?: () => void
  slots?: {
    readout?: ReactNode
    controls?: ReactNode
    status?: ReactNode
    empty?: ReactNode
    footer?: ReactNode
  }
}

const NO_RANGES: readonly MinuteChartRange[] = []
const NO_EVENTS: readonly MinuteChartEvent[] = []
type MinuteLine = 'price' | 'avg' | 'pre'
type HiddenLines = Partial<Record<MinuteLine, boolean>>

function tooltip(
  d: MinuteSeries,
  s: MinuteSlot,
  i: number,
  digits: number,
  p: ChartPalette,
  bench: MinuteChartBenchmark | null,
  eventsAtSlot: readonly MinuteChartEvent[],
  hidden: HiddenLines,
): string {
  const pct = minutePct(s.price, d.preClose)
  const color = pct == null ? undefined : pct >= 0 ? p.up : p.down
  const row = (k: string, v: string, c?: string) =>
    `<div style="display:flex;justify-content:space-between;gap:14px;line-height:18px"><span style="color:${p.text}">${encodeChartHtml(k)}</span><b style="font-weight:600;color:${c ?? p.fg};font-variant-numeric:tabular-nums">${encodeChartHtml(v)}</b></div>`
  const rows = [row('价格', fmtPrice(s.price, digits), color)]
  if (d.showAvg !== false && !hidden.avg) rows.push(row('均价', fmtPrice(s.avg, digits)))
  rows.push(row('涨幅', fmtPct(pct), color))
  if (bench && bench.pctBySlot[i] != null) {
    const bp = bench.pctBySlot[i]!
    const alpha = pct != null ? pct - bp : null
    rows.push(row(`参照(${bench.label})`, fmtPct(bp), bp >= 0 ? p.up : p.down))
    if (alpha != null) {
      rows.push(row('相对超额', `${fmtSigned(alpha)} 个百分点`, alpha >= 0 ? p.up : p.down))
    }
  }
  rows.push(row('成交量', joinVol(s.volume)))
  if (eventsAtSlot.length > 0) {
    rows.push(
      row(
        '同刻事件',
        eventsAtSlot.map(e => e.label).join(' · '),
        eventsAtSlot[0].bull === false ? p.down : p.up,
      ),
    )
  }
  return `<div style="min-width:152px;padding:6px 9px;font-size:12px;color:${p.fg}">
    <div style="color:${p.text};margin-bottom:3px">${SLOTS[i] ?? ''}</div>${rows.join('')}</div>`
}

function annotationAreas(anns: readonly MinuteChartRange[], p: ChartPalette): unknown[] {
  const out: unknown[] = []
  for (const a of anns) {
    if (!SLOTS.includes(a.from) || !SLOTS.includes(a.to)) continue
    out.push([
      {
        xAxis: a.from,
        itemStyle: {color: withAlpha(p.accent, 0.12)},
        label: {
          show: !!a.note,
          formatter: a.note ?? '',
          position: 'insideTop',
          color: p.text,
          fontSize: 10,
          overflow: 'truncate',
          width: 120,
        },
      },
      {xAxis: a.to},
    ])
  }
  return out
}

function renderMinuteChart(
  chart: ECharts,
  d: MinuteSeries,
  slots: readonly MinuteSlot[],
  digits: number,
  p: ChartPalette,
  anns: readonly MinuteChartRange[],
  events: readonly MinuteChartEvent[],
  bench: MinuteChartBenchmark | null,
  hidden: HiddenLines,
) {
  const rawScale = minuteScale(d)
  const {base, hasPreClose} = rawScale
  const isBaseTick = (value: number) => Math.abs(value - base) < 1e-9
  let span = rawScale.span

  // 若启用同轴参照且有昨收，按同一 0% 基准把参照涨跌幅映射到价格轴，必要时扩一点点半幅保证参照线不裁边
  const benchMapped: (number | null)[] =
    bench && hasPreClose && base > 0
      ? bench.pctBySlot.map(bp => (bp == null ? null : base * (1 + bp / 100)))
      : []

  if (benchMapped.length > 0 && base > 0) {
    let maxDiff = 0
    for (const v of benchMapped) {
      if (v != null) maxDiff = Math.max(maxDiff, Math.abs(v - base))
    }
    if (maxDiff * 1.06 > span) span = maxDiff * 1.06
  }

  const price = slots.map(s => s.price)
  const priceOpacity = hidden.price ? 0 : undefined
  const avg = d.showAvg !== false && !hidden.avg ? slots.map(s => s.avg) : []
  const volume = slots.map(s => ({
    value: s.volume,
    itemStyle: {color: s.up == null ? p.text : withAlpha(s.up ? p.up : p.down, 0.75)},
  }))
  const apX = axisPointers(2, 1)
  const apY = axisPointers(3, 0, fmtPricePointer(digits))
  const areas = annotationAreas(anns, p)

  const eventsBySlot = new Map<number, MinuteChartEvent[]>()
  for (const ev of events) {
    const arr = eventsBySlot.get(ev.slot) ?? []
    arr.push(ev)
    eventsBySlot.set(ev.slot, arr)
  }

  cancelPendingChartTip(chart)
  chart.setOption({
    animation: false,
    backgroundColor: 'transparent',
    textStyle: {fontFamily: getComputedStyle(document.body).fontFamily},
    grid: [{left: 52, right: 48, top: 10, height: '62%'}, {left: 52, right: 48, top: '76%', bottom: 20}],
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
      extraCssText: 'border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.45);',
      textStyle: {color: p.fg, fontSize: 12},
      formatter: (ps: unknown) => {
        const idx = (ps as {dataIndex?: number}[] | undefined)?.[0]?.dataIndex
        return idx == null || !slots[idx]
          ? ''
          : tooltip(d, slots[idx], idx, digits, p, bench, eventsBySlot.get(idx) ?? [], hidden)
      },
    },
    axisPointer: {
      link: [{xAxisIndex: 'all'}],
      lineStyle: {color: p.faint, type: 'dashed', width: 1},
      crossStyle: {color: p.faint, type: 'dashed', width: 1},
      label: {backgroundColor: p.dark ? '#303136' : '#27272a', color: '#f4f4f5', fontSize: 10},
    },
    xAxis: [
      {
        type: 'category',
        data: SLOTS,
        boundaryGap: true,
        axisPointer: apX[0],
        axisLine: {lineStyle: {color: p.line}},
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
      {type: 'category', gridIndex: 1, data: SLOTS, axisPointer: apX[1], axisLabel: {show: false}, axisTick: {show: false}, axisLine: {lineStyle: {color: p.line}}},
    ],
    yAxis: [
      {
        min: base - span,
        max: base + span,
        interval: span / 2,
        splitLine: {lineStyle: {color: p.grid}},
        axisPointer: apY[0],
        axisLine: {show: false},
        axisTick: {show: false},
        axisLabel: {
          fontSize: 10,
          color: (v: number) => (isBaseTick(v) ? p.text : p.faint),
          formatter: (v: number) => v.toFixed(digits),
        },
      },
      {gridIndex: 1, splitNumber: 2, axisPointer: apY[1], axisLabel: {show: false}, splitLine: {show: false}},
      {
        min: base - span,
        max: base + span,
        interval: span / 2,
        position: 'right',
        splitLine: {show: false},
        axisPointer: apY[2],
        axisLine: {show: false},
        axisTick: {show: false},
        axisLabel: {
          show: hasPreClose,
          fontSize: 10,
          color: (v: number) => (isBaseTick(v) ? p.text : v > base ? p.up : p.down),
          formatter: (v: number) => isBaseTick(v) ? '0.00%' : ((v / base - 1) * 100).toFixed(2) + '%',
        },
      },
    ],
    series: [
      {
        name: '价格',
        type: 'line',
        data: price,
        showSymbol: false,
        connectNulls: false,
        // 价格序列仍为十字光标和标注提供分钟落点。
        emphasis: {disabled: !!hidden.price},
        lineStyle: {width: 1.5, color: p.price, opacity: priceOpacity},
        areaStyle: {
          opacity: priceOpacity,
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              {offset: 0, color: withAlpha(p.price, p.dark ? 0.16 : 0.12)},
              {offset: 1, color: withAlpha(p.price, 0)},
            ],
          },
        },
        itemStyle: {color: p.price, opacity: priceOpacity},
        color: p.price,
        ...(hasPreClose && !hidden.pre
          ? {markLine: {symbol: 'none', silent: true, lineStyle: {type: DASH_PRECLOSE, color: p.faint}, label: {show: false}, data: [{yAxis: base}]}}
          : {}),
        ...(areas.length ? {markArea: {silent: true, data: areas}} : {}),
        ...(events.length ? {markPoint: {
          silent: true,
          label: {show: false},
          data: events.flatMap(m => (price[m.slot] == null ? [] : [{
            symbol: m.kind === 'sector' ? 'diamond' : 'circle',
            symbolSize: m.kind === 'seal' ? 8 : m.kind === 'sector' ? 8.5 : 6.5,
            coord: [m.slot, price[m.slot]],
            itemStyle: {
              color: m.kind === 'sector' ? p.accent : m.bull == null ? p.faint : m.bull ? p.up : p.down,
              borderColor: p.dark ? '#000' : '#fff',
              borderWidth: 1.2,
            },
          }])),
        }} : {}),
      },
      {
        name: '均价',
        type: 'line',
        data: avg,
        showSymbol: false,
        connectNulls: false,
        lineStyle: {width: 1, type: DASH_AVG, color: p.avg},
        itemStyle: {color: p.avg},
        color: p.avg,
      },
      ...(benchMapped.length > 0
        ? [{
            name: '同轴参照',
            type: 'line' as const,
            data: benchMapped,
            showSymbol: false,
            connectNulls: false,
            silent: true,
            lineStyle: {width: 1.1, type: DASH_PREV, color: withAlpha(p.accent, p.dark ? 0.65 : 0.55)},
            itemStyle: {color: p.accent},
          }]
        : []),
      {name: '量', type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: volume},
      {type: 'line', yAxisIndex: 2, data: [], silent: true},
    ],
  }, true)
}

export function MinuteChart({
  series,
  label,
  seriesKey,
  digits = 2,
  fill = false,
  stale = false,
  benchmark,
  ranges = NO_RANGES,
  events = NO_EVENTS,
  cursor,
  onCursorChange,
  onLocalInput,
  slots,
}: MinuteChartProps) {
  const themeTick = useChartThemeVersion()
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [hidden, setHidden] = useState<HiddenLines>({})
  const [hiddenBenchmark, setHiddenBenchmark] = useState<string | null>(null)
  const pickedSlot = useRef<number | null>(null)
  const replayingCursor = useRef(false)
  const callbacks = useRef({onCursorChange, onLocalInput})
  const syncedSlot = useRef<number | undefined>(undefined)

  const hasPoints = !!series?.points.length
  const allSlots = useMemo(() => series && hasPoints ? minuteSlots(series) : [], [series, hasPoints])
  const day = normalizeAsOf(series?.date)?.slice(0, 10)
  const hasPreClose = series?.preClose != null && series.preClose > 0
  const alignedBenchmark = benchmark && hasPreClose && day && day === normalizeAsOf(benchmark.date)?.slice(0, 10)
    ? benchmark
    : null
  const benchmarkId = benchmark?.id ?? benchmark?.label
  const visibleBenchmark = hiddenBenchmark === benchmarkId ? null : alignedBenchmark
  const externalSlot = cursor?.time ? slotIndex(cursor.time) : undefined

  useEffect(() => {
    callbacks.current = {onCursorChange, onLocalInput}
    syncedSlot.current = externalSlot
  }, [onCursorChange, onLocalInput, externalSlot])

  const updateReadout = useCallback((slot: number | null, notify: boolean) => {
    if (pickedSlot.current === slot) return
    pickedSlot.current = slot
    setHoverIdx(slot)
    if (notify) callbacks.current.onCursorChange?.(slot == null ? null : SLOTS[slot])
  }, [])

  const {ref: box, chart, chartRef} = useEChartsHost({
    renderer: 'canvas',
    onInit: (c, el) => {
      installTipCalm(c)
      const disposeTip = installTipReset(c)
      rememberChart(el, c)
      const zr = c.getZr()
      const onMove = () => callbacks.current.onLocalInput?.()
      const onAxisPointer = (evt: unknown) => {
        const idx = (evt as {axesInfo?: {value?: number}[]})?.axesInfo?.[0]?.value
        if (!replayingCursor.current && typeof idx === 'number' && SLOTS[idx]) updateReadout(idx, true)
      }
      const onGlobalOut = () => updateReadout(null, true)
      zr.on('mousemove', onMove)
      c.on('updateAxisPointer', onAxisPointer)
      c.on('globalout', onGlobalOut)
      return () => {
        zr.off('mousemove', onMove)
        c.off('updateAxisPointer', onAxisPointer)
        c.off('globalout', onGlobalOut)
        disposeTip()
      }
    },
  })

  const focusMinuteAt = useCallback((slot: number | null, notify: boolean) => {
    if (notify && slot != null) callbacks.current.onLocalInput?.()
    updateReadout(slot, notify)
    replayingCursor.current = true
    try {
      chartRef.current?.dispatchAction(slot == null
        ? {type: 'hideTip'}
        : {type: 'showTip', seriesIndex: 0, dataIndex: slot})
    } finally {
      replayingCursor.current = false
    }
  }, [chartRef, updateReadout])

  useEffect(() => {
    focusMinuteAt(null, false)
  }, [focusMinuteAt, seriesKey, series?.date])

  useEffect(() => setHiddenBenchmark(null), [benchmarkId, seriesKey])

  useEffect(() => {
    if (!chart) return
    if (!series || !hasPoints) {
      cancelPendingChartTip(chart)
      chart.clear()
      updateReadout(null, false)
      return
    }
    const raf = requestAnimationFrame(() => {
      renderMinuteChart(chart, series, allSlots, digits, chartPalette(), ranges, events, visibleBenchmark, hidden)
      if (syncedSlot.current != null) focusMinuteAt(syncedSlot.current, false)
    })
    return () => cancelAnimationFrame(raf)
  }, [chart, series, allSlots, digits, hasPoints, themeTick, ranges, events, visibleBenchmark, hidden, focusMinuteAt, updateReadout])

  useEffect(() => {
    if (!hasPoints || externalSlot == null) return
    const raf = requestAnimationFrame(() => focusMinuteAt(externalSlot, false))
    return () => cancelAnimationFrame(raf)
  }, [cursor?.nonce, externalSlot, hasPoints, focusMinuteAt])

  const lastIdx = useMemo(() => {
    for (let i = allSlots.length - 1; i >= 0; i--) {
      if (allSlots[i].price != null) return i
    }
    return null
  }, [allSlots])

  const activeSlotIdx = hoverIdx != null && allSlots[hoverIdx] ? hoverIdx : lastIdx
  const activeSlot = activeSlotIdx == null ? null : allSlots[activeSlotIdx]
  const activePrice = activeSlot?.price ?? null
  const activeTime = activeSlotIdx == null ? null : SLOTS[activeSlotIdx]
  const pct = activePrice != null && series ? minutePct(activePrice, series.preClose) : null
  const activeBenchPct = alignedBenchmark && activeSlotIdx != null ? alignedBenchmark.pctBySlot[activeSlotIdx] ?? null : null
  const excessPct = pct != null && activeBenchPct != null ? pct - activeBenchPct : null

  function lineLegend(key: MinuteLine, item: Omit<LegendItem, 'key' | 'visible' | 'onToggle'>): LegendItem {
    return {
      ...item,
      key,
      visible: !hidden[key],
      onToggle: hasPoints ? () => setHidden(prev => ({...prev, [key]: !prev[key]})) : undefined,
    }
  }

  const legendItems = [lineLegend('price', {label: '分时', swatch: 'solid', color: 'var(--chart-price)'})]
  if (series?.showAvg !== false) {
    legendItems.push(lineLegend('avg', {
      label: '均价', swatch: 'dashed', color: 'var(--chart-avg)',
      value: fmtPrice(activeSlot?.avg ?? null, digits), valueWidth: digits > 2 ? 'wide' : 'number', optional: true,
    }))
  }
  if (alignedBenchmark) {
    legendItems.push({
      key: 'bench', label: alignedBenchmark.label, swatch: 'dashed', color: 'var(--accent)',
      value: fmtPct(activeBenchPct), valueWidth: 'number', valueClass: dirClass(activeBenchPct), optional: true,
      visible: !!visibleBenchmark,
      onToggle: hasPoints && benchmarkId != null
        ? () => setHiddenBenchmark(prev => prev === benchmarkId ? null : benchmarkId)
        : undefined,
    })
  }
  if (hasPreClose) {
    legendItems.push(lineLegend('pre', {
      label: '昨收', swatch: 'dotted', color: 'var(--faint)',
      value: fmtPrice(series.preClose, digits), valueWidth: digits > 2 ? 'wide' : 'number', optional: true,
    }))
  }

  function releaseMinuteFocus() {
    focusMinuteAt(null, true)
  }

  function moveCursorByKey(event: KeyboardEvent<HTMLDivElement>) {
    const end = SLOTS.length - 1
    const from = activeSlotIdx ?? 0
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        focusMinuteAt(Math.max(0, from - 1), true)
        break
      case 'ArrowRight':
      case 'ArrowUp':
        focusMinuteAt(Math.min(end, from + 1), true)
        break
      case 'Home':
        focusMinuteAt(0, true)
        break
      case 'End':
        focusMinuteAt(end, true)
        break
      case 'Escape':
        if (hoverIdx == null) return
        releaseMinuteFocus()
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-[34px] flex-none flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3.5 py-2 text-[12px]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <QuoteHeadline price={activePrice} changePct={pct} digits={digits} />
          {activeTime && (
            <span className={cn('num inline-flex h-[20px] items-center whitespace-nowrap text-[11px] leading-none', hoverIdx != null ? 'font-medium text-fg' : 'text-faint')}>
              {hoverIdx != null ? '查看' : stale ? '旧图' : '最新'} {activeTime}
            </span>
          )}
          {slots?.readout && (
            <div className="inline-flex items-center gap-1.5 border-l border-line pl-2.5 empty:hidden">
              {slots.readout}
            </div>
          )}
          {alignedBenchmark && (
            <span
              className={cn('num inline-flex h-[20px] items-center gap-1 whitespace-nowrap text-[11px] leading-none text-muted', !visibleBenchmark && 'invisible')}
              title={'相对' + alignedBenchmark.label + '的同分钟涨幅差'}
            >
              <span>超额</span>
              <b className={cn('w-[7ch] text-right font-semibold', dirClass(excessPct))}>{fmtSigned(excessPct)}</b>
              <span className={cn(excessPct == null && 'invisible')}>个百分点</span>
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <ChartLegend items={legendItems} />
          {slots?.controls}
        </div>
      </div>

      {slots?.status}

      <div className={cn('relative min-h-0', fill ? 'flex-1' : 'h-64 flex-none')}>
        <div
          ref={box}
          className="absolute inset-0 focus-visible:outline-offset-2"
          role={hasPoints ? 'slider' : 'img'}
          aria-label={label ? '分时 ' + label : '分时'}
          aria-valuemin={hasPoints ? 0 : undefined}
          aria-valuemax={hasPoints ? SLOTS.length - 1 : undefined}
          aria-valuenow={hasPoints ? activeSlotIdx ?? 0 : undefined}
          aria-valuetext={hasPoints ? (activeTime ? activeTime + ' ' + fmtPrice(activePrice, digits) : '暂无有效价格') : undefined}
          tabIndex={hasPoints ? 0 : undefined}
          onKeyDown={hasPoints ? moveCursorByKey : undefined}
          onBlur={releaseMinuteFocus}
        />
        {!hasPoints && (
          <div className="absolute inset-0 flex bg-panel">
            {slots?.empty ?? (
              <div className="flex w-full items-center justify-center px-3 text-[12px] text-muted">暂无分时数据</div>
            )}
          </div>
        )}
      </div>

      {events.length > 0 && hasPoints && (
        <div
          className="wb-scroll-x flex h-[24px] flex-none items-center gap-1.5 overflow-x-auto border-t border-row-line whitespace-nowrap px-3 text-[11px] [scrollbar-width:none]"
          onPointerLeave={releaseMinuteFocus}
          data-minute-marks={events.length}
        >
          {events.map(m => {
            const active = hoverIdx === m.slot
            return (
              <button
                key={`${m.slot}-${m.label}`}
                type="button"
                onPointerEnter={() => focusMinuteAt(m.slot, true)}
                onFocus={() => focusMinuteAt(m.slot, true)}
                onBlur={releaseMinuteFocus}
                onClick={() => focusMinuteAt(m.slot, true)}
                title={`${m.time} ${m.label}${m.detail ? ` · ${m.detail}` : ''}（悬停或点击定位到该分钟）`}
                className={cn(
                  'inline-flex flex-none items-center gap-1 rounded-[5px] px-1.5 py-0.5 transition-colors',
                  active ? 'bg-row-on text-fg ring-1 ring-accent/35' : 'hover:bg-hover',
                )}
              >
                <i
                  className={cn(
                    'inline-block size-[6px] rounded-full',
                    m.kind === 'sector'
                      ? 'bg-accent'
                      : m.bull == null
                        ? 'bg-faint'
                        : m.bull
                          ? 'bg-up'
                          : 'bg-down',
                  )}
                />
                <span className="num text-[10.5px] text-faint">{m.time}</span>
                <span className={cn('text-[11px]', active ? 'font-medium text-fg' : 'text-muted')}>{m.label}</span>
              </button>
            )
          })}
        </div>
      )}

      {slots?.footer}
    </div>
  )
}
