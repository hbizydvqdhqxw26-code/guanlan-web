import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type HTMLAttributes,
} from 'react'
import * as echarts from 'echarts'
import type {ECharts, EChartsCoreOption, EChartsOption} from 'echarts'
import {cn} from '../lib/cn'

// 全站唯一 ECharts 宿主与门面（由 .dependency-cruiser.cjs 守门：仅本文件允许直引 echarts）。
// 统一负责：echarts.init、单 ResizeObserver + rAF 合批 resize、共享主题版本订阅（零重复 MutationObserver）、安全 dispose。

export type {ECharts, EChartsCoreOption, EChartsOption}

export function encodeChartHtml(value: string): string {
  return echarts.format.encodeHTML(value)
}

// ── 全局共享主题变更订阅（全站仅 1 个 MutationObserver 观察 data-theme / data-updown / data-palette）──

let themeVersion = 0
const themeListeners = new Set<() => void>()
let themeObserver: MutationObserver | null = null

function subscribeChartTheme(listener: () => void): () => void {
  themeListeners.add(listener)
  if (!themeObserver && typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      themeVersion += 1
      for (const fn of themeListeners) fn()
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-updown', 'data-palette'],
    })
  }
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0 && themeObserver) {
      themeObserver.disconnect()
      themeObserver = null
    }
  }
}

export function useChartThemeVersion(): number {
  return useSyncExternalStore(subscribeChartTheme, () => themeVersion, () => 0)
}

// ── 统一 ECharts 实例生命周期 Hook（同时服务命令式图表与声明式 EChartsHost）──

export interface UseEChartsHostOptions {
  renderer?: 'canvas' | 'svg'
  /** 实例创建后触发；可返回清理函数（在 dispose 前自动执行） */
  onInit?: (chart: ECharts, el: HTMLDivElement) => (() => void) | void
  /** 容器尺寸变化并完成 chart.resize() 后触发 */
  onResize?: (chart: ECharts, width: number, height: number) => void
}

export function useEChartsHost({
  renderer = 'canvas',
  onInit,
  onResize,
}: UseEChartsHostOptions = {}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [chart, setChart] = useState<ECharts | null>(null)
  const chartRef = useRef<ECharts | null>(null)
  const onInitRef = useRef(onInit)
  onInitRef.current = onInit
  const onResizeRef = useRef(onResize)
  onResizeRef.current = onResize

  useEffect(() => {
    if (!el) return
    const instance = echarts.init(el, undefined, {renderer})
    chartRef.current = instance
    setChart(instance)
    const cleanupInit = onInitRef.current?.(instance, el)

    let raf = 0
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(([entry]) => {
          if (raf) return
          const w = Math.round(entry?.contentRect.width ?? el.clientWidth)
          const h = Math.round(entry?.contentRect.height ?? el.clientHeight)
          raf = requestAnimationFrame(() => {
            raf = 0
            if (instance.isDisposed()) return
            instance.resize()
            onResizeRef.current?.(instance, w, h)
          })
        })
      : null
    ro?.observe(el)

    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro?.disconnect()
      cleanupInit?.()
      if (!instance.isDisposed()) instance.dispose()
      if (chartRef.current === instance) chartRef.current = null
      setChart(prev => (prev === instance ? null : prev))
    }
  }, [el, renderer])

  return {ref: setEl, chart, chartRef, el}
}

export interface EChartsHostProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  option?: EChartsCoreOption | null
  notMerge?: boolean
  lazyUpdate?: boolean
  renderer?: 'canvas' | 'svg'
  onInit?: (chart: ECharts, el: HTMLDivElement) => (() => void) | void
  onResize?: (chart: ECharts, width: number, height: number) => void
  className?: string
  style?: CSSProperties
}

export function EChartsHost({
  option,
  notMerge = false,
  lazyUpdate = false,
  renderer = 'canvas',
  onInit,
  onResize,
  className,
  style,
  ...rest
}: EChartsHostProps) {
  const {ref, chart} = useEChartsHost({renderer, onInit, onResize})

  useEffect(() => {
    if (!chart || chart.isDisposed()) return
    if (option) chart.setOption(option, {notMerge, lazyUpdate})
    else chart.clear()
  }, [chart, option, notMerge, lazyUpdate])

  return <div ref={ref} className={cn('min-h-0 min-w-0', className)} style={style} {...rest} />
}
