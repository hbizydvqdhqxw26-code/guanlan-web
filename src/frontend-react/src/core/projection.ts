import { useState, useEffect, createContext, useContext } from 'react'
import { backend, iso, type Point, type Snapshot, type Stock, type Cycle, type Process } from './backend'
import { useFeed, type FeedState } from './feed'
import { marketTrendResult } from '../panels/markettemp/trendResult'
import type { IntradayPulseWire } from './intradayWire'
import { overviewFrom } from './overviewModel'
import type { DayIn } from '../panels/breadth/model'

import {useVersionedFeed} from './useVersionedFeed'
export type Pick = (title: string, rows: Stock[] | string, base?: Stock[], date?: string) => void
function useFeeds(point: Point, snapshot: FeedState<Snapshot>) {
  const raw = snapshot.data
  const stamp = raw?.live ? raw.at : undefined
  const p = { ...point, asof: stamp }
  const key = (name:string) => raw ? 'web:'+name+':'+JSON.stringify({...point,live:!!stamp}) : null
  const minute=stamp ? raw?.cutoff : undefined
  const [ready, start] = useState(false)
  const loaded = !!raw
  useEffect(() => {
    if (!loaded) return
    const id = window.setTimeout(() => start(true), 200)
    return () => clearTimeout(id)
  }, [loaded])
  const cycle = useVersionedFeed<Cycle>(
    ready ? key('cycle') : null, stamp,
    async () => ({ data: await backend().cycle(p) }),
    150000,
  )
  const trend = useVersionedFeed(
    key('trend'), minute,
    async () => marketTrendResult(await backend().trend(p), null),
    120000,
  )
  const process = useVersionedFeed<Process>(
    ready ? key('pulse') : null, minute,
    async () => ({ data: await backend().pulse(p) }),
    180000,
  )
  return { snapshot, point: p, cycle, trend, process }
}
type Scene = ReturnType<typeof useFeeds> & { blind: boolean; pick: Pick; change: (d: string) => void }
export const Context = createContext<Scene | null>(null)
export const useScene = () => useContext(Context)!
export function useMarket(point: Point, blind: boolean) {
  const snapshot = useFeed(
    blind ? null : 'web:observe:' + JSON.stringify(point),
    async () => ({ data: await backend().observe(point) }),
    () => 0,
    180000,
  )
  return useFeeds(point, snapshot)
}

export function usePulse(): FeedState<IntradayPulseWire> {
  const { process, snapshot } = useScene()
  const p = process.data
  if (!p) return { ...process, data: null }
  const today = p.rows
    .filter((x) => x.up != null)
    .map((r) => ({
      time: r.time,
      up: r.up,
      flat: r.flat,
      down: r.down,
      median: r.median,
      amount_total: r.today,
      sh_index_pct: r.indexPct,
      zt: r.atUp ?? null,
      zb: r.offHigh ?? null,
      dt: r.atDown ?? null,
      seal_rate: r.atLimitPct ?? null,
      max_board: r.height ?? null,
      y_rate: r.promotion ?? null,
    }))
  return {
    ...process,
    data: {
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
    limit_up: s.emotion.ztCount,
    limit_down: s.emotion.dtCount,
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
  const { cycle, snapshot } = useScene()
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
  const { cycle, snapshot } = useScene()
  const s = snapshot.data
  if (cycle.data || !s) return { data: cycle.data?.metrics ?? null }
  const m = s.market,
    d = s.emotion
  const values = {
    up_count: m.up,
    flat_count: m.flat,
    down_count: m.down,
    median_pct: m.median,
    zt_count: d.ztCount,
    zb_count: d.zbCount,
    dt_count: d.dtCount,
    seal_rate: s.estimated ? d.atLimitPct : d.seal,
    max_board: d.height,
  }
  return {
    data: {
      trade_date: iso(s.date),
      as_of: s.cutoff,
      phase: s.phase,
      prev_date: s.previous,
      units: {},
      metrics: Object.entries(values).map(([id, v]) => ({
        id,
        value: v ?? null,
        prev_value: null,
        prev_status: 'unavailable' as const,
        compare_mode: 'prev_close' as const,
        prev_date: s.previous,
      })),
    },
  }
}
