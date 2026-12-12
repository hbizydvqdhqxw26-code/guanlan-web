// 日K振幅口径：与页面浮层、Go wbKlineRows 一致——(最高-最低)/前收×100，百分数、两位小数。
// 首根没有上一根收盘时按当日开盘价兜底（Go 侧也在包 note 里说明这一根）。

/** 振幅（%）；prevClose 缺失或非正时返回 null（未知，不当 0）。 */
export function ampOf(high: number, low: number, prevClose: number | null): number | null {
  if (prevClose == null || !(prevClose > 0)) return null
  return Math.round(((high - low) / prevClose) * 100 * 100) / 100
}
