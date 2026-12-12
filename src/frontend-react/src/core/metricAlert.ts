// 指标格的门槛（《看板信息架构》盘中「抓异常」）：按本机历史分位判断这一格要不要描边、写一句原因。
// 纯计算，node --experimental-strip-types 可直接单测；MetricCell 调它，所有用指标格的面板一起受益。

import type {MetricRow} from './indicators'

export interface MetricAlert {
  level: 'hot' | 'cold'
  text: string
}

/** 越过门槛的指标格加描边（《看板信息架构》盘中「抓异常」），所有用 MetricCell 的面板一起受益：按本机历史分位判断，样本不足不判。 */
const ALERTS: Record<string, {hot?: number; cold?: number; hotText?: string; coldText?: string}> = {
  zt_count: {hot: 90, hotText: '涨停数在 90 分位以上'},
  dt_count: {hot: 80, hotText: '跌停数在 80 分位以上'},
  zb_count: {hot: 70, hotText: '炸板数在 70 分位以上'},
  up_count: {hot: 90, cold: 10, hotText: '上涨家数在 90 分位以上', coldText: '上涨家数在 10 分位以下'},
}

export function metricAlert(row: MetricRow | null | undefined): MetricAlert | null {
  const rule = row ? ALERTS[row.id] : undefined
  const pct = row?.position?.pct
  if (!rule || pct == null || row?.value == null) return null
  if (rule.hot != null && pct >= rule.hot) return {level: 'hot', text: rule.hotText ?? ''}
  if (rule.cold != null && pct <= rule.cold) return {level: 'cold', text: rule.coldText ?? ''}
  return null
}
