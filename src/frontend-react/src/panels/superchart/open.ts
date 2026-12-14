import type { ReplayState } from '../superchartShowroom/replay'
import type { Point } from '../../core/backend'
import { createStore } from '../../core/store'
import { normalizeCode } from '../../lib/format'

export interface Target {
  code: string
  name: string
}
export interface ChartSignal {definition?:string;memberBoard?:string;label:string;expr:string;signal:string;predicate?:string}
interface ChartSelection {
  signals?:ChartSignal[]
  code: string
  list: Target[]
  title: string
  day?: string
  until?: string
}
const key = 'guanlan.chart.last.v1'
export const chartSelection = createStore<ChartSelection | null>(null)

export function openChart(item: Target, rows: readonly Target[], title: string, day: string, until?: string, signals?:ChartSignal[]) {
  const list = Array.from(
    new Map(
      rows.map((r) => {
        const code = normalizeCode(r.code)
        return [code, { code, name: r.name }]
      }),
    ).values(),
  ).filter((x) => x.code)
  const code = normalizeCode(item.code)
  if (!code) return
  if (!list.some((r) => r.code === code)) list.unshift({ code, name: item.name })
  chartSelection.set({ code, list, title, day, until, signals })
}
export function resumeChart() {
  const initial = { code: 'sz300750', name: '宁德时代' }
  try {
    const last = JSON.parse(localStorage.getItem(key) ?? 'null') as ChartSelection | null
    if (last?.code && Array.isArray(last.list)) {
      chartSelection.set(last)
      return
    }
  } catch {}
  openChart(initial, [initial], '个股', '')
}
chartSelection.subscribe(() => {
  const state = chartSelection.get()
  if (state)
    try {
      localStorage.setItem(key, JSON.stringify(state))
    } catch {}
})

// Retain navigation timestamps only. Market data is fetched again for the cursor.
export type BlindRun = { axis: string[]; state: ReplayState; point: Point }
export const blindRun = createStore<BlindRun | null>(null)
export function setBlind(state: ReplayState, axis: string[]) {
  if (!state.active || state.cursorIdx == null) {
    blindRun.set(null)
    return
  }
  const key = axis[state.cursorIdx]
  if (!key) return
  const point = { date: key.slice(0, 10).replaceAll('-', ''), until: key.slice(11, 16) || undefined }
  blindRun.set({ state, axis, point })
}
chartSelection.subscribe(() => {
  if (!chartSelection.get()) blindRun.set(null)
})
