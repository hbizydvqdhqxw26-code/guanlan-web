// Same visible rows as the detail table; no fetch or alternate market calculation.
export interface RelationInput {
  code: string; name: string
  quote: {changePct: number | null; mainPct: number | null; upCount: number | null; downCount: number | null} | null
}
export interface RelationPoint {
  id: string; name: string; x: number; y: number
  count: number | null; share: number | null
}
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function showBoardRelationship(
  display: unknown,
  rows: readonly {changePct: number | null; mainPct: number | null}[],
): boolean {
  if (display === 'table') return false
  if (display === 'relationship' || display === 'relation') return true
  return !rows.length || rows.some(row => finite(row.changePct) && finite(row.mainPct))
}

export function boardRelationship(rows: readonly RelationInput[]) {
  const points: RelationPoint[] = []
  for (const row of rows) {
    const q = row.quote
    if (!q || !finite(q.changePct) || !finite(q.mainPct)) continue
    const count = finite(q.upCount) && q.upCount >= 0 && finite(q.downCount) && q.downCount >= 0
      ? q.upCount + q.downCount : null
    points.push({id: row.code, name: row.name, x: q.changePct, y: q.mainPct,
      count, share: count != null && count > 0 ? q.upCount! / count : null})
  }
  return {points, omitted: rows.length - points.length}
}
