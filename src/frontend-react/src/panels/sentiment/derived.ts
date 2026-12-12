import type {IntradayPulseRowWire} from '../../core/intradayWire'
import {finite} from '../../views/scale'
import {sessionX, type SeriesPoint} from '../../views/series'

// 短线情绪的统计衍生读数（连板晋级阶梯、昨涨停今日去向、封板结构、首封时段、主线题材/行业、封单王/高标）
// 已全部上收至 Go backend/market/pool_derived.go（PoolSnapshot.derived），本文件不再保留任何前端金融计算。

/** 提取盘中 5 分钟留存里的封板率曲线（纯坐标映射，不含业务重算）。 */
export function pulseSealRateSeries(rows: readonly IntradayPulseRowWire[] | null | undefined): SeriesPoint[] {
  return (rows ?? []).flatMap(r => {
    const x = sessionX(r.time)
    return x == null ? [] : [{x, y: finite(r.seal_rate)}]
  })
}
