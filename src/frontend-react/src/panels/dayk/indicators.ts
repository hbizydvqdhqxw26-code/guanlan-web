// K 线五类技术指标的**唯一实现**（《盘面指向与图上表达》FR-05）。
//
// 口径（通行默认；卡面之外的自定处都写在这里）：
//   · MA：沿用 ma.ts（收盘简单移动平均、增量滑窗、价格位数取整）——与 Go wbKlineRows 同一规则；
//   · BOLL(20,2)：中轨 = MA20（与 ma20 同一算法、同一取整，图上两线重合），上下轨 = 中轨 ± 2×总体标准差
//     （除以 N，国内软件通行的口径）；不足 20 根为 null；
//   · VOL：成交量本身在 DayKBar.volume；均量线 MA5/MA10 按「窗口里有一根未知就整体未知」算，不足根数为 null；
//   · MACD(12,26,9)：EMA 从第一根收盘递推；DIF = EMA12 − EMA26，DEA = DIF 的 EMA9（以首个 DIF 起算），
//     柱 = 2×(DIF − DEA)（国内软件口径）；前 26 根（慢线样本不足）为 null；
//   · KDJ(9,3,3)：RSV = (C − LLV9)/(HHV9 − LLV9)×100（高低相等时 RSV 取 50），
//     K = (2×前K + RSV)/3、D = (2×前D + K)/3、J = 3K − 2D，K/D 初值 50；前 9 根为 null。
// 全部在投影层算一次（panels/dayk/projection.loadDayK），画图与 panel.getSnapshot 读同一个数组；
// 样本不足一律 null，绝不填 0。纯函数、无 DOM/React，node --experimental-strip-types 直接单测。

export const MAIN_INDICATORS = ['MA', 'BOLL'] as const
export type MainIndicator = (typeof MAIN_INDICATORS)[number]
export const SUB_INDICATORS = ['VOL', 'MACD', 'KDJ'] as const
export type SubIndicator = (typeof SUB_INDICATORS)[number]

/** 容器参数 params.indicators 的形状：主图叠加（MA/BOLL，可都不选）+ 副图（最多一个，可 null）。 */
export interface IndicatorSelection {
  main: MainIndicator[]
  sub: SubIndicator | null
}

/** 没设置过的容器按「MA + VOL」画——与 WB-STAGE3 之前日K 的实际画面一致，升级不跳变。 */
export const DEFAULT_SELECTION: IndicatorSelection = {main: ['MA'], sub: 'VOL'}

/** 参数（通行默认）：写进快照，模型据此知道每个数按什么算。 */
export const INDICATOR_PARAMS = {
  boll: {n: 20, k: 2},
  vol: {ma: [5, 10]},
  macd: {fast: 12, slow: 26, signal: 9},
  kdj: {n: 9, k: 3, d: 3},
} as const

/** 从容器参数读选择：缺省/坏值按默认（老存档不跳变）；显式 `sub:null` 表示不画副图。 */
export function selectionOf(raw: unknown): IndicatorSelection {
  if (!raw || typeof raw !== 'object') return {...DEFAULT_SELECTION, main: [...DEFAULT_SELECTION.main]}
  const o = raw as {main?: unknown; sub?: unknown}
  const main = Array.isArray(o.main)
    ? [...new Set(o.main.filter((m): m is MainIndicator => MAIN_INDICATORS.includes(m as MainIndicator)))]
    : [...DEFAULT_SELECTION.main]
  const sub = o.sub === null
    ? null
    : SUB_INDICATORS.includes(o.sub as SubIndicator)
      ? (o.sub as SubIndicator)
      : DEFAULT_SELECTION.sub
  return {main, sub}
}

/** 每一根 K 的派生指标值（与 bars 等长；样本不足为 null）。 */
export interface IndicatorPoint {
  boll_mid: number | null
  boll_upper: number | null
  boll_lower: number | null
  vol_ma5: number | null
  vol_ma10: number | null
  macd_dif: number | null
  macd_dea: number | null
  macd_hist: number | null
  kdj_k: number | null
  kdj_d: number | null
  kdj_j: number | null
}

export interface IndicatorBar {
  close: number
  high: number
  low: number
  volume: number | null
}

const r3 = (v: number) => Math.round(v * 1000) / 1000

function emptyPoint(): IndicatorPoint {
  return {
    boll_mid: null, boll_upper: null, boll_lower: null,
    vol_ma5: null, vol_ma10: null,
    macd_dif: null, macd_dea: null, macd_hist: null,
    kdj_k: null, kdj_d: null, kdj_j: null,
  }
}

/** 均量线：窗口内任一根未知（null/非有限数）→ 该根为 null，不把未知当 0。取整到整数手。 */
function volMean(volumes: readonly (number | null)[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(volumes.length).fill(null)
  let sum = 0
  let unknown = 0
  for (let i = 0; i < volumes.length; i++) {
    const v = volumes[i]
    if (v == null || !Number.isFinite(v)) unknown += 1
    else sum += v
    if (i >= n) {
      const old = volumes[i - n]
      if (old == null || !Number.isFinite(old)) unknown -= 1
      else sum -= old
    }
    if (i >= n - 1 && unknown === 0) out[i] = Math.round(sum / n)
  }
  return out
}

/** 五类指标一次算好（投影层的唯一调用点）。round 是价格位数取整（与均线同一函数）。
 *  任何缺口柱（OHLC 为 NaN/非有限数）都会断开窗口并重新预热，绝不跨缺口静默拼接。 */
export function indicatorSeries(bars: readonly IndicatorBar[], round: (v: number) => number): IndicatorPoint[] {
  const out: IndicatorPoint[] = bars.map(emptyPoint)
  const total = bars.length
  if (!total) return out
  const closes = bars.map(b => b.close)

  // BOLL(20,2)：求和中轨与 ma.ts 同序（先加当前、run>n 时减 n 根前），中轨与 ma20 逐位相同；遇缺口重置重预热
  const {n: bn, k: bk} = INDICATOR_PARAMS.boll
  let sum = 0
  let sumSq = 0
  let bollRun = 0
  for (let i = 0; i < total; i++) {
    const c = closes[i]
    if (!Number.isFinite(c)) {
      sum = 0
      sumSq = 0
      bollRun = 0
      continue
    }
    sum += c
    sumSq += c * c
    bollRun += 1
    if (bollRun > bn) {
      const old = closes[i - bn]
      sum -= old
      sumSq -= old * old
    }
    if (bollRun >= bn) {
      const mean = sum / bn
      const variance = Math.max(0, sumSq / bn - mean * mean)
      const std = Math.sqrt(variance)
      out[i].boll_mid = round(mean)
      out[i].boll_upper = round(mean + bk * std)
      out[i].boll_lower = round(mean - bk * std)
    }
  }

  // 均量线
  const volumes = bars.map(b => b.volume)
  const [v5, v10] = INDICATOR_PARAMS.vol.ma
  const ma5 = volMean(volumes, v5)
  const ma10 = volMean(volumes, v10)
  for (let i = 0; i < total; i++) {
    out[i].vol_ma5 = ma5[i]
    out[i].vol_ma10 = ma10[i]
  }

  // MACD(12,26,9)：EMA 从首个连续有效段第一根收盘起；慢线样本不足（前 26 根）不下发；遇缺口清空递推态重预热
  const {fast, slow, signal} = INDICATOR_PARAMS.macd
  const af = 2 / (fast + 1)
  const as = 2 / (slow + 1)
  const ag = 2 / (signal + 1)
  let emaF = 0
  let emaS = 0
  let dea: number | null = null
  let macdRun = 0
  for (let i = 0; i < total; i++) {
    const c = closes[i]
    if (!Number.isFinite(c)) {
      macdRun = 0
      dea = null
      continue
    }
    if (macdRun === 0) {
      emaF = c
      emaS = c
      macdRun = 1
    } else {
      emaF += af * (c - emaF)
      emaS += as * (c - emaS)
      macdRun += 1
    }
    if (macdRun < slow) continue
    const dif = emaF - emaS
    dea = dea == null ? dif : dea + ag * (dif - dea)
    out[i].macd_dif = r3(dif)
    out[i].macd_dea = r3(dea)
    out[i].macd_hist = r3(2 * (dif - dea))
  }

  // KDJ(9,3,3)：K/D 初值 50；前 n-1 根样本不足为 null；遇缺口重置 K/D 并重新积攒 n 根有效柱
  const {n: kn} = INDICATOR_PARAMS.kdj
  let prevK = 50
  let prevD = 50
  let kdjRun = 0
  for (let i = 0; i < total; i++) {
    const b = bars[i]
    if (!Number.isFinite(b.close) || !Number.isFinite(b.high) || !Number.isFinite(b.low)) {
      kdjRun = 0
      prevK = 50
      prevD = 50
      continue
    }
    kdjRun += 1
    if (kdjRun < kn) continue
    let hhv = -Infinity
    let llv = Infinity
    for (let j = i - kn + 1; j <= i; j++) {
      if (bars[j].high > hhv) hhv = bars[j].high
      if (bars[j].low < llv) llv = bars[j].low
    }
    const rsv = hhv === llv ? 50 : ((b.close - llv) / (hhv - llv)) * 100
    const K = (2 * prevK + rsv) / 3
    const D = (2 * prevD + K) / 3
    prevK = K
    prevD = D
    out[i].kdj_k = r3(K)
    out[i].kdj_d = r3(D)
    out[i].kdj_j = r3(3 * K - 2 * D)
  }

  return out
}

/** 图上默认窗口：末 120 根（与 DayKView 的默认 dataZoom 同一算式）。 */
export function defaultWindow(total: number): {start: number; end: number} {
  return total > 120 ? {start: 100 - (120 / total) * 100, end: 100} : {start: 0, end: 100}
}

/** 可见窗口百分比 → 数据下标（含两端）。ECharts 的边界有半个格位的取整，这里按同一百分比折算，
 *  作为快照里「当前可见窗口」的范围；精确到根由调用方按 from/to 的 day 读。 */
export function windowRange(total: number, view: {start: number; end: number}): {from: number; to: number} {
  if (total <= 0) return {from: 0, to: -1}
  const clamp = (x: number) => Math.min(100, Math.max(0, Number.isFinite(x) ? x : 0))
  const start = clamp(view.start)
  const end = clamp(view.end)
  const from = Math.max(0, Math.floor((start / 100) * (total - 1)))
  const to = Math.min(total - 1, Math.max(from, Math.ceil((end / 100) * (total - 1))))
  return {from, to}
}

/** 一行指标值（只含当前选择用到的字段；快照与图上读同一份数组，逐点相等）。 */
export type IndicatorRow = {day: string} & Record<string, number | string | null>

export interface IndicatorSource {
  bars: readonly {day: string; time?: string; ma5: number | null; ma10: number | null; ma20: number | null; ma30: number | null; ma60: number | null}[]
  indicators: readonly IndicatorPoint[]
}

/** 按当前选择，取 [from, to] 的每根 K 的指标值（MA 读 bars 上的同名列，其余读 indicators）。 */
export function indicatorRowsOf(d: IndicatorSource, sel: IndicatorSelection, from: number, to: number): IndicatorRow[] {
  const rows: IndicatorRow[] = []
  const start = Math.max(0, from)
  const end = Math.min(d.bars.length - 1, to)
  for (let i = start; i <= end; i++) {
    const b = d.bars[i]
    const p = d.indicators[i]
    if (!b || !p) continue
    const row: IndicatorRow = {day: b.day, ...(b.time ? {time: b.time} : {})}
    if (sel.main.includes('MA')) {
      row.ma5 = b.ma5
      row.ma10 = b.ma10
      row.ma20 = b.ma20
      row.ma30 = b.ma30
      row.ma60 = b.ma60
    }
    if (sel.main.includes('BOLL')) {
      row.boll_mid = p.boll_mid
      row.boll_upper = p.boll_upper
      row.boll_lower = p.boll_lower
    }
    if (sel.sub === 'VOL') {
      row.vol_ma5 = p.vol_ma5
      row.vol_ma10 = p.vol_ma10
    } else if (sel.sub === 'MACD') {
      row.macd_dif = p.macd_dif
      row.macd_dea = p.macd_dea
      row.macd_hist = p.macd_hist
    } else if (sel.sub === 'KDJ') {
      row.kdj_k = p.kdj_k
      row.kdj_d = p.kdj_d
      row.kdj_j = p.kdj_j
    }
    rows.push(row)
  }
  return rows
}

/** 光标处那一根的同源指标值（cursorSync.day 命中的日期）；没有或不在数据里为 null。 */
export function indicatorRowAt(d: IndicatorSource, sel: IndicatorSelection, day: string | null): IndicatorRow | null {
  if (!day) return null
  const i = d.bars.findIndex(b => b.day === day)
  if (i < 0) return null
  return indicatorRowsOf(d, sel, i, i)[0] ?? null
}
