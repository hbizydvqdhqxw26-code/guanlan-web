// 公共分时图使用的时间槽、价格跨度和落点。业务取数及行情源口径留在投影层。

export interface MinutePoint {
  /** 已从源时间串取出的 HH:MM；源没给为空串（落槽时按序号兜底） */
  t: string
  price: number | null
  /** 均价；指数恒为 null（东财 f58 对指数不是成交均价） */
  avg: number | null
  /** 成交量（手）；单位未知为 null */
  volume: number | null
}

export interface MinuteSeries {
  /** 数据交易日。未知日期时不画对照线。 */
  date: string | null
  preClose: number | null
  /** 默认显示均价；指数等没有均价语义时可关闭。 */
  showAvg?: boolean
  points: readonly MinutePoint[]
}

/** 固定横轴槽位：09:30…11:30（含）+ 13:01…15:00（含），共 241 格。下午从 13:01 起是复盘版口径。 */
export const SLOTS: string[] = (() => {
  const s: string[] = []
  const push = (h: number, m: number) => s.push(String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'))
  for (let t = 9 * 60 + 30; t <= 11 * 60 + 30; t++) push(Math.floor(t / 60), t % 60)
  for (let t = 13 * 60 + 1; t <= 15 * 60; t++) push(Math.floor(t / 60), t % 60)
  return s
})()

const SLOT_INDEX = new Map(SLOTS.map((s, i) => [s, i]))

export function slotIndex(t: string): number | undefined {
  return SLOT_INDEX.get(t)
}

/** 从源时间串里取 HH:MM（复盘版 `hhmm` 同口径）："2026-11-06 09:30" / "09:30:00" 都取 09:30。 */
export function hhmm(t: unknown): string {
  return (/(\d{2}:\d{2})/.exec(String(t ?? '')) || [])[1] || ''
}

/** 指数代码：沪 sh000、深 sz399、北 bj899。指数不画均价线。 */
export function isIndexCode(code: string): boolean {
  return /^(sh000|sz399|bj899)/i.test(String(code || ''))
}

/** 涨幅（%）：昨收未知/非正时返回 null，不拿 0 当分母。 */
export function minutePct(p: number | null, preClose: number | null): number | null {
  return p != null && preClose != null && preClose > 0 ? (p / preClose - 1) * 100 : null
}

/** 对称轴与跨度：以昨收为中心（昨收未知时按首点兜底），span = max(|p−中心|, 中心×0.5%) × 1.08。
 *  区间是 [中心−span, 中心+span]，右轴用同一 min/max。 */
export interface MinuteScale {
  base: number
  span: number
  hasPreClose: boolean
}

export function minuteScale(d: MinuteSeries): MinuteScale {
  const prices = d.points.map(p => p.price).filter((v): v is number => v != null && Number.isFinite(v))
  const first = prices[0] ?? 0
  const hasPreClose = d.preClose != null && d.preClose > 0
  const base = hasPreClose ? d.preClose! : first
  let maxDev = 0
  for (const v of prices) maxDev = Math.max(maxDev, Math.abs(v - base))
  // 旧版兜底是 pc*0.005；base 为 0（极端脏数据）时给一个极小区间，避免 min=max 让 ECharts 画不出轴
  const floor = base > 0 ? base * 0.005 : 0.01
  const span = Math.max(maxDev, floor) * 1.08
  return {base, span: span > 0 ? span : 0.01, hasPreClose}
}

export interface MinuteSlot {
  price: number | null
  avg: number | null
  volume: number | null
  /** 本点价格相对前一点（首点比昨收）的方向；无法判断为 null（如昨收未知时的首点） */
  up: boolean | null
}

/** 把点落到固定槽位：有 HH:MM 按时间，没有按序号兜底；落不进 241 格的点丢弃（复盘版同口径）。 */
export function minuteSlots(d: MinuteSeries): MinuteSlot[] {
  const out: MinuteSlot[] = Array.from({length: SLOTS.length}, () => ({price: null, avg: null, volume: null, up: null}))
  const {hasPreClose} = minuteScale(d)
  d.points.forEach((pt, i) => {
    const k = pt.t ? slotIndex(pt.t) : i
    if (k === undefined || k < 0 || k >= SLOTS.length) return
    const prev = i > 0 ? d.points[i - 1].price : hasPreClose ? d.preClose : null
    out[k] = {
      price: pt.price,
      avg: d.showAvg !== false ? pt.avg : null,
      volume: pt.volume,
      up: pt.price != null && prev != null ? pt.price >= prev : null,
    }
  })
  return out
}
