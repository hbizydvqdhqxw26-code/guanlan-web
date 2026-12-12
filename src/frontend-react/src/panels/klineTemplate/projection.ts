import type {SourceIndicatorBar} from '../../core/sourceIndicatorTypes'
export interface DayKBar extends SourceIndicatorBar {
  day: string
  time?: string
  /** 历史图逐根显示来源；在线补档有独立采集时点。 */
  history?: {provider: 'tickflow' | 'tencent'; fetchedAt?: string}
  open: number
  close: number
  high: number
  low: number
  /** 该柱因复权缺口或源价无效留白占位，保留时间轴位置、断开指标窗口，不静默拼接。 */
  priceGap?: boolean
  /** 同源续页校验保留复权后的源四价精度，展示仍按证券位数取整。 */
  /** 成交量（手）：已按「市场 + 源」换算（WB-049）；源没核实过为 null */
  volume: number | null
  amount: number | null
  /** 涨跌幅（%）；源没给为 null */
  pct: number | null
  /** 振幅（%）：与 Go `wb_kline.amp`、页面浮层同一算法——(最高-最低)/前收×100；首根按开盘兜底 */
  amp: number | null
  /** 换手率（%） */
  turnover: number | null
  /** 开盘涨幅（%）：相对前一根收盘；第一根为 null */
  openPct: number | null
  /** 均线（收盘均值，按价格位数取整）；不足 N 根为 null */
  ma5: number | null
  ma10: number | null
  ma20: number | null
  ma30: number | null
  ma60: number | null
}
export type KlineTemplateBar=DayKBar
