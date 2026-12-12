import { createStore } from '../../core/store'
import { normalizeCode } from '../../lib/format'

export interface Target {
  code: string
  name: string
}
interface ChartSelection {
  code: string
  list: Target[]
  title: string
  day?: string
  until?: string
}
const key = 'guanlan.chart.last.v1'
export const chartSelection = createStore<ChartSelection | null>(null)

export function openChart(item: Target, rows: readonly Target[], title: string, day: string, until?: string) {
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
  chartSelection.set({ code, list, title, day, until })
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
