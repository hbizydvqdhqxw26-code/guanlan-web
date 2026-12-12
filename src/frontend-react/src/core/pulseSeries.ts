// Go 重算的盘中序列 → 曲线（纯计算，可直接单测）。取数在 core/projection.ts。

import type {IntradayPulseRowWire, IntradayPulseWire} from './intradayWire'
import {sessionX, type SeriesPoint} from '../views/series.ts'
import {finite} from '../views/scale.ts'

export type PulseField = 'up' | 'median' | 'zt' | 'zb' | 'dt' | 'sh_index_pct'

/** 盘中某一列 → 曲线。 */
export function pulseSeries(rows: readonly IntradayPulseRowWire[] | null | undefined, field: PulseField): SeriesPoint[] {
  return (rows ?? []).flatMap(r => {
    const x = sessionX(r.time)
    return x == null ? [] : [{x, y: finite(r[field])}]
  })
}

/** 前一交易日留存是否可用（给「昨日同期虚线」的说明用） */
export function pulsePrevNote(w: IntradayPulseWire | null): string | null {
  if (!w) return null
  if (w.prev_note) return w.prev_note
  return (w.prev ?? []).length ? null : '前一交易日没有盘中留存'
}
