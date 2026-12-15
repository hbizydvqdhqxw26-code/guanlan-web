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
  const { key, point } = useResearchPoint('pulse')
  const source = useVersionedFeed<Process>(
    key, point.asof,
    async () => ({ data: await backend().pulse(point, 'today') }),
    180000,
  )
  const reference = useFeed<Process>(
    key ? 'web:previousCurve:' + point.date : null,
    async () => ({ data: await backend().pulse({date: point.date}, 'previous') }),
    () => 0,
    180000,
  )
  const p = source.data?.date === point.date ? source.data : reference.data?.date === point.date ? reference.data : null
  if (!p) return { ...source, data: null }
  const prior = reference.data?.date === p.date && reference.data.previous === p.previous ? reference.data : null
  const project = (rows: Process['rows'] | undefined, label?: string) =>
    (rows ?? []).map((r) => ({
      step: label === '实采' ? 1 : 15,
      time: r.time,
      total: r.total,
      expected: r.expected,
      sampleOnly: r.sampleOnly,
      stIncomplete: r.stIncomplete,
      up: r.up,
      flat: r.flat,
      down: r.down,
      median: r.median,
      amount_total: r.amount ?? r.today ?? null,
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
      observed: p.source === '实采',
      trade_date: iso(p.date),
      prev_date: iso(p.previous),
      phase: snapshot.data?.phase ?? '',
      today: project(p.rows, p.source),
      prev: project(prior?.previousRows, prior?.previousSource),
      today_note: p.source === '实采' ? '实采至 '+(p.rows?.at(-1)?.time ?? '—') + (p.rows?.at(-1)?.sampleOnly && p.rows.at(-1)?.expected ? ' · 样本 '+p.rows.at(-1)?.total+'/'+p.rows.at(-1)?.expected : '') : p.source || (source.refreshing ? '读取中' : '暂无记录'),
      prev_note: prior?.previousSource === '15 分钟重建' ? '15 分钟重建 · 含 ST' : prior?.previousSource || (reference.refreshing ? '读取中' : '暂无同期记录'),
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
    quoted: s.market.coverage?.valid ?? s.market.traded,
    universe: s.market.coverage?.expected ?? s.universe,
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
            x.date === snapshot.data?.date && (snapshot.data.live || snapshot.data.replay)
              ? 'Tushare · ' + snapshot.data.cutoff
              : 'Tushare · 收盘',
          status: x.error || x.sampleOnly ? 'partial' : 'ok',
          phase: x.date === snapshot.data?.date && (snapshot.data.live || snapshot.data.replay) ? 'intraday' : 'close',
        })) ?? null,
  }
}
export function useMetrics() {
  const { snapshot } = useScene()
  const cycle = useCycle()
  const s = snapshot.data
  if (!s) return { data: null }
  const history = cycle.data?.metrics
  const comparison = history?.trade_date === iso(s.date) && history.prev_date === iso(s.previous)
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
        const prev = comparison?.find(row => row.id === id)
        if (prev && prev.prev_date === s.previous) {
          if (v != null && prev.value === v && history?.as_of === s.cutoff) return prev
          return { ...prev, value: v ?? null, delta: undefined, delta_pct: undefined, position: undefined }
        }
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
