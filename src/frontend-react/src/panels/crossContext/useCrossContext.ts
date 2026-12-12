import { useScene } from '../../core/projection'
import { useWatch } from '../../core/desk'
export const bareCode6 = (s: string) => s.match(/\d{6}/)?.[0] ?? s
export interface StockCrossProfile {
  inWatchlist?: boolean
  pool?: { kind: string; shortLabel: string; firstSeal?: string }
}
export function useStockCrossContext(_at?: string | null) {
  const { snapshot } = useScene(),
    watch = useWatch()
  const stockMap = new Map<string, StockCrossProfile>()
  for (const s of watch.data?.codes ?? []) stockMap.set(bareCode6(s), { inWatchlist: true })
  for (const kind of ['zb', 'zt', 'dt'] as const)
    for (const row of snapshot.data?.emotion[kind] ?? []) {
      const key = bareCode6(row.code)
      stockMap.set(key, {
        ...stockMap.get(key),
        pool: {
          kind,
          shortLabel:
            kind === 'zt'
              ? row.level
                ? row.level + '板'
                : '涨停'
              : kind === 'zb'
                ? snapshot.data?.estimated
                  ? '触未封'
                  : '炸板'
                : '跌停',
          firstSeal: row.first,
        },
      })
    }
  return { stockMap }
}
