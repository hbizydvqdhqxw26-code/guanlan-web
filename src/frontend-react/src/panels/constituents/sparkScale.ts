import type {SeriesPoint} from '../../views/series'

/** 整组小图共用的纵轴半幅：覆盖已知涨幅，A 股涨跌停内取好读的档（2/5/10/20/30）。 */
export function sparkHalf(
  series: Iterable<readonly SeriesPoint[]>,
  members: readonly {changePct: number | null}[] = [],
): number {
  let m = 0
  for (const points of series) for (const point of points) if (point.y != null) m = Math.max(m, Math.abs(point.y))
  for (const member of members) if (member.changePct != null) m = Math.max(m, Math.abs(member.changePct))
  // 留 0.2 的余量：涨停常见 10.01%、20.02% 这种四舍五入后的数，不该因此跳到下一档
  for (const step of [2, 5, 10, 20, 30]) if (m <= step + 0.2) return step
  return Math.ceil(m / 10) * 10
}
