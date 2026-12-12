import {useEffect, useRef, useState, type ReactNode} from 'react'
import {useChartThemeVersion, useEChartsHost} from './EChartsHost'
import {chartPalette, withAlpha} from '../lib/chartTheme'
import {cn} from '../lib/cn'
import {fmtRate} from '../lib/format'
import {inPlot, plotWindow, type PlotWindow} from './quadrantWindow'

export interface QuadrantPoint {
  id: string
  name: string
  x: number
  y: number
  count: number | null
  share: number | null
  /** 同日板块内涨停家数（跨源注入，可选） */
  ztCount?: number
  /** 同日板块内最高连板数（跨源注入，可选） */
  maxBoard?: number | null
  /** 同日盘面异动脉搏短串（如 09:35↑，可选） */
  pulseText?: string | null
}

/** Display only: coordinates, size and ratio are provided by the consumer. */
export function Quadrant({
  points,
  selected,
  onSelect,
  onOpen,
  aggregate, omitted = 0,
  toolbarRight,
}: {
  points: readonly QuadrantPoint[]
  selected?: string
  onSelect: (id: string, name: string) => void
  /** 双击气泡：打开这个点的详情（如板块看板）；不给就不响应双击 */
  onOpen?: (id: string, name: string) => void
  /** 缺坐标未上图的板块数 */
  aggregate?:boolean
  omitted?: number
  /** 右侧附加控件槽（如重叠气泡定位选择菜单），与缩放按钮合并为单行控制条 */
  toolbarRight?: ReactNode
}) {
  const select = useRef(onSelect)
  select.current = onSelect
  const open = useRef(onOpen)
  open.current = onOpen
  const currentPoints = useRef(points)
  currentPoints.current = points
  const viewport = useRef<PlotWindow | null>(null)
  const membership = useRef('')
  const lastSelected = useRef<string | undefined>(undefined)
  const [visible, setVisible] = useState(points.length)
  const [mode, setMode] = useState<'focus' | 'full' | 'custom'>('focus')
  const paletteVersion = useChartThemeVersion()

  const updateViewport = (w: PlotWindow) => {
    viewport.current = w
    setVisible(currentPoints.current.filter(p => inPlot(p, w)).length)
  }

  const {ref: box, chart, chartRef} = useEChartsHost({
    renderer: 'svg',
    onInit: (c, el) => {
      const onClick = (p: {data?: unknown}) => {
        const d = p.data as {id?: string; name?: string} | undefined
        if (d?.id) select.current(d.id, d.name ?? d.id)
      }
      const onDblClick = (p: {data?: unknown}) => {
        const d = p.data as {id?: string; name?: string} | undefined
        if (d?.id) open.current?.(d.id, d.name ?? d.id)
      }
      const onDataZoom = () => {
        const z = c.getOption().dataZoom as {startValue: number; endValue: number}[]
        if (z?.length === 2) {
          setMode('custom')
          updateViewport({x: [z[0].startValue, z[0].endValue], y: [z[1].startValue, z[1].endValue]})
        }
      }
      c.on('click', onClick)
      c.on('dblclick', onDblClick)
      c.on('datazoom', onDataZoom)
      // Only the chart owns Ctrl+wheel; ordinary scrolling retains its page meaning.
      const wheel = (e: WheelEvent) => { if (e.ctrlKey) e.preventDefault() }
      el.addEventListener('wheel', wheel, {passive: false})
      return () => {
        el.removeEventListener('wheel', wheel)
        c.off('click', onClick)
        c.off('dblclick', onDblClick)
        c.off('datazoom', onDataZoom)
      }
    },
  })

  const zoom = (focus: boolean) => {
    const w = plotWindow(points, focus)
    setMode(focus ? 'focus' : 'full')
    updateViewport(w)
    chartRef.current?.dispatchAction({
      type: 'dataZoom',
      batch: [
        {dataZoomIndex: 0, startValue: w.x[0], endValue: w.x[1]},
        {dataZoomIndex: 1, startValue: w.y[0], endValue: w.y[1]},
      ],
    })
  }

  useEffect(() => {
    const c = chart
    if (!c) return
    const p = chartPalette()
    const full = plotWindow(points)
    const key = points.map(d => d.id).sort().join('|')
    let w = membership.current !== key || !viewport.current ? plotWindow(points, true) : viewport.current
    if (membership.current !== key) setMode('focus')
    membership.current = key
    const picked = points.find(d => d.id === selected)
    if (selected !== lastSelected.current && picked && !inPlot(picked, w)) {
      w = full
      setMode('full')
    }
    lastSelected.current = selected
    updateViewport(w)

    const countMax = Math.max(1, ...points.map(d => d.count ?? 0))
    // 自动给显著领涨/领跌或背离的前 5 个代表气泡贴名（ECharts hideOverlap 自动避让重叠）
    const notableIds = new Set(
      [...points]
        .sort((a, b) => Math.hypot(b.x, b.y / 2.4) - Math.hypot(a.x, a.y / 2.4))
        .slice(0, 5)
        .map(d => d.id),
    )
    const hasOrigin = w.x[0] < 0 && w.x[1] > 0 && w.y[0] < 0 && w.y[1] > 0

    const ySpan = Math.max(0.01, w.y[1] - w.y[0])
    const baseGraphics: object[] = [
      {type: 'text', left: 10, top: 6, silent: true, style: {text: aggregate?'上涨占比 %':'主力净占比 %', fill: p.text, fontSize: 10.5}},
    ]
    const quadrantGraphics = !aggregate && hasOrigin
      ? [
          {type: 'text', right: 24, top: 30, silent: true, style: {text: '量价齐升', fill: p.faint, fontSize: 10, opacity: 0.48}},
          {type: 'text', left: 54, top: 30, silent: true, style: {text: '跌而资金进', fill: p.faint, fontSize: 10, opacity: 0.48}},
          {type: 'text', right: 24, bottom: 44, silent: true, style: {text: '涨而资金出', fill: p.faint, fontSize: 10, opacity: 0.48}},
          {type: 'text', left: 54, bottom: 44, silent: true, style: {text: '量价齐跌', fill: p.faint, fontSize: 10, opacity: 0.48}},
        ]
      : []

    c.setOption({
      animation: false,
      grid: {left: 48, right: 18, top: 26, bottom: 38},
      graphic: [...baseGraphics, ...quadrantGraphics],
      tooltip: {
        trigger: 'item',
        renderMode: 'richText',
        confine: true,
        backgroundColor: p.float,
        borderColor: p.line,
        textStyle: {color: p.fg, fontSize: 12},
        formatter: (value: unknown) => {
          const d = (value as {data?: {point?: QuadrantPoint}}).data?.point
          if (!d) return ''
          const lines = [
            d.name,
            aggregate ? `中位 ${fmtRate(d.x)} · 上涨 ${d.y}%` : `涨幅 ${fmtRate(d.x)} · 主力净占比 ${fmtRate(d.y)}`,
            aggregate ? '有效成分 '+d.count : `涨跌家数 ${d.count ?? '—'} · 上涨占比 ${fmtRate(d.share == null ? null : 100 * d.share, 1)}`,
          ]
          if (d.ztCount && d.ztCount > 0) {
            lines.push(`涨停爆发 ${d.ztCount} 家${d.maxBoard && d.maxBoard >= 2 ? `（最高 ${d.maxBoard} 板）` : ''}`)
          }
          if (d.pulseText) {
            lines.push(aggregate?d.pulseText:`盘面异动 ${d.pulseText}`)
          }
          lines.push('点击联动成分股 · 双击铺开板块看板')
          return lines.join('\n')
        },
      },
      xAxis: {
        type: 'value',
        min: full.x[0],
        max: full.x[1],
        splitNumber: 4,
        name: aggregate?'中位 %':'涨幅 %',
        nameLocation: 'middle',
        nameGap: 22,
        nameTextStyle: {color: p.text, fontSize: 10.5},
        axisLabel: {
          color: p.text,
          fontSize: 10.5,
          hideOverlap: true,
          showMinLabel: false,
          showMaxLabel: false,
          formatter: (v: number) => v.toFixed(1),
        },
        axisLine: {onZero: true, lineStyle: {color: p.faint}},
        axisTick: {show: false},
        splitLine: {lineStyle: {color: p.grid}},
      },
      yAxis: {
        type: 'value',
        min: full.y[0],
        max: full.y[1],
        splitNumber: 3,
        axisLabel: {
          color: p.text,
          fontSize: 10.5,
          hideOverlap: true,
          showMinLabel: false,
          showMaxLabel: false,
          formatter: (v: number) => v.toFixed(1),
        },
        axisLine: {onZero: true, lineStyle: {color: p.faint}},
        axisTick: {show: false},
        splitLine: {lineStyle: {color: p.grid}},
      },
      dataZoom: [
        {type: 'inside', xAxisIndex: 0, filterMode: 'none', startValue: w.x[0], endValue: w.x[1], zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false},
        {type: 'inside', yAxisIndex: 0, filterMode: 'none', startValue: w.y[0], endValue: w.y[1], zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false},
      ],
      series: [{
        type: 'scatter',
        clip: true,
        labelLayout: {hideOverlap: true, moveOverlap: 'shiftY'},
        emphasis: {label: {show: true, fontWeight: 600}},
        data: points.map(d => {
          const isSel = d.id === selected
          const showLabel = isSel || notableIds.has(d.id)
          const nearTop = (d.y - w.y[0]) / ySpan > 0.72
          return {
            id: d.id,
            name: d.name,
            value: [d.x, d.y],
            point: d,
            z: isSel ? 10 : 2,
            symbolSize: d.count == null ? 9 : 7 + 15 * Math.sqrt(d.count / countMax),
            label: {
              show: showLabel,
              formatter: d.name,
              position: nearTop ? 'bottom' : 'top',
              distance: 5,
              color: isSel ? p.fg : p.text,
              fontWeight: isSel ? 600 : 400,
              fontSize: isSel ? 11 : 10.5,
              ...(isSel ? {
                backgroundColor: withAlpha(p.panel, 0.94),
                borderColor: withAlpha(p.fg, 0.45),
                borderWidth: 1,
                borderRadius: 4,
                padding: [2, 5],
              } : {
                textBorderColor: withAlpha(p.panel, 0.85),
                textBorderWidth: 2.5,
              }),
            },
            itemStyle: {
              color: d.share == null ? p.panel : d.share === 0.5 ? p.faint : d.share > 0.5 ? p.up : p.down,
              opacity: isSel ? 0.96 : d.share == null ? 1 : 0.36 + 0.64 * Math.abs(d.share - 0.5) * 2,
              borderColor: isSel ? p.fg : withAlpha(p.fg, p.dark ? 0.14 : 0.10),
              borderWidth: isSel ? 1.8 : 0.75,
            },
          }
        }),
      }],
    }, true)
  }, [chart, points, selected, paletteVersion, aggregate])

  return (
    <div className="flex h-full min-h-0 w-full flex-col" data-quadrant-count={points.length}>
      <div className="flex flex-none flex-wrap items-center justify-between gap-1.5 pb-1 text-[11px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => zoom(true)}
            className={cn(
              'h-[24px] rounded-ctl px-2 text-[11px] transition-colors',
              mode === 'focus' ? 'bg-seg font-medium text-fg' : 'text-muted hover:bg-hover hover:text-fg',
            )}
          >
            聚焦密集区
          </button>
          <button
            type="button"
            onClick={() => zoom(false)}
            className={cn(
              'h-[24px] rounded-ctl px-2 text-[11px] transition-colors',
              mode === 'full' ? 'bg-seg font-medium text-fg' : 'text-muted hover:bg-hover hover:text-fg',
            )}
          >
            恢复全貌
          </button>
          <span className="num pl-1 text-faint" aria-live="polite">
            {visible === points.length ? `全貌 ${points.length} 个` : `视野 ${visible} / ${points.length}`}
            {omitted > 0 ? ` · ${omitted} 个缺坐标` : ''}
          </span>
        </div>

        {toolbarRight && <div className="flex items-center gap-1.5">{toolbarRight}</div>}
      </div>

      <div
        ref={box}
        className="min-h-[156px] w-full flex-1 rounded-[9px] bg-tile/45"
        role="img"
        aria-label={aggregate?`成分中位与上涨占比，${points.length} 个板块`:`板块涨幅与主力净占比关系，${points.length} 个板块；Ctrl 加滚轮缩放，拖动平移；可选择重叠板块查看成分股`}
      />
    </div>
  )
}
