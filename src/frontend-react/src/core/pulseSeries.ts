// Go 重算的盘中序列 → 曲线（纯计算，可直接单测）。取数在 core/projection.ts。

import type {IntradayPulseRowWire, IntradayPulseWire} from './intradayWire'
import {sessionX, type SeriesPoint} from '../views/series.ts'
import {finite} from '../views/scale.ts'

export type PulseField = 'up' | 'median' | 'zt' | 'zb' | 'dt' | 'sh_index_pct' | 'seal_rate'

/** 盘中某一列 → 曲线。 */
export function pulseSeries(rows: readonly IntradayPulseRowWire[] | null | undefined, field: PulseField): SeriesPoint[] {
  const points: SeriesPoint[] = []
  for (const r of rows ?? []) {
    const time = r.time.slice(-8)
    if (time > '15:00:00' || (time > '11:30:00' && time < '13:00')) continue
    const x = sessionX(time)
    if (x == null) continue
    const last = points.at(-1)
    if (last && last.x > x) continue
    const y = finite(r[field])
    if (last && last.y != null && y != null && x - last.x > (r.step === 15 ? 15 : 1.5)) {
      points.push({x, y: null})
    }
    points.push({x, y})
  }
  return points
}

/** 前一交易日留存是否可用（给「昨日同期虚线」的说明用） */
export function pulsePrevNote(w: IntradayPulseWire | null): string | null {
  if (!w) return null
  if (w.prev_note) return w.prev_note
  return (w.prev ?? []).length ? null : '前一交易日没有盘中留存'
}
