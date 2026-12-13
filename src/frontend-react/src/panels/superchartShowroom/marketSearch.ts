import { get, type Stock } from '../../core/backend'
import { normalizeCode } from '../../lib/format'
import type { LiveSearchItem } from './liveMarketApi'
import type { Point } from '../../core/backend'
export async function searchSuperchartSymbols(query: string, point: Point): Promise<LiveSearchItem[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const r = await get<{ rows: Stock[] }>('desk', { date: point.date, until: point.until, view: 'chartSearch', q })
  return r.rows.map((x) => ({ code: normalizeCode(x.code), name: x.name, kind: '个股', pinyin: '' }))
}
