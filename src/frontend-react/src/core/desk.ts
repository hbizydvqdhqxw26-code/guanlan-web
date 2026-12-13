import { useScene } from './projection'
import { get, iso, type Stock } from './backend'
import { useFeed, refreshFeed } from './feed'
import { normalizeCode } from '../lib/format'
import { app, panelSymbol, type PanelInstance } from './appState'
import { stage } from './stage'
import { useStore } from './store'

import {useVersionedFeed} from './useVersionedFeed'
export type Envelope = { code?: string; at?: string; date: string; cutoff: string; anchor: string; aggregate?: boolean; compareFrom?: string; asOf?: string }
export type Quote = Stock & {
  prev?: number
  ratio?: number | null
  volume_ratio_rt?: number | null
  float_mv?: number | null
  industry?: string
  spell?: string
  fromHigh?: number
  relative?:number; deltaPct?:number; deltaAmount?:number; deltaRelative?:number
  peak?: number
  pool?: string
}
export function useDesk<T>(view: string, params: Record<string, string | undefined> = {}, active = true) {
  const { point, snapshot, symbolPoint } = useScene()
  const individual = view === 'minute' || (view === 'kline' && !params.board)
  const args = { ...(individual ? symbolPoint : point), view, ...params }
  if (view === 'chartSearch') args.asof = undefined
  // Published flows are independent of a retained pre-close quote.
  if (view === 'flow' && snapshot.data?.phase === '已收盘') args.asof = undefined
  // Frozen datasets do not change with each quote. Minute series share the cutoff.
  const keyArgs = individual ? { ...args, asof: undefined } : args.asof ? { ...args, asof: undefined, live: true } : args
  const key = active && (individual || view === 'chartSearch' || snapshot.data)
    ? 'web:desk:' + JSON.stringify(keyArgs) : null
  const version = individual ? args.asof :
    !args.asof || view === 'flow' || (view === 'kline' && params.board) ? undefined :
    view === 'sparks' || params.group === 'sw' ? snapshot.data?.cutoff : args.asof
  const feed = useVersionedFeed<T & Envelope>(
    key, version,
    async () => {
      const data = await get<T & Envelope>('desk', args)
      if (individual && (data.code !== params.code || (args.asof && data.at !== args.asof)))
        throw new Error('行情标的或版本不符')
      return { data, asOf: iso(data.date) + ' ' + (data.asOf || data.cutoff + ':00') }
    },
    120000,
    individual ? (data) => data.at : undefined,
  )
  return feed
}
export function tsCode(code: string) {
  const normalized = normalizeCode(code)
  return normalized.slice(2) + '.' + normalized.slice(0, 2).toUpperCase()
}
export function useSymbol(panel: PanelInstance) {
  useStore(stage, (s) => s?.links)
  return useStore(app, (s) => panelSymbol(panel, s))
}
export const useStocks = (active = true) => useDesk<{ rows: Quote[] }>('stocks', {}, active)
export function useWatch(active = true) {
  const key = 'web:desk:watchlist'
  const feed = useFeed<{ codes: string[] }>(
    active ? key : null,
    async () => ({ data: await get<{ codes: string[] }>('watch', { list: '1' }) }),
    () => 0,
  )
  const has = (code: string) => feed.data?.codes?.includes(tsCode(code))
  async function toggle(code: string) {
    const res = await fetch('/api/watch?code=' + encodeURIComponent(tsCode(code)), {
      method: 'POST',
      headers: { 'X-Guanlan': 'watch' },
    })
    if (!res.ok) throw new Error((await res.text()) || res.statusText)
    refreshFeed(key)
  }
  return { ...feed, has, toggle }
}
