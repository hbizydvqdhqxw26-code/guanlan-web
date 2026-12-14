import { useState, useEffect, createContext, useContext } from 'react'
import { backend, iso, type Point, type Stock, type Cycle, type Process } from './backend'
import { useFeed, type FeedState } from './feed'
import { marketTrendResult } from '../panels/markettemp/trendResult'
import type { IntradayPulseWire } from './intradayWire'
import { overviewFrom } from './overviewModel'
import type { DayIn } from '../panels/breadth/model'

import {useVersionedFeed} from './useVersionedFeed'
import type { Notice } from './FeedNotice'
export type Pick = (title: string, rows: Stock[] | string, base?: Stock[], date?: string) => void
function useResearchPoint(name: string) {
  const { snapshot, point, blind } = useScene()
  const { date, until, asof } = point
  const key = snapshot.data || (name === 'trend' && until && !blind) ? 'web:' + name + ':' + JSON.stringify({ date, until, live: !!asof }) : null
  const minute = asof ? snapshot.data?.cutoff : undefined
  const version = name === 'trend' && minute ? JSON.stringify([minute, snapshot.data?.indices]) : minute
  return { key, point, minute: version }
}

export function useCycle(active = true) {
  const { key, point } = useResearchPoint('cycle')
  return useVersionedFeed<Cycle>(
    active ? key : null, point.asof,
    async () => ({ data: await backend().cycle(point) }),
    150000,
  )
}

export function useTrend() {
  const { key, point, minute } = useResearchPoint('trend')
  return useVersionedFeed(
    key, minute,
    async () => marketTrendResult(await backend().trend(point), null),
    120000,
  )
}

type Scene = ReturnType<typeof useMarket> & { blind: boolean; pick: Pick; change: (d: string) => void; calendarError: string }
export const Context = createContext<Scene | null>(null)
export const useScene = () => useContext(Context)!
export function useMarket(point: Point, blind: boolean, current: boolean) {
  const [notice, setNotice] = useState<Notice>()
  useEffect(() => setNotice(undefined), [point.date, point.until, blind, current])
  const snapshot = useFeed(
    blind ? null : 'web:observe:' + JSON.stringify(point),
    async () => ({ data: await backend().observe(point) }),
    () => 0,
    180000,
  )
  const stamp = snapshot.data?.live && snapshot.data.phase !== '已收盘' ? snapshot.data.at : undefined
  // A published quote can precede /observe. Market aggregates still refer to
  // their own completed snapshot, while individual panels share the notice.
  const live = current && !blind && !point.until
  const latest = live && notice?.date === point.date ? notice : undefined
  const asof = live && latest?.preferLive !== false ? latest?.at ?? stamp : undefined
  return {
    snapshot, point: { ...point, asof: stamp }, notice: latest,
    streamStatus: live ? notice : undefined, setNotice, symbolPoint: { ...point, asof },
  }
}

export function usePulse(): FeedState<IntradayPulseWire> {
  const { snapshot } = useScene()
  const { key, point, minute } = useResearchPoint('pulse')
  const live = snapshot.data?.live || !!snapshot.data?.observed?.length
  const process = useVersionedFeed<Process>(
    live ? null : key, minute,
    async () => ({ data: await backend().pulse(point) }),
    180000,
  )
  // Live panels already share /observe. Only historical views request
  // reconstructed interval bars. Never splice a tick into a closed bar.
  const source = live ? snapshot : process
  const p = source.data
  if (!p) return { ...source, data: null }
  const rows = 'rows' in p ? p.rows : p.observed ?? []
  const today = rows
    .filter((x) => x.up != null)
    .map((r) => ({
      time: r.time,
      total: r.total,
      expected: r.expected,
      sampleOnly: r.sampleOnly,
      stIncomplete: r.stIncomplete,
      up: r.up,
      flat: r.flat,
      down: r.down,
      median: r.median,
      amount_total: live ? r.amount ?? null : r.today,
      sh_index_pct: r.indexPct ?? null,
      zt: r.atUp ?? null,
      zb: r.offHigh ?? null,
      dt: r.atDown ?? null,
      seal_rate: r.atLimitPct ?? null,
      max_board: r.height ?? null,
      y_rate: r.promotion ?? null,
    }))
  return {
    ...source,
    data: {
      observed: live,
      trade_date: iso(p.date),
      prev_date: iso(p.previous),
      phase: snapshot.data?.phase ?? '',
      today,
      prev: null,
      fetched_at: snapshot.data?.requested ?? '',
    },
  }
}

export function useOverview() {
  const { snapshot } = useScene()
  const s = snapshot.data
  if (!s) return { ...snapshot, data: null }
  const o = overviewFrom({
    ...s.market,
    sample: s.market.total,
    quoted: s.market.total,
    universe: s.universe,
    markets: s.breadth.markets,
    as_of: iso(s.date) + ' ' + s.cutoff,
    date: iso(s.date),
    indices: s.indices.map((i) => ({
      code: i.code.slice(-2).toLowerCase() + i.code.slice(0, 6),
      price: i.close,
      name: i.name,
      change_pct: i.pct,
    })),
  })
  return { ...snapshot, data: { ...o, ...s.breadth, ratio: s.market.ratio } }
}
export function useBreadthHistory(): FeedState<DayIn[]> {
  const { snapshot } = useScene()
  const cycle = useCycle()
  return {
    ...cycle,
    data:
      cycle.data?.rows
        .slice(0, 10)
        .reverse()
        .map((x) => ({
          date: iso(x.date),
          up: x.up ?? null,
          flat: x.flat ?? null,
          down: x.down ?? null,
          sample: x.total ?? null,
          share: x.red,
          source:
            x.date === snapshot.data?.date && snapshot.data.estimated
              ? 'Tushare · ' + snapshot.data.cutoff
              : 'Tushare · 收盘',
          status: x.error ? 'partial' : 'ok',
          phase: x.date === snapshot.data?.date && snapshot.data.estimated ? 'intraday' : 'close',
        })) ?? null,
  }
}
export function useMetrics() {
  const { snapshot } = useScene()
  const cycle = useCycle()
  const s = snapshot.data
  if (!s) return { data: null }
  const history = cycle.data?.metrics
  const comparison = history?.trade_date === iso(s.date) && history.as_of === s.cutoff
    ? history.metrics : undefined
  const m = s.market,
    d = s.emotion
  const values = {
    up_count: m.total > 0 ? m.up : null,
    flat_count: m.total > 0 ? m.flat : null,
    down_count: m.total > 0 ? m.down : null,
    median_pct: m.median,
    zt_count: d.ztCount,
    zb_count: d.zbCount,
    dt_count: d.dtCount,
    seal_rate: s.estimated ? d.atLimitPct : d.seal,
    max_board: d.height,
    sh_index_pct: s.indices.find(i => i.code === '000001.SH')?.pct,
  }
  return {
    data: {
      trade_date: iso(s.date),
      as_of: s.cutoff,
      phase: s.phase,
      prev_date: s.previous,
      units: {},
      metrics: Object.entries(values).map(([id, v]) => {
        // Comparison fields belong only to the same observed value.
        const prev = comparison?.find(row => row.id === id)
        if (v != null && prev?.value === v) return { ...prev, value: v }
        return {
          id,
          value: v ?? null,
          prev_value: null,
          prev_status: 'unavailable' as const,
          compare_mode: 'prev_close' as const,
          prev_date: s.previous,
        }
      }),
    },
  }
}
