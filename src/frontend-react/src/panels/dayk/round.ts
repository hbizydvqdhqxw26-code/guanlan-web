// 取整口径（R-WB-066）：与 Go wbKlineRows 的 rnd / math.Round 同一算法，
// 保证页面、模型包与 Go wb_kline 在 .5 分位上不分岔。

/** 价格按位数取整：等价 Go `math.Round(v*scale)/scale`，包括复权产生的负价。
 *  不用 toFixed——二进制略低于 .5 的值两者会差一档（2.6749999999999998：Go 2.68、toFixed 2.67）。 */
export function roundPrice(v: number, digits: number): number {
  const scale = 10 ** digits
  const scaled = v * scale
  return (scaled < 0 ? -Math.round(-scaled) : Math.round(scaled)) / scale
}

/** 百分数两位取整：等价 Go `math.Round(x*100)/100`（半远离零）。
 *  JS Math.round 是半向 +∞，负数要翻符号，否则 -12.5 会得 -12、Go 得 -13。 */
export function roundPct(v: number): number {
  return roundPrice(v, 2)
}
