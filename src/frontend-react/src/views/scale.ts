// 画法原语的纯计算（《可视化组件规划》第八节）：条有多长、点落在哪、每段占多少。
// 无 React、无 DOM——node --experimental-strip-types 可直接单测；组件在 ./Bars.tsx。
//
// 口径（与各面板「未知与 0 分开」一致）：
//  - 未知（null / undefined / 非有限数）一律返回 null，组件据此画「无数据」，不画零长条冒充；
//  - 真实的零返回 0：不画填充，但轨道照常画；
//  - minVisible 只抬高「有量但很小」的条，零和未知都不受影响。

export type Num = number | null | undefined

export function finite(v: Num): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 计量条（单向）长度，0–100：value 相对 max。标尺无效、零或负数为 0；超过标尺按满格。 */
export function meterPct(value: Num, max: Num, minVisible = 0): number | null {
  const v = finite(value)
  if (v == null) return null
  const m = finite(max)
  if (m == null || m <= 0 || v <= 0) return 0
  return Math.min(100, Math.max(minVisible, (v / m) * 100))
}

export interface DivergingSpan {
  /** 填充段左端，占容器宽度的百分数 */
  left: number
  /** 填充段宽度，占容器宽度的百分数；满格是半边（50） */
  width: number
  sign: -1 | 0 | 1
}

/** 双极条：中线为零，|value| 相对 maxAbs，正值向右、负值向左。零或标尺无效时宽度为 0。 */
export function divergingSpan(value: Num, maxAbs: Num, minVisible = 0): DivergingSpan | null {
  const v = finite(value)
  if (v == null) return null
  const m = finite(maxAbs)
  if (m == null || m <= 0 || v === 0) return {left: 50, width: 0, sign: 0}
  const half = Math.min(50, Math.max(minVisible / 2, (Math.abs(v) / m) * 50))
  return v > 0 ? {left: 50, width: half, sign: 1} : {left: 50 - half, width: half, sign: -1}
}

/** 分段条每段的份额（占 total 的百分数）。total 省略时取已知各段之和。
 *  合计未知（total 未知、各段全未知）或为负时整条返回 null；合计为 0 是真实的零，各段都为 0。
 *  单段未知时该段为 null（不画，也不挤占别段）。 */
export function segmentShares(values: readonly Num[], total?: Num, minVisible = 0): (number | null)[] | null {
  const known = values.map(finite)
  const anyKnown = known.some(v => v != null)
  const t = total === undefined
    ? (anyKnown ? known.reduce<number>((s, v) => s + (v != null && v > 0 ? v : 0), 0) : null)
    : finite(total)
  if (t == null || t < 0) return null
  if (t === 0) return known.map(v => (v == null ? null : 0))
  return known.map(v => (v == null ? null : v <= 0 ? 0 : Math.max(minVisible, (v / t) * 100)))
}

/** 轴上位置，0–100：value 在 [lo, hi] 中的位置，越界夹到两端。未知或区间无效为 null。 */
export function axisPct(value: Num, lo: number, hi: number): number | null {
  const v = finite(value)
  if (v == null || !(hi > lo)) return null
  return Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))
}
