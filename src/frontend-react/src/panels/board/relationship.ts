// Same visible rows as the detail table; no fetch or alternate market calculation.
export interface RelationInput {
  code: string; name: string; time?:string
  quote: {indexChangePct?: number | null; memberMedianPct?: number | null; mainPct?: number | null; share?:number; ztCount?:number; count?:number; amount?:number; expected?:number; bandCount?:number
    deltaPct?:number; deltaAmount?:number; deltaRelative?:number; relative?: number; rankChange?:number; top1Share?:number; upCount: number | null; downCount: number | null} | null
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

export function boardRelationship(rows: readonly RelationInput[], aggregate=false) {
  const points: RelationPoint[] = []
  for (const row of rows) {
    const q = row.quote
    const x = aggregate ? q?.memberMedianPct : q?.indexChangePct
    const y = aggregate ? q?.share : q?.mainPct
    if (!q || !finite(x) || !finite(y)) continue
    const count = finite(q.upCount) && q.upCount >= 0 && finite(q.downCount) && q.downCount >= 0
      ? q.upCount + q.downCount : null
    points.push({id: row.code, name: row.name, x, y,
      count:aggregate?q.count??null:count, share:aggregate?y/100:count != null && count > 0 ? q.upCount! / count : null})
  }
  return {points, omitted: rows.length - points.length}
}
