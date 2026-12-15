// Percent returns, not price or a market-wide inference. Null is outside every bin.
export function distributionBinOf(v: number | null | undefined): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return v < -7 ? 0 : v < -3 ? 1 : v < 0 ? 2 : v === 0 ? 3 : v <= 3 ? 4 : v <= 7 ? 5 : 6
}

export function changeDistribution(values: readonly (number | null)[]) {
  const bins = [0, 0, 0, 0, 0, 0, 0]
  const known: number[] = []
  for (const v of values) {
    const b = distributionBinOf(v)
    if (b == null) continue
    known.push(v as number)
    bins[b]++
  }
  known.sort((a, b) => a - b)
  const n = known.length
  const median = n ? (n % 2 ? known[(n - 1) / 2] : (known[n / 2 - 1] + known[n / 2]) / 2) : null
  return {
    bins,
    known: n,
    missing: values.length - n,
    median,
    up: bins[4] + bins[5] + bins[6],
    down: bins[0] + bins[1] + bins[2],
    flat: bins[3],
  }
}

export type DistributionStats = ReturnType<typeof changeDistribution> & {share?: number | null}

/** 普通事实只写一行摘要；确有结构分化或极端单边阈值触发时，才返回警示文案（样本少于 6 只不判）。 */
export function distributionAlert(d: DistributionStats, limitUpCount = 0): string | null {
  if (d.known < 6) return null
  const downRatio = d.down / d.known
  const strongUp = d.bins[5] + d.bins[6]
  if (downRatio >= 0.8) {
    return `普跌（${d.down}/${d.known} 下跌）`
  }
  if (downRatio >= 0.6 && (strongUp >= 2 || limitUpCount >= 1)) {
    return `多数下跌（${d.down}/${d.known}）· 仍有强势股`
  }
  return null
}
