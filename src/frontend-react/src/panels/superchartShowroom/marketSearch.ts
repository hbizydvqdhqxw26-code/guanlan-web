import { get, type Stock } from '../../core/backend'
import { normalizeCode } from '../../lib/format'
import type { LiveSearchItem } from './liveMarketApi'
import type { Point } from '../../core/backend'
export async function searchSuperchartSymbols(query: string, point: Point, blind: boolean): Promise<LiveSearchItem[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const r = await get<{ rows: Stock[] }>('desk', { ...point, view: blind ? 'chartSearch' : 'search', q })
  return r.rows.map((x) => ({ code: normalizeCode(x.code), name: x.name, kind: '个股', pinyin: '' }))
}
