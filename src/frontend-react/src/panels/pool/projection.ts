import { useScene } from '../../core/projection'
import { snapshotFrom, type PoolTab } from './model'
export function usePool() {
  const { snapshot } = useScene()
  const s = snapshot.data,
    m = s?.emotion
  const rows = (k: PoolTab) =>
    m?.[k]?.map((x) => ({
      code: x.code.slice(0, 6),
      name: x.name,
      price: x.close,
      change_pct: x.pct,
      board_count: k === 'zt' ? x.level : undefined,
      prev_board: k === 'yzt' ? x.level : undefined,
      first_seal: x.first,
      last_seal: x.last,
      seal_fund: x.fund,
      turnover: x.turn,
      seal_breaks: x.opens,
      promoted: x.promoted,
      amount: x.amount,
      reason: x.reason,
    }))
  return {
    ...snapshot,
    data:
      s && m
        ? snapshotFrom({
            date: s.date,
            provider: 'Tushare',
            zt: rows('zt'),
            zb: rows('zb'),
            dt: rows('dt'),
            yzt: rows('yzt'),
            counts: { zt: m.ztCount, zb: m.zbCount, dt: m.dtCount, yzt: m.yztCount },
          })
        : null,
  }
}
