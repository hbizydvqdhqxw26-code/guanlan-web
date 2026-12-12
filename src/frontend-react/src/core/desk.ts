import { useScene } from './projection'
import { get, iso, type Stock } from './backend'
import { useFeed, refreshFeed } from './feed'
import { normalizeCode } from '../lib/format'
import { app, panelSymbol, type PanelInstance } from './appState'
import { stage } from './stage'
import { useStore } from './store'

export type Envelope = { date: string; cutoff: string; anchor: string }
export type Quote = Stock & {
  prev: number
  ratio?: number
  turn?: number
  fromHigh?: number
  peak?: number
  pool?: string
}
export function useDesk<T>(view: string, params: Record<string, string | undefined> = {}, active = true) {
  const { point, snapshot, blind } = useScene()
  const args = { ...point, view, ...params }
  const key = active && (snapshot.data || (blind && view === 'minute')) ? 'web:desk:' + JSON.stringify(args) : null
  const feed = useFeed<T & Envelope>(
    key,
    async () => {
      const data = await get<T & Envelope>('desk', args)
      return { data, asOf: iso(data.date) + ' ' + data.cutoff + ':00' }
    },
    () => 0,
    120000,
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
